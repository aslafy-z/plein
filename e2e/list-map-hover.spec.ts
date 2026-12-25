import { test, expect, desktopOnly, phoneOnly, gotoMap, openZoneList, pickRoutePlace } from './fixtures'
import type { Page } from '@playwright/test'

// A row under the pointer raises its pin, a pin under the pointer names its
// station.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const FAVORITE = {
  id: 'su',
  name: 'Station U · Croix-Blanche',
  init: 'SU',
  city: 'Toulouse',
  lat: 43.6101,
  lng: 1.4519,
}

const raised = (page: Page) =>
  page.locator('.leaflet-marker-icon[data-raised]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.pin))
const center = (page: Page) => new URL(page.url()).search

test.describe('window', () => {
  desktopOnly()
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastPos: TOULOUSE, lastFix: TOULOUSE } })

  test('a row raises its pin, by the mouse and by the keyboard', async ({ page }) => {
    const asked: string[] = []
    await gotoMap(page)
    await openZoneList(page)
    await page.waitForTimeout(1000)
    // The basemap warms the tiles around the view in its own time
    page.on('request', (r) => {
      if (!new URL(r.url()).pathname.startsWith('/tiles/')) asked.push(r.url())
    })
    const before = center(page)
    const rows = page.getByTestId('zone-row')
    const ids = await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.stationId))
    expect(await raised(page)).toEqual([])

    await rows.nth(1).hover()
    expect(await raised(page)).toEqual([ids[1]])
    await rows.nth(3).hover()
    expect(await raised(page)).toEqual([ids[3]])
    await page.mouse.move(1100, 450)
    expect(await raised(page)).toEqual([])

    await rows.nth(1).focus()
    await page.keyboard.press('Tab')
    expect(await raised(page)).toEqual([ids[2]])

    // No request, no map move
    expect(asked).toEqual([])
    expect(center(page)).toBe(before)
  })

  test('a click that slides the list raises no other pin, until the mouse moves', async ({ page }) => {
    await gotoMap(page)
    await openZoneList(page)
    await page.waitForTimeout(1000)
    const row = page.getByTestId('zone-row').nth(1)
    const id = await row.getAttribute('data-station-id')
    const box = (await row.boundingBox())!
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const under = () =>
      page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-station-id]')?.dataset.stationId,
        at,
      )
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.up()
    await expect.poll(under).not.toBe(id)
    const slid = await under()
    expect(slid).toBeTruthy()
    // Chrome says what is under a still mouse a moment later
    await page.waitForTimeout(500)
    expect(await raised(page)).toEqual([id])

    await page.mouse.move(at.x + 3, at.y)
    expect(await raised(page)).toEqual([slid])
  })

  test('a pin names its station, by the mouse and by the keyboard', async ({ page }) => {
    await gotoMap(page)
    await page.waitForTimeout(1000)
    const tag = page.locator('.pin-tag')
    await expect(tag).toBeHidden()
    const pin = page.locator('.leaflet-marker-icon[data-pin="su"]')
    await pin.locator('.pin-bubble').hover()
    await expect(tag).toHaveText('Station U · Croix-Blanche1.67 €')
    const over = (await pin.locator('.pin-bubble').boundingBox())!
    const at = (await tag.boundingBox())!
    expect(at.y + at.height).toBeLessThanOrEqual(over.y)
    await page.mouse.move(1000, 850)
    await expect(tag).toBeHidden()

    await page.locator('.leaflet-container').focus()
    await page.keyboard.press('Tab')
    await expect(tag).toBeVisible()
  })

  test('the stops of a trip raise their pins too', async ({ page }) => {
    await page.goto('/route')
    await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
    const row = page.getByTestId('plan-alternative').first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1000)
    await row.hover()
    expect(await raised(page)).toEqual([await row.getAttribute('data-station-id')])
  })
})

test.describe('favorites', () => {
  desktopOnly()
  test.use({ seed: { sourceId: 'demo', onboarded: true, favorites: [FAVORITE] } })

  test('a favorite raises its pin', async ({ page }) => {
    await page.goto('/favorites')
    const row = page.getByTestId('favorite-row').first()
    await expect(row).toBeVisible()
    await page.waitForTimeout(1500)
    await row.hover()
    expect(await raised(page)).toEqual([await row.getAttribute('data-station-id')])
  })
})

test.describe('phone', () => {
  phoneOnly()

  test('a tap on a pin shows no tag', async ({ page }) => {
    await gotoMap(page)
    await page.waitForTimeout(1000)
    await page.locator('.leaflet-marker-icon[data-pin] .pin-bubble').first().tap()
    await expect(page.locator('.pin-tag')).toBeHidden()
  })
})
