import { test, expect, filtersChip, gotoMap, phoneOnly, ZONE_HEADING } from './fixtures'
import type { Page } from '@playwright/test'

// The page loads again with a sheet or the search open: it opens without them,
// so Back must do what it does when they were never opened.

phoneOnly('in a window the filters are a popover over the same map')
test.use({ seed: { sourceId: 'demo', onboarded: true } })

const mapLoaded = (page: Page) =>
  expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
const filters = (page: Page) => page.getByRole('dialog', { name: 'Filters' })

test('Back leaves the map at once after a reload with the filters open', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await mapLoaded(page)
  await filtersChip(page).click()
  await expect(filters(page)).toBeVisible()

  await page.reload()
  await mapLoaded(page)
  await expect(filters(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/settings/)
})

test('Back leaves the map at once after a reload with the search open', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await mapLoaded(page)
  await page.getByRole('button', { name: /^Search/ }).first().click()
  await expect.poll(() => page.evaluate(() => history.state?.searchOpen)).toBe('area')

  await page.reload()
  await mapLoaded(page)
  await page.goBack()
  await expect(page).toHaveURL(/\/settings/)
})

test('a sheet opened after the reload still closes with Back', async ({ page }) => {
  await gotoMap(page)
  await filtersChip(page).click()
  await expect(filters(page)).toBeVisible()
  await page.reload()
  await mapLoaded(page)

  await filtersChip(page).click()
  await expect(filters(page)).toBeVisible()
  await page.goBack()
  await expect(filters(page)).toHaveCount(0)
  await expect(page.getByText(ZONE_HEADING)).toBeVisible()
})
