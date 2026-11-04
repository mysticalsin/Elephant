import { Hono } from 'hono';
import type { AppDeps } from './deps.js';
import { requestContext } from './middleware/context.js';
import { csrf } from './middleware/csrf.js';
import { requireAdmin } from './middleware/auth.js';
import { jsonNotFound, onError } from './middleware/errors.js';
import { loadSession } from './middleware/session.js';
import { securityHeaders } from './middleware/security-headers.js';
import { isApiPath, isInternalPath, isPlayPath } from './paths.js';
import { adminAnalysisRoutes } from './routes/admin-analysis.js';
import { adminAnalyticsRoutes } from './routes/admin-analytics.js';
import { adminPrivacyRoutes } from './routes/admin-privacy.js';
import { adminReviewRoutes } from './routes/admin-review.js';
import { adminSettingsRoutes } from './routes/admin-settings.js';
import { adminSourceRoutes } from './routes/admin-sources.js';
import { adminTaxonomyRoutes } from './routes/admin-taxonomy.js';
import { adminUploadRoutes } from './routes/admin-uploads.js';
import { adminUserRoutes } from './routes/admin-users.js';
import { adminVideoRoutes } from './routes/admin-videos.js';
import { authRoutes } from './routes/auth.js';
import { devRoutes } from './routes/dev.js';
import { internalStorageRoutes } from './routes/internal-storage.js';
import { libraryRoutes } from './routes/library.js';
import { notificationRoutes } from './routes/notifications.js';
import { playbackRoutes } from './routes/playback.js';
import { publicShareRoutes } from './routes/public-share.js';
import { shareRoutes } from './routes/shares.js';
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
  const session = loadSession(deps);
  app.use('/api/*', (c, next) => (isPlayPath(c.req.path) ? next() : session(c, next)));
  // Every admin route, present and future, requires the admin role before its handler runs.
  app.use('/api/admin/*', requireAdmin);
  app.onError(onError);

  app.route('/', authRoutes(deps));
  app.route('/', adminUploadRoutes(deps));
  app.route('/', adminSourceRoutes(deps));
  app.route('/', adminVideoRoutes(deps));
  app.route('/', adminReviewRoutes(deps));
  app.route('/', adminAnalysisRoutes(deps));
  app.route('/', adminAnalyticsRoutes(deps));
  app.route('/', adminTaxonomyRoutes(deps));
  app.route('/', adminUserRoutes(deps));
  app.route('/', adminSettingsRoutes(deps));
  app.route('/', adminPrivacyRoutes(deps));
  app.route('/', libraryRoutes(deps));
  app.route('/', shareRoutes(deps));
  app.route('/', notificationRoutes(deps));
  app.route('/', playbackRoutes(deps));
  app.route('/', publicShareRoutes(deps));
  app.route('/', internalStorageRoutes(deps));
  if (deps.config.environment === 'development' || deps.config.environment === 'e2e') {
    app.route('/', devRoutes(deps));
  }

  app.notFound((c) => {
    const isStaticRequest =
      !isApiPath(c.req.path) &&
      !isInternalPath(c.req.path) &&
      (c.req.method === 'GET' || c.req.method === 'HEAD');
    return options.assets && isStaticRequest ? options.assets(c.req.raw) : jsonNotFound(c);
  });

  return app;
}
