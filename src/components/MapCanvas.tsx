import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { BUTTON_RADIUS, C, TYPE, pillGlass } from '../theme';
import { m } from '../paraglide/messages.js';
import { fmtPrice } from '../lib/format';
import { haversineKm, radiusBounds, type GeoPoint } from '../lib/geo';
import { useIsDesktop } from '../lib/layout';
import { useLeafletMap, type LeafletShell } from '../lib/leafletMap';
import { pinLabel } from '../lib/labels';
import { setMarkerLabel } from '../lib/markerLabel';
import { placeLabels } from '../lib/pinLabels';
import { pricePinDotHtml, pricePinHtml, pricePinSize } from '../lib/pricePin';
import { isOldPrice } from '../lib/priceAge';
import { USER_DOT_CLASS, USER_DOT_SIZE, userDotHtml } from '../lib/userDot';
import { PLACE_PIN_ANCHOR, PLACE_PIN_BOX, PLACE_PIN_CLASS, placePinHtml } from '../lib/placePin';
import { zoneCircle } from '../lib/zoneCircle';
import { useDebugMode } from '../lib/debugMode';
import { fmtAgeMs } from '../lib/debugSnapshot';
import { readCachedTiles, tileMapZoom, type CachedTile, type TileStyle } from '../lib/tileCache';
import { tileToBounds } from '../lib/tilePyramid';
import { readAllCachedAreas } from '../data/stationsCache';
import { shareButton } from './ShareCard';
import ShareIcon from './ShareIcon';
import LocateIcon from './LocateIcon';
import MapColumn, { MapColumnButton, MapColumnLine, MapColumnZoom } from './MapColumn';
import {
  useApp,
  stationName,
  selectVisible,
  selectMapStations,
  selectRecommended,
  selectPriceStats,
  effectivePrice,
  priceCents,
  stationTier,
  selectTripOriginKnown,
  type AppStore,
} from '../state/store';

/** Most stations that wear their price at once: past it a map is unreadable */
const PIN_CAP = 15;
/** Pins are drawn this far around the view, as a share of its size on each side */
const PIN_MARGIN = 0.5;

/** Zoom the labels are placed for before the map has a view of its own */
const FIRST_PASS_ZOOM = 12;

/** Min pause between two live search-area updates while the circle drags */
const LIVE_SEARCH_MS = 250;
/** Live drifts smaller than this (km) don't change the results — skip them */
const LIVE_SEARCH_MIN_KM = 0.1;
/**
 * How fast the circle↔center gap left over when a pan begins is absorbed,
 * as a FRACTION OF THE PAN DISTANCE — the circle recenters at 35% of the
 * finger's speed, never faster. A per-frame decay here (the previous 0.8×
 * per move event) absorbed the whole gap in a fraction of a second whatever
 * the finger did: near a results boundary — one station on the circle's
 * edge — the sheet swap (card ⇄ empty) moved the gesture center, the circle
 * shot toward it faster than the pan, re-crossed the boundary, and the
 * whole thing self-accelerated.
 */
const OFFSET_ABSORB_RATE = 0.35;
/**
 * Extra per-frame decay of the gap, for a gesture that BEGINS with the
 * circle's center outside the viewport. Hopping through station pins (every
 * tap pans the map onto its station) can leave the zone a viewport or more
 * behind, and at 35% of the pan the way back would cost ~3× that distance
 * in dragging. The finger-speed cap protects an ON-screen circle from
 * outrunning the gesture near a results boundary; a circle that starts the
 * gesture off screen has no boundary to oscillate across, so its gap also
 * decays 15% per move frame — the circle sweeps back over roughly half a
 * second of panning whatever the distance, then settles under the cap.
 */
const OFFSET_FAR_DECAY = 0.15;

/**
 * Debug layer color — a literal, not a C token: Leaflet writes vector colors
 * as SVG/canvas values where a var() cannot resolve, and debug chrome keeps
 * one look in both themes. Violet on purpose: nothing else on the map wears
 * it, so cached ghosts can never pass for live data.
 */
const DEBUG_CACHE_COLOR = '#8b5cf6';

/** Tile-cache inspector colors, one per cached source — literals for the same
    reason as DEBUG_CACHE_COLOR, and none of them violet: tiles and areas
    stay tellable apart when both debug layers are on. */
const DEBUG_TILE_COLORS: Record<TileStyle, string> = {
  vector: '#22d3ee',
  fallback: '#10b981',
};
/** Zooms drawn around the current one — all 15 levels at once is unreadable;
    the overlay's per-zoom counts cover the rest numerically. */
const DEBUG_TILE_ZOOM_SPAN = 3;
/** Ceiling on drawn tile outlines, nearest zoom levels first. The whole cache
    is at most 600 entries, so this only ever bites zoomed in, where one
    heavily-panned level can fill the window on its own. */
const DEBUG_TILE_MAX_RINGS = 400;
/** Past the pyramid prefetcher's debounce (2 s) + idle slack, so a settled
    view's read sees its own freshly-warmed tiles. */
const DEBUG_TILE_READ_DELAY_MS = 3000;

/**
 * Leaflet sizes the SVG holding the vector layers to the viewport (+10%) and
 * only re-clips it on `moveend`. Ordinary paths don't care — they keep their
 * layer coordinates while the pane slides under the finger — but the search
 * circle glides with the screen center, so mid-drag it walks out of that
 * frozen box and gets sliced by its edges: a straight cut across the zone,
 * the circle seemingly unable to leave an invisible rectangle. Re-running the
 * renderer's own clip pass on every move frame keeps the box on the live
 * view. `_update()` is Leaflet's internal `moveend` handler (v1.9) — optional
 * call so a rename would only bring the old clipping back, never a crash.
 */
function reclipRenderer(map: L.Map, layer: L.Path) {
  const renderer = map.getRenderer(layer) as L.Renderer & { _update?: () => void };
  renderer._update?.();
}

/** The view a shared link opened on, while the user has not moved it */
type LinkView = { center: L.LatLng; zoom: number };

/**
 * View kept across unmounts. Opening a station detail (or another tab)
 * unmounts the whole map; without this, coming back rebuilt it on the
 * default zoom + auto-fit and threw away the user's pan/zoom. Only
 * restored while the search area is unchanged — searching elsewhere
 * meanwhile means the old view no longer shows the right zone.
 */
let savedView: {
  center: L.LatLng;
  zoom: number;
  userInteracted: boolean;
  link: LinkView | null;
  searchPos: GeoPoint;
} | null = null;

/**
 * Last read of the SW tile cache, kept across unmounts for the same reason
 * `savedView` is: switching tab destroys the map, and the tile grid's read is
 * held back by DEBUG_TILE_READ_DELAY_MS — so coming back to the map left the
 * grid missing for three seconds every single time, blinking out and back on
 * every tab round trip. The cache barely moves in that window, so the layer
 * repaints from this at once and the delayed read only refreshes it.
 */
