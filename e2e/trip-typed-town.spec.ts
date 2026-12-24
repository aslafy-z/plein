import { test, expect, desktopOnly, GEOPF_ADDRESS, GEOPF_POI } from './fixtures'

// In a window, a destination can be typed and not picked in the list. The trip
// then goes to the first row of that list.

const TOULOUSE = { lat: 43.6045, lng: 1.4442 }

test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: TOULOUSE, lastFix: TOULOUSE } })

test.describe('a destination typed and not picked', () => {
  desktopOnly()

  test('is the nearer of two towns that share the name', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Compare the stations along the route' }).click()
    await expect.poll(() => roads.length).toBeGreaterThan(0)
    // Not Granada, 37.18,-3.6
    expect(roads[0]).toContain('1.2934,43.7718')
  })
})
