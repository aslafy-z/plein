import type { Page } from '@playwright/test'
import { test, expect, phoneOnly, desktopOnly } from './fixtures'

// One point alone is framed with the streets around it, and stays so when the
// map changes size.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }

/** The zoom of the tiles on screen, once the map has been still for a while */
async function settledZoom(page: Page) {
  await page.waitForTimeout(1500)
  const levels = await page
    .locator('.leaflet-container img.leaflet-tile')
    .evaluateAll((tiles) => tiles.map((t) => Number(/\/(\d+)\/\d+\/\d+(?:@2x)?\.png/.exec((t as HTMLImageElement).src)?.[1])))
  expect(levels.length).toBeGreaterThan(0)
  return Math.max(...levels)
}

/** Another height, then another width: each one resizes the map */
async function resize(page: Page) {
  const { width, height } = page.viewportSize()!
  await page.setViewportSize({ width, height: height - 80 })
  await page.waitForTimeout(400)
  await page.setViewportSize({ width: width - 40, height: height - 80 })
}

test.describe('the trip form', () => {
  phoneOnly('a window frames the country the trip starts in')
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastFix: TOULOUSE } })

  test('frames the position alone', async ({ page }) => {
    await page.goto('/route')
    await expect(page.locator('.leaflet-container')).toBeVisible()
    expect(await settledZoom(page)).toBe(15)
    await resize(page)
    expect(await settledZoom(page)).toBe(15)
  })
})

test.describe('Favorites', () => {
  desktopOnly('the list has no map beside it on a phone')
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      lastFix: TOULOUSE,
      favorites: [{ id: 'su', name: 'Station U · Croix-Blanche', init: 'SU', city: 'Toulouse', lat: 43.6101, lng: 1.4519 }],
    },
  })

  test('frames a single station', async ({ page }) => {
    await page.goto('/favorites')
    await expect(page.locator('.leaflet-container')).toBeVisible()
    expect(await settledZoom(page)).toBe(15)
    await resize(page)
    expect(await settledZoom(page)).toBe(15)
  })
})
