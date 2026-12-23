// The two keys a window adds to the map's own (lib/mapKeyboard.ts): Escape
// closes the station page or Settings, "/" goes to the search field.
import { useEffect, useRef } from 'react';
import { useApp } from '../state/store';
import { useIsDesktop } from './layout';

/** Marks the field "/" goes to, for screen readers and for the key itself */
export const SEARCH_KEY = { 'aria-keyshortcuts': '/' } as const;

const isTyping = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement &&
  (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

export function useDesktopKeys(): void {
  const app = useApp();
  const desktop = useIsDesktop();
  const appRef = useRef(app);
  appRef.current = app;

  useEffect(() => {
    if (!desktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      // What is open above the screen has the key to itself
      const { screen, mapSheet, searchOpen, whatsNewOpen, back } = appRef.current;
      if (mapSheet || whatsNewOpen) return;
      if (e.key === 'Escape') {
        if ((screen === 'detail' || screen === 'settings') && !searchOpen) back();
        return;
      }
      if (e.key !== '/') return;
      const field = document.querySelector<HTMLElement>('[aria-keyshortcuts="/"]');
      if (!field) return;
      // The key would otherwise be typed into the field it opens
      e.preventDefault();
      if (field instanceof HTMLInputElement) field.focus();
      else field.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [desktop]);
}
