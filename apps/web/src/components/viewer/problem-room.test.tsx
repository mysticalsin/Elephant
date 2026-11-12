import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/helpers';
import { ProblemRoom, type ProblemRoomPayload } from './ProblemRoom';

const open: ProblemRoomPayload = {
  available: true,
  statement: 'Invoices wait on a missing match.',
  caveats: 'Figures are illustrative',
  assumptions: [{ id: 'days', name: 'Days', unit: 'days', min: 0, max: 90, value: null }],
};

describe('problem room', () => {
  it('uses the existing unavailable room when the problem is not available', () => {
    renderWithProviders(<ProblemRoom room={{ available: false }} />);
    expect(
      screen.getByRole('heading', { name: 'These videos are no longer available' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(open.statement)).not.toBeInTheDocument();
  });

  it('shows the problem and the caveats and no extra tagline', () => {
    renderWithProviders(<ProblemRoom room={open} />);
    expect(screen.getByText(open.statement)).toBeInTheDocument();
    expect(screen.getByText('Figures are illustrative')).toBeInTheDocument();
    expect(screen.queryByText(/your problem, proven/i)).not.toBeInTheDocument();
  });

  it('renders an unsaved assumption as unknown and no result', () => {
    renderWithProviders(<ProblemRoom room={open} />);
    expect(screen.getByText(/unknown/i)).toBeInTheDocument();
    expect(screen.queryByText(/return/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\b666\b/)).not.toBeInTheDocument();
  });

  it('shows the owner draft and not another buyer payload', () => {
    renderWithProviders(
      <ProblemRoom
        room={{
          ...open,
          brief: { status: 'draft', body: 'synthetic brief the buyer can share internally' },
        }}
      />,
    );
    expect(screen.getByText('synthetic brief the buyer can share internally')).toBeInTheDocument();
    renderWithProviders(<ProblemRoom room={open} />);
    expect(screen.getAllByText('synthetic brief the buyer can share internally')).toHaveLength(1);
  });
});
