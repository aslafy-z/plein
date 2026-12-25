import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import L from 'leaflet';
import {
  BUTTON_RADIUS,
  C,
  CHIP_RADIUS,
  TYPE,
  ctaStyle,
  display,
  kicker,
  mono,
  priceInk,
  secondButton,
  stickyBarStyle,
} from '../theme';
import {
  ALL_FUELS,
  type ExtraProductId,
  type FuelId,
  type Station,
} from '../data/types';
import {
  useApp,
  stationName,
  tripName,
  selectRouteAnalysis,
  selectTripStopAction,
  selectVisibleForFuel,
  effectiveFuel,
  expectedFuels,
  effectivePrice,
  priceGap,
  selectTripOriginKnown,
  stationTrip,
  loadedStationTier,
  routeStationTier,
  type AppStore,
  type PriceTier,
  type TripStopAction,
} from '../state/store';
import { routeBusy } from '../state/routePipeline';
import { priceReportUrl, stationCountry } from '../data/stationIds';
import { fmtPrice, distLabel, agoLabel, durationLabel, pastDayLabel } from '../lib/format';
import { fuelLabel, openStatusLabel, outageNote, priceMoveLabel, serviceList } from '../lib/labels';
import { dormantSince, fuelOutage } from '../lib/outages';
import { SHEET_WIDTH, useIsDesktop } from '../lib/layout';
import { byKeyboard, returnFocus } from '../lib/focus';
import { forgetListPlace } from '../lib/listPlace';
import { pinInitialsHtml } from '../lib/text';
import PriceNote from '../components/PriceNote';
import { m } from '../paraglide/messages.js';
import { isOldPrice } from '../lib/priceAge';
import { favoriteMove } from '../lib/favoriteRows';
import { stationOpenStatus } from '../lib/hours';
import { brandIconSrc } from '../lib/brandIcons';
import { addBasemap } from '../lib/tiles';
import Star from '../components/Star';
import OldPriceAge from '../components/OldPriceAge';
import { shareButton } from '../components/ShareCard';
import ShareIcon from '../components/ShareIcon';
import BackIcon from '../components/BackIcon';
import CrossIcon from '../components/CrossIcon';
import { showToast } from '../lib/toast';
import ActionPill, { ActionPills, actionPillInk } from '../components/ActionPill';
import PinIcon from '../components/PinIcon';
import ExternalIcon from '../components/ExternalIcon';

/** Static mini-map centred on the station (replaces the prototype's photo slot) */
function StationMiniMap({ station, tier }: { station: Station; tier: PriceTier }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      zoomControl: false,
      attributionControl: true,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      touchZoom: false,
    });
    map.setView([station.lat, station.lng], 15);
    addBasemap(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station.id]);

  // The pin takes the level of the price, as on the big map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const frame = { deal: C.accent, mid: C.surface3, high: C.warn }[tier];
    const ink = { deal: C.onAccent, mid: C.body, high: C.warn }[tier];
    // The brand's logo on a white tile identifies the station far better
    // than its initials; brands we have no logo for keep the initials bubble.
    const iconSrc = brandIconSrc(station.brand ?? station.name);
    const bubble = iconSrc
      ? `<div class="pin-bubble" style="background:#fff;border:1px solid ${frame};` +
        `width:34px;height:34px;display:flex;align-items:center;justify-content:center">` +
        // background-image rather than <img>: a missing file leaves the white
        // tile instead of a broken-image glyph.
        `<div style="width:23px;height:23px;background:url('${iconSrc}') center/contain no-repeat"></div>` +
        `</div>`
      : `<div class="pin-bubble" style="background:${tier === 'deal' ? C.accent : C.surface3};color:${ink};` +
        `font:${mono(700, TYPE.text)};padding:5px 9px;border:1px solid ${frame}">` +
        `${pinInitialsHtml(station.init)}</div>`;
    const html =
      `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center">` +
      bubble +
      `<div class="pin-tip" style="border-top:6px solid ${frame}"></div></div>`;
    const marker = L.marker([station.lat, station.lng], {
      icon: L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] }),
      interactive: false,
      keyboard: false,
    }).addTo(map);
    return () => {
      marker.remove();
    };
  }, [station.id, station.lat, station.lng, station.brand, station.name, station.init, tier]);

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={m.detail_map_aria()}
      style={{ position: 'absolute', inset: 0, background: C.mapBg }}
    />
  );
}

