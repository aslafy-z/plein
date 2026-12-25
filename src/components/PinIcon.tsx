export default function PinIcon({ color, filled }: { color: string; filled: boolean }) {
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
