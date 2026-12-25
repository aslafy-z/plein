import { describe, expect, it } from 'vitest'
import {
  agoLabel,
  agoLabelFrom,
  clockLabel,
  weekdayClockLabel,
  distLabel,
  durationLabel,
  fmtDecimal,
  fmtPrice,
  minutesLabel,
  pastDayLabel,
  sizeLabel,
} from './format'

// No locale is set, so every assertion below reads the base locale (French).
// A second locale would need `setLocale` around the call — these tests exist to
// pin the conventions, not to enumerate the catalog.

describe('pastDayLabel', () => {
  it('names the year only when it is another one', () => {
    const now = new Date(2027, 0, 5).getTime()
    expect(pastDayLabel(new Date(2027, 0, 2).getTime(), now)).toBe('2 janv.')
    expect(pastDayLabel(new Date(2026, 11, 20).getTime(), now)).toBe('20 déc. 2026')
  })
})

describe('fmtPrice', () => {
  it('formats to two decimals with a French comma', () => {
    expect(fmtPrice(1.679)).toBe('1,68')
    expect(fmtPrice(0.84)).toBe('0,84')
    expect(fmtPrice(10.5)).toBe('10,50')
  })

  it('degrades to an em-dash on missing values', () => {
    expect(fmtPrice(null)).toBe('—')
    expect(fmtPrice(undefined)).toBe('—')
    expect(fmtPrice(Infinity)).toBe('—')
  })
})

describe('fmtDecimal', () => {
  it('keeps the requested precision in the locale separator', () => {
    expect(fmtDecimal(6.5, 1)).toBe('6,5')
    expect(fmtDecimal(5, 1)).toBe('5,0')
  })
})

describe('distLabel', () => {
  it('uses metres under 1 km, tenths of km above', () => {
    expect(distLabel(0.85)).toBe('850 m')
    expect(distLabel(2.34)).toBe('2,3 km')
    expect(distLabel(2.34, true)).toBe('≈ 2,3 km')
    expect(durationLabel(4, true)).toBe('≈ 4 min')
  })
})

describe('sizeLabel', () => {
  it('says « almost nothing » instead of rounding down to zero', () => {
    // « 0 ko » next to a cache the app says it is keeping reads as a bug
    expect(sizeLabel(0)).toBe('moins de 1 ko')
    expect(sizeLabel(400)).toBe('moins de 1 ko')
    expect(sizeLabel(1023)).toBe('moins de 1 ko')
  })

  // `Intl` separates a value from its unit with a narrow no-break space
  // (U+202F), which is not the space the catalog strings above use
  it('counts in whole kilo-octets, then in tenths of mega-octets', () => {
    expect(sizeLabel(1024)).toBe('1\u202fko')
    expect(sizeLabel(18 * 1024)).toBe('18\u202fko')
    expect(sizeLabel(1024 * 1024)).toBe('1\u202fMo')
    expect(sizeLabel(2.4 * 1024 * 1024)).toBe('2,4\u202fMo')
  })
})

describe('durationLabel', () => {
  it('uses minutes under an hour, h mm above', () => {
    expect(durationLabel(45)).toBe('45 min')
    expect(durationLabel(316)).toBe('5 h 16')
    expect(durationLabel(60)).toBe('1 h 00')
  })
})

describe('minutesLabel', () => {
  it('reads minutes-from-midnight as a wall clock, wrapping past a day', () => {
    expect(minutesLabel(21 * 60 + 30)).toBe('21:30')
    expect(minutesLabel(8 * 60)).toBe('8:00')
    expect(minutesLabel(30 * 60)).toBe('6:00')
  })
})

describe('weekdayClockLabel', () => {
  it('writes the hour as it is written alone', () => {
    const at = new Date(2026, 6, 25, 8, 0)
    expect(weekdayClockLabel(at)).toBe(`sam.\u00a0${clockLabel(at)}`)
  })
})

describe('clockLabel', () => {
  it('reads the local wall clock in the locale own convention', () => {
    expect(clockLabel(new Date(2026, 6, 25, 17, 36))).toBe('17:36')
    expect(clockLabel(new Date(2026, 6, 25, 9, 5))).toBe('9:05')
  })
})

describe('agoLabel', () => {
  const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString()
  // Intl separates the count from its unit with a no-break space in French —
  // correct typography, and invisible in a diff, hence the explicit escape.
  const NB = '\u00A0'

  it('scales from minutes to days', () => {
    expect(agoLabel(ago(0))).toBe("à l'instant")
    expect(agoLabel(ago(5))).toBe(`il y a 5${NB}min`)
    expect(agoLabel(ago(120))).toBe(`il y a 2${NB}h`)
  })

  // Local-time constructors on both sides: the calendar days below are the
  // runner's own, whatever its time zone.
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour, 0).getTime()

  it('counts days between calendar days, not 24-hour blocks', () => {
    expect(agoLabelFrom(at(9, 10), at(10, 12))).toBe('hier')
    expect(agoLabelFrom(at(7, 12), at(10, 12))).toBe(`il y a 3${NB}j`)
    // 37 h old, but updated yesterday.
    expect(agoLabelFrom(at(9, 10), at(10, 23))).toBe('hier')
    // 30 h old, but updated two days ago.
    expect(agoLabelFrom(at(8, 19), at(10, 1))).toBe('avant-hier')
  })

  it('keeps hours under a day, even across midnight', () => {
    expect(agoLabelFrom(at(9, 22), at(10, 1))).toBe(`il y a 3${NB}h`)
  })

  it('degrades to an em-dash on missing or invalid input', () => {
    expect(agoLabel(undefined)).toBe('—')
    expect(agoLabel('not-a-date')).toBe('—')
  })
})
