import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  C,
  TYPE,
  accentPill,
  chipStyle,
  display,
  kicker,
  mono,
  panelRowStyle,
  priceInk,
  priceTag,
  twoLines,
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
import { openStatusShort } from '../lib/labels';
import { favoriteRows, lowestFavoriteCents, type FavoriteRow } from '../lib/favoriteRows';
import { SHEET_WIDTH, useIsDesktop, usePanelInset, useSideways } from '../lib/layout';
import { forgetListPlace, keepListPlace, listPlace } from '../lib/listPlace';
import PriceNote from '../components/PriceNote';
import { m } from '../paraglide/messages.js';
import { DAY_MS } from '../lib/priceAge';
import { stationOpenStatus } from '../lib/hours';
import DottedLine from '../components/DottedLine';
import BrandAvatar from '../components/BrandAvatar';
import Chip from '../components/Chip';
import FavoritesMap from '../components/FavoritesMap';
import FuelButton from '../components/FuelButton';
import StagePanel from '../components/StagePanel';
import Star from '../components/Star';

/**
 * Favorites — the user's pinned stations (★ on a station detail or on the map
 * card). Favorites are stored as snapshots so they render even when their
 * area isn't loaded. The price cell reads the live area when it covers the
 * favorite and the compact favorite-price store otherwise — favorites in two
 * different cities, or two different countries, show their prices side by
 * side, each with an honest age. A row opens the station's page: over the
 * screen on a phone, beside the list in a window.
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

  // A page needs its station: one in memory, or one the source gives by id.
  // For the others the map goes and loads the area.
  const opens = ({ f, live }: FavoriteRow) => {
    if (live || app.stations.others?.some((s) => s.id === f.id)) return true;
    const country = app.sourceId === 'demo' ? null : stationCountry(f.id);
    return country != null && !isOffline() && getProviders(country).stations.getStationsByIds != null;
  };
  const open = (row: FavoriteRow) => {
    if (!opens(row)) return locate(row.f);
    if (scrollRef.current) keepListPlace('favorites', scrollRef.current.scrollTop);
    app.openStation(row.f.id);
  };
  const openLabel = (row: FavoriteRow) =>
    opens(row)
      ? m.sheet_open_station_aria({ station: row.name })
      : m.sheet_locate_aria({ station: row.name });

  const scrollRef = useRef<HTMLDivElement>(null);
  const [startAt] = useState(() => listPlace('favorites')?.scrollTop ?? 0);
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = startAt;
  }, [startAt]);
  useEffect(forgetListPlace, []);

  const sortChips = <SortChips sort={effectiveFavSort(sort, originKnown)} onSort={setSort} />;
  const lowest = lowestFavoriteCents(favs);

  if (desktop) return <FavoritesOnMap {...{ favs, lowest, sortChips, open, openLabel, opens }} />;

  return (
    <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <div
        style={{
          padding: 'calc(8px + var(--safe-top)) 0 18px',
          maxWidth: SHEET_WIDTH,
          margin: '0 auto',
        }}
      >
        <Head />
        {favs.length === 0 ? (
          <NoFavorites />
        ) : (
          <>
            <CountAndSort count={favs.length}>{sortChips}</CountAndSort>
            <div style={{ padding: '0 8px' }}>
              {favs.map((row) => (
                <Row
                  key={row.f.id}
                  row={row}
                  lowest={lowest}
                  label={openLabel(row)}
                  onOpen={() => open(row)}
                  opens={opens(row)}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Head() {
  const desktop = useIsDesktop();
  return (
    <div
      style={{
        height: 57,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: desktop ? '0 12px 0 20px' : '0 20px',
      }}
    >
      <h1 style={{ ...display(TYPE.title), flex: 1, margin: 0 }}>{m.favorites_title()}</h1>
      <FuelButton style={chipStyle('large', true)} />
    </div>
  );
}

function CountAndSort({ count, children }: { count: number; children: ReactNode }) {
  return (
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
      <span style={{ ...kicker(), whiteSpace: 'nowrap' }}>{m.favorites_count({ count })}</span>
      {children}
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
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: desktop ? 4 : 8 }}>
      {sorts.map(([k, label]) => {
        const active = sort === k;
        const disabled = k === 'distance' && !hasKnownPos;
        return (
          <Chip
            key={k}
            size="small"
            on={active}
            onClick={() => onSort(k)}
            disabled={disabled}
            title={disabled ? m.favorites_sort_distance_unavailable_aria() : undefined}
          >
            {label}
          </Chip>
        );
      })}
    </div>
  );
}

/** What is known of a favorite besides its price, in short. A row that opens
    no page loads its area instead, and says so. */
