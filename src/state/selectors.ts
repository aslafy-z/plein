// What the screens read from the store: pure functions of an `AppStore`, tested
// without React. `store.tsx` re-exports them.
import { haversineKm, type GeoPoint } from '../lib/geo';
import {
  ALL_FUELS,
  SERVICE_TAGS,
  type FuelId,
  type FuelPrice,
  type NearbyStation,
  type ReachInfo,
  type RouteStation,
  type ServiceTag,
  type Station,
} from '../data/types';
import { getProviders } from '../data/providers';
import { HOURS_FILE_TAGS } from '../data/pt/hoursIndex';
import { brandGroup } from '../lib/brandIcons';
import {
  CROW_ROAD_FACTOR,
  VALUE_OF_TIME_CENTS_PER_MIN,
  effectiveLiterPrice,
  legIsFeasible,
  litresForKm,
  priceMilliPerLitre,
  REFUEL_STOP_MIN,
  speedConsumptionFactor,
  usableRangeKm,
} from '../lib/fuelEconomics';
import { atSea, drivenKm, drivingSpeedKmh, placeAtDrivenKm, planPositionKm } from '../lib/crossings';
import {
  estimatePlanLegs,
  matrixPlanLegs,
  selectRouteCandidates,
  withoutFerries,
  type PlanLegs,
  type RouteCandidate,
} from '../lib/routeCandidates';
import {
  FUEL_UNIT_LITRES,
  planRouteOpenFirst,
  smallestStartTankPct,
  type OptimizerInput,
  type PlanQuality,
  type PlannedFuelStop,
  type RoutePlan,
  type TravelLeg,
} from '../lib/routeOptimizer';
import { travelMatrixKey, type RouteState } from './routePipeline';
import { ARRIVAL_STRETCH_KM, fullTankSavingCents } from '../lib/fullTank';
import { fuelOutage, isLiveOutage } from '../lib/outages';
import { distinctNames } from '../lib/stationNames';
import { isOldPrice, isOutdatedPrice } from '../lib/priceAge';
import { arrivalClockZone, knownClosed, stationClockZone, stationOpenStatus, type OpenStatus } from '../lib/hours';
import { isCorsican, stationCountry, type StationCountry } from '../data/stationIds';
import type { Route } from '../data/types';
import type { AppStore, RouteMode, SortMode } from './store';

// ── Limits ───────────────────────────────────────────────────────────────────
export const MAX_RADIUS_KM = 25;

/**
 * Stations covered by one road-distance matrix call, nearest first. Public
 * OSRM caps table sizes, so a dense zone always holds more stations than one
 * call can measure; the rest fall back to the CROW_ROAD_FACTOR estimate,
 * which keeps them on the same scale as the measured ones.
 */
const ROAD_REACH_MAX = 60;

/**
 * Points of one fuel-plan matrix call: origin + candidate stations +
 * destination. This is OUR budget, not a backend limit — 32 keeps the request
 * small while covering ~30 stations, plenty for one corridor, and it is what
 * binds today since every provider declares a higher `travelMatrixMaxPoints`.
 * The min against that value is the guard for a provider that declares less.
 */
const MATRIX_MAX_POINTS = 32;

// ── Derived selectors ────────────────────────────────────────────────────────

/**
 * Selectors are pure functions of the store they are handed, and a render
 * pass calls them dozens of times: `MapSheet` alone reaches for eight, each
 * re-deriving the same projection over the whole `stations.data`. `cached`
 * wraps a selector so that work happens ONCE per store object — write the
 * selector as usual, wrap it, and every caller shares the result.
 *
 * The contract this rests on: a store object is never mutated in place. The
 * provider rebuilds it (the `useMemo` of `AppProvider`) whenever any input
 * changes, so a new identity means new inputs, and callers holding an older object —
 * a stale closure inside an effect, say — keep getting the answers that
 * object describes. A field mutated behind a stable identity would already
 * be invisible to consumers (React skips the re-render), so this adds no
 * failure mode the store didn't already have.
 *
 * Two things to know when writing one:
 * - results are SHARED, hence read-only: copy before sorting
 *   (`[...selectVisible(app)].sort(…)`), as every call site already does;
 * - extra arguments join the cache key, so they must be primitives — a
 *   selector taking an object stays uncached (`selectZoneTag`).
 *
 * `WeakMap` keeps it leak-free: entries die with the store they describe.
 */
const selectorCache = new WeakMap<object, Map<string, unknown>>();
let selectorId = 0;

function cached<A extends (string | number)[], T, S extends object = AppStore>(
  select: (app: S, ...args: A) => T,
): (app: S, ...args: A) => T {
  const id = `${selectorId++}`;
  return (app, ...args) => {
    let entries = selectorCache.get(app);
    if (!entries) {
      entries = new Map();
      selectorCache.set(app, entries);
    }
    const key = `${id}:${args.join('|')}`;
    if (entries.has(key)) return entries.get(key) as T;
    const value = select(app, ...args);
    entries.set(key, value);
    return value;
  };
}

/**
 * Fuel actually compared and displayed for a station. E10 barely exists in
 * Spain (a handful of stations country-wide) and not at all in Andorra,
 * Portugal or Corsica — their SP95 (E5) is what an E10 vehicle fills up there,
 * so those stations join the E10 map with their SP95 price. Never the reverse:
 * an SP95-only engine must not be sent to an E10 pump. Nor on the French
 * mainland: where a station has SP95 alone, one with E10 is near, and cheaper.
 */
const SP95_FOR_E10: ReadonlyArray<StationCountry> = ['es', 'ad', 'pt'];

function sellsSp95ForE10(id: string): boolean {
  const country = stationCountry(id);
  return (country != null && SP95_FOR_E10.includes(country)) || isCorsican(id);
}

export function effectiveFuel(s: Pick<Station, 'id' | 'prices'>, fuel: FuelId): FuelId | null {
  if (s.prices[fuel] != null) return fuel;
  return fuel === 'e10' && s.prices.unleaded95 != null && sellsSp95ForE10(s.id) ? 'unleaded95' : null;
}

/** The fuels common enough where the station is to say that it has none: no
    pump of Luxembourg sells E85, none of Corsica E10, hardly one of Spain or
    Portugal */
export function expectedFuels(s: Pick<Station, 'id'>): readonly FuelId[] {
  if (isCorsican(s.id)) return ['diesel'];
  switch (stationCountry(s.id)) {
    case 'es':
    case 'ad':
    case 'pt':
      return ['diesel'];
    case 'lu':
      return ['diesel', 'e10'];
    default:
      return ['diesel', 'e10', 'e85'];
  }
}

/** Price of the effective fuel (undefined when the station sells neither).
 *  Takes id + prices only, so a compact favorite-price entry qualifies. */
export function effectivePrice(
  s: Pick<Station, 'id' | 'prices'>,
  fuel: FuelId,
): FuelPrice | undefined {
  const f = effectiveFuel(s, fuel);
  return f ? s.prices[f] : undefined;
}

/** The stations selling the fuel at a price that is not old */
function freshlyPriced<S extends Pick<Station, 'id' | 'prices'>>(
  stations: S[],
  fuel: FuelId,
  at: number,
): S[] {
  return stations.filter((s) => {
    const price = effectivePrice(s, fuel);
    return price != null && !isOldPrice(price, fuel, at);
  });
}

/**
 * The stations whose price can win a comparison: the old ones only count when
 * there is nothing fresher.
 */
function comparable<S extends Pick<Station, 'id' | 'prices'>>(
  stations: S[],
  fuel: FuelId,
  at: number,
): S[] {
  const fresh = freshlyPriced(stations, fuel, at);
  return fresh.length ? fresh : stations;
}

/**
 * €/L a station costs over the cheapest of a comparison set, in displayed
 * cents: 0 when it is that cheapest. Null when there is nothing honest to say:
 * an old price, no other station with one that is not, or a station outside the
 * set that beats it.
 */
export function priceGap(
  station: Station,
  fuel: FuelId,
  set: Station[],
  at: number,
): number | null {
  const price = effectivePrice(station, fuel);
  const others = set.filter((s) => s.id !== station.id);
  const prices = freshlyPriced(others, fuel, at).map((s) => effectivePrice(s, fuel)!.value);
  if (!price || !prices.length || isOldPrice(price, fuel, at)) return null;
  const gap = priceCents(price.value) - priceCents(Math.min(...prices));
  if (gap > 0) return gap / 100;
  // One price for a whole country: none of its stations is the cheapest
  if (price.maximum && prices.every((p) => priceCents(p) === priceCents(price.value))) return null;
  return others.length < set.length ? 0 : null;
}

/**
 * Stations worth one road-matrix call: the ROAD_REACH_MAX nearest ones, and
 * only those within MAX_RADIUS_KM of the user. When the user searches a
 * faraway area, its stations are not "near me" in any sense worth a routing
 * call — they keep crow-flies estimates (from the search center, see
 * searchOutOfReach) and the list comes back empty.
 */
export function selectReachCandidates(stations: Station[], userPos: GeoPoint): Station[] {
  return stations
    .map((s) => ({ s, crowKm: haversineKm(userPos, { lat: s.lat, lng: s.lng }) }))
    .filter((c) => c.crowKm <= MAX_RADIUS_KM)
    .sort((a, b) => a.crowKm - b.crowKm)
    .slice(0, ROAD_REACH_MAX)
    .map((c) => c.s);
}

/** Road distances of one matrix answer, with the position they start from */
export interface MeasuredReach {
  origin: GeoPoint;
  byId: Record<string, ReachInfo>;
}

/** How far the user may drift before measured distances stop being theirs —
    just over the ~100 m step that makes the store measure again */
const REACH_ORIGIN_KM = 0.15;
const NO_REACH: Record<string, ReachInfo> = {};

/**
 * The measured distances that hold at `pos`: all of them where they were
 * measured, none from anywhere else. Decided from the position alone, so they
 * are gone the moment the user has moved, whatever the next call answers.
 */
export function reachFrom(
  measured: MeasuredReach | null,
  pos: GeoPoint,
): Record<string, ReachInfo> {
  if (!measured || haversineKm(measured.origin, pos) > REACH_ORIGIN_KM) return NO_REACH;
  return measured.byId;
}

// CROW_ROAD_FACTOR (imported above, re-exported): only the ROAD_REACH_MAX
// nearest stations get measured road numbers; without that factor the others
// would be ranked — and shown — on a shorter scale than the measured ones and
// would steal a recommendation they don't deserve.
/** ~40 km/h door-to-pump, for stations the reach matrix did not cover */
const FALLBACK_MIN_PER_KM = 1.5;

export interface StationTrip {
  distKm: number;
  /** Null when nothing measured it and the station is too far for an estimate */
  driveMin: number | null;
  /** Worked out from the crow-flies distance: the figures carry an « ≈ » */
  estimated: boolean;
}

/**
 * Distance & drive time to a station, ALWAYS on the road scale: measured
 * numbers when the reach matrix covered it, an estimate derived from
 * crow-flies otherwise. The two must never be mixed — the effective-price
 * ranking compares them against each other. The estimated time holds at the
 * speed of a town only: past MAX_RADIUS_KM the road is a fast one, and no
 * time is given.
 */
export function roadReachOf(
  crowKm: number,
  reach?: ReachInfo,
): StationTrip {
  const distKm = reach?.distanceKm ?? crowKm * CROW_ROAD_FACTOR;
  return {
    distKm,
    driveMin:
      !reach && crowKm > MAX_RADIUS_KM
        ? null
        : Math.max(1, Math.round(reach ? reach.durationMin : distKm * FALLBACK_MIN_PER_KM)),
    estimated: reach == null,
  };
}

/**
 * Is the searched area beyond any plausible drive from where the user is?
 * The same MAX_RADIUS_KM line selectReachCandidates draws: within it a trip
 * from the user's position is a real drive worth showing and measuring;
 * beyond it the zone is a place being EXPLORED (a shared link, a destination
 * looked up before a trip) and the trip numbers start at the search center
 * instead — from home every distance reads ~the same hundreds of km, every
 * round trip busts the tank (effective price Infinity for the whole zone),
 * and the Infinity tie-break would crown the station nearest to home, i.e.
 * an arbitrary — often the dearest — pump of the area.
 */
