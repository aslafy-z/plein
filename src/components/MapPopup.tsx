// What a chip of the map opens: a sheet from the bottom edge on the phone, a
// popover under the chips on desktop. The popover corrects a detail of the
// map being looked at, so the map stays fully visible: no dim, a click
// anywhere else closes it.
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { C, glass } from '../theme';
import { useIsDesktop } from '../lib/layout';
import ModalSheet from './ModalSheet';

export default function MapPopup({
  onClose,
  label,
  handleAria,
  scrimAria,
  popover,
  children,
}: {
  onClose: () => void;
  /** What it announces as a dialog */
  label: string;
  /** The phone's handle: a tap closes, and the bar names that */
  handleAria: string;
  scrimAria: string;
  /** Where the desktop's card stands, and its width */
  popover: CSSProperties;
  children: ReactNode;
}) {
  const desktop = useIsDesktop();

  // Escape closes — the popover has no drag handle and the sheet's swipe
  // means nothing to a keyboard. Captured on the window: focus may still sit
  // on the map, which runs its own key loop.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The popover takes focus on open, so the keyboard lands inside the thing
  // that just appeared instead of staying on the chip that opened it — and
  // hands it back on close, or the unmounting card would drop focus on the
  // body. The phone frame (ModalSheet) does both for itself.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!desktop) return;
    const opener = document.activeElement;
    cardRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [desktop]);

  if (!desktop) {
    return (
      <ModalSheet onClose={onClose} label={label} handleAria={handleAria} scrimAria={scrimAria}>
        {children}
      </ModalSheet>
    );
  }
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 1100 }}>
      <button
        onClick={onClose}
        aria-label={scrimAria}
        style={{ position: 'absolute', inset: 0, background: 'transparent', cursor: 'default' }}
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className="anim-dialog"
        style={{
          position: 'absolute',
          top: 68,
          maxWidth: 'calc(100% - 32px)',
          maxHeight: 'calc(100% - 92px)',
          overflow: 'auto',
          borderRadius: 18,
          ...glass,
          background: C.glassBgStrong,
          outline: 'none',
          padding: '20px 22px 22px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          ...popover,
        }}
      >
        {children}
      </div>
    </div>
  );
}
