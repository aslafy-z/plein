import { test, expect, openRouteSheet, gotoMap, phoneOnly } from './fixtures'
import type { Page } from '@playwright/test'

// Any station of the map of a trip can join it: its page, opened from there,
// adds it and goes back to the trip.

// A full tank: the trip needs no stop of its own
const TRIP =
  '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux&f=diesel&m=balanced&v=car&t=50&c=6.5&tp=100&ap=10'

test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel' } })

const actions = (page: Page) => page.getByTestId('detail-actions').getByRole('button')
const stopsInAddress = (page: Page) => new URL(page.url()).searchParams.get('s')

async function openTrip(page: Page) {
  await page.goto(TRIP)
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
}

/** Opens the page of a station from its pin, by keyboard: pins overlap */
async function openPin(page: Page, id?: string) {
  const pins = page.locator('[aria-label="Map of the route"] .leaflet-marker-icon[role="button"]')
  const pin = id ? pins.and(page.locator(`[data-pin="${id}"]`)) : pins.first()
  await pin.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/station\//)
  return decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!)
}

test('a station of the map is added from its page, then removed', async ({ page }) => {
  await openTrip(page)
  const id = await openPin(page)
  await expect(actions(page)).toHaveText(['Add to the trip', 'Go there'])

  await actions(page).first().click()
  await expect(page).toHaveURL(/\/route\/results/)
  await expect(page.getByTestId('detail-actions')).toHaveCount(0)
  await expect.poll(() => stopsInAddress(page)).toBe(id)
  await openRouteSheet(page)
  const stop = page.locator(`[data-testid="plan-stop"][data-station-id="${id}"]`)
  await expect(stop).toBeVisible()

  await stop.getByTestId('stop-station').click()
  await expect(actions(page)).toHaveText(['Go there', 'Remove from the trip'])
  await actions(page).last().click()
  await expect(page).toHaveURL(/\/route\/results/)
  await expect.poll(() => stopsInAddress(page)).toBeNull()
  await expect(stop).toHaveCount(0)
})

test('a stop the plan advises is kept, then released, from its page', async ({ page }) => {
  // A tank too low to arrive: the plan stops on its own
  await page.goto(TRIP.replace('tp=100', 'tp=40'))
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  const stop = page.getByTestId('plan-stop').first()
  const id = (await stop.getAttribute('data-station-id'))!
  const change = actions(page).last()

  await stop.getByTestId('stop-station').click()
  await expect(actions(page)).toHaveText(['Go there', 'Keep this stop'])
  await expect(change).toHaveAccessibleName(/^Keep this stop: ./)
  await change.click()
  await expect.poll(() => stopsInAddress(page)).toBe(id)

  // The sheet of a phone comes back open, as it was
  await page.locator(`[data-testid="plan-stop"][data-station-id="${id}"]`).getByTestId('stop-station').click()
  await expect(actions(page)).toHaveText(['Go there', 'Kept'])
  await expect(change).toHaveAccessibleName(/^Kept: ./)
  await change.click()
  await expect(page).toHaveURL(/\/route\/results/)
  await expect.poll(() => stopsInAddress(page)).toBeNull()
  await expect(page.locator(`[data-testid="plan-stop"][data-station-id="${id}"]`)).toBeVisible()
})

test('Back after adding leaves the trip, not to the page of the station', async ({ page }) => {
  await gotoMap(page)
  await openTrip(page)
  await openPin(page)
  await actions(page).first().click()
  await expect(page).toHaveURL(/\/route\/results/)
  await page.goBack()
  await expect(page).not.toHaveURL(/\/station\/|\/route\/results/)
})

test.describe('large text on a small phone', () => {
  phoneOnly('a window has the room')
  test.use({ viewport: { width: 320, height: 640 }, seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel', locale: 'fr' } })

  test('the two buttons wrap, the main one first', async ({ page }) => {
    await page.goto(TRIP)
    const pin = page.locator('.leaflet-marker-icon[role="button"]').first()
    await expect(pin).toBeAttached({ timeout: 30_000 })
    await pin.focus()
    await page.keyboard.press('Enter')
    await expect(actions(page)).toHaveCount(2)
    // The app sizes its texts in px: twice as large
    await actions(page).evaluateAll((all) =>
      all.forEach((el) => {
        el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * 2}px`
      }),
    )
    const [add, go] = await Promise.all([actions(page).first().boundingBox(), actions(page).last().boundingBox()])
    expect(go!.y).toBeGreaterThanOrEqual(add!.y + add!.height)
    for (const box of [add!, go!]) {
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(320)
    }
  })
})

test.describe('with a trip in memory', () => {
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      fuel: 'diesel',
      lastFix: { lat: 43.6047, lng: 1.4442 },
      favorites: [{ id: 'su', name: 'Station U', init: 'SU', city: 'Toulouse', lat: 43.6, lng: 1.4 }],
    },
  })

  test('a page opened from Favorites only goes there', async ({ page }) => {
    await openTrip(page)
    await page.getByRole('button', { name: 'Favorites', exact: true }).click()
    await page.locator('[data-opens-station="su"]').first().click()
    await expect(page).toHaveURL(/\/station\/su/)
    await expect(actions(page)).toHaveCount(1)
    await expect(actions(page)).toHaveText(/^Go there/)
  })
})
