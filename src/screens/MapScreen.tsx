import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { C } from '../theme';
import { SERVICE_TAGS } from '../data/types';
import { geoNoticeLabel } from '../lib/labels';
import { forgetListPlace, listPlace } from '../lib/listPlace';
import { useIsDesktop, usePanelInset, useStationBeside } from '../lib/layout';
import FuelButton from '../components/FuelButton';
import { m } from '../paraglide/messages.js';
import { useApp, selectGeoNotice, selectVisible, selectZoneHasList } from '../state/store';
import MapCanvas from '../components/MapCanvas';
import MapSheet from '../components/MapSheet';
import ZonePanel from '../components/ZonePanel';
import PlaceSearch from '../components/PlaceSearch';
import StagePanel from '../components/StagePanel';
import Settings from './Settings';
import WhatsNewButton from '../components/WhatsNewButton';

/** The map's floating controls never grow past this: a search field stretched
    across a tablet is unreadable, and the width belongs to the map */
const OVERLAY_MAX_WIDTH = 460;

export default function MapScreen() {
  const app = useApp();
  const desktop = useIsDesktop();

  // Desktop keeps the map mounted under the fiche: /station/:id renders in
  // the same floating slot the zone panel uses, over the LIVE map — never a
  // page of its own that would unmount Leaflet on every open/close.
  const fiche = desktop && app.screen === 'detail';
  // With the room for it, the page stands beside the list
  const beside = useStationBeside() && fiche;
  // Settings take the same slot, alone
  const settings = desktop && app.screen === 'settings';

  const visible = selectVisible(app);
  const nbVisible = visible.length;

  // An empty zone, or a single station, has no list under its card, which is
  // then the whole of the panel's content. The slot hugs it instead of stretching to the bottom
  // edge: a full-height pane of glass around one block reads as broken, and
  // the map has to show through where the void would have been. The fiche
  // keeps the full height; it is a long document that scrolls.
  const hasList = selectZoneHasList(app);
  const hugPanel = !fiche && !settings && !hasList;

  const filtersActive =
    SERVICE_TAGS.some((t) => app.serviceTags[t]) || app.brandSel.length > 0;

  const geoNotice = selectGeoNotice(app);

  // The sheet overlays the stage; the map keeps the FULL stage size at all
  // times (a sheet growing/shrinking must never resize Leaflet — that moves
  // the view under the user). Only the controls riding the map's bottom edge
  // (recenter button, pills, attribution) slide up with the collapsed sheet.
  // On desktop the panel floats over the map's left edge instead: Leaflet
  // keeps the full stage there too, and the LEFT inset does what the bottom
  // one does on a phone — auto-fits land the zone in the visible part.
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageH, setStageH] = useState(0);
  const [sheetInset, setSheetInset] = useState(0);
  // Open state lives here so the map can dim & close the sheet on tap. It
  // starts open on the way back from a station picked in the list
  const [returnPlace] = useState(listPlace);
  const [sheetOpen, setSheetOpen] = useState(returnPlace != null);
  useEffect(forgetListPlace, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStageH(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The floating panel's real width, measured so the map knows how much of
  // its left edge is covered (lib/layout, shared with the route screen). The
  // slot remounts when the fiche replaces the zone (keyed below) — the
  // remeasure key makes the observer follow the new node.
  const { panelRef, panelInset } = usePanelInset(desktop, fiche);

  const onCollapsedHeight = useCallback((h: number) => setSheetInset(h), []);

  // In a window the chips stand in the panel, and share its width
  const chipBase = {
    fontSize: 13,
    borderRadius: 18,
    whiteSpace: 'nowrap' as const,
    pointerEvents: 'auto' as const,
    ...(desktop
      ? { height: 34, padding: '0 13px', display: 'flex', alignItems: 'center' }
      : { padding: '8px 14px' }),
  };

  const controls = (
    <>
      <FuelButton
        style={{ ...chipBase, background: C.accent, color: C.onAccent, fontWeight: 700 }}
      />
      <button
        className="press"
        onClick={() => app.setMapSheet('filters')}
        title={m.filters_title()}
        style={{
          ...chipBase,
          background: C.surface2,
          color: C.body,
          fontWeight: 500,
          border: `1px solid ${C.border09}`,
        }}
      >
        {m.map_radius_chip({ km: app.radius })}
      </button>
      <button
        className="press"
        onClick={() => app.setMapSheet('filters')}
        aria-label={m.map_filters_aria({ count: nbVisible })}
        title={m.filters_title()}
        style={{
          ...chipBase,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: C.surface2,
          color: C.body,
          fontWeight: 500,
          border: `1px solid ${filtersActive ? C.accent : C.border09}`,
          marginLeft: desktop ? 'auto' : undefined,
          transition: 'border-color .25s var(--ease-snap)',
        }}
      >
        {filtersActive && (
          <span
            style={{ width: 6, height: 6, borderRadius: '50%', background: C.accent, flexShrink: 0 }}
          />
        )}
        {/* The panel says how many right under */}
        {desktop ? m.filters_title() : m.map_filters_chip({ count: nbVisible })}
      </button>
    </>
  );

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        ref={stageRef}
        style={{
          position: 'relative',
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          overflow: 'hidden',
          background: C.mapBg,
        }}
      >
        {/* Settings and a station page bring their own title */}
        {!fiche && !settings && <h1 className="sr-only">{m.nav_map()}</h1>}
        {/* Map area — always the full stage; the sheet (phone) and the
            floating panel (desktop) overlay it */}
        <div style={{ position: 'absolute', inset: 0 }}>
          <MapCanvas
            bottomInset={desktop ? 0 : sheetInset}
            leftInset={desktop ? panelInset : 0}
          />

          {/* The phone's top controls, a column under its status bar; a window
              has them at the top of the panel. 1010: they cover the map's
              floating controls (1000) and stay under the scrim (1050) and
              the sheets. */}
          {!desktop && (
            <div
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                top: 'calc(14px + var(--safe-top))',
                maxWidth: OVERLAY_MAX_WIDTH,
                zIndex: 1010,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                pointerEvents: 'none',
              }}
            >
              <PlaceSearch />

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {controls}
                {/* Unread news: pushed to the row's far end, away from the
                    thumb's way to the chips */}
                <div style={{ marginLeft: 'auto', display: 'flex' }}>
                  <WhatsNewButton size={36} />
                </div>
              </div>

              {/* On desktop this notice lives at the bottom of the side rail —
                  app-level state, not a map control */}
              {geoNotice && (
                <div style={{ display: 'flex' }}>
                  <button
                    onClick={() => app.requestGeolocation()}
                    style={{
                      ...chipBase,
                      fontWeight: 600,
                      background: C.surface2,
                      color: C.accent,
                      border: `1px solid ${C.border09}`,
                      whiteSpace: 'normal',
                      textAlign: 'left',
                    }}
                  >
                    {geoNoticeLabel(geoNotice)}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Desktop: the zone, and the page of the station picked in it */}
        {desktop && (
          <StagePanel
            panelRef={panelRef}
            testId="zone-panel"
            hug={hugPanel}
            page={fiche}
            alone={settings ? <Settings /> : undefined}
            header={
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '16px 16px 10px' }}>
                <PlaceSearch />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{controls}</div>
              </div>
            }
            // Nothing to list above a page: the zone gives its share of the
            // panel back rather than leaving a gap over it
            stackedFlex={hasList ? undefined : '0 0 auto'}
          >
            {/* Beside a page the card is kept when it is all there is */}
            <ZonePanel listOnly={fiche && (hasList || !beside)} />
          </StagePanel>
        )}

        {/* List open → the visible map dims and a tap on it closes the sheet.
            Phone only: the floating panel never needs pulling up. */}
        {!desktop && sheetOpen && (
          <button
            onClick={() => setSheetOpen(false)}
            aria-label={m.map_close_list()}
            className="sheet-swap"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1050,
              background: C.scrimSoft,
              cursor: 'pointer',
            }}
          />
        )}

        {/* Bottom sheet — swipe it (card, list at top, or handle) or tap the handle */}
        {!desktop && (
          <MapSheet
            stageH={stageH}
            onCollapsedHeight={onCollapsedHeight}
            expanded={sheetOpen}
            onExpandedChange={setSheetOpen}
            listScrollTop={returnPlace?.scrollTop}
          />
        )}
      </div>
    </div>
  );
}
