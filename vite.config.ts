import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { cloudflare } from "@cloudflare/vite-plugin";
import { paraglideVitePlugin } from '@inlang/paraglide-js'

import { contentSecurityPolicy } from './csp.ts'


// ── Build version ─────────────────────────────────────────────────────────────
// Stamped into the bundle (`__APP_VERSION__`) and into `/version.json`, which the
// running app polls to notice it is outdated (see src/lib/appUpdate.ts). A dirty
// tree gets a timestamp too: two deploys from uncommitted work must not collide
// on the same commit hash, or the second one would look like no change at all.
function buildVersion(): string {
  const git = (args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    const sha = git(['rev-parse', '--short', 'HEAD'])
    return git(['status', '--porcelain']) ? `${sha}+${Date.now().toString(36)}` : sha
  } catch {
    return Date.now().toString(36)
  }
}

// Repository home, stamped into the bundle (`__REPO_URL__`) for the Settings
// contact links. package.json's `repository` is the single source of truth —
// the npm form (`git+…/plein.git`) is normalized to a browsable URL here.
function repoUrl(): string {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
    repository?: { url?: string }
  }
  return (pkg.repository?.url ?? '').replace(/^git\+/, '').replace(/\.git$/, '')
}

function versionStamp(version: string): Plugin {
  return {
    name: 'plein-version-stamp',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version }),
      })
    },
  }
}

// ── Content-Security-Policy ───────────────────────────────────────────────────
// Written once the files are out: the policy carries the hashes of the inline
// scripts and style as index.html ships them.
function securityPolicy(): Plugin {
  return {
    name: 'plein-security-policy',
    apply: 'build',
    writeBundle({ dir }) {
      if (!dir) return
      const html = readFileSync(join(dir, 'index.html'), 'utf8')
      const hashes = (inline: RegExp) =>
        [...html.matchAll(inline)].map((m) => `sha256-${createHash('sha256').update(m[1]).digest('base64')}`)
      const policy = contentSecurityPolicy(
        hashes(/<script>([\s\S]*?)<\/script>/g),
        hashes(/<style>([\s\S]*?)<\/style>/g),
      )
      const file = join(dir, '_headers')
      const headers = readFileSync(file, 'utf8')
      const written = headers.replace(
        '  # @csp\n',
        () => `  Content-Security-Policy: ${policy}\n`,
      )
      if (written === headers) this.error('public/_headers has no « # @csp » line')
      writeFileSync(file, written)
    },
  }
}

// ── Loading mark ──────────────────────────────────────────────────────────────
// A stylesheet in <head> holds back the whole page until it is there. After the
// loading mark (#boot), it only holds back what follows, and the app's script
// still waits for it.
function stylesheetAfterMark(): Plugin {
  return {
    name: 'plein-stylesheet-after-mark',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const links: string[] = []
        const rest = html.replace(/\s*<link rel="stylesheet"[^>]*>/g, (link) => {
          links.push(link)
          return ''
        })
        const moved = rest.replace(/\s*<noscript/, (next) => links.join('') + next)
        if (!links.length || moved === rest) throw new Error('index.html: no stylesheet to move, or no <noscript> to put it before')
        return moved
      },
    },
  }
}

// ── Dev/preview tile proxy ────────────────────────────────────────────────────
// Sandboxed / firewalled environments often let the dev server reach the
// internet (via HTTPS_PROXY) while the browser itself cannot. The app first
// draws the OpenFreeMap vector map directly; when that fails it falls back to
// `/tiles/{z}/{x}/{y}.png`, which this middleware serves from OpenStreetMap
// with the identifying User-Agent its tile policy asks for.
const OSM = 'https://tile.openstreetmap.org'
const UA = 'plein-dev-tile-proxy/1 (local development)'
const CACHE_MAX = 600
const tileCache = new Map<string, Buffer>()

