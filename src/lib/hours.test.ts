import { describe, expect, it } from 'vitest'
import { arrivalClockZone, openStatus, stationOpenStatus, stationTimeZone, type StationHours } from './hours'

// 2026-07-15 is a Wednesday (ISO day 3); every check pins `now` explicitly.
const at = (h: number, min = 0) => new Date(2026, 6, 15, h, min)

const staffed = (open: number, close: number, days: number[] = [1, 2, 3, 4, 5, 6, 7]): StationHours => ({
  auto24: false,
  days: Object.fromEntries(days.map((d) => [d, { closed: false, ranges: [{ open, close }] }])),
})

describe('openStatus', () => {
  it('is unknown without data — never claims « Open » without evidence', () => {
    expect(openStatus(undefined, at(12))).toBeNull()
    // A day listed as open but without time ranges counts as unknown too
    expect(openStatus({ auto24: false, days: { 3: { closed: false, ranges: [] } } }, at(12))).toBeNull()
    // …and so does a day the source says nothing about
    expect(openStatus(staffed(8 * 60, 19 * 60, [1, 2]), at(12))).toBeNull()
  })

  it('24/24 automats are always open', () => {
    const s = openStatus({ auto24: true, days: {} }, at(3))
    expect(s).toEqual({ open: true, kind: 'open24h' })
  })

  it('a staffed range opens and closes at the right minutes', () => {
    const hours = staffed(8 * 60, 21 * 60 + 30)
    expect(openStatus(hours, at(12))).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 21 * 60 + 30,
    })
    expect(openStatus(hours, at(7, 59))).toEqual({
      open: false,
      kind: 'opensAt',
      atMinutes: 8 * 60,
    })
    // Past the last range of the day → closed with no reopening time
    expect(openStatus(hours, at(22))).toEqual({ open: false, kind: 'closed' })
  })

  it('a closed day says so', () => {
    const hours: StationHours = {
      auto24: false,
      days: { 3: { closed: true, ranges: [] } },
    }
    expect(openStatus(hours, at(12))).toEqual({ open: false, kind: 'closedToday' })
  })

  it("an overnight range spills past midnight into the next day", () => {
    // Open 22 h – 6 h every day: at 2 h the station is open via YESTERDAY's range
    const hours = staffed(22 * 60, 6 * 60)
    expect(openStatus(hours, at(2))).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 6 * 60,
    })
    expect(openStatus(hours, at(12))?.open).toBe(false)
  })
})

describe('openStatus through ranges that touch', () => {
  const DAY = 24 * 60
  const week = (days: [number, number][][]): StationHours => ({
    auto24: false,
    days: Object.fromEntries(
      days.map((ranges, i) => [
        i + 1,
        { closed: !ranges.length, ranges: ranges.map(([open, close]) => ({ open, close })) },
      ]),
    ),
  })
  const allDay: [number, number][] = [[0, DAY]]
  const short: [number, number][] = [[8 * 60, 22 * 60]]
  // `L-V: 24H; S-D: 08:00-22:00`, 2026-07-15 being a Wednesday
  const weekdays = week([allDay, allDay, allDay, allDay, allDay, short, short])
  const on = (date: number, h: number) => openStatus(weekdays, new Date(2026, 6, date, h))

  it('names no closing time while the next one is over a day away', () => {
    expect(on(15, 23)).toEqual({ open: true, kind: 'open' })
  })

  it('names it on the last day', () => {
    expect(on(17, 23)).toEqual({ open: true, kind: 'openUntil', atMinutes: DAY })
    // From Thursday evening, Friday midnight is more than a day away
    expect(on(16, 23)).toEqual({ open: true, kind: 'open' })
  })

  it('runs through two ranges of one day', () => {
    const split = week(Array(7).fill([[6 * 60, 12 * 60], [12 * 60, 20 * 60]]))
    expect(openStatus(split, at(9))).toEqual({ open: true, kind: 'openUntil', atMinutes: 20 * 60 })
  })

  it('runs past midnight into the next morning', () => {
    const night = week(Array(7).fill([[0, 2 * 60], [18 * 60, DAY]]))
    expect(openStatus(night, at(23))).toMatchObject({ kind: 'openUntil', atMinutes: DAY + 2 * 60 })
  })

  it('does not say it closes at midnight when nothing is known of the next day', () => {
    // `X: 24H`, every other day left out
    const only = week([allDay])
    const hours: StationHours = { auto24: false, days: { 3: only.days[1] } }
    expect(openStatus(hours, at(15))).toEqual({ open: true, kind: 'open' })
    hours.days[4] = { closed: false, ranges: [] }
    expect(openStatus(hours, at(15))).toEqual({ open: true, kind: 'open' })
  })

  it('says it when the next day is closed', () => {
    const hours = week([allDay, allDay, allDay, [], allDay, allDay, allDay])
    expect(openStatus(hours, at(15))).toEqual({ open: true, kind: 'openUntil', atMinutes: DAY })
  })

  it('is open 24/7 when the whole week holds together', () => {
    expect(openStatus(week(Array(7).fill(allDay)), at(23))).toEqual({ open: true, kind: 'open24h' })
  })
})

