import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { C } from '../theme';

/** The mark at the end of a row that opens something. The size is stated: inside
    a button the browser would set its own. */
export const CHEVRON: React.CSSProperties = { color: C.faint, fontSize: 16 };

export const FOLD_ROW: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  minHeight: 52,
  padding: '8px 16px',
  width: '100%',
  textAlign: 'left',
  cursor: 'pointer',
};

/** The name of a row, on its left */
export function RowTitle({ children }: { children: ReactNode }) {
  return <span style={{ flex: 1, fontSize: 14.5, fontWeight: 600, color: C.ink }}>{children}</span>;
}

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
        <RowTitle>{title}</RowTitle>
        {value != null && (
          <span style={{ fontSize: 13, color: attention ? C.warn : C.mut, textAlign: 'right' }}>
            {value}
          </span>
        )}
        <span
          aria-hidden="true"
          style={{
            ...CHEVRON,
            transform: open ? 'rotate(-90deg)' : 'rotate(90deg)',
            transition: 'transform .25s var(--ease-snap)',
          }}
        >
          ›
        </span>
      </button>
      {/* No style of its own: an inline display would beat `hidden` */}
      <div ref={bodyRef} id={id}>
        <div style={{ borderTop: `1px solid ${C.divider}` }}>{children}</div>
      </div>
    </div>
  );
}
