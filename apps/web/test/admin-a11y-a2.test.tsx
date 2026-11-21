import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DomainsTab } from '@/components/admin/settings/DomainsTab';
import AccessPage from '@/routes/admin/access';
import DashboardPage from '@/routes/admin/dashboard';
import UsersPage from '@/routes/admin/users';
import { json, renderRoutes, renderWithProviders, signedInAs, stubApi } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const self = {
  id: '01B',
  email: 'ada@example.invalid',
  name: 'Ada',
  role: 'admin' as const,
  roles: [{ id: 'role_admin', name: 'Admin' }],
  createdAt: 1,
  lastLoginAt: null,
  disabledAt: null,
};

function staffApi() {
  return stubApi({
    ...signedInAs({
      id: self.id,
      email: self.email,
      name: self.name,
      role: 'admin',
    }),
    '/api/admin/users': () => json({ items: [self], nextCursor: null }),
    '/api/admin/access/roles': () =>
      json({
        items: [{ id: 'role_admin', name: 'Admin', system: true, sections: ['videos'] }],
      }),
  });
}

describe('admin dashboard activity (A2-2)', () => {
  it('exposes a status while the summary is pending', async () => {
    stubApi({
      '/api/admin/summary': () => new Promise<Response>(() => {}),
    });
    renderRoutes([{ path: '/admin', element: <DashboardPage /> }], ['/admin']);

    expect(await screen.findByRole('heading', { name: 'Recent activity' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Loading recent activity');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});

describe('admin users (A2-6)', () => {
  it('returns Escape from Assign roles to that row’s Roles button', async () => {
    const user = userEvent.setup();
    staffApi();
    renderRoutes([{ path: '/admin/users', element: <UsersPage /> }], ['/admin/users']);

    const [roles] = await screen.findAllByRole('button', { name: 'Assign roles: Ada' });
    if (!roles) throw new Error('missing Roles button');
    await user.click(roles);
    expect(await screen.findByRole('dialog', { name: 'Roles for Ada' })).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(roles).toHaveFocus());
  });

  it('explains a disabled self-disable control outside the title', async () => {
    staffApi();
    renderRoutes([{ path: '/admin/users', element: <UsersPage /> }], ['/admin/users']);

    const buttons = await screen.findAllByRole('button', { name: 'Disable account: Ada' });
    expect(buttons.length).toBeGreaterThan(0);
    await waitFor(() => {
      for (const button of buttons) expect(button).toBeDisabled();
    });
    for (const button of buttons) {
      const id = button.getAttribute('aria-describedby');
      expect(id, 'reason is exposed with aria-describedby').toBeTruthy();
      const note = document.getElementById(id ?? '');
      expect(note).toHaveTextContent('You cannot disable your own account');
      expect(note).toBeVisible();
    }
  });
});

describe('sign-in domains (A2-7)', () => {
  it('maps an invalid domain to a usable hint', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input).split('?')[0] ?? '';
        const method = init?.method ?? 'GET';
        if (path === '/api/admin/allowed-domains' && method === 'POST') {
          return json(
            {
              error: {
                code: 'validation',
                message: 'Invalid request body',
                details: { issues: [{ path: 'domain', message: 'Invalid domain' }] },
              },
            },
            400,
          );
        }
        if (path === '/api/admin/allowed-domains') return json({ items: [] });
        if (path === '/api/admin/users') return json({ items: [], nextCursor: null });
        return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
      }),
    );
    renderWithProviders(<DomainsTab />);

    await user.type(screen.getByLabelText('New domain'), 'not a domain');
    await user.click(screen.getByRole('button', { name: 'Add domain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter a domain such as example.com',
    );
    expect(screen.queryByText('Invalid request body')).not.toBeInTheDocument();
  });
});

describe('access decisions (A2-8)', () => {
  it('makes the decisions scroller a labelled keyboard region', async () => {
    stubApi({
      '/api/admin/access/decisions': () =>
        json({
          items: [
            {
              id: '01DECISION',
              userId: '01USER',
              inputs: {},
              mappingVersion: 3,
              result: {},
              reason: 'Mapped from the directory team',
              computedAt: 1,
            },
          ],
        }),
    });
    renderRoutes(
      [{ path: '/admin/access', element: <AccessPage /> }],
      ['/admin/access?tab=decisions'],
    );

    const region = await screen.findByRole('region', { name: 'Scope decisions' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(within(region).getByRole('columnheader', { name: 'Reason' })).toBeInTheDocument();
  });
});
