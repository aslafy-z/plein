import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdStationsProvider } from './ad/AdStationsProvider'
import { EsStationsProvider } from './es/EsStationsProvider'
import { FrStationsProvider } from './fr/FrStationsProvider'
import { LuStationsProvider } from './lu/LuStationsProvider'
import { PtStationsProvider } from './pt/PtStationsProvider'
import type { StationsProvider } from './types'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** What each price request was given, by a source that never answers well */
async function asked(provider: StationsProvider, at: { lat: number; lng: number }, lowPriority?: boolean) {
  const limits = new Map<AbortSignal, number>()
  const real = AbortSignal.timeout.bind(AbortSignal)
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const signal = real(ms)
    limits.set(signal, ms)
    return signal
  })
  const calls: { priority?: string; ms?: number }[] = []
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    // The files of the app itself are not price requests
    if (!url.startsWith('/brand') && !url.startsWith('/stations-lu'))
      calls.push({ priority: init?.priority, ms: init?.signal ? limits.get(init.signal) : undefined })
    return Promise.reject(new Error('offline'))
  })
  await provider.getStationsNear(at, 5, { lowPriority, force: true }).catch(() => {})
  return calls
}

const SOURCES: [string, () => StationsProvider, { lat: number; lng: number }][] = [
  ['France', () => new FrStationsProvider(), { lat: 43.6, lng: 1.44 }],
  ['Spain', () => new EsStationsProvider(), { lat: 40.4, lng: -3.7 }],
  ['Portugal', () => new PtStationsProvider(), { lat: 38.7, lng: -9.1 }],
  ['Andorra', () => new AdStationsProvider(), { lat: 42.5, lng: 1.52 }],
  ['Luxembourg', () => new LuStationsProvider(), { lat: 49.6, lng: 6.13 }],
]

describe.each(SOURCES)('the prices of %s', (_name, make, at) => {
  it('have 15 s to land, ahead of the tiles', async () => {
    const calls = await asked(make(), at)
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toEqual({ priority: 'high', ms: 15_000 })
  })

  it('go behind them when they refresh what is on screen', async () => {
    const calls = await asked(make(), at, true)
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toEqual({ priority: 'low', ms: 15_000 })
  })
})
