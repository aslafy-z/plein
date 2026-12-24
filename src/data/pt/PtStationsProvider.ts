// Real Portuguese government open data — official fuel prices from the DGEG
// (Direção-Geral de Energia e Geologia), the REST API behind
// precoscombustiveis.dgeg.gov.pt. The API has no geographic filter, only a
// per-district one (18 districts on the mainland; the whole country weighs
// ~5 MB), so queries resolve the districts whose covering circle intersects
// the searched zone, fetch each one (memoized for the flux's refresh cycle)
// and filter client-side. Rows arrive as station × product — one declared
// price each — and are grouped by station id (`Id`) here.
import { priceRequest } from '../priceRequest';
import { IS_DEV } from '../../lib/env';
import type { GeoPoint } from '../../lib/geo';
import { haversineKm, nearestOnPolyline } from '../../lib/geo';
import { initialsOf } from '../../lib/text';
import { zonedTimeToMs } from '../../lib/time';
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
import { iberianLabel } from '../es/address';
import { inLanes } from '../lanes';
import { loadHours, withHours, type HoursFile } from './hoursIndex';
import { NEAR_CAP } from '../nearCap';
import { STALE_MS } from '../stationsCache';

const ENDPOINT =
  (IS_DEV ? '/proxy/pt' : 'https://precoscombustiveis.dgeg.gov.pt') +
  '/api/PrecoComb/PesquisarPostos';

/**
 * Memo lifetime — the store's own freshness window, never longer: a
 * revalidation (an area past STALE_MS) must reach the network, not be handed
 * back the download it is trying to replace.
 */
const CACHE_MS = STALE_MS;
/**
 * Rows per request. The API paginates, and the busiest district (Porto) holds
 * ~2 000 station × product rows — an order of magnitude below this, so one
 * page always carries a whole district.
 */
const PAGE_SIZE = 10000;

const MIN_PRICE = 0.5;
const MAX_PRICE = 3.5;

// ── Districts ────────────────────────────────────────────────────────────────
// [idDistrito, centroid lat, centroid lng, covering radius km] — computed from
// the station coordinates of the full flux (radius = max distance to the
// centroid, outliers dropped, +5 km margin). A zone intersects a district's
// circle ⇒ the district may hold stations in the zone; over-inclusion only
// costs a fetch. The flux covers the mainland only — the Azores and Madeira
// run their own price regimes and are absent from it.
const DISTRICTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [1, 40.753, -8.523, 53], // Aveiro
  [2, 37.898, -7.989, 98], // Beja
  [3, 41.5, -8.424, 44], // Braga
  [4, 41.49, -6.895, 57], // Bragança
  [5, 39.996, -7.591, 64], // Castelo Branco
  [6, 40.228, -8.46, 62], // Coimbra
  [7, 38.645, -7.892, 65], // Évora
  [8, 37.139, -8.2, 75], // Faro
  [9, 40.632, -7.289, 61], // Guarda
  [10, 39.692, -8.828, 69], // Leiria
  [11, 38.863, -9.213, 52], // Lisboa
  [12, 39.151, -7.59, 61], // Portalegre
  [13, 41.219, -8.502, 44], // Porto
  [14, 39.341, -8.605, 69], // Santarém
  [15, 38.519, -8.921, 85], // Setúbal
  [16, 41.815, -8.648, 51], // Viana do Castelo
  [17, 41.459, -7.644, 54], // Vila Real
  [18, 40.732, -7.918, 68], // Viseu
];

// ── Products ─────────────────────────────────────────────────────────────────
// `Combustivel` names the product in the flux's own words. Left: our fuel id.
// Middle: the plain grade. Right: the « especial » (additivated) grade, which
// stands in when a station sells only that one — same octane at the pump, and
// it is then the only price it declares.
const FUEL_PRODUCTS: ReadonlyArray<readonly [FuelId, string, string?]> = [
  ['diesel', 'Gasóleo simples', 'Gasóleo especial'],
  ['unleaded95', 'Gasolina simples 95', 'Gasolina especial 95'],
  ['unleaded98', 'Gasolina 98', 'Gasolina especial 98'],
  ['lpg', 'GPL Auto'],
];

