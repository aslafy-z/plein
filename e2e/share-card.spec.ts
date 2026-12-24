import jsQR from 'jsqr'
import { test, expect, desktopOnly, gotoMap, openZoneList, pickRoutePlace } from './fixtures'
import type { Page } from '@playwright/test'

// In a window, Share copies the link and shows its code beside the button.

desktopOnly()

const card = (page: Page) => page.getByTestId('share-card')
const share = (page: Page, name: 'Share the station' | 'Share this view') =>
  page.getByRole('button', { name, exact: true })

/** Records what is copied; the system's share window must stay out of it */
async function stubSharing(page: Page, clipboard: 'takes' | 'refuses' | 'missing' = 'takes') {
  await page.addInitScript((mode) => {
    const w = window as unknown as { copied: string[]; shared: number }
    w.copied = []
    w.shared = 0
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: () => {
        w.shared++
        return Promise.resolve()
      },
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value:
        mode === 'missing'
          ? undefined
          : {
              writeText: (t: string) => {
                if (mode === 'refuses') return Promise.reject(new DOMException('no', 'NotAllowedError'))
                w.copied.push(t)
                return Promise.resolve()
              },
            },
    })
  }, clipboard)
}

const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { copied: string[] }).copied)

/** What a phone reads on the screen */
async function readCode(page: Page): Promise<string | undefined> {
  await expect(page.getByRole('img', { name: 'QR code of the link' })).toBeVisible()
  await card(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const png = (await card(page).screenshot()).toString('base64')
  const { data, width, height } = await page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const px = ctx.getImageData(0, 0, img.width, img.height)
    return { data: Array.from(px.data), width: img.width, height: img.height }
  }, png)
  return jsQR(Uint8ClampedArray.from(data), width, height)?.data
}

const openStation = async (page: Page) => {
  await page.goto('/station/su')
  await expect(share(page, 'Share the station')).toBeVisible({ timeout: 15_000 })
}

for (const theme of ['dark', 'light'] as const)
  test.describe(theme, () => {
    test.use({ seed: { sourceId: 'demo', onboarded: true, theme } })

    test('the code of a station reads back as the copied link', async ({ page }) => {
      await stubSharing(page)
      await openStation(page)
      await share(page, 'Share the station').click()

      const url = `${new URL(page.url()).origin}/station/su?ll=43.6101,1.4519`
      await expect(card(page).getByText('Link copied')).toBeVisible()
      expect(await copied(page)).toEqual([url])
      expect(await readCode(page)).toBe(url)
      expect(await page.evaluate(() => (window as unknown as { shared: number }).shared)).toBe(0)

      // On the map, 14 px from the panel
      const panel = (await page.getByTestId('zone-panel').boundingBox())!
      const at = (await card(page).boundingBox())!
      expect(at.x).toBeCloseTo(panel.x + panel.width + 14, 0)
      expect(at.width).toBe(224)
    })
  })

test('the card of the map view opens on the left of its button, in the window', async ({ page }) => {
  await stubSharing(page)
  await gotoMap(page)
  await page.waitForTimeout(700) // let the throttled URL write settle
  await share(page, 'Share this view').click()
  expect(await readCode(page)).toBe(page.url())
  const button = (await share(page, 'Share this view').boundingBox())!
  const at = (await card(page).boundingBox())!
  expect(at.x + at.width).toBeCloseTo(button.x - 14, 0)
  expect(at.y + at.height).toBeLessThanOrEqual(888)

  // The link is no longer the one of the map
  await page.locator('.leaflet-container').focus()
  await page.keyboard.press('+')
  await expect(card(page)).toHaveCount(0)
})

test('Escape, a click elsewhere, Share again and another station close it', async ({ page }) => {
  await stubSharing(page)
  await gotoMap(page)
  await openZoneList(page)
  await page.getByTestId('zone-row').first().click()
  const button = share(page, 'Share the station')

  await button.click()
  await expect(card(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  // The page under it stays
  await expect(button).toBeVisible()

  await button.click()
  await expect(card(page)).toBeVisible()
  await button.click()
  await expect(card(page)).toHaveCount(0)

  await button.click()
  await expect(card(page)).toBeVisible()
  await page.mouse.click(1250, 620)
  await expect(card(page)).toHaveCount(0)

  await button.click()
  await expect(card(page)).toBeVisible()
  // From the keyboard: no pointer to close it
  await page.getByTestId('zone-row').nth(3).focus()
  await page.keyboard.press('Enter')
  await expect(card(page)).toHaveCount(0)
})

for (const clipboard of ['refuses', 'missing'] as const)
  test(`a clipboard that ${clipboard === 'refuses' ? 'refuses' : 'is missing'} leaves the code and the link`, async ({
    page,
  }) => {
    await stubSharing(page, clipboard)
    await openStation(page)
    await share(page, 'Share the station').click()
    const url = `${new URL(page.url()).origin}/station/su?ll=43.6101,1.4519`
    const link = card(page).getByRole('textbox', { name: 'Link to share' })
    await expect(link).toHaveValue(url)
    await expect(card(page).getByText('Link copied')).toHaveCount(0)
    await link.focus()
    expect(await link.evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!)).toBe(url.length)
    expect(await readCode(page)).toBe(url)
  })

test('nothing of the code loads before the first share', async ({ page }) => {
  await stubSharing(page)
  const asked: string[] = []
  page.on('request', (r) => asked.push(r.url()))
  await openStation(page)
  expect(asked.filter((u) => /QrCode|uqr/.test(u))).toEqual([])
  await share(page, 'Share the station').click()
  await expect(page.getByRole('img', { name: 'QR code of the link' })).toBeVisible()
  expect(asked.some((u) => /QrCode/.test(u))).toBe(true)
})

test.describe('from a known position', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastFix: { lat: 43.6047, lng: 1.4442 } } })

  test('the card of a trip links to it, and closes when the trip changes', async ({ page }) => {
    await stubSharing(page)
    await page.goto('/route')
    await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
    const button = page.getByRole('button', { name: 'Share the trip' })
    await expect(button).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(700)
    await button.click()
    const url = await readCode(page)
    expect(url).toBe((await copied(page))[0])
    expect(new URL(url!).pathname).toBe('/route/results')
    await page.getByRole('button', { name: 'Edit', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
  })
})

test('a card left by narrowing the window does not come back', async ({ page }) => {
  await stubSharing(page)
  await gotoMap(page)
  await page.getByTestId('zone-row').first().click()
  await share(page, 'Share the station').click()
  await expect(card(page)).toBeVisible()
  const { height } = page.viewportSize()!
  await page.setViewportSize({ width: 800, height })
  await expect(card(page)).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height })
  await expect(page.getByTestId('zone-panel')).toBeVisible()
  await expect(share(page, 'Share the station')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
})