export function searchOutOfReach(app: Pick<AppStore, 'userPos' | 'searchPos'>): boolean {
  return haversineKm(app.userPos, app.searchPos) > MAX_RADIUS_KM;
}

/**
 * Is there a real trip origin behind the figures on screen? False when the
 * searched area is out of the user's reach, and equally when no position was
 * ever actually known (geolocation refused on a first visit — userPos is
 * only DEFAULT_POS standing in). Both cases render identically: no distance
 * on the card or the rows, no ETA on « Go there », « Distance » greyed out —
 * the app never displays a trip measured from a point that is not the user.
 */
export function selectTripOriginKnown(
  app: Pick<AppStore, 'userPos' | 'searchPos' | 'hasKnownPos'>,
): boolean {
  return app.hasKnownPos && !searchOutOfReach(app);
}

/**
 * Distance & drive time to a station, from where the trip to it would start:
 * the user's position (road-measured when the reach matrix covered it), or
 * the search center when there is no trip origin. One rule for
 * every surface — the zone selectors and the fiche read it here, so the card,
 * the rows and the place chip can never disagree on what a distance means.
 */
export function stationTrip(
  app: Pick<AppStore, 'userPos' | 'searchPos' | 'roadReach' | 'hasKnownPos'>,
  s: Pick<Station, 'id' | 'lat' | 'lng'>,
  fromZone: boolean = !selectTripOriginKnown(app),
): StationTrip {
  const p = { lat: s.lat, lng: s.lng };
  if (fromZone) return roadReachOf(haversineKm(app.searchPos, p));
  return roadReachOf(haversineKm(app.userPos, p), app.roadReach[s.id]);
}

/**
 * Distance/time enrichment shared by the zone and map selectors. The radius
 * filter always uses crow-flies from the search center — it describes the
 * search area, not a drive.
 */
function enrichDistance(app: AppStore, s: Station, fromZone: boolean): NearbyStation {
  const searchKm = haversineKm(app.searchPos, { lat: s.lat, lng: s.lng });
  return { ...s, ...stationTrip(app, s, fromZone), searchKm };
}

/**
 * THE pass over `stations.data` — two haversines per station, and the only
 * place they are paid. Everything below narrows this list with cheap
 * predicates (a radius comparison, a brand lookup, a price presence check),
 * so a whole render tree costs one distance pass instead of twenty.
 */
const selectEnriched = cached((app: AppStore): NearbyStation[] => {
  // Hoisted out of the loop: the answer is per-search, not per-station
  const fromZone = !selectTripOriginKnown(app);
  return app.stations.data.map((s) => enrichDistance(app, s, fromZone));
});

/**
 * The countries whose source answers a tag the others never publish. Spain
 * (`Precio Adblue`) and Andorra (`idProducte` 9) declare the products on sale,
 * so their silence means the pump isn't there, while the French vocabulary of
 * 27 services and the Portuguese one of 14 products never mention AdBlue.
 * Toilets, food and truck lanes are in the French vocabulary only. Demo ids
 * sit outside the country scheme (null) and the fixture speaks the app's own
 * service ids, so the offline dataset answers everything.
 */
const ANSWERED_BY: Partial<Record<ServiceTag, ReadonlyArray<StationCountry | null>>> = {
  adBlue: ['es', 'ad', null],
  toilets: ['fr', null],
  food: ['fr', null],
  truckLane: ['fr', null],
};

const FRENCH_TAGS: readonly ServiceTag[] = ['toilets', 'food', 'truckLane'];

/** Can this station's source answer the tag `t`? */
export function answersTag(s: Station, t: ServiceTag): boolean {
  return ANSWERED_BY[t]?.includes(stationCountry(s.id)) ?? true;
}

/**
 * The tags at least one loaded station answers. Gates the chips of the
 * filters, exactly as `capabilities.brands` gates the « Brands » list:
 * offering a filter no loaded station can answer would be a promise the data
 * cannot keep.
 */
export const selectAnswerableTags = cached(
  (app: AppStore): ReadonlySet<ServiceTag> =>
    new Set(SERVICE_TAGS.filter((t) => !ANSWERED_BY[t] || app.stations.data.some((s) => answersTag(s, t)))),
);

/** Is a station listed under a French-only tag its source does not answer? */
export const selectFrenchTagGap = cached((app: AppStore): boolean =>
  FRENCH_TAGS.some((t) => app.serviceTags[t] && selectVisible(app).some((s) => !answersTag(s, t))),
);

/**
 * Does `s` satisfy the tag `t`?
 *
 * A station whose source never publishes the information passes rather than
 * disappearing: the alternative would turn « AdBlue » into « hide France »,
 * the app's largest market. The list stays honest because a row and a fiche
 * only show the service where the source actually declared it.
 */
function passesTag(s: Station, t: ServiceTag): boolean {
  return !answersTag(s, t) || s.tags.includes(t);
}

/** Enriched stations passing the service-tag filter (no radius, brand or fuel) */
function withTags(app: AppStore, stations: NearbyStation[]): NearbyStation[] {
  const { serviceTags } = app;
  const wantedTags = (Object.keys(serviceTags) as ServiceTag[]).filter((t) => serviceTags[t]);
  if (!wantedTags.length) return stations;
  return stations.filter((s) => wantedTags.every((t) => passesTag(s, t)));
}

const selectTagged = cached((app: AppStore): NearbyStation[] => withTags(app, selectEnriched(app)));

/** Brandless stations pass as the « independent » group via brandGroup */
function passesBrand(app: AppStore, s: NearbyStation): boolean {
  return app.brandSel.length === 0 || app.brandSel.includes(brandGroup(s.brand));
}

/** A brand filter or a loyalty discount reads the brand of each station */
export function selectNeedsBrands(app: Pick<AppStore, 'brandSel' | 'brandDiscounts'>): boolean {
  return app.brandSel.length > 0 || Object.keys(app.brandDiscounts).length > 0;
}

/** A filter on what the Portuguese stations of the circle get after their prices */
function awaitsServices(
  app: Pick<AppStore, 'stations' | 'searchPos' | 'radius' | 'serviceTags'>,
): boolean {
  return (
    HOURS_FILE_TAGS.some((t) => app.serviceTags[t]) &&
    app.stations.data.some(
      (s) => stationCountry(s.id) === 'pt' && haversineKm(app.searchPos, s) <= app.radius,
    )
  );
}

/**
 * Does the circle ask for more than a partial answer knows? Past its reach a
 * cheaper station may exist, and its stations may lack their brand or their
 * services: the zone then names none, rather than the wrong one. The pins stay
 * on the map.
 */
export function selectZoneUnknown(
  app: Pick<
    AppStore,
    'stations' | 'searchPos' | 'radius' | 'brandSel' | 'brandDiscounts' | 'serviceTags'
  >,
): boolean {
  const { partial, area } = app.stations;
  if (!partial || !area) return false;
  return (
    selectNeedsBrands(app) ||
    awaitsServices(app) ||
    haversineKm(area.center, app.searchPos) + app.radius > area.radiusKm
  );
}

/**
 * Zone stations with the brand selection IGNORED — the population the
 * « Brands » counts are grouped from, and the shared base of the
 * brand-filtered zone.
 */
const selectZoneAllBrands = cached((app: AppStore): NearbyStation[] =>
  selectZoneUnknown(app) ? [] : selectTagged(app).filter((s) => s.searchKm <= app.radius),
);

/** Zone stations passing every filter EXCEPT the fuel one */
const selectZoneStations = cached((app: AppStore): NearbyStation[] =>
  selectZoneAllBrands(app).filter((s) => passesBrand(app, s)),
);

/** Stations passing the current filters, enriched with distance, for a given fuel */
export const selectVisibleForFuel = cached((app: AppStore, fuel: FuelId): NearbyStation[] =>
  selectZoneStations(app).filter((s) => effectivePrice(s, fuel) != null),
);

/** Stations passing the current filters, for the currently selected fuel */
export function selectVisible(app: AppStore): NearbyStation[] {
  return selectVisibleForFuel(app, app.fuel);
}

/** Is every price of the zone the legal maximum? It is then said once for all */
export function selectAllAtMaximum(app: AppStore): boolean {
  const prices = selectVisible(app).flatMap((s) => effectivePrice(s, app.fuel) ?? []);
  return prices.length > 0 && prices.every((p) => p.maximum);
}

/** Does the circle hold any loaded station, whatever the filters say? */
export function selectZoneHasStations(app: AppStore): boolean {
  return app.stations.data.some((s) => haversineKm(app.searchPos, s) <= app.radius);
}

/**
 * Station count per brand group inside the zone, for the « Brands »
 * rows. Counted with `brandSel` ignored — so the list doesn't collapse as
 * brands are picked — but WITH the fuel and service filters applied: a row
 * promising « 3 » must deliver 3 stations once selected, never an empty map.
 * A group with nothing to show here is simply absent from the result — the
 * sheet lists it among the brands kept for a next trip.
 */
export const selectZoneBrandCounts = cached((app: AppStore): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const s of selectZoneAllBrands(app)) {
    if (effectivePrice(s, app.fuel) == null) continue;
    const g = brandGroup(s.brand);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return counts;
});

/**
 * Fuels actually sold in the zone (radius + brand/service filters). Drives
 * the empty state when the selected fuel isn't sold at all — E10 and E85
 * barely exist outside France (nowhere in Andorra, a handful of Spanish
 * stations), so an empty map must say so instead of looking broken.
 */
export const selectZoneFuels = cached((app: AppStore): FuelId[] => {
  // Raw prices only — a fuel reachable through the SP95 fallback is not
  // « sold here », the chip must name what the pumps actually serve. One
  // pass collecting the fuels on offer, not one filtered pass per fuel.
  const sold = new Set<FuelId>();
  for (const s of selectZoneStations(app)) {
    for (const f of ALL_FUELS) if (s.prices[f] != null) sold.add(f);
  }
  return ALL_FUELS.filter((f) => sold.has(f));
});

const areaNames = new WeakMap<Station[], Map<string, string>>();

/** A station's name on the map's screens: its street stands for its town when
    another station of the loaded area has the same name */
export function stationName(app: Pick<AppStore, 'stations'>, s: Pick<Station, 'id' | 'name'>): string {
  const { data } = app.stations;
  let names = areaNames.get(data);
  if (!names) areaNames.set(data, (names = distinctNames(data)));
  return names.get(s.id) ?? s.name;
}

/** A station's name on the screens of a trip */
export const tripName = (
  trip: Pick<RouteAnalysis, 'names'>,
  s: Pick<Station, 'id' | 'name'>,
): string => trip.names.get(s.id) ?? s.name;

/** What the fuel list says beside a fuel */
export type FuelOffer =
  | { kind: 'price'; price: number; listed?: number; maximum?: true; old: boolean }
  | { kind: 'loading' }
  /** The circle holds stations, and none of them has this fuel */
  | { kind: 'notSold' }
  /** Nothing that can be said: no station here, or none passing the filters */
  | { kind: 'unknown' };

/** The lowest price of a fuel over these stations, an old one only for want of
    a fresher; null when none has it */
function lowestOffer(stations: Station[], fuel: FuelId, at: number): FuelOffer | null {
  const prices = comparable(stations, fuel, at).map((s) => effectivePrice(s, fuel)!);
  if (!prices.length) return null;
  const lowest = prices.reduce((a, b) => (b.value < a.value ? b : a));
  const { value: price, listed, maximum } = lowest;
  return { kind: 'price', price, listed, maximum, old: isOldPrice(lowest, fuel, at) };
}

/** Does a station deal in this fuel, priced or out of stock? */
const dealsIn = (s: Station, fuel: FuelId) =>
  effectivePrice(s, fuel) != null || fuelOutage(s, fuel) != null;

