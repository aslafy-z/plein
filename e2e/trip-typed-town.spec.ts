import type { Page } from '@playwright/test'
import { test, expect, desktopOnly, GEOPF_ADDRESS, GEOPF_POI, pickRoutePlace } from './fixtures'

// In a window, a destination can be typed and not picked in the list. The trip
// then goes to the first row of that list.

const TOULOUSE = { lat: 43.6045, lng: 1.4442 }

const seed = { sourceId: 'auto', onboarded: true, lastPos: TOULOUSE, lastFix: TOULOUSE }
test.use({ seed })

/** Types « Grenade », starts the trip, and gives the first road asked for */
async function roadToGrenade(page: Page) {
  for (const source of ['fr', 'es', 'pt', 'lu', 'ad', 'valhalla'])
    await page.route(`**/proxy/${source}/**`, (route) => route.fulfill({ status: 503, json: {} }))
  await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/cartociudad/**', (route) => route.fulfill({ json: [] }))
  await page.route('**/proxy/photon/**', (route) => route.fulfill({ json: { features: [] } }))
  await page.route(GEOPF_POI, (route) => route.fulfill({ json: { features: [] } }))
  await page.route(GEOPF_ADDRESS, (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          {
            geometry: { coordinates: [1.2934, 43.7718] },
            properties: { label: 'Grenade', context: '31, Haute-Garonne', type: 'municipality' },
          },
        ],
      },
    }),
  )
  const roads: string[] = []
  await page.route('**/proxy/osrm/**', (route) => {
    roads.push(decodeURIComponent(route.request().url()))
    return route.fulfill({ status: 503, json: {} })
  })

  await page.goto('/route')
  await page.getByPlaceholder(/^(Destination|Where to\?)$/).fill('Grenade')
  // The list closes, the text stays
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compare the stations along the route' }).click()
  await expect.poll(() => roads.length).toBeGreaterThan(0)
  return roads[0]
}

test.describe('a destination typed and not picked', () => {
  desktopOnly()

  test('is the nearer of two towns that share the name', async ({ page }) => {
    // Not Granada, 37.18,-3.6
    expect(await roadToGrenade(page)).toContain('1.2934,43.7718')
  })

  test.describe('with the other one looked up before', () => {
    test.use({
      seed: {
        ...seed,
        searchHistory: [{ label: 'Grenade', sublabel: 'Andalousie, Espagne', kind: 'city', point: { lat: 37.18, lng: -3.6 }, at: 1 }],
      },
    })

    test('is that one, the first row of the list', async ({ page }) => {
      expect(await roadToGrenade(page)).toContain('-3.6,37.18')
    })
  })
  test.describe('with a departure looked up before that also has its letters', () => {
    test.use({
      seed: {
        ...seed,
        sourceId: 'demo',
        searchHistory: [{ label: 'Rue de Nantes', sublabel: 'Rennes', kind: 'street', point: { lat: 48.1, lng: -1.69 }, at: 1 }],
      },
    })

    test('is the row the list shows, never the departure', async ({ page }) => {
      await page.goto('/route')
      await pickRoutePlace(page, 'from', 'Rue de Nantes', 'Rue de Nantes')
      const destination = page.getByPlaceholder(/^(Destination|Where to\?)$/)
      await destination.fill('nant')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Compare the stations along the route' }).click()
      await expect(destination).toHaveValue('Nantes')
    })
  })
})
