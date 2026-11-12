import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderWithProviders } from '../../test/helpers';
import { RoomMetric, type RoomMetricData } from '@/components/share/RoomMetric';

const asOf = Date.UTC(2026, 10, 12, 3, 0, 0);

function metric(overrides: Partial<RoomMetricData> = {}): RoomMetricData {
  return {
    asOf,
    days30: { opens: 0, saves: 0 },
    days90: { opens: 4, saves: 0 },
    neverOpened: 2,
    ...overrides,
  };
}

describe('problem room metric', () => {
  it('shows no number on error, and no rate when nothing opened', () => {
    renderWithProviders(<RoomMetric metric={{ error: true }} />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('keeps 30 days and 90 days apart and shows the as-of time', () => {
    renderWithProviders(<RoomMetric metric={metric()} />);
    expect(screen.getByText('no rooms in this window')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText(/of 4/)).toBeInTheDocument();
    expect(screen.getByText(/2026/)).toBeInTheDocument();
    const analytics = readFileSync(new URL('./admin/analytics.tsx', import.meta.url), 'utf8');
    expect(analytics).not.toContain('no rooms in this window');
  });
});
