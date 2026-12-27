import type { CSSProperties } from 'react';
import { useApp } from '../state/store';
import { m } from '../paraglide/messages.js';
import { BUTTON_RADIUS, C, glassBlur } from '../theme';

/** A wrapped gift, on the grid and the stroke of EditIcon */
export function WhatsNewGlyph({ size, color }: { size: number; color: string }) {
  return (
    // The wiggle rides the glyph, not the button: .press owns the button's
    // transform for its compress-on-press
    <span className="whatsnew-wiggle" style={{ display: 'flex' }}>
      <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden>
        {/* Color via style: a var() token resolves in CSS, not in an attribute */}
        <g
          fill="none"
          style={{ stroke: color }}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 5.4h12v2.8H2z" />
          <path d="M3.1 8.2v5.6h9.8V8.2" />
          <path d="M8 5.4v8.4" />
          <path d="M8 5.4C6.6 5.4 4.6 5 4.6 3.4c0-1 .7-1.6 1.5-1.6C7.4 1.8 8 3.6 8 5.4c0-1.8.6-3.6 1.9-3.6.8 0 1.5.6 1.5 1.6C11.4 5 9.4 5.4 8 5.4" />
        </g>
      </svg>
    </span>
  );
}

/** The one part of the signal that survives reduced motion */
export function UnreadDot({ style }: { style: CSSProperties }) {
  return (
    <span
      style={{
        width: 8,
        height: 8,
        borderRadius: '50%',
        background: C.accent,
        border: `1.5px solid ${C.surface}`,
        flexShrink: 0,
        ...style,
      }}
    />
  );
}

/**
 * The quiet signal that the What's new log has something unread: a small
 * gift that gives a short wiggle every few seconds, and nothing more. It
 * exists only while there is news. On a phone it is this square button, in the
 * corner of the map's top controls; in a window the side menu holds it
 * (SideNav), with the same glyph and dot.
 *
 * Deliberately NOT a bar or a dialog: the app is opened at the pump or behind
 * the wheel, and nothing may sit between the user and the price they came
 * for. Reading the news is opt-in — a tap here (or Settings › What's new)
 * opens the sheet, which marks the log seen and makes this go away.
 */
export default function WhatsNewButton({ size, style }: { size: number; style?: CSSProperties }) {
  const app = useApp();
  if (app.whatsNew.length === 0) return null;

  return (
    <button
      className="press"
      onClick={() => app.setWhatsNewOpen('unread')}
      aria-label={m.whatsnew_button_aria()}
      title={m.whatsnew_button_aria()}
      style={{
        position: 'relative',
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: BUTTON_RADIUS,
        background: C.glassBgSoft,
        ...glassBlur(12),
        border: `1px solid ${C.border12}`,
        boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 6px 18px ${C.shadow45}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: 'auto',
        ...style,
      }}
    >
      <WhatsNewGlyph size={size / 2} color={C.ink} />
      {/* On the corner of the button, clear of the bow */}
      <UnreadDot style={{ position: 'absolute', top: -3, right: -3 }} />
    </button>
  );
}
