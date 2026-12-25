// Candidate selection for the fuel-stop optimizer, and the geometric fallback
// travel model used when no routing matrix can be obtained.
//
// The matrix call is the scarce resource: public servers cap table sizes, so
// only a bounded, geographically distributed subset of the corridor stations
// can get measured road legs. The selection here is deterministic and favours
// coverage over global price order — a cluster of cheap stations near the
// destination must never evict every reachable station near the departure.
import { drivenKm, minutesBetween } from './crossings';
import { cumulativeKm, haversineKm, nearestOnPolyline, pointAtKm } from './geo';
import type { Route, RouteStation, Station } from '../data/types';
import {
  CROW_ROAD_FACTOR,
  VALUE_OF_TIME_CENTS_PER_MIN,
  priceMilliPerLitre,
} from './fuelEconomics';
import type { PlanQuality, TravelLeg } from './routeOptimizer';

/** Off-route access speed of the estimated model (~40 km/h local roads) */
const OFF_ROUTE_MIN_PER_KM = 1.5;

/** Estimated access to a station, there and back: crow-flies lifted to the
    road scale, at local-road speed. None for one beside the road. */
const detourMinutes = (offRouteKm: number): number =>
  offRouteKm < 0.4 ? 0 : offRouteKm * CROW_ROAD_FACTOR * OFF_ROUTE_MIN_PER_KM * 2;

/** How far from its port a station still serves a ferry */
const PORT_KM = 10;

/**
 * Project a corridor onto the route: km along it (on the route's OWN distance
 * scale — a simplified polyline measures shorter than the road distance it
 * claims, and the autonomy limit is on road km) and crow-flies km off it.
 *
 * Measuring a station against the line is sublinear in its vertices (see the
 * polyline index in lib/geo), but a corridor still holds a thousand of them
 * and every recompute would pay for all of them again — so this runs EXACTLY
 * ONCE per corridor, when the route loads, and `selectRouteCandidates` reads
 * the stored fields instead of measuring anything.
 *
 * A station nearest to the line of a ferry is reached from the port closest to
 * it; one far from both is only passed at sea, and left out.
 */
export function projectCorridor(route: Route, stations: readonly Station[]): RouteStation[] {
  const cum = cumulativeKm(route.polyline);
  const polyLen = cum[cum.length - 1] || 1;
  const scale = route.distanceKm > 0 ? route.distanceKm / polyLen : 1;
  return stations.flatMap((st) => {
    const near = nearestOnPolyline({ lat: st.lat, lng: st.lng }, route.polyline, cum);
    const ferry = route.crossings?.find(
      (c) => near.alongKm * scale > c.fromKm && near.alongKm * scale < c.toKm,
    );
    if (ferry) {
      const [port] = [ferry.fromKm, ferry.toKm]
        .map((km) => ({ km, distKm: haversineKm(st, pointAtKm(route.polyline, cum, km / scale)) }))
        .sort((a, b) => a.distKm - b.distKm);
      if (port.distKm > PORT_KM) return [];
      near.alongKm = port.km / scale;
      near.distKm = port.distKm;
    }
    return {
      ...st,
      kmAlong: near.alongKm * scale,
      offRouteKm: near.distKm,
      // The display fallback until routed legs exist
      detourMin: near.distKm < 0.4 ? 0 : Math.max(1, Math.round(detourMinutes(near.distKm))),
    };
  });
}

/** A station projected onto the route, priced, ready for the matrix call */
export interface RouteCandidate {
  station: RouteStation;
  /** km along the route at the nearest point of the polyline, on the route's own
      distance scale (demo polylines are straight lines shorter than the
      claimed road distance — the scale keeps both on the same axis) */
  projectionKm: number;
  /** crow-flies km from the station to the route */
  offRouteKm: number;
  /** Selected-fuel price, integer milli-euros per litre */
  priceMilli: number;
}

export interface CandidateOptions {
  /** Hard cap — what one matrix call can measure, minus origin & destination */
  maxCandidates: number;
  /** Usable km from the departure fuel — the first mandatory stopping window */
  firstWindowKm: number;
  /** User-picked stops that must survive the thinning when possible */
  requiredIds?: readonly string[];
  /**
   * Not a stop to propose, `minute` minutes after the departure, while another
   * will do (closed, price outdated). It only takes a place no other one
   * wants: these are cheap as often as not, and at night the closed ones
   * would fill the whole set.
   */
  isHeldBackAt?: (s: RouteStation, minute: number) => boolean;
}

