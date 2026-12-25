// Real routing.
// – Default: OSRM public demo (fast, but its car profile has no exclusions),
//   backed up by Valhalla when it fails or is slow to answer.
// – « Avoid motorways / tolls »: Valhalla (FOSSGIS public server), whose
//   costing options support use_highways / use_tolls.
import { crossingsOf } from '../../lib/crossings';
import { IS_DEV } from '../../lib/env';
import { haversineKm, type GeoPoint, roundPoint } from '../../lib/geo';
import { TtlLru } from '../../lib/lru';
import { TravelMatrixUnsupportedError } from '../types';
import type { Crossing, ReachInfo, Route, RouteOptions, RouteProvider } from '../types';

const OSRM_ROOT = IS_DEV ? '/proxy/osrm' : 'https://router.project-osrm.org';
const OSRM_BASE = OSRM_ROOT + '/route/v1/driving';
const OSRM_TABLE_BASE = OSRM_ROOT + '/table/v1/driving';
const VALHALLA_ROOT = IS_DEV ? '/proxy/valhalla' : 'https://valhalla1.openstreetmap.de';
const VALHALLA_BASE = VALHALLA_ROOT + '/route';
const VALHALLA_MATRIX_BASE = VALHALLA_ROOT + '/sources_to_targets';
const TIMEOUT_MS = 12000;
/** The route waits for its ferries, which it can do without */
const CROSSINGS_TIMEOUT_MS = 4000;
/**
 * Hard ceiling one travel-matrix call may carry, whichever backend answers: the
 * FOSSGIS Valhalla instance caps matrix locations at 50 per side and OSRM's
 * public demo table accepts more, so the stricter one governs both. The store
 * asks for fewer than this today (MATRIX_MAX_POINTS) — this value is what the
 * SERVER will take, not what we choose to send.
 */
const TRAVEL_MATRIX_MAX_POINTS = 50;
/**
 * The FOSSGIS Valhalla instance also caps the distance between any source and
 * any target of one matrix call (straight line, checked before routing): past
 * it the whole request is refused with HTTP 400, error_code 154 (« Path
 * distance exceeds the max distance limit: 150000 meters »). The square matrix
 * always holds origin→destination, so a longer trip can never be answered.
 */
export const VALHALLA_MATRIX_MAX_KM = 150;
const VALHALLA_DISTANCE_LIMIT_CODE = 154;

/**
 * How far an engine may move a point to the road it starts from. OSRM moves an
 * end it cannot link to the other one onto the nearest road it can, across the
 * sea when the point is on an island: past this the answer is about another place.
 */
const MAX_MOVED_KM = 5;

// ── OSRM ─────────────────────────────────────────────────────────────────────
interface OsrmWaypoint {
  /** Metres from the point asked to the road */
  distance?: number;
}

const isMoved = (p: OsrmWaypoint | undefined) => (p?.distance ?? 0) > MAX_MOVED_KM * 1000;

interface OsrmResponse {
  code?: string;
  waypoints?: OsrmWaypoint[];
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: { coordinates?: unknown };
    legs?: Array<{ steps?: Array<{ mode?: string; distance?: number; duration?: number }> }>;
  }>;
}

/** Two neighbouring points of a road's line are 3 km apart at most; those of a
    ferry of more than 15 km, 5 at least (measured on twelve trips) */
const SEA_HOP_KM = 4;