// Every instant below is pinned in UTC and read in a named zone, so these hold
// whatever zone the runner is in.
describe('openStatus on the station wall clock', () => {
  it('reads the weekday and the minutes in the given zone, not on the device', () => {
    const hours = staffed(8 * 60, 21 * 60)
    // 2026-07-15 19:30 UTC: 21:30 in Madrid (closed), 20:30 in the Canaries (still open)
    const now = new Date(Date.UTC(2026, 6, 15, 19, 30))
    expect(openStatus(hours, now, 'Europe/Madrid')).toEqual({ open: false, kind: 'closed' })
    expect(openStatus(hours, now, 'Atlantic/Canary')).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 21 * 60,
    })
  })

  it('takes the weekday from the zone when the date differs from UTC', () => {
    // Wednesday only. 2026-07-14 22:30 UTC is still Tuesday in UTC, already Wednesday 00:30 in Paris…
    const wednesday = staffed(0, 6 * 60, [3])
    const now = new Date(Date.UTC(2026, 6, 14, 22, 30))
    expect(openStatus(wednesday, now, 'Europe/Paris')).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 6 * 60,
    })
    // …and Tuesday 18:30 in Guadeloupe, a day the source says nothing about
    expect(openStatus(wednesday, now, 'America/Guadeloupe')).toBeNull()
  })

  it('finds yesterday by weekday on the day after the spring switch', () => {
    // Saturday 22 h – 6 h, Sunday closed. Sunday 2026-03-29 has 23 hours in
    // Paris, so Monday 00:30 minus 24 h lands on Saturday 23:30, not Sunday.
    const hours: StationHours = {
      auto24: false,
      days: {
        6: { closed: false, ranges: [{ open: 22 * 60, close: 6 * 60 }] },
        7: { closed: true, ranges: [] },
        1: { closed: false, ranges: [{ open: 8 * 60, close: 20 * 60 }] },
      },
    }
    const monday0030 = new Date(Date.UTC(2026, 2, 29, 22, 30))
    expect(openStatus(hours, monday0030, 'Europe/Paris')).toEqual({
      open: false,
      kind: 'opensAt',
      atMinutes: 8 * 60,
    })
    // Sunday 02:00 UTC is 04:00 in Paris, past the skipped hour: Saturday's range still runs
    expect(openStatus(hours, new Date(Date.UTC(2026, 2, 29, 2, 0)), 'Europe/Paris')).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 6 * 60,
    })
  })

  it('keeps the overnight spill on the day after the autumn switch', () => {
    // Sunday 22 h – 6 h only. Sunday 2026-10-25 has 25 hours in Paris; Monday 00:30 is Sunday 23:30 UTC
    const hours = staffed(22 * 60, 6 * 60, [7])
    expect(openStatus(hours, new Date(Date.UTC(2026, 9, 25, 23, 30)), 'Europe/Paris')).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 6 * 60,
    })
  })

  it('falls back to the device clock for a zone the runtime does not know', () => {
    const hours = staffed(8 * 60, 21 * 60)
    expect(openStatus(hours, at(12), 'Nowhere/Nothing')).toEqual(openStatus(hours, at(12)))
  })
})

