import { C, display, mono } from '../theme';
import { ALL_FUELS, type FuelId } from '../data/types';
import { useApp, fuelListScope, selectFuelOffer, selectTripFuelOffer } from '../state/store';
import { fmtPrice } from '../lib/format';
import { fuelLabel } from '../lib/labels';
import { useIsDesktop } from '../lib/layout';
import MapPopup from '../components/MapPopup';
import { usePopoverPlace } from '../lib/popoverPlace';
import ListedPrice from '../components/ListedPrice';
import { m } from '../paraglide/messages.js';

const POPOVER_WIDTH = 360;

export default function FuelSheet() {
  const app = useApp();
  const place = usePopoverPlace(POPOVER_WIDTH);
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
          <h2 style={{ ...display(20), flex: 1, margin: 0 }}>{m.fuel_list_title()}</h2>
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
                <span style={{ textAlign: 'right' }}>
                  <span style={{ font: mono(700, 17), color: offer.old ? C.mut : C.ink }}>
                    {fmtPrice(offer.price)} €
                  </span>
                  <ListedPrice price={{ value: offer.price, listed: offer.listed }} />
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
