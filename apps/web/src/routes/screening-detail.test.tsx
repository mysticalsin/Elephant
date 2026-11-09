import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/shell/AppShell';
import type { ShareDetail } from '@/lib/shares';
import { json, renderRoutes } from '../../test/helpers';
import ScreeningDetailPage from './screening-detail';

const NOW = Date.UTC(2026, 10, 3, 16, 44, 0);

const detail: ShareDetail = {
  share: {
    id: 's1',
    title: 'Synthetic screening',
    message: null,
    createdBy: { id: 'u1', name: 'Mia' },
    createdAt: NOW,
    expiresAt: NOW + 86_400_000,
    revokedAt: null,
    flaggedAt: null,
    watermark: true,
    namedAckAt: null,
    status: 'active',
  },
  items: [{ videoId: 'v1', title: 'Demo', posterUrl: null, status: 'available' }],
  viewers: [
    {
      email: 'ada@example.com',
      origin: 'invited',
      opens: 2,
      plays: 1,
      watchedMs: 4_000,
      completionByVideo: { v1: 0.5 },
      firstSeen: NOW,
      lastSeen: NOW,
    },
  ],
  viewersTruncated: false,
  totals: {
    opens: 2,
    plays: 1,
    watchedMs: 4_000,
    viewers: 1,
    forwards: 0,
    averageCompletion: 0.5,
  },
  videoCompletion: [{ videoId: 'v1', average: 0.5, started: 1 }],
  timeline: [{ email: 'ada@example.com', type: 'open', videoId: 'v1', at: NOW }],
};

const emptyDetail: ShareDetail = {
  ...detail,
  viewers: [],
  viewersTruncated: false,
  totals: {
    ...detail.totals,
    opens: 0,
    plays: 0,
    watchedMs: 0,
    viewers: 0,
    averageCompletion: null,
  },
  videoCompletion: [{ videoId: 'v1', average: null, started: 0 }],
  timeline: [],
};

function renderDetail() {
  return renderRoutes(
    [{ path: '/screenings/:id', element: <ScreeningDetailPage /> }],
    ['/screenings/s1'],
  );
}

describe('screening detail states', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('announces loading, then the populated screening', async () => {
    let release: ((response: Response) => void) | undefined;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => gate),
    );
    renderDetail();
    expect(await screen.findByRole('status')).toHaveTextContent('Loading screening');
    expect(screen.queryByRole('alert')).toBeNull();
    if (!release) throw new Error('missing release');
    release(json(detail));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Synthetic screening' }),
    ).toBeVisible();
    expect(screen.getAllByText('ada@example.com').length).toBeGreaterThan(0);
    expect(screen.getAllByText('50%').length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the empty copy when nobody has viewed it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(emptyDetail)),
    );
    renderDetail();
    expect(await screen.findByText('No views yet')).toBeInTheDocument();
    expect(screen.getByText('Nobody has started it yet')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('table', { name: 'Viewers' })).toBeNull();
  });

  it('announces a load failure and retries it from the keyboard', async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    let fail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        fail
          ? json({ error: { code: 'unavailable', message: 'The screening service is down.' } }, 400)
          : json(detail),
      ),
    );
    const user = userEvent.setup();
    try {
      renderDetail();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Could not load this screening');
      expect(alert).toHaveTextContent('The screening service is down.');
      expect(screen.queryByRole('heading', { level: 1, name: 'Synthetic screening' })).toBeNull();

      const retry = screen.getByRole('button', { name: 'Try again' });
      retry.focus();
      expect(retry).toHaveFocus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(rejections).toEqual([]);

      fail = false;
      await user.keyboard('{Enter}');
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Synthetic screening' }),
      ).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('keeps the loaded screening when a refresh fails, and retries in place', async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    let fail = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        fail
          ? json({ error: { code: 'unavailable', message: 'The screening service is down.' } }, 400)
          : json(detail),
      ),
    );
    const user = userEvent.setup();
    try {
      const { client } = renderDetail();
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Synthetic screening' }),
      ).toBeVisible();
      fail = true;
      await expect(client.invalidateQueries({ queryKey: ['shares'] })).resolves.toBeUndefined();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Could not refresh this screening.');
      expect(alert).toHaveTextContent('The screening service is down.');
      expect(screen.getByRole('heading', { level: 1, name: 'Synthetic screening' })).toBeVisible();
      expect(screen.getAllByText('ada@example.com').length).toBeGreaterThan(0);
      expect(rejections).toEqual([]);

      const retry = screen.getByRole('button', { name: 'Try again' });
      retry.focus();
      expect(retry).toHaveFocus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
      expect(screen.getByRole('heading', { level: 1, name: 'Synthetic screening' })).toBeVisible();
      expect(rejections).toEqual([]);

      fail = false;
      retry.focus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(screen.getByRole('heading', { level: 1, name: 'Synthetic screening' })).toBeVisible();
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('sends a missing screening back to the list, without a retry alert', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ error: { code: 'not_found', message: 'Screening not found' } }, 404),
      ),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Screening not found' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to my screenings' })).toHaveAttribute(
      'href',
      '/screenings',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('expiry toast placement', () => {
  it('places the expiry notice in the page, above the viewers it must not cover', async () => {
    let patched = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.startsWith('/api/me')) {
          return json({
            user: { id: 'u1', email: 'staff@example.com', name: 'Synthetic staff', role: 'member' },
          });
        }
        if (url.startsWith('/api/notifications')) return json({ items: [], nextCursor: null });
        if (url.startsWith('/api/shares/s1') && method === 'PATCH') {
          patched = true;
          return json({ id: 's1', expiresAt: Date.now() + 30 * 86_400_000 });
        }
        if (url.startsWith('/api/shares/s1')) {
          return patched
            ? json(
                { error: { code: 'unavailable', message: 'The screening service is down.' } },
                400,
              )
            : json(detail);
        }
        return json({ items: [], nextCursor: null });
      }),
    );
    renderRoutes(
      [
        {
          element: <AppShell />,
          children: [{ path: '/screenings/:id', element: <ScreeningDetailPage /> }],
        },
      ],
      ['/screenings/s1'],
    );
    const user = userEvent.setup();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Synthetic screening' }),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Extend' }));
    await user.click(screen.getByRole('menuitem', { name: '30 days from now' }));

    const title = await screen.findByText('Expiry updated');
    const notice = title.closest('ol');
    if (!(notice instanceof HTMLElement)) throw new Error('toast list missing');
    // The old viewport was `fixed bottom-0 right-0`, which covered this table.
    expect(notice.className).not.toMatch(/(?:^|\s)fixed(?:\s|$)/);
    expect(notice.className).not.toMatch(/(?:^|\s)bottom-0(?:\s|$)/);
    // F8 focuses this list; `outline-none` hid the global :focus-visible ring.
    expect(notice.className).not.toMatch(/(?:^|\s)outline-none(?:\s|$)/);
    const table = screen.getByRole('table', { name: 'Viewers' });
    expect(table).toHaveTextContent('ada@example.com');
    expect(notice.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not refresh this screening.');
    expect(within(notice).getByRole('button', { name: 'Dismiss' })).toBeEnabled();
  });
});
