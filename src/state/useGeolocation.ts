// Where the user is: the requests to the browser, how old the answer is, and
// when to ask again.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GeoPoint } from '../lib/geo';
import {
  FIX_MAX_CACHED_MS,
  FIX_OLD_MS,
  FIX_REFRESH_MS,
  canLocateSilently,
  fixAge,
  fixTime,
} from '../lib/positionAge';
import { showToast } from '../lib/toast';
import { m } from '../paraglide/messages.js';
import { savePersisted, type PersistedSettings } from './persist';
import type { AppStore } from './store';

/** How long a fix may take before the app says out loud that it is locating */
const GEO_SPINNER_DELAY_MS = 350;
/** Give up on a fix after this — past it the last known area is what we have */
export const GEO_TIMEOUT_MS = 10000;
/** How long a trip departing from « My position » waits for a FRESH fix when an
    older one is already known — past it, that one is what we have */
export const ROUTE_FIX_GRACE_MS = 4000;

export function useGeolocation({
  persisted,
  fallback,
  watching,
  onFix,
  onAnswer,
}: {
  /** The settings the app started from */
  persisted: Partial<PersistedSettings>;
  /** What `userPos` holds until a first fix */
  fallback: GeoPoint;
  /** Keep the position fresh while the app stays open */
  watching: boolean;
  /** `auto`: a refresh nobody asked for */
  onFix: (p: GeoPoint, auto: boolean) => void;
  /** A request ended, with a fix or without */
  onAnswer: () => void;
}) {
  // The user's own position is a different thing: only a real fix ever sets
  // it. Absent one, `userPos` still holds the fallback the map opens on — it
  // is what a trip would be measured from IF an origin were known — but
  // `hasKnownPos` is false and nothing on screen may present it as the user.
  const [userPos, setUserPos] = useState<GeoPoint>(persisted.lastFix ?? fallback);
  const [geoFixed, setGeoFixed] = useState(persisted.lastFix != null);
  const [geoStatus, setGeoStatus] = useState<AppStore['geoStatus']>('pending');
  const [geoLocating, setGeoLocating] = useState(false);
  const [lastFixAt, setLastFixAt] = useState<number | null>(persisted.lastFixAt ?? null);
  const [fixIsOld, setFixIsOld] = useState(
    () => fixAge(persisted.lastFixAt ?? null, Date.now()) > FIX_OLD_MS,
  );
  /** A request is out, whether or not it has been long enough to show it */
  const [geoAsking, setGeoAsking] = useState(false);
  const onFixRef = useRef(onFix);
  onFixRef.current = onFix;
  const onAnswerRef = useRef(onAnswer);
  onAnswerRef.current = onAnswer;

  // A fix can take seconds (cold GPS, permission prompt still up) and nothing
  // else on screen moves meanwhile — so the request carries its own visible
  // state. `geoReq` tells a superseded fix from the current one: tapping
  // « my position » twice must not let the first answer clear the second's
  // spinner. The timer is what keeps a cached, instant fix from flashing it.
  const geoReq = useRef(0);
  const geoSpinTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const geoAskTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastFixAtRef = useRef(lastFixAt);
  const userPosRef = useRef(userPos);
  userPosRef.current = userPos;
  const geoGrantedRef = useRef(persisted.geoGranted === true);
  const geoAskingRef = useRef(false);
  const lastAskAt = useRef(0);
  /** Callers of `freshFix` waiting for the request under way to end */
  const fixWaiters = useRef<Array<(p: GeoPoint | null) => void>>([]);
  const stopAsking = useCallback(() => {
    clearTimeout(geoAskTimer.current);
    geoAskingRef.current = false;
    setGeoAsking(false);
  }, []);
  const endGeoRequest = useCallback(
    (fix: GeoPoint | null) => {
      clearTimeout(geoSpinTimer.current);
      setGeoLocating(false);
      stopAsking();
      const waiting = fixWaiters.current;
      fixWaiters.current = [];
      waiting.forEach((done) => done(fix));
    },
    [stopAsking],
  );
  // `auto` marks a refresh nobody tapped for. `asked` marks a tap, which is owed an answer when
  // the browser refuses without a prompt.
  const locate = useCallback((auto: boolean, asked = false) => {
    if (!('geolocation' in navigator)) {
      setGeoStatus('unavailable');
      onAnswerRef.current();
      endGeoRequest(null);
      return;
    }
    const req = ++geoReq.current;
    lastAskAt.current = Date.now();
    geoAskingRef.current = true;
    setGeoAsking(true);
    // The request's own timeout does not run while a permission prompt is up,
    // and a prompt left unanswered never calls back. The app then goes on
    // without a fix, and still takes one that comes late.
    clearTimeout(geoAskTimer.current);
    geoAskTimer.current = setTimeout(() => {
      onAnswerRef.current();
      endGeoRequest(null);
    }, GEO_TIMEOUT_MS + 1000);
    clearTimeout(geoSpinTimer.current);
    geoSpinTimer.current = setTimeout(() => setGeoLocating(true), GEO_SPINNER_DELAY_MS);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (req !== geoReq.current) return;
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const at = fixTime(pos.timestamp, Date.now());
        setUserPos(p);
        setGeoFixed(true);
        lastFixAtRef.current = at;
        setLastFixAt(at);
        geoGrantedRef.current = true;
        onFixRef.current(p, auto);
        setGeoStatus('granted');
        onAnswerRef.current();
        endGeoRequest(p);
        savePersisted({ lastPos: p, lastFix: p, lastFixAt: at, geoGranted: true });
      },
      (err) => {
        if (req !== geoReq.current) return;
        // Only a refusal means location is off. A timeout (10 s indoors) or
        // an unavailable position ends THIS request without a fix: the
        // permission still stands, so `geoGranted` — and with it the next
        // boot's hold for the fix — is left alone.
        const refused = err.code === 1; // GeolocationPositionError.PERMISSION_DENIED
        setGeoStatus(refused ? 'denied' : 'failed');
        onAnswerRef.current();
        endGeoRequest(null);
        if (refused) {
          geoGrantedRef.current = false;
          savePersisted({ geoGranted: false });
          if (asked) showToast(m.toast_location_blocked());
        }
      },
      { timeout: GEO_TIMEOUT_MS, maximumAge: FIX_MAX_CACHED_MS },
    );
  }, [endGeoRequest]);
  const requestGeolocation = useCallback(() => locate(false, true), [locate]);
  /** The user goes on without giving their position, and is not asked */
  const declineLocation = useCallback(() => {
    setGeoStatus('denied');
    onAnswerRef.current();
  }, []);
  useEffect(
    () => () => {
      clearTimeout(geoSpinTimer.current);
      clearTimeout(geoAskTimer.current);
    },
    [],
  );

  // The position ages on its own: one timer flips the flag when it is due
  useEffect(() => {
    const check = () => setFixIsOld(fixAge(lastFixAt, Date.now()) > FIX_OLD_MS);
    check();
    const left = FIX_OLD_MS - fixAge(lastFixAt, Date.now());
    if (left < 0) return;
    const t = setTimeout(check, left + 1);
    return () => clearTimeout(t);
  }, [lastFixAt]);

  /** Ask again for an old position, only where that cannot raise a prompt */
  const refreshOldFix = useCallback(async () => {
    const due = () =>
      !geoAskingRef.current && fixAge(lastFixAtRef.current, Date.now()) > FIX_REFRESH_MS;
    if (!due() || !(await canLocateSilently(geoGrantedRef.current)) || !due()) return;
    locate(true);
  }, [locate]);
  // Back in the foreground, the user may be hours and a city away. While the
  // app stays open the refresh keeps running, at the pace a fix gets old.
  useEffect(() => {
    if (!watching) return;
    const onVisible = () => {
      if (document.hidden) return;
      setFixIsOld(fixAge(lastFixAtRef.current, Date.now()) > FIX_OLD_MS);
      void refreshOldFix();
    };
    const iv = setInterval(() => {
      if (document.hidden || Date.now() - lastAskAt.current < FIX_REFRESH_MS) return;
      void refreshOldFix();
    }, 60_000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshOldFix, watching]);

  /**
   * Where the user is now: the known fix while it is recent, otherwise a new
   * one if it comes within `ROUTE_FIX_GRACE_MS`. Null when it does not, and
   * the known position is then what there is.
   */
  const freshFix = useCallback(async (): Promise<GeoPoint | null> => {
    if (fixAge(lastFixAtRef.current, Date.now()) <= FIX_REFRESH_MS) return userPosRef.current;
    if (!(await canLocateSilently(geoGrantedRef.current))) return null;
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), ROUTE_FIX_GRACE_MS);
      fixWaiters.current.push((p) => {
        clearTimeout(t);
        resolve(p);
      });
      if (!geoAskingRef.current) locate(true);
    });
  }, [locate]);

  /** The answer of the request under way, of a new one without it. Null when
      it ends without a fix, or has none in the time a request is given. */
  const nextFix = useCallback(
    () =>
      new Promise<GeoPoint | null>((resolve) => {
        fixWaiters.current.push(resolve);
        if (!geoAskingRef.current) locate(false);
      }),
    [locate],
  );

  return {
    userPos,
    geoFixed,
    geoStatus,
    geoLocating,
    geoAsking,
    fixIsOld,
    locate,
    requestGeolocation,
    declineLocation,
    freshFix,
    nextFix,
  };
}
