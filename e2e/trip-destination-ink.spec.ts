import { test, expect, openRouteSheet, pickRoutePlace } from './fixtures'
import type { Locator } from '@playwright/test'

// Orange says that something is wrong: a price, a range, a closed pump. The
// destination is no problem, and wears the ink of the text.

const fill = (at: Locator) => at.evaluate((el) => getComputedStyle(el).backgroundColor)

for (const theme of ['dark', 'light'] as const)
  test.describe(theme, () => {
    test.use({
      seed: { sourceId: 'demo', onboarded: true, theme, lastFix: { lat: 43.6047, lng: 1.4442 } },
    })

    test('the destination is in ink in the field, on the map and at the end of the trip', async ({
      page,
    }) => {
      await page.goto('/route')
      await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
      await expect(page.getByText('No fuel stop needed').first()).toBeVisible({ timeout: 30_000 })
      const ink = await page.evaluate(() => {
        const probe = document.createElement('i')
        probe.style.color = 'var(--c-ink)'
        document.body.append(probe)
        return getComputedStyle(probe).color
      })
      const icon = page.getByTestId('route-endpoint-to').locator('div[style*="border-radius: 3px"]')
      expect(await fill(icon)).toBe(ink)
      expect(await fill(page.locator('[data-trip-end="to"]'))).toBe(ink)
      await openRouteSheet(page)
      expect(await fill(page.getByTestId('route-arrival').locator('> div').first())).toBe(ink)
    })
  })
