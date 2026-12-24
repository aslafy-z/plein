// The map shell shared by the two Leaflet wrappers (MapCanvas, RouteMap).
//
// It owns the MECHANISM both need and used to duplicate: creating the map
// (no zoom control, attribution on, Leaflet's stepped keyboard off), the
// themed basemap, the smooth keyboard loop, the « the user took the view over » rule,
// the container ResizeObserver (invalidateSize + optional re-fit), and the
// inset-aware fitBounds / visible-center math — the floating panel covers the
// map's LEFT edge on desktop and the bottom sheet its BOTTOM edge on a phone,
// so every fit and every « center of what the user sees » must pad past them.
//
// POLICY stays with each caller: when to fit, on what bounds, what layers to
// draw, what a click means. A shell that owned the policy too is how one
// map's framing would start moving because the other one needed something.
import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import L from 'leaflet';
import { addBasemap } from './tiles';
import { installSmoothKeyboard } from './mapKeyboard';
import { installPinHover } from './pinHover';

/** How long after a programmatic fit Leaflet's own move events stay ours */
const PROGRAMMATIC_MS = 700;

export interface FitOptions {
  pad?: number;
  padY?: number;
  /** Room on the right, where a window has its map buttons */
  padRight?: number;
  maxZoom?: number;
  /** A phone's button in the bottom right corner: the fit goes above it when
      one of the points would land under it, and only then */
  corner?: { points: { lat: number; lng: number }[]; width: number; height: number };
}

export interface LeafletShell {
  containerRef: RefObject<HTMLDivElement>;
  mapRef: MutableRefObject<L.Map | null>;
  /** true once the user panned/zoomed by hand — auto-fits must stand down */
  userInteractedRef: MutableRefObject<boolean>;
  /** Epoch ms until which move/zoom events are the app's own, not the user's */
  programmaticUntilRef: MutableRefObject<number>;
  /** Inset-aware fit — pads past the floating panel, the bottom sheet and
      the top overlay so the bounds land in the VISIBLE part of the map. Asked
      for while the map is zooming, it runs as soon as that zoom lands. */
  fitBounds(bounds: L.LatLngBounds, opts?: FitOptions): void;
  /** During a zoom, which would drop it, keeps `move` for its end and returns
      true. The last one kept wins. */
  waitForZoom(move: () => void): boolean;
  /** Pan so that the point lands in the middle of the VISIBLE map. Waits for
      a zoom to land, like `fitBounds`. */
  panToVisible(point: { lat: number; lng: number }, opts?: { animate?: boolean }): void;
  /** Center of the VISIBLE map — the stage minus what covers its edges */
  visibleCenterPoint(map: L.Map): L.Point;
}

export interface LeafletShellOptions {
  /** Height of the bottom sheet covering the map's bottom edge (phone) */
  bottomInset?: number;
  /** Width of the floating panel covering the map's left edge (desktop) */
  leftInset?: number;
  /**
   * Height of whatever floats over the map's TOP edge (phone): the search, the
   * chips and the position notice, or the route's endpoint fields
   */
  topInset?: number;
  /**
   * Runs once, right after the map exists: set the initial view, add layers
   * and listeners. The returned cleanup runs before the map is removed (the
   * map is still alive there — a caller can read its view out).
   */
  setup: (map: L.Map, shell: LeafletShell) => void | (() => void);
  /**
   * Bounds to keep framed when the CONTAINER resizes, while the user hasn't
   * taken the view over. Leaflet keeps the center on resize, not the framing:
   * a fit run at one size shrinks to a stamp at another. Framed with the
   * padding and the zoom limit of the caller's last fit. Omit to keep
   * Leaflet's center-keeping (the zone map re-frames from its own effect).
   */
  refitBounds?: () => L.LatLngBounds | null;
  /** Called when a keyboard pan/zoom gesture begins (after takeover marking) */
  onKeyboardGesture?: () => void;
}

/** Where points would land in the container, once Leaflet has fitted `bounds` */
function landingPoints(
  map: L.Map,
  bounds: L.LatLngBounds,
  topLeft: L.Point,
  bottomRight: L.Point,
  points: { lat: number; lng: number }[],
): L.Point[] {
  const zoom = Math.min(map.getMaxZoom(), map.getBoundsZoom(bounds, false, topLeft.add(bottomRight)));
  const center = map
    .project(bounds.getSouthWest(), zoom)
    .add(map.project(bounds.getNorthEast(), zoom))
    .divideBy(2)
    .add(bottomRight.subtract(topLeft).divideBy(2));
  const origin = center.subtract(map.getSize().divideBy(2));
  return points.map((p) => map.project([p.lat, p.lng], zoom).subtract(origin));
}

/**
 * One Leaflet init for the whole app. Returns stable refs — the map is
 * created once on mount and never re-created by a re-render; the options
 * are read through refs so the latest closures always apply.
 */
