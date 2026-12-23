import { useLayoutEffect, useState } from 'react';
import { C, display, mono } from '../theme';
import { ALL_FUELS, type FuelId } from '../data/types';
import { useApp, fuelListScope, selectFuelOffer, selectTripFuelOffer } from '../state/store';
import { fmtPrice } from '../lib/format';
import { fuelLabel } from '../lib/labels';
import { useIsDesktop } from '../lib/layout';
import MapPopup from '../components/MapPopup';
import { FUEL_BUTTON_ID } from '../components/FuelButton';
import { m } from '../paraglide/messages.js';

const POPOVER_WIDTH = 360;
const EDGE_PX = 16;

/** The popover hangs under the button, wherever the screen has it, and stays
    inside the window */
function usePlaceUnderButton(): { left: number; top: number; maxHeight: string } {
  const [place, setPlace] = useState({ left: EDGE_PX, top: 68 });
  useLayoutEffect(() => {
    const measure = () => {
      const button = document.getElementById(FUEL_BUTTON_ID)?.getBoundingClientRect();
      if (!button) return;
      const max = window.innerWidth - POPOVER_WIDTH - EDGE_PX;
      setPlace({ left: Math.max(EDGE_PX, Math.min(button.left, max)), top: button.bottom + 8 });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return { ...place, maxHeight: `calc(100% - ${place.top + EDGE_PX}px)` };
}

export default function FuelSheet() {
  const app = useApp();
  const place = usePlaceUnderButton();
  const scope = fuelListScope(app);
  const desktop = useIsDesktop();
  const close = () => app.setMapSheet(null);
  const pick = (fuel: FuelId) => {
    app.setFuel(fuel);
    close();
  };

  return (
    <MapPopup
      onClose={close}
      label={m.fuel_list_title()}
      handleAria={m.filters_close_aria()}
      scrimAria={m.fuel_list_close_overlay_aria()}
      popover={{ ...place, width: POPOVER_WIDTH, padding: '18px 22px 8px' }}
    >
      <div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 6 }}>
          <span style={{ ...display(20), flex: 1 }}>{m.fuel_list_title()}</span>
          {scope && (
            <span style={{ fontSize: 13, color: C.mut, textAlign: 'right' }}>
              {scope === 'trip'
                ? m.fuel_list_reference_trip()
                : m.fuel_list_reference({ km: app.radius })}
            </span>
          )}
        </div>
        {ALL_FUELS.map((fuel, i) => {
          const on = app.fuel === fuel;
          const offer =
            scope && (scope === 'trip' ? selectTripFuelOffer(app, fuel) : selectFuelOffer(app, fuel));
          return (
            <button
              key={fuel}
              className="press"
              onClick={() => pick(fuel)}
              aria-pressed={on}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                width: '100%',
                minHeight: desktop ? 46 : 52,
                textAlign: 'left',
                cursor: 'pointer',
                borderTop: i > 0 ? `1px solid ${C.border08}` : undefined,
              }}
            >
              <span style={{ fontSize: 16, fontWeight: on ? 700 : 600, color: C.ink }}>
                {fuelLabel(fuel)}
              </span>
              {on && (
                <svg width="14" height="11" viewBox="0 0 14 11" aria-hidden style={{ flexShrink: 0 }}>
                  <path
                    d="M1.5 5.5 5 9l7.5-7.5"
                    fill="none"
                    stroke={C.accent}
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span style={{ flex: 1 }} />
              {!offer ? null : offer.kind === 'price' ? (
                <span style={{ font: mono(700, 17), color: offer.old ? C.mut : C.ink }}>
                  {fmtPrice(offer.price)} €
                </span>
              ) : offer.kind === 'loading' ? (
                <span
                  className="skeleton"
                  aria-hidden
                  style={{ width: 62, height: 14, borderRadius: 7 }}
                />
              ) : (
                <span style={{ fontSize: 13, color: C.mut }}>
                  {offer.kind === 'notSold' ? m.detail_fuel_not_sold() : '–'}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </MapPopup>
  );
}
