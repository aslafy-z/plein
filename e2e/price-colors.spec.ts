import { test, expect, gotoMap, openZoneList } from './fixtures'
import type { Locator, Page } from '@playwright/test'

// One station, one color: the level of a price is the same on its pin, on the
// card, on its row, in Favorites and on its page.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const NAMES = { low: '1 rue du Test', mid: '2 rue du Test', high: '3 rue du Test' }
// Apart from each other, so that no label covers another pin
const STATIONS = [
  { id: 31000001, adresse: NAMES.low, price: 1.7, lat: 43.6167, lng: 1.4442 },
  { id: 31000002, adresse: NAMES.mid, price: 1.82, lat: 43.5957, lng: 1.4242 },
  { id: 31000003, adresse: NAMES.high, price: 1.99, lat: 43.6007, lng: 1.4662 },
]

test.use({
  seed: {
    sourceId: 'fr',
    onboarded: true,
    sheetHint: false,
    lastFix: TOULOUSE,
    lastPos: TOULOUSE,
    favorites: STATIONS.map((s) => ({
      id: `fr-${s.id}`,
      name: s.adresse,
      init: 'T',
      lat: s.lat,
      lng: s.lng,
    })),
  },
})

const color = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color)

/** The theme's own colors, resolved the way the browser reports them */
const palette = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'))
    const read = (name: string) => {
      probe.style.color = `var(--c-${name})`
      return getComputedStyle(probe).color
    }
    const out = { deal: read('accent'), mid: read('ink'), high: read('warn') }
    probe.remove()
    return out
  })

test('a price has the same color on the map, the card, a row, Favorites and its page', async ({
  page,
}, testInfo) => {
  await page.route('**/proxy/fr/**', (route) =>
    route.fulfill({
      json: {
        total_count: STATIONS.length,
        results: STATIONS.map((s) => ({
          id: String(s.id),
          ville: 'Testville',
          adresse: s.adresse,
          geom: { lat: s.lat, lon: s.lng },
          gazole_prix: s.price.toFixed(3),
          gazole_maj: new Date(Date.now() - 3_600_000).toISOString(),
        })),
      },
    }),
  )
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await gotoMap(page)
  const ink = await palette(page)
  expect(new Set(Object.values(ink)).size).toBe(3)

  const levels = [
    ['deal', '1.70'],
    ['mid', '1.82'],
    ['high', '1.99'],
  ] as const
  for (const [tier, price] of levels) {
    // Tapped where it is drawn, then read on the card
    await page
      .getByRole('button', { name: `${price} € per litre` })
      .locator('.pin-bubble, .pin-dot')
      .click()
    const pin = page.locator('.pin-bubble', { hasText: price })
    await expect(pin).toHaveCount(1)
    await expect(page.locator('.pin-bubble--deal', { hasText: price })).toHaveCount(
      tier === 'deal' ? 1 : 0,
    )
    await expect(page.locator('.pin-bubble--high', { hasText: price })).toHaveCount(
      tier === 'high' ? 1 : 0,
    )
    await expect(page.getByTestId('zone-price')).toHaveText(`${price} €`)
    expect(await color(page.getByTestId('zone-price')), `card ${price}`).toBe(ink[tier])
  }

  // The last one selected is on the card, the others are rows
  await openZoneList(page)
  for (const [tier, price] of levels.slice(0, 2)) {
    const row = page.getByTestId('zone-list').getByText(`${price} €`, { exact: true })
    expect(await color(row), `row ${price}`).toBe(ink[tier])
  }

  await page.getByText('Favorites', { exact: true }).last().click()
  for (const [tier, price] of levels) {
    const row = page.getByText(`${price} €`, { exact: true }).filter({ visible: true })
    await expect(row).toHaveCount(1)
    expect(await color(row), `favorite ${price}`).toBe(ink[tier])
  }

  for (const [i, [tier, price]] of levels.entries()) {
    await page.goto(`/station/fr-${STATIONS[i].id}`)
    const own = page.getByText(`${price} €`, { exact: true }).filter({ visible: true }).last()
    await expect(own).toBeVisible()
    await expect.poll(() => color(own), { message: `page ${price}` }).toBe(ink[tier])
    // A phone draws the station on a small map of its own
    const tip = page.getByLabel('Map of the station').locator('.pin-tip')
    if (testInfo.project.name === 'mobile' && tier !== 'mid')
      expect(await tip.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(ink[tier])
  }
})
