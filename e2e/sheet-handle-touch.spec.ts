import { test, expect, gotoMap, phoneOnly } from './fixtures'
import type { Page } from '@playwright/test'

// A finger on the handle, with « reduce motion » asked for: the sheet is in
// place before the click the browser makes from the same touch, which must not
// press what is now under the finger.

phoneOnly('the sheets only exist in the phone arrangement')

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
})

async function tapHandle(page: Page, name: RegExp, expanded: boolean) {
  const handle = page.getByRole('button', { name })
  await expect(handle).toHaveAttribute('aria-expanded', String(!expanded))
  const box = (await handle.boundingBox())!
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  // The click of the touch comes right behind it
  await page.waitForTimeout(150)
  await expect(handle).toHaveAttribute('aria-expanded', String(expanded))
}

test('opens and closes the list of the map', async ({ page }) => {
  await gotoMap(page)
  const path = new URL(page.url()).pathname
  for (let i = 0; i < 5; i++) {
    await tapHandle(page, /list of stations/, true)
    await tapHandle(page, /list of stations/, false)
    expect(new URL(page.url()).pathname).toBe(path)
  }
  // The keyboard still has its turn after a touch
  await page.getByRole('button', { name: /list of stations/ }).press('Enter')
  await expect(page.getByRole('button', { name: /list of stations/ })).toHaveAttribute('aria-expanded', 'true')
})

test('opens and closes the details of a trip', async ({ page }) => {
  await page.goto('/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux')
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  const path = new URL(page.url()).pathname
  for (let i = 0; i < 5; i++) {
    await tapHandle(page, /the route details/, true)
    await tapHandle(page, /the route details/, false)
    expect(new URL(page.url()).pathname).toBe(path)
  }
})
