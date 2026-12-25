import { test, expect, phoneOnly } from './fixtures'

// The two ends of a trip share one line of a phone. Under 360 px their crosses
// leave the room to the names.

phoneOnly('the two closed fields of a trip')

const TRIP = '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.9,1.4442&dl=Valence'
const cross = /^Clear the/

test('a narrow screen gives the room of the crosses to the names', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(TRIP)
  for (const [end, name] of [['from', 'Toulouse'], ['to', 'Valence']] as const) {
    const field = page.getByTestId(`route-endpoint-${end}`)
    const text = field.getByText(name, { exact: true })
    await expect(text).toBeVisible()
    expect(await text.evaluate((el) => el.scrollWidth - el.clientWidth), name).toBe(0)
    await expect(field.getByRole('button', { name: cross })).toHaveCount(0)
  }
  // Another place takes one tap: the search opens empty
  await page.getByTestId('route-endpoint-from').getByRole('button').click()
  await expect(page.getByTestId('search-panel').getByRole('textbox')).toHaveValue('')
})

test('from 360 px each field keeps its cross', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto(TRIP)
  await expect(page.getByTestId('route-endpoint-from').getByRole('button', { name: cross })).toBeVisible()
  await expect(page.getByTestId('route-endpoint-to').getByRole('button', { name: cross })).toBeVisible()
})
