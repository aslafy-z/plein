import { m } from '../paraglide/messages.js';
import { useApp, selectZoneHasList, selectZoneRows } from '../state/store';
import { keepListPlace } from '../lib/listPlace';
import SheetShell from './SheetShell';
import ZoneCard from './ZoneCard';
import ZoneList from './ZoneList';

/** Rows needed under the card before the first-run pull-up hint is worth it */
const HINT_MIN_ROWS = 2;

/**
 * Bottom sheet over the map — the PHONE arrangement of the zone. Collapsed:
 * the leading station card. Pulling it up reveals the list of the stations in
 * the radius. On a desktop window the same two pieces are docked beside the
 * map instead, always open, with no gesture at all (see ZonePanel).
 *
 * The gesture engine, the snap points and the collapsed-height report live in
 * SheetShell, shared with the route sheet — what belongs here is the zone's
 * content: ZoneCard as the collapsed head, ZoneList as the expanded body, and
 * the first-run hint arming (it needs rows worth revealing).
 */
export default function MapSheet({
  stageH,
  onCollapsedHeight,
  expanded,
  onExpandedChange,
  listScrollTop,
}: {
  /** Height of the map stage the sheet lives in (drives the expanded size) */
  stageH: number;
  /** Reports the collapsed height so the map keeps that strip free */
  onCollapsedHeight: (h: number) => void;
  /** Open state lives in MapScreen (the map overlay needs it too) */
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  /** Where the list starts, on the way back from one of its stations */
  listScrollTop?: number;
}) {
  const app = useApp();
  const rowCount = selectZoneRows(app).length;

  return (
    <SheetShell
      stageH={stageH}
      onCollapsedHeight={onCollapsedHeight}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      hasBody={selectZoneHasList(app)}
      expandAria={m.sheet_expand_aria()}
      collapseAria={m.sheet_collapse_aria()}
      hint={app.sheetHint && rowCount >= HINT_MIN_ROWS}
      onHintConsumed={app.consumeSheetHint}
      header={(handle) => <ZoneCard handle={handle} />}
      body={(scrollerRef, gestures, staticBarGestures) => (
        <ZoneList
          scrollerRef={scrollerRef}
          gestures={gestures}
          staticBarGestures={staticBarGestures}
          onRowPick={(scrollTop) => keepListPlace('zone', scrollTop)}
          initialScrollTop={listScrollTop}
        />
      )}
    />
  );
}
