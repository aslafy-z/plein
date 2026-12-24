// Map of the route stage, at every step of the flow: before a route exists it
// frames the search area and drops a pin on the departure and the arrival as
// they are picked (fitting the two once both are set); when the route lands it
// draws the corridor — polyline, endpoints, price pins for every corridor stop
// (recommended one highlighted) and the autonomy limit.
//
// The map always fills its stage. The only thing an arrangement may change is
// how much of it is covered: `leftInset` for the desktop panel, `bottomInset`
// for the phone sheet — insets move the framing, never the rendering.
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { BUTTON_RADIUS, C, TYPE, glassBlur, pillGlass } from '../theme';
import { m } from '../paraglide/messages.js';
import { fmtPrice } from '../lib/format';
import { cumulativeKm, radiusBounds, type GeoPoint } from '../lib/geo';
import { useIsDesktop } from '../lib/layout';
import { useLeafletMap, type FitOptions } from '../lib/leafletMap';
import { pinLabel } from '../lib/labels';
import { setMarkerLabel } from '../lib/markerLabel';
import { isOldPrice } from '../lib/priceAge';
import { pricePinDotHtml, pricePinHtml } from '../lib/pricePin';
import { userViewState, useUserDot } from '../lib/mapUser';
import LocateIcon from './LocateIcon';
import MapColumn, { MapColumnButton, MapColumnZoom } from './MapColumn';
import {
  useApp,
  selectRouteAnalysis,
  effectivePrice,
  routeDeparturePoint,
  routeStationTier,
  tripName,
} from '../state/store';

/** Vertex at a given km along the polyline (vertex precision is plenty here) */
function pointAtKm(polyline: GeoPoint[], cum: number[], km: number): GeoPoint | null {
  if (!polyline.length || km <= 0) return null;
  for (let i = 0; i < cum.length; i++) {
    if (cum[i] >= km) return polyline[i];
  }
  return null;
}

/**
 * Last view of the route map, kept across remounts. A phone shows a stop's
 * fiche full screen, which unmounts the whole route screen; without this,
 * coming back rebuilt the map on the corridor auto-fit and threw away the
 * user's pan/zoom. Only restored while the trip is the same one
 * (`routeState.key`) — a new computation deserves its own framing.
 */
let savedRouteView: {
  center: L.LatLng;
  zoom: number;
  userInteracted: boolean;
  routeKey: string | null;
} | null = null;

/** An end of the trip is a 16 px mark: its centre stays this far from a button */
const END_ROOM = 16;
/** The phone's button, its margins and the room of an end */
const PHONE_BUTTON = { width: 14 + 44 + END_ROOM, height: 26 + 44 + END_ROOM };

/** Around the departure, as much as a country takes */
const COUNTRY_KM = 500;

/** Departure (accent circle) / arrival (ink square) marker markup */
function endpointHtml(kind: 'from' | 'to'): string {
  const bg = kind === 'from' ? C.accent : C.ink;
  const border = kind === 'from' ? C.accentDeep : C.surface;
  const radius = kind === 'from' ? '50%' : '4px';
  return (
    `<div data-trip-end="${kind}" style="width:16px;height:16px;border-radius:${radius};background:${bg};` +
    `border:3px solid ${border};box-sizing:border-box"></div>`
  );
}

