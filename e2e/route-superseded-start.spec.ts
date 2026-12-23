import { test, expect, pickRoutePlace, GEOPF_ADDRESS } from './fixtures'

// Starting a trip can wait for a geocoder: a departure typed and never picked
// is looked up then. Whatever the user does during that wait is newer than the
// start, so it wins: another destination computes its own trip, and leaving
// the route leaves it for good.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const PLACES: Record<string, { label: string; lng: number; lat: number }> = {
  alb: { label: 'Albi', lng: 2.148, lat: 43.928 },
  bor: { label: 'Bordeaux', lng: -0.5792, lat: 44.8378 },
  nan: { label: 'Nantes', lng: -1.5536, lat: 47.2184 },
}

test.use({ seed: { sourceId: 'fr', onboarded: true, lastFix: TOULOUSE } })

/** Answers the geocoder, holding « Albi » back until `release()`; collects the routed trips */
async function mockTrip(page: import('@playwright/test').Page) {
  let release = () => {}
  let holding = false
  const released = new Promise<void>((resolve) => (release = resolve))
  const routed: string[] = []
  await page.route('**/brands-fr.json', (r) =>
    r.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: 0, results: [] } }))
  await page.route(GEOPF_ADDRESS, async (r) => {
    const q = (new URL(r.request().url()).searchParams.get('q') ?? '').toLowerCase()
    if (q.startsWith('alb') && holding) await released
    const p = PLACES[q.slice(0, 3)]
    const features = p
      ? [
          {
            geometry: { coordinates: [p.lng, p.lat] },
            properties: { label: p.label, context: 'France', type: 'municipality' },
          },
        ]
      : []
    await r.fulfill({ json: { type: 'FeatureCollection', features } }).catch(() => {})
  })
  await page.route('**/proxy/osrm/**', (r) => {
    const path = decodeURIComponent(new URL(r.request().url()).pathname)
    if (path.includes('/route/')) routed.push(path)
    return r.fulfill({
      json: {
        code: 'Ok',
        routes: [
          {
            distance: 300_000,
            duration: 9_000,
            geometry: { coordinates: [[2.148, 43.928], [0, 45.5], [-1.5536, 47.2184]] },
          },
        ],
      },
    })
  })
  return { routed, release: () => release(), hold: () => (holding = true) }
}

/** « Albi » typed as the departure and left unpicked, then « Bordeaux » picked */
async function startFromTypedAlbi(
  page: import('@playwright/test').Page,
  trip: Awaited<ReturnType<typeof mockTrip>>,
) {
  await page.goto('/route')
  await expect(page.getByTestId('route-endpoint-to')).toBeVisible()
  trip.hold()
  const phone = (await page.getByPlaceholder('From').count()) === 0
  if (phone) {
    await page.getByRole('button', { name: 'Departure', exact: true }).click()
  }
  await page.getByPlaceholder('From').fill('Albi')
  if (phone) await page.goBack()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux')
  await expect(page.locator('.spin').first()).toBeVisible()
}

test('a destination picked while the departure is looked up is the trip computed', async ({
  page,
}) => {
  const trip = await mockTrip(page)
  await startFromTypedAlbi(page, trip)
  await pickRoutePlace(page, 'to', 'Nantes', 'Nantes')
  trip.release()

  await expect(page.getByText('Albi → Nantes').first()).toBeVisible({ timeout: 15_000 })
  await expect(page).toHaveURL(/d=47\.2184,-1\.5536&dl=Nantes/)
  expect(trip.routed).toHaveLength(1)
  expect(trip.routed[0]).toContain('2.148,43.928;-1.5536,47.2184')
})

test('a trip still being looked up does not bring back a user who left', async ({ page }) => {
  const trip = await mockTrip(page)
  await startFromTypedAlbi(page, trip)
  // What the search still covers is closed first: the phone's full screen, the
  // departure's list on a window
  await page.getByRole('button', { name: /^(Close the search|Back to the map)$/ }).first().click()
  await page.getByText('Favorites', { exact: true }).click()
  await expect(page).toHaveURL(/\/favorites$/)
  const url = page.url()
  trip.release()

  // The run had everything it needed from here: a second is ample for it to
  // come back on screen
  await page.waitForTimeout(1_000)
  expect(page.url()).toBe(url)
  expect(trip.routed).toEqual([])

  // The form is as it was left, and starts the trip when asked
  await page.getByText('Route', { exact: true }).click()
  await page.getByRole('button', { name: 'Compare the stations along the route' }).click()
  await expect(page.getByText('Albi → Bordeaux').first()).toBeVisible({ timeout: 15_000 })
})
