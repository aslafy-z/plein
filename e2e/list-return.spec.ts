import { test, expect, gotoMap, openZoneList, phoneOnly } from './fixtures'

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
