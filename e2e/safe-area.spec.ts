import { test, expect, phoneOnly, gotoMap } from './fixtures'

// An installed iPhone draws the page under its status bar. Everything a thumb
// or an eye needs has to start below it.

phoneOnly()
test.skip(({ browserName }) => browserName !== 'chromium', 'only Chromium can be given an inset')

const INSET = 59

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
  },
})

test.beforeEach(async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: INSET, bottom: 34 } })
})

const top = async (l: import('@playwright/test').Locator) => {
  await expect(l).toBeVisible({ timeout: 15_000 })
  return (await l.boundingBox())!.y
}

test('the top of every screen clears the status bar', async ({ page }) => {
  await gotoMap(page)
  const search = page.getByText('Search a place or a route…').first()
  expect(await top(search)).toBeGreaterThanOrEqual(INSET)

  await page.getByText('Route', { exact: true }).click()
  expect(await top(page.getByText('My position').first())).toBeGreaterThanOrEqual(INSET)
  await page.getByText('Favorites', { exact: true }).click()
  expect(await top(page.getByText('Favorites', { exact: true }).first())).toBeGreaterThanOrEqual(INSET)

  await page.goto('/station/su')
  for (const name of ['Back', 'Share the station', 'Add to favorites'])
    expect(await top(page.getByRole('button', { name })), name).toBeGreaterThanOrEqual(INSET)
})

test.describe('under a notice bar', () => {
  test.use({ expectedErrors: /dynamically imported module|error occurred in/ })

  /** Distance between the bottom of the bar on screen and what follows it */
  const gap = async (page: import('@playwright/test').Page, next: import('@playwright/test').Locator) => {
    const bar = (await page.locator('.app-bar:not(:empty)').boundingBox())!
    return (await top(next)) - (bar.y + bar.height)
  }

  test.describe('with the prices unavailable', () => {
    test.use({ seed: { sourceId: 'fr', onboarded: true } })

    test('the source notice does too', async ({ page }) => {
      await page.route('**/proxy/fr/**', (route) => route.abort())
      // With no station loaded, the map says it in the zone card instead
      await page.goto('/favorites')
      const text = page.getByText(/^Live source unavailable/)
      expect(await top(text)).toBeGreaterThanOrEqual(INSET)
      expect(await gap(page, page.getByRole('heading', { name: 'Favorites' }))).toBeLessThan(INSET)
    })
  })

  test('the bar takes the inset for what sits below it', async ({ page }) => {
    // The shortest way to a bar on the demo data: a lazy part that fails
    await page.route('**/components/DebugOverlay*', (route) => route.abort())
    await page.goto('/?debug=1')
    const text = page.getByText('Part of the app could not be loaded.')
    expect(await top(text)).toBeGreaterThanOrEqual(INSET)

    const search = page.getByText('Search a place or a route…').first()
    expect(await gap(page, search)).toBeLessThan(INSET)
  })
})
