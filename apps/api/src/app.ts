import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppDeps } from './deps.js';
import { requestContext } from './middleware/context.js';
import { csrf } from './middleware/csrf.js';
import { requireAdmin, requireUser } from './middleware/auth.js';
import { jsonNotFound, onError } from './middleware/errors.js';
import { loadSession } from './middleware/session.js';
import { createSecurityHeaders } from './middleware/security-headers.js';
import { isApiPath, isAssetPath, isBridgePath, isInternalPath, isPlayPath } from './paths.js';
import { adminAnalysisRoutes } from './routes/admin-analysis.js';
import { adminAnalyticsRoutes } from './routes/admin-analytics.js';
import { adminDocumentRoutes } from './routes/admin-documents.js';
import { adminPrivacyRoutes } from './routes/admin-privacy.js';
import { adminPrivacySecurityRoutes } from './routes/admin-privacy-security.js';
import { adminConnectionRoutes } from './routes/admin-connections.js';
import { adminKnowledgeRoutes } from './routes/admin-knowledge.js';
import { adminReviewRoutes } from './routes/admin-review.js';
import { adminSettingsRoutes } from './routes/admin-settings.js';
import { adminSourceRoutes } from './routes/admin-sources.js';
import { adminTaxonomyRoutes } from './routes/admin-taxonomy.js';
import { adminUploadRoutes } from './routes/admin-uploads.js';
import { adminAccessRoutes } from './routes/admin-access.js';
import { adminUserRoutes } from './routes/admin-users.js';
import { adminVideoRoutes } from './routes/admin-videos.js';
import { authRoutes } from './routes/auth.js';
import { claudeMcpRoutes } from './routes/claude-mcp.js';
import { devRoutes } from './routes/dev.js';
import { healthRoutes } from './routes/health.js';
import { internalStorageRoutes } from './routes/internal-storage.js';
import { landingFactoryRoutes } from './routes/landing-factory.js';
import { landingOpenRoutes } from './routes/landing-opens.js';
import { landingPageRoutes } from './routes/landing-pages.js';
import { libraryRoutes } from './routes/library.js';
import { linkedinBridgePublicRoutes } from './routes/linkedin-bridge-public.js';
import { notificationRoutes } from './routes/notifications.js';
import { platformRoutes } from './routes/platform.js';
import { playbackRoutes } from './routes/playback.js';
import { dealRoomRoutes } from './routes/deal-rooms.js';
import { documentRoutes } from './routes/documents.js';
import { gtmV2ProxyRoutes } from './routes/gtm-v2-proxy.js';
import { publicBookingRoutes } from './routes/public-booking.js';
import { publicDealRoomRoutes } from './routes/public-deal-rooms.js';
import { publicDocumentRoutes } from './routes/public-documents.js';
import { publicGtmRoutes } from './routes/public-gtm.js';
import { publicShareRoutes } from './routes/public-share.js';
import { publicSignRoutes } from './routes/public-sign.js';
import { publicStudioLandingRoutes } from './routes/public-studio-landings.js';
import { shareRoutes } from './routes/shares.js';
import { createRequestTracer } from './gtm-embedded/invariants.js';
import type { AppEnv } from './types.js';

/**
 * Every JSON body this API reads is a few KB (the largest, a screening with 50 recipients and a long message, is
 * under 20 KB). Anything bigger is refused before it is parsed, whoever sends it: the public routes would otherwise
 * parse whatever an anonymous client posts. Upload parts stream under their own exact limit, and direct-upload
 * completion can carry up to 1,280 part ETags for a 10 GiB file.
 * A knowledge upload carries its own size cap inside the route, after the per-user budget, so a denied
 * upload does not buffer the body.
 */
