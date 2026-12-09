import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkersAiRunner } from '../src/deps.js';
import { call, csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const FIXED_MONDAY_MS = Date.UTC(2026, 11, 7, 10, 0, 0);
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const MEMBER_GTM_SECTIONS = [
  'gtm.crm',
  'gtm.outreach',
  'gtm.inbox',
  'gtm.agent',
  'gtm.connections',
  'gtm.skills',
  'gtm.analytics',
  'shares',
] as const;

async function resetTables(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records'),
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit'),
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta'),
    env.DB.prepare('DELETE FROM user_roles'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM rate_limits'),
    env.DB.prepare('DELETE FROM audit_log'),
    env.DB.prepare('DELETE FROM users'),
    env.DB.prepare('DELETE FROM roles WHERE system = 0'),
  ]);
}

async function grantMemberGtmSections(
  userId: string,
  roleId = 'role_gtm_member_full',
): Promise<void> {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO roles (id, name, system, created_at, updated_at) VALUES (?, ?, 0, ?, ?)`,
  )
    .bind(roleId, `Test Member GTM (${roleId})`, FIXED_MONDAY_MS, FIXED_MONDAY_MS)
    .run();
  await env.DB.prepare('DELETE FROM role_sections WHERE role_id = ?').bind(roleId).run();
  for (const section of MEMBER_GTM_SECTIONS) {
    await env.DB.prepare('INSERT INTO role_sections (role_id, section) VALUES (?, ?)')
      .bind(roleId, section)
      .run();
  }
  await env.DB.prepare('DELETE FROM user_roles WHERE user_id = ?').bind(userId).run();
  await env.DB.prepare('INSERT INTO user_roles (user_id, role_id, granted_at) VALUES (?, ?, ?)')
    .bind(userId, roleId, FIXED_MONDAY_MS)
    .run();
}

function makeGovernanceApp(opts: { workersAi?: WorkersAiRunner; nowRef?: { now: number } } = {}) {
  const clockRef = opts.nowRef ?? { now: FIXED_MONDAY_MS };
  const deps = testDeps({
    clock: { now: () => clockRef.now },
    gtmV2Proxy: {
      embedded: true,
      tenantId: 'local',
      ...(opts.workersAi ? { workersAi: opts.workersAi } : {}),
    },
  });
  const app = testApp(deps);
  return { app, deps, clockRef };
}

function extractCode(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const rec = body as Record<string, unknown>;
  if (typeof rec['code'] === 'string') return rec['code'];
  if (rec['error'] && typeof rec['error'] === 'object') {
    const nested = rec['error'] as Record<string, unknown>;
    if (typeof nested['code'] === 'string') return nested['code'];
  }
  if (typeof rec['error'] === 'string') return rec['error'];
  return '';
}

beforeEach(async () => {
  await resetTables();
});

describe(
  'Elephant Security Governance, Multi-Account Isolation, Quotas, Kill-Switches & DR',
  { timeout: 30_000 },
  () => {
    it('enforces strict admin-only RBAC on ops, workspace reset, and AI profile mutations while permitting member self-ops reads', async () => {
      const { app, deps } = makeGovernanceApp();
      const admin = await signedIn(deps, 'admin');
      const member = await signedIn(deps, 'member');
      await grantMemberGtmSections(member.user.id);

      // Non-admin member CAN read self-ops health, quota, and flags
      const [healthRes, myQuotaRes, flagsRes] = await Promise.all([
        call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: member.cookie }),
        call(app, 'GET', '/api/v2/gtm/ops/my-quota', { cookie: member.cookie }),
        call(app, 'GET', '/api/v2/gtm/ops/flags', { cookie: member.cookie }),
      ]);
      expect(healthRes.status).toBe(200);
      expect(myQuotaRes.status).toBe(200);
      expect(flagsRes.status).toBe(200);

      // Non-admin member MUST receive 403 on all admin governance & destructive routes
      const forbiddenChecks: Array<{ method: string; path: string; json?: unknown }> = [
        { method: 'PATCH', path: '/api/v2/gtm/ops/flags', json: { ai_generation: false } },
        { method: 'GET', path: '/api/v2/gtm/ops/quotas' },
        {
          method: 'PATCH',
          path: `/api/v2/gtm/ops/quotas/${member.user.id}`,
          json: { daily_call_limit: 9999 },
        },
        { method: 'GET', path: '/api/v2/gtm/ops/alerts' },
        { method: 'POST', path: '/api/v2/gtm/ops/alerts/alt_fake/ack', json: {} },
        { method: 'POST', path: '/api/v2/gtm/ops/backup', json: {} },
        { method: 'POST', path: '/api/v2/gtm/ops/restore', json: { dry_run: true } },
        { method: 'POST', path: '/api/v2/gtm/ops/rotate-keys', json: { scope: 'all' } },
        { method: 'POST', path: '/api/v2/gtm/workspace/reset', json: {} },
        { method: 'POST', path: '/api/v2/gtm/workspace/clear-sample', json: {} },
        {
          method: 'PUT',
          path: '/api/v2/gtm/ai/profile',
          json: { active_provider: 'edge_ai', temperature: 0.3 },
        },
      ];

      for (const check of forbiddenChecks) {
        const res = await call(app, check.method, check.path, {
          cookie: member.cookie,
          ...(check.json !== undefined ? { json: check.json } : {}),
        });
        expect(res.status, `${check.method} ${check.path}`).toBe(403);
      }

      // Admin succeeds on PUT /ai/profile and GET /ai/profile never exposes raw remote_api_key
      const adminPutProfile = await call(app, 'PUT', '/api/v2/gtm/ai/profile', {
        cookie: admin.cookie,
        json: {
          active_provider: 'edge_ai',
          remote_api_key: 'sk-test-never-echoed-secret-key-9999999999',
          temperature: 0.25,
        },
      });
      expect(adminPutProfile.status).toBe(200);
      const getProfile = await call(app, 'GET', '/api/v2/gtm/ai/profile', { cookie: admin.cookie });
      expect(getProfile.status).toBe(200);
      const profileText = await getProfile.text();
      expect(profileText).not.toContain('sk-test-never-echoed');
      expect(profileText).not.toContain('remote_api_key');
    });

    it('enforces cross-member record ownership and per-user agent_chat & LinkedIn bridge isolation', async () => {
      const { app, deps } = makeGovernanceApp();
      const memberA = await signedIn(deps, 'member');
      const memberB = await signedIn(deps, 'member');
      await grantMemberGtmSections(memberA.user.id, 'role_gtm_member_a');
      await grantMemberGtmSections(memberB.user.id, 'role_gtm_member_b');

      // Member A creates doc, task, envelope, studio landing, and private agent_chat message
      const docRes = await call(app, 'POST', '/api/v2/gtm/macro/docs', {
        cookie: memberA.cookie,
        json: { title: 'Member A Confidential Playbook', content_md: 'Private playbook A.' },
      });
      expect(docRes.status).toBe(201);
      const doc = (await docRes.json()) as { id: string };

      const taskRes = await call(app, 'POST', '/api/v2/gtm/macro/tasks', {
        cookie: memberA.cookie,
        json: { title: 'Member A Private Task', priority: 'high' },
      });
      expect(taskRes.status).toBe(201);
      const task = (await taskRes.json()) as { id: string };

      const envRes = await call(app, 'POST', '/api/v2/gtm/sign/envelopes', {
        cookie: memberA.cookie,
        json: {
          title: 'Member A Order Form',
          template_kind: 'order_form',
          company_name: 'Member A Prospect',
        },
      });
      expect(envRes.status).toBe(201);
      const envPayload = (await envRes.json()) as { envelope: { id: string } };

      const landingRes = await call(app, 'POST', '/api/v2/gtm/landings', {
        cookie: memberA.cookie,
        json: {
          slug: 'member-a-private-brief',
          title: 'Member A Landing',
          target_company: 'Member A Prospect',
        },
      });
      expect(landingRes.status).toBe(201);
      const landing = (await landingRes.json()) as { id: string };

      const chatARes = await call(app, 'POST', '/api/v2/gtm/agent/chat', {
        cookie: memberA.cookie,
        json: { message: 'Private strategy directive ALPHA-7721 for Account A only.' },
      });
      expect([200, 201]).toContain(chatARes.status);

      // Member B CANNOT edit or delete Member A's doc, task, envelope, or studio landing
      expect(
        (
          await call(app, 'PATCH', `/api/v2/gtm/macro/docs/${doc.id}`, {
            cookie: memberB.cookie,
            json: { title: 'Hijacked Doc' },
          })
        ).status,
      ).toBe(403);
      expect(
        (await call(app, 'DELETE', `/api/v2/gtm/macro/docs/${doc.id}`, { cookie: memberB.cookie }))
          .status,
      ).toBe(403);

      expect(
        (
          await call(app, 'PATCH', `/api/v2/gtm/macro/tasks/${task.id}`, {
            cookie: memberB.cookie,
            json: { title: 'Hijacked Task' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call(app, 'DELETE', `/api/v2/gtm/macro/tasks/${task.id}`, {
            cookie: memberB.cookie,
          })
        ).status,
      ).toBe(403);

      expect(
        (
          await call(app, 'PATCH', `/api/v2/gtm/sign/envelopes/${envPayload.envelope.id}`, {
            cookie: memberB.cookie,
            json: { title: 'Hijacked Envelope' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call(app, 'DELETE', `/api/v2/gtm/sign/envelopes/${envPayload.envelope.id}`, {
            cookie: memberB.cookie,
          })
        ).status,
      ).toBe(403);

      expect(
        (
          await call(app, 'PATCH', `/api/v2/gtm/landings/${landing.id}`, {
            cookie: memberB.cookie,
            json: { title: 'Hijacked Landing' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call(app, 'DELETE', `/api/v2/gtm/landings/${landing.id}`, {
            cookie: memberB.cookie,
          })
        ).status,
      ).toBe(403);

      // Member B CANNOT read Member A's private agent_chat messages
      const chatListA = await call(app, 'GET', '/api/v2/gtm/agent/chat', {
        cookie: memberA.cookie,
      });
      const chatListB = await call(app, 'GET', '/api/v2/gtm/agent/chat', {
        cookie: memberB.cookie,
      });
      expect(chatListA.status).toBe(200);
      expect(chatListB.status).toBe(200);
      expect(await chatListA.text()).toContain('ALPHA-7721');
      expect(await chatListB.text()).not.toContain('ALPHA-7721');

      // LinkedIn per-user isolation: Member B pairing (rotate: true) MUST NOT revoke Member A's token
      const pairA = await call(app, 'POST', '/api/v2/gtm/linkedin/bridge/pair', {
        cookie: memberA.cookie,
        json: { rotate: true },
      });
      expect(pairA.status).toBe(201);
      const { token: tokenA } = (await pairA.json()) as { token: string };

      const pairB = await call(app, 'POST', '/api/v2/gtm/linkedin/bridge/pair', {
        cookie: memberB.cookie,
        json: { rotate: true },
      });
      expect(pairB.status).toBe(201);
      const { token: tokenB } = (await pairB.json()) as { token: string };
      expect(tokenA).not.toBe(tokenB);

      const pollAAfterPairB = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true }),
      });
      expect(pollAAfterPairB.status).toBe(200);

      // Sync private LinkedIn conversation under Member A's token -> invisible to Member B
      const syncA = await app.request(`${ORIGIN}/bridge/linkedin/result`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          op: 'conversations',
          status: 200,
          body: JSON.stringify({
            included: [
              {
                entityUrn: 'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAUserA,2-PrivateA99)',
                lastActivityAt: FIXED_MONDAY_MS,
                read: false,
                conversationParticipants: [
                  {
                    hostIdentityUrn: 'urn:li:fsd_profile:ACoAAClientA',
                    participantType: {
                      member: {
                        firstName: { text: 'Nora' },
                        lastName: { text: 'PrivateA99' },
                        headline: { text: 'VP Engineering' },
                        profileUrl: 'https://www.linkedin.com/in/nora-private-a99',
                      },
                    },
                  },
                ],
                messages: [
                  {
                    entityUrn: 'urn:li:msg_message:priv_a99',
                    deliveredAt: FIXED_MONDAY_MS,
                    body: { text: 'Confidential DM marker PRIVATE_LI_A99' },
                    sender: { hostIdentityUrn: 'urn:li:fsd_profile:ACoAAClientA' },
                  },
                ],
              },
            ],
          }),
        }),
      });
      expect(syncA.status).toBe(200);

      const convsA = await call(app, 'GET', '/api/v2/gtm/linkedin/conversations', {
        cookie: memberA.cookie,
      });
      const convsB = await call(app, 'GET', '/api/v2/gtm/linkedin/conversations', {
        cookie: memberB.cookie,
      });
      expect(convsA.status).toBe(200);
      expect(convsB.status).toBe(200);
      expect(await convsA.text()).toContain('PRIVATE_LI_A99');
      expect(await convsB.text()).not.toContain('PRIVATE_LI_A99');

      // Member B revoking all of their own tokens leaves Member A's token working
      const revokeB = await call(app, 'POST', '/api/v2/gtm/linkedin/bridge/revoke', {
        cookie: memberB.cookie,
        json: {},
      });
      expect(revokeB.status).toBe(200);

      const pollBAfterRevoke = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${tokenB}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionPresent: true }),
      });
      expect(pollBAfterRevoke.status).toBe(401);

      const pollAAfterRevokeB = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${tokenA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionPresent: true }),
      });
      expect(pollAAfterRevokeB.status).toBe(200);
    });

    it('enforces per-user AI quota cap with 80% warning header, ops_alerts, and 100% hard 429 before invoking AI provider', async () => {
      let providerCalls = 0;
      const workersAi: WorkersAiRunner = {
        async run() {
          providerCalls += 1;
          return { response: `Grounded edge response #${providerCalls}` };
        },
      };

      const { app, deps } = makeGovernanceApp({ workersAi });
      const admin = await signedIn(deps, 'admin');
      const member = await signedIn(deps, 'member');
      await grantMemberGtmSections(member.user.id);

      const patchQuota = await call(app, 'PATCH', `/api/v2/gtm/ops/quotas/${member.user.id}`, {
        cookie: admin.cookie,
        json: { daily_call_limit: 5, daily_spend_cap_cents: 500, reset_usage: true },
      });
      expect(patchQuota.status).toBe(200);

      // Calls 1..3: below 80%, no warning header
      for (let i = 1; i <= 3; i += 1) {
        const res = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
          cookie: member.cookie,
          json: { prompt: `Quota test call ${i}`, max_tokens: 128 },
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('X-Elephant-Quota-Warning')).toBeNull();
      }

      // Call 4 (4/5 = 80%): succeeds with X-Elephant-Quota-Warning: 80%
      const call4 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: member.cookie,
        json: { prompt: 'Quota test call 4', max_tokens: 128 },
      });
      expect(call4.status).toBe(200);
      expect(call4.headers.get('X-Elephant-Quota-Warning')).toBe('80%');

      // Call 5 (5/5 = 100%): last allowed call
      const call5 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: member.cookie,
        json: { prompt: 'Quota test call 5', max_tokens: 128 },
      });
      expect(call5.status).toBe(200);
      expect(providerCalls).toBe(5);

      // Call 6: hard 429 quota_exceeded BEFORE invoking workersAi.run
      const call6 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: member.cookie,
        json: { prompt: 'Quota test call 6 (must be blocked)', max_tokens: 128 },
      });
      expect(call6.status).toBe(429);
      expect(extractCode(await call6.json())).toBe('quota_exceeded');
      expect(providerCalls).toBe(5);

      // Verify ops_alerts recorded both warning and exceeded alerts
      const alertsRes = await call(app, 'GET', '/api/v2/gtm/ops/alerts', { cookie: admin.cookie });
      expect(alertsRes.status).toBe(200);
      const { alerts } = (await alertsRes.json()) as {
        alerts: Array<{ kind: string; severity: string; actor_id: string | null }>;
      };
      expect(alerts.some((a) => a.kind === 'quota_warning' && a.severity === 'warning')).toBe(true);
      expect(alerts.some((a) => a.kind === 'quota_exceeded' && a.severity === 'critical')).toBe(
        true,
      );
    });

    it('opens the AI provider circuit breaker after 3 failures, emits a critical ops_alert, and falls back with zero 500s', async () => {
      let providerInvocations = 0;
      const failingAi: WorkersAiRunner = {
        async run() {
          providerInvocations += 1;
          throw new Error('Simulated external AI upstream 503 outage');
        },
      };

      const { app, deps } = makeGovernanceApp({ workersAi: failingAi });
      const admin = await signedIn(deps, 'admin');

      // 3 consecutive failures open the circuit while returning graceful 200 fallbacks (zero 500s)
      for (let i = 1; i <= 3; i += 1) {
        const res = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
          cookie: admin.cookie,
          json: { prompt: `Circuit failure probe ${i}`, max_tokens: 128 },
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { content: string };
        expect(body.content.length).toBeGreaterThan(0);
      }

      const invocationsAfterThree = providerInvocations;
      expect(invocationsAfterThree).toBeGreaterThanOrEqual(3);

      // Circuit is now OPEN and a critical alert was emitted
      const healthRes = await call(app, 'GET', '/api/v2/gtm/ops/health', { cookie: admin.cookie });
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as {
        circuit_breakers: Array<{ provider: string; state: string }>;
      };
      expect(
        health.circuit_breakers.some((cb) => cb.provider === 'workers_ai' && cb.state === 'open'),
      ).toBe(true);

      const alertsRes = await call(app, 'GET', '/api/v2/gtm/ops/alerts', { cookie: admin.cookie });
      expect(alertsRes.status).toBe(200);
      const { alerts } = (await alertsRes.json()) as {
        alerts: Array<{ kind: string; severity: string }>;
      };
      expect(
        alerts.some((a) => a.kind === 'provider_circuit_opened' && a.severity === 'critical'),
      ).toBe(true);

      // 4th call bypasses broken provider immediately (providerInvocations does NOT increase) and still returns 200
      const call4 = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: admin.cookie,
        json: { prompt: 'Circuit open probe 4', max_tokens: 128 },
      });
      expect(call4.status).toBe(200);
      expect(providerInvocations).toBe(invocationsAfterThree);
    });

    it('exports SHA-256 backup, rejects 1-char tamper with 400, and fully recovers deleted/mutated records on live restore', async () => {
      const { app, deps } = makeGovernanceApp();
      const admin = await signedIn(deps, 'admin');

      // Create sentinel records to verify full recovery
      const createDoc = await call(app, 'POST', '/api/v2/gtm/macro/docs', {
        cookie: admin.cookie,
        json: {
          title: 'DR Sentinel Runbook',
          content_md: 'Original verified content DR-SENTINEL-9000.',
        },
      });
      expect(createDoc.status).toBe(201);
      const doc = (await createDoc.json()) as { id: string; title: string };

      const createCompany = await call(app, 'POST', '/api/v2/gtm/crm/companies', {
        cookie: admin.cookie,
        json: { name: 'Sentinel Recovery SAS', domain: 'sentinel-recovery.example' },
      });
      expect(createCompany.status).toBe(201);
      const company = (await createCompany.json()) as { id: string; name: string };

      // Export verified backup
      const backupRes = await call(app, 'POST', '/api/v2/gtm/ops/backup', {
        cookie: admin.cookie,
        json: {},
      });
      expect(backupRes.status).toBe(200);
      const backup = (await backupRes.json()) as {
        ok: boolean;
        schema_version: string;
        tenant_id: string;
        sha256: string;
        counts: { records: number; meta: number; audit: number };
        records: Array<{
          collection: string;
          id: string;
          data_json: string;
          is_sample: number;
          created_at: string;
          updated_at: string;
        }>;
        meta: Array<{ key: string; value: string }>;
        audit: Array<Record<string, unknown>>;
      };
      expect(backup.ok).toBe(true);
      expect(backup.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(backup.counts.records).toBeGreaterThan(0);

      // Delete doc and mutate company
      const delDoc = await call(app, 'DELETE', `/api/v2/gtm/macro/docs/${doc.id}`, {
        cookie: admin.cookie,
      });
      expect(delDoc.status).toBe(200);
      expect(
        (await call(app, 'GET', `/api/v2/gtm/macro/docs/${doc.id}`, { cookie: admin.cookie }))
          .status,
      ).toBe(404);

      const mutateCompany = await call(app, 'PATCH', `/api/v2/gtm/crm/companies/${company.id}`, {
        cookie: admin.cookie,
        json: { name: 'MUTATED CORRUPTED CORP' },
      });
      expect(mutateCompany.status).toBe(200);

      // Tamper 1 char -> 400 checksum_mismatch
      const tampered = JSON.parse(JSON.stringify(backup)) as typeof backup;
      tampered.records[0]!.data_json = `${tampered.records[0]!.data_json} `;
      const tamperRes = await call(app, 'POST', '/api/v2/gtm/ops/restore', {
        cookie: admin.cookie,
        json: { ...tampered, dry_run: true },
      });
      expect(tamperRes.status).toBe(400);
      expect(extractCode(await tamperRes.json())).toBe('checksum_mismatch');

      // Dry-run restore succeeds without mutating live DB
      const dryRunRes = await call(app, 'POST', '/api/v2/gtm/ops/restore', {
        cookie: admin.cookie,
        json: { ...backup, dry_run: true },
      });
      expect(dryRunRes.status).toBe(200);
      expect(await dryRunRes.json()).toMatchObject({ ok: true, dry_run: true, restored: false });
      expect(
        (await call(app, 'GET', `/api/v2/gtm/macro/docs/${doc.id}`, { cookie: admin.cookie }))
          .status,
      ).toBe(404);

      // Live restore recovers deleted doc and original company name 100%
      const restoreRes = await call(app, 'POST', '/api/v2/gtm/ops/restore', {
        cookie: admin.cookie,
        json: { ...backup, dry_run: false },
      });
      expect(restoreRes.status).toBe(200);
      expect(await restoreRes.json()).toMatchObject({ ok: true, dry_run: false, restored: true });

      const recoveredDocRes = await call(app, 'GET', `/api/v2/gtm/macro/docs/${doc.id}`, {
        cookie: admin.cookie,
      });
      expect(recoveredDocRes.status).toBe(200);
      const recoveredDoc = (await recoveredDocRes.json()) as { title: string; content_md: string };
      expect(recoveredDoc.title).toBe('DR Sentinel Runbook');
      expect(recoveredDoc.content_md).toContain('DR-SENTINEL-9000');

      const recoveredCoRes = await call(app, 'GET', `/api/v2/gtm/crm/companies/${company.id}`, {
        cookie: admin.cookie,
      });
      expect(recoveredCoRes.status).toBe(200);
      expect((await recoveredCoRes.json()) as { name: string }).toMatchObject({
        name: 'Sentinel Recovery SAS',
      });

      const auditVerify = await call(app, 'GET', '/api/v2/gtm/audit/verify', {
        cookie: admin.cookie,
      });
      expect(auditVerify.status).toBe(200);
      expect(await auditVerify.json()).toMatchObject({ verified: true });
    });

    it('enforces instant 503 feature_disabled kill-switches and immediate recovery across all 5 guarded surfaces', async () => {
      const { app, deps } = makeGovernanceApp();
      const admin = await signedIn(deps, 'admin');

      // Seed workspace and fetch valid booking slot & sign envelope fields upfront
      const slotsRes = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
        headers: { 'CF-Connecting-IP': '198.51.100.70' },
      });
      expect(slotsRes.status).toBe(200);
      const { slots } = (await slotsRes.json()) as { slots: Array<{ start_at: string }> };
      const slotStart = slots[0]!.start_at;

      const signToken = 'rain_northwind_order_demo_2026';
      const signGet = await app.request(`${ORIGIN}/api/public/sign/${signToken}`);
      expect(signGet.status).toBe(200);
      const signData = (await signGet.json()) as {
        fields_for_signer: Array<{ id: string; kind: string }>;
      };
      const fieldValues: Record<string, string | boolean> = {};
      for (const f of signData.fields_for_signer) {
        if (f.kind === 'checkbox') fieldValues[f.id] = true;
        else if (f.kind === 'date') fieldValues[f.id] = '2026-12-08';
        else if (f.kind === 'signature' || f.kind === 'initials')
          fieldValues[f.id] = TINY_PNG_DATA_URL;
        else fieldValues[f.id] = 'VP Platform Engineering';
      }

      const pairRes = await call(app, 'POST', '/api/v2/gtm/linkedin/bridge/pair', {
        cookie: admin.cookie,
        json: { rotate: true },
      });
      expect(pairRes.status).toBe(201);
      const { token: liToken } = (await pairRes.json()) as { token: string };

      const setFlag = async (flag: string, value: boolean) => {
        const res = await call(app, 'PATCH', '/api/v2/gtm/ops/flags', {
          cookie: admin.cookie,
          json: { [flag]: value },
        });
        expect(res.status).toBe(200);
      };

      // 1. ai_generation
      await setFlag('ai_generation', false);
      const aiOff = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: admin.cookie,
        json: { prompt: 'Disabled check', max_tokens: 64 },
      });
      expect(aiOff.status).toBe(503);
      expect(extractCode(await aiOff.json())).toBe('feature_disabled');
      await setFlag('ai_generation', true);
      const aiOn = await call(app, 'POST', '/api/v2/gtm/ai/complete', {
        cookie: admin.cookie,
        json: { prompt: 'Recovered check', max_tokens: 64 },
      });
      expect(aiOn.status).toBe(200);

      // 2. linkedin_bridge
      await setFlag('linkedin_bridge', false);
      const liOff = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${liToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionPresent: true }),
      });
      expect(liOff.status).toBe(503);
      expect(extractCode(await liOff.json())).toBe('feature_disabled');
      await setFlag('linkedin_bridge', true);
      const liOn = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${liToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionPresent: true }),
      });
      expect(liOn.status).toBe(200);

      // 3. public_booking
      await setFlag('public_booking', false);
      const bookingPayload = {
        attendee_name: 'Claire Moreau',
        attendee_email: 'claire.moreau@qonto.example',
        start_at: slotStart,
        timezone: 'Europe/Paris',
        video_provider: 'google_meet',
      };
      const bookOff = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
        method: 'POST',
        headers: {
          ...csrfHeaders,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.71',
        },
        body: JSON.stringify(bookingPayload),
      });
      expect(bookOff.status).toBe(503);
      expect(extractCode(await bookOff.json())).toBe('feature_disabled');
      await setFlag('public_booking', true);
      const bookOn = await app.request(`${ORIGIN}/api/public/book/founders-discovery`, {
        method: 'POST',
        headers: {
          ...csrfHeaders,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.72',
        },
        body: JSON.stringify(bookingPayload),
      });
      expect(bookOn.status).toBe(201);

      // 4. public_leads
      await setFlag('public_leads', false);
      const leadPayload = {
        name: 'Elena Rostova',
        email: 'elena.rostova@veridian.example',
        company: 'Veridian Ops',
        role: 'CTO',
        note: 'Kill switch recovery test.',
      };
      const leadOff = await app.request(
        `${ORIGIN}/api/public/studio-landings/rain-northwind-cloud/lead`,
        {
          method: 'POST',
          headers: {
            ...csrfHeaders,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.73',
          },
          body: JSON.stringify(leadPayload),
        },
      );
      expect(leadOff.status).toBe(503);
      expect(extractCode(await leadOff.json())).toBe('feature_disabled');
      await setFlag('public_leads', true);
      const leadOn = await app.request(
        `${ORIGIN}/api/public/studio-landings/rain-northwind-cloud/lead`,
        {
          method: 'POST',
          headers: {
            ...csrfHeaders,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.74',
          },
          body: JSON.stringify(leadPayload),
        },
      );
      expect(leadOn.status).toBe(201);

      // 5. public_sign
      await setFlag('public_sign', false);
      const signPayload = {
        consent_accepted: true,
        signature_data_url: TINY_PNG_DATA_URL,
        signature_type: 'drawn',
        typed_name: 'Clara Lindqvist',
        field_values: fieldValues,
      };
      const signOff = await app.request(`${ORIGIN}/api/public/sign/${signToken}/complete`, {
        method: 'POST',
        headers: {
          ...csrfHeaders,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.75',
        },
        body: JSON.stringify(signPayload),
      });
      expect(signOff.status).toBe(503);
      expect(extractCode(await signOff.json())).toBe('feature_disabled');
      await setFlag('public_sign', true);
      const signOn = await app.request(`${ORIGIN}/api/public/sign/${signToken}/complete`, {
        method: 'POST',
        headers: {
          ...csrfHeaders,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.76',
        },
        body: JSON.stringify(signPayload),
      });
      expect(signOn.status).toBe(200);
    });

    it('revokes active LinkedIn bridge tokens immediately upon emergency POST /ops/rotate-keys', async () => {
      const { app, deps } = makeGovernanceApp();
      const admin = await signedIn(deps, 'admin');

      const pairRes = await call(app, 'POST', '/api/v2/gtm/linkedin/bridge/pair', {
        cookie: admin.cookie,
        json: { rotate: true },
      });
      expect(pairRes.status).toBe(201);
      const { token } = (await pairRes.json()) as { token: string };

      const pollBefore = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionPresent: true }),
      });
      expect(pollBefore.status).toBe(200);

      const rotateRes = await call(app, 'POST', '/api/v2/gtm/ops/rotate-keys', {
        cookie: admin.cookie,
        json: { scope: 'linkedin_tokens' },
      });
      expect(rotateRes.status).toBe(200);
      const rotated = (await rotateRes.json()) as { ok: boolean; revoked_linkedin_tokens: number };
      expect(rotated.ok).toBe(true);
      expect(rotated.revoked_linkedin_tokens).toBeGreaterThanOrEqual(1);

      const pollAfter = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
        method: 'POST',
        headers: {
          Origin: EXT_ORIGIN,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionPresent: true }),
      });
      expect(pollAfter.status).toBe(401);
    });

    it('enforces LinkedIn bridge per-token rate limit with HTTP 429 rate_limited and Retry-After', async () => {
      const { app, deps } = makeGovernanceApp();
      const admin = await signedIn(deps, 'admin');

      const pairRes = await call(app, 'POST', '/api/v2/gtm/linkedin/bridge/pair', {
        cookie: admin.cookie,
        json: { rotate: true },
      });
      expect(pairRes.status).toBe(201);
      const { token } = (await pairRes.json()) as { token: string };

      let rateLimitedResponse: Response | null = null;
      let okCount = 0;

      for (let i = 0; i < 65; i += 1) {
        const res = await app.request(`${ORIGIN}/bridge/linkedin/poll`, {
          method: 'POST',
          headers: {
            Origin: EXT_ORIGIN,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.90',
          },
          body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true }),
        });
        if (res.status === 429) {
          rateLimitedResponse = res;
          break;
        }
        expect(res.status).toBe(200);
        okCount += 1;
      }

      expect(okCount).toBe(60);
      expect(rateLimitedResponse).not.toBeNull();
      expect(rateLimitedResponse!.status).toBe(429);
      expect(Number(rateLimitedResponse!.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(extractCode(await rateLimitedResponse!.json())).toBe('rate_limited');
    }, 30_000);
  },
);
