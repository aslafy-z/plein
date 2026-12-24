import { test, expect, phoneOnly } from './fixtures'
import type { Page, Route } from '@playwright/test'

// What a trip lacks is said by the trip, with a retry that asks for its own
// stations. The bar at the top is about the stations of the map.

const PERPIGNAN = { lat: 42.6887, lng: 2.8948 }
const TOULOUSE = { lat: 43.6045, lng: 1.4442 }
const VIA = { lat: 43.1, lng: 2.2 }

const DOWN = { status: 503, json: {} }

const station = (at: { lat: number; lng: number }) => ({
  json: {
    total_count: 1,
    results: [
      {
        id: '11000001',
        ville: 'Testville',
        adresse: '1 rue du Test',
        geom: { lat: at.lat, lon: at.lng },
        gazole_prix: '1.70',
      },
    ],
  },
})

async function stub(page: Page, france: (r: Route) => Promise<void>) {
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/{ad,es,pt,osrm,valhalla}/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/fr/**', france)
  await page.route('**/proxy/osrm/route/**', (r) =>
    r.fulfill({
      json: {
        code: 'Ok',
        routes: [
          {
            distance: 205_000,
            duration: 7_500,
            geometry: { coordinates: [TOULOUSE, VIA, PERPIGNAN].map((p) => [p.lng, p.lat]) },
          },
        ],
      },
    }),
  )
}

const TRIP = `/route/results?a=${TOULOUSE.lat},${TOULOUSE.lng}&al=Toulouse&d=${PERPIGNAN.lat},${PERPIGNAN.lng}&dl=Perpignan`
const bar = (page: Page) => page.getByTestId('fallback-banner')

test.describe('with no price at all', () => {
  phoneOnly()
  test.use({ seed: { sourceId: 'fr', onboarded: true, lastPos: TOULOUSE } })

  test('the folded sheet says it and asks for the stations again', async ({ page }) => {
    let down = true
    await stub(page, (r) => r.fulfill(down ? DOWN : station(VIA)))
    await page.goto(TRIP)

    const said = page.getByTestId('route-lead-no-stations')
    await expect(said).toContainText('Stations unavailable.')
    await expect(bar(page)).toHaveCount(0)

    down = false
    await said.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByTestId('route-start-trip')).toBeVisible()
    await expect(said).toHaveCount(0)
  })
})

test.describe('with a country missing around the map', () => {
  test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: PERPIGNAN } })

  test('the bar is there on every screen but the trip, unless the network is gone', async ({
    page,
  }) => {
    await stub(page, (r) => r.fulfill(station(PERPIGNAN)))
    await page.goto('/')
    await expect(bar(page)).toContainText(/Spain.*: no answer/)

    const tab = (name: string) => page.getByRole('navigation').getByText(name, { exact: true })
    await tab('Favorites').click()
    await expect(bar(page)).toBeVisible()
    await tab('Route').click()
    await expect(bar(page)).toHaveCount(0)

    await page.context().setOffline(true)
    await expect(bar(page)).toBeVisible()
  })
})
