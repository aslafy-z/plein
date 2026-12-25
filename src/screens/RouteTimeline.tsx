// The computed route as a timeline: header (trip, distance, strategy chips),
// then the road from departure to arrival in kilometre order — the fuel-stop
// PLAN (zero, one or several stops with the litres to buy at each), the
// browsable alternatives and the autonomy limit all sit on the one line, so
// where a station falls against the dry point is read off its position.
// Presentation of the READY state only — the route shell (RouteScreen) owns
// the stage, the sheet/panel this scrolls in, the computing/error states and
// the « Start the trip » CTA on its bottom edge.
//
// The stop cards keep their own presentation on purpose: they are a timeline
// with an « add to the trip » toggle, not the scannable rows ZoneList draws.
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { BUTTON_RADIUS, C, CHIP_RADIUS, TYPE, display, kicker, mono, priceInk, priceTag, twoLines } from '../theme';
import { agoLabel, fmtDecimal, fmtPrice, durationLabel } from '../lib/format';
import type { StationCountry } from '../data/stationIds';
import { arrivalTimeLabel, countriesLabel, fuelLabel, planStopLabel, stopHoursLabel } from '../lib/labels';
import { useIsDesktop } from '../lib/layout';
import Chip from '../components/Chip';
import PriceNote from '../components/PriceNote';
import { m } from '../paraglide/messages.js';
import type { Crossing, FuelId, RouteStation } from '../data/types';
import type { PriceEdges } from '../state/selectors';
import { atSea } from '../lib/crossings';
import type { InfeasibleDiagnostics } from '../lib/routeOptimizer';
import { isOldPrice } from '../lib/priceAge';
import FuelButton, { tripFuelStyle } from '../components/FuelButton';
import DottedLine from '../components/DottedLine';
import OldPriceAge from '../components/OldPriceAge';
import { TripFreshness } from '../components/Freshness';
import { LogoGlyph } from '../components/Logo';
import MarkedName from '../components/MarkedName';
import { shareButton } from '../components/ShareCard';
import ShareIcon from '../components/ShareIcon';
import EditIcon from '../components/EditIcon';
import ActionPill, { ActionPills, actionPillInk } from '../components/ActionPill';
import {
  useApp,
  routeFromLabel,
  routeToLabel,
  routeStationTier,
  selectRouteAnalysis,
  type RouteAnalysis,
  selectRouteOptions,
  selectStopGap,
  effectiveFuel,
  effectivePrice,
  type ArrivalEstimate,
  type FullTankTip,
  type PlanStopView,
  type RouteMode,
  type RouteState,
  tripName,
} from '../state/store';
import { corridorRetryable } from '../state/routePipeline';
import DepartureTime from '../components/DepartureTime';

/** `narrow`: three options share the width of a phone */
function strategyLabel(mode: RouteMode, narrow: boolean): string {
  switch (mode) {
    case 'balanced':
      return narrow ? m.ribbon_strategy_balanced_short() : m.ribbon_strategy_balanced();
    case 'price':
      return m.ribbon_strategy_price();
    case 'detour':
      return m.ribbon_strategy_detour();
  }
}

export const detourLabel = (detourMin: number) =>
  detourMin === 0 ? m.ribbon_no_detour() : m.ribbon_detour({ minutes: detourMin });

/** Litres with locale decimals — one digit under 10 L, whole litres above */
export const litresLabel = (litres: number) => fmtDecimal(litres, litres < 10 ? 1 : 0);

const eurosLabel = (cents: number) => fmtDecimal(cents / 100, 0);

/** « Fill up at KM 4: ≈ 10 € less than at the arrival » */
export const fullTankTipLabel = ({ station, savingCents }: FullTankTip) =>
  m.ribbon_full_tank_at({ km: Math.round(station.kmAlong), euros: eurosLabel(savingCents) });

/** Under this, the tank is full */
const FULL_WITHIN_LITRES = 1;

/** What there is to buy where the plan buys nothing */
const fillLabel = ({ fill }: PlanStopView) =>
  fill.litres < FULL_WITHIN_LITRES
    ? m.ribbon_plan_buy_none()
    : m.ribbon_fill({ litres: litresLabel(fill.litres), cost: fmtPrice(fill.costCents / 100) });

/** The same, without the cost */
export const fillShortLabel = ({ fill }: PlanStopView) =>
  fill.litres < FULL_WITHIN_LITRES
    ? m.ribbon_plan_buy_none()
    : m.ribbon_fill_short({ litres: litresLabel(fill.litres) });

/** « No prices after KM 25 », and where the next fill has to come before when
    the plan ends there. Null for a trip whose arrival has prices. */
export function pricesEndLabel({
  plan,
  priceEdges,
}: Pick<RouteAnalysis, 'plan' | 'priceEdges'>): string | null {
  if (priceEdges.toKm == null) return null;
  const km = Math.round(priceEdges.toKm);
  if (plan?.nextFillKm == null) return m.ribbon_prices_to({ km });
  const next = plan.nextFillKm;
  if (!priceEdges.toFuel) return m.ribbon_prices_to_next_fill({ km, next });
  const fuel = fuelLabel(priceEdges.toFuel);
  return priceEdges.toFuel === 'e85'
    ? m.ribbon_fuel_to_petrol({ fuel, km, next, petrol: fuelLabel(E85_PETROL) })
    : m.ribbon_fuel_to_next_fill({ fuel, km, next });
}

