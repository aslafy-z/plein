import { useRef } from 'react';
import { DISCOUNT_BRANDS, MAX_DISCOUNT_CENTS } from '../lib/brandDiscounts';
import { m } from '../paraglide/messages.js';
import { useApp } from '../state/store';
import { BUTTON_RADIUS, C, FIELD_RADIUS, TYPE, mono } from '../theme';
import BrandAvatar from './BrandAvatar';
import CrossIcon from './CrossIcon';

/** What a brand starts at: near the usual offers, a few taps either way */
const FIRST_CENTS = 5;

const STEP: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  padding: 0,
  width: 44,
  height: 44,
  borderRadius: BUTTON_RADIUS,
  border: `1px solid ${C.border12}`,
  color: C.ink,
  fontSize: TYPE.lead,
  lineHeight: 1,
  cursor: 'pointer',
};

/** The driver's loyalty discounts, one line per brand */
export default function Discounts() {
  const { brandDiscounts, setBrandDiscount } = useApp();
  const addRef = useRef<HTMLSelectElement>(null);
  const entered = Object.entries(brandDiscounts) as [string, number][];
  return (
    <div style={{ padding: '12px 16px 14px' }}>
      {entered.map(([brand, cents]) => (
        <div
          key={brand}
          data-testid="discount"
          // The amount under the name: a phone has no room for both on a line
          style={{
            display: 'grid',
            gridTemplateColumns: '32px minmax(0, 1fr) 44px',
            alignItems: 'center',
            columnGap: 10,
            marginBottom: 10,
          }}
        >
          <BrandAvatar label={brand} init={brand.slice(0, 2).toUpperCase()} size={32} fontSize={TYPE.caps} />
          <span style={{ fontSize: TYPE.name, fontWeight: 600, color: C.ink }}>{brand}</span>
          <button
            className="press"
            // On the right edge, under the chevrons of the rows around
            style={{ display: 'grid', placeItems: 'center end', width: 44, height: 44 }}
            aria-label={m.settings_discounts_remove_aria({ brand })}
            title={m.settings_discounts_remove_aria({ brand })}
            onClick={() => {
              setBrandDiscount(brand, 0);
              // The button goes away with its line
              addRef.current?.focus({ preventScroll: true });
            }}
          >
            <CrossIcon color={C.mut} />
          </button>
          <div style={{ gridColumn: '2 / -1', display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              className="press"
              style={STEP}
              aria-label={m.settings_discounts_less_aria({ brand })}
              onClick={() => {
                setBrandDiscount(brand, cents - 1);
                // At one cent the line goes away, and the button with it
                if (cents === 1) addRef.current?.focus({ preventScroll: true });
              }}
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
        </div>
      ))}
      <select
        ref={addRef}
        value=""
        aria-label={m.settings_discounts_add()}
        onChange={(e) => e.target.value && setBrandDiscount(e.target.value, FIRST_CENTS)}
        style={{
          width: '100%',
          height: 44,
          padding: '0 12px',
          borderRadius: FIELD_RADIUS,
          border: `1px solid ${C.border12}`,
          background: C.surface2,
          color: C.body,
          fontFamily: 'inherit',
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
