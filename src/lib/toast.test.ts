import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentToast, showToast } from './toast';

describe('showToast', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('leaves after the time to read it, longer for a long text', () => {
    showToast('Link copied');
    expect(currentToast()).toBe('Link copied');
    vi.advanceTimersByTime(2200);
    expect(currentToast()).toBeNull();

    showToast('x'.repeat(100));
    vi.advanceTimersByTime(5999);
    expect(currentToast()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(currentToast()).toBeNull();
  });

  it('gives a new message its whole time', () => {
    showToast('first');
    vi.advanceTimersByTime(2000);
    showToast('second');
    vi.advanceTimersByTime(2000);
    expect(currentToast()).toBe('second');
    vi.advanceTimersByTime(200);
    expect(currentToast()).toBeNull();
  });
});