/**
 * The lowest price of a fuel in the circle, under the same filters as the
 * zone card, so it is the price the map shows once that fuel is chosen.
 */
export const selectFuelOffer = cached((app: AppStore, fuel: FuelId): FuelOffer => {
  const offer = lowestOffer(selectVisibleForFuel(app, fuel), fuel, app.hoursAt);
  if (offer) return offer;
  if (selectZoneLoading(app)) return { kind: 'loading' };
  if (selectZoneUnknown(app)) return { kind: 'unknown' };
  const here = app.stations.data.filter((s) => haversineKm(app.searchPos, s) <= app.radius);
  return { kind: here.length === 0 || here.some((s) => dealsIn(s, fuel)) ? 'unknown' : 'notSold' };
});

/** The lowest price of a fuel along the trip on screen */
export const selectTripFuelOffer = cached((app: AppStore, fuel: FuelId): FuelOffer => {
  const { stations, corridor } = app.routeState;
  const offer = lowestOffer(
    stations.filter((s) => effectivePrice(s, fuel) != null),
    fuel,
    app.hoursAt,
  );
  if (offer) return offer;
  if (corridor === 'loading') return { kind: 'loading' };
  const answered = corridor === 'ready' && stations.length > 0;
  return { kind: answered && !stations.some((s) => dealsIn(s, fuel)) ? 'notSold' : 'unknown' };
});

/** What the prices of the fuel list are about: the circle of the map, the trip
    on screen, or nothing (the favorites, a trip being set up) */
export function fuelListScope(
  app: Pick<AppStore, 'screen' | 'prevScreen' | 'routeReady' | 'routeState'>,
): 'zone' | 'trip' | null {
  const on = app.screen === 'detail' ? app.prevScreen : app.screen;
  // The favorites are wherever they are, in no circle
  if (on === 'favs') return null;
  if (on !== 'route' && on !== 'routeSetup') return 'zone';
  return on === 'route' && app.routeReady && app.routeState.route ? 'trip' : null;
}

/**
 * Zone stations (every filter but the fuel one) with the selected fuel out of
 * stock — what the empty state names instead of « not sold here », and the
 * count under the list. Dormant stations (out of everything for a week) are
 * left out: they are closed, not short. The French flux never prices a fuel
 * it lists as out, so these are never in the ranked list itself.
 */
export const selectZoneOutageCount = cached((app: AppStore): number => {
  const now = Date.now();
  let n = 0;
  for (const s of selectZoneStations(app)) {
    if (effectivePrice(s, app.fuel) == null && isLiveOutage(s, app.fuel, now)) n++;
  }
  return n;
});

/**
 * Pins of the painted area: the population the tier scale is computed over.
 * Kept apart from the retained areas' pins so a pin's color never depends on
 * where the user panned before.
 */
const selectAreaPins = cached((app: AppStore): NearbyStation[] =>
  selectTagged(app).filter((s) => effectivePrice(s, app.fuel) != null && passesBrand(app, s)),
);

/**
 * The way out of an empty circle: the nearest loaded station passing the
 * filters, and the radius that reaches it. Null when the largest circle would
 * not reach any.
 */
export function selectNearestOutside(
  app: AppStore,
): { station: NearbyStation; radiusKm: number } | null {
  let station: NearbyStation | null = null;
  for (const s of selectAreaPins(app)) if (!station || s.searchKm < station.searchKm) station = s;
  if (!station) return null;
  const radiusKm = Math.ceil(station.searchKm);
  return radiusKm > app.radius && radiusKm <= MAX_RADIUS_KM ? { station, radiusKm } : null;
}

/**
 * The painted area's pins, then those of the areas painted earlier this
 * session (`StationsState.others`), under the same filters. Panning out of one
 * area into the next keeps the first one's pins.
 */
const selectFilteredPins = cached((app: AppStore): NearbyStation[] => {
  const others = app.stations.others ?? [];
  if (!others.length) return selectAreaPins(app);
  const fromZone = !selectTripOriginKnown(app);
  const extra = withTags(
    app,
    others.map((s) => enrichDistance(app, s, fromZone)),
  ).filter((s) => effectivePrice(s, app.fuel) != null && passesBrand(app, s));
  return [...selectAreaPins(app), ...extra];
});

/**
 * The selected station when the filters or the fuel leave it out. It may come
 * from a trip or a link, which read no filter: it was asked for by name.
 */
export const selectFocusLeftOut = cached((app: AppStore): NearbyStation | null => {
  const asked = (s: Station) => s.id === app.focusStationId;
  if (!app.focusStationId || selectFilteredPins(app).some(asked)) return null;
  const earlier = app.stations.others?.find(asked);
  return (
    selectEnriched(app).find(asked) ??
    (earlier ? enrichDistance(app, earlier, !selectTripOriginKnown(app)) : null)
  );
});

/**
 * Every pin the map draws: those the filters keep, and the selected one. NOT
 * limited to the radius circle, which would make them pop in and out while
 * panning; the circle only shows where « the cheapest near you » is looked for.
 */
export const selectMapStations = cached((app: AppStore): NearbyStation[] => {
  const leftOut = selectFocusLeftOut(app);
  return leftOut ? [...selectFilteredPins(app), leftOut] : selectFilteredPins(app);
});

/**
 * Zone stations cheapest-first. Prices are DISPLAYED at cent precision while
 * the feeds carry tenths of a cent (1,896 vs 1,904 both read « 1,90 €»), so
 * the ranking works in cents too: at the same displayed price the NEAREST
 * station comes first — the recommended pump must never be a farther one
 * for a difference the user cannot even see.
 */
export const selectByPrice = cached((app: AppStore): NearbyStation[] => {
  const f = app.fuel;
  const cents = (s: NearbyStation) => priceCents(effectivePrice(s, f)?.value ?? 9);
  return [...selectVisible(app)].sort((a, b) => cents(a) - cents(b) || a.distKm - b.distKm);
});

/**
 * The sort the zone actually renders with. Without a trip origin the trip
 * figures are area-internal estimates the UI no longer displays, so
 * « Distance » is not an order the user can read: the chip greys out, and a
 * persisted distance sort falls back to the default ranking instead of
 * silently ordering the list on invisible numbers. The persisted `sort` is
 * untouched — it comes back the moment the origin is known again.
 */
export function selectEffectiveSort(app: AppStore): SortMode {
  return app.sort === 'distance' && !selectTripOriginKnown(app) ? 'recommended' : app.sort;
}

/**
 * The €/L « Recommended » ranks a station on: the trip to it folded in. With
 * no known position there is no trip to count, and it is the displayed price.
 */
function rankPrice(app: AppStore, s: NearbyStation): number {
  const price = effectivePrice(s, app.fuel)!.value;
  return app.hasKnownPos ? effectiveLiterPrice(app, price, s.distKm) : priceCents(price) / 100;
}

/**
 * What comes after the others in a list, the zone's as well as Favorites: an
 * old price, which may not be the one at the pump any more, then, for « Best
 * choice », a station known to be closed. The crown follows the same rule
 * (`selectRecommended`).
 */
function heldBack(row: { closed?: boolean; old?: boolean }, sort: 'recommended' | 'price'): number {
  return (sort === 'recommended' && row.closed ? 2 : 0) + (row.old ? 1 : 0);
}

/**
 * Zone stations in the order the active sort chip asks for. « Recommended »
 * (the default) ranks on the effective per-litre price — the comparator the
 * Favorites « Recommended » sort uses (`sortFavoriteRows`), with the same
 * rules: equal effective prices fall back to distance, and a station whose
 * round trip exceeds the tank (effective price Infinity) sinks to the
 * bottom. It is a plain ordering of `effectiveLiterPrice`, without
 * `selectRecommended`'s tie margin — inside that margin the crowned row may
 * sit second, still wearing its « recommended » flag. Old prices and
 * closed stations come after the others (`heldBack`).
 */
export const selectSorted = cached((app: AppStore): NearbyStation[] => {
  const sort = selectEffectiveSort(app);
  if (sort === 'distance')
    return [...selectVisible(app)].sort((a, b) => a.distKm - b.distKm);
  const at = new Date(app.hoursAt);
  const stations = sort === 'price' ? selectByPrice(app) : selectVisible(app);
  const fresh = new Set(freshlyPriced(stations, app.fuel, app.hoursAt));
  // Told once per station: the clock of its zone is too slow for a comparison
  const back = new Map(
    stations.map((s) => [
      s,
      heldBack({ closed: sort === 'recommended' && knownClosed(s, at), old: !fresh.has(s) }, sort),
    ]),
  );
  const behind = (a: NearbyStation, b: NearbyStation) => back.get(a)! - back.get(b)!;
  if (sort === 'price') return [...stations].sort(behind);
  const eff = (s: NearbyStation) => rankPrice(app, s);
  return [...stations].sort((a, b) => {
    const after = behind(a, b);
    if (after) return after;
    const ea = eff(a);
    const eb = eff(b);
    if (ea === eb) return a.distKm - b.distKm;
    return ea - eb;
  });
});

// effectiveLiterPrice (imported above, re-exported): the per-litre price with
// the trip to the pump folded in — shared with the route optimizer's economics
// module so the map view and the route plan value a detour the same way.

// ── Favorites sorting────────────────────────────────────────────────────────
export type FavSort = 'recommended' | 'price' | 'distance';

/**
 * The sort the Favorites screen actually renders with. A favorite's distance
 * is measured from the user, so without a known position (`hasKnownPos`) there
 * is none to show and « Distance » is not an order the user can read: the chip
 * greys out and a distance sort falls back to the default ranking — the
 * Favorites mirror of `selectEffectiveSort`. Unlike the zone, an out-of-reach
 * search area changes nothing here: favorites are not tied to the area.
 */
export function effectiveFavSort(sort: FavSort, originKnown: boolean): FavSort {
  return sort === 'distance' && !originKnown ? 'recommended' : sort;
}

/**
 * Order the Favorites rows. « Recommended » ranks on the effective per-litre
 * price (fuel burnt to get there included — same notion as the map card);
 * « Price » keeps the raw sticker order. Old prices and closed stations come
 * after the others (`heldBack`), as on the map; rows without any known price (never
 * seen in an area or route fetch yet) and rows out of a full tank's round
 * trip (no effective price) sink to the bottom, sorted by distance.
 *
 * `originKnown` false (no position geolocation ever returned): the rows'
 * `distKm` start from a fallback area, not from the user, so they take no
 * part in the order — « Recommended » ranks on the sticker price alone,
 * « Distance » falls back to it (`effectiveFavSort`), and ties keep the
 * order the favorites were given in.
 */
export function sortFavoriteRows<
  T extends { price: number | null; distKm: number; closed?: boolean; old?: boolean },
>(
  rows: T[],
  sort: FavSort,
  app: Pick<AppStore, 'consumption' | 'tank'>,
  originKnown: boolean = true,
): T[] {
  const mode = effectiveFavSort(sort, originKnown);
  const km = (r: T) => (originKnown ? r.distKm : 0);
  return [...rows].sort((a, b) => {
    if (mode === 'distance') return km(a) - km(b);
    if (a.price == null && b.price == null) return km(a) - km(b);
    if (a.price == null) return 1;
    if (b.price == null) return -1;
    const after = heldBack(a, mode) - heldBack(b, mode);
    if (after) return after;
    if (mode === 'price') return a.price - b.price;
    const ea = effectiveLiterPrice(app, a.price, km(a));
    const eb = effectiveLiterPrice(app, b.price, km(b));
    if (ea === eb) return km(a) - km(b);
    return ea - eb;
  });
}

/**
 * Effective prices within this margin (cents) count as equal — feeds go
 * stale for days and distances are only estimated until the road matrix
 * lands, a cent of effective gap is noise, not a reason to drive farther.
 */
const RECO_TIE_CENTS = 1;

