import { STAR_PATH } from '../lib/starPath';

/** Favorite star picto — filled when the station is pinned */
export default function Star({
  filled,
  color,
  size = 18,
}: {
  filled: boolean;
  color: string;
  size?: number;
}) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden>
      {/* Colors via style: a var() token resolves in CSS, not in an attribute */}
      <path
        d={STAR_PATH}
        style={{ fill: filled ? color : 'none', stroke: color }}
        strokeWidth={filled ? 0 : 1.6}
        strokeLinejoin="round"
      />
    </svg>
  );
}
