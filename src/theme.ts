// Plein. design tokens — from the Claude Design prototype (« Cap nuit » dark
// system), now with a light counterpart.
//
// The VALUES live in src/styles.css as CSS custom properties, one block per
// theme: `:root` carries the dark palette (the default), and
// `:root[data-theme='light']` overrides it. Flipping that single attribute
// (src/lib/colorScheme.ts) re-colors the whole app, because everything below
// is a var() reference — valid in React inline styles and in the divIcon HTML
// strings the maps build. The one place a var() cannot reach is an SVG
// presentation attribute Leaflet writes on its vector layers; those get a
// className instead, styled from styles.css (`.zone-circle`, `.route-line`).
//
// Adding a token: add its var() name here, then its dark AND light values in
// styles.css — a token missing from one block silently falls through to the
// other theme's look.

import type { CSSProperties } from 'react';
import type { Accent } from './lib/colorScheme';
import { LITE_FX } from './lib/fx';
import { PANEL_GAP, PANEL_WIDTH } from './lib/layout';

export const C = {
  bg: 'var(--c-bg)', // app background
  surface: 'var(--c-surface)', // cards
  surface2: 'var(--c-surface-2)', // chips / secondary surfaces
  surface3: 'var(--c-surface-3)', // tertiary (avatars, bars)
  card: 'var(--c-card)', // bordered list cards (zone rows, timeline stops) —
  // surface2's dark value, but paper-white in light where a grey tile reads
  // as disabled rather than as a card

  navBg: 'var(--c-nav-bg)',
  mapBg: 'var(--c-map-bg)',
  accent: 'var(--c-accent)', // green by default — a preset picked in Settings
  onAccent: 'var(--c-on-accent)', // text on the accent
  ink: 'var(--c-ink)', // primary text
  body: 'var(--c-body)', // secondary text on chips
  body2: 'var(--c-body-2)', // between body and mut (fiche secondary lines)
  mut: 'var(--c-mut)', // muted text
  faint: 'var(--c-faint)', // icons and rings, never text
  warn: 'var(--c-warn)', // orange, for problems only (expensive, out of range, closed, error)
  border: 'var(--c-border)', // edge of a card, a line across a panel
  border12: 'var(--c-border-12)', // edge of what is pressed or typed in
  controlRing: 'var(--c-control-ring)', // checkbox, radio and « + » outlines
  divider: 'var(--c-divider)', // hairline between list rows
  accentBorder: 'var(--c-accent-border)',
  accentBorderStrong: 'var(--c-accent-border-strong)',
  accentSoft: 'var(--c-accent-soft)', // ground of what is selected or offered
  accentSoft05: 'var(--c-accent-soft-05)', // ground of a whole block
  accentSoft30: 'var(--c-accent-soft-30)', // halo of the user dot
  accentPale: 'var(--c-accent-pale)', // ring of a focused deal pin
  accentDeep: 'var(--c-accent-deep)', // ring around the geolocation dot
  accentGlow25: 'var(--c-accent-glow-25)', // accent-tinted shadows
  accentGlow28: 'var(--c-accent-glow-28)',
  accentGlow35: 'var(--c-accent-glow-35)',
  accentGlow55: 'var(--c-accent-glow-55)',
  warnSoft: 'var(--c-warn-soft)',
  warnSoft14: 'var(--c-warn-soft-14)',
  warnBorder30: 'var(--c-warn-border-30)',
  warnBorder35: 'var(--c-warn-border-35)',
  warnText: 'var(--c-warn-text)', // body text on a warnSoft banner
  toggleOff: 'var(--c-toggle-off)',
  rail: 'var(--c-rail)', // the trip's line, past the point already covered
  pinHigh: 'var(--c-pin-high)', // an expensive price on its pin
  overlay: 'var(--c-overlay)', // bg at ~85% — rows over the fiche mini-map
  scrim: 'var(--c-scrim)', // dialog backdrop
  scrimSoft: 'var(--c-scrim-soft)', // map dimmed under a sheet
  glassBg: 'var(--c-glass-bg)',
  glassBgSoft: 'var(--c-glass-bg-soft)', // map control pills
  glassBgStrong: 'var(--c-glass-bg-strong)', // anchored popovers
  glassBorder: 'var(--c-glass-border)',
  glassEdge: 'var(--c-glass-edge)', // 1px inner top light on glass surfaces
  // Shadow COLORS (the geometry stays at the call site) — softer in light
  shadow35: 'var(--c-shadow-35)',
  shadow40: 'var(--c-shadow-40)',
  shadow45: 'var(--c-shadow-45)',
  shadow50: 'var(--c-shadow-50)',
  shadow55: 'var(--c-shadow-55)',
} as const;

