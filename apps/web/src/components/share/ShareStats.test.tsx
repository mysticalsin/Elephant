import { render, screen } from '@testing-library/react';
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
});
