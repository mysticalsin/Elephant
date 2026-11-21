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

type StaffFixture = {
  id: string;
  email: string;
  name: string;
  role: 'admin';
  roles: { id: string; name: string }[];
  createdAt: number;
  lastLoginAt: null;
  disabledAt: number | null;
};

const self: StaffFixture = {
  id: '01B',
  email: 'ada@example.invalid',
  name: 'Ada',
  role: 'admin',
  roles: [{ id: 'role_admin', name: 'Admin' }],
  createdAt: 1,
  lastLoginAt: null,
  disabledAt: null,
};

const otherActive: StaffFixture = {
  ...self,
  id: '01C',
  email: 'bea@example.invalid',
  name: 'Bea',
  disabledAt: null,
};

const otherDisabled: StaffFixture = {
  ...self,
  id: '01D',
  email: 'cam@example.invalid',
  name: 'Cam',
  disabledAt: 1,
};

const FORMAT_HINT = 'Enter a domain such as example.com';
const REASON = 'You cannot disable your own account';

function staffApi(items = [self]) {
  return stubApi({
    ...signedInAs({
      id: self.id,
      email: self.email,
      name: self.name,
      role: 'admin',
    }),
    '/api/admin/users': () => json({ items, nextCursor: null }),
    '/api/admin/access/roles': () =>
      json({
        items: [{ id: 'role_admin', name: 'Admin', system: true, sections: ['videos'] }],
      }),
  });
}

/** The reason is on screen: visible classes, not a screen-reader-only clip. */
function expectVisibleReason(note: HTMLElement) {
  expect(note).toHaveTextContent(REASON);
  expect(note.className).toContain('text-sm');
  expect(note.className).toContain('text-muted-foreground');
  expect(note.className).not.toContain('sr-only');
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

  it('disables only your own active account and describes that control', async () => {
    staffApi([self, otherActive, otherDisabled]);
    renderRoutes([{ path: '/admin/users', element: <UsersPage /> }], ['/admin/users']);

    const own = await screen.findAllByRole('button', { name: 'Disable account: Ada' });
    expect(own.length).toBeGreaterThan(0);
    await waitFor(() => {
      for (const button of own) expect(button).toBeDisabled();
    });
    for (const button of own) {
      const id = button.getAttribute('aria-describedby');
      expect(id, 'the disabled control points at the reason').toBeTruthy();
      const note = document.getElementById(id ?? '');
      expect(note).toBeTruthy();
      expectVisibleReason(note as HTMLElement);
    }

    const activeOther = screen.getAllByRole('button', { name: 'Disable account: Bea' });
    expect(activeOther.length).toBeGreaterThan(0);
    for (const button of activeOther) {
      expect(button).toBeEnabled();
      expect(button).not.toHaveAttribute('aria-describedby');
    }

    const disabledOther = screen.getAllByRole('button', { name: 'Enable account: Cam' });
    expect(disabledOther.length).toBeGreaterThan(0);
    for (const button of disabledOther) {
      expect(button).toBeEnabled();
      expect(button).not.toHaveAttribute('aria-describedby');
    }
  });
});

describe('sign-in domains (A2-7)', () => {
  async function addDomain(error: {
    code: string;
    message: string;
    details?: unknown;
    status?: number;
  }) {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input).split('?')[0] ?? '';
        const method = init?.method ?? 'GET';
        if (path === '/api/admin/allowed-domains' && method === 'POST') {
          return json(
            { error: { code: error.code, message: error.message, details: error.details } },
            error.status ?? 400,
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
    return screen.findByRole('alert');
  }

  it('maps an invalid domain format to the hint', async () => {
    const alert = await addDomain({
      code: 'validation',
      message: 'Invalid request body',
      details: { issues: [{ path: 'domain', message: 'Invalid domain' }] },
    });
    expect(alert).toHaveTextContent(FORMAT_HINT);
    expect(alert).not.toHaveTextContent('Invalid request body');
  });

  it('shows a conflict message and not the format hint', async () => {
    const alert = await addDomain({
      code: 'conflict',
      message: 'This domain is already allowed',
      status: 409,
    });
    expect(alert).toHaveTextContent('This domain is already allowed');
    expect(alert).not.toHaveTextContent(FORMAT_HINT);
  });

  it('shows a non-format validation message and not the hint', async () => {
    const alert = await addDomain({
      code: 'validation',
      message: 'Invalid request body',
      details: { issues: [{ path: 'domain', message: 'Domain is too long' }] },
    });
    expect(alert).toHaveTextContent('Domain is too long');
    expect(alert).not.toHaveTextContent(FORMAT_HINT);
    expect(alert).not.toHaveTextContent('Invalid request body');
  });

  it('shows a server failure as errorMessage and not the hint', async () => {
    const alert = await addDomain({
      code: 'unavailable',
      message: 'Could not save the domain',
      status: 503,
    });
    expect(alert).toHaveTextContent('Could not save the domain');
    expect(alert).not.toHaveTextContent(FORMAT_HINT);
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