/**
 * Station crowned by the collapsed sheet card: the best DEAL, not the best
 * sticker price. Ranked on the effective per-litre price — a station a few
 * cents dearer but several km closer wins when the longer drive burns more
 * than it saves. Effective prices within RECO_TIE_CENTS are a tie and the
 * NEAREST tied station is picked, which also preserves selectByPrice's rule
 * that the recommendation never sends the user farther for a price
 * difference they cannot even see.
 *
 * A station known to be closed is only crowned when the whole zone is: a
 * better price is no use at a pump that is shut. Likewise an old price, which
 * may not be the one at the pump any more.
 */
export const selectRecommended = cached((app: AppStore): NearbyStation | null => {
  const f = app.fuel;
  const at = new Date(app.hoursAt);
  const visible = selectVisible(app);
  const open = visible.filter((s) => !knownClosed(s, at));
  const zone = comparable(open.length ? open : visible, f, app.hoursAt);
  const eff = (s: NearbyStation) => priceCents(rankPrice(app, s));
  const margin = app.hasKnownPos ? RECO_TIE_CENTS : 0;
  let min = Infinity;
  for (const s of zone) min = Math.min(min, eff(s));
  let pick: NearbyStation | null = null;
  for (const s of zone) {
    // A zone where no round trip fits the tank still crowns its nearest
    // station — every effective price is Infinity, which never satisfies the
    // tie test (Infinity − Infinity is NaN), yet an empty card would read as
    // « no stations » when the map clearly shows some.
    const tied = Number.isFinite(min) ? eff(s) - min <= margin : true;
    if (tied && (!pick || s.distKm < pick.distKm)) pick = s;
  }
  return pick;
});

/**
 * Station currently selected on the map (pin tapped / list row tapped).
 * Resolved against the map pins so a station outside the radius circle can
 * still be selected; null when no loaded area holds it.
 */
export const selectFocusStation = cached((app: AppStore): NearbyStation | null => {
  if (!app.focusStationId) return null;
  return selectMapStations(app).find((s) => s.id === app.focusStationId) ?? null;
});

/**
 * The station the zone leads with: the one selected on the map, else the
 * recommended one. Null means the zone has NOTHING to show — no card, and
 * therefore no list under it. Both arrangements key their empty state on it,
 * and on desktop the panel slot keys its height on it too, so the three can
 * never disagree about whether the zone is empty.
 */
export function selectZoneLead(app: AppStore): NearbyStation | null {
  return selectFocusStation(app) ?? selectRecommended(app);
}

/** true while the zone has no answer yet — first load, or a reload in flight */
export function selectZoneLoading(app: AppStore): boolean {
  const { status, refreshing } = app.stations;
  return status === 'idle' || status === 'loading' || (refreshing && selectZoneUnknown(app));
}

// ── Price tiers: « good deals » vs expensive stations ────────────────────────
/**
 * The feeds carry tenths of a cent but the UI displays cents — every price
 * comparison shown to the user (ranking, tiers, deltas) works on this
 * rounding, so two stations reading the same price always behave the same.
 */
export function priceCents(v: number): number {
  // 1.255 * 100 is 125.49999999999999, shown as 1.26: the margin absorbs it
  return Math.round(v * 100 + 1e-6);
}

/** Prices within this margin of the extremes always share their tier (€/L) */
const TIER_EPS = 0.01;
/** Share of the min→mean (resp. mean→max) gap folded into the extreme tiers */
const TIER_SPREAD = 0.25;

export type PriceTier = 'deal' | 'mid' | 'high';

export interface PriceStats {
  min: number;
  max: number;
  mean: number;
  /** Upper price bound of the « good deal » tier */
  dealMax: number;
  /** Lower price bound of the expensive tier */
  highMin: number;
  /**
   * « Good deal » floor for stations INSIDE the circle: the zone's cheapest
   * and its near-identical peers (± 1 ct) stay green even when the wider
   * loaded area hides a cheaper pump elsewhere. Null when the circle is
   * empty. Only in-zone stations use it, so a sparse circle still can't
   * repaint the rest of the map.
   */
  zoneDealMax: number | null;
}

/** The tier bounds of a set of prices, null when it is empty */
function priceScale(prices: number[]): Omit<PriceStats, 'zoneDealMax'> | null {
  if (!prices.length) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const p of prices) {
    if (p < min) min = p;
    if (p > max) max = p;
    sum += p;
  }
  const mean = sum / prices.length;
  return {
    min,
    max,
    mean,
    dealMax: min + Math.max(TIER_EPS, TIER_SPREAD * (mean - min)),
    highMin: max - Math.max(TIER_EPS, TIER_SPREAD * (max - mean)),
  };
}

/**
 * Price distribution tiering the pins, dots and list rows for the selected
 * fuel. Computed over ALL the stations of the painted area (the whole loaded
 * disc, not the earlier areas the map still draws, whose pins take this same
 * scale so their color never depends on the pan history) — NOT just the
 * radius circle:
 * scoping the scale to the circle while coloring the whole map made a sparse
 * circle degenerate the bounds (one lone station in the circle → everything
 * on screen ≤ its price + 1 ct turned green), so a small pan flipped pins
 * between red and green a few centimeters apart.
 * The tier bounds adapt to the spread: a station is a « good deal » when its
 * price sits within 1 ct of the cheapest — widened to a quarter of the
 * cheapest→average gap when prices are spread out — so SEVERAL stations at
 * near-identical low prices are all highlighted, not just the first one.
 * Symmetrically, prices hugging the maximum form the expensive tier.
 */
export const selectPriceStats = cached((app: AppStore): PriceStats | null => {
  const f = app.fuel;
  // The painted area only: the retained areas' pins are colored against it
  const pins = comparable(selectAreaPins(app), f, app.hoursAt);
  const scale = priceScale(pins.map((s) => effectivePrice(s, f)!.value));
  if (!scale) return null;
  let zoneMin = Infinity;
  for (const s of comparable(selectVisible(app), f, app.hoursAt)) {
    const p = effectivePrice(s, f)!.value;
    if (p < zoneMin) zoneMin = p;
  }
  return { ...scale, zoneDealMax: zoneMin === Infinity ? null : zoneMin + TIER_EPS };
});

/** The same scale for a trip: every priced station of its corridor */
const selectRouteStats = cached((app: AppStore): PriceStats | null => {
  const priced = app.routeState.stations.filter((s) => effectivePrice(s, app.fuel) != null);
  const scale = priceScale(
    comparable(priced, app.fuel, app.hoursAt).map((s) => effectivePrice(s, app.fuel)!.value),
  );
  return scale && { ...scale, zoneDealMax: null };
});

/**
 * Tier of a price against the area distribution — colors pins, dots and rows.
 * `inZone` (station inside the search circle) unlocks the zone floor: the
 * circle's cheapest and its ± 1 ct peers are « good deals » even when the
 * wider loaded area is cheaper somewhere else.
 */
export function priceTier(price: number, stats: PriceStats | null, inZone = false): PriceTier {
  if (!stats) return 'mid';
  const dealMax =
    inZone && stats.zoneDealMax != null ? Math.max(stats.dealMax, stats.zoneDealMax) : stats.dealMax;
  // Tier at DISPLAYED precision: a raw threshold falling inside a cent must
  // not split two stations both reading « 1,90 € » into green and gray
  if (priceCents(price) <= priceCents(dealMax)) return 'deal';
  // A tight area can make the two bounds overlap — being a good deal wins
  if (priceCents(price) >= priceCents(stats.highMin) && stats.highMin > stats.dealMax)
    return 'high';
  return 'mid';
}

/** Tier of a station's own price: an old one is neither a deal nor expensive */
export function stationTier(
  app: AppStore,
  s: NearbyStation,
  stats: PriceStats | null,
): PriceTier {
  const price = effectivePrice(s, app.fuel);
  if (!price || isOldPrice(price, app.fuel, app.hoursAt)) return 'mid';
  return priceTier(price.value, stats, s.searchKm <= app.radius);
}

/** Tier of a corridor station's price, against the whole trip */
export function routeStationTier(app: AppStore, s: RouteStation): PriceTier {
  const price = effectivePrice(s, app.fuel);
  if (!price || isOldPrice(price, app.fuel, app.hoursAt)) return 'mid';
  return priceTier(price.value, selectRouteStats(app));
}

/**
 * Tier of a station known by id only (a favorite, a station page), the same as
 * its pin's: on the painted area's scale, for every station the map draws. One
 * it does not draw has nothing to be compared with.
 */
export function loadedStationTier(app: AppStore, id: string): PriceTier {
  const byId = (s: Station) => s.id === id;
  const earlier = app.stations.others?.find(byId);
  const station =
    selectEnriched(app).find(byId) ??
    (earlier && enrichDistance(app, earlier, !selectTripOriginKnown(app)));
  return station ? stationTier(app, station, selectPriceStats(app)) : 'mid';
}

