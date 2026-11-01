import { AppError } from '@vision/core';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv, StaffUser } from '../types.js';

/** Deny by default: attach to any route that needs a signed-in staff member. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) throw new AppError('unauthenticated', 'Sign in required');
  await next();
};

/** Every /api/admin/* route inherits this (mounted in createApp); the role is checked server-side. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.var.user;
  if (!user) throw new AppError('unauthenticated', 'Sign in required');
  if (user.role !== 'admin') throw new AppError('forbidden', 'Admin access required');
  await next();
};

/** The signed-in staff member; for handlers behind `requireUser`/`requireAdmin`, which guarantee one. */
export function currentUser(c: Context<AppEnv>): StaffUser {
  const user = c.var.user;
  if (!user) throw new AppError('unauthenticated', 'Sign in required');
  return user;
}
