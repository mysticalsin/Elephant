import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VideoCompletion } from './VideoCompletion';

const item = {
  videoId: 'v1',
  title: 'Demo',
  posterUrl: null,
  status: 'available' as const,
};

describe('VideoCompletion', () => {
  it('uses the full audience, not a shorter viewer table', () => {
    render(
      <VideoCompletion
        items={[item]}
        completion={[{ videoId: 'v1', average: 0.5, started: 520 }]}
        audience={523}
      />,
    );
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('520 of 523 viewers started it')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Demo: average completion' })).toHaveAttribute(
      'aria-valuetext',
      '50%',
    );
  });

  it('says when nobody has a stat, including a single viewer', () => {
    render(
      <VideoCompletion
        items={[item]}
        completion={[{ videoId: 'v1', average: null, started: 0 }]}
        audience={1}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Nobody has started it yet')).toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', 'Not started');
  });
});
