// Locale-aware formatting helpers.
//
// Numbers, wall-clock times and relative dates go through `Intl`, so the
// decimal separator, the clock convention and « il y a 2 h » follow the active
// locale instead of being hard-coded to French. Anything `Intl` has no
// primitive for (a duration written « 5 h 16 ») is a message in the catalog.
import { getLocale } from '../paraglide/runtime.js';
import { m } from '../paraglide/messages.js';

/** Placeholder for « we don't know » — same glyph in every locale */
export const EM_DASH = '—';

// Intl formatters are expensive to build and this module sits on the render
// path of every list row, so they are memoised per locale.
const numberFormats = new Map<string, Intl.NumberFormat>();

function decimals(digits: number): Intl.NumberFormat {
  const key = `${getLocale()}:${digits}`;
  let f = numberFormats.get(key);
  if (!f) {
    f = new Intl.NumberFormat(getLocale(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    numberFormats.set(key, f);
  }
  return f;
}

/** Fixed-precision decimal in the active locale: 6.5 -> "6,5" in French */
export function fmtDecimal(v: number, digits: number): string {
  return decimals(digits).format(v);
}

/** 1.679 -> "1,68" ; null/undefined -> "—" */
export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return EM_DASH;
  return decimals(2).format(v);
}

const sizeFormats = new Map<string, Intl.NumberFormat>();

/** Storage footprint: 220_000 -> "215 ko" in French, "215 kB" in English */
export function sizeLabel(bytes: number): string {
  // A few hundred bytes rounds to « 0 ko », which reads as a broken readout
  // rather than as « almost nothing ». The unit is part of the sentence, so
  // each locale writes its own — French counts in octets.
  if (bytes < 1024) return m.unit_size_under_kilobyte();
  const mega = bytes >= 1024 * 1024;
  const unit = mega ? 'megabyte' : 'kilobyte';
  const key = `${getLocale()}:${unit}`;
  let f = sizeFormats.get(key);
  if (!f) {
    f = new Intl.NumberFormat(getLocale(), {
      style: 'unit',
      unit,
      unitDisplay: 'short',
      maximumFractionDigits: mega ? 1 : 0,
    });
    sizeFormats.set(key, f);
  }
  return f.format(mega ? bytes / (1024 * 1024) : Math.round(bytes / 1024));
}

/** « ≈ » in front of a figure worked out rather than measured */
function about(value: string, estimated: boolean): string {
  return estimated ? m.unit_about({ value }) : value;
}

/** 0.85 -> "850 m" ; 2.34 -> "2,3 km", or "≈ 2,3 km" */
export function distLabel(km: number, estimated = false): string {
  return about(
    km < 1
      ? m.unit_metres({ metres: Math.round(km * 1000) })
      : m.unit_kilometres({ km: fmtDecimal(km, 1) }),
    estimated,
  );
}

/** 316 -> "5 h 16" ; 45 -> "45 min", or "≈ 45 min" */
export function durationLabel(min: number, estimated = false): string {
  const total = Math.round(min);
  return about(
    total < 60
      ? m.unit_minutes({ minutes: total })
      : m.unit_hours_minutes({
          hours: Math.floor(total / 60),
          minutes: String(total % 60).padStart(2, '0'),
        }),
    estimated,
  );
}

const clockFormats = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock label for a Date, in the active locale's convention */
export function clockLabel(d: Date, timeZone?: string): string {
  const key = `${getLocale()} ${timeZone}`;
  let f = clockFormats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(getLocale(), { hour: 'numeric', minute: '2-digit', timeZone });
    clockFormats.set(key, f);
  }
  return f.format(d);
}

const weekdayClockFormats = new Map<string, Intl.DateTimeFormat>();

/** `clockLabel` with the short day before it: « sam. 02:10 » in French */
export function weekdayClockLabel(d: Date, timeZone?: string): string {
  const key = `${getLocale()} ${timeZone}`;
  let f = weekdayClockFormats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(getLocale(), {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    });
    weekdayClockFormats.set(key, f);
  }
  return f.format(d);
}

