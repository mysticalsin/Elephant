import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { VideoList } from '@/components/share/VideoList';
import { createQueryClient } from '@/lib/query';
import { json } from './helpers';

const NORTH = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const SOUTH = '01ARZ3NDEKTSV4RRFFQ69G5FB0';

function card(id: string, title: string) {
  return {
    id,
    title,
    section: 'anonymised' as const,
    posterUrl: null,
    durationMs: 125_000,
    serviceLine: null,
    offer: null,
    language: 'en',
    customers: [],
    ownerName: null,
    publishedAt: 1_700_000_000_000,
  };
}

function List({ initial }: { initial: string[] }) {
  const [ids, setIds] = useState(initial);
  return (
    <VideoList
      ids={ids}
      label="Videos in screening"
      removeFrom="from screening"
      onReorder={setIds}
      onRemove={(id) => setIds((current) => current.filter((item) => item !== id))}
    />
  );
}

function titles(): string[] {
  return screen
    .getAllByText(/quay walkthrough|pier briefing/)
    .map((node) => node.textContent ?? '');
}

describe('screening video list cards', () => {
  it('keeps both titles when the list is reordered and does not request the cards again', async () => {
    let calls = 0;
    let release = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        if (calls > 1) await new Promise<void>((resolve) => (release = resolve));
        return json({
          items: [card(NORTH, 'North quay walkthrough'), card(SOUTH, 'South pier briefing')],
        });
      }),
    );
    const user = userEvent.setup();
    try {
      render(
        <QueryClientProvider client={createQueryClient()}>
          <List initial={[NORTH, SOUTH]} />
        </QueryClientProvider>,
      );
      await waitFor(() => expect(screen.getByText('North quay walkthrough')).toBeInTheDocument());
      const settled = calls;
      await user.click(screen.getByRole('button', { name: 'Move North quay walkthrough down' }));
      expect(screen.getByText('North quay walkthrough')).toBeInTheDocument();
      expect(screen.getByText('South pier briefing')).toBeInTheDocument();
      expect(titles()).toEqual(['South pier briefing', 'North quay walkthrough']);
      expect(calls).toBe(settled);
    } finally {
      release();
    }
  });

  it('keeps the remaining title while the shorter list is loading', async () => {
    const urls: string[] = [];
    let release = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (urls.length > 1) await new Promise<void>((resolve) => (release = resolve));
        return json({
          items: [card(NORTH, 'North quay walkthrough'), card(SOUTH, 'South pier briefing')],
        });
      }),
    );
    const user = userEvent.setup();
    try {
      render(
        <QueryClientProvider client={createQueryClient()}>
          <List initial={[NORTH, SOUTH]} />
        </QueryClientProvider>,
      );
      await waitFor(() => expect(screen.getByText('South pier briefing')).toBeInTheDocument());
      await user.click(
        screen.getByRole('button', { name: 'Remove South pier briefing from screening' }),
      );
      await waitFor(() => expect(urls).toHaveLength(2));
      expect(screen.getByText('North quay walkthrough')).toBeInTheDocument();
      expect(screen.queryByText('South pier briefing')).not.toBeInTheDocument();
      expect(urls[1]).toContain(`/api/videos/cards?ids=${NORTH}`);
      expect(urls[1]).not.toContain(SOUTH);
    } finally {
      release();
    }
  });

  it('shows an omitted id as no longer available once the batch has settled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ items: [card(NORTH, 'North quay walkthrough')] })),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <List initial={[NORTH, SOUTH]} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(screen.getByText('No longer available. Remove it to continue.')).toBeInTheDocument(),
    );
    expect(screen.getByText('North quay walkthrough')).toBeInTheDocument();
    expect(screen.getByText('Unavailable video')).toBeInTheDocument();
    expect(screen.queryByText('South pier briefing')).not.toBeInTheDocument();
  });
});