let lastTileRead: CachedTile[] | null = null;

/**
 * Stations wearing a price bubble: the selected and the recommended ones, then
 * the favorites of the circle, dear or not, then the cheapest of the EFFECTIVE
 * zone — the search circle intersected with the current view — as long as
 * their labels cover nothing better. Stations outside the circle only get one
 * when the circle shows none in view. An old price wins nothing, a favorite's
 * apart: beside a dearer « cheapest » it would contradict the card.
 */
function pricedIds(app: AppStore, map: L.Map, bounds: L.LatLngBounds | null): Set<string> {
  const zoneIds = new Set(selectVisible(app).map((s) => s.id));
  const recoId = selectRecommended(app)?.id;
  const zoom = map.getZoom() ?? FIRST_PASS_ZOOM;
  const pins = selectMapStations(app).map((s) => {
    // Only the selected one may lack a price
    const price = effectivePrice(s, app.fuel);
    return {
      s,
      cents: price ? priceCents(price.value) : Infinity,
      label: fmtPrice(price?.value),
      old: isOldPrice(price, app.fuel, app.hoursAt),
      inView: bounds == null || bounds.contains([s.lat, s.lng]),
      favorite: app.isFavorite(s.id),
      // Selected first: nothing may cover it
      lead:
        s.id === app.focusStationId
          ? 3
          : s.id === recoId
            ? 2
            : price && zoneIds.has(s.id) && app.isFavorite(s.id)
              ? 1
              : 0,
    };
  });
  const inZone = pins.filter((p) => p.lead > 0 || (p.inView && zoneIds.has(p.s.id)));
  const shown = inZone.some((p) => p.inView) ? inZone : pins.filter((p) => p.lead > 0 || p.inView);
  const candidates = shown.filter((p) => p.lead > 0 || !p.old);
  candidates.sort(
    (a, b) =>
      b.lead - a.lead ||
      a.cents - b.cents ||
      a.s.distKm - b.s.distKm,
  );
  return placeLabels(
    candidates.map(({ s, label, lead, favorite }) => {
      const { x, y } = map.project([s.lat, s.lng], zoom);
      const size = pricePinSize(label, { recommended: s.id === recoId, focused: lead === 3, favorite });
      return { id: s.id, x, y, ...size, always: lead > 1, favorite: lead === 1 };
    }),
    PIN_CAP,
  );
}

/**
 * The map always keeps the FULL stage size — the bottom sheet overlays it.
 * Resizing Leaflet whenever the sheet grew or shrank moved the viewport
 * center (and therefore the search circle) under the user, and near a
 * results boundary the sheet⇄circle coupling even self-oscillated. Only
 * the controls riding the bottom edge slide up with `bottomInset`.
 * `leftInset` is the desktop mirror of it: the floating panel covers the
 * map's left edge, so auto-fits pad on that side instead of the bottom.
 * `topInset` is what the search, the chips and the notice cover on a phone.
 */
