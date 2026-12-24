// When the map may load tiles ahead of the reader (lib/tiles.ts): once the
// prices are there, on a link that can take it.

interface LinkInfo {
  saveData?: boolean;
  effectiveType?: string;
}

/** A browser that says nothing of the link (Safari, Firefox) counts as a good one */
export function linkCanWarm(link: LinkInfo | undefined): boolean {
  if (link?.saveData) return false;
  return link?.effectiveType === undefined || link.effectiveType === '4g';
}

let pricesPending = true;
const waiting = new Set<() => void>();

/** Said by the store: prices on screen are still to land, or to fail */
export function setPricesPending(pending: boolean): void {
  if (pending === pricesPending) return;
  pricesPending = pending;
  if (!pending) waiting.forEach((fn) => fn());
}

/** Called each time the prices have landed or failed. Returns its removal. */
export function onPricesSettled(fn: () => void): () => void {
  waiting.add(fn);
  return () => {
    waiting.delete(fn);
  };
}

export const canWarm = (): boolean =>
  !pricesPending && linkCanWarm((navigator as { connection?: LinkInfo }).connection);
