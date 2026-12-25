// Fuel-stop optimizer — pure, deterministic, React-free.
//
// Given the selected route, the fuel already in the tank and the priced
// candidate stations along the way, compute the refuelling plan (which
// stations, how many litres at each) that best serves the selected strategy.
//
// Model: an ephemeral directed acyclic graph ordered by progress along the
// route — origin → candidate stations → destination — solved by dynamic
// programming over (node, fuel level) states. Fuel is discretized to
// FUEL_UNIT_LITRES; money, time and distance are tracked as integers, so
// every comparison is exact and immune to floating-point noise:
//   - money in 1/20 cent units (one 0.5 L step at priceMilli m€/L costs
//     exactly `priceMilli` such units);
//   - time in tenths of a minute;
//   - distance in hundredths of a km.
//
// Physical totals are computed first; strategy scoring is applied on top and
// never leaks into the displayed monetary amounts. Fuel present at departure
// is a sunk input — it is never priced at any station.
//
// Three objective terms keep the optimum humane:
// - RESIDUAL FUEL CREDIT: fuel still in the tank at the destination is an
//   asset, not waste — the objective credits it at the cheapest candidate
//   price of the route. Without it the solver values arriving empty and
//   spawns absurd 0.5 L top-up stops whose only purpose is to shave the
//   reserve overcarry of a long final leg.
// - STOP COST: the price strategy charges travel time at a token 2 c/min, far
//   too little to make an extra halt hurt, so without a monetary cost per stop
//   a saving of a few cents would justify one. Each stop carries its own time
//   valued at the shared value-of-time (REFUEL_STOP_MIN ×
//   VALUE_OF_TIME_CENTS_PER_MIN ≈ 1.40 €) inside the price objective — the
//   balanced and detour strategies already price the stop through their own
//   time weight.
// - FULL TANK: a trip that needs 6 L makes 17 c/L worth one euro, and the plan
//   would pass a pump the driver fills up at. « Best trade-off » and « Lowest
//   price » also count, at each stop, the gap to the cheapest candidate price
//   over the litres a full tank holds beyond those the trip has to buy. The
//   amount is the same however much the stop buys, so it chooses the pumps and
//   never the litres: counted on what the stop leaves empty, it would reward
//   filling up at a dear pump ahead of a cheap one. Both strategies count it,
//   or « Lowest price » could advise the dearer pump of the two.
// All three shape the RANKING only: displayed totals remain the litres actually
// bought at the pump.
//
// SCALES: `positionKm` orders the graph on the ROUTE's distance axis, while
// every leg comes from the travel matrix, whose own origin→destination cell is
// `direct`. The two disagree slightly (different snapping, different roads), so
// they are never mixed here: positions only ever order nodes and answer « how
// far along », and all distance, time and fuel arithmetic uses legs alone. The
// one place they meet is `matrixPlanLegs`, before the solver: it brings the
// positions to the scale of `direct` and lets no leg be shorter than the
// stretch of the route it covers.
import {
  REFUEL_STOP_MIN,
  RESERVE_FRACTION,
  VALUE_OF_TIME_CENTS_PER_MIN,
  litresForKm,
  speedConsumptionFactor,
  usableRangeKm,
} from './fuelEconomics';

/** Fuel state granularity of the solver (documented precision) */
export const FUEL_UNIT_LITRES = 0.5;

/**
 * Smallest purchase a stop may plan. Forecourts commonly refuse or frown at
 * micro-purchases (and nobody halts for one litre): a stop that buys, buys
 * at least this much — a user-pinned stop may still be a zero-litre halt, and
 * a smaller purchase that fills the tank stands when no plan does without.
 */
export const MIN_PURCHASE_LITRES = 5;

export type RouteStrategy = 'balanced' | 'price' | 'detour';
/** routed = road matrix legs; estimated = geometric fallback legs */
export type PlanQuality = 'routed' | 'estimated';

/** One road leg between two plan nodes, as the matrix (or estimate) measured it */
export interface TravelLeg {
  distanceKm: number;
  durationMin: number;
}

