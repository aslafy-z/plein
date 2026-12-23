import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

// The map opens on the default area and frames it, then the position lands and
// the map has to follow, whenever that is: a cached position answers at once, in
// the middle of the first framing.

const PAU = { lat: 43.2951, lng: -0.3708 }

async function answerAfter(page: Page, delayMs: number) {
  await page.addInitScript(
    ({ lat, lng, delay }) => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (ok: PositionCallback) => {
            setTimeout(
              () =>
                ok({
                  coords: { latitude: lat, longitude: lng, accuracy: 20 },
                  timestamp: Date.now(),
                } as GeolocationPosition),
              delay,
            )
          },
          watchPosition: () => 0,
          clearWatch: () => {},
        },
      })
    },
    { ...PAU, delay: delayMs },
  )
}

test.use({ seed: { onboarded: true, radius: 8 } })

for (const delayMs of [0, 50, 300, 1500]) {
  test(`the map frames a position known after ${delayMs} ms`, async ({ page }) => {
    await answerAfter(page, delayMs)
    await page.goto('/')
    await expect(page).toHaveURL(/ll=43\.295/)
    await expect(page.locator('.user-dot')).toBeInViewport()
    await expect(page.locator('.leaflet-container')).toHaveAttribute('data-zoom', /\d/)
  })
}
