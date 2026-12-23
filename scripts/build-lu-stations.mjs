// Regenerates public/stations-lu.json: Luxembourg's fuel stations, read from
// OpenStreetMap. The state publishes one maximum price for the whole country
// and no list of stations, so the app carries its own
// (src/data/lu/LuStationsProvider.ts). Stations rarely change: run this once
// in a while and commit the result. Usage: npm run build:stations-lu
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const QUERY = `[out:json][timeout:120];
area["ISO3166-1"="LU"][admin_level=2]->.lu;
(
  nwr["amenity"="fuel"](area.lu);
  nwr["highway"="services"](area.lu);
  node["place"~"^(city|town|village|suburb)$"](area.lu);
);
out center tags;`;

const MIRRORS = ['https://overpass-api.de', 'https://overpass.kumi.systems'];
const UA = 'plein-lu-stations-build/1 (github.com/aslafy-z/plein)';
/** A station this close to the middle of a motorway area is on it */
const MOTORWAY_KM = 0.35;
/** Two points this close are the same station: its cars and lorries sides, or
    an old point beside the building */
const SAME_KM = 0.12;
/** Pumps of the airport and of the bus companies */
const FLEET = /luxfuel|\btice\b|cfl bus/i;

async function fetchElements() {
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    const base = MIRRORS[attempt % MIRRORS.length];
    try {
      console.log(`fetching ${base} …`);
      const res = await fetch(`${base}/api/interpreter?data=${encodeURIComponent(QUERY)}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(130_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).elements;
    } catch (err) {
      console.warn(`  failed: ${err.message}`);
      lastErr = err;
      await new Promise((r) => setTimeout(r, 5000 * 2 ** Math.floor(attempt / 2)));
    }
  }
  throw lastErr;
}

const point = (el) => ({ lat: el.lat ?? el.center?.lat, lng: el.lon ?? el.center?.lon });

/** Flat-earth distance: Luxembourg is 80 km long */
function km(a, b) {
  const perLng = 111.2 * Math.cos((49.8 * Math.PI) / 180);
  return Math.hypot((a.lat - b.lat) * 111.2, (a.lng - b.lng) * perLng);
}

const elements = await fetchElements();
const places = elements.filter((el) => el.tags.place && el.tags.name);
const areas = elements.filter((el) => el.tags.highway).map(point);

/** Open to anyone with a car */
function isPublic({ access, hgv, brand, name, operator }) {
  if (['private', 'no', 'customers'].includes(access) || hgv === 'only' || brand === 'AS 24') return false;
  return !FLEET.test(`${name} ${operator}`);
}

/** Drops the second point of a station, and an unbranded one beside a branded one */
function withoutDoubles(rows) {
  const kept = [];
  for (const row of [...rows].sort((a, b) => Number(!!b.brand) - Number(!!a.brand))) {
    const twin = kept.find(
      (k) => km(k, row) <= SAME_KM && (!row.brand || k.brand === row.brand),
    );
    if (!twin) kept.push(row);
    // What only one of the two says still holds
    else for (const key of ['open24h', 'shop', 'air', 'adBlue', 'lpg', 'street', 'postcode']) twin[key] ??= row[key];
  }
  return kept;
}

const rows = elements
  .filter((el) => el.tags.amenity === 'fuel' && isPublic(el.tags))
  .map((el) => {
    const t = el.tags;
    const at = point(el);
    const nearest = places.reduce((a, b) => (km(point(b), at) < km(point(a), at) ? b : a));
    return {
      id: `${el.type[0]}${el.id}`,
      lat: Number(at.lat.toFixed(5)),
      lng: Number(at.lng.toFixed(5)),
      brand: t.brand === 'Independent' ? undefined : t.brand,
      name: t.name,
      street: [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ') || undefined,
      postcode: t['addr:postcode'],
      city: t['addr:city'] ?? nearest.tags.name,
      // The hours tagged are mostly the shop's, while the pumps stay on by
      // card: only « always open » is safe to repeat
      open24h: t.opening_hours === '24/7' || undefined,
      motorway: areas.some((a) => km(a, at) <= MOTORWAY_KM) || undefined,
      shop: (t.shop && t.shop !== 'no') || undefined,
      air: t.compressed_air === 'yes' || undefined,
      adBlue: t['fuel:adblue'] === 'yes' || undefined,
      lpg: t['fuel:lpg'] === 'yes' || undefined,
    };
  });
const stations = withoutDoubles(rows).sort((a, b) => a.id.localeCompare(b.id, 'en'));

if (stations.length < 180) throw new Error(`only ${stations.length} stations`);

const path = join(dirname(fileURLToPath(import.meta.url)), '../public/stations-lu.json');
const head = {
  v: 1,
  generatedAt: new Date().toISOString().slice(0, 10),
  source: '© OpenStreetMap contributors, ODbL (Overpass, amenity=fuel, Luxembourg)',
};
// One station per line, so that a refresh reads as a diff
writeFileSync(
  path,
  `${JSON.stringify(head).slice(0, -1)},"stations":[\n${stations.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`,
);
console.log(
  `${stations.length} stations, ${stations.filter((s) => s.motorway).length} on the motorway → ${path}`,
);