export default function MapCanvas({
  bottomInset = 0,
  leftInset = 0,
  topInset = 0,
}: {
  bottomInset?: number;
  leftInset?: number;
  topInset?: number;
}) {
  const app = useApp();
  const desktop = useIsDesktop();
  const debugMode = useDebugMode();
  // The pan-to-station math reads the panel inset at run time
  const leftInsetRef = useRef(leftInset);
  leftInsetRef.current = leftInset;

  const layerRef = useRef<L.LayerGroup | null>(null);
  /** true right after the saved view was restored — skip the mount-run pan-to-station */
  const restoredViewRef = useRef(false);
  /** Its zone follows the middle of the visible map as the insets get known */
  const linkViewRef = useRef<LinkView | null>(null);
  /** Skip the next auto-fit: the search area moved because the USER moved the map */
  const keepViewRef = useRef(false);
  const moveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // moveend closures read the latest app state through this ref
  const appRef = useRef(app);
  appRef.current = app;
  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;

  // Pins and chip re-rank against the view after a pan/zoom. Guarded on the
  // actual bounds so a programmatic re-fit to the same view can't loop.
  const [viewTick, setViewTick] = useState(0);
  const lastBoundsRef = useRef('');
  /** The area whose pins are in the page: the view and PIN_MARGIN around it */
  const pinAreaRef = useRef<L.LatLngBounds | null>(null);

  const circleRef = useRef<L.Circle | null>(null);
  /** Pixel gap between the drawn circle and the viewport center when a pan
      begins (auto-fit never centers on searchPos), absorbed over the pan */
  const circleOffsetRef = useRef({ x: 0, y: 0 });
  const userDotRef = useRef<L.Marker | null>(null);
  const originLineRef = useRef<L.Polyline | null>(null);
  const reticleRef = useRef<L.Marker | null>(null);
  const placePinRef = useRef<L.Marker | null>(null);
  /** Glue the center attachments (link line's zone end, center reticle) to
      the DRAWN circle: mid-gesture the glide handler owns the circle's
      position and the throttled searchPos trails it — anything aimed at
      searchPos would visibly lag the drag. Called wherever the circle's
      latlng is set outside its own effect. */
  const syncCircleAttachments = () => {
    const circle = circleRef.current;
    if (!circle) return;
    const c = circle.getLatLng();
    const line = originLineRef.current;
    if (line) {
      const pts = line.getLatLngs() as L.LatLng[];
      line.setLatLngs([pts[0], c]);
    }
    reticleRef.current?.setLatLng(c);
  };
  const markersRef = useRef(new Map<string, { marker: L.Marker; sig: string }>());
  /** Set by setup — the keyboard gesture start needs it through the shell */
  const measureCircleOffsetRef = useRef<(() => void) | null>(null);

  // ── The shared shell creates the map; setup below adds this map's own
  // layers, view restore and gesture handlers (StrictMode-safe in the shell)
  const setup = (map: L.Map, sh: LeafletShell) => {
    const saved =
      savedView &&
      savedView.searchPos.lat === app.searchPos.lat &&
      savedView.searchPos.lng === app.searchPos.lng
        ? savedView
        : null;
    if (saved) {
      // Back from the detail (or another tab): put the user's view back
      // exactly where they left it, auto-fit stays off if they had panned
      map.setView(saved.center, saved.zoom, { animate: false });
      sh.userInteractedRef.current = saved.userInteracted;
      restoredViewRef.current = true;
      linkViewRef.current = saved.link;
    } else if (savedView == null && app.mapZoom != null) {
      // First mount of the session with a zoom already known = the app was
      // opened on a shared link. Its framing is the point of the link, so
      // auto-fit must not re-frame the zone over it.
      map.setView([app.searchPos.lat, app.searchPos.lng], app.mapZoom, { animate: false });
      sh.userInteractedRef.current = true;
      linkViewRef.current = { center: map.getCenter(), zoom: map.getZoom() };
    } else {
      map.setView([app.searchPos.lat, app.searchPos.lng], 13);
    }

    layerRef.current = L.layerGroup().addTo(map);

    // The glide below keeps the circle on the viewport center, but when a
    // pan BEGINS the circle usually isn't there: the load auto-fit centers
    // the view on the zone bounds, not on searchPos (same after a
    // pan-to-station). Snapping it onto the center at the first move event
    // was a visible jump — measure the gap here and absorb it gradually.
    // The keyboard loop begins its gestures the same way (shell option).
    //
    // The center is CAPTURED per gesture, not read per frame: the visible
    // center depends on the sheet height, and the live search resizes the
    // sheet mid-pan whenever the zone crosses a results boundary (list ⇄
    // empty block). A per-frame read made the glide target — and the circle —
    // jump with every resize, and the circle↔results coupling could
    // oscillate. The next gesture re-measures both, and the offset decay
    // absorbs whatever the sheet did in between.
    let gestureMid: L.Point | null = null;
    /** The gesture began with the circle's center off screen (pin-hopping
        panned the map away from the zone) — see OFFSET_FAR_DECAY */
    let farGesture = false;
    /** Projected map center at the last glide frame — its per-frame delta is
        the pan distance the offset absorption is proportional to */
    let lastPanPt: L.Point | null = null;
    let lastPanZoom = 0;
    const measureCircleOffset = () => {
      if (!circleRef.current) return;
      const p = map.latLngToContainerPoint(circleRef.current.getLatLng());
      const mid = sh.visibleCenterPoint(map);
      gestureMid = mid;
      circleOffsetRef.current = { x: p.x - mid.x, y: p.y - mid.y };
      // Judged once per gesture: a gap that STARTS on screen keeps the pure
      // finger-speed absorption below, however large it is
      const size = map.getSize();
      farGesture = p.x < 0 || p.y < 0 || p.x > size.x || p.y > size.y;
      lastPanZoom = map.getZoom();
      lastPanPt = map.project(map.getCenter(), lastPanZoom);
    };
    measureCircleOffsetRef.current = measureCircleOffset;
    map.on('dragstart', measureCircleOffset);

    const el = map.getContainer();
    // The zoom the map has LANDED on, mirrored onto the container. Nothing in
    // the DOM says it otherwise: Leaflet keeps the outgoing level's tiles for
    // the length of a zoom animation, and when zooming out that stale level is
    // the higher of the two — reading the tiles reports a level the map is not
    // on. The attribute is dropped while an animation runs, so a reader waits
    // for the map to land instead of catching it mid-flight. `moveend` covers
    // the non-animated `setView`, which fires no zoom event at all.
    const publishZoom = () => el.setAttribute('data-zoom', String(map.getZoom()));
    map.on('zoomstart', () => el.removeAttribute('data-zoom'));
    map.on('moveend zoomend', publishZoom);
    publishZoom();

    map.on('moveend zoomend', () => {
      // The shareable URL carries the zoom — the center comes from searchPos,
      // which the pan handlers below keep in sync
      appRef.current.setMapZoom(map.getZoom());
      const key = map.getBounds().toBBoxString();
      if (key !== lastBoundsRef.current) {
        lastBoundsRef.current = key;
        setViewTick((t) => t + 1);
      }
    });

    // While the USER pans, the zone circle glides with the screen center —
    // no more jumpy circle waiting for the debounce. Never during a zoom
    // (pinch included): reprojecting the circle mid-animation fights the CSS
    // scale transform and draws it at the wrong size until release.
    let zooming = false;
    map.on('zoomstart', () => {
      zooming = true;
    });
    map.on('zoomend', () => {
      zooming = false;
      if (sh.userInteractedRef.current) {
        // Re-capture the gesture center too: a pinch can flow into a drag
        // without a dragstart, and the glide must aim at the point the
        // circle was just snapped onto
        const mid = sh.visibleCenterPoint(map);
        gestureMid = mid;
        farGesture = false;
        circleOffsetRef.current = { x: 0, y: 0 };
        circleRef.current?.setLatLng(map.containerPointToLatLng(mid));
        syncCircleAttachments();
      }
    });
    // Results follow the circle LIVE while the finger drags (throttled):
    // the bottom card, the list and the chips update during the pan, not
    // only once the map settles. In-zone moves cost nothing — the store
    // skips loading when the area already in memory covers the new zone.
    let lastLiveSearch = 0;
    /** Where the live tracking last put the zone */
    let livePos: GeoPoint | null = null;
    map.on('move', () => {
      // A drag longer than the margin gets its pins on the way
      if (!zooming && pinAreaRef.current && !pinAreaRef.current.contains(map.getBounds())) {
        pinAreaRef.current = map.getBounds().pad(PIN_MARGIN);
        setViewTick((t) => t + 1);
      }
      // Re-clip on EVERY pan frame, before any early return: even when the
      // circle stands still (programmatic pan, auto-fit) the frozen box
      // drifts with the map and drags its edges — and the cut they make in a
      // circle wider than the screen — into view. NEVER during a live zoom
      // (pinch, keyboard +/-), which also fires `move` per frame: `_update()`
      // re-stamps the reference center/zoom the renderer computes its CSS
      // scale against WITHOUT reprojecting the paths, so the circle freezes
      // at its pre-zoom size until release instead of scaling under the
      // gesture. The animated zooms (wheel, double-tap) are immune — Leaflet
      // guards `_update` on `_animatingZoom` — but a live gesture is not.
      if (circleRef.current && !zooming) reclipRenderer(map, circleRef.current);
      if (!sh.userInteractedRef.current || zooming) return;
      if (Date.now() < sh.programmaticUntilRef.current) return; // pan-to-station, fits…
      // Absorb the gap left at dragstart in proportion to the pan itself —
      // this frame's map movement in container px (never during a zoom: the
      // zooming guard above skips those frames, and a zoom change resets the
      // baseline below instead of measuring across projection scales).
      const z = map.getZoom();
      const panPt = map.project(map.getCenter(), z);
      const step = lastPanPt && lastPanZoom === z ? panPt.distanceTo(lastPanPt) : 0;
      lastPanPt = panPt;
      lastPanZoom = z;
      const off = circleOffsetRef.current;
      const len = Math.hypot(off.x, off.y);
      if (len > 0) {
        const rate = step * OFFSET_ABSORB_RATE + (farGesture ? len * OFFSET_FAR_DECAY : 0);
        const absorb = Math.min(len, rate);
        off.x -= (off.x / len) * absorb;
        off.y -= (off.y / len) * absorb;
        if (Math.hypot(off.x, off.y) < 0.5) {
          off.x = 0;
          off.y = 0;
        }
      }
      const mid = gestureMid ?? sh.visibleCenterPoint(map);
      const c = map.containerPointToLatLng(L.point(mid.x + off.x, mid.y + off.y));
      circleRef.current?.setLatLng(c);
      syncCircleAttachments();
      const now = Date.now();
      if (now - lastLiveSearch < LIVE_SEARCH_MS) return;
      const cur = appRef.current;
      // A fetch is already running for a previous live position — let it land.
      // Background revalidations count too: re-firing setSearchArea would bump
      // the generation counter and discard them, so a long drag over a cached
      // area would keep burning full fetches without ever committing one. The
      // moveend settle pass closes the residual drift once the drag ends.
      if (cur.stations.status === 'loading' || cur.stations.refreshing) return;
      if (haversineKm({ lat: c.lat, lng: c.lng }, cur.searchPos) < LIVE_SEARCH_MIN_KM) return;
      lastLiveSearch = now;
      keepViewRef.current = true; // live tracking must never re-trigger auto-fit
      livePos = { lat: c.lat, lng: c.lng };
      cur.setSearchArea(livePos);
    });

    // Moving the map away loads the stations of the new area automatically
    // (debounced; only for user-initiated moves, never programmatic fits)
    map.on('moveend', () => {
      if (!sh.userInteractedRef.current) return;
      if (Date.now() < sh.programmaticUntilRef.current) return;
      // Sync on the DRAWN circle — it may still carry a start-of-pan offset
      const c = circleRef.current?.getLatLng() ?? map.getCenter();
      const cur = appRef.current;
      const drift = haversineKm({ lat: c.lat, lng: c.lng }, cur.searchPos);
      // Live tracking leaves at most a throttle-tick of lag — this settle
      // pass closes it so the circle and the results match exactly
      if (drift <= 0.05) return;
      clearTimeout(moveTimer.current);
      const before = cur.searchPos;
      moveTimer.current = setTimeout(() => {
        // The zone went elsewhere during the wait (a tap on the place pin, a
        // search, « back to my position »): that choice stands
        const now = appRef.current.searchPos;
        if (now !== before && now !== livePos) return;
        keepViewRef.current = true; // don't yank the map back after reload
        appRef.current.setSearchArea({ lat: c.lat, lng: c.lng });
      }, 350);
    });

    // No refitBounds handed to the shell: the container only resizes with
    // the window/stage itself (never with the bottom sheet), and Leaflet's
    // default center-keeping is right there — the zone re-frames from its
    // own auto-fit effect below.

    return () => {
      clearTimeout(moveTimer.current);
      savedView = {
        center: map.getCenter(),
        zoom: map.getZoom(),
        userInteracted: sh.userInteractedRef.current,
        link: linkViewRef.current,
        searchPos: appRef.current.searchPos,
      };
      layerRef.current = null;
      // refs survive StrictMode remounts — drop everything tied to the dead map
      markersRef.current.clear();
      circleRef.current = null;
      circleOffsetRef.current = { x: 0, y: 0 };
      userDotRef.current = null;
      originLineRef.current = null;
      reticleRef.current = null;
      placePinRef.current = null;
    };
  };

  const shell = useLeafletMap({
    bottomInset,
    leftInset,
    topInset,
    setup,
    onKeyboardGesture: () => measureCircleOffsetRef.current?.(),
  });
  const { containerRef, mapRef, userInteractedRef, programmaticUntilRef } = shell;

  // ── Desktop: the arrows drive the map from wherever focus sits ─────────────
  // Clicking a row or a chip moves the focus there, and the map's keyboard
  // loop only hears keys while its container holds it — so a pan-by-arrows
  // died after every click. Route the arrows back: unless the user is typing
  // or a dialog is up, an arrow press re-focuses the map (the press itself
  // warms up, holding and the next presses pan). A control reached with the
  // keyboard keeps its focus: its reader is going through the list.
  useEffect(() => {
    if (!desktop) return;
    // Asked as the focus lands: a later key press can turn the answer round
    let byKeyboard = false;
    const onFocus = (e: FocusEvent) => {
      byKeyboard = e.target instanceof Element && e.target.matches(':focus-visible');
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.key.startsWith('Arrow')) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && el !== document.body) {
        if (byKeyboard) return;
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
        if (el.closest('[role="dialog"]')) return;
      }
      const mapEl = mapRef.current?.getContainer();
      if (mapEl && el !== mapEl) mapEl.focus({ preventScroll: true });
    };
    window.addEventListener('focusin', onFocus);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [desktop]);

  // ── Reset auto-fit when the frame of reference changes ──────────────────────
  const lastFrameRef = useRef({ searchPos: app.searchPos, radius: app.radius });
  useEffect(() => {
    const last = lastFrameRef.current;
    lastFrameRef.current = { searchPos: app.searchPos, radius: app.radius };
    // Mount run (nothing changed): a restored view must keep its
    // « user interacted » flag — only real frame changes re-arm the auto-fit
    if (last.searchPos === app.searchPos && last.radius === app.radius) return;
    if (keepViewRef.current) {
      keepViewRef.current = false;
      return;
    }
    userInteractedRef.current = false;
  }, [app.searchPos, app.radius]);

  // ── Search-zone circle + user dot (own layers, no flicker on data reloads) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!circleRef.current) {
      // zoneCircle, not L.circle: zoomed in, the radius is a six-figure pixel
      // count and the browser repaints that arc on every frame of every pan
      circleRef.current = zoneCircle([app.searchPos.lat, app.searchPos.lng], {
        radius: app.radius * 1000,
        // Colors come from the .zone-circle rule in styles.css — Leaflet
        // writes color options as SVG attributes, where a var() can't resolve
        className: 'zone-circle',
        weight: 1,
        opacity: 0.35,
        fillOpacity: 0.04,
        interactive: false,
      }).addTo(map);
    } else {
      // Mid-gesture the glide handler owns the position — snapping back to
      // the (throttled) searchPos would rubber-band the circle backwards
      if (!userInteractedRef.current) {
        circleOffsetRef.current = { x: 0, y: 0 };
        circleRef.current.setLatLng([app.searchPos.lat, app.searchPos.lng]);
        syncCircleAttachments();
      }
      circleRef.current.setRadius(app.radius * 1000);
    }
  }, [app.searchPos, app.radius]);

  // The circle's stroke carries the trip-origin state: solid when the trip
  // figures on screen start from the user, dashed when they don't (area out
  // of reach, or no position ever known) — the map-level echo of the hidden
  // distances and the greyed « Distance » chip. Runs after the effect above,
  // so the circle exists on the render that creates it.
  const tripOrigin = selectTripOriginKnown(app);
  useEffect(() => {
    circleRef.current?.setStyle({ dashArray: tripOrigin ? undefined : '5 9' });
  }, [tripOrigin, app.searchPos, app.radius]);

  // The user dot is drawn ONLY where geolocation actually put the user. Until
  // a fix lands — refused, unavailable, or still being acquired on a first
  // visit — the map opens on a default area and `userPos` is that fallback,
  // not a position: a dot there would claim the user stands in Toulouse.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!app.hasKnownPos) {
      userDotRef.current?.remove();
      userDotRef.current = null;
      return;
    }
    if (!userDotRef.current) {
      // One dot markup for both maps — lib/userDot
      userDotRef.current = L.marker([app.userPos.lat, app.userPos.lng], {
        icon: L.divIcon({
          // The class is the e2e's handle on « is the user drawn » — the dot
          // is a Leaflet layer, invisible to a role or a test id
          className: USER_DOT_CLASS,
          html: userDotHtml(),
          iconSize: [USER_DOT_SIZE, USER_DOT_SIZE],
          iconAnchor: [USER_DOT_SIZE / 2, USER_DOT_SIZE / 2],
        }),
        interactive: false,
        keyboard: false,
      }).addTo(map);
    } else {
      userDotRef.current.setLatLng([app.userPos.lat, app.userPos.lng]);
    }
  }, [app.userPos, app.hasKnownPos]);

  // ── User → zone link for a zone searched away WITHIN reach ──────────────────
  // A sparse, muted dashed segment from the user's position to the circle,
  // when the circle sits away from a KNOWN position that is still within
  // reach: both ends on screen, it reads « the zone hangs off you, there ».
  // Out of reach it is not drawn — only an off-screen stub would show, and
  // the dashed circle already carries that state; without a known position
  // there is no origin to link from at all. The zone end follows the DRAWN
  // circle (see syncCircleAttachments), so the line never trails a drag.
  // Deliberately styled nothing like the route polyline — this must never
  // read as an itinerary.
  const linkWanted = app.searchedAway && tripOrigin;
  // The recenter control stays lit while the view is still tied to the
  // user's position: on it, or away with the origin link drawn. Only the
  // center dot is reserved for « the view IS on the user ». Plain ink means
  // the tie is gone — zone out of reach, or no position ever known. A view
  // that merely sits on the default area is NOT on the user: without a fix
  // the control reads as an invitation to locate, never as a state reached.
  const locateActive = app.hasKnownPos && (!app.searchedAway || linkWanted);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!linkWanted) {
      originLineRef.current?.remove();
      originLineRef.current = null;
      return;
    }
    const zoneEnd =
      circleRef.current?.getLatLng() ?? L.latLng(app.searchPos.lat, app.searchPos.lng);
    const pts = [L.latLng(app.userPos.lat, app.userPos.lng), zoneEnd];
    if (!originLineRef.current) {
      originLineRef.current = L.polyline(pts, {
        // Color from the .origin-line rule in styles.css — Leaflet writes
        // color options as SVG attributes, where a var() can't resolve
        className: 'origin-line',
        weight: 1.5,
        opacity: 0.45,
        dashArray: '2 10',
        interactive: false,
      }).addTo(map);
    } else {
      originLineRef.current.setLatLngs(pts);
    }
  }, [linkWanted, app.userPos, app.searchPos]);

  // ── Center reticle — a fine fixed-size crosshair on the zone center ─────────
  // Marks what the circle is centered on without competing with the pins:
  // two hairlines, no fill, nothing a station pin or the user dot could be
  // confused with. Permanent — when the zone follows the user it sits under
  // the user dot and disappears into it. Glued to the DRAWN circle during
  // gestures via syncCircleAttachments, exactly like the link line.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pos =
      circleRef.current?.getLatLng() ?? L.latLng(app.searchPos.lat, app.searchPos.lng);
    if (!reticleRef.current) {
      const bar = (r: string) =>
        `<div style="position:absolute;${r};background:${C.accentGlow55};border-radius:1px"></div>`;
      const html =
        `<div style="position:relative;width:14px;height:14px">` +
        bar('left:6.25px;top:0;width:1.5px;height:14px') +
        bar('left:0;top:6.25px;width:14px;height:1.5px') +
        `</div>`;
      reticleRef.current = L.marker([pos.lat, pos.lng], {
        icon: L.divIcon({ className: '', html, iconSize: [14, 14], iconAnchor: [7, 7] }),
        interactive: false,
        keyboard: false,
      }).addTo(map);
    } else {
      reticleRef.current.setLatLng(pos);
    }
  }, [app.searchPos]);

  // ── Searched-place pin ──────────────────────────────────────────────────────
  // The search moves the zone onto a place, and the first pan moves it off
  // again: without a mark of its own the place was simply gone — the pill
  // back on its prompt, nothing on the map saying where it had been. The pin
  // stays put through pans and zooms, and a tap brings the zone (and the
  // pill's name) back onto it. Under every station marker: a station tap must
  // never be stolen by the pin's touch box.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    placePinRef.current?.remove();
    placePinRef.current = null;
    const pin = app.searchPin;
    if (!pin) return;
    const marker = L.marker([pin.point.lat, pin.point.lng], {
      icon: L.divIcon({
        // The e2e's handle on the pin, like the user dot's
        className: PLACE_PIN_CLASS,
        html: placePinHtml(),
        iconSize: [PLACE_PIN_BOX, PLACE_PIN_BOX],
        iconAnchor: PLACE_PIN_ANCHOR,
      }),
      zIndexOffset: -600,
    });
    marker.on('click', () =>
      appRef.current.setSearchArea(pin.point, pin.label, { pin: true }),
    );
    setMarkerLabel(marker, m.map_place_pin_label({ place: pin.label }));
    marker.addTo(map);
    placePinRef.current = marker;
  }, [app.searchPin, app.locale]);

  // ── Station pins: keyed diff so panning/refreshes never blink the markers ──
  // The map shows every loaded station passing the filters (the whole fetched
  // area), not just the radius circle. Only those in view or near it are in
  // the page: a long trip loads a thousand, and each one slows every pan.
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    const pins = selectMapStations(app);
    // The emphasized pin mirrors the sheet card: best effective price
    // (round-trip fuel counted), not always the lowest sticker price
    const reco = selectRecommended(app);
    // Pin & dot colors follow the price tiers of the whole loaded area —
    // the very stations drawn here — so the scale can't flip with the
    // circle. In-zone stations also get the zone floor: the circle's
    // cheapest stays green.
    const stats = selectPriceStats(app);
    const markers = markersRef.current;
    const loaded = new Set(pins.map((s) => s.id));
    const wanted = new Set<string>();

    // map.getBounds() is unusable before the first view is set — rank
    // without the view filter on that very first pass
    const view = lastBoundsRef.current ? map.getBounds() : null;
    const priced = pricedIds(app, map, view);
    const area = view?.pad(PIN_MARGIN) ?? null;
    pinAreaRef.current = area;

    for (const s of pins) {
      const best = reco?.id === s.id;
      const focused = app.focusStationId === s.id;
      if (area && !best && !focused && !area.contains([s.lat, s.lng])) continue;
      const dot = !priced.has(s.id);
      const price = effectivePrice(s, app.fuel)?.value;
      const tier = stationTier(app, s, stats);
      const deal = tier === 'deal';
      const old = isOldPrice(effectivePrice(s, app.fuel), app.fuel, app.hoursAt);
      // The name is part of the signature: it feeds the pin's accessible name
      const name = stationName(app, s);
      const favorite = app.isFavorite(s.id);
      const sig = `${price}|${tier}|${best}|${favorite}|${focused}|${dot}|${old}|${name}|${app.locale}`;
      wanted.add(s.id);
      const existing = markers.get(s.id);
      if (existing && existing.sig === sig) continue;

      // One pin markup for both maps — lib/pricePin
      const html = dot
        ? pricePinDotHtml(tier)
        : pricePinHtml(fmtPrice(price), {
            tier,
            recommended: best,
            focused,
            favorite,
            old,
          });
      const icon = L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] });
      // Deals float above their tier-mates (green dots above gray dots, green
      // bubbles above the rest) without ever crossing the dot/bubble divide
      const z = focused ? 2000 : best ? 1000 : dot ? (deal ? -200 : -400) : deal ? 500 : 0;
      // A pin is a focusable button: name it with the station, not the bare
      // price its bubble shows (and a dot shows nothing at all)
      const label = price == null ? name : pinLabel(name, fmtPrice(price), favorite);
      const station = { id: s.id, name, price: price == null ? undefined : `${fmtPrice(price)} €` };

      if (existing) {
        existing.marker.setIcon(icon);
        existing.marker.setZIndexOffset(z);
        setMarkerLabel(existing.marker, label, station);
        existing.sig = sig;
      } else {
        const marker = L.marker([s.lat, s.lng], { zIndexOffset: z, icon });
        // Tapping a pin selects the station in the bottom-sheet card
        // (the full detail opens from there) — Google-Maps-like flow.
        // With a fiche already open (desktop shows it with the list), the
        // tap swaps the fiche to that station instead: the reader is in
        // detail mode, a pin that only re-pointed a hidden card read as dead.
        // Settings hide the card too.
        marker.on('click', () => {
          const cur = appRef.current;
          if (desktopRef.current && cur.screen !== 'map') cur.openStation(s.id);
          else cur.setFocusStation(s.id);
        });
        setMarkerLabel(marker, label, station);
        marker.addTo(layer);
        markers.set(s.id, { marker, sig });
      }
    }

    for (const [id, entry] of markers) {
      // A pin holding the keyboard focus stays: removing it would lose the place
      if (!wanted.has(id) && !(loaded.has(id) && entry.marker.getElement() === document.activeElement)) {
        entry.marker.remove();
        markers.delete(id);
      }
    }

    // roadReach/consumption/tank feed selectRecommended (effective price over the
    // road distance): the matrix lands a few hundred ms AFTER the stations, so
    // without them the emphasized pin kept the crow-flies pick while the sheet
    // card — a plain render — already showed the road-aware one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.stations.data, app.fuel, app.radius, app.brandSel, app.serviceTags, app.userPos, app.searchPos, app.focusStationId, app.roadReach, app.consumption, app.tank, app.favorites, app.locale, viewTick]);

  // ── Debug mode: EVERY cached area drawn as it sits in the store ───────────
  // The whole point is honesty about the cache: each stored area shows its
  // dashed violet outline and its stations as ghost dots — loaded zone or
  // not — so « the data is there in cache » is visible on the map instead of
  // deduced. Explicitly cache data (violet, dashed, labelled), never
  // mistakable for live pins.
  //
  // Two rules keep this from taking the browser down under heavy panning
  // (every fetch that commits re-runs the effect):
  // – ONE canvas renderer for all the dots, created once and removed on
  //   teardown. Renderers are layers Leaflet keeps ON THE MAP once a path
  //   used them — a renderer per pass piled up full-viewport canvases that
  //   all resized and repainted on every map move until the GPU gave out.
  // – Updates are incremental, diffed per area on `key|fetchedAt` like the
  //   station markers: a new fetch draws ITS area and drops replaced ones;
  //   the thousands of dots of the untouched areas stay exactly where they
  //   are instead of being torn down and rebuilt each time.
  const debugLayerRef = useRef<L.LayerGroup | null>(null);
  const debugCanvasRef = useRef<L.Renderer | null>(null);
  const debugAreasRef = useRef(new Map<string, L.LayerGroup>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!debugMode) {
      debugLayerRef.current?.remove();
      debugLayerRef.current = null;
      debugCanvasRef.current?.remove();
      debugCanvasRef.current = null;
      debugAreasRef.current.clear();
      return;
    }
    let live = true;
    void readAllCachedAreas().then((areas) => {
      if (!live || !mapRef.current) return;
      const root =
        debugLayerRef.current ?? (debugLayerRef.current = L.layerGroup().addTo(map));
      const canvas =
        debugCanvasRef.current ?? (debugCanvasRef.current = L.canvas({ padding: 0.3 }));
      const held = debugAreasRef.current;
      const wanted = new Map(areas.map((a) => [`${a.key}|${a.fetchedAt}`, a]));
      for (const [sig, sub] of held) {
        if (!wanted.has(sig)) {
          root.removeLayer(sub);
          held.delete(sig);
        }
      }
      for (const [sig, area] of wanted) {
        if (held.has(sig)) continue;
        const sub = L.layerGroup();
        // zoneCircle for the same reason the search zone uses it: a fetch
        // radius is metres too, so zoomed in each outline is a six-figure
        // pixel arc — and here there is one per cached area, all of them
        // repainted on every pan frame
        zoneCircle([area.center.lat, area.center.lng], {
          radius: area.fetchRadiusKm * 1000,
          color: DEBUG_CACHE_COLOR,
          weight: 1.5,
          dashArray: '6 8',
          fill: false,
          opacity: 0.7,
          interactive: true,
        })
          // Debug chrome is English-only data — see CLAUDE.md, Language
          .bindTooltip(
            `cache · ${area.source} · ${area.stations.length} stations · fetched ${fmtAgeMs(
              Date.now() - area.fetchedAt,
            )} ago`,
            { sticky: true },
          )
          .addTo(sub);
        for (const s of area.stations) {
          L.circleMarker([s.lat, s.lng], {
            renderer: canvas,
            radius: 3,
            color: DEBUG_CACHE_COLOR,
            weight: 1,
            opacity: 0.55,
            fillColor: DEBUG_CACHE_COLOR,
            fillOpacity: 0.05,
            interactive: false,
          }).addTo(sub);
        }
        sub.addTo(root);
        held.set(sig, sub);
      }
    });
    return () => {
      live = false;
    };
  }, [debugMode, app.stations.fetchedAt]);

  // ── Debug mode: the SW tile cache drawn as tile footprints ────────────────
  // Same honesty as the cached-areas layer, for the basemap: every entry of
  // the service worker's tile cache near the current zoom draws its
  // geographic footprint — cyan for the OpenFreeMap vector tiles, green for
  // the OSM fallback — off-screen tiles included. A tile
  // is filed under the map zoom it paints at (tileMapZoom: a 512 px vector
  // tile at z paints at Leaflet's z + 1). Other zooms render at their
  // true size, so the offline pyramid (lib/tiles.ts) shows up as it is:
  // nested squares around wherever the map settled.
  //
  // ONE PATH PER BUCKET, not per tile. A Leaflet Path is reprojected and
  // redrawn on every frame of every pan and pinch, and zoomed in the ±span
  // window catches most of a 600-entry cache — hundreds of paths (on top of
  // the areas layer's dots) is what made zoomed-in panning crawl. Tiles that
  // share a color and a fade are one multi-ring polygon instead: at most
  // 2 styles × the span, whatever the tile count.
  //
  // A bucket holds ONE zoom level, so its rings are the disjoint cells of a
  // grid — never nested — and canvas's nonzero winding fills each of them.
  // (Nesting only happens ACROSS levels, which are already separate paths.)
  // The tint is what carries at arm's length: hairlines alone read as almost
  // nothing on a phone against a dark map.
  const debugTilesLayerRef = useRef<L.LayerGroup | null>(null);
  const debugTilesCanvasRef = useRef<L.Renderer | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!debugMode) {
      debugTilesLayerRef.current?.remove();
      debugTilesLayerRef.current = null;
      debugTilesCanvasRef.current?.remove();
      debugTilesCanvasRef.current = null;
      return;
    }
    // Drawing is separate from reading: the same pass paints the last known
    // cache right away (on mount, and on every view change — the buckets are
    // keyed on the distance to the CURRENT zoom, so the fades were stale for
    // the whole delay too) and paints again when the fresh read lands.
    const draw = (tiles: CachedTile[]) => {
      const zoom = Math.round(map.getZoom());
      const root =
        debugTilesLayerRef.current ?? (debugTilesLayerRef.current = L.layerGroup().addTo(map));
      const canvas =
        debugTilesCanvasRef.current ?? (debugTilesCanvasRef.current = L.canvas({ padding: 0.3 }));

      // Nearest levels win the ring budget: a level deeper holds 4× the
      // tiles, so an unbounded set is dominated by whichever zoom was
      // panned the most. The overlay's per-zoom counts stay the full truth.
      const dist = (t: CachedTile) => Math.abs(tileMapZoom(t) - zoom);
      const near = tiles
        .filter((t) => dist(t) <= DEBUG_TILE_ZOOM_SPAN)
        .sort((a, b) => dist(a) - dist(b))
        .slice(0, DEBUG_TILE_MAX_RINGS);

      const buckets = new Map<string, L.LatLngExpression[][]>();
      for (const t of near) {
        const b = tileToBounds(t);
        const key = `${t.style}|${dist(t)}`;
        const rings = buckets.get(key) ?? [];
        rings.push([
          [b.south, b.west],
          [b.south, b.east],
          [b.north, b.east],
          [b.north, b.west],
        ]);
        buckets.set(key, rings);
      }

      // Rebuilt whole rather than diffed: the buckets are keyed on the
      // distance to the CURRENT zoom, so a zoom change restyles every one of
      // them anyway, and there are only ever a handful of layers to make.
      root.clearLayers();
      for (const [key, rings] of buckets) {
        const [style, dist] = key.split('|') as [TileStyle, string];
        L.polygon(rings, {
          renderer: canvas,
          color: DEBUG_TILE_COLORS[style],
          weight: 1,
          // The current zoom's tiles read strongest; each level away fades
          opacity: 0.75 - 0.18 * Number(dist),
          fillColor: DEBUG_TILE_COLORS[style],
          fillOpacity: 0.05,
          interactive: false,
        }).addTo(root);
      }
    };

    let live = true;
    // On the next frame, not in the effect body: a map can be torn down right
    // after it is built (StrictMode's throwaway first mount, a tab flicked
    // through), and paths handed to a renderer that dies in the same tick
    // leave Leaflet redrawing a canvas whose context is already gone. A frame
    // is invisible to the eye and lets the cleanup cancel the paint instead.
    const frame = requestAnimationFrame(() => {
      if (live && lastTileRead) draw(lastTileRead);
    });
    const timer = window.setTimeout(() => {
      void readCachedTiles().then((tiles) => {
        lastTileRead = tiles;
        if (!live || !mapRef.current) return;
        draw(tiles);
      });
    }, DEBUG_TILE_READ_DELAY_MS);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [debugMode, viewTick]);

  // The layers above die with the map — only the refs must not survive it
  // (StrictMode remounts would reuse layers tied to the dead map otherwise)
  useEffect(
    () => () => {
      debugLayerRef.current = null;
      debugCanvasRef.current = null;
      debugAreasRef.current.clear();
      debugTilesLayerRef.current = null;
      debugTilesCanvasRef.current = null;
    },
    [],
  );

  // ── Auto-fit on the SEARCH CIRCLE itself until the user takes over — and
  // never while a station is selected (don't yank the view). Framing the
  // circle rather than the stations inside it makes the zoom answer « how far
  // am I looking? »: searching a place now lands on the radius the user asked
  // for, where fitting the stations zoomed straight past it whenever they
  // clustered near the center, and an empty zone fell back to a fixed level
  // whatever the radius said.
  // Own effect WITHOUT the view tick: re-fitting after every pan/zoom would
  // fight the user's gesture (and revert it whenever it lands inside the
  // post-fit programmatic window). The circle depends on nothing but the
  // search area, so the station data landing (or the filters moving) no
  // longer re-frames anything either.
  const fittedLeftRef = useRef(0);
  useEffect(() => {
    if (!mapRef.current) return;
    // The panel widening for a station page is about that station, which the
    // pan below brings into view: fitting the circle in what is left would
    // zoom out first
    const widened = fittedLeftRef.current > 0 && leftInset > fittedLeftRef.current;
    fittedLeftRef.current = leftInset;
    if (widened && appRef.current.screen === 'detail') return;
    const link = linkViewRef.current;
    if (link && userInteractedRef.current && !app.focusStationId) {
      const map = mapRef.current;
      const moved =
        map.getZoom() !== link.zoom ||
        map.project(map.getCenter()).distanceTo(map.project(link.center)) > 2;
      if (moved) linkViewRef.current = null;
      else {
        shell.panToVisible(app.searchPos, { animate: false });
        linkViewRef.current = { center: map.getCenter(), zoom: map.getZoom() };
      }
      return;
    }
    if (userInteractedRef.current || app.focusStationId) return;
    const box = radiusBounds(app.searchPos, app.radius);
    // The search overlays the map's top, the sheet its bottom, the desktop
    // panel its left edge — the shell's fit pads past them so the zone lands in the VISIBLE part
    shell.fitBounds(L.latLngBounds([box.south, box.west], [box.north, box.east]), {
      pad: 40,
      // Little is left between the search and the sheet of a short phone, and
      // 40 px off each side of it would cost a zoom level
      padY: topInset ? 10 : 40,
      maxZoom: 15,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.searchPos, app.radius, app.focusStationId, bottomInset, leftInset, topInset]);

  // ── Selecting a station (pin tap or sheet-list tap) pans the map onto it ──
  useEffect(() => {
    // Mount run after a restore: the saved view already frames what the user
    // was looking at when the detail opened — don't recenter on the station
    const wasRestore = restoredViewRef.current;
    restoredViewRef.current = false;
    if (!app.focusStationId || wasRestore) return;
    const s = selectMapStations(app).find((x) => x.id === app.focusStationId);
    if (!s) return;
    const pan = () => {
      const map = mapRef.current;
      if (!map) return;
      programmaticUntilRef.current = Date.now() + 1200; // no auto-search, no circle glide
      // Land the station on the VISIBLE center — panTo would center it on the
      // stage, half a panel to the left of where the user is looking
      const z = map.getZoom();
      const pt = map.project([s.lat, s.lng], z).subtract(L.point(leftInsetRef.current / 2, 0));
      map.panTo(map.unproject(pt, z));
    };
    // A tap can land during the opening zoom
    if (!shell.waitForZoom(pan)) pan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.focusStationId]);

  // Everything riding the map's bottom edge slides up with the sheet.
  // transform rides along for the buttons wearing .press — their inline
  // transition replaces the class's own; a no-op for the inert pills.
  const bottomEdge = {
    bottom: 26 + bottomInset,
    transition: 'bottom var(--dur-shift) var(--ease-in-out), transform .16s var(--ease-snap)',
  };

  // Asking for a fix can take seconds (cold GPS, permission prompt still up)
  // and nothing else on the map moves meanwhile — so the control that asked
  // says so, instead of leaving a tap that looks dead. The crosshair does the
  // saying itself: it turns in place and goes dim, then settles upright and
  // takes its color back when the fix lands. Swapping in a spinner glyph
  // instead made the control change shape and wobble on an off-center
  // baseline. Both arrangements share the picto; the store only reports a
  // wait long enough to be seen, so a cached fix never makes this flash.
  const locating = app.geoLocating;
  const locateGlyph = (
    <LocateIcon
      color={locating ? C.mut : locateActive ? C.accent : C.ink}
      dot={locateActive && !app.searchedAway}
      size={19}
      spinning={locating}
    />
  );
  const locateAria = locating ? m.map_locating() : m.map_recenter_aria();
  const locateTitle = locating ? m.map_locating() : m.map_my_position();

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: C.mapBg,
        // Leaflet's attribution control follows the sheet too (styles.css)
        ['--map-bottom-inset' as string]: `${bottomInset}px`,
      }}
    >
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />

      {/* Loading indicator while the moved area fetches its stations. The
          status region stays mounted and only the pill comes and goes: a
          screen reader announces text arriving in a region it already knows */}
      <div
        role="status"
        style={{
          position: 'absolute',
          left: leftInset,
          right: 0,
          ...bottomEdge,
          display: 'flex',
          justifyContent: 'center',
          zIndex: 1000,
          pointerEvents: 'none',
        }}
      >
        {app.stations.status === 'loading' && (
          <span
            style={{
              ...pillGlass,
              color: C.body,
              fontSize: TYPE.text,
              fontWeight: 600,
              padding: '8px 16px',
              borderRadius: 18,
              boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 8px 24px ${C.shadow50}`,
            }}
          >
            {m.map_loading_stations()}
          </span>
        )}
      </div>

      {/* Desktop: one glass column for everything a mouse needs on the map.
          Zoom first — a finger pinches and a keyboard has +/− (see
          lib/mapKeyboard), but a mouse has neither: a wheel over the map is
          the only way in without these, and a trackpad user who scrolls to
          pan gets a zoom instead. Same interaction as a wheel notch, so the
          view is the user's from here on and auto-fit stands down. Then the
          share and recenter controls, which the phone keeps as their own
          circles riding the sheet. */}
      {desktop ? (
        <MapColumn>
          <MapColumnZoom mapRef={mapRef} />
          <MapColumnButton
            label={m.map_share_view()}
            onClick={() => app.shareMapView()}
            {...shareButton('map')}
          >
            <ShareIcon color={C.ink} size={18} />
          </MapColumnButton>
          <MapColumnLine />
          {/* Green while the view is tied to the user's position (on it, or
              away with the origin link drawn — see locateActive); the filled
              dot alone says « the view IS on the user ». Otherwise the same
              tappable ink as the zoom and share buttons above. */}
          <MapColumnButton
            label={locateAria}
            title={locateTitle}
            active={locateActive}
            onClick={() => app.resetSearchToUser()}
            aria-busy={locating}
            data-locate-active={locateActive}
          >
            {locateGlyph}
          </MapColumnButton>
        </MapColumn>
      ) : (
        <>
          {/* Share the view — same picto and same share path as a station
              fiche. The URL already carries the view, but an installed PWA
              has no address bar to copy it from. Rides the map's control
              column so it stays clear of the sheet whatever its height. */}
          <button
            className="press"
            onClick={() => app.shareMapView()}
            aria-label={m.map_share_view()}
            title={m.map_share_view()}
            style={{
              position: 'absolute',
              right: 14,
              ...bottomEdge,
              bottom: bottomEdge.bottom + 52,
              width: 44,
              height: 44,
              borderRadius: BUTTON_RADIUS,
              ...pillGlass,
              boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 6px 18px ${C.shadow45}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
            }}
          >
            <ShareIcon color={C.ink} size={18} />
          </button>

          {/* Recenter on the user. Green while the view is tied to the
              user's position (on it, or away with the origin link drawn —
              see locateActive), the filled dot only when the view IS on the
              user; plain tappable ink (the share button's look) once the
              tie is gone. */}
          <button
            className="press"
            onClick={() => app.resetSearchToUser()}
            aria-label={locateAria}
            aria-busy={locating}
            data-locate-active={locateActive}
            title={locateTitle}
            style={{
              position: 'absolute',
              right: 14,
              ...bottomEdge,
              width: 44,
              height: 44,
              borderRadius: BUTTON_RADIUS,
              ...pillGlass,
              border: `1px solid ${locateActive ? C.accentBorderStrong : C.glassBorder}`,
              boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 6px 18px ${C.shadow45}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
            }}
          >
            {locateGlyph}
          </button>
        </>
      )}
    </div>
  );
}
