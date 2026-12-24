import type { Page } from '@playwright/test'
import { test, expect, ZONE_HEADING, leaveWelcome, emptyFavorites } from './fixtures'

// A shared /station/<id> link is often someone's first contact with the app,
// so it lands on the onboarding walkthrough. The destination must survive it —
// finishing the walkthrough used to always drop the user on the map.

test.use({ seed: { sourceId: 'demo' } })

test('a station link followed before onboarding opens after it', async ({ page }) => {
  await page.goto('/station/su')
  await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()

  await leaveWelcome(page)

  await expect(page.getByText('Station U · Croix-Blanche').first()).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe('/station/su')
})

test('the link survives a refresh in the middle of the walkthrough', async ({ page }) => {
  await page.goto('/station/su')
  await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()

  await page.reload()
  await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()
  await leaveWelcome(page)

  await expect(page.getByText('Station U · Croix-Blanche').first()).toBeVisible({ timeout: 15_000 })
})

test('a tab link followed before onboarding opens after it', async ({ page }) => {
  await page.goto('/favorites')
  await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()

  await leaveWelcome(page)

  await expect(emptyFavorites(page)).toBeVisible({
    timeout: 15_000,
  })
  expect(new URL(page.url()).pathname).toBe('/favorites')
})

test('onboarding opened on / still lands on the map', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()

  await leaveWelcome(page)

  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe('/')
})

test('back from a fiche reached through onboarding stays in the app', async ({ page }) => {
  await page.goto('/station/su')
  await leaveWelcome(page)
  await expect(page.getByText('Station U · Croix-Blanche').first()).toBeVisible({ timeout: 15_000 })

  await page.getByRole('button', { name: /^(Back|Close the station page)$/ }).click()

  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe('/')
})

const savedFuel = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1') ?? '{}').fuel)

test('the fuel picked on the first screen is kept when the link had the same one', async ({ page }) => {
  await page.goto('/?ll=43.6047,1.4442&f=e10')
  await leaveWelcome(page, 'Continue without location', 'E10')
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
  expect(await savedFuel(page)).toBe('e10')
})

test.describe('for a user who already has a fuel', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel' } })

  test('the fuel of a link becomes theirs once they pick it', async ({ page }) => {
    await page.goto('/?ll=43.6047,1.4442&f=e10')
    await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
    // Opening a link chooses nothing
    expect(await savedFuel(page)).toBe('diesel')

    await page.getByRole('button', { name: /E10/ }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: /E10/ }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await savedFuel(page)).toBe('e10')
  })
})
