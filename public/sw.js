// Minimal service worker: makes the PWA robustly installable and keeps the
// shell usable offline. Install precaches the shell and the assets it
// references (the page that registered this worker loaded BEFORE the worker
// controlled it, so lazy caching alone would leave a freshly-installed PWA
// with nothing to boot from offline). After that, hashed build assets are
// cache-first (immutable); navigations are network-first with the cached
// shell as fallback, offline or when the network does not answer; basemap tiles are cached lazily (cache-first,
// capped) so panning around an already-seen area doesn't refetch every tile,
// and the vector basemap's style, sprite and glyphs are kept next to them so
// an offline map still has something to draw the tiles with.
//
// Prices are deliberately NOT cached here: the app keeps its own `fetchedAt`
// per fetched area and that has to stay the single source of truth about how
// old the numbers on screen are. An HTTP cache in front of the price APIs
// would make them older without anything knowing.
// v2: v1 stored any `ok` response under the asset's URL, and the host answers
// an unknown path with the app shell and a 200 (wrangler.jsonc,
// `not_found_handling: single-page-application`) — a chunk a deploy had
// removed could go in as index.html and keep answering cache-first. Only
// non-HTML responses are stored now (isHtml); the bump sweeps what the old
// rule let in.
// The name is mirrored in src/lib/swCaches.ts, which nothing here can import.
const ASSET_CACHE = 'plein-assets-v2';
const SHELL_CACHE = 'plein-shell-v1';
// v2: v1 was warmed while the app requested tiles keyless, and CARTO answers
// keyless requests with tiles stamped « API key required » — under the keyless
// cache identity below those would keep answering forever. The bump sweeps
// that generation on activation; the keyed requests refill the cache clean.
// v3: v2 was filled by no-cors requests, whose opaque responses hide their
// status — a 403, a 429 or a 5xx from the CDN went in like a good tile and
// kept answering cache-first. The app now asks for its tiles in CORS mode and
// only `ok` responses are stored (tileFromCacheFirst); the bump sweeps what
// the old rule let in.
// v4: the basemap moved from CARTO raster to VersaTiles vector tiles
// (src/lib/tiles.ts); not one v3 entry is ever asked for again, and the bump
// hands their space back on activation.
// v5: the vector tiles moved from VersaTiles to OpenFreeMap; no v4 vector
// entry is ever asked for again.
// v6: vector tiles are stored without their weekly build (tileKey); no v5
// entry would be found again.
// The name is mirrored in src/lib/swCaches.ts, which nothing here can import.
const TILE_CACHE = 'plein-tiles-v6';
// The vector basemap's style, TileJSON, sprite and glyph ranges (everything
// OpenFreeMap serves outside /planet/<build>/ and /natural_earth/): a few
// dozen stable URLs every map needs before it can draw a single tile.
// Kept apart from the tiles so the tile cap never evicts them, and out of
// « Clear offline data »'s sweep — they are the app's chrome, not user data.
// The name is mirrored in src/lib/swCaches.ts, which nothing here can import.
// v2: VersaTiles' /assets/ gave way to OpenFreeMap's styles.
const BASEMAP_CACHE = 'plein-basemap-v2';
// Build-time data the app enriches its stations with. Separate from the assets
// because it is not content-hashed: it is revalidated, not immutable.
const DATA_CACHE = 'plein-data-v2';

// How long a navigation may leave the user on a blank page while a shell is
// cached. A connection that hangs does not reject: without a limit, a phone
// with signal and no data never opens the app it holds.
const NAVIGATION_TIMEOUT_MS = 3000;