/** Cold load of /station/:id — the fiche has nothing to draw yet */
function StationDetailPending({ desktop }: { desktop: boolean }) {
  return (
    <div
      style={{
        // Same frame as the fiche it is standing in for, so nothing jumps
        // when the station lands
        ...(desktop
          ? { flex: 1, minHeight: 0 }
          : { position: 'absolute', inset: 0, background: C.bg, zIndex: 1200 }),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: C.mut,
        fontSize: TYPE.text,
      }}
    >
      {m.detail_loading()}
    </div>
  );
}

/** The sides of the page on a phone: 20 px, more when the screen is wider than
    a sheet */
const sheetColumn: CSSProperties = {
  paddingLeft: `calc(50% - ${SHEET_WIDTH} / 2 + 20px)`,
  paddingRight: `calc(50% - ${SHEET_WIDTH} / 2 + 20px)`,
};

/** The station of the page, and which of its two contexts it is read in */
export function selectDetailStation(
  app: Pick<AppStore, 'stations' | 'routeState' | 'detailId' | 'detailLookup' | 'prevScreen'>,
) {
  // A pin of an area painted earlier (`others`) opens its fiche too
  const nearby =
    app.stations.data.find((x) => x.id === app.detailId) ??
    app.stations.others?.find((x) => x.id === app.detailId);
  const routeSt = app.routeState.stations.find((x) => x.id === app.detailId);
  // Opened from the route ribbon (or only known along the route) → all
  // comparisons are route-relative, not home-radius-relative.
  const isRoute = routeSt != null && (app.prevScreen === 'route' || !nearby);
  const lookup = app.detailLookup;
  const station = isRoute
    ? routeSt
    : (nearby ?? routeSt ?? (lookup?.status === 'found' ? lookup.station : undefined));
  return { station, nearby, routeSt, isRoute };
}

/** Its name, the one of the row it was opened from */
export function detailName(app: AppStore): string | null {
  const { station, isRoute } = selectDetailStation(app);
  if (!station) return null;
  return isRoute ? tripName(selectRouteAnalysis(app), station) : stationName(app, station);
}

/** What opens a station on the screen: its row before the card on top, which
    names this station only until the list has its best choice back. The rows
    of a folded sheet cannot take the focus. */
function openerOf(id: string | null): Element | null {
  if (!id) return null;
  const openers = [...document.querySelectorAll(`[data-opens-station="${CSS.escape(id)}"]`)].filter(
    (el) => !el.closest('[inert]'),
  );
  return openers.find((el) => el.hasAttribute('data-station-id')) ?? openers[0] ?? null;
}

const STOP_ACTION_LABEL: Record<TripStopAction, () => string> = {
  add: m.ribbon_add_stop,
  keep: m.ribbon_keep_stop,
  remove: m.ribbon_remove_stop,
  kept: m.ribbon_kept_stop,
};

/** A button of the foot of the page */
interface FootButton {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  style?: CSSProperties;
  ariaLabel?: string;
}

function keepLook(action: 'keep' | 'kept', station: string): Partial<FootButton> {
  return action === 'kept'
    ? {
        icon: <PinIcon color={C.accent} filled />,
        style: {
          background: C.accentSoft,
          color: C.accent,
          boxShadow: `inset 0 0 0 1px ${C.accentBorder}`,
        },
        ariaLabel: m.ribbon_kept_stop_aria({ station }),
      }
    : {
        icon: <PinIcon color={C.body} filled={false} />,
        ariaLabel: m.ribbon_keep_stop_aria({ station }),
      };
}

