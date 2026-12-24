/** The whole download, not the first byte: a slow link takes most of it */
const TIMEOUT_MS = 15_000;

/**
 * How every price source is asked. A refresh behind prices already shown lets
 * what is on screen go first.
 */
export const priceRequest = (lowPriority = false): RequestInit => ({
  signal: AbortSignal.timeout(TIMEOUT_MS),
  priority: lowPriority ? 'low' : 'auto',
});
