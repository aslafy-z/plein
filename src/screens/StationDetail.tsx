import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { C, ctaStyle, display, kicker, mono, priceInk, stickyBarStyle } from '../theme';
import {
  ALL_FUELS,
  MAIN_FUELS,
  type ExtraProductId,
  type FuelId,
  type Station,
} from '../data/types';
import {
  useApp,
  selectRouteAnalysis,
  selectVisibleForFuel,
  effectivePrice,
  fuelRange,
  priceCents,
  selectTripOriginKnown,
  stationTrip,
  loadedStationTier,
  routeStationTier,
} from '../state/store';
import { routeBusy } from '../state/routePipeline';
import { stationCountry } from '../data/stationIds';
import { fmtPrice, distLabel, agoLabel, dayMonthLabel, durationLabel } from '../lib/format';
import { fuelLabel, openStatusLabel, outageNote, serviceLabel } from '../lib/labels';
import { dormantSince, fuelOutage } from '../lib/outages';
import { useIsDesktop } from '../lib/layout';
import { pinInitialsHtml } from '../lib/text';
import { m } from '../paraglide/messages.js';
import { isOldPrice } from '../lib/priceAge';
import { stationOpenStatus } from '../lib/hours';
import { brandIconSrc } from '../lib/brandIcons';
import { addBasemap } from '../lib/tiles';
import Star from '../components/Star';
import ShareIcon from '../components/ShareIcon';
import CrossIcon from '../components/CrossIcon';
import ActionPill, { ActionPills, actionPillInk } from '../components/ActionPill';

/** Static mini-map centred on the station (replaces the prototype's photo slot) */
function StationMiniMap({ station }: { station: Station }) {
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
    // The brand's logo on a white tile identifies the station far better
    // than its initials; brands we have no logo for keep the initials bubble.
    const iconSrc = brandIconSrc(station.brand ?? station.name);
    const bubble = iconSrc
      ? `<div class="pin-bubble" style="background:#fff;border:1px solid ${C.accent};` +
        `width:34px;height:34px;display:flex;align-items:center;justify-content:center">` +
        // background-image rather than <img>: a missing file leaves the white
        // tile instead of a broken-image glyph.
        `<div style="width:23px;height:23px;background:url('${iconSrc}') center/contain no-repeat"></div>` +
        `</div>`
      : `<div class="pin-bubble" style="background:${C.accent};color:${C.onAccent};` +
        `font:700 13px 'Spline Sans Mono',monospace;padding:5px 9px;border:1px solid ${C.accent}">` +
        `${pinInitialsHtml(station.init)}</div>`;
    const html =
      `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center">` +
      bubble +
      `<div class="pin-tip" style="border-top:6px solid ${C.accent}"></div></div>`;
    L.marker([station.lat, station.lng], {
      icon: L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] }),
      interactive: false,
      keyboard: false,
    }).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station.id]);

  return (
    <div
      ref={containerRef}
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
        fontSize: 13,
      }}
    >
      {m.detail_loading()}
    </div>
  );
}

