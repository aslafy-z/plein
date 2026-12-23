import { Fragment, useState, type ReactNode } from 'react';
import {
  C,
  TYPE,
  accentPill,
  display,
  kicker,
  mono,
  panelRowStyle,
  priceInk,
  priceTag,
  sortChipStyle,
} from '../theme';
import {
  useApp,
  priceCents,
  sortFavoriteRows,
  effectiveFavSort,
  type FavoriteStation,
  type FavSort,
} from '../state/store';
import { getProviders } from '../data/providers';
import { stationCountry } from '../data/stationIds';
import { isOffline } from '../lib/connectivity';
import { fmtPrice, distLabel, agoLabel } from '../lib/format';
import { fuelLabel, openStatusShort } from '../lib/labels';
import { favoriteRows, lowestFavoriteCents, type FavoriteRow } from '../lib/favoriteRows';
import { useIsDesktop, usePanelInset } from '../lib/layout';
import PriceNote from '../components/PriceNote';
import { m } from '../paraglide/messages.js';
import { DAY_MS } from '../lib/priceAge';
import { stationOpenStatus } from '../lib/hours';
import OldPriceAge from '../components/OldPriceAge';
import BrandAvatar from '../components/BrandAvatar';
import FavoritesMap from '../components/FavoritesMap';
import FuelButton from '../components/FuelButton';
import StagePanel from '../components/StagePanel';
import Star from '../components/Star';

/**
 * Favorites read as a grid on a tablet and a column on a phone — one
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
 * side, each with an honest age. On a phone a row jumps to the map with the
 * station selected (which loads its area); a window has the map behind the
 * list already, and a row opens the station's page beside it.
 */
