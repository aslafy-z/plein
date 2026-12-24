// Session memo in front of a geocoder.
//
// Suggestions are refetched on every keystroke past the minimum length, so
// backspacing one letter used to re-query the national geocoders for a string
// they answered a moment earlier. An address is stable for minutes, not across
// a reload — this is a memory tier, nothing here is ever persisted.
import { TtlLru } from '../lib/lru';
import { pointPlace } from './geocodeRank';
import type { GeocodeProvider, GeocodeResult, GeocodeSearchOptions } from './types';

const MAX_ENTRIES = 50;
const TTL_MS = 10 * 60_000;

/**
 * Memoizes a geocoder's COMPLETE answers. Failures are never cached — a
 * timeout must not pin an empty list on a query for ten minutes — and neither
 * is an answer the source flagged through `onIncomplete` (a merge one source
 * failed out of): it is returned, but the next identical query asks again, so
 * the missing part comes back as soon as its source does. A hit still calls
 * `onPartial`, so a caller that paints from it (« Automatic » fills its list
 * as sources land) sees the same sequence as on a miss. A text that is a bare
 * position is its own answer: no source is asked.
 */
export function withGeocodeMemo(
  inner: GeocodeProvider,
  /** What else the answer depends on: the language, when it names towns in it */
  context: () => string = () => '',
): GeocodeProvider {
  const memo = new TtlLru<GeocodeResult[]>(MAX_ENTRIES, TTL_MS);
  return {
    async search(query: string, opts?: GeocodeSearchOptions): Promise<GeocodeResult[]> {
      const pasted = pointPlace(query);
      if (pasted) return [pasted];
      // The home country reorders a merged list, so where the map looks is part
      // of the question — to ~11 km, which is finer than any border matters.
      const near = opts?.near;
      const where = near ? `|${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : '';
      const key =
        query.trim().toLowerCase() + where + `|${context()}` + (opts?.abroad ? '|abroad' : '');
      const hit = memo.get(key);
      if (hit) {
        opts?.onPartial?.(hit);
        return hit;
      }
      let complete = true;
      const results = await inner.search(query, {
        ...opts,
        onIncomplete: (missing) => {
          complete = false;
          opts?.onIncomplete?.(missing);
        },
        onAbroadFailed: () => {
          complete = false;
          opts?.onAbroadFailed?.();
        },
      });
      if (complete) memo.set(key, results);
      return results;
    },
  };
}
