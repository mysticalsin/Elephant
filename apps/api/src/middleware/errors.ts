import { AppError } from '@vision/core';
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../types.js';

/** `rate_limited` errors carry `details.retryAfterMs`; HTTP wants whole seconds, at least 1. */
function retryAfterOf(err: AppError): number | undefined {
  if (err.code !== 'rate_limited') return undefined;
  const ms = (err.details as { retryAfterMs?: unknown } | undefined)?.retryAfterMs;
  return typeof ms === 'number' && Number.isFinite(ms)
    ? Math.max(1, Math.ceil(ms / 1000))
    : undefined;
}

/** AppError becomes its JSON error body; anything else is an opaque 500 (logged, never leaked). */
export const onError: ErrorHandler<AppEnv> = (err, c) => {
  if (err instanceof AppError) {
    const retryAfterSeconds = retryAfterOf(err);
    if (retryAfterSeconds !== undefined) c.header('Retry-After', String(retryAfterSeconds));
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details === undefined ? {} : { details: err.details }),
        },
      },
      err.status as ContentfulStatusCode,
    );
  }
  // Log the route pattern, not the URL: paths can carry share tokens.
  console.error(`unhandled error in ${c.req.method} ${c.req.routePath}`, err);
  return c.json({ error: { code: 'internal' } }, 500);
};

export const jsonNotFound: NotFoundHandler<AppEnv> = (c: Context<AppEnv>) =>
  c.json({ error: { code: 'not_found', message: 'Not found' } }, 404);
