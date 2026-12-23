import { Children, type CSSProperties, type ReactNode } from 'react';

/** Room between two items, the dot in its middle */
const GAP = 24;

/**
 * Short facts on one line, a dot between them, wrapping where they must.
 * Each item carries the dot BEFORE it, in a gutter that sticks out of the
 * line's left edge: the first item of every row has its dot cut off there, so
 * no row starts or ends with one.
 */
export default function DottedLine({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    // 4 px of slack around, for the focus ring of a button among the items
    <div style={{ ...style, clipPath: 'inset(-4px)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', marginLeft: -GAP, rowGap: 2 }}>
        {Children.toArray(children).map((item, i) => (
          <span key={i} style={{ position: 'relative', paddingLeft: GAP }}>
            <span
              aria-hidden
              style={{ position: 'absolute', left: 0, width: GAP, textAlign: 'center' }}
            >
              ·
            </span>
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}
