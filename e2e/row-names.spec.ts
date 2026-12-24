import { test, expect, gotoMap, openRouteSheet, openZoneList, pickRoutePlace } from './fixtures'

// What a screen reader is told of a station in a list: what one sees in it,
// not only what the tap does.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastPos: TOULOUSE,
    lastFix: TOULOUSE,
    radius: 10,
    favorites: [
      { id: 'le', name: 'E.Leclerc · Labège', init: 'EL', city: 'Labège', lat: 43.5611, lng: 1.5136 },
    ],
  },
})

test('a row is named by its station, distance and price', async ({ page }) => {
  await gotoMap(page)
  await openZoneList(page)
  await expect(page.getByTestId('zone-row').filter({ hasText: 'Leclerc' })).toHaveAccessibleName(
    /^E\.Leclerc · Labège .*km.* 1\.65\s€/,
  )

  await page.goto('/favorites')
  await expect(page.getByTestId('favorite-row')).toHaveAccessibleName(
    /^E\.Leclerc · Labège .*km.* 1\.65\s€/,
  )
})

test('each station of a trip is added under its own name', async ({ page }) => {
  await page.goto('/route')
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await openRouteSheet(page)
  const add = page.getByRole('button', { name: /^Add .+ to the trip$/ })
  await expect(add.nth(1)).toBeVisible({ timeout: 30_000 })
  const names = await add.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
  expect(new Set(names).size).toBe(names.length)
  await expect(page.getByTestId('plan-alternative').getByRole('button').first()).toHaveAccessibleName(
    /\d\.\d\d\s€$/,
  )
})