/**
 * The accent picker's swatches — each preset's own accent in the theme on
 * screen, whatever accent is active (styles.css `--c-swatch-*`). Every other
 * surface paints `C.accent`; only the picker shows the presets side by side.
 */
export const ACCENT_SWATCH: Record<Accent, string> = {
  green: 'var(--c-swatch-green)',
  turquoise: 'var(--c-swatch-turquoise)',
  blue: 'var(--c-swatch-blue)',
  violet: 'var(--c-swatch-violet)',
};

export const FONT = {
  mono: "'Spline Sans Mono', ui-monospace, monospace",
} as const;

/**
 * The text sizes, in px. Each one has a job, so that two texts of the same
 * kind never differ by a pixel from one screen to the next. Only the prices on
 * the pins, the logo and the debug overlay set their own.
 */
export const TYPE = {
  note: 10, // version line of the rail; the map credits take the same
  caps: 11, // small capitals, labels of the bar and the rail
  fact: 12, // facts under a name, tags
  text: 13, // running text, chips, short titles
  name: 15, // names in a row, buttons, figures beside a slider
  // Fields too: under 16 px, iOS zooms the page when one takes the focus
  lead: 17, // name on a card, price in a row, icons typed as characters
  title: 22, // titles of a screen or a sheet, price on a card
  hero: 36, // price of a station page, first screen
} as const;

type TypeSize = (typeof TYPE)[keyof typeof TYPE];

/** Price in mono accent, e.g. font: mono(700, TYPE.title) */
export const mono = (weight: number, sizePx: TypeSize) =>
  `${weight} ${sizePx}px ${FONT.mono}`;

/**
 * Display type — every screen-level title (Settings, Favorites, the route
 * setup, the trip header, a fiche's name). Archivo at display sizes must be
 * set tighter than the body or it reads as inflated body text — the
 * onboarding headline learned this first, and the other titles had not
 * followed. One helper, so the tracking and leading cannot drift per screen.
 */
export const display = (sizePx: TypeSize, weight = 800): CSSProperties => ({
  fontSize: sizePx,
  fontWeight: weight,
  letterSpacing: sizePx >= 28 ? '-.025em' : '-.02em',
  lineHeight: sizePx >= 28 ? 1.1 : 1.15,
  color: C.ink,
});

/** Color of a price by its tier, see `stationTier` */
export const priceInk = { deal: C.accent, mid: C.ink, high: C.warn } as const;

/** A name on two lines at most: what tells two stations apart comes last */
export const twoLines: CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflow: 'hidden',
  lineHeight: 1.25,
};

/** Small tag beside a price: what it is worth against the others */
export const priceTag: CSSProperties = {
  color: C.body,
  fontSize: TYPE.fact,
  fontWeight: 600,
  whiteSpace: 'nowrap',
  // The face's own space is a hairline at this size
  wordSpacing: '.08em',
};

/**
 * The uppercase kicker — the small label that opens a section or crowns a
 * card (« Cheapest nearby », « Your route », the Settings section labels).
 * The tracking had wandered .08–.14em per screen before it was pulled here;
 * callers spread it and override only placement (margins, flex) and color.
 */
