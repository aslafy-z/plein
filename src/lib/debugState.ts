// Breadcrumbs for state that is otherwise unobservable from outside — written
// by the store as it runs, read by the debug overlay's snapshot. Recording is
// a field write, cheap enough to run unconditionally; nothing here changes
// behavior, and nothing outside the overlay reads it.

/**
 * How the stations on screen were produced. The distinction the overlay
 * exists to make visible: `memory` is the synchronous `loadedArea` fast path
 * (no IO at all — the rule useStations.ts protects for live circle drags),
 * `cache` an async IndexedDB paint, `cache-revalidate` the same paint with a
 * live fetch running behind it, `network` a committed live fetch, `error` a
 * failed one.
 */
export type AreaLoadPath = 'memory' | 'cache' | 'cache-revalidate' | 'network' | 'error';

let lastAreaLoad: { path: AreaLoadPath; at: number } | null = null;

export function reportAreaLoad(path: AreaLoadPath): void {
  lastAreaLoad = { path, at: Date.now() };
}

export function lastAreaLoadDebug(): { path: AreaLoadPath; at: number } | null {
  return lastAreaLoad;
}

// ── Tile layer ──────────────────────────────────────────────────────────────
// The counters live in lib/tiles.ts, which imports Leaflet (and MapLibre) — a module the
// node unit suite (and anything else leaflet-free) must never pull in just to
// type a snapshot. tiles.ts registers its getter here at load; before any map
// existed the neutral reading below is also the truthful one.

export interface TileLayerDebug {
  /** Layer new maps get right now (the session-wide fallback decision) */
  active: 'vector' | 'fallback';
  /** OpenFreeMap failed to answer this session (until a probe sees it back) */
  vectorUnreachable: boolean;
  /** Whether this device can run the vector map — null until a map tried */
  webgl: boolean | null;
  /** Why the last map that fell back to OSM did (lib/tiles.ts FallbackReason,
   *  plus the error message when there was one) — null while none has */
  fallbackReason: string | null;
  tilesLoaded: number;
  tilesErrored: number;
  /** Tiles « Force offline mode » declined to request (lib/tileGate.ts) */
  tilesSkipped: number;
  /** Tile URLs Cache Storage holds, as the gate last read them — null while
   *  the mode is off and there is nothing to gate against */
  tilesCached: number | null;
}

let tileDebugSource: (() => TileLayerDebug) | null = null;

export function registerTileDebugSource(source: () => TileLayerDebug): void {
  tileDebugSource = source;
}

export function tileLayerDebugSnapshot(): TileLayerDebug {
  return (
    tileDebugSource?.() ?? {
      active: 'vector',
      vectorUnreachable: false,
      webgl: null,
      fallbackReason: null,
      tilesLoaded: 0,
      tilesErrored: 0,
      tilesSkipped: 0,
      tilesCached: null,
    }
  );
}
