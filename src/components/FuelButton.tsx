import type { CSSProperties } from 'react';
import { C, TYPE } from '../theme';
import { useApp } from '../state/store';
import { fuelLabel } from '../lib/labels';
import { m } from '../paraglide/messages.js';

/** The control the fuel list opens from, which the desktop's popover stands under */
export const FUEL_BUTTON_ID = 'fuel-button';

/** On the trip, a text in its line: a full touch target whose height the line
    does not feel */
export const tripFuelStyle: CSSProperties = {
  fontSize: TYPE.text,
  fontWeight: 600,
  color: C.body,
  height: 44,
  margin: '-14px 0',
};

/** Names the fuel in use and opens the list to change it: the chip of the map,
    a plain text on the trip. The screen gives it its skin. */
export default function FuelButton({ style }: { style: CSSProperties }) {
  const app = useApp();
  return (
    <button
      className="press"
      id={FUEL_BUTTON_ID}
      onClick={() => app.setMapSheet('fuel')}
      aria-haspopup="dialog"
      aria-label={m.map_fuel_aria({ fuel: fuelLabel(app.fuel) })}
      style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', ...style }}
    >
      {fuelLabel(app.fuel)}
      <svg width="10" height="7" viewBox="0 0 10 7" aria-hidden>
        <path
          d="M1 1.2 5 5.5l4-4.3"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