/** Stations glued to the very ends of the route are not stops, they are noise */
const EDGE_MARGIN_KM = 1;
/** The one total order of the module: progress along the route, then id */
const byRoute = (a: RouteCandidate, b: RouteCandidate) =>
  a.projectionKm - b.projectionKm || (a.station.id < b.station.id ? -1 : 1);
/** Aimed bucket width — a bucket per ~50 km of route, bounded below */
const BUCKET_TARGET_KM = 50;
const MAX_BUCKETS = 12;
/** Reachable-from-departure stations always kept (best value first) */
const FIRST_WINDOW_KEEP = 4;
/** What a stop is taken to buy when stations are compared before any plan */
const TYPICAL_FILL_LITRES = 30;

/** What stopping there comes to, in cents: the fuel and the minutes of the detour */
const stopCostCents = (c: RouteCandidate): number =>
  (c.priceMilli * TYPICAL_FILL_LITRES) / 10 +
  detourMinutes(c.offRouteKm) * VALUE_OF_TIME_CENTS_PER_MIN;
/** ~110 m grid — two pumps this close at the same price are one candidate */
const DEDUPE_DECIMALS = 3;

/**
 * Pick the candidate set for one matrix call. Deterministic: same inputs,
 * same output, always ordered by (projectionKm, id).
 *
 * `stations` arrive ALREADY projected — `kmAlong` and `offRouteKm` are measured
 * once when the corridor loads (see `loadRoute`). This function runs inside a
 * selector, on every store update: it reads those fields and must stay
 * O(stations log stations), never measure against the polyline again.
 *
 * `priceOf` injects the effective-fuel logic (SP95-for-E10 etc.) so this
 * module stays free of catalog knowledge; stations it returns undefined for
 * are excluded — a missing price is never replaced by a fake large one.
 */
