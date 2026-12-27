// App store — state, actions, async data loading. The derived selectors are in selectors.ts.
// Single source of truth so map / list / detail / route never disagree.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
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
import { mapsHandoffUrl, mapsSiteInUse, tripHandoffUrl } from '../lib/mapsHandoff';
import {
  isOffline,
  useForcedOffline,
} from '../lib/connectivity';
import type { GeoPoint } from '../lib/geo';
import { m } from '../paraglide/messages.js';
import { haversineKm, roundPoint } from '../lib/geo';
import { FIX_JITTER_KM } from '../lib/positionAge';
import {
  SERVICE_TAGS,
  type VehicleId,
  type DataSourceId,
  type FuelId,
  type GeocodeResult,
  type GeocodeSearchOptions,
  type ReachInfo,
  type RouteStation,
  type ServiceTag,
  type Station,
} from '../data/types';
import { getProviders } from '../data/providers';
import { fuelLabel } from '../lib/labels';
import { DESKTOP_QUERY } from '../lib/layout';
import { brandGroup, INDEPENDENT_BRAND_ID } from '../lib/brandIcons';
import { namedAsFavorite } from '../lib/favoriteName';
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
  type LastTrip,
} from './persist';
import { enterChoice, pushSearchIn, tripEndHistory } from './searchHistory';
import {
  CHANGELOG,
  latestChangelogId,
  unseenChangelog,
  type ChangelogEntry,
  type WhatsNewView,
} from '../lib/changelog';
import { beginRouteTiming, markRoute } from '../lib/perf';
import { CROW_ROAD_FACTOR, effectiveLiterPrice } from '../lib/fuelEconomics';
import {
  routeBusy,
  travelMatrixKey,
  type RouteState,
} from './routePipeline';
import { mapUrlQuery, parseMapUrl, stationUrlQuery } from '../lib/mapUrl';
import {
  parseRouteUrl,
  routeScreenFromUrl,
  routeUrlQuery,
  tripEnds,
  type RouteUrlView,
} from '../lib/routeUrl';
import {
  mapViewShareData,
  routeShareData,
  stationShareData,
  type ShareData,
} from '../lib/share';
import { collectCachedStations } from '../data/stationsCache';
import {
  planFavoriteRefresh,
  pruneFavoritePrices,
  readFavoritePrices,
  recordFavoritePrices,
  type FavoritePriceEntry,
} from '../data/favoritePrices';
import { reversedTrip } from '../lib/reverseTrip';
import { tripEndsKey } from '../lib/tripStops';
import {
  MAX_RADIUS_KM,
  effectiveFuel,
  selectFocusLeftOut,
  selectReachCandidates,
  reachFrom,
  type MeasuredReach,
  selectDepartAt,
  selectNeedsBrands,
} from './selectors';
import {
  historyWrite,
  isLeftoverOverlay,
  navFromPath,
  navSearchTarget,
  pathFor,
  type NavHistoryState,
} from './navHistory';
import { useSharedSetting } from './sharedSetting';
import { GEO_TIMEOUT_MS, ROUTE_FIX_GRACE_MS, useGeolocation } from './useGeolocation';
import { useRoute } from './useRoute';
import { useStations } from './useStations';
import type { StationsState } from './stationsState';
import { stationCountry } from '../data/stationIds';
import { placeKey } from '../lib/stationNames';
import { showToast } from '../lib/toast';
import { setPricesPending } from '../lib/warmGate';

export * from './selectors';

// ── Constants ────────────────────────────────────────────────────────────────
/** Toulouse Capitole — default position when geolocation is unavailable */
export const DEFAULT_POS: GeoPoint = { lat: 43.6047, lng: 1.4442 };
/** Pace of `hoursAt`: each move may change the plan, and ask for its road legs again */
const HOURS_TICK_MS = 5 * 60_000;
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
 * An end handed to `startRoute` in the same tick it was picked, before React
 * has committed it to the store. A geocoder answer is one, and so is
 * « my position » — which is a point and a label, and nothing a geocoder ever
 * returned.
 */
export type RouteEndPick = Pick<GeocodeResult, 'label' | 'point'>;

/** The end just picked: the other one is in the store */
export interface RoutePick {
  from?: RouteEndPick;
  to?: RouteEndPick;
}

export type { MapsSiteId, FavoriteStation, SearchedPlace };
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
export * from './stationsState';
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
 *
 * The ref returned is the last value storage knows of: set it to show a value
 * without saving it.
 */
