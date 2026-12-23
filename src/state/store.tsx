// App store — state, actions, async data loading, derived selectors.
// Single source of truth so map / list / detail / route never disagree.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
// Registers the locale strategy — imported first so nothing can reach a
// message function before Paraglide knows how to resolve the language.
import {
  applyLocale,
  currentLocale,
  explicitLocale,
  followBrowserLocale,
  syncDocumentLocale,
  type Locale,
} from '../lib/locale';
// Applies the pre-paint theme attribute's live half: browser-preference
// changes and the choice made in Settings.
import {
  applyAccent,
  applyTheme,
  currentAccent,
  currentTheme,
  explicitTheme,
  followBrowserTheme,
  onThemeChange,
  type Accent,
  type Theme,
} from '../lib/colorScheme';
import { useDebugMode, withDebugParam } from '../lib/debugMode';
import { IS_ANDROID, IS_IOS } from '../lib/env';
import { mapsHandoffUrl, tripHandoffUrl } from '../lib/mapsHandoff';
import {
  isForcedOffline,
  isOffline,
  onConnectivityChange,
  useForcedOffline,
} from '../lib/connectivity';
import { reportAreaLoad } from '../lib/debugState';
import type { GeoPoint } from '../lib/geo';
import { m } from '../paraglide/messages.js';
import { haversineKm, roundPoint } from '../lib/geo';
import {
  ALL_FUELS,
  SERVICE_TAGS,
  TravelMatrixUnsupportedError,
  type VehicleId,
  type DataSourceId,
  type FuelId,
  type FuelPrice,
  type GeocodeResult,
  type GeocodeSearchOptions,
  type NearbyStation,
  type ReachInfo,
  type Route,
  type RouteStation,
  type ServiceTag,
  type Station,
} from '../data/types';
import { getProviders } from '../data/providers';
import { fuelLabel } from '../lib/labels';
import { DESKTOP_QUERY } from '../lib/layout';
import { brandGroup } from '../lib/brandIcons';
import { listedPrice, netStations, withDiscount, type BrandDiscounts } from '../lib/brandDiscounts';
import {
  loadPersisted,
  markOnboarded,
  onboardedFromSearch,
  savePersisted,
  type FavoriteStation,
  type MapsSiteId,
  type PersistedSettings,
  type SearchedPlace,
} from './persist';
import { pushSearchIn } from './searchHistory';
import {
  CHANGELOG,
  latestChangelogId,
  unseenChangelog,
  type ChangelogEntry,
  type WhatsNewView,
} from '../lib/changelog';
import { beginRouteTiming, markRoute } from '../lib/perf';
import {
  CROW_ROAD_FACTOR,
  VALUE_OF_TIME_CENTS_PER_MIN,
  effectiveLiterPrice,
  speedConsumptionFactor,
  usableRangeKm,
} from '../lib/fuelEconomics';
import {
  estimatePlanLegs,
  matrixPlanLegs,
  projectCorridor,
  selectRouteCandidates,
  type PlanLegs,
  type RouteCandidate,
} from '../lib/routeCandidates';
import {
  planRouteOpenFirst,
  type PlanQuality,
  type PlannedFuelStop,
  type RoutePlan,
} from '../lib/routeOptimizer';
import {
  beginCorridor,
  beginGeometry,
  beginMatrix,
  commitCorridor,
  commitGeometry,
  commitMatrix,
  declineMatrix,
  failCorridor,
  failGeometry,
  failMatrix,
  initialRouteState,
  matrixBlocked,
  routeKey,
  travelMatrixKey,
  type RouteEndpoints,
  type RouteState,
} from './routePipeline';
import {
  FIX_JITTER_KM,
  FIX_MAX_CACHED_MS,
  FIX_OLD_MS,
  FIX_REFRESH_MS,
  canLocateSilently,
  fixAge,
  fixTime,
} from '../lib/positionAge';
import { mapUrlQuery, parseMapUrl, stationUrlQuery } from '../lib/mapUrl';
import { fuelOutage, isLiveOutage } from '../lib/outages';
import {
  coordinateLabel,
  parseRouteUrl,
  routeScreenFromUrl,
  routeUrlQuery,
  type RouteUrlView,
} from '../lib/routeUrl';
import {
  mapViewShareData,
  routeShareData,
  stationShareData,
  type ShareData,
} from '../lib/share';
import {
  collectCachedStations,
  readStationsCache,
  writeStationsCache,
  isExpired,
  MAX_CACHE_AGE_MS,
  STALE_MS,
} from '../data/stationsCache';
import {
  planFavoriteRefresh,
  pruneFavoritePrices,
  readFavoritePrices,
  recordFavoritePrices,
  type FavoritePriceEntry,
} from '../data/favoritePrices';
import { distinctNames } from '../lib/stationNames';
import { isOldPrice, isOutdatedPrice } from '../lib/priceAge';
import { reversedTrip } from '../lib/reverseTrip';
import { knownClosed, stationClockMinutes, stationOpenStatus, type OpenStatus } from '../lib/hours';
import {
  carryMissing,
  fillMissing,
  missingRetryMs,
  type CountryAnswer,
} from '../data/partialArea';
import { useSharedList } from './sharedList';
import { normalizeStationId, stationCountry, type StationCountry } from '../data/stationIds';
import {
  installReady,
  isStandalone,
  promptInstall as nativeInstallPrompt,
  subscribeInstall,
} from '../lib/installPrompt';

// ── Constants ────────────────────────────────────────────────────────────────
/** Toulouse Capitole — default position when geolocation is unavailable */
export const DEFAULT_POS: GeoPoint = { lat: 43.6047, lng: 1.4442 };
export const MAX_RADIUS_KM = 25;
/** Two search centers this close are the same fetch (≈ the cache key's 11 m) */
const SAME_CENTER_KM = 0.011;
/** How long a fix may take before the app says out loud that it is locating */
const GEO_SPINNER_DELAY_MS = 350;
/** Pace of `hoursAt`: each move may change the plan, and ask for its road legs again */
const HOURS_TICK_MS = 5 * 60_000;
/** Give up on a fix after this — past it the last known area is what we have */
const GEO_TIMEOUT_MS = 10000;
/** How long a trip departing from « My position » waits for a FRESH fix when an
    older one is already known — past it, that one is what we have */
const ROUTE_FIX_GRACE_MS = 4000;
/** Vehicle profile presets (tank L, consumption L/100 km, default fuel) — adjustable in Settings */
export const VEHICLE_PRESETS: Record<
  VehicleId,
  { tank: number; consumption: number; fuel: FuelId }
> = {
  car: { tank: 50, consumption: 6.5, fuel: 'diesel' },
  motorcycle: { tank: 15, consumption: 5, fuel: 'e10' },
};
const DEFAULT_CONSUMPTION = VEHICLE_PRESETS.car.consumption;
/** Radius (km) of the circle until the user changes it, and after « Reset » in the filters */
const DEFAULT_RADIUS_KM = 5;
/** Default departure tank level (%) — adjustable on the route setup */
const DEFAULT_START_TANK_PCT = 70;
/** Default arrival floor (%) — a plan should not land on fumes unless asked to */
const DEFAULT_ARRIVAL_TANK_PCT = 10;
/**
 * Points of one fuel-plan matrix call: origin + candidate stations +
 * destination. This is OUR budget, not a backend limit — 32 keeps the request
 * small while covering ~30 stations, plenty for one corridor, and it is what
 * binds today since every provider declares a higher `travelMatrixMaxPoints`.
 * The min against that value is the guard for a provider that declares less.
 */
const MATRIX_MAX_POINTS = 32;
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
// Shared fuel-economics constants live in lib/fuelEconomics — re-exported so
// existing imports (tests, screens) keep one canonical source. travelMatrixKey
// is the pipeline's (re-exported for the selector tests).
export { CROW_ROAD_FACTOR, effectiveLiterPrice, travelMatrixKey };
/**
 * Stations covered by one road-distance matrix call, nearest first. Public
 * OSRM caps table sizes, so a dense zone always holds more stations than one
 * call can measure; the rest fall back to the CROW_ROAD_FACTOR estimate,
 * which keeps them on the same scale as the measured ones.
 */
const ROAD_REACH_MAX = 60;
/** Min pause between two URL rewrites while the map view moves */
const MAP_URL_MIN_MS = 500;

/** The sheets the map's chips open */
export type MapSheet = 'filters' | 'fuel';

export type Screen =
  | 'onboarding'
  | 'map'
  | 'favs'
  | 'routeSetup'
  | 'route'
  | 'settings'
  | 'detail';

export type RouteMode = 'balanced' | 'price' | 'detour';

/**
 * Zone list order. « Recommended » (the default, like the Favorites) ranks
 * on the effective per-litre price — see `effectiveLiterPrice`; « Price » on
 * the sticker; « Distance » on the road distance.
 */
export type SortMode = 'recommended' | 'price' | 'distance';

/**
 * Which search field is open. Being open is nav state (the phone search is a
 * screen, the system Back closes it), and with three fields in the app the
 * entry has to say WHICH one — the map's area search, or one of the route's
 * two endpoint fields.
 */
export type SearchTarget = 'area' | 'routeFrom' | 'routeTo';

/**
 * A destination handed to `startRoute` in the same tick it was picked, before
 * React has committed it to the store. A geocoder answer is one, and so is
 * « my position » — which is a point and a label, and nothing a geocoder ever
 * returned.
 */
export type RouteDestinationPick = Pick<GeocodeResult, 'label' | 'point'>;

export type { MapsSiteId, FavoriteStation, SearchedPlace };
/** Web maps sites offered by « Go there » on desktop, in display order */
export const MAPS_SITE_IDS: MapsSiteId[] = ['google', 'waze', 'apple', 'osm'];

/** Display name of a maps site — only Apple's differs across locales */
export function mapsSiteLabel(id: MapsSiteId): string {
  switch (id) {
    case 'waze':
      return m.maps_site_waze();
    case 'apple':
      return m.maps_site_apple();
    case 'osm':
      return m.maps_site_osm();
    default:
      return m.maps_site_google();
  }
}
/** Why the last stations fetch failed. `offline` only when `isOffline()` is
 *  positive about it (`navigator.onLine === false`, or the « Force offline
 *  mode » switch) — anything else is blamed on the source, because
 *  `onLine === true` proves nothing (captive portals). */
export type StationsErrorKind = 'offline' | 'source';

export interface StationsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: Station[];
  /** Source that served the data currently on screen */
  activeSource: DataSourceId;
  /** Standing failure: the last fetch attempt failed and no success has
   *  cleared it yet. The data shown (if any) is kept, only flagged. */
  lastError?: StationsErrorKind;
  /**
   * Countries of the painted area that did not answer, the others having done
   * so. Always with `lastError: 'source'`, which is what keeps the retries
   * going.
   */
  missing?: StationCountry[];
  /** When the shown data was fetched from the source (cache or live) */
  fetchedAt?: number;
  /** true while shown data stays put and a background attempt is running */
  refreshing: boolean;
  /**
   * Where `data` was fetched: its center and the radius it answers for.
   * Absent when the painted area did not say (an old cache record).
   */
  area?: StationsArea;
  /**
   * `data` is the nearest part of an answer whose rest has not arrived, or
   * never did: nothing is known past `area` (see `selectZoneUnknown`).
   */
  partial?: boolean;
  /**
   * Areas of the same source painted earlier this session, newest first.
   * They are kept so panning from one area into the next does not wipe the
   * first one's pins: what they add is `others`.
   */
  retained?: RetainedArea[];
  /**
   * Stations of the `retained` areas that nothing newer answers for: drawn
   * on the MAP only. The zone (card, list, recommendation, tier scale,
   * freshness) keeps describing `data`, the area it was fetched with.
   */
  others?: Station[];
}

/** A fetched disc: the area a station list answers for */
export interface StationsArea {
  center: GeoPoint;
  radiusKm: number;
}

/** An area painted earlier, kept for its pins (see `StationsState.retained`) */
export interface RetainedArea extends StationsArea {
  fetchedAt: number;
  stations: Station[];
}

/**
 * Areas kept besides the painted one: with it, as many as the durable cache
 * holds (MAX_AREAS in stationsCache.ts), so the map never shows more than
 * the app could also have offline.
 */
export const MAX_RETAINED_AREAS = 5;
/** A newly painted area replaces, rather than retains, one this close (the cache's MATCH_KM) */
const SAME_AREA_KM = 3;

/**
 * The areas to keep when `next` gets painted: the one on screen joins the
 * earlier ones, minus any `next` replaces, any too old to show and any past
 * the cap. A different source keeps nothing: its stations must never pass
 * for the new source's.
 */
function retainAreas(
  prev: StationsState,
  next: { source: DataSourceId; fetchedAt: number; area?: StationsArea },
): RetainedArea[] {
  if (prev.activeSource !== next.source) return [];
  const earlier = prev.retained ?? [];
  const current: RetainedArea[] =
    prev.area && prev.fetchedAt != null && prev.data.length > 0
      ? [{ ...prev.area, fetchedAt: prev.fetchedAt, stations: prev.data }]
      : [];
  return [...current, ...earlier]
    .filter((a) => !next.area || haversineKm(a.center, next.area.center) > SAME_AREA_KM)
    .filter((a) => next.fetchedAt - a.fetchedAt <= MAX_CACHE_AGE_MS)
    .sort((a, b) => b.fetchedAt - a.fetchedAt)
    .slice(0, MAX_RETAINED_AREAS);
}

/**
 * The pins the retained areas add to the map. An area is authoritative
 * inside its own disc: a station a newer area does not list there has closed
 * or stopped selling, and must not come back from an older answer. So,
 * newest first, a retained station is kept only when its id is new and it
 * lies outside every newer area, the painted one included. Unknown geometry
 * (`area` absent) falls back on the id alone.
 */
export function retainedStations(
  data: Station[],
  area: StationsArea | undefined,
  retained: RetainedArea[],
): Station[] {
  if (!retained.length) return [];
  const seen = new Set(data.map((s) => s.id));
  const newer: StationsArea[] = area ? [area] : [];
  const out: Station[] = [];
  for (const a of retained) {
    for (const s of a.stations) {
      if (seen.has(s.id)) continue;
      if (newer.some((d) => haversineKm(d.center, s) <= d.radiusKm)) continue;
      seen.add(s.id);
      out.push(s);
    }
    newer.push(a);
  }
  return out;
}

/** The disc a cache read answers for, when its record carries one */
function cachedArea(c: { center?: GeoPoint; fetchRadiusKm?: number }): StationsArea | undefined {
  return c.center && c.fetchRadiusKm != null
    ? { center: c.center, radiusKm: c.fetchRadiusKm }
    : undefined;
}

/** The painted area and what the earlier ones add, as one state patch */
function paintArea(
  prev: StationsState,
  ev: { data: Station[]; source: DataSourceId; fetchedAt: number; area?: StationsArea },
): Pick<StationsState, 'data' | 'area' | 'retained' | 'others'> {
  const retained = retainAreas(prev, ev);
  return {
    data: ev.data,
    area: ev.area,
    retained,
    others: retainedStations(ev.data, ev.area, retained),
  };
}

export type { RouteState };

/**
 * A stop the plan does without when it can: closed `minute` minutes after a
 * departure at `departureAt`, or priced too long ago to rely on.
 */
function heldBackAt(s: RouteStation, fuel: FuelId, departureAt: number, minute: number): boolean {
  return (
    knownClosed(s, new Date(departureAt + minute * 60_000)) ||
    isOutdatedPrice(effectivePrice(s, fuel), fuel, departureAt)
  );
}

/** Candidate stations of the current route plan — pure, shared by the matrix
    effect and the selectors so both always describe the same set. A plan
    stands as long as a corridor stands: `stations` may be the previous key's
    while a recompute runs, and the plan keeps describing them. */
function planCandidatesFor(
  routeState: RouteState,
  fuel: FuelId,
  vehicle: { tank: number; consumption: number; startTankPct: number },
  plannedStops: Record<string, boolean>,
  matrixMaxPoints: number | undefined,
  hoursAt: number,
): RouteCandidate[] {
  const route = routeState.route;
  if (!route || routeState.stations.length === 0) return [];
  const cap = Math.min(MATRIX_MAX_POINTS, matrixMaxPoints ?? MATRIX_MAX_POINTS) - 2;
  return selectRouteCandidates(route, routeState.stations, (s) => effectivePrice(s, fuel), {
    maxCandidates: cap,
    // Scaled like the optimizer's legs (motorway pace burns more), or the
    // window keeps stations the departure fuel cannot actually reach.
    firstWindowKm:
      usableRangeKm((vehicle.tank * vehicle.startTankPct) / 100, vehicle.consumption) /
      speedConsumptionFactor(route.durationMin > 0 ? (route.distanceKm / route.durationMin) * 60 : 0),
    requiredIds: Object.keys(plannedStops).filter((id) => plannedStops[id]),
    isHeldBackAt: (s, minute) => heldBackAt(s, fuel, hoursAt, minute),
  });
}

