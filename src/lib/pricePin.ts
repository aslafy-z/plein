// The price pin both maps drop on a station — the zone map's station pins
// (MapCanvas) and the route map's corridor stops (RouteMap). One markup
// builder so the two can never drift apart again (they had: 13px vs 11.5px,
// different paddings, different borders). Pure string builders: the callers
// wrap the HTML in an L.divIcon, and the tests read the markup directly.
//
// The label arrives already formatted (lib/format fmtPrice) so nothing here
// touches the locale. Colors are C tokens — var() references that resolve in
// the divIcon's inline styles, so the pins re-tint with the theme.

import { C, TYPE, mono } from '../theme';
import { LOGO_PATH } from './logoPath';
import { STAR_PATH } from './starPath';

export type PinTier = 'deal' | 'mid' | 'high';

export interface PricePinOptions {
  /** Price tier of the station — colors the bubble (green / gray / orange) */
  tier?: PinTier;
  /** The recommended station / stop: bigger, with Plein's drop before the price */
  recommended?: boolean;
  /** Selected pin: ringed, lifted, and the big type too */
  focused?: boolean;
  /** One of the reader's favorites: a small star before the price, in its ink */
  favorite?: boolean;
  /** The price is too old to rely on: greyed, as everywhere else */
  old?: boolean;
}

const TIP_PX = 7;
const DROP_PX = 15;
const STAR_PX = 11;
/** Between the drop, the star and the price */
const MARK_GAP_PX = 4;

const drop =
  `<svg viewBox="0 0 64 64" width="${DROP_PX}" height="${DROP_PX}" aria-hidden="true">` +
  `<path fill="currentColor" fill-rule="evenodd" d="${LOGO_PATH}"/></svg>`;
const star =
  `<svg class="pin-star" viewBox="0 0 16 16" width="${STAR_PX}" height="${STAR_PX}" aria-hidden="true">` +
  `<path fill="currentColor" d="${STAR_PATH}"/></svg>`;

/**
 * Full price bubble + tip. The colors only say how good the price is; the
 * recommended station is told by its drop, its size and its outline, the
 * selected one by its size and its ring.
 */
export function pricePinHtml(label: string, opts: PricePinOptions = {}): string {
  const tier = opts.tier ?? 'mid';
  const recommended = opts.recommended ?? false;
  const focused = opts.focused ?? false;
  const favorite = opts.favorite ?? false;
  const deal = tier === 'deal';
  const big = recommended || focused;

  const bg = deal ? C.accent : C.surface3;
  const fg = opts.old ? C.mut : deal ? C.onAccent : tier === 'high' ? C.pinHigh : recommended ? C.ink : C.body;
  const font = big
    ? mono(700, TYPE.name)
    : mono(600, TYPE.text);
  const pad = recommended ? '7px 11px 7px 8px' : focused ? '7px 11px' : '5px 9px';
  const outline = tier === 'high' ? C.warn : C.ink;
  const border = focused
    ? `2px solid ${deal ? C.accentPale : C.ink}`
    : deal
      ? `1px solid ${C.accent}`
      : recommended
        ? `1.5px solid ${outline}`
        : `1px solid ${tier === 'high' ? C.warnBorder35 : C.border}`;
  const tip = recommended && !deal && !focused ? outline : bg;
  const shadow = focused
    ? `drop-shadow(0 6px 16px ${C.shadow50})`
    : recommended
      ? `drop-shadow(0 4px 10px ${C.shadow50})`
      : 'none';
  const tierClass = tier === 'mid' ? '' : ` pin-bubble--${tier}`;
  const recoClass = recommended ? ' pin-bubble--recommended' : '';

  return (
    `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;` +
    `align-items:center;cursor:pointer;filter:${shadow}">` +
    `<div class="pin-bubble${tierClass}${recoClass}" style="background:${bg};color:${fg};font:${font};` +
    `padding:${pad};border:${border}${recommended || favorite ? `;display:flex;align-items:center;gap:${MARK_GAP_PX}px` : ''}">` +
    `${recommended ? drop : ''}${favorite ? star : ''}${label}</div>` +
    `<div class="pin-tip" style="border-top:${TIP_PX}px solid ${tip}"></div></div>`
  );
}

/**
 * Pixels the pin takes, tip included, without laying it out: the price font is
 * monospaced, 0.6 em a character.
 */
export function pricePinSize(
  label: string,
  opts: PricePinOptions = {},
): { width: number; height: number } {
  const big = opts.recommended || opts.focused;
  const px = big ? 15 : 13;
  const padding =
    (opts.recommended ? 19 + DROP_PX + MARK_GAP_PX : big ? 22 : 18) +
    (opts.favorite ? STAR_PX + MARK_GAP_PX : 0);
  return {
    width: label.length * 0.6 * px + padding + 3,
    height: px * 1.2 + (big ? 14 : 10) + 3 + TIP_PX,
  };
}

/** Small tier-tinted dot — a station without its label, still tappable */
export function pricePinDotHtml(tier: PinTier = 'mid'): string {
  const tierClass = tier === 'deal' ? '--deal' : tier === 'high' ? '--high' : '';
  const dotClass = `pin-dot${tierClass && ` pin-dot${tierClass}`}`;
  return `<div style="transform:translate(-50%,-50%)"><div class="${dotClass}"></div></div>`;
}
