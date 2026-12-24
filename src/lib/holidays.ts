// The public holidays of a whole country, for the two whose sources publish
// opening hours. The days of a region or a town are left out.
// France: article L3133-1 of the Code du travail.
// Spain: the days every community keeps in the calendar published by the BOE.

export type HolidayCountry = 'fr' | 'es';

export interface CalendarDate {
  year: number;
  /** 1 to 12 */
  month: number;
  day: number;
}

const FIXED: Record<HolidayCountry, readonly string[]> = {
  fr: ['1-1', '5-1', '5-8', '7-14', '8-15', '11-1', '11-11', '12-25'],
  es: ['1-1', '1-6', '5-1', '8-15', '10-12', '11-1', '12-6', '12-8', '12-25'],
};

/** In days from Easter Sunday */
const FROM_EASTER: Record<HolidayCountry, readonly number[]> = {
  fr: [1, 39, 50], // Easter Monday, Ascension, Whit Monday
  es: [-2], // Good Friday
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

export function isPublicHoliday(country: HolidayCountry, date: CalendarDate): boolean {
  return (
    FIXED[country].includes(`${date.month}-${date.day}`) ||
    FROM_EASTER[country].includes(dayNumber(date) - dayNumber(easterSunday(date.year)))
  );
}