// The hosts src/lib/tiles.ts draws from (OpenFreeMap primary, OSM fallback)
const OPENFREEMAP_HOST = 'tiles.openfreemap.org';
const OSM_TILE_HOST = 'tile.openstreetmap.org';
// A vector tile covers four 256 px raster tiles and is overzoomed past z14,
// so 600 of them ≈ a few cities plus the pyramids around them
const TILE_MAX_ENTRIES = 600;
// Build output is content-hashed: every deploy adds a fresh set of URLs that
// never overwrite the previous one, so without a cap the asset cache would
// keep every build ever visited. Entries go in in deploy order, so evicting
// the head drops the oldest deploy first; a current asset that gets evicted
// is simply refetched once. The ~35 brand logos share this budget — stable
// URLs, so they survive deploys, but they have to fit next to a few builds'
// worth of chunks for an offline list to keep its avatars.
const ASSET_MAX_ENTRIES = 160;

// A real tile URL carries no query at all; one that does marks a request
// that must NOT be answered from this cache — src/lib/tiles.ts probes the
// server's reachability with `?probe=<ts>`, and a cached tile would say
// nothing about the network.
// OpenFreeMap's tiles: the vector planet (`/planet/<build>/{z}/{x}/{y}.pbf`)
// and the low-zoom relief rasters (`/natural_earth/…`).
const isOpenFreeMapTile = (path) => path.startsWith('/planet/') || path.startsWith('/natural_earth/');

const isTileRequest = (url) =>
  url.search === '' &&
  ((url.hostname === OPENFREEMAP_HOST && isOpenFreeMapTile(url.pathname)) ||
    url.hostname === OSM_TILE_HOST);

// Everything else OpenFreeMap serves: the styles, the TileJSON (`/planet`,
// which names the current build), the sprites and the fonts.
const isBasemapAsset = (url) =>
  url.search === '' && url.hostname === OPENFREEMAP_HOST && !isOpenFreeMapTile(url.pathname);

// The host's single-page-application fallback answers ANY unknown path with
// index.html and a 200, so `ok` alone does not say the response is the thing
// that was asked for: nothing under the cache-first prefixes is HTML, and the
// shell is nothing else.
const isHtml = (res) => (res.headers.get('content-type') ?? '').includes('text/html');

// That shell comes under the headers of the file it stands in for, to be kept
// for a year: asked again past the browser's cache, the file may be there.
async function fetchFile(req) {
  const res = await fetch(req);
  return res.ok && isHtml(res) ? fetch(req, { cache: 'reload' }) : res;
}

// cache.keys() preserves insertion order → dropping the head is FIFO eviction
async function trimCache(cache, max) {
  const keys = await cache.keys();
  const excess = keys.length - max;
  if (excess > 0) await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

// Where a tile is stored: a vector tile's address without its build, the weekly
// run `/planet/<build>/…` names. Mirrored by `tileCacheKey` (src/lib/swCaches.ts).
const PLANET_TILE = /\/planet\/[^/]+(\/\d+\/\d+\/\d+\.pbf)$/;
const tileKey = (url) => url.replace(PLANET_TILE, '/planet$1');

// How long an older build's tile waits for the current one
const TILE_TIMEOUT_MS = 3000;

async function tileFromCacheFirst(event, req) {
  const key = tileKey(req.url);
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(key);
  // Asked for without a build, the tile held is the one wanted
  if (hit && (key === req.url || hit.url === req.url)) {
    // Refresh the entry's recency: cache.keys() is insertion-ordered, so
    // delete+put moves a hit to the tail and the cap below evicts the least
    // recently USED tile instead of the first ever seen — without this,
    // panning a new region evicts the home pyramid the session uses most.
    const copy = hit.clone();
    event.waitUntil(cache.delete(key).then(() => cache.put(key, copy)));
    return hit;
  }
  const network = fetch(req).then((res) => {
    // Only a readable success is stored. The app requests its tiles in CORS
    // mode (MapLibre's fetches, crossOrigin on the fallback layer — see
    // src/lib/tiles.ts) precisely so
    // the status is visible here: an opaque response (status 0) could be a
    // 403/429/5xx as easily as a tile, and a cached error would answer
    // cache-first from then on — each hit refreshing its recency, so it would
    // also be the last entry evicted. An opaque response is passed through,
    // never cached.
    if (res.ok) {
      const copy = res.clone();
      event.waitUntil(
        cache
          .delete(key)
          .then(() => cache.put(key, copy))
          .then(() => trimCache(cache, TILE_MAX_ENTRIES)),
      );
    }
    return res;
  });
  if (!hit) return network;
  // Another build's tile: the current one if it comes, else this one. A week
  // of map edits does not show; a blank square does.
  event.waitUntil(network.catch(() => {}));
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, TILE_TIMEOUT_MS);
  });
  const res = await Promise.race([network, timeout]).catch(() => null);
  clearTimeout(timer);
  return res?.ok ? res : hit;
}