export default function FavoritesScreen() {
  const app = useApp();
  const desktop = useIsDesktop();
  const [sort, setSort] = useState<FavSort>('recommended');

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
  const favs = sortFavoriteRows(favoriteRows(app), sort, app, originKnown);

  const locate = (f: FavoriteStation) => {
    app.setSearchArea({ lat: f.lat, lng: f.lng }, f.name);
    app.setFocusStation(f.id);
    app.go('map');
  };

  const sortChips = <SortChips sort={effectiveFavSort(sort, originKnown)} onSort={setSort} />;

  if (desktop) return <FavoritesOnMap favs={favs} sortChips={sortChips} locate={locate} />;

  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <div
        style={{
          padding: 'calc(14px + var(--safe-top)) 20px 18px',
          maxWidth: FAV_MAX_WIDTH,
          margin: '0 auto',
          width: '100%',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <h1 style={{ ...display(TYPE.title), flex: 1, margin: 0 }}>{m.favorites_title()}</h1>
          {favs.length > 0 && (
            <span style={{ fontSize: TYPE.text, color: C.mut, fontWeight: 600 }}>
              {m.favorites_count({ count: favs.length })}
            </span>
          )}
        </div>
        <div style={{ fontSize: TYPE.text, color: C.mut, marginTop: 4 }}>
          {m.favorites_subtitle()}
        </div>

        {/* Sort chips — « Recommended » = best price / distance trade-off */}
        {favs.length > 0 && <div style={{ marginTop: 14 }}>{sortChips}</div>}

        {favs.length === 0 ? (
          <NoFavorites />
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: FAV_GRID,
              gap: 10,
              marginTop: 14,
            }}
          >
            {favs.map((row) => {
              const { f, price, tier, old, updatedAt } = row;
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
                    data-testid="favorite-row"
                    onClick={() => locate(f)}
                    title={m.sheet_locate_aria({ station: f.name })}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}
                  >
                    <BrandAvatar label={f.name} init={f.init} size={40} fontSize={TYPE.text} />
                    <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                      <div
                        style={{
                          fontSize: TYPE.name,
                          fontWeight: 700,
                          color: C.ink,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {f.name}
                      </div>
                      <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }}>
                        <Facts row={row} />
                      </div>
                      {old && <OldPriceAge ago={updatedAt ? agoLabel(updatedAt) : null} />}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div
                        style={{
                          font: mono(700, TYPE.lead),
                          color: price == null || old ? C.mut : priceInk[tier],
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {price != null ? `${fmtPrice(price)} €` : '—'}
                      </div>
                      {price != null && <PriceNote price={row} />}
                      <div style={{ fontSize: TYPE.caps, color: C.mut, whiteSpace: 'nowrap' }}>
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
                fontSize: TYPE.fact,
                color: C.mut,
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

/** « Recommended » = best price / distance trade-off */
function SortChips({ sort, onSort }: { sort: FavSort; onSort: (sort: FavSort) => void }) {
  const { hasKnownPos } = useApp();
  const desktop = useIsDesktop();
  const sorts: [FavSort, string][] = [
    ['recommended', m.favorites_sort_recommended()],
    ['price', m.favorites_sort_price()],
    ['distance', m.favorites_sort_distance()],
  ];
  return (
    <div style={{ display: 'flex', gap: desktop ? 4 : 8 }}>
      {sorts.map(([k, label]) => {
        const active = sort === k;
        const disabled = k === 'distance' && !hasKnownPos;
        return (
          <button
            key={k}
            className="press"
            onClick={disabled ? undefined : () => onSort(k)}
            aria-pressed={active}
            disabled={disabled}
            aria-label={disabled ? m.favorites_sort_distance_unavailable_aria() : undefined}
            title={disabled ? m.favorites_sort_distance_unavailable_aria() : undefined}
            style={{
              ...sortChipStyle(active),
              flexShrink: 0,
              ...(disabled ? { opacity: 0.4, cursor: 'default' } : null),
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** What is known of a favorite besides its price, in short */
function Facts({ row }: { row: FavoriteRow }) {
  const app = useApp();
  const desktop = useIsDesktop();
  const { live, price, old, updatedAt, outOfStock, distKm, estimated } = row;
  const status = live ? stationOpenStatus(live, new Date(app.hoursAt)) : null;
  const ago = updatedAt ? agoLabel(updatedAt) : null;
  // A price of the day needs no date
  const dated = updatedAt != null && app.hoursAt - Date.parse(updatedAt) >= DAY_MS;
  const facts = [
    app.hasKnownPos ? distLabel(distKm, estimated) : undefined,
    status ? openStatusShort(status) : undefined,
    outOfStock
      ? m.favorites_out_of_stock()
      : desktop
        ? undefined
        : ago && dated && !old
          ? m.sheet_updated_ago({ ago })
          : !ago && price == null
            ? m.favorites_tap_to_load()
            : undefined,
  ].filter(Boolean);
  return (
    <>
      {/* The line breaks between two facts, not inside one */}
      {facts.map((fact, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          <span style={{ whiteSpace: 'nowrap' }}>{fact}</span>
        </Fragment>
      ))}
    </>
  );
}

function NoFavorites() {
  const app = useApp();
  return (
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
        style={{ fontSize: TYPE.name, fontWeight: 700, color: C.body, ['--stagger' as string]: '90ms' }}
      >
        {m.favorites_empty_title()}
      </span>
      <span
        className="enter-up"
        style={{
          fontSize: TYPE.text,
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
          ...accentPill(TYPE.name, '11px 22px'),
          marginTop: 6,
          ['--stagger' as string]: '270ms',
        }}
      >
        {m.favorites_explore_map()}
      </button>
    </div>
  );
}

/** In a window: the favorites in the panel, over a map of them */
function FavoritesOnMap({
  favs,
  sortChips,
  locate,
}: {
  favs: FavoriteRow[];
  sortChips: ReactNode;
  locate: (f: FavoriteStation) => void;
}) {
  const app = useApp();
  const page = app.screen === 'detail';
  const { panelRef, panelInset } = usePanelInset(true, page);
  const lowest = lowestFavoriteCents(favs);

  // A page needs its station: one in memory, or one the source gives by id.
  // For the others the map goes and loads the area.
  const opens = ({ f, live }: FavoriteRow) => {
    if (live || app.stations.others?.some((s) => s.id === f.id)) return true;
    const country = app.sourceId === 'demo' ? null : stationCountry(f.id);
    return country != null && !isOffline() && getProviders(country).stations.getStationsByIds != null;
  };
  const open = (row: FavoriteRow) => (opens(row) ? app.openStation(row.f.id) : locate(row.f));

  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' }}>
      <FavoritesMap rows={favs} leftInset={panelInset} onOpen={open} />
      <StagePanel
        panelRef={panelRef}
        testId="favorites-panel"
        hug={!page}
        page={page}
        header={
          <div
            style={{
              height: 57,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '0 12px 0 20px',
            }}
          >
            <h1 style={{ ...display(TYPE.title), flex: 1, margin: 0 }}>{m.favorites_title()}</h1>
            <FuelButton
              style={{
                fontSize: TYPE.text,
                fontWeight: 700,
                height: 34,
                padding: '0 13px',
                borderRadius: 18,
                whiteSpace: 'nowrap',
                background: C.accent,
                color: C.onAccent,
              }}
            />
          </div>
        }
      >
        {favs.length === 0 ? (
          <NoFavorites />
        ) : (
          <>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px 6px',
                padding: '12px 20px 6px',
              }}
            >
              <span style={{ ...kicker(), whiteSpace: 'nowrap' }}>
                {m.favorites_count({ count: favs.length })}
              </span>
              {sortChips}
            </div>
            <div
              style={{
                minHeight: 0,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                padding: '0 8px 12px',
              }}
            >
              {favs.map((row) => (
                <PanelRow
                  key={row.f.id}
                  row={row}
                  lowest={lowest}
                  selected={page && app.detailId === row.f.id}
                  label={
                    opens(row)
                      ? m.sheet_open_station_aria({ station: row.f.name })
                      : m.sheet_locate_aria({ station: row.f.name })
                  }
                  onOpen={() => open(row)}
                />
              ))}
            </div>
          </>
        )}
      </StagePanel>
    </div>
  );
}

function PanelRow({
  row,
  lowest,
  selected,
  label,
  onOpen,
}: {
  row: FavoriteRow;
  lowest: number | null;
  selected: boolean;
  label: string;
  onOpen: () => void;
}) {
  const app = useApp();
  const { f, price, tier, old, updatedAt } = row;
  const delta = price != null && lowest != null ? (priceCents(price) - lowest) / 100 : 0;
  const age = old && updatedAt ? agoLabel(updatedAt) : null;
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', ...panelRowStyle(selected) }}>
      <button
        data-station-id={f.id}
        data-opens-station={f.id}
        data-testid="favorite-row"
        onClick={onOpen}
        title={label}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flex: 1,
          minWidth: 0,
          padding: '6px 4px 6px 12px',
        }}
      >
        <BrandAvatar label={f.name} init={f.init} size={38} fontSize={TYPE.text} />
        <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
          <div
            style={{
              fontSize: TYPE.name,
              fontWeight: 700,
              color: C.ink,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {f.name}
          </div>
          <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 1 }}>
            <Facts row={row} />
          </div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div
            style={{
              font: mono(700, TYPE.lead),
              color: price == null || old ? C.mut : priceInk[tier],
              whiteSpace: 'nowrap',
            }}
          >
            {price != null ? `${fmtPrice(price)} €` : '—'}
          </div>
          {price != null && <PriceNote price={row} />}
          {(age || (!old && delta > 0)) && (
            <div style={{ ...priceTag, color: age ? C.warn : C.mut }}>
              {age ?? m.sheet_row_delta({ delta: fmtPrice(delta) })}
            </div>
          )}
        </div>
      </button>
      <button
        onClick={() => app.toggleFavorite(f)}
        aria-label={m.favorites_remove_aria({ station: f.name })}
        title={m.favorites_remove_aria({ station: f.name })}
        style={{
          width: 44,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Star filled color={C.accent} size={15} />
      </button>
    </div>
  );
}
