import { calendarDay } from './format';
import { DAY_MS } from './priceAge';

/** A price of a station, as this device read it */
export interface SeenPrice {
  /** €/L in thousandths */
  milli: number;
  /** The last time it was read (epoch ms) */
  at: number;
}

/** How long a price stays among those seen */
export const SEEN_MS = 30 * DAY_MS;
/** Past this many days, the former price says nothing of the moment */
const MOVE_DAYS = 14;

/** The points still kept at a reading. One later than the reading comes from a
    clock that was ahead. */
export const seenAt = (points: readonly SeenPrice[], at: number) =>
  points.filter((p) => p.at <= at && at - p.at <= SEEN_MS);

/** The prices seen, oldest first, with one more reading: one point per change */
export function withSeen(points: readonly SeenPrice[], value: number, at: number): SeenPrice[] {
  const milli = Math.round(value * 1000);
  const kept = seenAt(points, at);
  if (kept[kept.length - 1]?.milli === milli) kept.pop();
  return [...kept, { milli, at }];
}

export interface PriceMove {
  /** €/L, never 0 */
  delta: number;
  /** When the former price was last read: the change came after */
  since: number;
  /** Calendar days between then and now */
  days: number;
}

/** How the price shown, `value`, differs from the one before it. Null when
    nothing was seen before, when the two show the same cents, when it was too
    long ago, and when `value` is not the last price read. */
export function priceMove(
  points: readonly SeenPrice[] | undefined,
  value: number,
  now: number,
): PriceMove | null {
  const [former, last] = points?.slice(-2) ?? [];
  if (!former || !last || last.milli !== Math.round(value * 1000)) return null;
  const cents = Math.round(last.milli / 10) - Math.round(former.milli / 10);
  const days = calendarDay(now) - calendarDay(former.at);
  return cents !== 0 && days >= 0 && days <= MOVE_DAYS
    ? { delta: cents / 100, since: former.at, days }
    : null;
}
