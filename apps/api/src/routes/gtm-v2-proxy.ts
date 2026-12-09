import {
  AppError,
  canActForSection,
  hmacSha256Hex,
  sha256HexBytes,
  type Section,
} from '@vision/core';
import { Hono, type Context } from 'hono';
import type { AppDeps } from '../deps.js';
import { handleEmbeddedGtmV2 } from '../gtm-embedded/router.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';

export const EDGE_CTX_VERSION = 'v1' as const;
export const DEFAULT_EDGE_HMAC_KID = 'edge-v1' as const;
export const DEFAULT_GTM_TENANT_ID = 'local' as const;

const GTM_V2_PREFIX = '/api/v2/gtm';
const GTM_CORE_PREFIX = '/v1/gtm';

/**
 * Maps each first path segment under `/api/v2/gtm/<segment>/*` to the Vision RBAC section
 * required to reach Rust `gtm-core`. Admin (`platform.admin`) may act for any mapped section.
 */
const GTM_V2_SEGMENT_SECTIONS: ReadonlyMap<string, Section> = new Map<string, Section>([
  ['crm', 'gtm.crm'],
  ['connections', 'gtm.connections'],
  ['scheduling', 'gtm.connections'],
  ['skills', 'gtm.skills'],
  ['rain', 'gtm.skills'],
  ['prospecting', 'gtm.outreach'],
  ['campaigns', 'gtm.outreach'],
  ['outreach', 'gtm.outreach'],
  ['outbox', 'gtm.outreach'],
  ['mailboxes', 'gtm.outreach'],
  ['linkedin', 'gtm.outreach'],
  ['inbox', 'gtm.inbox'],
  ['agent', 'gtm.agent'],
  ['council', 'gtm.agent'],
  ['memory', 'gtm.agent'],
  ['security', 'gtm.agent'],
  ['workspace', 'gtm.agent'],
  ['voice', 'gtm.outreach'],
  ['macro', 'gtm.crm'],
  ['sign', 'shares'],
  ['ai', 'gtm.agent'],
  ['claude', 'gtm.agent'],
  ['landings', 'gtm.outreach'],
  ['events', 'gtm.outreach'],
  ['web-intel', 'gtm.outreach'],
  ['analytics', 'gtm.analytics'],
  ['telemetry', 'gtm.analytics'],
  ['workflows', 'gtm.agent'],
  ['audit', 'gtm.analytics'],
  ['ops', 'gtm.analytics'],
]);

/** Safe client headers forwarded on authenticated `/api/v2/gtm/*` requests (never cookies or X-Elephant-*). */
const AUTH_FORWARD_HEADERS = [
  'content-type',
  'accept',
  'accept-language',
  'idempotency-key',
] as const;

/** Provider authentication and payload headers forwarded on non-cookie machine endpoints. */
const MACHINE_FORWARD_HEADERS = [
  'x-cal-signature-256',
  'x-cal-delivery-id',
  'x-slack-signature',
  'x-slack-request-timestamp',
  'authorization',
  'content-type',
  'accept',
  'user-agent',
  'x-webhook-signature',
  'x-elephant-webhook-signature',
  'svix-id',
  'svix-timestamp',
  'svix-signature',
] as const;

/** Hop-by-hop and sensitive response headers stripped before returning upstream responses to clients. */
const STRIPPED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'set-cookie',
]);

const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

/** Authenticated edge context signed and forwarded to Rust `gtm-core` (`gtm_crypto::EdgeContext`). */
export interface EdgeContextInput {
  method: string;
  path: string;
  query: string;
  ctxVersion: string;
  kid: string;
  tenantId: string;
  userId: string;
  role: string;
  sectionsCsv: string;
  principalType: string;
  requestId: string;
  timestamp: number;
  bodySha256: string;
}

export interface SignedEdgeContext {
  canonical: string;
  signature: string;
  headers: Record<string, string>;
}

function hasForbiddenControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x0a || code === 0x0d || code === 0x00) return true;
  }
  return false;
}

function assertRequiredField(value: string, name: string): void {
  if (value.length === 0 || hasForbiddenControlChars(value)) {
    throw new Error(`Invalid canonical edge field: ${name}`);
  }
}

