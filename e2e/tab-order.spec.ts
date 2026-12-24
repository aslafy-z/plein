import { test, expect, gotoMap, pickRoutePlace } from './fixtures'
import type { Page } from '@playwright/test'

// Each pin is a stop of Tab: what the screen is for comes before them.

test.use({
  seed: { sourceId: 'demo', onboarded: true, startTankPct: 20, lastFix: { lat: 43.6047, lng: 1.4442 } },
})

const pins = (page: Page) => page.locator('.leaflet-marker-icon[tabindex="0"], .leaflet-marker-icon[role="button"]')

/** Presses Tab from the top of the page up to the first pin, and names each stop */
async function stopsBeforePins(page: Page) {
  await expect(pins(page).first()).toBeAttached({ timeout: 30_000 })
  // Tab starts again from the last thing used, even once it lost the focus
  await page.evaluate(() => {
    document.body.tabIndex = -1
    document.body.focus()
    document.body.removeAttribute('tabindex')
  })
  const stops: string[] = []
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      if (el.closest('.leaflet-marker-icon')) return 'pin'
      return (
        el.closest('[data-testid]')?.getAttribute('data-testid') +
        ' ' +
        (el.getAttribute('aria-label') ?? el.getAttribute('placeholder') ?? el.textContent)
      )
    })
    if (stop === null || stop === 'pin') return { stops, reached: stop === 'pin' }
    stops.push(stop)
  }
  return { stops, reached: false }
}

test('the search and the chips of the map come before its pins', async ({ page }) => {
  await gotoMap(page)
  const { stops, reached } = await stopsBeforePins(page)
  expect(stops).toContainEqual(expect.stringMatching(/Search|address/i))
  expect(stops).toContainEqual(expect.stringMatching(/Filters/))
  // The pins stay within reach
  expect(reached).toBe(true)
})

test('the fields and the stops of a trip come before its pins', async ({ page }) => {
  await page.goto('/route')
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
  const { stops, reached } = await stopsBeforePins(page)
  expect(stops).toContainEqual(expect.stringMatching(/^route-endpoint-to /))
  expect(stops).toContainEqual(expect.stringMatching(/Start the trip/))
  expect(reached).toBe(true)
})
