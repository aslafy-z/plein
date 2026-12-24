// Locale wiring.
//
// Paraglide resolves the locale through the strategy list configured in
// vite.config.ts: `custom-appSettings` first (an explicit choice in Settings),
// then `preferredLanguage` (what the browser asks for), then `baseLocale`
// (French), for a browser that names no language. One that names only
// languages the app does not have gets English, from the custom strategy too.
// The custom strategy reads and writes the app's own settings blob,
// so the language is a persisted setting like `fuel` or `mapsSite` — no second
// storage key, and nothing to keep in sync.
//
// Importing this module registers the strategy; do it before anything can call
// a message function.
import { loadPersisted, savePersisted } from '../state/persist';
import {
  baseLocale,
  defineCustomClientStrategy,
  getLocale,
  isLocale,
  locales,
  setLocale as paraglideSetLocale,
  type Locale,
} from '../paraglide/runtime.js';

export type { Locale };

/**
 * Paraglide echoes the locale it just resolved back through every strategy's
 * `setLocale` (opral/inlang-paraglide-js#455). Persisting that echo would turn
 * a language merely DETECTED from the browser into an explicit choice, and the
 * app would stop following the browser forever after its first render. So the
 * blob is only written while the app is deliberately switching language.
 */
let persisting = false;

/**
 * The saved choice, read from the blob once. Every message resolves the locale
 * again, hundreds of times for one map pan, and the blob is parsed whole at
 * each read. A choice made in another tab applies here at the next load.
 */
let chosen: string | undefined = loadPersisted().locale;

defineCustomClientStrategy('custom-appSettings', {
  // Paraglide throws on a locale it does not know, for every message
  getLocale: () => explicitLocale() ?? (askedLocale() === null ? FOREIGN_LOCALE : undefined),
  setLocale: (locale) => {
    if (persisting) savePersisted({ locale });
  },
});

/** What a reader of a language the app does not have is most likely to read */
const FOREIGN_LOCALE: Locale = 'en';

const listeners = new Set<() => void>();

/** Hear language changes: what React does not draw, the map's names, follows
    from here. Returns the unsubscribe. */
export function onLocaleChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Every locale the app ships, base locale first */
export const LOCALES: readonly Locale[] = locales;

/** The explicit choice made in Settings, or null while the browser decides */
export function explicitLocale(): Locale | null {
  return isLocale(chosen) ? chosen : null;
}

/** The first language of the browser the app has: null when it has none of
    them, undefined when the browser names none */
function askedLocale(): Locale | null | undefined {
  const preferred = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
  for (const tag of preferred) {
    const base = tag.split('-')[0];
    if (isLocale(base)) return base;
  }
  return preferred.length > 0 ? null : undefined;
}

/** Locale the browser gets, ignoring any explicit choice */
export function detectedLocale(): Locale {
  const asked = askedLocale();
  return asked === null ? FOREIGN_LOCALE : (asked ?? baseLocale);
}

/** Locale in force right now */
export function currentLocale(): Locale {
  return getLocale();
}

/**
 * Switch language without reloading. A reload is Paraglide's default because a
 * server-rendered page has to be re-fetched; here every screen is React state,
 * so the store re-renders the tree instead — and an in-progress route or
 * search survives the switch.
 */
export function applyLocale(locale: Locale): void {
  chosen = locale;
  persisting = true;
  try {
    paraglideSetLocale(locale, { reload: false });
  } finally {
    persisting = false;
  }
  syncDocumentLocale();
  listeners.forEach((cb) => cb());
}

/** Drop the explicit choice and follow the browser again */
export function followBrowserLocale(): Locale {
  chosen = undefined;
  savePersisted({ locale: undefined });
  const next = detectedLocale();
  paraglideSetLocale(next, { reload: false });
  syncDocumentLocale();
  listeners.forEach((cb) => cb());
  return next;
}

/**
 * Keep the document in the active language: `lang` drives hyphenation, the
 * spoken output of screen readers and the browser's translate prompt. `title`
 * is the one shown until the app names its own page.
 */
export function syncDocumentLocale(title?: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = getLocale();
  if (title) document.title = title;
}