export default function RouteMap({
  bottomInset = 0,
  leftInset = 0,
  topInset = 0,
}: {
  /** Height of the sheet covering the map's bottom edge (phone) */
  bottomInset?: number;
  /** Width of the floating timeline covering the map's left edge (desktop) */
  leftInset?: number;
  /** Height of the endpoint fields floating over the map's top edge */
  topInset?: number;
}) {
  const app = useApp();
  const desktop = useIsDesktop();
  const analysis = selectRouteAnalysis(app);
  const route = app.routeState.route;
  // Stable pin signature: the draw effect must rerun when the PLAN changes,
  // not when unrelated store state produces a fresh analysis object.
  const planKey = [
    analysis.plan?.status ?? '',
    ...analysis.planStops.map((p) => p.station.id),
    '|',
    ...analysis.alternatives.map((s) => s.id),
    '|',
    ...analysis.otherCandidates.map((s) => s.id),
  ].join(',');

  const layerRef = useRef<L.LayerGroup | null>(null);
  const fittedRouteRef = useRef<unknown>(null);
  /** Endpoints the pre-route framing last ran on — a pick is told apart from
      a plain re-render by their identity, like a route by `fittedRouteRef` */
  const framedEndsRef = useRef<{
    from: GeoPoint | null;
    to: GeoPoint | null;
    fromIsCurrentPosition: boolean;
  } | null>(null);
  /** Bumped when the map lands — the recenter control reads the live view */
  const [, setViewTick] = useState(0);
  /** Bounds currently framed (corridor / endpoints / search area) — the shell
      re-frames them when the stage is resized, until the user takes over */
  const frameBoundsRef = useRef<L.LatLngBounds | null>(null);

  // Unmount-time closures read the latest state through this ref
  const appRef = useRef(app);
  appRef.current = app;

  const shell = useLeafletMap({
    bottomInset,
    leftInset,
    topInset,
    setup: (map, sh) => {
      const saved =
        savedRouteView && savedRouteView.routeKey === app.routeState.key ? savedRouteView : null;
      if (saved) {
        // Back from a full-screen fiche: the user's view returns exactly as
        // they left it, and the standing route must not re-fit over it.
        map.setView(saved.center, saved.zoom, { animate: false });
        sh.userInteractedRef.current = saved.userInteracted;
        fittedRouteRef.current = app.routeState.route;
      } else {
        // The fit effects below frame the real subject right after mount
        map.setView([app.searchPos.lat, app.searchPos.lng], 11);
      }
      layerRef.current = L.layerGroup().addTo(map);
      // The recenter control reports the LIVE view, so a landed pan/zoom has
      // to re-render it (the listener dies with the map, like the layers)
      map.on('moveend zoomend', () => setViewTick((t) => t + 1));
      return () => {
        savedRouteView = {
          center: map.getCenter(),
          zoom: map.getZoom(),
          userInteracted: sh.userInteractedRef.current,
          routeKey: appRef.current.routeState.key,
        };
        layerRef.current = null;
        // refs survive StrictMode remounts — drop what belonged to the dead map
        frameBoundsRef.current = null;
        fittedRouteRef.current = null;
      };
    },
    refitBounds: () => frameBoundsRef.current,
  });
  const { mapRef, containerRef, userInteractedRef } = shell;
  const columnRef = useRef<HTMLDivElement>(null);

  /** Frame the trip, its two ends clear of the buttons in the corner */
  const fitTrip = (box: L.LatLngBounds, ends: GeoPoint[], opts: FitOptions & { pad: number }) => {
    const stage = containerRef.current?.getBoundingClientRect();
    const column = columnRef.current?.getBoundingClientRect();
    if (stage && column) {
      const padRight = Math.max(opts.pad, stage.right - column.left + END_ROOM);
      shell.fitBounds(box, { ...opts, padRight });
    } else {
      shell.fitBounds(box, { ...opts, corner: { points: ends, ...PHONE_BUTTON } });
    }
  };

  // ── « You are here » — the same dot the zone map draws (lib/userDot) ───────
  // Its own marker straight on the map, NOT in `layer`: both draw effects
  // clear that group whole. A trip departing from the user puts the departure
  // marker right on it, and the halo reads as its surround.
  useUserDot(mapRef, app);

  // ── Before the route: departure/arrival pins over the search-area framing ──
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || route) return;

    layer.clearLayers();
    // The departure defaults to the user, so it exists only where they do:
    // without a fix `userPos` is the fallback area, and a departure pin on it
    // would mark a trip starting from a place the user has never been located
    // in — the same claim the dot above refuses to make.
    // …and a « My position » departure is the fix of the moment, not the point
    // the previous trip left in `fromPoint`.
    const from = routeDeparturePoint(app) ?? (app.hasKnownPos ? app.userPos : null);
    const to = app.toPoint;
    if (from) {
      L.marker([from.lat, from.lng], {
        icon: L.divIcon({ className: '', html: endpointHtml('from'), iconSize: [16, 16], iconAnchor: [8, 8] }),
        interactive: false,
        keyboard: false,
      }).addTo(layer);
    }
    if (to) {
      L.marker([to.lat, to.lng], {
        icon: L.divIcon({ className: '', html: endpointHtml('to'), iconSize: [16, 16], iconAnchor: [8, 8] }),
        interactive: false,
        keyboard: false,
      }).addTo(layer);
    }

    // A window with no destination yet: the country the trip starts in, where
    // the destination most likely is.
    const countryView = desktop && from && !to;
    // Both ends set → frame the trip to come; one end alone (a destination
    // picked with no departure yet) → frame that end; neither → keep the
    // search-area framing the map tab uses, so the stage reads as one map
    // across tabs.
    const ends = [from, to].filter((p): p is GeoPoint => p != null);
    const box = countryView && from
      ? (() => {
          const b = radiusBounds(from, COUNTRY_KM);
          return L.latLngBounds([b.south, b.west], [b.north, b.east]);
        })()
      : ends.length
      ? L.latLngBounds(ends.map((p) => [p.lat, p.lng] as [number, number]))
      : (() => {
          const b = radiusBounds(app.searchPos, app.radius);
          return L.latLngBounds([b.south, b.west], [b.north, b.east]);
        })();
    frameBoundsRef.current = box;
    // A newly picked endpoint deserves its framing, like a newly computed
    // route — but a plain re-render must not fight the user's pan. The
    // takeover is released HERE, before the decision below: released from an
    // effect of its own, after this one, it only served the NEXT change, and
    // a departure picked over a panned map stayed off-screen. The first run
    // only records the ends — a view restored at mount keeps its takeover.
    const framed = framedEndsRef.current;
    if (
      framed &&
      (framed.from !== app.fromPoint ||
        framed.to !== app.toPoint ||
        framed.fromIsCurrentPosition !== app.fromIsCurrentPosition)
    ) {
      userInteractedRef.current = false;
    }
    framedEndsRef.current = {
      from: app.fromPoint,
      to: app.toPoint,
      fromIsCurrentPosition: app.fromIsCurrentPosition,
    };
    if (!userInteractedRef.current) {
      fitTrip(box, ends, ends.length > 1 ? { pad: 60 } : { pad: 40, maxZoom: 15 });
    }
    // The insets are deps like they are on the zone map's auto-fit: the
    // desktop panel only reports its width AFTER the first render, so a fit
    // run without it centered the framing on the whole stage — half of it
    // under the panel — and nothing re-ran to correct it (the container never
    // resizes, so the shell's re-fit doesn't fire either).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    route, app.fromPoint, app.fromIsCurrentPosition, app.toPoint, app.userPos, app.hasKnownPos,
    app.searchPos, app.radius, bottomInset, leftInset, desktop,
  ]);

  // ── The computed route: corridor, stops, autonomy limit ────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || !route) return;

    layer.clearLayers();

    const line = route.polyline.map((p) => [p.lat, p.lng]) as L.LatLngExpression[];
    // Color from the .route-line rule in styles.css — Leaflet writes color
    // options as SVG attributes, where a var() can't resolve
    L.polyline(line, { className: 'route-line', weight: 4, opacity: 0.85 }).addTo(layer);

    // Departure / arrival
    const start = route.polyline[0];
    const end = route.polyline[route.polyline.length - 1];
    L.marker([start.lat, start.lng], {
      icon: L.divIcon({ className: '', html: endpointHtml('from'), iconSize: [16, 16], iconAnchor: [8, 8] }),
      interactive: false,
      keyboard: false,
    }).addTo(layer);
    L.marker([end.lat, end.lng], {
      icon: L.divIcon({ className: '', html: endpointHtml('to'), iconSize: [16, 16], iconAnchor: [8, 8] }),
      interactive: false,
      keyboard: false,
    }).addTo(layer);

    // Autonomy limit
    if (analysis.showLimit) {
      const cum = cumulativeKm(route.polyline);
      const limit = pointAtKm(route.polyline, cum, analysis.limitKm);
      if (limit) {
        const html =
          `<div style="width:14px;height:14px;border-radius:50%;background:${C.warn};` +
          `border:3px solid ${C.bg};box-sizing:border-box;` +
          `box-shadow:0 0 0 3px ${C.warnBorder30}"></div>`;
        L.marker([limit.lat, limit.lng], {
          icon: L.divIcon({ className: '', html, iconSize: [14, 14], iconAnchor: [7, 7] }),
          interactive: false,
          keyboard: false,
        }).addTo(layer);
      }
    }

    // Plan stops + alternatives as price pins — the same markup the zone map
    // draws (lib/pricePin): the plan's own stops crowned, and the stop whose
    // fiche is being read wearing the selection halo, exactly like the map's
    // pins. The fiche releases the halo with the screen when it closes.
    const selectedId = app.screen === 'detail' ? app.detailId : null;
    const planIds = new Set(analysis.planStops.map((p) => p.station.id));
    const shown = [...analysis.planStops.map((p) => p.station), ...analysis.alternatives];
    for (const st of shown) {
      const price = effectivePrice(st, app.fuel)?.value;
      if (price == null) continue;
      const recommended = planIds.has(st.id);
      const focused = st.id === selectedId;
      const html = pricePinHtml(fmtPrice(price), {
        tier: routeStationTier(app, st),
        recommended,
        focused,
        favorite: app.isFavorite(st.id),
        old: isOldPrice(effectivePrice(st, app.fuel), app.fuel, app.hoursAt),
      });
      const marker = L.marker([st.lat, st.lng], {
        icon: L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] }),
        // The selected pin rises above the recommendation, which rises above
        // the rest — same order the zone map keeps
        zIndexOffset: focused ? 2000 : recommended ? 1000 : 0,
      });
      marker.on('click', () => app.openStation(st.id));
      setMarkerLabel(marker, pinLabel(tripName(analysis, st), fmtPrice(price), app.isFavorite(st.id)), {
        id: st.id,
        name: tripName(analysis, st),
        price: `${fmtPrice(price)} €`,
      });
      marker.addTo(layer);
    }

    // Every other station the plan could stop at, as a plain dot under the
    // bubbles — the zone map's idiom for a station without its label. The list
    // has four rows for the whole road; a pump it has no row for is still on
    // the map, one tap from its fiche and from « add as a stop ».
    for (const st of analysis.otherCandidates) {
      const price = effectivePrice(st, app.fuel)?.value;
      if (price == null) continue;
      const focused = st.id === selectedId;
      const html = focused
        ? pricePinHtml(fmtPrice(price), {
            tier: routeStationTier(app, st),
            focused,
            favorite: app.isFavorite(st.id),
            old: isOldPrice(effectivePrice(st, app.fuel), app.fuel, app.hoursAt),
          })
        : pricePinDotHtml(routeStationTier(app, st));
      const marker = L.marker([st.lat, st.lng], {
        icon: L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] }),
        zIndexOffset: focused ? 2000 : -400,
      });
      marker.on('click', () => app.openStation(st.id));
      setMarkerLabel(marker, pinLabel(tripName(analysis, st), fmtPrice(price), app.isFavorite(st.id)), {
        id: st.id,
        name: tripName(analysis, st),
        price: `${fmtPrice(price)} €`,
      });
      marker.addTo(layer);
    }

    // Fit once per computed route, not on every strategy/fuel switch
    const box = L.latLngBounds(line);
    frameBoundsRef.current = box;
    if (fittedRouteRef.current !== route) {
      fittedRouteRef.current = route;
      userInteractedRef.current = false; // a new route deserves its own framing
      fitTrip(box, [start, end], { pad: 26 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, app.routeState.stations, app.fuel, app.routeMode, planKey, analysis.limitKm, app.screen, app.detailId, app.favorites]);

  // The covers move after that fit: on a phone the collapsed sheet grows when
  // the corridor lands and its « Start the trip » CTA appears, so a route
  // framed on the geometry alone ended up half a CTA too low, its southern
  // end behind the sheet. The container does not resize (the sheet floats
  // over it), so the shell's re-fit never fires: re-frame the standing route
  // on the new insets here, unless the user has taken over the view. Like
  // the pre-route framing above, which has the insets as deps for the same
  // reason.
  const fittedInsetsRef = useRef({ bottomInset, leftInset, topInset });
  useEffect(() => {
    const prev = fittedInsetsRef.current;
    fittedInsetsRef.current = { bottomInset, leftInset, topInset };
    if (
      prev.bottomInset === bottomInset &&
      prev.leftInset === leftInset &&
      prev.topInset === topInset
    ) {
      return;
    }
    // The panel widening for a stop's page is about that stop: the effect
    // below brings it into view, at the zoom the reader is at
    if (prev.leftInset > 0 && leftInset > prev.leftInset && app.screen === 'detail') return;
    const box = frameBoundsRef.current;
    if (!route || fittedRouteRef.current !== route || !box || userInteractedRef.current) return;
    const line = route.polyline;
    fitTrip(box, [line[0], line[line.length - 1]], { pad: 26 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bottomInset, leftInset, topInset]);

  // A stop whose pin the panel covers, or off screen, comes into view with its
  // page. One in sight leaves the map alone: the corridor around it matters.
  const openId = app.screen === 'detail' ? app.detailId : null;
  useEffect(() => {
    const map = mapRef.current;
    const st = openId ? app.routeState.stations.find((s) => s.id === openId) : null;
    if (!map || !st || !leftInset) return;
    const at = map.latLngToContainerPoint([st.lat, st.lng]);
    const size = map.getSize();
    const inSight =
      at.x > leftInset + 40 && at.x < size.x - 40 && at.y > 60 && at.y < size.y - 20;
    if (!inSight) shell.panToVisible(st);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, leftInset]);

  // ── Recenter on the user — the zone map's control, on this map's terms ─────
  // The map tab's button resets the SEARCH AREA to the user; this map has no
  // search area, so here it is purely about the view: pan the user's dot back
  // to the VISIBLE center (the panel and the sheet cover part of the stage) and
  // re-ask for a fresh fix, the way the map tab's does. It never touches the
  // trip — the departure is the « from » field's business, and a locate control
  // that silently rewrote the itinerary would be a different button.
  const recenterOnUser = () => {
    app.requestGeolocation();
    const map = mapRef.current;
    // No fix yet → the button is only the ask. There is no dot to go back to,
    // and panning onto the fallback area would look like one was found.
    if (!map || !app.hasKnownPos) return;
    // A deliberate recenter is the user's framing from here on: without this
    // the next stage resize would re-fit the corridor over it
    userInteractedRef.current = true;
    shell.panToVisible(app.userPos);
  };

  // Lit while the user's dot is on screen, the center dot filled only once the
  // view actually sits on them — the two states the map tab's control wears,
  // told about this map's subject (the view) instead of about a search area.
  // Both are about a dot: without a fix there is none, and the control falls
  // back to plain ink rather than reporting on the fallback area.
  const userView =
    mapRef.current && app.hasKnownPos
      ? userViewState(mapRef.current, app.userPos, leftInset, bottomInset, topInset)
      : { onScreen: app.hasKnownPos, centered: false };

  // A fix can take seconds and nothing else on the map moves meanwhile — the
  // control that asked says so here exactly as it does on the map tab
  // (MapCanvas): the app's spinner in place of the crosshair, and aria-busy.
  const locating = app.geoLocating;

  // The map tab's loading pill, on this map's two waits: the route itself,
  // then the stations along it. Only for the trip the screen is showing —
  // the form (setup, or an endpoint edited over a result) has nothing in
  // flight to report. A recompute keeps the previous trip drawn, so the pill
  // is what says a new one is on its way. The sentences are already announced
  // stage by stage through RouteScreen's live region: the pill is visual only.
  const showingTrip = app.screen !== 'routeSetup' && app.routeReady;
  const loadingLabel = !showingTrip
    ? null
    : app.routeState.geometry === 'loading'
      ? m.map_route_loading_geometry()
      : app.routeState.corridor === 'loading'
        ? m.map_route_loading_stations()
        : null;

  const recenter = {
    onClick: recenterOnUser,
    'aria-label': locating ? m.map_locating() : m.map_recenter_aria(),
    title: locating ? m.map_locating() : m.map_my_position(),
    'aria-busy': locating,
    'data-testid': 'route-recenter',
  };
  const locateIcon = (
    <LocateIcon
      color={locating ? C.mut : userView.onScreen ? C.accent : C.ink}
      dot={userView.centered}
      size={19}
      spinning={locating}
    />
  );

  return (
    <div
      role="group"
      aria-label={m.map_route_aria()}
      style={{
        position: 'absolute',
        inset: 0,
        background: C.mapBg,
        // Leaflet's attribution control follows the sheet too (styles.css)
        ['--map-bottom-inset' as string]: `${bottomInset}px`,
      }}
    >
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />

      {/* Centered in the VISIBLE map, on the bottom edge it shares with the
          recenter control — kept clear of it on both sides so the centre
          holds. Same glass and type as the map tab's pill (MapCanvas). */}
      {loadingLabel && (
        <div
          aria-hidden
          data-testid="route-map-loading"
          style={{
            position: 'absolute',
            left: leftInset + 66,
            right: 66,
            bottom: 26 + bottomInset,
            transition: 'bottom var(--dur-shift) var(--ease-in-out)',
            minHeight: 44,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            pointerEvents: 'none',
          }}
        >
          <span
            style={{
              background: C.glassBgSoft,
              ...glassBlur(12),
              border: `1px solid ${C.glassBorder}`,
              color: C.body,
              fontSize: TYPE.text,
              fontWeight: 600,
              padding: '8px 16px',
              borderRadius: 18,
              boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 8px 24px ${C.shadow50}`,
              textAlign: 'center',
            }}
          >
            {loadingLabel}
          </span>
        </div>
      )}

      {/* The map tab's controls, less the share: the trip has its own */}
      {desktop ? (
        <MapColumn columnRef={columnRef}>
          <MapColumnZoom mapRef={mapRef} />
          <MapColumnButton label={recenter['aria-label']} {...recenter} active={userView.onScreen}>
            {locateIcon}
          </MapColumnButton>
        </MapColumn>
      ) : (
        <button
          className="press"
          {...recenter}
          style={{
            position: 'absolute',
            right: 14,
            bottom: 26 + bottomInset,
            // transform is listed because this inline transition replaces the
            // .press class's own — without it the compress would snap
            transition: 'bottom var(--dur-shift) var(--ease-in-out), transform .16s var(--ease-snap)',
            width: 44,
            height: 44,
            borderRadius: BUTTON_RADIUS,
            ...pillGlass,
            border: `1px solid ${userView.onScreen ? C.accentBorderStrong : C.glassBorder}`,
            boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 6px 18px ${C.shadow45}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          {locateIcon}
        </button>
      )}
    </div>
  );
}
