import { Hono } from 'hono';
import type { AppDeps } from './deps.js';
import { requestContext } from './middleware/context.js';
import { csrf } from './middleware/csrf.js';
import { jsonNotFound, onError } from './middleware/errors.js';
import { securityHeaders } from './middleware/security-headers.js';
import { isApiPath, isInternalPath } from './paths.js';
import type { AppEnv } from './types.js';

export interface AppOptions {
  /** Serves the SPA and other static files for non-API GET/HEAD requests (the Worker's ASSETS binding). */
  assets?: (request: Request) => Promise<Response>;
}

/** Builds the Hono app. Platform-independent: everything it needs arrives through `deps` and `options`. */
export function createApp(deps: AppDeps, options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', securityHeaders);
  app.use('*', requestContext);
  app.use('*', csrf);
  app.onError(onError);

  app.notFound((c) => {
    const isStaticRequest =
      !isApiPath(c.req.path) &&
      !isInternalPath(c.req.path) &&
      (c.req.method === 'GET' || c.req.method === 'HEAD');
    return options.assets && isStaticRequest ? options.assets(c.req.raw) : jsonNotFound(c);
  });

  return app;
}
