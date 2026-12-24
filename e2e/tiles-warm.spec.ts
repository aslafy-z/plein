import { test, expect, gotoMap, WEBGL_LAUNCH } from './fixtures'
import type { Page } from '@playwright/test'

// The tiles loaded ahead of the reader (src/lib/tiles.ts, src/lib/warmGate.ts).
// They are `fetch`es of the page, where MapLibre asks for its own in workers.

test.use({ launchOptions: WEBGL_LAUNCH })

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
/** Past the 2 s a view has to stand and the 2 s an idle slot is waited for */
const PAST_WARMING = 5_000

async function recordWarmed(page: Page, link?: { saveData?: boolean; effectiveType?: string }) {
  await page.addInitScript((connection) => {
    const w = window as unknown as { warmed: string[] }
    w.warmed = []
    if (connection) Object.defineProperty(navigator, 'connection', { configurable: true, value: connection })
    const real = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!/\/\d+\/\d+\/\d+\.(pbf|png)$/.test(url)) return real(input, init)
      w.warmed.push(url)
      return Promise.resolve(new Response(''))
    }
  }, link)
}

const warmed = (page: Page) => page.evaluate(() => (window as unknown as { warmed: string[] }).warmed)
/** The levels warmed, in order, each with its number of tiles */
const levels = async (page: Page) => {
  const count = new Map<number, number>()
  for (const url of await warmed(page)) {
    const z = Number(url.match(/\/(\d+)\/\d+\/\d+\.\w+$/)![1])
    count.set(z, (count.get(z) ?? 0) + 1)
  }
  return [...count]
}

test.describe('on the vector map', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastPos: TOULOUSE } })

  const vectorMap = async (page: Page) => {
    await gotoMap(page)
    await expect(page.locator('.leaflet-gl-layer canvas')).toBeVisible({ timeout: 20_000 })
  }

  test('two levels out and one in are warmed, nearest first', async ({ page }) => {
    await recordWarmed(page, { saveData: false, effectiveType: '4g' })
    await vectorMap(page)
    await expect.poll(() => warmed(page), { timeout: 20_000 }).toHaveLength(12)
    await page.waitForTimeout(1_000)
    const found = await levels(page)
    const current = found[0][0] + 1
    expect(found).toEqual([[current - 1, 4], [current + 1, 4], [current - 2, 4]])
  })

  for (const link of [{ saveData: true, effectiveType: '4g' }, { saveData: false, effectiveType: '3g' }])
    test(`nothing is warmed on ${link.saveData ? 'a reader saving data' : 'a slow link'}`, async ({ page }) => {
      await recordWarmed(page, link)
      await vectorMap(page)
      await page.waitForTimeout(PAST_WARMING)
      expect(await warmed(page)).toEqual([])
    })
})

test.describe('while the prices are out', () => {
  test.use({ seed: { sourceId: 'fr', onboarded: true, lastPos: TOULOUSE } })

  test('nothing is warmed until they land', async ({ page }) => {
    await recordWarmed(page, { saveData: false, effectiveType: '4g' })
    await page.route('**/brands-fr.json', (route) => route.fulfill({ json: [] }))
    let land = () => {}
    const held = new Promise<void>((done) => (land = done))
    await page.route('**/proxy/fr/**', async (route) => {
      await held
      await route.fulfill({ json: { total_count: 0, results: [] } })
    })
    await page.goto('/')
    await expect(page.locator('.leaflet-gl-layer canvas')).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(PAST_WARMING)
    expect(await warmed(page)).toEqual([])
    land()
    await expect.poll(() => warmed(page), { timeout: 20_000 }).toHaveLength(12)
  })
})

test.describe('on the OpenStreetMap fallback', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastPos: TOULOUSE } })

  test('nothing is warmed', async ({ page }) => {
    await recordWarmed(page, { saveData: false, effectiveType: '4g' })
    await page.route('**://tiles.openfreemap.org/**', (route) => route.abort())
    await gotoMap(page)
    await expect(page.locator('img.leaflet-tile').first()).toBeAttached({ timeout: 20_000 })
    await page.waitForTimeout(PAST_WARMING)
    expect(await warmed(page)).toEqual([])
  })
})
