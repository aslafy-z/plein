import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

/**
 * The phone layout in WebKit, Safari's engine: the few specs a trip through
 * the app needs, every Monday (.github/workflows/webkit.yml). WebKit under
 * test is slower to answer than Chromium, hence the longer waits.
 */
export default defineConfig({
  ...base,
  testMatch: [
    'map-drag-circle',
    'map-share',
    'short-screen',
    'search-results',
    'filters',
    'station-detail',
    'favorites',
    'route',
    'trip-after-reload',
    'back-after-reload',
    'force-offline',
    'theme',
  ].map((name) => `**/${name}.spec.ts`),
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { ...base.use, launchOptions: {} },
  projects: [{ name: 'webkit', use: { ...devices['iPhone 14'] } }],
})
