import { test, expect, phoneOnly, seedStationsCache } from './fixtures'

// The longest words of the chip, beside the two buttons of a selected station,
// on a narrow phone.

phoneOnly()

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }

test.use({
  viewport: { width: 360, height: 740 },
  seed: { sourceId: 'fr', onboarded: true, locale: 'fr', lastPos: TOULOUSE },
})

test('« not refreshed » stays on the card', async ({ page }) => {
  await page.route('**/proxy/fr/**', (route) => route.abort())
  await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await seedStationsCache(page, [
    {
      source: 'fr',
      center: TOULOUSE,
      fetchRadiusKm: 25,
      ageMs: 5.5 * 3_600_000,
      stations: [
        {
          id: 'fr-seeded',
          name: 'Station · Toulouse',
          init: 'TO',
          ...TOULOUSE,
          address: '',
          city: 'Toulouse',
          prices: { diesel: { value: 1.6 } },
          tags: [],
          services: [],
          highway: false,
        },
      ],
    },
  ])
  await page.reload()

  const chip = page.getByRole('button', { name: 'Recharger les prix' })
  await expect(chip).toContainText('non actualisé')
  await page.locator('.pin-bubble').click()
  await expect(page.getByRole('button', { name: 'Désélectionner la station' })).toBeVisible()
  const { x, width } = (await chip.boundingBox())!
  // The card's own margin
  expect(x + width).toBeLessThanOrEqual(340)
})
