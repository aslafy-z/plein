// Opening hours — shared model + "open now" computation.
// The gouv flux exposes `horaires` per station; many stations only flag
// 24/24 automats or list days without time ranges, so "unknown" is a
// first-class outcome: the UI must not claim « Open » without evidence.

import { stationCountry } from '../data/stationIds';
import type { GeoPoint } from './geo';
import { dateAfter, isPublicHoliday, type CalendarDate, type HolidayCountry } from './holidays';

export interface HoursRange {
  /** Minutes from midnight, local time */
  open: number;
  close: number;
}

export interface DayHours {
  closed: boolean;
  ranges: HoursRange[];
}

export interface StationHours {
  /** 24/24 self-service pumps */
  auto24: boolean;
  /** ISO day (1 = Monday … 7 = Sunday); missing entry = unknown */
  days: Partial<Record<number, DayHours>>;
  /** Of public holidays, which take the place of the day of the week. Only
      Portugal publishes them. */
  holiday?: DayHours;
}

/**
 * What the source says about right now, as data — the copy is assembled by
 * the view (lib/labels.ts) so this stays a pure, locale-free computation.
 */
export type OpenStatusKind =
  | 'open24h'
  /** Open for more than a day yet: a bare closing time would read as today's */
  | 'open'
  /** Open, and `atMinutes` is when it closes */
  | 'openUntil'
  | 'closedToday'
  /** Closed, and `atMinutes` is when it opens again today */
  | 'opensAt'
  | 'closed';

export interface OpenStatus {
  open: boolean;
  kind: OpenStatusKind;
  /** Boundary time in minutes from midnight — only for `openUntil` / `opensAt` */
  atMinutes?: number;
  /** Said from the hours of an ordinary week, on a public holiday whose own
      hours are unknown */
  holiday?: true;
}

const DAY_MIN = 24 * 60;

/** ISO day (1 = Monday … 7 = Sunday) for a JS Date */
function isoDay(d: Date): number {
  return ((d.getDay() + 6) % 7) + 1;
}

/** ISO day `offset` days after `day` */
function isoDayAfter(day: number, offset: number): number {
  return ((day - 1 + offset) % 7) + 1;
}

/** ISO day before `day` — weekday arithmetic, so a 23 h or 25 h DST day cannot skip or repeat one */
function previousIsoDay(day: number): number {
  return ((day + 5) % 7) + 1;
}

// ── Station wall clock ───────────────────────────────────────────────────────
// Published hours are the station's own wall clock. Reading « now » off the
// device instead is an hour off for anyone looking across a zone border
// (Portugal ↔ Spain, the peninsula ↔ the Canaries) and many hours off for the
// French overseas departments.

/**
 * IANA zone a station's opening hours are written in, or undefined for ids
 * outside the country scheme (the demo dataset), which follow the device.
 * The sources carry no zone, so the offshore territories are told apart by
 * where the station is.
 */
export function stationTimeZone(station: {
  id: string;
  lat: number;
  lng: number;
}): string | undefined {
  const { lat, lng } = station;
  switch (stationCountry(station.id)) {
    case 'fr':
      // Every territory the gouv flux serves (FRA_COVERAGE in AutoProviders)
      if (lng < -40) return lat < 10 ? 'America/Cayenne' : 'America/Guadeloupe'; // Guyane · Antilles
      if (lat < 0) return lng > 50 ? 'Indian/Reunion' : 'Indian/Mayotte';
      return 'Europe/Paris';
    case 'es':
      // The Canaries end at 13.3° W, Galicia at 9.3° W; Ceuta and Melilla keep the peninsular clock
      return lng < -12 ? 'Atlantic/Canary' : 'Europe/Madrid';
    case 'ad':
      return 'Europe/Andorra';
    case 'pt':
      // Madeira keeps the mainland clock, the Azores run an hour behind
      return lng < -20 ? 'Atlantic/Azores' : 'Europe/Lisbon';
    case 'lu':
      return 'Europe/Luxembourg';
    default:
      return undefined;
  }
}

const ISO_DAY_BY_NAME: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

const WALL_CLOCK_FORMATS = new Map<string, Intl.DateTimeFormat | null>();

/** Formatter for `timeZone`, or null when the runtime does not know the zone */
function wallClockFormat(timeZone: string): Intl.DateTimeFormat | null {
  let format = WALL_CLOCK_FORMATS.get(timeZone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      format = null;
    }
    WALL_CLOCK_FORMATS.set(timeZone, format);
  }
  return format;
}

interface WallClock {
  /** ISO weekday */
  day: number;
  /** From midnight */
  minutes: number;
  date: CalendarDate;
}

/** The instant `now`, read in `timeZone` (the device zone when undefined) */
function wallClock(now: Date, timeZone: string | undefined): WallClock {
  const format = timeZone ? wallClockFormat(timeZone) : null;
  if (format) {
    const f: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
    for (const { type, value } of format.formatToParts(now)) f[type] = value;
    const day = ISO_DAY_BY_NAME[f.weekday ?? ''];
    const minutes = Number(f.hour) * 60 + Number(f.minute);
    const date = { year: Number(f.year), month: Number(f.month), day: Number(f.day) };
    if (day && Number.isFinite(minutes)) return { day, minutes, date };
  }
  return {
    day: isoDay(now),
    minutes: now.getHours() * 60 + now.getMinutes(),
    date: { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() },
  };
}

/** Ranges of a day, with overnight ranges (close ≤ open) extended past midnight */
function normalized(day: DayHours | undefined): HoursRange[] {
  if (!day || day.closed) return [];
  return day.ranges.map((r) =>
    r.close <= r.open ? { open: r.open, close: r.close + DAY_MIN } : r,
  );
}

