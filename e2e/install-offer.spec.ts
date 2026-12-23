import { test, expect, gotoMap } from './fixtures'

// Chromium offers the install through an event the test browser never fires

test.use({ seed: { sourceId: 'demo', onboarded: true } })

/** The event the browser fires once the app can be installed, its dialog answered no */
const offer = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'dismissed' }),
    })
    window.dispatchEvent(event)
  })

test('a no to the install dialog puts the offer away for good, except in Settings', async ({
  page,
}) => {
  await gotoMap(page)
  const install = page.getByRole('button', { name: /^(⤓ )?Install/ })
  await expect(install).toHaveCount(0)
  await offer(page)
  await install.click()
  await expect(install).toHaveCount(0)

  await page.goto('/settings')
  await expect(page.getByText('Default fuel')).toBeVisible()
  await offer(page)
  await expect(install).toHaveCount(1)
})
