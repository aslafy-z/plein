// The stations on screen, as a state machine: what a cache read, an answer or a
// failure does to them. No React here.
import { type GeoPoint, haversineKm } from '../lib/geo';
import type { DataSourceId, Station } from '../data/types';
import { MAX_CACHE_AGE_MS } from '../data/stationsCache';
import type { StationCountry } from '../data/stationIds';

/** Why the last stations fetch failed. `offline` only when `isOffline()` is
 *  positive about it (`navigator.onLine === false`, or the « Force offline
 *  mode » switch) — anything else is blamed on the source, because
 *  `onLine === true` proves nothing (captive portals). */
export type StationsErrorKind = 'offline' | 'source';

export interface StationsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: Station[];
  /** Source that served the data currently on screen */
  activeSource: DataSourceId;
  /** Standing failure: the last fetch attempt failed and no success has
   *  cleared it yet. The data shown (if any) is kept, only flagged. */
  lastError?: StationsErrorKind;
  /**
   * Countries of the painted area that did not answer, the others having done
   * so. Always with `lastError: 'source'`, which is what keeps the retries
   * going.
   */
  missing?: StationCountry[];
  /** When the shown data was fetched from the source (cache or live) */
  fetchedAt?: number;
  /** true while shown data stays put and a background attempt is running */
  refreshing: boolean;
  /**
   * Where `data` was fetched: its center and the radius it answers for.
   * Absent when the painted area did not say (an old cache record).
   */
  area?: StationsArea;
  /**
   * `data` is the nearest part of an answer whose rest has not arrived, or
   * never did: nothing is known past `area` (see `selectZoneUnknown`).
   */
  partial?: boolean;
  /**
   * Areas of the same source painted earlier this session, newest first.
   * They are kept so panning from one area into the next does not wipe the
   * first one's pins: what they add is `others`.
   */
  retained?: RetainedArea[];
  /**
   * Stations of the `retained` areas that nothing newer answers for: drawn
   * on the MAP only. The zone (card, list, recommendation, tier scale,
   * freshness) keeps describing `data`, the area it was fetched with.
   */
  others?: Station[];
}

/** A fetched disc: the area a station list answers for */
export interface StationsArea {
  center: GeoPoint;
  radiusKm: number;
}

/** An area painted earlier, kept for its pins (see `StationsState.retained`) */
export interface RetainedArea extends StationsArea {
  fetchedAt: number;
  stations: Station[];
}

/**
 * Areas kept besides the painted one: with it, as many as the durable cache
 * holds (MAX_AREAS in stationsCache.ts), so the map never shows more than
 * the app could also have offline.
 */
export const MAX_RETAINED_AREAS = 5;
/** A newly painted area replaces, rather than retains, one this close (the cache's MATCH_KM) */
const SAME_AREA_KM = 3;

/**
 * The areas to keep when `next` gets painted: the one on screen joins the
 * earlier ones, minus any `next` replaces, any too old to show and any past
 * the cap. A different source keeps nothing: its stations must never pass
 * for the new source's.
 */
function retainAreas(
  prev: StationsState,
  next: { source: DataSourceId; fetchedAt: number; area?: StationsArea },
): RetainedArea[] {
  if (prev.activeSource !== next.source) return [];
  const earlier = prev.retained ?? [];
  const current: RetainedArea[] =
    prev.area && prev.fetchedAt != null && prev.data.length > 0
      ? [{ ...prev.area, fetchedAt: prev.fetchedAt, stations: prev.data }]
      : [];
  return [...current, ...earlier]
    .filter((a) => !next.area || haversineKm(a.center, next.area.center) > SAME_AREA_KM)
    .filter((a) => next.fetchedAt - a.fetchedAt <= MAX_CACHE_AGE_MS)
    .sort((a, b) => b.fetchedAt - a.fetchedAt)
    .slice(0, MAX_RETAINED_AREAS);
}

/**
 * The pins the retained areas add to the map. An area is authoritative
 * inside its own disc: a station a newer area does not list there has closed
 * or stopped selling, and must not come back from an older answer. So,
 * newest first, a retained station is kept only when its id is new and it
 * lies outside every newer area, the painted one included. Unknown geometry
 * (`area` absent) falls back on the id alone.
 */
export function retainedStations(
  data: Station[],
  area: StationsArea | undefined,
  retained: RetainedArea[],
): Station[] {
  if (!retained.length) return [];
  const seen = new Set(data.map((s) => s.id));
  const newer: StationsArea[] = area ? [area] : [];
  const out: Station[] = [];
  for (const a of retained) {
    for (const s of a.stations) {
      if (seen.has(s.id)) continue;
      if (newer.some((d) => haversineKm(d.center, s) <= d.radiusKm)) continue;
      seen.add(s.id);
      out.push(s);
    }
    newer.push(a);
  }
  return out;
}

