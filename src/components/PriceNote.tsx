import type { FuelPrice } from '../data/types';
import { fmtPrice } from '../lib/format';
import { m } from '../paraglide/messages.js';
import { C, TYPE, mono } from '../theme';

const LINE: React.CSSProperties = { display: 'block', color: C.mut, whiteSpace: 'nowrap' };

/** What a price needs said under it: the station's own one, struck through,
    when a discount is off, and that it is the legal maximum. Often nothing. */
export default function PriceNote({
  price,
}: {
  price: Pick<FuelPrice, 'listed' | 'maximum'> | undefined;
}) {
  const listed = price?.listed == null ? null : fmtPrice(price.listed);
  return (
    <>
      {listed && (
        <span style={{ ...LINE, font: mono(500, TYPE.fact) }}>
          <span className="sr-only">{m.price_listed({ price: listed })}</span>
          <s aria-hidden>{listed} €</s>
        </span>
      )}
      {price?.maximum && (
        <span data-testid="price-maximum" style={{ ...LINE, fontSize: TYPE.fact, fontWeight: 500 }}>
          {m.price_maximum()}
        </span>
      )}
    </>
  );
}
