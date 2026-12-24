import { useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import CrossIcon from './CrossIcon';
import { C, TYPE } from '../theme';
import { m } from '../paraglide/messages.js';
import {
  DEPARTURE_MAX_MS,
  DEPARTURE_STEP_MS,
  localDateTime,
  nextFullHour,
  parseDeparture,
} from '../lib/departure';
import { arrivalTimeLabel } from '../lib/labels';
import { useIsDesktop } from '../lib/layout';
import { selectDepartAt, useApp } from '../state/store';

/** When the trip leaves: a text at the end of the departure's line, or the
    chip the form gives the skin of (`chip`, told whether a time is set) */
export default function DepartureTime({ chip }: { chip?: (set: boolean) => CSSProperties }) {
  const app = useApp();
  const desktop = useIsDesktop();
  const departAt = selectDepartAt(app);
  const set = departAt != null;
  const when = set ? arrivalTimeLabel(departAt) : m.route_depart_now();
  /** What is typed digit by digit is no departure until it is whole */
  const [draft, setDraft] = useState<string | null>(null);
  const first = Math.ceil(app.hoursAt / DEPARTURE_STEP_MS) * DEPARTURE_STEP_MS;

  const open = (field: HTMLInputElement) => {
    // Set before the system's field opens: it starts there, and accepting the
    // time it opens on fires no event
    if (!set) flushSync(() => app.setDepartAt(nextFullHour(Date.now())));
    if (!desktop) return;
    try {
      field.showPicker();
    } catch {
      // Without a picker, the field takes the keys
    }
  };

  const ink = chip ? 'currentColor' : set ? C.accent : C.mut;
  const control = (
    <span
      className="depart-time"
      data-testid="depart-time"
      style={
        chip
          ? chip(set)
          : {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexShrink: 0,
              borderRadius: 6,
              fontSize: TYPE.fact,
              fontWeight: 600,
              color: ink,
            }
      }
    >
      <span style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 6 }}>
        <span aria-hidden>{chip ? m.route_depart_chip({ when }) : when}</span>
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
        {/* The system's own field, transparent over the words: a tap on it is
            what opens the picker of a phone */}
        <input
          type="datetime-local"
          aria-label={m.route_depart_aria({ when })}
          value={draft ?? (set ? localDateTime(departAt) : '')}
          min={localDateTime(first)}
          max={localDateTime(first + DEPARTURE_MAX_MS)}
          step={DEPARTURE_STEP_MS / 1000}
          onClick={(e) => open(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            open(e.currentTarget);
          }}
          onChange={(e) => {
            const text = e.target.value;
            const at = parseDeparture(text, Date.now());
            setDraft(text && at == null ? text : null);
            if (!text || at != null) app.setDepartAt(at);
          }}
          onBlur={() => setDraft(null)}
          style={{
            position: 'absolute',
            // Up to a full touch target, and no further than the cross
            inset: `-14px ${set ? 0 : -8}px -14px -8px`,
            width: `calc(100% + ${set ? 8 : 16}px)`,
            opacity: 0,
            // iOS zooms the page on the focus of a smaller one
            fontSize: TYPE.lead,
            cursor: 'pointer',
          }}
        />
      </span>
      {set && (
        <button
          className="press"
          aria-label={m.route_depart_clear_aria()}
          title={m.route_depart_clear_aria()}
          onClick={() => app.setDepartAt(null)}
          style={{
            display: 'flex',
            alignItems: 'center',
            width: 32,
            height: 44,
            // It runs over the gap before it, and past the end of the pill
            padding: '0 16px 0 4px',
            margin: '-16px -16px -16px -4px',
            cursor: 'pointer',
          }}
        >
          <CrossIcon color={ink} size={12} />
        </button>
      )}
    </span>
  );
  // As tall as the other chips of the form, whose press area runs past the pill
  return chip ? (
    <span style={{ height: 44, margin: '-4px 0', display: 'flex', alignItems: 'center' }}>{control}</span>
  ) : (
    control
  );
}
