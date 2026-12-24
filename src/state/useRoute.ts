// The trip: its itinerary, the stations along it and the road matrix of the fuel
// plan, each kept on screen while the next one is computed (routePipeline.ts).
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { isForcedOffline, isOffline, onConnectivityChange } from '../lib/connectivity';
import type { GeoPoint } from '../lib/geo';
import { m } from '../paraglide/messages.js';
import {
  TravelMatrixUnsupportedError,
  type Route,
  type RouteStation,
  type Station,
  type FuelId,
  type VehicleId,
  type DataSourceId,
} from '../data/types';
import { getProviders } from '../data/providers';
import { netStations, type BrandDiscounts } from '../lib/brandDiscounts';
import { beginRouteTiming, markRoute } from '../lib/perf';
import { projectCorridor } from '../lib/routeCandidates';
import {
  beginCorridor,
  beginGeometry,
  beginMatrix,
  beginRefresh,
  commitCorridor,
  corridorRetryable,
  commitGeometry,
  commitMatrix,
  commitRefresh,
  declineMatrix,
  failCorridor,
  failGeometry,
  failMatrix,
  failRefresh,
  initialRouteState,
  matrixBlocked,
  refreshable,
  refreshDue,
  routeKey,
  travelMatrixKey,
  type RouteEndpoints,
  type RouteState,
} from './routePipeline';
import { recordFavoritePrices } from '../data/favoritePrices';
import { STALE_MS } from '../data/stationsCache';
import { planCandidatesFor } from './selectors';
import type { StationCountry } from '../data/stationIds';

/**
 * Quiet period before the matrix call goes out. Long enough that dragging the
 * departure-tank slider — which re-thins the candidate set at every step —
 * issues one request when it settles instead of one per step.
 */
const MATRIX_DEBOUNCE_MS = 350;
/** Extra tries after a failed matrix call (429s from public servers are transient) */
const MATRIX_RETRIES = 2;
/** First retry gap; each further one doubles it */
const MATRIX_RETRY_BASE_MS = 1200;