function fetchTile(url: string): Promise<Buffer> {
  // curl honors HTTPS_PROXY; Node fetch does not — use curl when a proxy is set
  if (process.env.HTTPS_PROXY || process.env.https_proxy) {
    return new Promise((resolve, reject) => {
      execFile(
        'curl',
        ['-sS', '--fail', '--max-time', '15', '-A', UA, url],
        { encoding: 'buffer', maxBuffer: 8e6 },
        (err, stdout) => (err ? reject(err) : resolve(stdout)),
      )
    })
  }
  return fetch(url, { headers: { 'User-Agent': UA } }).then(async (res) => {
    if (!res.ok) throw new Error(`tile HTTP ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
  })
}

type TileHandler = (req: IncomingMessage, res: ServerResponse) => void

/** Serves `/tiles/{z}/{x}/{y}.png` from OpenStreetMap, memoized */
function tileHandler(): TileHandler {
  return (req, res) => {
    const m = (req.url ?? '').match(/^\/(\d{1,2})\/(\d+)\/(\d+)\.png$/)
    if (!m) {
      res.statusCode = 404
      res.end()
      return
    }
    const key = `${m[1]}/${m[2]}/${m[3]}`
    const cached = tileCache.get(key)
    const send = (buf: Buffer) => {
      res.setHeader('Content-Type', 'image/png')
      res.setHeader('Cache-Control', 'public, max-age=86400')
      res.end(buf)
    }
    if (cached) {
      send(cached)
      return
    }
    fetchTile(`${OSM}/${key}.png`)
      .then((buf) => {
        if (tileCache.size >= CACHE_MAX) {
          const first = tileCache.keys().next().value
          if (first) tileCache.delete(first)
        }
        tileCache.set(key, buf)
        send(buf)
      })
      .catch(() => {
        res.statusCode = 502
        res.end()
      })
  }
}

// ── Dev/preview API proxy ─────────────────────────────────────────────────────
// Same story for the data sources: in dev the app calls /proxy/<name>/… and the
// dev server forwards to the real endpoint (through HTTPS_PROXY when set), so
// the app shows live data even when the browser has no direct internet access.
const API_UPSTREAMS: Record<string, string> = {
  fr: 'https://data.economie.gouv.fr',
  geopf: 'https://data.geopf.fr',
  osrm: 'https://router.project-osrm.org',
  valhalla: 'https://valhalla1.openstreetmap.de',
  es: 'https://energia.serviciosmin.gob.es',
  cartociudad: 'https://www.cartociudad.es',
  ad: 'https://sig.govern.ad',
  pt: 'https://precoscombustiveis.dgeg.gov.pt',
  lu: 'https://lustat.statec.lu',
  photon: 'https://photon.komoot.io',
}

function fetchJson(url: string): Promise<{ status: number; body: string }> {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) {
    return new Promise((resolve, reject) => {
      execFile(
        'curl',
        // --compressed: some egress proxies gzip the response even without
        // Accept-Encoding — let curl negotiate and decode it
        [
          '-sS',
          '--compressed',
          // An egress proxy can front a host through several exits and one of
          // them may never complete the TLS handshake: give up on a connection
          // quickly and take another rather than spend the whole budget on it
          '--connect-timeout', '2',
          '--retry', '4',
          '--retry-all-errors',
          '--retry-delay', '0',
          '--max-time', '25',
          '-A', UA,
          '-w', '\n__STATUS__%{http_code}',
          url,
        ],
        { maxBuffer: 64e6 },
        (err, stdout) => {
          if (err) return reject(err)
          const idx = stdout.lastIndexOf('\n__STATUS__')
          resolve({ status: parseInt(stdout.slice(idx + 11), 10), body: stdout.slice(0, idx) })
        },
      )
    })
  }
  // Node asks for any language (`*`), which lustat.statec.lu answers with a 500.
  // French, like most readers: the same service has a format of its own for it.
  return fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'fr' } }).then(async (res) => ({
    status: res.status,
    body: await res.text(),
  }))
}

function apiHandler(req: IncomingMessage, res: ServerResponse): void {
  const m = (req.url ?? '').match(/^\/(fr|geopf|osrm|valhalla|es|cartociudad|ad|pt|lu|photon)(\/.*)$/)
  if (!m) {
    res.statusCode = 404
    res.end()
    return
  }
  fetchJson(`${API_UPSTREAMS[m[1]]}${m[2]}`)
    .then(({ status, body }) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(body)
    })
    .catch(() => {
      res.statusCode = 502
      res.end()
    })
}

function devProxies(): Plugin {
  const mount = (middlewares: { use(path: string, fn: TileHandler): void }) => {
    middlewares.use('/tiles', tileHandler())
    middlewares.use('/proxy', apiHandler)
  }
  return {
    name: 'plein-dev-proxies',
    configureServer(server) {
      mount(server.middlewares)
    },
    configurePreviewServer(server) {
      mount(server.middlewares)
    },
  }
}

// https://vite.dev/config/
const APP_VERSION = buildVersion()

// ── i18n ──────────────────────────────────────────────────────────────────────
// Paraglide is a devDependency: it compiles messages/{locale}.json into plain
// tree-shakable functions under src/paraglide (gitignored, regenerated here on
// dev and build). `npm run typecheck` and `npm test` don't go through this
// config, so they run the same compile from their `pre*` scripts.
//
// The strategy list is evaluated in order: an explicit choice in Settings
// wins, then the browser's language, then French. `url` is deliberately absent
// — screens are store state here, not routes, so there is nothing in the URL
// to carry a locale.
const paraglide = () =>
  paraglideVitePlugin({
    project: './project.inlang',
    outdir: './src/paraglide',
    emitTsDeclarations: true,
    strategy: ['custom-appSettings', 'preferredLanguage', 'baseLocale'],
  })

export default defineConfig(() => ({
  plugins: [
    paraglide(),
    react(),
    devProxies(),
    versionStamp(APP_VERSION),
    stylesheetAfterMark(),
    securityPolicy(),
    cloudflare(),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __REPO_URL__: JSON.stringify(repoUrl()),
  },
  server: {
    host: true,
    port: 5173,
  },
}))