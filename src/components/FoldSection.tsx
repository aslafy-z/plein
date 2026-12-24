import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { C, TYPE } from '../theme';

/** The mark at the end of a row: down to unfold it, up to fold it back, right
    for what opens elsewhere */
export function RowChevron({ to }: { to: 'down' | 'up' | 'right' }) {
  const turn = to === 'up' ? 180 : to === 'right' ? -90 : 0;
  return (
    <svg
      width="13"
      height="9"
      viewBox="-0.5 0 11 7"
      aria-hidden
      style={{
        color: C.faint,
        flexShrink: 0,
        transform: `rotate(${turn}deg)`,
        transition: 'transform .25s var(--ease-snap)',
      }}
    >
      <path
        d="M1 1.2 5 5.5l4-4.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const FOLD_ROW: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 9,
  minHeight: 52,
  padding: '8px 16px',
  width: '100%',
  textAlign: 'left',
  cursor: 'pointer',
};

/** The name of a row, on its left. Heavier while the row is open: the lines
    under it have names of their own. */
export function RowTitle({ open = false, children }: { open?: boolean; children: ReactNode }) {
  return (
    <span style={{ flex: 1, fontSize: TYPE.name, fontWeight: open ? 800 : 600, color: C.ink }}>
      {children}
    </span>
  );
}

const SectionOpen = createContext(true);

/** Whether the section around is unfolded. Its content stays mounted when it is
    not, so whatever reads on a timer asks first. */
export const useSectionOpen = (): boolean => useContext(SectionOpen);

/**
 * A section folded under a row that says what is in use. One that needs
 * attention opens by itself, and stays open once the matter is settled: the
 * switch just touched must not fold away under the finger.
 */
export default function FoldSection({
  title,
  value,
  attention = false,
  testId,
  children,
}: {
  title: string;
  value?: string;
  attention?: boolean;
  testId: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(attention);
  const id = useId();
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (attention) setOpen(true);
  }, [attention]);

  // `until-found` lets the browser's own find reach the closed text. React
  // only knows `hidden` as a boolean, so the attribute is written here; a
  // browser without it reads plain `hidden`.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (open) el.removeAttribute('hidden');
    else el.setAttribute('hidden', 'until-found');
  }, [open]);
  useEffect(() => {
    const el = bodyRef.current;
    const found = () => setOpen(true);
    el?.addEventListener('beforematch', found);
    return () => el?.removeEventListener('beforematch', found);
  }, []);

  return (
    <div style={{ borderBottom: `1px solid ${C.divider}` }}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        data-testid={testId}
        style={FOLD_ROW}
      >
        <RowTitle open={open}>{title}</RowTitle>
        {value != null && (
          <span style={{ fontSize: TYPE.text, color: attention ? C.warn : C.mut, textAlign: 'right' }}>
            {value}
          </span>
        )}
        <RowChevron to={open ? 'up' : 'down'} />
      </button>
      {/* No style of its own: an inline display would beat `hidden` */}
      <div ref={bodyRef} id={id}>
        <div style={{ borderTop: `1px solid ${C.divider}` }}>
          <SectionOpen.Provider value={open}>{children}</SectionOpen.Provider>
        </div>
      </div>
    </div>
  );
}
