// A first visit has no position: the fix may be refused, unavailable, or
// simply still out. The map has to open on something, so it opens on the
// default area — but an area is not a person. Nothing may present that
// fallback as the user: no dot on it, and the recentre control stays plain
// ink, an invitation to locate rather than a state already reached.
import { test, expect, gotoMap, pickRoutePlace, unfold } from './fixtures'

/** The user dot is a Leaflet layer — its class is the only handle on it */
const USER_DOT = '.leaflet-marker-icon.user-dot'

/** Geolocation that never answers — the whole first load stays position-less */
async function stubPendingFix(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: () => {}, watchPosition: () => 0, clearWatch: () => {} },
    })
  })
}

/** Geolocation the user refuses */
async function stubRefusedFix(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_ok: PositionCallback, ko?: PositionErrorCallback) =>
          ko?.({ code: 1, message: 'denied' } as GeolocationPositionError),
        watchPosition: () => 0,
        clearWatch: () => {},
      },
    })
  })
}

/** Geolocation that gives up: permission stands, no fix this time (code 3) */
async function stubTimedOutFix(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_ok: PositionCallback, ko?: PositionErrorCallback) =>
          ko?.({ code: 3, message: 'timeout' } as GeolocationPositionError),
        watchPosition: () => 0,
        clearWatch: () => {},
      },
    })
  })
}

test('a fix that times out is not reported as location turned off', async ({ page }) => {
  await stubTimedOutFix(page)
  await page.goto('/')

  // The request ended: the control is back to the plain ask, nothing is busy
  await expect(page.getByRole('button', { name: 'Recentre on my position' })).toHaveAttribute(
    'data-locate-active',
    'false',
  )
  await expect(page.locator(USER_DOT)).toHaveCount(0)
  // …and no notice asks to turn on a permission that was never refused
  await expect(page.getByText(/turn location (back )?on/)).toHaveCount(0)

  await page.getByText('Settings', { exact: true }).click()
  await unfold(page, 'location')
  const row = page.getByRole('button', { name: /Device position/ })
  await expect(row).toContainText('no position found · retry')
  await expect(row).not.toContainText('denied')
})

test('a refused fix leaves the default area unclaimed', async ({ page }) => {
  await stubRefusedFix(page)
  await page.goto('/')

  await expect(page.getByRole('button', { name: 'Default position: Toulouse · turn location on' })).toBeVisible()
  await expect(page.getByText('The best choice in this area')).toBeVisible()
  await expect(page.locator(USER_DOT)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Recentre on my position' })).toHaveAttribute(
    'data-locate-active',
    'false',
  )
})

test('a fix still under way claims nothing either', async ({ page }) => {
  await stubPendingFix(page)
  await page.goto('/')

  const recentre = page.getByRole('button', { name: /Recentre on my position|Finding your position/ })
  await expect(recentre).toBeVisible()
  await expect(recentre).toHaveAttribute('data-locate-active', 'false')
  await expect(page.locator(USER_DOT)).toHaveCount(0)
})

// The address bar mirrors the zone the map shows (lib/mapUrl) — the one place
// a test can read « which area is on screen » without the Leaflet instance
const TOULOUSE = { lat: 43.6047, lng: 1.4442 }

function zoneCenter(page: import('@playwright/test').Page) {
  const ll = new URL(page.url()).searchParams.get('ll')?.split(',') ?? []
  return ll.length === 2 ? { lat: Number(ll[0]), lng: Number(ll[1]) } : null
}

/** Rough km between two points — « did it jump back » needs no better */
function kmApart(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  return Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180))
}

/**
 * The zone once it has stopped moving. A drag ends on Leaflet's pan inertia
 * and the circle's own glide, so the first readings after mouse.up are still
 * mid-flight — and the URL is written at most every MAP_URL_MIN_MS (500 ms),
 * so « unchanged once » proves nothing. Three quiet reads, 400 ms apart.
 */
async function settledZone(page: import('@playwright/test').Page) {
  let last = zoneCenter(page)
  let quiet = 0
  for (let i = 0; i < 40 && quiet < 3; i++) {
    await page.waitForTimeout(400)
    const now = zoneCenter(page)
    quiet = now != null && last != null && kmApart(now, last) < 0.02 ? quiet + 1 : 0
    last = now
  }
  expect(quiet, 'the map must come to rest').toBeGreaterThanOrEqual(3)
  return last!
}

test('asking for a fix does not yank the map onto the default area', async ({ page }) => {
  await stubPendingFix(page)
  await gotoMap(page)

  // Pan the zone off the default area, well above the phone's sheet
  const stage = (await page.locator('.leaflet-container').boundingBox())!
  const from = { x: stage.x + stage.width / 2, y: stage.y + stage.height * 0.35 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 16; i++) {
    await page.mouse.move(from.x - (240 * i) / 16, from.y - (160 * i) / 16)
    await page.waitForTimeout(20)
  }
  await page.mouse.up()
  const panned = await settledZone(page)
  expect(kmApart(panned, TOULOUSE)).toBeGreaterThan(1)

  // « Take me to me » with no position yet is only the ask: the fix is still
  // out, so there is nowhere to go — and the area panned to must stand.
  await page.getByRole('button', { name: /Recentre on my position|Finding your position/ }).click()
  expect(kmApart(await settledZone(page), panned)).toBeLessThan(0.5)
})

