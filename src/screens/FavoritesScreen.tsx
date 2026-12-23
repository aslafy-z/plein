import { Fragment, useState } from 'react';
import { C, accentPill, display, mono, priceInk, sortChipStyle } from '../theme';
import {
  useApp,
  effectivePrice,
  roadReachOf,
  sortFavoriteRows,
  effectiveFavSort,
  type FavoriteStation,
  type FavSort,
  loadedStationTier,
} from '../state/store';
import { fmtPrice, distLabel, agoLabel } from '../lib/format';
import { fuelLabel, openStatusShort } from '../lib/labels';
import { useIsDesktop } from '../lib/layout';
import { m } from '../paraglide/messages.js';
import { DAY_MS, isOldPrice } from '../lib/priceAge';
import { stationOpenStatus } from '../lib/hours';
import OldPriceAge from '../components/OldPriceAge';
import { fuelOutage } from '../lib/outages';
import { haversineKm } from '../lib/geo';
import BrandAvatar from '../components/BrandAvatar';
import Star from '../components/Star';

/**
 * Favorites read as a grid on a window and a column on a phone — one
 * `auto-fill` track list does both, collapsing to a single column below the
 * track floor. That floor is deliberately generous: a card narrower than this
 * truncates the station name (« Station U · Croix-… »), which is exactly the
 * word the user is scanning for. A screen narrower than the floor is the floor:
 * `auto-fill` never goes under it, and the price would run off the edge.
 */
const FAV_GRID = 'repeat(auto-fill, minmax(min(440px, 100%), 1fr))';
/** Two roomy columns rather than four cramped ones */
const FAV_MAX_WIDTH = 1000;

/**
 * Favorites — the user's pinned stations (★ on a station detail or on the map
 * card). Favorites are stored as snapshots so they render even when their
 * area isn't loaded. The price cell reads the live area when it covers the
 * favorite and the compact favorite-price store otherwise — favorites in two
 * different cities, or two different countries, show their prices side by
 * side, each with an honest age. Tapping a row jumps to the map with the
 * station selected (which loads its area).
 */
