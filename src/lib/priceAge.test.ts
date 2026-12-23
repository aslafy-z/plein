import { describe, expect, it } from 'vitest'
import { isOldPrice, isOutdatedPrice } from './priceAge'

const NOW = Date.parse('2026-12-23T12:00:00Z')
const aged = (days: number) => ({
  value: 1.7,
  updatedAt: new Date(NOW - days * 86_400_000).toISOString(),
})

describe('price age', () => {
  it.each(['diesel', 'e10', 'unleaded98', 'unleaded95'] as const)(
    'is old past 7 days and outdated past 30 for %s',
    (fuel) => {
      expect([7, 8].map((d) => isOldPrice(aged(d), fuel, NOW))).toEqual([false, true])
      expect([30, 31].map((d) => isOutdatedPrice(aged(d), fuel, NOW))).toEqual([false, true])
    },
  )

  it.each(['e85', 'lpg'] as const)('is old past 30 days and outdated past 90 for %s', (fuel) => {
    expect([30, 31].map((d) => isOldPrice(aged(d), fuel, NOW))).toEqual([false, true])
    expect([90, 91].map((d) => isOutdatedPrice(aged(d), fuel, NOW))).toEqual([false, true])
  })

  it('says nothing of a price without a readable date', () => {
    expect(isOldPrice({ value: 1.7 }, 'diesel', NOW)).toBe(false)
    expect(isOldPrice({ value: 1.7, updatedAt: 'soon' }, 'diesel', NOW)).toBe(false)
    expect(isOldPrice(undefined, 'diesel', NOW)).toBe(false)
  })
})
