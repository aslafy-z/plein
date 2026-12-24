/** The whole download, not the first byte: a slow link takes most of it */
const TIMEOUT_MS = 15_000;

/**
 * How every price source is asked. The browser gives a `fetch` no edge over
 * the map's tiles, so the prices of a zone or a trip on screen ask for one; a
 * refresh behind prices already shown lets everything else go first.
 */
export const priceRequest = (lowPriority = false): RequestInit => ({
  signal: AbortSignal.timeout(TIMEOUT_MS),
  priority: lowPriority ? 'low' : 'high',
});
