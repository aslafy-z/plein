// The route: ONE shell from setup to results, in both arrangements. The map
// fills the stage from the first frame. On a phone the departure and arrival
// fields float over its top edge and the rest is in the bottom sheet; in a
// window the fields head the floating panel. The form, the computing state,
// the error and the timeline swap under them, and nothing else moves.
//
// Which content is up is status-driven: the setup form whenever no computed
// route stands (`routeReady` drops the moment an endpoint changes, so picking
// a new destination over a finished route swaps back to the form, with no
// silent recompute), the timeline / computing / error states otherwise.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import {
  C,
  CHIP_RADIUS,
  TYPE,
  chipStyle,
  ctaStyle,
  kicker,
  mono,
  priceInk,
  priceTag,
} from '../theme';
import type { GeocodeResult } from '../data/types';
import { fmtPrice, durationLabel } from '../lib/format';
import DottedLine from '../components/DottedLine';
import Slider from '../components/Slider';
import { arrivalTimeLabel, countriesLabel, fuelLabel, planStopLabel } from '../lib/labels';
import { useIsDesktop, usePanelInset, useTopInset } from '../lib/layout';
import { TripFreshness } from '../components/Freshness';
import Chip from '../components/Chip';
import PriceNote from '../components/PriceNote';
import { m } from '../paraglide/messages.js';
import {
  useApp,
  routeFromLabel,
  routeToLabel,
  selectCanPickCurrentPosition,
  selectDepartureMissing,
  selectPositionOut,
  selectRouteAnalysis,
  effectiveFuel,
  effectivePrice,
  routeStationTier,
  selectStopGap,
  tripName,
  selectDepartAt,
} from '../state/store';
import { lastTripAt } from '../state/persist';
import { corridorRetryable } from '../state/routePipeline';
import { isOldPrice } from '../lib/priceAge';
import { parseRouteUrl, tripEnds } from '../lib/routeUrl';
import { LogoGlyph } from '../components/Logo';
import RouteMap from '../components/RouteMap';
import PlaceField from '../components/PlaceField';
import ReverseIcon from '../components/ReverseIcon';
import SheetShell, { type SheetGestures } from '../components/SheetShell';
import { forgetListPlace, keepListPlace, listPlace } from '../lib/listPlace';
import StagePanel from '../components/StagePanel';
import RouteTimeline, {
  RouteAwaited,
  infeasibleTitle,
  pricesEndLabel,
  fillShortLabel,
  fullTankTipLabel,
  litresLabel,
  stageSentence,
  detourLabel,
} from './RouteTimeline';
import ActionPill, { actionPillStyle } from '../components/ActionPill';
import CrossIcon from '../components/CrossIcon';
import DepartureTime from '../components/DepartureTime';
import FuelButton, { tripFuelStyle } from '../components/FuelButton';

/** Same cap as the map screen's overlay: fields dragged across a window are
    unreadable, and the width belongs to the map */
const OVERLAY_MAX_WIDTH = 460;

type Phase = 'form' | 'computing' | 'error' | 'ready';

/** The departure and arrival fields: the map's search field twice, with the
    route's own icons and write-through semantics. They are on screen in every
    phase, and in a window they are the title of the trip. */
