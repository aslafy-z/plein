import { test, expect, desktopOnly, gotoMap, settled } from './fixtures'
import type { Locator } from '@playwright/test'

// In a window the favorites stand in the panel, over a map of them.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const FAVORITES = [
  { id: 'le', name: 'E.Leclerc · Labège', init: 'EL', city: 'Labège', lat: 43.5611, lng: 1.5136 },
  { id: 'su', name: 'Station U · Croix-Blanche', init: 'SU', city: 'Toulouse', lat: 43.6101, lng: 1.4519 },
]
/** Nothing the demo source can give by id, far from the area it loaded */
const FAR = { id: 'far', name: 'Station du Port', init: 'SP', city: 'Marseille', lat: 43.2965, lng: 5.3698 }

const seed = { sourceId: 'demo', onboarded: true, lastPos: TOULOUSE, lastFix: TOULOUSE }
const box = async (l: Locator) => (await l.boundingBox())!

desktopOnly()

test.describe('two favorites', () => {
  test.use({ seed: { ...seed, favorites: FAVORITES } })

  test('are framed on the map beside their panel, without the circle', async ({ page }) => {
    await gotoMap(page)
    await page.getByRole('button', { name: 'Favorites', exact: true }).click()
    const panel = page.getByTestId('favorites-panel')
    await expect(page.getByTestId('favorite-row')).toHaveCount(2)
    await expect(panel).toContainText('+0.02')

    // As tall as its content
    const p = await box(panel)
    expect(p.height).toBeLessThan(300)

    const pins = page.locator('.pin-bubble')
    await expect(pins).toHaveCount(2)
    await expect(page.locator('.zone-circle')).toHaveCount(0)
    for (const pin of await pins.all())
      await expect.poll(async () => (await pin.boundingBox())?.x ?? 0).toBeGreaterThan(p.x + p.width)
    // Fitted to the two of them, not to a wider area
    await expect
      .poll(async () => {
        const [a, b] = [await pins.nth(0).boundingBox(), await pins.nth(1).boundingBox()]
        return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
      })
      .toBeGreaterThan(300)
  })

  test('a row and a pin open the page beside the list, and Close gives the list back', async ({ page }) => {
    await gotoMap(page)
    await page.getByRole('button', { name: 'Favorites', exact: true }).click()
    const beside = page.getByTestId('station-beside')
    await page.getByRole('button', { name: /^Station U · Croix-Blanche, / }).locator('.pin-bubble').click()
    await expect(beside.getByText('Station U · Croix-Blanche', { exact: true })).toBeVisible()
    await page.getByTestId('favorite-row').filter({ hasText: 'Labège' }).click()
    await expect(beside.getByText('E.Leclerc · Labège', { exact: true })).toBeVisible()
    await expect(page.getByTestId('favorite-row')).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Favorites', exact: true })).toHaveAttribute('aria-current', 'page')

    // Out from under the wider panel
    const panel = await box(page.getByTestId('favorites-panel'))
    expect(panel.width).toBe(772)
    const pin = page.getByRole('button', { name: /^E\.Leclerc · Labège, / }).locator('.pin-bubble')
    await expect
      .poll(async () => Math.abs(((await pin.boundingBox())?.x ?? 0) - (panel.x + panel.width + 1440) / 2))
      .toBeLessThan(60)

    await page.keyboard.press('Escape')
    await expect(beside).toHaveCount(0)
    await expect(page.getByTestId('favorites-panel')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/favorites')
  })

  test('the fuel list opens from the panel, with no price of a circle', async ({ page }) => {
    await gotoMap(page)
    await page.getByRole('button', { name: 'Favorites', exact: true }).click()
    await page.getByRole('button', { name: /^Fuel: / }).click()
    const list = page.getByRole('dialog', { name: 'Fuel' })
    await expect(list).toBeVisible()
    await expect(list).not.toContainText('€')
    await settled(list)
    await list.getByRole('button', { name: /^Unleaded 98/ }).click()
    await expect(page.getByRole('button', { name: 'Fuel: Unleaded 98, change', exact: true })).toBeVisible()
    await expect(page.getByTestId('favorites-panel')).not.toContainText('1.65')
  })
})

test.describe('favorites without a price', () => {
  test.use({ seed: { ...seed, fuel: 'lpg', favorites: [...FAVORITES, FAR] } })

  test('say why', async ({ page }) => {
    await page.goto('/favorites')
    const row = (name: string) => page.getByTestId('favorite-row').filter({ hasText: name })
    await expect(row('Croix-Blanche')).toContainText('not sold here')
    await expect(row('Station du Port')).toContainText('no price yet, tap to load the area')
  })
})

test.describe('a favorite the app cannot read by id', () => {
  test.use({ seed: { ...seed, favorites: [FAR] } })

  test('goes to its area on the map', async ({ page }) => {
    await gotoMap(page)
    await page.getByRole('button', { name: 'Favorites', exact: true }).click()
    await page.getByTitle('Show Station du Port on the map').first().click()
    await expect(page.getByTestId('zone-panel')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/')
  })
})

test.describe('a French favorite far from the area of the map', () => {
  const LYON = { lat: 45.764, lng: 4.8357 }
  const row = (id: string, ville: string, at: { lat: number; lng: number }, prix: string) => ({
    id,
    ville,
    adresse: '1 rue du Test',
    geom: { lat: at.lat, lon: at.lng },
    gazole_prix: prix,
  })
  test.use({
    seed: {
      ...seed,
      sourceId: 'fr',
      brandDiscounts: { TotalEnergies: 10 },
      favorites: [{ id: 'fr-69000001', name: 'TotalEnergies · Lyon', init: 'TO', city: 'Lyon', ...LYON }],
    },
  })

  for (const index of ['with', 'without'])
    test(`keeps its brand and its discount on its page, ${index} the brand index`, async ({ page }) => {
      await page.route('**/brands-fr.json', (r) =>
        r.fulfill({
          json: {
            v: 1,
            labels: ['TotalEnergies'],
            pois: index === 'with' ? [[LYON.lat, LYON.lng, 0]] : [],
          },
        }),
      )
      await page.route('**/proxy/fr/**', (r) => {
        const byId = (new URL(r.request().url()).searchParams.get('where') ?? '').startsWith('id in')
        return r.fulfill({
          json: {
            total_count: 1,
            results: [
              byId ? row('69000001', 'Lyon', LYON, '1.920') : row('31000001', 'Toulouse', TOULOUSE, '1.700'),
            ],
          },
        })
      })
      await gotoMap(page)
      await page.getByRole('button', { name: 'Favorites', exact: true }).click()
      const favorite = page.getByTestId('favorite-row')
      await expect(favorite).toContainText('1.82')
      await favorite.click()
      const beside = page.getByTestId('station-beside')
      await expect(beside.getByRole('heading', { name: 'TotalEnergies · Lyon' })).toBeVisible()
      await expect(beside.getByTestId('lead-fuel')).toContainText('1.82')
      // The stations around the map are in another city
      await expect(beside.getByTestId('lead-gap')).toHaveCount(0)

      await beside.getByRole('button', { name: 'Remove from favorites' }).click()
      await expect(favorite).toHaveCount(0)
      await beside.getByRole('button', { name: 'Add to favorites' }).click()
      await expect(favorite).toContainText('TotalEnergies · Lyon')
      await expect(favorite).toContainText('1.82')
    })
})

test.describe('many favorites', () => {
  test.use({
    seed: {
      ...seed,
      favorites: Array.from({ length: 30 }, (_, i) => ({ ...FAVORITES[0], id: `f${i}`, name: `Station ${i}` })),
    },
  })

  test('scroll in a panel that stays in the window', async ({ page }) => {
    await gotoMap(page)
    await page.getByRole('button', { name: 'Favorites', exact: true }).click()
    await expect(page.getByTestId('favorite-row')).toHaveCount(30)
    const p = await box(page.getByTestId('favorites-panel'))
    expect(p.y + p.height).toBeLessThanOrEqual(888)
    const last = page.getByTestId('favorite-row').last()
    await last.scrollIntoViewIfNeeded()
    const l = await box(last)
    expect(l.y + l.height).toBeLessThanOrEqual(888)
  })
})
