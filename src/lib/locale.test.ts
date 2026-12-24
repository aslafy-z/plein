import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'plein.settings.v1'

/** A browser asking for `language`, whose settings blob holds `settings` */
async function boot(language: string | string[], settings: Record<string, unknown> = {}) {
  const blob = new Map([[KEY, JSON.stringify(settings)]])
  const getItem = vi.fn((key: string) => blob.get(key) ?? null)
  vi.stubGlobal('localStorage', {
    getItem,
    setItem: (key: string, value: string) => void blob.set(key, value),
    removeItem: (key: string) => void blob.delete(key),
  })
  vi.stubGlobal('window', { location: { href: 'https://plein.example/' } })
  const languages = [language].flat()
  vi.stubGlobal('navigator', { languages, language: languages[0] })
  vi.resetModules()
  const locale = await import('./locale')
  const { m } = await import('../paraglide/messages.js')
  return { ...locale, m, getItem, saved: () => JSON.parse(blob.get(KEY) ?? '{}').locale }
}

describe('locale', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('does not read the settings again for each message', async () => {
    const app = await boot('en-US', { locale: 'es' })
    expect(app.m.banner_retry()).toBe('Reintentar')
    app.getItem.mockClear()
    for (let i = 0; i < 100; i++) app.m.banner_retry()
    expect(app.getItem).not.toHaveBeenCalled()
  })

  it('switches, and remembers the choice', async () => {
    const app = await boot('en-US')
    expect(app.currentLocale()).toBe('en')
    expect(app.explicitLocale()).toBeNull()
    // A language merely detected is not written as a choice
    expect(app.saved()).toBeUndefined()

    app.applyLocale('pt')
    expect(app.currentLocale()).toBe('pt')
    expect(app.explicitLocale()).toBe('pt')
    expect(app.saved()).toBe('pt')
  })

  it('follows the browser again', async () => {
    const app = await boot('ca', { locale: 'es' })
    expect(app.currentLocale()).toBe('es')
    expect(app.followBrowserLocale()).toBe('ca')
    expect(app.currentLocale()).toBe('ca')
    expect(app.explicitLocale()).toBeNull()
    expect(app.saved()).toBeUndefined()
  })

  it('speaks English to a browser that asks only for languages it does not have', async () => {
    const app = await boot('de-DE')
    expect(app.currentLocale()).toBe('en')
    expect(app.detectedLocale()).toBe('en')
    expect(app.m.banner_retry()).toBe('Retry')
    // Detected, not chosen
    expect(app.explicitLocale()).toBeNull()
    expect(app.saved()).toBeUndefined()

    app.applyLocale('fr')
    expect(app.currentLocale()).toBe('fr')
    expect(app.followBrowserLocale()).toBe('en')
    expect(app.currentLocale()).toBe('en')
  })

  it('takes the first language it has, further down the list too', async () => {
    const app = await boot(['de-DE', 'pt-PT', 'en'])
    expect(app.currentLocale()).toBe('pt')
    expect(app.detectedLocale()).toBe('pt')
  })

  it('stays in French when the browser names no language', async () => {
    const app = await boot([])
    expect(app.currentLocale()).toBe('fr')
    expect(app.detectedLocale()).toBe('fr')
  })

  it('ignores a saved locale the app does not ship', async () => {
    const app = await boot('es', { locale: 'xx' })
    expect(app.currentLocale()).toBe('es')
    expect(app.explicitLocale()).toBeNull()
  })
})
