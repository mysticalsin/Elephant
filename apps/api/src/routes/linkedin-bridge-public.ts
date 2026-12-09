import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppDeps } from '../deps.js';
import { isFeatureEnabled } from '../gtm-embedded/governance.js';
import {
  handleBridgeClip,
  handleBridgePoll,
  handleBridgeProfileRead,
  handleBridgeResult,
  verifyBridgeBearerToken,
  type BridgeClipBody,
  type BridgePollBody,
  type BridgeProfileReadBody,
  type BridgeResultBody,
  type VerifiedBridgeTokenContext,
} from '../gtm-embedded/linkedin-bridge.js';
import { ensureSchema, extractD1Client } from '../gtm-embedded/store.js';
import type { AppEnv } from '../types.js';

const DEFAULT_TENANT_ID = 'local';
const CHROME_EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-z0-9_-]{8,64}$/i;

const POLL_MAX_BYTES = 64 * 1024;
const CLIP_MAX_BYTES = 512 * 1024;
const PROFILE_READ_MAX_BYTES = 512 * 1024;
const RESULT_MAX_BYTES = 4 * 1024 * 1024;

const BRIDGE_RATE_WINDOW_MS = 60_000;
const BRIDGE_TOKEN_LIMIT_PER_MINUTE = 60;
const BRIDGE_IP_LIMIT_PER_MINUTE = 120;

function isAllowedBridgeOrigin(
  origin: string,
  requestUrl: string,
  configuredAppOrigin?: string,
): boolean {
  if (CHROME_EXTENSION_ORIGIN_RE.test(origin)) return true;
  try {
    if (origin === new URL(requestUrl).origin) return true;
  } catch {
    // ignore malformed request URL
  }
  if (configuredAppOrigin) {
    try {
      if (origin === new URL(configuredAppOrigin).origin) return true;
    } catch {
      // ignore malformed appOrigin
    }
  }
  return false;
}

function applyBridgeCorsHeaders(c: Context<AppEnv>, origin: string): void {
  c.header('Access-Control-Allow-Origin', origin);
  c.header('Vary', 'Origin');
  c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
  c.header(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Elephant-Extension-Version',
  );
  c.header('Access-Control-Expose-Headers', 'Retry-After');
  c.header('Access-Control-Max-Age', '600');
}

function resolveBridgeClientIp(c: Context<AppEnv>): string {
  const fromVar = c.var.ipPrefix;
  if (fromVar && fromVar !== 'unknown') return fromVar;
  const cfIp = c.req.header('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const forwarded = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  return 'unknown';
}

function rateLimitExceededResponse(
  c: Context<AppEnv>,
  retryAfterMs: number,
  message: string,
): Response {
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  c.header('Retry-After', String(retryAfterSeconds));
  return c.json(
    {
      ok: false,
      code: 'rate_limited',
      error: message,
      retry_after_seconds: retryAfterSeconds,
    },
    429,
  );
}

function limitBytes(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: (c) =>
      c.json(
        { ok: false, code: 'payload_too_large', error: 'Bridge payload exceeds size limit.' },
        413,
      ),
  });
}

async function readBridgeJson<T>(c: Context<AppEnv>): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const raw = await c.req.text();
  if (!raw.trim()) {
    return { ok: true, data: {} as T };
  }
  try {
    return { ok: true, data: JSON.parse(raw) as T };
  } catch {
    return {
      ok: false,
      response: c.json(
        { ok: false, code: 'invalid_json', error: 'Bridge request body must be valid JSON.' },
        400,
      ),
    };
  }
}

async function authenticateExtension(
  c: Context<AppEnv>,
  deps: AppDeps,
): Promise<
  | { ok: true; d1: D1Database; tenantId: string; tokenCtx: VerifiedBridgeTokenContext; nowMs: number }
  | { ok: false; response: Response }
