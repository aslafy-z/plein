import { test, expect, openRouteSheet } from './fixtures'
import type { Page, Route } from '@playwright/test'

// « Automatic » asks every country in reach. One of them down must cost its own
// stations only: the others are shown, the missing one is named, and nothing
// keeps the hole for a complete answer.

const PERPIGNAN = { lat: 42.6887, lng: 2.8948 }
const TOULOUSE = { lat: 43.6045, lng: 1.4442 }
const MADRID = { lat: 40.4168, lng: -3.7038 }

const DOWN = { status: 503, json: {} }

const frStation = (at: { lat: number; lng: number }) => ({
  json: {
    total_count: 1,
    results: [
      {
        id: '66000001',
        ville: 'Testville',
        adresse: '1 rue du Test',
        geom: { lat: at.lat, lon: at.lng },
        gazole_prix: '1.70',
      },
    ],
  },
})

/** France answers with one station, Spain is down until `recover()` */
async function stubSources(page: Page, at: { lat: number; lng: number }) {
  let spain = (r: Route) => r.fulfill(DOWN)
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/{ad,pt,osrm,valhalla}/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/fr/**', (r) => r.fulfill(frStation(at)))
  await page.route('**/proxy/es/**', (r) => spain(r))
  return {
    recover() {
      spain = (r) =>
        r.fulfill({
          json: { ResultadoConsulta: 'OK', Fecha: '23/12/2026 10:00:00', ListaEESSPrecio: [] },
        })
    },
  }
}

const notice = (page: Page) => page.getByTestId('fallback-banner')

test.describe('around Perpignan', () => {
  test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: PERPIGNAN } })

  test('the French stations stay, Spain is named and asked again', async ({ page }) => {
    const sources = await stubSources(page, PERPIGNAN)
    await page.goto('/')
    await expect(page.getByText(/^The (cheapest|best choice)/).first()).toBeVisible()
    await expect(notice(page)).toContainText(/No answer for: .*Spain/)

    // A reload does not take the stored area for a complete one
    const asked = page.waitForRequest('**/proxy/es/**')
    await page.reload()
    await asked
    await expect(notice(page)).toContainText(/No answer for: .*Spain/)

    sources.recover()
    await notice(page).getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText(/No answer for: .*Spain/)).toHaveCount(0)
    await expect(page.getByText(/^The (cheapest|best choice)/).first()).toBeVisible()
  })
})

test.describe('on the way to Madrid', () => {
  test.use({
    seed: { sourceId: 'auto', onboarded: true, lastFix: TOULOUSE, lastPos: TOULOUSE, startTankPct: 20 },
  })

  test('the plan is incomplete, not impossible', async ({ page }) => {
    const via = { lat: 43.4, lng: 1.1 }
    await stubSources(page, via)
    await page.route('**/proxy/osrm/route/**', (r) =>
      r.fulfill({
        json: {
          code: 'Ok',
          routes: [
            {
              distance: 1_800_000,
              duration: 60_000,
              geometry: {
                coordinates: [TOULOUSE, via, MADRID].map((p) => [p.lng, p.lat]),
              },
            },
          ],
        },
      }),
    )
    await page.goto(`/route/results?d=${MADRID.lat},${MADRID.lng}&dl=Madrid`)
    await openRouteSheet(page)
    await expect(page.getByTestId('corridor-missing')).toContainText(/no answer for: .*Spain/)
    await expect(page.getByTestId('plan-infeasible')).toHaveCount(0)
    await expect(page.getByText('Not enough range for this trip')).toHaveCount(0)
  })
})