export function useLeafletMap(options: LeafletShellOptions): LeafletShell {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const userInteractedRef = useRef(false);
  const programmaticUntilRef = useRef(0);

  const bottomInsetRef = useRef(options.bottomInset ?? 0);
  bottomInsetRef.current = options.bottomInset ?? 0;
  const leftInsetRef = useRef(options.leftInset ?? 0);
  leftInsetRef.current = options.leftInset ?? 0;
  const topInsetRef = useRef(options.topInset ?? 0);
  topInsetRef.current = options.topInset ?? 0;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Leaflet drops a view change asked for during an animated zoom, without a
  // word (`_tryAnimatedZoom`), and `stop()` does not end that animation. Two
  // fits in a row — the default area, then the position landing right behind —
  // would leave the map on the first one, so the latest waits here instead.
  /** An animated zoom of ours is running, or starts on the next frame */
  const zoomingToFitRef = useRef(false);
  const waitingFitRef = useRef<(() => void) | null>(null);
  const lastFitRef = useRef<FitOptions | undefined>(undefined);

  const shellRef = useRef<LeafletShell | null>(null);
  if (!shellRef.current) {
    shellRef.current = {
      containerRef,
      mapRef,
      userInteractedRef,
      programmaticUntilRef,
      waitForZoom(move) {
        const map = mapRef.current as (L.Map & { _animatingZoom?: boolean }) | null;
        if (!zoomingToFitRef.current && !map?._animatingZoom) return false;
        waitingFitRef.current = move;
        return true;
      },
      fitBounds(bounds, opts) {
        const map = mapRef.current;
        if (!map) return;
        lastFitRef.current = opts;
        if (shell.waitForZoom(() => shell.fitBounds(bounds, opts))) return;
        const pad = opts?.pad ?? 26;
        const padY = opts?.padY ?? pad;
        // The fit's own move/zoom events must not read as a user takeover
        programmaticUntilRef.current = Date.now() + PROGRAMMATIC_MS;
        // A pan, a jump or a view already right says so before `fitBounds`
        // returns; an animated zoom starts on the next frame
        let settled = false;
        const onMove = () => {
          settled = true;
        };
        map.on('movestart moveend', onMove);
        const topLeft = L.point(pad + leftInsetRef.current, padY + topInsetRef.current);
        const bottomRight = L.point(opts?.padRight ?? pad, padY + bottomInsetRef.current);
        const corner = opts?.corner;
        if (corner) {
          const size = map.getSize();
          const right = size.x - corner.width;
          const bottom = size.y - bottomInsetRef.current - corner.height;
          const covered = landingPoints(map, bounds, topLeft, bottomRight, corner.points).some(
            (p) => p.x > right && p.y > bottom,
          );
          if (covered) bottomRight.y = Math.max(bottomRight.y, bottomInsetRef.current + corner.height);
        }
        map.fitBounds(bounds, {
          paddingTopLeft: topLeft,
          paddingBottomRight: bottomRight,
          ...(opts?.maxZoom != null ? { maxZoom: opts.maxZoom } : null),
        });
        map.off('movestart moveend', onMove);
        zoomingToFitRef.current = !settled;
      },
      panToVisible(point, opts) {
        const map = mapRef.current;
        if (!map) return;
        if (shell.waitForZoom(() => shell.panToVisible(point, opts))) return;
        programmaticUntilRef.current = Date.now() + PROGRAMMATIC_MS;
        const z = map.getZoom();
        const offset = shell.visibleCenterPoint(map).subtract(map.getSize().divideBy(2));
        map.panTo(map.unproject(map.project([point.lat, point.lng], z).subtract(offset), z), opts);
      },
      visibleCenterPoint(map) {
        // Every inset counts: the floating panel covers the LEFT edge on
        // desktop, the bottom sheet the BOTTOM edge on a phone and the search
        // its TOP one. Ignoring the sheet made every « center of what the user sees » land half a sheet
        // too low — the circle glide absorbed that gap on the first small pan
        // and the whole search zone drifted under the sheet.
        const size = map.getSize();
        return L.point(
          (size.x + leftInsetRef.current) / 2,
          (size.y + topInsetRef.current - bottomInsetRef.current) / 2,
        );
      },
    };
  }
  const shell = shellRef.current;

  // ── Create the map once (StrictMode-safe: only if no map yet) ──────────────
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      // The map's own ceiling, not the basemap's: Leaflet otherwise takes it
      // from the tile layers, and the vector basemap is no tile layer — it
      // may also be absent for a while (loading, or waiting for the map to
      // have a view). Without one, a fit on a single point (a destination
      // alone) zooms to Infinity and every layer chokes on it. 19 is as deep
      // as the fallback's raster tiles go, and the vector map overzooms there.
      maxZoom: 19,
      zoomControl: false,
      attributionControl: true,
      // Leaflet's stepped arrows/± give way to the smooth loop installed below
      keyboard: false,
      // The ResizeObserver below owns resizing. Leaflet's own window-resize
      // tracker would invalidateSize from its own rAF, BEFORE the observer
      // fires — a center-keeping pan outside the programmatic window the
      // observer opens, which the zone map's glide handler would read as a
      // user pan (see the observer for what that did to a shared link).
      trackResize: false,
    });
    // The pyramid prefetcher warms tiles around the VISIBLE center — the
    // shell knows where the floating panel / bottom sheet leave it, and the
    // insets are read live through the refs so the closure never goes stale.
    addBasemap(map, () => map.containerPointToLatLng(shell.visibleCenterPoint(map)));
    mapRef.current = map;

    // ── The takeover rule, one copy for both maps ─────────────────────────
    // Leaflet's zoomstart fires for programmatic fits too, so it only counts
    // outside the programmatic window. Everything else below can only ever
    // come from the user — the DOM events by nature, and dragstart because
    // Leaflet only fires it from a real pointer drag (programmatic pans fire
    // movestart, never dragstart) — so they mark the takeover directly AND
    // end the programmatic window: a drag begun right after a fit (the load /
    // geolocation moment) used to be swallowed by the window, leaving the
    // map moved but the app convinced it still owned the view — the next
    // auto-fit (the sheet resizing on a results change) yanked the pan back.
    const markInteract = () => {
      if (Date.now() > programmaticUntilRef.current) userInteractedRef.current = true;
    };
    const el = map.getContainer();
    const domInteract = () => {
      userInteractedRef.current = true;
      programmaticUntilRef.current = 0;
      waitingFitRef.current = null;
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) domInteract(); // pinch, not a tap
    };
    el.addEventListener('wheel', domInteract, { passive: true });
    el.addEventListener('dblclick', domInteract);
    el.addEventListener('touchstart', onTouchStart, { passive: true });

    // Arrows and +/- move the map on their own animation-frame loop (see
    // mapKeyboard): it drives the same move/moveend path as a drag, so
    // whatever follows the finger follows the keyboard too.
    const stopKeyboard = installSmoothKeyboard(map, {
      onGestureStart: () => {
        domInteract();
        optionsRef.current.onKeyboardGesture?.();
      },
    });

    // Leaflet makes each pin a focusable button, but only the mouse presses it
    const onPinKey = (e: KeyboardEvent) => {
      if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
      if (!(e.target instanceof HTMLElement) || !e.target.matches('.leaflet-marker-icon[role="button"]')) return;
      e.preventDefault();
      e.target.click();
    };
    el.addEventListener('keydown', onPinKey);

    const stopPinHover = installPinHover(map, () => leftInsetRef.current);

    // invalidateSize on every container resize; re-frame the caller's bounds
    // while the user hasn't taken over (Leaflet alone would keep the CENTER,
    // not the framing). A caller without refitBounds keeps center-keeping.
    const ro = new ResizeObserver(() => {
      // The center-keeping pan inside invalidateSize fires move/moveend like
      // any other, so it needs the programmatic window fitBounds opens: a map
      // opened on a shared link counts as user-owned from the first frame, and
      // without the window the zone map's glide handler read the resize pan
      // (the mobile URL bar collapsing right after load) as a user pan and
      // committed the visible-center offset into searchPos — the link's `ll`
      // walked north by half a sheet on every reload. Only an actual size
      // change opens it: the observe() callback at mount must not delay the
      // takeover rule for nothing.
      const el = map.getContainer();
      if (!map.getSize().equals(L.point(el.clientWidth, el.clientHeight))) {
        programmaticUntilRef.current = Date.now() + PROGRAMMATIC_MS;
      }
      map.invalidateSize();
      const box = optionsRef.current.refitBounds?.() ?? null;
      if (box && !userInteractedRef.current) {
        shell.fitBounds(box, lastFitRef.current);
      }
    });
    ro.observe(containerRef.current);

    const cleanup = optionsRef.current.setup(map, shell);

    // AFTER setup: the caller's initial setView fires a zoomstart of its own
    // (Leaflet's first _resetView), and hearing it here would mark the mount
    // itself as a user takeover — killing every auto-fit for good.
    map.on('dragstart', domInteract);
    map.on('zoomstart', markInteract);
    map.on('zoomend', () => {
      zoomingToFitRef.current = false;
      const fit = waitingFitRef.current;
      waitingFitRef.current = null;
      fit?.();
    });

    return () => {
      cleanup?.();
      ro.disconnect();
      stopKeyboard();
      stopPinHover();
      el.removeEventListener('keydown', onPinKey);
      el.removeEventListener('wheel', domInteract);
      el.removeEventListener('dblclick', domInteract);
      el.removeEventListener('touchstart', onTouchStart);
      // Leaflet ends a zoom from a timer that remove() leaves running, and that
      // timer reads the panes unless the zoom is already over
      (map as unknown as { _animatingZoom: boolean })._animatingZoom = false;
      map.remove();
      mapRef.current = null;
      // refs survive StrictMode remounts — the next mount starts untouched
      userInteractedRef.current = false;
      programmaticUntilRef.current = 0;
      zoomingToFitRef.current = false;
      waitingFitRef.current = null;
      lastFitRef.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return shell;
}
