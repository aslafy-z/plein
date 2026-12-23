// App store — state, actions, async data loading. The derived selectors are in selectors.ts.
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
  SERVICE_TAGS,
  TravelMatrixUnsupportedError,
  type VehicleId,
  type DataSourceId,
  type FuelId,
  type GeocodeResult,
  type GeocodeSearchOptions,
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
import { CROW_ROAD_FACTOR, effectiveLiterPrice } from '../lib/fuelEconomics';
import { projectCorridor } from '../lib/routeCandidates';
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
import { reversedTrip } from '../lib/reverseTrip';
import {
  carryMissing,
  fillMissing,
  missingRetryMs,
  type CountryAnswer,
} from '../data/partialArea';
import {
  MAX_RADIUS_KM,
  effectiveFuel,
  selectReachCandidates,
  reachFrom,
  planCandidatesFor,
  type MeasuredReach,
} from './selectors';
import { useSharedList } from './sharedList';
import { normalizeStationId, stationCountry, type StationCountry } from '../data/stationIds';
import {
  installReady,
  isStandalone,
  promptInstall as nativeInstallPrompt,
  subscribeInstall,
} from '../lib/installPrompt';

export * from './selectors';

// ── Constants ────────────────────────────────────────────────────────────────
/** Toulouse Capitole — default position when geolocation is unavailable */
export const DEFAULT_POS: GeoPoint = { lat: 43.6047, lng: 1.4442 };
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