describe('stationTimeZone', () => {
  it.each([
    ['fr-31000009', 43.6, 1.44, 'Europe/Paris'], // Toulouse
    ['fr-20000001', 41.92, 8.74, 'Europe/Paris'], // Ajaccio
    ['fr-97100001', 16.24, -61.53, 'America/Guadeloupe'], // Pointe-à-Pitre
    ['fr-97200001', 14.6, -61.07, 'America/Guadeloupe'], // Fort-de-France, same clock
    ['fr-97300001', 4.93, -52.33, 'America/Cayenne'],
    ['fr-97400001', -20.88, 55.45, 'Indian/Reunion'],
    ['fr-97600001', -12.78, 45.23, 'Indian/Mayotte'],
    ['es-1234', 40.42, -3.7, 'Europe/Madrid'],
    ['es-2345', 42.88, -9.27, 'Europe/Madrid'], // Fisterra, the peninsula's western tip
    ['es-3456', 35.89, -5.32, 'Europe/Madrid'], // Ceuta
    ['es-4567', 28.96, -13.55, 'Atlantic/Canary'], // Lanzarote, the easternmost island
    ['es-5678', 27.81, -17.92, 'Atlantic/Canary'], // El Hierro
    ['ad-42', 42.51, 1.52, 'Europe/Andorra'],
    ['pt-67360', 38.72, -9.14, 'Europe/Lisbon'],
    ['pt-1', 32.65, -16.91, 'Europe/Lisbon'], // Funchal
    ['pt-2', 37.74, -25.67, 'Atlantic/Azores'], // Ponta Delgada
  ])('%s at %f, %f → %s', (id, lat, lng, zone) => {
    expect(stationTimeZone({ id, lat, lng })).toBe(zone)
  })

  it('leaves ids outside the country scheme (demo) on the device clock', () => {
    expect(stationTimeZone({ id: 'su', lat: 43.6, lng: 1.44 })).toBeUndefined()
  })
})