function RouteFields() {
  const app = useApp();
  const desktop = useIsDesktop();
  const hasDestination = app.toText.trim().length > 0 || app.toIsCurrentPosition;
  // Where the user stands is a place their own search can offer — into either
  // endpoint, and into only one at a time (a trip from here to here is not a
  // trip). The rule is one selector, so the two fields cannot disagree.
  const canPickPosition = selectCanPickCurrentPosition(app);

  // Typing in the field writes the departure before a place is picked: the
  // point is what says whether the trip has one
  const startsTrip = hasDestination && app.fromPoint == null && selectPositionOut(app);

  const fromIcon = (
    <div
      style={{
        width: 12,
        height: 12,
        borderRadius: '50%',
        border: `3px solid ${C.accent}`,
        flexShrink: 0,
      }}
    />
  );
  const toIcon = (
    <div style={{ width: 12, height: 12, borderRadius: 3, background: C.ink, flexShrink: 0 }} />
  );

  // A phone owes its height to the map: the two endpoints share ONE line,
  // each exactly half of it (`flex: 1 1 0`, never `1 1 auto`: a long label
  // would eat the other's width). The panel of a window stacks them.
  const half: CSSProperties = desktop ? {} : { flex: '1 1 0', minWidth: 0 };

  // Between the two ends on a phone, beside them in a window. Its box fills the
  // gap: the fields lose no more than what a finger needs.
  const reverse = hasDestination && (
    <button
      className="press"
      onClick={app.reverseTrip}
      aria-label={m.route_reverse()}
      title={m.route_reverse()}
      style={{
        width: 40,
        height: 44,
        flexShrink: 0,
        alignSelf: 'center',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        pointerEvents: 'auto',
      }}
    >
      <span
        style={{
          width: 32,
          height: 32,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: CHIP_RADIUS,
          background: C.surface2,
          border: `1px solid ${C.border12}`,
        }}
      >
        <ReverseIcon color={C.ink} vertical={desktop} />
      </span>
    </button>
  );

  const fields = (
    <div
      style={{
        display: 'flex',
        flexDirection: desktop ? 'column' : 'row',
        gap: desktop || !reverse ? 8 : 0,
        flex: 1,
        minWidth: 0,
      }}
    >
      <div data-testid="route-endpoint-from" style={half}>
        <PlaceField
          target="routeFrom"
          value={routeFromLabel(app)}
          // « My position » is a value, not text to edit around: the field
          // edits as empty, and an empty field means « wherever I am » again
          // as soon as it settles.
          editValue={app.fromIsCurrentPosition ? '' : undefined}
          placeholder={m.route_from_placeholder()}
          title={m.route_from_field_title()}
          icon={fromIcon}
          onChangeText={(text) =>
            text.trim() ? app.setFrom(text) : app.useCurrentPositionAsStart()
          }
          // The one thing the trip was missing: it starts, as on the pick of a
          // destination
          pickNavigates={startsTrip}
          onPick={(r: GeocodeResult) => {
            app.setFrom(r.label, r.point);
            if (startsTrip) app.startRoute({ from: r });
          }}
          asked={app.departureAsked}
          onAsked={app.departureAskSeen}
          onClear={
            app.fromIsCurrentPosition ? undefined : () => app.useCurrentPositionAsStart()
          }
          onPickCurrentPosition={
            canPickPosition ? () => app.useCurrentPositionAsStart() : undefined
          }
          clearAria={m.route_from_clear_aria()}
          emptyHint={m.route_search_hint()}
        />
      </div>
      {!desktop && reverse}
      <div data-testid="route-endpoint-to" style={half}>
        <PlaceField
          target="routeTo"
          searchKey
          value={routeToLabel(app)}
          // Same as the departure's: « My position » is a value the field
          // carries, not text to edit around
          editValue={app.toIsCurrentPosition ? '' : undefined}
          placeholder={desktop ? m.route_where_to() : m.route_to_placeholder()}
          wanted={!hasDestination}
          title={m.route_to_field_title()}
          icon={toIcon}
          onChangeText={(text) => app.setTo(text)}
          // Picking a destination IS the intent: the comparison starts right
          // away (the departure is already resolved or geocodes in the same
          // breath) — no second tap on the CTA. The staged pipeline keeps every
          // control live while it runs.
          pickNavigates
          onPick={(r: GeocodeResult) => {
            app.setTo(r.label, r.point);
            app.startRoute({ to: r });
          }}
          // Picking the user's position is picking a destination: same intent,
          // same immediate compute. The point goes with the call — the store
          // has not committed it yet this tick.
          onPickCurrentPosition={
            canPickPosition
              ? () => {
                  app.useCurrentPositionAsDestination();
                  app.startRoute({
                    to: { label: m.route_from_current_position(), point: app.userPos },
                  });
                }
              : undefined
          }
          onClear={
            app.toText.trim() || app.toIsCurrentPosition ? () => app.setTo('') : undefined
          }
          clearAria={m.route_to_clear_aria()}
          emptyHint={m.route_search_hint()}
        />
      </div>
    </div>
  );
  return desktop ? (
    <div style={{ display: 'flex', gap: 4 }}>
      {fields}
      {reverse}
    </div>
  ) : (
    fields
  );
}

/** Tighter in the panel of a window, where four of them hold on one line */
const optionStyle = (desktop: boolean, on = false): CSSProperties => ({
  ...chipStyle('small', on),
  ...(desktop ? { gap: 4, padding: '0 6px' } : null),
});

/** A setup control of the trip. The press area runs past the pill, to a full
    touch target; the margin keeps it from spacing the lines out. */
