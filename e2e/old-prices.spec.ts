import { test, expect, openZoneList, DESKTOP_MIN_WIDTH } from './fixtures'

// The French source keeps a price until the station publishes another one. One
// that has not moved for weeks is shown with its age, and wins nothing over a
// fresher one.

const T = { lat: 43.6047, lng: 1.4442 }
test.use({ seed: { sourceId: 'fr', onboarded: true, lastPos: T, lastFix: T } })

const row = (id: number, name: string, price: string, days: number) => ({
  id: String(31000000 + id),
  ville: 'Toulouse',
  adresse: `${id} rue ${name}`,
  geom: { lat: T.lat + 0.004 * id, lon: T.lng },
  gazole_prix: price,
  gazole_maj: new Date(Date.now() - days * 86_400_000).toISOString(),
})

test('a price of 12 days is grey, dated and never the best', async ({ page }) => {
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/fr/**', (r) =>
    r.fulfill({
      json: { total_count: 2, results: [row(1, 'Vieille', '1.500', 12), row(2, 'Fraiche', '1.700', 1)] },
    }),
  )
  await page.goto('/')
  await expect(page.getByText('The best choice near you')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('1.70 €').first()).toBeVisible()
  await expect(page.getByTestId('old-price')).toHaveCount(0)

  // On the map it is a dot, so that no price contradicts the card
  await expect(page.locator('.pin-bubble', { hasText: '1.70' })).toHaveCount(1)
  await expect(page.locator('.pin-bubble', { hasText: '1.50' })).toHaveCount(0)

  await openZoneList(page)
  const old = page.locator('[data-station-id="fr-31000001"]')
  await expect(old).toContainText('12 days ago')
  // The fresher one is on the card, so not repeated under it
  await expect(page.locator('[data-station-id="fr-31000002"]')).toHaveCount(0)

  // Its card (a row opens the station page directly on a desktop) and its page
  if ((page.viewportSize()?.width ?? 0) < DESKTOP_MIN_WIDTH) {
    await old.click()
    await expect(page.getByTestId('old-price')).toContainText('12 days ago')
    await expect(page.getByTestId('zone-tag')).toHaveCount(0)
  }
  await page.goto('/station/fr-31000001')
  await expect(page.getByText('Upd. 12 days ago').first()).toBeVisible()
  await expect(page.getByText('▼ lowest within the radius')).toHaveCount(0)
})
