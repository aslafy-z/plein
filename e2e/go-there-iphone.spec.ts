import { test, expect, phoneOnly, gotoMap } from './fixtures'
import type { Page } from '@playwright/test'

// An iPhone has no list of navigation apps to offer, so Settings holds the
// choice. Android has its own list, and no section.

phoneOnly()

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

test.use({ seed: { sourceId: 'demo', onboarded: true } })

/** The address asked by « Go there » on the first station of the demo */
async function goThere(page: Page): Promise<string> {
  await page.route(/^https:\/\/(maps\.apple\.com|www\.waze\.com|www\.google\.com)\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: '' }),
  )
  await gotoMap(page)
  await page.getByText(/Upd\. /).first().click()
  const asked = page.waitForRequest(/^https:\/\/(maps\.apple\.com|www\.waze\.com|www\.google\.com)\//)
  await page.getByTestId('detail-actions').getByRole('button', { name: /^Go there/ }).click()
  return (await asked).url()
}

test.describe('on an iPhone', () => {
  test.use({ userAgent: IPHONE })

  test('Apple Maps opens until another app is chosen', async ({ page }) => {
    expect(await goThere(page)).toContain('https://maps.apple.com/')
  })

  test('the app chosen in Settings stays, and opens', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByText('App used by “Go there”', { exact: true })).toBeVisible()
    const app = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
    await expect(app(/^(Apple Maps|Google Maps|Waze|OpenStreetMap)$/)).toHaveText(['Apple Maps', 'Google Maps', 'Waze'])
    await expect(app('Apple Maps')).toHaveAttribute('aria-pressed', 'true')
    await app('Waze').click()
    await page.reload()
    await expect(app('Waze')).toHaveAttribute('aria-pressed', 'true')

    expect(await goThere(page)).toContain('https://www.waze.com/ul?')
  })
})

test('Android has no such section', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Vehicle' })).toBeVisible()
  await expect(page.getByText(/used by “Go there”/)).toHaveCount(0)
})
