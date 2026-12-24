import { test, expect, phoneOnly, gotoMap } from './fixtures'

// A phone held sideways (SIDEWAYS_QUERY, src/lib/layout.ts): the arrangement
// of a window, in very little height.

phoneOnly('a phone held sideways')

const SIDEWAYS = { width: 740, height: 360 }

test('turned on its side, a phone puts the zone beside the map', async ({ page }) => {
  await gotoMap(page)
  await expect(page.getByTestId('zone-panel')).toHaveCount(0)
  await page.setViewportSize(SIDEWAYS)

  const panel = page.getByTestId('zone-panel')
  await expect(panel).toBeVisible()
  const box = (await panel.boundingBox())!
  expect(box.x + box.width).toBeLessThan(SIDEWAYS.width * 0.6)
  expect(box.y + box.height).toBeLessThanOrEqual(SIDEWAYS.height)
  // Fingers zoom
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0)
  // The four tabs hold in the height
  for (const tab of ['Map', 'Route', 'Favorites', 'Settings'])
    await expect(page.getByRole('navigation').getByRole('button', { name: tab, exact: true })).toBeInViewport({ ratio: 1 })
})

test('sideways, a station takes the panel, and gives the list back where it was', async ({ page }) => {
  await page.setViewportSize(SIDEWAYS)
  await page.goto('/')
  const scroller = page.locator('[data-panel-scroll]')
  const row = page.getByTestId('zone-list').locator('[data-station-id]').last()
  await row.scrollIntoViewIfNeeded()
  const before = await scroller.evaluate((el) => el.scrollTop)
  expect(before).toBeGreaterThan(50)
  await row.click()

  // The price is read without scrolling, above the button
  const price = (await page.getByTestId('lead-fuel').boundingBox())!
  const go = (await page.getByRole('button', { name: /^Go there/ }).boundingBox())!
  expect(price.y + 70).toBeLessThanOrEqual(go.y)
  await expect(page.getByTestId('zone-list')).toBeHidden()

  await page.getByRole('button', { name: 'Close the station page' }).click()
  await expect(page.getByTestId('zone-list')).toBeVisible()
  // Within a few pixels: under the page, the list follows the selected row,
  // smoothly, and closing the page may stop it on its way
  const after = await scroller.evaluate((el) => el.scrollTop)
  expect(Math.abs(after - before)).toBeLessThan(20)
  await expect(row).toBeInViewport()
})

test('sideways, sharing opens the sheet of the phone', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: number }
    w.__shared = 0
    navigator.share = async () => void w.__shared++
  })
  await page.setViewportSize(SIDEWAYS)
  await page.goto('/')
  await page.getByRole('button', { name: 'Share this view' }).click()
  expect(await page.evaluate(() => (window as unknown as { __shared: number }).__shared)).toBe(1)
})

test('sideways, the search takes the screen', async ({ page }) => {
  await page.setViewportSize(SIDEWAYS)
  await page.goto('/')
  await page.getByTestId('zone-panel').getByLabel('Search for a place').click()
  const box = (await page.getByTestId('search-panel').boundingBox())!
  expect(box.width).toBe(SIDEWAYS.width)
})

test('held upright, a keyboard that takes the height changes nothing', async ({ page }) => {
  await gotoMap(page)
  await page.setViewportSize({ width: 412, height: 380 })
  await expect(page.getByTestId('zone-panel')).toHaveCount(0)
  await page.setViewportSize({ width: 412, height: 839 })
  await expect(page.getByTestId('zone-panel')).toHaveCount(0)
})
