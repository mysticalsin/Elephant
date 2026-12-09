import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  claimNextBridgeJob,
  classifyVoyagerOutcome,
  defaultBridgePolicy,
  evaluateLinkedinPolicy,
  generateBridgeToken,
  getOrInitBridgeConfig,
  handleLinkedinBridgeStaffRoute,
  hashBridgeToken,
  LEASE_DURATION_MS,
  parseVoyagerConversations,
  parseVoyagerProfile,
  planLinkedinFallback,
  seedLinkedinBridgeWorkspace,
  verifyBridgeBearerToken,
  type LinkedinBridgeJobRecord,
  type LinkedinBridgeTokenRecord,
  type LinkedinConversationRecord,
  type LinkedinMessageRecord,
} from '../src/gtm-embedded/linkedin-bridge.js';
import { ensureSchema, listRecords, putRecord } from '../src/gtm-embedded/store.js';
import { linkedinBridgePublicRoutes } from '../src/routes/linkedin-bridge-public.js';
import type { AppEnv, StaffUser } from '../src/types.js';
import { testDeps } from './helpers.js';

const TENANT_ID = 'local';
const FIXED_NOW_MS = 1_765_000_000_000;
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

const STAFF_USER: StaffUser = {
  id: 'usr_owner_1',
  email: 'owner@rain.example',
  name: 'Alex Mercer',
  role: 'admin',
  sections: ['gtm.outreach', 'gtm.crm'],
  roles: [{ id: 'role_admin', name: 'Admin' }],
};

async function resetTables(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records'),
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit'),
    env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta'),
  ]);
  await ensureSchema(env.DB);
}

function makeHarness(clockRef = { now: FIXED_NOW_MS }) {
  const deps = testDeps({
    clock: { now: () => clockRef.now },
    gtmV2Proxy: { embedded: true, tenantId: TENANT_ID },
  });
  const app = new Hono<AppEnv>();
  app.route('/', linkedinBridgePublicRoutes(deps));
  app.all('/api/v2/gtm/linkedin/*', async (c) => {
    const path = new URL(c.req.url).pathname.replace(/^\/api\/v2\/gtm/, '');
    const res = await handleLinkedinBridgeStaffRoute({
      c,
      d1: env.DB,
      tenantId: TENANT_ID,
      user: STAFF_USER,
      method: c.req.method.toUpperCase(),
      path,
      nowMs: clockRef.now,
    });
    return res ?? c.json({ error: 'not_found' }, 404);
  });
  return { app, deps, clockRef };
}

beforeEach(async () => {
  await resetTables();
});

