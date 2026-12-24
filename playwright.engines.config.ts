import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: { ...base.use, launchOptions: {} },
  projects: [
    { name: 'webkit', use: { ...devices['iPhone 14'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 390, height: 844 } } },
  ],
})