export default function StationDetail() {
  const app = useApp();
  const desktop = useIsDesktop();

  // A pin of an area painted earlier (`others`) opens its fiche too
  const nearby =
    app.stations.data.find((x) => x.id === app.detailId) ??
    app.stations.others?.find((x) => x.id === app.detailId);
  const routeSt = app.routeState.stations.find((x) => x.id === app.detailId);
  // Opened from the route ribbon (or only known along the route) → all
  // comparisons are route-relative, not home-radius-relative.
  const isRoute = routeSt != null && (app.prevScreen === 'route' || !nearby);
  const lookup = app.detailLookup;
  const s = isRoute
    ? routeSt
    : (nearby ?? routeSt ?? (lookup?.status === 'found' ? lookup.station : undefined));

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
      if (lookup.status === 'missing') app.notify(m.toast_station_not_found());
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

  if (!s) return pending ? <StationDetailPending desktop={desktop} /> : null;

  // Same trip origin as the zone the fiche was opened from
  const { distKm, driveMin, estimated } = stationTrip(app, s);
  // Same figure the timeline card shows: the minutes on the plan's own legs
  // (routed when the matrix answered), the load-time estimate as fallback
  const routeDetourMin = isRoute
    ? (selectRouteAnalysis(app).detourMinById[routeSt!.id] ?? routeSt!.detourMin)
    : 0;
  // No trip origin (area out of reach, or no position ever known): no chip
  // at all rather than a distance that starts nowhere — same rule as the
  // zone card and rows. The address above already places the station.
  const placeChip = isRoute
    ? m.detail_place_chip_route({
        km: Math.round(routeSt!.kmAlong),
        detour:
          routeDetourMin === 0
            ? m.ribbon_no_detour()
            : m.ribbon_detour({ minutes: routeDetourMin }),
      })
    : selectTripOriginKnown(app)
      ? m.detail_place_chip_nearby({
          distance: distLabel(distKm, estimated),
          duration: durationLabel(driveMin, estimated),
        })
      : null;

  // Fuels to display: any priced or out-of-stock fuel + always the main fuels
  const shownFuels = ALL_FUELS.filter(
    (f) => s.prices[f] != null || fuelOutage(s, f) != null || MAIN_FUELS.includes(f),
  );
  // Out of everything for a week: say it once above the rows
  const dormant = dormantSince(s);

  // Comparison set per fuel: stations along the route, or the stations
  // passing the current filters around the user — the SAME set the list
  // and map derive their numbers from, substitution included (fuelRange
  // reads effectivePrice, so a Spanish zone compares E10 on SP95 prices).
  const rangeFor = (f: FuelId) =>
    fuelRange(isRoute ? app.routeState.stations : selectVisibleForFuel(app, f), f, app.hoursAt);

  const curTier = isRoute ? routeStationTier(app, routeSt) : loadedStationTier(app, s.id);
  const scopeLow = isRoute ? m.detail_scope_low_route() : m.detail_scope_low_radius();
  const scopeSave = isRoute ? m.detail_scope_save_route() : m.detail_scope_save_radius();

  const maxForCurrentFuel = rangeFor(app.fuel)?.max ?? null;

  // Unleaded 95 stands in for E10 in Spain/Andorra — same substitution as the map
  const curPrice = effectivePrice(s, app.fuel);
  const cur = curPrice?.value;
  const dSave = cur != null && maxForCurrentFuel != null ? (maxForCurrentFuel - cur) * app.tank : 0;
  const dSaveStr = dSave > 0 ? `−${fmtPrice(dSave)}` : fmtPrice(0);

  // Most recent update among this station's prices
  const updatedTimes = Object.values(s.prices)
    .map((p) => p?.updatedAt)
    .filter((t): t is string => !!t);
  const mostRecent =
    updatedTimes.length > 0
      ? updatedTimes.reduce((a, b) => (new Date(a).getTime() >= new Date(b).getTime() ? a : b))
      : undefined;

  const activeSource = isRoute ? app.sourceId : app.stations.activeSource;
  // The auto source mixes countries — attribute per station (ids are prefixed)
  const stationSource = activeSource === 'auto' ? (stationCountry(s.id) ?? 'fr') : activeSource;
  const ago = agoLabel(mostRecent);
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
            : null;
  const footerText = sourceName
    ? m.detail_footer_source({ ago, source: sourceName })
    : m.detail_footer_demo({ ago });

  // Address line already shows the city; the third chip adds brand or context
  const thirdChip = s.brand ?? (s.highway ? m.detail_highway() : s.address ? null : s.city);
  const status = stationOpenStatus(s, new Date(app.hoursAt));

  const onViewOnMap = () => {
    keepFocusRef.current = true;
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
      lat: s.lat,
      lng: s.lng,
    });
  const favoriteAria = app.isFavorite(s.id)
    ? m.detail_remove_favorite_aria()
    : m.detail_add_favorite_aria();


  // The fiche itself — the same document in both arrangements. It fills the
  // screen on a phone, opening on a mini-map that gives the address a place.
  // On a window it stacks under the zone list, over the LIVE map that is
  // already showing the station — a second map there would say nothing, so
  // its actions move to a compact header row instead.
  const body = (
    <>
      {desktop ? (
        // Stacked under the list, the fiche is dismissed like a panel — a
        // cross, not a « back ». No « view on map » either: the live map at
        // the right is already showing the station.
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '12px 16px 0',
            flexShrink: 0,
          }}
        >
          <ActionPill
            tone="neutral"
            onClick={() => app.back()}
            aria-label={m.detail_close_aria()}
            icon={<CrossIcon color={actionPillInk('neutral')} />}
          />
          <span style={{ flex: 1 }} />
          <ActionPills>
            {/* Share the fiche — native sheet where it exists, clipboard elsewhere */}
            <ActionPill
              onClick={() => app.shareStation(s)}
              aria-label={m.detail_share_aria()}
              icon={<ShareIcon color={actionPillInk('accent')} size={15} />}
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
          <StationMiniMap station={s} />
          <button
            onClick={onViewOnMap}
            style={{
              position: 'absolute',
              right: 12,
              bottom: 26,
              zIndex: 1000,
              background: C.overlay,
              color: C.accent,
              fontSize: 12,
              fontWeight: 700,
              padding: '7px 12px',
              borderRadius: 16,
              border: `1px solid ${C.accentBorder}`,
            }}
          >
            {m.detail_view_on_map()}
          </button>
          <button
            onClick={() => app.back()}
            aria-label={m.detail_back_aria()}
            title={m.detail_back_aria()}
            style={{
              position: 'absolute',
              left: 14,
              top: 'calc(14px + env(safe-area-inset-top, 0px))',
              width: 40,
              height: 40,
              borderRadius: '50%',
              background: C.overlay,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: C.ink,
              fontSize: 18,
              zIndex: 1000,
            }}
          >
            ←
          </button>
          {/* Share the fiche — native sheet where it exists, clipboard elsewhere */}
          <button
            onClick={() => app.shareStation(s)}
            aria-label={m.detail_share_aria()}
            style={{
              position: 'absolute',
              right: 62,
              top: 'calc(14px + env(safe-area-inset-top, 0px))',
              width: 40,
              height: 40,
              borderRadius: '50%',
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
            aria-label={favoriteAria}
            style={{
              position: 'absolute',
              right: 14,
              top: 'calc(14px + env(safe-area-inset-top, 0px))',
              width: 40,
              height: 40,
              borderRadius: '50%',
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

      <div style={{ padding: '18px 20px 8px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        {/* Title + chips */}
        <div>
          <div style={display(21, 700)}>{s.name}</div>
          {s.address && (
            <div style={{ color: C.mut, fontSize: 13, marginTop: 4 }}>
              {s.address}
              {s.postalCode || s.city
                ? ` · ${[s.postalCode, s.city].filter(Boolean).join(' ')}`
                : ''}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            {status && (
              <span
                style={{
                  background: status.open ? C.accentSoft14 : C.warnSoft14,
                  color: status.open ? C.accent : C.warn,
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: 14,
                  whiteSpace: 'nowrap',
                }}
              >
                {openStatusLabel(status)}
              </span>
            )}
            {placeChip && (
              <span
                style={{
                  background: C.surface2,
                  color: C.body,
                  fontSize: 12,
                  fontWeight: 500,
                  padding: '5px 10px',
                  borderRadius: 14,
                  border: `1px solid ${C.border09}`,
                  whiteSpace: 'nowrap',
                }}
              >
                {placeChip}
              </span>
            )}
            {thirdChip && (
              <span
                style={{
                  background: C.surface2,
                  color: C.body,
                  fontSize: 12,
                  fontWeight: 500,
                  padding: '5px 10px',
                  borderRadius: 14,
                  border: `1px solid ${C.border09}`,
                  whiteSpace: 'nowrap',
                }}
              >
                {thirdChip}
              </span>
            )}
          </div>
        </div>

        {dormant != null && (
          <div
            role="note"
            style={{
              background: C.warnSoft,
              color: C.warnText,
              borderRadius: 12,
              padding: '10px 14px',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {m.detail_dormant({ date: dayMonthLabel(dormant) })}
          </div>
        )}

        {/* Prices card */}
        <div
          style={{
            background: C.surface,
            border: `1px solid ${C.border}`,
            borderRadius: 16,
            overflow: 'hidden',
          }}
        >
          {shownFuels.map((f) => {
            const price = s.prices[f]?.value;
            const min = rangeFor(f)?.min ?? null;
            let note = '';
            let noteColor: string = C.mut;
            const outage = fuelOutage(s, f);
            const old = isOldPrice(s.prices[f], f, app.hoursAt);
            if (outage) {
              note = outageNote(outage);
              noteColor = C.warn;
            } else if (price == null) {
              note = m.detail_fuel_not_sold();
            } else if (old) {
              // Compared with nothing: the line under it says its age
            } else if (min != null && priceCents(price) <= priceCents(min)) {
              // Cent precision, like everywhere: a station reading the same
              // displayed price as the minimum IS the minimum for the user
              note = scopeLow;
              noteColor = C.accent;
            } else if (min != null) {
              note = m.detail_price_above_min({
                delta: fmtPrice((priceCents(price) - priceCents(min)) / 100),
              });
            }
            const isCur = f === app.fuel;
            return (
              <div
                key={f}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '14px 16px',
                  borderBottom: `1px solid ${C.divider}`,
                }}
              >
                <span style={{ flex: 1, color: C.ink, fontSize: 15, fontWeight: isCur ? 800 : 600 }}>
                  {fuelLabel(f)}
                </span>
                <span style={{ textAlign: 'right' }}>
                  <span style={{ color: noteColor, fontSize: 11.5, fontWeight: 600, display: 'block' }}>
                    {note}
                  </span>
                  {s.prices[f]?.updatedAt && (
                    <span
                      style={{
                        color: old ? C.warn : C.faint,
                        fontSize: old ? 11.5 : 10.5,
                        fontWeight: old ? 600 : undefined,
                        display: 'block',
                        marginTop: 1,
                      }}
                    >
                      {m.detail_updated_ago({ ago: agoLabel(s.prices[f]?.updatedAt) })}
                    </span>
                  )}
                </span>
                <span
                  style={{
                    font: mono(700, 18),
                    color: old ? C.mut : isCur ? priceInk[curTier] : C.ink,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {price == null ? '—' : `${fmtPrice(price)} €`}
                </span>
              </div>
            );
          })}
          <div style={{ padding: '10px 16px', background: C.navBg, color: C.mut, fontSize: 11.5 }}>
            {footerText}
          </div>
        </div>

        {/* Services */}
        <div>
          <div style={{ ...kicker(), marginBottom: 10 }}>{m.detail_services()}</div>
          {s.services.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {s.services.map((sv, i) => {
                // The Spanish and Andorran fluxes price the extra products
                // they list (AdBlue included) — showing the figure is both
                // the honest reason the station carries the chip and data
                // the app used to parse and throw away.
                const price = s.extraPrices?.[sv as ExtraProductId];
                return (
                  <span
                    key={`${sv}-${i}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'baseline',
                      gap: 7,
                      background: C.surface2,
                      color: C.body,
                      fontSize: 13,
                      padding: '8px 13px',
                      borderRadius: 16,
                      border: `1px solid ${C.border09}`,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {serviceLabel(sv)}
                    {price && (
                      <span style={{ font: mono(700, 12.5), color: C.ink }}>
                        {m.detail_service_price({ price: fmtPrice(price.value) })}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          ) : (
            <div style={{ color: C.mut, fontSize: 13 }}>{m.detail_no_services()}</div>
          )}
        </div>

        {/* Savings — only for a station that prices the selected fuel: a dry
            pump or a fuel it doesn't sell saves nothing on a fill-up, and a
            « 0.00 € » card would read as a comparison that was made. Nor for
            an old price, which may not be the one at the pump. */}
        {cur != null && !isOldPrice(curPrice, app.fuel, app.hoursAt) && (
          <div
            style={{
              background: C.accentSoft09,
              border: `1px solid ${C.accentBorder}`,
              borderRadius: 16,
              padding: '14px 16px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <div style={{ font: mono(700, 20), color: C.accent, whiteSpace: 'nowrap' }}>
              {dSaveStr} €
            </div>
            <div style={{ color: C.body2, fontSize: 12.5, lineHeight: 1.45 }}>
              {m.detail_saving_on_tank({ tank: app.tank, scope: scopeSave })}
            </div>
          </div>
        )}

      </div>

      {/* CTA — sticky so the primary action stays reachable on a fiche long
          enough to scroll (many fuels, many services), and pushed to the
          bottom edge by margin-top: auto when the fiche is shorter than the
          screen. No NavBar below it, so the bar carries the safe-area inset. */}
      <div style={stickyBarStyle()}>
        <button className="press" onClick={() => app.openInMaps(s)} style={ctaStyle()}>
          {m.detail_go_there()}
        </button>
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
