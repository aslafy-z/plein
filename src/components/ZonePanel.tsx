import { useApp, selectZoneHasList } from '../state/store';
import ZoneCard from './ZoneCard';
import ZoneList from './ZoneList';

/**
 * The zone floating over the map — the DESKTOP arrangement.
 *
 * Same card and same list as the phone's bottom sheet (ZoneCard / ZoneList),
 * minus the gesture. MapScreen owns the slot this fills (position, width,
 * glass surface — see floatingPanelStyle in theme.ts); the panel itself is
 * only the content, transparent over the glass. With a fiche open under the
 * list, `listOnly` drops the leading card: the fiche IS the lead then, and
 * the card would repeat it a few pixels above.
 */
export default function ZonePanel({ listOnly = false }: { listOnly?: boolean }) {
  const app = useApp();
  // The card can be all there is: nothing to lead with (loading, or no station
  // passes the filters), or a single station. MapScreen reads the same selector
  // to let the slot hug that block.
  const hasList = selectZoneHasList(app);

  return (
    <aside
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflowX: 'hidden',
        // The list owns the scroll when there is one; without it the
        // card is all there is, and a short window must still reach its
        // button rather than have it clipped by the panel's overflow.
        overflowY: hasList ? 'hidden' : 'auto',
      }}
    >
      {!listOnly && (
        <div style={{ flexShrink: 0 }}>
          <ZoneCard />
        </div>
      )}
      {hasList && <ZoneList />}
    </aside>
  );
}
