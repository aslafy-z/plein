import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

/**
 * The few specs a trip through the app needs, every Monday
 * (.github/workflows/webkit.yml): the phone layout in WebKit, Safari's engine,
 * and the window in Firefox. Both are slower to answer under test than
 * Chromium, hence the longer waits.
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
  projects: [
    { name: 'webkit', use: { ...devices['iPhone 14'] } },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        viewport: { width: 1440, height: 900 },
        launchOptions: {
          firefoxUserPrefs: {
            // As in playwright.config.ts
            'webgl.disabled': true,
            // Refuse the position at once, as Chromium does under test: the
            // question would otherwise stay open
            'permissions.default.geo': 2,
          },
        },
      },
    },
  ],
})