// The basemap's style, sprite and glyphs: served from the cache at once and
// refreshed behind the page, like the brand index below — they change when
// OpenFreeMap ships a new style or a new weekly planet build, never between
// two loads, and an offline map without them draws nothing at all. A sprite,
// a glyph range or a TileJSON naming a newer build is picked up on the next
// visit, so an offline map keeps drawing the build its tiles were cached
// from until a load online moves it on.
async function basemapAssetFromCache(event, req) {
  const cache = await caches.open(BASEMAP_CACHE);
  const hit = await cache.match(req.url);
  const fromNetwork = fetch(req).then(async (res) => {
    // A full phone refuses the copy; the page still gets the answer
    if (res.ok) await cache.put(req.url, res.clone()).catch(() => {});
    return res;
  });
  if (!hit) return fromNetwork;
  event.waitUntil(fromNetwork.catch(() => {}));
  return hit;
}

// The brand index is a ~125 kB build-time snapshot that changes between
// deploys but never between two loads: serve the cached copy at once and
// refresh it behind the page. Without it an offline reload loses every
// enseigne name, and the list falls back to bare initials.
async function staticDataFromCache(event, req) {
  const cache = await caches.open(DATA_CACHE);
  const hit = await cache.match(req);
  const fromNetwork = fetch(req).then(async (res) => {
    // A full phone refuses the copy; the page still gets the answer
    if (res.ok) await cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  if (!hit) return fromNetwork;
  // The page already has its answer; the refresh must still be tracked, or the
  // worker can be killed before the new copy lands.
  event.waitUntil(fromNetwork.catch(() => {}));
  return hit;
}

// Everything the built index.html references under the cache-first prefixes:
// the entry chunks, the stylesheet, the preloaded fonts and the app icons.
const SHELL_ASSET_RE = /(?:src|href)="(\/(?:assets|icons|fonts)\/[^"]+)"/g;
const shellAssets = (html) => [...new Set([...html.matchAll(SHELL_ASSET_RE)].map((m) => m[1]))];

// The one way a shell gets in: the files it names first, the HTML last. An
// HTML alone boots on a blank page, so an update cut half-way leaves the
// previous shell, which is whole. Rejects when a file is missing.
async function storeShell(res) {
  const html = await res.clone().text();
  const assets = await caches.open(ASSET_CACHE);
  await Promise.all(
    shellAssets(html).map(async (url) => {
      if (await assets.match(url)) return;
      const asset = await fetchFile(url);
      if (!asset.ok) throw new Error('shell asset HTTP ' + asset.status + ' ' + url);
      if (isHtml(asset)) throw new Error('shell asset got HTML ' + url);
      await assets.put(url, asset);
    }),
  );
  const shell = await caches.open(SHELL_CACHE);
  await shell.put('/', res);
}

// Drops the oldest assets past the cap, except what the stored shell names:
// a version kept for months sits at the head of the queue, behind every logo
// seen since.
async function trimAssets(cache) {
  const keys = await cache.keys();
  const excess = keys.length - ASSET_MAX_ENTRIES;
  if (excess <= 0) return;
  const shell = await (await caches.open(SHELL_CACHE)).match('/');
  const kept = new Set(shell ? shellAssets(await shell.text()) : []);
  const old = keys.filter((k) => !kept.has(new URL(k.url).pathname));
  await Promise.all(old.slice(0, excess).map((k) => cache.delete(k)));
}