test('the route stage marks no user either', async ({ page }) => {
  await stubRefusedFix(page)
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()

  const recentre = page.getByTestId('route-recenter')
  await expect(recentre).toBeVisible()
  await expect(page.locator(USER_DOT)).toHaveCount(0)
  // The picto's center dot is what says « the view sits on you »
  await expect(recentre.locator('svg circle[r="2.1"]')).toHaveCount(0)
  // …and the departure field claims no more than the map does: « from
  // wherever I am » needs a place the user has been located in, so the field
  // reads as unset (its « From » placeholder) instead of naming the fallback
  // area « My position ».
  await expect(page.getByText('My position', { exact: true })).toHaveCount(0)
})

/** The departure field, open and waiting for a place */
const departureInput = (page: import('@playwright/test').Page) => page.getByPlaceholder('From')
const whereFrom = (page: import('@playwright/test').Page) =>
  page.getByRole('button', { name: 'Where are you leaving from?' })
const tripOnScreen = (page: import('@playwright/test').Page) =>
  page.getByText(/No fuel stop needed|Recommended stop/).first()

test('a destination picked without a position asks for the departure, which starts the trip', async ({
  page,
}) => {
  await stubRefusedFix(page)
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')

  await expect(departureInput(page)).toBeFocused()
  await expect(page.getByText(/Position unknown|Location is blocked/)).toHaveCount(0)
  // The destination just picked is a recent place, and no departure for it
  await expect(page.getByText('Recent', { exact: true })).toHaveCount(0)
  await expect(page.getByTestId('search-suggestions').getByText('Bordeaux centre')).toHaveCount(0)

  await pickRoutePlace(page, 'from', 'Toulouse', 'Toulouse Capitole')
  await expect(tripOnScreen(page)).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/dl=Bordeaux/)
})

test('leaving the departure keeps the destination, and the form asks again', async ({ page }) => {
  await stubRefusedFix(page)
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(departureInput(page)).toBeFocused()

  if (page.viewportSize()!.width < 960) await page.goBack()
  else await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/dl=Bordeaux/)
  await whereFrom(page).click()
  await expect(departureInput(page)).toBeFocused()
})

test('the trip waits on the form for the answer to the browser, and starts by itself', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) => {
          window.addEventListener('grant-fix', () =>
            ok({
              coords: { latitude: 43.6047, longitude: 1.4442, accuracy: 20 },
              timestamp: Date.now(),
            } as GeolocationPosition),
          )
        },
        watchPosition: () => 0,
        clearWatch: () => {},
      },
    })
  })
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')

  // The search is closed, and the button of the form turns
  await expect(page.getByRole('status', { name: /^Finding your position/ })).toBeVisible()
  await expect(page.getByTestId('search-suggestions')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('grant-fix')))
  await expect(tripOnScreen(page)).toBeVisible({ timeout: 30_000 })
})

test('naming a departure is the way out of having no position', async ({ page }) => {
  await stubRefusedFix(page)
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()

  await pickRoutePlace(page, 'from', 'Toulouse', 'Toulouse Capitole')
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  // Whether the tank covers the trip or not, a result stands — the departure
  // is a named place now, so nothing is being claimed about the user
  await expect(
    page.getByText(/No fuel stop needed|Recommended stop/).first(),
  ).toBeVisible({ timeout: 30_000 })
})

test.describe('a device located before', () => {
  // Geolocation answered in a past session, and the map has since been moved
  // elsewhere: the dot belongs on the FIX, never on the area being looked at.
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      geoGranted: true,
      lastFix: { lat: 43.6047, lng: 1.4442 },
      lastPos: { lat: 43.6047, lng: 1.4442 },
    },
  })

  test('keeps its last known position on screen', async ({ page }) => {
    await stubRefusedFix(page)
    await page.goto('/')

    await expect(page.getByRole('button', { name: 'Last known position · turn location back on' })).toBeVisible()
    await expect(page.locator(USER_DOT)).toHaveCount(1)
  })

  test('keeps the permission it was granted through a timeout', async ({ page }) => {
    await stubTimedOutFix(page)
    await page.goto('/')

    // The last fix stays on screen, with no claim that location is off
    await expect(page.locator(USER_DOT)).toHaveCount(1)
    await expect(page.getByText(/turn location (back )?on/)).toHaveCount(0)

    await page.getByText('Settings', { exact: true }).click()
    await unfold(page, 'location')
    await expect(page.getByRole('button', { name: /Device position/ })).toContainText(
      'no position found · retry',
    )
    // `geoGranted` is what holds the next boot's first load for the fix: a
    // request that merely ran out of time must not clear it
    const granted = await page.evaluate(
      () => JSON.parse(localStorage.getItem('plein.settings.v1') ?? '{}').geoGranted,
    )
    expect(granted).toBe(true)
  })
})

test('a tap on location that the browser blocks says where to allow it', async ({ page }) => {
  await stubRefusedFix(page)
  const blocked = page.getByRole('status').getByText(/^Location is blocked: allow it/)
  await gotoMap(page)
  // Nobody asked at launch: nothing is said
  await expect(blocked).toHaveCount(0)

  await page.getByRole('button', { name: 'Recentre on my position' }).click()
  await expect(blocked).toBeVisible()
  // Read whole, and off the button of the zone
  expect(await blocked.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const toast = (await blocked.boundingBox())!
  const go = (await page.getByRole('button', { name: /^Go there/ }).first().boundingBox())!
  const apart =
    toast.y + toast.height <= go.y ||
    toast.y >= go.y + go.height ||
    toast.x >= go.x + go.width ||
    toast.x + toast.width <= go.x
  expect(apart).toBe(true)

  await page.goto('/settings')
  await unfold(page, 'location')
  await expect(page.getByText('blocked: allow it in your browser settings')).toBeVisible()
  await expect(page.getByText('Turn on', { exact: true })).toHaveCount(0)
})
