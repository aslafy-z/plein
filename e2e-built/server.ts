import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

const DIST = join(import.meta.dirname, '../dist')

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

/**
 * The build served the way the host does (wrangler.jsonc): any path that is not
 * a file answers index.html with a 200, a file a deploy has removed included.
 */
export async function serveBuild() {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('dist/ is missing: npm run build')
  let root = DIST
  // As the host sends it, so that a spec fails on what it would break
  const policy = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(readFileSync(join(DIST, '_headers'), 'utf8'))?.[1]
  if (!policy) throw new Error('dist/_headers has no Content-Security-Policy')
  const temporary: string[] = []
  const state = {
    /** The host does not answer at all */
    down: false,
    /** Paths cut off mid-way, everything else answering */
    cut: null as RegExp | null,
    /** How many more times the page is the one of the version before */
    staleShells: 0,
    /** Added to the page by the host, and refused by the policy */
    foreignScript: '',
    /** Files not there yet: the page answers for them, that many times */
    missing: { path: /^$/, times: 0 },
  }
  let previous = DIST
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (state.down || state.cut?.test(path)) {
      req.socket.destroy()
      return
    }
    const asked = join(root, path)
    const held = state.missing.times > 0 && state.missing.path.test(path)
    if (held) state.missing.times--
    let file = existsSync(asked) && statSync(asked).isFile() && !held ? asked : join(root, 'index.html')
    if (req.headers['sec-fetch-dest'] === 'document' && state.staleShells > 0) {
      state.staleShells--
      file = join(previous, 'index.html')
    }
    res.writeHead(200, {
      'content-security-policy': policy,
      'x-content-type-options': 'nosniff',
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': path.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=0, must-revalidate',
    })
    res.end(
      state.foreignScript && file.endsWith('index.html')
        ? readFileSync(file, 'utf8').replace('</body>', `<script src="${state.foreignScript}"></script></body>`)
        : readFileSync(file),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve))

  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    state,
    /**
     * Deploys a next version: the same app under another version and other file
     * names, the previous ones gone. That is all a deploy changes for the browser, without the
     * thirty seconds of a second build.
     */
    deployNext() {
      const next = mkdtempSync(join(tmpdir(), 'plein-next-'))
      temporary.push(next)
      cpSync(DIST, next, { recursive: true })
      const assets = join(next, 'assets')
      const names = readdirSync(assets)
      const { version } = JSON.parse(readFileSync(join(next, 'version.json'), 'utf8')) as { version: string }
      const renamed = (name: string) => name.replace(/(\.[^.]+)$/, 'next$1')
      for (const dir of [next, assets]) {
        for (const name of readdirSync(dir)) {
          if (!/\.(html|js|json|mjs|css)$/.test(name)) continue
          const file = join(dir, name)
          const text = readFileSync(file, 'utf8')
          const moved = names.reduce((t, n) => t.replaceAll(n, renamed(n)), text)
          writeFileSync(file, moved.replaceAll(version, `${version}-next`))
        }
      }
      for (const name of names) renameSync(join(assets, name), join(assets, renamed(name)))
      previous = root
      root = next
    },
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
      for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
    },
  }
}