// Everything else on sale becomes a « Service » on the detail screen (like the
// Spanish and Andorran sources' extra products). Portugal sells no E10, no E85
// and no AdBlue through this flux.
const EXTRA_PRODUCTS: ReadonlyArray<readonly [string, ExtraProductId]> = [
  ['Gasóleo especial', 'dieselPremium'],
  ['Gasolina especial 95', 'petrolPremium'],
  ['Gasolina especial 98', 'petrolPremium'],
  ['Gasóleo colorido', 'agriculturalDiesel'],
  ['Gasóleo de aquecimento', 'heatingOilOnSite'],
  ['Biodiesel B15', 'biodiesel'],
  ['GNC (gás natural comprimido) - €/kg', 'cng'],
  ['GNC (gás natural comprimido) - €/m3', 'cng'],
  ['GNL (gás natural liquefeito) - €/kg', 'lng'],
];

// ── Parsing ──────────────────────────────────────────────────────────────────
interface PrtRow {
  Id?: unknown;
  Nome?: unknown;
  Marca?: unknown;
  TipoPosto?: unknown;
  Combustivel?: unknown;
  Preco?: unknown;
  DataAtualizacao?: unknown;
  Municipio?: unknown;
  Localidade?: unknown;
  Morada?: unknown;
  CodPostal?: unknown;
  Latitude?: unknown;
  Longitude?: unknown;
}

interface PrtResponse {
  status?: unknown;
  resultado?: unknown[];
}

function toNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function toStr(v: unknown): string | undefined {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s || undefined;
}

