import type { Page } from '@playwright/test'
import { test as base, expect, phoneOnly } from '../e2e/fixtures'
import { serveBuild } from './server'

// The rest of the suite drives the dev server, which has no service worker and
// no hashed files. These specs open the built app, and pin what only it can
// break: launching, launching again without a network, and changing version.

const test = base.extend<{ host: Awaited<ReturnType<typeof serveBuild>> }>({
  host: async ({}, use) => {
    const host = await serveBuild()
    await use(host)
    await host.close()
  },
})

const card = (page: Page) => page.getByText(/^The (cheapest|best choice)/).first()

/** The entry script of the page on screen, i.e. the version that is running */
const running = (page: Page) =>
  page.evaluate(() => document.querySelector('script[src^="/assets/"]')?.getAttribute('src'))

/** The entry script the next launch without a network would start from */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const shell = await caches.match('/')
    return (await shell?.text())?.match(/src="(\/assets\/[^"]+)"/)?.[1]
  })

/** Opens the app and waits until it could open again without a network */
async function install(page: Page, url: string) {
  await page.goto(url)
  await expect(card(page)).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready)
  const version = await running(page)
  await expect.poll(() => stored(page)).toBe(version)
  return version
}

/** The map files are only asked for where WebGL answers, which a headless
    browser may not have */
async function claimWebGl(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      return String(args[0]).startsWith('webgl') ? { getExtension: () => null } : getContext.apply(this, args as never)
    } as never
  })
}

test('opens, then opens again without a network', async ({ page, context, host }) => {
  await install(page, host.url)

  host.state.down = true
  await context.setOffline(true)
  await page.reload()
  await expect(card(page)).toBeVisible()

  // Any address of the app opens too, not only the one that was stored
  await page.goto(`${host.url}/settings`)
  await expect(page.getByText('Settings').first()).toBeVisible()
})

test('keeps every file of a first visit, the map included', async ({ page, host }) => {
  await claimWebGl(page)
  await install(page, host.url)

  const files = () =>
    page.evaluate(async () => {
      const cache = await caches.open('plein-assets-v2')
      const kept = new Set((await cache.keys()).map((r) => r.url))
      const loaded = performance.getEntriesByType('resource').filter((e) => e.name.startsWith(`${location.origin}/assets/`))
      return { map: [...kept].some((u) => /maplibre-gl-[^/]*\.js$/.test(u)), missing: loaded.map((e) => e.name).filter((u) => !kept.has(u)) }
    })
  await expect.poll(files).toEqual({ map: true, missing: [] })
})

test.describe('security policy', () => {
  // The one script the test plants on purpose
  test.use({ expectedErrors: /inline script/ })

  test('the security policy blocks nothing the app does', async ({ page, host }) => {
    await claimWebGl(page)
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        const seen = JSON.parse(sessionStorage.getItem('blocked') ?? '[]') as string[]
        sessionStorage.setItem('blocked', JSON.stringify([...seen, `${e.effectiveDirective} ${e.blockedURI}`]))
      })
    })
    const blocked = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('blocked') ?? '[]') as string[])

    await install(page, host.url)
    for (const path of ['/route', '/settings', '/favorites', '/']) {
      await page.goto(host.url + path)
      await page.waitForLoadState('networkidle')
    }
    await expect(card(page)).toBeVisible()
    expect(await blocked()).toEqual([])

    // The policy is there: a script it does not know does not run
    await page.evaluate(() => {
      const script = document.createElement('script')
      script.textContent = 'window.injected = true'
      document.body.append(script)
    })
    expect(await page.evaluate(() => 'injected' in window)).toBe(false)
    await expect.poll(blocked).toEqual(['script-src-elem inline'])
  })
})

test('moves to a new version, and keeps it without a network', async ({ page, host }) => {
  const before = await install(page, host.url)

  host.deployNext()
  await page.reload()
  await expect(card(page)).toBeVisible()
  const after = await running(page)
  expect(after).not.toBe(before)
  await expect.poll(() => stored(page)).toBe(after)

  host.state.down = true
  await page.reload()
  await expect(card(page)).toBeVisible()
  expect(await running(page)).toBe(after)
})

test('an update cut half-way leaves the previous version', async ({ page, host }) => {
  const before = await install(page, host.url)

  host.deployNext()
  host.state.cut = /^\/assets\//
  await page.reload()
  await expect.poll(() => running(page)).not.toBe(before)

  host.state.down = true
  await page.reload()
  await expect(card(page)).toBeVisible()
  expect(await running(page)).toBe(before)
})

