import { env } from 'cloudflare:test';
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
      'push_subscriptions',
      'trust_subprocessors',
      'trust_artifacts',
      'release_versions',
      'release_channels',
      'pricing_quotes',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  admin = await signedIn(deps, 'admin');
});

describe('Elephant Wave 6: Sales Velocity, Signed Releases, Live Trust Center, Companion & PWA (#41-#45)', () => {
  it('enforces quote approval routing, publishes signed releases with OS auto-detect, serves live Trust Center, runs Companion search & registers PWA push', async () => {
    // #41 Pricing quote with 22% discount -> requires approval before acceptance
    const quoteRes = await req(
      '/api/velocity/quotes',
      {
        method: 'POST',
        body: JSON.stringify({
          accountName: 'GlobalFreight Corp',
          discountPct: 22,
          lineItems: [
            { sku: 'ENT-CORE', name: 'Elephant Enterprise', qty: 1, unitPriceUsd: 100_000, unitCostUsd: 12_000 },
          ],
        }),
      },
      admin.cookie,
    );
    expect(quoteRes.status).toBe(201);
    const { quote } = (await quoteRes.json()) as {
      quote: { id: string; slug: string; approvalStatus: string };
    };
    expect(quote.approvalStatus).toBe('pending_approval');

    // Buyer cannot accept before approval
    const blocked = await req(`/api/public/quotes/${quote.slug}/accept`, {
      method: 'POST',
      body: JSON.stringify({ signerEmail: 'cfo@globalfreight.example' }),
    });
    expect(blocked.status).toBe(409);

    // Admin approves -> buyer accepts
    const approve = await req(
      `/api/velocity/quotes/${quote.id}/approve`,
      { method: 'POST', body: JSON.stringify({ decision: 'approved' }) },
      admin.cookie,
    );
    expect(approve.status).toBe(200);

    const accepted = await req(`/api/public/quotes/${quote.slug}/accept`, {
      method: 'POST',
      body: JSON.stringify({ signerEmail: 'cfo@globalfreight.example' }),
    });
    expect(accepted.status).toBe(200);

    // #42 Signed Release Channel & Version + OS auto-detect
    const chRes = await req(
      '/api/velocity/releases/channels',
      { method: 'POST', body: JSON.stringify({ productName: 'Elephant Desktop Agent', description: 'Signed builds' }) },
      admin.cookie,
    );
    expect(chRes.status).toBe(201);
    const { channel } = (await chRes.json()) as { channel: { id: string; slug: string } };

    const verRes = await req(
      '/api/velocity/releases/versions',
      {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          version: '2.4.0',
          osTarget: 'windows_x64',
          filename: 'Elephant-Setup-2.4.0.exe',
          sha256: 'a'.repeat(64),
          signatureStatus: 'verified',
          sizeBytes: 48_000_000,
          changelogMd: '- Signed Authenticode binary\n- Faster sync',
        }),
      },
      admin.cookie,
    );
    expect(verRes.status).toBe(201);

    const pubRel = await req(`/api/public/releases/${channel.slug}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    });
    expect(pubRel.status).toBe(200);
    const relJson = (await pubRel.json()) as { detectedOs: string; recommended: { version: string } };
    expect(relJson.detectedOs).toBe('windows_x64');
    expect(relJson.recommended.version).toBe('2.4.0');

    // #43 Live Security & Trust Center
    const artRes = await req(
      '/api/velocity/trust/artifacts',
      {
        method: 'POST',
        body: JSON.stringify({
          category: 'soc2',
          title: 'SOC2 Type II Report (2026)',
          summary: 'Zero exceptions audited by AICPA firm.',
          ndaRequired: true,
        }),
      },
      admin.cookie,
    );
    expect(artRes.status).toBe(201);

    const subRes = await req(
      '/api/velocity/trust/subprocessors',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Cloudflare',
          purpose: 'Edge Workers, D1, R2 EU Media Storage',
          region: 'EU',
        }),
      },
      admin.cookie,
    );
    expect(subRes.status).toBe(201);

    const pubTrust = await req('/api/public/trust');
    expect(pubTrust.status).toBe(200);
    const trustJson = (await pubTrust.json()) as { artifacts: unknown[]; subprocessors: unknown[] };
    expect(trustJson.artifacts).toHaveLength(1);
    expect(trustJson.subprocessors).toHaveLength(1);

    // #44 Companion Search API
    const compRes = await req('/api/companion/search?q=', {}, admin.cookie);
    expect(compRes.status).toBe(200);

    // #45 Mobile PWA Web Push Subscription
    const pushRes = await req(
      '/api/velocity/push/subscribe',
      {
        method: 'POST',
        body: JSON.stringify({
          endpoint: 'https://push.example/sub/123',
          p256dh: 'key-pub',
          auth: 'key-auth',
        }),
      },
      admin.cookie,
    );
    expect(pushRes.status).toBe(201);
  });

  it('rejects signed-release checksums that are not 64 hex chars', async () => {
    const chRes = await req(
      '/api/velocity/releases/channels',
      { method: 'POST', body: JSON.stringify({ productName: 'Checksum Gate Agent' }) },
      admin.cookie,
    );
    expect(chRes.status).toBe(201);
    const { channel } = (await chRes.json()) as { channel: { id: string } };

    const bad = await req(
      '/api/velocity/releases/versions',
      {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          version: '9.9.9',
          osTarget: 'linux_x64',
          filename: 'elephant.bin',
          sha256: 'deadbeef',
        }),
      },
      admin.cookie,
    );
    expect(bad.status).toBe(400);
  });
});
