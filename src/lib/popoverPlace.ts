// Where the desktop's popovers stand: under the fuel button, the first of the
// controls that open them, wherever the screen has it, and inside the window.
import { useLayoutEffect, useState } from 'react';
import { FUEL_BUTTON_ID } from '../components/FuelButton';
import { PANEL_GAP, useSideways } from './layout';

const EDGE_PX = 16;

export function usePopoverPlace(width: number): { left: number; top: number; maxHeight: string } {
  // Under the button there is no height left on a phone held sideways: the
  // popover covers the panel, whose edge is one padding left of the button
  const sideways = useSideways();
  const [place, setPlace] = useState({ left: EDGE_PX, top: 68 });
  useLayoutEffect(() => {
    const measure = () => {
      const button = document.getElementById(FUEL_BUTTON_ID)?.getBoundingClientRect();
      if (!button) return;
      const max = window.innerWidth - width - EDGE_PX;
      setPlace({ left: Math.max(EDGE_PX, Math.min(button.left, max)), top: button.bottom + 8 });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [width]);
  const top = sideways ? PANEL_GAP : place.top;
  return { left: sideways ? place.left - EDGE_PX : place.left, top, maxHeight: `calc(100% - ${top + (sideways ? PANEL_GAP : EDGE_PX)}px)` };
}
