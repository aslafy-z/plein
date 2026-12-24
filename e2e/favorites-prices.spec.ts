import { test, expect, loneDots, phoneOnly, seedStationsCache } from './fixtures'

// Issue #133: a favorite keeps its price outside the loaded zone. One favorite
// sits in the live demo area (Toulouse), the other in a Paris area that only
// exists in the durable station cache — the « Favorites » tab must show both prices
// side by side, without visiting either zone, and without any network fetch
// (the seeded price is fresh, so the bounded refresh has nothing to do).

const PARIS = { lat: 48.8566, lng: 2.3522 }

const parisStation = {
  id: 'fr-remote1',
  name: 'Station · Paris',
  init: 'PA',
  lat: PARIS.lat,
  lng: PARIS.lng,
  address: '1 rue de Rivoli',
  city: 'Paris',
  prices: { diesel: { value: 1.612, updatedAt: new Date(Date.now() - 30 * 3_600_000).toISOString() } },
  tags: [],
  services: [],
  highway: false,
}

const seed = {
  sourceId: 'demo',
  onboarded: true,
  favorites: [
    // 'su' is the demo dataset's Station U (diesel 1.67) — in the live area
    { id: 'su', name: 'Station U · Croix-Blanche', init: 'SU', lat: 43.6101, lng: 1.4519 },
    { id: 'fr-remote1', name: 'Station · Paris', init: 'PA', lat: PARIS.lat, lng: PARIS.lng },
  ],
}

test.use({ seed })

test('favorites in two areas show both prices at once', async ({ page }, testInfo) => {
  await seedStationsCache(page, [
    {
      source: 'fr',
      center: PARIS,
      fetchRadiusKm: 25,
      ageMs: 60_000,
      stations: [parisStation],
    },
  ])

  await page.goto('/favorites')

  // The live demo price and the cached out-of-zone price, side by side
  await expect(page.getByText('1.67 €')).toBeVisible()
  await expect(page.getByText('1.61 €')).toBeVisible()
  // From one day on, a price gives its age; a price of the day does not. The
  // rows of a window are shorter: only a price too old to compare has it.
  const parisRow = page.getByTestId('favorite-row').filter({ hasText: 'Station · Paris' })
  if (testInfo.project.name === 'mobile') await expect(parisRow).toContainText(/Upd\./)
  else await expect(parisRow).not.toContainText(/Upd\./)
  await expect(parisRow).not.toContainText('—')
  await expect(page.getByTestId('favorite-row').filter({ hasText: 'Station U · Croix-Blanche' })).not.toContainText(/Upd\./)
})

test.describe('on a phone, whatever its width', () => {
  phoneOnly()
  test.use({ seed: { ...seed, lastFix: { lat: 43.6047, lng: 1.4442 } } })

  test('no line of facts ends with a dot', async ({ page }) => {
    await seedStationsCache(page, [
      { source: 'fr', center: PARIS, fetchRadiusKm: 25, ageMs: 60_000, stations: [parisStation] },
    ])
    await page.goto('/favorites')
    await expect(page.getByText(/Upd\./)).toBeVisible()
    const found: string[] = []
    for (let width = 320; width <= 430; width += 10) {
      await page.setViewportSize({ width, height: 840 })
      for (const text of await loneDots(page, 'favorite-row')) found.push(`${width}: ${text}`)
    }
    expect(found).toEqual([])
  })
})
