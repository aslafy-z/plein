import { test, expect, expectTrip, openRouteSheet, pickRoutePlace } from './fixtures'
import type { Page } from '@playwright/test'

// The stops added by hand are in the address of the trip: a page loaded again
// (a phone drops it behind the navigation app), a trip taken up again and a
// shared one all keep them.

const TRIP =
  '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux&f=diesel&m=balanced&v=car&t=50&c=6.5&tp=100&ap=10'

test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel' } })

const stops = (page: Page) => page.getByTestId('plan-stop')
const stopsInAddress = (page: Page) => new URL(page.url()).searchParams.get('s')

async function openTrip(page: Page, url = TRIP) {
  await page.goto(url)
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
}

/** The road geometry as Valhalla sends it, from [lng, lat] points */
function polyline6(points: number[][]): string {
  let last = [0, 0]
  return points
    .map(([lng, lat]) => {
      const now = [Math.round(lat * 1e6), Math.round(lng * 1e6)]
      const step = now.map((v, i) => v - last[i])
      last = now
      return step
        .map((d) => {
          let v = d < 0 ? ~(d << 1) : d << 1
          let out = ''
          for (; v >= 0x20; v >>= 5) out += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
          return out + String.fromCharCode(v + 63)
        })
        .join('')
    })
    .join('')
}

/** The full tank needs no stop: the one in the plan is the one added */
async function addStop(page: Page, count: number) {
  await page.getByRole('button', { name: /^Add .+ to the trip$/ }).first().click()
  await expect(stops(page)).toHaveCount(count)
}

test('a stop added stays when the page is loaded again, one removed does not come back', async ({ page }) => {
  await openTrip(page)
  await expect(stops(page)).toHaveCount(0)
  await addStop(page, 1)
  await expect.poll(() => stopsInAddress(page)).not.toBeNull()

  await page.reload()
  await openRouteSheet(page)
  await expect(stops(page)).toHaveCount(1, { timeout: 30_000 })
  await expect(stops(page)).toContainText('Kept')

  await stops(page).getByRole('button', { name: /^Kept: / }).click()
  await expect(stops(page)).toHaveCount(0)
  await expect.poll(() => stopsInAddress(page)).toBeNull()
  await page.reload()
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  await expect(page.getByTestId('plan-direct')).toBeVisible()
  await expect(stops(page)).toHaveCount(0)
})

test.describe('from « My position »', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel', lastFix: { lat: 43.6047, lng: 1.4442 } } })
  const FROM_HERE = TRIP.replace('a=43.6047,1.4442&al=Toulouse&', '')
  const compute = async (page: Page) => {
    await page.getByRole('button', { name: 'Compare the stations along the route' }).click()
    await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  }

  async function editAndReload(page: Page) {
    await openTrip(page, FROM_HERE)
    await addStop(page, 1)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(page).toHaveURL(/\/route\?/)
    await expect.poll(() => stopsInAddress(page)).not.toBeNull()
    await page.reload()
  }

  test('a stop stays when the form is loaded again, then computed', async ({ page }) => {
    await editAndReload(page)
    const added = stopsInAddress(page)
    await compute(page)
    await openRouteSheet(page)
    await expect(stops(page)).toHaveCount(1)
    expect(stopsInAddress(page)).toBe(added)
  })

  test('another destination named after that load empties them', async ({ page }) => {
    await editAndReload(page)
    await pickRoutePlace(page, 'to', 'Montpellier', 'Montpellier')
    await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => stopsInAddress(page)).toBeNull()
  })
})

test('a station the trip does not have leaves its address', async ({ page }) => {
  await openTrip(page, `${TRIP}&s=fr-99999999`)
  await expect(page.getByTestId('plan-direct')).toBeVisible()
  await expect.poll(() => stopsInAddress(page)).toBeNull()
})

test('the last trip comes back with its stop', async ({ page }) => {
  await openTrip(page)
  await addStop(page, 1)
  const lastTrip = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).lastTrip?.query ?? '')
  await expect.poll(lastTrip).toContain('&s=')

  await page.goto('/route')
  await page.getByTestId('last-trip').getByRole('button', { name: /Resume/ }).click()
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await openRouteSheet(page)
  await expect(stops(page)).toHaveCount(1, { timeout: 30_000 })
})

test('Back leaves the trip at once, whatever was added', async ({ page }) => {
  await page.goto('/favorites')
  await expect(page).toHaveURL(/\/favorites/)
  await openTrip(page)
  await addStop(page, 1)
  await addStop(page, 2)
  await expect.poll(() => stopsInAddress(page)).toContain(',')
  await page.goBack()
  await expect(page).toHaveURL(/\/favorites/)
})

test.describe('between two roads', () => {
  test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'diesel' } })

  test('a stop the road leaves out for a moment comes back with that road', async ({ page }) => {
    const FROM = [1.4442, 43.6047]
    const TO = [1.4442, 45.0047]
    const station = (id: string, ville: string, lon: number) => ({
      id, ville, adresse: '1 rue du Test', geom: { lat: 44.2, lon }, gazole_prix: '1.60',
    })
    // The road without tolls goes round by the east: each road has its station
    const road = station('46000001', 'Cahors', FROM[0])
    const other = station('12000001', 'Rodez', FROM[0] + 1)
    await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
    await page.route('**/proxy/valhalla/**', (r) =>
      r.request().url().includes('sources')
        ? r.fulfill({ status: 503, json: {} })
        : r.fulfill({
            json: {
              trip: {
                summary: { length: 230, time: 11_000 },
                legs: [{ shape: polyline6([FROM, [other.geom.lon, other.geom.lat], TO]) }],
              },
            },
          }),
    )
    await page.route('**/proxy/osrm/table/**', (r) => r.fulfill({ status: 503, json: {} }))
    await page.route('**/proxy/osrm/route/**', (r) =>
      r.fulfill({
        json: {
          code: 'Ok',
          routes: [{ distance: 160_000, duration: 6000, geometry: { type: 'LineString', coordinates: [FROM, TO] } }],
        },
      }),
    )
    await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: 2, results: [road, other] } }))
    await openTrip(
      page,
      `/route/results?a=${FROM[1]},${FROM[0]}&al=Toulouse&d=${TO[1]},${TO[0]}&dl=Brive&f=diesel&t=50&c=6.5&tp=100&ap=10`,
    )
    await addStop(page, 1)
    await expect.poll(() => stopsInAddress(page)).toBe('fr-46000001')

    const changeTolls = async () => {
      await page.getByRole('button', { name: 'Edit', exact: true }).click()
      await page.getByRole('button', { name: 'No tolls' }).click()
      await page.getByRole('button', { name: 'Compare the stations along the route' }).click()
      await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
    }
    await changeTolls()
    await expect(page.getByText('230 km').first()).toBeVisible()
    await expect(stops(page)).toHaveCount(0)
    await changeTolls()
    await expect(stops(page)).toHaveCount(1, { timeout: 30_000 })
  })
})