export interface OptimizerStation {
  id: string;
  /** Progress along the baseline route (km) — orders the graph */
  positionKm: number;
  /** Selected-fuel price, integer milli-euros per litre (1.896 €/L → 1896) */
  priceMilli: number;
}

export interface OptimizerInput {
  stations: OptimizerStation[];
  /** origin → destination without any stop, on the same scale as the legs */
  direct: TravelLeg;
  /** origin → station, aligned with `stations` (null = unroutable) */
  originLegs: ReadonlyArray<TravelLeg | null>;
  /** station → destination, aligned with `stations` */
  destinationLegs: ReadonlyArray<TravelLeg | null>;
  /** stationLegs[i][j]: station i → station j (only forward transitions used) */
  stationLegs: ReadonlyArray<ReadonlyArray<TravelLeg | null>>;
  tankLitres: number;
  consumptionLitresPer100Km: number;
  startFuelLitres: number;
  /**
   * Least fuel the plan may reach the destination with (litres) — the user's
   * « Tank on arrival » floor. Absent or 0: only the per-leg reserve applies.
   */
  minDestinationFuelLitres?: number;
  /** Minutes of `direct` on a ferry. Every leg counts driven kilometres only,
      and all of its minutes. */
  ferryMin?: number;
  strategy: RouteStrategy;
  /**
   * Stations the plan MUST stop at (user-picked), by id. With one, any other
   * station is stopped at only when no plan does without.
   */
  requiredStationIds?: readonly string[];
  /**
   * Stations closed when the trip reaches them, by id: stopped at only when
   * no plan does without. A required one is not held back.
   */
  closedStationIds?: readonly string[];
  quality: PlanQuality;
}

export interface PlannedFuelStop {
  stationId: string;
  positionKm: number;
  priceMilli: number;
  arrivalFuelLitres: number;
  purchasedLitres: number;
  departureFuelLitres: number;
  purchaseCostCents: number;
  /** Minutes after departure when the vehicle reaches this stop (driving + previous refuelling stops) */
  arrivalAtMinute: number;
}

/** Structured why-not when no safe plan exists — the view writes the sentence */
export interface InfeasibleDiagnostics {
  /**
   * Furthest km along the route the vehicle can safely reach: from the start
   * fuel alone when no station is reachable, from the furthest reachable
   * station with a full tank otherwise.
   */
  furthestReachableKm: number;
  /** Not one candidate station is reachable from the departure fuel */
  noStationInRange: boolean;
  /** A user-required stop no feasible sequence can reach */
  unreachableRequiredStationId?: string;
  /**
   * The destination IS reachable, but never with the fuel the user asked to
   * keep on arrival — a different problem from running short of range, and
   * one only the arrival floor (or a fuller tank) can fix.
   */
  arrivalFloorUnmet?: boolean;
}

export interface RoutePlan {
  status: 'direct' | 'planned' | 'infeasible';
  quality: PlanQuality;
  stops: PlannedFuelStop[];
  /** Σ purchases, integer cents — the only cash amount of the plan */
  totalPurchaseCostCents: number;
  totalDistanceKm: number;
  /** Driving + refuelling stops */
  totalDurationMin: number;
  extraDistanceKm: number;
  /** vs the direct leg, refuelling time included */
  extraDurationMin: number;
  fuelConsumedLitres: number;
  destinationFuelLitres: number;
  diagnostics?: InfeasibleDiagnostics;
}

const EPS = 1e-9;
const ORIGIN = -1;
/** Negative extras larger than this are shown, not hidden — only rounding noise is clamped */
const ROUNDING_CLAMP_MIN = -2;
/**
 * Objective cost of one stop for the PRICE strategy, in 1/20-cent money
 * units: the stop's own duration valued at the shared value of time. Never
 * displayed, never part of totalPurchaseCostCents.
 */
const PRICE_STOP_COST = REFUEL_STOP_MIN * VALUE_OF_TIME_CENTS_PER_MIN * 20;

/**
 * Objective cost of stopping where the pump is closed, in 1/20-cent money
 * units (500 000 €): above any trip's fuel and time together, so a plan holds
 * the fewest closed stops there can be, and still stands when it needs one.
 * Never displayed, never part of totalPurchaseCostCents.
 */
