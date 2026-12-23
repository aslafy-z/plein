// Luxembourg. The state sets one maximum price per fuel for the whole country,
// and the pumps sell at it: no station publishes a price of its own. The
// prices come from STATEC (lustat.statec.lu, CC0), one row per change, and the
// stations from a list built out of OpenStreetMap and served with the app
// (scripts/build-lu-stations.mjs).
import { IS_DEV } from '../../lib/env';
import type { GeoPoint } from '../../lib/geo';
import { haversineKm, nearestOnPolyline } from '../../lib/geo';
import { initialsOf } from '../../lib/text';
import type {
  ExtraProductId,
  FuelId,
  FuelPrice,
  ServiceTag,
  RouteFetchOptions,
  SourceCapabilities,
  Station,
  StationsFetchOptions,
  StationsProvider,
} from '../types';
import { STALE_MS } from '../stationsCache';

const ENDPOINT =
  (IS_DEV ? '/proxy/lu' : 'https://lustat.statec.lu') + '/rest/data/LU1,DSD_PRIX_ESSENCE@';
/** Petrol, diesel, LPG: the service refuses two tables in one request */
const TABLES = ['DF_E5301', 'DF_E5302', 'DF_E5305'];
const TIMEOUT_MS = 15000;
const MIN_PRICE = 0.3;
const MAX_PRICE = 3.5;

/** Its 95 has been E10 since 2018, and no E5 95 is sold beside it */
const FUELS: Record<string, FuelId> = {
  SP95: 'e10',
  SP98: 'unleaded98',
  DIE: 'diesel',
  LPG: 'lpg',
};

// ── Coverage ─────────────────────────────────────────────────────────────────
const LU_CENTER: GeoPoint = { lat: 49.79, lng: 6.12 };
const LU_RADIUS_KM = 46;

export function luCoversNear(center: GeoPoint, radiusKm: number): boolean {
  return haversineKm(center, LU_CENTER) <= LU_RADIUS_KM + radiusKm;
}

export function luCoversAlong(polyline: GeoPoint[], corridorKm: number): boolean {
  return nearestOnPolyline(LU_CENTER, polyline).distKm <= LU_RADIUS_KM + corridorKm;
}

// ── Prices ───────────────────────────────────────────────────────────────────
type Prices = Partial<Record<FuelId, number>>;

/**
 * The prices in force on `today` (YYYY-MM-DD). A change is announced the day
 * before, so a row can be dated tomorrow. The service separates its columns
 * with semicolons for a browser in French, with commas for the others.
 */
export function pricesOn(csv: string, today: string): Prices {
  const [head = '', ...lines] = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const separator = head.includes(';') ? ';' : ',';
  const columns = head.split(separator);
  const at = (name: string) => columns.indexOf(name);
  const [product, day, value] = [at('MOTOR_ENERGY'), at('TIME_PERIOD'), at('OBS_VALUE')];
  if (product < 0 || day < 0 || value < 0) throw new Error('lu prices: unknown columns');
  const prices: Prices = {};
  const since: Partial<Record<FuelId, string>> = {};
  for (const line of lines) {
    const cells = line.split(separator);
    const fuel = FUELS[cells[product]];
    const price = Number(cells[value]);
    if (!fuel || !(price >= MIN_PRICE && price <= MAX_PRICE)) continue;
    if (cells[day] > today || cells[day] <= (since[fuel] ?? '')) continue;
    since[fuel] = cells[day];
    prices[fuel] = price;
  }
  return prices;
}

/** The day it is in Luxembourg, YYYY-MM-DD */
function luxembourgDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Luxembourg' }).format(now);
}

async function loadPrices(lowPriority: boolean): Promise<Prices> {
  const today = luxembourgDay(new Date());
  const tables = await Promise.all(
    TABLES.map(async (table) => {
      const res = await fetch(`${ENDPOINT}${table}/all?lastNObservations=3&format=csvfile`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        priority: lowPriority ? 'low' : 'auto',
      });
      if (!res.ok) throw new Error(`lu prices HTTP ${res.status}`);
      return pricesOn(await res.text(), today);
    }),
  );
  const prices: Prices = Object.assign({}, ...tables);
  if (prices.diesel == null || prices.e10 == null) throw new Error('lu prices: none in force');
  return prices;
}