// ── Persistence ──────────────────────────────────────────────────────────────
/**
 * Mirror one slice of state into the persisted blob whenever it changes.
 *
 * React treats `useState` updaters as pure and may run them more than once —
 * StrictMode does it deliberately, and the same guarantee is what lets React
 * discard and replay a render. So state that has to survive a reload but whose
 * next value is computed from the previous one persists here, from an effect,
 * instead of from inside the updater.
 *
 * The mount pass writes nothing: it would only echo back what we just loaded,
 * and it would materialise the storage key for someone who never touched a
 * setting (a `?fuel=` link, for instance, stays a one-off).
 */
function usePersisted<K extends keyof PersistedSettings>(key: K, value: PersistedSettings[K]) {
  const last = useRef(value);
  useEffect(() => {
    if (Object.is(last.current, value)) return;
    last.current = value;
    savePersisted({ [key]: value } as Partial<PersistedSettings>);
  }, [key, value]);
}

// ── Pure state updaters ──────────────────────────────────────────────────────
// Exported so they can be unit-tested for what the setters rely on: they
// compute the next value from the previous one and do nothing else, so running
// them twice is indistinguishable from running them once.

/** Pin `s`, or unpin it. No change when the list already says so. */
export function setFavoriteIn(
  prev: FavoriteStation[],
  s: FavoriteStation,
  pinned: boolean,
): FavoriteStation[] {
  if (prev.some((f) => f.id === s.id) === pinned) return prev;
  return pinned ? [...prev, s] : prev.filter((f) => f.id !== s.id);
}

/** Select `label` in the brand filter, or deselect it when already selected */
export function toggleBrandIn(sel: string[], label: string): string[] {
  return sel.includes(label) ? sel.filter((b) => b !== label) : [...sel, label];
}

/** One step of the stations state machine — dispatched by `loadStations` */
export type StationsEvent =
  | {
      kind: 'cache';
      data: Station[];
      source: DataSourceId;
      fetchedAt: number;
      /** true when a live fetch follows right behind the paint */
      revalidating: boolean;
      /** The disc the cached area answers for, when its record says */
      area?: StationsArea;
      /** Countries the cached area was fetched without */
      missing?: StationCountry[];
    }
  | {
      kind: 'request';
      /** The browser says offline: with data on screen the doomed attempt
       *  runs as a background refresh, so nothing visibly resets. */
      offlineHint: boolean;
    }
  | {
      kind: 'success';
      data: Station[];
      source: DataSourceId;
      fetchedAt: number;
      /** The disc the fetch answers for */
      area?: StationsArea;
      /** Countries that did not answer */
      missing?: StationCountry[];
    }
  | {
      /** The nearest stations of a fetch still running, the rest behind them */
      kind: 'partial';
      data: Station[];
      source: DataSourceId;
      fetchedAt: number;
      area: StationsArea;
    }
  | { kind: 'failure'; source: DataSourceId; error: StationsErrorKind }
  | {
      kind: 'superseded';
      /** What the zone the user came back to already holds: `loaded` — its
       *  stations are the ones in memory; `failed` — its last fetch failed
       *  and nothing new is attempted until a retry. */
      standing: 'loaded' | 'failed';
      source: DataSourceId;
    };

/**
 * Stations state machine. The invariant every transition protects: real data
 * on screen STAYS on screen. A failure flags the state (`lastError`) instead
 * of substituting anything — the demo dataset is a deliberately seeded
 * source, never a fallback — and `status: 'loading'` is reserved for "nothing worth
 * painting yet".
 */
export function nextStationsState(prev: StationsState, ev: StationsEvent): StationsState {
  switch (ev.kind) {
    case 'cache':
      // Painting from cache says nothing about connectivity: a standing
      // failure notice survives until a live fetch succeeds again. A missing
      // country belongs to its area, and leaves with it.
      return {
        status: 'ready',
        ...paintArea(prev, ev),
        activeSource: ev.source,
        lastError: (prev.missing ? undefined : prev.lastError) ?? (ev.missing && 'source'),
        missing: ev.missing,
        fetchedAt: ev.fetchedAt,
        refreshing: ev.revalidating,
      };
    case 'request':
      if (ev.offlineHint && prev.data.length > 0) return { ...prev, refreshing: true };
      return { ...prev, status: 'loading', refreshing: false };
    case 'success':
      return {
        status: 'ready',
        ...paintArea(prev, ev),
        activeSource: ev.source,
        lastError: ev.missing && 'source',
        missing: ev.missing,
        fetchedAt: ev.fetchedAt,
        refreshing: false,
      };
    case 'partial':
      // A standing failure is only cleared by the whole answer
      return {
        status: 'ready',
        ...paintArea(prev, ev),
        activeSource: ev.source,
        lastError: prev.lastError,
        missing: prev.missing,
        fetchedAt: ev.fetchedAt,
        refreshing: true,
        partial: true,
      };
    case 'failure': {
      // Keep what is on screen — unless it belongs to another source: after a
      // source switch, the previous source's stations must not pass for the
      // new one's.
      if (prev.data.length > 0 && prev.activeSource === ev.source) {
        return {
          ...prev,
          status: 'ready',
          refreshing: false,
          lastError: ev.error,
          missing: undefined,
        };
      }
      return {
        status: 'error',
        data: [],
        activeSource: ev.source,
        refreshing: false,
        lastError: ev.error,
      };
    }
    case 'superseded': {
      // The request in flight was abandoned and nothing replaces it: its
      // success and its failure are both dropped, so the flags it raised have
      // to come down here or nothing ever lowers them. With nothing pending
      // this is the identity — the caller dispatches it on every pan.
      if (prev.status !== 'loading' && !prev.refreshing) return prev;
      if (ev.standing === 'failed' && !(prev.data.length > 0 && prev.activeSource === ev.source)) {
        return {
          status: 'error',
          data: [],
          activeSource: ev.source,
          refreshing: false,
          lastError: prev.lastError ?? 'source',
        };
      }
      return { ...prev, status: 'ready', refreshing: false };
    }
  }
}

// ── Store shape ──────────────────────────────────────────────────────────────
export interface AppStore {
  // navigation
  screen: Screen;
  /** Screen the station detail was opened from (route context vs nearby context) */
  prevScreen: Screen;
  go(screen: Screen): void;
  back(): void;
  openStation(id: string): void;

  // fuel / filters
  fuel: FuelId;
  setFuel(f: FuelId): void;
  sort: SortMode;
  setSort(s: SortMode): void;
  radius: number;
  setRadius(r: number): void;
  /** Selected brand labels (persisted). Empty = every brand passes. */
  brandSel: string[];
  toggleBrand(label: string): void;
  /** Cents off a litre by brand group, already taken off every price here
      but those of `favoritePrices` */
  brandDiscounts: BrandDiscounts;
  /** 0 takes the brand out */
  setBrandDiscount(brand: string, cents: number): void;
  serviceTags: Partial<Record<ServiceTag, boolean>>;
  toggleServiceTag(t: ServiceTag): void;
  /** What a chip of the map has opened, one at a time */
  mapSheet: MapSheet | null;
  setMapSheet(sheet: MapSheet | null): void;
  resetFilters(): void;

  // stations around me
  /**
   * Where trips are measured from — the user's own position once geolocation
   * has answered, the fallback the map opened on until then. Only meaningful
   * as « the user » when `hasKnownPos` is true: read that first before
   * drawing a dot, lighting a control or showing a distance.
   */
  userPos: GeoPoint;
  /**
   * How the last geolocation request ended. `denied` is a permission refusal
   * and nothing else; `failed` is a request that ended without a fix while
   * the permission stands (timeout, position unavailable) — location is not
   * off, so nothing may say it is.
   */
  geoStatus: 'pending' | 'granted' | 'denied' | 'unavailable' | 'failed';
  /**
   * true while a fix is being acquired AND the wait has lasted long enough to
   * be worth showing (GEO_SPINNER_DELAY_MS). A fix served from the device's
   * cache lands in a few milliseconds: a spinner appearing and disappearing
   * inside one frame reads as a glitch, so the flag only rises once the user
   * is actually waiting on the GPS — which is the whole point of showing it.
   */
  geoLocating: boolean;
  /**
   * The time opening hours are read at, epoch ms. One value for the whole app
   * rather than a clock read per selector, so the plan, the stations it was
   * picked from and what the cards say of them agree. Moves every few minutes.
   */
  hoursAt: number;
  /**
   * true when geolocation has actually located the user — this session, or a
   * past one (`lastFix`, persisted). False on a first visit refused or still
   * pending: the map opens on a default area, and nothing may pass that area
   * off as the user (no dot, no lit recentre control, no distances).
   */
  hasKnownPos: boolean;
  /**
   * true when `userPos` is a fix too old to pass for where the user is now,
   * and no request is out that could replace it
   */
  posIsOld: boolean;
  requestGeolocation(): void;
  /** Center of the stations search (follows userPos until the user searches elsewhere on the map) */
  searchPos: GeoPoint;
  /** true when searchPos was moved away from the user's position */
  searchedAway: boolean;
  /** Name of the searched place (null when following the user / free pan) */
  searchLabel: string | null;
  /**
   * The place the search last picked, pinned on the map. Unlike `searchLabel`
   * it SURVIVES a free pan: the label names what the zone is on and goes with
   * the first drag, the pin marks where the place is so it can be found — and
   * tapped — again. Dropped with the search itself (`resetSearchToUser`) or
   * replaced by the next named area.
   */
  searchPin: { point: GeoPoint; label: string } | null;
  /** `pin` marks a named place on the map — a searched place, not a station,
      which already wears a pin of its own. */
  setSearchArea(p: GeoPoint, label?: string, opts?: { pin?: boolean }): void;
  resetSearchToUser(): void;
  /** Which search field is open, null when none. A nav state like the
      filters sheet: opening one stacks a history entry, so the system Back
      closes it — on a phone the search takes the whole screen, and Back is
      how a screen is left. */
  searchOpen: SearchTarget | null;
  setSearchOpen(target: SearchTarget | null): void;
  /** Station highlighted on the map & shown in the map bottom-sheet card */
  focusStationId: string | null;
  setFocusStation(id: string | null): void;
  /** Leaflet zoom mirrored in the URL (null until the map has settled) */
  mapZoom: number | null;
  setMapZoom(z: number): void;
  stations: StationsState;
  reloadStations(): void;
  /** Road distance & drive time per station id — stations absent from the
      map fall back to crow-flies distances everywhere they're displayed */
  roadReach: Record<string, ReachInfo>;

  // favorites (Favorites tab)
  favorites: FavoriteStation[];
  isFavorite(id: string): boolean;
  toggleFavorite(s: FavoriteStation): void;
  /** Last known prices per favorite id, from the compact favorite-price
      store — what the Favorites rows fall back to when the live area doesn't
      cover them. Refreshed when the tab opens. */
  favoritePrices: Record<string, FavoritePriceEntry>;

  // route
  fromText: string;
  /** true while the departure field means « wherever I am » rather than a typed place */
  fromIsCurrentPosition: boolean;
  toText: string;
  /** true while the destination field means « where I am » — the position at
      the moment it was picked, frozen into `toPoint`: an arrival is a place,
      it must not follow the next fix the way the departure does */
  toIsCurrentPosition: boolean;
  fromPoint: GeoPoint | null;
  toPoint: GeoPoint | null;
  setFrom(text: string, point?: GeoPoint | null): void;
  /** Put the departure field back on the user's position */
  useCurrentPositionAsStart(): void;
  setTo(text: string, point?: GeoPoint | null): void;
  /** Send the trip to where the user stands right now. Only offered while a
      position is known and the OTHER endpoint is not already it — a trip from
      here to here is not a trip (`selectCanPickCurrentPosition`). */
  useCurrentPositionAsDestination(): void;
  /** Exchange the two ends, and compute the way back when both are known */
  reverseTrip(): void;
  searchPlaces(q: string, opts?: GeocodeSearchOptions): Promise<GeocodeResult[]>;
  /** Places looked up and picked — in the map's search or a route field —
      offered back by every search field */
  searchHistory: SearchedPlace[];
  rememberSearchedPlace(place: GeocodeResult): void;
  routeReady: boolean;
  /** Submit the trip. `toPick` carries a destination picked this same tick
      (auto-start on pick), before React has committed it to `toText` — a
      geocoder answer, or « my position » as the place it resolves to. */
  startRoute(toPick?: RouteDestinationPick): void;
  /** true from the submit until the trip has both its ends, before navigating */
  geocoding: boolean;
  /** The part of it spent waiting for a fresh position to leave from */
  awaitingFix: boolean;
  editRoute(): void;
  routeMode: RouteMode;
  setRouteMode(m: RouteMode): void;
  avoidMotorway: boolean;
  avoidToll: boolean;
  setAvoidMotorway(v: boolean): void;
  setAvoidToll(v: boolean): void;
  /** Tank level at departure (%), drives the autonomy math */
  startTankPct: number;
  setStartTankPct(v: number): void;
  /** Least tank level (%) the fuel-stop plan may reach the destination with */
  arrivalTankPct: number;
  setArrivalTankPct(v: number): void;
  routeState: RouteState;
  /** Re-run both stages for the current endpoints */
  retryRoute(): void;
  /** Re-run only the corridor stage, against the already-committed geometry */
  retryCorridor(): void;
  /** Stops the user picked for a multi-stop run, by station id */
  plannedStops: Record<string, boolean>;
  togglePlannedStop(id: string): void;

  // settings
  vehicle: VehicleId;
  /** Switch profile and apply its tank/consumption/fuel presets */
  setVehicle(v: VehicleId): void;
  tank: number;
  setTank(t: number): void;
  /** Average consumption, L/100 km — feeds autonomy + trip cost */
  consumption: number;
  setConsumption(v: number): void;
  sourceId: DataSourceId;
  setSourceId(s: DataSourceId): void;
  /** Maps website opened by « Go there » on desktop */
  mapsSite: MapsSiteId;
  setMapsSite(s: MapsSiteId): void;
  /** Active language — null while the app follows the browser */
  locale: Locale;
  localeIsExplicit: boolean;
  setLocale(l: Locale | null): void;
  /** Active theme — the resolved one, whoever decided it */
  theme: Theme;
  themeIsExplicit: boolean;
  setTheme(t: Theme | null): void;
  /** Accent preset — the brand green unless one was picked in Settings */
  accent: Accent;
  setAccent(a: Accent): void;

  // detail
  detailId: string | null;
  /** Answer of the last `lookupStation`, null when it was about another id */
  detailLookup: StationLookup | null;
  /** Ask for a station by its id, for a page whose station is not loaded */
  lookupStation(id: string): void;

  // maps + toast
  toast: string | null;
  /** What Share opened in a window, null when closed */
  shareCard: ShareCard | null;
  closeShareCard(): void;
  notify(msg: string): void;
  openInMaps(target: Station | RouteStation): void;
  /** Hand the whole trip to Google Maps: departure → `stops` (driving order) → arrival */
  openTripInMaps(stops: readonly Station[]): void;
  shareStation(target: Station | RouteStation): void;
  /** Share the map as it stands — same link the address bar carries */
  shareMapView(): void;
  /** Share the trip as it stands — same link the address bar carries */
  shareRoute(): void;

  // PWA install
  installReady: boolean;
  installBannerVisible: boolean;
  promptInstall(): void;
  dismissInstallBanner(): void;

  // onboarding
  finishOnboarding(fuel: FuelId, withGeoloc: boolean): void;
  /** true until the map sheet has played its « you can pull me up » bounce */
  sheetHint: boolean;
  consumeSheetHint(): void;