export function selectRouteCandidates(
  route: Route,
  stations: readonly RouteStation[],
  priceOf: (s: RouteStation) => { value: number; updatedAt?: string } | undefined,
  opts: CandidateOptions,
): RouteCandidate[] {
  if (opts.maxCandidates <= 0) return [];

  // Price + filter (the projection already happened at load)
  const all: RouteCandidate[] = [];
  for (const s of stations) {
    const price = priceOf(s);
    if (price == null) continue;
    if (s.kmAlong <= EDGE_MARGIN_KM || s.kmAlong >= route.distanceKm - EDGE_MARGIN_KM) continue;
    all.push({
      station: s,
      projectionKm: s.kmAlong,
      offRouteKm: s.offRouteKm,
      priceMilli: priceMilliPerLitre(price.value),
    });
  }

  const heldBack = new Set<string>();
  if (opts.isHeldBackAt) {
    for (const c of all) {
      const minute = minutesBetween(route, 0, c.projectionKm);
      if (opts.isHeldBackAt(c.station, minute)) heldBack.add(c.station.id);
    }
  }
  const heldBackRank = (c: RouteCandidate) => (heldBack.has(c.station.id) ? 1 : 0);

  // Deduplicate near-identical stations (same ~110 m cell, same price)
  const cellOf = (c: RouteCandidate) =>
    `${c.station.lat.toFixed(DEDUPE_DECIMALS)},${c.station.lng.toFixed(DEDUPE_DECIMALS)},${c.priceMilli}`;
  const byCell = new Map<string, RouteCandidate>();
  for (const c of all) {
    const cur = byCell.get(cellOf(c));
    const rank = cur ? heldBackRank(c) - heldBackRank(cur) : 0;
    if (!cur || rank < 0 || (rank === 0 && c.station.id < cur.station.id)) byCell.set(cellOf(c), c);
  }
  // Route order up front: every step below then thins a deterministic list,
  // whatever order the corridor arrived in.
  const deduped = [...byCell.values()].sort(byRoute);

  /** Open or unknown first, then what the stop comes to: a bargain far from the
      road must not take the place of a pump as good beside it. At the same cost
      the cheapest, then the closest to the road, which is all that tells apart
      the stations of a country with one price for all. */
  const byValue = (a: RouteCandidate, b: RouteCandidate) =>
    heldBackRank(a) - heldBackRank(b) ||
    stopCostCents(a) - stopCostCents(b) ||
    a.priceMilli - b.priceMilli ||
    a.offRouteKm - b.offRouteKm ||
    (a.station.id < b.station.id ? -1 : 1);

  const picked = new Map<string, RouteCandidate>();
  const take = (c: RouteCandidate) => picked.set(c.station.id, c);

  // 1. The first mandatory stopping window: with a low departure tank these
  //    are the only stations that can ever start a plan — keep the best
  //    reachable ones ahead of any bucket fill.
  const reachableFirst = deduped
    .filter((c) => c.projectionKm + c.offRouteKm * CROW_ROAD_FACTOR <= opts.firstWindowKm)
    .sort(byValue);
  for (const c of reachableFirst.slice(0, FIRST_WINDOW_KEEP)) {
    if (picked.size >= opts.maxCandidates) break;
    take(c);
  }

  // 2. Distance buckets along the route, filled round-robin: best value
  //    first, with each bucket's closest-to-route station promoted for the
  //    trips that want the least detour.
  const bucketCount = Math.max(1, Math.min(MAX_BUCKETS, Math.ceil(route.distanceKm / BUCKET_TARGET_KM)));
  const bucketWidth = route.distanceKm / bucketCount;
  const buckets: RouteCandidate[][] = Array.from({ length: bucketCount }, () => []);
  for (const c of deduped) {
    buckets[Math.min(bucketCount - 1, Math.floor(c.projectionKm / bucketWidth))].push(c);
  }
  const bucketQueues = buckets.map((list) => {
    const queue = [...list].sort(byValue);
    const closest = [...list].sort(
      (a, b) =>
        heldBackRank(a) - heldBackRank(b) ||
        a.offRouteKm - b.offRouteKm || (a.station.id < b.station.id ? -1 : 1),
    )[0];
    // Promote the on-route option into the bucket's first two picks
    if (closest && queue.indexOf(closest) > 1) {
      queue.splice(queue.indexOf(closest), 1);
      queue.splice(1, 0, closest);
    }
    return queue;
  });
  for (let round = 0; picked.size < opts.maxCandidates; round++) {
    let added = false;
    for (const queue of bucketQueues) {
      if (picked.size >= opts.maxCandidates) break;
      // Skip entries already taken by earlier steps
      while (queue.length && picked.has(queue[0].station.id)) queue.shift();
      const next = queue.shift();
      if (next) {
        take(next);
        added = true;
      }
    }
    if (!added) break;
  }

  // 3. The stops the user picked, last: the set is the one the strategy plans
  //    on without them, so a pick already in it leaves the plan and its road
  //    legs as they are. Another takes the slot of its twin of the same cell,
  //    else of the last station taken. Never past the cap: `maxCandidates` is
  //    what one matrix call can measure, and overflowing it makes the PROVIDER
  //    reject the request, which would degrade the whole plan to estimated
  //    legs. Pins beyond it are dropped in route order, so the caller reports
  //    them as unplannable.
  const required = new Set(opts.requiredIds ?? []);
  const pins = all
    .filter((c) => required.has(c.station.id))
    .sort(byRoute)
    .slice(0, opts.maxCandidates);
  const pinned = new Set(pins.map((c) => c.station.id));
  for (const pin of pins) {
    if (picked.has(pin.station.id)) continue;
    const replaceable = [...picked.values()].filter((c) => !pinned.has(c.station.id));
    const twin = replaceable.find((c) => cellOf(c) === cellOf(pin));
    const out = twin ?? (picked.size >= opts.maxCandidates ? replaceable[replaceable.length - 1] : undefined);
    if (out) picked.delete(out.station.id);
    take(pin);
  }

  return [...picked.values()].sort(byRoute);
}

// ── Travel legs ──────────────────────────────────────────────────────────────

/** Every leg the optimizer needs, plus where the numbers came from */
export interface PlanLegs {
  direct: TravelLeg;
  origin: Array<TravelLeg | null>;
  destination: Array<TravelLeg | null>;
  between: Array<Array<TravelLeg | null>>;
  quality: PlanQuality;
}

/**
 * Geometric fallback when no road matrix can be obtained (offline demo,
 * matrix request failed, provider without a matrix endpoint). Model: driving
 * between two points on the corridor follows the route between their
 * projections, plus a perpendicular access hop per off-route endpoint —
 * crow-flies lifted by CROW_ROAD_FACTOR at local-road speed. Honest about
 * being an estimate: plans built on it carry quality 'estimated'.
 */
