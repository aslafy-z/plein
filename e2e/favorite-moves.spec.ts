import { test, expect, seedFavoritePrices } from './fixtures'

// How the price of a favorite moved, from what the device has read of it.
const at = { init: 'ST', lat: 43.6101, lng: 1.4519 }
const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const DAY = 24 * 3_600_000

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastPos: TOULOUSE,
    lastFix: TOULOUSE,
    favorites: [
      { id: 'su', name: 'Station U · Croix-Blanche', ...at },
      { id: 'le', name: 'E.Leclerc · Labège', ...at },
      { id: 'te', name: 'TotalEnergies · Centre', ...at },
    ],
  },
})

test('a favorite says how its price moved, in the list and on its page', async ({ page }) => {
  const now = Date.now()
  await seedFavoritePrices(page, [
    // Diesel is at 1.67, 1.65 and 1.82 in the demo
    { id: 'su', diesel: [[1.7, now - 3 * DAY]] },
    { id: 'le', diesel: [[1.63, now - 10 * DAY]] },
    { id: 'te', diesel: [[1.9, now - 20 * DAY]] },
  ])
  await page.goto('/favorites')
  const row = (name: string) => page.getByTestId('favorite-row').filter({ hasText: name })
  const weekday = new Intl.DateTimeFormat('en', { weekday: 'long' }).format(now - 3 * DAY)
  const date = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(now - 10 * DAY)
  await expect(row('Croix-Blanche')).toContainText(new RegExp(`−0\\.03\\s€ since ${weekday}`))
  await expect(row('Labège')).toContainText(new RegExp(`\\+0\\.02\\s€ since ${date}`))
  // Too long ago
  await expect(row('Centre')).toBeVisible()
  await expect(row('Centre')).not.toContainText('since')

  await row('Croix-Blanche').click()
  await expect(page.getByTestId('lead-move')).toHaveText(new RegExp(`−0\\.03\\s€ since ${weekday}`))
})
