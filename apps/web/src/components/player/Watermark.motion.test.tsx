import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WATERMARK_MOVE_MS, Watermark } from './Watermark';

function installMotion(reduced: boolean) {
  let matches = reduced;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const list = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: (type: string, listener: EventListener) => {
      if (type === 'change') listeners.add(listener as (event: MediaQueryListEvent) => void);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      if (type === 'change') listeners.delete(listener as (event: MediaQueryListEvent) => void);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  } as MediaQueryList;

  vi.stubGlobal('matchMedia', (query: string) => {
    if (query === '(prefers-reduced-motion: reduce)') return list;
    return {
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList;
  });

  return {
    set(next: boolean) {
      matches = next;
      const event = { matches: next, media: list.media } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
  };
}

describe('Watermark reduced motion', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays put under prefers-reduced-motion and follows later changes', () => {
    vi.useFakeTimers();
    const motion = installMotion(true);
    render(<Watermark text="viewer@example.invalid" />);
    const mark = screen.getByTestId('watermark');
    expect(mark.dataset['position']).toBe('0');

    act(() => void vi.advanceTimersByTime(21_000));
    expect(mark.dataset['position']).toBe('0');

    act(() => motion.set(false));
    act(() => void vi.advanceTimersByTime(WATERMARK_MOVE_MS));
    expect(mark.dataset['position']).toBe('1');

    act(() => motion.set(true));
    act(() => void vi.advanceTimersByTime(21_000));
    expect(mark.dataset['position']).toBe('1');
  });
});
