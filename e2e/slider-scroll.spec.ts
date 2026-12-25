import { test, expect, phoneOnly, gotoMap } from './fixtures'
import type { Locator, Page } from '@playwright/test'

// A finger that lands on a slider to scroll the page must leave its value.
// Real touches: only they make the browser cancel the pointer.

phoneOnly()

test.use({ seed: { sourceId: 'demo', onboarded: true, tank: 50, radius: 5 } })

/** Touches the slider right of its middle, moves by [dx, dy], lets go */
async function swipe(page: Page, slider: Locator, dx: number, dy: number) {
  const box = (await slider.boundingBox())!
  const [x, y] = [box.x + box.width * 0.62, box.y + box.height / 2]
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
  await touch('touchStart', { x, y })
  for (let k = 1; k <= 10; k++) await touch('touchMove', { x: x + (dx * k) / 10, y: y + (dy * k) / 10 })
  await touch('touchEnd')
  await cdp.detach()
}

test('scrolling the settings over a slider leaves its value, a tap and a drag move it', async ({ page }) => {
  await page.goto('/settings')
  const tank = page.getByRole('slider', { name: 'Tank', exact: true })
  await expect(tank).toHaveValue('50')
  await tank.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const top = async () => (await tank.boundingBox())!.y
  const before = await top()

  await swipe(page, tank, 0, -160)
  await expect.poll(top).toBeLessThan(before - 50)
  await expect(tank).toHaveValue('50')
  const kept = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).tank)
  expect(await kept()).toBe(50)

  await tank.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await swipe(page, tank, 0, 0)
  await expect(tank).not.toHaveValue('50')
  const tapped = Number(await tank.inputValue())
  await swipe(page, tank, 60, 0)
  await expect.poll(async () => Number(await tank.inputValue())).toBeGreaterThan(tapped)
})

test('scrolling the filters over the radius leaves it', async ({ page }) => {
  await gotoMap(page)
  await page.getByTitle('Filters').first().click()
  const radius = page.getByRole('slider')
  await expect(radius).toHaveValue('5')
  await expect(radius).toBeInViewport()
  await swipe(page, radius, 0, -160)
  // Past the delay before the radius is written
  await page.waitForTimeout(800)
  await expect(radius).toHaveValue('5')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).radius)).toBe(5)
})
