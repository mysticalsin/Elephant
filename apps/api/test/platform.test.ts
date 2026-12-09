import { env } from 'cloudflare:test';
import { signWebhookPayload } from '@vision/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const deps = testDeps();
const app = testApp(deps);

let admin: { cookie: string; user: { id: string; email: string } };

function req(path: string, init: RequestInit = {}, cookie?: string) {
  const writes = init.method && init.method !== 'GET' && init.method !== 'HEAD';
  return app.request(`${ORIGIN}${path}`, {
    ...init,
    headers: {
      ...(writes ? csrfHeaders : {}),
      ...(writes ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers ?? {}),
    },
  });
}

beforeAll(async () => {
  await env.DB.batch(
    [
      'studio_versions',
      'studio_comments',
      'studio_templates',
      'lifecycle_policies',
      'tenant_plans',
      'file_scans',
      'webhook_deliveries',
      'platform_webhooks',
      'tenant_domains',
      'tenants',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
});

describe('Elephant Wave 7: Platform Moat, Ecosystem & Scale (#46-#50)', () => {
  it('provisions multi-tenant white-label domains, serves JSON-RPC 2.0 MCP tools, signs HMAC webhooks, runs YARA provenance scans, sets quotas/lifecycle & runs Studio Marketplace/Versions', async () => {
    // #46 Multi-Tenant SaaS + Custom White-Label Domain
    const tRes = await req(
      '/api/admin/platform/tenants',
      { method: 'POST', body: JSON.stringify({ name: 'Mantu Enterprise', plan: 'enterprise', primaryDomain: 'deals.mantu.com' }) },
      admin.cookie,
    );
    expect(tRes.status).toBe(201);
    const { tenant } = (await tRes.json()) as { tenant: { id: string } };

    const dRes = await req(
      '/api/admin/platform/domains',
      { method: 'POST', body: JSON.stringify({ tenantId: tenant.id, hostname: 'deals.mantu.com' }) },
      admin.cookie,
    );
    expect(dRes.status).toBe(201);
    const { domain, dns } = (await dRes.json()) as {
      domain: { id: string };
      dns: { verificationTxt: { value: string } };
    };
    expect(dns.verificationTxt.value).toContain('elephant-verify=');

    const vRes = await req(`/api/admin/platform/domains/${domain.id}/verify`, { method: 'POST', body: '{}' }, admin.cookie);
    expect(vRes.status).toBe(200);

    // #47 Signed Webhook Bus (secret sealed at rest via shareLinkKey)
    const whRes = await req(
      '/api/admin/platform/webhooks',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'RevOps Event Bus',
          targetUrl: 'https://hooks.revops.example/elephant',
          events: ['deal.heat.high', 'nda.signed'],
        }),
      },
      admin.cookie,
    );
    expect(whRes.status).toBe(201);
    const { webhook, signingSecret } = (await whRes.json()) as {
      webhook: { id: string; secretHex: string };
      signingSecret: string;
    };
    expect(webhook.secretHex).toBe('[REDACTED]');
    expect(signingSecret).toMatch(/^[a-f0-9]{64}$/);

    const storedHook = await env.DB.prepare('SELECT secret_hex FROM platform_webhooks WHERE id = ?')
      .bind(webhook.id)
      .first<{ secret_hex: string }>();
    expect(storedHook?.secret_hex.startsWith('enc:')).toBe(true);
    expect(storedHook?.secret_hex).not.toContain(signingSecret);

    const whTest = await req(`/api/admin/platform/webhooks/${webhook.id}/test`, { method: 'POST', body: '{}' }, admin.cookie);
    expect(whTest.status).toBe(200);
    const whJson = (await whTest.json()) as {
      delivery: { payloadJson: { timestamp: number; [k: string]: unknown } };
      signatureHeader: string;
    };
    expect(whJson.signatureHeader).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
    const expectedSig = await signWebhookPayload(
      signingSecret,
      Math.floor(whJson.delivery.payloadJson.timestamp / 1000),
      JSON.stringify(whJson.delivery.payloadJson),
    );
    expect(whJson.signatureHeader).toBe(expectedSig);

    // #47 Bidirectional JSON-RPC 2.0 MCP Server
    const mcpList = await req(
      '/api/mcp',
      { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) },
      admin.cookie,
    );
    expect(mcpList.status).toBe(200);
    const listJson = (await mcpList.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toContain('create_deal_room');

    const mcpCall = await req(
      '/api/mcp',
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'create_deal_room',
            arguments: { title: 'MCP Auto Room', accountName: 'Agentic Corp', accountDomain: 'agentic.example' },
          },
        }),
      },
      admin.cookie,
    );
    expect(mcpCall.status).toBe(200);
    const callJson = (await mcpCall.json()) as { result: { content: Array<{ text: string }> } };
    expect(callJson.result.content[0]?.text).toContain('/room/');

    // #48 YARA/EICAR Malware & File Provenance Scan
    const eicarB64 = btoa('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
    const scanRes = await req(
      '/api/admin/platform/scans',
      { method: 'POST', body: JSON.stringify({ filename: 'eicar-test.txt', sampleContentBase64: eicarB64 }) },
      admin.cookie,
    );
    expect(scanRes.status).toBe(201);
    const { scan } = (await scanRes.json()) as { scan: { verdict: string; yaraMatchesJson: string[] } };
    expect(scan.verdict).toBe('quarantined');
    expect(scan.yaraMatchesJson).toContain('EICAR_TEST_SIGNATURE');

    // #49 Lifecycle Policy
    const lcRes = await req(
      '/api/admin/platform/lifecycle',
      { method: 'POST', body: JSON.stringify({ name: 'Archive 90d Docs', targetKind: 'documents', archiveAfterDays: 90, deleteAfterDays: 365 }) },
      admin.cookie,
    );
    expect(lcRes.status).toBe(201);

    // #50 Collaborative Block Studio Templates, Comments & Immutable Versions
    const mkRes = await req('/api/studio/marketplace', {}, admin.cookie);
    expect(mkRes.status).toBe(200);
    const mkJson = (await mkRes.json()) as { builtin: unknown[] };
    expect(mkJson.builtin).toHaveLength(4);

    const cmRes = await req(
      '/api/studio/comments',
      { method: 'POST', body: JSON.stringify({ targetId: 'room-1', blockId: 'roi', body: 'Verified Q4 payback math.' }) },
      admin.cookie,
    );
    expect(cmRes.status).toBe(201);

    const verRes = await req(
      '/api/studio/versions',
      { method: 'POST', body: JSON.stringify({ targetId: 'room-1', summary: 'Executive Q4 snapshot', snapshot: { blocks: ['hero', 'roi'] } }) },
      admin.cookie,
    );
    expect(verRes.status).toBe(201);

    // Full Admin Platform Overview
    const ovRes = await req('/api/admin/platform/overview', {}, admin.cookie);
    expect(ovRes.status).toBe(200);
  });

  it('fails closed when shareLinkKey is not configured for webhook creation or sealed webhook test dispatch', async () => {
    // Create a sealed webhook first while shareLinkKey is configured.
    const createRes = await req(
      '/api/admin/platform/webhooks',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Sealed Hook',
          targetUrl: 'https://hooks.revops.example/sealed',
          events: ['deal.heat.high'],
        }),
      },
      admin.cookie,
    );
    expect(createRes.status).toBe(201);
    const { webhook } = (await createRes.json()) as { webhook: { id: string } };

    const unconfiguredDeps = testDeps({
      config: {
        ...deps.config,
        secrets: { ...deps.config.secrets, shareLinkKey: '' },
      },
    });
    const unconfiguredApp = testApp(unconfiguredDeps);

    const createBlocked = await unconfiguredApp.request(`${ORIGIN}/api/admin/platform/webhooks`, {
      method: 'POST',
      headers: {
        ...csrfHeaders,
        'Content-Type': 'application/json',
        Cookie: admin.cookie,
      },
      body: JSON.stringify({
        name: 'Blocked Hook',
        targetUrl: 'https://hooks.revops.example/blocked',
        events: ['deal.heat.high'],
      }),
    });
    expect(createBlocked.status).toBe(503);

    const testBlocked = await unconfiguredApp.request(
      `${ORIGIN}/api/admin/platform/webhooks/${webhook.id}/test`,
      {
        method: 'POST',
        headers: {
          ...csrfHeaders,
          'Content-Type': 'application/json',
          Cookie: admin.cookie,
        },
        body: '{}',
      },
    );
    expect(testBlocked.status).toBe(503);
  });
});