export const MAX_JSON_BODY_BYTES = 64 * 1024;
const UPLOAD_PART_PATH = /^\/api\/admin\/uploads\/[^/]+\/parts\/[^/]+$/;
const DOCUMENT_PART_PATH = /^\/api\/documents\/[^/]+\/parts\/[^/]+$/;
const DEAL_ROOM_INTRO_PATH = /^\/api\/deal-rooms\/[^/]+\/intro$/;
const UPLOAD_COMPLETE_PATH = /^\/api\/admin\/uploads\/[^/]+\/complete$/;
const UPLOAD_COMPLETE_BODY_BYTES = 512 * 1024;
const KNOWLEDGE_UPLOAD_PATH = '/api/admin/knowledge/items';
const LANDING_GENERATE_PATH = '/api/landing-pages/studio/generate';
const SIGN_ENVELOPE_PATH = /^\/api\/v2\/gtm\/sign\/envelopes(?:\/[^/]+)?$/;
const PUBLIC_SIGN_COMPLETE_PATH = /^\/api\/public\/sign\/[A-Za-z0-9_-]{12,80}\/complete$/;
const STUDIO_LANDING_WRITE_PATH = /^\/api\/v2\/gtm\/landings(?:\/[^/]+)?$/;
const AI_COMPLETE_PATH = '/api/v2/gtm/ai/complete';
const AI_GENERATE_PATH = '/api/v2/gtm/ai/generate';
const CLAUDE_VIDEO_EXPORT_PATH = '/api/v2/gtm/claude/videos/export';
const CLAUDE_STORYBOARD_PATH = '/api/v2/gtm/claude/videos/storyboard';
const OPS_RESTORE_PATH = '/api/v2/gtm/ops/restore';
const MACRO_DOC_PATH = /^\/api\/v2\/gtm\/macro\/docs(?:\/[^/]+)?$/;
const KNOWLEDGE_BODY_BYTES = 25 * 1024 * 1024 + 64 * 1024;
const ASSET_BODY_BYTES = 8 * 1024 * 1024 + 64 * 1024;
const jsonBodyLimit = bodyLimit({
  maxSize: MAX_JSON_BODY_BYTES,
  onError: (c) =>
    c.json({ error: { code: 'payload_too_large', message: 'Request body is too large' } }, 413),
});
const uploadCompleteBodyLimit = bodyLimit({
  maxSize: UPLOAD_COMPLETE_BODY_BYTES,
  onError: (c) =>
    c.json({ error: { code: 'payload_too_large', message: 'Request body is too large' } }, 413),
});
const backupRestoreBodyLimit = bodyLimit({
  maxSize: KNOWLEDGE_BODY_BYTES,
  onError: (c) =>
    c.json({ error: { code: 'payload_too_large', message: 'Backup snapshot exceeds maximum restore size' } }, 413),
});
const knowledgeBodyLimit = bodyLimit({
  maxSize: KNOWLEDGE_BODY_BYTES,
  onError: (c) => c.json({ error: { code: 'validation', message: 'That file is too large' } }, 400),
});
const assetBodyLimit = bodyLimit({
  maxSize: ASSET_BODY_BYTES,
  onError: (c) => c.json({ error: { code: 'validation', message: 'That file is too large' } }, 400),
});

/** A missing hashed file comes back as the page (status 200, HTML) or as a 404 page. Neither may be cached or executed. */
function isPageFallback(asset: Response): boolean {
  if (asset.status === 404) return true;
  return (asset.headers.get('content-type') ?? '').toLowerCase().includes('text/html');
}

export interface AppOptions {
  /** Serves the SPA and other static files for non-API GET/HEAD requests (the Worker's ASSETS binding). */
  assets?: (request: Request) => Promise<Response>;
}