export default function StationDetail() {
  const app = useApp();
  const desktop = useIsDesktop();

  const { station: s, nearby, routeSt, isRoute } = selectDetailStation(app);
  const lookup = app.detailLookup;

  // A deep link (/station/:id) boots with `stations.data` still empty: the
  // station is only really unknown once the sources it could come from have
  // settled, otherwise the guard below would back out of every cold load.
  const settling =
    app.stations.status === 'idle' ||
    app.stations.status === 'loading' ||
    routeBusy(app.routeState);
  const pending = settling || lookup == null || lookup.status === 'pending';

  // Last station this page has shown: it leaving memory (the map moved on)
  // closes the page, where one never seen is asked for by id first.
  const shownId = useRef<string | null>(null);
  useEffect(() => {
    if (s) {
      shownId.current = s.id;
      return;
    }
    if (settling || !app.detailId) return;
    if (shownId.current === app.detailId) app.back();
    else if (!lookup) app.lookupStation(app.detailId);
    else if (lookup.status !== 'pending') {
      if (lookup.status === 'missing') showToast(m.toast_station_not_found());
      if (lookup.status === 'failed') showToast(m.toast_station_failed());
      app.back();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, settling, lookup, app.detailId]);

  // Desktop: the fiche floats over the LIVE map (MapScreen keeps it mounted
  // behind) — select the station there so the map pans onto it and its pin
  // wears the halo, the same link a list row makes. Only when the station
  // belongs to the loaded area: a route stop far from the zone must not
  // teleport the map. The selection is the fiche's own: closing it hands the
  // map back as it was, with the default card heading, not a leftover
  // « Selected station ».
  const nearbyId = nearby?.id;
  const appRef = useRef(app);
  appRef.current = app;
  // « Show on the map » hands the selection over to the map screen — the
  // one exit where clearing it would undo the very thing the user asked for
  const keepFocusRef = useRef(false);
  useEffect(() => {
    if (!desktop || !nearbyId) return;
    appRef.current.setFocusStation(nearbyId);
    return () => {
      if (keepFocusRef.current) return;
      appRef.current.setFocusStation(null);
    };
  }, [desktop, nearbyId]);

  // The phone's page replaces the screen: reading starts at its name. In a
  // window the list stays beside it: only the keyboard, which would have to
  // go through the rest of the list, is taken to the page.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shownStation = s?.id;
  useEffect(() => {
    if (shownStation && (!desktop || byKeyboard())) titleRef.current?.focus({ preventScroll: true });
  }, [desktop, shownStation]);
  // Closed, the focus goes to what opens this station on the screen under it
  const detailId = useRef(app.detailId);
  if (app.detailId) detailId.current = app.detailId;
  useEffect(
    () => () => {
      // Once that screen is drawn
      requestAnimationFrame(() => {
        returnFocus(openerOf(detailId.current));
      });
    },
    [],
  );

  if (!s) return pending ? <StationDetailPending desktop={desktop} /> : null;

  // Same trip origin as the zone the fiche was opened from
  const { distKm, driveMin, estimated } = stationTrip(app, s);
  // Same figure the timeline card shows: the minutes on the plan's own legs
  // (routed when the matrix answered), the load-time estimate as fallback
  const routeDetourMin = isRoute
    ? (selectRouteAnalysis(app).detourMinById[routeSt!.id] ?? routeSt!.detourMin)
    : 0;
  // No trip origin (area out of reach, or no position ever known): no
  // distance at all rather than one that starts nowhere — same rule as the
  // zone card and rows. The address above already places the station.
  const tripOrigin = !isRoute && selectTripOriginKnown(app);
  const place = isRoute
    ? m.detail_place_chip_route({
        km: Math.round(routeSt!.kmAlong),
        detour:
          routeDetourMin === 0
            ? m.ribbon_no_detour()
            : m.ribbon_detour({ minutes: routeDetourMin }),
      })
    : tripOrigin
      ? distLabel(distKm, estimated)
      : null;

  // Any priced or out-of-stock fuel, and those worth saying the station lacks
  const shownFuels = ALL_FUELS.filter(
    (f) => s.prices[f] != null || fuelOutage(s, f) != null || expectedFuels(s).includes(f),
  );
  // Out of everything for a week: say it once above the rows
  const dormant = dormantSince(s);

  // The fuel the page leads with: Unleaded 95 stands in for E10 in Spain and
  // Andorra, the same substitution as the map
  const leadFuel = effectiveFuel(s, app.fuel) ?? app.fuel;
  const leadPrice = effectivePrice(s, app.fuel);
  const leadOutage = fuelOutage(s, app.fuel);
  const leadOld = isOldPrice(leadPrice, app.fuel, app.hoursAt);
  const leadTier = isRoute ? routeStationTier(app, routeSt!) : loadedStationTier(app, s.id);
  const leadMove = app.isFavorite(s.id) && !leadOutage ? favoriteMove(app, s) : null;
  const leadAgo = leadPrice?.updatedAt ? agoLabel(leadPrice.updatedAt) : null;

  // Comparison set per fuel: stations along the route, or the stations
  // passing the current filters around the user — the SAME set the list
  // and map derive their numbers from. A station outside the loaded area has
  // none: those around the map say nothing of the prices where it stands.
  const compared = isRoute || app.stations.data.some((x) => x.id === s.id);
  const gapFor = (f: FuelId) => {
    if (!compared) return null;
    const set = isRoute ? app.routeState.stations : selectVisibleForFuel(app, f);
    return priceGap(s, f, set, app.hoursAt);
  };
  const leadGap = gapFor(app.fuel);

  const activeSource = isRoute ? app.sourceId : app.stations.activeSource;
  // The auto source mixes countries — attribute per station (ids are prefixed)
  const stationSource = activeSource === 'auto' ? (stationCountry(s.id) ?? 'fr') : activeSource;
  // The « auto » source mixes countries, so the credit names the flux that
  // actually served THIS station — never a domain hard-coded per screen.
  const sourceName =
    stationSource === 'fr'
      ? 'prix-carburants.gouv.fr'
      : stationSource === 'es'
        ? 'geoportalgasolineras.es'
        : stationSource === 'ad'
          ? m.detail_source_ad()
          : stationSource === 'pt'
            ? 'precoscombustiveis.dgeg.gov.pt'
            : stationSource === 'lu'
              ? 'STATEC (lustat.statec.lu)'
              : null;
  const reportUrl = priceReportUrl(s.id);
  const footerText = sourceName
    ? m.detail_source({ source: sourceName })
    : m.detail_source_demo();

  const addressLine = [s.address, [s.postalCode, s.city].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(' · ');
  // The name nearly always holds the brand; only what it leaves out is said
  const brandMissing = s.brand != null && !s.name.toLowerCase().includes(s.brand.toLowerCase());
  const chip = brandMissing ? s.brand : s.brand == null && s.highway ? m.detail_highway() : null;
  const status = stationOpenStatus(s, new Date(app.hoursAt));

  // Read from the trip on screen, the page can change its stops too
  const stopAction =
    isRoute && app.prevScreen === 'route' ? selectTripStopAction(app, s.id) : null;
  const goThere: FootButton = {
    label:
      tripOrigin && driveMin != null
        ? m.sheet_go_there({ duration: durationLabel(driveMin, estimated) })
        : m.sheet_go_there_no_eta(),
    onClick: () => app.openInMaps(s),
  };
  const changeStop: FootButton | null = stopAction && {
    label: STOP_ACTION_LABEL[stopAction](),
    // Same pin, tone and name as on the card of the stop
    ...((stopAction === 'keep' || stopAction === 'kept') && keepLook(stopAction, tripName(selectRouteAnalysis(app), s))),
    onClick: () => {
      app.togglePlannedStop(s.id);
      app.back();
    },
  };
  const footButtons = !changeStop
    ? [goThere]
    : stopAction === 'add'
      ? [changeStop, goThere]
      : [goThere, changeStop];

  const onViewOnMap = () => {
    keepFocusRef.current = true;
    forgetListPlace();
    app.setSearchArea({ lat: s.lat, lng: s.lng }, s.name);
    // …with THIS station selected on the map (highlighted pin + card)
    app.setFocusStation(s.id);
    app.go('map');
  };
  const onToggleFavorite = () =>
    app.toggleFavorite({
      id: s.id,
      name: s.name,
      init: s.init,
      city: s.city,
      address: s.address,
      lat: s.lat,
      lng: s.lng,
    });
  const favoriteAria = app.isFavorite(s.id)
    ? m.detail_remove_favorite_aria()
    : m.detail_add_favorite_aria();


  // The fiche itself — the same document in both arrangements. It fills the
  // screen on a phone, opening on a mini-map that gives the address a place.
  // In a window it stands beside or under the zone list, over the LIVE map that is
  // already showing the station — a second map there would say nothing, so
  // its actions move to a compact header row instead.
  const body = (
    <>
      {desktop ? (
        // With the list in sight, the fiche is dismissed like a panel: a
        // cross, not a « back ». No « view on map » either: the live map at
        // the right is already showing the station.
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '16px 16px 0',
            flexShrink: 0,
          }}
        >
          <span style={{ flex: 1 }} />
          <ActionPills>
            <ActionPill
              {...shareButton('station')}
              tone="neutral"
              onClick={() => app.shareStation(s)}
              aria-label={m.detail_share_aria()}
              icon={<ShareIcon color={actionPillInk('neutral')} size={15} />}
            />
            {/* Pin to Favorites */}
            <ActionPill
              tone="neutral"
              onClick={onToggleFavorite}
              aria-label={favoriteAria}
              icon={
                <Star
                  filled={app.isFavorite(s.id)}
                  color={app.isFavorite(s.id) ? C.accent : actionPillInk('neutral')}
                  size={16}
                />
              }
            />
            <ActionPill
              tone="neutral"
              onClick={() => app.back()}
              aria-label={m.detail_close_aria()}
              icon={<CrossIcon color={actionPillInk('neutral')} />}
            />
          </ActionPills>
        </div>
      ) : (
        <div
          style={{
            position: 'relative',
            height: 'calc(160px + env(safe-area-inset-top, 0px))',
            flexShrink: 0,
            background: C.mapBg,
          }}
        >
          <StationMiniMap station={s} tier={leadTier} />
          <button
            onClick={onViewOnMap}
            className="reach"
            style={{
              position: 'absolute',
              right: 12,
              bottom: 26,
              zIndex: 1000,
              background: C.overlay,
              color: C.accent,
              fontSize: TYPE.fact,
              fontWeight: 700,
              padding: '7px 12px',
              borderRadius: CHIP_RADIUS,
              border: `1px solid ${C.accentBorder}`,
            }}
          >
            {m.detail_view_on_map()}
          </button>
          <button
            onClick={() => app.back()}
            className="reach"
            aria-label={m.detail_back_aria()}
            title={m.detail_back_aria()}
            style={{
              position: 'absolute',
              left: 14,
              top: 'calc(14px + env(safe-area-inset-top, 0px))',
              width: 40,
              height: 40,
              borderRadius: BUTTON_RADIUS,
              background: C.overlay,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
            }}
          >
            <BackIcon color={C.ink} />
          </button>
          {/* Share the fiche — native sheet where it exists, clipboard elsewhere */}
          <button
            onClick={() => app.shareStation(s)}
            className="reach"
            aria-label={m.detail_share_aria()}
            style={{
              position: 'absolute',
              right: 62,
              top: 'calc(14px + env(safe-area-inset-top, 0px))',
              width: 40,
              height: 40,
              borderRadius: BUTTON_RADIUS,
              background: C.overlay,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
            }}
          >
            <ShareIcon color={C.ink} size={18} />
          </button>
          {/* Pin to Favorites */}
          <button
            onClick={onToggleFavorite}
            className="reach"
            aria-label={favoriteAria}
            style={{
              position: 'absolute',
              right: 14,
              top: 'calc(14px + env(safe-area-inset-top, 0px))',
              width: 40,
              height: 40,
              borderRadius: BUTTON_RADIUS,
              background: C.overlay,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
            }}
          >
            <Star filled={app.isFavorite(s.id)} color={app.isFavorite(s.id) ? C.accent : C.ink} size={19} />
          </button>
        </div>
      )}

      <div
        style={{
          padding: '18px 20px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          ...(desktop ? null : sheetColumn),
        }}
      >
        {/* Title */}
        <div>
          <h1
            ref={titleRef}
            tabIndex={-1}
            style={{ ...display(TYPE.title, 700), margin: 0, outline: 'none' }}
          >
            {detailName(app)}
          </h1>
          {addressLine && (
            <div style={{ color: C.mut, fontSize: TYPE.text, marginTop: 4 }}>{addressLine}</div>
          )}
          {chip && (
            <span
              style={{
                display: 'inline-block',
                marginTop: 10,
                background: C.surface2,
                color: C.body,
                fontSize: TYPE.fact,
                fontWeight: 500,
                padding: '5px 10px',
                borderRadius: 14,
                border: `1px solid ${C.border12}`,
                whiteSpace: 'nowrap',
              }}
            >
              {chip}
            </span>
          )}
        </div>

        {dormant != null && (
          <div
            role="note"
            style={{
              background: C.warnSoft,
              color: C.warnText,
              borderRadius: 12,
              padding: '10px 14px',
              fontSize: TYPE.text,
              fontWeight: 600,
            }}
          >
            {m.detail_dormant({ date: pastDayLabel(dormant) })}
          </div>
        )}

        {/* Your fuel */}
        <div
          data-testid="lead-fuel"
          style={{
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 16,
          }}
        >
          {/* Enlarged, the price goes under the name */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', padding: 16 }}>
            <div style={{ flex: 1 }}>
              <div style={{ color: C.ink, fontSize: TYPE.lead, fontWeight: 700 }}>{fuelLabel(leadFuel)}</div>
              {leadGap != null && (
                <div
                  data-testid="lead-gap"
                  style={{ color: C.body, fontSize: TYPE.text, fontWeight: 600, marginTop: 3 }}
                >
                  {leadGap > 0
                    ? m.detail_price_above_min({ delta: fmtPrice(leadGap) })
                    : m.sheet_tag_cheapest()}
                </div>
              )}
              {leadAgo &&
                (leadOld ? (
                  <OldPriceAge ago={leadAgo} />
                ) : (
                  <div style={{ color: C.mut, fontSize: TYPE.text, marginTop: 2 }}>
                    {m.detail_updated_ago({ ago: leadAgo })}
                  </div>
                ))}
            </div>
            {leadPrice ? (
              <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                <div
                  style={{
                    font: mono(700, TYPE.hero),
                    color: leadOld ? C.mut : priceInk[leadTier],
                    whiteSpace: 'nowrap',
                  }}
                >
                  {fmtPrice(leadPrice.value)}
                  <span style={{ fontSize: TYPE.title }}> €</span>
                </div>
                <PriceNote price={leadPrice} />
                {leadMove && (
                  <div data-testid="lead-move" style={{ color: C.mut, fontSize: TYPE.fact, marginTop: 2 }}>
                    {priceMoveLabel(leadMove)}
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  color: leadOutage ? C.warn : C.mut,
                  fontSize: TYPE.text,
                  fontWeight: 600,
                  marginLeft: 'auto',
                  textAlign: 'right',
                }}
              >
                {leadOutage ? outageNote(leadOutage) : m.detail_fuel_not_sold()}
              </div>
            )}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 12,
              padding: '12px 16px',
              borderTop: `1px solid ${C.border}`,
              fontSize: TYPE.text,
            }}
          >
            <span
              style={{
                flex: 1,
                color: status ? (status.open ? C.ink : C.warn) : C.mut,
                fontWeight: status ? 700 : 500,
              }}
            >
              {status ? openStatusLabel(status) : m.hours_unknown()}
            </span>
            {place && (
              <span style={{ color: C.body, fontWeight: 600, whiteSpace: 'nowrap' }}>{place}</span>
            )}
          </div>
        </div>

        {/* The other fuels */}
        <div style={{ padding: '0 16px' }}>
          {shownFuels
            .filter((f) => f !== leadFuel)
            .map((f, i) => {
              const info = s.prices[f];
              const outage = fuelOutage(s, f);
              const old = isOldPrice(info, f, app.hoursAt);
              const gap = info ? gapFor(f) : null;
              const ago = info?.updatedAt ? agoLabel(info.updatedAt) : null;
              return (
                <div
                  key={f}
                  data-testid="other-fuel"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 42,
                    borderTop: i > 0 ? `1px solid ${C.divider}` : undefined,
                  }}
                >
                  <span
                    style={{ flex: 1, color: info ? C.ink : C.mut, fontSize: TYPE.name, fontWeight: 600 }}
                  >
                    {fuelLabel(f)}
                  </span>
                  <span
                    style={{
                      color: old || outage ? C.warn : C.mut,
                      fontSize: info ? TYPE.fact : TYPE.text,
                      textAlign: 'right',
                    }}
                  >
                    {info
                      ? [
                          gap ? m.sheet_row_delta({ delta: fmtPrice(gap) }) : undefined,
                          // Said again only where it is not the age above
                          ago && (old || ago !== leadAgo) ? m.detail_updated_ago({ ago }) : undefined,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : outage
                        ? outageNote(outage)
                        : m.detail_fuel_not_sold()}
                  </span>
                  <PriceNote price={info} />
                  {info && (
                    <span
                      style={{
                        font: mono(700, TYPE.lead),
                        color: old ? C.mut : C.ink,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {fmtPrice(info.value)} €
                    </span>
                  )}
                </div>
              );
            })}
        </div>

        {/* Services */}
        <div>
          <h2 style={{ ...kicker(), margin: '0 0 10px' }}>{m.detail_services()}</h2>
          {s.services.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {serviceList(s.services).map(({ id, label }) => {
                // The Spanish and Andorran fluxes price the extra products
                // they list (AdBlue included) — showing the figure is both
                // the honest reason the station carries the chip and data
                // the app used to parse and throw away.
                const price = s.extraPrices?.[id as ExtraProductId];
                return (
                  <span
                    key={id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'baseline',
                      gap: 7,
                      background: C.surface2,
                      color: C.body,
                      fontSize: TYPE.text,
                      padding: '8px 13px',
                      borderRadius: 16,
                      border: `1px solid ${C.border12}`,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {label}
                    {price && (
                      <span style={{ font: mono(700, TYPE.text), color: C.ink }}>
                        {m.detail_service_price({ price: fmtPrice(price.value) })}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          ) : (
            <div style={{ color: C.mut, fontSize: TYPE.text }}>{m.detail_no_services()}</div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            columnGap: 16,
            color: C.mut,
            fontSize: TYPE.fact,
          }}
        >
          {footerText}
          {reportUrl && (
            <a
              href={reportUrl}
              target="_blank"
              rel="noreferrer"
              className="press"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                minHeight: 40,
                color: C.body,
                fontWeight: 600,
              }}
            >
              {m.detail_report_price()}
              <ExternalIcon color={C.mut} size={12} />
            </a>
          )}
        </div>
      </div>

      {/* CTA — sticky so the primary action stays reachable on a fiche long
          enough to scroll (many fuels, many services), and pushed to the
          bottom edge by margin-top: auto when the fiche is shorter than the
          screen. No NavBar below it, so the bar carries the safe-area inset. */}
      <div style={{ ...stickyBarStyle(), ...(desktop ? null : sheetColumn) }}>
        <div data-testid="detail-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {footButtons.map(({ label, onClick, icon, style, ariaLabel }, i) => (
            <button
              key={label}
              className="press"
              onClick={onClick}
              aria-label={ariaLabel}
              // As wide as its words at least: side by side when both fit
              style={{
                ...ctaStyle(),
                ...(i > 0 ? secondButton : null),
                width: 'auto',
                flex: '1 1 auto',
                padding: 16,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                ...style,
              }}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <div
      style={{
        overflow: 'auto',
        // Column layout so the CTA can be pushed to the bottom on a short
        // fiche (margin-top: auto) and stick there on a long one
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        ...(desktop
          ? {
              // The content of the floating panel slot (MapScreen owns the
              // glass, the width and the radius): transparent fill, the map
              // stays alive behind and the rail stays up — the browser Back
              // button still means Back.
              flex: 1,
              minHeight: 0,
              background: 'transparent',
            }
          : { position: 'absolute', inset: 0, zIndex: 1200, background: C.bg }),
      }}
    >
      {body}
    </div>
  );
}
