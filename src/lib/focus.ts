// Where the keyboard stands when something opens over a screen, and where it
// goes once that is closed.

import { useEffect, useRef, type RefObject } from 'react';

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let keyboard = false;
if (typeof window !== 'undefined') {
  const from = (value: boolean) => () => {
    keyboard = value;
  };
  window.addEventListener('keydown', from(true), true);
  window.addEventListener('pointerdown', from(false), true);
  // A screen reader presses a button without a key or a pointer: no count of clicks
  window.addEventListener('click', (e) => (keyboard = e.detail === 0), true);
}

/** Did the last action come from the keyboard, or a screen reader? A mouse
    must not see the focus move under it. */
export const byKeyboard = (): boolean => keyboard;

/** Keeps Tab inside `el`, which hides the rest of the screen */
export function trapTab(e: { key: string; shiftKey: boolean; preventDefault(): void }, el: HTMLElement | null): void {
  if (e.key !== 'Tab' || !el) return;
  const stops = [...el.querySelectorAll<HTMLElement>(TABBABLE)];
  if (stops.length === 0) {
    e.preventDefault();
    return;
  }
  const first = stops[0];
  const last = stops[stops.length - 1];
  const at = document.activeElement;
  const inside = at instanceof Node && el.contains(at) && at !== el;
  if (e.shiftKey ? !inside || at === first : !inside || at === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

/**
 * Hands focus back after a close: to the first of `targets` still on screen,
 * to the main area when none is. Does nothing when focus already went
 * somewhere else.
 */
export function returnFocus(...targets: (Element | null)[]): void {
  if (document.activeElement && document.activeElement !== document.body) return;
  const target = targets.find(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && el.isConnected && el !== document.body,
  );
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  const main = document.querySelector('main');
  if (!main) return;
  // Focusable for this one time: a click on it must not take the focus
  main.tabIndex = -1;
  main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
  main.focus({ preventScroll: true });
}

/** A dialog takes the focus as it opens, and gives it back to its opener */
export function useDialogFocus(ref: RefObject<HTMLElement>, enabled = true): void {
  // Kept across the second mount of React's strict mode, which would
  // otherwise find the dialog itself
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (!enabled) return;
    opener.current ??= document.activeElement;
    ref.current?.focus({ preventScroll: true });
    return () => returnFocus(opener.current);
  }, [enabled, ref]);
}
