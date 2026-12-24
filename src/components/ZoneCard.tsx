import { useEffect, useRef, useState, type ReactNode } from 'react';
import { C, TYPE, accentPill, kicker, mono, priceInk, priceTag, twoLines } from '../theme';
import {
  useApp,
  stationName,
  selectRecommended,
  selectVisible,
  selectFocusStation,
  selectPriceStats,
  selectZoneLead,
  selectZoneLoading,
  selectZoneTag,
  stationTier,
  effectiveFuel,
  effectivePrice,
  selectTripOriginKnown,
  selectSearchedPlace,
} from '../state/store';
import { fmtPrice, distLabel, agoLabel, durationLabel } from '../lib/format';
import { fuelLabel, openStatusLabel, openStatusShort, outageNote, zoneTagLabel } from '../lib/labels';
import PriceNote from './PriceNote';
import { m } from '../paraglide/messages.js';
import { fuelOutage } from '../lib/outages';
import { isOldPrice } from '../lib/priceAge';
import { stationOpenStatus } from '../lib/hours';
import BrandAvatar from './BrandAvatar';
import Freshness from './Freshness';
import { LogoGlyph } from './Logo';
import Star from './Star';
import CrossIcon from './CrossIcon';
import ActionPill, { ActionPills, actionPillInk } from './ActionPill';
import OldPriceAge from './OldPriceAge';
import ZoneEmpty from './ZoneEmpty';

/** The count a load ended on, null once something else changes it */
function useLoadedCount(loading: boolean, count: number): number | null {
  const [loaded, setLoaded] = useState<number | null>(null);
  const waiting = useRef(false);
  useEffect(() => {
    if (loading || !waiting.current) setLoaded((was) => (!loading && was === count ? was : null));
    else setLoaded(count);
    waiting.current = loading;
  }, [loading, count]);
  return loaded;
}

/**
 * The station the zone leads with: the best deal around (or the one selected
 * on the map), with its price, its « Go there » and what that price is worth beside the cheapest.
 *
 * Shared by the two arrangements of the zone — the bottom sheet's collapsed
 * head on a phone (which passes its drag handle in) and the head of the panel
 * docked beside the map on desktop. Both render the same markup, so the card
 * only has one behaviour to get right. With nothing to lead with — still
 * loading, or a zone the filters leave empty — ZoneEmpty takes its place and
 * is then the whole of the zone.
 */
