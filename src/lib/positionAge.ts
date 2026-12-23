// How long a position returned by geolocation stands for where the user is.

/** Past this, a fix is worth asking for again when the occasion comes: the app
    returns to the foreground, a trip departs from « My position » */
export const FIX_REFRESH_MS = 5 * 60_000;

/** Past this, the position on screen is announced as the last known one. Above
    `FIX_REFRESH_MS`, so a refresh gets its chance first. */
export const FIX_OLD_MS = 10 * 60_000;

/** Oldest device-cached fix a request accepts. Well under `FIX_REFRESH_MS`, or
    a fresh answer could already be due for a refresh. */
export const FIX_MAX_CACHED_MS = 60_000;

/** An automatic refresh that finds the user this close leaves the zone alone:
    the map must not shift under a reader for a GPS jitter */
export const FIX_JITTER_KM = 0.2;

/**
 * When a fix was taken. Devices disagree on the epoch of `timestamp`, so one
 * that cannot be true for the request just made reads as « now ».
 */
export function fixTime(timestamp: number, now: number): number {
  return timestamp <= now && now - timestamp <= 2 * FIX_MAX_CACHED_MS ? timestamp : now;
}

/** Age of a fix; one saved before its time was recorded is as old as can be */
export function fixAge(at: number | null, now: number): number {
  return at == null ? Infinity : Math.max(0, now - at);
}

/**
 * May the position be asked for without a prompt? The browser's own answer
 * when it gives one (iOS forgets a permission between two visits), otherwise
 * whether the last request was granted.
 */
export async function canLocateSilently(grantedBefore: boolean): Promise<boolean> {
  if (!('geolocation' in navigator)) return false;
  try {
    const { state } = await navigator.permissions.query({ name: 'geolocation' });
    return state === 'granted';
  } catch {
    return grantedBefore;
  }
}
