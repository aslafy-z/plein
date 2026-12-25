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

test('favorites in two areas show both prices at once', async ({ page }) => {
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
  // From one day on, a price gives its age; a price of the day does not
  const parisRow = page.getByTestId('favorite-row').filter({ hasText: 'Station · Paris' })
  await expect(parisRow).toContainText(/Upd\./)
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

test.describe('two favorites with old prices, one saved without its address', () => {
  const station = (n: number, address?: string) => ({
    id: `fr-7500000${n}`,
    name: `Station ${n} · Paris`,
    init: 'SP',
    city: 'Paris',
    ...(address ? { address } : {}),
    ...PARIS,
  })
  test.use({ seed: { ...seed, favorites: [station(1, '1 rue de Rivoli'), station(2)] } })

  for (const removed of [false, true])
    test(`shows the prices that arrive late${removed ? ', one star taken off meanwhile' : ''}`, async ({ page }) => {
      let answer = () => {}
      const late = new Promise<void>((resolve) => (answer = resolve))
      await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
      await page.route('**/proxy/fr/**', async (r) => {
        await late
        await r.fulfill({
          json: {
            total_count: 2,
            results: [1, 2].map((n) => ({
              id: `7500000${n}`,
              ville: 'Paris',
              adresse: `${n} rue de Rivoli`,
              geom: { lat: PARIS.lat, lon: PARIS.lng },
              gazole_prix: `1.4${n}0`,
            })),
          },
        })
      })
      await seedStationsCache(page, [
        {
          source: 'fr',
          center: PARIS,
          fetchRadiusKm: 25,
          ageMs: 50 * 3_600_000,
          stations: [1, 2].map((n) => ({
            ...parisStation,
            ...station(n, `${n} rue de Rivoli`),
            prices: { diesel: { value: 1.6 + n / 100 } },
          })),
        },
      ])

      const asked = page.waitForRequest('**/proxy/fr/**')
      await page.goto('/favorites')
      const rows = page.getByTestId('favorite-row')
      await expect(rows.filter({ hasText: '1.61' })).toHaveCount(1)
      await expect(rows.filter({ hasText: '1.62' })).toHaveCount(1)
      await asked
      if (removed) {
        await page.getByRole('button', { name: /^Remove Station 2 .* from favorites/ }).click()
        await expect(rows).toHaveCount(1)
      }
      answer()
      await expect(rows.filter({ hasText: '1.41' })).toHaveCount(1)
      await expect(rows.filter({ hasText: '1.42' })).toHaveCount(removed ? 0 : 1)
    })
})

test.describe('a French favorite the map never goes to', () => {
  const LYON = { lat: 45.764, lng: 4.8357 }
  const favorite = (name: string) => ({ id: 'fr-69000001', name, init: 'LY', city: 'Lyon', ...LYON })

  for (const saved of ['Station · Lyon', 'TotalEnergies · Lyon'])
    test.describe(`saved as ${saved}`, () => {
      test.use({ seed: { ...seed, brandDiscounts: { TotalEnergies: 10 }, favorites: [favorite(saved)] } })

      test('shows its price first, and has its brand and its discount', async ({ page }) => {
        let answer = () => {}
        const late = new Promise<void>((resolve) => (answer = resolve))
        let brandsAsked = 0
        await page.route('**/brands-fr.json', async (r) => {
          brandsAsked++
          await late
          await r.fulfill({ json: { v: 1, labels: ['TotalEnergies'], pois: [[LYON.lat, LYON.lng, 0]] } })
        })
        await page.route('**/proxy/fr/**', (r) =>
          r.fulfill({
            json: {
              total_count: 1,
              results: [
                { id: '69000001', ville: 'Lyon', adresse: '1 rue du Test', geom: { lat: LYON.lat, lon: LYON.lng }, gazole_prix: '1.920' },
              ],
            },
          }),
        )
        await page.goto('/favorites')
        const row = page.getByTestId('favorite-row')
        const brandless = saved.startsWith('Station')
        await expect(row).toContainText(brandless ? '1.92' : '1.82')
        await expect(row).toContainText(saved)
        // The brands weigh 300 kB: not for a favorite that has its own
        if (!brandless) await page.waitForTimeout(500)
        await expect.poll(() => brandsAsked).toBe(brandless ? 1 : 0)

        answer()
        await expect(row).toContainText('TotalEnergies · Lyon')
        await expect(row).toContainText('1.82')
      })
    })
})