export default function ZoneCard({ handle }: { handle?: ReactNode }) {
  const app = useApp();
  // The card crowns the best DEAL (effective price, round-trip fuel counted)
  // — not always the lowest sticker price when a closer pump beats it
  const reco = selectRecommended(app);
  const focused = selectFocusStation(app);
  const shown = selectZoneLead(app);

  const zoneTag = selectZoneTag(app, shown);
  const shownPrice = shown ? effectivePrice(shown, app.fuel) : undefined;
  const oldPrice = isOldPrice(shownPrice, app.fuel, app.hoursAt);
  const outage = shown && fuelOutage(shown, app.fuel);
  const shownFuel = shown ? effectiveFuel(shown, app.fuel) : undefined;
  const shownStatus = shown ? stationOpenStatus(shown, new Date(app.hoursAt)) : null;
  // No trip origin — the searched area is beyond any drive from the user, or
  // no position was ever known: no trip figure is honest, so the card shows
  // none — no distance in the meta line, no ETA on « Go there ». Their
  // absence (with the greyed « Distance » chip in the list) IS the signal
  // that the figures no longer start from the user.
  const tripOrigin = selectTripOriginKnown(app);
  // A place the user looked up and is now looking at: the card shows its
  // stations (« fuel up there »), and offers the other reading of the same
  // search (« fuel up on the way there ») at the moment the prices are on
  // screen to decide with — the search row's « Directions › » asks before.
  const searchedPlace = selectSearchedPlace(app);

  // « Near you » takes knowing where you are: on the default area, the stations
  // are only those of the area
  const nearUser = app.hasKnownPos && !app.searchedAway;
  const cardHeading = nearUser
    ? m.sheet_best_choice_nearby()
    : m.sheet_best_choice_in_area();

  const facts =
    shown &&
    [
      tripOrigin ? distLabel(shown.distKm, shown.estimated) : undefined,
      shownStatus?.open ? openStatusShort(shownStatus) : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
  // Takes the line of the facts when there is none
  const age = oldPrice ? (
    <OldPriceAge ago={agoLabel(shownPrice?.updatedAt)} />
  ) : (
    shownPrice?.updatedAt && m.sheet_updated_ago({ ago: agoLabel(shownPrice.updatedAt) })
  );

  const stateKey = shown ? 'card' : selectZoneLoading(app) ? 'loading' : 'empty';
  // The card fades in over the loading or the empty state, not on a screen come
  // back to
  const cardWasThere = useRef(shown != null);
  useEffect(() => {
    if (!shown) cardWasThere.current = false;
  }, [shown]);
  const { lastError } = app.stations;
  const loadedCount = useLoadedCount(selectZoneLoading(app), selectVisible(app).length);

  return (
    <div data-stations-status={app.stations.status} data-stations-error={lastError}>
      {shown && (
        // The handle carries the top padding when there is one (the phone
        // sheet); without it the kicker would sit flush against the edge.
        <div
          className={cardWasThere.current ? undefined : 'sheet-swap'}
          style={{ padding: handle ? '0 20px 18px' : '16px 20px 18px' }}
        >
          {handle}

          {/* The freshness goes on a line of its own where it does not fit */}
          <div
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 10px', marginBottom: 10 }}
          >
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10 }}>
              {/* The drop of the recommended pin: the card is its legend */}
              {shown.id === reco?.id && <LogoGlyph size={15} color={C.ink} />}
              <h2 style={{ ...kicker(), flex: 1, margin: 0 }}>
                {focused ? m.sheet_selected_station() : cardHeading}
              </h2>
              <ActionPills>
                {focused && (
                  <ActionPill
                    tone="neutral"
                    onClick={() => app.setFocusStation(null)}
                    aria-label={m.sheet_deselect_aria()}
                    icon={<CrossIcon color={actionPillInk('neutral')} />}
                  />
                )}
                <ActionPill
                  tone="neutral"
                  onClick={() =>
                    app.toggleFavorite({
                      id: shown.id,
                      name: stationName(app, shown),
                      init: shown.init,
                      city: shown.city,
                      address: shown.address,
                      lat: shown.lat,
                      lng: shown.lng,
                    })
                  }
                  aria-label={
                    app.isFavorite(shown.id)
                      ? m.sheet_remove_favorite_aria({ station: stationName(app, shown) })
                      : m.sheet_add_favorite_aria({ station: stationName(app, shown) })
                  }
                  icon={
                    <Star
                      filled={app.isFavorite(shown.id)}
                      color={app.isFavorite(shown.id) ? C.accent : actionPillInk('neutral')}
                      size={16}
                    />
                  }
                />
              </ActionPills>
            </div>
            <Freshness />
          </div>

          <button
            data-opens-station={shown.id}
            onClick={() => app.openStation(shown.id)}
            style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%' }}
          >
            <BrandAvatar label={shown.brand ?? shown.name} init={shown.init} size={46} fontSize={TYPE.name} />
            <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
              {/* The bases are in the text's own size: enlarged, the price and
                  its tag go under the name instead of squeezing it */}
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '0 12px' }}>
                <span
                  style={{
                    flex: '1 1 7em',
                    minWidth: 0,
                    color: C.ink,
                    fontSize: TYPE.lead,
                    fontWeight: 600,
                    ...twoLines,
                  }}
                >
                  {stationName(app, shown)}
                </span>
                <span
                  data-testid="zone-price"
                  style={{
                    ...(shownPrice
                      ? {
                          font: mono(700, TYPE.title),
                          color: oldPrice
                            ? C.mut
                            : priceInk[stationTier(app, shown, selectPriceStats(app))],
                        }
                      : { color: outage ? C.warn : C.mut, fontSize: TYPE.text }),
                    whiteSpace: 'nowrap',
                  }}
                >
                  {shownPrice
                    ? `${fmtPrice(shownPrice.value)} €`
                    : outage
                      ? outageNote(outage)
                      : m.detail_fuel_not_sold()}
                </span>
              </div>
              <div
                style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '0 12px', marginTop: 1 }}
              >
                <span style={{ flex: '1 1 7em', minWidth: 0, color: C.mut, fontSize: TYPE.text }}>
                  {facts || age}
                </span>
                <PriceNote price={shownPrice} />
                {zoneTag && (
                  <span data-testid="zone-tag" style={priceTag}>
                    {zoneTagLabel(zoneTag)}
                  </span>
                )}
              </div>
              {shownStatus && !shownStatus.open && (
                <div
                  data-testid="zone-closed"
                  style={{ color: C.warn, fontSize: TYPE.text, fontWeight: 700, marginTop: 2 }}
                >
                  {openStatusLabel(shownStatus)}
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 1 }}>
                <div style={{ flex: 1, minWidth: 0, color: C.mut, fontSize: TYPE.text }}>
                  {facts && age}
                </div>
                {/* Only when it is not the fuel asked for: Unleaded 95 when
                    E10 fell back on it */}
                {shownFuel && shownFuel !== app.fuel && (
                  <span style={{ color: C.mut, fontSize: TYPE.fact, whiteSpace: 'nowrap' }}>
                    {m.sheet_per_litre({ fuel: fuelLabel(shownFuel) })}
                  </span>
                )}
              </div>
            </div>
          </button>

          <button
            className="press"
            onClick={() => app.openInMaps(shown)}
            style={{ ...accentPill(), width: '100%', marginTop: 14 }}
          >
            {tripOrigin && shown.driveMin != null
              ? m.sheet_go_there({ duration: durationLabel(shown.driveMin, shown.estimated) })
              : m.sheet_go_there_no_eta()}
          </button>

          {searchedPlace && (
            <div
              data-testid="zone-route-offer"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                marginTop: 12,
                paddingTop: 10,
                borderTop: `1px solid ${C.border12}`,
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  color: C.mut,
                  fontSize: TYPE.text,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {m.sheet_route_offer({ place: searchedPlace.label })}
              </span>
              <ActionPill
                onClick={() => {
                  app.setTo(searchedPlace.label, searchedPlace.point);
                  app.go('routeSetup');
                }}
                label={m.search_route_shortcut()}
                aria-label={m.search_route_to_aria({ place: searchedPlace.label })}
              />
            </div>
          )}
        </div>
      )}
      {/* One polite live region for everything the zone says when it has no
          station to lead with. It stays mounted — empty while a card shows —
          and sits ABOVE the keyed node that swaps: the loading line, then
          « no station matches » or the network failure, are text changes
          inside a region the screen reader already knows, which is the case
          it announces. The card stays outside it, or every price change
          would be read out: the count alone tells the end of a load. */}
      <div role="status">
        {!shown && (
          // No station to lead with — the zone is the empty state, whole
          <div key={stateKey} className="sheet-swap">
            <ZoneEmpty />
          </div>
        )}
        {shown && loadedCount != null && (
          <span className="sr-only">{m.sheet_zone_count_compact({ count: loadedCount })}</span>
        )}
      </div>
    </div>
  );
}
