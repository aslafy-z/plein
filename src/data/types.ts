// Data contracts — every provider (real or demo) speaks these types.
import type { StationCountry } from './stationIds';
import type { GeoPoint } from '../lib/geo';
import type { StationHours } from '../lib/hours';

// ── Fuels ────────────────────────────────────────────────────────────────────
// Ids are English technical symbols — they are persisted, put in shared links
// and used as record keys. `e10` / `e85` keep their EN 228 / EN 15293 grade
// codes. The user-facing labels live in the message catalog (lib/labels.ts).
export type FuelId = 'diesel' | 'e10' | 'unleaded98' | 'unleaded95' | 'e85' | 'lpg';

/** Every selectable fuel (filter sheet + settings) */
export const ALL_FUELS: FuelId[] = ['diesel', 'e10', 'unleaded98', 'unleaded95', 'e85', 'lpg'];

// ── Stations ─────────────────────────────────────────────────────────────────
/**
 * Normalized, filterable service tags (raw services kept for the detail
 * screen).
 *
 * `adBlue`, `toilets`, `food` and `truckLane` are published by some countries
 * only: Spain and Andorra for the first, France for the others. Their absence
 * therefore means « not there » in one country and « never asked » in the
 * next, which is why the filter reads them through `answersTag`
 * (state/selectors) instead of a bare `tags.includes`.
 */
export type ServiceTag =
  | 'open24h'
  | 'carWash'
  | 'shop'
  | 'airPump'
  | 'toilets'
  | 'food'
  | 'truckLane'
  | 'additives'
  | 'adBlue';
export const SERVICE_TAGS: ServiceTag[] = [
  'open24h',
  'carWash',
  'shop',
  'airPump',
  'toilets',
  'food',
  'truckLane',
  'additives',
  'adBlue',
];

/**
 * Extra products a source may list beyond the six graded fuels. The Spanish
 * flux carries a dozen of them, the Portuguese one its « especial »
 * (additivated) grades; providers emit these ids and the catalog supplies the
 * labels, so nothing translated leaks out of the parse layer.
 */
export type ExtraProductId =
  | 'dieselPremium'
  | 'petrolPremium'
  | 'agriculturalDiesel'
  | 'adBlue'
  | 'cng'
  | 'lng'
  | 'bioCng'
  | 'bioLng'
  | 'hydrogen'
  | 'renewableDiesel'
  | 'renewablePetrol'
  | 'biodiesel'
  | 'bioethanol'
  | 'heatingOilDelivered'
  | 'heatingOilOnSite';

export const EXTRA_PRODUCT_IDS: ExtraProductId[] = [
  'dieselPremium',
  'petrolPremium',
  'agriculturalDiesel',
  'adBlue',
  'cng',
  'lng',
  'bioCng',
  'bioLng',
  'hydrogen',
  'renewableDiesel',
  'renewablePetrol',
  'biodiesel',
  'bioethanol',
  'heatingOilDelivered',
  'heatingOilOnSite',
];

export interface FuelPrice {
  /** €/L, what the driver pays: a loyalty discount entered in Settings is off */
  value: number;
  /** €/L on the station's sign, only where `value` has a discount taken off */
  listed?: number;
  /** The highest price the law allows, not one the station published */
  maximum?: true;
  updatedAt?: string; // ISO timestamp
}

/**
 * A fuel the station normally sells but has run out of. Only the French flux
 * publishes these, and only its « temporary » kind lands here: its
 * « definitive » kind means the station stopped selling the fuel, which is
 * what a missing price already says. A fuel in outage never carries a price
 * at the same time — the price wins when a source sends both.
 */
export interface FuelOutage {
  /** ISO instant the outage was declared, when the source says */
  since?: string;
}