  // what's new
  /** Changelog entries this user has not been shown yet, newest first —
      empty once seen (and for a newcomer, whom onboarding stamps). Non-empty
      is what puts the sparkle on the map (WhatsNewButton) */
  whatsNew: ChangelogEntry[];
  /** The What's new sheet and how it opened (lib/changelog `WhatsNewView`:
      the sparkle leads with the news, Settings opens the whole history), or
      null — nav state like the filters, so Back closes it. Opening it counts
      as having seen the news. */
  whatsNewOpen: WhatsNewView | null;
  setWhatsNewOpen(view: WhatsNewView | null): void;
  /** Puts the sparkle away unread (the desktop rail's ✕): the log counts as
      seen, and Settings › What's new still has it */
  dismissWhatsNew(): void;
  /** Ids the log had to announce when this session started — the sheet
      still leads with them after opening it stamped them seen */
  whatsNewFresh: ReadonlySet<string>;
}

/** What a link is about */
export type ShareKind = 'station' | 'map' | 'trip';

export interface ShareCard {
  kind: ShareKind;
  url: string;
  /** null while the browser has not answered */
  copied: boolean | null;
  /** Where it was opened: it closes with the page */
  screen: Screen;
  detailId: string | null;
}

/**
 * Outcome of asking for one station by id. `missing` is an answer (no such
 * station); `failed` is the absence of one, so nothing may be said about the
 * station itself.
 */
export type StationLookup = { id: string } & (
  | { status: 'pending' | 'missing' | 'failed' }
  | { status: 'found'; station: Station }
);

// ── URL routing (tabs survive a refresh) ────────────────────────────────────
function pathFor(screen: Screen, detailId: string | null): string {
  switch (screen) {
    case 'favs':
      return '/favorites';
    case 'routeSetup':
      return '/route';
    // The ribbon owns its own path, so the URL alone can rebuild the right
    // screen — a « My position » trip carries no departure in its query, and
    // the query's completeness could not tell the two screens apart.
    case 'route':
      return '/route/results';
    case 'settings':
      return '/settings';
    case 'detail':
      return detailId ? `/station/${encodeURIComponent(detailId)}` : '/';
    default:
      return '/';
  }
}

export function navFromPath(path: string): { screen: Screen; detailId: string | null } {
  // /list is the pre-Favorites URL — keep old bookmarks working
  if (path.startsWith('/favorites') || path.startsWith('/list'))
    return { screen: 'favs', detailId: null };
  if (path.startsWith('/route')) {
    return {
      screen: path.startsWith('/route/results') ? 'route' : 'routeSetup',
      detailId: null,
    };
  }
  if (path.startsWith('/settings')) return { screen: 'settings', detailId: null };
  if (path.startsWith('/station/')) {
    // Bookmarks predating the `fr-` prefix still carry a bare French id
    const raw = path.slice('/station/'.length);
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // A truncated or malformed escape (`%E0`, `abc%`) must not throw during
      // the AppProvider render — keep the raw segment as the id.
    }
    const id = normalizeStationId(decoded);
    return { screen: 'detail', detailId: id };
  }
  return { screen: 'map', detailId: null };
}

/** What the app stores in `history.state` for each of its own entries */
export type NavHistoryState = {
  plein?: boolean;
  screen?: Screen;
  detailId?: string | null;
  /** Where the station page was opened from: what stands beside it */
  prevScreen?: Screen;
  mapSheet?: MapSheet | null;
  whatsNewOpen?: WhatsNewView | null;
  /** Which search field the entry holds open — entries written before the
      route shared the search carried a boolean, hence the union */
  searchOpen?: SearchTarget | boolean | null;
  /** 0 = the entry the app was opened on (nothing of ours to pop below it) */
  idx?: number;
};

/** Search target of a stored entry — legacy booleans mean the map's field */
export function navSearchTarget(st: NavHistoryState | null): SearchTarget | null {
  if (!st) return null;
  if (typeof st.searchOpen === 'string') return st.searchOpen;
  return st.searchOpen === true ? 'area' : null;
}

/**
 * Whether moving to `next` swaps one fiche for another. On screen this reads
 * as a swap — the panel changes station in place, the map and the list stay
 * put — so it swaps the history entry too. Stacking one entry per station
 * compared would make ✕ (and Back) walk every fiche read instead of closing
 * the panel.
 */
export function isFicheSwap(
  cur: NavHistoryState | null,
  next: { screen: Screen; detailId: string | null; mapSheet: MapSheet | null },
): boolean {
  return (
    !!cur?.plein &&
    cur.screen === 'detail' &&
    next.screen === 'detail' &&
    (cur.detailId ?? null) !== next.detailId &&
    // A map sheet owns its own entry (Back closes it) — a fiche swap that
    // also opens or closes one is not just a swap.
    (cur.mapSheet ?? null) === next.mapSheet
  );
}

const Ctx = createContext<AppStore | null>(null);

