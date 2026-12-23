// What Share opens in a window: the link is copied, and its code can be read
// with a phone. It says so on the spot, in place of the toast and of the
// system's share window.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { C, TYPE, glass } from '../theme';
import { m } from '../paraglide/messages.js';
import { SHARE_CARD_WIDTH, shareCardPlace, type ShareCardPlace } from '../lib/shareCardPlace';
import { useApp, type ShareCard as Card, type ShareKind } from '../state/store';
import { ErrorBoundary } from './ErrorBoundary';

// The encoder is only worth its weight to a reader who shares
const QrCode = lazy(() => import('./QrCode'));

/** Marks a Share button for the card, which stands beside it */
export const shareButton = (kind: ShareKind) => ({ 'data-share': kind });

const buttonOf = (kind: ShareKind) =>
  document.querySelector<HTMLElement>(`[data-share="${kind}"]`);

/** The live region outlives the card: a screen reader announces what arrives
    in a region it already knows */
export default function ShareCard() {
  const { shareCard } = useApp();
  return <div role="status">{shareCard && <ShareCardBody card={shareCard} />}</div>;
}

function ShareCardBody({ card }: { card: Card }) {
  const app = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ShareCardPlace | null>(null);

  const closeRef = useRef(app.closeShareCard);
  closeRef.current = app.closeShareCard;

  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      const button = buttonOf(card.kind);
      if (!el) return;
      if (!button) {
        closeRef.current();
        return;
      }
      const panel = button.closest('[data-panel]')?.getBoundingClientRect() ?? null;
      setPlace(
        shareCardPlace(button.getBoundingClientRect(), panel, el.offsetHeight, window.innerHeight),
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener('resize', measure);
    // The trip's button scrolls with its panel
    window.addEventListener('scroll', measure, true);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [card.kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The page under it has the key next time
      e.stopPropagation();
      closeRef.current();
    };
    const onPointer = (e: PointerEvent) => {
      const at = e.target as Node;
      // A second click on Share closes by itself
      if (ref.current?.contains(at) || buttonOf(card.kind)?.contains(at)) return;
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [card.kind]);

  const refused = card.copied === false;
  return (
    <div
      ref={ref}
      data-testid="share-card"
      className="anim-dialog"
      style={{
        position: 'fixed',
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        visibility: place ? undefined : 'hidden',
        width: SHARE_CARD_WIDTH,
        zIndex: 1300,
        padding: 8,
        borderRadius: 18,
        ...glass,
        background: C.glassBgStrong,
      }}
    >
      {place && (
        <span
          aria-hidden
          style={{
            position: 'absolute',
            [place.arrow.side]: -8,
            top: place.arrow.top - 7,
            width: 14,
            height: 14,
            boxSizing: 'border-box',
            background: C.glassBgStrong,
            border: `1px solid ${C.glassBorder}`,
            // The half outside the card
            clipPath:
              place.arrow.side === 'left'
                ? 'polygon(0 0, 0 100%, 100% 100%)'
                : 'polygon(0 0, 100% 0, 100% 100%)',
            transform: 'rotate(45deg)',
          }}
        />
      )}
      {/* Without its code the card still says the link is copied */}
      <ErrorBoundary fallback={null}>
        <div
          style={{
            // Drawn on the card itself: light on dark in the dark theme
            color: C.ink,
            // The empty border a reader needs around the code
            padding: 16,
            aspectRatio: '1',
            boxSizing: 'border-box',
          }}
        >
          <Suspense fallback={null}>
            <QrCode text={card.url} label={m.share_card_code_aria()} />
          </Suspense>
        </div>
      </ErrorBoundary>
      {refused ? (
        <input
          readOnly
          value={card.url}
          aria-label={m.share_card_link_aria()}
          onFocus={(e) => e.currentTarget.select()}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            background: C.surface2,
            border: `1px solid ${C.border12}`,
            borderRadius: 9,
            padding: '7px 9px',
            fontSize: TYPE.fact,
            color: C.body,
          }}
        />
      ) : (
        // As much room under the text as over the code
        <div style={{ padding: '0 8px 15px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 9,
              fontSize: TYPE.text,
              fontWeight: 700,
              color: C.ink,
              // The line keeps its place while the browser answers
              visibility: card.copied ? undefined : 'hidden',
            }}
          >
            <svg width="13" height="11" viewBox="0 0 14 11" aria-hidden>
              <path
                d="M1.5 5.5 5 9l7.5-7.5"
                fill="none"
                style={{ stroke: C.accent }}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {m.toast_link_copied()}
          </div>
          <div style={{ fontSize: TYPE.text, color: C.mut, marginTop: 3 }}>{m.share_card_scan()}</div>
        </div>
      )}
    </div>
  );
}
