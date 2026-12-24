import { test, expect, desktopOnly, phoneOnly } from './fixtures'

type Page = import('@playwright/test').Page

const LINK = '/?ll=43.6047,1.4442&z=12&f=diesel&r=3'

/** From the zone's centre to the middle of the map left visible, in pixels.
    `cover` stands over its left edge, or over its top and bottom ones. */
const offCentre = (page: Page, cover: 'left' | 'ends') =>
  page.evaluate((side) => {
    const box = (el: Element) => el.getBoundingClientRect()
    const map = box(document.querySelector('.leaflet-container')!)
    const zone = box(document.querySelector('path.zone-circle')!)
    const handle = document.querySelector('[aria-label="Show the list of stations in the area"]')
    const left = side === 'left' ? box(document.querySelector('[data-testid="zone-panel"]')!).right : map.left
    const bottom = side === 'ends' && handle ? box(handle).top : map.bottom
    const top = side === 'ends' ? box(document.querySelector('[data-testid="map-top"]')!).bottom : map.top
    return {
      x: Math.round(zone.x + zone.width / 2 - (left + map.right) / 2),
      y: Math.round(zone.y + zone.height / 2 - (top + bottom) / 2),
    }
  }, cover)

async function openLink(page: Page, cover: 'left' | 'ends') {
  await page.goto(LINK)
  await expect(page.locator('.pin-bubble').first()).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(async () => {
      const off = await offCentre(page, cover)
      return Math.max(Math.abs(off.x), Math.abs(off.y))
    })
    .toBeLessThan(20)
  // At the link's zoom, and the address still says the link's place
  await expect(page.locator('.leaflet-container')).toHaveAttribute('data-zoom', '12')
  await page.waitForTimeout(800)
  expect(page.url()).toContain('ll=43.6047,1.4442&z=12')
}

test.describe('phone', () => {
  phoneOnly('the search covers the top of the map, the sheet its bottom')

  test('a shared link opens with its zone between the search and the sheet', async ({ page }) => {
    await openLink(page, 'ends')
  })

  test('held sideways, it opens with its zone beside the panel', async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 360 })
    await openLink(page, 'left')
  })
})

test.describe('window', () => {
  desktopOnly('the panel covers the left of the map')

  test('a shared link opens with its zone beside the panel', async ({ page }) => {
    await openLink(page, 'left')
  })
})
