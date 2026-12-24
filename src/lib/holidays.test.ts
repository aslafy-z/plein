import { describe, expect, it } from 'vitest'
import { easterSunday, isPublicHoliday, type HolidayCountry } from './holidays'

/** The holidays of a year, as « month-day » */
const yearOf = (country: HolidayCountry, year: number) =>
  Array.from({ length: 366 }, (_, i) => new Date(Date.UTC(year, 0, 1 + i)))
    .filter((d) => d.getUTCFullYear() === year)
    .map((d) => ({ year, month: d.getUTCMonth() + 1, day: d.getUTCDate() }))
    .filter((date) => isPublicHoliday(country, date))
    .map((d) => `${d.month}-${d.day}`)

describe('easterSunday', () => {
  it.each([
    [2024, 3, 31],
    [2025, 4, 20],
    [2026, 4, 5],
    [2027, 3, 28],
    [2038, 4, 25], // as late as it gets
  ])('%i → %i-%i', (year, month, day) => {
    expect(easterSunday(year)).toEqual({ year, month, day })
  })
})

describe('isPublicHoliday', () => {
  it('gives the eleven days of France in 2027', () => {
    expect(yearOf('fr', 2027)).toEqual(['1-1', '3-29', '5-1', '5-6', '5-8', '5-17', '7-14', '8-15', '11-1', '11-11', '12-25'])
  })

  it('gives the thirteen days of Portugal in 2027', () => {
    expect(yearOf('pt', 2027)).toEqual(['1-1', '3-26', '3-28', '4-25', '5-1', '5-27', '6-10', '8-15', '10-5', '11-1', '12-1', '12-8', '12-25'])
  })

  it('gives the ten days all of Spain keeps in 2027', () => {
    expect(yearOf('es', 2027)).toEqual(['1-1', '1-6', '3-26', '5-1', '8-15', '10-12', '11-1', '12-6', '12-8', '12-25'])
  })
})
