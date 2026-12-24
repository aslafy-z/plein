import type { CSSProperties, ReactNode } from 'react';
import { chipStyle, type ChipSize } from '../theme';

/** One choice among a few, or a switch. `on` is what makes it a toggle: left
    out, the chip is a plain button. */
export default function Chip({
  size,
  on,
  onClick,
  disabled = false,
  title,
  style,
  children,
}: {
  size: ChipSize;
  on?: boolean;
  onClick: () => void;
  disabled?: boolean;
  /** Said in place of the text too, when it tells why the chip is off */
  title?: string;
  /** Placement only */
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <button
      className="press"
      onClick={onClick}
      aria-pressed={on}
      disabled={disabled}
      aria-label={title}
      title={title}
      style={{
        ...chipStyle(size, on),
        ...(disabled ? { opacity: 0.4, cursor: 'default' } : null),
        ...style,
      }}
    >
      {children}
    </button>
  );
}
