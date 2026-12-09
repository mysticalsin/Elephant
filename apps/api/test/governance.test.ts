import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkersAiRunner } from '../src/deps.js';
import { putRecord } from '../src/gtm-embedded/store.js';
import { call, csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const BASE_NOW = 1_760_000_000_000;
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function grantMemberGtmSections(userId: string, roleId: string): Promise<void> {
  const sections = [
    'videos',
    'shares',
    'gtm.crm',
    'gtm.outreach',
    'gtm.inbox',
    'gtm.agent',
    'gtm.connections',
    'gtm.skills',
  ];
  await env.DB.prepare(
    `INSERT OR IGNORE INTO roles (id, name, system, created_at, updated_at) VALUES (?, ?, 0, ?, ?)`,
  )
    .bind(roleId, `GTM Member ${roleId}`, BASE_NOW, BASE_NOW)
    .run();
  await env.DB.prepare(`DELETE FROM role_sections WHERE role_id = ?`).bind(roleId).run();
  for (const sec of sections) {
    await env.DB.prepare(`INSERT INTO role_sections (role_id, section) VALUES (?, ?)`)
      .bind(roleId, sec)
      .run();
  }
  await env.DB.prepare(`DELETE FROM user_roles WHERE user_id = ?`).bind(userId).run();
  await env.DB.prepare(`INSERT INTO user_roles (user_id, role_id, granted_at) VALUES (?, ?, ?)`)
    .bind(userId, roleId, BASE_NOW)
    .run();
}

function makeGovernanceApp(opts: {
  clockNow?: () => number;
  workersAi?: WorkersAiRunner;
} = {}) {
  const deps = testDeps({
    clock: { now: opts.clockNow ?? (() => BASE_NOW) },
    gtmV2Proxy: {
      embedded: true,
      tenantId: 'local',
      ...(opts.workersAi ? { workersAi: opts.workersAi } : {}),
    },
  });
  return { deps, app: testApp(deps) };
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_roles'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM rate_limits'),
    env.DB.prepare('DELETE FROM users'),
    env.DB.prepare('DELETE FROM roles WHERE system = 0'),
  ]);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta').run().catch(() => undefined);
});

