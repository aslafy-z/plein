import { C, TYPE } from '../theme';
import { m } from '../paraglide/messages.js';

/** The age of a price too old to be compared, on a line of its own */
export default function OldPriceAge({ ago }: { ago: string | null }) {
  if (!ago) return null;
  return (
    <div data-testid="old-price" style={{ color: C.warn, fontSize: TYPE.fact, fontWeight: 700, marginTop: 2 }}>
      {m.sheet_updated_ago({ ago })}
    </div>
  );
}
