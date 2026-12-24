import { test, expect, gotoMap, phoneOnly, closeZoneList, openZoneList } from './fixtures'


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
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

    await page.goBack()
    await expect(page.locator(`[data-station-id="${id}"]`)).toBeFocused()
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