function RouteChip({
  label,
  on,
  expanded,
  title,
  onClick,
}: {
  label: string;
  /** For a toggle. The state lives in the fill (and aria-pressed), never in
      the text: a « ✓ » prefix grows the chip on toggle and the row jumps */
  on?: boolean;
  /** For a chip that unfolds what it names */
  expanded?: boolean;
  title?: string;
  onClick: () => void;
}) {
  const desktop = useIsDesktop();
  return (
    <button
      className="press"
      onClick={onClick}
      aria-pressed={on}
      aria-expanded={expanded}
      title={title}
      style={{
        height: 44,
        margin: '-4px 0',
        display: 'flex',
        alignItems: 'center',
        cursor: 'pointer',
      }}
    >
      <span style={optionStyle(desktop, on)}>
        {label}
      </span>
    </button>
  );
}

function DepartureChip() {
  const desktop = useIsDesktop();
  return <DepartureTime chip={(set) => optionStyle(desktop, set)} />;
}

function AvoidChips() {
  const app = useApp();
  return (
    <>
      <RouteChip
        label={m.route_avoid_motorways()}
        on={app.avoidMotorway}
        onClick={() => app.setAvoidMotorway(!app.avoidMotorway)}
      />
      <RouteChip
        label={m.route_avoid_tolls()}
        on={app.avoidToll}
        onClick={() => app.setAvoidToll(!app.avoidToll)}
      />
    </>
  );
}

/** What a window has under the two fields: the car and the hour on one line,
    the roads to avoid on the next, and what the plan knows of the tank one
    click behind its chip */
function TripOptions() {
  const app = useApp();
  const [tankOpen, setTankOpen] = useState(false);
  const line: CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4 };
  return (
    <div style={{ padding: '4px 16px 16px' }}>
      <div data-testid="route-pref-chips" style={line}>
        <FuelButton style={optionStyle(true)} />
        <RouteChip
          label={m.route_tank_chip({ percent: app.startTankPct })}
          title={m.route_start_tank()}
          on={tankOpen}
          expanded={tankOpen}
          onClick={() => setTankOpen(!tankOpen)}
        />
        <DepartureChip />
      </div>
      <div data-testid="route-avoid-chips" style={{ ...line, marginTop: 4 }}>
        <AvoidChips />
      </div>
      {tankOpen && <TankForm />}
    </div>
  );
}

/** The last trip, offered while no destination is set: an app killed on the
    road opens on the map again, and the trip would have to be typed again */
function useLastTripName(): string | null {
  const app = useApp();
  // Read again with each trip: one computed on this screen is offered on it
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(Date.now, [app.lastTrip]);
  const trip = lastTripAt(app.lastTrip, now);
  const ends = trip && tripEnds(parseRouteUrl(trip.query));
  if (!ends?.named) return null;
  return m.route_trip_name({
    from: ends.fromIsCurrentPosition ? m.route_from_current_position() : ends.fromText,
    to: ends.toText,
  });
}

function LastTripRow({ name }: { name: string }) {
  const app = useApp();
  return (
    <div data-testid="last-trip" style={{ display: 'flex', alignItems: 'center', minHeight: 44 }}>
      <button
        className="press"
        onClick={app.resumeLastTrip}
        style={{
          flex: 1,
          minWidth: 0,
          height: 44,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: TYPE.text,
            fontWeight: 700,
            color: C.ink,
            lineHeight: 1.25,
            // The destination comes last: a long departure must not hide it
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 2,
            overflow: 'hidden',
          }}
        >
          {name}
        </span>
        <span style={actionPillStyle('accent')}>{m.route_resume()}</span>
      </button>
      <button
        className="press"
        onClick={app.forgetLastTrip}
        aria-label={m.route_resume_forget_aria()}
        title={m.route_resume_forget_aria()}
        style={{
          width: 44,
          height: 44,
          marginRight: -14,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
        }}
      >
        <CrossIcon color={C.mut} size={12} />
      </button>
    </div>
  );
}

/** The setup form of the phone's sheet, whose head has the options */
function RouteForm() {
  // The form and the timeline share one scroller: start at the top, on the
  // tank slider, wherever the timeline was scrolled to
  const formRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    formRef.current?.parentElement?.scrollTo(0, 0);
  }, []);
  return (
    <div ref={formRef} style={{ padding: '4px 22px 8px' }}>
      <TankForm />
    </div>
  );
}

