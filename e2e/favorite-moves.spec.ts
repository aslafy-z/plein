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

test('the page of a favorite says how its price moved, the list does not', async ({ page }) => {
  const now = Date.now()
  await seedFavoritePrices(page, [
    // Diesel is at 1.67, 1.65 and 1.82 in the demo
    { id: 'su', diesel: [[1.7, now - 3 * DAY]] },
    { id: 'le', diesel: [[1.63, now - 10 * DAY]] },
    { id: 'te', diesel: [[1.9, now - 20 * DAY]] },
  ])
  const move = page.getByTestId('lead-move')
  const open = async (id: string) => {
    await page.goto(`/station/${id}`)
    await expect(page.getByTestId('lead-fuel')).toContainText('Diesel')
  }
  const said = (at: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en', options).format(at)

  await open('su')
  await expect(move).toHaveText(new RegExp(`^−0\\.03\\s€ since ${said(now - 3 * DAY, { weekday: 'long' })}$`))
  await open('le')
  await expect(move).toHaveText(
    new RegExp(`^\\+0\\.02\\s€ since ${said(now - 10 * DAY, { day: 'numeric', month: 'short' })}$`),
  )
  // Too long ago
  await open('te')
  await expect(move).toHaveCount(0)

  await page.goto('/favorites')
  await expect(page.getByTestId('favorite-row')).toHaveCount(3)
  await expect(page.getByTestId('favorite-row').filter({ hasText: 'since' })).toHaveCount(0)
})
