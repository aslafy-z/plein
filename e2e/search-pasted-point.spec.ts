import { test, expect, GEOPF_ADDRESS, GEOPF_POI } from './fixtures'

// A map app copies a place without an address as a bare position.

const TOULOUSE = { lat: 43.6045, lng: 1.4442 }

test.use({
  seed: {
    sourceId: 'auto',
    onboarded: true,
    lastPos: TOULOUSE,
    searchHistory: [{ label: 'Bordeaux', sublabel: 'Gironde', kind: 'locality', point: { lat: 44.84, lng: -0.58 }, at: 1 }],
  },
})

test('is one row in the map search and in a trip, and asks no source', async ({ page }) => {
  const asked: string[] = []
  for (const source of ['fr', 'es', 'pt', 'lu', 'osrm', 'valhalla'])
    await page.route(`**/proxy/${source}/**`, (route) => route.fulfill({ status: 503, json: {} }))
  await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  for (const url of [GEOPF_ADDRESS, GEOPF_POI, '**/proxy/photon/**', '**/proxy/cartociudad/**', '**/proxy/ad/**'])
    await page.route(url, (route) => {
      asked.push(route.request().url())
      return route.fulfill({ status: 503, json: {} })
    })

  await page.goto('/')
  await page.getByLabel('Search a place').click()
  const mapField = page.getByPlaceholder('Town, address…')
  await mapField.fill('43°24\'00.0"N 2°12\'00.0"E')
  const rows = page.getByTestId('place-row')
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveText('43.40000, 2.20000Point on the map')
  await expect(page.getByRole('status', { name: 'Searching…' })).toHaveCount(0)
  await expect(rows).toHaveCount(1)
  await mapField.press('Enter')
  await expect(page).toHaveURL(/43\.4\d*,2\.2/)

  await page.goto('/route')
  const field = page.getByPlaceholder(/^(Destination|Where to\?)$/)
  const opener = page.getByRole('button', { name: /^Destination(: |$)/ })
  await expect(field.or(opener).first()).toBeVisible()
  if ((await field.count()) === 0) await opener.click()
  await field.fill('43.5, 1.9')
  await expect(rows).toHaveText('43.50000, 1.90000Point on the map')
  // Remembered from the map
  await field.fill('')
  await expect(rows.first()).toHaveText('43.40000, 2.20000Point on the map')
  expect(asked).toEqual([])
})