test.describe('opened in the seconds of a deploy', () => {
  // What the browser says of a page answered in place of a file, and of the
  // script Cloudflare adds to the live page
  test.use({ expectedErrors: /module script|Refused to apply style|cloudflareinsights/ })

  const SCRIPT = /^\/assets\/index-[^/]*\.js$/
  const STYLE = /^\/assets\/index-[^/]*\.css$/
  /** How many times the page is opened, from now on */
  const openings = (page: Page) => {
    const seen = { count: 0 }
    page.on('request', (r) => {
      if (r.isNavigationRequest()) seen.count++
    })
    return seen
  }
  const remembered = (page: Page) => page.evaluate(() => sessionStorage.getItem('plein.reloaded'))
  const styled = (page: Page) =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--c-bg') !== '')

  test('the page of the version before, whose files are gone', async ({ page, host }) => {
    host.deployNext()
    host.state.staleShells = 1
    host.state.foreignScript = 'https://static.cloudflareinsights.com/beacon.min.js'
    const seen = openings(page)
    await page.goto(host.url)
    await expect(card(page)).toBeVisible()
    expect(seen.count).toBe(2)
    // The refused script is no file of ours: the next deploy is free to reload
    await expect.poll(() => remembered(page)).toBeNull()
  })

  for (const [name, path] of [['script', SCRIPT], ['stylesheet', STYLE]] as const) {
    test(`the new page, whose ${name} comes a moment later`, async ({ page, host }) => {
      host.state.missing = { path, times: 1 }
      const seen = openings(page)
      await page.goto(host.url)
      await expect.poll(() => seen.count).toBe(2)
      await expect(card(page)).toBeVisible()
      expect(await styled(page)).toBe(true)
      await expect.poll(() => remembered(page)).toBeNull()
    })

    test(`a ${name} that never comes: one reload, not a loop`, async ({ page, host }) => {
      host.state.missing = { path, times: Infinity }
      const seen = openings(page)
      await page.goto(host.url)
      await expect.poll(() => seen.count).toBe(2)
      await page.waitForTimeout(3000)
      expect(seen.count).toBe(2)
    })
  }

  test('a host that does not answer: no reload', async ({ page, host }) => {
    host.state.cut = SCRIPT
    const seen = openings(page)
    await page.goto(host.url)
    await page.waitForTimeout(3000)
    expect(seen.count).toBe(1)
  })

  test('the service worker asks again for a file answered by the page', async ({ page, host }) => {
    await install(page, host.url)
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
    const script = (await running(page))!
    const ask = (query: string) =>
      page.evaluate(async (url) => {
        const res = await fetch(url)
        return `${res.status} ${res.headers.get('content-type')}`
      }, script + query)

    host.state.missing = { path: SCRIPT, times: 1 }
    expect(await ask('?late')).toBe('200 text/javascript')
    host.state.missing = { path: SCRIPT, times: Infinity }
    expect(await ask('?gone')).toMatch(/^404/)
  })
})

test.describe('phone', () => {
  phoneOnly('in a window Settings opens over the map, whose files are then loaded')

  test('a deploy that removed the map files is offered as an update', async ({ page, host }) => {
    await claimWebGl(page)
    // Opened on a screen without a map: its files are not loaded yet
    await page.goto(`${host.url}/settings`)
    await expect(page.getByText('Settings').first()).toBeVisible()
    const before = await running(page)

    host.deployNext()
    const asked: string[] = []
    page.on('request', (r) => {
      if (/\/assets\/maplibre-gl-[^/]*\.js$/.test(r.url())) asked.push(r.url())
    })
    await page.getByRole('button', { name: 'Map', exact: true }).click()
    await expect(page.getByText('A new version is available')).toBeVisible()
    expect(asked.length).toBeGreaterThan(0)

    await page.getByRole('button', { name: 'Reload' }).click()
    await expect(card(page)).toBeVisible()
    expect(await running(page)).not.toBe(before)
  })
})

test('shows its mark while its files are on the way, then the app', async ({ page, host }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/(assets|fonts)\//, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(host.url, { waitUntil: 'commit' })
  const mark = page.locator('#boot svg')
  await expect(mark).toBeVisible()
  // Not only in the page: on the screen, with neither script nor stylesheet
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByName('first-contentful-paint').length))
    .toBe(1)
  const { width, height } = page.viewportSize()!
  const drop = (await mark.boundingBox())!
  expect(drop.x + drop.width / 2).toBeCloseTo(width / 2, 0)
  expect(drop.y + drop.height / 2).toBeCloseTo(height / 2, 0)

  release()
  await expect(card(page)).toBeVisible()
  await expect(page.locator('#boot')).toHaveCount(0)
})
