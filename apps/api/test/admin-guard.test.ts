import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';


const deps = testDeps();
const app = testApp(deps);

/** Every concrete (method, path) the app registers under /api/admin/, read from Hono's route table. */
const adminRoutes = (() => {
  const seen = new Map<string, { method: string; path: string }>();
  for (const route of app.routes) {
    if (!route.path.startsWith('/api/admin/') || route.method === 'ALL') continue;
    // A wildcard entry is middleware (e.g. requireAdmin itself), not a route.
    if (route.path.includes('*')) continue;
    const path = route.path.replace(/:[A-Za-z]+/g, '01JSEED00000000000000DATA0');
    seen.set(`${route.method} ${path}`, { method: route.method, path });
  }
  return [...seen.values()];
})();

let member: { cookie: string };

beforeAll(async () => {
  await env.DB.batch(['sessions', 'users'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  member = await signedIn(deps, 'member');
});

function call(method: string, path: string, cookie?: string) {
  const writes = method !== 'GET' && method !== 'HEAD';
  return app.request(`${ORIGIN}${path}`, {
    method,
    headers: {
      ...(writes ? { ...csrfHeaders, 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(writes ? { body: '{}' } : {}),
  });
}

describe('admin route guard', () => {
  it('finds the admin routes to check (the table is read, not hand-written)', () => {
    expect(adminRoutes.length).toBeGreaterThan(30);
    const names = adminRoutes.map((r) => `${r.method} ${r.path}`);
    expect(names).toContain('POST /api/admin/uploads');
    expect(names).toContain('POST /api/admin/videos/01JSEED00000000000000DATA0/publish');
    expect(names).toContain('GET /api/admin/settings');
  });

  it.each(adminRoutes.map((r) => [`${r.method} ${r.path}`, r] as const))(
    '%s: anonymous is 401, a member is 403',
    async (_name, route) => {
      const anonymous = await call(route.method, route.path);
      expect(anonymous.status).toBe(401);
      const asMember = await call(route.method, route.path, member.cookie);
      expect(asMember.status).toBe(403);
    },
  );
});
