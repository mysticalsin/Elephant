import { env } from 'cloudflare:test';
import { base64url } from '@vision/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { verifyAuditChain } from '../src/gtm-embedded/store.js';
import { call, csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const BASE_NOW = 1_760_000_000_000;

async function pkceChallengeS256(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  return base64url(digest);
}

function makeClaudeApp(opts: { nowMs?: () => number; fetcher?: typeof fetch } = {}) {
  const deps = testDeps({
    clock: { now: opts.nowMs ?? (() => BASE_NOW) },
    gtmV2Proxy: {
      embedded: true,
      tenantId: 'local',
      ...(opts.fetcher ? { fetcher: opts.fetcher } : {}),
    },
  });
  return { deps, app: testApp(deps) };
}

beforeEach(async () => {
  const { objects } = await env.BUCKET.list();
  if (objects.length > 0) {
    await env.BUCKET.delete(objects.map((o) => o.key));
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE videos SET current_version_id = NULL, published_version_id = NULL'),
    ...[
      'notifications',
      'audit_log',
      'share_questions',
      'view_events',
      'view_stats',
      'viewer_consents',
      'viewer_sessions',
      'viewers',
      'share_recipients',
      'share_items',
      'shares',
      'document_viewers',
      'document_share_items',
      'document_shares',
      'documents',
      'knowledge_chunks',
      'item_versions',
      'source_items',
      'knowledge_sources',
      'search_chunks',
      'video_analysis',
      'video_rights',
      'video_customers',
      'video_use_cases',
      'detections',
      'source_files',
      'uploads',
      'video_versions',
      'videos',
      'customers',
      'scope_reviews',
      'scope_decisions',
      'access_scopes',
      'user_roles',
      'sessions',
      'rate_limits',
      'users',
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
    env.DB.prepare('DELETE FROM roles WHERE system = 0'),
    env.DB.prepare(`DELETE FROM taxonomy_terms WHERE id NOT LIKE '01JSEED%'`),
  ]);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta').run().catch(() => undefined);
});

describe('Claude Remote MCP Server: OAuth 2.1 + PKCE + DCR + Streamable HTTP + Direct Video Export', () => {
  it('serves OAuth 2.1 discovery metadata, Dynamic Client Registration, PKCE S256 token exchange, refresh rotation, and blocks open redirects', async () => {
    let clockNow = BASE_NOW;
    const { deps, app } = makeClaudeApp({ nowMs: () => clockNow });
    const admin = await signedIn(deps, 'admin');

    // 1. Discovery metadata with Claude.ai CORS headers
    const prmRes = await app.request(`${ORIGIN}/.well-known/oauth-protected-resource`, {
      headers: { Origin: 'https://claude.ai' },
    });
    expect(prmRes.status).toBe(200);
    expect(prmRes.headers.get('access-control-allow-origin')).toBe('https://claude.ai');
    const prm = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
      bearer_methods_supported: string[];
      scopes_supported: string[];
    };
    expect(prm.resource).toBe(`${ORIGIN}/mcp`);
    expect(prm.authorization_servers).toEqual([ORIGIN]);
    expect(prm.bearer_methods_supported).toEqual(['header']);
    expect(prm.scopes_supported).toContain('elephant:videos');

    const prmMcpRes = await app.request(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
    expect(prmMcpRes.status).toBe(200);

    const asRes = await app.request(`${ORIGIN}/.well-known/oauth-authorization-server`);
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as {
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      revocation_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(asMeta.issuer).toBe(ORIGIN);
    expect(asMeta.authorization_endpoint).toBe(`${ORIGIN}/oauth/authorize`);
    expect(asMeta.token_endpoint).toBe(`${ORIGIN}/oauth/token`);
    expect(asMeta.registration_endpoint).toBe(`${ORIGIN}/oauth/register`);
    expect(asMeta.revocation_endpoint).toBe(`${ORIGIN}/oauth/revoke`);
    expect(asMeta.code_challenge_methods_supported).toEqual(['S256']);

    // 2. DCR rejects non-HTTPS non-localhost redirect URIs
    const badDcr = await app.request(`${ORIGIN}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Evil Client',
        redirect_uris: ['http://evil.example/callback'],
      }),
    });
    expect(badDcr.status).toBe(400);

    // 3. Valid DCR for Claude.ai callback
    const dcrRes = await app.request(`${ORIGIN}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://claude.ai' },
      body: JSON.stringify({
        client_name: 'Claude Web',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
      }),
    });
    expect(dcrRes.status).toBe(201);
    const client = (await dcrRes.json()) as { client_id: string; redirect_uris: string[] };
    expect(client.client_id).toMatch(/^elc_/);

    const verifier = 'elephant-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz-rain';
    const challenge = await pkceChallengeS256(verifier);

    // 4. Unauthenticated approval fails closed (401)
    const unauthApprove = await call(app, 'POST', '/api/v2/gtm/claude/oauth/approve', {
      json: {
        client_id: client.client_id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      },
    });
    expect(unauthApprove.status).toBe(401);

    // 5. Open redirect attempt (unregistered HTTPS URI) is strictly rejected
    const openRedirectRes = await call(app, 'POST', '/api/v2/gtm/claude/oauth/approve', {
      cookie: admin.cookie,
      json: {
        client_id: client.client_id,
        redirect_uri: 'https://attacker.example/steal',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      },
    });
    expect(openRedirectRes.status).toBe(400);

    // 6. Plain PKCE rejected
    const plainPkceRes = await call(app, 'POST', '/api/v2/gtm/claude/oauth/approve', {
      cookie: admin.cookie,
      json: {
        client_id: client.client_id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: challenge,
        code_challenge_method: 'plain',
      },
    });
    expect(plainPkceRes.status).toBe(400);

    // 7. PKCE mismatch rejection during token exchange
    const approveMismatch = await call(app, 'POST', '/api/v2/gtm/claude/oauth/approve', {
      cookie: admin.cookie,
      json: {
        client_id: client.client_id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'st_mismatch',
      },
    });
    expect(approveMismatch.status).toBe(200);
    const mismatchPayload = (await approveMismatch.json()) as { code: string };
    const badVerifierExchange = await app.request(`${ORIGIN}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: mismatchPayload.code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        client_id: client.client_id,
        code_verifier: 'wrong-verifier-that-does-not-match-challenge-1234567890',
      }).toString(),
    });
    expect(badVerifierExchange.status).toBe(400);

    // 8. Valid approval + form-urlencoded token exchange
    const approveRes = await call(app, 'POST', '/api/v2/gtm/claude/oauth/approve', {
      cookie: admin.cookie,
      json: {
        client_id: client.client_id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'state_xyz',
      },
    });
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as {
      ok: boolean;
      code: string;
      redirect_url: string;
    };
    expect(approved.ok).toBe(true);
    expect(approved.redirect_url).toContain('https://claude.ai/api/mcp/auth_callback?');
    expect(approved.redirect_url).toContain('state=state_xyz');

    const tokenRes = await app.request(`${ORIGIN}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: approved.code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        client_id: client.client_id,
        code_verifier: verifier,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokenSet = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
    };
    expect(tokenSet.token_type).toBe('Bearer');
    expect(tokenSet.access_token).toMatch(/^elmcp_/);
    expect(tokenSet.refresh_token).toMatch(/^elmcp_rt_/);

    // Verify raw access & refresh tokens are NEVER stored in SQLite
    const storedRows = await env.DB.prepare(
      `SELECT data_json FROM _gtm_edge_records WHERE collection = 'oauth_tokens'`,
    ).all<{ data_json: string }>();
    const combinedSql = storedRows.results.map((r) => r.data_json).join('\n');
    expect(combinedSql).not.toContain(tokenSet.access_token);
    expect(combinedSql).not.toContain(tokenSet.refresh_token);

    // 9. Single-use authorization code replay is rejected
    const replayRes = await app.request(`${ORIGIN}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: approved.code,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        client_id: client.client_id,
        code_verifier: verifier,
      }).toString(),
    });
    expect(replayRes.status).toBe(400);

    // 10. Refresh token rotation works and invalidates previous refresh token
    clockNow += 60_000;
    const refreshRes = await app.request(`${ORIGIN}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: tokenSet.refresh_token,
        client_id: client.client_id,
      }),
    });
    expect(refreshRes.status).toBe(200);
    const rotated = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(rotated.access_token).not.toBe(tokenSet.access_token);
    expect(rotated.refresh_token).not.toBe(tokenSet.refresh_token);

    // Old refresh token is rejected after rotation
    const staleRefresh = await app.request(`${ORIGIN}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: tokenSet.refresh_token,
        client_id: client.client_id,
      }),
    });
    expect(staleRefresh.status).toBe(400);
  });

  it('fails closed on /mcp without auth, executes initialize/tools/list/tools/call, enforces human approval on outreach, and publishes videos into Library & Storage', async () => {
    const { deps, app } = makeClaudeApp();
    const admin = await signedIn(deps, 'admin');

    // Unauthenticated POST / GET / DELETE /mcp all fail closed with 401 + WWW-Authenticate
    for (const method of ['POST', 'GET', 'DELETE'] as const) {
      const unauth = await app.request(`${ORIGIN}/mcp`, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
        ...(method === 'POST'
          ? { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) }
          : {}),
      });
      expect(unauth.status, method).toBe(401);
      const wwwAuth = unauth.headers.get('www-authenticate') ?? '';
      expect(wwwAuth).toContain('Bearer realm="Elephant"');
      expect(wwwAuth).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`);
    }

    // Mint a personal MCP token for admin
    const mintRes = await call(app, 'POST', '/api/v2/gtm/claude/tokens', {
      cookie: admin.cookie,
      json: { label: 'Claude Integration Test' },
    });
    expect(mintRes.status).toBe(201);
    const minted = (await mintRes.json()) as { token: string; record: { id: string } };
    expect(minted.token).toMatch(/^elmcp_pat_/);

    const mcpCall = (body: unknown) =>
      app.request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${minted.token}`,
          Origin: 'https://claude.ai',
        },
        body: JSON.stringify(body),
      });

    // initialize
    const initRes = await mcpCall({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    });
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as {
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initBody.result.protocolVersion).toBe('2025-06-18');
    expect(initBody.result.serverInfo.name).toBe('elephant-mcp');

    // notifications/initialized -> 202
    const notifRes = await mcpCall({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notifRes.status).toBe(202);

    // tools/list -> 23 live tools (including workflow, cycles/intake, and LinkedIn 12-skill runner)
    const listRes = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listBody.result.tools).toHaveLength(23);
    expect(listBody.result.tools.map((t) => t.name)).toContain('elephant_generate_and_export_video');
    expect(listBody.result.tools.map((t) => t.name)).toContain('elephant_draft_outreach');

    // tools/call: elephant_workspace_overview
    const overviewRes = await mcpCall({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'elephant_workspace_overview', arguments: {} },
    });
    expect(overviewRes.status).toBe(200);
    const overviewBody = (await overviewRes.json()) as {
      result: { isError: boolean; structuredContent: { counts: { deals: number } } };
    };
    expect(overviewBody.result.isError).toBe(false);
    expect(overviewBody.result.structuredContent.counts.deals).toBeGreaterThan(0);

    // tools/call: elephant_create_task
    const taskRes = await mcpCall({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'elephant_create_task',
        arguments: {
          title: 'Send sovereign proof deck to Northwind CFO',
          priority: 'high',
        },
      },
    });
    expect(taskRes.status).toBe(200);
    const taskBody = (await taskRes.json()) as {
      result: { isError: boolean; structuredContent: { id: string; owner_user_id: string } };
    };
    expect(taskBody.result.isError).toBe(false);
    expect(taskBody.result.structuredContent.owner_user_id).toBe(admin.user.id);

    // tools/call: elephant_draft_outreach MUST stay needs_approval
    const draftRes = await mcpCall({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'elephant_draft_outreach',
        arguments: {
          recipient: 'clara@northwind.example',
          subject: 'Rain sovereign rollout brief',
          body_text: 'Sharing our 6-week deployment milestones and security dossier for review.',
        },
      },
    });
    expect(draftRes.status).toBe(200);
    const draftBody = (await draftRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: {
          approval_required: boolean;
          message: { status: string; approved_by: string | null; is_real_send_fact: boolean };
        };
      };
    };
    expect(draftBody.result.isError).toBe(false);
    expect(draftBody.result.structuredContent.approval_required).toBe(true);
    expect(draftBody.result.structuredContent.message.status).toBe('needs_approval');
    expect(draftBody.result.structuredContent.message.approved_by).toBeNull();
    expect(draftBody.result.structuredContent.message.is_real_send_fact).toBe(false);

    // tools/call: elephant_generate_and_export_video -> published in Storage + DB + Library
    const genVideoRes = await mcpCall({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'elephant_generate_and_export_video',
        arguments: {
          prompt: 'Create a Rain sovereign proof briefing for Northwind Cloud executives.',
          title: 'Northwind Executive Proof Reel',
          customer_name: 'Northwind Cloud',
          theme: 'rain-forest',
          aspect_ratio: '16:9',
        },
      },
    });
    expect(genVideoRes.status).toBe(200);
    const genVideoBody = (await genVideoRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: {
          videoId: string;
          versionId: string;
          watchUrl: string;
          posterUrl: string;
          bytesStored: number;
        };
      };
    };
    expect(genVideoBody.result.isError).toBe(false);
    const exported = genVideoBody.result.structuredContent;
    expect(exported.videoId).toHaveLength(26);
    expect(exported.bytesStored).toBeGreaterThan(0);

    // Verify objects exist in R2 bucket
    const prefix = `videos/${exported.videoId}/versions/${exported.versionId}/`;
    expect(await env.BUCKET.head(`${prefix}hls/master.m3u8`)).not.toBeNull();
    expect(await env.BUCKET.head(`${prefix}storyboard.json`)).not.toBeNull();
    expect(await env.BUCKET.head(`${prefix}poster.svg`)).not.toBeNull();

    // Immediately readable via GET /api/library, GET /api/videos/:id, and GET /api/videos/:id/poster
    const libRes = await call(app, 'GET', '/api/library', { cookie: admin.cookie });
    expect(libRes.status).toBe(200);
    const libJson = (await libRes.json()) as { items: Array<{ id: string; title: string }> };
    expect(libJson.items.some((v) => v.id === exported.videoId)).toBe(true);

    const detailRes = await call(app, 'GET', `/api/videos/${exported.videoId}`, {
      cookie: admin.cookie,
    });
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      id: string;
      claudeStoryboard?: { title: string; scenes: unknown[] };
    };
    expect(detailJson.id).toBe(exported.videoId);
    expect(detailJson.claudeStoryboard?.title).toBe('Northwind Executive Proof Reel');
    expect(detailJson.claudeStoryboard?.scenes.length).toBeGreaterThanOrEqual(2);

    const posterRes = await call(app, 'GET', `/api/videos/${exported.videoId}/poster`, {
      cookie: admin.cookie,
    });
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers.get('content-type')).toBe('image/svg+xml');

    // Audit hash chain remains cryptographically valid
    const chain = await verifyAuditChain(env.DB, 'local');
    expect(chain.verified).toBe(true);
    expect(chain.entry_count).toBeGreaterThanOrEqual(4);
  });

  it('enforces instant token revocation, two-user isolation, and strict Anthropic API key server-side redaction', async () => {
    const mockAnthropicCalls: Array<{ url: string; headers: Headers }> = [];
    const mockFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      mockAnthropicCalls.push({ url, headers: new Headers(init?.headers) });
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                title: 'Claude Synthesized Rain Brief',
                description: 'Custom Claude storyboard grounded in live CRM data.',
                customerName: 'Qonto',
                theme: 'averse-noir',
                aspectRatio: '16:9',
                scenes: [
                  {
                    id: 'sc_1',
                    title: 'Opening',
                    headline: 'Qonto Pan-European Rollout',
                    subtitle: 'Sovereign enterprise proof in 6 weeks.',
                    statLabel: 'Pipeline',
                    statValue: 'EUR 62k',
                    narration: 'Introducing the Qonto commercial proof reel built with Claude.',
                    durationSec: 6,
                  },
                ],
              }),
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const { deps, app } = makeClaudeApp({ fetcher: mockFetcher });
    const memberA = await signedIn(deps, 'member');
    const memberB = await signedIn(deps, 'member');

    const rawApiKey = ['sk', 'ant', 'api03', 'testsecretvalue9876543210abcdef1234'].join('-');
    const saveKeyRes = await call(app, 'PUT', '/api/v2/gtm/claude/api-key', {
      cookie: memberA.cookie,
      json: { api_key: rawApiKey, model: 'claude-sonnet-4-20250514' },
    });
    expect(saveKeyRes.status).toBe(200);
    const saveKeyText = await saveKeyRes.text();
    expect(saveKeyText).not.toContain(rawApiKey);
    expect(saveKeyText).toContain('1234');

    // Member A mints personal token
    const mintA = await call(app, 'POST', '/api/v2/gtm/claude/tokens', {
      cookie: memberA.cookie,
      json: { label: 'Member A Token' },
    });
    expect(mintA.status).toBe(201);
    const tokenA = (await mintA.json()) as { token: string; record: { id: string } };

    // GET /status for Member A NEVER exposes raw sk-ant-... or raw elmcp_...
    const statusARes = await call(app, 'GET', '/api/v2/gtm/claude/status', {
      cookie: memberA.cookie,
    });
    expect(statusARes.status).toBe(200);
    const statusAText = await statusARes.text();
    expect(statusAText).not.toContain(rawApiKey);
    expect(statusAText).not.toContain(tokenA.token);
    const statusA = JSON.parse(statusAText) as {
      anthropic: { configured: boolean; key_preview: string };
      tokens: Array<{ id: string }>;
    };
    expect(statusA.anthropic.configured).toBe(true);
    expect(statusA.anthropic.key_preview).toBe('sk-ant-\u2022\u2022\u20221234');
    expect(statusA.tokens).toHaveLength(1);

    // Member A storyboard generation invokes Anthropic Messages API using saved key
    const sbRes = await call(app, 'POST', '/api/v2/gtm/claude/videos/storyboard', {
      cookie: memberA.cookie,
      json: { prompt: 'Build a Qonto executive proof briefing', customer_name: 'Qonto' },
    });
    expect(sbRes.status).toBe(200);
    const sbBody = (await sbRes.json()) as {
      engine: string;
      storyboard: { title: string };
    };
    expect(sbBody.engine).toBe('anthropic-claude');
    expect(sbBody.storyboard.title).toBe('Claude Synthesized Rain Brief');
    expect(mockAnthropicCalls).toHaveLength(1);
    expect(mockAnthropicCalls[0]!.headers.get('x-api-key')).toBe(rawApiKey);

    // Two-user isolation: Member B sees neither Member A's API key nor tokens
    const statusBRes = await call(app, 'GET', '/api/v2/gtm/claude/status', {
      cookie: memberB.cookie,
    });
    expect(statusBRes.status).toBe(200);
    const statusB = (await statusBRes.json()) as {
      anthropic: { configured: boolean };
      tokens: unknown[];
    };
    expect(statusB.anthropic.configured).toBe(false);
    expect(statusB.tokens).toHaveLength(0);

    // Member B cannot revoke Member A's token (403)
    const crossRevoke = await call(app, 'DELETE', `/api/v2/gtm/claude/tokens/${tokenA.record.id}`, {
      cookie: memberB.cookie,
    });
    expect(crossRevoke.status).toBe(403);

    // Member A creates a private task via MCP; Member B cannot see it
    const createTaskA = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'elephant_create_task', arguments: { title: 'Member A Private Task' } },
      }),
    });
    expect(createTaskA.status).toBe(200);

    const mintB = await call(app, 'POST', '/api/v2/gtm/claude/tokens', {
      cookie: memberB.cookie,
      json: { label: 'Member B Token' },
    });
    const tokenB = (await mintB.json()) as { token: string };
    const listTasksB = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenB.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'elephant_list_tasks', arguments: {} },
      }),
    });
    expect(listTasksB.status).toBe(200);
    const tasksBJson = await listTasksB.text();
    expect(tasksBJson).not.toContain('Member A Private Task');

    // Member A revokes own token -> immediately fails closed with 401 on /mcp
    const revokeA = await call(app, 'DELETE', `/api/v2/gtm/claude/tokens/${tokenA.record.id}`, {
      cookie: memberA.cookie,
    });
    expect(revokeA.status).toBe(200);

    const afterRevoke = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
    });
    expect(afterRevoke.status).toBe(401);
  });

  it('exports direct WebM media via multipart upload and streams 200 and 206 Partial Content byte ranges over /api/play/:grant/direct', async () => {
    const { deps, app } = makeClaudeApp();
    const admin = await signedIn(deps, 'admin');

    const fakeWebmBytes = new Uint8Array(256);
    for (let i = 0; i < fakeWebmBytes.length; i += 1) {
      fakeWebmBytes[i] = i;
    }
    const fakeJpegPoster = new TextEncoder().encode('FAKE-JPEG-POSTER-RAIN');

    const form = new FormData();
    form.set('video', new Blob([fakeWebmBytes], { type: 'video/webm' }), 'rain-brief.webm');
    form.set('poster', new Blob([fakeJpegPoster], { type: 'image/jpeg' }), 'poster.jpg');
    form.set(
      'metadata',
      JSON.stringify({
        title: 'Direct WebM Export Proof',
        description: 'Direct recorded canvas export saved straight to Elephant R2.',
        customerName: 'Alan',
        theme: 'warm-stone',
        aspectRatio: '16:9',
        scenes: [
          {
            id: 'sc_1',
            title: 'Direct Capture',
            headline: 'Alan Health Sovereign Proof',
            subtitle: 'Exported directly from Elephant Studio.',
            narration: 'Direct WebM capture stored in Elephant R2.',
            durationSec: 6,
          },
        ],
      }),
    );

    const exportRes = await app.request(`${ORIGIN}/api/v2/gtm/claude/videos/export`, {
      method: 'POST',
      headers: {
        ...csrfHeaders,
        Cookie: admin.cookie,
      },
      body: form,
    });
    expect(exportRes.status).toBe(201);
    const exported = (await exportRes.json()) as {
      ok: boolean;
      videoId: string;
      versionId: string;
      hasDirectMedia: boolean;
      bytesStored: number;
    };
    expect(exported.ok).toBe(true);
    expect(exported.hasDirectMedia).toBe(true);

    // Video detail includes directPlayback + claudeStoryboard
    const detailRes = await call(app, 'GET', `/api/videos/${exported.videoId}`, {
      cookie: admin.cookie,
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      directPlayback?: { available: boolean; contentType: string; size: number; sizeBytes: number };
      claudeStoryboard?: { title: string };
    };
    expect(detail.directPlayback).toEqual({
      available: true,
      contentType: 'video/webm',
      size: 256,
      sizeBytes: 256,
    });
    expect(detail.claudeStoryboard?.title).toBe('Direct WebM Export Proof');

    // Poster preserves image/jpeg content type
    const posterRes = await call(app, 'GET', `/api/videos/${exported.videoId}/poster`, {
      cookie: admin.cookie,
    });
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers.get('content-type')).toBe('image/jpeg');

    // Mint playback grant and stream direct WebM (200 + 206 Partial Content + 416)
    const grantRes = await call(app, 'POST', `/api/videos/${exported.videoId}/playback-grant`, {
      cookie: admin.cookie,
      json: {},
    });
    expect(grantRes.status).toBe(200);
    const { grant } = (await grantRes.json()) as { grant: string };

    const fullDirect = await app.request(`${ORIGIN}/api/play/${grant}/direct`);
    expect(fullDirect.status).toBe(200);
    expect(fullDirect.headers.get('content-type')).toBe('video/webm');
    expect(fullDirect.headers.get('accept-ranges')).toBe('bytes');
    const fullBytes = new Uint8Array(await fullDirect.arrayBuffer());
    expect(fullBytes.byteLength).toBe(256);
    expect(fullBytes[0]).toBe(0);
    expect(fullBytes[255]).toBe(255);

    const partialDirect = await app.request(`${ORIGIN}/api/play/${grant}/direct`, {
      headers: { Range: 'bytes=10-25' },
    });
    expect(partialDirect.status).toBe(206);
    expect(partialDirect.headers.get('content-range')).toBe('bytes 10-25/256');
    expect(partialDirect.headers.get('content-length')).toBe('16');
    const partialBytes = new Uint8Array(await partialDirect.arrayBuffer());
    expect(partialBytes.byteLength).toBe(16);
    expect(partialBytes[0]).toBe(10);
    expect(partialBytes[15]).toBe(25);

    const badRange = await app.request(`${ORIGIN}/api/play/${grant}/direct`, {
      headers: { Range: 'bytes=500-600' },
    });
    expect(badRange.status).toBe(416);

    // Self-test endpoint verifies live MCP initialize + 20 tools + overview
    const selfTestRes = await call(app, 'POST', '/api/v2/gtm/claude/mcp/self-test', {
      cookie: admin.cookie,
      json: {},
    });
    expect(selfTestRes.status).toBe(200);
    const selfTest = (await selfTestRes.json()) as {
      ok: boolean;
      tool_count: number;
      overview_ok: boolean;
    };
    expect(selfTest.ok).toBe(true);
    expect(selfTest.tool_count).toBe(23);
    expect(selfTest.overview_ok).toBe(true);
  });

  it('rejects disabled user tokens on /mcp, supports JSON base64 MP4 export with screening link, and serves MCP resources and prompts', async () => {
    const { deps, app } = makeClaudeApp();
    const admin = await signedIn(deps, 'admin');
    const member = await signedIn(deps, 'member');

    // JSON base64 MP4 export + automatic screening creation
    const mp4Payload = btoa('FAKE-MP4-BYTES-0123456789-RAIN');
    const jsonExportRes = await call(app, 'POST', '/api/v2/gtm/claude/videos/export', {
      cookie: admin.cookie,
      json: {
        title: 'JSON Base64 MP4 Export',
        description: 'Direct MP4 upload with automatic buyer screening.',
        customer_name: 'Spendesk',
        video_base64: mp4Payload,
        video_content_type: 'video/mp4',
        create_screening_for_email: 'thomas@spendesk.example',
      },
    });
    expect(jsonExportRes.status).toBe(201);
    const jsonExport = (await jsonExportRes.json()) as {
      ok: boolean;
      videoId: string;
      hasDirectMedia: boolean;
      screening?: { shareId: string; url: string; recipientEmail: string };
    };
    expect(jsonExport.ok).toBe(true);
    expect(jsonExport.hasDirectMedia).toBe(true);
    expect(jsonExport.screening?.recipientEmail).toBe('thomas@spendesk.example');
    expect(jsonExport.screening?.url).toContain(`${ORIGIN}/s/`);

    // Playback grant serves video/mp4 directly
    const grantRes = await call(app, 'POST', `/api/videos/${jsonExport.videoId}/playback-grant`, {
      cookie: admin.cookie,
      json: {},
    });
    const { grant } = (await grantRes.json()) as { grant: string };
    const mp4Direct = await app.request(`${ORIGIN}/api/play/${grant}/direct`);
    expect(mp4Direct.status).toBe(200);
    expect(mp4Direct.headers.get('content-type')).toBe('video/mp4');

    // Mint token for member, verify resources & prompts, then disable member and verify 401
    const mintRes = await call(app, 'POST', '/api/v2/gtm/claude/tokens', {
      cookie: member.cookie,
      json: { label: 'Member Scoped Token' },
    });
    const { token } = (await mintRes.json()) as { token: string };

    const resList = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'resources/list', params: {} }),
    });
    expect(resList.status).toBe(200);
    const resListBody = (await resList.json()) as { result: { resources: Array<{ uri: string }> } };
    expect(resListBody.result.resources.length).toBeGreaterThanOrEqual(4);

    const resRead = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'resources/read',
        params: { uri: 'elephant://videos/library' },
      }),
    });
    expect(resRead.status).toBe(200);
    const resReadText = await resRead.text();
    expect(resReadText).toContain(jsonExport.videoId);

    const promptGet = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'prompts/get',
        params: {
          name: 'elephant_deal_briefing_video',
          arguments: { customer_name: 'Spendesk' },
        },
      }),
    });
    expect(promptGet.status).toBe(200);
    expect(await promptGet.text()).toContain('Spendesk');

    // Disable the member in SQLite -> token MUST immediately fail closed with 401
    await env.DB.prepare('UPDATE users SET disabled_at = ? WHERE id = ?')
      .bind(BASE_NOW, member.user.id)
      .run();

    const disabledAttempt = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'ping' }),
    });
    expect(disabledAttempt.status).toBe(401);
  });
});
