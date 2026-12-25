// The Content-Security-Policy of the built app, written into `_headers` by the
// build (vite.config.ts). An address the app starts calling has to be added
// here: src/csp.test.ts fails until it is.

/** Every server the app reads from: prices, places, routes, basemap */
export const CONNECT_HOSTS = [
  'https://data.economie.gouv.fr',
  'https://data.geopf.fr',
  'https://router.project-osrm.org',
  'https://valhalla1.openstreetmap.de',
  'https://energia.serviciosmin.gob.es',
  'https://www.cartociudad.es',
  'https://sig.govern.ad',
  'https://precoscombustiveis.dgeg.gov.pt',
  'https://lustat.statec.lu',
  'https://photon.komoot.io',
  'https://tiles.openfreemap.org',
  'https://tile.openstreetmap.org',
];

/** @param scriptHashes `sha256-…` of each inline script of index.html, and
    `styleHashes` of each inline style */
export function contentSecurityPolicy(scriptHashes: string[], styleHashes: string[]): string {
  const from = (directive: string, hashes: string[]) =>
    [`${directive} 'self'`, ...hashes.map((h) => `'${h}'`)].join(' ');
  return [
    "default-src 'none'",
    from('script-src', scriptHashes),
    from('style-src', styleHashes),
    // React writes its styles on the elements, the map pins theirs in their markup
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob: https://tile.openstreetmap.org",
    // data: is what « Force offline mode » answers a declined tile with; the
    // tile hosts are here for the service worker, which fetches the images too
    `connect-src 'self' data: ${CONNECT_HOSTS.join(' ')}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
