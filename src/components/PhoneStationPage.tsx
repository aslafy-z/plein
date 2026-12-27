import { useEffect, useRef, useState } from 'react';
import { HeldApp, useApp } from '../state/store';
import { prefersReducedMotion } from '../lib/motion';
import StationDetail from '../screens/StationDetail';

/** As long as `.page-out` in styles.css */
const PAGE_OUT_MS = 220;

/**
 * A phone's station page, over the whole screen. Closed, it stays the time to
 * slide away, showing the station it showed.
 */
export default function PhoneStationPage({
  open,
  over,
}: {
  open: boolean;
  /** There is a screen under it to come from: without one, it is just there */
  over: boolean;
}) {
  const app = useApp();
  const shown = useRef(app);
  if (open) shown.current = app;
  const [gone, setGone] = useState(!open);
  useEffect(() => {
    if (open) {
      setGone(false);
      return;
    }
    const timer = setTimeout(() => setGone(true), prefersReducedMotion() ? 0 : PAGE_OUT_MS);
    return () => clearTimeout(timer);
  }, [open]);

  if (!open && gone) return null;
  return (
    <div
      ref={(el) => void (el && (el.inert = !open))}
      className={open ? (over ? 'page-in' : undefined) : 'page-out'}
      style={{ position: 'absolute', inset: 0, zIndex: 1200 }}
    >
      <HeldApp app={shown.current}>
        <StationDetail />
      </HeldApp>
    </div>
  );
}
