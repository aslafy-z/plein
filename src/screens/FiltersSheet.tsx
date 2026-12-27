import { useEffect, useRef, useState } from 'react';
import { C, TYPE, ctaStyle, display, kicker, mono } from '../theme';
import { SERVICE_TAGS } from '../data/types';
import {
  useApp,
  selectAnswerableTags,
  selectFrenchTagGap,
  selectVisible,
  selectZoneBrandCounts,
} from '../state/store';
import { brandGroupLabel, serviceTagLabel } from '../lib/labels';
import { useIsDesktop, useSideways } from '../lib/layout';
import MapPopup from '../components/MapPopup';
import Slider from '../components/Slider';
import { usePopoverPlace } from '../lib/popoverPlace';
import { m } from '../paraglide/messages.js';
import {
  brandIconSrc,
  INDEPENDENT_BRAND_ID,
  KNOWN_BRAND_GROUPS,
} from '../lib/brandIcons';
import Chip from '../components/Chip';
import CrossIcon from '../components/CrossIcon';
import ActionPill, { ActionPills, actionPillInk } from '../components/ActionPill';

// How long the radius slider may rest before its value is committed to the
// store. Each committed step re-filters the zone, re-sorts the list and
// re-fits the map — far too much work to run on every pixel of a drag.
const RADIUS_COMMIT_MS = 200;

const POPOVER_WIDTH = 376;

const sectionLabel = kicker();

