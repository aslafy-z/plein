import { test, expect, openZoneList, phoneOnly } from './fixtures'
import type { Locator, Page } from '@playwright/test'

phoneOnly()

const DEMO_LECLERC = { id: 'le', name: 'E.Leclerc · Labège', init: 'EL', lat: 43.5611, lng: 1.5136 }
test.use({
  viewport: { width: 820, height: 1180 },
  seed: { sourceId: 'demo', onboarded: true, favorites: [DEMO_LECLERC] },
})

/** Left edge and width of what the reader sees, on the whole screen */
async function span(locator: Locator) {
  const box = (await locator.boundingBox())!
  return { left: Math.round(box.x), width: Math.round(box.width) }
}

const filters = (page: Page) => page.getByRole('dialog')

test('on a tablet held upright, sheets and pages keep a readable width', async ({ page }) => {
  await page.goto('/')
  await openZoneList(page)
  expect(await span(page.getByTestId('zone-list'))).toEqual({ left: 110, width: 600 })
  expect((await span(page.locator('.leaflet-container').first())).width).toBe(820)

  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(filters(page)).toBeVisible()
  expect(await span(filters(page))).toEqual({ left: 110, width: 600 })

  await page.goto('/station/le')
  expect(await span(page.getByRole('button', { name: /^Go there/ }))).toEqual({ left: 130, width: 560 })

  await page.goto('/favorites')
  expect((await span(page.getByTestId('favorite-row'))).width).toBeLessThanOrEqual(600)
})

test('on a phone they take the whole screen', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 839 })
  await page.goto('/')
  await openZoneList(page)
  expect(await span(page.getByTestId('zone-list'))).toEqual({ left: 0, width: 412 })
  await page.goto('/station/le')
  expect(await span(page.getByRole('button', { name: /^Go there/ }))).toEqual({ left: 20, width: 372 })
})
