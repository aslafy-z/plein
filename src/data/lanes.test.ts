import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inLanes } from './lanes'

describe('inLanes', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('runs four at a time and answers in order', async () => {
    let running = 0
    let most = 0
    const answer = inLanes([1, 2, 3, 4, 5, 6, 7, 8, 9], async (n) => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 100 - n * 10))
      running--
      return n * 2
    })
    await vi.runAllTimersAsync()
    expect(await answer).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18])
    expect(most).toBe(4)
  })

  it('gives each one a second chance, and only one', async () => {
    const run = vi.fn(async (n: number) => {
      if (n === 2 && run.mock.calls.length < 4) throw new Error('slow link')
      return n
    })
    const answer = inLanes([1, 2, 3], run)
    await vi.runAllTimersAsync()
    expect(await answer).toEqual([1, 2, 3])
    expect(run).toHaveBeenCalledTimes(4)

    const down = vi.fn(async () => Promise.reject(new Error('down')))
    const failed = expect(inLanes([1], down)).rejects.toThrow('down')
    await vi.runAllTimersAsync()
    await failed
    expect(down).toHaveBeenCalledTimes(2)
  })

  it('starts nothing more once one has failed for good', async () => {
    const run = vi.fn(async (n: number) => {
      if (n === 1) throw new Error('down')
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return n
    })
    const failed = expect(inLanes([1, 2, 3, 4, 5, 6, 7], run)).rejects.toThrow('down')
    await vi.runAllTimersAsync()
    await failed
    expect(run.mock.calls.map(([n]) => n)).toEqual([1, 2, 3, 4, 1])
  })
})
