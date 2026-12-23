import { test, expect, gotoMap, phoneOnly } from './fixtures'

// The demo card recommends Station U · Croix-Blanche (cheapest effective
// price of the zone), whose page is fully deterministic: five priced fuels,
// all at the zone's lowest. The comparison itself is unit-tested — this checks
// the page actually renders it.

test('the page leads with your fuel, then the others and the services', async ({ page }) => {
  await gotoMap(page)
  await page.getByText(/Upd\. /).first().click()

  await expect(page.getByText('12 route de la Croix-Blanche · 31000 Toulouse')).toBeVisible()
  // The name says « Station U », the brand is « Système U »
  await expect(page.getByText('Système U')).toBeVisible()

  const lead = page.getByTestId('lead-fuel')
  await expect(lead).toContainText('Diesel')
  await expect(lead).toContainText('1.67 €')
  await expect(lead.getByTestId('lead-gap')).toHaveText('cheapest')
  await expect(lead).toContainText('Open 24/7')

  // The lead fuel is not repeated; a fuel at the zone's lowest states no gap
  const others = page.getByTestId('other-fuel')
  await expect(others.filter({ hasText: 'Diesel' })).toHaveCount(0)
  await expect(others.filter({ hasText: 'E85' })).toContainText('0.84 €')
  await expect(others.filter({ hasText: '+0.' })).toHaveCount(0)

  // Demo data is labelled as such on the page — never fake social proof
  await expect(page.getByText('demo data', { exact: true })).toBeVisible()

  await expect(page.getByText('Air pump')).toBeVisible()
  await expect(page.getByText('Car wash')).toBeVisible()
})

test('the page of a dearer station states its gap, and follows the fuel', async ({ page }) => {
  await page.goto('/station/mo')
  await expect(page.getByTestId('lead-gap')).toHaveText(/^\+0\.\d\d vs the lowest$/, {
    timeout: 15_000,
  })
  await page.goto('/station/mo?f=e10')
  await expect(page.getByTestId('lead-fuel')).toContainText('E10')
  await expect(page.getByTestId('other-fuel').filter({ hasText: 'Diesel' })).toHaveCount(1)
})

// The mini-map only exists on the phone fiche — the desktop one stacks over
// the live map, which already shows the station's pin
test.describe('mini-map pin', () => {
  phoneOnly('the desktop fiche has no mini-map')

  test('the fiche pin wears the enseigne logo, initials only without one', async ({ page }) => {
    await page.goto('/station/su')
    await expect(page.getByText('Station U · Croix-Blanche')).toBeVisible({ timeout: 15_000 })

    const pin = page.locator('[aria-label="Map of the station"] .pin-bubble')
    await expect(pin).toHaveCount(1)
    await expect(pin.locator('div')).toHaveCSS('background-image', /brand-icons\/u\.png/)

    // Garage Morel is independent: no logo to show, so the initials stay
    await page.goto('/station/mo')
    await expect(page.getByText('Garage Morel')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="Map of the station"] .pin-bubble')).toHaveText('GM')
  })
})