/** Calendar days since 1970 of instant `ms`, on the clock of `timeZone` (the device's when undefined) */
export function calendarDay(ms: number, timeZone?: string): number {
  const f: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
  for (const { type, value } of format.formatToParts(ms)) f[type] = value;
  return Date.UTC(Number(f.year), Number(f.month) - 1, Number(f.day)) / 86_400_000;
}

/** Minutes from midnight as the same wall-clock label, wrapping past a day */
export function minutesLabel(minutesFromMidnight: number): string {
  return clockLabel(new Date(minutesFromMidnight * 60_000), 'UTC');
}

const dayMonthFormats = new Map<string, Intl.DateTimeFormat>();

/** Short calendar date for the trip history — « 25 juil. » in French */
export function dayMonthLabel(ms: number): string {
  let f = dayMonthFormats.get(getLocale());
  if (!f) {
    f = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short' });
    dayMonthFormats.set(getLocale(), f);
  }
  return f.format(new Date(ms));
}

const weekdayFormats = new Map<string, Intl.DateTimeFormat>();

/** « lundi » in French */
export function weekdayLabel(ms: number): string {
  let f = weekdayFormats.get(getLocale());
  if (!f) {
    f = new Intl.DateTimeFormat(getLocale(), { weekday: 'long' });
    weekdayFormats.set(getLocale(), f);
  }
  return f.format(new Date(ms));
}

/** `dayMonthLabel`, with the year when it is not the current one */
export function pastDayLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  if (d.getFullYear() === new Date(now).getFullYear()) return dayMonthLabel(ms);
  return new Intl.DateTimeFormat(getLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

const calendarFormats = new Map<string, Intl.DateTimeFormat>();

/** Full calendar date for a What's new entry — « 7 novembre 2026 » in French */
export function calendarDateLabel(d: Date): string {
  let f = calendarFormats.get(getLocale());
  if (!f) {
    f = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
    calendarFormats.set(getLocale(), f);
  }
  return f.format(d);
}

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

function relative(): Intl.RelativeTimeFormat {
  let f = relativeFormats.get(getLocale());
  if (!f) {
    // `auto` turns -1 day into « hier »; `short` keeps « il y a 2 h » compact
    // enough for a list row.
    f = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto', style: 'short' });
    relativeFormats.set(getLocale(), f);
  }
  return f;
}

/** Age of a past instant: "il y a 2 h" / "hier" / "il y a 3 j" */
export function agoLabelFrom(ms: number, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - ms) / 60000));
  if (mins <= 1) return m.time_just_now();
  if (mins < 60) return relative().format(-mins, 'minute');
  const hours = Math.round(mins / 60);
  if (hours < 24) return relative().format(-hours, 'hour');
  // Past a day the label NAMES a day (« hier », « avant-hier »), so the count
  // is a calendar difference between local midnights, not 24-hour blocks:
  // yesterday 10:00 seen at 23:00 is 37 h old and still « hier ». The round
  // absorbs the 23/25-hour days around a DST change; the floor of 1 covers an
  // age that rounds up to 24 h without leaving today.
  return relative().format(-Math.max(1, calendarDaysBetween(ms, now)), 'day');
}

function calendarDaysBetween(from: number, to: number): number {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  return Math.round((midnight(to) - midnight(from)) / 86_400_000);
}

/** ISO timestamp -> "il y a 2 h" / "hier" / "il y a 3 j" */
export function agoLabel(iso: string | undefined): string {
  if (!iso) return EM_DASH;
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return EM_DASH;
  return agoLabelFrom(t);
}

/**
 * A plain enumeration: ["France", "Spain"] -> "France, Spain". The five
 * locales the app ships all separate a bare list with a comma and a space;
 * `Intl.ListFormat` would say so itself, but it sits outside the ES lib this
 * project compiles against.
 */
export function listLabel(items: readonly string[]): string {
  return items.join(', ');
}