describe('stationOpenStatus', () => {
  it('judges a Canary station on Canary time and a peninsular one on Madrid time', () => {
    const hours = staffed(8 * 60, 21 * 60)
    const now = new Date(Date.UTC(2026, 6, 15, 19, 30)) // 21:30 in Madrid, 20:30 in Las Palmas
    expect(stationOpenStatus({ id: 'es-1', lat: 40.42, lng: -3.7, hours }, now)?.open).toBe(false)
    expect(stationOpenStatus({ id: 'es-2', lat: 28.1, lng: -15.42, hours }, now)?.open).toBe(true)
  })

  describe('on a public holiday', () => {
    const shop = staffed(8 * 60, 21 * 60)
    const status = (id: string, hours: StationHours, ...utc: [number, number, number, number]) =>
      stationOpenStatus({ id, lat: 43.6, lng: 1.44, hours }, new Date(Date.UTC(utc[0], utc[1], utc[2], 0, utc[3] * 60)))

    it('marks a status said from the hours of the week, and only that day', () => {
      expect(status('fr-1', shop, 2026, 11, 25, 10)).toEqual({ open: true, kind: 'openUntil', atMinutes: 21 * 60, holiday: true })
      expect(status('fr-1', shop, 2026, 11, 25, 5)).toMatchObject({ open: false, kind: 'opensAt', holiday: true })
      // An ordinary Thursday
      expect(status('fr-1', shop, 2026, 11, 17, 10)).toEqual({ open: true, kind: 'openUntil', atMinutes: 21 * 60 })
    })

    it('follows the country of the station', () => {
      // Easter Monday
      expect(status('fr-1', shop, 2027, 2, 29, 10)?.holiday).toBe(true)
      expect(status('es-1', shop, 2027, 2, 29, 10)?.holiday).toBeUndefined()
      expect(status('es-1', shop, 2027, 0, 6, 10)?.holiday).toBe(true)
    })

    it('leaves a pump open day and night, and a day the station is shut', () => {
      expect(status('fr-1', { auto24: true, days: {} }, 2026, 11, 25, 10)).toEqual({ open: true, kind: 'open24h' })
      const shut: StationHours = { auto24: false, days: { 5: { closed: true, ranges: [] } } }
      expect(status('fr-1', shut, 2026, 11, 25, 10)).toEqual({ open: false, kind: 'closedToday' })
    })

    it('takes the hours of the holiday when the source has them, in the nights around it too', () => {
      const own = (open: number, close: number): StationHours => ({
        ...staffed(8 * 60, 2 * 60),
        holiday: { closed: false, ranges: [{ open, close }] },
      })
      const hours = own(10 * 60, 13 * 60)
      expect(status('pt-1', hours, 2026, 11, 25, 12)).toEqual({ open: true, kind: 'openUntil', atMinutes: 13 * 60 })
      expect(status('pt-1', hours, 2026, 11, 25, 9)).toEqual({ open: false, kind: 'opensAt', atMinutes: 10 * 60 })
      // The night of the 24th runs into the holiday, the holiday's own does not
      expect(status('pt-1', hours, 2026, 11, 25, 1)?.open).toBe(true)
      expect(status('pt-1', hours, 2026, 11, 26, 1)?.open).toBe(false)
      const shut: StationHours = { ...staffed(8 * 60, 21 * 60), holiday: { closed: true, ranges: [] } }
      expect(status('pt-1', shut, 2026, 11, 25, 12)).toEqual({ open: false, kind: 'closedToday' })
      // Without them, those of the week, marked
      expect(status('pt-1', shop, 2026, 11, 25, 12)).toMatchObject({ open: true, holiday: true })
    })

    it('begins at midnight on the clock of the station, in a night range too', () => {
      const night = staffed(22 * 60, 6 * 60)
      // 23:30 on the 24th in Toulouse, then 00:30 on the 25th
      expect(status('fr-1', night, 2026, 11, 24, 22.5)?.holiday).toBeUndefined()
      expect(status('fr-1', night, 2026, 11, 24, 23.5)).toMatchObject({ open: true, holiday: true })
    })
  })
})

describe('arrivalClockZone', () => {
  const calais = { id: 'fr-1', lat: 50.95, lng: 1.86 }

  it.each([
    ['London', 51.5, -0.12],
    ['Dover', 51.13, 1.31],
    ['Dungeness', 50.91, 0.97],
    ['Penzance', 50.12, -5.54],
    ['Lowestoft', 52.48, 1.75],
    ['Edinburgh', 55.95, -3.19],
    ['Dublin', 53.35, -6.26],
    ['Saint Helier', 49.19, -2.11],
  ])('is an hour behind France in %s', (_, lat, lng) => {
    expect(arrivalClockZone({ lat, lng }, calais)).toBe('Europe/London')
  })

  it.each([
    ['Calais', 50.95, 1.86],
    ['Cap Gris-Nez', 50.87, 1.58],
    ['Dieppe', 49.92, 1.08],
    ['Cherbourg', 49.64, -1.62],
    ['Barneville-Carteret', 49.37, -1.79],
    ['Dunkirk', 51.04, 2.38],
    ['Amsterdam', 52.37, 4.9],
  ])('is the clock of the last station in %s', (_, lat, lng) => {
    expect(arrivalClockZone({ lat, lng }, calais)).toBe('Europe/Paris')
  })

  it('is left to the device on the demo data', () => {
    expect(arrivalClockZone({ lat: 51.5, lng: -0.12 }, { ...calais, id: 'su' })).toBeUndefined()
    expect(arrivalClockZone({ lat: 51.5, lng: -0.12 }, undefined)).toBeUndefined()
  })
})
