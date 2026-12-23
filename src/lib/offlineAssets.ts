// What a first visit loads arrives before the service worker controls the page,
// so its caches never see it: neither the map renderer nor the tiles on screen,
// and the map is blank offline. Asking for them once more, through the worker
// this time, stores them; the browser's own cache answers most of them.
import { isOffline } from './connectivity';

/** The app's own files public/sw.js keeps once it has served them */
const KEPT = ['/assets/', '/brand-icons/', '/fonts/'];

/** Lets a burst of tiles land before it is asked for again, from the cache */
const SETTLE_MS = 2000;

/** Whether a loaded file is one the worker would have kept, had it seen it */
export function missedByWorker(
  entry: Pick<PerformanceResourceTiming, 'name' | 'workerStart'>,
  origin: string,
): boolean {
  if (entry.workerStart > 0) return false;
  return KEPT.some((path) => entry.name.startsWith(origin + path));
}

let firstVisit = false;
let controlled = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const waiting = new Set<string>();
const asked = new Set<string>();

function flush(): void {
  timer = undefined;
  if (isOffline()) return;
  for (const url of waiting) {
    asked.add(url);
    fetch(url, { mode: 'cors', credentials: 'omit', priority: 'low' }).catch(() => {});
  }
  waiting.clear();
}

/**
 * Has the worker store what the page just loaded without it. Does nothing past
 * the first visit: from the next launch on, every request goes through it.
 */
export function keepOffline(url: string): void {
  if (!firstVisit || asked.has(url)) return;
  waiting.add(url);
  if (controlled) timer ??= setTimeout(flush, SETTLE_MS);
}

/** Call at launch, before the worker is registered */
export function watchFirstVisit(): void {
  const worker = navigator.serviceWorker;
  if (worker.controller || typeof PerformanceObserver === 'undefined') return;
  firstVisit = true;
  worker.addEventListener(
    'controllerchange',
    () => {
      controlled = true;
      if (waiting.size) timer ??= setTimeout(flush, SETTLE_MS);
      // Files still on their way are reported when they land
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
          if (missedByWorker(entry, location.origin)) keepOffline(entry.name);
        }
      }).observe({ type: 'resource', buffered: true });
    },
    { once: true },
  );
}
