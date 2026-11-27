import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/lib/theme';
import { createQueryClient } from '@/lib/query';
import { useVideos } from '@/lib/library';
import HomePage from '@/routes/home';
import { json } from './helpers';

const CARD = {
  id: '01JSEED00000000000000VID01',
  title: 'Synthetic walkthrough',
  section: 'anonymised' as const,
  posterUrl: null,
  durationMs: 1_000,
  serviceLine: null,
  offer: null,
  language: 'en',
  customers: [],
  ownerName: null,
  publishedAt: 1_700_000_000_000,
};

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

describe('home rail requests', () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        calls.push(url);
        const path = url.split('?')[0] ?? url;
        if (path.endsWith('/api/me')) {
          return json({
            user: {
              id: '01JSEED00000000000000USER1',
              email: 'mia@example.com',
              name: 'Mia',
              role: 'member',
              sections: ['videos', 'shares'],
            },
          });
        }
        if (path.endsWith('/api/library/rails')) {
          return json({
            latest: [CARD, { ...CARD, id: '01JSEED00000000000000VID02', title: 'Second' }],
            serviceLines: [],
            customers: [CARD],
            anonymised: [CARD],
          });
        }
        if (path.endsWith('/api/library')) {
          return json({
            items: [CARD, { ...CARD, id: '01JSEED00000000000000VID02' }],
            nextCursor: null,
          });
        }
        if (path.endsWith('/api/taxonomy')) {
          return json({
            serviceLines: [{ id: '01JSEED00000000000000DATA0', name: 'Data & AI' }],
            offers: [],
            useCases: [],
            languages: [],
            owners: [],
          });
        }
        if (path.includes('/api/videos/')) {
          return json({
            ...CARD,
            description: null,
            summary: null,
            chapters: [],
            transcript: [],
            useCases: [],
          });
        }
        return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
      }),
    );
  });

  it('loads the hero and every rail with two library requests', async () => {
    const router = createMemoryRouter([{ path: '/', element: <HomePage /> }], {
      initialEntries: ['/'],
    });
    render(
      <ThemeProvider>
        <QueryClientProvider client={createQueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ThemeProvider>,
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Customers' })).toBeInTheDocument();
    });
    const libraryCalls = calls.filter((url) => url.includes('/api/library'));
    expect(libraryCalls.filter((url) => url.includes('/api/library/rails'))).toHaveLength(1);
    expect(libraryCalls.filter((url) => !url.includes('/api/library/rails'))).toHaveLength(1);
  });
});

describe('video card requests', () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(urlOf(input));
        return json({ items: [] });
      }),
    );
  });

  function Cards({ ids }: { ids: string[] }) {
    useVideos(ids);
    return null;
  }

  it('loads a share of videos with one cards request', async () => {
    const ids = ['vid-a', 'vid-b', 'vid-c'];
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Cards ids={ids} />
      </QueryClientProvider>,
    );
    await waitFor(() => {
      const videoCalls = calls.filter((url) => url.includes('/api/videos/'));
      expect(videoCalls, videoCalls.join('\n')).toHaveLength(1);
    });
    expect(calls.filter((url) => url.includes('/api/videos/'))[0]).toContain(
      '/api/videos/cards?ids=vid-a,vid-b,vid-c',
    );
  });
});