function assertOptionalField(value: string, name: string): void {
  if (hasForbiddenControlChars(value)) {
    throw new Error(`Invalid canonical edge field: ${name}`);
  }
}

/**
 * Produces the exact 13-line newline-delimited canonical string verified by
 * `services/gtm/crates/gtm-crypto/src/edge_hmac.rs` (NO trailing newline):
 *
 * `method\npath\nquery\nctx_version\nkid\ntenant_id\nuser_id\nrole\nsections_csv\nprincipal_type\nrequest_id\ntimestamp\nbody_sha256`
 */
export function buildCanonicalEdgeString(ctx: EdgeContextInput): string {
  assertRequiredField(ctx.method, 'method');
  assertRequiredField(ctx.path, 'path');
  assertOptionalField(ctx.query, 'query');
  assertRequiredField(ctx.ctxVersion, 'ctx_version');
  assertRequiredField(ctx.kid, 'kid');
  assertRequiredField(ctx.tenantId, 'tenant_id');
  assertOptionalField(ctx.userId, 'user_id');
  assertOptionalField(ctx.role, 'role');
  assertOptionalField(ctx.sectionsCsv, 'sections_csv');
  assertRequiredField(ctx.principalType, 'principal_type');
  assertRequiredField(ctx.requestId, 'request_id');
  if (!Number.isInteger(ctx.timestamp)) {
    throw new Error('Invalid canonical edge field: timestamp');
  }
  assertRequiredField(ctx.bodySha256, 'body_sha256');

  return [
    ctx.method,
    ctx.path,
    ctx.query,
    ctx.ctxVersion,
    ctx.kid,
    ctx.tenantId,
    ctx.userId,
    ctx.role,
    ctx.sectionsCsv,
    ctx.principalType,
    ctx.requestId,
    String(ctx.timestamp),
    ctx.bodySha256,
  ].join('\n');
}

/**
 * Signs an Edge-to-Rust authenticated context using Web Crypto HMAC-SHA256, returning the exact
 * 13-line canonical payload, lowercase hex signature, and all 11 `X-Elephant-*` headers.
 */
export async function signEdgeContext(
  ctx: EdgeContextInput,
  secret: string,
): Promise<SignedEdgeContext> {
  if (secret.length === 0) {
    throw new Error('Edge HMAC secret must not be empty');
  }
  const canonical = buildCanonicalEdgeString(ctx);
  const signature = await hmacSha256Hex(secret, canonical);
  const headers: Record<string, string> = {
    'X-Elephant-Ctx-Version': ctx.ctxVersion,
    'X-Elephant-Kid': ctx.kid,
    'X-Elephant-Tenant-Id': ctx.tenantId,
    'X-Elephant-User-Id': ctx.userId,
    'X-Elephant-Role': ctx.role,
    'X-Elephant-Sections': ctx.sectionsCsv,
    'X-Elephant-Principal-Type': ctx.principalType,
    'X-Elephant-Request-Id': ctx.requestId,
    'X-Elephant-Timestamp': String(ctx.timestamp),
    'X-Elephant-Body-Sha256': ctx.bodySha256,
    'X-Elephant-Signature': signature,
  };
  return { canonical, signature, headers };
}

/** Resolves the required GTM RBAC section for a subpath under `/api/v2/gtm` (e.g. `/crm/companies`). */
export function requiredGtmV2Section(subpath: string): Section | null {
  if (!subpath.startsWith('/')) return null;
  const firstSegment = subpath.slice(1).split('/')[0] ?? '';
  if (firstSegment.length === 0) return null;
  return GTM_V2_SEGMENT_SECTIONS.get(firstSegment) ?? null;
}

/** Rejects dot-segments, backslashes, control chars, and encoded slashes/dots so RBAC prefixes cannot be bypassed. */
function isSafeProxyPathname(pathname: string): boolean {
  if (pathname.length === 0 || !pathname.startsWith('/')) return false;
  let current = pathname;
  for (let pass = 0; pass < 4; pass += 1) {
    if (current.includes('\\') || current.includes('//') || hasForbiddenControlChars(current)) {
      return false;
    }
    if (/%(?:2e|2f|5c|00|0a|0d)/i.test(current)) return false;
    for (const segment of current.split('/')) {
      if (segment === '.' || segment === '..') return false;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return false;
    }
    if (decoded === current) return true;
    current = decoded;
  }
  return false;
}

function parseCoreUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    if (parsed.search !== '' || parsed.hash !== '') return null;
    return trimmed.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function copyAllowlistedHeaders(
  source: Headers,
  target: Headers,
  allowlist: readonly string[],
): void {
  for (const name of allowlist) {
    const value = source.get(name);
    if (value !== null) target.set(name, value);
  }
}

function buildUpstreamResponse(upstream: Response, forceNoStore = false): Response {
  const headers = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower) || lower.startsWith('x-elephant-')) return;
    headers.append(key, value);
  });
  if (forceNoStore) {
    const cacheControl = (headers.get('Cache-Control') ?? '').toLowerCase();
    if (!cacheControl.includes('no-store') && !cacheControl.includes('private')) {
      headers.set('Cache-Control', 'no-store');
    }
  }
  const body = NULL_BODY_STATUSES.has(upstream.status) ? null : upstream.body;
  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

async function readBodyBytes(c: Context<AppEnv>, method: string): Promise<Uint8Array> {
  if (method === 'GET' || method === 'HEAD') return new Uint8Array(0);
  return new Uint8Array(await c.req.arrayBuffer());
}

/**
 * Thin Cloudflare Worker Edge-to-Rust HMAC proxy for Elephant GTM v2:
 *
 * 1. Authenticated Edge Proxy (`/api/v2/gtm/*`):
 *    - Enforces Vision session authentication (`requireUser`) and Vision's `/api/*` CSRF gate.
 *    - Enforces per-prefix GTM section RBAC (`canActForSection`).
 *    - Fails closed with HTTP 503 `{ error: "gtm_core_unconfigured" }` when `GTM_CORE_URL` or
 *      `GTM_EDGE_HMAC_SECRET` is missing.
 *    - Signs all 11 `X-Elephant-*` headers matching `gtm_crypto::EdgeHmacSigner` and proxies to
 *      `${GTM_CORE_URL}/v1/gtm/...`.
 *
 * 2. Non-Cookie Machine Endpoints (`/webhooks/cal`, `/webhooks/slack`, `/webhooks/email-delivery`,
 *    `/u/:token`, `/mcp/v1`):
 *    - Mounted outside `/api/*` so Vision's cookie CSRF protection remains untouched.
 *    - Forwards raw body bytes and provider auth headers directly to `${GTM_CORE_URL}<same path>`.
 */
