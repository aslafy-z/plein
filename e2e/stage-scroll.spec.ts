import { test, expect, gotoMap, phoneOnly } from './fixtures'

phoneOnly('the sheet rests below the stage on a phone')

// The folded sheet keeps its list below the screen. A browser reveals what a
// script or a focus asks for by scrolling every box around it, and a stage that
// scrolls takes the search field away for good.
test('revealing a row of the folded sheet leaves the map where it is', async ({ page }) => {
  await gotoMap(page)
  const search = page.getByLabel('Search for a place')
  const before = await search.boundingBox()

  await page.locator('[data-station-id]').last().evaluate((el) => el.scrollIntoView({ block: 'center' }))

  expect(await search.boundingBox()).toEqual(before)
})
