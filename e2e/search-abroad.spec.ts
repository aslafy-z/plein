import { test, expect, GEOPF_ADDRESS, GEOPF_POI } from './fixtures'

// A trip can end in a country without prices: its two fields find the towns of
// the other countries, the search of the map does not.

const STRASBOURG = { lat: 48.5734, lng: 7.7521 }
const town = (name: string, countrycode: string, at: [number, number]) => ({
  geometry: { coordinates: at },
  properties: { name, countrycode, type: 'city', osm_key: 'place', osm_value: 'city' },
})

test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: STRASBOURG } })

test.beforeEach(async ({ page }) => {
  for (const source of ['fr', 'es', 'pt', 'lu', 'osrm', 'valhalla'])
    await page.route(`**/proxy/${source}/**`, (route) => route.fulfill({ status: 503, json: {} }))
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.route('**/proxy/ad/**', (route) => route.fulfill({ json: { suggestions: [] } }))
  await page.route('**/proxy/cartociudad/**', (route) => route.fulfill({ json: [] }))
  await page.route(GEOPF_POI, (route) => route.fulfill({ json: { features: [] } }))
  await page.route(GEOPF_ADDRESS, (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          { geometry: { coordinates: [0.98, 43.72] }, properties: { label: 'Cologne', context: '32, Gers', type: 'municipality' } },
          { geometry: { coordinates: [7.75, 48.58] }, properties: { label: 'Rue de Cologne 67000 Strasbourg', context: '67, Bas-Rhin', type: 'street' } },
        ],
      },
    }),
  )
  await page.route('**/proxy/photon/**', (route) =>
    route.fulfill({
      json: {
        features: route.request().url().includes('layer=city')
          ? [town('Cologne', 'DE', [6.96, 50.94]), town('Cologne', 'FR', [0.98, 43.72])]
          : [],
      },
    }),
  )
})

test('a trip finds a town of a country without prices, the map does not', async ({ page }) => {
  await page.goto('/route')
  const field = page.getByPlaceholder(/^(Destination|Where to\?)$/)
  const opener = page.getByRole('button', { name: /^Destination(: |$)/ })
  await expect(field.or(opener).first()).toBeVisible()
  if ((await field.count()) === 0) await opener.click()
  await field.fill('Cologne')
  const rows = page.getByTestId('search-suggestions').getByRole('button')
  await expect(rows.filter({ hasText: 'Germany' })).toBeVisible({ timeout: 10_000 })
  const said = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).filter((t) => t.includes('Cologne'))
  expect(said).toEqual([
    expect.stringContaining('Gers'),
    expect.stringContaining('Germany'),
    expect.stringContaining('Rue de Cologne'),
  ])

  await page.goto('/')
  await page.getByLabel('Search for a place').click()
  await page.getByPlaceholder('Town, address…').fill('Cologne')
  await expect(rows.filter({ hasText: 'Gers' }).first()).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Germany')).toHaveCount(0)
})
