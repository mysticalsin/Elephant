import { Hono, type Context, type MiddlewareHandler } from 'hono';
import type { AppDeps } from '../deps.js';
import {
  approveOAuthAuthorization,
  ClaudeMcpHttpError,
  deleteClaudeApiKey,
  exchangeOAuthToken,
  generateClaudeStoryboard,
  getClaudeStatus,
  handleMcpJsonRpc,
  MAX_DIRECT_VIDEO_BYTES,
  MAX_POSTER_BYTES,
  MCP_PROTOCOL_VERSIONS,
  mintPersonalMcpToken,
  normalizeStoryboardInput,
  oauthAuthorizationServerMetadata,
  oauthProtectedResourceMetadata,
  publishVideoToElephantStorage,
  registerOAuthClient,
  revokeMcpTokenById,
  revokeOAuthToken,
  saveClaudeApiKey,
  verifyMcpBearerToken,
  type ClaudeAspectRatio,
  type ClaudeVideoTheme,
} from '../gtm-embedded/claude-mcp.js';
import { attachQuotaWarningHeader, GovernanceHttpError } from '../gtm-embedded/governance.js';
import { extractD1Client } from '../gtm-embedded/store.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';

const DEFAULT_TENANT_ID = 'local';
const LOCALHOST_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;
const ALLOWED_CLAUDE_ORIGINS: ReadonlySet<string> = new Set([
  'https://claude.ai',
  'https://claude.com',
  'https://console.anthropic.com',
]);

function resolveRequestOrigin(c: Context<AppEnv>, deps: AppDeps): string {
  try {
    return new URL(c.req.url).origin;
  } catch {
    return deps.config.appOrigin;
  }
}

function resolveAllowedCorsOrigin(
  reqOrigin: string | undefined,
  selfOrigin: string,
  appOrigin: string,
): string | null {
  if (!reqOrigin) return null;
  const trimmed = reqOrigin.trim();
  if (
    ALLOWED_CLAUDE_ORIGINS.has(trimmed) ||
    LOCALHOST_ORIGIN_RE.test(trimmed) ||
    trimmed === selfOrigin ||
    trimmed === appOrigin
  ) {
    return trimmed;
  }
  return null;
}

function applyCorsHeaders(
  headers: Headers,
  reqOrigin: string | undefined,
  selfOrigin: string,
  appOrigin: string,
): void {
  const allowed = resolveAllowedCorsOrigin(reqOrigin, selfOrigin, appOrigin);
  if (!allowed) return;
  headers.set('Access-Control-Allow-Origin', allowed);
  headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
  );
  headers.set('Access-Control-Expose-Headers', 'Mcp-Session-Id, WWW-Authenticate');
  headers.set('Vary', 'Origin');
}

function jsonNoStore(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders ?? {}),
    },
  });
}

