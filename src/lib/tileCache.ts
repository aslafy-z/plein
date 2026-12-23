// The page's window on the service worker's basemap tile cache (`TILE_CACHE`
// in public/sw.js, mirrored by lib/swCaches.ts). Leaflet-free, so the
// snapshot code, the prefetcher and the Settings « Offline data » section can all
// import it. Three readers, three shapes — plus the one writer:
//
// – `cachedTileUrls` is what the pyramid prefetcher plans against: knowing
//   which URLs are already held turns a blind burst of fetches into the few
//   the cache is actually missing.
// – `readCachedTiles` parses the keys back into tile coordinates + source, so
//   the overlay can count them per zoom and the map's debug layer can draw
//   every cached tile's footprint — off-screen tiles and other zooms
//   included, which is what makes the pyramid visible instead of deduced.
//   That view is debug chrome: English-only, never in the catalogs (see
//   CLAUDE.md, Language).
// – `tileCacheStats` is the Settings « Offline data » counter's share of the tiles:
//   how many are held, and roughly what they weigh — roughly, because the
//   size is entries × a per-tile average rather than a sum of measured
//   blobs: weighing them would mean reading every cached body (up to the
//   worker's cap) each time the section opens.
// – `clearTileCache` is « Clear offline data »'s sweep of the same: every
//   `plein-tiles-*` generation goes, the current one and any an older worker
//   left behind. The worker recreates its cache on the next tile it serves.
import type { TileCoords } from './tilePyramid';
import { SW_TILE_CACHE, SW_TILE_CACHE_PREFIX } from './swCaches';

/** Which basemap source a cached tile belongs to: the OpenFreeMap vector
    planet (the same in both themes, whatever its weekly build), or the
    raster fallback. The dev proxy path counts as the fallback it stands in
    for. */
export type TileStyle = 'vector' | 'fallback';

export type CachedTile = TileCoords & { style: TileStyle };

const OPENFREEMAP_HOST = 'tiles.openfreemap.org';
/** `/planet/{z}/{x}/{y}.pbf` — the worker leaves the weekly build out (tileCacheKey) */
const VECTOR_PATH = /^\/planet\/(?:[^/]+\/)?(\d+)\/(\d+)\/(\d+)\.pbf$/;
const ZXY_PATH = /^\/(\d+)\/(\d+)\/(\d+)\.png$/;

/**
 * The Leaflet zoom a cached tile is drawn at natively. A vector tile is 512 px
 * and the MapLibre map behind Leaflet runs one level below it, so its tiles
 * paint at `z + 1` (lib/tilePyramid.ts, vectorTileZoom); a raster tile at `z`.
 * What the debug grid compares against the map's zoom.
 */
export function tileMapZoom(tile: CachedTile): number {
  return tile.style === 'fallback' ? tile.z : tile.z + 1;
}

/**
 * Parse one cached URL back into a tile; null for anything that is not a
 * basemap tile (foreign entries, or a `?probe=` URL — those must never be
 * cached, and a parser that accepted one would hide that bug).
 */
export function parseTileUrl(raw: string): CachedTile | null {
  let url: URL;
  try {
    url = new URL(raw, 'http://relative.invalid');
  } catch {
    return null;
  }
  if (url.search !== '') return null;
  const host = url.hostname;
  if (host === OPENFREEMAP_HOST) {
    const m = VECTOR_PATH.exec(url.pathname);
    if (!m) return null;
    return { style: 'vector', z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
  }
  const path =
    host === 'tile.openstreetmap.org'
      ? url.pathname
      : url.pathname.startsWith('/tiles/')
        ? url.pathname.slice('/tiles'.length)
        : null;
  if (path == null) return null;
  const m = ZXY_PATH.exec(path);
  if (!m) return null;
  return { style: 'fallback', z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
}

/**
 * The raw URLs the tile cache holds. Enumerating keys is async IO — callers
 * read on demand (once per prefetch run, once per snapshot), never on a
 * timer. Missing Cache Storage (node, insecure context, a browser refusing
 * it) reads as an empty cache, which degrades to the previous behaviour:
 * every candidate looks missing and is fetched.
 */
export async function cachedTileUrls(): Promise<Set<string>> {
  if (typeof caches === 'undefined') return new Set();
  try {
    const keys = await (await caches.open(SW_TILE_CACHE)).keys();
    return new Set(keys.map((req) => req.url));
  } catch {
    return new Set();
  }
}

/** Every parsed tile currently in the SW cache — the debug views' shape. */
export async function readCachedTiles(): Promise<CachedTile[]> {
  const urls = await cachedTileUrls();
  return [...urls].map(parseTileUrl).filter((t): t is CachedTile => t != null);
}

// What one cached tile is counted as. The entries are CORS responses, so
// their bodies could be read — but summing hundreds of blobs for a counter
// is not worth the IO; an OpenFreeMap vector tile runs ~20–100 kB (the low
// zooms are the heavy ones), an OSM 256px PNG ~10–30 kB, so the counter
// charges a flat average and the UI presents the result as approximate.
// (`navigator.storage.estimate()` is no alternative: it covers the whole
// origin, and Chromium pads any opaque response a previous tile cache
// generation still holds by ~7 MB — the debug details show that figure, with
// the caveat spelled out next to it.)
export const TILE_BYTES_ESTIMATE = 40_000;

export interface TileCacheStats {
  tiles: number;
  /** Estimated — entries × TILE_BYTES_ESTIMATE, never measured */
  bytes: number;
}

/**
 * How much of the offline data is basemap tiles, across every `plein-tiles-*`
 * generation. Missing or refusing Cache Storage reads as an empty cache, like
 * the readers above.
 */
export async function tileCacheStats(): Promise<TileCacheStats> {
  if (typeof caches === 'undefined') return { tiles: 0, bytes: 0 };
  try {
    const names = (await caches.keys()).filter((n) => n.startsWith(SW_TILE_CACHE_PREFIX));
    let tiles = 0;
    for (const name of names) {
      tiles += (await (await caches.open(name)).keys()).length;
    }
    return { tiles, bytes: tiles * TILE_BYTES_ESTIMATE };
  } catch {
    return { tiles: 0, bytes: 0 };
  }
}

/**
 * Drops every tile cache generation — « Clear offline data »'s share of the
 * service worker's storage. Best effort: a refusal leaves the tiles where
 * they were, and the worker rebuilds the cache lazily either way.
 */
export async function clearTileCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const names = (await caches.keys()).filter((n) => n.startsWith(SW_TILE_CACHE_PREFIX));
    await Promise.all(names.map((name) => caches.delete(name)));
  } catch {
    /* best effort — see above */
  }
}

export interface TileCacheDebug {
  entries: number;
  /** `z5: 4 · z6: 8 …`, ascending — the pyramid's shape in numbers */
  byZoom: Record<string, number>;
  byStyle: Record<TileStyle, number>;
}

export function summarizeCachedTiles(tiles: CachedTile[]): TileCacheDebug {
  const zoomCounts = new Map<number, number>();
  const byStyle: Record<TileStyle, number> = { vector: 0, fallback: 0 };
  for (const t of tiles) {
    zoomCounts.set(t.z, (zoomCounts.get(t.z) ?? 0) + 1);
    byStyle[t.style] += 1;
  }
  const byZoom: Record<string, number> = {};
  for (const z of [...zoomCounts.keys()].sort((a, b) => a - b)) {
    byZoom[`z${z}`] = zoomCounts.get(z)!;
  }
  return { entries: tiles.length, byZoom, byStyle };
}