/** The tank at both ends of the trip, and its size */
function TankForm() {
  const app = useApp();
  const { tank } = app;
  return (
    <>
      {/* Departure tank level — drives the autonomy line on the timeline.
          A horizontal slider inside a vertically-dragged sheet: the marker
          keeps the gesture engine's hands off it. */}
      <div
        data-sheet-no-drag=""
        style={{
          background: C.surface2,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          padding: '12px 16px',
          marginTop: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', marginBottom: 6 }}>
          <span style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, flex: 1 }}>
            {m.route_start_tank()}
          </span>
          <span style={{ font: mono(700, TYPE.name), color: C.accent }}>{m.unit_percent({ percent: app.startTankPct })}</span>
        </div>
        <Slider
          label={m.route_start_tank()}
          valueText={m.unit_percent({ percent: app.startTankPct })}
          min={10}
          max={100}
          step={5}
          value={app.startTankPct}
          onChange={app.setStartTankPct}
        />
        <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 4 }}>
          {m.route_start_tank_hint()}
        </div>
      </div>

      {/* Arrival floor — what the plan must leave in the tank at the
          destination. 0 keeps the per-leg reserve as the only rule. */}
      <div
        data-sheet-no-drag=""
        style={{
          background: C.surface2,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          padding: '12px 16px',
          marginTop: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', marginBottom: 6 }}>
          <span style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink, flex: 1 }}>
            {m.route_arrival_tank()}
          </span>
          <span style={{ font: mono(700, TYPE.name), color: C.accent }}>
            {m.unit_percent({ percent: app.arrivalTankPct })}
          </span>
        </div>
        <Slider
          label={m.route_arrival_tank()}
          valueText={m.unit_percent({ percent: app.arrivalTankPct })}
          min={0}
          max={80}
          step={5}
          value={app.arrivalTankPct}
          onChange={app.setArrivalTankPct}
        />
        <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 4 }}>
          {m.route_arrival_tank_hint({
            litres: litresLabel((app.tank * app.arrivalTankPct) / 100),
          })}
        </div>
      </div>

      {/* Info card */}
      <div
        style={{
          background: C.navBg,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
          padding: '12px 16px',
          marginTop: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div style={{ flex: 1, fontSize: TYPE.text, color: C.mut, lineHeight: 1.45 }}>
          {m.route_settings_recap({ tank })}
        </div>
        <ActionPill onClick={() => app.go('settings')} label={m.route_settings_link()} />
      </div>
    </>
  );
}

/** Cold geometry failure — nothing standable was ever committed. A failure
    OVER a standing route renders as a strip above the kept timeline instead. */
function RouteError() {
  const app = useApp();
  return (
    <div style={{ padding: '40px 22px', textAlign: 'center' }}>
      <div style={{ fontSize: TYPE.text, color: C.mut, lineHeight: 1.5 }}>
        {app.routeState.geometryError ?? m.ribbon_error_fallback()}
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 14 }}>
        <ActionPill onClick={() => app.editRoute()} label={m.ribbon_edit_route()} />
      </div>
    </div>
  );
}

/** What the collapsed sheet leads with, per phase — the recap during setup,
    the recommended stop once the route lands, the way ZoneCard leads the map
    sheet. Expanded is always the detail (the form, the timeline). */