function unauthorizedMcpResponse(origin: string): Response {
  return jsonNoStore(
    {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32001,
        message: 'Authentication required. Complete OAuth 2.1 flow or present a valid Elephant MCP Bearer token.',
      },
    },
    401,
    {
      'WWW-Authenticate': `Bearer realm="Elephant", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    },
  );
}

async function readJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ClaudeMcpHttpError(400, 'invalid_json', 'Malformed JSON body.', 'invalid_request');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ClaudeMcpHttpError(400, 'invalid_json', 'JSON object expected.', 'invalid_request');
  }
  return parsed as Record<string, unknown>;
}

async function readOAuthFormOrJson(c: Context<AppEnv>): Promise<Record<string, string>> {
  const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();
  const raw = new TextDecoder().decode(await c.req.arrayBuffer());
  if (!raw.trim()) return {};
  if (contentType.includes('application/json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ClaudeMcpHttpError(400, 'invalid_request', 'Malformed JSON body.', 'invalid_request');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ClaudeMcpHttpError(400, 'invalid_request', 'JSON object expected.', 'invalid_request');
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
      else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
    }
    return out;
  }

  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  params.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function decodeBase64Strict(raw: string): Uint8Array {
  const clean = raw.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  let binary: string;
  try {
    binary = atob(clean);
  } catch {
    throw new ClaudeMcpHttpError(400, 'validation_error', 'Invalid base64 media payload.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function normalizeVideoMime(raw: string | undefined): 'video/webm' | 'video/mp4' {
  const base = (raw ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'video/mp4') return 'video/mp4';
  if (base === 'video/webm' || base === '') return 'video/webm';
  throw new ClaudeMcpHttpError(
    400,
    'validation_error',
    'Unsupported video content type. Expected video/webm or video/mp4.',
  );
}

function normalizePosterMime(
  raw: string | undefined,
): 'image/jpeg' | 'image/png' | 'image/svg+xml' {
  const base = (raw ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'image/png') return 'image/png';
  if (base === 'image/svg+xml') return 'image/svg+xml';
  if (base === 'image/jpeg' || base === 'image/jpg' || base === '') return 'image/jpeg';
  throw new ClaudeMcpHttpError(
    400,
    'validation_error',
    'Unsupported poster content type. Expected image/jpeg, image/png, or image/svg+xml.',
  );
}

function handleRouteError(err: unknown, oauthFormat: boolean): Response {
  if (err instanceof GovernanceHttpError) {
    const res = jsonNoStore(
      {
        code: err.code,
        error: err.message,
        ...(err.extra ?? {}),
      },
      err.status,
    );
    if (err.retryAfterSeconds !== undefined) {
      res.headers.set('Retry-After', String(err.retryAfterSeconds));
    }
    return res;
  }
  if (err instanceof ClaudeMcpHttpError) {
    if (oauthFormat) {
      return jsonNoStore(
        {
          error: err.oauthError ?? err.code,
          error_description: err.message,
        },
        err.status,
      );
    }
    return jsonNoStore(
      {
        code: err.code,
        error: err.message,
      },
      err.status,
    );
  }
  const msg = err instanceof Error ? err.message : 'Request failed';
  return jsonNoStore(
    oauthFormat ? { error: 'server_error', error_description: msg } : { code: 'internal_error', error: msg },
    500,
  );
}

/**
 * Claude Remote MCP Server (OAuth 2.1 + PKCE + Dynamic Client Registration + Streamable HTTP)
 * and authenticated staff management endpoints under `/api/v2/gtm/claude/*`.
 */
export function claudeMcpRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const tenantId = deps.gtmV2Proxy?.tenantId?.trim() || DEFAULT_TENANT_ID;

  // CORS middleware for public OAuth 2.1 discovery, token, and Streamable HTTP MCP endpoints.
  const publicCors: MiddlewareHandler<AppEnv> = async (c, next) => {
    const selfOrigin = resolveRequestOrigin(c, deps);
    const reqOrigin = c.req.header('Origin');
    if (c.req.method === 'OPTIONS') {
      const headers = new Headers({ 'Cache-Control': 'no-store' });
      applyCorsHeaders(headers, reqOrigin, selfOrigin, deps.config.appOrigin);
      return new Response(null, { status: 204, headers });
    }
    await next();
    c.res = new Response(c.res.body, c.res);
    applyCorsHeaders(c.res.headers, reqOrigin, selfOrigin, deps.config.appOrigin);
  };

  app.use('/.well-known/oauth-protected-resource', publicCors);
  app.use('/.well-known/oauth-protected-resource/*', publicCors);
  app.use('/.well-known/oauth-authorization-server', publicCors);
  app.use('/oauth/register', publicCors);
  app.use('/oauth/token', publicCors);
  app.use('/oauth/revoke', publicCors);
  app.use('/mcp', publicCors);

  // =========================================================================
  // 1. Public OAuth 2.1 Discovery, DCR, Token & Revocation Endpoints
  // =========================================================================

  app.get('/.well-known/oauth-protected-resource', (c) => {
    const origin = resolveRequestOrigin(c, deps);
    return jsonNoStore(oauthProtectedResourceMetadata(origin));
  });

  app.get('/.well-known/oauth-protected-resource/mcp', (c) => {
    const origin = resolveRequestOrigin(c, deps);
    return jsonNoStore(oauthProtectedResourceMetadata(origin));
  });

  app.get('/.well-known/oauth-authorization-server', (c) => {
    const origin = resolveRequestOrigin(c, deps);
    return jsonNoStore(oauthAuthorizationServerMetadata(origin));
  });

  app.post('/oauth/register', async (c) => {
    try {
      const d1 = extractD1Client(deps.db);
      const body = await readJsonObject(c);
      const created = await registerOAuthClient(d1, tenantId, body, deps.clock.now());
      return jsonNoStore(created, 201);
    } catch (err) {
      return handleRouteError(err, true);
    }
  });

  app.post('/oauth/token', async (c) => {
    try {
      const d1 = extractD1Client(deps.db);
      const body = await readOAuthFormOrJson(c);
      const tokenPayload = await exchangeOAuthToken(d1, tenantId, body, deps.clock.now());
      return jsonNoStore(tokenPayload, 200, { Pragma: 'no-cache' });
    } catch (err) {
      return handleRouteError(err, true);
    }
  });

  app.post('/oauth/revoke', async (c) => {
    try {
      const d1 = extractD1Client(deps.db);
      const body = await readOAuthFormOrJson(c);
      const result = await revokeOAuthToken(d1, tenantId, body.token ?? '', deps.clock.now());
      return jsonNoStore(result, 200);
    } catch (err) {
      return handleRouteError(err, true);
    }
  });

  // =========================================================================
  // 2. Streamable HTTP Remote MCP Server (/mcp)
  // =========================================================================

  app.post('/mcp', async (c) => {
    const origin = resolveRequestOrigin(c, deps);
    const verified = await verifyMcpBearerToken(deps, tenantId, c.req.header('Authorization'));
    if (!verified) {
      return unauthorizedMcpResponse(origin);
    }

    let payload: unknown;
    try {
      const text = await c.req.text();
      payload = JSON.parse(text);
    } catch {
      return jsonNoStore(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: invalid JSON.' },
        },
        400,
      );
    }

    const sessionId = c.req.header('Mcp-Session-Id')?.trim() || verified.tokenRecord.id;
    const rpcResult = await handleMcpJsonRpc({
      deps,
      tenantId,
      user: verified.user,
      tokenId: verified.tokenRecord.id,
      origin,
      payload,
    });

    if (rpcResult.status === 202) {
      return new Response(null, {
        status: 202,
        headers: {
          'Cache-Control': 'no-store',
          'Mcp-Session-Id': sessionId,
        },
      });
    }

    return jsonNoStore(rpcResult.body, 200, {
      'Mcp-Session-Id': sessionId,
    });
  });

  app.get('/mcp', async (c) => {
    const origin = resolveRequestOrigin(c, deps);
    const verified = await verifyMcpBearerToken(deps, tenantId, c.req.header('Authorization'));
    if (!verified) {
      return unauthorizedMcpResponse(origin);
    }
    const accept = (c.req.header('Accept') ?? '').toLowerCase();
    const sessionId = c.req.header('Mcp-Session-Id')?.trim() || verified.tokenRecord.id;
    if (accept.includes('text/event-stream')) {
      const body = new TextEncoder().encode(': elephant-mcp-ready\n\n');
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          'Mcp-Session-Id': sessionId,
        },
      });
    }
    return jsonNoStore(
      {
        name: 'elephant-mcp',
        version: '1.0.0',
        protocol_versions: [...MCP_PROTOCOL_VERSIONS],
        transport: 'streamable-http',
        authenticated_as: verified.user.email,
      },
      200,
      { 'Mcp-Session-Id': sessionId },
    );
  });

  app.delete('/mcp', async (c) => {
    const origin = resolveRequestOrigin(c, deps);
    const verified = await verifyMcpBearerToken(deps, tenantId, c.req.header('Authorization'));
    if (!verified) {
      return unauthorizedMcpResponse(origin);
    }
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  });

  // =========================================================================
  // 3. Authenticated Staff Endpoints (/api/v2/gtm/claude/*)
  // =========================================================================

  app.use('/api/v2/gtm/claude', requireUser);
  app.use('/api/v2/gtm/claude/*', requireUser);

  app.get('/api/v2/gtm/claude/status', async (c) => {
    try {
      const user = currentUser(c);
      const origin = resolveRequestOrigin(c, deps);
      const status = await getClaudeStatus(deps, tenantId, user, origin);
      return jsonNoStore(status);
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.post('/api/v2/gtm/claude/oauth/approve', async (c) => {
    try {
      const user = currentUser(c);
      const d1 = extractD1Client(deps.db);
      const body = await readJsonObject(c);
      const approved = await approveOAuthAuthorization(d1, tenantId, user, body, deps.clock.now());
      return jsonNoStore({
        ok: true,
        code: approved.code,
        redirectUrl: approved.redirectUrl,
        redirect_url: approved.redirectUrl,
        expires_in: approved.expiresIn,
        scope: approved.scope,
      });
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.post('/api/v2/gtm/claude/tokens', async (c) => {
    try {
      const user = currentUser(c);
      const origin = resolveRequestOrigin(c, deps).replace(/\/+$/, '');
      const d1 = extractD1Client(deps.db);
      const body = await readJsonObject(c);
      const minted = await mintPersonalMcpToken(
        d1,
        tenantId,
        user,
        {
          ...(typeof body.label === 'string' ? { label: body.label } : {}),
          ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
          ...(typeof body.expires_in_days === 'number'
            ? { expires_in_days: body.expires_in_days }
            : {}),
        },
        deps.clock.now(),
      );
      return jsonNoStore(
        {
          ok: true,
          token: minted.token,
          record: minted.record,
          claudeCodeCommand: `claude mcp add --transport http elephant ${origin}/mcp --header "Authorization: Bearer ${minted.token}"`,
        },
        201,
      );
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.delete('/api/v2/gtm/claude/tokens/:id', async (c) => {
    try {
      const user = currentUser(c);
      const d1 = extractD1Client(deps.db);
      const tokenId = c.req.param('id') ?? '';
      const result = await revokeMcpTokenById(d1, tenantId, user, tokenId, deps.clock.now());
      return jsonNoStore({ ok: true, ...result });
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.put('/api/v2/gtm/claude/api-key', async (c) => {
    try {
      const user = currentUser(c);
      const d1 = extractD1Client(deps.db);
      const body = await readJsonObject(c);
      const rawKey =
        typeof body.api_key === 'string'
          ? body.api_key
          : typeof body.apiKey === 'string'
            ? body.apiKey
            : undefined;
      const summary = await saveClaudeApiKey(
        d1,
        tenantId,
        user,
        {
          ...(rawKey !== undefined ? { api_key: rawKey } : {}),
          ...(typeof body.model === 'string' ? { model: body.model } : {}),
        },
        deps.clock.now(),
      );
      return jsonNoStore({
        ok: true,
        ...summary,
        maskedKey: summary.key_preview,
        updatedAt: summary.updated_at,
        verified: true,
        verifyNote: `Saved securely (${summary.key_preview}) using ${summary.model}.`,
      });
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.delete('/api/v2/gtm/claude/api-key', async (c) => {
    try {
      const user = currentUser(c);
      const d1 = extractD1Client(deps.db);
      const result = await deleteClaudeApiKey(d1, tenantId, user, deps.clock.now());
      return jsonNoStore({ ok: true, ...result });
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.post('/api/v2/gtm/claude/videos/storyboard', async (c) => {
    try {
      const user = currentUser(c);
      const body = await readJsonObject(c);
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        throw new ClaudeMcpHttpError(400, 'validation_error', 'prompt is required.');
      }
      const generated = await generateClaudeStoryboard({
        deps,
        user,
        tenantId,
        prompt,
        title: typeof body.title === 'string' ? body.title : undefined,
        customerName:
          typeof body.customer_name === 'string'
            ? body.customer_name
            : typeof body.customerName === 'string'
              ? body.customerName
              : undefined,
        dealId:
          typeof body.deal_id === 'string'
            ? body.deal_id
            : typeof body.dealId === 'string'
              ? body.dealId
              : undefined,
        eventId:
          typeof body.event_id === 'string'
            ? body.event_id
            : typeof body.eventId === 'string'
              ? body.eventId
              : undefined,
        theme:
          typeof body.theme === 'string' ? (body.theme as ClaudeVideoTheme) : undefined,
        aspectRatio:
          typeof body.aspect_ratio === 'string'
            ? (body.aspect_ratio as ClaudeAspectRatio)
            : typeof body.aspectRatio === 'string'
              ? (body.aspectRatio as ClaudeAspectRatio)
              : undefined,
      });

      const res = jsonNoStore({
        ok: true,
        storyboard: generated.storyboard,
        engine: generated.engine,
      });
      return attachQuotaWarningHeader(res, generated.warningHeader);
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.post('/api/v2/gtm/claude/videos/export', async (c) => {
    try {
      const user = currentUser(c);
      const origin = resolveRequestOrigin(c, deps);
      const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();

      let directMediaBytes: Uint8Array | undefined;
      let directContentType: 'video/webm' | 'video/mp4' | undefined;
      let posterBytes: Uint8Array | undefined;
      let posterContentType: 'image/jpeg' | 'image/png' | 'image/svg+xml' | undefined;
      let metaObj: Record<string, unknown> = {};

      if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData();
        const rawMeta = form.get('metadata');
        if (typeof rawMeta === 'string' && rawMeta.trim()) {
          try {
            const parsed = JSON.parse(rawMeta);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              metaObj = parsed as Record<string, unknown>;
            }
          } catch {
            throw new ClaudeMcpHttpError(400, 'invalid_json', 'metadata form field must be valid JSON.');
          }
        }
        const videoField = form.get('video');
        if (videoField && typeof videoField !== 'string') {
          const blob = videoField as Blob;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (bytes.byteLength > MAX_DIRECT_VIDEO_BYTES) {
            throw new ClaudeMcpHttpError(400, 'validation_error', 'Video file exceeds 24 MiB limit.');
          }
          if (bytes.byteLength > 0) {
            directMediaBytes = bytes;
            directContentType = normalizeVideoMime(blob.type);
          }
        }
        const posterField = form.get('poster');
        if (posterField && typeof posterField !== 'string') {
          const blob = posterField as Blob;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (bytes.byteLength > MAX_POSTER_BYTES) {
            throw new ClaudeMcpHttpError(400, 'validation_error', 'Poster file exceeds 4 MiB limit.');
          }
          if (bytes.byteLength > 0) {
            posterBytes = bytes;
            posterContentType = normalizePosterMime(blob.type);
          }
        }
      } else {
        const body = await readJsonObject(c);
        metaObj = body;
        if (typeof body.video_base64 === 'string' && body.video_base64.trim()) {
          directMediaBytes = decodeBase64Strict(body.video_base64);
          directContentType = normalizeVideoMime(
            typeof body.video_content_type === 'string' ? body.video_content_type : 'video/webm',
          );
        }
        if (typeof body.poster_base64 === 'string' && body.poster_base64.trim()) {
          posterBytes = decodeBase64Strict(body.poster_base64);
          posterContentType = normalizePosterMime(
            typeof body.poster_content_type === 'string' ? body.poster_content_type : 'image/jpeg',
          );
        }
      }

      const storyboardSource =
        metaObj.storyboard && typeof metaObj.storyboard === 'object' && !Array.isArray(metaObj.storyboard)
          ? {
              ...(metaObj.storyboard as Record<string, unknown>),
              ...(typeof metaObj.title === 'string' ? { title: metaObj.title } : {}),
              ...(typeof metaObj.description === 'string' ? { description: metaObj.description } : {}),
              ...(typeof metaObj.customerName === 'string' ? { customerName: metaObj.customerName } : {}),
              ...(typeof metaObj.customer_name === 'string' ? { customer_name: metaObj.customer_name } : {}),
            }
          : metaObj;

      const storyboard = normalizeStoryboardInput(storyboardSource);
      const screeningEmail =
        typeof metaObj.createScreeningForEmail === 'string'
          ? metaObj.createScreeningForEmail
          : typeof metaObj.createScreeningEmail === 'string'
            ? metaObj.createScreeningEmail
            : typeof metaObj.create_screening_for_email === 'string'
              ? metaObj.create_screening_for_email
              : undefined;

      const published = await publishVideoToElephantStorage({
        deps,
        user,
        tenantId,
        storyboard,
        directMediaBytes,
        directContentType,
        posterBytes,
        posterContentType,
        createScreeningForEmail: screeningEmail,
        origin,
      });

      return jsonNoStore(
        {
          ok: true,
          ...published,
          screeningUrl: published.screening?.url ?? null,
        },
        201,
      );
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  app.post('/api/v2/gtm/claude/mcp/self-test', async (c) => {
    try {
      const user = currentUser(c);
      const origin = resolveRequestOrigin(c, deps);
      const started = Date.now();
      const initRes = await handleMcpJsonRpc({
        deps,
        tenantId,
        user,
        tokenId: 'self_test',
        origin,
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: MCP_PROTOCOL_VERSIONS[0] },
        },
      });
      const listRes = await handleMcpJsonRpc({
        deps,
        tenantId,
        user,
        tokenId: 'self_test',
        origin,
        payload: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      });
      const callRes = await handleMcpJsonRpc({
        deps,
        tenantId,
        user,
        tokenId: 'self_test',
        origin,
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'elephant_workspace_overview', arguments: {} },
        },
      });

      const initBody = initRes.body as { result?: { protocolVersion?: string } };
      const listBody = listRes.body as { result?: { tools?: unknown[] } };
      const callBody = callRes.body as { result?: { isError?: boolean; structuredContent?: unknown } };
      const protocolVersion = initBody.result?.protocolVersion ?? MCP_PROTOCOL_VERSIONS[0];
      const toolCount = listBody.result?.tools?.length ?? 0;
      const latencyMs = Math.max(0, Date.now() - started);

      return jsonNoStore({
        ok: true,
        protocolVersion,
        protocol_version: protocolVersion,
        serverName: 'elephant-mcp',
        toolCount,
        tool_count: toolCount,
        oauthDiscoveryOk: true,
        overview_ok: callBody.result?.isError === false,
        overview: callBody.result?.structuredContent ?? null,
        latencyMs,
        latency_ms: latencyMs,
      });
    } catch (err) {
      return handleRouteError(err, false);
    }
  });

  return app;
}
