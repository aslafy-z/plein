import { test, expect, openRouteSheet } from './fixtures'
import type { Page } from '@playwright/test'

// A trip with a ferry: its kilometres are said, and burn no fuel.

type LngLat = [number, number]
const MARSEILLE: LngLat = [5.37, 43.3]
const NICE: LngLat = [7.28, 43.7]
const BASTIA: LngLat = [9.45, 42.7]
const AJACCIO: LngLat = [8.74, 41.92]

const km = ([aLng, aLat]: LngLat, [bLng, bLat]: LngLat) =>
  Math.hypot((bLat - aLat) * 111.2, (bLng - aLng) * 111.2 * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180)))
const at = (a: LngLat, b: LngLat, t: number): LngLat => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
/** As close together as the points of a road */
const road = (a: LngLat, b: LngLat) => Array.from({ length: 101 }, (_, i) => at(a, b, i / 100))
const LEGS = [
  { mode: 'driving', distance: km(MARSEILLE, NICE) * 1000, duration: 2 * 3600 },
  { mode: 'ferry', distance: km(NICE, BASTIA) * 1000, duration: 7.5 * 3600 },
  { mode: 'driving', distance: km(BASTIA, AJACCIO) * 1000, duration: 2 * 3600 },
]
const total = (of: 'distance' | 'duration') => LEGS.reduce((sum, leg) => sum + leg[of], 0)

const station = (id: string, ville: string, [lon, lat]: LngLat, gazole_prix: string) => ({
  id,
  ville,
  adresse: '1 rue du Test',
  geom: { lat, lon },
  gazole_prix,
})

async function stubs(page: Page, steps: boolean) {
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/valhalla/**', (r) => r.fulfill({ status: 503, json: {} }))
  await page.route('**/proxy/osrm/table/**', (r) => r.fulfill({ status: 503, json: {} }))
  await page.route('**/proxy/osrm/route/**', (r) =>
    r.fulfill({
      json: r.request().url().includes('steps=true')
        ? { code: 'Ok', routes: steps ? [{ legs: [{ steps: LEGS }] }] : [] }
        : {
            code: 'Ok',
            routes: [
              {
                distance: total('distance'),
                duration: total('duration'),
                geometry: { type: 'LineString', coordinates: [...road(MARSEILLE, NICE), ...road(BASTIA, AJACCIO)] },
              },
            ],
          },
    }),
  )
  const results = [
    station('83000001', 'Brignoles', at(MARSEILLE, NICE, 0.4), '1.70'),
    station('20000001', 'Corte', at(BASTIA, AJACCIO, 0.6), '1.90'),
  ]
  await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: results.length, results } }))
}

test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'diesel' } })

const url = (tank: number) =>
  `/route/results?a=${MARSEILLE[1]},${MARSEILLE[0]}&al=Marseille&d=${AJACCIO[1]},${AJACCIO[0]}&dl=Ajaccio&f=diesel&tp=${tank}&t=50&c=7&ap=10`

test('the kilometres at sea are said, and burn no fuel', async ({ page }) => {
  await stubs(page, true)
  await page.goto(url(70))
  await openRouteSheet(page)
  const sea = Math.round(km(NICE, BASTIA))
  await expect(page.getByText(`${sea} km by ferry`)).toBeVisible()
  await expect(page.getByTestId('crossing')).toHaveText(/^KM\s\d+ to \d+ · ferry ≈\s7h30$/)
  // 270 km on the road, where 480 would need a stop
  await expect(page.getByTestId('plan-direct')).toBeVisible()
  await expect(page.getByTestId('limit-marker')).toHaveCount(0)
})

test('without an answer about the ferry, the trip counts it as road', async ({ page }) => {
  await stubs(page, false)
  await page.goto(url(70))
  await openRouteSheet(page)
  await expect(page.getByTestId('crossing')).toHaveCount(0)
  await expect(page.getByTestId('plan-stop')).toHaveCount(1)
})
