import { describe, expect, it, vi } from 'vitest'
import { canWarm, linkCanWarm, onPricesSettled, setPricesPending } from './warmGate'

describe('linkCanWarm', () => {
  it('refuses a reader who saves data, whatever the link', () => {
    expect(linkCanWarm({ saveData: true, effectiveType: '4g' })).toBe(false)
    expect(linkCanWarm({ saveData: true })).toBe(false)
  })

  it('refuses a slow link', () => {
    for (const effectiveType of ['slow-2g', '2g', '3g'])
      expect(linkCanWarm({ saveData: false, effectiveType })).toBe(false)
    expect(linkCanWarm({ saveData: false, effectiveType: '4g' })).toBe(true)
  })

  it('takes silence for a good link', () => {
    expect(linkCanWarm(undefined)).toBe(true)
    expect(linkCanWarm({})).toBe(true)
  })
})

describe('the prices come first', () => {
  it('waits for them, then calls once each time they settle', () => {
    const settled = vi.fn()
    const stop = onPricesSettled(settled)
    expect(canWarm()).toBe(false)
    setPricesPending(false)
    setPricesPending(false)
    expect(settled).toHaveBeenCalledTimes(1)
    expect(canWarm()).toBe(true)

    setPricesPending(true)
    expect(canWarm()).toBe(false)
    stop()
    setPricesPending(false)
    expect(settled).toHaveBeenCalledTimes(1)
  })
})
