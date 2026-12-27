import type { CSSProperties, ReactNode } from 'react';
import { BUTTON_RADIUS, C, TYPE } from '../theme';
import CrossIcon from './CrossIcon';
import { APP_VERSION } from '../lib/appUpdate';
import { m } from '../paraglide/messages.js';
import { LogoGlyph, Wordmark } from './Logo';
import LocateIcon from './LocateIcon';
import { UnreadDot, WhatsNewGlyph } from './WhatsNewButton';
import { geoNoticeLabel } from '../lib/labels';
import { useSideways } from '../lib/layout';
import { askToInstall, dismissInstallBanner, useInstallBanner } from '../state/installOffer';
import { selectGeoNotice, useApp } from '../state/store';
import { TABS, TabIcon, stationPageOnRoute, tabIsActive, tabLabel, tabTarget } from './NavBar';

/** One shape for the whole menu: a picto over a word. « Configuració » is the
    longest of the five languages, and sets the width. */
const itemStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 5,
  width: 76,
  height: 58,
  borderRadius: BUTTON_RADIUS,
  fontSize: TYPE.caps,
  lineHeight: 1.1,
  cursor: 'pointer',
  transition: 'background .25s var(--ease-snap), color .25s var(--ease-snap)',
};

/**
 * What the app has to say, at the foot of the menu: the same shape as a
 * section, the whole sentence in its tooltip and its accessible name, and a ✕
 * in its corner when it can be put away.
 */
function Notice({
  icon,
  word,
  sentence,
  color,
  onClick,
  onDismiss,
  dismissAria,
}: {
  icon: ReactNode;
  word: string;
  sentence: string;
  color: string;
  onClick: () => void;
  onDismiss?: () => void;
  dismissAria?: string;
}) {
  return (
    <div style={{ position: 'relative' }}>
      <button
        className="press"
        onClick={onClick}
        title={sentence}
        aria-label={sentence}
        style={{ ...itemStyle, color, fontWeight: 700 }}
      >
        <span style={{ position: 'relative', display: 'flex' }}>{icon}</span>
        {word}
      </button>
      {onDismiss && (
        <button
          onClick={onDismiss}
          aria-label={dismissAria}
          title={dismissAria}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: 24,
            height: 24,
            display: 'grid',
            placeItems: 'center',
            cursor: 'pointer',
          }}
        >
          <CrossIcon color={C.mut} size={10} />
        </button>
      )}
    </div>
  );
}

/**
 * Desktop navigation: a narrow menu down the side, always visible, that
 * leaves the width to the map.
 *
 * Its foot carries what a window has room for at the level of the app: unread
 * What's new (a gift on the phone's map), the position notice, the install
 * offer (a full-width banner on a phone), and the running version. Nothing of
 * this covers the map.
 */
export default function SideNav() {
  const app = useApp();

  const geoNotice = selectGeoNotice(app);
  const installDue = useInstallBanner();
  const sideways = useSideways();
  // A station page opens inside one of the tabs, which stays lit
  const shown =
    app.screen !== 'detail'
      ? app.screen
      : stationPageOnRoute(app.prevScreen)
        ? 'route'
        : app.prevScreen === 'favs'
          ? 'favs'
          : 'map';

  return (
    <nav
      style={{
        // Clear of a notch on the left
        width: 'calc(84px + env(safe-area-inset-left, 0px))',
        boxSizing: 'border-box',
        flexShrink: 0,
        background: C.navBg,
        borderRight: `1px solid ${C.border}`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        padding: '14px 3px 12px calc(3px + env(safe-area-inset-left, 0px))',
        // A short window still reaches the foot
        overflowY: 'auto',
        scrollbarWidth: 'none',
      }}
    >
      {/* The logo doubles as the way home, as it does on any website */}
      <button
        onClick={() => app.go('map')}
        aria-label={m.nav_home_aria()}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 1,
          flexShrink: 0,
          alignSelf: 'stretch',
          margin: '0 13px 10px',
          padding: '2px 0 16px',
          borderBottom: `1px solid ${C.border12}`,
          cursor: 'pointer',
        }}
      >
        <LogoGlyph size={24} />
        <Wordmark fontSize={16} />
      </button>

      {TABS.map((tab) => {
        const active = tabIsActive(tab, shown);
        return (
          <button
            key={tab}
            className="press"
            onClick={() => app.go(tabTarget(tab, app.routeReady))}
            aria-current={active ? 'page' : undefined}
            style={{
              ...itemStyle,
              // Lower before the menu has to scroll, never under a finger's size
              flexShrink: sideways ? 1 : 0,
              minHeight: 48,
              background: active ? C.accentSoft : 'transparent',
              color: active ? C.accent : C.mut,
              fontWeight: active ? 700 : 600,
            }}
          >
            <TabIcon tab={tab} color={active ? C.accent : C.mut} size={17} />
            {tabLabel(tab)}
          </button>
        );
      })}

      <div
        style={{
          marginTop: 'auto',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          paddingTop: 16,
          flexShrink: 0,
        }}
      >
        {app.whatsNew.length > 0 && (
          <Notice
            icon={
              <>
                <WhatsNewGlyph size={18} color={C.accent} />
                <UnreadDot style={{ position: 'absolute', top: -3, left: -7 }} />
              </>
            }
            word={m.whatsnew_title()}
            sentence={m.whatsnew_button_aria()}
            color={C.accent}
            onClick={() => app.setWhatsNewOpen('unread')}
            onDismiss={() => app.dismissWhatsNew()}
            dismissAria={m.whatsnew_dismiss_aria()}
          />
        )}

        {geoNotice && (
          <Notice
            icon={
              <LocateIcon
                color={geoNotice === 'locating' ? C.mut : C.warn}
                dot={false}
                size={17}
                spinning={geoNotice === 'locating'}
              />
            }
            word={m.settings_location_section()}
            sentence={geoNoticeLabel(geoNotice)}
            color={geoNotice === 'locating' ? C.mut : C.warn}
            onClick={() => app.requestGeolocation()}
          />
        )}

        {installDue && (
          <Notice
            icon={<InstallIcon />}
            word={m.nav_install()}
            sentence={m.install_pitch()}
            color={C.accent}
            onClick={() => void askToInstall()}
            onDismiss={dismissInstallBanner}
            dismissAria={m.install_dismiss_aria()}
          />
        )}

        <div
          style={{
            width: 76,
            fontSize: TYPE.note,
            color: C.mut,
            textAlign: 'center',
            overflowWrap: 'anywhere',
            marginTop: 6,
          }}
        >
          v{APP_VERSION}
        </div>
      </div>
    </nav>
  );
}

function InstallIcon() {
  return (
    <svg viewBox="0 0 16 16" width={17} height={17} aria-hidden>
      <path
        d="M8 2v7.5M4.8 6.6 8 9.8l3.2-3.2M2.5 13.5h11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
