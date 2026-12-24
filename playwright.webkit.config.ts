import { defineConfig } from '@playwright/test'
import base from './playwright.config'

/** One run of the window layout in Firefox */
export default defineConfig({
  ...base,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: 1,
  use: { ...base.use, launchOptions: { firefoxUserPrefs: { 'webgl.disabled': true } } },
  projects: [{ name: 'desktop', use: { browserName: 'firefox', viewport: { width: 1440, height: 900 } } }],
})