export interface Station {
  id: string;
  /** Display name, e.g. "Station U · Croix-Blanche" or "Station · Roanne" (gouv flux has no names) */
  name: string;
  /** Short initials for the avatar, e.g. "SU" */
  init: string;
  brand?: string; // "Système U", "TotalEnergies"… undefined when the source doesn't know
  lat: number;
  lng: number;
  address: string;
  city: string;
  postalCode?: string;
  prices: Partial<Record<FuelId, FuelPrice>>;
  /**
   * Fuels temporarily out of stock. Absent: no outage known — the Spanish,
   * Andorran and Portuguese fluxes publish none, and an area cached before
   * outages were read carries none until it revalidates.
   */
  outages?: Partial<Record<FuelId, FuelOutage>>;
  /** Normalized filterable tags */
  tags: ServiceTag[];
  /**
   * Services for the detail screen: an `ExtraProductId` when the source names
   * a known product, raw upstream text otherwise (the gouv flux writes free
   * text nobody can translate).
   */
  services: string[];
  /**
   * Price of an extra product, when the source publishes one. The Spanish and
   * Andorran fluxes price every product they list (AdBlue included) while the
   * French and Portuguese ones only ever name theirs, so this stays sparse and
   * a chip without an entry means « on sale, price unknown ».
   */
  extraPrices?: Partial<Record<ExtraProductId, FuelPrice>>;
  /** true when on a motorway (gouv `pop === 'A'`) */
  highway: boolean;
  /**
   * true when `lat`/`lng` were moved onto a mapped OpenStreetMap fuel POI
   * (src/data/fr/osmBrands.ts) — the forecourt itself rather than wherever
   * the source geocoded the station. Absent: the source's own position, which
   * can be hundreds of metres off in France and is right elsewhere.
   */
  positionFromPoi?: boolean;
  /** Opening hours when the source provides them (undefined = unknown) */
  hours?: StationHours;
}

/** A station enriched with position-relative info */
export interface NearbyStation extends Station {
  /** road km from the trip origin — the user's position (measured when known,
      estimated from crow-flies otherwise), or the search center when the
      searched area is out of the user's reach */
  distKm: number;
  /** km from the search area center (drives the radius filter) */
  searchKm: number;
  driveMin: number | null;
  /** `distKm` and `driveMin` are worked out from crow-flies, not measured */
  estimated: boolean;
}

/** A station enriched with route-relative info */
export interface RouteStation extends Station {
  /**
   * km from departure along the route, on the route's own distance scale.
   * Exact, not rounded: the fuel-stop optimizer orders its graph on it, and
   * two stations rounded to the same km could not chain. Views round it.
   */
  kmAlong: number;
  detourMin: number; // extra minutes to reach it and come back
  /**
   * Crow-flies km from the station to the nearest point of the route. Measured
   * ONCE, when the corridor loads: projecting a station onto the polyline
   * costs O(vertices), so a few hundred stations against a few thousand
   * vertices is seconds of main thread — never something a selector may redo.
   */
  offRouteKm: number;
}

// ── Providers ────────────────────────────────────────────────────────────────
export interface SourceCapabilities {
  /** Does this source know station brands? (gouv flux does not) */
  brands: boolean;
}

export interface StationsFetchOptions {
  /** Background refresh behind an already-painted cache: hint the browser to
   * schedule the requests behind user-visible work (fetchpriority low). */
  lowPriority?: boolean;
  /**
   * Retry / revalidation: a source that memoizes its downloads must not answer
   * from one that has already landed.
   */
  force?: boolean;
  /**
   * Called (possibly several times — keep the oldest) with the time the data
   * behind the answer was requested, by a source that may answer from a
   * download it memoized earlier. Never called by a source that always goes to
   * the network: the caller then stamps the moment the answer landed.
   */
  onFetchedAt?: (fetchedAt: number) => void;
  /**
   * Called when the source held more stations in the disc than it returns:
   * `coveredRadiusKm` is how far from the center the result is complete (the
   * farthest station kept, 0 when nothing can be claimed). Never called for a
   * complete result — the caller then records the radius it asked for.
   */
  onCapped?: (coveredRadiusKm: number) => void;
  /**
   * Called when a source merging several countries answers without some of
   * them: their stations are absent from the result, not absent on the ground.
   */
  onMissing?: (countries: StationCountry[]) => void;
  /**
   * Stations known SO FAR, published while the rest is on its way: a slow
   * network shows the nearest prices without waiting for the farthest ones, nor
   * for names and brands, which may still be absent here. `coveredRadiusKm` is
   * how far from the center the list is complete.
   */
  onPartial?: (stations: Station[], coveredRadiusKm: number) => void;
}

