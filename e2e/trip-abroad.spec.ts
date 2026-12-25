import { test, expect, openRouteSheet, DESKTOP_MIN_WIDTH } from './fixtures'
import type { Page } from '@playwright/test'

// A trip that ends, or starts, in a country without prices: the timeline says
// where the prices stop, and the plan goes as far as they do.

const NICE = { lat: 43.7102, lng: 7.262 }
const NAPLES = { lat: 40.8518, lng: 14.2681 }
const DOWN = { status: 503, json: {} }
const trip = (from: typeof NICE, to: typeof NICE, tank: number) =>
  `/route/results?a=${from.lat},${from.lng}&al=From&d=${to.lat},${to.lng}&dl=To&f=diesel&m=price&tp=${tank}&t=50&c=6&ap=10`

test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'diesel' } })

/** 890 km of road, and one station near Nice */
async function stubs(page: Page, from: typeof NICE, to: typeof NICE, tank = 50) {
  const at = (t: number) => [from.lng + (to.lng - from.lng) * t, from.lat + (to.lat - from.lat) * t]
  const near = { lat: NICE.lat + (NAPLES.lat - NICE.lat) * 0.02, lon: NICE.lng + (NAPLES.lng - NICE.lng) * 0.02 }
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/valhalla/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/osrm/table/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/osrm/route/**', (r) =>
    r.fulfill({
      json: {
        code: 'Ok',
        routes: [{
          distance: 890_000,
          duration: 34_000,
          geometry: { type: 'LineString', coordinates: Array.from({ length: 51 }, (_, i) => at(i / 50)) },
        }],
      },
    }),
  )
  await page.route('**/proxy/fr/**', (r) =>
    r.fulfill({
      json: {
        total_count: 1,
        results: [{ id: '06000001', ville: 'Menton', adresse: '1 rue du Test', geom: near, gazole_prix: '1.70' }],
      },
    }),
  )
  await page.goto(trip(from, to, tank))
}

test('a trip abroad fills up before the last price, and says how far that goes', async ({ page }) => {
  await stubs(page, NICE, NAPLES)
  await expect(
    page.getByRole('status').filter({
      hasText: /^Plan computed: 1 fuel stop\. No prices after KM\s17, next fill before about KM\s\d+0\.$/,
    }),
  ).toHaveCount(1)
  // A phone says it before its sheet is open
  if (page.viewportSize()!.width < DESKTOP_MIN_WIDTH) {
    await expect(page.getByTestId('route-lead-prices-end')).toHaveText(/^No prices after KM\s17 · next fill before/)
  }
  await openRouteSheet(page)
  await expect(page.getByTestId('plan-stop')).toContainText('1.70')
  await expect(page.getByTestId('prices-edge')).toHaveText(/^No prices after KM\s17 · next fill before ≈\sKM\s\d+0$/)
  await expect(page.getByTestId('plan-infeasible')).toHaveCount(0)
  // No time it cannot know
  await expect(page.getByTestId('route-arrival')).toHaveText('Arrival · To')
  await expect(page.getByTestId('route-start-trip')).toBeVisible()
})

test('a full tank is told how far it goes, not that it needs no stop', async ({ page }) => {
  await stubs(page, NICE, NAPLES, 100)
  await openRouteSheet(page)
  const edge = /^No prices after KM\s17 · next fill before ≈\sKM\s\d+0$/
  await expect(page.getByRole('status').filter({ hasText: edge })).toHaveCount(1)
  await expect(page.getByText(/No (refuelling|fuel) stop needed/i)).toHaveCount(0)
  await expect(page.getByTestId('prices-edge')).toHaveCount(0)
})

test('a trip from abroad says where the prices begin', async ({ page }) => {
  await stubs(page, NAPLES, NICE)
  await expect(page.getByRole('status').filter({ hasText: /^No prices before KM\s873$/ })).toHaveCount(1)
  await openRouteSheet(page)
  await expect(page.getByTestId('plan-infeasible')).toHaveText(/^No prices before KM\s873$/)
  await expect(page.getByTestId('prices-edge')).toHaveCount(0)
})

test('E85 sold on the first part of the road fills up at its last pump, then SP95', async ({ page }) => {
  const at = (t: number) => ({ lat: NICE.lat + (NAPLES.lat - NICE.lat) * t, lon: NICE.lng + (NAPLES.lng - NICE.lng) * t })
  // The later routes win: the same road, with stations all along
  const all = [0.05, 0.15, 0.25, 0.4, 0.55, 0.7, 0.85, 0.97].map((t, i) => ({
    id: `0600000${i + 1}`,
    ville: `Ville ${i + 1}`,
    adresse: '1 rue du Test',
    geom: at(t),
    sp95_prix: '1.80',
    ...(t < 0.2 ? { e85_prix: '0.80' } : {}),
  }))
  await stubs(page, NICE, NAPLES)
  await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: all.length, results: all } }))
  await page.goto(trip(NICE, NAPLES, 50).replace('f=diesel', 'f=e85').replace('c=6&', 'c=9&'))
  const edge = /E85: no station after KM\s13\d · Unleaded 95 before ≈\sKM\s\d+0$/
  if (page.viewportSize()!.width < DESKTOP_MIN_WIDTH) {
    await expect(page.getByTestId('route-lead-prices-end')).toHaveText(edge)
  }
  await openRouteSheet(page)
  await expect(page.getByTestId('prices-edge')).toHaveText(edge)
  await expect(page.getByTestId('plan-stop').last()).toContainText('0.80')
  await expect(page.getByTestId('plan-infeasible')).toHaveCount(0)
})
