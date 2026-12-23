import { test, expect, gotoMap, unfold } from './fixtures'

// The sections one rarely opens are folded into rows that say what is in use.
// What is closed is out of reach, and a row that needs attention opens alone.

test.use({ seed: { sourceId: 'demo', onboarded: true } })

const openSettings = (page: import('@playwright/test').Page) =>
  page.getByRole('button', { name: 'Settings', exact: true }).click()

test('the rows are closed at each visit, and several can be open', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await gotoMap(page)
  await openSettings(page)

  const source = page.getByTestId('fold-source')
  const offline = page.getByTestId('fold-offline')
  await expect(source).toHaveAttribute('aria-expanded', 'false')
  await expect(offline).toHaveAttribute('aria-expanded', 'false')
  await expect(source).toContainText('Demo data')
  await expect(page.getByText('France prices:')).not.toBeVisible()

  // Tab goes from row to row, past what is closed between them
  await source.focus()
  await page.keyboard.press('Tab')
  await expect(offline).toBeFocused()

  await unfold(page, 'source')
  await unfold(page, 'offline')
  await expect(page.getByText('France prices:')).toBeVisible()
  await expect(page.getByTestId('cache-stats')).toBeVisible()

  await page.getByRole('button', { name: 'Favorites', exact: true }).click()
  await openSettings(page)
  await expect(source).toHaveAttribute('aria-expanded', 'false')
  await expect(offline).toHaveAttribute('aria-expanded', 'false')
})

test('a switch left on opens its section, which stays open once it is off', async ({ page }) => {
  await gotoMap(page)
  await openSettings(page)
  await unfold(page, 'offline')
  await page.getByTestId('force-offline-toggle').click()

  await page.getByRole('button', { name: 'Favorites', exact: true }).click()
  await openSettings(page)
  const row = page.getByTestId('fold-offline')
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toContainText('mode forced')

  await page.getByTestId('force-offline-toggle').click()
  await expect(row).not.toContainText('mode forced')
  await expect(row).toHaveAttribute('aria-expanded', 'true')
})

test('a refused location opens its section', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) =>
      fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1 } as GeolocationPositionError)
  })
  await gotoMap(page)
  await openSettings(page)
  await page.getByTestId('fold-location').waitFor()
  await unfold(page, 'location')
  await page.getByRole('button', { name: /Device position/ }).click()
  await expect(page.getByTestId('fold-location')).toContainText('denied')

  await page.getByRole('button', { name: 'Favorites', exact: true }).click()
  await openSettings(page)
  await expect(page.getByTestId('fold-location')).toHaveAttribute('aria-expanded', 'true')
})