/** What a car on E85 takes where there is none */
const E85_PETROL: FuelId = 'unleaded95';

/** « No prices before KM 873 », or no station of the fuel */
function pricesStartLabel({ fromKm, fromFuel }: PriceEdges): string | null {
  if (fromKm == null) return null;
  const km = Math.round(fromKm);
  return fromFuel ? m.ribbon_fuel_from({ fuel: fuelLabel(fromFuel), km }) : m.ribbon_prices_from({ km });
}

/** « Plan computed: 1 fuel stop. », and how far it goes when it stops short */
function planStopsSentence(count: number, next: number | undefined, { toKm, toFuel }: PriceEdges): string {
  if (next == null || toKm == null) return m.ribbon_stage_plan_stops({ count });
  const km = Math.round(toKm);
  if (!toFuel) return m.ribbon_stage_plan_stops_next_fill({ count, km, next });
  const fuel = fuelLabel(toFuel);
  return toFuel === 'e85'
    ? m.ribbon_stage_plan_stops_fuel_petrol({ count, fuel, km, next, petrol: fuelLabel(E85_PETROL) })
    : m.ribbon_stage_plan_stops_fuel_next_fill({ count, fuel, km, next });
}

/** Headline of the no-plan block: short of range, or short of the arrival floor */
export function infeasibleTitle(
  diag: InfeasibleDiagnostics | undefined,
  arrivalTankPct: number,
  missing?: readonly StationCountry[],
  blocking?: RouteStation | null,
  edges?: PriceEdges,
  /** The fuel of the trip, when none of its stations sells it */
  notSold?: FuelId | null,
): string {
  // The trip may well be possible on the stations nobody could list
  if (missing) return m.ribbon_plan_incomplete_title();
  if (blocking) return m.ribbon_infeasible_stop_title();
  if (notSold) return m.ribbon_fuel_not_sold({ fuel: fuelLabel(notSold) });
  const start = diag?.noStationInRange && edges ? pricesStartLabel(edges) : null;
  if (start) return start;
  return diag?.arrivalFloorUnmet
    ? m.ribbon_infeasible_arrival_title({ percent: arrivalTankPct })
    : m.ribbon_infeasible_title();
}

/** Why no plan exists — structured diagnostics become one clear sentence */
function infeasibleLabel(
  diag: InfeasibleDiagnostics | undefined,
  leaveWithPct: number | null,
  arrivalTankPct: number,
  pricesFromKm: number | null,
  notSold: boolean,
): string | null {
  if (notSold && leaveWithPct != null) return m.ribbon_leave_with({ percent: leaveWithPct });
  if (diag?.arrivalFloorUnmet) return m.ribbon_infeasible_arrival({ percent: arrivalTankPct });
  if (notSold) return null;
  if (!diag || diag.noStationInRange) {
    if (leaveWithPct != null) return m.ribbon_infeasible_leave_with({ percent: leaveWithPct });
    return pricesFromKm == null ? m.ribbon_infeasible_no_station() : null;
  }
  return m.ribbon_infeasible_gap({ km: Math.round(diag.furthestReachableKm) });
}

function arrivalLabel(arrival: ArrivalEstimate | null, timeZone?: string): string {
  if (!arrival) return '';
  switch (arrival.kind) {
    case 'withStops':
      return m.ribbon_arrival_with_stops({
        count: arrival.stops,
        time: arrivalTimeLabel(arrival.at, timeZone),
        extra: arrival.extraMin,
      });
    case 'autonomyShort':
      return m.ribbon_arrival_autonomy_short();
    case 'arrivalFloorUnmet':
      return m.ribbon_arrival_floor_unmet({ percent: arrival.percent });
    case 'direct':
      return m.ribbon_arrival_direct({ time: arrivalTimeLabel(arrival.at, timeZone) });
  }
}

/**
 * One whole sentence for the polite live region — never assembled from
 * fragments, so a screen reader announces something that stands on its own.
 * The plan lands last: once the corridor stands and the matrix stage has
 * settled, the announcement is the plan itself, not the station count.
 */
export function stageSentence(
  s: RouteState,
  {
    plan,
    priceEdges,
    blockingStop,
    soldInstead,
  }: Pick<RouteAnalysis, 'plan' | 'priceEdges' | 'blockingStop' | 'soldInstead'>,
  arrivalTankPct: number,
  fuel: FuelId,
): string {
  if (s.geometry === 'loading') {
    return s.provisional ? m.ribbon_stage_provisional() : m.ribbon_computing();
  }
  if (s.geometry === 'error') {
    return s.route ? m.ribbon_stage_geometry_failed() : m.ribbon_error_fallback();
  }
  if (s.corridor === 'loading') return m.ribbon_stage_geometry();
  if (s.corridor === 'error') return m.ribbon_corridor_failed();
  if (s.corridor === 'ready') {
    if (s.stations.length === 0) return m.ribbon_stage_no_stations();
    if (s.matrix !== 'loading' && plan) {
      if (plan.status === 'direct') {
        return (
          (plan.nextFillKm != null && pricesEndLabel({ plan, priceEdges })) ||
          m.ribbon_stage_plan_direct()
        );
      }
      if (plan.status === 'planned') {
        return planStopsSentence(plan.stops.length, plan.nextFillKm, priceEdges);
      }
      if (s.corridorMissing) {
        return m.ribbon_plan_incomplete({ countries: countriesLabel(s.corridorMissing) });
      }
      const { diagnostics } = plan;
      return infeasibleTitle(
        diagnostics,
        arrivalTankPct,
        undefined,
        blockingStop,
        priceEdges,
        soldInstead && fuel,
      );
    }
    return m.ribbon_stage_stations({ count: s.stations.length });
  }
  return '';
}