function usePersisted<K extends keyof PersistedSettings>(key: K, value: PersistedSettings[K]) {
  const last = useRef(value);
  useEffect(() => {
    if (Object.is(last.current, value)) return;
    last.current = value;
    savePersisted({ [key]: value } as Partial<PersistedSettings>);
  }, [key, value]);
  return last;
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

/** The prices shown for the favorites, with those just read. A star taken off
    drops its record: its price stays for the star put back, without what it
    had seen. */
export function withPricesRead(
  shown: Record<string, FavoritePriceEntry>,
  read: ReadonlyMap<string, FavoritePriceEntry>,
): Record<string, FavoritePriceEntry> {
  const kept = Object.entries(shown).map(([id, { seen: _, ...entry }]) => [id, entry] as const);
  return { ...Object.fromEntries(kept), ...Object.fromEntries(read) };
}

/** « Station · Roanne »: what the sources without names call a station whose
    brand is not known */
const isBrandless = (name: string) => /^station( ·|$)/i.test(name);

/** Is `read` a better name for the station saved as `saved`: the same one in
    other capitals, the same brand spelled another way, or a brand where there
    was none? Never a name that lost its brand, nor another brand. */
function isBetterName(saved: string, read: string): boolean {
  if (placeKey(read) === placeKey(saved)) return true;
  if (isBrandless(read)) return isBrandless(saved);
  const group = (name: string) => brandGroup(name.split(' · ')[0]);
  return isBrandless(saved) || (group(read) !== INDEPENDENT_BRAND_ID && group(read) === group(saved));
}

/** Give the favorites what was read of them with their prices: the address
    they miss, and the name the source writes now. No change when there is
    nothing to give. In Spain and Portugal the brand comes with the station.
    Elsewhere it can be missing from a read: see `isBetterName`. */
export function describeFavorites(
  prev: FavoriteStation[],
  read: Record<string, Pick<FavoritePriceEntry, 'address' | 'name' | 'init' | 'city'>>,
): FavoriteStation[] {
  const next = prev.map((f) => {
    const { address, name = f.name, init = f.init, city = f.city } = read[f.id] ?? {};
    const addressed = !f.address && address ? { ...f, address } : f;
    if (name === f.name) return addressed;
    const country = stationCountry(f.id);
    const branded = country === 'es' || country === 'pt';
    return branded || isBetterName(f.name, name)
      ? { ...addressed, name, init, city }
      : addressed;
  });
  return next.some((f, i) => f !== prev[i]) ? next : prev;
}

/** Select `label` in the brand filter, or deselect it when already selected */
export function toggleBrandIn(sel: string[], label: string): string[] {
  return sel.includes(label) ? sel.filter((b) => b !== label) : [...sel, label];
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
   * When the trip leaves, epoch ms, null for now. It moves the clock of the
   * plan alone; one that has gone by is read as now (`selectDepartAt`).
   */
  departAt: number | null;
  setDepartAt(at: number | null): void;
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
  /** Submit the trip. `pick` carries an end picked this same tick (auto-start
      on pick), before React has committed it — a geocoder answer, or « my
      position » as the place it resolves to. */
  startRoute(pick?: RoutePick): void;
  /** The trip is only missing its departure, which its field has to ask for */
  departureAsked: boolean;
  askDeparture(): void;
  /** The browser's question went without an answer for a whole start */
  positionGivenUp: boolean;
  /** The field has opened */
  departureAskSeen(): void;
  /** true from the submit until the trip has both its ends, before navigating */
  geocoding: boolean;
  /** The part of it spent waiting for a fresh position to leave from */
  awaitingFix: boolean;
  editRoute(): void;
  /** The last trip computed on this device, null once forgotten */
  lastTrip: LastTrip | null;
  /** Opens it as its link would, and computes it */
  resumeLastTrip(): void;
  forgetLastTrip(): void;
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
  /** Read the prices of the trip on screen again, behind the ones it shows */
  refreshTripPrices(): void;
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

  // maps
  /** What Share opened in a window, null when closed */
  shareCard: ShareCard | null;
  closeShareCard(): void;
  openInMaps(target: Station | RouteStation): void;
  /** Hand the whole trip to Google Maps: departure → `stops` (driving order) → arrival */
  openTripInMaps(stops: readonly Station[]): void;
  shareStation(target: Station | RouteStation): void;
  /** Share the map as it stands — same link the address bar carries */
  shareMapView(): void;
  /** Share the trip as it stands — same link the address bar carries */
  shareRoute(): void;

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

const Ctx = createContext<AppStore | null>(null);

/** The stops of a link, as the trip holds them */
const stopsById = (ids: string[]): Record<string, boolean> =>
  Object.fromEntries(ids.map((id) => [id, true]));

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
  const savedFuel = usePersisted('fuel', fuel);
  // A fuel the user picks is theirs, even when a link already shows it: the
  // value does not change then, and `usePersisted` has nothing to write
  const chooseFuel = useCallback((f: FuelId) => {
    setFuel(f);
    savePersisted({ fuel: f });
  }, []);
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
  const [brandDiscounts, editBrandDiscounts] = useSharedSetting(
    'brandDiscounts',
    persisted.brandDiscounts ?? {},
  );
  const setBrandDiscount = useCallback(
    (brand: string, cents: number) => editBrandDiscounts((d) => withDiscount(d, brand, cents)),
    [editBrandDiscounts],
  );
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
  const [plannedStops, setPlannedStops] = useState(() => stopsById(initialRoute.stops));
  // Every station a road between the ends of those stops has had
  const stopsSeen = useRef(new Set<string>());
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
  const initialEnds = useRef(tripEnds(initialRoute)).current;
  const [fromText, setFromText] = useState(initialEnds.fromText);
  // The departure defaults to « wherever I am ». It is a state flag, not a
  // string compared against a label: a translated label would silently stop
  // matching and the app would try to geocode the words « My position ».
  const [fromIsCurrentPosition, setFromIsCurrentPosition] = useState(
    initialEnds.fromIsCurrentPosition,
  );
  const [toText, setToText] = useState(initialEnds.toText);
  // The destination is a place, never a flag the URL carries: a link says
  // « to these coordinates », so reopening one shows them rather than telling
  // the reader the trip goes to wherever THEY are.
  const [toIsCurrentPosition, setToIsCurrentPosition] = useState(false);
  const [fromPoint, setFromPoint] = useState<GeoPoint | null>(initialRoute.fromPoint);
  const [toPoint, setToPoint] = useState<GeoPoint | null>(initialRoute.toPoint);
  const formEnds = tripEndsKey({
    from: { text: fromText, isCurrentPosition: fromIsCurrentPosition, point: fromPoint },
    to: { text: toText, isCurrentPosition: toIsCurrentPosition, point: toPoint },
  });
  /** The ends the stops were added for, by hand or by a link */
  const [stopsEnds, setStopsEnds] = useState(formEnds);
  // A ribbon link whose endpoints need no geocoding is ready from the first
  // frame: the screen opens on the awaited-trip skeleton, not on a flash of
  // the setup form, while the auto-started compute runs.
  const [routeReady, setRouteReady] = useState(
    initialNav.screen === 'route' && initialEnds.ready,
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
  const linkNamesTrip = initialEnds.named;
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
  // The trip of an address the app comes back to with none in memory: the page
  // was loaded again on another screen (a phone drops it in the background).
  // What the user has changed since that load is theirs and stays.
  const assumptions = {
    fuel, vehicle, tank, consumption, avoidMotorway, avoidToll, startTankPct, arrivalTankPct,
  };
  const loadedWith = useRef(assumptions).current;
  const restoreTrip = (to: Screen, search = window.location.search) => {
    if ((to !== 'route' && to !== 'routeSetup') || toPoint || toText.trim()) return;
    const trip = parseRouteUrl(search);
    const ends = tripEnds(trip);
    if (!ends.named) return;
    setFromText(ends.fromText);
    setFromIsCurrentPosition(ends.fromIsCurrentPosition);
    setFromPoint(ends.fromPoint);
    setToText(ends.toText);
    setToIsCurrentPosition(false);
    setToPoint(ends.toPoint);
    if (trip.mode) setRouteMode(trip.mode);
    setDepartAt(trip.departAt);
    setPlannedStops(stopsById(trip.stops));
    setStopsEnds(
      tripEndsKey({
        from: { text: ends.fromText, isCurrentPosition: ends.fromIsCurrentPosition, point: ends.fromPoint },
        to: { text: ends.toText, isCurrentPosition: false, point: ends.toPoint },
      }),
    );
    stopsSeen.current = new Set();
    const untouched = (key: keyof typeof assumptions) => assumptions[key] === loadedWith[key];
    if (trip.fuel && untouched('fuel')) {
      savedFuel.current = trip.fuel;
      setFuel(trip.fuel);
    }
    if (trip.vehicle && untouched('vehicle')) setVehicleState(trip.vehicle);
    if (trip.tank != null && untouched('tank')) setTankState(trip.tank);
    if (trip.consumption != null && untouched('consumption')) setConsumptionState(trip.consumption);
    if (untouched('avoidMotorway')) setAvoidMotorwayState(trip.avoidMotorway ?? false);
    if (untouched('avoidToll')) setAvoidTollState(trip.avoidToll ?? false);
    if (trip.startTankPct != null && untouched('startTankPct')) setStartTankPctState(trip.startTankPct);
    if (untouched('arrivalTankPct')) setArrivalTankPctState(trip.arrivalTankPct ?? 0);
    setRouteReady(to === 'route' && ends.ready);
    pendingAutoStart.current = to === 'route';
  };
  const restoreTripRef = useRef(restoreTrip);
  restoreTripRef.current = restoreTrip;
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
  const [mapsSite, setMapsSiteState] = useState(() => mapsSiteInUse(IS_IOS, persisted.mapsSite));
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
  const [shareCard, setShareCard] = useState<ShareCard | null>(null);
  // Start from the last centered position so the per-area cache hits instantly
  const initialPos = persisted.lastPos ?? DEFAULT_POS;
  const [hoursAt, setHoursAt] = useState(() => Date.now());
  const [departAt, setDepartAt] = useState<number | null>(initialRoute.departAt);
  const readHoursNow = useCallback(() => setHoursAt(Date.now()), []);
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

  const [favorites, editFavorites] = useSharedSetting('favorites', persisted.favorites ?? []);
  // The id set the opportunistic price capture reads — a ref, so a fetch
  // landing mid-render records against the current list without retriggering
  // loadStations. The compact store follows the list: unstarring prunes.
  const favoriteIds = useRef<Set<string>>(new Set(favorites.map((f) => f.id)));
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;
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
  useEffect(() => {
    if (describeFavorites(favoritesRef.current, favoritePrices) !== favoritesRef.current)
      editFavorites((stored) => describeFavorites(stored, favoritePrices));
  }, [favoritePrices, editFavorites]);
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
  const [searchHistory, editSearchHistory] = useSharedSetting(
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
  const { stations: listedStations, loadStations } = useStations({
    sourceId,
    searchPos,
    radius,
    held: geoHold,
    needsBrands: selectNeedsBrands({ brandSel, brandDiscounts }),
    favoriteIds,
  });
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
  const { routeState, computeRoute, retryCorridor, refreshTripPrices } = useRoute({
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
    onScreen: screen === 'route' || (screen === 'detail' && prevScreen === 'route'),
    onCompute: readHoursNow,
    favoriteIds,
  });
  // The map loads tiles ahead of the reader only once the prices are there
  const pricesPending =
    listedStations.status === 'idle' ||
    listedStations.status === 'loading' ||
    !!listedStations.refreshing ||
    routeBusy(routeState);
  useEffect(() => setPricesPending(pricesPending), [pricesPending]);
  const computeRouteRef = useRef(computeRoute);
  computeRouteRef.current = computeRoute;
  const [geocoding, setGeocoding] = useState(false);
  const [awaitingFix, setAwaitingFix] = useState(false);
  // A start can wait seconds (a fix, the geocoder). `startRun` numbers them:
  // a run whose number is no longer the current one writes nothing.
  const startingRef = useRef(false);
  const startRun = useRef(0);

  // ── Geolocation ────────────────────────────────────────────────────────────
  const {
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
  } = useGeolocation({
    persisted,
    fallback: initialPos,
    watching: screen !== 'onboarding',
    onFix: (p, auto) => {
      // Following the user → the zone lands on the fix, and the name of
      // wherever it sat goes with it: a first fix can take over an area the
      // recentre control armed while it was still out.
      if (searchMovedRef.current) return;
      // Already there: a refresh nobody asked for must not shift the map
      if (auto && haversineKm(p, searchPos) < FIX_JITTER_KM) return;
      setSearchPos(p);
      setSearchLabel(null);
      setSearchPin(null);
    },
    onAnswer: () => setGeoHold(false),
  });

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
  // Counted, so that a Back onto the view already on screen runs the write too:
  // left unread, the ref would hold for the next move
  const [pops, countPop] = useReducer((n: number) => n + 1, 0);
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
      countPop();
      if (st?.plein && st.screen) {
        setScreen(st.screen);
        setDetailId(st.detailId ?? null);
        setPrevScreen(st.prevScreen ?? 'map');
        setMapSheet(st.mapSheet ?? null);
        setWhatsNewOpen(st.whatsNewOpen ?? null);
        setSearchOpen(navSearchTarget(st));
        restoreTripRef.current(st.screen);
      } else {
        const nav = navFromPath(window.location.pathname);
        setScreen(nav.screen);
        setDetailId(nav.detailId);
        setMapSheet(null);
        setWhatsNewOpen(null);
        setSearchOpen(null);
        restoreTripRef.current(nav.screen);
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
  const leavesAt = selectDepartAt({ hoursAt, departAt });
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
      departAt: leavesAt,
      // Those added between these two ends: another end empties them
      stops: formEnds === stopsEnds ? Object.keys(plannedStops).filter((id) => plannedStops[id]) : [],
    }),
    [
      arrivalTankPct, avoidMotorway, avoidToll, consumption, formEnds, fromIsCurrentPosition, fromPoint, fromText,
      fuel, leavesAt, plannedStops, routeMode, startTankPct, stopsEnds, tank, toIsCurrentPosition, toPoint, toText, vehicle,
    ],
  );
  const routeQuery = useMemo(() => routeUrlQuery(routeView), [routeView]);
  /** The trip to take up another day, without the time it was to leave at */
  const resumeQuery = useMemo(() => routeUrlQuery({ ...routeView, departAt: null }), [routeView]);
  // The debug overlay's flag rides along in every address while it is on
  const debugMode = useDebugMode();
  // Browsers cap history writes (Safari: ~100 per 30 s) — a live pan would
  // blow through it, so map-params updates are throttled. Real navigations
  // always land immediately.
  const urlWrite = useRef<{ at: number; timer?: ReturnType<typeof setTimeout> }>({ at: 0 });
  useEffect(() => () => clearTimeout(urlWrite.current.timer), []);

  useEffect(() => {
    const entry = window.history.state as NavHistoryState | null;
    const view = { screen, detailId, prevScreen, mapSheet, whatsNewOpen, searchOpen };
    if (lastNavScreenRef.current === null) {
      if (isLeftoverOverlay(entry, view)) popEntry();
      // The entry on its way out takes no write; the pop runs this again
      if (popping.current) return;
    }
    const fromPop = popNavRef.current;
    popNavRef.current = false;
    const cameFrom = lastNavScreenRef.current;
    lastNavScreenRef.current = screen;
    const replaceAsked = replaceNavRef.current;
    replaceNavRef.current = false;
    // A pending map-params write must never land on the entry we just moved to
    clearTimeout(urlWrite.current.timer);
    const cur = window.history.state as NavHistoryState | null;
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
    const next = historyWrite(cur, view, {
      fromPop,
      cameFrom,
      replaceAsked,
      sameUrl: url === window.location.pathname + window.location.search,
    });
    if (!next) return;
    const write = () => {
      urlWrite.current.at = Date.now();
      if (next.kind === 'push') window.history.pushState(next.state, '', url);
      else window.history.replaceState(next.state, '', url);
    };
    const wait =
      next.kind === 'params' ? MAP_URL_MIN_MS - (Date.now() - urlWrite.current.at) : 0;
    if (wait <= 0) write();
    else {
      urlWrite.current.timer = setTimeout(() => {
        // Closing a sheet pops its entry asynchronously: by now the current
        // entry can be the one below, which must not take the sheet's state
        const now = window.history.state as NavHistoryState | null;
        if ((now?.idx ?? 0) === next.state.idx) write();
      }, wait);
    }
  }, [screen, detailId, prevScreen, mapSheet, whatsNewOpen, searchOpen, mapQuery, routeQuery, detailQuery, debugMode, pops, popEntry]);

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

  // ── One station by id ──────────────────────────────────────────────────────
  // For a station page no loaded area holds: a link without a position, or a
  // page reached by Back after its area left memory.
  /** Id the open page is waiting for, null once it is closed */
  const lookupIdRef = useRef<string | null>(null);
  /** The last load of the area failed */
  const loadFailedRef = useRef(false);
  loadFailedRef.current = stations.lastError != null;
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
        const answered = linked && !loadFailedRef.current;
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
      // As it was when the page opened: its star may be taken off meanwhile
      const favorite = favoritesRef.current.find((f) => f.id === id);
      const show = (station: Station) =>
        settle({ id, status: 'found', station: namedAsFavorite(station, favorite) });
      const onUnbranded = (found: Station[]) => found.filter((s) => s.id === id).forEach(show);
      provider.getStationsByIds([id], { onUnbranded }).then(
        (found) => {
          const station = found.find((s) => s.id === id);
          if (!station) {
            settle({ id, status: 'missing' });
            return;
          }
          show(station);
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
  // The list can be edited while an answer is on its way, its own prices
  // giving a favorite its address included. Every answer lands all the same:
  // what is shown is read from the compact store, which never goes back in
  // time, for the favorites of that moment.
  const refreshFavoritePrices = useCallback(async () => {
    const show = async () => {
      const entries = await readFavoritePrices(favoritesRef.current.map((f) => f.id));
      setFavoritePrices(Object.fromEntries(entries));
      return entries;
    };
    const held = await collectCachedStations(new Set(favoritesRef.current.map((f) => f.id)));
    for (const { station, fetchedAt } of held.values()) {
      recordFavoritePrices(favoriteIds.current, [station], fetchedAt);
    }
    const entries = await show();
    if (isOffline()) return;
    // A source that answers by exact id (fr) refreshes all its favorites in
    // one request wherever they sit; the others fetch one circle per place.
    const byIdCountries = new Set(
      (['fr', 'es', 'ad', 'pt', 'lu'] as const).filter(
        (country) => getProviders(country).stations.getStationsByIds != null,
      ),
    );
    const groups = planFavoriteRefresh(favoritesRef.current, entries, {
      attemptedAt: favRefreshAttempted.current,
      byIdCountries,
    });
    if (!groups.length) return;
    await Promise.all(
      groups.map(async (group) => {
        for (const id of group.ids) favRefreshAttempted.current.set(id, Date.now());
        const provider = getProviders(group.country).stations;
        // The brands weigh more than the prices: asked for only when a favorite
        // lacks its own, and the prices do not wait for them
        const brandless = favoritesRef.current.some(
          (f) => group.ids.includes(f.id) && isBrandless(f.name),
        );
        try {
          let sourcedAt = Infinity;
          const onUnbranded = (stations: Station[]) => {
            sourcedAt = Date.now();
            recordFavoritePrices(favoriteIds.current, stations, sourcedAt);
            void show();
          };
          const stations = provider.getStationsByIds
            ? await provider.getStationsByIds(group.ids, {
                lowPriority: true,
                ...(brandless ? { onUnbranded } : {}),
              })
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
    await show();
  }, []);

  /** Changes with the stations of the list, not with their names or addresses */
  const favoriteStations = favorites.map((f) => f.id).sort().join(' ');
  useEffect(() => {
    if (screen !== 'favs') return;
    void refreshFavoritePrices();
  }, [screen, favoriteStations, refreshFavoritePrices]);

  // The page of a favorite says how its price moved: read from what is held,
  // the area just loaded included
  useEffect(() => {
    if (screen !== 'detail') return;
    let stale = false;
    void readFavoritePrices(favorites.map((f) => f.id)).then((entries) => {
      if (!stale) setFavoritePrices((shown) => withPricesRead(shown, entries));
    });
    return () => {
      stale = true;
    };
  }, [screen, favorites, stations.data]);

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

  const setVehicle = useCallback((v: VehicleId) => {
    setVehicleState(v);
    const preset = VEHICLE_PRESETS[v];
    setTankState(preset.tank);
    setConsumptionState(preset.consumption);
    // A motorcycle runs on SP95-E10, not diesel — the fuel follows the profile
    chooseFuel(preset.fuel);
    savePersisted({ vehicle: v, tank: preset.tank, consumption: preset.consumption });
    // The road depends on it, like the avoid options above
    if (v === vehicle) return;
    dropStart();
    setRouteReady(false);
  }, [chooseFuel, dropStart, vehicle]);

  const [departureAsked, setDepartureAsked] = useState(false);
  const [positionGivenUp, setPositionGivenUp] = useState(false);
  const askDeparture = useCallback(() => setDepartureAsked(true), []);
  const departureAskSeen = useCallback(() => setDepartureAsked(false), []);

  const startRoute = useCallback(async (
    { from: fromPick, to: toPick }: RoutePick = {},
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
      const fromPosition = fromIsCurrentPosition && !fromPick;
      let from =
        fromPick?.point ??
        routeDeparturePoint({ fromIsCurrentPosition, fromPoint, hasKnownPos: geoFixed, userPos });
      let to = toPick?.point ?? toPoint;
      let fromLabel = fromPick?.label ?? (fromIsCurrentPosition ? '' : fromText.trim());
      let toLabel = toPick?.label ?? (toIsCurrentPosition ? '' : toText.trim());
      const geocode = getProviders(sourceId).geocode;
      if (!from && (fromPosition || !fromText.trim())) {
        // « From wherever I am » needs a place the user has actually been
        // located in. Without a fix `userPos` is the fallback area, and a trip
        // computed from it would be a trip from Toulouse presented as theirs.
        // So the start waits for the answer to the browser's question, on the
        // form, and without a position the departure field opens.
        if (geoStatus === 'pending' && !positionGivenUp) {
          setAwaitingFix(true);
          setSearchOpenNav(null);
          from = await nextFix();
          if (run !== startRun.current) return;
        }
        if (!from) {
          setAwaitingFix(false);
          setPositionGivenUp(true);
          askDeparture();
          return;
        }
        fromLabel = '';
      } else if (fromPosition && !fixAwaited) {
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
      let unanswered = false;
      // The first row of the list under the field, as Enter takes it. Not for a
      // link: the places of its reader say nothing of what its sender meant.
      const formPoints = { fromIsCurrentPosition: fromPosition, fromPoint: from, toPoint: to };
      const lookUp = async (end: 'from' | 'to', text: string) => {
        const history = fixAwaited ? [] : tripEndHistory(searchHistory, end, formPoints);
        const hits = await geocode
          .search(text, { abroad: true, near: searchPosRef.current })
          .catch(() => {
            unanswered = true;
            return [];
          });
        const choice = enterChoice(history, hits, text, text, false);
        return choice.kind === 'pick' ? choice.place : null;
      };
      const [fromHit, toHit] = await Promise.all([
        from ? null : lookUp('from', fromText),
        to ? null : lookUp('to', toText),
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
        showToast(unanswered ? m.search_unavailable() : m.toast_address_not_found());
        return;
      }
      markRoute('route:geocoded');
      setFromPoint(from);
      setToPoint(to);
      // The stops added stay while the two ends do: as the form names them, or
      // once their names are looked up
      const ends = tripEndsKey({
        from: { text: '', isCurrentPosition: fromPosition, point: from },
        to: { text: '', isCurrentPosition: false, point: to },
      });
      const sameForm = !fromPick && !toPick && formEnds === stopsEnds;
      if (!sameForm && ends !== stopsEnds) {
        setPlannedStops({});
        stopsSeen.current = new Set();
      }
      setStopsEnds(ends);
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
    formEnds,
    freshFix,
    fromIsCurrentPosition,
    fromPoint,
    fromText,
    geoFixed,
    geoStatus,
    askDeparture,
    go,
    nextFix,
    positionGivenUp,
    rememberSearchedPlace,
    searchHistory,
    setSearchOpenNav,
    sourceId,
    stopsEnds,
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
  }, [autoStartNeedsFix, autoStartWaitOver, geoFixed, geoStatus, screen, startRoute]);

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

  const editRoute = useCallback(() => setScreen('routeSetup'), []);

  const [lastTrip, setLastTrip] = useState<LastTrip | null>(persisted.lastTrip ?? null);
  const keepLastTrip = useCallback((trip: LastTrip | null) => {
    setLastTrip(trip);
    savePersisted({ lastTrip: trip });
  }, []);
  const tripStands = routeReady && routeState.geometry === 'ready' && !routeState.provisional;
  useEffect(() => {
    if (tripStands && resumeQuery) keepLastTrip({ query: resumeQuery, at: Date.now() });
  }, [keepLastTrip, resumeQuery, tripStands]);
  const forgetLastTrip = useCallback(() => keepLastTrip(null), [keepLastTrip]);
  const resumeLastTrip = useCallback(() => {
    if (!lastTrip) return;
    dropStart();
    restoreTripRef.current('route', lastTrip.query);
    go('route');
  }, [dropStart, go, lastTrip]);

  // A stop no road of this trip has had (a station closed for good, a link
  // edited by hand) goes, once its country has answered. One that only the
  // road of the moment leaves out stays: the next road may bring it back.
  const { corridor, corridorMissing, provisional: corridorIsOld, stations: tripStations } = routeState;
  useEffect(() => {
    if (corridor !== 'ready' || corridorIsOld) return;
    const known = stopsSeen.current;
    for (const s of tripStations) known.add(s.id);
    setPlannedStops((picks) => {
      const gone = Object.keys(picks).filter((id) => {
        const country = stationCountry(id);
        return !known.has(id) && !(country && corridorMissing?.includes(country));
      });
      if (gone.length === 0) return picks;
      return Object.fromEntries(Object.entries(picks).filter(([id]) => !gone.includes(id)));
    });
  }, [corridor, corridorIsOld, corridorMissing, tripStations]);

  const togglePlannedStop = useCallback((id: string) => {
    setPlannedStops((t) => ({ ...t, [id]: !t[id] }));
  }, []);

  const openInMaps = useCallback(
    (target: Station) => {
      // Android: geo: URI → the native maps-app chooser (Google Maps, Waze,
      // Organic Maps…). iOS/iPadOS: the universal link of the app chosen in
      // Settings. Elsewhere: the web maps site chosen there. Whether the app gets the point
      // or a name search is `mapsHandoffUrl`'s call, the same for all.
      if (IS_ANDROID) {
        showToast(m.toast_opening_gps_app());
        window.location.href = mapsHandoffUrl('android', target);
        return;
      }
      showToast(m.toast_opening_maps({ site: mapsSiteLabel(mapsSite) }));
      if (IS_IOS) {
        window.location.href = mapsHandoffUrl(mapsSite, target);
        return;
      }
      // `granted` only follows a fix that landed during this visit, and
      // `userPos` is that fix; the persisted `lastFix` alone is too old to
      // start a route from
      const from = geoStatus === 'granted' && !fixIsOld ? userPos : null;
      window.open(mapsHandoffUrl(mapsSite, target, from), '_blank', 'noopener');
    },
    [fixIsOld, geoStatus, mapsSite, userPos],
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
    [fromIsCurrentPosition, fromPoint, toPoint, trip],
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
    [],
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
      chooseFuel(chosen);
      // Everything already in the log is simply how the app is to a newcomer
      const latest = latestChangelogId(CHANGELOG);
      savePersisted({ onboarded: true, sheetHint: true, changelogSeen: latest });
      setSheetHint(true);
      setChangelogSeen(latest);
      if (withGeoloc) locate(false);
      else declineLocation();
      // Land on whatever the opened URL asked for — the map is just the
      // default when the app was opened on `/`.
      const target = pendingNav.current;
      pendingNav.current = null;
      setDetailId(target?.detailId ?? null);
      setScreen(target?.screen ?? 'map');
    },
    [chooseFuel, declineLocation, locate],
  );

  const store = useMemo<AppStore>(
    () => ({
      screen,
      prevScreen,
      go,
      back,
      openStation,
      fuel,
      setFuel: chooseFuel,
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
      departAt,
      setDepartAt,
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
      startRoute: (pick?: RoutePick) => void startRoute(pick),
      departureAsked,
      askDeparture,
      positionGivenUp,
      departureAskSeen,
      geocoding,
      awaitingFix,
      editRoute,
      lastTrip,
      resumeLastTrip,
      forgetLastTrip,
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
      refreshTripPrices,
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
      shareCard,
      closeShareCard,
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
      screen, prevScreen, go, back, openStation, fuel, chooseFuel, sort, radius, setRadius,
      brandSel, toggleBrand, brandDiscounts, setBrandDiscount, serviceTags, mapSheet, resetFilters, userPos, geoStatus,
      geoLocating, hoursAt, departAt, requestGeolocation, searchPos, searchLabel, searchPin, setSearchArea, resetSearchToUser,
      searchOpen, setSearchOpenNav,
      focusStationId, mapZoom, setMapZoom,
      favorites, toggleFavorite, favoritePrices, stations, roadReach, loadStations,
      fromText, fromIsCurrentPosition,
      toText, toIsCurrentPosition, fromPoint, toPoint,
      setFrom, useCurrentPositionAsStart, setTo, useCurrentPositionAsDestination, reverseTrip,
      searchPlaces, searchHistory,
      rememberSearchedPlace, routeReady,
      startRoute, departureAsked, askDeparture, positionGivenUp, departureAskSeen,
      geocoding, awaitingFix, editRoute, lastTrip, resumeLastTrip, forgetLastTrip,
      routeMode, routeState, retryRoute, retryCorridor, refreshTripPrices,
      plannedStops, togglePlannedStop, vehicle, setVehicle, tank, setTank,
      consumption, setConsumption,
      avoidMotorway, avoidToll, setAvoidMotorway, setAvoidToll, startTankPct, setStartTankPct,
      arrivalTankPct, setArrivalTankPct,
      setMapSheetNav, sourceId, setSourceId, mapsSite, setMapsSite,
      locale, localeIsExplicit, setLocale, theme, themeIsExplicit, setTheme,
      accent, setAccent, detailId, detailLookup, lookupStation, shareCard, closeShareCard,
      geoFixed, fixIsOld, geoAsking,
      openInMaps, openTripInMaps, shareStation, shareMapView, shareRoute,
      finishOnboarding, sheetHint, consumeSheetHint,
      whatsNew, whatsNewOpen, setWhatsNewOpenNav, markChangelogSeen,
    ],
  );

  // A filter or a fuel changed under a selected station it leaves out: the
  // reader now asks for something else. Its open page keeps it.
  useEffect(() => {
    if (screen !== 'detail' && selectFocusLeftOut(store)) setFocusStationId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fuel, brandSel, serviceTags]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

/** Shows `children` the app as it was in `app`: a page on its way out keeps
    what it was showing */
export function HeldApp({ app, children }: { app: AppStore; children: ReactNode }) {
  return <Ctx.Provider value={app}>{children}</Ctx.Provider>;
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

/** The app does not know where the user is, and is not about to */
export function selectPositionOut(
  app: Pick<AppStore, 'hasKnownPos' | 'geoStatus' | 'positionGivenUp'>,
): boolean {
  return !app.hasKnownPos && (app.geoStatus !== 'pending' || app.positionGivenUp);
}

/** A trip « from my position » without that position */
export function selectDepartureMissing(
  app: Pick<AppStore, 'fromIsCurrentPosition' | 'hasKnownPos' | 'geoStatus' | 'positionGivenUp'>,
): boolean {
  return app.fromIsCurrentPosition && selectPositionOut(app);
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
