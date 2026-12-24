import { useEffect, useRef, type DOMAttributes, type MutableRefObject, type Ref } from 'react';
import { C, TYPE, kicker, mono, panelRowStyle, priceInk, priceTag, sortChipStyle } from '../theme';
import type { SheetGestures } from './SheetShell';
import {
  useApp,
  stationName,
  selectVisible,
  selectZoneRows,
  selectRecommended,
  selectPriceRange,
  selectPriceStats,
  effectivePrice,
  stationTier,
  priceCents,
  selectEffectiveSort,
  selectTripOriginKnown,
  selectZoneOutageCount,
} from '../state/store';
import { agoLabel, fmtPrice, distLabel } from '../lib/format';
import { fuelLabel, openStatusShort } from '../lib/labels';
import { prefersReducedMotion } from '../lib/motion';
import PriceNote from './PriceNote';
import { m } from '../paraglide/messages.js';
import { isOldPrice } from '../lib/priceAge';
import { stationOpenStatus } from '../lib/hours';
import BrandAvatar from './BrandAvatar';
import { LogoGlyph } from './Logo';
import { useIsDesktop } from '../lib/layout';

/**
 * Rows that slide in: enough to fill a tall window. Sorting moves the rows, and
 * the browser replays the entrance of each one it moves, seen or not.
 */
const ENTRANCE_ROWS = 30;

/**
 * The stations of the zone under the one its card shows, sorted by effective
 * price (« Best choice », the default), sticker price or distance.
 * A row selects its station on the map (highlighted pin, map pans onto it) —
 * the map ↔ list link.
 *
 * Shared by the two arrangements of the zone: what the phone's bottom sheet
 * expands into, and the body of the panel docked beside the map on desktop.
 * The phone hands its scroller the pointer handlers that let a downward pull
 * from the top of the list take the sheet with it; the panel doesn't drag,
 * so it passes none.
 */