/** The ferries of a route, for one more request: the steps weigh as much as the line */
async function osrmCrossings(coords: string, polyline: GeoPoint[]): Promise<Crossing[]> {
  if (!polyline.some((p, i) => i > 0 && haversineKm(polyline[i - 1], p) > SEA_HOP_KM)) return [];
  const res = await fetch(`${OSRM_BASE}/${coords}?overview=false&steps=true&alternatives=false`, {
    signal: AbortSignal.timeout(CROSSINGS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const json = (await res.json()) as OsrmResponse;
  const steps = json.routes?.[0]?.legs?.flatMap((leg) => leg.steps ?? []) ?? [];
  return crossingsOf(
    steps.map((s) => ({
      ferry: s.mode === 'ferry',
      km: (s.distance ?? 0) / 1000,
      min: (s.duration ?? 0) / 60,
    })),
  );
}

/** The routes whose request for ferries got no answer: not to be kept */
const ferriesUnknown = new WeakSet<Route>();

/** Without an answer the ferries count as road, for this trip alone */
async function withCrossings(route: Route, ask: () => Promise<Crossing[]>): Promise<Route> {
  try {
    const crossings = await ask();
    return crossings.length ? { ...route, crossings } : route;
  } catch {
    ferriesUnknown.add(route);
    return route;
  }
}

async function osrmRoute(from: GeoPoint, to: GeoPoint): Promise<Route> {
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const url = `${OSRM_BASE}/${coords}?overview=full&geometries=geojson&alternatives=false`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const json = (await res.json()) as OsrmResponse;
  const route = json.routes?.[0];
  if (json.code !== 'Ok' || !route) throw new Error(`OSRM code ${json.code ?? 'unknown'}`);
  if (json.waypoints?.some(isMoved)) throw new Error('OSRM: an end is far from any road');

  const rawCoords = route.geometry?.coordinates;
  const polyline: GeoPoint[] = [];
  if (Array.isArray(rawCoords)) {
    for (const c of rawCoords) {
      if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
        polyline.push({ lat: c[1], lng: c[0] });
      }
    }
  }
  if (!polyline.length) throw new Error('OSRM empty geometry');

  return withCrossings(
    {
      distanceKm: (route.distance ?? 0) / 1000,
      durationMin: (route.duration ?? 0) / 60,
      polyline,
    },
    () => osrmCrossings(coords, polyline),
  );
}

// ── OSRM table (one-to-many road distances) ──────────────────────────────────
interface OsrmTableResponse {
  code?: string;
  durations?: Array<Array<number | null>>;
  distances?: Array<Array<number | null>>;
  sources?: OsrmWaypoint[];
  destinations?: OsrmWaypoint[];
}

async function osrmReachMatrix(
  from: GeoPoint,
  targets: GeoPoint[],
): Promise<Array<ReachInfo | null>> {
  if (!targets.length) return [];
  // 5 decimals ≈ 1 m — keeps the URL short with dozens of coordinates
  const coords = [from, ...targets]
    .map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`)
    .join(';');
  const url = `${OSRM_TABLE_BASE}/${coords}?sources=0&annotations=duration,distance`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const json = (await res.json()) as OsrmTableResponse;
  // Row 0 covers every coordinate, origin included — targets start at column 1
  const durations = json.durations?.[0];
  const distances = json.distances?.[0];
  if (json.code !== 'Ok' || !durations || !distances)
    throw new Error(`OSRM table code ${json.code ?? 'unknown'}`);
  const originMoved = isMoved(json.sources?.[0]);
  return targets.map((_, i) => {
    if (originMoved || isMoved(json.destinations?.[i + 1])) return null;
    const meters = distances[i + 1];
    const seconds = durations[i + 1];
    return meters != null && seconds != null
      ? { distanceKm: meters / 1000, durationMin: seconds / 60 }
      : null;
  });
}

// ── OSRM table (full square matrix for the route fuel-stop plan) ─────────────
async function osrmTravelMatrix(points: GeoPoint[]): Promise<Array<Array<ReachInfo | null>>> {
  if (!points.length) return [];
  const coords = points.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  // No sources/destinations restriction: every point is source AND target
  const url = `${OSRM_TABLE_BASE}/${coords}?annotations=duration,distance`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const json = (await res.json()) as OsrmTableResponse;
  const { durations, distances } = json;
  if (json.code !== 'Ok' || !durations || !distances)
    throw new Error(`OSRM table code ${json.code ?? 'unknown'}`);
  // Any point: they all move together, to where one road links them
  if (json.sources?.some(isMoved)) {
    throw new TravelMatrixUnsupportedError('OSRM matrix: a point is far from any road');
  }
  return points.map((_, i) =>
    points.map((_, j) => {
      const meters = distances[i]?.[j];
      const seconds = durations[i]?.[j];
      return meters != null && seconds != null
        ? { distanceKm: meters / 1000, durationMin: seconds / 60 }
        : null;
    }),
  );
}

// ── Valhalla ─────────────────────────────────────────────────────────────────
/**
 * Decode a Valhalla shape string (Google polyline, 1e-6 precision)
 * @internal exported for unit tests
 */
export function decodePolyline6(encoded: string): GeoPoint[] {
  const out: GeoPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1] as const) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    out.push({ lat: lat / 1e6, lng: lng / 1e6 });
  }
  return out;
}

interface ValhallaResponse {
  trip?: {
    summary?: { length?: number; time?: number; has_ferry?: boolean };
    legs?: Array<{
      shape?: string;
      maneuvers?: Array<{ type?: number; length?: number; time?: number }>;
    }>;
  };
}

/** Costing profile + options shared by the route and matrix calls */
function valhallaCosting(opts: RouteOptions): {
  costing: string;
  costing_options: Record<string, Record<string, number>>;
} {
  const costing = opts.vehicle === 'motorcycle' ? 'motorcycle' : 'auto';
  return {
    costing,
    costing_options: {
      [costing]: {
        ...(opts.avoidMotorway ? { use_highways: 0 } : {}),
        ...(opts.avoidToll ? { use_tolls: 0 } : {}),
      },
    },
  };
}

/** The maneuver that boards a ferry, and lasts as long as it does */
const VALHALLA_FERRY_ENTER = 28;

async function valhallaCrossings(body: object): Promise<Crossing[]> {
  const asked = JSON.stringify({ ...body, directions_type: 'maneuvers' });
  const res = await fetch(`${VALHALLA_BASE}?json=${encodeURIComponent(asked)}`, {
    signal: AbortSignal.timeout(CROSSINGS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Valhalla HTTP ${res.status}`);
  const json = (await res.json()) as ValhallaResponse;
  const maneuvers = json.trip?.legs?.flatMap((leg) => leg.maneuvers ?? []) ?? [];
  return crossingsOf(
    maneuvers.map((s) => ({
      ferry: s.type === VALHALLA_FERRY_ENTER,
      km: s.length ?? 0,
      min: (s.time ?? 0) / 60,
    })),
  );
}

async function valhallaRoute(from: GeoPoint, to: GeoPoint, opts: RouteOptions): Promise<Route> {
  const body = {
    locations: [
      { lat: from.lat, lon: from.lng },
      { lat: to.lat, lon: to.lng },
    ],
    ...valhallaCosting(opts),
    directions_type: 'none',
  };
  const url = `${VALHALLA_BASE}?json=${encodeURIComponent(JSON.stringify(body))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Valhalla HTTP ${res.status}`);
  const json = (await res.json()) as ValhallaResponse;
  const trip = json.trip;
  if (!trip?.summary || !trip.legs?.length) throw new Error('Valhalla empty trip');

  const polyline = trip.legs.flatMap((leg) => (leg.shape ? decodePolyline6(leg.shape) : []));
  if (!polyline.length) throw new Error('Valhalla empty shape');
  if (
    haversineKm(polyline[0], from) > MAX_MOVED_KM ||
    haversineKm(polyline[polyline.length - 1], to) > MAX_MOVED_KM
  ) {
    throw new Error('Valhalla: an end is far from any road');
  }

  const { length, time, has_ferry } = trip.summary;
  const route = { distanceKm: length ?? 0, durationMin: (time ?? 0) / 60, polyline };
  return has_ferry ? withCrossings(route, () => valhallaCrossings(body)) : route;
}

