import Chip from './Chip';
import { stationPageOnRoute } from './NavBar';
import { useApp } from '../state/store';
import { useForcedOffline, useIsOnline } from '../lib/connectivity';
import { countriesLabel } from '../lib/labels';
import { m } from '../paraglide/messages.js';
import { C, TYPE } from '../theme';

/**
 * Standing notice when the stations on screen could not be refreshed: the app
 * keeps showing what it has and owns up to why, with a manual retry (the
 * store also revalidates on its own when connectivity returns).
 *
 * With « Force offline mode » on (Settings › Offline data) the notice stands
 * from the moment the switch flips — the mode is why nothing will refresh, so
 * it must not wait for a failed attempt to say so — and the retry is dropped:
 * an attempt cannot succeed while the switch holds, the way out is Settings.
 */
export default function FallbackBanner() {
  // A polite status, not an alert: the stations on screen stay usable, so the
  // notice waits for the screen reader to finish its sentence rather than
  // cutting it off. The region is mounted from the start and empty until
  // there is something to say — one inserted together with its text is not
  // announced by several screen readers. Empty, it takes no room in the column.
  return (
    <div role="status" className="app-bar" style={{ flexShrink: 0, zIndex: 40 }}>
      <FallbackNotice />
    </div>
  );
}

function FallbackNotice() {
  const app = useApp();
  const online = useIsOnline();
  const forced = useForcedOffline();
  const { stations, screen, prevScreen } = app;
  if (screen === 'onboarding') return null;
  if (!forced && stations.lastError == null) return null;
  // With nothing loaded there is no price to warn about, and the zone already
  // says what failed, with its own retry (ZoneEmpty)
  if (!forced && screen === 'map' && stations.data.length === 0) return null;

  // The failure kind was recorded when the fetch failed; the live `offline`
  // reading covers connectivity lost since then.
  const offline = !online || stations.lastError === 'offline';
  // This is about the stations of the map: a trip says itself what its own
  // stations lack, with a retry that asks for them
  const onTrip =
    screen === 'route' ||
    screen === 'routeSetup' ||
    (screen === 'detail' && stationPageOnRoute(prevScreen));
  if (onTrip && !forced && !offline) return null;
  return (
    <div
      data-testid="fallback-banner"
      style={{
        background: C.warnSoft,
        borderBottom: `1px solid ${C.warnBorder30}`,
        color: C.warnText,
        fontSize: TYPE.fact,
        fontWeight: 600,
        padding: 'calc(8px + var(--safe-top)) 14px 8px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexShrink: 0,
        zIndex: 40,
      }}
    >
      <span style={{ flex: 1 }}>
        {forced
          ? m.banner_forced_offline()
          : offline
            ? m.banner_offline()
            : stations.missing
              ? m.banner_source_missing({ countries: countriesLabel(stations.missing) })
              : m.banner_source_down()}
      </span>
      {!forced && (
        <Chip size="small" onClick={() => app.reloadStations()}>
          {m.banner_retry()}
        </Chip>
      )}
    </div>
  );
}
