import { test, expect, gotoMap, openRouteSheet, openZoneList, phoneOnly, pickRoutePlace } from './fixtures'

// The station page covers the map screen on a phone: what the list was showing
// has to survive the round trip.
phoneOnly('the desktop list stays beside the page')

test.use({ viewport: { width: 390, height: 640 } })

test('Back from a row lands on the list where it was', async ({ page }) => {
  await gotoMap(page)
  await openZoneList(page)
  const list = page.getByTestId('zone-list')
  // The last row: the list has to be scrolled to reach it
  const row = page.getByTestId('zone-row').last()
  await row.scrollIntoViewIfNeeded()
  const left = await list.evaluate((el) => el.scrollTop)
  expect(left).toBeGreaterThan(0)
  await row.click()
  const lead = page.getByTestId('lead-fuel')
  await expect(lead).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByRole('button', { name: /list of stations/ })).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(left)
  await expect(row).toBeInViewport()

  // Asked to see it on the map, the reader gets the map
  await row.click()
  await page.getByText('Show on the map ›').click()
  await expect(page.getByText('Selected station')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Close the list' })).toHaveCount(0)
})

test.describe('from a stop of a trip', () => {
  test.use({
    seed: { sourceId: 'demo', onboarded: true, lastFix: { lat: 43.6047, lng: 1.4442 }, startTankPct: 20 },
  })

  test('Back lands on the trip where it was', async ({ page }) => {
    await page.goto('/route')
    await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
    await openRouteSheet(page)
    const body = page.getByTestId('route-sheet-body')
    const row = body.locator('[data-opens-station]').last()
    await row.scrollIntoViewIfNeeded({ timeout: 30_000 })
    const left = await body.evaluate((el) => el.scrollTop)
    expect(left).toBeGreaterThan(0)
    await row.click()
    await expect(page.getByTestId('lead-fuel')).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(left)
    await expect(row).toBeInViewport()
    await expect(row).toBeFocused()

    // Left for another screen, the trip is folded again
    await page.getByRole('button', { name: 'Collapse the route panel' }).click({ position: { x: 20, y: 20 } })
    await page.getByText('Favorites', { exact: true }).click()
    await page.getByText('Route', { exact: true }).click()
    await expect(page.getByRole('button', { name: 'Show the route details' })).toBeVisible()
  })
})
