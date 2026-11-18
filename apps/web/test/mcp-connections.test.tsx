import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createRoutes } from '@/router';
import { ADMIN, json, MEMBER, renderRoutes, signedInAs, stubApi } from './helpers';

const TOKEN = 'synthetic-token-never-shown-0123456789';

const connection = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  name: 'Example wiki',
  description: 'Synthetic wiki for tests',
  serverType: 'outline',
  serverUrl: 'https://wiki.example.com/mcp',
  authMethod: 'token',
  status: 'not_connected',
  permission: 'read_only',
  clientFacingAllowed: false,
  dataSources: ['case_studies'],
  allowedUses: ['meeting_prep'],
  responsible: { id: ADMIN.id, name: 'Ada' },
  credential: { set: true, setAt: 1_700_000_000_000 },
  lastSuccessAt: null,
  lastRequestAt: null,
  lastErrorClass: null,
  tools: [],
  updatedAt: 1_700_000_000_000,
};

function adminApi(extra: Record<string, () => Response | Promise<Response>> = {}) {
  return stubApi({
    ...signedInAs(ADMIN),
    '/api/admin/connections/allowlist': () => json({ items: [] }),
    '/api/admin/users': () =>
      json({
        items: [{ ...ADMIN, disabledAt: null, createdAt: 1, lastLoginAt: null }],
        nextCursor: null,
      }),
    ...extra,
  });
}

describe('MCP connections page', () => {
  it('shows Loading while the connection list is still in flight', async () => {
    adminApi({ '/api/admin/connections': () => new Promise(() => undefined) });
    renderRoutes(createRoutes, ['/admin/integrations/mcp']);
    expect(await screen.findByRole('heading', { name: 'MCP Connections' })).toBeInTheDocument();
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(screen.queryByText('No connections')).not.toBeInTheDocument();
  });

  it('shows an empty list, an error with retry, and Never when a time has not happened', async () => {
    adminApi({ '/api/admin/connections': () => json({ items: [] }) });
    const empty = renderRoutes(createRoutes, ['/admin/integrations/mcp']);
    expect(await screen.findByRole('heading', { name: 'MCP Connections' })).toBeInTheDocument();
    expect(await screen.findByText('No connections')).toBeInTheDocument();
    expect(screen.queryByText('Example wiki')).not.toBeInTheDocument();
    empty.unmount();

    adminApi({
      '/api/admin/connections': () => json({ error: { code: 'unavailable', message: 'no' } }, 500),
    });
    const failed = renderRoutes(createRoutes, ['/admin/integrations/mcp']);
    expect(await screen.findByText('The list could not be loaded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    failed.unmount();

    adminApi({ '/api/admin/connections': () => json({ items: [connection] }) });
    renderRoutes(createRoutes, ['/admin/integrations/mcp']);
    expect(await screen.findByText('Example wiki')).toBeInTheDocument();
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    expect(screen.getAllByText('Never').length).toBeGreaterThan(0);
    expect(screen.getByText('Client-facing: not available')).toBeInTheDocument();
  });

  it('answers a member with not-found and does not request connection data', async () => {
    const fetchMock = stubApi(signedInAs(MEMBER));
    renderRoutes(createRoutes, ['/admin/integrations/mcp']);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    const paths = fetchMock.mock.calls.map(([input]) => String(input));
    expect(paths.filter((path) => path.startsWith('/api/admin'))).toEqual([]);
  });

  it('does not show the token after save', async () => {
    const user = userEvent.setup();
    adminApi({
      '/api/admin/connections': () => json({ items: [] }),
    });
    const fetchMock = stubApi({
      ...signedInAs(ADMIN),
      '/api/admin/connections/allowlist': () =>
        json({ items: [{ origin: 'https://wiki.example.com', createdAt: 1 }] }),
      '/api/admin/users': () =>
        json({
          items: [{ ...ADMIN, disabledAt: null, createdAt: 1, lastLoginAt: null }],
          nextCursor: null,
        }),
      '/api/admin/connections': () => json({ items: [] }),
    });
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split('?')[0] ?? '';
      if (path === '/api/admin/connections' && init?.method === 'POST') {
        return json({ ...connection, credential: { set: true, setAt: 1 } }, 201);
      }
      if (path === '/api/me') return json({ user: ADMIN });
      if (path === '/api/notifications') return json({ items: [], nextCursor: null });
      if (path === '/api/admin/connections/allowlist') {
        return json({ items: [{ origin: 'https://wiki.example.com', createdAt: 1 }] });
      }
      if (path === '/api/admin/users') {
        return json({
          items: [{ ...ADMIN, disabledAt: null, createdAt: 1, lastLoginAt: null }],
          nextCursor: null,
        });
      }
      if (path === '/api/admin/connections') return json({ items: [connection] });
      return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    });
    renderRoutes(createRoutes, ['/admin/integrations/mcp']);
    expect(await screen.findByRole('heading', { name: 'MCP Connections' })).toBeInTheDocument();
    await user.type(await screen.findByLabelText('Token'), TOKEN);
    await user.click(screen.getByRole('button', { name: 'Add connection' }));
    await waitFor(() => expect(screen.queryByDisplayValue(TOKEN)).not.toBeInTheDocument());
    expect(screen.queryByText(TOKEN)).not.toBeInTheDocument();
  });
});
