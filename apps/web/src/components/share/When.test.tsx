import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRelative } from '@/lib/format';
import { When } from './When';

describe('When', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('refreshes from just now to a minute ago as time passes, and clears its timer on unmount', () => {
    const ms = Date.now() - 30_000;
    const { unmount } = render(<When ms={ms} />);

    expect(screen.getByText('just now')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    const expected = formatRelative(ms);
    expect(expected).not.toBe('just now');
    expect(screen.getByText(expected)).toBeInTheDocument();

    const timersBefore = vi.getTimerCount();
    expect(timersBefore).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays on one minute until two full minutes have passed', () => {
    const ms = Date.now() - 85_000;
    const { unmount } = render(<When ms={ms} />);

    expect(screen.getByText('1 minute ago')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(screen.getByText('1 minute ago')).toBeInTheDocument();
    expect(screen.queryByText('2 minutes ago')).not.toBeInTheDocument();
    unmount();
  });
});
