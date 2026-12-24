import type { Locator, Page } from '@playwright/test'
import { test, expect, phoneOnly } from './fixtures'

// The app sizes its texts in px: a reader who asks for larger ones gets each
// of them grown in place. Twice as large, none may cover another or leave the
// screen of a phone.

phoneOnly('a window has the room')

test.use({ viewport: { width: 360, height: 740 } })

const favorite = (id: string, name: string, city: string, lat: number, lng: number) => ({
  id, name, init: name.slice(0, 2).toUpperCase(), city, lat, lng,
})

/** Twice the size, line heights included */
async function enlarge(page: Page) {
  await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('.app-shell *')].filter((el) => !el.closest('.leaflet-container, svg'))
    const sizes = all.map((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight].map(parseFloat))
    all.forEach((el, i) => {
      el.style.setProperty('font-size', `${sizes[i][0] * 2}px`, 'important')
      if (sizes[i][1]) el.style.setProperty('line-height', `${sizes[i][1] * 2}px`, 'important')
    })
  })
}

/** Where the text itself is drawn, which can be past the box that holds it */
const textBox = (locator: Locator) =>
  locator.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const { left, right, top, bottom } = range.getBoundingClientRect()
    return { left, right, top, bottom }
  })

type Box = Awaited<ReturnType<typeof textBox>>
const overlap = (a: Box, b: Box) =>
  a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1

test.describe('demo', () => {
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      favorites: [favorite('bp', 'BP · Rocade Est', 'Toulouse', 43.61, 1.48), favorite('su', 'Super U · Toulouse', 'Toulouse', 43.6, 1.44)],
    },
  })

  test('Favorites: the name has room, the sort buttons stay on screen', async ({ page }) => {
    await page.goto('/favorites')
    const row = page.getByTestId('favorite-row').filter({ hasText: 'BP' })
    await expect(row).toContainText('€')
    await enlarge(page)
    const name = row.getByText(' · ').first()
    expect(await name.evaluate((el) => el.scrollHeight <= el.clientHeight + 2), 'the name is whole').toBe(true)
    const right = page.viewportSize()!.width
    for (const sort of ['Best choice', 'Price', 'Distance']) {
      const chip = (await page.getByText(sort, { exact: true }).boundingBox())!
      expect(chip.x + chip.width, sort).toBeLessThanOrEqual(right)
    }
  })

  test('Settings: the consumption stays in its box', async ({ page }) => {
    await page.goto('/settings')
    const value = page.getByText(/^[\d.]+\sL\/100\skm$/)
    await expect(value).toBeVisible()
    await enlarge(page)
    const slider = (await page.getByRole('slider', { name: 'Average consumption' }).boundingBox())!
    const box = await textBox(value)
    expect(box.right).toBeLessThanOrEqual(slider.x + slider.width + 1)
  })

  // Two of them: from three on, the detour is a bare figure
  test('Route: a way to refuel holds its detour', async ({ page }) => {
    await page.goto(
      '/route/results?a=43.6047,1.4442&al=Capitole&d=44.8378,-0.5792&dl=Bordeaux&f=diesel&t=50&c=9&tp=15',
    )
    const options = page.getByTestId('route-option')
    await expect(options).toHaveCount(2, { timeout: 30_000 })
    await enlarge(page)
    for (const option of await options.all()) {
      const button = (await option.boundingBox())!
      expect((await textBox(option)).right).toBeLessThanOrEqual(button.x + button.width)
    }
  })
})

test.describe('out of stock', () => {
  test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'e10' } })

  test('station page: the note leaves the name of the fuel alone', async ({ page }) => {
    await page.route('**/proxy/fr/**', (route) =>
      route.fulfill({
        json: {
          total_count: 1,
          results: [{
            id: '31000020', ville: 'Dryville', adresse: '1 rue du Test', geom: { lat: 43.605, lon: 1.444 },
            gazole_prix: '1.70',
            e10_rupture_type: 'temporaire',
            e10_rupture_debut: new Date(Date.now() - 2 * 24 * 3600_000).toISOString().slice(0, 19) + '+00:00',
          }],
        },
      }),
    )
    await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
    await page.goto('/station/fr-31000020')
    const lead = page.getByTestId('lead-fuel')
    const note = lead.getByText(/^out of stock since/)
    await expect(note).toBeVisible()
    await enlarge(page)
    expect(overlap(await textBox(lead.getByText('E10', { exact: true })), await textBox(note))).toBe(false)
  })
})
