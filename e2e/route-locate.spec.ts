import { test, expect, desktopOnly, gotoMap, pickRoutePlace } from './fixtures'

// The route stage is the same map as the zone tab's, so it marks where the
// user stands the same way (the dot lib/userDot builds for both) and offers
// the same way back to it. What is route-specific is the MEANING: this map has
// no search area, so its recenter control moves the view and nothing else —
// the trip stays whatever the endpoint fields say.

/** The locate picto fills its center dot only when the view sits on the user */
const centeredDot = (page: import('@playwright/test').Page) =>
  page.getByTestId('route-recenter').locator('svg circle[r="2.1"]')

// The runner's Chromium never answers a fix, and the control would then sit on
// its « locating » spinner for the whole test (geolocation-loading.spec.ts is
// where that wait is pinned). Hand it an instant one, on the position the app
// defaults to anyway, so nothing moves under the assertions below.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({
            coords: { latitude: 43.6047, longitude: 1.4442, accuracy: 20 },
            timestamp: Date.now(),
          } as GeolocationPosition),
        watchPosition: () => 0,
        clearWatch: () => {},
      },
    })
  })
})

test('the route map shows where the user is, and takes the view back to them', async ({
  page,
}) => {
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()

  const recenter = page.getByTestId('route-recenter')
  await expect(recenter).toBeVisible()

  // The « you are here » dot, by the class both maps put on it for exactly
  // this (USER_DOT_CLASS) — its halo tone is a styling detail that moves
  await expect(page.locator('.leaflet-marker-icon.user-dot')).toBeVisible()

  // The setup framing is the search area's, which is the user's position until
  // they search elsewhere: the view sits on them and the control says so
  await expect(centeredDot(page)).toHaveCount(1)

  // The entry fit may still be flying: Leaflet swallows any drag that starts
  // while the map pane wears leaflet-zoom-anim (Draggable#_onDown bails on
  // that class), so on a fast machine the pan below would silently do nothing
  // and the dot would rightly stay lit. Let the flight land first.
  await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/)

  // Pan the user out of the center — the control stops claiming otherwise
  const stage = await page.locator('.leaflet-container').boundingBox()
  expect(stage).not.toBeNull()
  const cx = stage!.x + stage!.width / 2
  const cy = stage!.y + stage!.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx - 260, cy - 180, { steps: 12 })
  await page.mouse.up()
  await expect(centeredDot(page)).toHaveCount(0)

  // …and takes the view back
  await recenter.click()
  await expect(centeredDot(page)).toHaveCount(1)
})

test.describe('window', () => {
  desktopOnly('a finger pinches')

  test('the buttons zoom on the trip', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()
    await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
    await expect(page.locator('[data-trip-end="to"]')).toBeVisible()
    /** Pixels between the two ends of the trip */
    const span = () =>
      page.evaluate(() => {
        const [a, b] = ['from', 'to'].map((k) =>
          document.querySelector(`[data-trip-end="${k}"]`)!.getBoundingClientRect(),
        )
        return Math.hypot(a.x - b.x, a.y - b.y)
      })
    // A click during a flight is dropped
    const landed = () =>
      expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/)
    await landed()
    // The view starts on the departure, then takes in the whole trip
    let before = NaN
    await expect(async () => {
      const last = before
      before = await span()
      expect(before).toBe(last)
    }).toPass({ intervals: [500] })
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
    await expect.poll(async () => (await span()) / before).toBeLessThan(0.75)
    await landed()
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect.poll(async () => (await span()) / before).toBeGreaterThan(0.95)
  })
})
