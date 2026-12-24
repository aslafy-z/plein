import { test, expect, gotoMap, pickRoutePlace, GEOPF_ADDRESS, GEOPF_POI } from './fixtures'

// A search that finds nothing says why, in every field and on both layouts:
// no such place, or nobody answered.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
test.use({ seed: { sourceId: 'fr', onboarded: true, lastPos: TOULOUSE, lastFix: TOULOUSE } })

const places = (features: unknown[]) => ({ json: { type: 'FeatureCollection', features } })
const BAYONNE = {
  geometry: { coordinates: [-1.4756, 43.4929] },
  properties: { label: 'Bayonne', context: '64, Pyrénées-Atlantiques', type: 'municipality' },
}
const DOWN = { status: 504, json: {} }

const STATION = {
  id: 31000001,
  ville: 'Toulouse',
  geom: { lat: 43.606, lon: 1.446 },
  gazole_prix: '1.70',
}

const CASES = [
  { name: 'an unknown place', reply: places([]), says: 'No place matches this search.' },
  { name: 'a service that is down', reply: DOWN, says: 'The place search is not answering' },
]

let reply: typeof DOWN | ReturnType<typeof places>

test.beforeEach(async ({ page }) => {
  reply = places([BAYONNE])
  await page.route('**/proxy/fr/**', (route) => route.fulfill({ json: { total_count: 1, results: [STATION] } }))
  await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  for (const url of [GEOPF_ADDRESS, GEOPF_POI, '**/proxy/photon/**'])
    await page.route(url, (route) => route.fulfill(reply))
})

for (const { name, reply: answer, says } of CASES) {
  test(`the map search tells of ${name}`, async ({ page }) => {
    reply = answer
    await gotoMap(page)
    await page.getByLabel('Search for a place').click()
    await page.getByPlaceholder('Town, address…').fill('Zzzzzz')
    await expect(page.getByRole('status').getByText(says)).toBeVisible({ timeout: 10_000 })
  })

  test(`the departure field tells of ${name}`, async ({ page }) => {
    await page.goto('/route')
    // A departure of one's own brings the « My position » row
    await pickRoutePlace(page, 'from', 'Bayonne', 'Bayonne')
    reply = answer
    const trigger = page.getByRole('button', { name: /^Departure/ })
    if (await trigger.count()) await trigger.first().click()
    const input = page.getByPlaceholder('From')
    await input.fill('Zzzzzz')
    await expect(page.getByRole('status').getByText(says)).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('Where you are right now')).toBeVisible()
  })
}

test('a remembered place that matches does not hide that the search failed', async ({ page }) => {
  await gotoMap(page)
  await page.getByLabel('Search for a place').click()
  const input = page.getByPlaceholder('Town, address…')
  await input.fill('Bayonne')
  await page.getByTestId('place-row').first().click()
  reply = DOWN
  await page.getByLabel('Search for a place').click()
  await input.fill('Bay')
  await expect(page.getByTestId('place-row')).toHaveCount(1)
  await expect(page.getByRole('status').getByText('The place search is not answering')).toBeVisible({
    timeout: 10_000,
  })
})

for (const { name, answer, says } of [
  { name: 'does not exist', answer: places([]), says: 'Address not found' },
  { name: 'nobody could look up', answer: DOWN, says: /^The place search is not answering/ },
])
  test(`a trip from an address that ${name} says so`, async ({ page }) => {
    reply = answer
    await page.goto('/route?al=Zzzzzz&d=44.8378,-0.5792&dl=Bordeaux')
    await expect(page.getByText(says, { exact: true })).toBeVisible({ timeout: 10_000 })
  })
