// Where the app stops being a phone and becomes a desktop browser window.
//
// The same screens serve both: the breakpoint only decides how they are
// ARRANGED — bottom tab bar vs side navigation, a bottom sheet dragged over
// the map vs a panel docked beside it, a full-screen page vs a dialog.
//
// The gate is width, not pointer type. A window is resized all day long and
// the layout has to follow it; `(pointer: coarse)` never changes once the page
// is open, so a touch laptop or an iPad in landscape would be stuck with the
// phone arrangement on a 1300px canvas.
//
// A phone held sideways is the one exception: too low for a sheet over the
// map, and wide enough for the panel beside it. See `SIDEWAYS_QUERY`.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';

/** Below this the phone arrangement applies, above it the desktop one */
export const DESKTOP_MIN_WIDTH = 960;
export const DESKTOP_QUERY = `(min-width: ${DESKTOP_MIN_WIDTH}px)`;

/**
 * A phone held sideways: the arrangement of a window in very little height.
 * The width keeps out a phone held upright whose keyboard takes most of the
 * height. `styles.css` repeats these numbers for the width of the panel.
 */
export const SIDEWAYS_QUERY = `(min-width: 640px) and (max-width: ${DESKTOP_MIN_WIDTH - 0.02}px) and (max-height: 499.98px)`;
const WINDOW_QUERY = `${DESKTOP_QUERY}, ${SIDEWAYS_QUERY}`;

/**
 * Comfortable reading width for the text screens (Settings, Favorites,
 * route, onboarding). They are single columns of prose and form rows:
 * full-bleed on a wide window would drag one sentence across the whole
 * screen, so they stay a centered column at every width above it.
 */
export const CONTENT_MAX_WIDTH = 760;

/**
 * Width of the panel floating over the map on desktop (the zone list, the
 * route timeline, the station fiche): 400 px, 360 in a window under 1280 px,
 * 316 on a phone held sideways (`--panel-w`, styles.css).
 */
export const PANEL_WIDTH = 'var(--panel-w)';

/**
 * How wide the phone's sheets, station page and Favorites get, centered: the
 * whole screen, and 600 px at most from 700 px of width, a tablet held upright
 * (`--sheet-w`, styles.css). The map and the tab bar keep the whole width.
 */
export const SHEET_WIDTH = 'var(--sheet-w)';

/** From here a station page stands beside the list, under it below that. The
    same width as the 400 px panel (`--panel-w`, styles.css). */
export const BESIDE_QUERY = '(min-width: 1280px)';
/** Width the station page adds to the panel when it stands beside the list */
export const STATION_PAGE_WIDTH = 372;

/** Gap between a floating panel and the edges of the map stage it rides */
export const PANEL_GAP = 12;

/**
 * How much of the map's left edge the floating panel covers — the panel's
 * REAL width (it follows the window) plus its margins, measured with a
 * ResizeObserver. The map screen and the route screen both feed this to
 * their map as `leftInset` so auto-fits land in the VISIBLE part of the map.
 *
 * `active` is « the panel is on screen » (desktop, with something to show);
 * while false the inset is 0 and nothing observes. `remeasureKey` re-arms
 * the observer when the panel node itself is swapped by a remount (the map
 * screen keys its slot on the fiche).
 */
export function usePanelInset(
  active: boolean,
  remeasureKey?: unknown,
): { panelRef: RefObject<HTMLDivElement>; panelInset: number } {
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelInset, setPanelInset] = useState(0);
  useLayoutEffect(() => {
    if (!active) {
      setPanelInset(0);
      return;
    }
    const el = panelRef.current;
    if (!el) return;
    const measure = () => setPanelInset(el.offsetWidth + PANEL_GAP * 2);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, remeasureKey]);
  return { panelRef, panelInset };
}

/**
 * How much of the map's top edge the controls floating over it cover, down
 * from the top of `stageRef`. Both phone maps feed it to their fits as
 * `topInset`; `active` is « they are on screen », and 0 is the answer without
 * them (a window has them in its panel).
 */