// ── Stations ─────────────────────────────────────────────────────────────────
/** One line of public/stations-lu.json */
export interface LuStationRow {
  id: string;
  lat: number;
  lng: number;
  brand?: string;
  name?: string;
  street?: string;
  postcode?: string;
  city: string;
  open24h?: boolean;
  motorway?: boolean;
  shop?: boolean;
  air?: boolean;
  adBlue?: boolean;
  lpg?: boolean;
}

export function toStation(row: LuStationRow, prices: Prices): Station {
  const name = [row.brand ?? row.name ?? 'Station', row.city].join(' · ');
  const stationPrices: Partial<Record<FuelId, FuelPrice>> = {};
  for (const [fuel, value] of Object.entries(prices) as [FuelId, number][]) {
    // Few stations have LPG; the three others are sold everywhere
    if (fuel === 'lpg' && !row.lpg) continue;
    // Undated: the day it was set says nothing of its age, it holds until the next
    stationPrices[fuel] = { value, maximum: true };
  }
  const tags: ServiceTag[] = [];
  if (row.open24h) tags.push('open24h');
  if (row.shop) tags.push('shop');
  if (row.air) tags.push('airPump');
  if (row.adBlue) tags.push('additives', 'adBlue');
  const services: ExtraProductId[] = row.adBlue ? ['adBlue'] : [];
  return {
    id: `lu-${row.id}`,
    name,
    init: initialsOf(name),
    brand: row.brand ?? row.name,
    lat: row.lat,
    lng: row.lng,
    address: row.street ?? '',
    city: row.city,
    postalCode: row.postcode,
    prices: stationPrices,
    tags,
    services,
    highway: row.motorway === true,
    hours: row.open24h ? { auto24: true, days: [] } : undefined,
  };
}

// ── Memo ─────────────────────────────────────────────────────────────────────
let list: Promise<LuStationRow[]> | null = null;

function loadList(): Promise<LuStationRow[]> {
  if (!list) {
    list = fetch('/stations-lu.json', { signal: AbortSignal.timeout(TIMEOUT_MS) }).then(
      async (res) => {
        if (!res.ok) throw new Error(`lu stations HTTP ${res.status}`);
        return ((await res.json()) as { stations: LuStationRow[] }).stations;
      },
    );
    list.catch(() => {
      list = null;
    });
  }
  return list;
}

/** Shared by the callers that arrive while it is in flight, like the Andorran one */
let memo: { fetchedAt: number; stations: Promise<Station[]>; settled: boolean } | null = null;

function fetchCountry(opts?: StationsFetchOptions): Promise<Station[]> {
  const hit = memo;
  if (hit && Date.now() - hit.fetchedAt < STALE_MS && !(opts?.force && hit.settled)) {
    opts?.onFetchedAt?.(hit.fetchedAt);
    return hit.stations;
  }
  const stations = Promise.all([loadList(), loadPrices(opts?.lowPriority === true)]).then(
    ([rows, prices]) => rows.map((row) => toStation(row, prices)),
  );
  const entry = { fetchedAt: Date.now(), stations, settled: false };
  memo = entry;
  opts?.onFetchedAt?.(entry.fetchedAt);
  stations.then(
    () => {
      entry.settled = true;
    },
    () => {
      if (memo === entry) memo = null;
    },
  );
  return stations;
}

export class LuStationsProvider implements StationsProvider {
  readonly id = 'lu' as const;
  readonly capabilities: SourceCapabilities = { brands: true };

  async getStationsNear(
    center: GeoPoint,
    radiusKm: number,
    opts?: StationsFetchOptions,
  ): Promise<Station[]> {
    if (!luCoversNear(center, radiusKm)) return [];
    return (await fetchCountry(opts))
      .map((st) => ({ st, km: haversineKm(center, st) }))
      .filter(({ km }) => km <= radiusKm)
      .sort((a, b) => a.km - b.km)
      .map(({ st }) => st);
  }

  async getStationsAlong(
    polyline: GeoPoint[],
    corridorKm: number,
    opts?: RouteFetchOptions,
  ): Promise<Station[]> {
    if (!luCoversAlong(polyline, corridorKm)) return [];
    return (await fetchCountry(opts)).filter(
      (st) => nearestOnPolyline(st, polyline).distKm <= corridorKm,
    );
  }
}
