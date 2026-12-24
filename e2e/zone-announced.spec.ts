import { test, expect, filtersChip, gotoMap } from './fixtures'

// A screen reader hears that the zone is loading, then how many stations came.
// What changes the count afterwards is the reader's own doing, and stays silent.

test.use({ seed: { sourceId: 'demo', onboarded: true } })

test('the end of a load is said once, with the number of stations', async ({ page }) => {
  await gotoMap(page)
  const said = page.locator('[data-stations-status]').getByRole('status')
  await expect(said).toHaveText('6 stations')
  // Heard, not seen: the list has the same count
  await expect(said.locator('.sr-only')).toHaveCount(1)

  await filtersChip(page).click()
  await page.getByRole('button', { name: 'Open 24/7', exact: true }).click()
  await page.getByText('Show 4 stations').click()
  await expect(said).toBeEmpty()
})
