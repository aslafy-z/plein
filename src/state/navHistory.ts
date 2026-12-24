// The address and the browser history: which screen a path opens, and what each
// move of the app writes there.
import type { WhatsNewView } from '../lib/changelog';
import { normalizeStationId } from '../data/stationIds';
import type { MapSheet, Screen, SearchTarget } from './store';

export function pathFor(screen: Screen, detailId: string | null): string {
  switch (screen) {
    case 'favs':
      return '/favorites';
    case 'routeSetup':
      return '/route';
    // The ribbon owns its own path, so the URL alone can rebuild the right
    // screen — a « My position » trip carries no departure in its query, and
    // the query's completeness could not tell the two screens apart.
    case 'route':
      return '/route/results';
    case 'settings':
      return '/settings';
    case 'detail':
      return detailId ? `/station/${encodeURIComponent(detailId)}` : '/';
    default:
      return '/';
  }
}

export function navFromPath(path: string): { screen: Screen; detailId: string | null } {
  // /list is the pre-Favorites URL — keep old bookmarks working
  if (path.startsWith('/favorites') || path.startsWith('/list'))
    return { screen: 'favs', detailId: null };
  if (path.startsWith('/route')) {
    return {
      screen: path.startsWith('/route/results') ? 'route' : 'routeSetup',
      detailId: null,
    };
  }
  if (path.startsWith('/settings')) return { screen: 'settings', detailId: null };
  if (path.startsWith('/station/')) {
    // Bookmarks predating the `fr-` prefix still carry a bare French id
    const raw = path.slice('/station/'.length);
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // A truncated or malformed escape (`%E0`, `abc%`) must not throw during
      // the AppProvider render — keep the raw segment as the id.
    }
    const id = normalizeStationId(decoded);
    return { screen: 'detail', detailId: id };
  }
  return { screen: 'map', detailId: null };
}

/** What the app stores in `history.state` for each of its own entries */
export type NavHistoryState = {
  plein?: boolean;
  screen?: Screen;
  detailId?: string | null;
  /** Where the station page was opened from: what stands beside it */
  prevScreen?: Screen;
  mapSheet?: MapSheet | null;
  whatsNewOpen?: WhatsNewView | null;
  /** Which search field the entry holds open — entries written before the
      route shared the search carried a boolean, hence the union */
  searchOpen?: SearchTarget | boolean | null;
  /** 0 = the entry the app was opened on (nothing of ours to pop below it) */
  idx?: number;
};

/** Search target of a stored entry — legacy booleans mean the map's field */
export function navSearchTarget(st: NavHistoryState | null): SearchTarget | null {
  if (!st) return null;
  if (typeof st.searchOpen === 'string') return st.searchOpen;
  return st.searchOpen === true ? 'area' : null;
}

/**
 * Whether the page loaded on an entry that holds a sheet or the search open.
 * The app starts without them, so this entry has nothing left to close.
 */
export function isLeftoverOverlay(cur: NavHistoryState | null, next: NavView): boolean {
  return (
    !!cur?.plein &&
    (cur.idx ?? 0) > 0 &&
    cur.screen === next.screen &&
    (cur.mapSheet != null || cur.whatsNewOpen != null || navSearchTarget(cur) != null) &&
    next.mapSheet == null &&
    next.whatsNewOpen == null &&
    next.searchOpen == null
  );
}

/**
 * Whether moving to `next` swaps one fiche for another. On screen this reads
 * as a swap — the panel changes station in place, the map and the list stay
 * put — so it swaps the history entry too. Stacking one entry per station
 * compared would make ✕ (and Back) walk every fiche read instead of closing
 * the panel.
 */
export function isFicheSwap(
  cur: NavHistoryState | null,
  next: { screen: Screen; detailId: string | null; mapSheet: MapSheet | null },
): boolean {
  return (
    !!cur?.plein &&
    cur.screen === 'detail' &&
    next.screen === 'detail' &&
    (cur.detailId ?? null) !== next.detailId &&
    // A map sheet owns its own entry (Back closes it) — a fiche swap that
    // also opens or closes one is not just a swap.
    (cur.mapSheet ?? null) === next.mapSheet
  );
}

/** What is on screen, as far as the history is concerned */
export interface NavView {
  screen: Screen;
  detailId: string | null;
  prevScreen: Screen;
  mapSheet: MapSheet | null;
  whatsNewOpen: WhatsNewView | null;
  searchOpen: SearchTarget | null;
}

export type HistoryWrite =
  | { kind: 'push' | 'replace'; state: NavHistoryState }
  /** Same entry, other parameters in its address */
  | { kind: 'params'; state: NavHistoryState };

/**
 * What a move of the app writes in the history. Null when there is nothing to
 * write: the address already says it, or the entry belongs to another view.
 */
export function historyWrite(
  /** The entry the browser is on */
  cur: NavHistoryState | null,
  next: NavView,
  how: {
    /** The browser moved there itself: Back or Forward */
    fromPop: boolean;
    /** The screen before this one, null on the first */
    cameFrom: Screen | null;
    /** The app asked for this move to leave no entry behind */
    replaceAsked: boolean;
    /** The address bar already reads what this view gives */
    sameUrl: boolean;
  },
): HistoryWrite | null {
  // Onboarding parks the URL instead of rewriting it to `/`: a refresh in the
  // middle of the walkthrough must not cost the link the user followed. The
  // first nav after it replaces this entry.
  if (next.screen === 'onboarding') return null;
  // Same view: only its parameters can differ, and they are worth a URL update
  // (the address bar stays a link to what is on screen) but never an entry.
  const sameNav =
    !!cur?.plein &&
    cur.screen === next.screen &&
    (cur.detailId ?? null) === next.detailId &&
    (cur.mapSheet ?? null) === next.mapSheet &&
    (cur.whatsNewOpen ?? null) === next.whatsNewOpen &&
    navSearchTarget(cur) === next.searchOpen;
  if (sameNav && how.sameUrl) return null;
  // A pop never stacks an entry, but the one it lands on can carry a stale
  // query: params changed while an overlay was open (a fuel picked in the
  // list, a searched place) were written onto the overlay's own entry, and
  // closing it pops back to the URL from before. That entry is written again
  // in place, or a reload would read the old params back over what is on
  // screen. Only when the popped entry IS the view on screen.
  if (how.fromPop) return sameNav ? { kind: 'replace', state: cur } : null;
  // How deep the app is in ITS OWN history: entry 0 is the one the app was
  // opened on, and popping it would leave the app entirely.
  const idx = cur?.plein ? (cur.idx ?? 0) : 0;
  if (sameNav) return { kind: 'params', state: { plein: true, ...next, idx } };
  // Swapping one open search field for another (departure ↔ arrival) reads
  // as a swap on screen, so it swaps the entry too — Back must close the
  // search, not walk every field it filled.
  const searchSwap =
    !!cur?.plein &&
    cur.screen === next.screen &&
    navSearchTarget(cur) != null &&
    next.searchOpen != null &&
    navSearchTarget(cur) !== next.searchOpen;
  const replace =
    !cur?.plein ||
    how.cameFrom === 'onboarding' ||
    how.replaceAsked ||
    searchSwap ||
    isFicheSwap(cur, next);
  return replace
    ? { kind: 'replace', state: { plein: true, ...next, idx } }
    : { kind: 'push', state: { plein: true, ...next, idx: idx + 1 } };
}
