import { test, expect, gotoMap, openRouteSheet, openZoneList, pickRoutePlace } from './fixtures'

// A favorite is told from the others where one chooses a station: on its pin,
// in the list and among the stations of a trip.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }

test.describe('in a crowded zone', () => {
  const COUNT = 30
  const favorite = { id: `fr-e2e-${COUNT - 1}`, name: 'Station · Testville', init: 'ST', ...TOULOUSE }
  test.use({
    seed: { sourceId: 'fr', onboarded: true, lastPos: TOULOUSE, lastFix: TOULOUSE, favorites: [favorite] },
  })

  test('the dearest station shows its price all the same', async ({ page }) => {
    await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
    await page.route('**/proxy/fr/**', (route) =>
      route.fulfill({
        json: {
          total_count: COUNT,
          results: Array.from({ length: COUNT }, (_, i) => ({
            id: `e2e-${i}`,
            ville: 'Testville',
            adresse: `${i} rue du Test`,
            // Seven turns: neighbours in price are apart on the map
            geom: {
              lat: TOULOUSE.lat + 0.03 * Math.sin((14 * Math.PI * i) / COUNT),
              lon: TOULOUSE.lng + 0.04 * Math.cos((14 * Math.PI * i) / COUNT),
            },
            gazole_prix: (1.6 + i * 0.01).toFixed(2),
            gazole_maj: new Date(Date.now() - 3_600_000).toISOString(),
          })),
        },
      }),
    )
    await gotoMap(page)
    const pin = page.locator('.pin-bubble', { hasText: '1.89' })
    await expect(pin).toBeVisible()
    await expect(pin.locator('.pin-star')).toBeVisible()
    await expect(page.locator('.pin-star')).toHaveCount(1)
    await expect(page.getByRole('button', { name: /, favorite, 1\.89\s€ per litre$/ })).toBeAttached()
    // The others keep their dots: the zone is too crowded for every price
    await expect(page.locator('.pin-dot').first()).toBeAttached()
  })
})

test.describe('in the lists', () => {
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      radius: 10,
      startTankPct: 20,
      lastPos: TOULOUSE,
      lastFix: TOULOUSE,
      favorites: [
        { id: 'le', name: 'E.Leclerc · Labège', init: 'EL', lat: 43.5611, lng: 1.5136 },
        // All the stations of the road, whichever the plan keeps
        ...['r-grisolles', 'r-a62', 'r-valence', 'r-aiguillon', 'r-langon', 'r-marmande'].map((id) => ({
          id,
          name: id,
          init: 'RO',
          lat: 44.2,
          lng: 0.5,
        })),
      ],
    },
  })

  test('the row of the map says it', async ({ page }) => {
    await gotoMap(page)
    await openZoneList(page)
    const row = page.getByTestId('zone-row').filter({ hasText: 'Leclerc' })
    await expect(row.getByTestId('favorite-mark')).toBeVisible()
    await expect(row).toHaveAccessibleName(/^E\.Leclerc · Labège favorite /)
    await expect(page.getByTestId('zone-list').getByTestId('favorite-mark')).toHaveCount(1)
  })

  test('so does the station of a trip', async ({ page }) => {
    await page.goto('/route')
    await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
    await openRouteSheet(page)
    const rows = page.getByTestId('plan-alternative')
    await expect(rows.first()).toBeVisible({ timeout: 30_000 })
    await expect(rows.getByTestId('favorite-mark').first()).toBeVisible()
  })
})
