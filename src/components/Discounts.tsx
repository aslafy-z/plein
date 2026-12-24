import { DISCOUNT_BRANDS, MAX_DISCOUNT_CENTS } from '../lib/brandDiscounts';
import { m } from '../paraglide/messages.js';
import { useApp } from '../state/store';
import { C, TYPE, mono } from '../theme';
import BrandAvatar from './BrandAvatar';

/** What a brand starts at: near the usual offers, a few taps either way */
const FIRST_CENTS = 5;

const STEP: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  padding: 0,
  width: 44,
  height: 44,
  borderRadius: '50%',
  border: `1px solid ${C.border12}`,
  color: C.ink,
  fontSize: TYPE.lead,
  lineHeight: 1,
  cursor: 'pointer',
};

/** The driver's loyalty discounts, one line per brand */
export default function Discounts() {
  const { brandDiscounts, setBrandDiscount } = useApp();
  const entered = Object.entries(brandDiscounts) as [string, number][];
  return (
    <div style={{ padding: '12px 16px 14px' }}>
      {entered.map(([brand, cents]) => (
        <div
          key={brand}
          data-testid="discount"
          style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}
        >
          <BrandAvatar label={brand} init={brand.slice(0, 2).toUpperCase()} size={32} fontSize={TYPE.caps} />
          <span style={{ flex: 1, minWidth: 0, fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>
            {brand}
          </span>
          <button
            className="press"
            style={STEP}
            aria-label={m.settings_discounts_less_aria({ brand })}
            onClick={() => setBrandDiscount(brand, cents - 1)}
          >
            −
          </button>
          <span
            role="status"
            style={{ font: mono(700, TYPE.name), color: C.ink, minWidth: 62, textAlign: 'center' }}
          >
            {m.settings_discounts_cents({ cents })}
          </span>
          <button
            className="press"
            style={STEP}
            aria-label={m.settings_discounts_more_aria({ brand })}
            disabled={cents >= MAX_DISCOUNT_CENTS}
            onClick={() => setBrandDiscount(brand, cents + 1)}
          >
            +
          </button>
        </div>
      ))}
      <select
        value=""
        aria-label={m.settings_discounts_add()}
        onChange={(e) => e.target.value && setBrandDiscount(e.target.value, FIRST_CENTS)}
        style={{
          width: '100%',
          height: 44,
          padding: '0 12px',
          borderRadius: 12,
          border: `1px solid ${C.border12}`,
          background: C.surface2,
          color: C.body,
          fontSize: TYPE.lead,
          fontWeight: 600,
        }}
      >
        <option value="">{m.settings_discounts_add()}</option>
        {DISCOUNT_BRANDS.filter((b) => !brandDiscounts[b])
          .sort((a, b) => a.localeCompare(b))
          .map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
      </select>
      <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 10, lineHeight: 1.45 }}>
        {m.settings_discounts_hint()}
      </div>
    </div>
  );
}
