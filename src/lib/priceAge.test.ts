import { describe, expect, it } from 'vitest'
import { isOldPrice, isOutdatedPrice } from './priceAge'

const NOW = Date.parse('2026-12-23T12:00:00Z')
const aged = (days: number) => ({
  value: 1.7,
  updatedAt: new Date(NOW - days * 86_400_000).toISOString(),
})

describe('price age', () => {
  it('is old past 7 days and outdated past 30', () => {
    expect([1, 7, 8, 30, 31].map((d) => isOldPrice(aged(d), NOW))).toEqual([false, false, true, true, true])
    expect([8, 30, 31].map((d) => isOutdatedPrice(aged(d), NOW))).toEqual([false, false, true])
  })

  it('says nothing of a price without a readable date', () => {
    expect(isOldPrice({ value: 1.7 }, NOW)).toBe(false)
    expect(isOldPrice({ value: 1.7, updatedAt: 'soon' }, NOW)).toBe(false)
    expect(isOldPrice(undefined, NOW)).toBe(false)
  })
})
