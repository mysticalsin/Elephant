import { onlineManager } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createRoutes } from '@/router';
import { MEMBER, json, renderRoutes, signedInAs, stubApi } from './helpers';

const fact = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  company: 'mantu',
  kind: 'fact',
  subject: 'TEST legal name',
  value: 'TEST Mantu Group',
  source: 'The legal name is TEST Mantu Group.',
  ownerSection: 'bid.qualify',
  verifiedAt: null,
  reviewDueAt: 1_600_000_000_000,
  overdue: true,
  updatedAt: 1_700_000_000_000,
};

const owner = { ...MEMBER, sections: ['bid', 'bid.qualify', 'platform.admin'] as const };

afterEach(() => {
  onlineManager.setOnline(true);
});

describe('company fact delete screen', () => {
  it('asks before deleting, and cancel leaves the fact', async () => {
    const user = userEvent.setup();
    const fetchMock = stubApi({
      ...signedInAs(owner),
      '/api/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV': () => json({ fact, revisions: [] }),
    });
    renderRoutes(createRoutes, ['/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV']);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('dialog', { name: 'Delete this fact?' })).toBeInTheDocument();
    expect(screen.getByText("This can't be undone.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TEST legal name' })).toBeInTheDocument();
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('DELETE');
  });

  it('returns focus to Delete after Cancel', async () => {
    const user = userEvent.setup();
    stubApi({
      ...signedInAs(owner),
      '/api/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV': () => json({ fact, revisions: [] }),
    });
    renderRoutes(createRoutes, ['/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV']);
    const trigger = await screen.findByRole('button', { name: 'Delete' });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
  });

  it('returns focus to Delete after Escape', async () => {
    const user = userEvent.setup();
    stubApi({
      ...signedInAs(owner),
      '/api/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV': () => json({ fact, revisions: [] }),
    });
    renderRoutes(createRoutes, ['/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV']);
    const trigger = await screen.findByRole('button', { name: 'Delete' });
    await user.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Delete this fact?' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
  });

  it('hides delete when the caller cannot manage the fact', async () => {
    stubApi({
      ...signedInAs({ ...MEMBER, sections: ['bid', 'bid.reviews'] }),
      '/api/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV': () =>
        json({ error: { code: 'forbidden', message: 'Forbidden' } }, 403),
    });
    renderRoutes(createRoutes, ['/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV']);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You do not have access to do that.',
    );
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows a plain error when the server fails, and an offline save can be retried', async () => {
    const user = userEvent.setup();
    const raw = 'SQLITE_ERROR: database disk image is malformed';
    const fetchMock = stubApi({
      ...signedInAs(owner),
      '/api/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV': () => json({ fact, revisions: [] }),
      '/api/bids/facts': () => json({ facts: [] }),
      '/api/bids/facts/overdue': () => json({ facts: [] }),
    });
    const original = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        return json({ error: { code: 'internal', message: raw } }, 500);
      }
      const result = original ? await original(input) : undefined;
      return result ?? json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    }) as (input: RequestInfo | URL) => Promise<Response>);
    renderRoutes(createRoutes, ['/bids/facts/01ARZ3NDEKTSV4RRFFQ69G5FAV']);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Delete this fact' }));
    const failed = await screen.findByRole('alert');
    expect(failed).toHaveTextContent('Could not delete. Try again.');
    expect(failed).not.toHaveTextContent('SQLITE_ERROR');
    expect(screen.getByRole('dialog', { name: 'Delete this fact?' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'TEST legal name', hidden: true }),
    ).toBeInTheDocument();

    onlineManager.setOnline(false);
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    await user.click(screen.getByRole('button', { name: 'Delete this fact' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/connection/i);
    expect(screen.getByRole('button', { name: 'Delete this fact' })).not.toHaveAttribute(
      'aria-busy',
    );
  });
});
