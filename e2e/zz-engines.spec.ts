import { test, expect, filtersChip, gotoMap, ZONE_HEADING } from './fixtures'

test.use({ seed: { sourceId: 'demo', onboarded: true } })

// How late the step back lands when pictures still hold the load of the page
for (const held of [0, 6000])
  test(`popstate against load, pictures held ${held} ms`, async ({ page, browserName }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { log: string[] }
      w.log = []
      const note = (what: string) => w.log.push(`${what} ${Math.round(performance.now())}`)
      const back = history.back.bind(history)
      history.back = () => { note('back()'); back() }
      // A picture in the page, for the load to wait on
      addEventListener('DOMContentLoaded', () => {
        const img = document.body.appendChild(new Image())
        img.src = '/slow.png'
      })
      addEventListener('load', () => note('load'))
      addEventListener('popstate', () => note('popstate'))
    })
    await page.route('**/slow.png', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }))
    await gotoMap(page)
    await filtersChip(page).click()
    await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible()
    let holding = held
    await page.route('**/slow.png', async (r) => {
      if (holding) await new Promise((done) => setTimeout(done, holding))
      await r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }).catch(() => {})
    })
    await page.reload({ waitUntil: 'commit' })
    await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 20_000 })
    const at = () => page.evaluate(() => Math.round(performance.now()))
    const shown = await at()
    await filtersChip(page).click()
    await page.getByText(/^Show \d+ stations?$/).click()
    const asked = await at()
    await expect(page.getByRole('dialog', { name: 'Filters' })).toHaveCount(0, { timeout: 20_000 })
    const closed = await at()
    await page.waitForTimeout(held + 1000)
    holding = 0
    const log = await page.evaluate(() => (window as unknown as { log: string[] }).log)
    console.log('ENGINE', browserName, `held=${held}`, `zone=${shown} close-asked=${asked} closed=${closed}`, log.join(' | '),
      await page.evaluate(() => JSON.stringify(history.state)))
  })
