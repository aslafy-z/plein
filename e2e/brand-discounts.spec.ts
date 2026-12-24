import { test, expect, gotoMap, phoneOnly, unfold } from './fixtures'

// A loyalty discount changes what the driver pays, so it changes the best
// choice and the pins. The station's own price stays beside it, and is the one
// shared.

test.use({
  seed: { sourceId: 'demo', onboarded: true, brandDiscounts: { TotalEnergies: 29 } },
})

test('a discount entered in Settings decides the best choice', async ({ page }) => {
  await gotoMap(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await unfold(page, 'discounts')
  const rows = page.getByTestId('discount')
  await expect(rows).toHaveCount(1)

  const raise = page.getByRole('button', { name: 'Raise the TotalEnergies discount' })
  await raise.click()
  await expect(rows).toContainText('−30 c/L')
  await expect(raise).toBeDisabled()

  await page.getByRole('combobox', { name: 'Add a brand' }).selectOption('Avia')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText('−5 c/L')
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Lower the Avia discount' }).click()
  await expect(rows).toHaveCount(1)
  await expect(page.getByRole('combobox', { name: 'Add a brand' })).toBeFocused()

  // It survives a reload
  await page.reload()
  await gotoMap(page)
  await expect(page.getByTestId('zone-price')).toHaveText('1.52 €')
  await expect(page.getByText('official price 1.82 €').first()).toBeAttached()
  await expect(page.locator('.pin-bubble', { hasText: '1.52' })).toHaveCount(1)
  await expect(page.locator('.pin-bubble', { hasText: '1.82' })).toHaveCount(0)

  await page.goto('/station/te')
  await expect(page.getByTestId('lead-fuel')).toContainText('1.52')
  await expect(page.getByTestId('lead-fuel')).toContainText('1.82')
})

test('the cross of a line takes its brand out', async ({ page }) => {
  await gotoMap(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await unfold(page, 'discounts')
  await page.getByRole('button', { name: 'Remove the TotalEnergies discount' }).click()
  await expect(page.getByTestId('discount')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Add a brand' })).toBeFocused()
})

test.describe('shared', () => {
  phoneOnly('a window opens a card, which carries no price')

  test('the text gives the price on the sign', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { shared: { text?: string }[] }
      w.shared = []
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: (data: { text?: string }) => {
          w.shared.push(data)
          return Promise.resolve()
        },
      })
    })
    await page.goto('/station/te')
    await expect(page.getByTestId('lead-fuel')).toContainText('1.53')
    await page.getByRole('button', { name: /^Share/ }).first().click()
    const text = await page.evaluate(
      () => (window as unknown as { shared: { text?: string }[] }).shared[0]?.text,
    )
    expect(text).toContain('1.82')
    expect(text).not.toContain('1.53')
  })
})