// Network-first, with the cached shell when the network is down or says
// nothing in time. A late answer still becomes the shell of the next launch,
// or a network that is always slow would hold the app on one version.
async function navigate(event, req) {
  const network = fetch(req).then((res) => {
    // fetch() only rejects on a network failure: a 500 from the edge or a
    // maintenance page resolves like any other response. Caching one would
    // overwrite the good shell and make the error page *the* offline
    // experience until the next successful navigation.
    // Nor is every successful navigation the app: /version.json or
    // /manifest.webmanifest opened in a tab is a navigation too, and
    // would become what every route boots from offline.
    if (res.ok && isHtml(res)) {
      const copy = res.clone();
      // Not floating: the worker may be killed as soon as the response is
      // returned, and the write has to survive that. A shell whose files do
      // not all arrive is not kept: the previous one stays.
      event.waitUntil(storeShell(copy).catch(() => {}));
    }
    return res;
  });
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, NAVIGATION_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
    const shell = await caches.match('/');
    if (!shell) return await network;
    event.waitUntil(network.catch(() => {}));
    return shell;
  } catch {
    return (await caches.match('/')) ?? Response.error();
  } finally {
    clearTimeout(timer);
  }
}

// The first navigation ever happens before this worker controls the page, so
// without an install-time precache a PWA installed after a single visit opens
// on Response.error() the first time it launches offline. A rejected precache
// rejects the install: the browser drops this worker and the next (online)
// registration retries, which beats installing a worker that would serve a
// half-cached shell.
async function precacheShell() {
  // no-cache: revalidate — precaching a stale HTML would pin a shell whose
  // asset URLs a deploy has already replaced.
  const res = await fetch('/', { cache: 'no-cache' });
  if (!res.ok) throw new Error('shell precache HTTP ' + res.status);
  await storeShell(res);

  // The brand index is not needed to boot — best effort, never fails install.
  await (async () => {
    const data = await caches.open(DATA_CACHE);
    const brands = await fetch('/brands-fr.json');
    if (brands.ok) await data.put('/brands-fr.json', brands);
  })().catch(() => {});
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [ASSET_CACHE, SHELL_CACHE, TILE_CACHE, DATA_CACHE, BASEMAP_CACHE];
      for (const key of await caches.keys()) {
        if (!keep.includes(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Basemap tiles: lazy cache-first, so a slight map move (or coming back to
  // an area) reuses tiles instead of hitting the CDN again.
  if (isTileRequest(url)) {
    event.respondWith(tileFromCacheFirst(event, req));
    return;
  }
  if (isBasemapAsset(url)) {
    event.respondWith(basemapAssetFromCache(event, req));
    return;
  }

  if (url.origin !== self.location.origin) return; // other APIs: straight to network

  if (['/brands-fr.json', '/stations-lu.json', '/hours-pt.json'].includes(url.pathname)) {
    event.respondWith(staticDataFromCache(event, req));
    return;
  }

  // Immutable build output + icons + self-hosted fonts: cache-first. Brand
  // logos join them: they are as static as the app icons, and without them a
  // station list read offline shows initials where it showed a logo.
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/brand-icons/') ||
    url.pathname.startsWith('/fonts/')
  ) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetchFile(req);
        // The shell standing in for a file a deploy removed: not the asset, so
        // neither cached under its URL nor handed over as if it were — the
        // page gets the 404 the host did not send.
        if (res.ok && isHtml(res)) return new Response(null, { status: 404, statusText: 'Not Found' });
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(cache.put(req, copy).then(() => trimAssets(cache)));
        }
        return res;
      }),
    );
    return;
  }

  if (req.mode === 'navigate') event.respondWith(navigate(event, req));
});