export function estimatePlanLegs(route: Route, candidates: readonly RouteCandidate[]): PlanLegs {
  const accessKm = (c: RouteCandidate) => c.offRouteKm * CROW_ROAD_FACTOR;
  const leg = (fromKm: number, toKm: number, extraKm: number): TravelLeg => ({
    distanceKm: Math.max(0, toKm - fromKm) + extraKm,
    durationMin: minutesBetween(route, fromKm, Math.max(fromKm, toKm)) + extraKm * OFF_ROUTE_MIN_PER_KM,
  });

  return {
    direct: { distanceKm: route.distanceKm, durationMin: route.durationMin },
    origin: candidates.map((c) => leg(0, c.projectionKm, accessKm(c))),
    destination: candidates.map((c) => leg(c.projectionKm, route.distanceKm, accessKm(c))),
    // Forward pairs under the SAME total order the optimizer sorts its graph by
    // — comparing projectionKm alone left two stations at an identical
    // projection unable to chain in either direction, though the solver orders
    // them by id and would happily drive from one to the other.
    between: candidates.map((a) =>
      candidates.map((b) =>
        byRoute(a, b) < 0
          ? leg(a.projectionKm, b.projectionKm, accessKm(a) + accessKm(b))
          : null,
      ),
    ),
    quality: 'estimated',
  };
}

/**
 * Reshape a provider's square matrix over [origin, ...candidates, destination]
 * into optimizer legs. Returns null when the matrix does not match the
 * candidate set (caller falls back to the estimate).
 *
 * The direct trip is the FASTEST road, and the matrix may reach a station by a
 * shorter, slower one. The car could take that road without stopping there, so
 * its fuel is no saving of the stop: no leg counts fewer km than the stretch of
 * the route between its two ends. Durations stay as measured.
 */
export function matrixPlanLegs(
  cells: ReadonlyArray<ReadonlyArray<TravelLeg | null>>,
  candidates: readonly RouteCandidate[],
  route: Route,
): PlanLegs | null {
  const size = candidates.length + 2;
  if (cells.length !== size || cells.some((row) => row.length !== size)) return null;
  const destCol = size - 1;
  // The matrix's own origin→destination keeps every comparison on one scale;
  // the route's figures only step in when that cell is unroutable.
  const direct = cells[0][destCol] ?? {
    distanceKm: route.distanceKm,
    durationMin: route.durationMin,
  };
  const matrixPerRouteKm = route.distanceKm > 0 ? direct.distanceKm / route.distanceKm : 1;
  const kmAt = [0, ...candidates.map((c) => c.projectionKm), route.distanceKm];
  const leg = (from: number, to: number): TravelLeg | null => {
    const cell = cells[from][to];
    if (!cell) return null;
    const stretchKm = (kmAt[to] - kmAt[from]) * matrixPerRouteKm;
    return { ...cell, distanceKm: Math.max(cell.distanceKm, stretchKm) };
  };
  const nodes = candidates.map((_, i) => i + 1);
  return {
    direct,
    origin: nodes.map((i) => leg(0, i)),
    destination: nodes.map((i) => leg(i, destCol)),
    between: nodes.map((i) => nodes.map((j) => leg(i, j))),
    quality: 'routed',
  };
}

/** The legs of a plan without the kilometres made on a ferry. Their minutes stay. */
export function withoutFerries(
  legs: PlanLegs,
  candidates: readonly RouteCandidate[],
  route: Route,
): PlanLegs {
  if (!route.crossings?.length) return legs;
  const end = route.distanceKm;
  const drive = (leg: TravelLeg | null, fromKm: number, toKm: number): TravelLeg | null =>
    leg && {
      ...leg,
      distanceKm: Math.max(0, leg.distanceKm - (toKm - fromKm - drivenKm(route, fromKm, toKm))),
    };
  const at = candidates.map((c) => c.projectionKm);
  return {
    ...legs,
    direct: drive(legs.direct, 0, end)!,
    origin: legs.origin.map((leg, i) => drive(leg, 0, at[i])),
    destination: legs.destination.map((leg, i) => drive(leg, at[i], end)),
    between: legs.between.map((row, i) =>
      row.map((leg, j) => (at[i] < at[j] ? drive(leg, at[i], at[j]) : leg)),
    ),
  };
}
