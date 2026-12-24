// The public holidays of a whole country, for the three whose stations have
// opening hours that change with the day. The days of a region or a town are left out.
// France: article L3133-1 of the Code du travail.
// Spain: the days every community keeps in the calendar published by the BOE.
// Portugal: article 234 of the Código do Trabalho.

export type HolidayCountry = 'fr' | 'es' | 'pt';

export interface CalendarDate {
  year: number;
  /** 1 to 12 */
  month: number;
  day: number;
}

const FIXED: Record<HolidayCountry, readonly string[]> = {
  fr: ['1-1', '5-1', '5-8', '7-14', '8-15', '11-1', '11-11', '12-25'],
  es: ['1-1', '1-6', '5-1', '8-15', '10-12', '11-1', '12-6', '12-8', '12-25'],
  pt: ['1-1', '4-25', '5-1', '6-10', '8-15', '10-5', '11-1', '12-1', '12-8', '12-25'],
};

/** In days from Easter Sunday */
const FROM_EASTER: Record<HolidayCountry, readonly number[]> = {
  fr: [1, 39, 50], // Easter Monday, Ascension, Whit Monday
  es: [-2], // Good Friday
  pt: [-2, 0, 60], // Good Friday, Easter Sunday, Corpus Christi
};

/** Days since 1970, so that two dates can be subtracted */
const dayNumber = ({ year, month, day }: CalendarDate) => Date.UTC(year, month - 1, day) / 86_400_000;

/** Easter Sunday of the Gregorian calendar (Meeus, Jones and Butcher) */
export function easterSunday(year: number): CalendarDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { year, month: Math.floor(n / 31), day: (n % 31) + 1 };
}

/** The date `days` days after, or before when negative */
export function dateAfter({ year, month, day }: CalendarDate, days: number): CalendarDate {
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function isPublicHoliday(country: HolidayCountry, date: CalendarDate): boolean {
  return (
    FIXED[country].includes(`${date.month}-${date.day}`) ||
    FROM_EASTER[country].includes(dayNumber(date) - dayNumber(easterSunday(date.year)))
  );
}