/** "1,729 €" → 1.729 (the flux writes prices as Portuguese decimal strings) */
export function toPrice(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const n = parseFloat(v.replace(/[^\d,.-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

/**
 * "2026-07-22 08:40" (`DataAtualizacao`) → "2026-07-22T07:40:00.000Z".
 *
 * The flux stamps declarations with a bare Lisbon wall clock and no offset,
 * so resolve it in Europe/Lisbon — the freshness labels then hold on a device
 * in any zone.
 */
export function fluxDateToIso(stamp: unknown): string | undefined {
  const m = typeof stamp === 'string' ? stamp.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/) : null;
  if (!m) return undefined;
  const ms = zonedTimeToMs(
    'Europe/Lisbon',
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    0,
  );
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/** "SITIO DA REPRESA" → "Sitio da Represa"; a mixed-case label is left alone */
function tidy(s: string): string {
  return /[A-ZÀ-Ü]{3}/.test(s) ? iberianLabel(s) : s;
}

/**
 * Banner of a station. « Genérico » is how the flux says « no banner », and
 * short all-caps tokens are acronyms nobody title-cases (BP, DPP, OZ, Q8).
 */
export function tidyBrand(marca: string | undefined): string | undefined {
  if (!marca || /^gen[ée]rico$/i.test(marca)) return undefined;
  return marca
    .split(' ')
    .map((w) => (w === w.toUpperCase() && w.length <= 3 ? w : tidy(w)))
    .join(' ');
}

/** The words of a label, accents and case aside */
const plainWords = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * « PORTO - SÃO DINIS » of Repsol → « Repsol · Porto - São Dinis ». The flux
 * often names a station by its place or its company and gives the banner apart.
 * One whose name already says it keeps that name.
 */
function stationName(nome: string, brand: string | undefined): string {
  if (!brand || plainWords(nome).includes(plainWords(brand)[0])) return tidy(nome);
  // « Estação de serviço », and Pingo Doce's own short for itself
  const place = nome.replace(brand === 'Pingo Doce' ? /^PD /i : /^E\.S\. /i, '');
  return `${brand} · ${tidy(place)}`;
}

// ── Rows → Stations ──────────────────────────────────────────────────────────
/** @internal exported for unit tests */
export function groupStations(rows: unknown[]): Station[] {
  // Every row of a station repeats its identity columns, so the first one to
  // arrive describes it; only the products accumulate.
  interface Acc {
    name: string;
    brand: string | undefined;
    row: PrtRow;
    point: GeoPoint;
    /** product name → declared price, kept raw until every row is in */
    products: Map<string, FuelPrice>;
  }
  const byId = new Map<number, Acc>();

  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as PrtRow;
    const id = toNum(row.Id);
    const lat = toNum(row.Latitude);
    const lng = toNum(row.Longitude);
    const name = toStr(row.Nome);
    if (id == null || name == null) continue;
    if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;

    let acc = byId.get(id);
    if (!acc) {
      const brand = tidyBrand(toStr(row.Marca));
      acc = { name: stationName(name, brand), brand, row, point: { lat, lng }, products: new Map() };
      byId.set(id, acc);
    }
    const product = toStr(row.Combustivel);
    const price = toPrice(row.Preco);
    if (product && price != null && price >= MIN_PRICE && price <= MAX_PRICE) {
      acc.products.set(product, { value: price, updatedAt: fluxDateToIso(row.DataAtualizacao) });
    }
  }

  const stations: Station[] = [];
  for (const [id, acc] of byId) {
    const prices: Partial<Record<FuelId, FuelPrice>> = {};
    for (const [fuel, plain, additivated] of FUEL_PRODUCTS) {
      const p = acc.products.get(plain) ?? (additivated ? acc.products.get(additivated) : undefined);
      if (p) prices[fuel] = p;
    }
    // Heating-oil and agricultural-diesel-only sellers ride the same flux —
    // no road fuel, no station
    if (!Object.keys(prices).length) continue;

    const services: ExtraProductId[] = [];
    for (const [product, extra] of EXTRA_PRODUCTS) {
      if (acc.products.has(product) && !services.includes(extra)) services.push(extra);
    }
    // The additivated grades are what the « additives » filter looks for here
    // (the flux carries no AdBlue)
    const tags: ServiceTag[] = services.some((s) => s === 'dieselPremium' || s === 'petrolPremium')
      ? ['additives']
      : [];

    stations.push({
      id: `pt-${id}`,
      name: acc.name,
      init: initialsOf(acc.name),
      brand: acc.brand,
      lat: acc.point.lat,
      lng: acc.point.lng,
      address: tidy(toStr(acc.row.Morada) ?? ''),
      city: toStr(acc.row.Municipio) ?? toStr(acc.row.Localidade) ?? '',
      postalCode: toStr(acc.row.CodPostal),
      prices,
      tags,
      services,
      highway: toStr(acc.row.TipoPosto) === 'Auto-estrada',
    });
  }
  return stations;
}

// ── Coverage ─────────────────────────────────────────────────────────────────
function districtsNear(center: GeoPoint, radiusKm: number): number[] {
  return DISTRICTS.filter(([, lat, lng, r]) => haversineKm(center, { lat, lng }) <= r + radiusKm).map(
    ([id]) => id,
  );
}

function districtsAlong(polyline: GeoPoint[], corridorKm: number): number[] {
  return DISTRICTS.filter(
    ([, lat, lng, r]) => nearestOnPolyline({ lat, lng }, polyline).distKm <= r + corridorKm,
  ).map(([id]) => id);
}

/** Can the zone hold Portuguese stations at all? (drives the « auto » source) */
export function ptCoversNear(center: GeoPoint, radiusKm: number): boolean {
  return districtsNear(center, radiusKm).length > 0;
}

export function ptCoversAlong(polyline: GeoPoint[], corridorKm: number): boolean {
  return districtsAlong(polyline, corridorKm).length > 0;
}

// ── Per-district fetch (memoized) ────────────────────────────────────────────
// The memo holds the *promise*, not the resolved list: a district weighs a few
// hundred KB and callers overlap easily (map + route computed together, a pan
// landing while the previous query runs, the « auto » source resolving several
// districts near the border). Caching the value only would let every caller
// that arrives before the response lands start its own download.
/** `fetchedAt` is when the request left — the age a caller may claim for it */
interface MemoEntry {
  fetchedAt: number;
  stations: Promise<Station[]>;
  settled: boolean;
}
const districtCache = new Map<number, MemoEntry>();

function fetchDistrict(id: number, opts?: StationsFetchOptions): Promise<Station[]> {
  const hit = districtCache.get(id);
  // `force` only skips a download that has LANDED: one still in flight is as
  // fresh as a new request would be, and is shared rather than doubled.
  if (hit && Date.now() - hit.fetchedAt < CACHE_MS && !(opts?.force && hit.settled)) {
    opts?.onFetchedAt?.(hit.fetchedAt);
    return hit.stations;
  }

  const stations = loadDistrict(id, opts?.lowPriority === true);
  const entry: MemoEntry = { fetchedAt: Date.now(), stations, settled: false };
  districtCache.set(id, entry);
  opts?.onFetchedAt?.(entry.fetchedAt);
  stations.then(
    () => {
      entry.settled = true;
    },
    // A failed fetch must retry on the next query, not stick for CACHE_MS.
    () => {
      if (districtCache.get(id) === entry) districtCache.delete(id);
    },
  );
  return stations;
}

async function loadDistrict(id: number, lowPriority: boolean): Promise<Station[]> {
  const params = new URLSearchParams({
    idDistrito: String(id),
    qtdPorPagina: String(PAGE_SIZE),
    pagina: '1',
  });
  const res = await fetch(`${ENDPOINT}?${params.toString()}`, priceRequest(lowPriority));
  if (!res.ok) throw new Error(`pt flux HTTP ${res.status}`);
  const json = (await res.json()) as PrtResponse;
  // The API reports failures inside a 200 response
  if (json.status !== true || !Array.isArray(json.resultado)) {
    throw new Error('pt flux rejected the query');
  }
  return groupStations(json.resultado);
}

// ── Provider ─────────────────────────────────────────────────────────────────
export class PtStationsProvider implements StationsProvider {
  readonly id = 'pt' as const;
  readonly capabilities: SourceCapabilities = {
    brands: true, // the flux carries the marca (banner) directly
  };

  async getStationsNear(
    center: GeoPoint,
    radiusKm: number,
    opts?: StationsFetchOptions,
  ): Promise<Station[]> {
    const ids = districtsNear(center, radiusKm);
    if (!ids.length) return [];
    let hours: HoursFile | null | undefined;
    const hoursLoad = loadHours().then((index) => (hours = index));
    const batches = await Promise.all(ids.map((id) => fetchDistrict(id, opts)));
    const near = batches
      .flat()
      .filter((st) => haversineKm(center, { lat: st.lat, lng: st.lng }) <= radiusKm)
      .sort(
        (a, b) =>
          haversineKm(center, { lat: a.lat, lng: a.lng }) -
          haversineKm(center, { lat: b.lat, lng: b.lng }),
      );
    /** The prices do not wait for the hours */
    const withTheirHours = async (stations: Station[], coveredKm: number) => {
      if (hours === undefined) opts?.onPartial?.(stations, coveredKm);
      return withHours(stations, await hoursLoad);
    };
    if (near.length <= NEAR_CAP) return withTheirHours(near, radiusKm);
    // The disc held more than the cap: it is only complete up to the farthest
    // station kept, and the caller must record that rather than radiusKm.
    const kept = near.slice(0, NEAR_CAP);
    const last = kept[kept.length - 1];
    const coveredKm = haversineKm(center, { lat: last.lat, lng: last.lng });
    opts?.onCapped?.(coveredKm);
    return withTheirHours(kept, coveredKm);
  }

  async getStationsAlong(
    polyline: GeoPoint[],
    corridorKm: number,
    opts?: RouteFetchOptions,
  ): Promise<Station[]> {
    const ids = districtsAlong(polyline, corridorKm);
    if (!ids.length) return [];
    const hoursLoad = loadHours();
    const batches = await inLanes(ids, (id) => fetchDistrict(id, opts));
    const along = batches
      .flat()
      .filter(
        (st) => nearestOnPolyline({ lat: st.lat, lng: st.lng }, polyline).distKm <= corridorKm,
      );
    return withHours(along, await hoursLoad);
  }
}