/** The disc a cache read answers for, when its record carries one */
export function cachedArea(c: { center?: GeoPoint; fetchRadiusKm?: number }): StationsArea | undefined {
  return c.center && c.fetchRadiusKm != null
    ? { center: c.center, radiusKm: c.fetchRadiusKm }
    : undefined;
}

/** The painted area and what the earlier ones add, as one state patch */
function paintArea(
  prev: StationsState,
  ev: { data: Station[]; source: DataSourceId; fetchedAt: number; area?: StationsArea },
): Pick<StationsState, 'data' | 'area' | 'retained' | 'others'> {
  const retained = retainAreas(prev, ev);
  return {
    data: ev.data,
    area: ev.area,
    retained,
    others: retainedStations(ev.data, ev.area, retained),
  };
}

/** One step of the stations state machine — dispatched by `loadStations` */
export type StationsEvent =
  | {
      kind: 'cache';
      data: Station[];
      source: DataSourceId;
      fetchedAt: number;
      /** true when a live fetch follows right behind the paint */
      revalidating: boolean;
      /** The disc the cached area answers for, when its record says */
      area?: StationsArea;
      /** Countries the cached area was fetched without */
      missing?: StationCountry[];
    }
  | {
      kind: 'request';
      /** The browser says offline: with data on screen the doomed attempt
       *  runs as a background refresh, so nothing visibly resets. */
      offlineHint: boolean;
    }
  | {
      kind: 'success';
      data: Station[];
      source: DataSourceId;
      fetchedAt: number;
      /** The disc the fetch answers for */
      area?: StationsArea;
      /** Countries that did not answer */
      missing?: StationCountry[];
    }
  | {
      /** The nearest stations of a fetch still running, the rest behind them */
      kind: 'partial';
      data: Station[];
      source: DataSourceId;
      fetchedAt: number;
      area: StationsArea;
    }
  | { kind: 'failure'; source: DataSourceId; error: StationsErrorKind }
  | {
      kind: 'superseded';
      /** What the zone the user came back to already holds: `loaded` — its
       *  stations are the ones in memory; `failed` — its last fetch failed
       *  and nothing new is attempted until a retry. */
      standing: 'loaded' | 'failed';
      source: DataSourceId;
    };

/**
 * Stations state machine. The invariant every transition protects: real data
 * on screen STAYS on screen. A failure flags the state (`lastError`) instead
 * of substituting anything — the demo dataset is a deliberately seeded
 * source, never a fallback — and `status: 'loading'` is reserved for "nothing worth
 * painting yet".
 */
export function nextStationsState(prev: StationsState, ev: StationsEvent): StationsState {
  switch (ev.kind) {
    case 'cache':
      // Painting from cache says nothing about connectivity: a standing
      // failure notice survives until a live fetch succeeds again. A missing
      // country belongs to its area, and leaves with it.
      return {
        status: 'ready',
        ...paintArea(prev, ev),
        activeSource: ev.source,
        lastError: (prev.missing ? undefined : prev.lastError) ?? (ev.missing && 'source'),
        missing: ev.missing,
        fetchedAt: ev.fetchedAt,
        refreshing: ev.revalidating,
      };
    case 'request':
      if (ev.offlineHint && prev.data.length > 0) return { ...prev, refreshing: true };
      return { ...prev, status: 'loading', refreshing: false };
    case 'success':
      return {
        status: 'ready',
        ...paintArea(prev, ev),
        activeSource: ev.source,
        lastError: ev.missing && 'source',
        missing: ev.missing,
        fetchedAt: ev.fetchedAt,
        refreshing: false,
      };
    case 'partial':
      // A standing failure is only cleared by the whole answer
      return {
        status: 'ready',
        ...paintArea(prev, ev),
        activeSource: ev.source,
        lastError: prev.lastError,
        missing: prev.missing,
        fetchedAt: ev.fetchedAt,
        refreshing: true,
        partial: true,
      };
    case 'failure': {
      // Keep what is on screen — unless it belongs to another source: after a
      // source switch, the previous source's stations must not pass for the
      // new one's.
      if (prev.data.length > 0 && prev.activeSource === ev.source) {
        return {
          ...prev,
          status: 'ready',
          refreshing: false,
          lastError: ev.error,
          missing: undefined,
        };
      }
      return {
        status: 'error',
        data: [],
        activeSource: ev.source,
        refreshing: false,
        lastError: ev.error,
      };
    }
    case 'superseded': {
      // The request in flight was abandoned and nothing replaces it: its
      // success and its failure are both dropped, so the flags it raised have
      // to come down here or nothing ever lowers them. With nothing pending
      // this is the identity — the caller dispatches it on every pan.
      if (prev.status !== 'loading' && !prev.refreshing) return prev;
      if (ev.standing === 'failed' && !(prev.data.length > 0 && prev.activeSource === ev.source)) {
        return {
          status: 'error',
          data: [],
          activeSource: ev.source,
          refreshing: false,
          lastError: prev.lastError ?? 'source',
        };
      }
      return { ...prev, status: 'ready', refreshing: false };
    }
  }
}