const CLOSED_STOP_COST = 1_000_000_000;

/**
 * Objective cost of a stop the user did not pick once they picked one, in
 * 1/20-cent money units (10 000 €): above any trip's fuel and time together,
 * so their pick takes the place of the advised stops and others stay only when
 * the trip needs them. Below CLOSED_STOP_COST: several open stops still come
 * before a closed one. Never displayed, never part of totalPurchaseCostCents.
 */
const UNPICKED_STOP_COST = 20_000_000;

/**
 * Objective cost of a purchase under MIN_PURCHASE_LITRES, which only a full
 * tank allows, in 1/20-cent money units (1 000 €): above any trip's fuel and
 * time together, so it is planned only when no other plan reaches the
 * destination. Below UNPICKED_STOP_COST: filling up again at a stop comes
 * before one more stop. Never displayed, never part of totalPurchaseCostCents.
 */
const SMALL_FILL_COST = 2_000_000;

/**
 * Cents per minute of travel time each strategy charges. This weight is the
 * main difference between the three: ONE additive objective, money + time × a
 * per-strategy value, so every comparison stays an integer sum.
 *
 * That matters for more than tidiness. A lexicographic primary/secondary split
 * (« minutes, then price ») made the secondary key unreachable: routed
 * durations tie to the tenth of a minute essentially never, so « Least detour »
 * ignored price outright and would take a station 30 c/L dearer to save six
 * seconds. A tolerance band would fix the symptom and break the solver — a
 * comparator with a band is not transitive, and the DP's per-state pruning
 * needs a total order compatible with addition to stay optimal. A weighted sum
 * is both.
 */
const STRATEGY_VALUE_OF_TIME: Record<RouteStrategy, number> = {
  /**
   * Money is the objective; time only separates plans that cost the same, and
   * each halt still carries PRICE_STOP_COST so a few cents never buys a stop.
   */
  price: 2,
  balanced: VALUE_OF_TIME_CENTS_PER_MIN,
  /**
   * Minutes dominate — 1,50 €/min is 90 €/h, far above any real wage — but not
   * absolutely. A 10-minute detour still costs 15 €, which a 50 L tank would
   * have to be 30 c/L cheaper to justify, so the chip stays firmly
   * detour-averse. What it no longer does is pay 14 € to save 4 minutes on a
   * 900 km trip: 0,7 % of the duration for 12 % of the fuel bill.
   */
  detour: 150,
};

/** Additive cost components every DP state carries (all integers) */
interface CostTuple {
  money: number;
  timeTenths: number;
  distHundredths: number;
  stops: number;
}

interface ArriveState extends CostTuple {
  /** Node driven from (ORIGIN for the first leg) */
  fromNode: number;
  /** Fuel units on arrival at fromNode, before its purchase */
  fromArrivalUnits: number;
  /** Units purchased at fromNode before departing */
  fromPurchasedUnits: number;
}

interface DepartState extends CostTuple {
  arrivalUnits: number;
  purchasedUnits: number;
}

/**
 * The plan that avoids the stations closed on the way. When a stop is reached
 * depends on the stops before it, so it is solved, checked against the hours,
 * and solved again with the closed stops held back, until the only closed
 * ones left are those no plan does without.
 */
export function planRouteOpenFirst(
  input: OptimizerInput,
  /** Known to be closed `minute` minutes after the departure */
  isClosedAt: (stationId: string, minute: number) => boolean,
): RoutePlan {
  const required = new Set(input.requiredStationIds ?? []);
  // Closed on a straight drive there is the usual answer at night: starting
  // from it saves one solve per closed station.
  const closed = new Set(
    input.stations
      .filter((s, i) => {
        const minute = input.originLegs[i]?.durationMin;
        return minute != null && isClosedAt(s.id, minute);
      })
      .map((s) => s.id),
  );
  for (;;) {
    const plan = planRoute({ ...input, closedStationIds: [...closed] });
    const found = plan.stops.filter(
      (s) =>
        !required.has(s.stationId) &&
        !closed.has(s.stationId) &&
        isClosedAt(s.stationId, s.arrivalAtMinute),
    );
    if (!found.length) return plan;
    for (const s of found) closed.add(s.stationId);
  }
}