function RouteLead({
  phase,
  open,
  onTank,
}: {
  phase: Phase;
  open: boolean;
  onTank: () => void;
}) {
  const app = useApp();
  const analysis = selectRouteAnalysis(app);
  const departAt = selectDepartAt(app);

  // The plan rests on the departure level, so it stays in view next to it. The
  // press area runs past the pill, over the handle's end, to a full touch target.
  const tankChip = (
    <button
      className="press"
      data-testid="route-lead-tank"
      onClick={onTank}
      title={m.route_start_tank()}
      style={{
        position: 'relative',
        flexShrink: 0,
        height: 44,
        margin: '-15px 0',
        display: 'flex',
        alignItems: 'center',
        cursor: 'pointer',
      }}
    >
      <span style={chipStyle('small')}>
        {m.route_tank_chip({ percent: app.startTankPct })}
      </span>
    </button>
  );

  const kickerLine = (text: string, recommended = false) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
      {recommended && <LogoGlyph size={15} color={C.ink} />}
      <DottedLine gap={12} style={{ ...kicker(), flex: 1, minWidth: 0 }}>
        {text}
        {departAt != null && (phase === 'ready' || phase === 'computing') && (
          <span
            data-testid="route-lead-departure"
            style={{
              color: C.accent,
              textTransform: 'none',
              letterSpacing: 'normal',
              whiteSpace: 'nowrap',
            }}
          >
            {arrivalTimeLabel(departAt)}
          </span>
        )}
      </DottedLine>
      {phase === 'ready' && tankChip}
    </div>
  );

  if (phase === 'ready') {
    const route = app.routeState.route;
    const plan = app.routeState.corridor === 'ready' ? analysis.plan : null;
    // The plan's headline only once a plan is actually known: between the
    // geometry and corridor commits the trip branch below covers the window.
    const first = plan?.status === 'planned' ? (analysis.planStops[0] ?? null) : null;
    if (first) {
      const count = analysis.planStops.length;
      const price = effectivePrice(first.station, app.fuel);
      const priced = effectiveFuel(first.station, app.fuel);
      const gap = selectStopGap(app, first);
      // On one line, so that the card gets no taller
      const tag = [
        gap != null && m.sheet_row_delta({ delta: fmtPrice(gap) }),
        priced && priced !== app.fuel && fuelLabel(priced),
      ].filter(Boolean);
      const detourMin = analysis.detourMinById[first.station.id] ?? first.station.detourMin;
      const closed = analysis.hoursAtArrivalById[first.station.id]?.status.open === false;
      return (
        <div>
          {kickerLine(
            planStopLabel(first.role, 0, count),
            true,
          )}
          {/* The base is in the text's own size: enlarged, the price goes under */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' }}>
            <div style={{ flex: '1 1 10em', minWidth: 0 }}>
              <div
                style={{
                  fontSize: TYPE.lead,
                  fontWeight: 700,
                  color: C.ink,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {tripName(analysis, first.station)}
              </div>
              <div
                data-testid="route-lead-where"
                style={{ fontSize: TYPE.text, color: C.body, marginTop: 2 }}
              >
                {m.ribbon_km_marker({ km: Math.round(first.station.kmAlong) })} ·{' '}
                {detourLabel(detourMin)} ·{' '}
                {closed ? (
                  <span style={{ color: C.warn, fontWeight: 700 }}>{m.ribbon_closed_short()}</span>
                ) : first.stop.purchasedLitres > 0 ? (
                  m.ribbon_litres_short({ litres: litresLabel(first.stop.purchasedLitres) })
                ) : (
                  fillShortLabel(first)
                )}
              </div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div
                data-testid="route-lead-price"
                style={{
                  font: mono(700, TYPE.title),
                  color: isOldPrice(price, app.fuel, app.hoursAt)
                    ? C.mut
                    : priceInk[routeStationTier(app, first.station)],
                  whiteSpace: 'nowrap',
                }}
              >
                {fmtPrice(price?.value)} €
              </div>
              <PriceNote price={price} />
              {tag.length > 0 && (
                <div data-testid="route-lead-tag" style={priceTag}>
                  {tag.join(' · ')}
                </div>
              )}
            </div>
          </div>
          {plan?.nextFillKm != null && (
            <div data-testid="route-lead-prices-end" style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 6 }}>
              {pricesEndLabel(analysis)}
            </div>
          )}
          <TripFreshness style={{ marginTop: 8 }} />
        </div>
      );
    }
    if (plan?.status === 'direct' || plan?.status === 'infeasible') {
      const infeasible = plan.status === 'infeasible';
      return (
        <div>
          {kickerLine(m.ribbon_header())}
          <div style={{ fontSize: TYPE.lead, fontWeight: 700, color: C.ink }}>
            {app.routeState.endpoints.from} → {app.routeState.endpoints.to}
          </div>
          <div
            style={{
              fontSize: TYPE.fact,
              color: infeasible ? C.warn : C.accent,
              fontWeight: 700,
              marginTop: 2,
            }}
          >
            {infeasible ? infeasibleTitle(plan.diagnostics, app.arrivalTankPct, app.routeState.corridorMissing, analysis.blockingStop, analysis.priceEdges, analysis.soldInstead && app.fuel) : ((plan.nextFillKm != null && pricesEndLabel(analysis)) || (analysis.fullTankTip && fullTankTipLabel(analysis.fullTankTip)) || m.ribbon_no_stop_needed())}
          </div>
          <TripFreshness style={{ marginTop: 8 }} />
        </div>
      );
    }
    // The trip + distance branch — also the whole window between the geometry
    // and corridor commits, labelled with the endpoints the geometry was
    // computed for (a recompute keeps the previous trip under its own labels).
    return (
      <div>
        {kickerLine(m.ribbon_header())}
        <div style={{ fontSize: TYPE.lead, fontWeight: 700, color: C.ink }}>
          {route ? app.routeState.endpoints.from : routeFromLabel(app)} →{' '}
          {route ? app.routeState.endpoints.to : routeToLabel(app)}
        </div>
        {app.routeState.corridor === 'error' ? (
          <div
            data-testid="route-lead-no-stations"
            style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 28, marginTop: 2 }}
          >
            <span style={{ flex: 1, fontSize: TYPE.fact, fontWeight: 700, color: C.warn }}>
              {m.ribbon_corridor_failed_short()}
            </span>
            {corridorRetryable(app.routeState) && (
              <Chip size="small" onClick={() => app.retryCorridor()}>
                {m.ribbon_retry()}
              </Chip>
            )}
          </div>
        ) : (
          route && (
            <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }}>
              {m.ribbon_distance_duration({
                km: Math.round(route.distanceKm),
                duration: durationLabel(route.durationMin),
              })}
            </div>
          )
        )}
      </div>
    );
  }

  if (phase === 'computing') {
    // A cold compute: the trip being awaited — the endpoints are the user's
    // own input and the range comes from the tank. Nothing invented: no
    // distance, no duration, no station.
    return (
      <div>
        {kickerLine(m.route_setup_title())}
        <div style={{ fontSize: TYPE.lead, fontWeight: 700, color: C.ink }}>
          {routeFromLabel(app)} → {routeToLabel(app)}
        </div>
        <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }}>
          {m.ribbon_departure_tank({ percent: app.startTankPct, km: analysis.rangeKm })}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <div style={{ flex: 1 }}>{kickerLine(m.route_setup_title())}</div>
        <FuelButton style={tripFuelStyle} />
      </div>
      {phase === 'error' ? (
        <div style={{ fontSize: TYPE.text, color: C.warn }}>
          {app.routeState.geometryError ?? m.ribbon_error_fallback()}
        </div>
      ) : (
        <div
          data-testid="route-pref-chips"
          style={{ display: 'flex', columnGap: 8, rowGap: 6, flexWrap: 'wrap', marginTop: 2 }}
        >
          {/* The open form has the slider itself */}
          {!open && (
            <RouteChip
              label={m.route_tank_chip({ percent: app.startTankPct })}
              title={m.route_start_tank()}
              onClick={onTank}
            />
          )}
          <DepartureChip />
          <AvoidChips />
        </div>
      )}
    </div>
  );
}

