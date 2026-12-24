// CartoCiudad geocoder — the Spanish IGN's official geocoding service
// (www.cartociudad.es), the BAN equivalent for Spain.
// `candidates` autocompletes but never carries coordinates (lat/lng arrive as
// 0), so each retained candidate is resolved through `find`, which does.
import { IS_DEV } from '../../lib/env';
import { titleCase } from '../../lib/text';
import { placeKey, rankByKind } from '../geocodeRank';
import type { GeocodeProvider, GeocodeResult, GeocodeSearchOptions, PlaceKind } from '../types';

const BASE =
  (IS_DEV ? '/proxy/cartociudad' : 'https://www.cartociudad.es') + '/geocoder/api/geocoder';
// The geocoder goes through slow spells (whole seconds per request); a short
// timeout turned those into a dead Spanish search, so give it real room.
const TIMEOUT_MS = 10_000;
const MIN_QUERY = 3;
// Each retained candidate costs one extra `find` request, so this cap is the
// concurrency against a geocoder that already has slow spells — but the list
// scrolls now, and 4 suggestions for a whole country was thin.
const MAX_RESULTS = 8;

/**
 * CartoCiudad `type` — a geographic taxonomy rather than an address one:
 * « Municipio » / « poblacion » for places, « toponimo » for a point of
 * interest (an airport, a railway station, a hospital), « callejero » for a
 * street and « carretera » for a road, « portal » for a house number.
 */
function kindOf(type: unknown): PlaceKind {
  switch (typeof type === 'string' ? type.toLowerCase() : '') {
    case 'municipio':
    case 'provincia':
    case 'comunidad autonoma':
    case 'ngbe':
      return 'locality';
    case 'poblacion':
      return 'hamlet';
    case 'toponimo':
      return 'poi';
    case 'callejero':
    case 'carretera':
      return 'street';
    case 'portal':
    case 'punto_kilometrico':
    case 'refcatastral':
      return 'address';
    default:
      return 'other';
  }
}

interface Candidate {
  address?: unknown;
  muni?: unknown;
  province?: unknown;
  type?: unknown;
  poblacion?: unknown;
  lat?: unknown;
  lng?: unknown;
}

function isPoint(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' && typeof lng === 'number' && (lat !== 0 || lng !== 0) &&
    Math.abs(lat) <= 90
  );
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "CALLE MAYOR" → "Calle Mayor", as the station addresses; mixed case is left alone */
function tidy(s: string): string {
  return s === s.toUpperCase() ? s.split('[').map(titleCase).join('[') : s;
}

/**
 * What a row says of a candidate. The source packs name, town and municipality
 * into `address`, repeating them: « La Junquera, La Junquera (Caravaca de la
 * Cruz) », « AVENIDA ZARAGOZA, Utebo (Zaragoza) », « Zaragoza, Zaragoza ».
 * A place keeps its name alone, a street its town as in the BAN's labels, and
 * the line under it only what the label has not said.
 */
function describe(c: Candidate): Pick<GeocodeResult, 'label' | 'sublabel' | 'country' | 'kind'> {
  const address = text(c.address);
  const muni = text(c.muni);
  const poblacion = text(c.poblacion);
  let kind = kindOf(c.type);
  let name = address;
  let town = '';
  if (kind === 'locality' || kind === 'hamlet') {
    const whole = kind === 'hamlet' ? poblacion : text(c.type).toLowerCase() === 'municipio' ? muni : '';
    name = whole || address.split(', ')[0];
    // The main town of a municipality carries its name
    if (muni && placeKey(name) === placeKey(muni)) kind = 'locality';
  } else {
    if (muni && name.endsWith(` (${muni})`)) name = name.slice(0, -` (${muni})`.length);
    const tail = [poblacion, muni].find((v) => v && name.endsWith(`, ${v}`));
    if (tail) name = name.slice(0, -`, ${tail}`.length);
    name = tidy(name);
    town = tail ?? muni;
  }
  const context = [muni, text(c.province)].filter(
    (v, i, all) => v && v !== name && v !== town && all.indexOf(v) === i,
  );
  return {
    label: town ? `${name}, ${town}` : name,
    sublabel: context.join(' · '),
    country: 'es',
    kind,
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`CartoCiudad HTTP ${res.status}`);
  return res.json();
}

/** A `find` call that failed — as opposed to one that answered « no point ». */
const FAILED = Symbol('find failed');

/**
 * Resolve one candidate's coordinates via `find`; null when it has none, and
 * `FAILED` when the request itself failed.
 */
async function resolve(c: Candidate): Promise<GeocodeResult | null | typeof FAILED> {
  const address = typeof c.address === 'string' ? c.address : '';
  if (!address) return null;
  try {
    const params = new URLSearchParams({ q: address });
    if (typeof c.type === 'string' && c.type) params.set('type', c.type);
    const found = (await fetchJson(`${BASE}/find?${params.toString()}`)) as Candidate | null;
    if (!found || !isPoint(found.lat, found.lng)) return null;
    return {
      ...describe(c),
      point: { lat: found.lat as number, lng: found.lng as number },
    };
  } catch {
    return FAILED;
  }
}

export class CartoCiudadGeocodeProvider implements GeocodeProvider {
  async search(query: string, opts?: GeocodeSearchOptions): Promise<GeocodeResult[]> {
    const q = query.trim();
    if (q.length < MIN_QUERY) return [];
    const params = new URLSearchParams({ q, limit: String(MAX_RESULTS) });
    const json = await fetchJson(`${BASE}/candidates?${params.toString()}`);
    const candidates = Array.isArray(json) ? (json as Candidate[]) : [];
    const resolved = await Promise.all(candidates.slice(0, MAX_RESULTS).map(resolve));
    // `find` going down behind a healthy `candidates` is an outage, not « no
    // result »: with nothing resolved the search fails like any other request,
    // and with part of the list it says the list is partial.
    const failures = resolved.filter((r) => r === FAILED).length;
    if (failures > 0 && failures === resolved.length) throw new Error('CartoCiudad find failed');
    if (failures > 0) opts?.onIncomplete?.();
    // rankByKind also deduplicates labels — `candidates` often lists a town
    // twice as poblacion + Municipio.
    return rankByKind(
      resolved.filter((r): r is GeocodeResult => r !== null && r !== FAILED),
      q,
    );
  }
}
