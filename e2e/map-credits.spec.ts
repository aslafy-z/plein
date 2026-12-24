import { test, expect, gotoMap, phoneOnly, pickRoutePlace } from './fixtures'

phoneOnly()

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
    startTankPct: 20,
  },
})

test('the credits of the trip map stand above the sheet', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  // On top of whatever is drawn there, all along the line
  const uncovered = () =>
    page.locator('.leaflet-control-attribution').evaluate((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      return [left + 4, right - 4].every((x) =>
        el.contains(document.elementFromPoint(x, (top + bottom) / 2)),
      )
    })
  await expect.poll(uncovered).toBe(true)

  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
  await expect.poll(uncovered).toBe(true)
})