export const selectPriceRange = cached((app: AppStore): { min: number; max: number } | null => {
  const f = app.fuel;
  const zone = comparable(selectVisible(app), f, app.hoursAt);
  if (!zone.length) return null;
  // True extremes of the raw prices — selectByPrice ranks in cents with a
  // distance tie-break, so its first/last are not the exact min/max anymore
  let min = Infinity;
  let max = -Infinity;
  for (const s of zone) {
    const p = effectivePrice(s, f)!.value;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return { min, max };
});

/** What the price of the card is worth beside the cheapest of the circle */
export type ZoneTag =
  | { kind: 'cheapest' }
  /** Every price is the same: the closest one is what sets it apart */
  | { kind: 'nearest' }
  /** `amount` in €/L more than the cheapest, and what it buys, if anything */
  | { kind: 'dearer'; amount: number; gain?: { kind: 'open' } | { kind: 'closer'; km: number } };

/**
 * Compared at DISPLAYED precision: what the user reads is price shown − min
 * shown, never a tenth-of-a-cent artifact off by one.
 *
 * Null when there is nothing to compare against, and the card must then say
 * nothing: a circle holding fewer than two prices that are not old (a selected
 * pin keeps its card even then — pins are not radius-limited, see
 * selectMapStations), a station selected OUTSIDE the circle, which has no
 * « zone » to be cheap or dear in, or an old price.
 */
export function selectZoneTag(app: AppStore, station: NearbyStation | null): ZoneTag | null {
  if (!station || station.searchKm > app.radius) return null;
  const visible = selectVisible(app);
  const range = selectPriceRange(app);
  const compared = comparable(selectByPrice(app), app.fuel, app.hoursAt);
  const price = effectivePrice(station, app.fuel);
  if (compared.length < 2 || !range || !price || isOldPrice(price, app.fuel, app.hoursAt))
    return null;
  const min = priceCents(range.min);
  const gap = priceCents(price.value) - min;
  if (gap <= 0) {
    const nearest = visible.every((s) => s.distKm >= station.distKm);
    const same = priceCents(range.max) === min;
    if (same && nearest && selectTripOriginKnown(app)) return { kind: 'nearest' };
    return same && price.maximum ? null : { kind: 'cheapest' };
  }
  const at = new Date(app.hoursAt);
  const amount = gap / 100;
  // Several stations may share the lowest price: one that is open sets it
  const lowest = compared.filter((s) => priceCents(effectivePrice(s, app.fuel)!.value) === min);
  const cheapest = lowest.find((s) => !knownClosed(s, at)) ?? lowest[0];
  const status = stationOpenStatus(station, at);
  if (knownClosed(cheapest, at) && status?.open && !status.holiday)
    return { kind: 'dearer', amount, gain: { kind: 'open' } };
  const closerKm = cheapest.distKm - station.distKm;
  if (selectTripOriginKnown(app) && closerKm >= 1)
    return { kind: 'dearer', amount, gain: { kind: 'closer', km: Math.round(closerKm) } };
  return { kind: 'dearer', amount };
}

/**
 * The rows under the card, which already shows the recommended station: it is
 * left out, and comes first once the card shows another one.
 */
export const selectZoneRows = cached((app: AppStore): NearbyStation[] => {
  const reco = selectRecommended(app);
  const lead = selectZoneLead(app);
  const others = selectSorted(app).filter((s) => s.id !== reco?.id);
  return reco && lead && lead.id !== reco.id ? [reco, ...others] : others;
});

/** Is there anything to say under the card? */
export function selectZoneHasList(app: AppStore): boolean {
  return (
    selectZoneLead(app) != null && (selectZoneRows(app).length > 0 || selectZoneOutageCount(app) > 0)
  );
}

const routeConsumptionFactor = (route: Route): number =>
  speedConsumptionFactor(drivingSpeedKmh(route));

/**
 * How far the tank goes before its reserve, in km rounded to ten.
 * Scaled by the standing route's motorway factor like the optimizer's reach,
 * or the line sits past the point where the plan says the car runs dry.
 */
export function selectRangeKm(app: AppStore): number {
  const route = app.routeState.route;
  const factor = route ? routeConsumptionFactor(route) : 1;
  const startFuel = (app.tank * app.startTankPct) / 100;
  return Math.round(usableRangeKm(startFuel, app.consumption) / factor / 10) * 10;
}

/** Where on the trip the tank runs to its reserve: the "you must stop" line */
export function selectRangeLimitKm(app: AppStore): number {
  const route = app.routeState.route;
  const range = selectRangeKm(app);
  return route ? Math.round(placeAtDrivenKm(route, range)) : range;
}

/** Arrival narrative of the ribbon's last row, as data */
export type ArrivalEstimate =
  /** Arrival at `at` (epoch ms) once `stops` refuelling stops are folded in */
  | { kind: 'withStops'; stops: number; at: number; extraMin: number }
  /** The tank cannot make it without stopping */
  | { kind: 'autonomyShort' }
  /** The destination is in reach, but not with `percent` % left in the tank */
  | { kind: 'arrivalFloorUnmet'; percent: number }
  | { kind: 'direct'; at: number };

/**
 * The two clocks of a plan: `hoursAt`, now, is what the age of a price counts
 * from; the trip leaves at `departAt`, or now without one or once it has gone by.
 */
export type TripClock = Pick<AppStore, 'hoursAt' | 'departAt'>;

/** When the trip leaves, null for now */
export function selectDepartAt({ hoursAt, departAt }: TripClock): number | null {
  return departAt != null && departAt > hoursAt ? departAt : null;
}

const departureTime = (clock: TripClock): number => selectDepartAt(clock) ?? clock.hoursAt;

/**
 * A stop the plan does without when it can: closed `minute` minutes after the
 * departure, or priced too long ago to rely on.
 */
function heldBackAt(s: RouteStation, fuel: FuelId, clock: TripClock, minute: number): boolean {
  return (
    knownClosed(s, new Date(departureTime(clock) + minute * 60_000)) ||
    isOutdatedPrice(effectivePrice(s, fuel), fuel, clock.hoursAt)
  );
}

/** Candidate stations of the current route plan — pure, shared by the matrix
    effect and the selectors so both always describe the same set. A plan
    stands as long as a corridor stands: `stations` may be the previous key's
    while a recompute runs, and the plan keeps describing them. */
export function planCandidatesFor(
  routeState: RouteState,
  fuel: FuelId,
  vehicle: { tank: number; consumption: number; startTankPct: number },
  plannedStops: Record<string, boolean>,
  matrixMaxPoints: number | undefined,
  clock: TripClock,
): RouteCandidate[] {
  const route = routeState.route;
  if (!route || routeState.stations.length === 0) return [];
  const cap = Math.min(MATRIX_MAX_POINTS, matrixMaxPoints ?? MATRIX_MAX_POINTS) - 2;
  return selectRouteCandidates(route, routeState.stations, (s) => effectivePrice(s, fuel), {
    maxCandidates: cap,
    // Scaled like the optimizer's legs (motorway pace burns more), or the
    // window keeps stations the departure fuel cannot actually reach.
    firstWindowKm: placeAtDrivenKm(
      route,
      usableRangeKm((vehicle.tank * vehicle.startTankPct) / 100, vehicle.consumption) /
        routeConsumptionFactor(route),
    ),
    requiredIds: Object.keys(plannedStops).filter((id) => plannedStops[id]),
    isHeldBackAt: (s, minute) => heldBackAt(s, fuel, clock, minute),
  });
}

/** Everything the plan is computed from */
const PLAN_INPUTS = [
  'routeState',
  'sourceId',
  'fuel',
  'tank',
  'consumption',
  'startTankPct',
  'arrivalTankPct',
  'plannedStops',
  'hoursAt',
  'departAt',
] as const;
type PlanInputs = Pick<AppStore, (typeof PLAN_INPUTS)[number]>;

let lastPlanInputs: PlanInputs | undefined;

/** One object for as long as no input of the plan changes, whatever else does in the store */
function planInputs(app: PlanInputs): PlanInputs {
  const last = lastPlanInputs;
  if (last && PLAN_INPUTS.every((key) => Object.is(last[key], app[key]))) return last;
  const { routeState, sourceId, fuel, tank, consumption } = app;
  const { startTankPct, arrivalTankPct, plannedStops, hoursAt, departAt } = app;
  lastPlanInputs = {
    routeState,
    sourceId,
    fuel,
    tank,
    consumption,
    startTankPct,
    arrivalTankPct,
    plannedStops,
    hoursAt,
    departAt,
  };
  return lastPlanInputs;
}

/**
 * `cached`, kept across store objects while the inputs of the plan stand: a
 * letter typed in a field does not run the optimizer again. The selector sees
 * these inputs only, so that reading anything else is a type error.
 */
function cachedOnPlan<A extends (string | number)[], T>(
  select: (app: PlanInputs, ...args: A) => T,
): (app: PlanInputs, ...args: A) => T {
  const onInputs = cached(select);
  return (app, ...args) => onInputs(planInputs(app), ...args);
}

/**
 * Candidate stations of the current route plan — the bounded, geographically
 * distributed subset one matrix call can measure (lib/routeCandidates).
 */
export const selectPlanCandidates = cachedOnPlan((app): RouteCandidate[] =>
  planCandidatesFor(
    app.routeState,
    app.fuel,
    { tank: app.tank, consumption: app.consumption, startTankPct: app.startTankPct },
    app.plannedStops,
    // The standing trip's source, like the matrix effect — both must thin
    // the corridor to the same set, or the committed key never matches
    getProviders(app.routeState.trip?.source ?? app.sourceId).route.travelMatrixMaxPoints,
    app,
  ),
);

/**
 * Road legs the plan runs on: the committed matrix when it answers for the
 * current candidate set, the geometric estimate otherwise (loading, failure,
 * provider without a matrix backend). The quality flag rides along.
 */
const selectPlanLegs = cachedOnPlan((app): PlanLegs | null => {
  const { routeState } = app;
  const route = routeState.route;
  if (!route) return null;
  const candidates = selectPlanCandidates(app);
  const trip = routeState.trip;
  if (routeState.matrix === 'ready' && routeState.matrixCells && trip) {
    // Keyed on what the standing route was computed with, not on the form:
    // an endpoint or an option edited since belongs to the next trip
    const key = travelMatrixKey(
      trip.source,
      trip.from,
      trip.to,
      candidates.map((c) => c.station.id),
      trip,
    );
    if (key === routeState.matrixKey) {
      const legs = matrixPlanLegs(routeState.matrixCells, candidates, route);
      if (legs) return withoutFerries(legs, candidates, route);
    }
  }
  return withoutFerries(estimatePlanLegs(route, candidates), candidates, route);
});

/**
 * THE fuel-stop plan — pure solve over the candidate graph (lib/routeOptimizer):
 * the store only assembles immutable inputs, the algorithm lives outside it.
 * Null until the corridor has ever answered for a standing route — a plan over
 * stations that were never fetched would be an invention, not a computation.
 * User-picked stops (plannedStops) are constrained INTO the plan. One that the
 * strategy does not advise takes the place of one stop of its plan and leaves
 * the others (`swappedPlan`). Where it cannot, or where that plan has a single
 * stop, the stops the user did not pick stand only when the trip needs them.
 * The picks the optimizer cannot place (no price
 * for the fuel, off the corridor) surface in
 * `selectRouteAnalysis().invalidPlannedStopIds` instead of being ignored.
 * A station closed when the trip gets there, or whose price is outdated, is a
 * stop only when no plan does without, or when the user picked it.
 */
export function selectRoutePlan(app: AppStore): TripPlan | null {
  return selectRoutePlanFor(app, app.routeMode, 'picks');
}

/** A stretch this long at one end of a trip, without a station of any fuel, is
    a country without prices: no covered road is that empty */
const NO_PRICES_KM = 60;

/** Where the known stations of a trip begin and end, in km, when it starts or
    ends in a country without prices */
export interface PriceEdges {
  fromKm: number | null;
  toKm: number | null;
  /** The fuel of the trip, when that edge is its own and not that of a country */
  fromFuel?: FuelId;
  toFuel?: FuelId;
}

/** Read off the stations: a country that did not answer says nothing */
export const selectPriceEdges = cachedOnPlan((app): PriceEdges => {
  const { route, stations, corridorMissing } = app.routeState;
  if (!route || corridorMissing || stations.length === 0) return { fromKm: null, toKm: null };
  const kms = stations.map((s) => s.kmAlong);
  const first = Math.min(...kms);
  const last = Math.max(...kms);
  return {
    fromKm: drivenKm(route, 0, first) > NO_PRICES_KM ? first : null,
    toKm: drivenKm(route, last, route.distanceKm) > NO_PRICES_KM ? last : null,
  };
});

/** The same for the stations that sell the fuel of the trip, where it stops
    well before the others do: E85 at the Spanish border */
const selectFuelEdges = cachedOnPlan((app): PriceEdges => {
  const { route, stations, corridorMissing } = app.routeState;
  const kms = stations.filter((s) => effectivePrice(s, app.fuel)).map((s) => s.kmAlong);
  if (!route || corridorMissing || kms.length === 0) return { fromKm: null, toKm: null };
  const borders = selectPriceEdges(app);
  const first = Math.min(...kms);
  const last = Math.max(...kms);
  return {
    fromKm: drivenKm(route, borders.fromKm ?? 0, first) > NO_PRICES_KM ? first : null,
    toKm: drivenKm(route, last, borders.toKm ?? route.distanceKm) > NO_PRICES_KM ? last : null,
  };
});

/** The edges to tell with this plan. Those of the fuel count only where they
    are why it stops short, or why there is none. */
function planEdges(app: PlanInputs, plan: TripPlan | null): PriceEdges {
  const edges = { ...selectPriceEdges(app) };
  const { fromKm, toKm } = selectFuelEdges(app);
  if (toKm != null && plan?.nextFillKm != null) Object.assign(edges, { toKm, toFuel: app.fuel });
  if (fromKm != null && plan?.diagnostics?.noStationInRange) {
    Object.assign(edges, { fromKm, fromFuel: app.fuel });
  }
  return edges;
}

/** The fuels sold along a trip where no station has its own, not even out of
    stock. Null when one does, or when the stations are not all known. */
function fuelsSoldInstead({ fuel, routeState }: PlanInputs): FuelId[] | null {
  const { stations, corridorMissing } = routeState;
  if (corridorMissing || stations.some((s) => dealsIn(s, fuel))) return null;
  const sold = ALL_FUELS.filter((f) => stations.some((s) => s.prices[f] != null));
  return sold.length ? sold : null;
}

/** A plan, or its part up to the last station known */
export interface TripPlan extends RoutePlan {
  /** Km the next fill has to come before, somewhere the app has no price for, or with another fuel */
  nextFillKm?: number;
}

/** Share of the tank to leave the last station known with */
const LEAVE_PRICES_WITH = 0.9;

/**
 * The plan of a trip too long to end on the prices known: up to the last
 * station, passed with a full tank or nearly. It ends on the road at that
 * station's km, not at the station, whose detour would then be free. Null when neither a country
 * without prices nor a fuel sold no further explains it, or when even that station is out of reach.
 */
function planToLastPrice(
  app: PlanInputs,
  input: OptimizerInput,
  solve: (input: OptimizerInput) => RoutePlan,
): TripPlan | null {
  const { route } = app.routeState;
  if (!route || (selectPriceEdges(app).toKm ?? selectFuelEdges(app).toKm) == null) return null;
  let last = -1;
  input.stations.forEach((s, i) => {
    if (!input.originLegs[i]) return;
    if (last < 0 || s.positionKm > input.stations[last].positionKm) last = i;
  });
  if (last < 0) return null;
  const endKm = input.stations[last].positionKm;
  // Every leg to the destination, less the road past that point. That road is
  // timed at the average speed of the trip, which can be more than a station
  // needs to the destination: all of them lose the same, so that what sets
  // them apart stays exact.
  const past = 1 - endKm / drivenKm(route, 0, route.distanceKm);
  const lastKm = placeAtDrivenKm(route, endKm);
  const ferryAfter = atSea(route, lastKm, route.distanceKm).min;
  const ferryMin = input.ferryMin ?? 0;
  const cut = (of: keyof TravelLeg, km: number) =>
    Math.min(km, ...input.destinationLegs.flatMap((leg) => (leg ? [leg[of]] : [])));
  const cutKm = cut('distanceKm', input.direct.distanceKm * past);
  const cutMin = cut('durationMin', (input.direct.durationMin - ferryMin) * past + ferryAfter);
  const upToEnd = (leg: TravelLeg): TravelLeg => ({
    distanceKm: leg.distanceKm - cutKm,
    durationMin: leg.durationMin - cutMin,
  });
  const plan = solve({
    ...input,
    direct: upToEnd(input.direct),
    destinationLegs: input.destinationLegs.map((leg) => leg && upToEnd(leg)),
    ferryMin: ferryMin - ferryAfter,
    minDestinationFuelLitres: app.tank * LEAVE_PRICES_WITH,
  });
  if (plan.status === 'infeasible') return null;
  const reachKm =
    usableRangeKm(plan.destinationFuelLitres, app.consumption) / routeConsumptionFactor(route);
  const nextFillKm = Math.round(placeAtDrivenKm(route, Math.floor((endKm + reachKm) / 10) * 10));
  return nextFillKm < route.distanceKm ? { ...plan, nextFillKm } : null;
}

/** The plan of a trip, or its part up to the last station known */
function planTrip(app: PlanInputs, input: OptimizerInput): TripPlan {
  const stationById = new Map(selectPlanCandidates(app).map((c) => [c.station.id, c.station] as const));
  const solve = (asked: OptimizerInput) =>
    planRouteOpenFirst(asked, (id, minute) =>
      heldBackAt(stationById.get(id)!, app.fuel, app, minute),
    );
  const plan = solve(input);
  if (plan.status !== 'infeasible' || plan.diagnostics?.arrivalFloorUnmet) return plan;
  return planToLastPrice(app, input, solve) ?? plan;
}

type PlanScope =
  /** The user's picks are constrained into the plan */
  | 'picks'
  /** The same, with no more stops of its own than the trip needs */
  | 'fewest'
  /** What the strategy chooses on its own */
  | 'free';

const selectRoutePlanFor = cachedOnPlan((app, strategy: RouteMode, scope: PlanScope): TripPlan | null => {
  const { routeState } = app;
  const route = routeState.route;
  if (!route) return null;
  if (routeState.stations.length === 0 && routeState.corridor !== 'ready') return null;
  if (!selectPlanLegs(app)) return null;
  const picks = plannablePicks(app);
  if (scope === 'free' && picks.length === 0) return selectRoutePlanFor(app, strategy, 'picks');
  if (scope === 'picks' && picks.length) {
    // Keeping stops the strategy advises on its own leaves its plan as it is
    const free = selectRoutePlanFor(app, strategy, 'free');
    const advised = new Set(free?.stops.map((s) => s.stationId));
    if (picks.every((id) => advised.has(id))) return free;
    return (free && swappedPlan(app, strategy, free, picks)) ?? selectRoutePlanFor(app, strategy, 'fewest');
  }
  const required = scope === 'fewest' ? picks : [];
  const plan = planTrip(app, optimizerInput(app, strategy, required)!);
  if (!plan.diagnostics || plan.diagnostics.arrivalFloorUnmet) return plan;
  const furthestReachableKm = placeAtDrivenKm(route, plan.diagnostics.furthestReachableKm);
  return { ...plan, diagnostics: { ...plan.diagnostics, furthestReachableKm } };
});

/**
 * The plan of the strategy with each pick it does not advise in the place of
 * one stop, the nearest it can replace, and the others kept. Null when a pick
 * can replace none, when the trip then takes more stops, or when a stop that
 * was open is reached closed.
 */
function swappedPlan(
  app: PlanInputs,
  strategy: RouteMode,
  free: TripPlan,
  picks: readonly string[],
): TripPlan | null {
  const legs = selectPlanLegs(app);
  if (!legs || free.status !== 'planned' || free.stops.length < 2) return null;
  const stationById = new Map(selectPlanCandidates(app).map((c) => [c.station.id, c.station] as const));
  const ids = free.stops.map((s) => s.stationId);
  const added = picks
    .filter((id) => !ids.includes(id))
    .map((id) => stationById.get(id)!)
    .sort((a, b) => a.kmAlong - b.kmAlong);
  for (const station of added) {
    const canReplace = stopReplacement(app, free, legs, ids);
    const away = (k: number) => Math.abs(stationById.get(ids[k])!.kmAlong - station.kmAlong);
    const [nearest] = ids
      .map((_, k) => k)
      .filter((k) => !picks.includes(ids[k]) && canReplace(station, k))
      .sort((a, b) => away(a) - away(b));
    if (nearest == null) return null;
    ids[nearest] = station.id;
  }
  const solve = (required: string[]): TripPlan => {
    const found = planTrip(app, optimizerInput(app, strategy, required)!);
    // Kept, but with nothing left to buy there: the trip drives past it
    const idle = found.stops
      .filter((s) => s.purchasedLitres === 0 && !picks.includes(s.stationId))
      .map((s) => s.stationId);
    return idle.length ? solve(required.filter((id) => !idle.includes(id))) : found;
  };
  const plan = solve(ids);
  if (plan.status !== 'planned' || plan.stops.length > free.stops.length) return null;
  if ((plan.nextFillKm == null) !== (free.nextFillKm == null)) return null;
  const heldBack = (p: TripPlan) =>
    p.stops
      .filter((s) => !picks.includes(s.stationId))
      .filter((s) => heldBackAt(stationById.get(s.stationId)!, app.fuel, app, s.arrivalAtMinute))
      .map((s) => s.stationId);
  const before = heldBack(free);
  return heldBack(plan).every((id) => before.includes(id)) ? plan : null;
}

/** The picked stops the optimizer can place */
function plannablePicks(app: PlanInputs): string[] {
  const candidateIds = new Set(selectPlanCandidates(app).map((c) => c.station.id));
  return Object.keys(app.plannedStops).filter((id) => app.plannedStops[id] && candidateIds.has(id));
}

/** Null while no route stands */
function optimizerInput(
  app: PlanInputs,
  strategy: RouteMode,
  requiredStationIds: string[],
): OptimizerInput | null {
  const { route } = app.routeState;
  const legs = selectPlanLegs(app);
  if (!legs || !route) return null;
  return {
    stations: selectPlanCandidates(app).map((c) => ({
      id: c.station.id,
      positionKm: planPositionKm(route, c.projectionKm),
      priceMilli: c.priceMilli,
    })),
    direct: legs.direct,
    originLegs: legs.origin,
    destinationLegs: legs.destination,
    stationLegs: legs.between,
    ferryMin: atSea(route, 0, route.distanceKm).min,
    tankLitres: app.tank,
    consumptionLitresPer100Km: app.consumption,
    startFuelLitres: (app.tank * app.startTankPct) / 100,
    minDestinationFuelLitres: (app.tank * app.arrivalTankPct) / 100,
    strategy,
    requiredStationIds,
    quality: legs.quality,
  };
}

/** `RouteAnalysis.leaveWithPct` */
const selectLeaveWithPct = cachedOnPlan((app): number | null => {
  // Which strategy ranks the plans does not change whether one exists
  const input = optimizerInput(app, 'price', plannablePicks(app));
  return input && smallestStartTankPct(input, app.startTankPct, (asked) => planTrip(app, asked));
});

/**
 * €/L a stop costs over the stop of the cheapest plan. Only said of two plans
 * with one stop each: with more, a single price stands against no other one.
 * Null too when both stop at the same place, or when the stop costs no more.
 */
export function selectStopGap(app: AppStore, view: PlanStopView): number | null {
  const plan = selectRoutePlan(app);
  const cheapest = selectRoutePlanFor(app, 'price', 'picks');
  if (plan?.stops.length !== 1 || cheapest?.stops.length !== 1) return null;
  const other = app.routeState.stations.find((s) => s.id === cheapest.stops[0].stationId);
  const price = effectivePrice(view.station, app.fuel);
  const lowest = other && effectivePrice(other, app.fuel);
  if (!price || !lowest || isOldPrice(price, app.fuel, app.hoursAt)) return null;
  const gap = priceCents(price.value) - priceCents(lowest.value);
  return gap > 0 ? gap / 100 : null;
}

/** One way to refuel on the trip, and what it comes to */
export interface RouteOption {
  /** The strategies that come to these figures, the first one names the option */
  modes: RouteMode[];
  /** €/L, averaged over the litres bought when there are several stops */
  price: number;
  /** Driving minutes the stops add, the halts themselves left out */
  detourMin: number;
}

/**
 * The strategies side by side. One that is no better than another on either
 * figure on screen joins it: it brings nothing to choose. The one in use keeps
 * its own figures, those of the stops shown under it. They are compared
 * without the user's picks, which belong to every plan. Empty when there is
 * nothing to choose between: no stop to make, or a single option.
 */
export const selectRouteOptions = (app: PlanInputs & Pick<AppStore, 'routeMode'>): RouteOption[] =>
  routeOptionsFor(app, app.routeMode);

const routeOptionsFor = cachedOnPlan((app, inUse: RouteMode): RouteOption[] => {
  const detourMinById = selectDetourMinById(app);
  const stationById = new Map(app.routeState.stations.map((s) => [s.id, s] as const));
  const byStops = new Map<string, RouteOption>();
  for (const mode of ['balanced', 'price', 'detour'] as const) {
    const plan = selectRoutePlanFor(app, mode, 'free');
    if (plan?.status !== 'planned') continue;
    const key = plan.stops.map((s) => s.stationId).join();
    const same = byStops.get(key);
    if (same) {
      same.modes.push(mode);
      continue;
    }
    const litres = plan.stops.reduce((sum, s) => sum + s.purchasedLitres, 0);
    const price =
      plan.stops.length === 1 || litres <= 0
        ? plan.stops[0].priceMilli / 1000
        : plan.totalPurchaseCostCents / litres / 100;
    const detourMin = plan.stops.reduce(
      (sum, s) => sum + (detourMinById[s.stationId] ?? stationById.get(s.stationId)?.detourMin ?? 0),
      0,
    );
    byStops.set(key, { modes: [mode], price, detourMin });
  }
  const found = [...byStops.values()];
  /** The first of two with the same figures stands */
  const covers = (a: RouteOption, b: RouteOption) => {
    const dearer = priceCents(a.price) - priceCents(b.price);
    const longer = a.detourMin - b.detourMin;
    if (a === b || dearer > 0 || longer > 0) return false;
    if (dearer === 0 && longer === 0) return found.indexOf(a) < found.indexOf(b);
    return !b.modes.includes(inUse);
  };
  const options = found.filter((o) => !found.some((other) => covers(other, o)));
  for (const o of found) {
    if (!options.includes(o)) options.find((kept) => covers(kept, o))?.modes.push(...o.modes);
  }
  return options.length > 1 ? options : [];
});

/** Opening status of a station when the trip reaches it */
export interface StopHours {
  /** Estimated arrival there, leaving now (epoch ms) */
  at: number;
  /** The station's clock, the one its hours are written in. The device's when undefined. */
  timeZone?: string;
  status: OpenStatus;
}

/** Why a stop is in the plan: the strategy advises it, the user picked it, or
    the trip cannot do without another stop beside the picked ones */
export type PlanStopRole = 'advised' | 'picked' | 'needed';

/** One plan stop resolved to its display station */
export interface PlanStopView {
  station: RouteStation;
  stop: PlannedFuelStop;
  role: PlanStopRole;
  /** What the tank still takes after what the plan buys there */
  fill: { litres: number; costCents: number };
  /** Cents a full tank there saves on the price of the arrival, when worth
      saying. On the last stop only: more litres before it only take from what
      it sells, and none of them reach the arrival. */
  fullTankSavingCents: number | null;
}

/** A station where a trip without a stop would do well to fill up */
export interface FullTankTip {
  station: RouteStation;
  savingCents: number;
}

export interface RouteAnalysis {
  /** The computed plan (null while no corridor ever answered) */
  plan: TripPlan | null;
  priceEdges: PriceEdges;
  /** The fuels its stations do sell, when there is no plan and none of them
      sells the one of the trip. Null otherwise. */
  soldInstead: FuelId[] | null;
  /** Plan stops in driving order, resolved to their stations */
  planStops: PlanStopView[];
  /** For a trip that needs no stop: the one a full tank saves the most at */
  fullTankTip: FullTankTip | null;
  /** Best candidates OUTSIDE the plan, km order — browsing, never « the » plan */
  alternatives: RouteStation[];
  /**
   * Every other station the plan could have stopped at, best first — on the
   * route map as plain dots, so a pump the list has no row for is still there
   * to open and to add.
   */
  otherCandidates: RouteStation[];
  /** Place of the trip where the departure tank runs to its reserve */
  limitKm: number;
  /** What that tank can drive; a ferry of the trip puts `limitKm` further */
  rangeKm: number;
  /** The departure tank runs dry before the arrival */
  showLimit: boolean;
  arrival: ArrivalEstimate | null;
  /** The clock of the destination (`arrivalClockZone`). The device's when
      undefined. */
  arrivalTimeZone?: string;
  /** Stops the user picked by hand — constrained into the plan */
  plannedStops: RouteStation[];
  /**
   * What « Start the trip » hands to Maps: the plan's stops in driving order
   * (the user's picks are already in it), `[]` for a trip that needs none.
   * Null while no plan stands, and for an infeasible one — there is no trip
   * to start on a plan that says the tank cannot make it.
   */
  tripStops: RouteStation[] | null;
  /** User picks the optimizer could not place (no usable price / off corridor) */
  invalidPlannedStopIds: string[];
  /** Names that tell its stations apart, by station id; see `tripName` */
  names: Map<string, string>;
  /** The picked stop without which the trip would be possible */
  blockingStop: RouteStation | null;
  /**
   * With no station in reach of the departure tank: the smallest one, in
   * percent, the trip can be made with. Null when a full one is not enough.
   */
  leaveWithPct: number | null;
  /**
   * Minutes a lone stop at this candidate adds to the trip, on the plan's OWN
   * legs — routed whenever the matrix answered. This is what the cards must
   * display: `detourMin` is the load-time crow-flies estimate, and showing it
   * next to a plan optimized on real road legs makes the solver look wrong
   * (a motorway aire measures 0 m off the polyline yet can cost +13 min of
   * access; the plan rightly avoids it, the stale label says « no detour »).
   */
  detourMinById: Record<string, number>;
  /**
   * What the published hours say about each station shown (plan stops and
   * alternatives), at the time the trip would reach it. No entry when
   * the source does not say.
   */
  hoursAtArrivalById: Record<string, StopHours>;
  /** Σ litres to buy across the plan */
  purchaseLitres: number | null;
  /** Σ purchases, integer cents — the only cash figure of the trip */
  purchaseCostCents: number | null;
  destinationFuelLitres: number | null;
  /** routed = matrix legs; estimated = geometric fallback (say so in the UI) */
  quality: PlanQuality | null;
}

/** Number of alternative stations offered around the plan, one per stop when
    it has more stops than that */
const MAX_ALTERNATIVES = 4;

/**
 * Two pumps this close along the road are the same place to stop. The list
 * holds four rows for the whole trip: the three best-scored pumps of the
 * departure town at KM 1–3 said one thing three times, and left the rest of
 * the road — the last town before the mountains — unmentioned.
 */
const ALTERNATIVE_SPACING_KM = 5;

/** On another stretch of `ALTERNATIVE_SPACING_KM` than all of these */
const isApart = (s: RouteStation, from: readonly RouteStation[]) =>
  from.every((k) => Math.abs(k.kmAlong - s.kmAlong) >= ALTERNATIVE_SPACING_KM);

/**
 * The first `max` of a best-first list, at most one per stretch of
 * `ALTERNATIVE_SPACING_KM` — the best of each place, in ranking order. When
 * the road does not hold `max` distinct places, the leftover slots go back to
 * the ranking alone: a short list is not better than a second pump in town.
 * `dealt` is listed whatever its rank.
 */
function spreadAlongRoute(
  ranked: readonly RouteStation[],
  max: number,
  dealt: readonly RouteStation[] = [],
): RouteStation[] {
  const kept = [...dealt];
  for (const s of ranked) {
    if (kept.length >= max) break;
    if (isApart(s, kept)) kept.push(s);
  }
  for (const s of ranked) {
    if (kept.length >= max) break;
    if (!kept.includes(s)) kept.push(s);
  }
  return kept;
}

/**
 * `max` stations dealt to the stops in turn, in the order of the road: each
 * time the best one left that can take the place of that stop. A stop that
 * nothing can replace gives its turn to the next.
 */
function dealToStops(
  ranked: readonly RouteStation[],
  stops: number,
  max: number,
  canReplace: (station: RouteStation, stop: number) => boolean,
): RouteStation[] {
  const dealt: RouteStation[] = [];
  for (let before = -1; before < dealt.length; ) {
    before = dealt.length;
    for (let k = 0; k < stops && dealt.length < max; k++) {
      const best = ranked.find((s) => isApart(s, dealt) && canReplace(s, k));
      if (best) dealt.push(best);
    }
  }
  return dealt;
}

/**
 * Whether a candidate can take the place of one of these stops, the others
 * kept: reached from the stop before it with a full tank, or from the
 * departure with its level, and from there on to the next stop or the arrival.
 */
function stopReplacement(
  app: PlanInputs,
  /** Where the trip ends: the arrival, or the last price */
  plan: TripPlan,
  legs: PlanLegs,
  stopIds: readonly string[],
): (station: RouteStation, stop: number) => boolean {
  const route = app.routeState.route!;
  const candidates = selectPlanCandidates(app);
  const indexById = new Map(candidates.map((c, i) => [c.station.id, i] as const));
  const at = stopIds.map((id) => indexById.get(id)!);
  const kmAt = (i: number | undefined) => (i == null ? null : candidates[i].station.kmAlong);
  const factor = routeConsumptionFactor(route);
  const litres = (km: number) => litresForKm(km, app.consumption) * factor;
  // Less one unit of the grid the plan counts its litres on: what is offered
  // here must hold there
  const makes = (leg: TravelLeg | null | undefined, fuel: number, floor = 0) => {
    if (!leg) return false;
    const left = fuel - FUEL_UNIT_LITRES;
    const burnt = litres(leg.distanceKm);
    return legIsFeasible(left, burnt) && left - burnt >= floor;
  };
  // A plan that ends on the last price passes it with a tank nearly full
  const { toKm } = planEdges(app, plan);
  const past =
    plan.nextFillKm != null && toKm != null ? drivenKm(route, toKm, route.distanceKm) : null;
  const makesEnd = (leg: TravelLeg | null) =>
    past == null
      ? makes(leg, app.tank, (app.tank * app.arrivalTankPct) / 100)
      : makes(
          leg && { ...leg, distanceKm: Math.max(0, leg.distanceKm - past) },
          app.tank,
          app.tank * LEAVE_PRICES_WITH,
        );

  return (station, stop) => {
    const i = indexById.get(station.id)!;
    const [before, after] = [at[stop - 1], at[stop + 1]];
    if (station.kmAlong <= (kmAt(before) ?? -Infinity)) return false;
    if (station.kmAlong >= (kmAt(after) ?? Infinity)) return false;
    const reached =
      before == null
        ? makes(legs.origin[i], (app.tank * app.startTankPct) / 100)
        : makes(legs.between[before][i], app.tank);
    return reached && (after == null ? makesEnd(legs.destination[i]) : makes(legs.between[i][after], app.tank));
  };
}

/**
 * What a lone stop at candidate `i` would add to the trip — DRIVING km and
 * minutes over the direct leg (the refuelling halt itself is the same at every
 * station, so scoring and display both leave it out: it cannot change a
 * ranking and it would muddy the label). Measured on the plan's own legs, so
 * it is a routed figure whenever the matrix answered. `null` when the
 * candidate is not connected in both directions.
 */
function alternativeDetour(legs: PlanLegs, i: number): { km: number; min: number } | null {
  const there = legs.origin[i];
  const back = legs.destination[i];
  if (!there || !back) return null;
  return {
    km: Math.max(0, there.distanceKm + back.distanceKm - legs.direct.distanceKm),
    min: Math.max(0, there.durationMin + back.durationMin - legs.direct.durationMin),
  };
}

export type TripStopAction =
  /** Not a stop of the trip, and it can be */
  | 'add'
  /** The plan stops there on its own */
  | 'keep'
  /** Picked by the user, who leaves the plan without it */
  | 'remove'
  /** Picked by the user where the strategy stops anyway */
  | 'kept';

/**
 * What the page of a station of the road can change of the trip. Null when the
 * plan could not stop there: no price for the fuel, or no way there and back.
 */
export function selectTripStopAction(app: AppStore, stationId: string): TripStopAction | null {
  return tripStopAction(app, app.routeMode, stationId);
}

const tripStopAction = cachedOnPlan((app, strategy: RouteMode, id: string): TripStopAction | null => {
  const plan = selectRoutePlanFor(app, strategy, 'picks');
  if (!plan) return null;
  const stopsThere = (p: TripPlan | null) => !!p?.stops.some((s) => s.stationId === id);
  if (app.plannedStops[id]) {
    return stopsThere(selectRoutePlanFor(app, strategy, 'free')) ? 'kept' : 'remove';
  }
  if (stopsThere(plan)) return 'keep';
  const at = selectPlanCandidates(app).findIndex((c) => c.station.id === id);
  const legs = selectPlanLegs(app);
  if (at >= 0) return legs && alternativeDetour(legs, at) ? 'add' : null;
  // Thinned out of the candidates, it may still enter them once picked
  const { tank, consumption, startTankPct } = app;
  const withIt = planCandidatesFor(
    app.routeState,
    app.fuel,
    { tank, consumption, startTankPct },
    { ...app.plannedStops, [id]: true },
    getProviders(app.routeState.trip?.source ?? app.sourceId).route.travelMatrixMaxPoints,
    app,
  );
  return withIt.some((c) => c.station.id === id) ? 'add' : null;
});

/** `RouteAnalysis.detourMinById` */
const selectDetourMinById = cachedOnPlan((app): Record<string, number> => {
  const minutes: Record<string, number> = {};
  const legs = selectPlanLegs(app);
  if (!legs) return minutes;
  selectPlanCandidates(app).forEach((c, i) => {
    const d = alternativeDetour(legs, i);
    if (d) minutes[c.station.id] = Math.round(d.min);
  });
  return minutes;
});

/**
 * Alternatives ranked the way the SELECTED STRATEGY ranks the plan — the chips
 * have to act on the whole ribbon, not only on the stops the solver kept. Price
 * folds the fuel burnt reaching the pump into the per-litre price (the same
 * effectiveLiterPrice the map recommendation uses), « Least detour » ranks on
 * the minutes the halt adds, « Best trade-off » values those minutes in money.
 * Ranking a « Least detour » list by raw price offered the cheapest bargains
 * 20 km off the road under a chip that promises the opposite.
 */
function alternativeScore(
  app: Pick<AppStore, 'consumption' | 'tank' | 'routeMode'>,
  priceMilli: number,
  detour: { km: number; min: number },
): number {
  // Half the round trip: effectiveLiterPrice charges the drive there AND back
  const effective = effectiveLiterPrice(app, priceMilli / 1000, detour.km / 2);
  if (app.routeMode === 'price') return effective;
  if (app.routeMode === 'detour') return detour.min;
  return effective * app.tank + (VALUE_OF_TIME_CENTS_PER_MIN / 100) * detour.min;
}

/** Can a saving be told on the price of this station? */
const savingTellable = (app: { fuel: FuelId; hoursAt: number }, s: Station): boolean =>
  !isOldPrice(effectivePrice(s, app.fuel), app.fuel, app.hoursAt);

/** The cheapest price near the arrival a saving can be told on, that of no
    station held back. Null without one: past the last price, nothing can be
    compared. */
const selectArrivalPriceMilli = cachedOnPlan((app): number | null => {
  const { route, stations } = app.routeState;
  if (!route) return null;
  let lowest: number | null = null;
  for (const s of stations) {
    if (s.kmAlong < route.distanceKm - ARRIVAL_STRETCH_KM) continue;
    const price = effectivePrice(s, app.fuel);
    if (!price || !savingTellable(app, s) || heldBackAt(s, app.fuel, app, route.durationMin)) continue;
    const milli = priceMilliPerLitre(price.value);
    if (lowest == null || milli < lowest) lowest = milli;
  }
  return lowest;
});

/** `RouteAnalysis.fullTankTip` */
const selectFullTankTip = cachedOnPlan((app): FullTankTip | null => {
  const { route } = app.routeState;
  const legs = selectPlanLegs(app);
  const arrivalMilli = selectArrivalPriceMilli(app);
  if (!route || !legs || arrivalMilli == null) return null;
  const startLitres = (app.tank * app.startTankPct) / 100;
  let best: (FullTankTip & { netCents: number }) | null = null;
  selectPlanCandidates(app).forEach((c, i) => {
    const there = legs.origin[i];
    const detour = alternativeDetour(legs, i);
    if (!there || !detour || !savingTellable(app, c.station)) return;
    if (heldBackAt(c.station, app.fuel, app, there.durationMin)) return;
    const burnt = litresForKm(there.distanceKm, app.consumption) * routeConsumptionFactor(route);
    // Out of reach without a stop before it
    if (!legIsFeasible(startLitres, burnt)) return;
    const savingCents = fullTankSavingCents({
      roomLitres: app.tank - startLitres + burnt,
      priceMilli: c.priceMilli,
      arrivalMilli,
      extraStopMin: detour.min,
    });
    if (savingCents == null) return;
    const netCents = savingCents - detour.min * VALUE_OF_TIME_CENTS_PER_MIN;
    if (!best || netCents > best.netCents) best = { station: c.station, savingCents, netCents };
  });
  return best;
});

/** The role of each stop of the plan. A stop the user did not pick is needed
    only when no plan through the picked ones has fewer of these: beside a
    picked stop the strategy advises as well, the other one may only be cheaper. */
function planStopRoles(app: AppStore, plan: RoutePlan): (id: string) => PlanStopRole {
  const others = (p: RoutePlan | null) =>
    p?.stops.filter((s) => !app.plannedStops[s.stationId]).length ?? 0;
  const needed =
    others(plan) < plan.stops.length &&
    others(plan) <= others(selectRoutePlanFor(app, app.routeMode, 'fewest'));
  return (id) => (app.plannedStops[id] ? 'picked' : needed ? 'needed' : 'advised');
}

/** Everything the route timeline needs, computed from real data */
export function selectRouteAnalysis(app: AppStore): RouteAnalysis {
  const { routeState } = app;
  const limitKm = selectRangeLimitKm(app);
  const route = routeState.route;
  const plan = selectRoutePlan(app);
  const candidates = selectPlanCandidates(app);
  const byId = new Map(routeState.stations.map((s) => [s.id, s] as const));

  const planStops: PlanStopView[] = [];
  if (plan) {
    const roleOf = planStopRoles(app, plan);
    const arrivalMilli = selectArrivalPriceMilli(app);
    for (const stop of plan.stops) {
      const station = byId.get(stop.stationId);
      if (!station) continue;
      const litres = Math.max(0, app.tank - stop.departureFuelLitres);
      const tellable =
        savingTellable(app, station) && !heldBackAt(station, app.fuel, app, stop.arrivalAtMinute);
      planStops.push({
        station,
        stop,
        role: roleOf(station.id),
        fill: { litres, costCents: Math.round((litres * stop.priceMilli) / 10) },
        fullTankSavingCents:
          arrivalMilli == null || !tellable || stop !== plan.stops[plan.stops.length - 1]
            ? null
            : fullTankSavingCents({ roomLitres: litres, priceMilli: stop.priceMilli, arrivalMilli }),
      });
    }
  }
  const planIds = new Set(plan?.stops.map((s) => s.stationId) ?? []);
  const legs = plan ? selectPlanLegs(app) : null;
  const indexById = new Map(candidates.map((c, i) => [c.station.id, i] as const));
  /** Minutes from the departure to a station out of the plan: straight there,
      or from the last stop of the plan before it, once filled up */
  const minuteAt = (i: number): number | undefined => {
    let before: PlanStopView | undefined;
    for (const p of planStops) if (p.station.kmAlong <= candidates[i].station.kmAlong) before = p;
    const from = before && indexById.get(before.station.id);
    // An estimated leg between two stations at the same km exists one way only
    const leg = from == null ? null : (legs?.between[from]?.[i] ?? legs?.between[i]?.[from]);
    return before && leg
      ? before.stop.arrivalAtMinute + REFUEL_STOP_MIN + leg.durationMin
      : legs?.origin[i]?.durationMin;
  };
  const ranked = !legs
    ? []
    : candidates
        .map((c, i) => ({
          c,
          detour: alternativeDetour(legs, i),
          minute: minuteAt(i),
        }))
        .filter((e) => !planIds.has(e.c.station.id) && e.detour != null)
        .map((e) => ({
          station: e.c.station,
          score: alternativeScore(app, e.c.priceMilli, e.detour!),
          heldBack: heldBackAt(e.c.station, app.fuel, app, e.minute ?? 0),
        }))
        // Closed when the trip gets there, or outdated, comes last; among the
        // others the strategy score is the ONLY ranking. Sorting the departure tank's
        // reach ahead of it looks prudent and is not: on a 20 % tank it fills
        // the list with whatever sits in the first 120 km — two pumps 20 min
        // off the road beat an on-corridor bargain further on — and an
        // alternative is something to swap INTO the plan, reached after the
        // stops that precede it. The timeline's « range limit » marker
        // is what says where the dry point falls.
        .sort(
          (a, b) =>
            Number(a.heldBack) - Number(b.heldBack) ||
            a.score - b.score ||
            (a.station.id < b.station.id ? -1 : 1),
        )
        .map((e) => e.station);
  const rows = Math.max(MAX_ALTERNATIVES, planStops.length);
  const dealt =
    plan && legs && planStops.length > 1
      ? dealToStops(
          ranked,
          planStops.length,
          rows,
          stopReplacement(app, plan, legs, plan.stops.map((s) => s.stationId)),
        )
      : [];
  const alternatives = spreadAlongRoute(ranked, rows, dealt).sort((a, b) => a.kmAlong - b.kmAlong);
  const offeredIds = new Set(alternatives.map((s) => s.id));
  const otherCandidates = ranked.filter((s) => !offeredIds.has(s.id));

  const picked = routeState.stations.filter((s) => app.plannedStops[s.id]);
  const candidateIds = new Set(candidates.map((c) => c.station.id));
  const invalidPlannedStopIds = picked.map((s) => s.id).filter((id) => !candidateIds.has(id));

  const free = plan?.status === 'infeasible' ? selectRoutePlanFor(app, app.routeMode, 'free') : null;
  const plannable = picked.filter((s) => candidateIds.has(s.id));
  const blockingStop =
    free && free.status !== 'infeasible'
      ? (plannable.find((s) => s.id === plan?.diagnostics?.unreachableRequiredStationId) ??
        (plannable.length === 1 ? plannable[0] : null))
      : null;

  const hoursAtArrivalById: Record<string, StopHours> = {};
  const addHours = (station: RouteStation, minute: number | undefined) => {
    if (minute == null) return;
    const at = departureTime(app) + minute * 60000;
    const status = stationOpenStatus(station, new Date(at));
    if (status) hoursAtArrivalById[station.id] = { at, timeZone: stationClockZone(station), status };
  };
  for (const { station, stop } of planStops) addHours(station, stop.arrivalAtMinute);
  for (const s of alternatives) addHours(s, minuteAt(indexById.get(s.id)!));

  const showLimit = !!route && limitKm < route.distanceKm && plan?.status !== 'direct';

  let nearestToEnd: RouteStation | undefined;
  if (route) {
    const fromEnd = (s: RouteStation) => route.distanceKm - s.kmAlong + s.offRouteKm;
    for (const s of routeState.stations) {
      if (!nearestToEnd || fromEnd(s) < fromEnd(nearestToEnd)) nearestToEnd = s;
    }
  }
  const end = route?.polyline[route.polyline.length - 1];
  const arrivalTimeZone = end && arrivalClockZone(end, nearestToEnd);

  let arrival: ArrivalEstimate | null = null;
  const leaves = selectDepartAt(app) ?? Date.now();
  // Past the last price, the stops to come are not known, nor is the time
  if (route && plan && plan.nextFillKm == null) {
    if (plan.status === 'planned') {
      arrival = {
        kind: 'withStops',
        stops: plan.stops.length,
        at: leaves + (route.durationMin + plan.extraDurationMin) * 60000,
        extraMin: Math.round(plan.extraDurationMin),
      };
    } else if (plan.status === 'infeasible') {
      arrival = plan.diagnostics?.arrivalFloorUnmet
        ? { kind: 'arrivalFloorUnmet', percent: app.arrivalTankPct }
        : { kind: 'autonomyShort' };
    } else {
      arrival = { kind: 'direct', at: leaves + route.durationMin * 60000 };
    }
  }

  // Told apart among those the trip lists first: along a whole road, the town
  // says more than the street
  const listed = [...planStops.map((p) => p.station), ...alternatives, ...picked];
  const names = new Map([
    ...distinctNames([...listed, ...otherCandidates]),
    ...listed.map((s) => [s.id, s.name] as const),
    ...distinctNames(listed),
  ]);

  return {
    plan,
    priceEdges: planEdges(app, plan),
    soldInstead: plan?.status === 'infeasible' ? fuelsSoldInstead(app) : null,
    planStops,
    fullTankTip: plan?.status === 'direct' ? selectFullTankTip(app) : null,
    names,
    alternatives,
    otherCandidates,
    limitKm,
    rangeKm: selectRangeKm(app),
    showLimit,
    arrival,
    leaveWithPct:
      plan?.diagnostics?.noStationInRange && !blockingStop ? selectLeaveWithPct(app) : null,
    arrivalTimeZone,
    plannedStops: picked,
    tripStops:
      plan?.status === 'planned'
        ? planStops.map((p) => p.station)
        : plan?.status === 'direct'
          ? []
          : null,
    invalidPlannedStopIds,
    blockingStop,
    detourMinById: plan ? selectDetourMinById(app) : {},
    hoursAtArrivalById,
    purchaseLitres: plan ? plan.stops.reduce((a, s) => a + s.purchasedLitres, 0) : null,
    purchaseCostCents: plan ? plan.totalPurchaseCostCents : null,
    destinationFuelLitres: plan && plan.nextFillKm == null ? plan.destinationFuelLitres : null,
    quality: plan?.quality ?? null,
  };
}