export function gtmV2ProxyRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const upstreamFetch = (): typeof fetch => deps.gtmV2Proxy?.fetcher ?? globalThis.fetch;

  app.use('/api/v2/gtm', requireUser);
  app.use('/api/v2/gtm/*', requireUser);

  const handleAuthenticatedProxy = async (c: Context<AppEnv>): Promise<Response> => {
    const user = currentUser(c);
    const url = new URL(c.req.url);
    const pathname = url.pathname;
    if (!isSafeProxyPathname(pathname) || !isSafeProxyPathname(c.req.path)) {
      throw new AppError('validation', 'Invalid request path');
    }

    const subpath = pathname.startsWith(`${GTM_V2_PREFIX}/`)
      ? pathname.slice(GTM_V2_PREFIX.length)
      : '';
    const requiredSection = requiredGtmV2Section(subpath);
    if (!requiredSection) {
      throw new AppError('not_found', 'Not found');
    }

    const proxyConfig = deps.gtmV2Proxy;
    const coreUrl = parseCoreUrl(proxyConfig?.coreUrl);
    const hmacSecret = proxyConfig?.hmacSecret?.trim() ?? '';
    const isEmbedded = (!coreUrl || hmacSecret.length === 0) && proxyConfig?.embedded === true;

    const method = c.req.method.toUpperCase();
    const isSelfOpsGet =
      method === 'GET' &&
      (subpath === '/ops/my-quota' || subpath === '/ops/health' || subpath === '/ops/flags');
    const isEmbeddedOpsRoute =
      isEmbedded && (subpath === '/ops' || subpath.startsWith('/ops/'));

    if (!isSelfOpsGet && !isEmbeddedOpsRoute && !canActForSection(user.sections, requiredSection)) {
      throw new AppError('forbidden', 'Forbidden');
    }

    if (!coreUrl || hmacSecret.length === 0) {
      if (proxyConfig?.embedded === true) {
        return handleEmbeddedGtmV2(c, deps, user, subpath);
      }
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }
    const upstreamPath = `${GTM_CORE_PREFIX}${subpath}`;
    const query = url.search.startsWith('?') ? url.search.slice(1) : url.search;
    const bodyBytes = await readBodyBytes(c, method);
    const bodySha256 = await sha256HexBytes(bodyBytes);

    const kid = proxyConfig?.hmacKid?.trim() || DEFAULT_EDGE_HMAC_KID;
    const tenantId = proxyConfig?.tenantId?.trim() || DEFAULT_GTM_TENANT_ID;
    const timestamp = Math.floor(deps.clock.now() / 1000);
    const requestId = crypto.randomUUID();

    const signed = await signEdgeContext(
      {
        method,
        path: upstreamPath,
        query,
        ctxVersion: EDGE_CTX_VERSION,
        kid,
        tenantId,
        userId: user.id,
        role: user.role,
        sectionsCsv: user.sections.join(','),
        principalType: 'user',
        requestId,
        timestamp,
        bodySha256,
      },
      hmacSecret,
    );

    const outboundHeaders = new Headers();
    copyAllowlistedHeaders(c.req.raw.headers, outboundHeaders, AUTH_FORWARD_HEADERS);
    for (const [name, value] of Object.entries(signed.headers)) {
      outboundHeaders.set(name, value);
    }

    const targetUrl = `${coreUrl}${upstreamPath}${query.length > 0 ? `?${query}` : ''}`;
    try {
      const init: RequestInit = {
        method,
        headers: outboundHeaders,
        redirect: 'manual',
      };
      if (method !== 'GET' && method !== 'HEAD' && bodyBytes.byteLength > 0) {
        init.body = new Uint8Array(bodyBytes).buffer;
      }
      const upstream = await upstreamFetch()(targetUrl, init);
      return buildUpstreamResponse(upstream);
    } catch {
      return c.json({ error: 'gtm_core_unavailable' }, 502);
    }
  };

  app.all('/api/v2/gtm', handleAuthenticatedProxy);
  app.all('/api/v2/gtm/*', handleAuthenticatedProxy);

  const handleMachineProxy = async (
    c: Context<AppEnv>,
    opts: { forceNoStore?: boolean } = {},
  ): Promise<Response> => {
    const url = new URL(c.req.url);
    const pathname = url.pathname;
    if (!isSafeProxyPathname(pathname) || !isSafeProxyPathname(c.req.path)) {
      throw new AppError('validation', 'Invalid request path');
    }

    const coreUrl = parseCoreUrl(deps.gtmV2Proxy?.coreUrl);
    if (!coreUrl) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const method = c.req.method.toUpperCase();
    const query = url.search.startsWith('?') ? url.search.slice(1) : url.search;
    const bodyBytes = await readBodyBytes(c, method);

    const outboundHeaders = new Headers();
    copyAllowlistedHeaders(c.req.raw.headers, outboundHeaders, MACHINE_FORWARD_HEADERS);

    const targetUrl = `${coreUrl}${pathname}${query.length > 0 ? `?${query}` : ''}`;
    try {
      const init: RequestInit = {
        method,
        headers: outboundHeaders,
        redirect: 'manual',
      };
      if (method !== 'GET' && method !== 'HEAD' && bodyBytes.byteLength > 0) {
        init.body = new Uint8Array(bodyBytes).buffer;
      }
      const upstream = await upstreamFetch()(targetUrl, init);
      return buildUpstreamResponse(upstream, opts.forceNoStore ?? false);
    } catch {
      return c.json({ error: 'gtm_core_unavailable' }, 502);
    }
  };

  app.post('/webhooks/cal', (c) => handleMachineProxy(c));
  app.post('/webhooks/slack', (c) => handleMachineProxy(c));
  app.post('/webhooks/email-delivery', (c) => handleMachineProxy(c));
  app.get('/u/:token', (c) => handleMachineProxy(c, { forceNoStore: true }));
  app.post('/u/:token', (c) => handleMachineProxy(c, { forceNoStore: true }));
  app.post('/mcp/v1', (c) => handleMachineProxy(c));

  return app;
}
