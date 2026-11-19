import { AppError, hasSection } from '@vision/core';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv, StaffUser } from '../types.js';

/** Deny by default: attach to any route that needs a signed-in staff member. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) throw new AppError('unauthenticated', 'Sign in required');
  await next();
};

/** The section a path under /api/admin requires. Knowledge and Access are not platform admin. */
function sectionForAdminPath(path: string): string {
  if (path.startsWith('/api/admin/access')) return 'access.admin';
  if (path.startsWith('/api/admin/knowledge')) return 'knowledge';
  return 'platform.admin';
}

/** Admin routes check a section. Access and Knowledge are separate from the rest of the admin area. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.var.user;
  if (!user) throw new AppError('unauthenticated', 'Sign in required');
  if (!hasSection(user.sections, sectionForAdminPath(c.req.path))) {
    throw new AppError('forbidden', 'Admin access required');
  }
  await next();
};

/** The signed-in staff member; for handlers behind `requireUser`/`requireAdmin`, which guarantee one. */
export function currentUser(c: Context<AppEnv>): StaffUser {
  const user = c.var.user;
  if (!user) throw new AppError('unauthenticated', 'Sign in required');
  return user;
}