export default function FiltersSheet() {
  const app = useApp();
  const sideways = useSideways();
  const desktop = useIsDesktop();
  const place = usePopoverPlace(POPOVER_WIDTH);
  const nbVisible = selectVisible(app).length;
  const knowsBrands = app.stations.data.some((s) => s.brand != null);
  // Some countries publish nothing on some of the services. Offer a chip only
  // where the loaded stations can answer, and never strand a selection made in
  // a zone that could: an active filter keeps its chip so it stays switchable
  // off.
  const answerable = selectAnswerableTags(app);
  const adBlueAnswerable = answerable.has('adBlue');
  const shownTags = SERVICE_TAGS.filter((t) => answerable.has(t) || app.serviceTags[t]);
  // The brand list is collapsed by default so a brand-rich zone doesn't
  // stretch the sheet — the header always shows what's selected.
  const [brandsOpen, setBrandsOpen] = useState(false);

  const close = () => app.setMapSheet(null);

  const appRef = useRef(app);
  appRef.current = app;

  // The radius slider emits a value per pixel dragged. The dragged value stays
  // local — the slider and its « N km » label follow the finger — and reaches
  // the store debounced, once the drag pauses.
  const [radiusDraft, setRadiusDraft] = useState(app.radius);
  const radiusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const radiusDraftRef = useRef(radiusDraft);
  radiusDraftRef.current = radiusDraft;

  // A store change from elsewhere (« Reset », a shared link) came
  // after the drag: it wins — drop any pending commit and follow. Our own
  // debounced commit lands here too, with no timer left, as a no-op sync.
  useEffect(() => {
    if (radiusTimer.current != null) {
      clearTimeout(radiusTimer.current);
      radiusTimer.current = undefined;
    }
    setRadiusDraft(app.radius);
  }, [app.radius]);

  // Closing the sheet flushes instead of discarding: « Show N stations »
  // right after a drag must apply the radius just chosen, not lose it.
  useEffect(
    () => () => {
      if (radiusTimer.current != null) {
        clearTimeout(radiusTimer.current);
        appRef.current.setRadius(radiusDraftRef.current);
      }
    },
    [],
  );

  const dragRadius = (r: number) => {
    setRadiusDraft(r);
    clearTimeout(radiusTimer.current);
    radiusTimer.current = setTimeout(() => {
      radiusTimer.current = undefined;
      appRef.current.setRadius(r);
    }, RADIUS_COMMIT_MS);
  };

  // Brand groups present in the zone with their station count, most frequent
  // first; brandless stations count as the « independent » group, pinned last
  // so the tail never buries the real brands. The count answers « how many
  // stations do I get if I pick this brand » — it therefore honours the fuel
  // and service filters, and only ignores the brand selection itself.
  const counts = selectZoneBrandCounts(app);
  const zoneBrands = [...counts.entries()].sort((a, b) => {
    if (a[0] === INDEPENDENT_BRAND_ID) return 1;
    if (b[0] === INDEPENDENT_BRAND_ID) return -1;
    return b[1] - a[1] || a[0].localeCompare(b[0]);
  });
  // Every known group with nothing to show here — outside the radius, or
  // ruled out by the fuel/service filters — stays selectable: the selection
  // is persisted across areas and sessions, and prepares the next trip.
  const outOfZone = KNOWN_BRAND_GROUPS.filter((g) => !counts.has(g));

  const brandSummary =
    app.brandSel.length === 0
      ? m.filters_brands_all()
      : app.brandSel.slice(0, 2).map(brandGroupLabel).join(', ') +
        (app.brandSel.length > 2
          ? ` ${m.filters_brands_more({ count: app.brandSel.length - 2 })}`
          : '');

  const brandChip = (brand: string) => {
    const icon = brandIconSrc(brand);
    return (
      <Chip
        key={brand}
        size="large"
        onClick={() => app.toggleBrand(brand)}
        on={app.brandSel.includes(brand)}
      >
        {icon && (
          <img
            src={icon}
            alt=""
            width={14}
            height={14}
            style={{ objectFit: 'contain', background: '#fff', borderRadius: 4, padding: 1 }}
          />
        )}
        {brandGroupLabel(brand)}
      </Chip>
    );
  };

  // The filters themselves — identical in the phone's bottom sheet and in the
  // desktop dialog; only the frame around them changes.
  const body = (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <h2 style={{ ...display(TYPE.title), flex: 1, margin: 0 }}>{m.filters_title()}</h2>
        <ActionPills>
          <ActionPill onClick={() => app.resetFilters()} label={m.filters_reset()} />
          {/* A sheet is dismissed by its handle, a dialog by a cross */}
          {desktop && (
            <ActionPill
              tone="neutral"
              onClick={close}
              aria-label={m.filters_close_aria()}
              icon={<CrossIcon color={actionPillInk('neutral')} />}
            />
          )}
        </ActionPills>
      </div>

      {/* Search radius */}
      <div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginBottom: 8 }}>
          <h3 style={{ ...sectionLabel, flex: 1, margin: 0 }}>{m.filters_radius_section()}</h3>
          <span style={{ font: mono(700, TYPE.name), color: C.ink }}>{m.unit_kilometres({ km: radiusDraft })}</span>
        </div>
        <Slider
          label={m.filters_radius_section()}
          valueText={m.unit_kilometres({ km: radiusDraft })}
          min={1}
          max={25}
          step={1}
          value={radiusDraft}
          onChange={dragRadius}
        />
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: TYPE.fact,
            color: C.mut,
            marginTop: 2,
          }}
        >
          <span>{m.unit_kilometres({ km: 1 })}</span>
          <span>{m.unit_kilometres({ km: 25 })}</span>
        </div>
      </div>

      {/* Brands — accordion, collapsed by default */}
      <div>
        {knowsBrands ? (
          <>
            <button
              onClick={() => setBrandsOpen((o) => !o)}
              aria-expanded={brandsOpen}
              className="reach"
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%' }}
            >
              <span style={sectionLabel}>{m.filters_brands_section()}</span>
              <span
                style={{
                  flex: 1,
                  textAlign: 'right',
                  fontSize: TYPE.text,
                  fontWeight: 600,
                  color: app.brandSel.length ? C.accent : C.mut,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {brandSummary}
              </span>
              <span
                aria-hidden
                style={{
                  color: C.mut,
                  fontSize: TYPE.fact,
                  transform: brandsOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform .25s var(--ease-snap)',
                }}
              >
                ▾
              </span>
            </button>
            {brandsOpen && (
              // The revealed list fades in on the shared curve — everything
              // else in the app arrives with one, so an instant pop reads as
              // a glitch here
              <div className="anim-fade" style={{ marginTop: 8 }}>
                <div style={{ fontSize: TYPE.fact, color: C.mut, marginBottom: 6 }}>
                  {m.filters_brands_hint()}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {zoneBrands.map(([brand, count]) => {
                    const on = app.brandSel.includes(brand);
                    const icon = brandIconSrc(brand);
                    return (
                      <button
                        key={brand}
                        onClick={() => app.toggleBrand(brand)}
                        aria-pressed={on}
                        className="reach"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '7px 2px',
                          width: '100%',
                        }}
                      >
                        <div
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: 6,
                            background: on ? C.accent : 'transparent',
                            border: `2px solid ${on ? C.accent : C.controlRing}`,
                            transition:
                              'background .2s var(--ease-snap), border-color .2s var(--ease-snap)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: C.onAccent,
                            fontSize: TYPE.fact,
                            fontWeight: 800,
                            flexShrink: 0,
                          }}
                        >
                          {on ? '✓' : ''}
                        </div>
                        {icon && (
                          <img
                            src={icon}
                            alt=""
                            width={18}
                            height={18}
                            style={{
                              objectFit: 'contain',
                              background: '#fff',
                              borderRadius: 5,
                              padding: 1,
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <span
                          style={{
                            fontSize: TYPE.name,
                            color: C.ink,
                            fontWeight: 600,
                            flex: 1,
                            textAlign: 'left',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {brandGroupLabel(brand)}
                        </span>
                        <span style={{ fontSize: TYPE.fact, color: C.mut }}>{count}</span>
                      </button>
                    );
                  })}
                </div>
                {outOfZone.length > 0 && (
                  <>
                    <div style={{ fontSize: TYPE.fact, color: C.mut, margin: '10px 0 8px' }}>
                      {m.filters_brands_out_of_zone()}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                      {outOfZone.map(brandChip)}
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <h3 style={{ ...sectionLabel, margin: 0 }}>{m.filters_brands_section()}</h3>
              {app.brandSel.length === 0 && app.stations.data.length === 0 && (
                <span style={{ flex: 1, textAlign: 'right', fontSize: TYPE.text, fontWeight: 600, color: C.mut }}>
                  {brandSummary}
                </span>
              )}
            </div>
            {app.stations.data.length > 0 && (
              <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 6 }}>
                {m.filters_brands_unknown()}
              </div>
            )}
            {/* A chosen brand stays there to be taken off */}
            {app.brandSel.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 8 }}>
                {app.brandSel.map(brandChip)}
              </div>
            )}
          </>
        )}
      </div>

      {/* Services */}
      <div>
        <h3 style={{ ...sectionLabel, margin: '0 0 10px' }}>{m.filters_services_section()}</h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {shownTags.map((t) => {
            const on = !!app.serviceTags[t];
            return (
              <Chip
                key={t}
                size="large"
                onClick={() => app.toggleServiceTag(t)}
                on={on}
              >
                {t === 'open24h' ? m.service_open24h_filter() : serviceTagLabel(t)}
              </Chip>
            );
          })}
        </div>
        {selectFrenchTagGap(app) && (
          <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 8 }}>
            {m.filters_french_services_hint()}
          </div>
        )}
        {/* The AdBlue caveat, only while it is being relied on: unknown
            stations are KEPT under the filter, and the user has to know which
            sources actually answered. When nothing loaded can answer at all,
            the chip is gone and the line says why — the `knowsBrands` treatment
            one section up. */}
        {adBlueAnswerable
          ? app.serviceTags.adBlue && (
              <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 8 }}>
                {m.filters_adblue_hint()}
              </div>
            )
          : (
            <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 8 }}>
              {m.filters_adblue_unknown()}
            </div>
          )}
      </div>

      <button
        onClick={close}
        className="press"
        // In sight without scrolling, however low the popover
        style={{ ...ctaStyle(), ...(sideways ? { position: 'sticky', bottom: 0, zIndex: 1 } : null) }}
      >
        {m.filters_apply({ count: nbVisible })}
      </button>
    </>
  );

  return (
    <MapPopup
      onClose={close}
      label={m.filters_title()}
      handleAria={m.filters_close_aria()}
      scrimAria={m.filters_close_overlay_aria()}
      popover={{ ...place, width: POPOVER_WIDTH }}
    >
      {body}
    </MapPopup>
  );
}
