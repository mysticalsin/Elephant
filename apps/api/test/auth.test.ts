import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { AppEnv, StaffUser } from '../src/types.js';
import { requireAdmin, requireStaff } from '../src/middleware/auth.js';
import { onError } from '../src/middleware/errors.js';

function guarded(user: StaffUser | undefined) {
  const app = new Hono<AppEnv>();
  app.onError(onError);
  app.use('*', async (c, next) => {
    if (user) c.set('user', user);
    await next();
  });
  app.get('/staff', requireStaff, (c) => c.json({ id: c.var.user?.id }));
  app.get('/admin', requireAdmin, (c) => c.json({ id: c.var.user?.id }));
  return app;
}

const member: StaffUser = { id: 'u1', email: 'm@mantu.com', role: 'member' };
const admin: StaffUser = { id: 'u2', email: 'a@mantu.com', role: 'admin' };

describe('auth guards (deny by default)', () => {
  it('rejects an anonymous caller with 401 on both guards', async () => {
    expect((await guarded(undefined).request('/staff')).status).toBe(401);
    expect((await guarded(undefined).request('/admin')).status).toBe(401);
  });

  it('lets a member through requireStaff but not requireAdmin (403)', async () => {
    expect((await guarded(member).request('/staff')).status).toBe(200);
    expect((await guarded(member).request('/admin')).status).toBe(403);
  });

  it('lets an admin through both', async () => {
    expect(await (await guarded(admin).request('/admin')).json()).toEqual({ id: 'u2' });
    expect((await guarded(admin).request('/staff')).status).toBe(200);
  });
});