/**
 * Status of a station open at `nowMin` of `day` in a range ending at `close`
 * (both in minutes from that day's midnight). The closing time is the end of
 * the last range reached without a gap, the following days' included. Midnight
 * is not one when the source says nothing of the day after.
 */
function openThrough(hours: StationHours, day: number, nowMin: number, close: number): OpenStatus {
  while (close - nowMin < 7 * DAY_MIN) {
    const offset = Math.floor(close / DAY_MIN);
    const minute = close - offset * DAY_MIN;
    const after = hours.days[isoDayAfter(day, offset)];
    const next = normalized(after).find((r) => r.open <= minute && minute < r.close);
    if (!next) {
      const unknown = minute === 0 && !after?.closed && !after?.ranges.length;
      return unknown || close - nowMin > DAY_MIN
        ? { open: true, kind: 'open' }
        : { open: true, kind: 'openUntil', atMinutes: close };
    }
    close = offset * DAY_MIN + next.close;
  }
  return { open: true, kind: 'open24h' };
}

/**
 * Open/closed right now, or null when the source doesn't say.
 * A day listed as open but without time ranges counts as unknown.
 * `timeZone` is the zone the hours are written in (`stationTimeZone`); without
 * one, `now` is read on the device clock.
 */
export function openStatus(
  hours: StationHours | undefined,
  now = new Date(),
  timeZone?: string,
): OpenStatus | null {
  if (!hours) return null;
  if (hours.auto24) return { open: true, kind: 'open24h' };
  return weekStatus(hours, wallClock(now, timeZone));
}

/** What the hours of the week say of that moment */
function weekStatus(hours: StationHours, { day, minutes: nowMin }: WallClock): OpenStatus | null {
  const today = hours.days[day];

  // A range from yesterday can spill past midnight (e.g. 22 h – 6 h)
  for (const r of normalized(hours.days[previousIsoDay(day)])) {
    if (r.close > DAY_MIN && nowMin < r.close - DAY_MIN) {
      return openThrough(hours, day, nowMin, r.close - DAY_MIN);
    }
  }

  if (!today) return null;
  if (today.closed) return { open: false, kind: 'closedToday' };

  const ranges = normalized(today);
  if (!ranges.length) return null; // « open » day without hours → unknown

  for (const r of ranges) {
    if (nowMin >= r.open && nowMin < r.close) {
      return openThrough(hours, day, nowMin, r.close);
    }
  }
  const next = ranges.filter((r) => r.open > nowMin).sort((a, b) => a.open - b.open)[0];
  if (next) return { open: false, kind: 'opensAt', atMinutes: next.open };
  return { open: false, kind: 'closed' };
}

/**
 * Is the station known to be closed at `at`? Unknown hours are not a « no »:
 * most stations publish none, and a 24 h automatic pump counts as open.
 */
export function knownClosed(
  station: { id: string; lat: number; lng: number; hours?: StationHours },
  at: Date,
): boolean {
  return stationOpenStatus(station, at)?.open === false;
}

/** `stationTimeZone`, or undefined when the runtime cannot tell the time there */
export function stationClockZone(station: {
  id: string;
  lat: number;
  lng: number;
}): string | undefined {
  const zone = stationTimeZone(station);
  return zone && wallClockFormat(zone) ? zone : undefined;
}

/**
 * Whether a point is in Great Britain, Ireland or the islands around them. The
 * south limit follows the Channel: Dungeness is south of Calais.
 */
function inBritishIsles({ lat, lng }: GeoPoint): boolean {
  if (lat > 61 || lng < -11 || lng > 1.8) return false;
  if (lat > 49.1 && lat < 49.8 && lng > -2.8 && lng < -1.95) return true; // Channel Islands
  return lat > (lng < 0.5 ? 49.85 : lng < 1.05 ? 50.6 : 51);
}

/**
 * The clock of the end of a trip: the one of the station nearest to it, except
 * across the Channel, where no station has a price and the last one is in France.
 */
export function arrivalClockZone(
  point: GeoPoint,
  nearest: Parameters<typeof stationClockZone>[0] | undefined,
): string | undefined {
  const zone = nearest && stationClockZone(nearest);
  return zone && inBritishIsles(point) && wallClockFormat('Europe/London') ? 'Europe/London' : zone;
}

/** The hours of the days around `clock`, those of the public holidays in their place */
function withHolidays(hours: StationHours, country: HolidayCountry, clock: WallClock): StationHours {
  if (!hours.holiday) return hours;
  const days = { ...hours.days };
  // From the day before, whose night can run on, to the end of the week
  for (let offset = -1; offset < 6; offset++) {
    if (isPublicHoliday(country, dateAfter(clock.date, offset))) {
      days[isoDayAfter(clock.day, offset + 7)] = hours.holiday;
    }
  }
  return { ...hours, days };
}

/** `openStatus` of a station, on the wall clock its hours are written in, with
    the public holidays of its country marked */
export function stationOpenStatus(
  station: { id: string; lat: number; lng: number; hours?: StationHours },
  now = new Date(),
): OpenStatus | null {
  const { hours } = station;
  if (!hours || hours.auto24) return openStatus(hours, now);
  const clock = wallClock(now, stationTimeZone(station));
  const country = stationCountry(station.id);
  if (country !== 'fr' && country !== 'es' && country !== 'pt') return weekStatus(hours, clock);
  const status = weekStatus(withHolidays(hours, country, clock), clock);
  // A station said to be shut that day, or never to shut, says so on a holiday too
  const ordinary = status?.kind === 'open' || status?.kind === 'openUntil' || status?.kind === 'opensAt';
  return ordinary && !hours.holiday && isPublicHoliday(country, clock.date)
    ? { ...status, holiday: true }
    : status;
}
