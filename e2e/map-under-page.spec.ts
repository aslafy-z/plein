import { test, expect, gotoMap, phoneOnly } from './fixtures'

// A phone's station page covers the map without tearing it down: rebuilt on
// Back, its ground was missing for a moment at every round trip.
phoneOnly('a window shows the page beside the map')

test('the map under a station page is the same one on Back', async ({ page }) => {
  await gotoMap(page)
  const map = page.locator('.map-stage .leaflet-container')
  await map.evaluate((el) => el.setAttribute('data-first', ''))
  const size = await map.boundingBox()

  await page.locator('[data-opens-station]').first().click()
  await expect(page.getByTestId('lead-fuel')).toBeVisible()
  // Out of sight, and out of the way of a keyboard or a screen reader
  await expect(map).toBeHidden()
  await expect(page.locator('.screen')).toHaveJSProperty('inert', true)

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByTestId('lead-fuel')).toHaveCount(0)
  await expect(map).toBeVisible()
  await expect(map).toHaveAttribute('data-first', '')
  expect(await map.boundingBox()).toEqual(size)
  await expect(page.locator('.screen')).toHaveJSProperty('inert', false)
})

test('a page opened by its link has no map under it', async ({ page }) => {
  await page.goto('/station/te')
  await expect(page.getByTestId('lead-fuel')).toBeVisible()
  await expect(page.locator('.map-stage')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.map-stage .leaflet-container')).toBeVisible()
})
