import type { Page } from '@playwright/test'
import { test, expect, gotoMap, desktopOnly, phoneOnly, closeZoneList, openZoneList } from './fixtures'


test.describe('phone', () => {
  phoneOnly('a window keeps the screen beside what opens')

  test('the search keeps Tab inside and gives focus back', async ({ page }) => {
    await gotoMap(page)
    const opener = page.getByRole('button', { name: 'Search a place' })
    // Said aloud to a phone, the words shown press the button
    await expect(opener).toHaveAccessibleName('Search a place or a route…')
    await opener.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByTestId('search-panel')
    await expect(panel.getByRole('textbox')).toBeFocused()

    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab')
      expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(opener).toBeFocused()
  })

  test('a station page starts at its name, and Back returns to its row', async ({ page }) => {
    await gotoMap(page)
    await openZoneList(page)
    const row = page.getByTestId('zone-row').nth(1)
    const id = await row.getAttribute('data-station-id')
    await row.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.page-in').getByRole('heading', { level: 1 })).toBeFocused()

    await page.goBack()
    await expect(page.locator(`[data-station-id="${id}"]`)).toBeFocused()
  })
})

test.describe('window', () => {
  desktopOnly()

  const name = (page: Page) => page.getByTestId('zone-panel').getByRole('heading', { level: 1 })

  test('a station opened with the keyboard starts at its name, and Escape returns to its row', async ({ page }) => {
    await gotoMap(page)
    // The card on top names the station too as its page closes, and must not
    // take the focus: several rows, since it depends on which is drawn first
    for (const n of [1, 2, 3, 1, 2, 3]) {
      const row = page.getByTestId('zone-row').nth(n)
      const id = await row.getAttribute('data-station-id')
      await row.focus()
      await page.keyboard.press('Enter')
      await expect(name(page)).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.locator(`[data-station-id="${id}"]`)).toBeFocused()
    }
  })

  test('the card on top opens the same way', async ({ page }) => {
    await gotoMap(page)
    const card = page.locator('[data-opens-station]:not([data-testid="zone-row"])').first()
    await card.focus()
    await page.keyboard.press('Enter')
    await expect(name(page)).toBeFocused()
  })

  test('a click with the mouse leaves the focus on its row', async ({ page }) => {
    await gotoMap(page)
    const row = page.getByTestId('zone-row').nth(1)
    await row.click()
    await expect(name(page)).toBeVisible()
    await expect(name(page)).not.toBeFocused()
    await expect(page.locator('[data-testid="zone-row"]:focus')).toHaveCount(1)
  })

  test.describe('a place looked up before', () => {
    test.use({
      seed: {
        sourceId: 'demo',
        onboarded: true,
        searchHistory: [
          { label: 'Albi', kind: 'city', point: { lat: 43.928, lng: 2.148 } },
          { label: 'Bordeaux', kind: 'city', point: { lat: 44.84, lng: -0.58 } },
        ],
      },
    })

    test('a place picked on the map leaves the focus on the search', async ({ page }) => {
      await gotoMap(page)
      await page.keyboard.press('/')
      await page.getByPlaceholder('Town, address…').fill('Albi')
      await expect(page.getByTestId('place-row').first()).toBeVisible()
      await page.keyboard.press('ArrowDown')
      await expect(page.getByTestId('place-row').first()).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('button', { name: /^Search a place: Albi/ })).toBeFocused()
    })

    test('a place picked for a trip leaves the focus in its field, closed', async ({ page }) => {
      await page.goto('/route')
      for (const [endpoint, place] of [['from', 'Albi'], ['to', 'Bordeaux']]) {
        const input = page.getByTestId(`route-endpoint-${endpoint}`).getByRole('textbox')
        await input.focus()
        await input.fill(place)
        const row = page.getByTestId('place-row').filter({ hasText: place }).first()
        await expect(row).toBeVisible()
        await row.focus()
        await page.keyboard.press('Enter')
        await expect(input).toHaveValue(new RegExp(place))
        await expect(input).toBeFocused()
        await expect(page.getByTestId('search-suggestions')).toHaveCount(0)
        // The next letter would replace the name
        await expect.poll(() => input.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toMatch(new RegExp(`^${place}`))
      }
    })
  })
})

test('each screen has a title, for the page and for the tab', async ({ page }) => {
  await gotoMap(page)
  await closeZoneList(page)
  await expect(page).toHaveTitle('Plein. — a fair price at the pump')
  for (const [path, name] of [
    ['/', 'Map'],
    ['/route', 'Route'],
    ['/favorites', 'Favorites'],
    ['/settings', 'Settings'],
    ['/station/bp', 'BP · Rocade Est'],
  ]) {
    await page.goto(path)
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(name)
    if (path !== '/') await expect(page).toHaveTitle(`${name} · Plein.`)
  }
})