// ── Valhalla sources_to_targets (matrix for avoid-options / motorcycle) ──────
// Official matrix endpoint of the same public FOSSGIS instance the route call
// uses — distances come back in km, times in seconds; unroutable pairs carry
// null fields. https://valhalla.github.io/valhalla/api/matrix/api-reference/
interface ValhallaMatrixResponse {
  sources_to_targets?: Array<Array<{ distance?: number | null; time?: number | null }>>;
}

/** true when some pair of `points` is farther apart than the matrix limit */
function exceedsValhallaMatrixLimit(points: GeoPoint[]): boolean {
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (haversineKm(points[i], points[j]) > VALHALLA_MATRIX_MAX_KM) return true;
    }
  }
  return false;
}

async function valhallaTravelMatrix(
  points: GeoPoint[],
  opts: RouteOptions,
): Promise<Array<Array<ReachInfo | null>>> {
  if (!points.length) return [];
  // A request known to exceed the limit is never sent: it is a guaranteed
  // 400, and so is each of its retries.
  if (exceedsValhallaMatrixLimit(points)) {
    throw new TravelMatrixUnsupportedError('Valhalla matrix distance limit');
  }
  const locations = points.map((p) => ({ lat: p.lat, lon: p.lng }));
  const body = {
    sources: locations,
    targets: locations,
    ...valhallaCosting(opts),
    units: 'kilometers',
  };
  const url = `${VALHALLA_MATRIX_BASE}?json=${encodeURIComponent(JSON.stringify(body))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 400) {
    // The server's own measure of the same limit wins over our pre-check.
    const err = (await res.json().catch(() => null)) as { error_code?: number } | null;
    if (err?.error_code === VALHALLA_DISTANCE_LIMIT_CODE) {
      throw new TravelMatrixUnsupportedError('Valhalla matrix distance limit');
    }
  }
  if (!res.ok) throw new Error(`Valhalla HTTP ${res.status}`);
  const json = (await res.json()) as ValhallaMatrixResponse;
  const rows = json.sources_to_targets;
  if (!rows || rows.length !== points.length) throw new Error('Valhalla matrix shape');
  return rows.map((row) =>
    points.map((_, j) => {
      const cell = row[j];
      return cell && cell.distance != null && cell.time != null
        ? { distanceKm: cell.distance, durationMin: cell.time / 60 }
        : null;
    }),
  );
}

// ── Provider ─────────────────────────────────────────────────────────────────
// A route is a heavy answer (a full polyline) to a question the user asks
// again and again: toggling « Avoid motorways » back and forth, coming
// back to a trip after a detour through the map. The memo is module-level so
// every bundle sharing this provider shares it; session-scoped, because a
// route is only worth reusing as long as the traffic-free estimate behind it
// still resembles reality. Ten trips is more than a session revisits.
const ROUTE_MAX_ENTRIES = 10;
const ROUTE_TTL_MS = 30 * 60_000;
const routeMemo = new TtlLru<Route>(ROUTE_MAX_ENTRIES, ROUTE_TTL_MS);

/** 4 decimals ≈ 11 m — finer than any pin the user can place by hand */
function routeKey(from: GeoPoint, to: GeoPoint, opts: RouteOptions): string {
  return [
    from.lat.toFixed(4),
    from.lng.toFixed(4),
    to.lat.toFixed(4),
    to.lng.toFixed(4),
    opts.vehicle ?? 'car',
    opts.avoidMotorway ? 'nomw' : '',
    opts.avoidToll ? 'notoll' : '',
  ].join('|');
}

/**
 * How long OSRM gets on its own before Valhalla is asked too. The public demo
 * server answers a route in well under a second when it is well, and hangs or
 * refuses when it is not — which is often enough that « is the routing API
 * up? » was a question the app made its user ask.
 */
const BACKUP_AFTER_MS = 3500;

/**
 * The plain-car route, from OSRM — with Valhalla standing in when OSRM fails
 * or is slow to answer. The first engine to answer wins; the two disagree on a
 * trip by a few minutes at most, which is nothing next to no itinerary at all.
 * Only when both fail does the call fail, on OSRM's own error.
 */
function osrmRouteWithBackup(from: GeoPoint, to: GeoPoint, opts: RouteOptions): Promise<Route> {
  return new Promise<Route>((resolve, reject) => {
    let primaryError: unknown;
    let primaryFailed = false;
    let backupFailed = false;
    let backupStarted = false;
    const fail = () => {
      if (primaryFailed && backupFailed) reject(primaryError);
    };
    const startBackup = () => {
      if (backupStarted) return;
      backupStarted = true;
      clearTimeout(timer);
      valhallaRoute(from, to, opts).then(resolve, () => {
        backupFailed = true;
        fail();
      });
    };
    const timer = setTimeout(startBackup, BACKUP_AFTER_MS);
    osrmRoute(from, to).then(
      (route) => {
        clearTimeout(timer);
        resolve(route);
      },
      (err: unknown) => {
        primaryError = err;
        primaryFailed = true;
        startBackup();
        fail();
      },
    );
  });
}

/** An end of a trip as the routing servers get it: the right street, not the door */
const asked = (p: GeoPoint) => roundPoint(p, 4);

export class RealRouteProvider implements RouteProvider {
  async getRoute(from: GeoPoint, to: GeoPoint, options: RouteOptions = {}): Promise<Route> {
    const key = routeKey(from, to, options);
    const hit = routeMemo.get(key);
    if (hit) return hit;
    const [a, b] = [asked(from), asked(to)];
    // Valhalla handles everything OSRM's demo profile can't: road-class /
    // toll avoidance and the motorcycle profile.
    const route =
      options.avoidMotorway || options.avoidToll || options.vehicle === 'motorcycle'
        ? await valhallaRoute(a, b, options)
        : await osrmRouteWithBackup(a, b, options);
    if (!ferriesUnknown.has(route)) routeMemo.set(key, route);
    return route;
  }

  // Road-class / vehicle nuances shift a short hop by seconds, not km — the
  // plain car profile is accurate enough for every profile here.
  getReachMatrix(from: GeoPoint, targets: GeoPoint[]): Promise<Array<ReachInfo | null>> {
    return osrmReachMatrix(asked(from), targets);
  }

  readonly travelMatrixMaxPoints = TRAVEL_MATRIX_MAX_POINTS;

  // Same split as getRoute, so the matrix legs live on the same cost model as
  // the route they annotate: Valhalla when an avoid option or the motorcycle
  // profile is on, OSRM's table endpoint otherwise. The first and last points
  // are the ends of the trip, the others are stations.
  getTravelMatrix(
    points: GeoPoint[],
    options: RouteOptions = {},
  ): Promise<Array<Array<ReachInfo | null>>> {
    const sent = points.map((p, i) => (i === 0 || i === points.length - 1 ? asked(p) : p));
    if (options.avoidMotorway || options.avoidToll || options.vehicle === 'motorcycle') {
      return valhallaTravelMatrix(sent, options);
    }
    return osrmTravelMatrix(sent);
  }
}
