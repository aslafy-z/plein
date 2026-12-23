import type { FuelPrice } from '../data/types';
import { fmtPrice } from '../lib/format';
import { m } from '../paraglide/messages.js';
import { C, mono } from '../theme';

/** The station's own price, struck through under the one the driver pays;
    nothing where no discount applies */
export default function ListedPrice({ price }: { price: FuelPrice | undefined }) {
  if (price?.listed == null) return null;
  const listed = fmtPrice(price.listed);
  return (
    <span style={{ display: 'block', font: mono(500, 12), color: C.mut, whiteSpace: 'nowrap' }}>
      <span className="sr-only">{m.price_listed({ price: listed })}</span>
      <s aria-hidden>{listed} €</s>
    </span>
  );
}
