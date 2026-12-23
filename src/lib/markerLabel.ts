// Accessible name of an interactive map marker. Leaflet makes every marker a
// `tabindex=0 role=button` unless `keyboard: false`, and for a divIcon it
// offers no name of its own: `alt` only lands on an <img> icon, and `title`
// loses to the icon's text content — a price pin read « 1.67, button », a dot
// pin read nothing. `aria-label` on the icon element is what reaches the
// focusable node.
//
// The element only exists while the marker is on a map, so the label is kept
// here and re-applied on every `add`. `setIcon` reuses the same <div>, so the
// attribute survives an icon swap — the keyed marker diff stays untouched.

import type L from 'leaflet';
import { describePin, type PinStation } from './pinHover';

const labels = new WeakMap<L.Marker, { label: string; station?: PinStation }>();

function apply(marker: L.Marker) {
  const said = labels.get(marker);
  const el = marker.getElement();
  if (!said || !el) return;
  el.setAttribute('aria-label', said.label);
  if (said.station) describePin(el, said.station);
}

/** Name `marker` for assistive tech — now if it is on a map, and on every add.
    With its station, it answers to the mouse too (pinHover). */
export function setMarkerLabel(marker: L.Marker, label: string, station?: PinStation): void {
  if (!labels.has(marker)) marker.on('add', () => apply(marker));
  labels.set(marker, { label, station });
  apply(marker);
}
