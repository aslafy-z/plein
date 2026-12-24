// The stations around the search area: loaded at the largest radius, filtered on
// the client, kept fresh. Their prices are as listed, without any discount.
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { isForcedOffline, isOffline, onConnectivityChange } from '../lib/connectivity';
import { reportAreaLoad } from '../lib/debugState';
import { type GeoPoint, haversineKm } from '../lib/geo';
import type { DataSourceId, Station } from '../data/types';
import { getProviders } from '../data/providers';
import { readStationsCache, writeStationsCache, isExpired, STALE_MS } from '../data/stationsCache';
import { recordFavoritePrices } from '../data/favoritePrices';
import { carryMissing, fillMissing, missingRetryMs, type CountryAnswer } from '../data/partialArea';
import { MAX_RADIUS_KM } from './selectors';
import type { StationCountry } from '../data/stationIds';
import {
  cachedArea,
  nextStationsState,
  type StationsEvent,
  type StationsState,
} from './stationsState';

/** Two search centers this close are the same fetch (≈ the cache key's 11 m) */
const SAME_CENTER_KM = 0.011;

export function useStations({
  sourceId,
  searchPos,
  radius,
  held,
  needsBrands,
  favoriteIds,
}: {
  sourceId: DataSourceId;
  searchPos: GeoPoint;
  radius: number;
  /** Load nothing yet: the area is about to change */
  held: boolean;
  /** The prices or the filters read the brand of each station */
  needsBrands: boolean;
  /** Stations whose prices the Favorites tab keeps */
  favoriteIds: MutableRefObject<Set<string>>;
}): { stations: StationsState; loadStations: (opts?: { force?: boolean }) => Promise<void> } {
  const [stations, setStations] = useState<StationsState>({
    status: 'idle',
    data: [],
    activeSource: sourceId,
    refreshing: false,
  });
  // Stale-while-revalidate: a cached area paints instantly (refreshing: true)
  // while the live fetch runs; the UI flags outdated data via fetchedAt.
  // When the displayed zone lies FULLY inside a fresh cached area, there is
  // nothing to fetch at all — slight map moves re-use the stations already
  // loaded, exactly like the prefetched basemap tiles.
  const stationsReq = useRef(0);
  const needsBrandsRef = useRef(needsBrands);
  needsBrandsRef.current = needsBrands;
  // Area whose stations currently sit in memory. Live circle drags update
  // searchPos several times a second — when the zone still fits inside this
  // area with fresh data there is nothing to load at all (no localStorage
  // parse, no network): the client-side filters do all the work.
  const loadedArea = useRef<{
    source: DataSourceId;
    center: GeoPoint;
    radiusKm: number;
    fetchedAt: number;
  } | null>(null);
  // Area whose last fetch failed. Pans inside it must not re-enter `loading`
  // only to fail the same way — the state already says everything there is to
  // say, and the loading → failure cycle is exactly what flickered the zone
  // card. Cleared on success, on retry/revalidate (`force`), never written by
  // the demo source (its provider cannot reject).
  const failedArea = useRef<{
    source: DataSourceId;
    center: GeoPoint;
    radiusKm: number;
  } | null>(null);
  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const dispatchStations = useCallback(
    (ev: StationsEvent) => setStations((s) => nextStationsState(s, ev)),
    [],
  );
  const loadStations = useCallback(
    async (opts?: { force?: boolean }) => {
      // `force` is the retry/revalidate path (banner retry, `online`, stale
      // reload): skip every "nothing to do" fast path and go to the network.
      const force = opts?.force === true;
      if (force) failedArea.current = null;
      const area = loadedArea.current;
      if (
        !force &&
        area &&
        area.source === sourceId &&
        !isExpired(area.fetchedAt) &&
        Date.now() - area.fetchedAt < STALE_MS &&
        // A capped area covers less than was asked, but asking again from its
        // own center returns the same stations: it is still the answer there.
        (haversineKm(area.center, searchPos) + radius <= area.radiusKm ||
          haversineKm(area.center, searchPos) < SAME_CENTER_KM)
      ) {
        // A fetch started for another area must not land now that the zone
        // is back inside this one — it would swap in the other disc under a
        // `searchPos` that left it. Superseding it drops its outcome, so the
        // `loading` / `refreshing` it raised is lowered here too.
        stationsReq.current++;
        dispatchStations({ kind: 'superseded', standing: 'loaded', source: sourceId });
        reportAreaLoad('memory');
        return;
      }
      const reqId = ++stationsReq.current;
      // The durable tier is async (IndexedDB); the `loadedArea` fast path above
      // stays synchronous, so a live circle drag never waits on this.
      const cached = await readStationsCache(sourceId, searchPos, radius);
      if (reqId !== stationsReq.current) return;
      if (!force && cached && cached.covers && Date.now() - cached.fetchedAt < STALE_MS) {
        if (cached.center && cached.fetchRadiusKm != null) {
          loadedArea.current = {
            source: sourceId,
            center: cached.center,
            radiusKm: cached.fetchRadiusKm,
            fetchedAt: cached.fetchedAt,
          };
        }
        dispatchStations({
          kind: 'cache',
          data: cached.stations,
          source: sourceId,
          fetchedAt: cached.fetchedAt,
          area: cachedArea(cached),
          missing: cached.missing,
          revalidating: false,
        });
        reportAreaLoad('cache');
        return;
      }
      const failed = failedArea.current;
      if (
        !force &&
        failed &&
        failed.source === sourceId &&
        haversineKm(failed.center, searchPos) + radius <= failed.radiusKm
      ) {
        // Still inside the area that just failed: paint what the cache holds
        // for this zone (if anything) and wait for retry / connectivity.
        if (cached) {
          dispatchStations({
            kind: 'cache',
            data: cached.stations,
            source: sourceId,
            fetchedAt: cached.fetchedAt,
            area: cachedArea(cached),
            missing: cached.missing,
            revalidating: false,
          });
          // What is in memory is now this cache entry, not `loadedArea`
          loadedArea.current = null;
        } else {
          // Nothing to paint and nothing to attempt, yet `reqId` just orphaned
          // whatever was in flight: settle the state it left pending, or the
          // refresh triggers (tick, `online`, visibility) skip on it forever.
          dispatchStations({ kind: 'superseded', standing: 'failed', source: sourceId });
        }
        return;
      }
      // « Force offline mode » (Settings › Offline data): the network is
      // never touched — the attempt fails as `offline` before the provider
      // runs, and whatever the cache holds for this zone stays on screen.
      // The demo source is exempt: its dataset is local by design.
      if (isForcedOffline() && sourceId !== 'demo') {
        if (cached) {
          dispatchStations({
            kind: 'cache',
            data: cached.stations,
            source: sourceId,
            fetchedAt: cached.fetchedAt,
            area: cachedArea(cached),
            missing: cached.missing,
            revalidating: false,
          });
        }
        loadedArea.current = null;
        failedArea.current = { source: sourceId, center: searchPos, radiusKm: MAX_RADIUS_KM };
        dispatchStations({ kind: 'failure', source: sourceId, error: 'offline' });
        reportAreaLoad('error');
        return;
      }
      if (cached) {
        dispatchStations({
          kind: 'cache',
          data: cached.stations,
          source: sourceId,
          fetchedAt: cached.fetchedAt,
          area: cachedArea(cached),
          missing: cached.missing,
          revalidating: true,
        });
        // What is in memory is now this cache entry, not `loadedArea`: panning
        // back must go through the cache again rather than the fast path.
        loadedArea.current = null;
        reportAreaLoad('cache-revalidate');
      } else {
        dispatchStations({ kind: 'request', offlineHint: isOffline() });
      }
      const bundle = getProviders(sourceId);
      try {
        // Refreshing behind painted cache → don't compete with visible work
        // A source that caps a dense disc says how far out its answer is
        // complete; recording the asked radius instead would serve the
        // truncated set as full coverage to every later pan inside it.
        let coveredKm = MAX_RADIUS_KM;
        // A source may answer from a download it memoized minutes ago: the
        // area is as old as the oldest one behind it, not as this call.
        let sourcedAt = Infinity;
        let missing: StationCountry[] | undefined;
        let early: { stations: Station[]; fetchedAt: number } | null = null;
        const answer = await bundle.stations.getStationsNear(searchPos, MAX_RADIUS_KM, {
          lowPriority: cached != null,
          force,
          onFetchedAt: (at) => {
            sourcedAt = Math.min(sourcedAt, at);
          },
          onCapped: (km) => {
            coveredKm = Math.min(coveredKm, km);
          },
          onMissing: (countries) => {
            missing = countries;
          },
          onPartial: (stations, partialKm) => {
            if (reqId !== stationsReq.current) return;
            early = { stations, fetchedAt: Math.min(Date.now(), sourcedAt) };
            // A painted cache already holds more. Otherwise the card names the
            // cheapest station of the circle: not before the whole circle is
            // known, nor before the brands its price or a filter depends on.
            if (cached || partialKm < radius || needsBrandsRef.current) return;
            loadedArea.current = null;
            dispatchStations({
              kind: 'partial',
              data: stations,
              source: sourceId,
              fetchedAt: early.fetchedAt,
              area: { center: searchPos, radiusKm: partialKm },
            });
          },
        });
        if (reqId !== stationsReq.current) return;
        const answeredAt = Math.min(Date.now(), sourcedAt);
        const { stations: data, fetchedAt } = carryMissing(
          { stations: answer, fetchedAt: answeredAt },
          // A country may also fail after its nearest stations were shown
          cached ?? early,
          missing ?? [],
          searchPos,
          coveredKm,
        );
        writeStationsCache(sourceId, searchPos, coveredKm, data, fetchedAt, missing);
        // A favorite seen in any fetch keeps its price for the Favorites tab
        recordFavoritePrices(favoriteIds.current, answer, answeredAt);
        // Stands for an incomplete answer too: panning inside the area is not a
        // reason to ask again, the retry of the standing error is.
        loadedArea.current = {
          source: sourceId,
          center: searchPos,
          radiusKm: coveredKm,
          fetchedAt: answeredAt,
        };
        failedArea.current = null;
        dispatchStations({
          kind: 'success',
          data,
          source: sourceId,
          fetchedAt,
          area: { center: searchPos, radiusKm: coveredKm },
          missing,
        });
        reportAreaLoad('network');
      } catch {
        if (reqId !== stationsReq.current) return;
        // Failed loads must not shadow future retries behind the fast path
        loadedArea.current = null;
        failedArea.current = { source: sourceId, center: searchPos, radiusKm: MAX_RADIUS_KM };
        dispatchStations({
          kind: 'failure',
          source: sourceId,
          error: isOffline() ? 'offline' : 'source',
        });
        reportAreaLoad('error');
      }
    },
    [sourceId, searchPos, radius, dispatchStations],
  );

  useEffect(() => {
    if (held) return;
    void loadStations();
  }, [loadStations, held]);

  /** Tries at the countries missing from the area on screen; `running` while
   *  one is out */
  const missingTry = useRef({ countries: '', tries: 0, nextAt: 0, running: false });
  /**
   * Ask the missing countries again, and only them: the others answered
   * minutes ago. Each failure doubles the wait. False when the area on screen
   * cannot be completed that way, and has to be loaded whole.
   */
  const askMissing = useCallback(
    (st: StationsState): boolean => {
      const area = loadedArea.current;
      if (
        !st.missing?.length ||
        !area ||
        area.source !== sourceId ||
        Date.now() - area.fetchedAt >= STALE_MS
      ) {
        return false;
      }
      const missing = st.missing;
      const countries = missing.join();
      const turn = missingTry.current;
      if (turn.countries !== countries) {
        Object.assign(turn, { countries, tries: 0, nextAt: 0 });
      }
      if (turn.running || Date.now() < turn.nextAt) return true;
      turn.running = true;
      turn.nextAt = Date.now() + missingRetryMs(++turn.tries);
      void Promise.allSettled(
        missing.map(async (country): Promise<CountryAnswer> => {
          let coveredKm = area.radiusKm;
          let sourcedAt = Infinity;
          const stations = await getProviders(country).stations.getStationsNear(
            area.center,
            area.radiusKm,
            {
              lowPriority: true,
              force: true,
              onFetchedAt: (at) => {
                sourcedAt = Math.min(sourcedAt, at);
              },
              onCapped: (km) => {
                coveredKm = Math.min(coveredKm, km);
              },
            },
          );
          return { country, stations, fetchedAt: Math.min(Date.now(), sourcedAt), coveredKm };
        }),
      ).then((settled) => {
        turn.running = false;
        const answers = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
        // The map may have moved to another area meanwhile, or be loading one
        const now = stationsRef.current;
        if (!answers.length || loadedArea.current !== area) return;
        if (now.status === 'loading' || now.refreshing) return;
        const full = fillMissing(
          { stations: st.data, fetchedAt: st.fetchedAt ?? area.fetchedAt },
          area,
          missing,
          answers,
        );
        writeStationsCache(
          sourceId, area.center, full.radiusKm, full.stations, full.fetchedAt, full.missing,
        );
        for (const a of answers) recordFavoritePrices(favoriteIds.current, a.stations, a.fetchedAt);
        loadedArea.current = { ...area, radiusKm: full.radiusKm };
        dispatchStations({
          kind: 'success',
          data: full.stations,
          source: sourceId,
          fetchedAt: full.fetchedAt,
          area: { center: area.center, radiusKm: full.radiusKm },
          missing: full.missing,
        });
      });
      return true;
    },
    [sourceId, dispatchStations],
  );

  // Prices stay fresh while the app is open and online
  useEffect(() => {
    const tick = () => {
      if (document.hidden || isOffline()) return;
      const st = stationsRef.current;
      if (!st.missing) missingTry.current.countries = '';
      if (st.status === 'loading' || st.refreshing) return;
      // A standing failure revalidates as soon as anything plausibly changed
      // (connectivity back, tab foregrounded, next interval) — behind the
      // painted data when there is any, so nothing on screen resets.
      if (st.lastError != null) {
        if (!askMissing(st)) void loadStations({ force: true });
        return;
      }
      if (st.status !== 'ready') return;
      if (!st.fetchedAt) return;
      if (!isExpired(st.fetchedAt) && Date.now() - st.fetchedAt < STALE_MS) return;
      void loadStations();
    };
    const iv = setInterval(tick, 60_000);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    // Fires on the browser's online/offline events and on the « Force offline
    // mode » switch — releasing the switch revalidates a standing failure the
    // same way connectivity returning does.
    const offConnectivity = onConnectivityChange(() => {
      missingTry.current.nextAt = 0;
      tick();
    });
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(iv);
      offConnectivity();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadStations, askMissing]);

  return { stations, loadStations };
}
