import { test, expect, phoneOnly } from './fixtures'

// The chips over the map say the fuel, the radius and the filters in words.
// On a narrow phone the long ones go on a second line, never past the edge.

phoneOnly('the row of chips of the phone')

test.use({
  viewport: { width: 360, height: 780 },
  seed: { sourceId: 'demo', onboarded: true, locale: 'es', changelogSeen: '2026-01-01' },
})

test('the longest chips all stay on a narrow screen', async ({ page }) => {
  await page.goto('/?ll=43.6047,1.4442&z=11&f=e10&r=25&b=Esso')
  const fuel = page.locator('#fuel-button')
  await expect(fuel).toHaveText('Gasolina 95 E10')
  await expect(page.getByRole('button', { name: 'Radio 25\u00a0km' })).toBeVisible()
  const row = fuel.locator('..')
  await expect(row.getByRole('button')).toHaveCount(4)
  const edges = await row
    .getByRole('button')
    .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().right))
  for (const right of edges) expect(right).toBeLessThanOrEqual(360 - 16)
})