/** Amber strip: a stale result kept on screen, or a stage that failed */
export const noticeStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  background: C.warnSoft,
  border: `1px solid ${C.warnBorder30}`,
  borderRadius: 12,
  padding: '10px 14px',
  color: C.warnText,
  fontSize: TYPE.text,
  fontWeight: 700,
  lineHeight: 1.4,
} as const;

function PinIcon({ color, filled }: { color: string; filled: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden>
      <path
        d="M5 1.8h6M6 1.8v4.4L3.8 9.4h8.4L10 6.2V1.8M8 9.4v5"
        style={{
          fill: filled ? color : 'none',
          stroke: color,
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }}
      />
    </svg>
  );
}

const skeletonBar = (width: number | string, height: number) => (
  <div className="skeleton" style={{ width, height, borderRadius: 5 }} />
);

/**
 * A stop the corridor stage has been asked for but has not returned yet. It
 * mirrors the real row — km line, name, price, add button — so the wait reads
 * as « a stop is coming here » instead of as an empty card. Widths vary per
 * row: three identical bars read as a rendering glitch.
 */
const skeletonNode = (i: number, sweep: boolean) => (
  <div
    key={`skeleton-${i}`}
    aria-hidden="true"
    style={{ position: 'relative', padding: '0 0 14px' }}
  >
    <div
      style={{
        position: 'absolute',
        left: -24,
        top: 16,
        width: 14,
        height: 14,
        borderRadius: '50%',
        background: C.bg,
        border: `3px solid ${C.faint}`,
      }}
    />
    <div
      className={sweep ? 'skeleton-row' : undefined}
      style={{
        background: C.surface,
        border: `1px solid ${C.border}`,
        borderRadius: 14,
        padding: '12px 14px',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {skeletonBar(['42%', '52%', '46%'][i % 3], 10)}
        {skeletonBar(['68%', '58%', '75%'][i % 3], 13)}
      </div>
      {skeletonBar(52, 16)}
      <div
        className="skeleton"
        style={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0 }}
      />
    </div>
  </div>
);

/** Timeline endpoints — shared by the real timeline and the one still loading */
const departureNode = (place: string, sub: string) => (
  <div style={{ position: 'relative', padding: '0 0 18px' }}>
    <div
      style={{
        position: 'absolute',
        left: -26,
        top: 2,
        width: 18,
        height: 18,
        borderRadius: '50%',
        background: C.accent,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div style={{ width: 6, height: 6, borderRadius: '50%', background: C.onAccent }} />
    </div>
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
      <div style={{ flex: 1, minWidth: 0, fontSize: TYPE.text, fontWeight: 700, color: C.ink }}>
        {m.ribbon_departure({ place })}
      </div>
      <DepartureTime />
    </div>
    <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 1 }}>{sub}</div>
  </div>
);

const arrivalNode = (place: string, sub: string, ref?: Ref<HTMLDivElement>) => (
  <div ref={ref} data-testid="route-arrival" style={{ position: 'relative' }}>
    <div
      style={{
        position: 'absolute',
        left: -24,
        top: 0,
        width: 14,
        height: 14,
        borderRadius: 4,
        // The square of the field and of the map's marker
        background: C.ink,
      }}
    />
    <div style={{ fontSize: TYPE.text, fontWeight: 700, color: C.ink }}>{m.ribbon_arrival({ place })}</div>
    <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 1 }}>{sub}</div>
  </div>
);

/**
 * A cold computation has no geometry to draw yet, but it does know the trip
 * that was asked for. Showing that skeleton beats a bare sentence: the wait
 * looks like the result it is turning into, and nothing here is invented —
 * the endpoints are the user's own input and the range comes from the tank,
 * not from a route. The sentence still goes out through the live region.
 */
export function RouteAwaited() {
  const app = useApp();
  const desktop = useIsDesktop();
  const analysis = selectRouteAnalysis(app);
  return (
    <div style={{ position: 'relative', margin: '14px 22px 20px', paddingLeft: 26 }}>
      <div
        style={{
          position: 'absolute',
          left: 7,
          top: 8,
          bottom: 8,
          width: 4,
          borderRadius: 2,
          background: C.rail,
        }}
      />
      {departureNode(
        routeFromLabel(app),
        m.ribbon_departure_tank({ percent: app.startTankPct, km: analysis.rangeKm }),
      )}
      {[0, 1, 2].map((i) => skeletonNode(i, !desktop))}
      {arrivalNode(routeToLabel(app), '')}
    </div>
  );
}

/** Where the tank runs dry on the timeline — between two stations, or after the last one */
const limitMarker = (limitKm: number, ref?: Ref<HTMLDivElement>) => (
  <div
    key="limit-marker"
    ref={ref}
    data-testid="limit-marker"
    style={{ position: 'relative', padding: '0 0 14px' }}
  >
    <div
      style={{
        position: 'absolute',
        left: -22,
        top: 5,
        width: 10,
        height: 10,
        borderRadius: '50%',
        background: C.warn,
      }}
    />
    <div style={{ fontSize: TYPE.fact, color: C.warn, fontWeight: 700 }}>
      {m.ribbon_autonomy_limit({ km: limitKm })}
    </div>
  </div>
);

