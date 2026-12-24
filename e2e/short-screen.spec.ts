import { test, expect, phoneOnly, gotoMap, mapZoom } from './fixtures'

// Safari's own bars leave an iPhone about 660 px of page. The first framing
// has to keep the zone clear of what floats over the top of the map.

phoneOnly()

const HERE = { lat: 43.6047, lng: 1.4442 }

test.use({
  viewport: { width: 390, height: 664 },
  seed: { sourceId: 'fr', onboarded: true, lastFix: HERE, lastPos: HERE },
})

test.beforeEach(async ({ page }) => {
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
  await expect(page.locator('.pin-bubble', { hasText: '1.70' })).toBeAttached()
  await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/)
})

test('a price in the north of the zone is not under the filters', async ({ page }) => {
  // Not at the cost of a smaller zone
  expect(await mapZoom(page)).toBe(11)
  await page.locator('.pin-bubble', { hasText: '1.70' }).click({ timeout: 5_000 })
  await expect(page.getByText('Selected station')).toBeVisible()
})

test('the notice going away leaves alone a map the reader has moved', async ({ page }) => {
  const notice = page.getByRole('button', { name: /^Last known position/ })
  await expect(notice).toBeVisible()
  const map = (await page.locator('.leaflet-container').boundingBox())!
  const [x, y] = [map.x + 120, map.y + 300]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 60, y - 30, { steps: 6 })
  // Held still before the release, so that the map does not glide on
  await page.waitForTimeout(200)
  await page.mouse.up()

  const pin = page.locator('.leaflet-marker-icon.user-dot')
  const before = (await pin.boundingBox())!
  await notice.evaluate((el) => (el.style.display = 'none'))
  await page.waitForTimeout(600)
  const after = (await pin.boundingBox())!
  expect([after.x, after.y]).toEqual([before.x, before.y])
})
