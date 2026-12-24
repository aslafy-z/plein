import { test, expect } from './fixtures'
import type { Locator } from '@playwright/test'

// Windows' high contrast drops every background: a choice shown by its fill
// alone has to be told another way.

const css = (el: Locator, name: string) => el.evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name)

test.beforeEach(({ page }) => page.emulateMedia({ forcedColors: 'active' }))

test('what is chosen stands out', async ({ page }) => {
  await page.goto('/settings')
  const chosen = page.getByRole('button', { name: 'Dark', exact: true })
  const other = page.getByRole('button', { name: 'Light', exact: true })
  await chosen.click()
  await expect(chosen).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => (await css(chosen, 'background-color')) !== (await css(other, 'background-color'))).toBe(true)
  await expect.poll(async () => (await css(chosen, 'color')) !== (await css(chosen, 'background-color'))).toBe(true)
})

test('the switches show their side', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('button', { name: /^Offline data/ }).click()
  const toggle = page.getByTestId('force-offline-toggle')
  const track = toggle.locator('> [aria-hidden]')
  const before = await css(track, 'background-color')
  await toggle.click()
  await expect.poll(() => css(track, 'background-color')).not.toBe(before)
})

test('the price labels have no tip, the main button has a line', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pin-bubble').first()).toBeVisible()
  await expect(page.locator('.pin-tip').first()).toBeHidden()
  await page.locator('[data-station-id]').first().evaluate((e: HTMLElement) => e.click())
  const go = page.getByRole('button', { name: /^Go there/ }).last()
  await expect(go).toBeVisible()
  expect(await css(go, 'border-top-width')).toBe('1px')
})
