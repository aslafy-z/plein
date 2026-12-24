// The time a trip leaves at, when it is not now: from the current minute to a
// week ahead, on the clock of the reader.

const HOUR_MS = 3_600_000;
export const DEPARTURE_STEP_MS = 5 * 60_000;
export const DEPARTURE_MAX_MS = 7 * 24 * HOUR_MS;

/** « 2026-12-26T08:00 », what a date and time field and a link hold */
export function localDateTime(at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` +
    `T${two(d.getHours())}:${two(d.getMinutes())}`
  );
}

/** The time such a text names, null when it is no departure: malformed, gone
    by, or more than a week ahead */
export function parseDeparture(text: string | null, now: number): number | null {
  if (!text || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(text)) return null;
  const at = new Date(text).getTime();
  // « 2026-02-30 » is a date to some browsers
  if (!Number.isFinite(at) || localDateTime(at) !== text) return null;
  return at > now && at <= now + DEPARTURE_MAX_MS ? at : null;
}

/** The first time offered */
export function nextFullHour(now: number): number {
  const d = new Date(now);
  d.setMinutes(60, 0, 0);
  return d.getTime();
}
