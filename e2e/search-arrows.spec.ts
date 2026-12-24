import type { Page } from '@playwright/test'
import { test, expect, gotoMap } from './fixtures'

// The arrow keys go from the search field to its rows and back.

const place = (label: string) => ({ label, sublabel: 'Tarn', point: { lat: 43.6, lng: 1.44 } })

const isPhone = (page: Page) => page.viewportSize()!.width < 960

test.use({
  seed: { sourceId: 'demo', onboarded: true, searchHistory: ['Albi', 'Gaillac', 'Castres'].map(place) },
})

test('the arrows go down the places and back up to the field', async ({ page }) => {
  await gotoMap(page)
  if (isPhone(page)) await page.getByLabel('Search for a place').click()
  else await page.keyboard.press('/')
  const input = page.locator('.search-box input')
  const rows = page.getByTestId('place-row')
  await expect(input).toBeFocused()
  await expect(rows).toHaveCount(3)
  const address = page.url()

  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(0)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  // The last row is the end: no way round
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(2)).toBeFocused()

  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(input).toBeFocused()
  // The map under it did not move
  expect(page.url()).toBe(address)

  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(0)
  await expect(page.getByText('Gaillac').first()).toBeVisible()
})

test('a trip end does the same', async ({ page }) => {
  await gotoMap(page)
  await page.getByRole('button', { name: 'Route', exact: true }).click()
  await (isPhone(page) ? page.getByRole('button', { name: 'Destination' }) : page.getByRole('textbox', { name: 'Destination' })).click()
  await expect(page.getByTestId('place-row')).toHaveCount(3)
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('place-row').first()).toBeFocused()
})
