// The opening hours and services of the Portuguese stations, from
// public/hours-pt.json (`npm run build:hours-pt`): the list of prices has
// neither. A file that does not come leaves the hours unknown.
import type { DayHours, StationHours } from '../../lib/hours';
import type { ServiceTag, Station } from '../types';

/** A form the script reading the source writes: « 24 », « x », « 07:00-22:00 » or nothing */
type DayText = string;

export interface HoursFile {
  /** Monday to Friday, Saturday, Sunday, public holidays */
  weeks: DayText[][];
  /** Per station number: the index of its week, -1 when unknown, and a bit per service */
  stations: Record<string, [week: number, services: number]>;
}

/** Bits of the file, lowest first */
const SERVICES: readonly ServiceTag[] = ['carWash', 'shop', 'airPump'];

/** What a station has once the file is read, and a partial answer lacks */
export const HOURS_FILE_TAGS: readonly ServiceTag[] = ['open24h', ...SERVICES];

const DAY_MIN = 24 * 60;
/** Same origin and small: past this the network is out, and a trip waits for it */
const TIMEOUT_MS = 5000;

function minutes(clock: string): number {
  const [h, m] = clock.split(':').map(Number);
  return h * 60 + m;
}

function dayHours(text: DayText): DayHours | undefined {
  if (text === '') return undefined;
  if (text === 'x') return { closed: true, ranges: [] };
  if (text === '24') return { closed: false, ranges: [{ open: 0, close: DAY_MIN }] };
  const [open, close] = text.split('-').map(minutes);
  return { closed: false, ranges: [{ open, close }] };
}

/** @internal exported for unit tests */
export function stationHours([weekdays, saturday, sunday, holiday]: DayText[]): StationHours {
  if ([weekdays, saturday, sunday].every((d) => d === '24') && (holiday === '24' || holiday === '')) {
    return { auto24: true, days: {} };
  }
  const days: StationHours['days'] = {};
  [weekdays, weekdays, weekdays, weekdays, weekdays, saturday, sunday].forEach((text, i) => {
    const day = dayHours(text);
    if (day) days[i + 1] = day;
  });
  const onHolidays = dayHours(holiday);
  return { auto24: false, days, ...(onHolidays ? { holiday: onHolidays } : {}) };
}

let file: Promise<HoursFile> | null = null;

/** Null when the file cannot be had: the next query asks again */
export function loadHours(): Promise<HoursFile | null> {
  file ??= fetch('/hours-pt.json', { signal: AbortSignal.timeout(TIMEOUT_MS) }).then(async (res) => {
    if (!res.ok) throw new Error(`pt hours HTTP ${res.status}`);
    return (await res.json()) as HoursFile;
  });
  return file.catch(() => {
    file = null;
    return null;
  });
}

export function withHours(stations: Station[], index: HoursFile | null): Station[] {
  if (!index) return stations;
  return stations.map((st) => {
    const row = index.stations[st.id.slice('pt-'.length)];
    if (!row) return st;
    const week = index.weeks[row[0]];
    const hours = week && stationHours(week);
    const offered = SERVICES.filter((_, i) => row[1] & (1 << i));
    return {
      ...st,
      hours,
      tags: [...(hours?.auto24 ? (['open24h'] as const) : []), ...offered, ...st.tags],
      services: [...offered, ...st.services],
    };
  });
}