/** Builds the Hono app. Platform-independent: everything it needs arrives through `deps` and `options`. */
export function createApp(deps: AppDeps, options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const gtmRuntimeActive =
    deps.gtmV2Proxy?.embedded === true || Boolean(deps.gtmV2Proxy?.coreUrl);
  const allowLocalLmStudio = deps.config.auth.privateOnly === true && gtmRuntimeActive;

  app.use('*', createSecurityHeaders(deps.directUpload?.origin, { allowLocalLmStudio }));
  app.use('*', async (c, next) => {
    const tracer = createRequestTracer(c.req.header('X-Elephant-Trace-Id') ?? undefined);
    await next();
    if (isApiPath(c.req.path) || isBridgePath(c.req.path)) {
      c.header('X-Elephant-Trace-Id', tracer.traceId);
      c.header('Server-Timing', tracer.toServerTimingHeader());
    }
  });
  app.use('*', requestContext);
  app.use('*', csrf);
  app.use('/api/*', (c, next) => {
    if (c.req.method === 'PUT' && UPLOAD_PART_PATH.test(c.req.path)) return next();
    if (c.req.method === 'PUT' && DOCUMENT_PART_PATH.test(c.req.path)) return next();
    if (c.req.method === 'POST' && DEAL_ROOM_INTRO_PATH.test(c.req.path)) {
      return knowledgeBodyLimit(c, next);
    }
    if (c.req.method === 'POST' && UPLOAD_COMPLETE_PATH.test(c.req.path)) {
      return uploadCompleteBodyLimit(c, next);
    }
    // The knowledge upload route applies its size cap after the per-user upload budget.
    if (c.req.method === 'POST' && c.req.path === KNOWLEDGE_UPLOAD_PATH) return next();
    if (c.req.method === 'POST' && c.req.path === LANDING_GENERATE_PATH) {
      return knowledgeBodyLimit(c, next);
    }
    if (c.req.method === 'POST' && c.req.path === CLAUDE_VIDEO_EXPORT_PATH) {
      return knowledgeBodyLimit(c, next);
    }
    if (c.req.method === 'POST' && c.req.path === OPS_RESTORE_PATH) {
      return backupRestoreBodyLimit(c, next);
    }
    if (
      (c.req.method === 'POST' || c.req.method === 'PATCH') &&
      SIGN_ENVELOPE_PATH.test(c.req.path)
    ) {
      return assetBodyLimit(c, next);
    }
    if (
      (c.req.method === 'POST' && PUBLIC_SIGN_COMPLETE_PATH.test(c.req.path)) ||
      ((c.req.method === 'POST' || c.req.method === 'PATCH') &&
        (STUDIO_LANDING_WRITE_PATH.test(c.req.path) || MACRO_DOC_PATH.test(c.req.path))) ||
      (c.req.method === 'POST' &&
        (c.req.path === AI_COMPLETE_PATH ||
          c.req.path === AI_GENERATE_PATH ||
          c.req.path === CLAUDE_STORYBOARD_PATH))
    ) {
      return uploadCompleteBodyLimit(c, next);
    }
    return jsonBodyLimit(c, next);
  });
  app.use('/mcp', (c, next) =>
    c.req.method === 'POST' ? knowledgeBodyLimit(c, next) : next(),
  );
  const session = loadSession(deps);
  app.use('/api/*', (c, next) => (isPlayPath(c.req.path) ? next() : session(c, next)));
  // Every admin route, present and future, requires the admin role before its handler runs.
  app.use('/api/admin/*', requireAdmin);
  if (deps.config.auth.privateOnly === true) {
    // Private-only mode: every /api/public/* endpoint (except GET/HEAD /api/public/meta needed by
    // /sign-in, and token/slug-scoped booking, signing, and published studio landings when Elephant
    // GTM is active) fails closed with 401 unauthenticated unless a signed-in staff session is present.
    app.use('/api/public/*', (c, next) => {
      if (
        (c.req.method === 'GET' || c.req.method === 'HEAD') &&
        c.req.path === '/api/public/meta'
      ) {
        return next();
      }
      const rawPathname = new URL(c.req.url).pathname;
      const cleanPath =
        !c.req.path.includes('..') && !/%(?:2e|2f|5c)/i.test(rawPathname);
      if (gtmRuntimeActive && cleanPath) {
        if (
          /^\/api\/public\/book\/[^/]+(?:\/(?:hold|bookings(?:\/[^/]+\/(?:invite\.ics|reschedule|cancel))?))?$/.test(
            c.req.path,
          ) ||
          /^\/api\/public\/sign\/[A-Za-z0-9_-]{12,80}(?:\/(?:complete|sealed-pdf))?$/.test(
            c.req.path,
          ) ||
          /^\/api\/public\/studio-landings\/[a-z0-9-]{3,80}(?:\/(?:lead|llms\.txt))?$/.test(
            c.req.path,
          )
        ) {
          return next();
        }
      }
      return requireUser(c, next);
    });
  }
  app.onError(onError);

  app.route('/', healthRoutes(deps));
  app.route('/', authRoutes(deps));
  app.route('/', adminUploadRoutes(deps));
  app.route('/', adminSourceRoutes(deps));
  app.route('/', adminVideoRoutes(deps));
  app.route('/', adminReviewRoutes(deps));
  app.route('/', adminAnalysisRoutes(deps));
  app.route('/', adminAnalyticsRoutes(deps));
  app.route('/', adminTaxonomyRoutes(deps));
  app.route('/', adminUserRoutes(deps));
  app.route('/', adminAccessRoutes(deps));
  app.route('/', adminSettingsRoutes(deps));
  app.route('/', adminConnectionRoutes(deps));
  app.route('/', adminKnowledgeRoutes(deps));
  app.route('/', adminDocumentRoutes(deps));
  app.route('/', adminPrivacySecurityRoutes(deps));
  app.route('/', adminPrivacyRoutes(deps));
  app.route('/', libraryRoutes(deps));
  app.route('/', shareRoutes(deps));
  app.route('/', documentRoutes(deps));
  app.route('/', dealRoomRoutes(deps));
  app.route('/', claudeMcpRoutes(deps));
  app.route('/', gtmV2ProxyRoutes(deps));
  app.route('/', linkedinBridgePublicRoutes(deps));
  app.route('/', platformRoutes(deps));
  app.route('/', publicBookingRoutes(deps));
  app.route('/', publicSignRoutes(deps));
  app.route('/', publicStudioLandingRoutes(deps));
  app.route('/', publicDocumentRoutes(deps));
  app.route('/', publicDealRoomRoutes(deps));
  app.route('/', publicGtmRoutes(deps));
  app.route('/', notificationRoutes(deps));
  app.route('/', playbackRoutes(deps));
  app.route('/', publicShareRoutes(deps));
  app.route('/', landingOpenRoutes(deps));
  app.route('/', landingFactoryRoutes(deps));
  app.route('/', landingPageRoutes(deps));
  app.route('/', internalStorageRoutes(deps));
  if (deps.config.environment === 'development' || deps.config.environment === 'e2e') {
    app.route('/', devRoutes(deps));
  }

  app.notFound(async (c) => {
    const isStaticRequest =
      !isApiPath(c.req.path) &&
      !isInternalPath(c.req.path) &&
      !isBridgePath(c.req.path) &&
      (c.req.method === 'GET' || c.req.method === 'HEAD');
    if (!(options.assets && isStaticRequest)) return jsonNotFound(c);
    const asset = await options.assets(c.req.raw);
    // The asset host answers a missing hashed file with the page, so the browser tries to run HTML as a script.
    if (isAssetPath(c.req.path) && isPageFallback(asset)) {
      return c.text('Not found', 404, { 'Cache-Control': 'no-store' });
    }
    return asset;
  });

  return app;
}
