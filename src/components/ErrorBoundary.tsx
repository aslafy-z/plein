import { Component, type ReactNode } from 'react';
import { m } from '../paraglide/messages.js';
import { BUTTON_RADIUS, C, TYPE } from '../theme';

interface Props {
  /** Shown in place of the part that failed */
  fallback: ReactNode;
  onError?: () => void;
  children: ReactNode;
}

/**
 * Holds a failure to the part of the page it wraps. Without one, React takes
 * the whole app off the screen for an exception in any render, or for a lazy
 * chunk that does not load.
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.();
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Stands in for the whole app, so it reads nothing from the store */
export function AppCrashed() {
  return (
    <div
      role="alert"
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: 24,
        textAlign: 'center',
        background: C.bg,
        color: C.ink,
      }}
    >
      <div style={{ fontSize: TYPE.title, fontWeight: 800 }}>{m.crash_title()}</div>
      <div style={{ fontSize: TYPE.text, color: C.mut, lineHeight: 1.5 }}>{m.crash_body()}</div>
      <button
        className="press"
        onClick={() => location.reload()}
        style={{
          marginTop: 8,
          background: C.accent,
          color: C.onAccent,
          borderRadius: BUTTON_RADIUS,
          border: 'var(--filled-line)',
          padding: '14px 28px',
          fontSize: TYPE.name,
          fontWeight: 800,
        }}
      >
        {m.update_reload()}
      </button>
    </div>
  );
}
