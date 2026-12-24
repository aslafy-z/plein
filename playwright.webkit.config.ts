import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

/** The phone layout in Safari's engine */
export default defineConfig({
  ...base,
  retries: 1,
  timeout: 60_000,
  use: { ...base.use, launchOptions: {} },
  projects: [{ name: 'webkit', use: { ...devices['iPhone 14'] } }],
})