const START_TANK_STEP_PCT = 5;

/**
 * The smallest departure tank above `tankPct` `solve` finds a plan with, by
 * steps of 5 %. Null when a full tank does not make the trip either.
 */
export function smallestStartTankPct(
  input: OptimizerInput,
  tankPct: number,
  solve: (input: OptimizerInput) => RoutePlan,
): number | null {
  const worksWith = (pct: number) =>
    solve({ ...input, startFuelLitres: (input.tankLitres * pct) / 100 }).status !== 'infeasible';
  if (!worksWith(100)) return null;
  let pct = (Math.floor(tankPct / START_TANK_STEP_PCT) + 1) * START_TANK_STEP_PCT;
  while (pct < 100 && !worksWith(pct)) pct += START_TANK_STEP_PCT;
  return Math.min(pct, 100);
}

export function planRoute(input: OptimizerInput): RoutePlan {
  const unit = FUEL_UNIT_LITRES;
  const cons = input.consumptionLitresPer100Km;
  const tankUnits = Math.max(0, Math.round(input.tankLitres / unit));
  const startUnits = Math.max(
    0,
    Math.min(tankUnits, Math.floor(input.startFuelLitres / unit + EPS)),
  );

  // Stable node order: progress along the route, then id — the graph is a DAG
  // over this order, which is also what makes the result deterministic.
  const order = input.stations
    .map((s, i) => ({ s, i }))
    .sort(
      (a, b) =>
        a.s.positionKm - b.s.positionKm || (a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0),
    );
  const n = order.length;
  const DEST = n;
  const stationAt = (k: number) => order[k].s;
  const legFromOrigin = (k: number) => input.originLegs[order[k].i] ?? null;
  const legToDest = (k: number) => input.destinationLegs[order[k].i] ?? null;
  const legBetween = (a: number, b: number) => input.stationLegs[order[a].i]?.[order[b].i] ?? null;

  const requiredIds = new Set(input.requiredStationIds ?? []);
  const closedIds = new Set(input.closedStationIds ?? []);
  const requiredNodes: number[] = [];
  for (let k = 0; k < n; k++) if (requiredIds.has(stationAt(k).id)) requiredNodes.push(k);

  const strategy = input.strategy;
  const vot = STRATEGY_VALUE_OF_TIME[strategy];
  /** Strictly better under the strategy's objective? */
  function better(a: CostTuple, b: CostTuple): boolean {
    // money[1/20 c] + VOT[c/min] × time[0.1 min] → one integer in 1/20 cent
    let d =
      a.money + 2 * vot * a.timeTenths - (b.money + 2 * vot * b.timeTenths);
    if (d) return d < 0;
    d = a.stops - b.stops;
    if (d) return d < 0;
    d = a.distHundredths - b.distHundredths;
    if (d) return d < 0;
    return false;
  }

  /** What a litre step still in the tank is worth: the cheapest candidate price */
  const creditMilli = input.stations.length
    ? Math.min(...input.stations.map((s) => s.priceMilli))
    : 0;

  // arrive[k][f] — best way to REACH node k (station, or DEST) with f fuel
  // units, before any purchase there.
  const arrive: Array<Array<ArriveState | undefined>> = Array.from(
    { length: n + 1 },
    () => new Array<ArriveState | undefined>(tankUnits + 1),
  );

  // Motorway pace burns more than the configured mixed average, so every leg
  // is planned at the route's speed factor (see speedConsumptionFactor). The
  // factor keys on the DIRECT route's average speed, not each leg's own: a
  // leg mixing fast cruise with slow station access averages below cruise
  // speed, and a per-leg factor would under-charge exactly the legs that
  // detour — rewarding detours with cheaper fuel physics.
  const drivingMin = input.direct.durationMin - (input.ferryMin ?? 0);
  const directSpeedKmh = drivingMin > 0 ? (input.direct.distanceKm / drivingMin) * 60 : 0;
  const consFactor = speedConsumptionFactor(directSpeedKmh);
  const legLitres = (leg: TravelLeg): number => litresForKm(leg.distanceKm, cons) * consFactor;

  /** FULL TANK: units a full tank holds beyond those the trip has to buy */
  const tripUnits = (legLitres(input.direct) + (input.minDestinationFuelLitres ?? 0)) / unit;
  const spareUnits =
    strategy !== 'detour'
      ? Math.max(0, Math.round(tankUnits - Math.max(0, tripUnits - startUnits)))
      : 0;

  function traverse(
    fromNode: number,
    departRow: ReadonlyArray<DepartState | undefined>,
    leg: TravelLeg,
    target: number,
  ) {
    const litres = legLitres(leg);
    // The reserve constrains the DEPARTURE fuel of each leg (legIsFeasible)
    const minUnits = Math.max(0, Math.ceil(litres / (1 - RESERVE_FRACTION) / unit - EPS));
    const timeT = Math.max(0, Math.round(leg.durationMin * 10));
    const distH = Math.max(0, Math.round(leg.distanceKm * 100));
    const row = arrive[target];
    for (let d = minUnits; d <= tankUnits; d++) {
      const st = departRow[d];
      if (!st) continue;
      const b = Math.max(0, Math.floor(d - litres / unit + EPS));
      // Rounding the arrival down keeps the plan safe, but that fuel is still
      // in the tank: uncredited, the plan whose legs round best would win
      const roundedOff = Math.max(0, d - litres / unit - b);
      const cand: ArriveState = {
        money: st.money - Math.round(roundedOff * creditMilli),
        timeTenths: st.timeTenths + timeT,
        distHundredths: st.distHundredths + distH,
        stops: st.stops,
        fromNode,
        fromArrivalUnits: st.arrivalUnits,
        fromPurchasedUnits: st.purchasedUnits,
      };
      const cur = row[b];
      if (!cur || better(cand, cur)) row[b] = cand;
    }
  }

  // ── Origin: no purchase possible, single known fuel level ──────────────────
  const originDepart: Array<DepartState | undefined> = new Array(tankUnits + 1);
  originDepart[startUnits] = {
    money: 0,
    timeTenths: 0,
    distHundredths: 0,
    stops: 0,
    arrivalUnits: startUnits,
    purchasedUnits: 0,
  };
  const firstRequired = requiredNodes.length ? requiredNodes[0] : Infinity;
  for (let j = 0; j < n && j <= firstRequired; j++) {
    const leg = legFromOrigin(j);
    if (leg) traverse(ORIGIN, originDepart, leg, j);
  }
  // A required stop forbids driving straight through to the destination
  if (firstRequired === Infinity) traverse(ORIGIN, originDepart, input.direct, DEST);

  // ── Stations, in route order ────────────────────────────────────────────────
  for (let k = 0; k < n; k++) {
    const arriveRow = arrive[k];
    const price = stationAt(k).priceMilli;
    const isRequired = requiredIds.has(stationAt(k).id);
    const heldBackCost = isRequired
      ? 0
      : (closedIds.has(stationAt(k).id) ? CLOSED_STOP_COST : 0) +
        (requiredNodes.length ? UNPICKED_STOP_COST : 0);
    const fullTankCost = spareUnits * (price - creditMilli);
    // Visiting a node IS stopping there: the graph carries a direct leg for
    // every forward pair, so nothing ever needs to pass through a station —
    // and a free pass-through would reset the rolling reserve without the
    // stop that justifies it. A visit therefore charges the stop time, and a
    // stop the user did not pin must buy at least one fuel unit to exist.
    const stopAt = (a: ArriveState, f: number): DepartState => ({
      // The price strategy pays the stop in money (see PRICE_STOP_COST);
      // balanced and detour pay it through the time term below.
      money:
        a.money + (strategy === 'price' ? PRICE_STOP_COST : 0) + fullTankCost + heldBackCost,
      timeTenths: a.timeTenths + REFUEL_STOP_MIN * 10,
      distHundredths: a.distHundredths,
      stops: a.stops + 1,
      arrivalUnits: f,
      purchasedUnits: 0,
    });
    const departRow: Array<DepartState | undefined> = new Array(tankUnits + 1);
    // Prefix sweep: purchase[f] = best over a ≤ f − minBuy of
    // arrive[a] + stop + price×(f−a). Adding one step to purchase[f−1]
    // covers every eligible a exactly — partial purchases of any size above
    // the forecourt minimum come out of this recurrence for free.
    const minBuyUnits = Math.max(
      1,
      Math.min(Math.round(MIN_PURCHASE_LITRES / unit), tankUnits),
    );
    let purchase: DepartState | undefined;
    for (let f = 0; f <= tankUnits; f++) {
      if (purchase) {
        purchase = {
          ...purchase,
          money: purchase.money + price,
          purchasedUnits: purchase.purchasedUnits + 1,
        };
      }
      const seed = f >= minBuyUnits ? arriveRow[f - minBuyUnits] : undefined;
      if (seed) {
        const stopped = stopAt(seed, f - minBuyUnits);
        const minBuy: DepartState = {
          ...stopped,
          money: stopped.money + minBuyUnits * price,
          purchasedUnits: minBuyUnits,
        };
        if (!purchase || better(minBuy, purchase)) purchase = minBuy;
      }
      // Filling the tank is always a legal purchase, however small: a car
      // that arrives within the forecourt minimum of full can still top up,
      // and that top-up may be the only thing that makes the next leg safe.
      // It costs SMALL_FILL_COST, so that it stands for that reason alone.
      if (f === tankUnits) {
        for (let a = Math.max(0, tankUnits - minBuyUnits + 1); a < tankUnits; a++) {
          const nearFull = arriveRow[a];
          if (!nearFull) continue;
          const stopped = stopAt(nearFull, a);
          const fill: DepartState = {
            ...stopped,
            money: stopped.money + (tankUnits - a) * price + SMALL_FILL_COST,
            purchasedUnits: tankUnits - a,
          };
          if (!purchase || better(fill, purchase)) purchase = fill;
        }
      }
      // A pinned stop may leave without buying (the user wants the halt);
      // anywhere else a zero-litre stop is pointless and stays illegal.
      const a = arriveRow[f];
      const zeroBuy = isRequired && a ? stopAt(a, f) : undefined;
      departRow[f] =
        purchase && (!zeroBuy || better(purchase, zeroBuy)) ? purchase : zeroBuy;
    }
    // Successors: forward only (the order is the DAG), never past the next
    // required stop — that is what constrains user-picked stops into the plan.
    const nextRequired = requiredNodes.find((r) => r > k) ?? Infinity;
    for (let j = k + 1; j < n && j <= nextRequired; j++) {
      const leg = legBetween(k, j);
      if (leg) traverse(k, departRow, leg, j);
    }
    if (nextRequired === Infinity) {
      const leg = legToDest(k);
      if (leg) traverse(k, departRow, leg, DEST);
    }
  }

  // ── Best terminal state ─────────────────────────────────────────────────────
  // The residual fuel credit only matters here: mid-route states are always
  // compared at the SAME fuel level, so crediting the destination fuel at the
  // cheapest candidate price cannot break the DP's optimality — it only
  // decides which arrival fuel level actually wins. Credited at the cheapest
  // price, banking extra litres at that very station is objective-neutral and
  // the tie-breaks (first-found, lowest fuel) keep purchases minimal.
  let best: ArriveState | undefined;
  let bestAdjusted: CostTuple | undefined;
  let bestFuel = 0;
  const destRow = arrive[DEST];
  // The arrival floor is a filter on terminal states, nothing more: the DP
  // keeps the best way to reach the destination at EVERY fuel level, so the
  // optimum among the levels at or above the floor is already in the row.
  // Rounded up to the grid (and arrival levels are floored), so the plan
  // never lands under what was asked.
  const minDestUnits = Math.min(
    tankUnits,
    Math.max(0, Math.ceil((input.minDestinationFuelLitres ?? 0) / unit - EPS)),
  );
  for (let f = minDestUnits; f <= tankUnits; f++) {
    const s = destRow[f];
    if (!s) continue;
    const adjusted: CostTuple = { ...s, money: s.money - creditMilli * f };
    if (!bestAdjusted || better(adjusted, bestAdjusted)) {
      best = s;
      bestAdjusted = adjusted;
      bestFuel = f;
    }
  }

  const emptyTotals = {
    stops: [] as PlannedFuelStop[],
    totalPurchaseCostCents: 0,
    totalDistanceKm: 0,
    totalDurationMin: 0,
    extraDistanceKm: 0,
    extraDurationMin: 0,
    fuelConsumedLitres: 0,
    destinationFuelLitres: 0,
  };

  if (!best) {
    let strandedK = -1;
    for (let k = n - 1; k >= 0; k--) {
      if (arrive[k].some(Boolean)) {
        strandedK = k;
        break;
      }
    }
    // Same physics as the legs: the reach shrinks by the motorway factor, and
    // it never extends past the destination.
    const startRange = usableRangeKm(startUnits * unit, cons) / consFactor;
    const furthest = Math.min(
      input.direct.distanceKm,
      strandedK >= 0
        ? Math.max(
            startRange,
            stationAt(strandedK).positionKm + usableRangeKm(tankUnits * unit, cons) / consFactor,
          )
        : startRange,
    );
    const unreachableRequired = requiredNodes.find((r) => !arrive[r].some(Boolean));
    return {
      status: 'infeasible',
      quality: input.quality,
      ...emptyTotals,
      diagnostics: {
        furthestReachableKm: Math.round(furthest * 10) / 10,
        noStationInRange: strandedK < 0,
        unreachableRequiredStationId:
          unreachableRequired != null ? stationAt(unreachableRequired).id : undefined,
        arrivalFloorUnmet: destRow.some(Boolean) || undefined,
      },
    };
  }

  // ── Walk the winning chain back into a plan ─────────────────────────────────
  const stops: PlannedFuelStop[] = [];
  let fuelConsumedLitres = 0;
  let cursor: { node: number; state: ArriveState } = { node: DEST, state: best };
  for (;;) {
    const { node, state } = cursor;
    const from = state.fromNode;
    const leg =
      from === ORIGIN
        ? node === DEST
          ? input.direct
          : legFromOrigin(node)
        : node === DEST
          ? legToDest(from)
          : legBetween(from, node);
    if (leg) fuelConsumedLitres += legLitres(leg);
    if (from === ORIGIN) break;
    const fromState = arrive[from][state.fromArrivalUnits];
    if (!fromState) break; // unreachable by construction
    const st = stationAt(from);
    const purchased = state.fromPurchasedUnits;
    if (purchased > 0 || requiredIds.has(st.id)) {
      const purchasedLitres = purchased * unit;
      stops.unshift({
        stationId: st.id,
        positionKm: st.positionKm,
        priceMilli: st.priceMilli,
        arrivalFuelLitres: state.fromArrivalUnits * unit,
        purchasedLitres,
        departureFuelLitres: (state.fromArrivalUnits + purchased) * unit,
        purchaseCostCents: Math.round((purchasedLitres * st.priceMilli) / 10),
        arrivalAtMinute: fromState.timeTenths / 10,
      });
    }
    cursor = { node: from, state: fromState };
  }

  const totalPurchaseCostCents = stops.reduce((a, s) => a + s.purchaseCostCents, 0);
  const totalDistanceKm = best.distHundredths / 100;
  const totalDurationMin = best.timeTenths / 10;
  const clampTiny = (v: number) => (v < 0 && v > ROUNDING_CLAMP_MIN ? 0 : v);
  const extraDistanceKm = clampTiny(totalDistanceKm - input.direct.distanceKm);
  const extraDurationMin = clampTiny(totalDurationMin - input.direct.durationMin);

  return {
    status: stops.length ? 'planned' : 'direct',
    quality: input.quality,
    stops,
    totalPurchaseCostCents,
    totalDistanceKm,
    totalDurationMin,
    extraDistanceKm,
    extraDurationMin,
    fuelConsumedLitres,
    destinationFuelLitres: bestFuel * unit,
  };
}