/** What a query by id can be asked and can report */
export interface StationsByIdOptions extends Pick<StationsFetchOptions, 'lowPriority'> {
  /**
   * Asks for names and brands too, which cost a source more than the prices.
   * Called with the stations before they have them.
   */
  onUnbranded?: (stations: Station[]) => void;
}

/** What a route query can report; the rest only makes sense for a disc */
export type RouteFetchOptions = Pick<StationsFetchOptions, 'onMissing' | 'onFetchedAt'>;

export interface StationsProvider {
  readonly id: DataSourceId;
  readonly capabilities: SourceCapabilities;
  /** Stations within radiusKm of a point (any fuel). */
  getStationsNear(center: GeoPoint, radiusKm: number, opts?: StationsFetchOptions): Promise<Station[]>;
  /** Stations within corridorKm of a route polyline. */
  getStationsAlong(
    polyline: GeoPoint[],
    corridorKm: number,
    opts?: RouteFetchOptions,
  ): Promise<Station[]>;
  /**
   * Stations by exact id, for a source that can answer cheaper than any geo
   * query — the French ODS flux filters `id in (…)` server-side, so N ids
   * cost one small request wherever they sit. Optional: a source whose
   * partition is coarser than a circle (province, district, country) gains
   * nothing over `getStationsNear` and leaves it undefined. Ids the source
   * cannot express are ignored, and a station missing upstream is simply
   * absent from the result.
   */
  getStationsByIds?(ids: readonly string[], opts?: StationsByIdOptions): Promise<Station[]>;
}

/**
 * What a geocoder result denotes, normalized across the national geocoders.
 * Suggestions are ranked by this (see `geocodeRank.ts`): someone looking for
 * cheap fuel means the town far more often than the street of the same name
 * three départements away. `poi` is a named point of interest — an airport, a
 * railway station, a stadium, a monument. `hamlet` is any inhabited or named
 * place smaller than a town or a village. `point` is a bare position the user
 * pasted, which no source returns.
 */
export type PlaceKind = 'locality' | 'hamlet' | 'poi' | 'street' | 'address' | 'point' | 'other';

export interface GeocodeResult {
  label: string; // "Bordeaux centre"
  sublabel: string; // "Gironde" — as the source spells it, empty when it has none
  point: GeoPoint;
  /**
   * Country to name in front of `sublabel`. The French and Spanish sources say
   * where a place is themselves (a département, a province) — proper nouns no
   * locale translates. The Andorran one returns the parish alone and the
   * Portuguese one an OSM district, so the country is the app's own word and
   * belongs to the catalog. France and Spain are named only when `sublabel` is
   * empty: the province of Zaragoza says nothing more than the town.
   */
  country?: GeocodeCountry;
  /** ISO code of a country no price source covers, named in front of `sublabel` */
  abroad?: string;
  /** Postcodes the query may name (`queryCoverage`) — never shown */
  postcode?: string;
  kind: PlaceKind;
}

/** A national source of the merged search — what a notice can name */
export type GeocodeCountry = 'fr' | 'es' | 'ad' | 'pt' | 'lu';