export default function FavoritesScreen() {
  const app = useApp();
  const desktop = useIsDesktop();
  const [sort, setSort] = useState<FavSort>('recommended');
  const sorts: [FavSort, string][] = [
    ['recommended', m.favorites_sort_recommended()],
    ['price', m.favorites_sort_price()],
    ['distance', m.favorites_sort_distance()],
  ];

  const rows = app.favorites.map((f) => {
    const live = app.stations.data.find((s) => s.id === f.id);
    const held = live ? undefined : app.favoritePrices[f.id];
    const priced =
      live ?? (held ? { id: f.id, prices: held.prices, outages: held.outages } : null);
    const priceInfo = priced ? effectivePrice(priced, app.fuel) : undefined;
    // Read, and out of the selected fuel — not a price still to load
    const outOfStock = priced != null && fuelOutage(priced, app.fuel) != null;
    const { distKm, estimated } = roadReachOf(haversineKm(app.userPos, f), app.roadReach[f.id]);
    return { f, live, held, priceInfo, price: priceInfo?.value ?? null, outOfStock, distKm, estimated };
  });

  // « Recommended » ranks on the effective per-litre price: the fuel burnt on
  // the round trip (consumption & tank size from Settings) counted in — the
  // same notion as the station the map card crowns.
  //
  // Every distance here starts from the user, so without a known position
  // (geolocation refused on a first visit — `userPos` is only the fallback
  // area) there is none: rows show no distance, « Distance » greys out and
  // « Recommended » ranks on price alone. The chosen sort survives untouched
  // for when a fix lands.
  const originKnown = app.hasKnownPos;
  const effectiveSort = effectiveFavSort(sort, originKnown);
  const favs = sortFavoriteRows(rows, sort, app, originKnown);

  const locate = (f: FavoriteStation) => {
    app.setSearchArea({ lat: f.lat, lng: f.lng }, f.name);
    app.setFocusStation(f.id);
    app.go('map');
  };

  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <div
        style={{
          padding: desktop ? '26px 32px 32px' : 'calc(14px + var(--safe-top)) 20px 18px',
          maxWidth: FAV_MAX_WIDTH,
          margin: '0 auto',
          width: '100%',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <span style={{ ...display(24), flex: 1 }}>{m.favorites_title()}</span>
          {favs.length > 0 && (
            <span style={{ fontSize: 13, color: C.mut, fontWeight: 600 }}>
              {m.favorites_count({ count: favs.length })}
            </span>
          )}
        </div>
        <div style={{ fontSize: 13, color: C.mut, marginTop: 4 }}>
          {m.favorites_subtitle()}
        </div>

        {/* Sort chips — « Recommended » = best price / distance trade-off */}
        {favs.length > 0 && (
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            {sorts.map(([k, label]) => {
              const active = effectiveSort === k;
              const disabled = k === 'distance' && !originKnown;
              return (
                <button
                  key={k}
                  className="press"
                  onClick={disabled ? undefined : () => setSort(k)}
                  aria-pressed={active}
                  disabled={disabled}
                  aria-label={disabled ? m.favorites_sort_distance_unavailable_aria() : undefined}
                  title={disabled ? m.favorites_sort_distance_unavailable_aria() : undefined}
                  style={{
                    ...sortChipStyle(active),
                    ...(disabled ? { opacity: 0.4, cursor: 'default' } : null),
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {favs.length === 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14,
              padding: '56px 20px',
              textAlign: 'center',
            }}
          >
            {/* A rare, first-time screen — the one kind that gets the
                choreographed entrance (the onboarding's fade-up-deblur), so
                the emptiness reads as a welcome rather than as a miss. The
                everyday grid below mounts instantly on purpose. */}
            <span className="enter-up" style={{ display: 'flex', ['--stagger' as string]: '0ms' }}>
              <Star filled={false} color={C.faint} size={34} />
            </span>
            <span
              className="enter-up"
              style={{ fontSize: 15, fontWeight: 700, color: C.body, ['--stagger' as string]: '90ms' }}
            >
              {m.favorites_empty_title()}
            </span>
            <span
              className="enter-up"
              style={{
                fontSize: 13.5,
                color: C.mut,
                lineHeight: 1.5,
                maxWidth: 300,
                ['--stagger' as string]: '180ms',
              }}
            >
              {m.favorites_empty_body()}
            </span>
            <button
              className="press enter-up"
              onClick={() => app.go('map')}
              style={{
                ...accentPill(14, '11px 22px'),
                marginTop: 6,
                ['--stagger' as string]: '270ms',
              }}
            >
              {m.favorites_explore_map()}
            </button>
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: FAV_GRID,
              gap: 10,
              marginTop: 14,
            }}
          >
            {favs.map(({ f, live, held, priceInfo, price, outOfStock, distKm, estimated }) => {
              const liveStatus = live ? stationOpenStatus(live, new Date(app.hoursAt)) : null;
              const status = liveStatus ? openStatusShort(liveStatus) : undefined;
              // The source's own update stamp stays the thing shown; a source
              // that doesn't stamp its prices falls back to when we read them
              const updatedAt =
                priceInfo?.updatedAt ??
                (price != null && held ? new Date(held.fetchedAt).toISOString() : undefined);
              const ago = updatedAt ? agoLabel(updatedAt) : null;
              // A price of the day needs no date
              const dated = updatedAt != null && app.hoursAt - Date.parse(updatedAt) >= DAY_MS;
              const old = priceInfo != null && isOldPrice({ ...priceInfo, updatedAt }, app.fuel, app.hoursAt);
              return (
                <div
                  key={f.id}
                  // The zone rows' card physics (styles.css): a favorites
                  // card is two buttons in one box, so the lift rides the
                  // box rather than a data-station-id button
                  className="row-lift"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    background: C.surface,
                    borderRadius: 16,
                    border: `1px solid ${C.border}`,
                    padding: '12px 8px 12px 14px',
                  }}
                >
                  <button
                    onClick={() => locate(f)}
                    aria-label={m.sheet_locate_aria({ station: f.name })}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}
                  >
                    <BrandAvatar label={f.name} init={f.init} size={40} fontSize={13} />
                    <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: C.ink,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {f.name}
                      </div>
                      <div style={{ fontSize: 12.5, color: C.mut, marginTop: 2 }}>
                        {[
                          originKnown ? distLabel(distKm, estimated) : undefined,
                          status,
                          outOfStock
                            ? m.favorites_out_of_stock()
                            : ago && dated && !old
                              ? m.sheet_updated_ago({ ago })
                              : !ago && price == null
                                ? m.favorites_tap_to_load()
                                : undefined,
                        ]
                          .filter(Boolean)
                          // The line breaks between two facts, not inside one
                          .map((fact, i) => (
                            <Fragment key={i}>
                              {i > 0 && ' · '}
                              <span style={{ whiteSpace: 'nowrap' }}>{fact}</span>
                            </Fragment>
                          ))}
                      </div>
                      {old && <OldPriceAge ago={ago} />}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div
                        style={{
                          font: mono(700, 18),
                          color:
                            price == null
                              ? C.faint
                              : old
                                ? C.mut
                                : priceInk[loadedStationTier(app, f.id)],
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {price != null ? `${fmtPrice(price)} €` : '—'}
                      </div>
                      <div style={{ fontSize: 11, color: C.mut, whiteSpace: 'nowrap' }}>
                        {m.sheet_per_litre({ fuel: fuelLabel(app.fuel) })}
                      </div>
                    </div>
                  </button>
                  <button
                    onClick={() => app.toggleFavorite(f)}
                    aria-label={m.favorites_remove_aria({ station: f.name })}
                    style={{
                      width: 40,
                      height: 40,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Star filled color={C.accent} size={17} />
                  </button>
                </div>
              );
            })}
            <div
              style={{
                // Spans every column of the grid — a note about the list, not
                // a card in it
                gridColumn: '1 / -1',
                fontSize: 12,
                color: C.faint,
                textAlign: 'center',
                marginTop: 6,
                lineHeight: 1.5,
              }}
            >
              {m.favorites_footer()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
