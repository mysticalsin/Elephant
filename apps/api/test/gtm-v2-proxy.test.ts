import { createExecutionContext, env } from 'cloudflare:test';
import { sha256HexBytes } from '@vision/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCanonicalEdgeString,
  DEFAULT_EDGE_HMAC_KID,
  DEFAULT_GTM_TENANT_ID,
  EDGE_CTX_VERSION,
  requiredGtmV2Section,
  signEdgeContext,
} from '../src/routes/gtm-v2-proxy.js';
import worker from '../src/worker.js';
import { call, csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';
// @ts-expect-error Vite ?raw import
import gtmDownSql from '../../../packages/db/down/0039_gtm_sections.sql?raw';
// @ts-expect-error Vite ?raw import
import gtmUpSql from '../../../packages/db/migrations/0039_gtm_sections.sql?raw';

const CORE_URL = 'https://gtm-core.internal';
const HMAC_SECRET = 'super-secret-edge-hmac-key-v2-32b!';
const FIXED_NOW_MS = 1_760_000_000_000;
const FIXED_NOW_SECS = 1_760_000_000;

interface CapturedUpstreamCall {
  url: string;
  method: string;
  headers: Headers;
  bodyBytes: Uint8Array;
}

function makeMockFetcher(
  responder: (callInfo: CapturedUpstreamCall) => Response = () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
) {
  const calls: CapturedUpstreamCall[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    let bodyBytes: Uint8Array = new Uint8Array(0);
    if (init?.body instanceof Uint8Array) {
      bodyBytes = new Uint8Array(init.body);
    } else if (init?.body instanceof ArrayBuffer) {
      bodyBytes = new Uint8Array(init.body);
    } else if (typeof init?.body === 'string') {
      bodyBytes = new TextEncoder().encode(init.body);
    }
    const captured: CapturedUpstreamCall = { url, method, headers, bodyBytes };
    calls.push(captured);
    return responder(captured);
  };
  return { calls, fetcher };
}

async function grantCustomSectionRole(
  userId: string,
  roleId: string,
  section: string,
): Promise<void> {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO roles (id, name, system, created_at, updated_at) VALUES (?, ?, 0, ?, ?)`,
  )
    .bind(roleId, `Test ${roleId}`, FIXED_NOW_MS, FIXED_NOW_MS)
    .run();
  await env.DB.prepare(`DELETE FROM role_sections WHERE role_id = ?`).bind(roleId).run();
  await env.DB.prepare(`INSERT INTO role_sections (role_id, section) VALUES (?, ?)`)
    .bind(roleId, section)
    .run();
  await env.DB.prepare(`DELETE FROM user_roles WHERE user_id = ?`).bind(userId).run();
  await env.DB.prepare(`INSERT INTO user_roles (user_id, role_id, granted_at) VALUES (?, ?, ?)`)
    .bind(userId, roleId, FIXED_NOW_MS)
    .run();
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_roles'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM users'),
    env.DB.prepare('DELETE FROM roles WHERE system = 0'),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('signEdgeContext parity with Rust gtm-crypto::edge_hmac', () => {
  it('produces the exact 13-line canonical string and lowercase hex HMAC-SHA256 matching Rust gtm-crypto', async () => {
    // Matches the exact test vector in services/gtm/crates/gtm-crypto/src/lib.rs.
    const body = new TextEncoder().encode('{"name":"Q4 Outbound"}');
    const bodySha256 = await sha256HexBytes(body);
    expect(bodySha256).toBe('7b328bcf9df63fa6e915da276ce1e288b48a01b954ffdd9bf162433fcde5d513');

    const signed = await signEdgeContext(
      {
        method: 'POST',
        path: '/v1/gtm/campaigns',
        query: 'dry_run=false',
        ctxVersion: 'v1',
        kid: 'kid-v2',
        tenantId: 'ten_01',
        userId: 'usr_42',
        role: 'admin',
        sectionsCsv: 'crm,outreach,inbox',
        principalType: 'user',
        requestId: 'req_999',
        timestamp: FIXED_NOW_SECS,
        bodySha256,
      },
      HMAC_SECRET,
    );

    const lines = signed.canonical.split('\n');
    expect(lines).toHaveLength(13);
    expect(signed.canonical.endsWith('\n')).toBe(false);
    expect(signed.canonical).toBe(
      [
        'POST',
        '/v1/gtm/campaigns',
        'dry_run=false',
        'v1',
        'kid-v2',
        'ten_01',
        'usr_42',
        'admin',
        'crm,outreach,inbox',
        'user',
        'req_999',
        String(FIXED_NOW_SECS),
        bodySha256,
      ].join('\n'),
    );
    expect(signed.signature).toBe(
      'f72011f598e04973dda8a3b2346c210d1adf5e561cd8c9e9b7f7d5eb3f5fd69a',
    );
    expect(signed.headers).toEqual({
      'X-Elephant-Ctx-Version': 'v1',
      'X-Elephant-Kid': 'kid-v2',
      'X-Elephant-Tenant-Id': 'ten_01',
      'X-Elephant-User-Id': 'usr_42',
      'X-Elephant-Role': 'admin',
      'X-Elephant-Sections': 'crm,outreach,inbox',
      'X-Elephant-Principal-Type': 'user',
      'X-Elephant-Request-Id': 'req_999',
      'X-Elephant-Timestamp': String(FIXED_NOW_SECS),
      'X-Elephant-Body-Sha256': bodySha256,
      'X-Elephant-Signature': 'f72011f598e04973dda8a3b2346c210d1adf5e561cd8c9e9b7f7d5eb3f5fd69a',
    });
  });

  it('rejects newline or NUL control character injection in canonical fields', () => {
    expect(() =>
      buildCanonicalEdgeString({
        method: 'POST',
        path: '/v1/gtm/campaigns',
        query: 'a=1\nforged',
        ctxVersion: 'v1',
        kid: 'kid-v2',
        tenantId: 'ten_01',
        userId: 'usr_42',
        role: 'admin',
        sectionsCsv: 'gtm.outreach',
        principalType: 'user',
        requestId: 'req_1',
        timestamp: FIXED_NOW_SECS,
        bodySha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      }),
    ).toThrow(/Invalid canonical edge field: query/);
  });

  it('maps every documented GTM v2 route prefix to its dedicated RBAC section', () => {
    expect(requiredGtmV2Section('/crm/companies')).toBe('gtm.crm');
    expect(requiredGtmV2Section('/connections/oauth')).toBe('gtm.connections');
    expect(requiredGtmV2Section('/scheduling/slots')).toBe('gtm.connections');
    expect(requiredGtmV2Section('/skills/catalog')).toBe('gtm.skills');
    expect(requiredGtmV2Section('/rain/packs')).toBe('gtm.skills');
    expect(requiredGtmV2Section('/prospecting/leads')).toBe('gtm.outreach');
    expect(requiredGtmV2Section('/campaigns/active')).toBe('gtm.outreach');
    expect(requiredGtmV2Section('/outreach/sequences')).toBe('gtm.outreach');
    expect(requiredGtmV2Section('/outbox/pending')).toBe('gtm.outreach');
    expect(requiredGtmV2Section('/mailboxes/health')).toBe('gtm.outreach');
    expect(requiredGtmV2Section('/linkedin/bridge')).toBe('gtm.outreach');
    expect(requiredGtmV2Section('/inbox/threads')).toBe('gtm.inbox');
    expect(requiredGtmV2Section('/agent/sessions')).toBe('gtm.agent');
    expect(requiredGtmV2Section('/memory/facts')).toBe('gtm.agent');
    expect(requiredGtmV2Section('/security/policies')).toBe('gtm.agent');
    expect(requiredGtmV2Section('/analytics/funnel')).toBe('gtm.analytics');
    expect(requiredGtmV2Section('/audit/events')).toBe('gtm.analytics');
    expect(requiredGtmV2Section('/unknown/path')).toBeNull();
    expect(requiredGtmV2Section('/constructor/test')).toBeNull();
  });
});

function splitSql(sql: string): string[] {
  return sql
    .split(/--> statement-breakpoint/)
    .map((part) => part.trim())
    .filter((part) => part.replace(/--[^\n]*/g, '').trim() !== '');
}

async function execSql(sql: string): Promise<void> {
  for (const statement of splitSql(sql)) {
    await env.DB.prepare(statement).run();
  }
}

describe('0039_gtm_sections migration', () => {
  it('grants all 7 dedicated GTM sections to role_admin and cleanly reverses on down', async () => {
    const readGtmSections = async () => {
      const { results } = await env.DB.prepare(
        `SELECT section FROM role_sections WHERE role_id = 'role_admin' AND section LIKE 'gtm.%' ORDER BY section`,
      ).all<{ section: string }>();
      return results.map((r) => r.section);
    };

    const expected = [
      'gtm.agent',
      'gtm.analytics',
      'gtm.connections',
      'gtm.crm',
      'gtm.inbox',
      'gtm.outreach',
      'gtm.skills',
    ];
    expect(await readGtmSections()).toEqual(expected);

    try {
      await execSql(gtmDownSql);
      expect(await readGtmSections()).toEqual([]);
      await expect(
        env.DB.prepare(
          `INSERT INTO role_sections (role_id, section) VALUES ('role_admin', 'gtm.crm')`,
        ).run(),
      ).rejects.toThrow();
    } finally {
      await execSql(gtmUpSql);
    }

    expect(await readGtmSections()).toEqual(expected);
  });
});

describe('authenticated Edge-to-Rust proxy (/api/v2/gtm/*)', () => {
  it('returns 401 for anonymous calls without contacting upstream', async () => {
    const mock = makeMockFetcher();
    const app = testApp({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, hmacSecret: HMAC_SECRET, fetcher: mock.fetcher },
    });

    const res = await app.request(`${ORIGIN}/api/v2/gtm/crm/companies`);
    expect(res.status).toBe(401);
    expect(mock.calls).toHaveLength(0);
  });

  it('returns 403 for an authenticated member without the required gtm.crm section', async () => {
    const mock = makeMockFetcher();
    const deps = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, hmacSecret: HMAC_SECRET, fetcher: mock.fetcher },
    });
    const app = testApp(deps);
    const member = await signedIn(deps, 'member');

    const res = await call(app, 'GET', '/api/v2/gtm/crm/companies', { cookie: member.cookie });
    expect(res.status).toBe(403);
    expect(mock.calls).toHaveLength(0);

    // Even a member holding a different GTM section (gtm.outreach) is denied /crm/*.
    await grantCustomSectionRole(member.user.id, 'role_gtm_outreach_only', 'gtm.outreach');
    const deniedCrm = await call(app, 'GET', '/api/v2/gtm/crm/companies', {
      cookie: member.cookie,
    });
    expect(deniedCrm.status).toBe(403);
    expect(mock.calls).toHaveLength(0);

    // The same member IS allowed on /campaigns/* (gtm.outreach).
    const allowedCampaigns = await call(app, 'GET', '/api/v2/gtm/campaigns/list', {
      cookie: member.cookie,
    });
    expect(allowedCampaigns.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.url).toBe(`${CORE_URL}/v1/gtm/campaigns/list`);
  });

  it('signs the exact 13-line canonical HMAC-SHA256 and proxies for an authenticated admin', async () => {
    const mock = makeMockFetcher(() =>
      new Response(JSON.stringify({ id: 'co_123', name: 'Acme Corp' }), {
        status: 201,
        headers: {
          'Content-Type': 'application/json',
          'Set-Cookie': 'upstream_secret=should_be_stripped',
          'X-Elephant-Internal': 'should_be_stripped',
        },
      }),
    );
    const deps = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: {
        coreUrl: `${CORE_URL}/`,
        hmacSecret: HMAC_SECRET,
        hmacKid: 'kid-v2',
        tenantId: 'ten_01',
        fetcher: mock.fetcher,
      },
    });
    const app = testApp(deps);
    const admin = await signedIn(deps, 'admin');

    const payload = { name: 'Acme Corp', domain: 'acme.example' };
    const res = await call(app, 'POST', '/api/v2/gtm/crm/companies?dry_run=false', {
      cookie: admin.cookie,
      json: payload,
      headers: {
        // Attempted client spoofing of identity headers must be completely overwritten.
        'X-Elephant-Role': 'superowner',
        'X-Elephant-Tenant-Id': 'evil-tenant',
        'X-Elephant-User-Id': 'spoofed-user',
      },
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'co_123', name: 'Acme Corp' });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('x-elephant-internal')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');

    expect(mock.calls).toHaveLength(1);
    const upstream = mock.calls[0]!;
    expect(upstream.method).toBe('POST');
    expect(upstream.url).toBe(`${CORE_URL}/v1/gtm/crm/companies?dry_run=false`);
    expect(upstream.headers.get('cookie')).toBeNull();
    expect(upstream.headers.get('content-type')).toBe('application/json');

    const rawBodyText = new TextDecoder().decode(upstream.bodyBytes);
    expect(rawBodyText).toBe(JSON.stringify(payload));
    const expectedBodySha256 = await sha256HexBytes(upstream.bodyBytes);

    const requestId = upstream.headers.get('x-elephant-request-id') ?? '';
    expect(requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(upstream.headers.get('x-elephant-ctx-version')).toBe(EDGE_CTX_VERSION);
    expect(upstream.headers.get('x-elephant-kid')).toBe('kid-v2');
    expect(upstream.headers.get('x-elephant-tenant-id')).toBe('ten_01');
    expect(upstream.headers.get('x-elephant-user-id')).toBe(admin.user.id);
    expect(upstream.headers.get('x-elephant-role')).toBe('admin');
    expect(upstream.headers.get('x-elephant-principal-type')).toBe('user');
    expect(upstream.headers.get('x-elephant-timestamp')).toBe(String(FIXED_NOW_SECS));
    expect(upstream.headers.get('x-elephant-body-sha256')).toBe(expectedBodySha256);

    const sectionsCsv = upstream.headers.get('x-elephant-sections') ?? '';
    expect(sectionsCsv.split(',')).toContain('gtm.crm');
    expect(sectionsCsv.split(',')).toContain('platform.admin');

    // Independently recompute the signature with signEdgeContext and confirm byte-for-byte match.
    const expected = await signEdgeContext(
      {
        method: 'POST',
        path: '/v1/gtm/crm/companies',
        query: 'dry_run=false',
        ctxVersion: EDGE_CTX_VERSION,
        kid: 'kid-v2',
        tenantId: 'ten_01',
        userId: admin.user.id,
        role: 'admin',
        sectionsCsv,
        principalType: 'user',
        requestId,
        timestamp: FIXED_NOW_SECS,
        bodySha256: expectedBodySha256,
      },
      HMAC_SECRET,
    );
    expect(upstream.headers.get('x-elephant-signature')).toBe(expected.signature);
  });

  it('uses default edge-v1 kid and local tenantId when omitted, and works via globalThis.fetch', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const deps = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, hmacSecret: HMAC_SECRET },
    });
    const app = testApp(deps);
    const admin = await signedIn(deps, 'admin');

    const res = await call(app, 'GET', '/api/v2/gtm/inbox/threads', { cookie: admin.cookie });
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    const [targetUrl, init] = spy.mock.calls[0]!;
    expect(targetUrl).toBe(`${CORE_URL}/v1/gtm/inbox/threads`);
    const headers = new Headers(init?.headers);
    expect(headers.get('x-elephant-kid')).toBe(DEFAULT_EDGE_HMAC_KID);
    expect(headers.get('x-elephant-tenant-id')).toBe(DEFAULT_GTM_TENANT_ID);
    expect(headers.get('x-elephant-body-sha256')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('fails closed with 503 { error: "gtm_core_unconfigured" } when GTM_EDGE_HMAC_SECRET or GTM_CORE_URL is unset', async () => {
    const mock = makeMockFetcher();
    const depsNoSecret = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, fetcher: mock.fetcher },
    });
    const appNoSecret = testApp(depsNoSecret);
    const admin = await signedIn(depsNoSecret, 'admin');

    const resNoSecret = await call(appNoSecret, 'GET', '/api/v2/gtm/crm/companies', {
      cookie: admin.cookie,
    });
    expect(resNoSecret.status).toBe(503);
    expect(await resNoSecret.json()).toEqual({ error: 'gtm_core_unconfigured' });
    expect(mock.calls).toHaveLength(0);

    const appNoUrl = testApp({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { hmacSecret: HMAC_SECRET, fetcher: mock.fetcher },
    });
    const resNoUrl = await call(appNoUrl, 'GET', '/api/v2/gtm/crm/companies', {
      cookie: admin.cookie,
    });
    expect(resNoUrl.status).toBe(503);
    expect(await resNoUrl.json()).toEqual({ error: 'gtm_core_unconfigured' });
    expect(mock.calls).toHaveLength(0);
  });

  it('never leaks upstream errors, URLs, or secrets when upstream fetch throws', async () => {
    const deps = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: {
        coreUrl: CORE_URL,
        hmacSecret: HMAC_SECRET,
        fetcher: async () => {
          throw new Error(`connect ECONNREFUSED ${CORE_URL} secret=${HMAC_SECRET}`);
        },
      },
    });
    const app = testApp(deps);
    const admin = await signedIn(deps, 'admin');

    const res = await call(app, 'GET', '/api/v2/gtm/analytics/funnel', { cookie: admin.cookie });
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'gtm_core_unavailable' });
    expect(text).not.toContain(HMAC_SECRET);
    expect(text).not.toContain(CORE_URL);
    expect(text).not.toContain('ECONNREFUSED');
  });

  it('rejects path traversal and unmapped prefixes without contacting upstream', async () => {
    const mock = makeMockFetcher();
    const deps = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, hmacSecret: HMAC_SECRET, fetcher: mock.fetcher },
    });
    const app = testApp(deps);
    const admin = await signedIn(deps, 'admin');
    const crmOnly = await signedIn(deps, 'member');
    await grantCustomSectionRole(crmOnly.user.id, 'role_gtm_crm_only', 'gtm.crm');

    const doubleEncodedTraversal = await call(
      app,
      'GET',
      '/api/v2/gtm/crm/%252e%252e/analytics/revenue',
      { cookie: admin.cookie },
    );
    expect(doubleEncodedTraversal.status).toBe(400);

    const encodedSlash = await call(app, 'GET', '/api/v2/gtm/crm/foo%2f..%2fanalytics', {
      cookie: admin.cookie,
    });
    expect(encodedSlash.status).toBe(400);

    // Even when WHATWG URL normalizes %2e%2e to /api/v2/gtm/analytics/revenue, crm-only user is denied.
    const normalizedCrossSection = await call(
      app,
      'GET',
      '/api/v2/gtm/crm/%2e%2e/analytics/revenue',
      { cookie: crmOnly.cookie },
    );
    expect(normalizedCrossSection.status).toBe(403);

    const unknown = await call(app, 'GET', '/api/v2/gtm/unknown/resource', {
      cookie: admin.cookie,
    });
    expect(unknown.status).toBe(404);
    expect(mock.calls).toHaveLength(0);
  });

  it('still enforces Vision CSRF protection on POST /api/v2/gtm/crm/companies', async () => {
    const mock = makeMockFetcher();
    const deps = testDeps({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, hmacSecret: HMAC_SECRET, fetcher: mock.fetcher },
    });
    const app = testApp(deps);
    const admin = await signedIn(deps, 'admin');

    // Missing X-Vision-Request header must be rejected by Vision's CSRF middleware (403).
    const noCsrfHeader = await app.request(`${ORIGIN}/api/v2/gtm/crm/companies`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: admin.cookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Blocked Without CSRF' }),
    });
    expect(noCsrfHeader.status).toBe(403);
    expect(mock.calls).toHaveLength(0);

    // With X-Vision-Request: 1 and same-origin Origin, the POST succeeds.
    const withCsrf = await app.request(`${ORIGIN}/api/v2/gtm/crm/companies`, {
      method: 'POST',
      headers: {
        ...csrfHeaders,
        Cookie: admin.cookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Allowed With CSRF' }),
    });
    expect(withCsrf.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
  });

  it('wires Worker env GTM_CORE_URL and GTM_EDGE_HMAC_SECRET through worker.fetch', async () => {
    // worker.fetch uses systemClock (Date.now()), so mint the session with the live clock.
    const deps = testDeps({ clock: { now: () => Date.now() } });
    const admin = await signedIn(deps, 'admin');
    const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

    const resUnconfigured = await worker.fetch(
      new IncomingRequest(`${ORIGIN}/api/v2/gtm/crm/companies`, {
        headers: { Cookie: admin.cookie },
      }),
      env,
      createExecutionContext(),
    );
    expect(resUnconfigured.status).toBe(503);
    expect(await resUnconfigured.json()).toEqual({ error: 'gtm_core_unconfigured' });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ viaWorker: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const resConfigured = await worker.fetch(
      new IncomingRequest(`${ORIGIN}/api/v2/gtm/crm/companies`, {
        headers: { Cookie: admin.cookie },
      }),
      {
        ...env,
        GTM_CORE_URL: CORE_URL,
        GTM_EDGE_HMAC_SECRET: HMAC_SECRET,
        GTM_EDGE_HMAC_KID: 'worker-kid-1',
      },
      createExecutionContext(),
    );
    expect(resConfigured.status).toBe(200);
    expect(await resConfigured.json()).toEqual({ viaWorker: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const forwardedHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(forwardedHeaders.get('x-elephant-kid')).toBe('worker-kid-1');
    expect(forwardedHeaders.get('x-elephant-signature')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('non-cookie machine endpoints (/webhooks/*, /u/:token, /mcp/v1)', () => {
  it('proxies /webhooks/cal, /webhooks/slack, /webhooks/email-delivery, /u/:token, and /mcp/v1 without session cookies or CSRF header', async () => {
    const mock = makeMockFetcher((captured) =>
      new Response(JSON.stringify({ proxiedPath: new URL(captured.url).pathname }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const app = testApp({
      clock: { now: () => FIXED_NOW_MS },
      gtmV2Proxy: { coreUrl: CORE_URL, fetcher: mock.fetcher },
    });

    // 1. POST /webhooks/cal
    const calBody = '{"triggerEvent":"BOOKING_CREATED","payload":{"uid":"bk_123"}}';
    const calRes = await app.request(`${ORIGIN}/webhooks/cal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cal-Signature-256': 'deadbeef0123456789',
        'X-Cal-Delivery-Id': 'cal-deliv-001',
        Cookie: '__Host-vision_session=should_not_forward',
        'X-Elephant-Role': 'should_not_forward',
      },
      body: calBody,
    });
    expect(calRes.status).toBe(200);
    expect(await calRes.json()).toEqual({ proxiedPath: '/webhooks/cal' });
    expect(mock.calls[0]?.url).toBe(`${CORE_URL}/webhooks/cal`);
    expect(mock.calls[0]?.headers.get('x-cal-signature-256')).toBe('deadbeef0123456789');
    expect(mock.calls[0]?.headers.get('x-cal-delivery-id')).toBe('cal-deliv-001');
    expect(mock.calls[0]?.headers.get('content-type')).toBe('application/json');
    expect(mock.calls[0]?.headers.get('cookie')).toBeNull();
    expect(mock.calls[0]?.headers.get('x-elephant-role')).toBeNull();
    expect(new TextDecoder().decode(mock.calls[0]?.bodyBytes)).toBe(calBody);

    // 2. POST /webhooks/slack
    const slackBody = 'token=xyz&command=%2Fgtm&text=status';
    const slackRes = await app.request(`${ORIGIN}/webhooks/slack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Slack-Signature': 'v0=abcdef',
        'X-Slack-Request-Timestamp': '1760000000',
      },
      body: slackBody,
    });
    expect(slackRes.status).toBe(200);
    expect(mock.calls[1]?.url).toBe(`${CORE_URL}/webhooks/slack`);
    expect(mock.calls[1]?.headers.get('x-slack-signature')).toBe('v0=abcdef');
    expect(mock.calls[1]?.headers.get('x-slack-request-timestamp')).toBe('1760000000');
    expect(new TextDecoder().decode(mock.calls[1]?.bodyBytes)).toBe(slackBody);

    // 3. POST /webhooks/email-delivery
    const emailRes = await app.request(`${ORIGIN}/webhooks/email-delivery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Elephant-Webhook-Signature': 'sha256=abcdef0123456789',
        Cookie: '__Host-vision_session=should_not_forward',
        'X-Elephant-Role': 'should_not_forward',
      },
      body: '{"event":"bounce","email":"test@example.com"}',
    });
    expect(emailRes.status).toBe(200);
    expect(mock.calls[2]?.url).toBe(`${CORE_URL}/webhooks/email-delivery`);
    expect(mock.calls[2]?.headers.get('x-elephant-webhook-signature')).toBe(
      'sha256=abcdef0123456789',
    );
    expect(mock.calls[2]?.headers.get('cookie')).toBeNull();
    expect(mock.calls[2]?.headers.get('x-elephant-role')).toBeNull();

    // 4. GET /u/test-token and POST /u/test-token
    const unsubGet = await app.request(`${ORIGIN}/u/test-token`, { method: 'GET' });
    expect(unsubGet.status).toBe(200);
    expect(unsubGet.headers.get('cache-control')).toBe('no-store');
    expect(mock.calls[3]?.method).toBe('GET');
    expect(mock.calls[3]?.url).toBe(`${CORE_URL}/u/test-token`);

    const unsubPost = await app.request(`${ORIGIN}/u/test-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    });
    expect(unsubPost.status).toBe(200);
    expect(unsubPost.headers.get('cache-control')).toBe('no-store');
    expect(mock.calls[4]?.method).toBe('POST');
    expect(mock.calls[4]?.url).toBe(`${CORE_URL}/u/test-token`);
    expect(new TextDecoder().decode(mock.calls[4]?.bodyBytes)).toBe('List-Unsubscribe=One-Click');

    // 5. POST /mcp/v1
    const mcpBody = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
    const mcpRes = await app.request(`${ORIGIN}/mcp/v1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer elk_live_agent_token_123',
      },
      body: mcpBody,
    });
    expect(mcpRes.status).toBe(200);
    expect(mock.calls[5]?.url).toBe(`${CORE_URL}/mcp/v1`);
    expect(mock.calls[5]?.headers.get('authorization')).toBe('Bearer elk_live_agent_token_123');
    expect(new TextDecoder().decode(mock.calls[5]?.bodyBytes)).toBe(mcpBody);
  });

  it('fails closed with 503 on machine endpoints when GTM_CORE_URL is unset', async () => {
    const app = testApp();
    const res = await app.request(`${ORIGIN}/webhooks/cal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'gtm_core_unconfigured' });
  });
});