export default function ZoneList({
  scrollerRef,
  gestures,
  staticBarGestures,
  onRowPick,
  initialScrollTop,
}: {
  /** The phone sheet reads the scroll offset to arm its drag-to-close */
  scrollerRef?: Ref<HTMLDivElement>;
  /** Pointer handlers the phone sheet puts on the scroller */
  gestures?: DOMAttributes<HTMLDivElement>;
  /** Pointer handlers the phone sheet puts on the count/sort row — it sits
      above the scroller and scrolls nothing, so it drags the sheet like the
      card does; the panel doesn't drag and passes none */
  staticBarGestures?: SheetGestures;
  /** Called with the scroll of the list when a row is picked */
  onRowPick?: (scrollTop: number) => void;
  /** Where the list starts */
  initialScrollTop?: number;
}) {
  const app = useApp();
  const desktop = useIsDesktop();
  const rows = selectZoneRows(app);
  const reco = selectRecommended(app);
  const range = selectPriceRange(app);
  const stats = selectPriceStats(app);
  // Stations of the zone out of the selected fuel — absent from the rows (an
  // empty pump has no price), so said once under them
  const outageCount = selectZoneOutageCount(app);
  const min = range?.min ?? 0;
  // No trip origin (area out of reach, or no position ever known): rows show
  // no distance — none would start from the user — and « Distance » greys
  // out, since the numbers it would sort on are no longer displayed
  // anywhere. The persisted sort survives untouched for when the origin is
  // known again.
  const tripOrigin = selectTripOriginKnown(app);
  const effectiveSort = selectEffectiveSort(app);

  // The list follows the map: selecting a pin scrolls its row into view —
  // the sheet (phone) already hands us a scroller ref, so tee into it
  const listRef = useRef<HTMLDivElement | null>(null);
  const setScroller = (el: HTMLDivElement | null) => {
    listRef.current = el;
    if (typeof scrollerRef === 'function') scrollerRef(el);
    else if (scrollerRef) (scrollerRef as MutableRefObject<HTMLDivElement | null>).current = el;
  };
  const focusId = app.focusStationId;
  const startAt = useRef(initialScrollTop);
  useEffect(() => {
    const scroller = listRef.current;
    if (!scroller || (!focusId && startAt.current == null)) return;
    // Scroll THE LIST only — scrollIntoView also scrolls every scrollable
    // ancestor, and on the phone that dragged the absolutely-positioned map
    // stage along and cut it at the bottom. Under the collapsed sheet the
    // scroller has no height yet, so the attempt re-runs when it gets one
    // (the sheet expanding) and stops after the first success.
    let pending = true;
    const ro = new ResizeObserver(() => attempt());
    const attempt = () => {
      if (!pending) return;
      // The place the reader left wins over the selected row
      if (startAt.current != null) {
        if (scroller.clientHeight < 60) return;
        scroller.scrollTop = startAt.current;
        startAt.current = undefined;
        pending = false;
        ro.disconnect();
        return;
      }
      if (!focusId) return;
      const row = scroller.querySelector(`[data-station-id="${CSS.escape(focusId)}"]`);
      if (!row || scroller.clientHeight < 60) return;
      const s = scroller.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
      if (r.top < s.top) scroller.scrollBy({ top: r.top - s.top - 8, behavior });
      else if (r.bottom > s.bottom) scroller.scrollBy({ top: r.bottom - s.bottom + 8, behavior });
      pending = false;
      ro.disconnect();
    };
    attempt();
    if (pending) ro.observe(scroller);
    return () => ro.disconnect();
  }, [focusId]);

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        borderTop: `1px solid ${C.border}`,
      }}
    >
      {/* The compact count, then the sort. On one line where the words are
          short enough, on two where they are not: the panel can be 350 px
          wide (PANEL_WIDTH), and « gasolineras » is a long word. */}
      <div
        {...staticBarGestures}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px 6px',
          padding: desktop ? '12px 20px 6px' : '12px 16px 10px',
          ...(staticBarGestures ? { touchAction: 'none', cursor: 'grab' } : null),
        }}
      >
          <h2 data-testid="zone-count" style={{ ...kicker(), whiteSpace: 'nowrap', margin: 0 }}>
          {m.sheet_zone_count_compact({ count: selectVisible(app).length })}
        </h2>
        <div style={{ display: 'flex', gap: 4 }}>
          {(
            [
              ['recommended', m.sheet_sort_recommended()],
              ['price', m.sheet_sort_price()],
              ['distance', m.sheet_sort_distance()],
            ] as const
          ).map(([k, label]) => {
            const active = effectiveSort === k;
            const disabled = k === 'distance' && !tripOrigin;
            return (
              <button
                key={k}
                className="press"
                onClick={disabled ? undefined : () => app.setSort(k)}
                aria-pressed={active}
                disabled={disabled}
                aria-label={disabled ? m.sheet_sort_distance_unavailable_aria() : undefined}
                title={disabled ? m.sheet_sort_distance_unavailable_aria() : undefined}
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
      </div>

      <div
        ref={setScroller}
        data-testid="zone-list"
        {...gestures}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          touchAction: 'pan-y',
          padding: desktop ? '0 8px 12px' : '0 16px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: desktop ? 0 : 8,
        }}
      >
        {rows.map((s, i) => {
          const priceInfo = effectivePrice(s, app.fuel)!;
          const price = priceInfo.value;
          // Shown for what it is, with its age where the others are compared
          const old = isOldPrice(priceInfo, app.fuel, app.hoursAt);
          const isFocus = app.focusStationId === s.id;
          const recommended = reco?.id === s.id;
          const delta = (priceCents(price) - priceCents(min)) / 100;
          const rowStatus = stationOpenStatus(s, new Date(app.hoursAt));
          // Muted, not see-through: the text stays as easy to read as any note
          const shut = rowStatus?.open === false;

          const identity = (
            <>
              <div style={{ display: 'flex', flexShrink: 0, opacity: shut ? 0.5 : undefined }}>
                <BrandAvatar label={s.brand ?? s.name} init={s.init} size={38} fontSize={TYPE.text} />
              </div>
              <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                <div
                  style={{
                    fontSize: TYPE.name,
                    fontWeight: 700,
                    color: shut ? C.mut : C.ink,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {recommended && (
                    <span style={{ display: 'inline-flex', marginRight: 6, verticalAlign: '-2px' }}>
                      <LogoGlyph size={13} color={C.ink} />
                    </span>
                  )}
                  {stationName(app, s)}
                </div>
                <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 1 }}>
                  {[
                    tripOrigin ? distLabel(s.distKm, s.estimated) : undefined,
                    rowStatus ? openStatusShort(rowStatus) : undefined,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
            </>
          );

          const priceBlock = (
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div
                style={{
                  font: mono(700, TYPE.lead),
                  color: old || shut ? C.mut : priceInk[stationTier(app, s, stats)],
                  whiteSpace: 'nowrap',
                }}
              >
                {fmtPrice(price)} €
              </div>
              <PriceNote price={priceInfo} />
              {/* At the displayed precision a zero gap is the same price */}
              {(old || delta > 0) && (
                <div data-testid="row-note" style={{ ...priceTag, color: old ? C.warn : C.mut }}>
                  {old ? agoLabel(priceInfo.updatedAt) : m.sheet_row_delta({ delta: fmtPrice(delta) })}
                </div>
              )}
            </div>
          );

          // The button IS the box — border, background and padding included —
          // so the whole card is the hit target, edge to edge.
          const rowStyle = {
            display: 'flex',
            alignItems: 'center',
            // Two points less on a phone: the longest names hold at 360 px
            gap: desktop ? 12 : 10,
            width: '100%',
            flexShrink: 0,
            ...(desktop
              ? { ...panelRowStyle(isFocus), padding: '6px 12px' }
              : {
                  background: C.card,
                  borderRadius: 14,
                  padding: '11px 14px',
                  border: isFocus ? `1.5px solid ${C.accent}` : `1px solid ${C.border}`,
                }),
            // A fresh zone's rows cascade in (list-enter, styles.css); the
            // stagger caps at 8 so a long list never queues below the fold.
            ['--stagger' as string]: `${Math.min(i, 8) * 30}ms`,
          };

          return (
            <button
              key={s.id}
              // Back on the list, the rows are where they were: no entrance
              className={initialScrollTop == null && i < ENTRANCE_ROWS ? 'list-enter' : undefined}
              data-station-id={s.id}
              data-opens-station={s.id}
              data-testid="zone-row"
              onClick={() => {
                onRowPick?.(listRef.current?.scrollTop ?? 0);
                app.openStation(s.id);
              }}
              // The content names the row: price, distance and status included
              title={m.sheet_open_station_aria({ station: stationName(app, s) })}
              style={rowStyle}
            >
              {identity}
              {priceBlock}
            </button>
          );
        })}
        {outageCount > 0 && (
          <div
            data-testid="zone-outage-count"
            style={{ textAlign: 'center', color: C.mut, fontSize: TYPE.text, padding: '6px 0 2px' }}
          >
            {m.sheet_fuel_out_count({ count: outageCount, fuel: fuelLabel(app.fuel) })}
          </div>
        )}
      </div>
    </div>
  );
}
