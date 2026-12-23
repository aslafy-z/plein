import { test, expect, phoneOnly } from './fixtures'

// A favorite's card holds the name, the price and the remove star on one line:
// on a phone all of it has to stay inside the screen, down to the narrowest.

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
    favorites: [
      { id: 'le', name: 'E.Leclerc · Labège', init: 'EL', city: 'Labège', lat: 43.5611, lng: 1.5136 },
      { id: 'su', name: 'Station U · Croix-Blanche', init: 'SU', city: 'Toulouse', lat: 43.6101, lng: 1.4519 },
    ],
  },
})

phoneOnly('the width under test is a phone’s')

for (const width of [320, 360, 390]) {
  test(`the price and the remove star fit a ${width} px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    await page.goto('/favorites')
    for (const part of [
      page.getByText('1.65 €'),
      page.getByText('1.67 €'),
      page.getByRole('button', { name: 'Remove E.Leclerc · Labège from favorites' }),
      page.getByRole('button', { name: 'Remove Station U · Croix-Blanche from favorites' }),
    ]) {
      await expect(part).toBeVisible({ timeout: 15_000 })
      const box = (await part.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(width)
    }
  })
}
