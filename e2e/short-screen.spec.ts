import { test, expect, phoneOnly, gotoMap } from './fixtures'

// Safari's own bars leave an iPhone about 660 px of page. The first framing
// has to keep the zone clear of what floats over the top of the map.

phoneOnly()

const HERE = { lat: 43.6047, lng: 1.4442 }

test.use({
  viewport: { width: 390, height: 664 },
  seed: { sourceId: 'fr', onboarded: true, lastFix: HERE, lastPos: HERE },
})

test('a price in the north of the zone is not under the filters', async ({ page }) => {
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.route('**/proxy/fr/**', (route) =>
    route.fulfill({
      json: {
        total_count: 1,
        results: [
          {
            id: '31000001',
            ville: 'Testville',
            adresse: '1 rue du Test',
            geom: { lat: HERE.lat + 3 / 111, lon: HERE.lng },
            gazole_prix: '1.700',
            gazole_maj: new Date(Date.now() - 3_600_000).toISOString(),
          },
        ],
      },
    }),
  )
  await gotoMap(page)
  const pin = page.locator('.pin-bubble', { hasText: '1.70' })
  await expect(pin).toBeAttached()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: process.env.SHORT_SHOTS ? `${process.env.SHORT_SHOTS}/north.png` : 'test-results/north.png' })
  await pin.click({ timeout: 3_000 })
  await expect(page.getByText('Selected station')).toBeVisible()
})
