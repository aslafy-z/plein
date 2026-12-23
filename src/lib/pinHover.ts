// The list and the map answer to the mouse, on the three maps. A row under the
// pointer raises its pin; a pin under the pointer shows the name and price of
// its station. The same on keyboard focus.
//
// Written straight to the DOM: a pointer running down a list must not render
// the app at each row. Rows carry `data-station-id`, pins `data-pin`.

import type L from 'leaflet';
import { PANEL_GAP } from './layout';

/** What a pin says of its station */
export interface PinStation {
  id: string;
  name: string;
  /** Formatted, with its currency. None for a station without a price. */
  price?: string;
}

/** A pin drawn again under the pointer is raised again */
let raisedId: string | null = null;

export function describePin(el: HTMLElement, station: PinStation): void {
  el.dataset.pin = station.id;
  el.dataset.pinName = station.name;
  if (station.price) el.dataset.pinPrice = station.price;
  else delete el.dataset.pinPrice;
  el.toggleAttribute('data-raised', station.id === raisedId);
}

const canHover = () => window.matchMedia('(hover: hover)').matches;

const within = (target: EventTarget | null, selector: string) =>
  target instanceof Element ? target.closest<HTMLElement>(selector) : null;

/** Keyboard focus only: a click leaves the focus behind it */
const focused = (target: EventTarget | null) =>
  target instanceof Element && target.matches(':focus-visible');

/** Returns the cleanup. `leftInset`: what the floating panel covers. */
export function installPinHover(map: L.Map, leftInset: () => number): () => void {
  const el = map.getContainer();

  const raise = (id: string | null) => {
    if (id === raisedId) return;
    raisedId = id;
    el.querySelectorAll<HTMLElement>('[data-pin]').forEach((pin) =>
      pin.toggleAttribute('data-raised', pin.dataset.pin === id),
    );
  };
  const onRow = (e: Event) => {
    if (!canHover() || (e.type === 'focusin' && !focused(e.target))) return;
    raise(within(e.target, '[data-station-id]')?.dataset.stationId ?? null);
  };

  const tag = document.createElement('div');
  tag.className = 'pin-tag';
  // The pin has the same words for its accessible name
  tag.setAttribute('aria-hidden', 'true');
  tag.hidden = true;
  const name = tag.appendChild(document.createElement('span'));
  const price = tag.appendChild(document.createElement('b'));
  el.appendChild(tag);

  const hide = () => {
    tag.hidden = true;
  };
  const onPin = (e: Event) => {
    if (!canHover() || (e.type === 'focusin' && !focused(e.target))) return;
    const pin = within(e.target, '[data-pin]');
    if (!pin) {
      hide();
      return;
    }
    name.textContent = pin.dataset.pinName ?? '';
    price.textContent = pin.dataset.pinPrice ?? '';
    tag.hidden = false;
    const stage = el.getBoundingClientRect();
    const at = (pin.firstElementChild ?? pin).getBoundingClientRect();
    const least = Math.max(leftInset(), PANEL_GAP);
    const most = stage.width - PANEL_GAP - tag.offsetWidth;
    const left = (at.left + at.right) / 2 - stage.left - tag.offsetWidth / 2;
    const above = at.top - stage.top - tag.offsetHeight - 6;
    tag.style.left = `${Math.max(least, Math.min(left, most))}px`;
    // No room over it: under it
    tag.style.top = `${above >= PANEL_GAP ? above : at.bottom - stage.top + 6}px`;
  };

  document.addEventListener('pointerover', onRow);
  document.addEventListener('focusin', onRow);
  el.addEventListener('pointerover', onPin);
  el.addEventListener('focusin', onPin);
  el.addEventListener('pointerleave', hide);
  el.addEventListener('focusout', hide);
  map.on('movestart zoomstart', hide);
  return () => {
    document.removeEventListener('pointerover', onRow);
    document.removeEventListener('focusin', onRow);
    el.removeEventListener('pointerover', onPin);
    el.removeEventListener('focusin', onPin);
    el.removeEventListener('pointerleave', hide);
    el.removeEventListener('focusout', hide);
    map.off('movestart zoomstart', hide);
    tag.remove();
    raisedId = null;
  };
}