export function useTopInset(
  stageRef: RefObject<HTMLElement>,
  active: boolean,
): { topRef: RefObject<HTMLDivElement>; topInset: number } {
  const topRef = useRef<HTMLDivElement>(null);
  const [topInset, setTopInset] = useState(0);
  useLayoutEffect(() => {
    const el = topRef.current;
    const stage = stageRef.current;
    if (!active || !el || !stage) {
      setTopInset(0);
      return;
    }
    const measure = () =>
      setTopInset(
        Math.max(0, Math.round(el.getBoundingClientRect().bottom - stage.getBoundingClientRect().top)),
      );
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // A notice bar above the stage shortens it, and moves the controls up in it
    ro.observe(stage);
    return () => ro.disconnect();
  }, [active, stageRef]);
  return { topRef, topInset };
}

// One MediaQueryList per query: `getSnapshot` runs on every render, and
// re-creating the object there would allocate a listener target per frame.
const lists = new Map<string, MediaQueryList>();

function listFor(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  let mql = lists.get(query);
  if (!mql) {
    mql = window.matchMedia(query);
    lists.set(query, mql);
  }
  return mql;
}

/** Reactive `matchMedia` — re-renders the caller when the query flips */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = listFor(query);
      if (!mql) return () => {};
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    [query],
  );
  const snapshot = useCallback(() => listFor(query)?.matches ?? false, [query]);
  // Third argument = the server/no-matchMedia snapshot. The phone
  // arrangement is the safe default: it works at any width, the desktop one
  // assumes room it may not have.
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** true for the desktop arrangement: a wide window, or a phone held sideways */
export function useIsDesktop(): boolean {
  return useMediaQuery(WINDOW_QUERY);
}

/** true on a phone held sideways, for what a window has no room or no use for
    there. `useIsDesktop` is true as well. */
export function useSideways(): boolean {
  return useMediaQuery(SIDEWAYS_QUERY);
}

/** true under 360 px, a small phone or a zoomed page: the two closed fields of
    a trip share one line there, with no room for more than their names */
export function useNarrow(): boolean {
  return useMediaQuery('(max-width: 359.98px)');
}

/** true when the station page has room beside the list */
export function useStationBeside(): boolean {
  return useMediaQuery(BESIDE_QUERY);
}

/** What `visualViewport` reports: the part of the window actually on screen */
export interface VisualViewport {
  /** what lies under the visible part, the keyboard first of all: CSS pixels
      of the window, 0 when the API is missing */
  below: number;
  /** how far the visible part has slid down the layout viewport */
  offsetTop: number;
}

const NO_VIEWPORT: VisualViewport = { below: 0, offsetTop: 0 };
let viewport = NO_VIEWPORT;

// One cached object: `useSyncExternalStore` calls this on every render and
// re-allocating it each time would loop forever on the identity check.
function readViewport(): VisualViewport {
  if (typeof window === 'undefined') return NO_VIEWPORT;
  const vv = window.visualViewport;
  if (!vv) return NO_VIEWPORT;
  // Safari shrinks `innerHeight` with its keyboard, not the root element; Chrome
  // leaves out of the root element the room its folded bar gives back.
  const windowHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
  const below = Math.max(0, Math.round(windowHeight - vv.offsetTop - vv.height));
  if (viewport.below !== below || viewport.offsetTop !== vv.offsetTop) {
    viewport = { below, offsetTop: vv.offsetTop };
  }
  return viewport;
}

/**
 * The visible viewport, keyboard included.
 *
 * A phone keyboard does NOT shrink the layout viewport — Chrome's
 * `interactive-widget` defaults to `resizes-visual` — so a
 * `position: fixed; inset: 0` overlay keeps its full height and lays half its
 * content behind the keys. Anything that opens WITH a keyboard (the place
 * search) starts at `offsetTop` and keeps `below` free under its last row.
 *
 * `below` is a room to leave, never an edge to paint to: with its bar at the
 * bottom, Chrome on Android announces some 50 px less than it shows.
 */
export function useVisualViewport(): VisualViewport {
  const subscribe = useCallback((onChange: () => void) => {
    const vv = typeof window === 'undefined' ? null : window.visualViewport;
    if (!vv) return () => {};
    vv.addEventListener('resize', onChange);
    vv.addEventListener('scroll', onChange);
    return () => {
      vv.removeEventListener('resize', onChange);
      vv.removeEventListener('scroll', onChange);
    };
  }, []);
  return useSyncExternalStore(subscribe, readViewport, () => NO_VIEWPORT);
}