/** A ferry of the trip, at its place on the line, which is dashed along it */
const crossingNode = (c: Crossing) => (
  <div
    key={`ferry-${c.fromKm}`}
    data-testid="crossing"
    style={{ position: 'relative', padding: '4px 0 18px', fontSize: TYPE.fact, color: C.mut }}
  >
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        left: -19,
        top: 0,
        bottom: 8,
        width: 4,
        background: `repeating-linear-gradient(${C.bg} 0 5px, transparent 5px 10px)`,
      }}
    />
    {m.ribbon_crossing({
      from: Math.round(c.fromKm),
      to: Math.round(c.toKm),
      duration: durationLabel(c.durationMin),
    })}
  </div>
);

const pricesNode = (text: string) => (
  <div
    key={text}
    data-testid="prices-edge"
    style={{ position: 'relative', padding: '0 0 14px', fontSize: TYPE.fact, color: C.mut }}
  >
    {text}
  </div>
);

export default function RouteTimeline() {
  const app = useApp();
  const desktop = useIsDesktop();
  const { fuel, tank, routeMode, routeState } = app;
  const analysis = selectRouteAnalysis(app);
  const options = selectRouteOptions(app);
  const narrow = options.length > 2;
  const route = routeState.route;
  // A displayed result is always labelled with the endpoints it was computed
  // for; only a screen with no result yet shows what is being requested.
  const fromLabel = route ? routeState.endpoints.from : routeFromLabel(app);
  const arrivalPlace = route ? routeState.endpoints.to : routeToLabel(app);

  // The rail is measured, not proportional: it ends ON the arrival square
  // and turns grey AT the range-limit dot, wherever the rows between them
  // put those two. A percentage of the column's height drew the dry point
  // between the wrong rows as soon as cards of different heights stacked up.
  const bodyRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const arrivalRef = useRef<HTMLDivElement>(null);
  const [rail, setRail] = useState<{ end: number; split: number | null } | null>(null);
  // The last values set, compared BEFORE calling setRail: the effect runs on
  // every commit, and even a no-op updater schedules a synchronous re-render
  // from a layout effect — enough to trip React's nested-update limit.
  const railRef = useRef(rail);
  const measureRail = useCallback(() => {
    const arrival = arrivalRef.current;
    if (!arrival) return;
    // Centres of the arrival square (14px at top 0) and the limit dot (10px
    // at top 5), in the body's coordinates
    const end = arrival.offsetTop + 7;
    const marker = markerRef.current;
    const split = marker ? marker.offsetTop + 10 : null;
    const last = railRef.current;
    if (last && last.end === end && last.split === split) return;
    railRef.current = { end, split };
    setRail(railRef.current);
  }, []);
  // Rows reorder without the column changing height (a strategy chip swaps
  // which station is the stop): re-measure after every commit, cheaply…
  useLayoutEffect(measureRail);
  // …and on reflow the commits do not see (a resized panel rewraps names).
  // The body mounts with the first route, so that is when to observe it.
  const hasRoute = route != null;
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const ro = new ResizeObserver(measureRail);
    ro.observe(body);
    return () => ro.disconnect();
  }, [measureRail, hasRoute]);

  const toggleLabel = (st: RouteStation) =>
    app.plannedStops[st.id]
      ? m.ribbon_remove_stop_aria({ station: tripName(analysis, st) })
      : m.ribbon_add_stop_aria({ station: tripName(analysis, st) });
  const toggleStyle = (id: string, size: number) => {
    const inRun = !!app.plannedStops[id];
    return {
      width: size,
      height: size,
      borderRadius: CHIP_RADIUS,
      background: inRun ? C.accent : 'transparent',
      color: inRun ? C.onAccent : C.mut,
      border: inRun ? `1.5px solid ${C.accent}` : `1.5px solid ${C.controlRing}`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: size >= 40 ? TYPE.lead : TYPE.name,
      fontWeight: 800,
      cursor: 'pointer',
      flexShrink: 0,
      boxSizing: 'border-box' as const,
    };
  };

  // The minutes a stop adds, on the plan's own legs — routed when the matrix
  // answered. The load-time `detourMin` estimate only stands in for a station
  // the candidate set does not cover.
  const detourOf = (st: RouteStation) => analysis.detourMinById[st.id] ?? st.detourMin;

  // Whether the pump will be open when the trip gets there. Closed is a
  // warning: the plan stops where the tank needs it, not where it is handy.
  const isOld = (st: RouteStation) => isOldPrice(effectivePrice(st, fuel), fuel, app.hoursAt);
  const hoursLine = (st: RouteStation) => {
    const hours = analysis.hoursAtArrivalById[st.id];
    if (!hours) return null;
    return (
      <div
        data-testid="stop-hours"
        style={{
          fontSize: TYPE.fact,
          color: hours.status.open ? C.mut : C.warn,
          fontWeight: hours.status.open ? 400 : 700,
          marginTop: 2,
        }}
      >
        {stopHoursLabel(hours.status, arrivalTimeLabel(hours.at, hours.timeZone))}
      </div>
    );
  };

  // ── Plan stop card ──────────────────────────────────────────────────────────
  const planStopNode = (view: PlanStopView, index: number, count: number) => {
    const st = view.station;
    const gap = selectStopGap(app, view);
    const stopFuel = effectiveFuel(st, fuel) ?? fuel;
    const inRun = !!app.plannedStops[st.id];
    return (
      <div
        key={st.id}
        data-testid="plan-stop"
        data-station-id={st.id}
        style={{ position: 'relative', padding: '0 0 14px' }}
      >
        <div
          style={{
            position: 'absolute',
            left: -27,
            top: 22,
            width: 20,
            height: 20,
            borderRadius: '50%',
            background: C.accent,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: C.onAccent,
            fontSize: TYPE.caps,
            fontWeight: 800,
          }}
        >
          {count > 1 ? index + 1 : <LogoGlyph size={13} color={C.onAccent} />}
        </div>
        <div
          style={{
            background: C.card,
            border: `1px solid ${C.accentBorderStrong}`,
            borderRadius: 16,
            padding: '12px 16px 14px',
            color: C.ink,
            boxShadow: `0 10px 26px ${C.shadow35}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LogoGlyph size={15} color={C.ink} />
            <span style={{ ...kicker(), flex: 1 }}>
              {planStopLabel(view.role, index, count)}
            </span>
            <span style={{ fontSize: TYPE.caps, color: C.mut, whiteSpace: 'nowrap' }}>
              {m.ribbon_km_marker({ km: Math.round(st.kmAlong) })} · {detourLabel(detourOf(st))}
            </span>
          </div>
          <button
            data-opens-station={st.id}
            onClick={() => app.openStation(st.id)}
            data-testid="stop-station"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginTop: 8,
              width: '100%',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: TYPE.lead, fontWeight: 700, color: C.ink }}>
                <MarkedName id={st.id} name={tripName(analysis, st)} />
              </div>
              <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }}>
                {view.stop.purchasedLitres > 0
                  ? m.ribbon_plan_buy({
                      litres: litresLabel(view.stop.purchasedLitres),
                      cost: fmtPrice(view.stop.purchaseCostCents / 100),
                    })
                  : fillLabel(view)}
              </div>
              {isOld(st) && <OldPriceAge ago={agoLabel(effectivePrice(st, fuel)?.updatedAt)} />}
              {hoursLine(st)}
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ font: mono(700, TYPE.title), color: isOld(st) ? C.mut : priceInk[routeStationTier(app, st)], whiteSpace: 'nowrap' }}>
                {fmtPrice(effectivePrice(st, fuel)?.value)} €
              </div>
              <PriceNote price={effectivePrice(st, fuel)} />
              {gap != null && (
                <div data-testid="stop-gap" style={priceTag}>
                  {m.sheet_row_delta({ delta: fmtPrice(gap) })}
                </div>
              )}
              {/* Only when it is not the fuel asked for: Unleaded 95 when E10
                  fell back on it */}
              {stopFuel !== fuel && (
                <div style={{ fontSize: TYPE.fact, color: C.mut, whiteSpace: 'nowrap' }}>
                  {m.sheet_per_litre({ fuel: fuelLabel(stopFuel) })}
                </div>
              )}
            </div>
          </button>
          {view.fullTankSavingCents != null && (
            <div
              data-testid="stop-full-tank"
              style={{ fontSize: TYPE.fact, fontWeight: 700, color: C.accent, marginTop: 6 }}
            >
              {m.ribbon_full_tank({ euros: eurosLabel(view.fullTankSavingCents) })}
            </div>
          )}
          {/* « Go there » is the station alone — a secondary action now
              that « Start the trip » (the sheet's CTA) hands over the whole
              itinerary, this stop included */}
          <div style={{ display: 'flex', gap: 10, marginTop: 12, alignItems: 'center' }}>
            <ActionPill onClick={() => app.openInMaps(st)} label={m.ribbon_go_there()} />
            <div style={{ flex: 1 }} />
            {/* The plan already stops here: what is left to say is that it
                must, whatever else changes */}
            <ActionPill
              tone={inRun ? 'accent' : 'neutral'}
              onClick={() => app.togglePlannedStop(st.id)}
              icon={<PinIcon color={actionPillInk(inRun ? 'accent' : 'neutral')} filled={inRun} />}
              label={inRun ? m.ribbon_kept_stop() : m.ribbon_keep_stop()}
              aria-label={
                inRun
                  ? m.ribbon_kept_stop_aria({ station: tripName(analysis, st) })
                  : m.ribbon_keep_stop_aria({ station: tripName(analysis, st) })
              }
            />
          </div>
        </div>
      </div>
    );
  };

  // ── Alternative: a compact row on the line ─────────────────────────────────
  // Lighter than a plan stop on purpose — a hollow dot and no frame — so the
  // plan's cards stay the headline while the alternatives sit at their km.
  const plainNode = (st: RouteStation) => {
    const inRun = !!app.plannedStops[st.id];
    return (
      <div
        key={st.id}
        data-testid="plan-alternative"
        data-station-id={st.id}
        style={{ position: 'relative', padding: '0 0 14px' }}
      >
        <div
          style={{
            position: 'absolute',
            left: -24,
            top: 13,
            width: 14,
            height: 14,
            borderRadius: '50%',
            background: C.bg,
            border: `3px solid ${C.faint}`,
          }}
        />
        <div
          style={{
            borderRadius: 12,
            padding: '4px 0 4px 2px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <button
            data-opens-station={st.id}
            onClick={() => app.openStation(st.id)}
            className="reach"
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: TYPE.fact, color: C.mut, fontWeight: 700 }}>
                {m.ribbon_km_marker({ km: Math.round(st.kmAlong) })} · {detourLabel(detourOf(st))}
              </div>
              <div
                style={{
                  // As small as the two ends of the trip: the advised stop leads
                  fontSize: TYPE.text,
                  fontWeight: 700,
                  color: C.body,
                  marginTop: 1,
                  ...twoLines,
                }}
              >
                <MarkedName id={st.id} name={tripName(analysis, st)} />
              </div>
              {isOld(st) && <OldPriceAge ago={agoLabel(effectivePrice(st, fuel)?.updatedAt)} />}
              {hoursLine(st)}
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ font: mono(700, TYPE.name), color: isOld(st) ? C.mut : priceInk[routeStationTier(app, st)], whiteSpace: 'nowrap' }}>
                {fmtPrice(effectivePrice(st, fuel)?.value)} €
              </div>
              <PriceNote price={effectivePrice(st, fuel)} />
            </div>
          </button>
          <button
            className="press"
            onClick={() => app.togglePlannedStop(st.id)}
            title={toggleLabel(st)}
            aria-label={toggleLabel(st)}
            style={toggleStyle(st.id, 32)}
          >
            {inRun ? '✓' : '+'}
          </button>
        </div>
      </div>
    );
  };

  if (!route) return null;

  const plan = analysis.plan;
  const limitPct = Math.max(8, Math.min(92, (analysis.limitKm / route.distanceKm) * 100));

  // The road in kilometre order: the plan's stops, the alternatives and the
  // dry point on one line. A station AT the limit is still reachable, so it
  // sorts before the marker; the sort is stable, so equal kms keep the plan
  // ahead of an alternative.
  const count = analysis.planStops.length;
  const onLine: { km: number; rank: number; node: ReactNode }[] = [];
  if (plan?.status === 'planned') {
    analysis.planStops.forEach((view, i) =>
      onLine.push({ km: view.station.kmAlong, rank: 0, node: planStopNode(view, i, count) }),
    );
  }
  for (const st of analysis.alternatives) {
    onLine.push({ km: st.kmAlong, rank: 1, node: plainNode(st) });
  }
  if (analysis.showLimit) {
    onLine.push({ km: analysis.limitKm, rank: 2, node: limitMarker(analysis.limitKm, markerRef) });
  }
  const pricesEnd = pricesEndLabel(analysis);
  const { fromKm, toKm } = analysis.priceEdges;
  // The headline of the plan says it already when there is no stop to make
  if (pricesEnd && toKm != null && !(plan?.status === 'direct' && plan.nextFillKm != null)) {
    onLine.push({ km: toKm, rank: 3, node: pricesNode(pricesEnd) });
  }
  if (fromKm != null && !(plan?.status === 'infeasible' && plan.diagnostics?.noStationInRange)) {
    onLine.push({
      km: fromKm,
      rank: -1,
      node: pricesNode(pricesStartLabel(analysis.priceEdges)!),
    });
  }
  // After the station of the port it leaves
  for (const c of route.crossings ?? []) onLine.push({ km: c.fromKm, rank: 4, node: crossingNode(c) });
  onLine.sort((a, b) => a.km - b.km || a.rank - b.rank);

  // Measured once laid out; the proportional split only stands in for the
  // first paint. No dry point on the line → the whole road is within range.
  const railTop = 8;
  const railStyle = rail
    ? {
        top: railTop,
        height: Math.max(0, rail.end - railTop),
        background:
          rail.split != null
            ? `linear-gradient(${C.accent} 0 ${rail.split - railTop}px, ${C.rail} ${rail.split - railTop}px)`
            : analysis.showLimit
              ? `linear-gradient(${C.accent} 0 ${limitPct}%, ${C.rail} ${limitPct}%)`
              : C.accent,
      }
    : {
        top: railTop,
        bottom: railTop,
        background: `linear-gradient(${C.accent} 0 ${limitPct}%, ${C.rail} ${limitPct}%)`,
      };

  const pills = (
    <ActionPills>
      {/* The URL already carries the trip, but an installed PWA has no
          address bar to copy it from — same share path as the map view.
          Icon-only: a labelled pill squeezes the Catalan eyebrow. */}
      <ActionPill
        {...shareButton('trip')}
        onClick={() => app.shareRoute()}
        aria-label={m.ribbon_share_aria()}
        icon={<ShareIcon color={actionPillInk('accent')} size={15} />}
      />
      {/* The endpoints are editable in their own fields: this is
          the way back to the preferences and the tank */}
      <ActionPill
        onClick={() => app.editRoute()}
        label={m.ribbon_edit()}
        icon={<EditIcon color={actionPillInk('accent')} size={14} />}
      />
    </ActionPills>
  );
  const purchase =
    plan?.status === 'planned' &&
    analysis.purchaseLitres &&
    analysis.purchaseCostCents != null
      ? {
          litres: litresLabel(analysis.purchaseLitres),
          cost: fmtPrice(analysis.purchaseCostCents / 100),
        }
      : null;
  // Plans arrive with different amounts left in the tank: without that figure,
  // one that buys litres it delivers at the destination reads as more expensive
  const left =
    analysis.destinationFuelLitres != null ? litresLabel(analysis.destinationFuelLitres) : null;
  // The card of an only stop already says what to buy there
  const costLine = !purchase
    ? null
    : count === 1
      ? left && m.ribbon_fuel_at_destination({ litres: left })
      : left
        ? m.ribbon_trip_cost_left({ ...purchase, left })
        : m.ribbon_trip_cost(purchase);

  const ferryKm = Math.round(atSea(route, 0, route.distanceKm).km);
  const ferryLine = ferryKm > 0 && m.ribbon_ferry_part({ km: ferryKm });

  return (
    <div style={{ padding: '4px 0 20px' }}>
      {/* Header */}
      <div style={{ padding: '0 22px' }}>
        {desktop ? (
          // The two fields over it are its title
          <div
            data-testid="trip-summary"
            style={{ display: 'flex', alignItems: 'center', gap: 10 }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 }}>
                <span style={{ fontSize: TYPE.lead, fontWeight: 700, color: C.ink, whiteSpace: 'nowrap' }}>
                  {m.ribbon_distance_duration({
                    km: Math.round(route.distanceKm),
                    duration: durationLabel(route.durationMin),
                  })}
                </span>
                <FuelButton style={tripFuelStyle} />
              </div>
              {(ferryLine || costLine) && (
                <DottedLine style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 3 }}>
                  {ferryLine}
                  {costLine}
                </DottedLine>
              )}
            </div>
            {pills}
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  ...kicker(),
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {m.ribbon_header()}
              </span>
              {pills}
            </div>
            <h2 style={{ ...display(TYPE.title), margin: '4px 0 0' }}>
              {fromLabel} → {arrivalPlace}
            </h2>
            <DottedLine style={{ marginTop: 6, fontSize: TYPE.text, color: C.mut }}>
              {m.ribbon_distance_duration({
                km: Math.round(route.distanceKm),
                duration: durationLabel(route.durationMin),
              })}
              {ferryLine}
              <FuelButton style={tripFuelStyle} />
              {m.ribbon_tank({ tank })}
              {costLine}
            </DottedLine>
          </>
        )}
        {options.length > 0 && (
          <div style={{ display: 'flex', gap: 8, marginTop: 14, marginBottom: 6 }}>
            {options.map(({ modes, price, detourMin }) => {
              const active = modes.includes(routeMode);
              return (
                <button
                  key={modes[0]}
                  className="press"
                  data-testid="route-option"
                  onClick={() => app.setRouteMode(modes[0])}
                  aria-pressed={active}
                  style={{
                    flex: '1 1 0',
                    minWidth: 0,
                    background: active ? C.accent : 'transparent',
                    color: active ? C.onAccent : C.ink,
                    padding: narrow ? '8px 8px 9px 10px' : '8px 12px 9px',
                    borderRadius: BUTTON_RADIUS,
                    border: `1px solid ${active ? C.accent : C.border12}`,
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition:
                      'background .25s var(--ease-snap), border-color .25s var(--ease-snap), color .25s var(--ease-snap), transform .16s var(--ease-snap)',
                  }}
                >
                  <div style={{ fontSize: TYPE.text, fontWeight: 700 }}>
                    {strategyLabel(modes[0], narrow)}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: narrow ? 'column' : 'row',
                      flexWrap: 'wrap',
                      columnGap: 8,
                      marginTop: 2,
                      fontSize: TYPE.fact,
                      fontWeight: 500,
                      color: active ? C.onAccent : C.body,
                    }}
                  >
                    <span style={{ font: mono(700, TYPE.text), whiteSpace: 'nowrap' }}>
                      {fmtPrice(price)} €
                    </span>
                    <span>
                      {narrow
                        ? m.ribbon_detour_short({ minutes: detourMin })
                        : detourLabel(detourMin)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
        <TripFreshness style={{ margin: '8px 0 2px' }} />
        {/* Routed matrix settled without cells → the plan runs on geometric
            estimates. Quiet while the matrix is still loading: flashing the
            notice before the answer had a chance to land would cry wolf. */}
        {analysis.quality === 'estimated' && routeState.matrix !== 'loading' && (
          <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 2 }} data-testid="plan-estimated">
            {m.ribbon_estimated_notice()}
          </div>
        )}
      </div>

      {/* A result for older inputs, or a failed recompute, stays on screen —
          but never silently: it is labelled and, when failed, retryable. */}
      {routeState.geometry === 'error' ? (
        <div style={{ margin: '12px 22px 0', ...noticeStyle }}>
          <span style={{ flex: 1 }}>{m.ribbon_geometry_failed_notice()}</span>
          <Chip size="small" onClick={() => app.retryRoute()}>
            {m.ribbon_retry()}
          </Chip>
        </div>
      ) : routeState.provisional ? (
        <div style={{ margin: '12px 22px 0', ...noticeStyle }}>
          <span style={{ flex: 1 }}>{m.ribbon_provisional_notice()}</span>
        </div>
      ) : null}

      {/* Timeline body */}
      <div ref={bodyRef} style={{ position: 'relative', margin: '14px 22px 0', paddingLeft: 26 }}>
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 7,
            width: 4,
            borderRadius: 2,
            ...railStyle,
          }}
        />

        {/* Departure */}
        {departureNode(
          fromLabel,
          m.ribbon_departure_tank({ percent: app.startTankPct, km: analysis.rangeKm }),
        )}

        {/* The plan — placeholders while the corridor runs, retry when it
            failed, then the direct / stops / infeasible states */}
        {routeState.corridor === 'loading' && !plan ? (
          [0, 1, 2].map((i) => skeletonNode(i, !desktop))
        ) : routeState.corridor === 'error' ? (
          <div style={{ position: 'relative', padding: '0 0 14px' }}>
            <div style={noticeStyle}>
              <span style={{ flex: 1 }}>
                {routeState.corridorError ?? m.ribbon_corridor_failed()}
              </span>
              {corridorRetryable(routeState) && (
                <Chip size="small" onClick={() => app.retryCorridor()}>
                  {m.ribbon_retry()}
                </Chip>
              )}
            </div>
          </div>
        ) : (
          <>
            {routeState.corridorMissing && (
              <div style={{ position: 'relative', padding: '0 0 14px' }}>
                <div style={noticeStyle} data-testid="corridor-missing">
                  <span style={{ flex: 1 }}>
                    {plan?.status === 'infeasible'
                      ? m.ribbon_plan_incomplete({
                          countries: countriesLabel(routeState.corridorMissing),
                        })
                      : m.ribbon_corridor_missing({
                          countries: countriesLabel(routeState.corridorMissing),
                        })}
                  </span>
                  {corridorRetryable(routeState) && (
                    <Chip size="small" onClick={() => app.retryCorridor()}>
                      {m.ribbon_retry()}
                    </Chip>
                  )}
                </div>
              </div>
            )}
            {plan?.status === 'direct' && (
              <div style={{ position: 'relative', padding: '0 0 14px' }} data-testid="plan-direct">
                <div
                  style={{
                    background: C.accentSoft,
                    border: `1px solid ${C.accentBorder}`,
                    borderRadius: 14,
                    padding: '12px 16px',
                  }}
                >
                  <div style={{ fontSize: TYPE.text, fontWeight: 800, color: C.accent }}>
                    {(plan.nextFillKm != null && pricesEnd) || m.ribbon_no_stop_needed()}
                  </div>
                  {analysis.destinationFuelLitres != null && (
                    <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 3 }}>
                      {m.ribbon_fuel_at_destination({
                        litres: litresLabel(analysis.destinationFuelLitres),
                      })}
                    </div>
                  )}
                  {analysis.fullTankTip && (
                    <button
                      className="reach"
                      data-testid="full-tank-tip"
                      onClick={() => app.togglePlannedStop(analysis.fullTankTip!.station.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        width: '100%',
                        marginTop: 8,
                        fontSize: TYPE.fact,
                        fontWeight: 700,
                        color: C.accent,
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ flex: 1 }}>{fullTankTipLabel(analysis.fullTankTip)}</span>
                      <span aria-hidden style={{ fontSize: TYPE.name, fontWeight: 800 }}>
                        +
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
            {plan?.status === 'infeasible' && !routeState.corridorMissing && (
              <div
                style={{ position: 'relative', padding: '0 0 14px' }}
                data-testid="plan-infeasible"
              >
                <div
                  style={{
                    background: C.card,
                    border: `1px solid ${C.warn}`,
                    borderRadius: 14,
                    padding: '12px 16px',
                  }}
                >
                  <div style={{ fontSize: TYPE.text, fontWeight: 800, color: C.warn }}>
                    {infeasibleTitle(
                      plan.diagnostics,
                      app.arrivalTankPct,
                      undefined,
                      analysis.blockingStop,
                      analysis.priceEdges,
                      analysis.soldInstead && fuel,
                    )}
                  </div>
                  {analysis.soldInstead && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 8,
                        margin: '10px 0',
                      }}
                    >
                      <span style={{ color: C.mut, fontSize: TYPE.text }}>{m.sheet_sold_here()}</span>
                      {analysis.soldInstead.map((f) => (
                        <Chip key={f} size="small" onClick={() => app.setFuel(f)}>
                          {fuelLabel(f)}
                        </Chip>
                      ))}
                    </div>
                  )}
                  <div style={{ fontSize: TYPE.fact, color: C.mut, marginTop: 3, lineHeight: 1.45 }}>
                    {analysis.blockingStop
                      ? `${tripName(analysis, analysis.blockingStop)} · ${m.ribbon_km_marker({ km: Math.round(analysis.blockingStop.kmAlong) })}`
                      : infeasibleLabel(
                          plan.diagnostics,
                          analysis.leaveWithPct,
                          app.arrivalTankPct,
                          fromKm,
                          analysis.soldInstead != null,
                        )}
                  </div>
                  {analysis.blockingStop && (
                    <div style={{ display: 'flex', marginTop: 10 }}>
                      <ActionPill
                        onClick={() => app.togglePlannedStop(analysis.blockingStop!.id)}
                        label={m.ribbon_remove_stop()}
                        aria-label={m.ribbon_remove_stop_aria({
                          station: tripName(analysis, analysis.blockingStop),
                        })}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
            {onLine.map((e) => e.node)}
            {routeState.corridor === 'ready' && routeState.stations.length === 0 && (
              <div
                style={{ position: 'relative', padding: '0 0 14px', fontSize: TYPE.text, color: C.mut }}
              >
                {m.ribbon_no_stops()}
              </div>
            )}
            {analysis.invalidPlannedStopIds.length > 0 && (
              <div style={{ position: 'relative', padding: '0 0 14px', fontSize: TYPE.fact, color: C.warn }}>
                {m.ribbon_manual_stops_invalid()}
              </div>
            )}
          </>
        )}

        {/* Arrival */}
        {arrivalNode(arrivalPlace, arrivalLabel(analysis.arrival, analysis.arrivalTimeZone), arrivalRef)}
      </div>
    </div>
  );
}
