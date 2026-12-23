import { test, expect } from './fixtures'

// Spanish has the longest words for the count and the sort above the list
test.use({ seed: { sourceId: 'demo', onboarded: true, sheetHint: false, locale: 'es' } })

test('the sort of the list stays inside its panel', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 360, height: 740 } : { width: 1024, height: 768 })
  await page.goto('/')
  const sort = page.locator('button', { hasText: 'Distancia' }).first()
  await expect(sort).toBeAttached()
  const chip = await sort.boundingBox()
  const list = await page.getByTestId('zone-list').boundingBox()
  if (!chip || !list) throw new Error('layout not measurable')
  expect(chip.x + chip.width).toBeLessThanOrEqual(list.x + list.width)
})
