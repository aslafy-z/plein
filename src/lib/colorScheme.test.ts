import { afterEach, describe, expect, it, vi } from 'vitest'

const KEY = 'plein.settings.v1'

/** The module on a browser whose settings blob holds `settings`, and may refuse writes */
async function boot(settings: Record<string, unknown> = {}) {
  let blob = JSON.stringify(settings)
  const storage = { full: false }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === KEY ? blob : null),
    setItem: (_key: string, value: string) => {
      if (storage.full) throw new DOMException('refused', 'QuotaExceededError')
      blob = value
    },
  })
  vi.resetModules()
  return { ...(await import('./colorScheme')), storage, saved: () => JSON.parse(blob) }
}

describe('theme and accent', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('applies a choice the browser refuses to store, for this visit', async () => {
    const app = await boot({ theme: 'dark', accent: 'violet' })
    app.storage.full = true
    app.applyTheme('light')
    app.applyAccent('blue')
    expect(app.explicitTheme()).toBe('light')
    expect(app.currentTheme()).toBe('light')
    expect(app.currentAccent()).toBe('blue')

    app.followBrowserTheme()
    app.applyAccent('green')
    expect(app.explicitTheme()).toBeNull()
    expect(app.currentAccent()).toBe('green')
  })

  it('goes back to the saved choice once one is stored', async () => {
    const app = await boot()
    app.storage.full = true
    app.applyTheme('light')
    app.storage.full = false
    app.applyTheme('dark')
    expect(app.saved().theme).toBe('dark')
    expect(app.currentTheme()).toBe('dark')
  })
})
