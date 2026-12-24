/** Requests a route opens at once on one public service */
const LANES = 4;
const RETRY_DELAY_MS = 400;

/**
 * `run` on every item, a few at a time, the answers in the items' order. Each
 * item gets one second chance: a long route needs all of its downloads, and
 * one lost on a weak link would throw the others away.
 */
export async function inLanes<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = await run(items[i]).catch(async () => {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          return run(items[i]);
        });
      } catch (err) {
        next = items.length;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANES, items.length) }, lane));
  return out;
}
