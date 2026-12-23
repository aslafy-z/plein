import { test, expect, gotoMap, desktopOnly } from './fixtures'

declare global {
  interface Window {
    __settingsReads: number
  }
}

// The settings blob is parsed whole at each read. Rendering, and every message
// it writes, works from memory: only a save reads the blob again.
desktopOnly('the map is dragged with a mouse')

test('moving the map barely reads the settings', async ({ page }) => {
  await page.addInitScript(() => {
    window.__settingsReads = 0
    const getItem = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key === 'plein.settings.v1') window.__settingsReads++
      return getItem.call(this, key)
    }
  })
  await gotoMap(page)
  await page.evaluate(() => {
    window.__settingsReads = 0
  })
  await page.mouse.move(700, 300)
  await page.mouse.down()
  await page.mouse.move(600, 340, { steps: 20 })
  await page.mouse.up()
  // The last save of the move is what ends it
  await expect.poll(() => page.evaluate(() => window.__settingsReads)).toBeGreaterThan(0)
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => window.__settingsReads)).toBeLessThan(20)
})
