// Where the keyboard stands when something opens over a screen, and where it
// goes once that is closed.

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside `el`, which hides the rest of the screen */
export function trapTab(e: React.KeyboardEvent, el: HTMLElement | null): void {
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
