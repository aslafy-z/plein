import { test, expect, openRouteSheet } from './fixtures'

// Two stations of a trip can have the same name: their street tells them
// apart, on the trip and on the page of each.

const FROM = { lat: 43.6045, lng: 1.4442 }
const TO = { lat: 44.8378, lng: -0.5792 }
const DOWN = { status: 503, json: {} }

test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'diesel', lastPos: { lat: 48.85, lng: 2.35 } } })

test('the page of a trip station keeps the street of its row', async ({ page }) => {
  const at = (t: number) => ({ lat: FROM.lat + (TO.lat - FROM.lat) * t, lon: FROM.lng + (TO.lng - FROM.lng) * t })
  const row = (id: string, t: number, adresse: string) => ({ id, ville: 'Agen', adresse, geom: at(t), gazole_prix: '1.70' })
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/valhalla/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/osrm/table/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/osrm/route/**', (r) =>
    r.fulfill({
      json: {
        code: 'Ok',
        routes: [{
          distance: 245_000,
          duration: 8400,
          geometry: { type: 'LineString', coordinates: [0, 0.25, 0.5, 0.75, 1].map((t) => [at(t).lon, at(t).lat]) },
        }],
      },
    }),
  )
  await page.route('**/proxy/fr/**', (r) =>
    r.fulfill({
      json: { total_count: 2, results: [row('47000001', 0.4, '1 rue du Pont'), row('47000002', 0.45, '9 avenue de la Gare')] },
    }),
  )
  await page.goto(`/route/results?a=${FROM.lat},${FROM.lng}&al=Toulouse&d=${TO.lat},${TO.lng}&dl=Bordeaux&f=diesel&tp=60&t=50&c=6.5`)
  await openRouteSheet(page)
  const twin = page.locator('[data-opens-station]').filter({ hasText: /Gare/ }).first()
  await twin.click()
  await expect(page.getByRole('heading', { level: 1, name: /Gare/ })).toBeVisible()
  await expect(page).toHaveTitle(/Gare/)

  // Favorites tells its own stations apart: the star keeps the plain name
  await page.getByRole('button', { name: 'Add to favorites' }).click()
  const kept = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).favorites?.map((f: { name: string }) => f.name))
  await expect.poll(kept).toEqual([expect.stringMatching(/Agen/)])
})

test('the star of the zone card keeps the plain name too', async ({ page }) => {
  const row = (id: string, lat: number, adresse: string, prix: string) => ({
    id, ville: 'Agen', adresse, geom: { lat, lon: FROM.lng }, gazole_prix: prix,
  })
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/fr/**', (r) =>
    r.fulfill({
      json: {
        total_count: 2,
        results: [row('47000001', FROM.lat, '1 rue du Pont', '1.80'), row('47000002', FROM.lat + 0.005, '9 avenue de la Gare', '1.70')],
      },
    }),
  )
  await page.goto(`/?ll=${FROM.lat},${FROM.lng}&z=13&f=diesel&r=5`)
  // Its label tells it from its neighbor, by the street
  await page.getByRole('button', { name: /^Add .*Gare.* to favorites/ }).click()
  const kept = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).favorites?.map((f: { name: string }) => f.name))
  await expect.poll(async () => (await kept())?.length).toBe(1)
  expect((await kept())[0]).not.toMatch(/Gare/)
})