/** What the phone's sheet holds, which starts where a station page left it */
function SheetBody({
  scrollerRef,
  gestures,
  startAt = 0,
  children,
}: {
  scrollerRef: RefObject<HTMLDivElement>;
  gestures: SheetGestures;
  startAt?: number;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !startAt) return;
    // It scrolls once the sheet has given it a height
    const ro = new ResizeObserver(() => {
      if (!scroller.clientHeight) return;
      scroller.scrollTop = startAt;
      ro.disconnect();
    });
    ro.observe(scroller);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={scrollerRef}
      {...gestures}
      onClick={(e) => {
        const row = e.target instanceof Element && e.target.closest('[data-opens-station]');
        if (row) keepListPlace('trip', e.currentTarget.scrollTop);
      }}
      data-testid="route-sheet-body"
      style={{
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {children}
    </div>
  );
}

export default function RouteScreen() {
  const app = useApp();
  const desktop = useIsDesktop();
  const { routeState } = app;

  // Desktop keeps the corridor map mounted under a stop's fiche, which takes
  // its place in the panel like on the map screen (StagePanel). A phone shows
  // the fiche full screen (App.tsx): this screen is then not mounted at all.
  const fiche = desktop && app.screen === 'detail';

  // Status decides the content, never the layout. `routeReady` drops when an
  // endpoint changes, so editing a computed route swaps back to the form.
  // `ready` as soon as a route STANDS — the current key's or the previous
  // one's — so the timeline and the corridor stay up through a recompute; the
  // computing and error blocks only when nothing standable exists (a cold
  // trip). Stage detail (skeleton stops, provisional notice, per-stage retry)
  // is the timeline's own business.
  const showForm = app.screen === 'routeSetup' || !app.routeReady;
  const phase: Phase = showForm
    ? 'form'
    : routeState.route
      ? 'ready'
      : routeState.geometry === 'error'
        ? 'error'
        : 'computing';

  // The sheet overlays the stage; the map keeps the FULL stage size at all
  // times, exactly like the map screen (see MapScreen for the whole story).
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageH, setStageH] = useState(0);
  const [sheetInset, setSheetInset] = useState(0);
  // Open on the way back from a station picked in the sheet
  const [returnPlace] = useState(() => listPlace('trip'));
  const [sheetOpen, setSheetOpen] = useState(returnPlace != null);
  useEffect(forgetListPlace, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStageH(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { panelRef, panelInset } = usePanelInset(desktop, fiche);

  // A phone's endpoint fields float over the map's top edge, and a route is fitted
  // right up to its bounds: without this the departure of a southbound trip
  // (or the arrival of a northbound one) is framed BEHIND the fields.
  const { topRef: fieldsRef, topInset } = useTopInset(stageRef, !desktop);
  const onCollapsedHeight = useCallback((h: number) => setSheetInset(h), []);

  const { editRoute } = app;
  const editTank = useCallback(() => {
    if (phase !== 'form') editRoute();
    setSheetOpen(true);
  }, [editRoute, phase]);

  // The submit acknowledges in place: the CTA goes busy while the addresses
  // geocode (the same spinner idiom as PlaceField), and `startRoute` guards
  // re-entry synchronously so a second tap cannot start a second pipeline.
  // « My position » as the destination carries no text — its point is what
  // says a destination is set.
  const hasDestination = app.toText.trim().length > 0 || app.toIsCurrentPosition;
  const canGo = hasDestination && !app.geocoding;
  const departureMissing = selectDepartureMissing(app);
  const startingLabel = app.awaitingFix ? m.map_locating() : m.route_geocoding_in_progress();
  // Without a destination, a phone's button asks for one: it opens the field.
  // In a window the empty field is right there, and asks by itself.
  const lastTripName = useLastTripName();
  const cta = !hasDestination ? (
    desktop && !lastTripName ? null : (
      <>
        {lastTripName && <LastTripRow name={lastTripName} />}
        {!desktop && (
          <button
            className="press"
            onClick={() => app.setSearchOpen('routeTo')}
            style={{ ...ctaStyle(true), marginTop: lastTripName ? 8 : undefined }}
          >
            {m.route_where_to()}
          </button>
        )}
      </>
    )
  ) : (
    <button
      className="press"
      onClick={() => (departureMissing ? app.askDeparture() : app.startRoute())}
      disabled={!canGo}
      style={ctaStyle(canGo)}
    >
      {app.geocoding ? (
        <span
          className="spin"
          role="status"
          aria-label={startingLabel}
          style={{ display: 'inline-block', lineHeight: 1 }}
        >
          ↻
        </span>
      ) : (
        departureMissing ? m.route_where_from() : m.route_compare_cta()
      )}
    </button>
  );

  // Results: the trip CTA rides the same bottom edge. It hands Maps the plan
  // on screen — never a result for older inputs (provisional, or a failed
  // recompute) nor one whose stations are still loading — and is absent on an
  // infeasible plan: there is no trip to start on a tank that cannot make it.
  const tripStops = selectRouteAnalysis(app).tripStops;
  const tripCta =
    phase === 'ready' &&
    tripStops != null &&
    routeState.corridor === 'ready' &&
    !routeState.provisional &&
    routeState.geometry !== 'error' ? (
      <button
        className="press"
        data-testid="route-start-trip"
        onClick={() => app.openTripInMaps(tripStops)}
        style={ctaStyle(true)}
      >
        {tripStops.length
          ? m.ribbon_start_trip({ count: tripStops.length })
          : m.ribbon_start_trip_direct()}
      </button>
    ) : null;
  const retryCta = (
    <button className="press" onClick={() => app.retryRoute()} style={ctaStyle(true)}>
      {m.ribbon_retry()}
    </button>
  );
  const footerCta = phase === 'form' ? cta : phase === 'error' ? retryCta : tripCta;

  const content =
    phase === 'form' ? (
      desktop ? <TripOptions /> : <RouteForm />
    ) : phase === 'ready' ? (
      <RouteTimeline />
    ) : phase === 'computing' ? (
      <RouteAwaited />
    ) : (
      <RouteError />
    );

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {app.screen !== 'detail' && <h1 className="sr-only">{m.route_setup_title()}</h1>}
      {/* One polite region for the whole pipeline, whole catalog sentences,
          announced once per stage transition. Focus never moves. */}
      <div className="sr-only" role="status" aria-live="polite">
        {app.geocoding
          ? startingLabel
          : phase === 'form'
            ? ''
            : stageSentence(routeState, selectRouteAnalysis(app), app.arrivalTankPct, app.fuel)}
        {/* An incomplete plan already names the country in its own sentence */}
        {phase === 'ready' &&
          routeState.corridor === 'ready' &&
          routeState.corridorMissing &&
          selectRouteAnalysis(app).plan?.status !== 'infeasible' && (
            <p>
              {m.ribbon_corridor_missing({ countries: countriesLabel(routeState.corridorMissing) })}
            </p>
          )}
      </div>
      <div
        ref={stageRef}
        className="map-stage"
        style={{
          position: 'relative',
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          background: C.mapBg,
        }}
      >
        {/* A phone's endpoint fields, under the status bar. 1010: the
            dropdowns cover the map's floating controls (1000) while staying
            under the scrim (1050) and the sheet (1100). */}
        {!desktop && (
          <div
            style={{
              position: 'absolute',
              left: 16,
              right: 16,
              top: 'calc(14px + var(--safe-top))',
              maxWidth: OVERLAY_MAX_WIDTH,
              zIndex: 1010,
              pointerEvents: 'none',
            }}
          >
            <div ref={fieldsRef}>
              <RouteFields />
            </div>
          </div>
        )}

        {/* Desktop: the trip, and the page of the stop picked in it */}
        {desktop && (
          <StagePanel
            panelRef={panelRef}
            testId="route-panel"
            hug={!fiche && (phase === 'form' || phase === 'error')}
            page={fiche}
            divider={false}
            header={
              <div style={{ padding: '16px 16px 8px' }}>
                <RouteFields />
              </div>
            }
            footer={footerCta}
          >
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{content}</div>
          </StagePanel>
        )}

        {/* Sheet open → the visible map dims and a tap on it closes the
            sheet. Phone only: the floating panel never needs pulling up. */}
        {!desktop && sheetOpen && (
          <button
            onClick={() => setSheetOpen(false)}
            aria-label={m.route_sheet_close_aria()}
            className="sheet-swap"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1050,
              background: C.scrimSoft,
              cursor: 'pointer',
            }}
          />
        )}

        {/* Phone: the bottom sheet — the map sheet's gesture engine with the
            route's content. Collapsed leads (recap / recommended stop), the
            CTA rides the bottom edge (« Compare » during setup, « Start the
            trip » once a plan stands), expanding reveals the whole form or
            the whole timeline. */}
        {!desktop && (
          <SheetShell
            stageH={stageH}
            onCollapsedHeight={onCollapsedHeight}
            expanded={sheetOpen}
            onExpandedChange={setSheetOpen}
            // The timeline runs longer than a screen — the route sheet opens
            // to the full stage (minus the shell's map peek strip)
            expandRatio={1}
            // The collapsed header changes with every pipeline commit; each
            // change landing instantly keeps the flap grabbable during a load
            instantContentResize
            hasBody
            expandAria={m.route_sheet_expand_aria()}
            collapseAria={m.route_sheet_collapse_aria()}
            header={(handle) => (
              <div style={{ padding: sheetOpen && phase !== 'form' ? '0 20px' : '0 20px 12px' }}>
                {handle}
                {/* Expanded past the form, the body opens on the timeline's
                    own trip header — repeating the lead right above it reads
                    as a doubled screen, not as a summary. The form keeps it:
                    its title and recap live here on a phone. */}
                {(!sheetOpen || phase === 'form') && (
                  <RouteLead phase={phase} open={sheetOpen} onTank={editTank} />
                )}
              </div>
            )}
            body={(scrollerRef, gestures) => (
              <SheetBody scrollerRef={scrollerRef} gestures={gestures} startAt={returnPlace?.scrollTop}>
                {content}
              </SheetBody>
            )}
            footer={
              footerCta ? <div style={{ padding: '4px 16px 14px' }}>{footerCta}</div> : undefined
            }
          />
        )}

        {/* Always the full stage, the rest lies over it. Last in the page: each
            pin is a stop of Tab, and the fields and the stops come before them.
            Mounted once for the whole flow: setup handing over to the results
            must not throw the view away. */}
        <div style={{ position: 'absolute', inset: 0 }}>
          <RouteMap
            bottomInset={desktop ? 0 : sheetInset}
            leftInset={desktop ? panelInset : 0}
            topInset={topInset}
          />
        </div>
      </div>
    </div>
  );
}
