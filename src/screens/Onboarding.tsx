import { useEffect, useState } from 'react';
import { useApp } from '../state/store';
import { C, ctaStyle, display, BUTTON_RADIUS } from '../theme';
import { ALL_FUELS, type FuelId } from '../data/types';
import { fuelLabel } from '../lib/labels';
import { useIsDesktop } from '../lib/layout';
import { m } from '../paraglide/messages.js';
import { LogoLockup } from '../components/Logo';
import { userDotHtml } from '../lib/userDot';
import { preloadBasemap } from '../lib/tiles';

export default function Onboarding() {
  const app = useApp();
  const desktop = useIsDesktop();
  // The map comes right after this screen: start its renderer and style now,
  // so it draws as soon as the pitch is dismissed (lib/tiles.ts)
  useEffect(() => preloadBasemap(), []);
  const [fuel, setFuel] = useState<FuelId | null>(null);

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
        // A phone fills the screen top to bottom, so the CTA lives on the
        // bottom edge (see marginTop below). A window is too tall for that:
        // the whole pitch becomes one centered card instead.
        ...(desktop
          ? {
              justifyContent: 'center',
              maxWidth: 520,
              width: '100%',
              margin: '0 auto',
              padding: '40px 26px',
            }
          : // The phone CTA block sits on the bottom edge, so the gesture bar
            // must be padded out like every other bottom-edge chrome
            {
              padding:
                'calc(26px + var(--safe-top)) 26px calc(22px + env(safe-area-inset-bottom, 0px))',
            }),
      }}
    >
      {/* Logo row — « 2a Goutte-repère ». The screen is the app's one
          first-impression moment, so it gets the one choreographed entrance
          (enter-up + --stagger, styles.css): logo → headline → intro →
          actions, every element settled within ~0.9s. Every other
          screen mounts instantly on purpose. */}
      <div className="enter-up" style={{ ['--stagger' as string]: '0ms' }}>
        <LogoLockup />
      </div>

      {/* Headline */}
      <div
        className="enter-up"
        style={{
          // The display treatment (theme.ts) — this headline is where the
          // app first learned that Archivo at 36/800 needs tighter tracking
          // than the body, and the helper now carries that for every title
          ...display(36),
          marginTop: 40,
          // The browser evens the headline's lines out rather than stranding
          // an orphan word (ignored where unsupported)
          textWrap: 'balance',
          ['--stagger' as string]: '90ms',
        }}
      >
        {m.onboarding_headline()}
      </div>
      <div
        className="enter-up"
        style={{
          marginTop: 14,
          fontSize: 15,
          lineHeight: 1.55,
          color: C.mut,
          // Kept narrow on a phone so it doesn't run edge to edge; the desktop
          // card is already a narrow column, and 300px inside it left the
          // intro wrapping three times under a headline twice as wide
          maxWidth: desktop ? undefined : 300,
          ['--stagger' as string]: '180ms',
        }}
      >
        {m.onboarding_intro()}
      </div>

      {/* Bottom */}
      <div
        className="enter-up"
        style={{
          ['--stagger' as string]: '270ms',
          // Pushed to the bottom edge on a phone; part of the centered card
          // on a window, where `auto` would strand it a screen further down
          marginTop: desktop ? 34 : 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          paddingTop: 24,
        }}
      >
        <div id="onboarding-fuel" style={{ ...display(17), fontWeight: 700 }}>
          {m.onboarding_fuel_title()}
        </div>
        <div
          role="group"
          aria-labelledby="onboarding-fuel"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 10,
            marginBottom: 12,
          }}
        >
          {ALL_FUELS.map((f) => {
            const on = fuel === f;
            return (
              <button
                key={f}
                className="press"
                onClick={() => setFuel(f)}
                aria-pressed={on}
                style={{
                  minHeight: 48,
                  padding: '4px 6px',
                  textAlign: 'center',
                  borderRadius: 24,
                  fontSize: 15,
                  fontWeight: 700,
                  lineHeight: 1.15,
                  textWrap: 'balance',
                  background: on ? C.accent : C.surface2,
                  color: on ? C.onAccent : C.ink,
                  border: `1px solid ${on ? C.accent : C.border15}`,
                }}
              >
                {fuelLabel(f)}
              </button>
            );
          })}
        </div>

        {/* Plain row on purpose: with both actions below now drawn as pills,
            a third boxed rectangle here made the bottom stack read as three
            competing controls — the box language belongs to the buttons */}
        <div
          style={{
            padding: '0 4px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          {/* The very dot the map will draw on the user (lib/userDot), halo
              wave included: the row asks for the position, so it shows what
              granting it puts on screen. The markup comes from the one
              builder both maps use — a trusted string of theme tokens, no
              user data — so the three can never drift apart. */}
          <span
            aria-hidden
            style={{ display: 'flex', flexShrink: 0 }}
            dangerouslySetInnerHTML={{ __html: userDotHtml() }}
          />
          <div style={{ flex: 1, fontSize: 12.5, lineHeight: 1.4, color: C.mut }}>
            <strong style={{ color: C.ink }}>{m.onboarding_location_title()}</strong>
            {m.onboarding_location_body()}
          </div>
        </div>

        <button
          className="press"
          onClick={() => fuel && app.finishOnboarding(fuel, true)}
          disabled={!fuel}
          aria-describedby={fuel ? undefined : 'onboarding-fuel'}
          style={ctaStyle(!!fuel)}
        >
          {m.onboarding_start()}
        </button>
        <button
          className="press"
          onClick={() => fuel && app.finishOnboarding(fuel, false)}
          disabled={!fuel}
          aria-describedby={fuel ? undefined : 'onboarding-fuel'}
          style={{
            // Secondary pill mirroring the CTA's geometry: it must READ as a
            // button (a bare text link here was missed), while the surface2 +
            // hairline look keeps it clearly second to the green CTA
            width: '100%',
            textAlign: 'center',
            fontSize: 14,
            fontWeight: 700,
            color: fuel ? C.body : C.mut,
            background: fuel ? C.surface2 : 'transparent',
            border: `1px solid ${C.border12}`,
            cursor: fuel ? 'pointer' : 'default',
            borderRadius: BUTTON_RADIUS,
            padding: '14px 0',
          }}
        >
          {m.onboarding_skip_location()}
        </button>
      </div>
    </div>
  );
}
