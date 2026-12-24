import type { ReactNode, RefObject } from 'react';
import { C, floatingPanelGlass, floatingPanelSlot } from '../theme';
import { PANEL_GAP, PANEL_WIDTH, STATION_PAGE_WIDTH, useSideways, useStationBeside } from '../lib/layout';
import { useApp } from '../state/store';
import StationDetail from '../screens/StationDetail';

/**
 * A window's floating glass panel: a header, a list, and the page of the
 * station picked in it. The page stands beside the list, or under it in a
 * narrower window, so the next station is one click away while its details
 * are read. On a phone held sideways it takes the whole panel, and the header
 * scrolls with the list.
 */
export default function StagePanel({
  panelRef,
  testId,
  hug,
  page,
  header,
  divider = true,
  stackedFlex = '0 1 38%',
  children,
  footer,
  alone,
}: {
  panelRef: RefObject<HTMLDivElement>;
  testId: string;
  /** As tall as its content, where that is less than the window */
  hug: boolean;
  /** A station page is open */
  page: boolean;
  header: ReactNode;
  /** A line between the header and the content */
  divider?: boolean;
  /** The list's share of the height when the page is under it */
  stackedFlex?: string;
  children: ReactNode;
  /** Stays on the bottom edge of the list, whatever scrolls above it. A page
      under the list has that edge. */
  footer?: ReactNode;
  /** Shown in place of all the rest */
  alone?: ReactNode;
}) {
  const app = useApp();
  const beside = useStationBeside() && page;
  const sideways = useSideways();
  const over = page && sideways;
  const stacked = page && !beside && !over;
  const foot = footer && !stacked && (
    <div
      style={{
        flexShrink: 0,
        padding: sideways ? '10px 16px 12px' : '14px 18px 18px',
        borderTop: `1px solid ${C.border}`,
      }}
    >
      {footer}
    </div>
  );
  return (
    <div
      ref={panelRef}
      data-testid={testId}
      data-panel
      style={{
        ...floatingPanelSlot,
        flexDirection: 'row',
        ...(beside ? { width: `calc(${PANEL_WIDTH} + ${STATION_PAGE_WIDTH}px)` } : null),
        ...(hug ? { bottom: 'auto', maxHeight: `calc(100% - ${PANEL_GAP * 2}px)` } : null),
      }}
    >
      <div aria-hidden style={floatingPanelGlass} />
      {alone ? (
        <div
          style={{
            position: 'relative',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            borderRadius: 18,
            overflow: 'hidden',
          }}
        >
          {alone}
        </div>
      ) : (
        <div
          style={{
            position: 'relative',
            width: PANEL_WIDTH,
            flexShrink: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            // Under the page rather than gone: the list keeps its place
            visibility: over ? 'hidden' : undefined,
          }}
        >
          <div
            data-panel-scroll={sideways || undefined}
            style={
              sideways
                ? { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }
                : { display: 'contents' }
            }
          >
            {/* Above the content: the search's suggestions drop over the list */}
            <div style={{ position: 'relative', zIndex: 1, flexShrink: 0 }}>{header}</div>
            <div
              style={{
                position: 'relative',
                // What the content raises stays under the suggestions
                zIndex: 0,
                flex: '1 1 auto',
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                borderRadius: beside ? '0 0 0 17px' : '0 0 17px 17px',
                borderTop: divider ? `1px solid ${C.border08}` : undefined,
              }}
            >
              <div
                style={{
                  flex: stacked ? stackedFlex : 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {children}
              </div>
              {stacked && (
                <div
                  key={app.detailId ?? 'fiche'}
                  className="sheet-swap"
                  style={{
                    flex: '1 1 62%',
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    borderTop: `1px solid ${C.border12}`,
                  }}
                >
                  <StationDetail />
                </div>
              )}
              {!sideways && foot}
            </div>
          </div>
          {sideways && foot}
        </div>
      )}
      {over && (
        <div
          key={app.detailId ?? 'fiche'}
          className="sheet-swap"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            borderRadius: 18,
          }}
        >
          <StationDetail />
        </div>
      )}
      {beside && (
        <div
          key={app.detailId ?? 'fiche'}
          data-testid="station-beside"
          className="sheet-swap"
          style={{
            position: 'relative',
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            borderRadius: '0 17px 17px 0',
            borderLeft: `1px solid ${C.border12}`,
          }}
        >
          <StationDetail />
        </div>
      )}
    </div>
  );
}
