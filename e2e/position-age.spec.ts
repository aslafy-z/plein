import { test, expect, gotoMap, pickRoutePlace, openRouteSheet } from './fixtures'

// A position is only the user's for a while. The app asks again when it comes
// back to the foreground with an old one, says so when it could not get a
// better one, and never prompts for a permission it does not already hold.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const LYON = { lat: 45.764, lng: 4.8357 }
const OLD_NOTICE = 'Last known position · tap to refresh'

declare global {
  interface Window {
    /** What the mocked device answers next: a position, a failure, or silence */
    __pos: { lat: number; lng: number } | 'timeout' | 'silent'
    __asks: number
  }
}

type Page = import('@playwright/test').Page

async function mockDevice(page: Page, start: Window['__pos']) {
  await page.addInitScript((pos) => {
    window.__pos = pos
    window.__asks = 0
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback, ko?: PositionErrorCallback) => {
          window.__asks++
          const now = window.__pos
          if (now === 'silent') return
          if (now === 'timeout') {
            ko?.({ code: 3, message: 'timeout' } as GeolocationPositionError)
            return
          }
          ok({
            coords: { latitude: now.lat, longitude: now.lng, accuracy: 12 },
            timestamp: Date.now(),
          } as GeolocationPosition)
        },
        watchPosition: () => 0,
        clearWatch: () => {},
      },
    })
  }, start)
}

const setDevice = (page: Page, pos: Window['__pos']) =>
  page.evaluate((p) => {
    window.__pos = p
  }, pos)
const asks = (page: Page) => page.evaluate(() => window.__asks)
const savedFixLat = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1') ?? '{}').lastFix?.lat)
const toForeground = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

test.describe('coming back to the foreground', () => {
  test.use({
    seed: { sourceId: 'demo', onboarded: true, geoGranted: true, lastPos: TOULOUSE, lastFix: TOULOUSE },
  })

  test('two hours later, the position is asked for again', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await page.clock.install()
    await mockDevice(page, TOULOUSE)
    await gotoMap(page)
    await expect.poll(() => asks(page)).toBeGreaterThan(0)
    const before = await asks(page)

    // A glance away is not worth a request
    await page.clock.fastForward('01:00')
    await toForeground(page)
    expect(await asks(page)).toBe(before)

    await setDevice(page, LYON)
    await page.clock.fastForward('02:00:00')
    await toForeground(page)
    await expect.poll(() => savedFixLat(page)).toBe(LYON.lat)
    // The zone was following the user: it follows them there
    await expect.poll(() => new URL(page.url()).searchParams.get('ll')).toMatch(/^45\.76/)
    await expect(page.getByRole('button', { name: OLD_NOTICE })).toHaveCount(0)
  })

  test('a searched area stays where it is', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await page.clock.install()
    await mockDevice(page, TOULOUSE)
    await page.goto('/?ll=44.8378,-0.5792&z=12')
    await expect.poll(() => savedFixLat(page)).toBe(TOULOUSE.lat)
    await expect.poll(() => asks(page)).toBeGreaterThan(0)

    await setDevice(page, LYON)
    await page.clock.fastForward('02:00:00')
    await toForeground(page)
    await expect.poll(() => savedFixLat(page)).toBe(LYON.lat)
    await page.clock.runFor(1_000)
    expect(new URL(page.url()).searchParams.get('ll')).toBe('44.8378,-0.5792')
  })

  test('a permission that would prompt is left alone', async ({ page }) => {
    await page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions)
      navigator.permissions.query = (d) =>
        d.name === 'geolocation'
          ? Promise.resolve({ state: 'prompt' } as PermissionStatus)
          : query(d)
    })
    await page.clock.install()
    await mockDevice(page, TOULOUSE)
    await gotoMap(page)
    const before = await asks(page)

    await page.clock.fastForward('02:00:00')
    await toForeground(page)
    // Not refreshed, so it is said to be old instead
    await expect(page.getByRole('button', { name: OLD_NOTICE })).toBeVisible()
    expect(await asks(page)).toBe(before)
  })
})

test.describe('a user at home whose last search was in another town', () => {
  test.use({
    seed: { sourceId: 'demo', onboarded: true, geoGranted: true, lastPos: LYON, lastFix: TOULOUSE },
  })

  test('a late position brings the zone home', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await page.clock.install()
    await mockDevice(page, 'timeout')
    await page.goto('/')
    await expect.poll(() => asks(page)).toBeGreaterThan(0)
    await expect.poll(() => new URL(page.url()).searchParams.get('ll')).toMatch(/^45\.76/)

    await setDevice(page, TOULOUSE)
    await toForeground(page)
    await expect.poll(() => new URL(page.url()).searchParams.get('ll')).toMatch(/^43\.60/)
  })

  test('a late position leaves the area of a link alone', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await page.clock.install()
    await mockDevice(page, 'timeout')
    await page.goto('/?ll=44.8378,-0.5792&z=12')
    await expect.poll(() => asks(page)).toBeGreaterThan(0)
    const before = await asks(page)

    await setDevice(page, TOULOUSE)
    await toForeground(page)
    await expect.poll(() => asks(page)).toBeGreaterThan(before)
    await page.clock.runFor(1_000)
    expect(new URL(page.url()).searchParams.get('ll')).toBe('44.8378,-0.5792')
  })
})

test.describe('a fix from last week', () => {
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      geoGranted: true,
      lastPos: TOULOUSE,
      lastFix: TOULOUSE,
      lastFixAt: Date.now() - 7 * 24 * 3600_000,
    },
  })

  test('is shown as the last known position when the device has no better one', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['geolocation'])
    await mockDevice(page, 'timeout')
    await gotoMap(page)
    const notice = page.getByRole('button', { name: OLD_NOTICE })
    await expect(notice).toBeVisible()

    await setDevice(page, TOULOUSE)
    await notice.click()
    await expect(notice).toHaveCount(0)
  })

  test('a trip from « My position » waits for a fresh one', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await mockDevice(page, 'timeout')
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()

    // The user is in Lyon by now: Nantes is 644 km from there on the demo
    // router, 581 km from last week's Toulouse
    await setDevice(page, LYON)
    await pickRoutePlace(page, 'to', 'Nantes', 'Nantes')
    // The sheet changes content once the trip starts, up to 4 s from now
    await expect(page).toHaveURL(/\/route\/results/, { timeout: 10_000 })
    await openRouteSheet(page)
    await expect(page.getByText(/644\skm ·/).first()).toBeVisible({ timeout: 30_000 })
  })

  test('…but not for ever', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await mockDevice(page, 'timeout')
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()

    await setDevice(page, 'silent')
    await pickRoutePlace(page, 'to', 'Nantes', 'Nantes')
    // The wait shows, also under the phone's full-screen search
    await expect(page.getByRole('status', { name: 'Finding your position…' }).last()).toBeVisible()
    // The sheet changes content once the trip starts, up to 4 s from now
    await expect(page).toHaveURL(/\/route\/results/, { timeout: 10_000 })
    await openRouteSheet(page)
    await expect(page.getByText(/581\skm ·/).first()).toBeVisible({ timeout: 30_000 })
  })
})
