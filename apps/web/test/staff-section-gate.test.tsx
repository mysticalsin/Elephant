import { SECTIONS, SEEDED_ROLES } from '@vision/core';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_NAV,
  GTM_NAV,
  KNOWLEDGE_NAV,
  MACRO_NAV,
  STAFF_NAV,
  STUDIO_NAV,
  staffRouteGates,
} from '@/components/shell/nav';
import { assertSection, createRoutes } from '@/router';
import { json, renderRoutes, signedInAs, stubApi } from './helpers';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const VIDEO = '01ARYZ6S41TSV4RRFFQ69G5FAV';

/** Copy shown when a signed-in user opens a real section they lack access to (PR #90). */
const SECTION_DENIED_TITLE = 'This section exists';
const SECTION_DENIED_COPY = 'An admin can grant access.';

const SHELL_API = new Set(['/api/me', '/api/notifications']);

function signIn(sections: readonly string[]) {
  return stubApi({
    ...signedInAs({
      id: '01A',
      email: 'mia@rain.app',
      name: 'Mia',
      role: sections.includes('platform.admin') ? 'admin' : 'member',
      sections,
    }),
    '/api/library/customers': () => json({ items: [], nextCursor: null, total: 0 }),
  });
}

function address(path: string): string {
  return `/${path.replace(':id', VIDEO)}`;
}

function pageCalls(fetchMock: ReturnType<typeof signIn>): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input).split('?')[0] ?? '')
    .filter((path) => !SHELL_API.has(path));
}

function open(sections: readonly string[], path: string) {
  const fetchMock = signIn(sections);
  const view = renderRoutes(createRoutes, [path]);
  return { fetchMock, view };
}

async function expectNotFound(sections: readonly string[], path: string) {
  const { fetchMock, view } = open(sections, path);
  expect(
    await screen.findByRole('heading', { level: 1, name: SECTION_DENIED_TITLE }),
  ).toBeInTheDocument();
  expect(screen.getByText(SECTION_DENIED_COPY)).toBeInTheDocument();
  expect(pageCalls(fetchMock)).toEqual([]);
  view.unmount();
}

const OPEN_HEADING: Record<string, string> = {
  library: 'Video Library',
  customers: 'Customers',
  'customers/:id': 'Customer not found',
  anonymised: 'Anonymised',
  search: 'Search',
  'videos/:id': 'Video not found',
  screenings: 'My screenings',
  'screenings/new': 'New screening',
  'screenings/:id': 'Screening not found',
  documents: 'Documents',
  'documents/new': 'New document',
  'documents/:id': 'Document not found',
  'deal-rooms': 'Deal rooms',
};