export const kicker = (color: string = C.mut): CSSProperties => ({
  fontSize: TYPE.caps,
  fontWeight: 700,
  letterSpacing: '.1em',
  // Without it the tracking swallows the face's thin space
  wordSpacing: '.08em',
  textTransform: 'uppercase',
  color,
});

/** What is pressed has these square corners; what only informs stays round.
    A field to type in, and the list that hangs under it. */
export const FIELD_RADIUS = 12;
/** A button a finger high or more */
export const BUTTON_RADIUS = 12;
/** A chip, and a button no higher than one */
export const CHIP_RADIUS = 9;

/**
 * Compact accent pill — ctaStyle's smaller relatives (the zone card's « Go
 * there », the empty states' way out). One skin and one height, a finger's.
 * Callers keep only their placement.
 */
export const accentPill = (): CSSProperties => ({
  background: C.accent,
  color: C.onAccent,
  fontSize: TYPE.name,
  fontWeight: 800,
  letterSpacing: '.01em',
  borderRadius: BUTTON_RADIUS,
  // Nothing, but under forced colors (styles.css), where the fill is dropped
  border: 'var(--filled-line)',
  minHeight: 44,
  padding: '10px 22px',
  textAlign: 'center',
  cursor: 'pointer',
  boxShadow: `0 8px 20px ${C.accentGlow25}`,
  // transform is listed for the same reason as in ctaStyle: an inline
  // transition REPLACES the .press class's own, and without it the compress
  // would snap instead of ease
  transition:
    'transform 0.16s var(--ease-snap), box-shadow 0.25s var(--ease-snap), filter 0.2s var(--ease-snap)',
});

/** Small: a line of text or a head. Large: a choice in a sheet or in Settings. */
export type ChipSize = 'small' | 'large';

/**
 * A chip, one look whatever it chooses: filled with the accent once selected.
 * The weight never changes, or the row would move on a tap. A finger gets 44 px
 * from the `.press` class.
 */
export const chipStyle = (size: ChipSize, on = false): CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  flexShrink: 0,
  height: size === 'small' ? 28 : 36,
  padding: size === 'small' ? '0 10px' : '0 13px',
  borderRadius: CHIP_RADIUS,
  border: `1px solid ${on ? C.accent : C.border12}`,
  background: on ? C.accent : C.surface2,
  color: on ? C.onAccent : C.body,
  fontSize: size === 'small' ? TYPE.fact : TYPE.text,
  fontWeight: 600,
  // The face's own space is a hairline at these sizes
  wordSpacing: '.08em',
  whiteSpace: 'nowrap',
  cursor: 'pointer',
  // transform rides along for .press — same note as accentPill
  transition:
    'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
});

/**
 * Backdrop blur, everywhere a glass surface asks for one — skipped wholesale
 * in lite-effects mode (Gecko, see lib/fx.ts): re-blurring the backdrop on
 * every frame a Leaflet animation dirties it is one of the two effects that
 * made opening the panels stutter on Firefox.
 */
export const glassBlur = (radiusPx: number): CSSProperties =>
  LITE_FX
    ? {}
    : {
        backdropFilter: `blur(${radiusPx}px)`,
        WebkitBackdropFilter: `blur(${radiusPx}px)`,
      };

/**
 * « Glass » surface — the language of everything floating over the map on
 * desktop: the zone panel, the route timeline, the fiche, control clusters
 * and pills. The background stays near-opaque ON PURPOSE: a browser without
 * backdrop-filter — and lite-effects mode, where `glassBlur` yields none —
 * simply skips the blur, and the content has to stay readable over a busy
 * map with nothing but this rgba behind it.
 */
