import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { CONSENT_POLICY_VERSION, newId, newShareToken } from '@vision/core';
import { createDb, shares, videos } from '@vision/db';
import { call, csrfHeaders, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

// Synthetic fixtures only: `.example` domains, invented people and stories. No real client, tenant or asset.
const START = 1_700_000_000_000;
const DAY = 86_400_000;
const db = createDb(env.DB);
const clock = { t: START, now: () => clock.t };
const COOKIE = '__Host-vision_viewer';
const BUYER = 'ana.buyer@buyer.example';
const COLLEAGUE = 'ben.colleague@buyer.example';
const ADVISOR = 'cy.advisor@partner.example';
const OUTSIDER = 'dee.outsider@elsewhere.example';

beforeEach(async () => {
  clock.t = START;
  await env.DB.batch([
    env.DB.prepare('UPDATE videos SET current_version_id = NULL, published_version_id = NULL'),
    env.DB.prepare(`DELETE FROM settings WHERE key IN ('rightsGate', 'viewerAnalyticsConsent')`),
    ...[
      'viewer_consents',
      'share_questions',
      'video_rights',
      'notifications',
      'audit_log',
      'dev_outbox',
      'rate_limits',
      'otp_challenges',
      'view_events',
      'view_stats',
      'viewer_sessions',
      'viewers',
      'share_recipients',
      'share_items',
      'shares',
      'video_analysis',
      'video_versions',
      'videos',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  ]);
});

async function setup() {
  const deps = testDeps({ clock });
  const app = testApp(deps);
  const member = await signedIn(deps, 'member');
  const admin = await signedIn(deps, 'admin');
  return { deps, app, member, admin };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

async function seedVideo(ctx: Ctx, o: { title?: string; status?: string } = {}) {
  const videoId = newId(START);
  const versionId = newId(START);
  await videos.createWithFirstVersion(db, {
    videoId,
    versionId,
    title: o.title ?? 'Synthetic story: invoice matching',
    sourceKey: `videos/${videoId}/a.mp4`,
    sourceSize: 1,
    sourceName: 'a.mp4',
    createdBy: ctx.admin.user.id,
    at: START,
  });
  await env.DB.prepare(
    `UPDATE video_versions SET status = 'ready', hls_prefix = ?, duration_ms = 60000 WHERE id = ?`,
  )
    .bind(`videos/${videoId}/versions/${versionId}/hls/`, versionId)
    .run();
  await env.DB.prepare(
    `UPDATE videos SET status = ?, section = 'anonymised', published_version_id = ?, published_at = ? WHERE id = ?`,
  )
    .bind(o.status ?? 'published', versionId, START, videoId)
    .run();
  return { videoId, versionId };
}

async function seedShare(
  ctx: Ctx,
  videoIds: string[],
  o: { recipients?: string[]; domainLock?: string[] | null } = {},
) {
  const { token, tokenHash } = await newShareToken();
  const id = await shares.createScreening(db, {
    tokenHash,
    createdBy: ctx.member.user.id,
    title: 'Synthetic room',
    message: null,
    expiresAt: START + 30 * DAY,
    createdAt: START,
    videoIds,
    recipients: o.recipients ?? [BUYER],
    domainLock: o.domainLock ?? null,
    audits: [],
  });
  return { id, token };
}

function pub(
  ctx: Ctx,
  method: 'GET' | 'POST',
  token: string,
  path: string,
  o: { json?: unknown; cookie?: string } = {},
) {
  return ctx.app.request(`${ORIGIN}/api/public/s/${token}${path}`, {
    method,
    headers: {
      ...(method === 'POST' ? csrfHeaders : {}),
      ...(o.json === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(o.cookie ? { Cookie: o.cookie } : {}),
      'CF-Connecting-IP': '203.0.113.9',
    },
    ...(o.json === undefined ? {} : { body: JSON.stringify(o.json) }),
  });
}

async function latestCode(email: string): Promise<string> {
  const { results } = await env.DB.prepare(
    'SELECT text FROM dev_outbox WHERE to_email = ? ORDER BY rowid',
  )
    .bind(email)
    .all<{ text: string }>();
  const code = /\b(\d{6})\b/.exec(results.at(-1)?.text ?? '')?.[1];
  if (!code) throw new Error(`no code mailed to ${email}`);
  return code;
}

async function verifyAs(ctx: Ctx, token: string, email: string): Promise<string> {
  expect((await pub(ctx, 'POST', token, '/otp/request', { json: { email } })).status).toBe(202);
  const res = await pub(ctx, 'POST', token, '/otp/verify', {
    json: { email, code: await latestCode(email) },
  });
  expect(res.status).toBe(200);
  const m = new RegExp(`${COOKIE}=([^;]*)`).exec(res.headers.get('set-cookie') ?? '');
  return `${COOKIE}=${m?.[1]}`;
}

const count = async (sql: string, ...binds: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...binds)
    .first<{ n: number }>())!.n;

const putRights = (ctx: Ctx, videoId: string, rights: Record<string, unknown>) =>
  call(ctx.app, 'PUT', `/api/admin/videos/${videoId}/rights`, {
    cookie: ctx.admin.cookie,
    json: {
      status: 'unreviewed',
      audience: null,
      channels: [],
      evidenceSource: null,
      evidenceDate: null,
      caveats: null,
      approvedVersionId: null,
      reviewDueAt: null,
      expiresAt: null,
      ownerRole: null,
      ...rights,
    },
  });

const createShare = (ctx: Ctx, json: Record<string, unknown>) =>
  call(ctx.app, 'POST', '/api/shares', {
    cookie: ctx.member.cookie,
    json: { recipients: [], expiry: { kind: 'days', days: 7 }, ...json },
  });

// ------------------------------------------------------------------ rights and freshness

describe('story rights and freshness', () => {
  it('records only what the owner states, audited, and refuses members and incomplete clearances', async () => {
    const ctx = await setup();
    const { videoId, versionId } = await seedVideo(ctx);

    const before = await call(ctx.app, 'GET', `/api/admin/videos/${videoId}/rights`, {
      cookie: ctx.admin.cookie,
    });
    expect(await before.json()).toEqual({
      rights: null,
      gate: 'off',
      verdict: { status: 'unreviewed', block: null, illustrative: false },
    });

    expect((await putRights(ctx, videoId, { status: 'cleared' })).status).toBe(400);
    const memberPut = await call(ctx.app, 'PUT', `/api/admin/videos/${videoId}/rights`, {
      cookie: ctx.member.cookie,
      json: {},
    });
    expect(memberPut.status).toBe(403);
    const other = await seedVideo(ctx, { title: 'Other' });
    expect((await putRights(ctx, videoId, { approvedVersionId: other.versionId })).status).toBe(
      400,
    );

    const ok = await putRights(ctx, videoId, {
      status: 'cleared',
      audience: 'external',
      channels: ['link', 'meeting'],
      evidenceSource: 'Synthetic release form #1',
      evidenceDate: START - DAY,
      approvedVersionId: versionId,
      reviewDueAt: START + 90 * DAY,
      ownerRole: 'Proof librarian',
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { rights: Record<string, unknown>; verdict: unknown };
    expect(body.rights).toMatchObject({
      status: 'cleared',
      channels: ['link', 'meeting'],
      updatedBy: ctx.admin.user.id,
      updatedAt: START,
    });
    expect(body.verdict).toEqual({ status: 'cleared', block: null, illustrative: false });
    expect(
      await count(
        `SELECT COUNT(*) AS n FROM audit_log WHERE action = 'video.rights_update' AND target_id = ?`,
        videoId,
      ),
    ).toBe(1);
  });

  it('blocks revoked, expired, stale and internal-only stories from new screenings whatever the gate', async () => {
    const ctx = await setup();
    const cases = [
      [{ status: 'revoked' }, 'revoked'],
      [{ status: 'illustrative', expiresAt: START }, 'expired'],
      [{ status: 'illustrative', reviewDueAt: START - 1 }, 'stale'],
      [{ status: 'illustrative', audience: 'internal' }, 'internal_only'],
      [{ status: 'illustrative', channels: ['meeting'] }, 'channel_not_permitted'],
    ] as const;
    for (const [rights, reason] of cases) {
      const { videoId } = await seedVideo(ctx);
      expect((await putRights(ctx, videoId, rights)).status).toBe(200);
      const res = await createShare(ctx, { videoIds: [videoId] });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        error: { details: { rightsBlocked: [{ videoId, reason }] } },
      });
    }
    expect(await count('SELECT COUNT(*) AS n FROM shares')).toBe(0);
  });

  it('keeps unreviewed stories shareable with the gate off and blocks them when an admin enforces it', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    expect((await createShare(ctx, { videoIds: [videoId] })).status).toBe(201);

    const policy = await call(ctx.app, 'PUT', '/api/admin/settings/rooms', {
      cookie: ctx.admin.cookie,
      json: { rightsGate: 'enforce', viewerAnalyticsConsent: 'not_required' },
    });
    expect(await policy.json()).toMatchObject({ rightsGate: 'enforce' });
    const blocked = await createShare(ctx, { videoIds: [videoId] });
    expect(blocked.status).toBe(409);

    await putRights(ctx, videoId, { status: 'illustrative' });
    expect((await createShare(ctx, { videoIds: [videoId] })).status).toBe(201);
    expect(
      await count(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'settings.rooms_update'`),
    ).toBe(1);
  });

  it('reads a hand-edited gate in any case and fails closed on an unknown one', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const storeGate = (json: string) =>
      env.DB.prepare(
        `INSERT INTO settings (key, value) VALUES ('rightsGate', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      )
        .bind(json)
        .run();
    const gateShown = async () =>
      (
        (await (
          await call(ctx.app, 'GET', '/api/admin/settings', { cookie: ctx.admin.cookie })
        ).json()) as { rightsGate: string }
      ).rightsGate;

    for (const [stored, gate, status] of [
      ['" ENFORCE "', 'enforce', 409],
      ['"Off"', 'off', 201],
      ['"strict"', 'enforce', 409],
      ['null', 'enforce', 409],
      ['1', 'enforce', 409],
    ] as const) {
      await storeGate(stored);
      expect(await gateShown(), stored).toBe(gate);
      expect((await createShare(ctx, { videoIds: [videoId] })).status, stored).toBe(status);
    }
  });

  it('saves a gate typed in any case, rewrites an odd stored one, and refuses unknown gates', async () => {
    const ctx = await setup();
    const save = (rightsGate: unknown) =>
      call(ctx.app, 'PUT', '/api/admin/settings/rooms', {
        cookie: ctx.admin.cookie,
        json: { rightsGate, viewerAnalyticsConsent: 'not_required' },
      });
    const stored = async () =>
      (
        await env.DB.prepare(`SELECT value FROM settings WHERE key = 'rightsGate'`).first<{
          value: string;
        }>()
      )?.value;
    const audits = () =>
      count(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'settings.rooms_update'`);

    for (const bad of ['strict', '', 'of f', null, 1]) {
      const res = await save(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await stored()).toBeUndefined();
    expect(await audits()).toBe(0);

    expect(await (await save(' Enforce ')).json()).toMatchObject({ rightsGate: 'enforce' });
    expect(await stored()).toBe('"enforce"');
    expect(await audits()).toBe(1);

    await env.DB.prepare(`UPDATE settings SET value = '"bogus"' WHERE key = 'rightsGate'`).run();
    expect((await save('enforce')).status).toBe(200);
    expect(await stored()).toBe('"enforce"');
    expect(await audits()).toBe(2);
    const rewritten = await env.DB.prepare(
      `SELECT metadata FROM audit_log WHERE action = 'settings.rooms_update' ORDER BY rowid DESC LIMIT 1`,
    ).first<{ metadata: string }>();
    expect(JSON.parse(rewritten?.metadata ?? '{}')).toMatchObject({
      from: 'enforce',
      to: 'enforce',
      stored: 'bogus',
    });
    expect((await save('ENFORCE')).status).toBe(200);
    expect(await audits()).toBe(2);

    await env.DB.prepare(`UPDATE settings SET value = '"ENFORCE"' WHERE key = 'rightsGate'`).run();
    expect((await save('enforce')).status).toBe(200);
    expect(await stored()).toBe('"enforce"');
    expect(await audits()).toBe(3);
    const canonicalized = await env.DB.prepare(
      `SELECT metadata FROM audit_log WHERE action = 'settings.rooms_update' ORDER BY rowid DESC LIMIT 1`,
    ).first<{ metadata: string }>();
    expect(JSON.parse(canonicalized?.metadata ?? '{}')).toEqual({
      from: 'enforce',
      to: 'enforce',
      stored: 'ENFORCE',
    });
    const plain = await env.DB.prepare(
      `SELECT metadata FROM audit_log WHERE action = 'settings.rooms_update' ORDER BY rowid LIMIT 1`,
    ).first<{ metadata: string }>();
    expect(JSON.parse(plain?.metadata ?? '{}')).toEqual({ from: 'off', to: 'enforce' });
  });

  it('previews verdicts for published videos only, saying nothing about the rest', async () => {
    const ctx = await setup();
    const shown = await seedVideo(ctx);
    const hidden = await seedVideo(ctx, { status: 'draft' });
    await putRights(ctx, shown.videoId, {
      status: 'illustrative',
      caveats: 'Numbers are illustrative',
    });
    await putRights(ctx, hidden.videoId, { status: 'revoked', caveats: 'secret' });
    const res = await call(
      ctx.app,
      'GET',
      `/api/shares/preflight?videos=${shown.videoId},${hidden.videoId}`,
      { cookie: ctx.member.cookie },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      gate: 'off',
      verdicts: [
        {
          videoId: shown.videoId,
          status: 'illustrative',
          block: null,
          illustrative: true,
          caveats: 'Numbers are illustrative',
          reviewDueAt: null,
          expiresAt: null,
        },
      ],
      unavailable: [hidden.videoId],
    });
    for (const query of ['', '?videos=', '?videos=not-an-id']) {
      const bad = await call(ctx.app, 'GET', `/api/shares/preflight${query}`, {
        cookie: ctx.member.cookie,
      });
      expect(bad.status, query).toBe(400);
    }
  });

  it('labels illustrative stories in the screening room', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    await putRights(ctx, videoId, { status: 'illustrative' });
    const share = await seedShare(ctx, [videoId]);
    const cookie = await verifyAs(ctx, share.token, BUYER);
    const reel = (await (await pub(ctx, 'GET', share.token, '/reel', { cookie })).json()) as {
      items: { illustrative: boolean }[];
    };
    expect(reel.items.map((i) => i.illustrative)).toEqual([true]);
  });
});

// ------------------------------------------------------------------ domain lock

describe('domain lock', () => {
  it('stores exact domains from the create form and refuses wildcards', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    expect(
      (await createShare(ctx, { videoIds: [videoId], domainLock: ['*.buyer.example'] })).status,
    ).toBe(400);
    const res = await createShare(ctx, {
      videoIds: [videoId],
      domainLock: ['Buyer.Example', 'buyer.example'],
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const detail = (await (
      await call(ctx.app, 'GET', `/api/shares/${id}`, { cookie: ctx.member.cookie })
    ).json()) as { share: { domainLock: string[] | null } };
    expect(detail.share.domainLock).toEqual(['buyer.example']);
  });

  it('lets in the locked domain and invited exceptions, and turns others away without sending a code', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId], {
      recipients: [ADVISOR],
      domainLock: ['buyer.example'],
    });
    const landing = await (await pub(ctx, 'GET', share.token, '')).json();
    expect(landing).toMatchObject({ access: { limited: true } });

    await verifyAs(ctx, share.token, COLLEAGUE);
    await verifyAs(ctx, share.token, ADVISOR);

    const refused = await pub(ctx, 'POST', share.token, '/otp/request', {
      json: { email: OUTSIDER },
    });
    expect(refused.status).toBe(403);
    const body = await refused.json();
    expect(body).toMatchObject({
      error: { code: 'forbidden', details: { reason: 'access_limited' } },
    });
    expect(JSON.stringify(body)).not.toContain('buyer.example');
    expect(await count('SELECT COUNT(*) AS n FROM dev_outbox WHERE to_email = ?', OUTSIDER)).toBe(
      0,
    );
    expect(await count('SELECT COUNT(*) AS n FROM viewers WHERE email = ?', OUTSIDER)).toBe(0);
  });

  it('re-checks the lock on every viewer request', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    const cookie = await verifyAs(ctx, share.token, OUTSIDER);
    await env.DB.prepare('UPDATE shares SET domain_lock = ? WHERE id = ?')
      .bind(JSON.stringify(['buyer.example']), share.id)
      .run();
    expect((await pub(ctx, 'GET', share.token, '/reel', { cookie })).status).toBe(403);
  });

  it('re-checks the lock when the code is entered, not only when it is sent', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    expect(
      (await pub(ctx, 'POST', share.token, '/otp/request', { json: { email: OUTSIDER } })).status,
    ).toBe(202);
    const code = await latestCode(OUTSIDER);
    await env.DB.prepare('UPDATE shares SET domain_lock = ? WHERE id = ?')
      .bind(JSON.stringify(['buyer.example']), share.id)
      .run();

    const res = await pub(ctx, 'POST', share.token, '/otp/verify', {
      json: { email: OUTSIDER, code },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: { code: 'forbidden', details: { reason: 'access_limited' } },
    });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await count('SELECT COUNT(*) AS n FROM viewers WHERE email = ?', OUTSIDER)).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM viewer_sessions')).toBe(0);
  });
});

// ------------------------------------------------------------------ questions and meeting memory

describe('private buyer questions', () => {
  async function room() {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    const buyer = await verifyAs(ctx, share.token, BUYER);
    return { ctx, videoId, share, buyer };
  }

  it('keeps each viewer’s questions private to them and the screening’s staff', async () => {
    const { ctx, videoId, share, buyer } = await room();
    const asked = await pub(ctx, 'POST', share.token, '/questions', {
      cookie: buyer,
      json: { body: '  What does onboarding cost for 40 entities?  ', videoId },
    });
    expect(asked.status).toBe(201);

    const colleague = await verifyAs(ctx, share.token, COLLEAGUE);
    const theirs = await (
      await pub(ctx, 'GET', share.token, '/questions', { cookie: colleague })
    ).json();
    expect(theirs).toEqual({ items: [] });

    const mine = (await (
      await pub(ctx, 'GET', share.token, '/questions', { cookie: buyer })
    ).json()) as {
      items: Record<string, unknown>[];
    };
    expect(mine.items).toEqual([
      expect.objectContaining({
        body: 'What does onboarding cost for 40 entities?',
        videoId,
        videoTitle: 'Synthetic story: invoice matching',
        status: 'open',
        answer: null,
      }),
    ]);
    expect(JSON.stringify(mine)).not.toContain(BUYER);

    const stranger = await signedIn(ctx.deps, 'member');
    expect(
      (await call(ctx.app, 'GET', `/api/shares/${share.id}/questions`, { cookie: stranger.cookie }))
        .status,
    ).toBe(404);
  });

  it('refuses questions without a session, about other videos, or empty', async () => {
    const { ctx, share, buyer } = await room();
    expect(
      (await pub(ctx, 'POST', share.token, '/questions', { json: { body: 'Hello?' } })).status,
    ).toBe(401);
    const other = await seedVideo(ctx);
    expect(
      (
        await pub(ctx, 'POST', share.token, '/questions', {
          cookie: buyer,
          json: { body: 'Hello?', videoId: other.videoId },
        })
      ).status,
    ).toBe(400);
    expect(
      (await pub(ctx, 'POST', share.token, '/questions', { cookie: buyer, json: { body: '   ' } }))
        .status,
    ).toBe(400);
  });

  it('runs open → answered → resolved, with the buyer (not the seller) confirming resolution', async () => {
    const { ctx, share, buyer } = await room();
    const { id } = (await (
      await pub(ctx, 'POST', share.token, '/questions', {
        cookie: buyer,
        json: { body: 'Can we see the audit trail?' },
      })
    ).json()) as { id: string };

    expect(
      (await pub(ctx, 'POST', share.token, `/questions/${id}/resolve`, { cookie: buyer })).status,
    ).toBe(404);

    clock.t = START + 1000;
    const answered = await call(ctx.app, 'POST', `/api/shares/${share.id}/questions/${id}/answer`, {
      cookie: ctx.member.cookie,
      json: { answer: 'Yes, in the next meeting we will walk through it.' },
    });
    expect(answered.status).toBe(200);
    expect(
      await count(
        `SELECT COUNT(*) AS n FROM audit_log WHERE action = 'share.question_answer' AND target_id = ?`,
        share.id,
      ),
    ).toBe(1);

    const queue = (await (
      await call(ctx.app, 'GET', `/api/shares/${share.id}/questions`, { cookie: ctx.member.cookie })
    ).json()) as { items: { askedBy: string; status: string }[]; brief: Record<string, unknown> };
    expect(queue.items).toEqual([expect.objectContaining({ askedBy: BUYER, status: 'answered' })]);
    expect(queue.brief).toMatchObject({ open: 0, awaitingConfirmation: 1, resolved: 0 });
    expect(queue.brief.text).toContain('Answered, awaiting buyer confirmation (1)');

    expect(
      (await pub(ctx, 'POST', share.token, `/questions/${id}/resolve`, { cookie: buyer })).status,
    ).toBe(200);
    const late = await call(ctx.app, 'POST', `/api/shares/${share.id}/questions/${id}/answer`, {
      cookie: ctx.member.cookie,
      json: { answer: 'Changed my mind' },
    });
    expect(late.status).toBe(404);
    expect(
      await count(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'share.question_answer'`),
    ).toBe(1);
  });

  it('caps open questions per viewer on one link', async () => {
    const { ctx, share, buyer } = await room();
    for (let i = 0; i < 20; i += 1) {
      await env.DB.prepare(
        `INSERT INTO share_questions (id, share_id, viewer_id, body, status, created_at)
         SELECT ?, ?, id, 'q', 'open', ? FROM viewers WHERE email = ?`,
      )
        .bind(newId(START + i), share.id, START + i, BUYER)
        .run();
    }
    const res = await pub(ctx, 'POST', share.token, '/questions', {
      cookie: buyer,
      json: { body: 'One more' },
    });
    expect(res.status).toBe(409);
  });

  it('limits each viewer to 30 question posts an hour, confirmations included, then lets them ask again', async () => {
    const { ctx, share, buyer } = await room();
    const ask = (cookie: string, body: string) =>
      pub(ctx, 'POST', share.token, '/questions', { cookie, json: { body } });
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const res = await ask(buyer, `Question ${i}`);
      expect(res.status).toBe(201);
      ids.push(((await res.json()) as { id: string }).id);
    }
    for (const id of ids.slice(0, 10)) {
      const answered = await call(
        ctx.app,
        'POST',
        `/api/shares/${share.id}/questions/${id}/answer`,
        { cookie: ctx.member.cookie, json: { answer: 'Answered' } },
      );
      expect(answered.status).toBe(200);
      expect(
        (await pub(ctx, 'POST', share.token, `/questions/${id}/resolve`, { cookie: buyer })).status,
      ).toBe(200);
    }

    // 30 posts this hour (20 questions, 10 confirmations) with only 10 open: the hourly limit is what refuses.
    const refused = await ask(buyer, 'Question 31');
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(
      (await pub(ctx, 'POST', share.token, `/questions/${ids[10]}/resolve`, { cookie: buyer }))
        .status,
    ).toBe(429);
    expect(
      await count('SELECT COUNT(*) AS n FROM share_questions WHERE share_id = ?', share.id),
    ).toBe(20);

    const colleague = await verifyAs(ctx, share.token, COLLEAGUE);
    expect((await ask(colleague, 'My own allowance')).status).toBe(201);

    clock.t = START + 60 * 60 * 1000 + 1000;
    expect((await ask(buyer, 'An hour later')).status).toBe(201);
  });

  it('keeps questions on the link they were asked on, even for the same person on another link', async () => {
    const { ctx, videoId, share, buyer } = await room();
    const { id } = (await (
      await pub(ctx, 'POST', share.token, '/questions', {
        cookie: buyer,
        json: { body: 'Asked on the first link' },
      })
    ).json()) as { id: string };

    const other = await seedShare(ctx, [videoId]);
    const buyerOnOther = await verifyAs(ctx, other.token, BUYER);
    expect(
      await (await pub(ctx, 'GET', other.token, '/questions', { cookie: buyerOnOther })).json(),
    ).toEqual({ items: [] });
    expect((await pub(ctx, 'GET', other.token, '/questions', { cookie: buyer })).status).toBe(401);

    const otherQueue = (await (
      await call(ctx.app, 'GET', `/api/shares/${other.id}/questions`, { cookie: ctx.member.cookie })
    ).json()) as { items: unknown[]; brief: Record<string, unknown> };
    expect(otherQueue.items).toEqual([]);
    expect(otherQueue.brief).toMatchObject({ open: 0, awaitingConfirmation: 0, resolved: 0 });

    const crossAnswer = await call(
      ctx.app,
      'POST',
      `/api/shares/${other.id}/questions/${id}/answer`,
      { cookie: ctx.member.cookie, json: { answer: 'Through the wrong link' } },
    );
    expect(crossAnswer.status).toBe(404);
    expect(
      (
        await call(ctx.app, 'POST', `/api/shares/${share.id}/questions/${id}/answer`, {
          cookie: ctx.member.cookie,
          json: { answer: 'Through the right link' },
        })
      ).status,
    ).toBe(200);
    expect(
      (await pub(ctx, 'POST', other.token, `/questions/${id}/resolve`, { cookie: buyerOnOther }))
        .status,
    ).toBe(404);

    const mine = (await (
      await pub(ctx, 'GET', share.token, '/questions', { cookie: buyer })
    ).json()) as { items: { id: string; status: string; answer: string }[] };
    expect(mine.items).toEqual([
      expect.objectContaining({ id, status: 'answered', answer: 'Through the right link' }),
    ]);
    expect(
      await count(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'share.question_answer'`),
    ).toBe(1);
  });
});

// ------------------------------------------------------------------ consent

describe('essential access and optional analytics', () => {
  const event = (videoId: string) => ({
    videoId,
    type: 'open',
    positionMs: 0,
    watchedDeltaMs: 0,
  });

  it('keeps recording watch events as before while consent is not required', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    const buyer = await verifyAs(ctx, share.token, BUYER);
    expect(
      (await pub(ctx, 'POST', share.token, '/events', { cookie: buyer, json: event(videoId) }))
        .status,
    ).toBe(204);
    expect(await count('SELECT COUNT(*) AS n FROM view_events')).toBe(1);
  });

  it('under required consent stores nothing before a choice or after a refusal, while watching and questions still work', async () => {
    const ctx = await setup();
    await call(ctx.app, 'PUT', '/api/admin/settings/rooms', {
      cookie: ctx.admin.cookie,
      json: { rightsGate: 'off', viewerAnalyticsConsent: 'required' },
    });
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    const buyer = await verifyAs(ctx, share.token, BUYER);

    const reel = (await (
      await pub(ctx, 'GET', share.token, '/reel', { cookie: buyer })
    ).json()) as {
      consent: unknown;
    };
    expect(reel.consent).toEqual({
      required: true,
      analytics: null,
      policyVersion: CONSENT_POLICY_VERSION,
    });
    const post = () =>
      pub(ctx, 'POST', share.token, '/events', { cookie: buyer, json: event(videoId) });
    expect((await post()).status).toBe(204);

    const refuse = await pub(ctx, 'POST', share.token, '/consent', {
      cookie: buyer,
      json: { analytics: false, policyVersion: CONSENT_POLICY_VERSION },
    });
    expect(refuse.status).toBe(200);
    expect((await post()).status).toBe(204);
    expect(await count('SELECT COUNT(*) AS n FROM view_events')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM view_stats')).toBe(0);

    expect(
      (await pub(ctx, 'POST', share.token, `/videos/${videoId}/playback-grant`, { cookie: buyer }))
        .status,
    ).toBe(200);
    expect(
      (
        await pub(ctx, 'POST', share.token, '/questions', {
          cookie: buyer,
          json: { body: 'Still allowed to ask?' },
        })
      ).status,
    ).toBe(201);

    clock.t = START + 1000;
    await pub(ctx, 'POST', share.token, '/consent', {
      cookie: buyer,
      json: { analytics: true, policyVersion: CONSENT_POLICY_VERSION },
    });
    expect((await post()).status).toBe(204);
    expect(await count('SELECT COUNT(*) AS n FROM view_events')).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM viewer_consents')).toBe(2);
  });

  it('reads a hand-edited consent mode in any case and fails closed to required on an unknown one', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    const buyer = await verifyAs(ctx, share.token, BUYER);
    const storeMode = (json: string) =>
      env.DB.prepare(
        `INSERT INTO settings (key, value) VALUES ('viewerAnalyticsConsent', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      )
        .bind(json)
        .run();
    const shown = async () =>
      (
        (await (
          await call(ctx.app, 'GET', '/api/admin/settings', { cookie: ctx.admin.cookie })
        ).json()) as { viewerAnalyticsConsent: string }
      ).viewerAnalyticsConsent;
    const required = async () =>
      (
        (await (await pub(ctx, 'GET', share.token, '/reel', { cookie: buyer })).json()) as {
          consent: { required: boolean };
        }
      ).consent.required;

    let stored = 0;
    for (const [value, mode] of [
      ['" NOT_REQUIRED "', 'not_required'],
      ['" Required "', 'required'],
      ['"yes"', 'required'],
      ['"not required"', 'required'],
      ['null', 'required'],
      ['0', 'required'],
    ] as const) {
      await storeMode(value);
      expect(await shown(), value).toBe(mode);
      expect(await required(), value).toBe(mode === 'required');
      expect(
        (await pub(ctx, 'POST', share.token, '/events', { cookie: buyer, json: event(videoId) }))
          .status,
      ).toBe(204);
      if (mode === 'not_required') stored += 1;
      expect(await count('SELECT COUNT(*) AS n FROM view_events'), value).toBe(stored);
    }
    expect(stored).toBe(1);
  });

  it('saves a consent mode typed in any case, rewrites an odd stored one, and refuses unknown modes', async () => {
    const ctx = await setup();
    const save = (viewerAnalyticsConsent: unknown) =>
      call(ctx.app, 'PUT', '/api/admin/settings/rooms', {
        cookie: ctx.admin.cookie,
        json: { rightsGate: 'off', viewerAnalyticsConsent },
      });
    const stored = async () =>
      (
        await env.DB.prepare(
          `SELECT value FROM settings WHERE key = 'viewerAnalyticsConsent'`,
        ).first<{ value: string }>()
      )?.value;
    const audits = () =>
      count(
        `SELECT COUNT(*) AS n FROM audit_log WHERE action = 'settings.rooms_update' AND target_id = 'viewerAnalyticsConsent'`,
      );

    for (const bad of ['yes', '', 'not required', null, 1, true]) {
      const res = await save(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(await stored()).toBeUndefined();
    expect(
      await count(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'settings.rooms_update'`),
    ).toBe(0);

    expect(await (await save(' REQUIRED ')).json()).toMatchObject({
      viewerAnalyticsConsent: 'required',
    });
    expect(await stored()).toBe('"required"');
    expect(await audits()).toBe(1);

    await env.DB.prepare(
      `UPDATE settings SET value = '"Required"' WHERE key = 'viewerAnalyticsConsent'`,
    ).run();
    expect((await save('required')).status).toBe(200);
    expect(await stored()).toBe('"required"');
    expect(await audits()).toBe(2);
    const rewritten = await env.DB.prepare(
      `SELECT metadata FROM audit_log WHERE target_id = 'viewerAnalyticsConsent' ORDER BY rowid DESC LIMIT 1`,
    ).first<{ metadata: string }>();
    expect(JSON.parse(rewritten?.metadata ?? '{}')).toEqual({
      from: 'required',
      to: 'required',
      stored: 'Required',
    });
    expect((await save('required')).status).toBe(200);
    expect(await audits()).toBe(2);
  });
});

// ------------------------------------------------------------------ privacy

describe('privacy export and erase', () => {
  it('exports and erases the viewer’s questions and consent receipts', async () => {
    const ctx = await setup();
    const { videoId } = await seedVideo(ctx);
    const share = await seedShare(ctx, [videoId]);
    const buyer = await verifyAs(ctx, share.token, BUYER);
    await pub(ctx, 'POST', share.token, '/questions', {
      cookie: buyer,
      json: { body: 'Please reach me at ana.buyer@buyer.example' },
    });
    await pub(ctx, 'POST', share.token, '/consent', {
      cookie: buyer,
      json: { analytics: false, policyVersion: CONSENT_POLICY_VERSION },
    });

    const exported = (await (
      await call(ctx.app, 'POST', '/api/admin/privacy/export', {
        cookie: ctx.admin.cookie,
        json: { email: BUYER },
      })
    ).json()) as { questions: unknown[]; consents: unknown[] };
    expect(exported.questions).toHaveLength(1);
    expect(exported.consents).toEqual([
      expect.objectContaining({ analytics: false, policyVersion: CONSENT_POLICY_VERSION }),
    ]);

    const erased = await call(ctx.app, 'POST', '/api/admin/privacy/erase', {
      cookie: ctx.admin.cookie,
      json: { email: BUYER, confirm: BUYER },
    });
    expect(erased.status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM share_questions')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM viewer_consents')).toBe(0);
  });
});
