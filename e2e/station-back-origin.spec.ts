import { test, expect, desktopOnly, gotoMap, pickRoutePlace } from './fixtures'

// In a window a station page stands beside what it was opened from: the zone,
// or the trip. Back to an earlier page brings its own neighbour back.

desktopOnly()
test.use({
  seed: { sourceId: 'demo', onboarded: true, lastFix: { lat: 43.6047, lng: 1.4442 } },
})

test('Back to a station opened from the map finds the zone beside it', async ({ page }) => {
  await gotoMap(page)
  await page.getByTestId('zone-row').first().click()
  await expect(page).toHaveURL(/\/station\//)
  const first = new URL(page.url()).pathname
  await expect(page.getByTestId('zone-panel')).toBeVisible()

  await page.getByRole('button', { name: 'Route', exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await page.getByTestId('plan-alternative').first().locator('button').first().click()
  await expect(page).toHaveURL(/\/station\//)
  expect(new URL(page.url()).pathname).not.toBe(first)
  await expect(page.getByTestId('route-panel')).toBeVisible()

  for (let i = 0; i < 8 && new URL(page.url()).pathname !== first; i++) {
    const from = page.url()
    await page.goBack()
    await expect(page).not.toHaveURL(from)
  }
  await expect(page).toHaveURL(new RegExp(first))
  await expect(page.getByTestId('zone-panel')).toBeVisible()
  await expect(page.getByTestId('route-panel')).toHaveCount(0)
})
