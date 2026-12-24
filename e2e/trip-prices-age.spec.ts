import { test, expect, openRouteSheet } from './fixtures'
import type { Page, Route } from '@playwright/test'

// A trip stays open for hours. On the way back to it its prices are read again,
// under the same stops; when they cannot be, it says how old they are.

const TOULOUSE = { lat: 43.6045, lng: 1.4442 }
const BORDEAUX = { lat: 44.8378, lng: -0.5792 }
const TRIP = `/route/results?a=${TOULOUSE.lat},${TOULOUSE.lng}&al=Toulouse&d=${BORDEAUX.lat},${BORDEAUX.lng}&dl=Bordeaux&f=diesel&tp=20&t=50&c=6.5`
const DOWN = { status: 503, json: {} }

test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'diesel' } })

/** Two stations on the road, at the prices last set. Counts the requests. */
async function stubs(page: Page) {
  const at = (t: number) => ({
    lat: TOULOUSE.lat + (BORDEAUX.lat - TOULOUSE.lat) * t,
    lon: TOULOUSE.lng + (BORDEAUX.lng - TOULOUSE.lng) * t,
  })
  const row = (id: string, t: number, price: string) => ({
    id, ville: `Ville${id.slice(-1)}`, adresse: '1 rue du Test', geom: at(t), gazole_prix: price,
  })
  const source = { price: '1.70', down: false, asked: 0 }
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
  await page.route('**/proxy/fr/**', (r: Route) => {
    source.asked++
    return r.fulfill(
      source.down
        ? DOWN
        : { json: { total_count: 2, results: [row('31000001', 0.25, source.price), row('31000002', 0.5, '1.90')] } },
    )
  })
  return source
}

const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const stop = (page: Page) => page.getByTestId('plan-stop')
const age = (page: Page) => page.getByTestId('trip-freshness')

test('the prices are read again on the way back, under the stop that was picked', async ({ page }) => {
  await page.clock.install()
  const source = await stubs(page)
  await page.goto(TRIP)
  await openRouteSheet(page)
  await expect(stop(page)).toContainText('1.70')
  await page.getByRole('button', { name: /^Keep/ }).first().click()

  // A moment away asks nothing
  const asked = source.asked
  await page.clock.fastForward('05:00')
  await comeBack(page)
  await page.waitForTimeout(300)
  expect(source.asked).toBe(asked)

  source.price = '1.95'
  await page.clock.fastForward('08:00:00')
  await comeBack(page)
  await expect(stop(page).filter({ hasText: '1.95' })).toHaveCount(1)
  await expect(stop(page).first()).toHaveAttribute('data-station-id', /31000001/)
  await expect(age(page)).toHaveCount(0)
})

test('it says how old they are when they cannot be read again', async ({ page }) => {
  await page.clock.install()
  const source = await stubs(page)
  await page.goto(TRIP)
  await openRouteSheet(page)
  await expect(stop(page)).toContainText('1.70')

  source.down = true
  await page.clock.fastForward('02:00:00')
  await comeBack(page)
  await expect(age(page).first()).toContainText(/not refreshed · 2 hr/)
  await expect(stop(page)).toContainText('1.70')

  source.down = false
  source.price = '1.65'
  await age(page).first().getByRole('button', { name: 'Reload the prices' }).click()
  await expect(stop(page)).toContainText('1.65')
  await expect(age(page)).toHaveCount(0)
})