function Facts({ row, opens }: { row: FavoriteRow; opens: boolean }) {
  const app = useApp();
  const { live, price, old, updatedAt, outOfStock, notSold, distKm, estimated } = row;
  const status = live ? stationOpenStatus(live, new Date(app.hoursAt)) : null;
  const ago = updatedAt ? agoLabel(updatedAt) : null;
  // A price of the day needs no date
  const dated = updatedAt != null && app.hoursAt - Date.parse(updatedAt) >= DAY_MS;
  const facts = [
    app.hasKnownPos ? distLabel(distKm, estimated) : undefined,
    status ? openStatusShort(status) : undefined,
    outOfStock
      ? m.favorites_out_of_stock()
      : ago && dated && !old
        ? m.sheet_updated_ago({ ago })
        : notSold
          ? m.detail_fuel_not_sold()
          : price != null
            ? undefined
            : opens
              ? m.favorites_no_price()
              : m.favorites_tap_to_load(),
  ].filter(Boolean);
  return <DottedLine gap={10}>{facts}</DottedLine>;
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
          ...accentPill(),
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
  lowest,
  sortChips,
  open,
  openLabel,
  opens,
}: {
  favs: FavoriteRow[];
  lowest: number | null;
  sortChips: ReactNode;
  open: (row: FavoriteRow) => void;
  openLabel: (row: FavoriteRow) => string;
  opens: (row: FavoriteRow) => boolean;
}) {
  const app = useApp();
  const page = app.screen === 'detail';
  const { panelRef, panelInset } = usePanelInset(true, page);
  const sideways = useSideways();

  return (
    <div className="map-stage" style={{ position: 'relative', flex: 1, minHeight: 0 }}>
      <FavoritesMap rows={favs} leftInset={panelInset} onOpen={open} />
      <StagePanel
        panelRef={panelRef}
        testId="favorites-panel"
        hug={!page}
        page={page}
        header={<Head />}
      >
        {favs.length === 0 ? (
          <NoFavorites />
        ) : (
          <>
            <CountAndSort count={favs.length}>{sortChips}</CountAndSort>
            <div
              style={{
                minHeight: 0,
                // On a phone held sideways the whole panel scrolls (StagePanel)
                ...(sideways ? null : { overflowY: 'auto', overscrollBehavior: 'contain' }),
                padding: '0 8px 12px',
              }}
            >
              {favs.map((row) => (
                <Row
                  key={row.f.id}
                  row={row}
                  lowest={lowest}
                  selected={page && app.detailId === row.f.id}
                  label={openLabel(row)}
                  onOpen={() => open(row)}
                  opens={opens(row)}
                />
              ))}
            </div>
          </>
        )}
      </StagePanel>
    </div>
  );
}

function Row({
  row,
  lowest,
  selected = false,
  label,
  onOpen,
  opens,
}: {
  row: FavoriteRow;
  lowest: number | null;
  /** Its page stands beside the list */
  selected?: boolean;
  label: string;
  onOpen: () => void;
  /** See `Facts` */
  opens: boolean;
}) {
  const app = useApp();
  const { f, name, price, tier, old, updatedAt } = row;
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
        {/* The base is in the text's own size: enlarged, the price goes under */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0 12px', flex: 1, minWidth: 0 }}>
          <div style={{ flex: '1 1 5em', minWidth: 0, textAlign: 'left' }}>
            <div
              style={{
                fontSize: TYPE.name,
                fontWeight: 700,
                color: C.ink,
                ...twoLines,
              }}
            >
              {name}
            </div>
            <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 1 }}>
              <Facts row={row} opens={opens} />
            </div>
          </div>
          <div style={{ marginLeft: 'auto', textAlign: 'right', flexShrink: 0 }}>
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
        </div>
      </button>
      <button
        onClick={() => app.toggleFavorite(f)}
        aria-label={m.favorites_remove_aria({ station: name })}
        title={m.favorites_remove_aria({ station: name })}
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
