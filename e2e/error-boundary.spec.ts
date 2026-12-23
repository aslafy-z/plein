import { test, expect, gotoMap } from './fixtures'

// A part that fails must not take the app off the screen with it.

test.describe('a lazy part that does not load', () => {
  test.use({ expectedErrors: /dynamically imported module|error occurred in/ })

  test('leaves the rest in place and says so', async ({ page }) => {
    await page.route('**/components/DebugOverlay*', (route) => route.abort())
    await page.goto('/?debug=1')
    await expect(page.getByText('Part of the app could not be loaded.')).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.locator('.leaflet-container').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
  })
})

test.describe('a screen that throws', () => {
  test.use({ expectedErrors: /broken on purpose|error occurred in/ })

  test('gives way to a message, and a reload brings the app back', async ({ page }) => {
    const broken = '**/screens/Settings.tsx*'
    await page.route(broken, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: "export default function Settings() { throw new Error('broken on purpose') }",
      }),
    )
    await gotoMap(page)
    await page.getByText('Settings', { exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Something went wrong')

    await page.unroute(broken)
    await page.getByRole('button', { name: 'Reload' }).click()
    await expect(page.locator('.leaflet-container').first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.getByText('Settings', { exact: true }).click()
    await expect(page.getByText('Offline data', { exact: true }).first()).toBeVisible()
  })
})
