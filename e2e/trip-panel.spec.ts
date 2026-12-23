import { test, expect, desktopOnly, pickRoutePlace } from './fixtures'
import type { Page } from '@playwright/test'

// In a window the trip is in the panel, before and after the search.

desktopOnly()

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    startTankPct: 20,
    lastFix: { lat: 43.6047, lng: 1.4442 },
  },
})

const settle = (page: Page) => page.waitForTimeout(1200)

async function openTrip(page: Page) {
  await page.goto('/route')
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByTestId('plan-stop').first()).toBeVisible({ timeout: 30_000 })
  await settle(page)
}

/** Where the two ends of the trip are drawn */
const ends = (page: Page) =>
  page.locator('.route-line').evaluate((el) => {
    const b = el.getBoundingClientRect()
    return { left: b.left, right: b.right, width: b.width }
  })

test('the fields are the title of the trip, and stay in place', async ({ page }) => {
  await page.goto('/route')
  const to = page.getByTestId('route-endpoint-to')
  const before = (await to.boundingBox())!
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  const panel = page.getByTestId('route-panel')
  await expect(page.getByTestId('trip-summary')).toHaveText(/265 km · .*≈.[\d.]+.L · [\d.]+.€ · ≈.[\d.]+.L.left/)
  await expect(panel.getByText('→')).toHaveCount(0)
  expect(await to.boundingBox()).toMatchObject({ x: before.x, y: before.y })

  // Back to the options, under the same fields
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByTestId('route-pref-chips')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Compare the stations along the route' })).toBeVisible()
  expect(await to.boundingBox()).toMatchObject({ x: before.x, y: before.y })
})

test('the page of a stop opens beside the trip, at the same zoom', async ({ page }) => {
  await openTrip(page)
  const whole = await ends(page)
  await page.getByTestId('plan-stop').first().getByRole('button', { name: /Details for/ }).click()
  await expect(page.getByTestId('station-beside')).toBeVisible()
  await settle(page)
  expect((await ends(page)).width).toBeCloseTo(whole.width, 0)
  // The trip stays, and can still be started
  await expect(page.getByTestId('route-start-trip')).toBeVisible()
  await page.goBack()
  await settle(page)
  expect((await ends(page)).left).toBeCloseTo(whole.left, 0)
})

test('a stop the page would cover comes into view', async ({ page }) => {
  await openTrip(page)
  // The last one: near Bordeaux, on the side of the panel
  const row = page.getByTestId('plan-alternative').last().getByRole('button').first()
  await row.click()
  const beside = page.getByTestId('station-beside')
  await expect(beside).toBeVisible()
  await settle(page)
  const panel = (await page.getByTestId('route-panel').boundingBox())!
  const pin = (await page.getByRole('button', { name: /^Super U · Langon/ }).last().boundingBox())!
  expect(pin.x).toBeGreaterThan(panel.x + panel.width)
})

test('before a destination, the map shows the country of the start', async ({ page }) => {
  await page.goto('/route')
  await expect(page.getByPlaceholder('Where to?')).toBeVisible()
  await settle(page)
  const dot = (await page.locator('.leaflet-marker-icon').first().boundingBox())!
  const panel = (await page.getByTestId('route-panel').boundingBox())!
  expect(dot.x).toBeGreaterThan(panel.x + panel.width)
  // 500 km each way around it: the tiles are those of a country
  const levels = await page
    .locator('.leaflet-container')
    .evaluate((el) => el.querySelector('.leaflet-proxy')?.getAttribute('style') ?? '')
  expect(Number(/scale\(([\d.]+)\)/.exec(levels)?.[1])).toBeLessThanOrEqual(2 ** 7 * 256)
})
