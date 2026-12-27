import { test, expect, gotoMap, openZoneList, phoneOnly } from './fixtures'
import type { Page } from '@playwright/test'

// The spring lifts the sheet a little past its place. What shows under its
// last row meanwhile is the sheet, not the map.

test.use({ seed: { sourceId: 'demo', onboarded: true } })

/** Opens the list, held at `ms` of its movement. How far its bottom edge is
    above the edge of the stage. */
async function holdAt(page: Page, ms: number) {
  return page.evaluate((at) => {
    const sheet = document.querySelector('[data-sheet-body]')!.parentElement!
    const [move] = sheet.getAnimations()
    move.pause()
    move.currentTime = at
    return sheet.parentElement!.getBoundingClientRect().bottom - sheet.getBoundingClientRect().bottom
  }, ms)
}

/** The colours of a column of the picture, from `top` to `bottom` */
async function column(page: Page, x: number, top: number, bottom: number) {
  const png = await page.screenshot({ clip: { x, y: top, width: 1, height: bottom - top }, scale: 'css', animations: 'allow' })
  return page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, image.width, image.height)
    return [...new Set(Array.from({ length: image.height }, (_, y) => data.slice(y * image.width * 4, y * image.width * 4 + 3).join()))]
  }, `data:image/png;base64,${png.toString('base64')}`)
}

test.describe('the sheet of the map', () => {
  phoneOnly()

  test('no map shows under the sheet while it bounces', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await gotoMap(page)
    const sheet = page.locator('[data-sheet-body]').locator('..')
    await openZoneList(page)
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: /^Collapse the list/ }).click()
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: /^Show the list of stations/ }).click()

    const lift = await holdAt(page, 237)
    // The peak of the spring: a hair, not a leap
    expect(lift).toBeGreaterThan(4)
    expect(lift).toBeLessThan(20)

    const box = (await sheet.boundingBox())!
    const edge = box.y + box.height
    const floor = await sheet.evaluate((el) => getComputedStyle(el).backgroundColor.match(/\d+/g)!.slice(0, 3).join())
    expect(await column(page, Math.round(box.x + box.width / 2), Math.ceil(edge) + 1, Math.floor(edge + lift) - 1)).toEqual([floor])
  })

  test('the card of the zone does not fade in on the way back to it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await gotoMap(page)
    await openZoneList(page)
    await page.getByTestId('zone-row').nth(1).click()
    await expect(page.getByTestId('zone-row').first()).toBeHidden()
    const fades = await page.evaluateHandle(() => {
      const seen: string[] = []
      document.addEventListener('animationstart', (e) => {
        if (e.target instanceof Element && e.target.closest('[data-stations-status]')) seen.push(e.animationName)
      })
      return seen
    })
    await page.goBack()
    await expect(page.getByTestId('zone-row').first()).toBeVisible()
    await page.waitForTimeout(300)
    expect(await fades.jsonValue()).toEqual([])
  })
})
