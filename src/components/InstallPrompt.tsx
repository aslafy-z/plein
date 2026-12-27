import { useApp } from '../state/store';
import { askToInstall, dismissInstallBanner, useInstallBanner } from '../state/installOffer';
import { useIsDesktop } from '../lib/layout';
import { m } from '../paraglide/messages.js';
import { C, TYPE, chipStyle } from '../theme';
import CrossIcon from './CrossIcon';

/**
 * Offer to add the app to the home screen — the PHONE arrangement.
 *
 * It used to ride the map's floating control column, tucked under the search
 * field and right-aligned: it covered the map it was offering to install, and
 * once that column was capped so it wouldn't stretch across a window, the chip
 * ended up floating in the middle of nothing. Installing is an app-level offer,
 * not a map control — so it sits with the other app-level notices (a new build
 * available, a data source that fell back) at the top of the screen, in the
 * same bar shape. On desktop the offer lives at the foot of the side menu
 * instead (see SideNav): a window has permanent chrome for it, and a bar
 * across the whole region was the loudest thing on every screen.
 */
export default function InstallPrompt() {
  const app = useApp();
  const desktop = useIsDesktop();
  const due = useInstallBanner();
  // Never during the walkthrough: someone who hasn't seen the map yet has no
  // reason to install anything (same rule as the fallback banner)
  if (desktop || !due || app.screen === 'onboarding') return null;

  return (
    <div
      className="app-bar"
      style={{
        background: C.accentSoft,
        borderBottom: `1px solid ${C.accentBorder}`,
        color: C.body,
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
      <span style={{ flex: 1 }}>{m.install_pitch()}</span>
      {/* The one thing the bar asks for: filled, where the cross stays quiet */}
      <button className="press" onClick={() => void askToInstall()} style={chipStyle('small', true)}>
        {m.install_action()}
      </button>
      <button
        onClick={dismissInstallBanner}
        aria-label={m.install_dismiss_aria()}
        title={m.install_dismiss_aria()}
        className="reach"
        // A small drawing in a box easy to hit; the margins keep the bar as is
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 40,
          height: 40,
          margin: '-6px -10px -6px -4px',
          flexShrink: 0,
        }}
      >
        <CrossIcon color={C.mut} size={14} />
      </button>
    </div>
  );
}
