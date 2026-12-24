// The What's new log, newest first. No « New » badge: under a « What's new »
// title it said the same thing twice, and the split below already tells the
// news from the history. Opened from the map's sparkle (WhatsNewButton) or from
// Settings › What's new — never on its own. Being open is nav state
// (`whatsNewOpen`, which also says how it opened), so the system Back closes
// it like the filters.
//
// From the sparkle the news leads and the earlier entries wait behind « See
// earlier changes », unrolled in place; from Settings the whole history is
// open (`splitChangelog` decides which is which).
//
// An entry shipped by a production promotion carries a small ↗ pill on its
// date line: the release page, for whoever wants more than the few lines the
// entry allows.
//
// Same split as the filters: the phone's drag-to-dismiss ModalSheet, and on a
// window a glass card. Unlike the filters it is not anchored to anything it
// corrects, so the card is centered over a dimmed stage.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/store';
import { useIsDesktop, useSideways } from '../lib/layout';
import { CHANGELOG, changelogDate, splitChangelog, type ChangelogEntry } from '../lib/changelog';
import { calendarDateLabel } from '../lib/format';
import { m } from '../paraglide/messages.js';
import { BUTTON_RADIUS, C, TYPE, ctaStyle, display, glass } from '../theme';
import ActionPill, { actionPillInk } from './ActionPill';
import CrossIcon from './CrossIcon';
import ExternalIcon from './ExternalIcon';
import { useDialogFocus } from '../lib/focus';
import ModalSheet from './ModalSheet';

export default function WhatsNewSheet() {
  const app = useApp();
  const desktop = useIsDesktop();
  const sideways = useSideways();
  const close = () => app.setWhatsNewOpen(null);

  // Escape closes — captured on the window, focus may still sit on the map
  const appRef = useRef(app);
  appRef.current = app;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      appRef.current.setWhatsNewOpen(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const cardRef = useRef<HTMLDivElement>(null);
  useDialogFocus(cardRef, desktop);

  const { lead, earlier } = splitChangelog(
    CHANGELOG,
    app.whatsNewFresh,
    app.whatsNewOpen ?? 'all',
  );
  const [unrolled, setUnrolled] = useState(false);
  // The unroll button goes away with the click, and focus must not fall to
  // the document: it lands on the first entry it revealed
  const firstEarlierRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (unrolled) firstEarlierRef.current?.focus({ preventScroll: true });
  }, [unrolled]);

  const entry = (e: ChangelogEntry, divided: boolean, ref?: React.Ref<HTMLElement>) => (
    <section
      key={e.id}
      ref={ref}
      tabIndex={ref ? -1 : undefined}
      aria-labelledby={`whatsnew-${e.id}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        paddingTop: divided ? 16 : 0,
        borderTop: divided ? `1px solid ${C.divider}` : undefined,
        outline: 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <time dateTime={e.id.slice(0, 10)} style={{ fontSize: TYPE.fact, color: C.mut }}>
          {calendarDateLabel(changelogDate(e.id))}
        </time>
        {e.details && (
          // The long version, kept to a corner of the entry's date line: one
          // stacked button per entry next to « See earlier changes » was a
          // column of buttons for a few lines of news
          <div style={{ marginLeft: 'auto' }}>
            <ActionPill
              tone="neutral"
              icon={<ExternalIcon color={actionPillInk('neutral')} />}
              aria-label={m.whatsnew_details_aria()}
              onClick={() => window.open(e.details, '_blank', 'noopener,noreferrer')}
            />
          </div>
        )}
      </div>
      <h3
        id={`whatsnew-${e.id}`}
        style={{ fontSize: TYPE.name, fontWeight: 700, color: C.ink, margin: 0, lineHeight: 1.35 }}
      >
        {e.title()}
      </h3>
      <ul
        style={{
          margin: 0,
          paddingLeft: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          fontSize: TYPE.text,
          lineHeight: 1.45,
          color: C.body,
        }}
      >
        {e.items.map((item, j) => (
          <li key={j}>{item()}</li>
        ))}
      </ul>
    </section>
  );

  const title = (
    <h2 style={{ ...display(TYPE.title), margin: 0 }}>{m.whatsnew_title()}</h2>
  );
  const entries = (
    <>
      {lead.map((e, i) => entry(e, i > 0))}
      {earlier.length > 0 &&
        (unrolled ? (
          earlier.map((e, i) => entry(e, true, i === 0 ? firstEarlierRef : undefined))
        ) : (
          <button
            onClick={() => setUnrolled(true)}
            aria-expanded={false}
            className="press"
            style={{
              alignSelf: 'flex-start',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: TYPE.text,
              fontWeight: 700,
              color: C.accent,
              padding: '10px 14px',
              borderRadius: BUTTON_RADIUS,
              border: `1px solid ${C.accentBorder}`,
              background: C.accentSoft09,
              cursor: 'pointer',
            }}
          >
            {m.whatsnew_earlier_show()}
            <span aria-hidden>▾</span>
          </button>
        ))}
    </>
  );
  const done = (
    <button onClick={close} className="press" style={ctaStyle()}>
      {m.whatsnew_done()}
    </button>
  );

  if (desktop) {
    return (
      // Centered by the flex box, not a translate: the entry keyframes
      // (.anim-dialog) own the card's transform
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 1100,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: sideways ? 12 : '32px 16px',
          boxSizing: 'border-box',
        }}
      >
        <button
          onClick={close}
          aria-label={m.whatsnew_close_overlay_aria()}
          style={{ position: 'absolute', inset: 0, background: C.scrimSoft, cursor: 'default' }}
        />
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="true"
          aria-label={m.whatsnew_title()}
          tabIndex={-1}
          className="anim-dialog"
          style={{
            position: 'relative',
            width: 480,
            maxWidth: '100%',
            maxHeight: '100%',
            overflow: 'hidden',
            borderRadius: 18,
            ...glass,
            background: C.glassBgStrong,
            outline: 'none',
            display: 'flex',
            flexDirection: 'column',
            boxSizing: 'border-box',
          }}
        >
          {/* Title and CTA stay put; only the entries scroll, inside their
              own margins, so nothing runs into the card's edges */}
          <div
            style={{
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '22px 24px 14px',
            }}
          >
            {title}
            <ActionPill
              tone="neutral"
              onClick={close}
              aria-label={m.whatsnew_close_aria()}
              icon={<CrossIcon color={actionPillInk('neutral')} />}
            />
          </div>
          <div
            style={{
              minHeight: 0,
              overflowY: 'auto',
              scrollbarGutter: 'stable',
              padding: '2px 16px 18px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            {entries}
          </div>
          <div
            style={{
              flexShrink: 0,
              padding: '14px 24px 22px',
              borderTop: `1px solid ${C.divider}`,
            }}
          >
            {done}
          </div>
        </div>
      </div>
    );
  }

  return (
    <ModalSheet
      onClose={close}
      label={m.whatsnew_title()}
      handleAria={m.whatsnew_close_aria()}
      scrimAria={m.whatsnew_close_overlay_aria()}
    >
      {title}
      {entries}
      {done}
    </ModalSheet>
  );
}