// ── Provider component ───────────────────────────────────────────────────────
export function AppProvider({ children }: { children: ReactNode }) {
  // `?onboarded=1` (the PR preview comment links it) turns a fresh browser
  // into a returning user: onboarding is skipped for good, and with no
  // `changelogSeen` the latest What's new entry is announced
  const [persisted] = useState(() =>
    onboardedFromSearch(window.location.search) ? markOnboarded() : loadPersisted(),
  );

  const pathNav = navFromPath(window.location.pathname);
  /** Station named by the address the app was opened on */
  const linkedStationId = useRef(pathNav.detailId).current;
  const onRoutePath = pathNav.screen === 'route' || pathNav.screen === 'routeSetup';
  // A shared route link (`/route/results?d=…&f=…`) seeds the trip the same
  // way a map link seeds the view — and its completeness decides which route
  // screen actually opens: a half-specified link degrades to the setup form
  // pre-filled, never to an error.
  const initialRoute = useRef(parseRouteUrl(onRoutePath ? window.location.search : '')).current;
  const initialNav = {
    screen: onRoutePath
      ? routeScreenFromUrl(pathNav.screen === 'route', initialRoute)
      : pathNav.screen,
    detailId: pathNav.detailId,
  };
  // A link followed by someone who hasn't onboarded yet: the walkthrough comes
  // first, so the destination is parked here and restored when it ends.
  const pendingNav = useRef(persisted.onboarded ? null : initialNav);
  // A shared map link (`/?ll=…&z=…&f=…&r=…`) wins over the persisted settings:
  // whoever opens it must see the view that was shared, not their own. `f` is
  // the same key with the same legacy migration on both screens, so a route
  // link's fuel seeds through here too.
  const initialMap = useRef(parseMapUrl(window.location.search)).current;
  const [screen, setScreen] = useState<Screen>(
    persisted.onboarded ? initialNav.screen : 'onboarding',
  );
  const [prevScreen, setPrevScreen] = useState<Screen>('map');
  const [fuel, setFuel] = useState<FuelId>(initialMap.fuel ?? persisted.fuel ?? 'diesel');
  usePersisted('fuel', fuel);
  const [sort, setSort] = useState<SortMode>('recommended');
  const [radius, setRadiusState] = useState<number>(
    initialMap.radius != null
      ? Math.min(initialMap.radius, MAX_RADIUS_KM)
      : (persisted.radius ?? DEFAULT_RADIUS_KM),
  );
  // Persisted selections may predate a grouping change ("Total", "Esso
  // Express"…) — remap them onto the current canonical groups.
  const [brandSel, setBrandSelState] = useState<string[]>(() => [
    ...new Set((initialMap.brands ?? persisted.brandSel ?? []).map(brandGroup)),
  ]);
  usePersisted('brandSel', brandSel);
  const [brandDiscounts, setBrandDiscounts] = useState<BrandDiscounts>(
    persisted.brandDiscounts ?? {},
  );
  usePersisted('brandDiscounts', brandDiscounts);
  const setBrandDiscount = useCallback((brand: string, cents: number) => {
    setBrandDiscounts((d) => withDiscount(d, brand, cents));
  }, []);
  const [serviceTags, setServiceTags] = useState<Partial<Record<ServiceTag, boolean>>>(() =>
    Object.fromEntries((initialMap.services ?? persisted.serviceTags ?? []).map((t) => [t, true])),
  );
  // The selection as the URL and the settings blob spell it: the active tags
  // in the canonical order, so a shared link and a reload both come back to
  // the same filters (`brandSel` has worked that way since it existed).
  const activeServiceTags = useMemo(
    () => SERVICE_TAGS.filter((t) => serviceTags[t]),
    [serviceTags],
  );
  usePersisted('serviceTags', activeServiceTags);
  const [mapSheet, setMapSheet] = useState<MapSheet | null>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState<WhatsNewView | null>(null);
  const [searchOpen, setSearchOpen] = useState<SearchTarget | null>(null);
  const [routeMode, setRouteMode] = useState<RouteMode>(initialRoute.mode ?? 'balanced');
  const [plannedStops, setPlannedStops] = useState<Record<string, boolean>>({});
  const [detailId, setDetailId] = useState<string | null>(
    persisted.onboarded ? initialNav.detailId : null,
  );
  const [detailLookupState, setDetailLookup] = useState<StationLookup | null>(null);
  const detailLookup = useMemo((): StationLookup | null => {
    if (detailLookupState?.id !== detailId) return null;
    if (detailLookupState.status !== 'found') return detailLookupState;
    const [station] = netStations([detailLookupState.station], brandDiscounts);
    return { ...detailLookupState, station };
  }, [brandDiscounts, detailId, detailLookupState]);
  // Endpoints seeded from the link: a label displays as itself, coordinates
  // without one display as coordinates — either alone is enough (a bare label
  // geocodes through the path `startRoute` already takes).
  const [fromText, setFromText] = useState(
    () =>
      initialRoute.fromLabel ??
      (initialRoute.fromPoint ? coordinateLabel(initialRoute.fromPoint) : ''),
  );
  // The departure defaults to « wherever I am ». It is a state flag, not a
  // string compared against a label: a translated label would silently stop
  // matching and the app would try to geocode the words « My position ».
  const [fromIsCurrentPosition, setFromIsCurrentPosition] = useState(
    initialRoute.fromLabel == null && initialRoute.fromPoint == null,
  );
  const [toText, setToText] = useState(
    () =>
      initialRoute.toLabel ??
      (initialRoute.toPoint ? coordinateLabel(initialRoute.toPoint) : ''),
  );
  // The destination is a place, never a flag the URL carries: a link says
  // « to these coordinates », so reopening one shows them rather than telling
  // the reader the trip goes to wherever THEY are.
  const [toIsCurrentPosition, setToIsCurrentPosition] = useState(false);
  const [fromPoint, setFromPoint] = useState<GeoPoint | null>(initialRoute.fromPoint);
  const [toPoint, setToPoint] = useState<GeoPoint | null>(initialRoute.toPoint);
  // A ribbon link whose endpoints need no geocoding is ready from the first
  // frame: the screen opens on the awaited-trip skeleton, not on a flash of
  // the setup form, while the auto-started compute runs.
  const [routeReady, setRouteReady] = useState(
    initialNav.screen === 'route' &&
      initialRoute.toPoint != null &&
      (initialRoute.fromPoint != null || initialRoute.fromLabel == null),
  );
  // The link's vehicle assumptions win over the persisted profile but are
  // never written back to it: opening someone else's trip must not silently
  // rewrite the reader's own vehicle (the setters below persist on user
  // action only).
  const [vehicle, setVehicleState] = useState<VehicleId>(
    initialRoute.vehicle ?? persisted.vehicle ?? 'car',
  );
  const [tank, setTankState] = useState<number>(
    initialRoute.tank ?? persisted.tank ?? VEHICLE_PRESETS.car.tank,
  );
  const [consumption, setConsumptionState] = useState<number>(
    initialRoute.consumption ?? persisted.consumption ?? DEFAULT_CONSUMPTION,
  );
  // A link that names a trip decides the avoids too — `x` absent means OFF,
  // or the reader's own « Avoid tolls » would silently reroute the
  // shared trip.
  const linkNamesTrip = initialRoute.toPoint != null || initialRoute.toLabel != null;
  const [avoidMotorway, setAvoidMotorwayState] = useState<boolean>(
    linkNamesTrip ? (initialRoute.avoidMotorway ?? false) : (persisted.avoidMotorway ?? false),
  );
  const [avoidToll, setAvoidTollState] = useState<boolean>(
    linkNamesTrip ? (initialRoute.avoidToll ?? false) : (persisted.avoidToll ?? false),
  );
  const [startTankPct, setStartTankPctState] = useState<number>(
    initialRoute.startTankPct ?? persisted.startTankPct ?? DEFAULT_START_TANK_PCT,
  );
  const [arrivalTankPct, setArrivalTankPctState] = useState<number>(
    // A link that names a trip but predates this setting was shared without
    // a floor: it opens as it was computed, on neither the reader's own
    // floor nor the default
    initialRoute.arrivalTankPct ??
      (linkNamesTrip ? 0 : (persisted.arrivalTankPct ?? DEFAULT_ARRIVAL_TANK_PCT)),
  );
  // Forced migration to « Automatic »: legacy persisted ids ('gouv' before
  // the country rename) and new installs land on 'auto'; only explicit choices
  // of the current scheme survive. The 3-letter country codes older builds
  // persisted are already translated by persist.ts's migrate() before this.
  const [sourceId, setSourceIdState] = useState<DataSourceId>(() => {
    const saved = persisted.sourceId as string | undefined;
    return saved === 'fr' || saved === 'es' || saved === 'ad' || saved === 'pt' || saved === 'lu' || saved === 'demo'
      ? saved
      : 'auto';
  });
  const [mapsSite, setMapsSiteState] = useState<MapsSiteId>(persisted.mapsSite ?? 'google');
  // Mirror of the Paraglide locale. Message functions read it from the runtime;
  // holding it in state is what re-renders the tree when the language changes.
  const [locale, setLocaleState] = useState<Locale>(() => currentLocale());
  const [localeIsExplicit, setLocaleIsExplicit] = useState(() => explicitLocale() != null);
  // Mirror of the document theme. The CSS variables re-color on their own;
  // holding it in state re-renders what branches on it (Settings, the maps).
  const [theme, setThemeState] = useState<Theme>(() => currentTheme());
  const [themeIsExplicit, setThemeIsExplicit] = useState(() => explicitTheme() != null);
  // Same for the accent: the variables re-color alone, the picker needs state
  const [accent, setAccentState] = useState<Accent>(() => currentAccent());
  const [toast, setToast] = useState<string | null>(null);
  const [shareCard, setShareCard] = useState<ShareCard | null>(null);
  // Start from the last centered position so the per-area cache hits instantly
  const initialPos = persisted.lastPos ?? DEFAULT_POS;
  // The user's own position is a different thing: only a real fix ever sets
  // it. Absent one, `userPos` still holds the fallback the map opens on — it
  // is what a trip would be measured from IF an origin were known — but
  // `hasKnownPos` is false and nothing on screen may present it as the user.
  const [userPos, setUserPos] = useState<GeoPoint>(persisted.lastFix ?? initialPos);
  const [geoFixed, setGeoFixed] = useState(persisted.lastFix != null);
  const [geoStatus, setGeoStatus] = useState<AppStore['geoStatus']>('pending');
  const [geoLocating, setGeoLocating] = useState(false);
  const [hoursAt, setHoursAt] = useState(() => Date.now());
  const [lastFixAt, setLastFixAt] = useState<number | null>(persisted.lastFixAt ?? null);
  const [fixIsOld, setFixIsOld] = useState(
    () => fixAge(persisted.lastFixAt ?? null, Date.now()) > FIX_OLD_MS,
  );
  /** A request is out, whether or not it has been long enough to show it */
  const [geoAsking, setGeoAsking] = useState(false);
  // Search area: follows the user's position until they search elsewhere on
  // the map — or until a shared link says which area to open on.
  const [searchPos, setSearchPos] = useState<GeoPoint>(initialMap.center ?? initialPos);
  const [searchLabel, setSearchLabel] = useState<string | null>(null);
  const [searchPin, setSearchPin] = useState<AppStore['searchPin']>(null);
  const [focusStationId, setFocusStationId] = useState<string | null>(null);
  // A link-provided area counts as « searched elsewhere »: the geolocation fix
  // landing right after must move the user dot, not the shared view.
  const searchMovedRef = useRef(initialMap.center != null);
  const [mapZoom, setMapZoomState] = useState<number | null>(initialMap.zoom);
  // Geolocation worked last session → hold the initial stations fetch until
  // the fresh fix lands (or a short fallback delay), so the app loads the
  // right area once instead of fetching the stale area and jumping. Behind the
  // welcome screen nothing is fetched either: there the area is only a default
  // until the user answers. A shared link already names its area: nothing to
  // wait for.
  const [geoHold, setGeoHold] = useState<boolean>(
    initialMap.center == null &&
      (!persisted.onboarded || (persisted.geoGranted === true && 'geolocation' in navigator)),
  );

  const [favorites, editFavorites] = useSharedList('favorites', persisted.favorites ?? []);
  // The id set the opportunistic price capture reads — a ref, so a fetch
  // landing mid-render records against the current list without retriggering
  // loadStations. The compact store follows the list: unstarring prunes.
  const favoriteIds = useRef<Set<string>>(new Set(favorites.map((f) => f.id)));
  useEffect(() => {
    favoriteIds.current = new Set(favorites.map((f) => f.id));
    pruneFavoritePrices(favoriteIds.current);
  }, [favorites]);
  const toggleFavorite = useCallback(
    (s: FavoriteStation) => {
      // The star on screen says what the tap asks for, not the stored list
      const pinned = !favoriteIds.current.has(s.id);
      editFavorites((stored) => setFavoriteIn(stored, s, pinned));
    },
    [editFavorites],
  );
  const [favoritePrices, setFavoritePrices] = useState<Record<string, FavoritePriceEntry>>({});
  const favPricesReq = useRef(0);
  /** When each favorite was last refreshed by the Favorites tab this session —
      a station absent from its own zone must not be re-fetched in a loop */
  const favRefreshAttempted = useRef(new Map<string, number>());
  // Pull-up hint on the map sheet: armed when onboarding ends, spent as soon
  // as it plays (persisted, so quitting before the stations land keeps it)
  const [sheetHint, setSheetHint] = useState<boolean>(persisted.sheetHint ?? false);
  const consumeSheetHint = useCallback(() => {
    setSheetHint(false);
    savePersisted({ sheetHint: false });
  }, []);

  // The one place history of the app — the map's search and the two route
  // fields all feed and read it (persist.ts folds the retired trip
  // « Recent » into it on the way in).
  const [searchHistory, editSearchHistory] = useSharedList(
    'searchHistory',
    persisted.searchHistory ?? [],
  );
  const rememberSearchedPlace = useCallback(
    (place: GeocodeResult) => {
      const at = Date.now();
      editSearchHistory((stored) => pushSearchIn(stored, place, at));
    },
    [editSearchHistory],
  );
  const [canInstall, setCanInstall] = useState(installReady());
  const [installDismissed, setInstallDismissed] = useState(persisted.installDismissed ?? false);
  const [listedStations, setStations] = useState<StationsState>({
    status: 'idle',
    data: [],
    activeSource: sourceId,
    refreshing: false,
  });
  const [listedRouteState, setRouteState] = useState<RouteState>(initialRouteState);
  // Everything reads the discounted prices; what is stored keeps the listed ones
  const netData = useMemo(
    () => netStations(listedStations.data, brandDiscounts),
    [brandDiscounts, listedStations.data],
  );
  const netOthers = useMemo(
    () => listedStations.others && netStations(listedStations.others, brandDiscounts),
    [brandDiscounts, listedStations.others],
  );
  const stations = useMemo(
    (): StationsState => ({ ...listedStations, data: netData, others: netOthers }),
    [listedStations, netData, netOthers],
  );
  const netCorridor = useMemo(
    () => netStations(listedRouteState.stations, brandDiscounts),
    [brandDiscounts, listedRouteState.stations],
  );
  const routeState = useMemo(
    (): RouteState => ({ ...listedRouteState, stations: netCorridor }),
    [listedRouteState, netCorridor],
  );
  const [geocoding, setGeocoding] = useState(false);
  const [awaitingFix, setAwaitingFix] = useState(false);
  // A start can wait seconds (a fix, the geocoder). `startRun` numbers them:
  // a run whose number is no longer the current one writes nothing.
  const startingRef = useRef(false);
  const startRun = useRef(0);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showToast = useCallback((msg: string) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    // The time to read it
    toastTimer.current = setTimeout(() => setToast(null), Math.max(2200, msg.length * 60));
  }, []);

  // ── Geolocation ────────────────────────────────────────────────────────────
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
  // `auto` marks a refresh nobody tapped for: it must not move the map for a
  // user who has not moved. `asked` marks a tap, which is owed an answer when
  // the browser refuses without a prompt.
  const locate = useCallback((auto: boolean, asked = false) => {
    if (!('geolocation' in navigator)) {
      setGeoStatus('unavailable');
      setGeoHold(false);
      endGeoRequest(null);
      return;
    }
    const req = ++geoReq.current;
    lastAskAt.current = Date.now();
    geoAskingRef.current = true;
    setGeoAsking(true);
    // The request's own timeout does not run while a permission prompt is up,
    // and a prompt left unanswered never calls back
    clearTimeout(geoAskTimer.current);
    geoAskTimer.current = setTimeout(stopAsking, GEO_TIMEOUT_MS + 1000);
    clearTimeout(geoSpinTimer.current);
    geoSpinTimer.current = setTimeout(() => setGeoLocating(true), GEO_SPINNER_DELAY_MS);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (req !== geoReq.current) return;
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const at = fixTime(pos.timestamp, Date.now());
        const settled = auto && haversineKm(p, userPosRef.current) < FIX_JITTER_KM;
        setUserPos(p);
        setGeoFixed(true);
        lastFixAtRef.current = at;
        setLastFixAt(at);
        geoGrantedRef.current = true;
        // Following the user → the zone lands on the fix, and the name of
        // wherever it sat goes with it: a first fix can take over an area the
        // recentre control armed while it was still out.
        if (!searchMovedRef.current && !settled) {
          setSearchPos(p);
          setSearchLabel(null);
          setSearchPin(null);
        }
        setGeoStatus('granted');
        setGeoHold(false);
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
        setGeoHold(false);
        endGeoRequest(null);
        if (refused) {
          geoGrantedRef.current = false;
          savePersisted({ geoGranted: false });
          if (asked) showToast(m.toast_location_blocked());
        }
      },
      { timeout: GEO_TIMEOUT_MS, maximumAge: FIX_MAX_CACHED_MS },
    );
  }, [endGeoRequest, showToast, stopAsking]);
  const requestGeolocation = useCallback(() => locate(false, true), [locate]);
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
    if (screen === 'onboarding') return;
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
  }, [refreshOldFix, screen]);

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

  const setSearchArea = useCallback((p: GeoPoint, label?: string, opts?: { pin?: boolean }) => {
    searchMovedRef.current = true;
    setSearchPos(p);
    setSearchLabel(label ?? null);
    // Picking a named place moves to a new context — drop the map selection
    // (free pans keep it: the user may be locating their selected station)
    // and the previous place's pin. A free pan keeps the pin too: it is what
    // still says where the searched place is once the zone has left it.
    if (label) {
      setFocusStationId(null);
      setSearchPin(opts?.pin ? { point: p, label } : null);
    }
    savePersisted({ lastPos: p });
  }, []);

  // Leaflet owns the zoom; the store only mirrors it into the shareable URL
  const setMapZoom = useCallback((z: number) => {
    setMapZoomState((prev) => (prev === z ? prev : z));
  }, []);

  const resetSearchToUser = useCallback(() => {
    // Arm the follow either way: whatever the zone shows right now, the fix
    // takes it over the moment it lands (see requestGeolocation's success).
    searchMovedRef.current = false;
    setFocusStationId(null);
    // Leaving a NAMED place always lands somewhere: this is also the search
    // pill's ✕, and staying on Marseille would make it a dead button. With no
    // fix that landing is the default area — exactly where the app opens
    // without a position, so « clear the search » still means something.
    // A free pan has no name to clear, and there the tap is ONLY the ask:
    // moving the zone onto `userPos` would answer « take me to me » with
    // « here is Toulouse », yanking the user off the area they had panned to
    // — and the real fix, landing seconds later, would move them again.
    if (geoFixed || searchLabel != null) {
      setSearchPos(userPos);
      setSearchLabel(null);
      setSearchPin(null);
    }
    requestGeolocation();
  }, [geoFixed, searchLabel, requestGeolocation, userPos]);

  // Returning users skipped onboarding → ask for the real position on mount
  useEffect(() => {
    if (persisted.onboarded) locate(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Browser-history navigation (Android back navigates the app) ───────────
  // Every nav change pushes a history entry; popstate restores it, so the
  // system back button walks screens instead of leaving the app.
  const popNavRef = useRef(false);
  const lastNavScreenRef = useRef<Screen | null>(null);
  // Set when the next nav must swap the current entry instead of stacking one
  // (see `back()`: leaving a URL that can't be popped).
  const replaceNavRef = useRef(false);
  // `history.back()` lands later: a second close in the meantime (a double
  // click) still reads the entry being left, and would pop one more
  const popping = useRef(false);
  const popEntry = useCallback(() => {
    if (popping.current) return;
    popping.current = true;
    window.history.back();
  }, []);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const st = e.state as NavHistoryState | null;
      popNavRef.current = true;
      popping.current = false;
      if (st?.plein && st.screen) {
        setScreen(st.screen);
        setDetailId(st.detailId ?? null);
        setPrevScreen(st.prevScreen ?? 'map');
        setMapSheet(st.mapSheet ?? null);
        setWhatsNewOpen(st.whatsNewOpen ?? null);
        setSearchOpen(navSearchTarget(st));
      } else {
        const nav = navFromPath(window.location.pathname);
        setScreen(nav.screen);
        setDetailId(nav.detailId);
        setMapSheet(null);
        setWhatsNewOpen(null);
        setSearchOpen(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const searchedAway = haversineKm(searchPos, userPos) > 0.5;
  // A link to the area around the user gives the neighbourhood, not the door
  const linkPos = useMemo(
    () => (geoFixed && !searchedAway && !searchLabel ? roundPoint(searchPos, 3) : searchPos),
    [geoFixed, searchPos, searchLabel, searchedAway],
  );
  // The map view + its filters, as they appear in the URL. Panning rewrites
  // this several times a second (the circle tracks the finger) — the write
  // itself is throttled below.
  const mapQuery = useMemo(
    () =>
      mapUrlQuery({
        center: linkPos,
        zoom: mapZoom,
        fuel,
        radius,
        brands: brandSel,
        services: activeServiceTags,
      }),
    [linkPos, mapZoom, fuel, radius, brandSel, activeServiceTags],
  );
  // The station page's address says where the station is, so a reload or a
  // copied address loads the right area. Until the station has loaded, the
  // position the link came with stands.
  const detailQuery = useMemo(() => {
    if (!detailId) return '';
    const byId = (s: Station) => s.id === detailId;
    const point =
      stations.data.find(byId) ??
      stations.others?.find(byId) ??
      routeState.stations.find(byId) ??
      (detailLookup?.status === 'found' ? detailLookup.station : null) ??
      (detailId === linkedStationId ? initialMap.center : null);
    return point ? stationUrlQuery(point) : '';
  }, [detailId, detailLookup, initialMap, linkedStationId, routeState.stations, stations]);
  // The trip + its assumptions, as they appear in the URL and in a share —
  // one view feeds both, so the share action produces exactly the link the
  // address bar shows. Route params change on user input, not several times
  // a second: the shared throttle below is a no-op here, but costs nothing.
  const routeView = useMemo<RouteUrlView>(
    () => ({
      fromPoint,
      fromLabel: fromIsCurrentPosition ? '' : fromText,
      fromIsCurrentPosition,
      toPoint,
      // A « my position » destination writes its COORDINATES, no label: the
      // trip really goes there, and a link saying « to My position » would
      // read to its recipient as their own. The departure's flag is the
      // opposite case — it is implicit, and would leak the sender's position
      // into every shared trip.
      toLabel: toIsCurrentPosition ? '' : toText,
      fuel,
      mode: routeMode,
      vehicle,
      tank,
      consumption,
      startTankPct,
      arrivalTankPct,
      avoidMotorway,
      avoidToll,
    }),
    [
      arrivalTankPct, avoidMotorway, avoidToll, consumption, fromIsCurrentPosition, fromPoint, fromText, fuel,
      routeMode, startTankPct, tank, toIsCurrentPosition, toPoint, toText, vehicle,
    ],
  );
  const routeQuery = useMemo(() => routeUrlQuery(routeView), [routeView]);
  // The debug overlay's flag rides along in every address while it is on
  const debugMode = useDebugMode();
  // Browsers cap history writes (Safari: ~100 per 30 s) — a live pan would
  // blow through it, so map-params updates are throttled. Real navigations
  // always land immediately.
  const urlWrite = useRef<{ at: number; timer?: ReturnType<typeof setTimeout> }>({ at: 0 });
  useEffect(() => () => clearTimeout(urlWrite.current.timer), []);

  useEffect(() => {
    const fromPop = popNavRef.current;
    popNavRef.current = false;
    const cameFrom = lastNavScreenRef.current;
    lastNavScreenRef.current = screen;
    const replaceAsked = replaceNavRef.current;
    replaceNavRef.current = false;
    // A pending map-params write must never land on the entry we just moved to
    clearTimeout(urlWrite.current.timer);
    // Onboarding parks the URL instead of rewriting it to `/`: a refresh in the
    // middle of the walkthrough must not cost the link the user followed. The
    // first nav after it replaces this entry (`cameFrom === 'onboarding'`).
    if (screen === 'onboarding') return;
    const cur = window.history.state as NavHistoryState | null;
    // Same screen: only the map's own params can differ, and they are worth a
    // URL update (the address bar stays a link to what is on screen) but never
    // a history entry.
    const sameNav =
      !!cur?.plein &&
      cur.screen === screen &&
      (cur.detailId ?? null) === detailId &&
      (cur.mapSheet ?? null) === mapSheet &&
      (cur.whatsNewOpen ?? null) === whatsNewOpen &&
      navSearchTarget(cur) === searchOpen;
    const url = withDebugParam(
      pathFor(screen, detailId) +
        (screen === 'map'
          ? mapQuery
          : screen === 'route' || screen === 'routeSetup'
            ? routeQuery
            : screen === 'detail'
              ? detailQuery
              : ''),
      debugMode,
    );
    if (sameNav && url === window.location.pathname + window.location.search) return;
    if (fromPop) {
      // A pop never stacks an entry, but the one it lands on can carry a stale
      // query: params changed while an overlay was open (a fuel picked in the
      // list, a searched place) were written onto the overlay's own entry,
      // and closing it pops back to the URL from before. Re-sync that entry in
      // place — same history state, same idx — or a reload would read the old
      // params back over what is on screen. Only when the popped entry IS the
      // nav on screen: anything else is not this effect's entry to rewrite.
      if (sameNav) {
        urlWrite.current.at = Date.now();
        window.history.replaceState(cur, '', url);
      }
      return;
    }
    // Swapping one open search field for another (departure ↔ arrival) reads
    // as a swap on screen, so it swaps the entry too — Back must close the
    // search, not walk every field it filled.
    const searchSwap =
      !!cur?.plein &&
      cur.screen === screen &&
      navSearchTarget(cur) != null &&
      searchOpen != null &&
      navSearchTarget(cur) !== searchOpen;
    // First entry — and leaving onboarding must not be back-navigable
    const replace =
      !cur?.plein ||
      cameFrom === 'onboarding' ||
      replaceAsked ||
      sameNav ||
      searchSwap ||
      isFicheSwap(cur, { screen, detailId, mapSheet });
    // How deep the app is in ITS OWN history: entry 0 is the one the app was
    // opened on, and popping it would leave the app entirely.
    const idx = replace ? (cur?.plein ? (cur.idx ?? 0) : 0) : (cur?.idx ?? 0) + 1;
    const state: NavHistoryState = {
      plein: true,
      screen,
      detailId,
      prevScreen,
      mapSheet,
      whatsNewOpen,
      searchOpen,
      idx,
    };
    const write = () => {
      urlWrite.current.at = Date.now();
      if (replace) window.history.replaceState(state, '', url);
      else window.history.pushState(state, '', url);
    };
    const wait = sameNav ? MAP_URL_MIN_MS - (Date.now() - urlWrite.current.at) : 0;
    if (wait <= 0) write();
    else {
      urlWrite.current.timer = setTimeout(() => {
        // Closing a sheet pops its entry asynchronously: by now the current
        // entry can be the one below, which must not take the sheet's state
        if (((window.history.state as NavHistoryState | null)?.idx ?? 0) === idx) write();
      }, wait);
    }
  }, [screen, detailId, prevScreen, mapSheet, whatsNewOpen, searchOpen, mapQuery, routeQuery, detailQuery, debugMode]);

  // ── Stations near me (fetch at MAX radius, filter client-side) ─────────────
  // Stale-while-revalidate: a cached area paints instantly (refreshing: true)
  // while the live fetch runs; the UI flags outdated data via fetchedAt.
  // When the displayed zone lies FULLY inside a fresh cached area, there is
  // nothing to fetch at all — slight map moves re-use the stations already
  // loaded, exactly like the prefetched basemap tiles.
  const stationsReq = useRef(0);
  const brandSelRef = useRef(brandSel);
  brandSelRef.current = brandSel;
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
            // known, nor while a brand filter would hide the brandless rows.
            if (cached || partialKm < radius || brandSelRef.current.length > 0) return;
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
    if (geoHold) return;
    void loadStations();
  }, [loadStations, geoHold]);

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
      const reqId = stationsReq.current;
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
        // The map may have moved to another area meanwhile
        if (!answers.length || reqId !== stationsReq.current || loadedArea.current !== area) return;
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

  // Never wait on a slow GPS fix forever — release the hold after a beat and
  // load the last known area (the fix will re-center when it finally lands).
  useEffect(() => {
    if (!geoHold || screen === 'onboarding') return;
    const t = setTimeout(() => setGeoHold(false), 4000);
    return () => clearTimeout(t);
  }, [geoHold, screen]);

  // ── Road distances (single OSRM table call, estimate as fallback) ─────────
  // Crow-flies underestimates every trip (rivers, ring roads…) and distorts
  // the effective-price ranking. One matrix request fills real road km and
  // drive minutes for the stations nearest the user; everything else — and
  // any network failure — falls back to the CROW_ROAD_FACTOR estimate.
  const [measuredReach, setMeasuredReach] = useState<MeasuredReach | null>(null);
  const roadReach = useMemo(() => reachFrom(measuredReach, userPos), [measuredReach, userPos]);
  const reachKey = useRef<string | null>(null);
  // Reactive here so the effects below re-run when the switch flips — the
  // fetch paths themselves read `isForcedOffline()` at call time.
  const forcedOffline = useForcedOffline();
  useEffect(() => {
    const provider = getProviders(stations.activeSource).route;
    // Nothing measurable this round → drop what the last round measured;
    // crow-flies is the honest degradation. The key goes too, so the very same
    // set can be measured again once it becomes reachable.
    const dropReach = () => {
      reachKey.current = null;
      setMeasuredReach(null);
    };
    // Forced offline: no matrix request goes out, and crow-flies is the
    // honest degradation, exactly as when nothing is measurable. The demo
    // source answers its matrix locally, so it keeps measuring.
    if (forcedOffline && stations.activeSource !== 'demo') {
      dropReach();
      return;
    }
    if (!provider.getReachMatrix || !stations.data.length) {
      dropReach();
      return;
    }
    const candidates = selectReachCandidates(stations.data, userPos);
    if (!candidates.length) {
      dropReach();
      return;
    }
    // ~100 m position granularity: a GPS jitter must not refetch the matrix
    const key = [
      stations.activeSource,
      userPos.lat.toFixed(3),
      userPos.lng.toFixed(3),
      ...candidates.map((s) => s.id),
    ].join('|');
    if (key === reachKey.current) return;
    reachKey.current = key;
    provider
      .getReachMatrix(
        userPos,
        candidates.map((s) => ({ lat: s.lat, lng: s.lng })),
      )
      .then((reach) => {
        if (reachKey.current !== key) return;
        const byId: Record<string, ReachInfo> = {};
        candidates.forEach((s, i) => {
          const r = reach[i];
          if (r) byId[s.id] = r;
        });
        setMeasuredReach({ origin: userPos, byId });
      })
      .catch(() => {
        // Clearing the key lets the next data refresh retry instead of
        // pinning the failure until the user moves. Numbers measured from this
        // same place stay; `reachFrom` has already dropped any other.
        if (reachKey.current === key) reachKey.current = null;
      });
  }, [stations.activeSource, stations.data, userPos, forcedOffline]);

  // ── The clock opening hours are read at ────────────────────────────────────
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setHoursAt(Date.now());
    };
    const iv = setInterval(tick, HOURS_TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  // ── Auto-refresh: keep prices fresh while the app is open and online ───────
  // As listed: what completes an area goes to the cache, which holds no discount
  const stationsRef = useRef(listedStations);
  stationsRef.current = listedStations;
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

  // ── One station by id ──────────────────────────────────────────────────────
  // For a station page no loaded area holds: a link without a position, or a
  // page reached by Back after its area left memory.
  /** Id the open page is waiting for, null once it is closed */
  const lookupIdRef = useRef<string | null>(null);
  const lookupStation = useCallback(
    (id: string) => {
      lookupIdRef.current = id;
      const linked = id === linkedStationId;
      const country = sourceId === 'demo' ? null : stationCountry(id);
      const provider = country ? getProviders(country).stations : null;
      if (!provider?.getStationsByIds) {
        // Nothing to ask. The loaded area is then the only answer there is,
        // and it speaks for the link alone: a station the app itself opened
        // exists, wherever the map has gone since.
        const answered = linked && stationsRef.current.lastError == null;
        setDetailLookup({ id, status: answered ? 'missing' : 'failed' });
        return;
      }
      if (isOffline()) {
        setDetailLookup({ id, status: 'failed' });
        return;
      }
      setDetailLookup({ id, status: 'pending' });
      const settle = (next: StationLookup) =>
        setDetailLookup((prev) => (prev?.id === id ? next : prev));
      provider.getStationsByIds([id]).then(
        (found) => {
          const station = found.find((s) => s.id === id);
          if (!station) {
            settle({ id, status: 'missing' });
            return;
          }
          settle({ id, status: 'found', station });
          // The link is about this station: the map behind it opens there,
          // as it does for a link that carries the position. Once the page is
          // closed, the map in front of the reader stays where it is.
          if (linked && lookupIdRef.current === id && !searchMovedRef.current) {
            searchMovedRef.current = true;
            setSearchPos({ lat: station.lat, lng: station.lng });
          }
        },
        () => settle({ id, status: 'failed' }),
      );
    },
    [linkedStationId, sourceId],
  );
  // An answer lasts as long as the page: opening it again asks again
  useEffect(() => {
    if (screen === 'detail') return;
    lookupIdRef.current = null;
    setDetailLookup(null);
  }, [screen]);

  // ── Favorite prices (Favorites tab)────────────────────────────────────────
  // Three tiers, cheapest first, run when the tab opens (never on boot, never
  // behind the map):
  //   1. the compact store — prices captured from past fetches, durable;
  //   2. a by-id sweep over the cached areas — zero network, adopts whatever
  //      IndexedDB already holds for these ids;
  //   3. a bounded, low-priority refresh of what is still stale, one group
  //      per country + place, resolved through the favorite's OWN country
  //      provider (whose partition memos make same-partition favorites cost
  //      one download). The results go through the same compact store, so the
  //      map's area cache is never written — a favorite refresh can never
  //      evict or thin an area the map is using.
  const refreshFavoritePrices = useCallback(async () => {
    const reqId = ++favPricesReq.current;
    const ids = favorites.map((f) => f.id);
    if (!ids.length) {
      setFavoritePrices({});
      return;
    }
    const held = await collectCachedStations(new Set(ids));
    for (const { station, fetchedAt } of held.values()) {
      recordFavoritePrices(favoriteIds.current, [station], fetchedAt);
    }
    const entries = await readFavoritePrices(ids);
    if (reqId !== favPricesReq.current) return;
    setFavoritePrices(Object.fromEntries(entries));
    if (isOffline()) return;
    // A source that answers by exact id (fr) refreshes all its favorites in
    // one request wherever they sit; the others fetch one circle per place.
    const byIdCountries = new Set(
      (['fr', 'es', 'ad', 'pt', 'lu'] as const).filter(
        (country) => getProviders(country).stations.getStationsByIds != null,
      ),
    );
    const groups = planFavoriteRefresh(favorites, entries, {
      attemptedAt: favRefreshAttempted.current,
      byIdCountries,
    });
    if (!groups.length) return;
    await Promise.all(
      groups.map(async (group) => {
        for (const id of group.ids) favRefreshAttempted.current.set(id, Date.now());
        const provider = getProviders(group.country).stations;
        try {
          let sourcedAt = Infinity;
          const stations = provider.getStationsByIds
            ? await provider.getStationsByIds(group.ids, { lowPriority: true })
            : await provider.getStationsNear(group.center, group.radiusKm, {
                lowPriority: true,
                onFetchedAt: (at) => {
                  sourcedAt = Math.min(sourcedAt, at);
                },
              });
          recordFavoritePrices(favoriteIds.current, stations, Math.min(Date.now(), sourcedAt));
        } catch {
          /* the cached price stays on screen, with its honest age */
        }
      }),
    );
    const refreshed = await readFavoritePrices(ids);
    if (reqId !== favPricesReq.current) return;
    setFavoritePrices(Object.fromEntries(refreshed));
  }, [favorites]);

  useEffect(() => {
    if (screen !== 'favs') return;
    void refreshFavoritePrices();
  }, [screen, refreshFavoritePrices]);

  // ── PWA install ────────────────────────────────────────────────────────────
  useEffect(() => subscribeInstall(() => setCanInstall(installReady())), []);

  const promptInstall = useCallback(() => {
    void nativeInstallPrompt()
      .then((outcome) => {
        if (outcome === 'dismissed') {
          setInstallDismissed(true);
          savePersisted({ installDismissed: true });
        }
      })
      .catch(() => {}); // a refused prompt is not an error worth surfacing
  }, []);

  const dismissInstallBanner = useCallback(() => {
    setInstallDismissed(true);
    savePersisted({ installDismissed: true });
  }, []);

  // ── Route computation ──────────────────────────────────────────────────────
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
    async (key: string, route: Route, reqId: number) => {
      try {
        // Forced offline: the stage fails where it failed, like any fetch —
        // and its retry answers again once the switch is released.
        if (isForcedOffline() && sourceId !== 'demo') throw new Error('forced offline');
        let missing: StationCountry[] | undefined;
        let sourcedAt = Infinity;
        const raw = await getProviders(sourceId).stations.getStationsAlong(route.polyline, 5, {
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
        recordFavoritePrices(favoriteIds.current, raw, Math.min(Date.now(), sourcedAt));
        // Project BEFORE the updater, never inside it: React treats updaters as
        // pure and runs them more than once (StrictMode does it deliberately),
        // which paid the corridor's whole projection twice for one commit.
        const placed = placeAlongRoute(raw, route);
        markRoute('route:stations');
        setRouteState((s) => commitCorridor(s, key, placed, missing));
      } catch {
        if (reqId !== routeReq.current) return;
        // The geometry is real and stays on screen; only this stage failed, and
        // only this stage is retried. Inventing stops here would be a lie.
        setRouteState((s) => failCorridor(s, key, m.ribbon_corridor_failed()));
      }
    },
    [placeAlongRoute, sourceId],
  );

  const computeRoute = useCallback(
    async (from: GeoPoint, to: GeoPoint, endpoints: RouteEndpoints) => {
      const key = routeKey(from, to, { source: sourceId, avoidMotorway, avoidToll, vehicle });
      const reqId = ++routeReq.current;
      setHoursAt(Date.now());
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

      await runCorridor(key, route, reqId);
    },
    [avoidMotorway, avoidToll, runCorridor, sourceId, vehicle],
  );
  const computeRouteRef = useRef(computeRoute);
  computeRouteRef.current = computeRoute;

  // ── Route travel matrix (the pipeline's third stage) ───────────────────────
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
      hoursAt,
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
  }, [routeState, fuel, tank, consumption, startTankPct, plannedStops, hoursAt]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const go = useCallback((s: Screen) => {
    // Leaving a screen leaves its search behind — plainly, without popping its
    // entry: the screen being pushed goes ON TOP of it, so Back walks from the
    // new screen right back into the search the user came from.
    setSearchOpen(null);
    setScreen((cur) => {
      // Swapping one fiche for another keeps the screen the first one was
      // opened from: that is still where closing the panel has to land, and
      // it is what tells the fiche whether it is read in route context.
      if (s === 'detail' && cur !== 'detail') setPrevScreen(cur);
      return s;
    });
  }, []);

  const openStation = useCallback(
    (id: string) => {
      setDetailId(id);
      go('detail');
    },
    [go],
  );

  const back = useCallback(() => {
    const cur = window.history.state as NavHistoryState | null;
    if (cur?.plein && (cur.screen === 'detail' || cur.screen === 'settings')) {
      if ((cur.idx ?? 0) > 0) {
        popEntry();
        return;
      }
      // Entry 0: the app was opened directly on this page (deep link, fresh
      // tab) — popping would leave the app. Swap the entry in place instead,
      // so Back can't walk right back onto the URL we just left.
      replaceNavRef.current = true;
    }
    // Only a station page notes where it was opened from
    setScreen(cur?.screen === 'settings' ? 'map' : prevScreen);
  }, [prevScreen, popEntry]);

  // Closing a map sheet from the UI pops the entry its opening pushed, so a
  // later back press doesn't re-close an already-closed sheet.
  const setMapSheetNav = useCallback((sheet: MapSheet | null) => {
    const cur = window.history.state as NavHistoryState | null;
    if (!sheet && cur?.plein && cur.mapSheet) popEntry();
    else setMapSheet(sheet);
  }, [popEntry]);

  // The What's new sheet works the same way. Opening it IS reading the news,
  // so it also stamps the log as seen — the map's sparkle goes with it.
  const [changelogSeen, setChangelogSeen] = useState<string | undefined>(persisted.changelogSeen);
  const whatsNew = useMemo(() => unseenChangelog(CHANGELOG, changelogSeen), [changelogSeen]);
  const whatsNewFresh = useRef<ReadonlySet<string>>(
    new Set(
      persisted.onboarded ? unseenChangelog(CHANGELOG, persisted.changelogSeen).map((e) => e.id) : [],
    ),
  ).current;
  const markChangelogSeen = useCallback(() => {
    const latest = latestChangelogId(CHANGELOG);
    if (latest === undefined) return;
    setChangelogSeen(latest);
    savePersisted({ changelogSeen: latest });
  }, []);
  const setWhatsNewOpenNav = useCallback(
    (view: WhatsNewView | null) => {
      const cur = window.history.state as NavHistoryState | null;
      if (view) markChangelogSeen();
      if (!view && cur?.plein && cur.whatsNewOpen) popEntry();
      else setWhatsNewOpen(view);
    },
    [markChangelogSeen, popEntry],
  );

  // Same for the place search: closing it from the UI (✕, Escape, a picked
  // place) pops the entry its opening pushed, instead of stacking a second
  // one that Back would then have to walk.
  const setSearchOpenNav = useCallback((target: SearchTarget | null) => {
    const cur = window.history.state as NavHistoryState | null;
    if (target == null && cur?.plein && navSearchTarget(cur) != null) popEntry();
    else setSearchOpen(target);
  }, [popEntry]);

  const setRadius = useCallback((r: number) => {
    setRadiusState(r);
    savePersisted({ radius: r });
  }, []);

  const setTank = useCallback((t: number) => {
    setTankState(t);
    savePersisted({ tank: t });
  }, []);

  const setConsumption = useCallback((v: number) => {
    setConsumptionState(v);
    savePersisted({ consumption: v });
  }, []);

  const setVehicle = useCallback((v: VehicleId) => {
    setVehicleState(v);
    const preset = VEHICLE_PRESETS[v];
    setTankState(preset.tank);
    setConsumptionState(preset.consumption);
    // A motorcycle runs on SP95-E10, not diesel — the fuel follows the profile
    setFuel(preset.fuel);
    // `fuel` rides along through `usePersisted`
    savePersisted({ vehicle: v, tank: preset.tank, consumption: preset.consumption });
  }, []);

  const setStartTankPct = useCallback((v: number) => {
    setStartTankPctState(v);
    savePersisted({ startTankPct: v });
  }, []);

  const setArrivalTankPct = useCallback((v: number) => {
    setArrivalTankPctState(v);
    savePersisted({ arrivalTankPct: v });
  }, []);

  const setSourceId = useCallback((s: DataSourceId) => {
    setSourceIdState(s);
    savePersisted({ sourceId: s });
  }, []);

  const setMapsSite = useCallback((s: MapsSiteId) => {
    setMapsSiteState(s);
    savePersisted({ mapsSite: s });
  }, []);

  /**
   * Pick a language, or `null` to follow the browser again. Paraglide owns the
   * resolution and the persistence; the state mirror is what re-renders the
   * tree, since message functions are plain imports React cannot subscribe to.
   */
  const setLocale = useCallback((next: Locale | null) => {
    if (next) {
      applyLocale(next);
      setLocaleState(next);
      setLocaleIsExplicit(true);
    } else {
      setLocaleState(followBrowserLocale());
      setLocaleIsExplicit(false);
    }
  }, []);

  // Keep <html lang> in the active language
  useEffect(() => {
    syncDocumentLocale();
  }, [locale]);

  /** Pick a theme, or `null` to follow the browser again. colorScheme owns
      the resolution, the persistence and the document attribute; the state
      mirror is what re-renders the tree. */
  const setTheme = useCallback((next: Theme | null) => {
    if (next) {
      applyTheme(next);
      setThemeIsExplicit(true);
    } else {
      followBrowserTheme();
      setThemeIsExplicit(false);
    }
    setThemeState(currentTheme());
  }, []);

  /** Pick an accent preset. Like the theme, colorScheme owns persistence
      and the document attribute; the mirror re-renders the picker. */
  const setAccent = useCallback((next: Accent) => {
    applyAccent(next);
    setAccentState(currentAccent());
  }, []);

  // While « auto », the browser preference can flip at dusk — follow it live
  useEffect(() => onThemeChange(() => setThemeState(currentTheme())), []);

  const toggleBrand = useCallback((label: string) => {
    setBrandSelState((sel) => toggleBrandIn(sel, label));
  }, []);

  const resetFilters = useCallback(() => {
    setRadius(DEFAULT_RADIUS_KM);
    setBrandSelState([]);
    setServiceTags({});
  }, [setRadius]);

  // Read through a ref: the callback must not change identity with every map
  // move, and a search only needs where the map looks when it is typed.
  const searchPosRef = useRef(searchPos);
  searchPosRef.current = searchPos;
  const searchPlaces = useCallback(
    (q: string, opts?: GeocodeSearchOptions) =>
      getProviders(sourceId).geocode.search(q, { ...opts, near: searchPosRef.current }),
    [sourceId],
  );

  // A ribbon link's compute is owed until it starts (see the auto-start
  // effect below `startRoute`). Editing an endpoint by hand cancels the debt:
  // the trip on screen is no longer the link's.
  const pendingAutoStart = useRef(initialNav.screen === 'route');

  /** Give up on the start still waiting, if any: the user has moved on from it */
  const dropStart = useCallback(() => {
    startRun.current++;
    startingRef.current = false;
    setGeocoding(false);
    setAwaitingFix(false);
  }, []);

  const setFrom = useCallback((text: string, point: GeoPoint | null = null) => {
    pendingAutoStart.current = false;
    dropStart();
    setFromText(text);
    setFromIsCurrentPosition(false);
    setFromPoint(point);
    setRouteReady(false);
  }, [dropStart]);

  const useCurrentPositionAsStart = useCallback(() => {
    pendingAutoStart.current = false;
    dropStart();
    setFromText('');
    setFromIsCurrentPosition(true);
    setFromPoint(null);
    setRouteReady(false);
  }, [dropStart]);

  const setTo = useCallback((text: string, point: GeoPoint | null = null) => {
    pendingAutoStart.current = false;
    dropStart();
    setToText(text);
    setToIsCurrentPosition(false);
    setToPoint(point);
    setRouteReady(false);
  }, [dropStart]);

  // The point is read ONCE, here: the trip goes to where the user was when
  // they picked it. `hasKnownPos` gates the offer (the row is not even
  // rendered without a fix), so `userPos` is a real position at this point.
  const useCurrentPositionAsDestination = useCallback(() => {
    pendingAutoStart.current = false;
    dropStart();
    setToText('');
    setToIsCurrentPosition(true);
    setToPoint(userPos);
    setRouteReady(false);
  }, [dropStart, userPos]);

  // Another road: the trip on screen no longer answers the form, as when an
  // end changes
  const setAvoidMotorway = useCallback((v: boolean) => {
    setAvoidMotorwayState(v);
    savePersisted({ avoidMotorway: v });
    dropStart();
    setRouteReady(false);
  }, [dropStart]);

  const setAvoidToll = useCallback((v: boolean) => {
    setAvoidTollState(v);
    savePersisted({ avoidToll: v });
    dropStart();
    setRouteReady(false);
  }, [dropStart]);

  const startRoute = useCallback(async (
    toPick?: RouteDestinationPick,
    /** The caller has already waited for a fix (a link's auto-start) */
    fixAwaited = false,
  ) => {
    // A second tap must not open a second pipeline. The ref settles
    // synchronously, unlike the `geocoding` state the button renders.
    // A destination is set as soon as ANY of the three says so: a pick landing
    // this same tick, typed text, or « my position » (whose text is empty on
    // purpose — the label is copy, the point is the value).
    if (startingRef.current || !(toPick ?? toPoint ?? toText.trim())) return;
    startingRef.current = true;
    const run = ++startRun.current;
    setGeocoding(true);
    beginRouteTiming();
    try {
      // « My position » is resolved on every start, never read back from the
      // point the previous trip stored: the flag means wherever the user is
      // NOW, and the last trip's origin would otherwise win for good.
      let from = routeDeparturePoint({
        fromIsCurrentPosition, fromPoint, hasKnownPos: geoFixed, userPos,
      });
      let to = toPick?.point ?? toPoint;
      let fromLabel = fromIsCurrentPosition ? '' : fromText.trim();
      let toLabel = toPick?.label ?? (toIsCurrentPosition ? '' : toText.trim());
      const geocode = getProviders(sourceId).geocode;
      if (!from && (fromIsCurrentPosition || !fromText.trim())) {
        // « From wherever I am » needs a place the user has actually been
        // located in. Without a fix `userPos` is the fallback area, and a trip
        // computed from it would be a trip from Toulouse presented as theirs —
        // so the tap becomes the ask instead, exactly like the recentre
        // control's, and the user can also just name a departure.
        if (!geoFixed) {
          requestGeolocation();
          showToast(m.toast_position_unknown());
          return;
        }
        from = userPos;
        fromLabel = '';
      }
      if (fromIsCurrentPosition && !fixAwaited) {
        setAwaitingFix(true);
        from = (await freshFix()) ?? from;
      }
      if (run !== startRun.current) return;
      setAwaitingFix(false);
      // Past the position check this run IS the trip's compute, whoever asked
      // for it — a link's auto-start still waiting on a fix must not add a
      // second one behind it.
      pendingAutoStart.current = false;
      // An endpoint typed but never picked geocodes here — and a place the
      // user looked up joins the search history like a picked one would.
      // « My position » is not a place, so a current-position departure
      // remembers nothing. Both endpoints resolve together: one round trip
      // instead of two, and the form stays on screen, busy, for the whole
      // of it.
      const [fromHit, toHit] = await Promise.all([
        from
          ? null
          : geocode
              .search(fromText)
              .then((r) => r[0] ?? null)
              .catch(() => null),
        to
          ? null
          : geocode
              .search(toText)
              .then((r) => r[0] ?? null)
              .catch(() => null),
      ]);
      if (run !== startRun.current) return;
      if (fromHit) {
        from = fromHit.point;
        fromLabel = fromHit.label;
        setFromText(fromHit.label);
        rememberSearchedPlace(fromHit);
      }
      if (toHit) {
        to = toHit.point;
        toLabel = toHit.label;
        setToText(toHit.label);
        rememberSearchedPlace(toHit);
      }
      if (!from || !to) {
        showToast(m.toast_address_not_found());
        return;
      }
      markRoute('route:geocoded');
      setFromPoint(from);
      setToPoint(to);
      setPlannedStops({});
      setRouteReady(true);
      // go(), not setScreen: a destination picked inside the phone's
      // full-screen search navigates FROM the open search, and go() stacks
      // the route screen on top of its entry instead of racing a pop.
      go('route');
      // The latest one: the road options may have changed during the wait
      void computeRouteRef.current(from, to, {
        from: fromLabel || m.route_from_current_position(),
        to: toLabel || m.route_from_current_position(),
      });
    } finally {
      if (run === startRun.current) {
        startingRef.current = false;
        setGeocoding(false);
      }
    }
  }, [
    freshFix,
    fromIsCurrentPosition,
    fromPoint,
    fromText,
    geoFixed,
    go,
    rememberSearchedPlace,
    requestGeolocation,
    showToast,
    sourceId,
    toIsCurrentPosition,
    toPoint,
    toText,
    userPos,
  ]);

  // The way back is computed once its ends are in the state: `startRoute`
  // reads them there
  const [reversals, setReversals] = useState(0);
  const reverseTrip = useCallback(() => {
    pendingAutoStart.current = false;
    dropStart();
    const { from, to } = reversedTrip(
      {
        from: { text: fromText, isCurrentPosition: fromIsCurrentPosition, point: fromPoint },
        to: { text: toText, isCurrentPosition: toIsCurrentPosition, point: toPoint },
      },
      geoFixed ? userPos : null,
    );
    setFromText(from.text);
    setFromIsCurrentPosition(from.isCurrentPosition);
    setFromPoint(from.point);
    setToText(to.text);
    setToIsCurrentPosition(to.isCurrentPosition);
    setToPoint(to.point);
    setRouteReady(false);
    if (to.point || to.text.trim()) setReversals((n) => n + 1);
  }, [
    dropStart, fromIsCurrentPosition, fromPoint, fromText, geoFixed,
    toIsCurrentPosition, toPoint, toText, userPos,
  ]);
  const startRouteRef = useRef(startRoute);
  startRouteRef.current = startRoute;
  useEffect(() => {
    if (reversals) void startRouteRef.current();
  }, [reversals]);

  // Leaving the route drops a start still waiting: finishing it would pull the
  // user back. Without a result to show, the way back is the form.
  useEffect(() => {
    if (screen === 'route' || screen === 'routeSetup' || !startingRef.current) return;
    dropStart();
    setRouteReady(false);
  }, [dropStart, screen]);

  // A ribbon link runs its compute through the same `startRoute` path a
  // manual setup takes, so geocoding, error toasts and history entries behave
  // identically. One-shot by construction (the ref spends itself): the
  // URL rewrite that follows the compute must never re-trigger it — a route
  // is OSRM plus a corridor fetch, far too expensive to run twice.
  //
  // A link departing from « My position » carries no coordinates, so its
  // compute needs the READER's fix — and the request for it is still out when
  // the screen mounts (or has just been made, when onboarding ends on the
  // link). Starting right away would either bail on « position unknown » with
  // the awaited-trip skeleton left standing for good, or compute the trip
  // from last session's position a moment before the real one lands. So the
  // start waits for the request to settle, for a bounded time: a permission
  // prompt left unanswered never calls back at all.
  const autoStartNeedsFix = fromIsCurrentPosition && fromPoint == null;
  const [autoStartWaitOver, setAutoStartWaitOver] = useState(false);
  useEffect(() => {
    if (!pendingAutoStart.current || screen !== 'route') return;
    if (!autoStartNeedsFix || geoStatus !== 'pending') return;
    const t = setTimeout(
      () => setAutoStartWaitOver(true),
      geoFixed ? ROUTE_FIX_GRACE_MS : GEO_TIMEOUT_MS,
    );
    return () => clearTimeout(t);
  }, [autoStartNeedsFix, geoFixed, geoStatus, screen]);
  useEffect(() => {
    if (!pendingAutoStart.current) return;
    if (screen !== 'route') {
      // Leaving the link's screen drops its compute; the walkthrough is the
      // one screen that comes BEFORE it.
      if (screen !== 'onboarding') pendingAutoStart.current = false;
      return;
    }
    if (autoStartNeedsFix) {
      if (geoStatus === 'pending' && !autoStartWaitOver) return;
      if (!geoFixed) {
        // Refused, unavailable, failed or unanswered, and no earlier fix to fall back
        // on: there is no trip to wait for. The setup form takes over, where
        // the reader can name a departure or ask for the fix again.
        pendingAutoStart.current = false;
        setRouteReady(false);
        showToast(m.toast_position_unknown());
        return;
      }
    }
    pendingAutoStart.current = false;
    void startRoute(undefined, true);
  }, [autoStartNeedsFix, autoStartWaitOver, geoFixed, geoStatus, screen, showToast, startRoute]);

  /** Re-run both stages for the endpoints already resolved. */
  const retryRoute = useCallback(() => {
    // A « My position » departure retries from the current fix, like a start
    const from = routeDeparturePoint({
      fromIsCurrentPosition, fromPoint, hasKnownPos: geoFixed, userPos,
    });
    if (!from || !toPoint) return;
    beginRouteTiming();
    // The stored point is the origin of the trip being computed: the
    // multi-stop maps link reads it, and must agree with it
    setFromPoint(from);
    void computeRoute(from, toPoint, {
      from: fromIsCurrentPosition
        ? m.route_from_current_position()
        : fromText.trim() || m.route_from_current_position(),
      to: toIsCurrentPosition ? m.route_from_current_position() : toText.trim(),
    });
  }, [
    computeRoute, fromIsCurrentPosition, fromPoint, fromText, geoFixed,
    toIsCurrentPosition, toPoint, toText, userPos,
  ]);

  const retryCorridor = useCallback(() => {
    const { route, key } = routeState;
    if (!route || !key) return;
    const reqId = ++routeReq.current;
    beginRouteTiming();
    setRouteState((s) => beginCorridor(s, key));
    void runCorridor(key, route, reqId);
  }, [routeState, runCorridor]);

  const editRoute = useCallback(() => setScreen('routeSetup'), []);

  const togglePlannedStop = useCallback((id: string) => {
    setPlannedStops((t) => ({ ...t, [id]: !t[id] }));
  }, []);

  const openInMaps = useCallback(
    (target: Station) => {
      // Android: geo: URI → the native maps-app chooser (Google Maps, Waze,
      // Organic Maps…). iOS/iPadOS: Apple Maps universal link. Elsewhere:
      // the web maps site chosen in Settings. Whether the app gets the point
      // or a name search is `mapsHandoffUrl`'s call, the same for all.
      if (IS_ANDROID) {
        showToast(m.toast_opening_gps_app());
        window.location.href = mapsHandoffUrl('android', target);
        return;
      }
      if (IS_IOS) {
        showToast(m.toast_opening_maps({ site: m.maps_site_apple() }));
        window.location.href = mapsHandoffUrl('apple', target);
        return;
      }
      const site = MAPS_SITE_IDS.includes(mapsSite) ? mapsSite : MAPS_SITE_IDS[0];
      showToast(m.toast_opening_maps({ site: mapsSiteLabel(site) }));
      // `granted` only follows a fix that landed during this visit, and
      // `userPos` is that fix; the persisted `lastFix` alone is too old to
      // start a route from
      const from = geoStatus === 'granted' && !fixIsOld ? userPos : null;
      window.open(mapsHandoffUrl(site, target, from), '_blank', 'noopener');
    },
    [fixIsOld, geoStatus, mapsSite, showToast, userPos],
  );

  // The options the trip on screen was computed with
  const trip = routeState.trip;
  const openTripInMaps = useCallback(
    (stops: readonly Station[]) => {
      if (!toPoint) return;
      showToast(m.toast_opening_maps({ site: m.maps_site_google() }));
      const url = tripHandoffUrl({
        // `fromPoint` is only where a trip from « My position » was computed
        // from, and the user has driven on since (or it is the last trip's).
        from: fromIsCurrentPosition ? null : fromPoint,
        to: toPoint,
        stops,
        avoidMotorway: trip?.avoidMotorway,
        avoidToll: trip?.avoidToll,
      });
      window.open(url, '_blank', 'noopener');
    },
    [fromIsCurrentPosition, fromPoint, showToast, toPoint, trip],
  );

  const copyShareLink = useCallback(
    (url: string) => {
      if (!navigator.clipboard) {
        showToast(m.toast_share_unavailable());
        return;
      }
      navigator.clipboard.writeText(url).then(
        () => showToast(m.toast_link_copied()),
        () => showToast(m.toast_share_unavailable()),
      );
    },
    [showToast],
  );

  const closeShareCard = useCallback(() => setShareCard(null), []);

  /** Every share goes through here. In a window the link is copied and a card
      shows its code; a phone gets the system sheet, or the clipboard. */
  const share = useCallback(
    (kind: ShareKind, data: ShareData) => {
      if (window.matchMedia(DESKTOP_QUERY).matches) {
        const { url } = data;
        if (shareCard?.kind === kind) {
          setShareCard(null);
          return;
        }
        setShareCard({ kind, url, copied: null, screen, detailId });
        const settle = (copied: boolean) =>
          setShareCard((c) => (c?.url === url ? { ...c, copied } : c));
        if (!navigator.clipboard) settle(false);
        else
          navigator.clipboard.writeText(url).then(
            () => settle(true),
            () => settle(false),
          );
        return;
      }
      // navigator.share must be reached from the click itself: awaiting
      // anything first spends the transient activation and iOS Safari refuses.
      if (navigator.share) {
        navigator.share(data).catch((err: unknown) => {
          // Dismissing the system sheet rejects with AbortError — that is the
          // user changing their mind, not a failure to fall back from.
          if ((err as DOMException)?.name === 'AbortError') return;
          copyShareLink(data.url);
        });
        return;
      }
      copyShareLink(data.url);
    },
    [copyShareLink, shareCard, screen, detailId],
  );

  const shareStation = useCallback(
    (target: Station) => {
      const priced = effectiveFuel(target, fuel);
      const price = priced ? target.prices[priced] : undefined;
      share(
        'station',
        stationShareData(
          target,
          window.location.origin,
          priced && price ? { fuelLabel: fuelLabel(priced), value: listedPrice(price) } : null,
        ),
      );
    },
    [fuel, share],
  );

  /**
   * Share the map as it stands. In a standalone PWA there is no address bar
   * to copy the link from, so it is rebuilt from the state — same query the
   * URL carries, same share path as a station fiche.
   */
  const mapViewLink = useCallback(
    () =>
      mapViewShareData(
        {
          center: linkPos,
          zoom: mapZoom,
          fuel,
          radius,
          brands: brandSel,
          services: activeServiceTags,
        },
        window.location.origin,
        { fuelLabel: fuelLabel(fuel), place: searchLabel },
      ),
    [brandSel, fuel, mapZoom, radius, searchLabel, linkPos, activeServiceTags],
  );
  const shareMapView = useCallback(() => share('map', mapViewLink()), [share, mapViewLink]);

  /**
   * Share the trip as it stands — the very same link the address bar carries
   * (both are built from `routeView`), for the standalone PWA that has no
   * address bar to copy it from.
   */
  const routeLink = useCallback(() => {
    // Wording follows what is displayed: a computed route is labelled with
    // the endpoints it was computed for, never with text being edited.
    const from = routeState.route
      ? routeState.endpoints.from
      : fromIsCurrentPosition
        ? m.route_from_current_position()
        : fromText;
    const to = routeState.route
      ? routeState.endpoints.to
      : toIsCurrentPosition
        ? m.route_from_current_position()
        : toText;
    return routeShareData(routeView, window.location.origin, { from, to });
  }, [fromIsCurrentPosition, fromText, routeState, routeView, toIsCurrentPosition, toText]);
  const shareRoute = useCallback(() => share('trip', routeLink()), [share, routeLink]);

  // The card is about what is on screen: it closes with the page, or when the
  // map or the trip it links to changes
  useEffect(() => {
    if (!shareCard) return;
    const { kind, url } = shareCard;
    const now = kind === 'map' ? mapViewLink().url : kind === 'trip' ? routeLink().url : url;
    if (now !== url || screen !== shareCard.screen || detailId !== shareCard.detailId) {
      setShareCard(null);
    }
  }, [shareCard, mapViewLink, routeLink, screen, detailId]);

  const finishOnboarding = useCallback(
    (chosen: FuelId, withGeoloc: boolean) => {
      setFuel(chosen);
      // Everything already in the log is simply how the app is to a newcomer
      const latest = latestChangelogId(CHANGELOG);
      savePersisted({ onboarded: true, sheetHint: true, changelogSeen: latest });
      setSheetHint(true);
      setChangelogSeen(latest);
      if (withGeoloc) locate(false);
      else {
        setGeoStatus('denied');
        setGeoHold(false);
      }
      // Land on whatever the opened URL asked for — the map is just the
      // default when the app was opened on `/`.
      const target = pendingNav.current;
      pendingNav.current = null;
      setDetailId(target?.detailId ?? null);
      setScreen(target?.screen ?? 'map');
    },
    [locate],
  );

  const store = useMemo<AppStore>(
    () => ({
      screen,
      prevScreen,
      go,
      back,
      openStation,
      fuel,
      setFuel,
      sort,
      setSort,
      radius,
      setRadius,
      brandSel,
      toggleBrand,
      brandDiscounts,
      setBrandDiscount,
      serviceTags,
      toggleServiceTag: (t) => setServiceTags((s) => ({ ...s, [t]: !s[t] })),
      mapSheet,
      setMapSheet: setMapSheetNav,
      resetFilters,
      userPos,
      geoStatus,
      geoLocating,
      hoursAt,
      hasKnownPos: geoFixed,
      posIsOld: geoFixed && fixIsOld && !geoAsking,
      requestGeolocation,
      searchPos,
      searchedAway,
      searchLabel,
      searchPin,
      setSearchArea,
      resetSearchToUser,
      searchOpen,
      setSearchOpen: setSearchOpenNav,
      focusStationId,
      setFocusStation: setFocusStationId,
      mapZoom,
      setMapZoom,
      favorites,
      isFavorite: (id) => favorites.some((f) => f.id === id),
      toggleFavorite,
      favoritePrices,
      stations,
      reloadStations: () => void loadStations({ force: true }),
      roadReach,
      fromText,
      fromIsCurrentPosition,
      toText,
      toIsCurrentPosition,
      fromPoint,
      toPoint,
      setFrom,
      useCurrentPositionAsStart,
      setTo,
      useCurrentPositionAsDestination,
      reverseTrip,
      searchPlaces,
      searchHistory,
      rememberSearchedPlace,
      routeReady,
      startRoute: (toPick?: RouteDestinationPick) => void startRoute(toPick),
      geocoding,
      awaitingFix,
      editRoute,
      routeMode,
      setRouteMode,
      avoidMotorway,
      avoidToll,
      setAvoidMotorway,
      setAvoidToll,
      startTankPct,
      setStartTankPct,
      arrivalTankPct,
      setArrivalTankPct,
      routeState,
      retryRoute,
      retryCorridor,
      plannedStops,
      togglePlannedStop,
      vehicle,
      setVehicle,
      tank,
      setTank,
      consumption,
      setConsumption,
      sourceId,
      setSourceId,
      mapsSite,
      setMapsSite,
      locale,
      localeIsExplicit,
      setLocale,
      theme,
      themeIsExplicit,
      setTheme,
      accent,
      setAccent,
      detailId,
      detailLookup,
      lookupStation,
      installReady: canInstall && !isStandalone(),
      installBannerVisible: canInstall && !isStandalone() && !installDismissed,
      promptInstall,
      dismissInstallBanner,
      toast,
      shareCard,
      closeShareCard,
      notify: showToast,
      openInMaps,
      openTripInMaps,
      shareStation,
      shareMapView,
      shareRoute,
      finishOnboarding,
      sheetHint,
      consumeSheetHint,
      whatsNew,
      whatsNewOpen,
      setWhatsNewOpen: setWhatsNewOpenNav,
      dismissWhatsNew: markChangelogSeen,
      whatsNewFresh,
    }),
    [
      screen, prevScreen, go, back, openStation, fuel, setFuel, sort, radius, setRadius,
      brandSel, toggleBrand, brandDiscounts, setBrandDiscount, serviceTags, mapSheet, resetFilters, userPos, geoStatus,
      geoLocating, hoursAt, requestGeolocation, searchPos, searchLabel, searchPin, setSearchArea, resetSearchToUser,
      searchOpen, setSearchOpenNav,
      focusStationId, mapZoom, setMapZoom,
      favorites, toggleFavorite, favoritePrices, stations, roadReach, loadStations,
      fromText, fromIsCurrentPosition,
      toText, toIsCurrentPosition, fromPoint, toPoint,
      setFrom, useCurrentPositionAsStart, setTo, useCurrentPositionAsDestination, reverseTrip,
      searchPlaces, searchHistory,
      rememberSearchedPlace, routeReady,
      startRoute, geocoding, awaitingFix, editRoute,
      routeMode, routeState, retryRoute, retryCorridor,
      plannedStops, togglePlannedStop, vehicle, setVehicle, tank, setTank,
      consumption, setConsumption,
      avoidMotorway, avoidToll, setAvoidMotorway, setAvoidToll, startTankPct, setStartTankPct,
      arrivalTankPct, setArrivalTankPct,
      setMapSheetNav, sourceId, setSourceId, mapsSite, setMapsSite,
      locale, localeIsExplicit, setLocale, theme, themeIsExplicit, setTheme,
      accent, setAccent, detailId, detailLookup, lookupStation, toast, shareCard, closeShareCard, showToast,
      canInstall, installDismissed, promptInstall, dismissInstallBanner, geoFixed, fixIsOld, geoAsking,
      openInMaps, openTripInMaps, shareStation, shareMapView, shareRoute,
      finishOnboarding, sheetHint, consumeSheetHint,
      whatsNew, whatsNewOpen, setWhatsNewOpenNav, markChangelogSeen,
    ],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

/**
 * Departure shown in the route UI. « My position » is copy, not a value: the
 * store carries a flag and the label is produced here, so translating it can
 * never change what the route actually departs from.
 *
 * The flag means « wherever I am », and without a fix there is no such place:
 * `userPos` is then the area the app fell back to, and naming it « My
 * position » would present the default zone as the user — the one thing
 * `hasKnownPos` gates everywhere else. The departure reads as unset instead
 * (the field falls back to its placeholder), which is what it is.
 */
export function routeFromLabel(
  app: Pick<AppStore, 'fromText' | 'fromIsCurrentPosition' | 'hasKnownPos'>,
): string {
  if (!app.fromIsCurrentPosition) return app.fromText;
  return app.hasKnownPos ? m.route_from_current_position() : '';
}

/**
 * What to say about the position on screen, or null when it speaks for itself.
 * `off*`: location is refused or missing, so the way out is to turn it on.
 * `old`: it is on, and the fix shown has aged without a newer one.
 */
export type GeoNotice = 'locating' | 'offLastKnown' | 'offDefault' | 'old';
export function selectGeoNotice(
  app: Pick<AppStore, 'geoStatus' | 'geoLocating' | 'hasKnownPos' | 'posIsOld'>,
): GeoNotice | null {
  if (app.geoStatus === 'denied' || app.geoStatus === 'unavailable') {
    if (app.geoLocating) return 'locating';
    return app.hasKnownPos ? 'offLastKnown' : 'offDefault';
  }
  return app.posIsOld ? 'old' : null;
}

/**
 * Where the trip departs from, or null while that is not known yet (a
 * departure typed but not geocoded, or « My position » without a fix).
 *
 * « My position » is the flag, never a stored point: it resolves to the fix of
 * the moment it is asked. `fromPoint` still holds the origin of the last trip
 * computed under the flag (the multi-stop maps link reads it), and reading it back
 * here would pin every later trip to where the first one started.
 */
export function routeDeparturePoint(
  app: Pick<AppStore, 'fromIsCurrentPosition' | 'fromPoint' | 'hasKnownPos' | 'userPos'>,
): GeoPoint | null {
  if (!app.fromIsCurrentPosition) return app.fromPoint;
  return app.hasKnownPos ? app.userPos : null;
}

/**
 * Destination shown in the route UI — same rule as the departure's, one
 * difference: the arrival is a POINT taken when it was picked, so it stands
 * whatever happens to the fix afterwards. No `hasKnownPos` guard here: the
 * flag can only have been set from a real position.
 */
export function routeToLabel(app: Pick<AppStore, 'toText' | 'toIsCurrentPosition'>): string {
  return app.toIsCurrentPosition ? m.route_from_current_position() : app.toText;
}

/**
 * May « My position » be offered as a place to pick, in either endpoint field?
 * Only where the user has actually been located, and only while NEITHER end
 * is already it — otherwise the offer builds a trip from here to here.
 */
export function selectCanPickCurrentPosition(
  app: Pick<AppStore, 'hasKnownPos' | 'fromIsCurrentPosition' | 'toIsCurrentPosition'>,
): boolean {
  return app.hasKnownPos && !app.fromIsCurrentPosition && !app.toIsCurrentPosition;
}

/**
 * The searched place the zone is sitting on, if any: the map search's pick
 * (its pin) while the zone is still centred on it. A free pan drops the label
 * and a favorite or a station shown on the map carries no pin, so neither
 * counts — only a place the user looked up, and only while they are looking
 * at it. It is what the zone card offers a route to: the stations at the
 * place answer « fuel up there », the route answers « fuel up on the way ».
 */
export function selectSearchedPlace(
  app: Pick<AppStore, 'searchPin' | 'searchLabel' | 'searchPos'>,
): { point: GeoPoint; label: string } | null {
  const pin = app.searchPin;
  if (!pin || app.searchLabel !== pin.label) return null;
  if (pin.point.lat !== app.searchPos.lat || pin.point.lng !== app.searchPos.lng) return null;
  return pin;
}

export function useApp(): AppStore {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}

// ── Derived selectors (pure — shared by every screen) ────────────────────────

/**
 * Selectors are pure functions of the store they are handed, and a render
 * pass calls them dozens of times: `MapSheet` alone reaches for eight, each
 * re-deriving the same projection over the whole `stations.data`. `cached`
 * wraps a selector so that work happens ONCE per store object — write the
 * selector as usual, wrap it, and every caller shares the result.
 *
 * The contract this rests on: a store object is never mutated in place. The
 * provider rebuilds it (see the `useMemo` above) whenever any input changes,
 * so a new identity means new inputs, and callers holding an older object —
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

function cached<A extends (string | number)[], T>(
  select: (app: AppStore, ...args: A) => T,
): (app: AppStore, ...args: A) => T {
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
 * Spain (a handful of stations country-wide) and not at all in Andorra or
 * Portugal — their SP95 (E5) is what an E10 vehicle fills up there, so those
 * stations join the E10 map with their SP95 price. Never the reverse: an
 * SP95-only engine must not be sent to an E10 pump, and French stations list
 * both fuels separately anyway.
 */
const SP95_FOR_E10: ReadonlyArray<StationCountry> = ['es', 'ad', 'pt'];

export function effectiveFuel(s: Pick<Station, 'id' | 'prices'>, fuel: FuelId): FuelId | null {
  if (s.prices[fuel] != null) return fuel;
  const country = stationCountry(s.id);
  if (fuel === 'e10' && s.prices.unleaded95 != null && country && SP95_FOR_E10.includes(country)) {
    return 'unleaded95';
  }
  return null;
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
  driveMin: number;
  /** Worked out from the crow-flies distance: the figures carry an « ≈ » */
  estimated: boolean;
}

/**
 * Distance & drive time to a station, ALWAYS on the road scale: measured
 * numbers when the reach matrix covered it, an estimate derived from
 * crow-flies otherwise. The two must never be mixed — the effective-price
 * ranking compares them against each other.
 */
export function roadReachOf(
  crowKm: number,
  reach?: ReachInfo,
): StationTrip {
  const distKm = reach?.distanceKm ?? crowKm * CROW_ROAD_FACTOR;
  return {
    distKm,
    driveMin: Math.max(1, Math.round(reach ? reach.durationMin : distKm * FALLBACK_MIN_PER_KM)),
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
 * Sources that say whether a station dispenses AdBlue. Spain (`Precio Adblue`)
 * and Andorra (`idProducte` 9) declare the products on sale, so their silence
 * means the pump isn't there. The French flux (a closed 27-value service
 * vocabulary) and the Portuguese one (14 products) never mention AdBlue at
 * all, so theirs means nothing. Demo ids sit outside the country scheme and
 * the fixture speaks the app's own service ids, so the offline dataset answers
 * like a declaring source.
 */
const ADBLUE_COUNTRIES: ReadonlyArray<StationCountry | null> = ['es', 'ad', null];

/** Can this station's source answer « does it sell AdBlue »? */
export function answersAdBlue(s: Station): boolean {
  return ADBLUE_COUNTRIES.includes(stationCountry(s.id));
}

/**
 * Does the loaded population contain anything the AdBlue filter could bite on?
 * Gates the chip in the filters, exactly as `capabilities.brands` gates the
 * « Brands » list: offering a filter no loaded station can answer would
 * be a promise the data cannot keep.
 */
export const selectAdBlueAnswerable = cached((app: AppStore): boolean =>
  app.stations.data.some(answersAdBlue),
);

/**
 * Does `s` satisfy the tag `t`?
 *
 * Plain `tags.includes` for every tag but AdBlue: there, a station whose
 * source never publishes the information passes rather than disappearing. The
 * alternative would turn « AdBlue » into « hide France », the app's largest
 * market. The list stays honest because a row and a fiche only show the AdBlue
 * chip where the source actually declared it.
 */
function passesTag(s: Station, t: ServiceTag): boolean {
  if (t === 'adBlue' && !answersAdBlue(s)) return true;
  return s.tags.includes(t);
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

/**
 * Does the circle ask for more than a partial answer knows? Past its reach a
 * cheaper station may exist, and its stations may lack their brand: the zone
 * then names none, rather than the wrong one. The pins stay on the map.
 */
export function selectZoneUnknown(
  app: Pick<AppStore, 'stations' | 'searchPos' | 'radius' | 'brandSel'>,
): boolean {
  const { partial, area } = app.stations;
  if (!partial || !area) return false;
  return (
    app.brandSel.length > 0 || haversineKm(area.center, app.searchPos) + app.radius > area.radiusKm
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
 * Stations drawn on the map: every loaded station passing the fuel/brand/
 * service filters, NOT limited to the radius circle. Restricting pins to the
 * radius makes them pop in and out while panning; the circle stays a visual
 * indicator of the « cheapest near you » zone.
 */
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
 * Every pin the map draws: the painted area's, then those of the areas
 * painted earlier this session (`StationsState.others`), under the same
 * filters. Panning out of one area into the next keeps the first one's pins.
 */
export const selectMapStations = cached((app: AppStore): NearbyStation[] => {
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
 * Zone stations in the order the active sort chip asks for. « Recommended »
 * (the default) ranks on the effective per-litre price — the comparator the
 * Favorites « Recommended » sort uses (`sortFavoriteRows`), with the same
 * rules: equal effective prices fall back to distance, and a station whose
 * round trip exceeds the tank (effective price Infinity) sinks to the
 * bottom. It is a plain ordering of `effectiveLiterPrice`, without
 * `selectRecommended`'s tie margin — inside that margin the crowned row may
 * sit second, still wearing its « recommended » flag. A station known to be
 * closed comes after the others, whatever its price.
 */
export const selectSorted = cached((app: AppStore): NearbyStation[] => {
  const sort = selectEffectiveSort(app);
  if (sort === 'price') return selectByPrice(app);
  if (sort === 'distance')
    return [...selectVisible(app)].sort((a, b) => a.distKm - b.distKm);
  const eff = (s: NearbyStation) => rankPrice(app, s);
  const at = new Date(app.hoursAt);
  const visible = selectVisible(app);
  // Told once per station: the clock of its zone is too slow for a comparison
  const shut = new Set(visible.filter((s) => knownClosed(s, at)));
  return [...visible].sort((a, b) => {
    if (shut.has(a) !== shut.has(b)) return shut.has(a) ? 1 : -1;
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
 * « Price » keeps the raw sticker order; rows without any known price (never
 * seen in an area or route fetch yet) and rows out of a full tank's round
 * trip (no effective price) sink to the bottom, sorted by distance.
 *
 * `originKnown` false (no position geolocation ever returned): the rows'
 * `distKm` start from a fallback area, not from the user, so they take no
 * part in the order — « Recommended » ranks on the sticker price alone,
 * « Distance » falls back to it (`effectiveFavSort`), and ties keep the
 * order the favorites were given in.
 */
export function sortFavoriteRows<T extends { price: number | null; distKm: number }>(
  rows: T[],
  sort: FavSort,
  app: Pick<AppStore, 'consumption' | 'tank'>,
  originKnown: boolean = true,
): T[] {
  const mode = effectiveFavSort(sort, originKnown);
  const km = (r: T) => (originKnown ? r.distKm : 0);
  return [...rows].sort((a, b) => {
    if (mode === 'distance') return km(a) - km(b);
    if (mode === 'price') {
      if (a.price == null && b.price == null) return km(a) - km(b);
      if (a.price == null) return 1;
      if (b.price == null) return -1;
      return a.price - b.price;
    }
    const ea = a.price != null ? effectiveLiterPrice(app, a.price, km(a)) : Infinity;
    const eb = b.price != null ? effectiveLiterPrice(app, b.price, km(b)) : Infinity;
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
 * still be selected; null when the selection no longer matches the filters.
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
  if (knownClosed(cheapest, at) && stationOpenStatus(station, at)?.open)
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

/**
 * How far the tank goes before its reserve, in km rounded to ten. It is both
 * the range said at the departure and the place of the "you must stop" line.
 * Scaled by the standing route's motorway factor like the optimizer's reach,
 * or the line sits past the point where the plan says the car runs dry.
 */
export function selectRangeLimitKm(app: AppStore): number {
  const route = app.routeState.route;
  const factor = route
    ? speedConsumptionFactor(route.durationMin > 0 ? (route.distanceKm / route.durationMin) * 60 : 0)
    : 1;
  const startFuel = (app.tank * app.startTankPct) / 100;
  return Math.round(usableRangeKm(startFuel, app.consumption) / factor / 10) * 10;
}

/** Arrival narrative of the ribbon's last row, as data */
export type ArrivalEstimate =
  /** Arrival at `at` (epoch ms) once `stops` refuelling stops are folded in */
  | { kind: 'withStops'; stops: number; at: number; extraMin: number }
  /** The tank cannot make it without stopping */
  | { kind: 'autonomyShort'; limitKm: number }
  /** The destination is in reach, but not with `percent` % left in the tank */
  | { kind: 'arrivalFloorUnmet'; percent: number }
  | { kind: 'direct'; at: number };

/**
 * Candidate stations of the current route plan — the bounded, geographically
 * distributed subset one matrix call can measure (lib/routeCandidates).
 */
export const selectPlanCandidates = cached((app: AppStore): RouteCandidate[] =>
  planCandidatesFor(
    app.routeState,
    app.fuel,
    { tank: app.tank, consumption: app.consumption, startTankPct: app.startTankPct },
    app.plannedStops,
    // The standing trip's source, like the matrix effect — both must thin
    // the corridor to the same set, or the committed key never matches
    getProviders(app.routeState.trip?.source ?? app.sourceId).route.travelMatrixMaxPoints,
    app.hoursAt,
  ),
);

/**
 * Road legs the plan runs on: the committed matrix when it answers for the
 * current candidate set, the geometric estimate otherwise (loading, failure,
 * provider without a matrix backend). The quality flag rides along.
 */
const selectPlanLegs = cached((app: AppStore): PlanLegs | null => {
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
      const legs = matrixPlanLegs(routeState.matrixCells, candidates.length, route);
      if (legs) return legs;
    }
  }
  return estimatePlanLegs(route, candidates);
});

/**
 * THE fuel-stop plan — pure solve over the candidate graph (lib/routeOptimizer):
 * the store only assembles immutable inputs, the algorithm lives outside it.
 * Null until the corridor has ever answered for a standing route — a plan over
 * stations that were never fetched would be an invention, not a computation.
 * User-picked stops (plannedStops) are constrained INTO the plan; the ones the
 * optimizer cannot place (no price for the fuel, off the corridor) surface in
 * `selectRouteAnalysis().invalidPlannedStopIds` instead of being ignored.
 * A station closed when the trip gets there, or whose price is outdated, is a
 * stop only when no plan does without, or when the user picked it.
 */
export function selectRoutePlan(app: AppStore): RoutePlan | null {
  return selectRoutePlanFor(app, app.routeMode, 'picks');
}

type PlanScope =
  /** The user's picks are constrained into the plan */
  | 'picks'
  /** What the strategy chooses on its own */
  | 'free';

const selectRoutePlanFor = cached((app: AppStore, strategy: RouteMode, scope: PlanScope): RoutePlan | null => {
  const { routeState } = app;
  const route = routeState.route;
  if (!route) return null;
  if (routeState.stations.length === 0 && routeState.corridor !== 'ready') return null;
  const legs = selectPlanLegs(app);
  if (!legs) return null;
  const candidates = selectPlanCandidates(app);
  const candidateIds = new Set(candidates.map((c) => c.station.id));
  const picks = Object.keys(app.plannedStops).filter(
    (id) => app.plannedStops[id] && candidateIds.has(id),
  );
  if (scope === 'free' && picks.length === 0) return selectRoutePlanFor(app, strategy, 'picks');
  const required = scope === 'picks' ? picks : [];
  const stationById = new Map(candidates.map((c) => [c.station.id, c.station] as const));
  return planRouteOpenFirst(
    {
      stations: candidates.map((c) => ({
        id: c.station.id,
        positionKm: c.projectionKm,
        priceMilli: c.priceMilli,
        priceUpdatedAt: c.priceUpdatedAt,
      })),
      direct: legs.direct,
      originLegs: legs.origin,
      destinationLegs: legs.destination,
      stationLegs: legs.between,
      tankLitres: app.tank,
      consumptionLitresPer100Km: app.consumption,
      startFuelLitres: (app.tank * app.startTankPct) / 100,
      minDestinationFuelLitres: (app.tank * app.arrivalTankPct) / 100,
      strategy,
      requiredStationIds: required,
      quality: legs.quality,
    },
    (id, minute) => heldBackAt(stationById.get(id)!, app.fuel, app.hoursAt, minute),
  );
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
  /** The strategies that lead to these stops, the first one names the option */
  modes: RouteMode[];
  /** €/L, averaged over the litres bought when there are several stops */
  price: number;
  /** Driving minutes the stops add, the halts themselves left out */
  detourMin: number;
}

/**
 * The strategies side by side, those with the same stops as one option. They
 * are compared without the user's picks, which belong to every plan. Empty
 * when there is nothing to choose between: no stop to make, or a single option.
 */
export const selectRouteOptions = cached((app: AppStore): RouteOption[] => {
  const { detourMinById } = selectRouteAnalysis(app);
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
    byStops.set(key, {
      modes: [mode],
      price:
        plan.stops.length === 1 || litres <= 0
          ? plan.stops[0].priceMilli / 1000
          : plan.totalPurchaseCostCents / litres / 100,
      detourMin: plan.stops.reduce(
        (sum, s) => sum + (detourMinById[s.stationId] ?? stationById.get(s.stationId)?.detourMin ?? 0),
        0,
      ),
    });
  }
  return byStops.size > 1 ? [...byStops.values()] : [];
});

/** Opening status of a station when the trip reaches it */
export interface StopHours {
  /**
   * Estimated arrival there, leaving now, in minutes from midnight on the
   * station's wall clock: the one its hours are written in.
   */
  arrivalMinutes: number;
  status: OpenStatus;
}

/** One plan stop resolved to its display station */
export interface PlanStopView {
  station: RouteStation;
  stop: PlannedFuelStop;
}

export interface RouteAnalysis {
  /** The computed plan (null while no corridor ever answered) */
  plan: RoutePlan | null;
  /** Plan stops in driving order, resolved to their stations */
  planStops: PlanStopView[];
  /** Best candidates OUTSIDE the plan, km order — browsing, never « the » plan */
  alternatives: RouteStation[];
  /**
   * Every other station the plan could have stopped at, best first — on the
   * route map as plain dots, so a pump the list has no row for is still there
   * to open and to add.
   */
  otherCandidates: RouteStation[];
  limitKm: number;
  /** The departure tank runs dry before the arrival */
  showLimit: boolean;
  arrival: ArrivalEstimate | null;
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
  /** The picked stop without which the trip would be possible */
  blockingStop: RouteStation | null;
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
   * alternatives), at the time a departure now would reach it. No entry when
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

/** Number of alternative stations offered around the plan */
const MAX_ALTERNATIVES = 4;

/**
 * Two pumps this close along the road are the same place to stop. The list
 * holds four rows for the whole trip: the three best-scored pumps of the
 * departure town at KM 1–3 said one thing three times, and left the rest of
 * the road — the last town before the mountains — unmentioned.
 */
const ALTERNATIVE_SPACING_KM = 5;

/**
 * The first `max` of a best-first list, at most one per stretch of
 * `ALTERNATIVE_SPACING_KM` — the best of each place, in ranking order. When
 * the road does not hold `max` distinct places, the leftover slots go back to
 * the ranking alone: a short list is not better than a second pump in town.
 */
function spreadAlongRoute(ranked: readonly RouteStation[], max: number): RouteStation[] {
  const kept: RouteStation[] = [];
  for (const s of ranked) {
    if (kept.length >= max) break;
    if (kept.every((k) => Math.abs(k.kmAlong - s.kmAlong) >= ALTERNATIVE_SPACING_KM)) kept.push(s);
  }
  for (const s of ranked) {
    if (kept.length >= max) break;
    if (!kept.includes(s)) kept.push(s);
  }
  return kept;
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
    for (const stop of plan.stops) {
      const station = byId.get(stop.stationId);
      if (station) planStops.push({ station, stop });
    }
  }
  const planIds = new Set(plan?.stops.map((s) => s.stationId) ?? []);
  const legs = plan ? selectPlanLegs(app) : null;
  const ranked = !legs
    ? []
    : candidates
        .map((c, i) => ({
          c,
          detour: alternativeDetour(legs, i),
          minute: legs.origin[i]?.durationMin,
        }))
        .filter((e) => !planIds.has(e.c.station.id) && e.detour != null)
        .map((e) => ({
          station: e.c.station,
          score: alternativeScore(app, e.c.priceMilli, e.detour!),
          heldBack: heldBackAt(e.c.station, app.fuel, app.hoursAt, e.minute ?? 0),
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
  const alternatives = spreadAlongRoute(ranked, MAX_ALTERNATIVES).sort(
    (a, b) => a.kmAlong - b.kmAlong,
  );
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

  const detourMinById: Record<string, number> = {};
  if (legs) {
    candidates.forEach((c, i) => {
      const d = alternativeDetour(legs, i);
      if (d) detourMinById[c.station.id] = Math.round(d.min);
    });
  }

  // A plan stop is reached after the stops before it; an alternative is timed
  // straight from the departure, the one stop it would then be.
  const hoursAtArrivalById: Record<string, StopHours> = {};
  const addHours = (station: RouteStation, minute: number | undefined) => {
    if (minute == null) return;
    const at = new Date(app.hoursAt + minute * 60000);
    const status = stationOpenStatus(station, at);
    if (status) {
      hoursAtArrivalById[station.id] = { arrivalMinutes: stationClockMinutes(station, at), status };
    }
  };
  for (const { station, stop } of planStops) addHours(station, stop.arrivalAtMinute);
  if (legs) {
    const indexById = new Map(candidates.map((c, i) => [c.station.id, i] as const));
    for (const s of alternatives) addHours(s, legs.origin[indexById.get(s.id)!]?.durationMin);
  }

  const showLimit = !!route && limitKm < route.distanceKm && plan?.status !== 'direct';

  let arrival: ArrivalEstimate | null = null;
  if (route && plan) {
    if (plan.status === 'planned') {
      arrival = {
        kind: 'withStops',
        stops: plan.stops.length,
        at: Date.now() + (route.durationMin + plan.extraDurationMin) * 60000,
        extraMin: Math.round(plan.extraDurationMin),
      };
    } else if (plan.status === 'infeasible') {
      arrival = plan.diagnostics?.arrivalFloorUnmet
        ? { kind: 'arrivalFloorUnmet', percent: app.arrivalTankPct }
        : { kind: 'autonomyShort', limitKm };
    } else {
      arrival = { kind: 'direct', at: Date.now() + route.durationMin * 60000 };
    }
  }

  return {
    plan,
    planStops,
    alternatives,
    otherCandidates,
    limitKm,
    showLimit,
    arrival,
    plannedStops: picked,
    tripStops:
      plan?.status === 'planned'
        ? planStops.map((p) => p.station)
        : plan?.status === 'direct'
          ? []
          : null,
    invalidPlannedStopIds,
    blockingStop,
    detourMinById,
    hoursAtArrivalById,
    purchaseLitres: plan ? plan.stops.reduce((a, s) => a + s.purchasedLitres, 0) : null,
    purchaseCostCents: plan ? plan.totalPurchaseCostCents : null,
    destinationFuelLitres: plan ? plan.destinationFuelLitres : null,
    quality: plan?.quality ?? null,
  };
}
