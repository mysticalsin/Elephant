import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Toaster } from '@/components/ui/toast';
import AccessPage from '@/routes/admin/access';
import UsersPage from '@/routes/admin/users';
import { json, renderRoutes, stubApi } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const role = {
  id: 'role_plain',
  name: 'Plain',
  system: false,
  sections: ['videos'],
};

const staff = {
  id: '01STAFF',
  email: 'ada@mantu.com',
  name: 'Ada',
  role: 'admin' as const,
  roles: [{ id: 'role_admin', name: 'Admin' }],
  createdAt: 1,
  lastLoginAt: null,
  disabledAt: null,
};

describe('access save toasts', () => {
  it('shows Sections updated after saving a role', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/me': () =>
        json({
          user: {
            id: '01ME',
            email: 'ada@mantu.com',
            name: 'Ada',
            role: 'admin',
            sections: ['access.admin', 'platform.admin', 'videos'],
          },
        }),
      '/api/notifications': () => json({ items: [], nextCursor: null }),
      '/api/admin/access/roles': () => json({ items: [role] }),
      '/api/admin/access/roles/role_plain': () => json({ role }),
    });
    const view = renderRoutes(
      [
        {
          path: '/admin/access',
          element: (
            <>
              <Toaster />
              <AccessPage />
            </>
          ),
        },
      ],
      ['/admin/access?tab=roles'],
    );
    await screen.findByText('Plain');
    await user.click(screen.getByRole('button', { name: 'Sections' }));
    const form = screen.getByRole('button', { name: 'Save sections' }).closest('form');
    if (!form) throw new Error('missing section form');
    await user.type(within(form).getByRole('textbox', { name: 'Reason' }), 'Keep it');
    await user.click(screen.getByRole('button', { name: 'Save sections' }));
    expect(await screen.findByText('Sections updated')).toBeVisible();
    view.unmount();
  });

  it('shows Roles updated after saving a user', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/me': () =>
        json({
          user: {
            id: '01ME',
            email: 'mia@mantu.com',
            name: 'Mia',
            role: 'admin',
            sections: ['access.admin', 'platform.admin'],
          },
        }),
      '/api/notifications': () => json({ items: [], nextCursor: null }),
      '/api/admin/users': () => json({ items: [staff], nextCursor: null }),
      '/api/admin/access/roles': () =>
        json({ items: [{ id: 'role_admin', name: 'Admin', system: true, sections: ['videos'] }] }),
      '/api/admin/access/users/01STAFF/roles': () =>
        json({ userId: '01STAFF', roleIds: ['role_admin'] }),
    });
    const view = renderRoutes(
      [
        {
          path: '/admin/users',
          element: (
            <>
              <Toaster />
              <UsersPage />
            </>
          ),
        },
      ],
      ['/admin/users'],
    );
    const assign = await screen.findAllByRole('button', { name: 'Assign roles: Ada' });
    await user.click(assign[0]!);
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Keep it');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Roles updated')).toBeVisible();
    view.unmount();
  });

  it('asks before deleting a role, cancel keeps it and returns focus, confirm removes it', async () => {
    const user = userEvent.setup();
    let removed = false;
    const calls: string[] = [];
    const fetchMock = stubApi({
      '/api/me': () =>
        json({
          user: {
            id: '01ME',
            email: 'ada@mantu.com',
            name: 'Ada',
            role: 'admin',
            sections: ['access.admin', 'platform.admin', 'videos'],
          },
        }),
      '/api/notifications': () => json({ items: [], nextCursor: null }),
      '/api/admin/access/roles': () => json({ items: removed ? [] : [role] }),
      '/api/admin/access/roles/role_plain': () => json({ role }),
    });
    const original = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0] ?? '';
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${path}`);
      if (method === 'DELETE') {
        removed = true;
        return json({ ok: true });
      }
      const result = original ? await original(input) : undefined;
      return result ?? json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    renderRoutes(
      [
        {
          path: '/admin/access',
          element: (
            <>
              <Toaster />
              <AccessPage />
            </>
          ),
        },
      ],
      ['/admin/access?tab=roles'],
    );
    const trigger = await screen.findByRole('button', { name: 'Delete' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Delete Plain' });
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Plain')).toBeInTheDocument();
    expect(calls.some((line) => line.startsWith('DELETE '))).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Retire TEST role');
    await user.click(
      within(screen.getByRole('dialog', { name: 'Delete Plain' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    await screen.findByText('No roles');
    expect(screen.queryByText('Plain')).not.toBeInTheDocument();
    expect(calls.some((line) => line === 'DELETE /api/admin/access/roles/role_plain')).toBe(true);
  });
});

const openReview = (id: string, reason: string) => ({
  id,
  userId: '01USER',
  reason,
  status: 'open',
  exceptionRegions: null,
  exceptionExpiresAt: null,
  resolutionReason: null,
});

describe('open review forms', () => {
  it('keeps a reason, regions and days on the review that was edited', async () => {
    const user = userEvent.setup();
    stubApi({
      '/api/me': () =>
        json({
          user: {
            id: '01ME',
            email: 'ada@mantu.com',
            name: 'Ada',
            role: 'admin',
            sections: ['access.admin', 'platform.admin'],
          },
        }),
      '/api/notifications': () => json({ items: [], nextCursor: null }),
      '/api/admin/access/reviews': () =>
        json({
          items: [
            openReview('review-paris', 'unmapped:location:paris'),
            openReview('review-finance', 'unmapped:team:finance'),
          ],
        }),
    });
    const view = renderRoutes(
      [{ path: '/admin/access', element: <AccessPage /> }],
      ['/admin/access?tab=reviews'],
    );
    const paris = (await screen.findByText('unmapped:location:paris')).closest('li');
    const finance = screen.getByText('unmapped:team:finance').closest('li');
    if (!paris || !finance) throw new Error('missing review card');
    await user.type(within(paris).getByRole('textbox', { name: 'Reason' }), 'Paris office');
    await user.type(within(paris).getByRole('textbox', { name: 'Exception regions' }), 'emea');
    await user.clear(within(paris).getByRole('textbox', { name: 'Days' }));
    await user.type(within(paris).getByRole('textbox', { name: 'Days' }), '7');
    expect(within(paris).getByRole('textbox', { name: 'Reason' })).toHaveValue('Paris office');
    expect(within(paris).getByRole('textbox', { name: 'Exception regions' })).toHaveValue('emea');
    expect(within(paris).getByRole('textbox', { name: 'Days' })).toHaveValue('7');
    expect(within(finance).getByRole('textbox', { name: 'Reason' })).toHaveValue('');
    expect(within(finance).getByRole('textbox', { name: 'Exception regions' })).toHaveValue('');
    expect(within(finance).getByRole('textbox', { name: 'Days' })).toHaveValue('30');
    view.unmount();
  });
});
