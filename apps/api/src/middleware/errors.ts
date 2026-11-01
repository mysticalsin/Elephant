import { AppError } from '@vision/core';
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../types.js';

/** AppError becomes its JSON error body; anything else is an opaque 500 (logged, never leaked). */
export const onError: ErrorHandler<AppEnv> = (err, c) => {
  if (err instanceof AppError) {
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
