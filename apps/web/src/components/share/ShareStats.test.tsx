import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatUtcDateTime } from '@/lib/format';
import type { ShareTotals } from '@/lib/shares';
import { ShareStats } from './ShareStats';

const AS_OF = Date.UTC(2026, 10, 3, 16, 44, 0);

const totals: ShareTotals = {
  opens: 2,
  plays: 1,
  watchedMs: 4_000,
  viewers: 1,
  forwards: 0,
  averageCompletion: 0.5,
};

describe('ShareStats window', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names totals since creation as of an absolute UTC time and keeps units', () => {
    vi.useFakeTimers();
    vi.setSystemTime(AS_OF);
    render(<ShareStats totals={totals} completion={0.5} />);

    expect(screen.getByTestId('kpi-Opens')).toHaveTextContent('2');
    expect(screen.getByTestId('kpi-Plays')).toHaveTextContent('1');
    expect(screen.getByTestId('kpi-Watch time')).toHaveTextContent('4 s');
    expect(screen.getByTestId('kpi-Avg completion')).toHaveTextContent('50%');
    expect(screen.getByTestId('kpi-Viewers')).toHaveTextContent('1');
    expect(screen.getByTestId('kpi-Forwards')).toHaveTextContent('0');

    const line = screen.getByTestId('share-stats-as-of');
    expect(line).toHaveTextContent(`Totals since creation, as of ${formatUtcDateTime(AS_OF)}.`);
    expect(formatUtcDateTime(AS_OF)).toContain('UTC');
    expect(line.querySelector('time')).toHaveAttribute('dateTime', new Date(AS_OF).toISOString());
  });

  it('compacts a large count, keeps its exact value on the label, and leaves units alone', () => {
    const compact = new Intl.NumberFormat('en-GB', {
      notation: 'compact',
      compactDisplay: 'short',
      maximumFractionDigits: 1,
    });
    const exact = new Intl.NumberFormat('en-GB');
    render(
      <ShareStats
        totals={{
          opens: 1_323_579,
          plays: 456_799,
          watchedMs: 4_000,
          viewers: 11_000_000_000,
          forwards: 11_000_000_000,
          averageCompletion: 0.5,
        }}
        completion={0.5}
      />,
    );

    const opens = screen.getByTestId('kpi-Opens').querySelector('dd');
    const plays = screen.getByTestId('kpi-Plays').querySelector('dd');
    const viewers = screen.getByTestId('kpi-Viewers').querySelector('dd');
    expect(opens).toHaveTextContent(compact.format(1_323_579));
    expect(opens).toHaveAttribute('aria-label', exact.format(1_323_579));
    expect(opens).toHaveAttribute('title', exact.format(1_323_579));
    expect(plays).toHaveAttribute('aria-label', exact.format(456_799));
    expect(viewers).toHaveTextContent(compact.format(11_000_000_000));
    expect(viewers).toHaveAttribute('aria-label', exact.format(11_000_000_000));
    expect(screen.getByTestId('kpi-Watch time')).toHaveTextContent('4 s');
    expect(screen.getByTestId('kpi-Avg completion')).toHaveTextContent('50%');
  });

  it('compacts from 10,000 and does not round up into the next bucket', () => {
    const exact = new Intl.NumberFormat('en-GB');
    const cases: [number, RegExp][] = [
      [9_999, /^9,999$/],
      [10_000, /^10k$/i],
      [10_001, /^10k$/i],
      [99_999, /^99\.9k$/i],
      [100_000, /^100k$/i],
      [999_999, /^999\.9k$/i],
      [1_000_000, /^1m$/i],
    ];
    for (const [n, shown] of cases) {
      render(
        <ShareStats
          totals={{
            opens: n,
            plays: 1,
            watchedMs: 4_000,
            viewers: 1,
            forwards: 0,
            averageCompletion: null,
          }}
          completion={null}
        />,
      );
      const dd = screen.getByTestId('kpi-Opens').querySelector('dd');
      expect(dd, String(n)).not.toBeNull();
      expect(dd?.textContent?.trim(), String(n)).toMatch(shown);
      expect(dd, String(n)).toHaveAttribute('aria-label', exact.format(n));
      expect(dd, String(n)).toHaveAttribute('title', exact.format(n));
      cleanup();
    }
  });
});