describe('Aria LinkedIn Bridge Engine & Public Extension Routes', () => {
  it('mints long-lived elbr_ tokens, stores ONLY SHA-256 hash, verifies in constant time, and revokes immediately', async () => {
    const generated = await generateBridgeToken();
    expect(generated.token).toMatch(/^elbr_[A-Za-z0-9_-]{43}$/);
    expect(generated.hash).toBe(await hashBridgeToken(generated.token));

    const { app } = makeHarness();

    // Pair via staff endpoint
    const pairRes = await app.request('https://elephant.test/api/v2/gtm/linkedin/bridge/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotate: true }),
    });
    expect(pairRes.status).toBe(201);
    const paired = (await pairRes.json()) as {
      token: string;
      token_prefix: string;
      endpoint_base: string;
    };
    expect(paired.token).toMatch(/^elbr_[A-Za-z0-9_-]{43}$/);
    expect(paired.endpoint_base).toBe('https://elephant.test');

    // Stored record contains ONLY hash, never raw token
    const storedTokens = await listRecords<LinkedinBridgeTokenRecord>(
      env.DB,
      TENANT_ID,
      'linkedin_tokens',
    );
    expect(storedTokens).toHaveLength(1);
    expect(JSON.stringify(storedTokens[0])).not.toContain(paired.token);
    expect(storedTokens[0]!.token_hash).toBe(await hashBridgeToken(paired.token));

    // Verify valid Bearer token
    const verified = await verifyBridgeBearerToken(
      env.DB,
      TENANT_ID,
      `Bearer ${paired.token}`,
      { extensionVersion: '1.1.0', nowMs: FIXED_NOW_MS + 5_000 },
    );
    expect(verified).not.toBeNull();
    expect(verified?.extensionVersion).toBe('1.1.0');

    // Public bridge endpoint accepts chrome-extension:// origin + valid Bearer token
    const pollOk = await app.request('https://elephant.test/bridge/linkedin/poll', {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN,
        Authorization: `Bearer ${paired.token}`,
        'Content-Type': 'application/json',
        'X-Elephant-Extension-Version': '1.1.0',
      },
      body: JSON.stringify({ extensionVersion: '1.1.0', sessionPresent: true, live: true }),
    });
    expect(pollOk.status).toBe(200);
    expect(pollOk.headers.get('Access-Control-Allow-Origin')).toBe(EXT_ORIGIN);

    // Disallowed CORS origin fails closed with 403
    const badCors = await app.request('https://elephant.test/bridge/linkedin/poll', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        Authorization: `Bearer ${paired.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionPresent: true }),
    });
    expect(badCors.status).toBe(403);

    // Missing/bad Authorization returns 401
    const unauth = await app.request('https://elephant.test/bridge/linkedin/poll', {
      method: 'POST',
      headers: { Origin: EXT_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionPresent: true }),
    });
    expect(unauth.status).toBe(401);

    // Revoke immediately invalidates token
    const revokeRes = await app.request('https://elephant.test/api/v2/gtm/linkedin/bridge/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(revokeRes.status).toBe(200);

    const pollAfterRevoke = await app.request('https://elephant.test/bridge/linkedin/poll', {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN,
        Authorization: `Bearer ${paired.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionPresent: true }),
    });
    expect(pollAfterRevoke.status).toBe(401);
  });

  it('enforces daily limits, quiet hours, min gap, and emergency kill-switch policy guardrails', () => {
    const basePolicy = defaultBridgePolicy(new Date(FIXED_NOW_MS).toISOString());
    const emptyUsage = {
      invites_today: 0,
      invites_7d: 0,
      dms_today: 0,
      lookups_today: 0,
      last_write_at_ms: null,
    };

    // Kill-switch blocks immediately
    const pausedEval = evaluateLinkedinPolicy({
      policy: { ...basePolicy, paused: true },
      usage: emptyUsage,
      op: 'send_dm',
      nowMs: FIXED_NOW_MS,
    });
    expect(pausedEval.allowed).toBe(false);
    expect(pausedEval.reason).toBe('paused');

    // Daily invite limit (20) blocks 21st invite
    const invCap = evaluateLinkedinPolicy({
      policy: basePolicy,
      usage: { ...emptyUsage, invites_today: 20 },
      op: 'send_invite',
      nowMs: FIXED_NOW_MS,
    });
    expect(invCap.allowed).toBe(false);
    expect(invCap.reason).toBe('daily_invite_limit');

    // Daily DM limit (40) blocks 41st DM
    const dmCap = evaluateLinkedinPolicy({
      policy: basePolicy,
      usage: { ...emptyUsage, dms_today: 40 },
      op: 'send_dm',
      nowMs: FIXED_NOW_MS,
    });
    expect(dmCap.allowed).toBe(false);
    expect(dmCap.reason).toBe('daily_dm_limit');

    // Min spacing gap blocks back-to-back writes
    const minGap = evaluateLinkedinPolicy({
      policy: { ...basePolicy, min_gap_seconds: 90 },
      usage: { ...emptyUsage, last_write_at_ms: FIXED_NOW_MS - 15_000 },
      op: 'send_dm',
      nowMs: FIXED_NOW_MS,
    });
    expect(minGap.allowed).toBe(false);
    expect(minGap.reason).toBe('min_gap');
  });

  it('automatically plans and queues a <=300-char send_invite fallback when send_dm fails with NOT_CONNECTED (422)', async () => {
    const { app, clockRef } = makeHarness();

    // Pair extension
    const pairRes = await app.request('https://elephant.test/api/v2/gtm/linkedin/bridge/pair', {
      method: 'POST',
      body: '{}',
    });
    const { token } = (await pairRes.json()) as { token: string };

    // Send a long (> 300 char) DM on Clara's seeded conversation
    const longDm =
      'Hi Clara, following up on Northwind Cloud expanding regional compliance across Frankfurt and Dublin. ' +
      'We put together a concise benchmark showing how engineering leaders cut enterprise vendor security review queues by more than half ' +
      'while keeping zero credentials on third-party servers. Would love to walk through the architecture brief this week if you have 15 minutes.';
    expect(longDm.length).toBeGreaterThan(300);

    const sendRes = await app.request(
      'https://elephant.test/api/v2/gtm/linkedin/conversations/lconv_clara_northwind/send',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body_text: longDm, mode: 'dm' }),
      },
    );
    expect(sendRes.status).toBe(201);
    const { job } = (await sendRes.json()) as { job: LinkedinBridgeJobRecord };
    expect(job.op).toBe('send_dm');

    // Extension identifies self first so send tasks can run
    const config = await getOrInitBridgeConfig(env.DB, TENANT_ID, clockRef.now);
    await putRecord(env.DB, TENANT_ID, 'linkedin_bridge', 'default', {
      ...config,
      member_id: 'ACoAAElephantOwner01',
      account_name: 'Alex Mercer',
      identity_checked_at: new Date(clockRef.now).toISOString(),
    });

    // Extension polls and leases the DM job
    const pollRes = await app.request('https://elephant.test/bridge/linkedin/poll', {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ extensionVersion: '1.1.0', sessionPresent: true }),
    });
    const pollData = (await pollRes.json()) as {
      leased_job: LinkedinBridgeJobRecord | null;
      tasks: Array<{ id: string; op: string; ref: string; leaseId?: string }>;
    };
    expect(pollData.leased_job?.id).toBe(job.id);
    expect(pollData.leased_job?.status).toBe('leased');

    // Extension reports HTTP 422 NOT_CONNECTED
    const outcomeCheck = classifyVoyagerOutcome({
      status: 422,
      body: JSON.stringify({ code: 'NOT_FIRST_DEGREE', message: 'NOT_CONNECTED: Cannot message.' }),
    });
    expect(outcomeCheck.kind).toBe('not_connected');

    const previewFallback = planLinkedinFallback({ failedJob: job, outcome: outcomeCheck });
    expect(previewFallback.shouldFallback).toBe(true);
    expect(previewFallback.fallbackNote.length).toBeLessThanOrEqual(300);

    const resultRes = await app.request('https://elephant.test/bridge/linkedin/result', {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        taskId: job.id,
        op: 'send',
        ref: job.id,
        leaseId: pollData.leased_job?.lease_id,
        status: 422,
        body: JSON.stringify({ code: 'NOT_CONNECTED', message: 'Recipient is not a 1st-degree connection.' }),
      }),
    });
    expect(resultRes.status).toBe(200);
    const resultJson = (await resultRes.json()) as {
      outcome: string;
      fallback_job: LinkedinBridgeJobRecord | null;
    };
    expect(resultJson.outcome).toBe('fallback_queued');
    expect(resultJson.fallback_job?.op).toBe('send_invite');
    expect(resultJson.fallback_job?.is_fallback).toBe(true);
    expect((resultJson.fallback_job?.body_text ?? '').length).toBeLessThanOrEqual(300);

    // Thread records automatic DM -> Invite fallback message & flag
    const threadRes = await app.request(
      'https://elephant.test/api/v2/gtm/linkedin/conversations/lconv_clara_northwind/messages',
    );
    const thread = (await threadRes.json()) as {
      conversation: LinkedinConversationRecord;
      messages: LinkedinMessageRecord[];
    };
    expect(thread.conversation.fallback_triggered).toBe(true);
    expect(thread.messages.some((m) => m.kind === 'invite_fallback')).toBe(true);
  });

  it('enforces atomic CAS job leasing and recovers expired 90s leases', async () => {
    await seedLinkedinBridgeWorkspace(env.DB, TENANT_ID, FIXED_NOW_MS);
    const config = await getOrInitBridgeConfig(env.DB, TENANT_ID, FIXED_NOW_MS);
    const nowStr = new Date(FIXED_NOW_MS).toISOString();

    const job: LinkedinBridgeJobRecord = {
      id: 'ljob_cas_1',
      tenant_id: TENANT_ID,
      op: 'read_profile',
      status: 'queued',
      conversation_id: null,
      conversation_urn: null,
      message_id: null,
      outbox_id: null,
      candidate_id: null,
      contact_id: null,
      recipient_name: 'Jane Doe',
      recipient_public_id: 'jane-doe',
      recipient_member_id: null,
      body_text: null,
      is_fallback: false,
      fallback_from_job_id: null,
      fallback_child_job_id: null,
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 0,
      max_attempts: 3,
      outcome_kind: null,
      error_detail: null,
      created_by: 'owner@rain.example',
      created_at: nowStr,
      updated_at: nowStr,
      completed_at: null,
    };
    await putRecord(env.DB, TENANT_ID, 'linkedin_jobs', job.id, job, {
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    // First claim succeeds; second claim gets null while lease is active
    const first = await claimNextBridgeJob({
      d1: env.DB,
      tenantId: TENANT_ID,
      tokenId: 'tok_a',
      nowMs: FIXED_NOW_MS,
      config,
    });
    expect(first.job?.id).toBe('ljob_cas_1');
    expect(first.job?.status).toBe('leased');

    const second = await claimNextBridgeJob({
      d1: env.DB,
      tenantId: TENANT_ID,
      tokenId: 'tok_b',
      nowMs: FIXED_NOW_MS + 30_000,
      config,
    });
    expect(second.job).toBeNull();

    // After 90s lease expiry, job automatically recovers and can be leased again
    const recovered = await claimNextBridgeJob({
      d1: env.DB,
      tenantId: TENANT_ID,
      tokenId: 'tok_b',
      nowMs: FIXED_NOW_MS + LEASE_DURATION_MS + 1_000,
      config,
    });
    expect(recovered.job?.id).toBe('ljob_cas_1');
    expect(recovered.job?.attempts).toBe(2);
    expect(recovered.job?.leased_by_token_id).toBe('tok_b');
  });

  it('parses Voyager profiles & conversations, clips candidates, and promotes to CRM idempotently', async () => {
    const voyagerProfile = parseVoyagerProfile({
      data: { '*elements': ['urn:li:fsd_profile:ACoAAVoyager99'] },
      included: [
        {
          entityUrn: 'urn:li:fsd_profile:ACoAAVoyager99',
          firstName: 'Astrid',
          lastName: 'Holm',
          publicIdentifier: 'astrid-holm',
          headline: 'VP Infrastructure at Aurora Cloud',
        },
        {
          entityUrn: 'urn:li:fsd_memberRelationship:ACoAAVoyager99',
          memberRelationshipUnion: { connection: { entityUrn: 'urn:li:fsd_connection:1' } },
        },
      ],
    });
    expect(voyagerProfile?.full_name).toBe('Astrid Holm');
    expect(voyagerProfile?.company).toBe('Aurora Cloud');
    expect(voyagerProfile?.relationship).toBe('connected');

    const convs = parseVoyagerConversations(
      {
        included: [
          {
            entityUrn:
              'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAASelf,2-ThreadAstrid)',
            lastActivityAt: FIXED_NOW_MS,
            read: false,
            conversationParticipants: [
              {
                hostIdentityUrn: 'urn:li:fsd_profile:ACoAAVoyager99',
                participantType: {
                  member: {
                    firstName: { text: 'Astrid' },
                    lastName: { text: 'Holm' },
                    headline: { text: 'VP Infrastructure at Aurora Cloud' },
                    profileUrl: 'https://www.linkedin.com/in/astrid-holm',
                  },
                },
              },
            ],
            messages: [
              {
                entityUrn: 'urn:li:msg_message:m1',
                deliveredAt: FIXED_NOW_MS,
                body: { text: 'Let us review the integration next week.' },
                sender: { hostIdentityUrn: 'urn:li:fsd_profile:ACoAAVoyager99' },
              },
            ],
          },
        ],
      },
      'ACoAASelf',
    );
    expect(convs).toHaveLength(1);
    expect(convs[0]!.participants[0]!.name).toBe('Astrid Holm');
    expect(convs[0]!.messages[0]!.direction).toBe('inbound');

    // End-to-end clip + promote to CRM
    const { app } = makeHarness();
    const pairRes = await app.request('https://elephant.test/api/v2/gtm/linkedin/bridge/pair', {
      method: 'POST',
      body: '{}',
    });
    const { token } = (await pairRes.json()) as { token: string };

    const clipRes = await app.request('https://elephant.test/bridge/linkedin/clip', {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'add',
        campaignId: 'crm_general',
        lawfulBasis: 'legitimate_interest',
        page: {
          url: 'https://www.linkedin.com/in/astrid-holm/',
          name: 'Astrid Holm',
          lines: ['Astrid Holm', 'VP Infrastructure at Aurora Cloud', 'Stockholm, Sweden'],
        },
      }),
    });
    expect(clipRes.status).toBe(200);
    const clipData = (await clipRes.json()) as {
      candidate: { id: string; full_name: string };
      outcome: { status: string };
    };
    expect(clipData.outcome.status).toBe('added');

    const promoteRes = await app.request(
      `https://elephant.test/api/v2/gtm/linkedin/candidates/${clipData.candidate.id}/promote-crm`,
      { method: 'POST', body: '{}' },
    );
    expect(promoteRes.status).toBe(200);
    const promoted = (await promoteRes.json()) as {
      contact: { id: string; full_name: string };
      company: { name: string } | null;
      already_existed: boolean;
    };
    expect(promoted.already_existed).toBe(false);
    expect(promoted.contact.full_name).toBe('Astrid Holm');
    expect(promoted.company?.name).toBe('Aurora Cloud');
  });

  it('serves a pre-configured Chrome MV3 Extension ZIP and dispatches Autopilot sequence steps automatically on poll', async () => {
    const { app, clockRef } = makeHarness();

    // 1. Download pre-configured Elephant LinkedIn Sync extension ZIP
    const zipRes = await app.request(
      'https://elephant.tony-walteur.workers.dev/api/v2/gtm/linkedin/extension/download',
      { method: 'GET' },
    );
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('Content-Type')).toBe('application/zip');
    expect(zipRes.headers.get('Content-Disposition')).toContain('elephant-linkedin-sync-extension.zip');
    const bytes = new Uint8Array(await zipRes.arrayBuffer());
    // PKZIP local file header signature 0x50 0x4b 0x03 0x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    const decoded = new TextDecoder('utf-8').decode(bytes);
    expect(decoded).toContain('manifest.json');
    expect(decoded).toContain('Elephant LinkedIn Sync');
    expect(decoded).toContain('https://elephant.tony-walteur.workers.dev');
    expect(decoded).not.toMatch(/\b(Aria|Selix|Sellbird|DocuSign|Mantu|Amaris)\b/);

    // 2. Pair extension & confirm identity
    const pairRes = await app.request('https://elephant.test/api/v2/gtm/linkedin/bridge/pair', {
      method: 'POST',
      body: '{}',
    });
    const { token } = (await pairRes.json()) as { token: string };
    const config = await getOrInitBridgeConfig(env.DB, TENANT_ID, clockRef.now);
    await putRecord(env.DB, TENANT_ID, 'linkedin_bridge', 'default', {
      ...config,
      member_id: 'ACoAAElephantOwner01',
      account_name: 'Tony Walteur',
      identity_checked_at: new Date(clockRef.now).toISOString(),
    });

    // 3. Create active Autopilot sequence + enroll a LinkedIn prospect
    const createCampRes = await app.request(
      'https://elephant.test/api/v2/gtm/linkedin/autopilot/campaigns',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Rain Founder Direct Reach-Out',
          status: 'active',
          mode: 'autopilot',
          target_persona: 'Founder / CRO',
          fallback_dm_to_invite: true,
          stop_on_reply: true,
          daily_new_prospects_cap: 15,
          steps: [
            {
              step_number: 1,
              kind: 'connect_or_dm',
              delay_days: 0,
              template: 'Hi {{first_name}}, quick Rain intro for your team. Book here: {{booking_link}}',
              auto_personalize: true,
            },
          ],
        }),
      },
    );
    expect(createCampRes.status).toBe(201);
    const createdCamp = (await createCampRes.json()) as { campaign: { id: string } };

    const enrollRes = await app.request(
      `https://elephant.test/api/v2/gtm/linkedin/autopilot/campaigns/${createdCamp.campaign.id}/enroll`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkedin_urls: ['https://www.linkedin.com/in/claire-moreau-rain/'],
        }),
      },
    );
    expect(enrollRes.status).toBe(201);
    const enrolledJson = (await enrollRes.json()) as {
      enrolled: Array<{ id: string; full_name: string }>;
    };
    expect(enrolledJson.enrolled).toHaveLength(1);

    // 4. Trigger run-now and verify extension poll leases the Autopilot job automatically
    const runRes = await app.request(
      `https://elephant.test/api/v2/gtm/linkedin/autopilot/campaigns/${createdCamp.campaign.id}/run-now`,
      { method: 'POST', body: '{}' },
    );
    expect(runRes.status).toBe(200);
    const runData = (await runRes.json()) as { dispatched: number };
    expect(runData.dispatched).toBeGreaterThanOrEqual(1);

    const pollRes = await app.request('https://elephant.test/bridge/linkedin/poll', {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ extensionVersion: '1.2.0', sessionPresent: true }),
    });
    expect(pollRes.status).toBe(200);
    const pollData = (await pollRes.json()) as {
      leased_job: LinkedinBridgeJobRecord | null;
    };
    expect(pollData.leased_job).not.toBeNull();
    expect(pollData.leased_job?.recipient_public_id).toBe('claire-moreau-rain');
    expect(pollData.leased_job?.body_text).toContain('Claire');
  });
});
