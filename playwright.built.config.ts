import { defineConfig } from '@playwright/test'
import base from './playwright.config'

/**
 * The specs that need the built app (`npm run e2e:built`). Each one serves
 * `dist/` itself, so it can take the host down or deploy a version under it.
 */
export default defineConfig({
  ...base,
  testDir: 'e2e-built',
  webServer: undefined,
  use: {
    ...base.use,
    launchOptions: {
      ...base.use?.launchOptions,
      // The service worker's own requests escape `page.route`: only the local
      // host resolves, so no run depends on a map server.
      args: [
        ...(base.use?.launchOptions?.args ?? []),
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      ],
    },
  },
})