export interface GeocodeSearchOptions {
  /**
   * Where the map is looking. A merged search puts the country around that
   * point first among results that answer the query equally well — someone
   * browsing Portugal who types « Valen » means Valença before Valence.
   */
  near?: GeoPoint;
  /** Towns of the countries without prices too: a trip can end there */
  abroad?: boolean;
  /** The source of those towns did not answer. The rest of the list stands, but
      it must not be remembered (`withGeocodeMemo`). */
  onAbroadFailed?(): void;
  /**
   * Suggestions known SO FAR, published each time a source lands. « Automatic »
   * queries four national geocoders at once and one of them can be seconds
   * behind the others: the list fills in as they answer instead of waiting for
   * the slowest. The promise still resolves with the complete merge, so a view
   * can keep its spinner up until every source has concluded.
   */
  onPartial?(results: GeocodeResult[]): void;
  /**
   * The answer about to be returned is missing something a failure took away —
   * one source of a merge, or part of a source's own detail calls. It is still
   * the best list available and is returned as usual; the signal only says it
   * must not be remembered as THE answer to this query (`withGeocodeMemo`).
   *
   * `missing` names the countries whose source did not answer at all, when the
   * caller merges several; it is empty or absent when a source only lost part
   * of its own list.
   */
  onIncomplete?(missing?: readonly GeocodeCountry[]): void;
  /**
   * The countries whose source has not concluded yet, in display order —
   * published when a merge of several countries starts and again each time
   * one of them answers or fails (empty once all have). A view names them
   * while the search runs, the way `onIncomplete` names the ones that failed.
   * Only a merged search calls it; a single national geocoder does not.
   */
  onPending?(waiting: readonly GeocodeCountry[]): void;
}

export interface GeocodeProvider {
  search(query: string, opts?: GeocodeSearchOptions): Promise<GeocodeResult[]>;
}

/** A stretch of a route made on a ferry */
export interface Crossing {
  fromKm: number;
  toKm: number;
  durationMin: number;
}

export interface Route {
  /** Ferries included, as in `durationMin` */
  distanceKm: number;
  durationMin: number;
  polyline: GeoPoint[];
  /** In driving order; absent when there is none, or none is known */
  crossings?: Crossing[];
}

export type VehicleId = 'car' | 'motorcycle';

export interface RouteOptions {
  avoidMotorway?: boolean;
  avoidToll?: boolean;
  vehicle?: VehicleId;
}

/** Road distance & drive time to one target of a reach matrix */
export interface ReachInfo {
  distanceKm: number;
  durationMin: number;
}

export interface RouteProvider {
  getRoute(from: GeoPoint, to: GeoPoint, options?: RouteOptions): Promise<Route>;
  /**
   * Road distance/time from one origin to many targets in a single matrix
   * call. `null` per target when unroutable. Optional — sources without a
   * routing backend (demo) keep crow-flies distances.
   */
  getReachMatrix?(from: GeoPoint, targets: GeoPoint[]): Promise<Array<ReachInfo | null>>;
  /**
   * Full square road matrix between `points` — every point is both a source
   * and a target, so one call yields origin→station, station→station and
   * station→destination legs for the route fuel-stop plan. `null` per cell
   * when unroutable. Optional — the plan falls back to a geometric estimate
   * (and says so) when the provider has no matrix backend or the call fails.
   * Rejects with `TravelMatrixUnsupportedError` when the backend cannot answer
   * THIS request by design — nothing to retry, and not an outage.
   */
  getTravelMatrix?(
    points: GeoPoint[],
    options?: RouteOptions,
  ): Promise<Array<Array<ReachInfo | null>>>;
  /** Largest `points` a single getTravelMatrix call accepts */
  readonly travelMatrixMaxPoints?: number;
}

/**
 * The matrix backend cannot answer this request, by design rather than by
 * accident (a server-side limit the request is known to exceed). The matrix
 * stage settles on `unsupported` instead of `error`: no retry would succeed.
 */
export class TravelMatrixUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TravelMatrixUnsupportedError';
  }
}

// ── Source selection ─────────────────────────────────────────────────────────
export type DataSourceId = 'auto' | 'fr' | 'es' | 'ad' | 'pt' | 'lu' | 'demo';

export interface ProviderBundle {
  stations: StationsProvider;
  geocode: GeocodeProvider;
  route: RouteProvider;
}