describe('staff route gates', () => {
  it('takes every gated path and its section from the staff nav', () => {
    const gates = staffRouteGates();
    expect(gates.map((gate) => gate.path)).toEqual([
      'library',
      'videos/:id',
      'customers',
      'customers/:id',
      'anonymised',
      'search',
      'screenings',
      'screenings/new',
      'screenings/:id',
      'documents',
      'documents/new',
      'documents/:id',
      'deal-rooms',
    ]);
    for (const item of STAFF_NAV) {
      if (item.to === '/') {
        expect(gates.some((gate) => gate.path === '')).toBe(false);
        continue;
      }
      expect(gates).toContainEqual({ path: item.to.slice(1), section: item.section });
      for (const path of item.routes ?? []) {
        expect(gates).toContainEqual({ path, section: item.section });
      }
    }
  });

  it.each(staffRouteGates().map((gate) => [gate.path, gate.section] as const))(
    '/%s is not found without %s, and the page asks for nothing',
    async (path, section) => {
      const holder = SECTIONS.filter((item) => item !== section);
      await expectNotFound(holder, address(path));

      const heading = OPEN_HEADING[path];
      if (!heading) throw new Error(`no open heading for ${path}`);
      const { view } = open([section], address(path));
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Page not found' })).not.toBeInTheDocument();
      view.unmount();
    },
  );

  it('still lets a manager and an admin open the library and screenings', async () => {
    const manager = SEEDED_ROLES.find((role) => role.name === 'Manager');
    const admin = SEEDED_ROLES.find((role) => role.name === 'Admin');
    expect(manager?.sections).toEqual(['videos', 'shares']);
    expect(admin?.sections).toEqual([...SECTIONS]);

    for (const sections of [manager?.sections, admin?.sections]) {
      expect(sections).toBeTruthy();
      for (const path of ['/', '/library', '/customers', '/anonymised', '/search', '/screenings'] as const) {
        const { view } = open(sections ?? [], path);
        const heading =
          path === '/' || path === '/library'
            ? 'Video Library'
            : path === '/screenings'
              ? 'My screenings'
              : path === '/customers'
                ? 'Customers'
                : path === '/anonymised'
                  ? 'Anonymised'
                  : 'Search';
        expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Page not found' })).not.toBeInTheDocument();
        view.unmount();
      }
    }
  });

  it('hides admin, knowledge, and GTM Macro workspaces from a manager', async () => {
    const manager = SEEDED_ROLES.find((role) => role.name === 'Manager');
    for (const path of ['/admin', '/admin/users', '/knowledge', '/chat', '/landings', '/gtm/crm']) {
      await expectNotFound(manager?.sections ?? [], path);
    }
  });

  it('keeps the nav and moves focus to the denied-section heading when /chat is denied', async () => {
    const manager = SEEDED_ROLES.find((role) => role.name === 'Manager');
    const { view } = open(manager?.sections ?? [], '/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Video Library' })).toBeInTheDocument();
    await view.router.navigate('/chat');
    const heading = await screen.findByRole('heading', { level: 1, name: SECTION_DENIED_TITLE });
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).not.toHaveClass('outline-none');
    expect(heading).toHaveClass('focus-visible:outline-2');
    expect(heading).toHaveClass('focus-visible:outline-offset-2');
    expect(heading).toHaveClass('focus-visible:outline-ring');
    view.unmount();
  });

  it('moves focus to the denied-section heading again on a later denied route', async () => {
    const calls: { el: Element; focusVisible: boolean | undefined }[] = [];
    const orig = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      calls.push({ el: this, focusVisible: options?.focusVisible });
      return orig.call(this, options);
    };
    try {
      const { view } = open(['videos'], '/');
      expect(await screen.findByRole('heading', { level: 1, name: 'Video Library' })).toBeInTheDocument();
      await view.router.navigate('/chat');
      const first = await screen.findByRole('heading', { level: 1, name: SECTION_DENIED_TITLE });
      await waitFor(() => expect(first).toHaveFocus());
      expect(calls).toContainEqual({ el: first, focusVisible: true });
      await view.router.navigate('/screenings');
      const second = await screen.findByRole('heading', { level: 1, name: SECTION_DENIED_TITLE });
      expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
      await waitFor(() => expect(second).toHaveFocus());
      expect(calls).toContainEqual({ el: second, focusVisible: true });
      view.unmount();
    } finally {
      HTMLElement.prototype.focus = orig;
    }
  });

  it('denies a section that is only a prefix of one the holder has', async () => {
    const longer = ['gtm.crm.extra'];
    signIn(longer);
    const { client, unmount } = renderRoutes(createRoutes, ['/']);
    await expect(assertSection(client, 'gtm.crm')).rejects.toBeInstanceOf(Response);
    await expect(assertSection(client, 'gtm.crm.extra')).rejects.toBeInstanceOf(Response);
    unmount();
  });

  it('leaves the library home open so someone without videos reaches their first section', async () => {
    const adminOnly = open(['platform.admin'], '/');
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Page not found' })).not.toBeInTheDocument();
    adminOnly.view.unmount();

    const shares = open(['shares'], '/');
    expect(await screen.findByRole('heading', { name: 'My screenings' })).toBeInTheDocument();
    shares.view.unmount();

    const none = open([], '/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No access yet' }),
    ).toBeInTheDocument();
    none.view.unmount();
  });

  it('loads a gated staff route normally after a signed-out deep link completes sign-in', async () => {
    let authed = false;
    stubApi({
      '/api/me': () =>
        authed
          ? json({
              user: {
                id: '01A',
                email: 'mia@rain.app',
                name: 'Mia',
                role: 'member',
                sections: ['videos', 'shares'],
              },
            })
          : json({ error: { code: 'unauthenticated' } }, 401),
      '/api/public/meta': () => json({ privacyContactEmail: 'privacy@rain.app' }),
      '/api/notifications': () => json({ items: [], nextCursor: null }),
      '/api/library/customers': () => json({ items: [], nextCursor: null, total: 0 }),
    });
    const view = renderRoutes(createRoutes, ['/customers']);
    expect(await screen.findByRole('heading', { name: 'Sign in to Elephant' })).toBeInTheDocument();
    authed = true;
    await view.client.invalidateQueries({ queryKey: ['me'] });
    await view.router.navigate('/customers');
    expect(await screen.findByRole('heading', { level: 1, name: 'Customers' })).toBeInTheDocument();
    view.unmount();
  });
});

const NAV_GATED = [
  ...STAFF_NAV,
  ...MACRO_NAV,
  ...STUDIO_NAV,
  ...GTM_NAV,
  ...KNOWLEDGE_NAV,
  ...ADMIN_NAV,
].filter((item) => item.to !== '/');

describe('nav routes are route-gated', () => {
  it.each(NAV_GATED.map((item) => [item.to, item.section] as const))(
    '%s is denied without %s',
    async (path, section) => {
      await expectNotFound(
        SECTIONS.filter((item) => item !== section),
        path,
      );
    },
  );
});
