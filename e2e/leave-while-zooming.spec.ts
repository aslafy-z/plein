import { test, expect, gotoMap } from './fixtures'

// Leaflet ends an animated zoom from a 250 ms timer that outlives the map. The
// fixture fails the test on the page error such a leftover throws.
test('leaving the map during a zoom throws nothing', async ({ page }) => {
  await gotoMap(page)
  const map = page.locator('.leaflet-container').first()
  await map.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const at = { bubbles: true, clientX: r.x + r.width * 0.7, clientY: r.y + r.height * 0.3 }
    el.dispatchEvent(new MouseEvent('dblclick', at))
  })
  await expect(page.locator('.leaflet-zoom-anim')).toBeAttached({ timeout: 1_000 })
  await page.getByText('Route', { exact: true }).first().click()
  await expect(page).toHaveURL(/\/route/)
  await page.waitForTimeout(400)
})
