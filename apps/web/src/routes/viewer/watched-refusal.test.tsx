import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Reel } from '@/lib/viewer';
import { createQueryClient } from '@/lib/query';
import { ThemeProvider } from '@/lib/theme';
import { json, renderWithProviders, stubApi } from '../../../test/helpers';
import { ScreeningRoom } from './ScreeningRoom';

vi.mock('@/components/player/use-player-engine', () => ({
  usePlayerEngine: () => ({
    phase: 'loading',
    error: null,
    levels: [],
    chosen: -1,
    active: -1,
    retry: () => undefined,
    setQuality: () => undefined,
  }),
}));

vi.mock('@/components/player/use-playhead-watchdog', () => ({
  usePlayheadWatchdog: () => undefined,
}));

const reel = (analytics: boolean | null): Reel => ({
  title: 'Synthetic screening',
  message: null,
  expiresAt: null,
  sender: { name: 'Ada', email: 'ada@mantu.com' },
  viewerEmail: 'buyer@example.test',
  watermark: false,
  consent: { required: true, analytics, policyVersion: 'viewer-analytics-v1' },
  items: [
    {
      videoId: 'v1',
      title: 'First story',
      durationMs: 10_000,
      posterUrl: null,
      chapters: [],
      available: true,
    },
    {
      videoId: 'v2',
      title: 'Second story',
      durationMs: 10_000,
      posterUrl: null,
      chapters: [],
      available: true,
    },
  ],
});

function room(analytics: boolean | null) {
  return (
    <ScreeningRoom
      token="tok"
      reel={reel(analytics)}
      onGone={() => undefined}
      onSessionLost={() => undefined}
    />
  );
}

describe('watched mark follows a refusal', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('shows stored progress while the viewer has not chosen', () => {
    stubApi({
      '/api/public/s/tok/room': () => json({ available: false }),
      '/api/public/s/tok/questions': () => json({ items: [] }),
    });
    sessionStorage.setItem('vision.watched', JSON.stringify({ v2: { ratio: 1, done: true } }));
    renderWithProviders(room(null));
    expect(screen.getByRole('button', { name: /Second story/ })).toHaveTextContent('Watched');
    expect(sessionStorage.getItem('vision.watched')).toContain('v2');
  });

  it('drops the mark and the stored copy when the viewer has already refused', () => {
    stubApi({
      '/api/public/s/tok/room': () => json({ available: false }),
      '/api/public/s/tok/questions': () => json({ items: [] }),
    });
    sessionStorage.setItem('vision.watched', JSON.stringify({ v2: { ratio: 1, done: true } }));
    localStorage.setItem('vision.uploads', '{}');
    renderWithProviders(room(false));
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Second story/ })).not.toHaveTextContent('Watched');
    expect(sessionStorage.getItem('vision.watched')).toBeNull();
    expect(localStorage.getItem('vision.uploads')).toBeNull();
  });

  it('drops the mark when the viewer withdraws', () => {
    stubApi({
      '/api/public/s/tok/room': () => json({ available: false }),
      '/api/public/s/tok/questions': () => json({ items: [] }),
    });
    sessionStorage.setItem('vision.watched', JSON.stringify({ v2: { ratio: 1, done: true } }));
    const client = createQueryClient();
    const view = render(
      <ThemeProvider>
        <QueryClientProvider client={client}>{room(true)}</QueryClientProvider>
      </ThemeProvider>,
    );
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Second story/ })).toHaveTextContent('Watched');
    view.rerender(
      <ThemeProvider>
        <QueryClientProvider client={client}>{room(false)}</QueryClientProvider>
      </ThemeProvider>,
    );
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Second story/ })).not.toHaveTextContent('Watched');
    expect(sessionStorage.getItem('vision.watched')).toBeNull();
  });
});
