import { afterEach, describe, expect, it, vi } from 'vitest'
import { stationOpenStatus } from '../../lib/hours'
import { stationHours, withHours, type HoursFile } from './hoursIndex'
import type { Station } from '../types'

/** What a station of Lisbon with that week says, in winter, where UTC is its clock */
const said = (week: string[], date: string) =>
  stationOpenStatus({ id: 'pt-1', lat: 38.72, lng: -9.14, hours: stationHours(week) }, new Date(`${date}Z`))

describe('stationHours', () => {
  it('reads the days of the week, Saturday and Sunday apart', () => {
    const { auto24, days } = stationHours(['07:00-22:00', '08:00-20:00', 'x', ''])
    expect(auto24).toBe(false)
    expect(Object.keys(days)).toHaveLength(7)
    expect(days[5]).toEqual({ closed: false, ranges: [{ open: 420, close: 1320 }] })
    expect(days[6]).toEqual({ closed: false, ranges: [{ open: 480, close: 1200 }] })
    expect(days[7]).toEqual({ closed: true, ranges: [] })
  })

  it('never says closed of a day the source leaves empty', () => {
    const week = ['07:00-22:00', '', '', '']
    expect(stationHours(week).days[6]).toBeUndefined()
    expect(said(week, '2026-12-19T12:00')).toBeNull() // Saturday
  })

  it('is open day and night when every day is, unless holidays differ', () => {
    expect(stationHours(['24', '24', '24', '24'])).toEqual({ auto24: true, days: {} })
    expect(stationHours(['24', '24', '24', ''])).toEqual({ auto24: true, days: {} })
    expect(said(['24', '24', '24', 'x'], '2026-12-25T12:00')).toEqual({ open: false, kind: 'closedToday' })
    expect(said(['24', '24', '24', 'x'], '2026-12-16T12:00')).toEqual({ open: true, kind: 'open24h' })
  })

  it('closes at midnight, or in the night of the day after', () => {
    const midnight = ['07:00-00:00', '07:00-00:00', '07:00-00:00', '']
    expect(said(midnight, '2026-12-16T23:30')).toEqual({ open: true, kind: 'openUntil', atMinutes: 1440 })
    expect(said(midnight, '2026-12-17T00:30')).toMatchObject({ open: false, kind: 'opensAt' })
    const night = ['07:00-02:00', '07:00-02:00', 'x', '']
    expect(said(night, '2026-12-20T01:30')?.open).toBe(true) // the night of Saturday
    expect(said(night, '2026-12-20T02:30')?.open).toBe(false)
  })
})

describe('withHours', () => {
  const file: HoursFile = {
    weeks: [['24', '24', '24', '24'], ['07:00-22:00', '08:00-20:00', 'x', '']],
    stations: { 1: [0, 0b111], 2: [1, 0b010], 3: [-1, 0b001] },
  }
  const station = (id: string) => ({ id, tags: ['additives'], services: ['dieselPremium'] }) as unknown as Station

  it('adds the hours and the services, which the filters know', () => {
    const [one, two, three, absent] = withHours(['pt-1', 'pt-2', 'pt-3', 'pt-4'].map(station), file)
    expect(one.hours?.auto24).toBe(true)
    expect(one.tags).toEqual(['open24h', 'carWash', 'shop', 'airPump', 'additives'])
    expect(one.services).toEqual(['carWash', 'shop', 'airPump', 'dieselPremium'])
    expect(two.hours?.days[7]).toEqual({ closed: true, ranges: [] })
    expect(two.tags).toEqual(['shop', 'additives'])
    expect(three.hours).toBeUndefined()
    expect(three.tags).toEqual(['carWash', 'additives'])
    expect(absent).toEqual(station('pt-4'))
  })

  it('leaves the stations as they are without the file', () => {
    const list = [station('pt-1')]
    expect(withHours(list, null)).toBe(list)
  })
})

describe('loadHours', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks once, and again after a failure', async () => {
    vi.resetModules()
    const { loadHours } = await import('./hoursIndex')
    const fetch = vi.fn(async () => new Response('', { status: 503 }))
    vi.stubGlobal('fetch', fetch)
    expect(await loadHours()).toBeNull()
    fetch.mockImplementation(async () => new Response('{"weeks":[],"stations":{}}'))
    expect(await loadHours()).toEqual({ weeks: [], stations: {} })
    await loadHours()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
