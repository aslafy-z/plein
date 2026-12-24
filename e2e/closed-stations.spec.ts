import { test, expect, openRouteSheet, pickRoutePlace } from './fixtures'

// Which stations are passed over is unit-tested (selectRecommended,
// planRouteOpenFirst). This checks the wiring on the demo data, at an hour
// when its staffed stations are shut and its 24/7 ones are not.

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
    startTankPct: 20,
    radius: 10,
    favorites: [
      { id: 'le', name: 'E.Leclerc · Labège', init: 'EL', city: 'Labège', lat: 43.5611, lng: 1.5136 },
    ],
  },
})

test.beforeEach(async ({ page }) => {
  // Half past two on the browser's clock, whatever its zone
  await page.clock.setFixedTime(await page.evaluate(() => new Date().setHours(2, 30, 0, 0)))
})

test('the zone leads with an open station, and a closed one says when it opens', async ({
  page,
}, testInfo) => {
  await page.goto('/')
  await expect(page.getByText(/near you/).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('zone-closed')).toHaveCount(0)

  await page.getByText('Favorites', { exact: true }).click()
  await page.getByTestId('favorite-row').click()
  if (testInfo.project.name === 'desktop') {
    // A window opens its page
    await expect(page.getByTestId('station-beside').getByText('Closed · opens at 6:30 AM')).toBeVisible()
    return
  }
  await expect(page.getByText('Closed · opens at 6:30 AM')).toBeVisible()
  await page.getByText('Show on the map ›').click()
  await expect(page.getByText('Selected station').first()).toBeVisible()
  await expect(page.getByTestId('zone-closed')).toHaveText(/^Closed · opens at 6:30 AM$/)
})

test('the route stops at an open station', async ({ page }) => {
  await page.goto('/route')
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  const hours = page.getByTestId('plan-stop').getByTestId('stop-hours')
  await expect(hours).toHaveText([/^Open when you arrive/])
})
