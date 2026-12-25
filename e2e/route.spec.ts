import { test, expect, closeRouteSheet, gotoMap, openRouteSheet, pickRoutePlace, tripForm } from './fixtures'

// A 20 % departure tank forces a plan on the Toulouse → Bordeaux demo
// corridor, so the whole flow — plan card, tour, fiche, history — has a
// planned stop to hang off. lastFix: the trip departs from « My position »,
// which needs a position the app actually has (the runner's Chromium never
// grants a fix, and without one the departure is unset).
test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
    startTankPct: 20,
  },
})

test('route comparison: map-first shell, tour, station detail and history', async ({ page }) => {
  await gotoMap(page)

  // ── The route shows the map from the first frame, form floating over it ──
  await page.getByText('Route', { exact: true }).click()
  await expect(page.locator('[aria-label="Map of the route"]')).toBeVisible()
  const cta = tripForm(page)
  await expect(cta).toBeVisible()

  // ── Compute a route: the seeded fix IS Toulouse, so pick a real
  // destination through the shared search field — picking submits ──
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')

  // ── Results in the same shell: planned stop, corridor map still up ──
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[aria-label="Map of the route"]')).toBeVisible()
  await openRouteSheet(page)
  await expect(page.getByText(/L to buy/).first()).toBeVisible()

  // strategy switch → the plan recomputes. « Lowest price » stops at the same
  // pump as « Best trade-off » here: one option stands for both
  await expect(page.getByText('Lowest price')).toHaveCount(0)
  await page.getByText('Least detour').click()
  await expect(page.getByText('Recommended stop').first()).toBeVisible()

  // The trip CTA on the bottom edge hands Maps the whole plan — its stop
  // included before anything is pinned
  const startTrip = page.getByTestId('route-start-trip')
  await expect(startTrip).toHaveText('Start the trip · 1 stop')
  // keep the planned stop: the button says so, the trip has the same one stop
  const stop = page.getByTestId('plan-stop')
  await stop.getByRole('button', { name: /^Keep this stop: / }).click()
  await expect(stop.getByRole('button', { name: /^Kept: / })).toHaveText('Kept')
  await expect(stop).toContainText('Chosen stop')
  await expect(page.getByText('Recommended stop')).toHaveCount(0)
  await expect(startTrip).toHaveText('Start the trip · 1 stop')
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] }
    w.__opened = []
    window.open = (url?: string | URL) => {
      w.__opened.push(String(url))
      return null
    }
  })
  await startTrip.click()
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toContain('google.com/maps/dir/')
  expect(opened[0]).toContain('&waypoints=')
  // « My position » departs from wherever the maps app locates the user,
  // not from the fix the trip was computed on
  expect(opened[0]).not.toContain('origin=')

  // ── Station detail from the planned stop ──
  await page.getByTestId('stop-station').first().click()
  // « Services » is the fiche section both arrangements render — the desktop
  // fiche has no mini-map
  await expect(page.getByText('Services')).toBeVisible()
  await expect(page.getByText(/Upd\. .+ ago/).first()).toBeVisible()
  // Desktop: the fiche stacks INSIDE the route panel — the reader stays in
  // the route view, corridor map up (a phone shows the fiche full screen)
  if ((await page.getByTestId('route-panel').count()) > 0) {
    await expect(page.locator('[aria-label="Map of the route"]')).toBeVisible()
  }
  await page.goBack()

  // ── One place history: the destination picked in the route search is
  // offered back by the MAP's search ──
  await page.getByText('Map', { exact: true }).click()
  await page.getByLabel('Search a place').click()
  const suggestions = page.getByTestId('search-suggestions')
  await expect(suggestions.getByText('Recent')).toBeVisible()
  await expect(suggestions.getByText('Bordeaux centre')).toBeVisible()
})

test('a trip dropped by another avoid option does not come back with Back', async ({ page }) => {
  await page.goto('/route/results?d=44.8378,-0.5792&dl=Bordeaux')
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'No tolls' }).click()
  await page.goBack()

  // The address names the option: the trip computed without it is gone
  await expect(page).toHaveURL(/x=toll/)
  await expect(page.getByRole('button', { name: 'Compare the stations along the route' })).toBeVisible()
  await expect(page.getByTestId('route-start-trip')).toHaveCount(0)
})

test('another vehicle asks for the trip to be computed again', async ({ page }) => {
  await page.goto('/route/results?d=44.8378,-0.5792&dl=Bordeaux')
  const trip = page.getByTestId('route-start-trip')
  await expect(trip).toBeVisible({ timeout: 30_000 })
  const choose = async (vehicle: string) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: vehicle, exact: true }).click()
    await page.getByRole('button', { name: 'Route', exact: true }).click()
  }

  // The one already chosen changes nothing
  await choose('Car')
  await expect(trip).toBeVisible()

  await choose('Motorcycle')
  await expect(page.getByRole('button', { name: 'Compare the stations along the route' })).toBeVisible()
  await expect(trip).toHaveCount(0)
})

test.describe('with a full tank', () => {
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      lastFix: { lat: 43.6047, lng: 1.4442 },
      startTankPct: 100,
    },
  })

  test('a stop added without need says what the tank still takes', async ({ page }) => {
    await page.goto('/route/results?d=44.8378,-0.5792&dl=Bordeaux')
    await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
    await openRouteSheet(page)
    await page.getByRole('button', { name: /^Add .+ to the trip$/ }).first().click()

    await expect(page.getByTestId('plan-stop')).toContainText(/≈ [\d.]+\sL to fill up · [\d.]+\s€/)
    await closeRouteSheet(page)
    await expect(page.getByText('Chosen stop').first()).toBeVisible()
    await expect(page.getByText(/≈ 0\.0\sL/)).toHaveCount(0)
  })
})
