// The short message at the bottom of the screen. It has a store of its own:
// showing one re-renders the toast and nothing else.
import { useSyncExternalStore } from 'react';

let text: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: string | null): void {
  text = next;
  for (const cb of listeners) cb();
}

/** Shows `message` for the time it takes to read it, in place of the one on screen */
export function showToast(message: string): void {
  clearTimeout(timer);
  set(message);
  timer = setTimeout(() => set(null), Math.max(2200, message.length * 60));
}

export function currentToast(): string | null {
  return text;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useToast(): string | null {
  return useSyncExternalStore(subscribe, currentToast);
}
