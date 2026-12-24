// The service worker's cache names and caps, mirrored from public/sw.js.
//
// Nothing can import that file (it is a plain script served out of public/,
// with its own global scope), so this module is the app's ONE copy of those
// names: the basemap's offline gate reads the tile cache to know what may
// still be requested, and the debug readouts count entries against the caps
// (« 597/600 » is one pan away from eviction). A name that drifts from sw.js
// silently reads an empty cache, so they are declared once here rather than
// spelled out at each reader.
export const SW_ASSET_CACHE = 'plein-assets-v2';
export const SW_SHELL_CACHE = 'plein-shell-v1';
export const SW_TILE_CACHE = 'plein-tiles-v6';
export const SW_DATA_CACHE = 'plein-data-v2';
/** The vector basemap's style, sprite and glyphs — app chrome, not user data */
export const SW_BASEMAP_CACHE = 'plein-basemap-v2';

/** `/planet/<build>/{z}/{x}/{y}.pbf`, the build being the weekly planet run */
const PLANET_TILE = /\/planet\/[^/]+(\/\d+\/\d+\/\d+\.pbf)$/;

/**
 * The address a tile is stored under: a vector tile's without its build, so
 * that last week's map still draws offline. Asked for as such, a tile comes
 * from the cache alone. Mirrors `tileKey` in sw.js.
 */
export function tileCacheKey(url: string): string {
  return url.replace(PLANET_TILE, '/planet$1');
}

/**
 * Every tile cache generation, current and abandoned. An abandoned one lives
 * until the next service worker activates (its keep-list drops it), so the
 * readers that answer « what is this app storing » — and the sweep behind
 * « Clear offline data » — go by prefix rather than by the current name.
 */
export const SW_TILE_CACHE_PREFIX = 'plein-tiles-';

/** Entry cap sw.js trims each cache to — null where it keeps everything */
export const SW_CACHE_CAPS: Record<string, number | null> = {
  [SW_ASSET_CACHE]: 160,
  [SW_SHELL_CACHE]: null,
  [SW_TILE_CACHE]: 600,
  [SW_DATA_CACHE]: null,
  [SW_BASEMAP_CACHE]: null,
};
