import { AppError } from '@vision/core';
import type { MiddlewareHandler } from 'hono';
import { isApiPath } from '../paths.js';
import type { AppEnv } from '../types.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * State-changing requests to /api/* need the custom header and a same-origin Origin.
 * Runs before routing, so it also rejects paths that have no route.
 * /internal/* is machine-to-machine and authenticated by token instead.
 */
export const csrf: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (isApiPath(c.req.path) && !SAFE_METHODS.has(c.req.method)) {
    const sameOrigin = c.req.header('Origin') === new URL(c.req.url).origin;
    if (c.req.header('X-Vision-Request') !== '1' || !sameOrigin) {
      throw new AppError('forbidden', 'Cross-site request rejected');
    }
  }
  await next();
};
