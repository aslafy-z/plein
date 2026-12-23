import { test, expect, gotoMap, phoneOnly, pickRoutePlace } from './fixtures'

// Collapsed, the route sheet keeps its timeline laid out under the button on
// its bottom edge. Nothing of it may be painted over that button.

test.use({ seed: { sourceId: 'demo', onboarded: true, lastFix: { lat: 43.6047, lng: 1.4442 } } })

phoneOnly()

test('nothing of the collapsed timeline shows over « Start the trip »', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('No fuel stop needed').first()).toBeVisible({ timeout: 30_000 })
  const start = page.getByRole('button', { name: /^Start the trip/ })
  await expect(start).toBeVisible()
  // The sheet and the map have settled: the same picture twice in a row
  const shot = () => start.screenshot({ animations: 'disabled' })
  let before = await shot()
  await expect
    .poll(async () => {
      const last = before
      before = await shot()
      return before.equals(last)
    })
    .toBe(true)

  await page.addStyleTag({
    content: '[data-sheet-body] * { visibility: hidden !important }',
  })
  expect(before.equals(await shot()), 'the timeline shows over the button').toBe(true)
})
