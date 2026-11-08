import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatUtcDateTime } from '@/lib/format';
import { json, renderRoutes, stubApi } from '../../../test/helpers';
import AnalyticsPage from './analytics';

const SINCE = Date.UTC(2026, 9, 4, 16, 44, 0);
const NOW = Date.UTC(2026, 10, 3, 16, 44, 0);

const payload = {
  days: 30,
  since: SINCE,
  now: NOW,
  totals: {
    publishedVideos: 2,
    screeningsCreated: 1,
    activeScreenings: 4,
    viewers: 3,
    opens: 5,
    plays: 6,
    watchedMs: 12_000,
    forwards: 1,
  },
  topByPlays: [],
  topByShares: [],
  topSharers: [],
  recentForwards: [],
};

describe('admin analytics labels', () => {
  beforeEach(() => {
    stubApi({ '/api/admin/analytics': () => json(payload) });
  });

  it('shows the returned UTC window and keeps first verification distinct from the snapshot', async () => {
    renderRoutes([{ path: '/admin/analytics', element: <AnalyticsPage /> }], ['/admin/analytics']);

    const range = await screen.findByTestId('analytics-range');
    expect(range).toHaveTextContent(
      `Rolling window from ${formatUtcDateTime(SINCE)} inclusive, requested at ${formatUtcDateTime(NOW)}. 30 × 24 hours, UTC.`,
    );
    expect(range.querySelector('time')).toHaveAttribute('dateTime', '2026-10-04T16:44:00.000Z');

    const snapshot = screen.getByRole('region', { name: 'Snapshot at request time' });
    expect(snapshot).toHaveTextContent('Published videos');
    expect(snapshot).toHaveTextContent('Active screenings');
    expect(snapshot).toHaveTextContent(`As of ${formatUtcDateTime(NOW)}`);
    expect(snapshot).not.toHaveTextContent('First verified');
    expect(snapshot).not.toHaveTextContent('In this window');

    const windowTotals = screen.getByRole('region', { name: 'Rolling window' });
    expect(windowTotals).toHaveTextContent('New viewers');
    expect(windowTotals).toHaveTextContent('New forwards');
    expect(windowTotals).toHaveTextContent('First verified');
    expect(windowTotals).toHaveTextContent('Opens');
    expect(windowTotals).toHaveTextContent('In this window');
    expect(windowTotals).not.toHaveTextContent('As of');
    expect(screen.queryByRole('region', { name: /Totals, last/ })).toBeNull();
    expect(screen.getByRole('button', { name: '365 days' })).toBeInTheDocument();
    expect(
      screen.getByText('No forwarded viewer first verified in this window.'),
    ).toBeInTheDocument();

    const note = screen.getByTestId('analytics-note');
    expect(note).toHaveTextContent('first verified');
    expect(note).toHaveTextContent('viewing events');
    expect(note).toHaveTextContent('snapshot at the request time');
  });
});