> {
  if (deps.rateLimiter) {
    const clientIp = resolveBridgeClientIp(c);
    const ipHit = await deps.rateLimiter.hit(
      `bridge:linkedin:ip:${clientIp}`,
      BRIDGE_IP_LIMIT_PER_MINUTE,
      BRIDGE_RATE_WINDOW_MS,
    );
    if (!ipHit.allowed) {
      return {
        ok: false,
        response: rateLimitExceededResponse(
          c,
          ipHit.retryAfterMs,
          'Too many LinkedIn bridge requests from this IP. Please retry shortly.',
        ),
      };
    }
  }

  const d1 = extractD1Client(deps.db);
  await ensureSchema(d1);
  const tenantId = deps.gtmV2Proxy?.tenantId?.trim() || DEFAULT_TENANT_ID;
  const nowMs = deps.clock.now();
  const authHeader = c.req.header('Authorization');
  const extensionVersion = c.req.header('X-Elephant-Extension-Version') ?? null;
  const browserAgent = c.req.header('User-Agent') ?? null;

  const tokenCtx = await verifyBridgeBearerToken(d1, tenantId, authHeader, {
    extensionVersion,
    browserAgent,
    nowMs,
  });
  if (!tokenCtx) {
    return {
      ok: false,
      response: c.json(
        {
          ok: false,
          code: 'unauthorized',
          error: 'Valid Elephant Connect Token (Authorization: Bearer elbr_...) is required.',
        },
        401,
      ),
    };
  }

  const bridgeEnabled = await isFeatureEnabled(d1, tenantId, 'linkedin_bridge');
  if (!bridgeEnabled) {
    return {
      ok: false,
      response: c.json(
        {
          ok: false,
          code: 'feature_disabled',
          error: 'LinkedIn bridge is temporarily paused by workspace administrator.',
        },
        503,
      ),
    };
  }

  if (deps.rateLimiter) {
    const tokenHit = await deps.rateLimiter.hit(
      `bridge:linkedin:tok:${tokenCtx.tokenId}`,
      BRIDGE_TOKEN_LIMIT_PER_MINUTE,
      BRIDGE_RATE_WINDOW_MS,
    );
    if (!tokenHit.allowed) {
      return {
        ok: false,
        response: rateLimitExceededResponse(
          c,
          tokenHit.retryAfterMs,
          'Too many LinkedIn bridge requests for this Connect Token. Please retry shortly.',
        ),
      };
    }
  }

  return { ok: true, d1, tenantId, tokenCtx, nowMs };
}

/**
 * Public Chrome MV3 extension bridge routes mounted OUTSIDE `/api/*` at `/bridge/linkedin/*`.
 *
 * - Bypasses `/api/*` cookie CSRF cleanly while enforcing strict `chrome-extension://*` (or same-origin)
 *   CORS headers and rejecting any other Origin with HTTP 403.
 * - Enforces SHA-256 constant-time verification of long-lived `Authorization: Bearer elbr_...` tokens,
 *   the runtime `linkedin_bridge` kill-switch (HTTP 503), and per-IP / per-token rate limits (HTTP 429)
 *   on every endpoint before touching workspace state.
 */
export function linkedinBridgePublicRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('/bridge/linkedin/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const origin = c.req.header('Origin');
    if (origin) {
      if (!isAllowedBridgeOrigin(origin, c.req.url, deps.config.appOrigin)) {
        return c.json(
          {
            ok: false,
            code: 'cors_origin_forbidden',
            error: 'Origin is not permitted on the Elephant LinkedIn bridge.',
          },
          403,
        );
      }
      applyBridgeCorsHeaders(c, origin);
    }
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }
    await next();
  });

  app.post('/bridge/linkedin/poll', limitBytes(POLL_MAX_BYTES), async (c) => {
    const auth = await authenticateExtension(c, deps);
    if (!auth.ok) return auth.response;

    const parsed = await readBridgeJson<BridgePollBody>(c);
    if (!parsed.ok) return parsed.response;

    const result = await handleBridgePoll(
      auth.d1,
      auth.tenantId,
      auth.tokenCtx,
      parsed.data,
      auth.nowMs,
    );
    return c.json(result, 200);
  });

  app.post('/bridge/linkedin/result', limitBytes(RESULT_MAX_BYTES), async (c) => {
    const auth = await authenticateExtension(c, deps);
    if (!auth.ok) return auth.response;

    const parsed = await readBridgeJson<BridgeResultBody>(c);
    if (!parsed.ok) return parsed.response;

    if (!parsed.data || typeof parsed.data.op !== 'string' || !parsed.data.op.trim()) {
      return c.json(
        { ok: false, code: 'validation_error', error: 'Bridge result requires an op field.' },
        400,
      );
    }

    const result = await handleBridgeResult(
      auth.d1,
      auth.tenantId,
      auth.tokenCtx,
      parsed.data,
      auth.nowMs,
    );
    return c.json(result, 200);
  });

  app.post('/bridge/linkedin/profile-read', limitBytes(PROFILE_READ_MAX_BYTES), async (c) => {
    const auth = await authenticateExtension(c, deps);
    if (!auth.ok) return auth.response;

    const parsed = await readBridgeJson<BridgeProfileReadBody>(c);
    if (!parsed.ok) return parsed.response;

    const result = await handleBridgeProfileRead(
      auth.d1,
      auth.tenantId,
      auth.tokenCtx,
      parsed.data,
      auth.nowMs,
    );
    return c.json(result, 200);
  });

  app.post('/bridge/linkedin/clip', limitBytes(CLIP_MAX_BYTES), async (c) => {
    const auth = await authenticateExtension(c, deps);
    if (!auth.ok) return auth.response;

    const parsed = await readBridgeJson<BridgeClipBody>(c);
    if (!parsed.ok) return parsed.response;

    const result = await handleBridgeClip(
      auth.d1,
      auth.tenantId,
      auth.tokenCtx,
      parsed.data,
      auth.nowMs,
    );
    return c.json(result, 200);
  });

  return app;
}