export const glass: CSSProperties = {
  background: C.glassBg,
  ...glassBlur(16),
  border: `1px solid ${C.glassBorder}`,
  // Three layers, one material: the inset top light is what makes the pane
  // read as GLASS (an edge catching the light) rather than a tinted
  // rectangle; the long throw seats it over the map and the short one keeps
  // its edge crisp where the long throw is too diffuse to hold it.
  boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 18px 50px ${C.shadow45}, 0 2px 10px ${C.shadow35}`,
};

/**
 * The floating panel slot: left edge of the map stage, full height, panel
 * width. MapScreen puts the zone list or the fiche in it, RouteScreen its
 * timeline — one geometry, so the two screens can never drift apart. The
 * children fill it (transparent background, their own scroll).
 */
export const floatingPanelSlot: CSSProperties = {
  position: 'absolute',
  left: PANEL_GAP,
  top: PANEL_GAP,
  bottom: PANEL_GAP,
  width: PANEL_WIDTH,
  zIndex: 1100,
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  borderRadius: 18,
};

/** The same glass on the small things that float over a map. Their shadow is
    set where they stand. */
export const pillGlass: CSSProperties = {
  background: C.glassBgSoft,
  ...glassBlur(12),
  border: `1px solid ${C.glassBorder}`,
};

/** A row of a list of stations: lines apart rather than a box each */
export const panelRowStyle = (selected: boolean): CSSProperties => ({
  minHeight: 52,
  background: selected ? C.surface2 : 'transparent',
  borderRadius: selected ? 12 : 0,
  borderBottom: `1px solid ${selected ? 'transparent' : C.border}`,
  boxShadow: selected ? `inset 0 0 0 1px ${C.accent}` : undefined,
});

/** The glass as a layer under the content, for a panel that holds a search:
    a backdrop filter on the panel itself would trap the field's full-window
    click catcher inside it, and clip its suggestions */
export const floatingPanelGlass: CSSProperties = {
  position: 'absolute',
  inset: 0,
  borderRadius: 18,
  ...glass,
};

/**
 * Primary CTA button — one single look across the app (onboarding, filters,
 * route, station fiche). Spread it and override only what a screen really
 * needs (a shadow, a margin), so the type never drifts screen to screen.
 */
export const ctaStyle = (enabled = true): CSSProperties => ({
  width: '100%',
  background: enabled ? C.accent : C.surface3,
  color: enabled ? C.onAccent : C.faint,
  fontSize: TYPE.name,
  fontWeight: 800,
  letterSpacing: '.01em',
  borderRadius: BUTTON_RADIUS,
  // Nothing, but under forced colors (styles.css), where the fill is dropped
  border: 'var(--filled-line)',
  padding: '16px 0',
  textAlign: 'center',
  cursor: enabled ? 'pointer' : 'default',
  // The one control allowed to glow: an accent-tinted throw seats the CTA
  // above the page the way the panels sit above the map. Callers add
  // className="press" for the compress-on-press half of the physics.
  boxShadow: enabled ? `0 10px 26px ${C.accentGlow25}` : 'none',
  // transform is listed here because an inline transition REPLACES the
  // .press class's own — without it the compress would snap instead of ease
  transition:
    'transform 0.16s var(--ease-snap), box-shadow 0.25s var(--ease-snap), filter 0.2s var(--ease-snap)',
});

/**
 * The second button of a pair, spread over `ctaStyle` or `accentPill`: the
 * same shape without the accent. Its line is a shadow, so that it adds nothing
 * to the height.
 */
export const secondButton: CSSProperties = {
  background: C.surface2,
  color: C.body,
  boxShadow: `inset 0 0 0 1px ${C.border12}`,
};

/**
 * Bar holding a sticky CTA at the bottom of a scrolling screen: it stays
 * reachable on a long page and sits on the bottom edge on a short one
 * (margin-top: auto). The gradient keeps content readable as it passes under.
 */
export const stickyBarStyle = (safeArea = true): CSSProperties => ({
  position: 'sticky',
  bottom: 0,
  marginTop: 'auto',
  padding: safeArea
    ? '14px 20px calc(18px + env(safe-area-inset-bottom, 0px))'
    : '14px 20px 16px',
  // --c-bg-0 is the same color fully transparent — `transparent` would be
  // interpolated from black in browsers that don't premultiply
  background: 'linear-gradient(to top, var(--c-bg) 62%, var(--c-bg-0))',
});