export function useRoute({
  sourceId,
  fuel,
  vehicle,
  tank,
  consumption,
  startTankPct,
  avoidMotorway,
  avoidToll,
  plannedStops,
  brandDiscounts,
  hoursAt,
  departAt,
  onScreen,
  onCompute,
  favoriteIds,
}: {
  sourceId: DataSourceId;
  fuel: FuelId;
  vehicle: VehicleId;
  tank: number;
  consumption: number;
  startTankPct: number;
  avoidMotorway: boolean;
  avoidToll: boolean;
  plannedStops: Record<string, boolean>;
  brandDiscounts: BrandDiscounts;
  hoursAt: number;
  departAt: number | null;
  /** The trip is what the reader looks at, or stands behind one of its stops */
  onScreen: boolean;
  /** A computation starts. Stable, like every callback of the provider */
  onCompute: () => void;
  /** Stations whose prices the Favorites tab keeps */
  favoriteIds: MutableRefObject<Set<string>>;
}) {
  const [listedRouteState, setRouteState] = useState<RouteState>(initialRouteState);
  // The caches keep the listed prices; everything here reads the discounted ones
  const netCorridor = useMemo(
    () => netStations(listedRouteState.stations, brandDiscounts),
    [brandDiscounts, listedRouteState.stations],
  );
  const routeState = useMemo(
    (): RouteState => ({ ...listedRouteState, stations: netCorridor }),
    [listedRouteState, netCorridor],
  );

  // Two stages, committed separately: the itinerary and its map show as soon as
  // the routing engine answers, the corridor stations land after. `routeReq`
  // orders the runs (two retries in a row share an input key, so the key alone
  // cannot tell them apart) and the key rejects an answer for endpoints the
  // user has since edited away.
  const routeReq = useRef(0);

  /** Place each corridor station along the route. The whole corridor is kept:
      the optimizer picks its own bounded, geographically distributed candidate
      set (lib/routeCandidates) — capping here on price destroyed coverage at
      the start of long routes. This is also the ONE place the corridor gets
      projected (see projectCorridor): measuring is O(stations × polyline
      vertices), far too expensive for a selector that reruns on every store
      update. */
  const placeAlongRoute = useCallback((raw: Station[], route: Route): RouteStation[] => {
    return projectCorridor(route, raw)
      .filter((st) => st.kmAlong > 1 && st.kmAlong < route.distanceKm - 1)
      .sort((a, b) => a.kmAlong - b.kmAlong);
  }, []);

  const runCorridor = useCallback(
    async (key: string, route: Route, source: DataSourceId, reqId: number, refresh = false) => {
      try {
        // Forced offline: the stage fails where it failed, like any fetch —
        // and its retry answers again once the switch is released.
        if (isForcedOffline() && source !== 'demo') throw new Error('forced offline');
        let missing: StationCountry[] | undefined;
        let sourcedAt = Infinity;
        const raw = await getProviders(source).stations.getStationsAlong(route.polyline, 5, {
          onMissing: (countries) => {
            missing = countries;
          },
          onFetchedAt: (at) => {
            sourcedAt = Math.min(sourcedAt, at);
          },
        });
        if (reqId !== routeReq.current) return;
        // The route corridor is the same shape of problem as the map area: a
        // favorite it crosses keeps its price for the Favorites tab
        const readAt = Math.min(Date.now(), sourcedAt);
        recordFavoritePrices(favoriteIds.current, raw, readAt);
        // Project BEFORE the updater, never inside it: React treats updaters as
        // pure and runs them more than once (StrictMode does it deliberately),
        // which paid the corridor's whole projection twice for one commit.
        const placed = placeAlongRoute(raw, route);
        if (refresh) {
          setRouteState((s) => commitRefresh(s, key, placed, missing, readAt));
          return;
        }
        markRoute('route:stations');
        setRouteState((s) => commitCorridor(s, key, placed, missing, readAt));
      } catch {
        if (reqId !== routeReq.current) return;
        if (refresh) {
          setRouteState((s) => failRefresh(s, key));
          return;
        }
        // The geometry is real and stays on screen; only this stage failed, and
        // only this stage is retried. Inventing stops here would be a lie.
        setRouteState((s) => failCorridor(s, key, m.ribbon_corridor_failed()));
      }
    },
    [favoriteIds, placeAlongRoute],
  );

  const computeRoute = useCallback(
    async (from: GeoPoint, to: GeoPoint, endpoints: RouteEndpoints) => {
      const key = routeKey(from, to, { source: sourceId, avoidMotorway, avoidToll, vehicle });
      const reqId = ++routeReq.current;
      onCompute();
      setRouteState((s) => beginGeometry(s, key));

      let route: Route;
      try {
        // Forced offline: the routing engine is never asked. The demo source
        // computes locally and stays exempt, here as everywhere.
        if (isForcedOffline() && sourceId !== 'demo') throw new Error('forced offline');
        route = await getProviders(sourceId).route.getRoute(from, to, {
          avoidMotorway,
          avoidToll,
          vehicle,
        });
      } catch {
        if (reqId !== routeReq.current) return;
        // An honest error, never a substitution: the demo provider would
        // hand back a straight interpolated line and invented stops here.
        const why = isOffline() ? m.route_error_offline() : m.route_error_unavailable();
        setRouteState((s) => failGeometry(s, key, why));
        return;
      }
      if (reqId !== routeReq.current) return;
      markRoute('route:geometry');
      setRouteState((s) =>
        commitGeometry(s, key, route, endpoints, {
          from, to, source: sourceId, avoidMotorway, avoidToll, vehicle,
        }),
      );

      await runCorridor(key, route, sourceId, reqId);
    },
    [avoidMotorway, avoidToll, onCompute, runCorridor, sourceId, vehicle],
  );

  // The travel matrix, the pipeline's third stage.
  // Road legs for the fuel-stop plan: origin → stations → destination in ONE
  // matrix request — never one routing call per station. While it loads or
  // when it fails, the plan selectors run on the geometric estimate instead
  // (flagged `estimated`), so the timeline always has an answer. This effect
  // drives the stage's transitions; the pipeline owns their guards.
  const matrixKeyRef = useRef<string | null>(null);
  const matrixTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Only an unmount clears the pending call: the effect reruns on state the key
  // does not depend on, and a per-run cleanup would cancel a scheduled request
  // that the next run then skips as « same key », leaving it never sent.
  useEffect(() => () => clearTimeout(matrixTimer.current), []);
  useEffect(() => {
    const route = routeState.route;
    // The STANDING trip's points and options, never the form's: a departure
    // picked (or an avoid chip toggled) over a finished route describes the
    // next trip, and reading it here would measure this corridor from there.
    const trip = routeState.trip;
    if (!route || routeState.stations.length === 0 || !trip) {
      matrixKeyRef.current = null;
      clearTimeout(matrixTimer.current);
      setRouteState((s) => matrixBlocked(s, 'idle'));
      // A corridor that answered empty is a final answer too: the plan stands
      // on what it has, and nothing further will land.
      if (route && trip && routeState.corridor === 'ready') markRoute('route:plan');
      return;
    }
    const { avoidMotorway, avoidToll, vehicle } = trip;
    const provider = getProviders(trip.source).route;
    const candidates = planCandidatesFor(
      routeState,
      fuel,
      { tank, consumption, startTankPct },
      plannedStops,
      provider.travelMatrixMaxPoints,
      { hoursAt, departAt },
    );
    const getTravelMatrix = provider.getTravelMatrix?.bind(provider);
    if (!getTravelMatrix || !candidates.length) {
      // Nothing to measure and nothing to retry — a source without a matrix
      // backend is not a failure, and neither is a corridor with no candidate.
      // Either way the estimated legs ARE the final answer for this corridor.
      matrixKeyRef.current = null;
      clearTimeout(matrixTimer.current);
      setRouteState((s) => matrixBlocked(s, getTravelMatrix ? 'idle' : 'unsupported'));
      if (routeState.corridor === 'ready') markRoute('route:plan');
      return;
    }
    const key = travelMatrixKey(
      trip.source,
      trip.from,
      trip.to,
      candidates.map((c) => c.station.id),
      { avoidMotorway, avoidToll, vehicle },
    );
    if (matrixKeyRef.current === key) return;
    matrixKeyRef.current = key;
    setRouteState((s) => beginMatrix(s, key));
    const points: GeoPoint[] = [
      trip.from,
      ...candidates.map((c) => ({ lat: c.station.lat, lng: c.station.lng })),
      trip.to,
    ];
    // Public routing servers rate-limit, and a 429 is transient — but the key
    // stays put on failure, so nothing would ever ask again for this candidate
    // set: one flaky response would pin the plan to estimated legs until the
    // user happened to change something. Retry a bounded number of times with
    // a widening gap, then settle on `error`.
    const attempt = (n: number) => {
      if (matrixKeyRef.current !== key) return;
      // Forced offline: the plan settles on estimated legs without a request.
      // The key stays put, exactly like exhausted retries — the next plan
      // input change re-keys the stage and measures again.
      if (isForcedOffline() && trip.source !== 'demo') {
        setRouteState((s) => failMatrix(s, key));
        markRoute('route:plan');
        return;
      }
      getTravelMatrix(points, { avoidMotorway, avoidToll, vehicle })
        .then((cells) => {
          if (matrixKeyRef.current !== key) return;
          setRouteState((s) => commitMatrix(s, key, cells));
          markRoute('route:plan');
        })
        .catch((err: unknown) => {
          if (matrixKeyRef.current !== key) return;
          // A request the backend refuses by design is not an outage: no
          // retry, and `unsupported` rather than `error`.
          if (err instanceof TravelMatrixUnsupportedError) {
            setRouteState((s) => declineMatrix(s, key));
            markRoute('route:plan');
            return;
          }
          if (n < MATRIX_RETRIES) {
            matrixTimer.current = setTimeout(() => attempt(n + 1), MATRIX_RETRY_BASE_MS * 2 ** n);
            return;
          }
          setRouteState((s) => failMatrix(s, key));
          markRoute('route:plan');
        });
    };
    // Settle before calling. The departure tank is a SLIDER: every step re-thins
    // the corridor, and each set it lands on would otherwise be a matrix request
    // against a public, rate-limited server — a drag would issue a dozen and
    // keep only the last. The plan runs on the geometric estimate until the call
    // returns, exactly as it does while loading.
    clearTimeout(matrixTimer.current);
    matrixTimer.current = setTimeout(() => attempt(0), MATRIX_DEBOUNCE_MS);
  }, [routeState, fuel, tank, consumption, startTankPct, plannedStops, hoursAt, departAt]);

  const retryCorridor = useCallback(() => {
    const { route, key, trip } = routeState;
    // While another trip is computed, a retry for the one still on screen
    // would take its place as the latest request, and the new one be dropped
    if (!route || !key || !trip || !corridorRetryable(routeState)) return;
    const reqId = ++routeReq.current;
    beginRouteTiming();
    setRouteState((s) => beginCorridor(s, key));
    void runCorridor(key, route, trip.source, reqId);
  }, [routeState, runCorridor]);

  const refreshTripPrices = useCallback(() => {
    const { route, key, trip } = routeState;
    if (!route || !key || !trip || !refreshable(routeState)) return;
    // Not even asked: the age then says why these are the ones shown
    if (isOffline()) {
      setRouteState((s) => failRefresh(s, key));
      return;
    }
    const reqId = ++routeReq.current;
    setRouteState((s) => beginRefresh(s, key));
    void runCorridor(key, route, trip.source, reqId, true);
  }, [routeState, runCorridor]);

  // A trip left open: its prices are read again on the way back to it, past the
  // limit the map uses. Never while it is read, which would move the plan.
  const refreshIfDue = useRef(() => {});
  refreshIfDue.current = () => {
    if (!onScreen || document.hidden) return;
    if (refreshDue(routeState, Date.now(), STALE_MS)) refreshTripPrices();
  };
  useEffect(() => {
    if (onScreen) refreshIfDue.current();
  }, [onScreen]);
  useEffect(() => {
    const check = () => refreshIfDue.current();
    document.addEventListener('visibilitychange', check);
    const offConnectivity = onConnectivityChange(check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      offConnectivity();
    };
  }, []);

  return { routeState, computeRoute, retryCorridor, refreshTripPrices };
}