describe('Track A: Backend Governance, Quotas, Kill Switches, Isolation, Circuit Breaker, Backup/Restore', () => {
  it('allows standard members on /ops/my-quota, /ops/health, /ops/flags and blocks non-admins on admin & destructive endpoints', async () => {
    const { deps, app } = makeGovernanceApp();
    const admin = await signedIn(deps, 'admin');
    const member = await signedIn(deps, 'member');

    // Regular member (only default videos/shares sections) can read self ops endpoints
    const myQuotaRes = await call(app, 'GET', '/api/v2/gtm/ops/my-quota', {
      cookie: member.cookie,
    });
    expect(myQuotaRes.status).toBe(200);
    const myQuotaBody = (await myQuotaRes.json()) as {
      ok: boolean;
      quota: { daily_call_limit: number; daily_spend_cap_cents: number; per_minute_limit: number };
    };
    expect(myQuotaBody.ok).toBe(true);
    expect(myQuotaBody.quota.daily_call_limit).toBe(120);
    expect(myQuotaBody.quota.daily_spend_cap_cents).toBe(500);
    expect(myQuotaBody.quota.per_minute_limit).toBe(20);

    const healthRes = await call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: member.cookie });
    expect(healthRes.status).toBe(200);
    const healthBody = (await healthRes.json()) as {
      ok: boolean;
      audit_chain_valid: boolean;
      open_alerts_count: number;
    };
    expect(healthBody.ok).toBe(true);
    expect(healthBody.audit_chain_valid).toBe(true);
    expect(healthBody.open_alerts_count).toBe(0);

    const flagsRes = await call(app, 'GET', '/api/v2/gtm/ops/flags', { cookie: member.cookie });
    expect(flagsRes.status).toBe(200);

    // Non-admin receives strict 403 { error: { code: 'forbidden', message: 'Admin privileges required.' } }
    const adminOnlyCalls = [
      call(app, 'PATCH', '/api/v2/gtm/ops/flags', {
        cookie: member.cookie,
        json: { ai_generation: false },
      }),
      call(app, 'GET', '/api/v2/gtm/ops/quotas', { cookie: member.cookie }),
      call(app, 'PATCH', `/api/v2/gtm/ops/quotas/${member.user.id}`, {
        cookie: member.cookie,
        json: { daily_call_limit: 9999 },
      }),
      call(app, 'GET', '/api/v2/gtm/ops/alerts', { cookie: member.cookie }),
      call(app, 'POST', '/api/v2/gtm/ops/backup', { cookie: member.cookie, json: {} }),
      call(app, 'POST', '/api/v2/gtm/ops/restore', { cookie: member.cookie, json: {} }),
      call(app, 'POST', '/api/v2/gtm/ops/rotate-keys', {
        cookie: member.cookie,
        json: { scope: 'all' },
      }),
    ];
    for (const promise of adminOnlyCalls) {
      const res = await promise;
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: { code: 'forbidden', message: 'Admin privileges required.' },
      });
    }

    // Even a member granted GTM sections is blocked on workspace reset, clear-sample, and AI profile PUT
    await grantMemberGtmSections(member.user.id, 'role_gtm_member_locks');
    for (const [method, path, json] of [
      ['POST', '/api/v2/gtm/workspace/reset', {}],
      ['POST', '/api/v2/gtm/workspace/clear-sample', {}],
      ['PUT', '/api/v2/gtm/ai/profile', { active_provider: 'edge_ai' }],
    ] as const) {
      const res = await call(app, method, path, { cookie: member.cookie, json });
      expect(res.status, path).toBe(403);
    }

    // Admin has higher default quota limits
    const adminQuotaRes = await call(app, 'GET', '/api/v2/gtm/ops/my-quota', {
      cookie: admin.cookie,
    });
    expect(adminQuotaRes.status).toBe(200);
    const adminQuota = (await adminQuotaRes.json()) as {
      quota: { daily_call_limit: number; daily_spend_cap_cents: number; per_minute_limit: number };
    };
    expect(adminQuota.quota.daily_call_limit).toBe(1000);
    expect(adminQuota.quota.daily_spend_cap_cents).toBe(2500);
    expect(adminQuota.quota.per_minute_limit).toBe(60);
  });

  it('enforces per-user daily call limit, 80% warning header & single daily warning alert, spend cap, and per-minute rate limit', async () => {
    const { deps, app } = makeGovernanceApp();
    const admin = await signedIn(deps, 'admin');
    const member = await signedIn(deps, 'member');
    await grantMemberGtmSections(member.user.id, 'role_gtm_member_quota');

    // Admin configures a 5-call daily limit for member
    const patchQuota = await call(app, 'PATCH', `/api/v2/gtm/ops/quotas/${member.user.id}`, {
      cookie: admin.cookie,
      json: {
        user_email: member.user.email,
        daily_call_limit: 5,
        daily_spend_cap_cents: 500,
        per_minute_limit: 20,
      },
    });
    expect(patchQuota.status).toBe(200);

    // Calls 1..3: no warning header
    for (let i = 0; i < 3; i += 1) {
      const res = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: member.cookie,
        json: { prompt: `Brief summary ${i + 1}` },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('X-Elephant-Quota-Warning')).toBeNull();
    }

    // Call 4 (80%): emits warning header + warning alert
    const res4 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
      cookie: member.cookie,
      json: { prompt: 'Brief summary 4' },
    });
    expect(res4.status).toBe(200);
    expect(res4.headers.get('X-Elephant-Quota-Warning')).toBe('80%');

    // Call 5 (100%): still allowed with warning header, no duplicate warning alert
    const res5 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
      cookie: member.cookie,
      json: { prompt: 'Brief summary 5' },
    });
    expect(res5.status).toBe(200);
    expect(res5.headers.get('X-Elephant-Quota-Warning')).toBe('80%');

    // Call 6: blocked with 429 quota_exceeded + critical alert
    const res6 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
      cookie: member.cookie,
      json: { prompt: 'Brief summary 6' },
    });
    expect(res6.status).toBe(429);
    const body6 = (await res6.json()) as { code: string; remaining_calls: number; daily_call_limit: number };
    expect(body6.code).toBe('quota_exceeded');
    expect(body6.remaining_calls).toBe(0);
    expect(body6.daily_call_limit).toBe(5);

    // Verify alerts: 1 quota_warning + 1 critical quota_exceeded
    const alertsRes = await call(app, 'GET', '/api/v2/gtm/ops/alerts', { cookie: admin.cookie });
    expect(alertsRes.status).toBe(200);
    const alertsBody = (await alertsRes.json()) as {
      alerts: Array<{ id: string; kind: string; severity: string; acknowledged: boolean }>;
      open_count: number;
    };
    const warnAlerts = alertsBody.alerts.filter((a) => a.kind === 'quota_warning');
    const critAlerts = alertsBody.alerts.filter((a) => a.kind === 'quota_exceeded');
    expect(warnAlerts).toHaveLength(1);
    expect(critAlerts).toHaveLength(1);
    expect(critAlerts[0]?.severity).toBe('critical');

    // Admin acknowledges the critical alert
    const ackRes = await call(app, 'POST', `/api/v2/gtm/ops/alerts/${critAlerts[0]!.id}/ack`, {
      cookie: admin.cookie,
      json: {},
    });
    expect(ackRes.status).toBe(200);
    const ackBody = (await ackRes.json()) as { alert: { acknowledged: boolean } };
    expect(ackBody.alert.acknowledged).toBe(true);

    // Admin resets usage and sets sliding per-minute limit = 2
    const resetRes = await call(app, 'PATCH', `/api/v2/gtm/ops/quotas/${member.user.id}`, {
      cookie: admin.cookie,
      json: { daily_call_limit: 100, per_minute_limit: 2, reset_usage: true },
    });
    expect(resetRes.status).toBe(200);

    expect(
      (
        await call(app, 'POST', '/api/v2/gtm/ai/generate', {
          cookie: member.cookie,
          json: { prompt: 'Rate test 1' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(app, 'POST', '/api/v2/gtm/ai/generate', {
          cookie: member.cookie,
          json: { prompt: 'Rate test 2' },
        })
      ).status,
    ).toBe(200);

    const rateLimited = await call(app, 'POST', '/api/v2/gtm/ai/generate', {
      cookie: member.cookie,
      json: { prompt: 'Rate test 3' },
    });
    expect(rateLimited.status).toBe(429);
    expect(Number(rateLimited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(((await rateLimited.json()) as { code: string }).code).toBe('rate_limited');
  });

  it('enforces feature kill switches on AI endpoints and public booking/sign/leads POST routes', async () => {
    const { deps, app } = makeGovernanceApp();
    const admin = await signedIn(deps, 'admin');

    // Disable AI + public kill switches
    const flagRes = await call(app, 'PATCH', '/api/v2/gtm/ops/flags', {
      cookie: admin.cookie,
      json: {
        ai_generation: false,
        public_booking: false,
        public_sign: false,
        public_leads: false,
      },
    });
    expect(flagRes.status).toBe(200);

    // AI endpoints must fail closed with 503 feature_disabled
    const aiComplete = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
      cookie: admin.cookie,
      json: { prompt: 'Hello' },
    });
    expect(aiComplete.status).toBe(503);
    expect(((await aiComplete.json()) as { code: string }).code).toBe('feature_disabled');

    const chatRes = await call(app, 'POST', '/api/v2/gtm/agent/chat', {
      cookie: admin.cookie,
      json: { message: 'Summarize deals' },
    });
    expect(chatRes.status).toBe(503);

    const landingGen = await call(app, 'POST', '/api/v2/gtm/landings/generate', {
      cookie: admin.cookie,
      json: { target_company: 'Acme' },
    });
    expect(landingGen.status).toBe(503);

    // Public booking POST blocked (503)
    const pubBook = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
      method: 'POST',
      headers: { ...csrfHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attendee_name: 'Jane Doe',
        attendee_email: 'jane@acme.io',
        start_at: new Date(BASE_NOW + 3_600_000).toISOString(),
      }),
    });
    expect(pubBook.status).toBe(503);

    // Public sign complete POST blocked (503)
    const pubSign = await app.request(
      `${ORIGIN}/api/public/sign/rain_northwind_order_demo_2026/complete`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consent_accepted: true,
          signature_data_url: TINY_PNG_DATA_URL,
          signature_type: 'drawn',
          field_values: {},
        }),
      },
    );
    expect(pubSign.status).toBe(503);

    // Public studio landing lead POST blocked (503)
    const pubLead = await app.request(
      `${ORIGIN}/api/public/studio-landings/rain-northwind-cloud/lead`,
      {
        method: 'POST',
        headers: { ...csrfHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Alex',
          email: 'alex@acme.io',
        }),
      },
    );
    expect(pubLead.status).toBe(503);
  });

  it('enforces owner-level isolation across agent_chat, workspace_docs, workspace_tasks, sign_envelopes, and studio_landings', async () => {
    const { deps, app } = makeGovernanceApp();
    const admin = await signedIn(deps, 'admin');
    const alice = await signedIn(deps, 'member');
    const bob = await signedIn(deps, 'member');
    await grantMemberGtmSections(alice.user.id, 'role_gtm_alice');
    await grantMemberGtmSections(bob.user.id, 'role_gtm_bob');

    // 1. agent_chat isolation
    const aliceChatPost = await call(app, 'POST', '/api/v2/gtm/agent/chat', {
      cookie: alice.cookie,
      json: { message: 'Private Alice pipeline note' },
    });
    expect(aliceChatPost.status).toBe(200);

    const bobChatGet = await call(app, 'GET', '/api/v2/gtm/agent/chat', { cookie: bob.cookie });
    expect(bobChatGet.status).toBe(200);
    const bobMsgs = ((await bobChatGet.json()) as { messages: unknown[] }).messages;
    expect(bobMsgs).toHaveLength(0);

    const aliceChatGet = await call(app, 'GET', '/api/v2/gtm/agent/chat', { cookie: alice.cookie });
    const aliceMsgs = ((await aliceChatGet.json()) as { messages: Array<{ owner_user_id?: string }> }).messages;
    expect(aliceMsgs.length).toBeGreaterThanOrEqual(2);
    expect(aliceMsgs.every((m) => m.owner_user_id === alice.user.id)).toBe(true);

    // 2. workspace_docs isolation
    const docCreate = await call(app, 'POST', '/api/v2/gtm/macro/docs', {
      cookie: alice.cookie,
      json: { title: 'Alice Private Memo', content_md: '# Secret' },
    });
    expect(docCreate.status).toBe(201);
    const doc = (await docCreate.json()) as { id: string; owner_user_id: string };
    expect(doc.owner_user_id).toBe(alice.user.id);

    expect((await call(app, 'GET', `/api/v2/gtm/macro/docs/${doc.id}`, { cookie: bob.cookie })).status).toBe(403);
    expect(
      (
        await call(app, 'PATCH', `/api/v2/gtm/macro/docs/${doc.id}`, {
          cookie: bob.cookie,
          json: { title: 'Tampered' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(app, 'POST', `/api/v2/gtm/macro/docs/${doc.id}/ai-assist`, {
          cookie: bob.cookie,
          json: { prompt: 'Summarize' },
        })
      ).status,
    ).toBe(403);
    expect((await call(app, 'DELETE', `/api/v2/gtm/macro/docs/${doc.id}`, { cookie: bob.cookie })).status).toBe(403);
    // Admin can access Alice's doc
    expect((await call(app, 'GET', `/api/v2/gtm/macro/docs/${doc.id}`, { cookie: admin.cookie })).status).toBe(200);

    // 3. workspace_tasks isolation
    const taskCreate = await call(app, 'POST', '/api/v2/gtm/macro/tasks', {
      cookie: alice.cookie,
      json: { title: 'Alice Private Task' },
    });
    expect(taskCreate.status).toBe(201);
    const task = (await taskCreate.json()) as { id: string; owner_user_id: string };
    expect(task.owner_user_id).toBe(alice.user.id);
    expect(
      (
        await call(app, 'PATCH', `/api/v2/gtm/macro/tasks/${task.id}`, {
          cookie: bob.cookie,
          json: { status: 'done' },
        })
      ).status,
    ).toBe(403);
    expect((await call(app, 'DELETE', `/api/v2/gtm/macro/tasks/${task.id}`, { cookie: bob.cookie })).status).toBe(403);

    // 4. sign_envelopes isolation
    const envCreate = await call(app, 'POST', '/api/v2/gtm/sign/envelopes', {
      cookie: alice.cookie,
      json: { title: 'Alice Draft NDA', template_kind: 'nda' },
    });
    expect(envCreate.status).toBe(201);
    const envelope = ((await envCreate.json()) as { envelope: { id: string; owner_user_id: string } }).envelope;
    expect(envelope.owner_user_id).toBe(alice.user.id);
    expect(
      (await call(app, 'GET', `/api/v2/gtm/sign/envelopes/${envelope.id}`, { cookie: bob.cookie })).status,
    ).toBe(403);
    expect(
      (
        await call(app, 'PATCH', `/api/v2/gtm/sign/envelopes/${envelope.id}`, {
          cookie: bob.cookie,
          json: { title: 'Hijacked' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(app, 'POST', `/api/v2/gtm/sign/envelopes/${envelope.id}/draft-ai`, {
          cookie: bob.cookie,
          json: { instructions: 'Rewrite' },
        })
      ).status,
    ).toBe(403);

    // 5. studio_landings isolation
    const landCreate = await call(app, 'POST', '/api/v2/gtm/landings', {
      cookie: alice.cookie,
      json: { slug: 'alice-private-draft', title: 'Alice Draft Landing', status: 'draft' },
    });
    expect(landCreate.status).toBe(201);
    const landing = (await landCreate.json()) as { id: string; owner_user_id: string };
    expect(landing.owner_user_id).toBe(alice.user.id);
    expect(
      (await call(app, 'GET', `/api/v2/gtm/landings/${landing.id}`, { cookie: bob.cookie })).status,
    ).toBe(403);
    expect(
      (
        await call(app, 'PATCH', `/api/v2/gtm/landings/${landing.id}`, {
          cookie: bob.cookie,
          json: { title: 'Hijacked' },
        })
      ).status,
    ).toBe(403);
    expect(
      (await call(app, 'DELETE', `/api/v2/gtm/landings/${landing.id}`, { cookie: bob.cookie })).status,
    ).toBe(403);
  });

  it('opens provider circuit breaker after 3 consecutive failures within 60s, emits critical alert, and recovers after 30s', async () => {
    let nowMs = BASE_NOW;
    let shouldFail = true;
    let providerCalls = 0;

    const flakyWorkersAi: WorkersAiRunner = {
      async run() {
        providerCalls += 1;
        if (shouldFail) throw new Error('Simulated upstream GPU failure');
        return { response: 'Recovered AI completion output.' };
      },
    };

    const { deps, app } = makeGovernanceApp({
      clockNow: () => nowMs,
      workersAi: flakyWorkersAi,
    });
    const admin = await signedIn(deps, 'admin');

    // 3 consecutive failing requests open the workers_ai circuit breaker
    for (let i = 0; i < 3; i += 1) {
      nowMs += 5_000;
      const res = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: admin.cookie,
        json: { prompt: `Failure probe ${i}`, model: '@cf/meta/llama-3.1-8b-instruct' },
      });
      expect(res.status).toBe(200); // Falls back cleanly to deterministic synthesis
    }
    expect(providerCalls).toBe(3);

    // 4th call within 30s cooldown MUST NOT hit flakyWorkersAi because circuit is open
    nowMs += 5_000;
    const duringOpen = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
      cookie: admin.cookie,
      json: { prompt: 'While open', model: '@cf/meta/llama-3.1-8b-instruct' },
    });
    expect(duringOpen.status).toBe(200);
    expect(providerCalls).toBe(3);

    // Health shows open circuit and critical alert emitted
    const health = (await (await call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: admin.cookie })).json()) as {
      circuit_breakers: Array<{ provider: string; state: string }>;
      open_alerts_count: number;
    };
    expect(health.circuit_breakers.find((c) => c.provider === 'workers_ai')?.state).toBe('open');
    expect(health.open_alerts_count).toBeGreaterThanOrEqual(1);

    // Advance past 30s cooldown, flip provider healthy -> half_open probe closes circuit
    nowMs += 31_000;
    shouldFail = false;
    const recovered = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
      cookie: admin.cookie,
      json: { prompt: 'Recovery probe', model: '@cf/meta/llama-3.1-8b-instruct' },
    });
    expect(recovered.status).toBe(200);
    expect(providerCalls).toBe(4);

    const healthAfter = (await (await call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: admin.cookie })).json()) as {
      circuit_breakers: Array<{ provider: string; state: string }>;
    };
    expect(healthAfter.circuit_breakers.find((c) => c.provider === 'workers_ai')?.state).toBe('closed');
  });

  it('exports SHA-256 verified backups with remote_api_key redacted, rejects tampered restores, restores atomically, and rotates keys', async () => {
    const { deps, app } = makeGovernanceApp();
    const admin = await signedIn(deps, 'admin');

    // Initialize tenant tables via a normal call
    expect((await call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: admin.cookie })).status).toBe(200);

    // Plant an ai_profiles row containing a raw remote_api_key + an active mcp_key + linkedin_token
    await putRecord(env.DB, 'local', 'ai_profiles', 'default', {
      id: 'default',
      active_provider: 'edge_ai',
      local_url: 'http://localhost:1234/v1',
      remote_url: 'https://llm.example.com/v1',
      default_model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      temperature: 0.4,
      fallback_to_edge: true,
      has_remote_key: true,
      remote_api_key: 'sk-super-secret-live-key',
      updated_at: new Date(BASE_NOW).toISOString(),
    });
    await putRecord(env.DB, 'local', 'linkedin_tokens', 'ltok_test_1', {
      id: 'ltok_test_1',
      tenant_id: 'local',
      user_id: admin.user.id,
      user_email: admin.user.email,
      token_prefix: 'elbr_test...',
      token_hash: 'a'.repeat(64),
      created_at: new Date(BASE_NOW).toISOString(),
      revoked_at: null,
      last_seen_at: null,
      extension_version: null,
      browser_agent: null,
    });
    await call(app, 'POST', '/api/v2/gtm/agent/mcp-keys', {
      cookie: admin.cookie,
      json: { name: 'CI Agent Key' },
    });

    // 1. Export verified SHA-256 backup
    const backupRes = await call(app, 'POST', '/api/v2/gtm/ops/backup', {
      cookie: admin.cookie,
      json: {},
    });
    expect(backupRes.status).toBe(200);
    const backup = (await backupRes.json()) as {
      schema_version: string;
      tenant_id: string;
      sha256: string;
      counts: { records: number; meta: number; audit: number };
      records: Array<{ collection: string; id: string; data_json: string }>;
      meta: Array<{ key: string; value: string }>;
      audit: Array<Record<string, unknown>>;
    };
    expect(backup.schema_version).toBe('elephant-backup-v1');
    expect(backup.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(backup)).not.toContain('sk-super-secret-live-key');

    // 2. Tamper check: mutating a record fails with 400 checksum_mismatch
    const tampered = {
      ...backup,
      records: backup.records.map((r, i) =>
        i === 0 ? { ...r, data_json: '{"tampered":true}' } : r,
      ),
    };
    const tamperRes = await call(app, 'POST', '/api/v2/gtm/ops/restore', {
      cookie: admin.cookie,
      json: tampered,
    });
    expect(tamperRes.status).toBe(400);
    expect(((await tamperRes.json()) as { code: string }).code).toBe('checksum_mismatch');

    // 3. Dry-run restore succeeds without mutating DB
    const createAfter = await call(app, 'POST', '/api/v2/gtm/crm/companies', {
      cookie: admin.cookie,
      json: { name: 'Post-Backup Ephemeral Corp' },
    });
    expect(createAfter.status).toBe(201);

    const dryRunRes = await call(app, 'POST', '/api/v2/gtm/ops/restore', {
      cookie: admin.cookie,
      json: { ...backup, dry_run: true },
    });
    expect(dryRunRes.status).toBe(200);
    expect(((await dryRunRes.json()) as { dry_run: boolean; verified: boolean }).dry_run).toBe(true);

    const companiesBeforeRestore = await (
      await call(app, 'GET', '/api/v2/gtm/crm/companies', { cookie: admin.cookie })
    ).text();
    expect(companiesBeforeRestore).toContain('Post-Backup Ephemeral Corp');

    // 4. Real restore reverts state atomically and keeps audit chain valid
    const restoreRes = await call(app, 'POST', '/api/v2/gtm/ops/restore', {
      cookie: admin.cookie,
      json: backup,
    });
    expect(restoreRes.status).toBe(200);
    expect(((await restoreRes.json()) as { restored: boolean }).restored).toBe(true);

    const companiesAfterRestore = await (
      await call(app, 'GET', '/api/v2/gtm/crm/companies', { cookie: admin.cookie })
    ).text();
    expect(companiesAfterRestore).not.toContain('Post-Backup Ephemeral Corp');

    const healthAfterRestore = (await (
      await call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: admin.cookie })
    ).json()) as { audit_chain_valid: boolean };
    expect(healthAfterRestore.audit_chain_valid).toBe(true);

    // 5. Key rotation revokes linkedin_tokens, mcp_keys, and clears remote_ai_key
    const rotateRes = await call(app, 'POST', '/api/v2/gtm/ops/rotate-keys', {
      cookie: admin.cookie,
      json: { scope: 'all' },
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as {
      revoked_linkedin_tokens: number;
      revoked_mcp_keys: number;
      cleared_ai_profiles: number;
    };
    expect(rotated.revoked_linkedin_tokens).toBeGreaterThanOrEqual(1);
    expect(rotated.revoked_mcp_keys).toBeGreaterThanOrEqual(1);
    expect(rotated.cleared_ai_profiles).toBeGreaterThanOrEqual(1);

    const profileAfterRotate = (await (
      await call(app, 'GET', '/api/v2/gtm/ai/profile', { cookie: admin.cookie })
    ).json()) as { has_remote_key: boolean };
    expect(profileAfterRotate.has_remote_key).toBe(false);
  });
});
