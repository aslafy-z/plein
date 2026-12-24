import { test, expect, gotoMap } from './fixtures'

test.use({ seed: { sourceId: 'fr', onboarded: true } })

test('the age of the price takes the line of the distance and hours when both are unknown', async ({ page }) => {
  await page.route('**/proxy/fr/**', (route) =>
    route.fulfill({
      json: {
        total_count: 2,
        results: [
          { id: 'e2e-1', ville: 'Toulouse', lat: 43.606, prix: '1.70' },
          { id: 'e2e-2', ville: 'Blagnac', lat: 43.63, prix: '1.90' },
        ].map(({ id, ville, lat, prix }) => ({
          id,
          ville,
          adresse: '1 rue du Test',
          geom: { lat, lon: 1.446 },
          gazole_prix: prix,
          gazole_maj: new Date(Date.now() - 3 * 3_600_000).toISOString(),
        })),
      },
    }),
  )
  await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await gotoMap(page)

  const card = page.locator('[data-opens-station]').first()
  // What it is worth fills the right of that line
  await expect(card.getByTestId('zone-tag')).toBeVisible()
  const name = (await card.getByText('Station · Toulouse').boundingBox())!
  const age = (await card.getByText(/^Upd\. .+ ago$/).boundingBox())!
  // Right under the name: a blank line would be about 20 px
  expect(age.y - (name.y + name.height)).toBeLessThan(12)
})
