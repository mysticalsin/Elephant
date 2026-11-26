import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createSession,
  formatUtcDate,
  MailerDisabledError,
  newId,
  type Mailer,
} from '@vision/core';
import { createDb, videos } from '@vision/db';
import { noticeExpiredShares } from '../src/share-notice.js';
import { call, signedIn, testApp, testConfig, testDeps } from './helpers.js';

const START = 1_700_000_000_000;
const DAY = 86_400_000;
const db = createDb(env.DB);
const clock = { t: START, now: () => clock.t };

beforeEach(async () => {
  clock.t = START;
  await env.DB.batch([
    env.DB.prepare('UPDATE videos SET current_version_id = NULL, published_version_id = NULL'),
    ...[
      'audit_log',
      'dev_outbox',
      'share_recipients',
      'share_items',
      'shares',
      'video_versions',
      'videos',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  ]);
});

function recordingMailer(impl?: Mailer['send']) {
  const sent: { to: string; subject: string; html: string; text: string }[] = [];
  const mailer: Mailer = {
    async send(msg) {
      if (impl) await impl(msg);
      sent.push(msg);
    },
  };
  return { sent, mailer };
}

async function setup(overrides: Parameters<typeof testDeps>[0] = {}) {
  const recorded = recordingMailer();
  const deps = testDeps({ clock, mailer: recorded.mailer, ...overrides });
  const app = testApp(deps);
  const member = await signedIn(deps, 'member');
  await env.DB.prepare('UPDATE users SET name = ? WHERE id = ?')
    .bind('Ada Lovelace', member.user.id)
    .run();
  member.user.name = 'Ada Lovelace';
  return { app, deps, member, sent: recorded.sent };
}

async function seedVideo(createdBy: string, title = 'Northwind briefing') {
  const videoId = newId(START);
  const versionId = newId(START);
  await videos.createWithFirstVersion(db, {
    videoId,
    versionId,
    title,
    sourceKey: `videos/${videoId}/a.mp4`,
    sourceSize: 1,
    sourceName: 'a.mp4',
    createdBy,
    at: START,
  });
  await env.DB.prepare(
    `UPDATE video_versions SET status = 'ready', poster_key = 'p', duration_ms = 90000 WHERE id = ?`,
  )
    .bind(versionId)
    .run();
  await env.DB.prepare(
    `UPDATE videos SET status = 'published', section = 'customers', published_version_id = ?, published_at = ? WHERE id = ?`,
  )
    .bind(versionId, START, videoId)
    .run();
  return videoId;
}

const base = { recipients: [] as string[], expiry: { kind: 'days', days: 7 }, watermark: true };

function operatorMail(sent: { to: string; subject: string; html: string; text: string }[]) {
  return sent.filter((m) => m.to === 'admin@mantu.com');
}

async function reSignIn<T extends { user: { id: string }; cookie: string }>(
  deps: Awaited<ReturnType<typeof setup>>['deps'],
  who: T,
): Promise<T> {
  const { cookieValue } = await createSession(
    { store: deps.sessionStore, clock, pepper: deps.config.secrets.sessionPepper },
    who.user.id,
    { ipPrefix: null, userAgent: null },
  );
  return { ...who, cookie: `__Host-vision_session=${cookieValue}` };
}

describe('share-event mail to the operator', () => {
  it('mails only the bootstrap operator when a video is shared, with no token or guest address', async () => {
    const ctx = await setup();
    const videoId = await seedVideo(ctx.member.user.id);
    const res = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: {
        ...base,
        videoIds: [videoId],
        title: 'Northwind briefing',
        recipients: ['guest@example.test'],
      },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; url: string };
    const token = body.url.split('/s/')[1] ?? '';
    expect(token.length).toBeGreaterThan(8);

    const notes = operatorMail(ctx.sent);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.subject).toBe('A screening was shared');
    expect(notes[0]?.text).toContain('Northwind briefing');
    expect(notes[0]?.text).toContain('Ada Lovelace');
    expect(notes[0]?.text).toContain(`/screenings/${body.id}`);
    expect(notes[0]?.html).toContain('#2B0058');
    expect(notes[0]?.html).toContain('alt="Mantu"');
    for (const part of [notes[0]?.subject, notes[0]?.html, notes[0]?.text]) {
      expect(part).not.toContain(token);
      expect(part).not.toContain('guest@example.test');
    }
    expect(ctx.sent.filter((m) => m.to === 'guest@example.test')).toHaveLength(1);
    expect(ctx.sent.every((m) => m.to === 'admin@mantu.com' || m.to === 'guest@example.test')).toBe(
      true,
    );
  });

  it('calls a later screening of the same video a reshare', async () => {
    const ctx = await setup();
    const videoId = await seedVideo(ctx.member.user.id);
    const first = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [videoId], title: 'Northwind briefing' },
    });
    expect(first.status).toBe(201);
    clock.t += 1;
    const second = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [videoId], title: 'Northwind briefing' },
    });
    expect(second.status).toBe(201);
    expect(operatorMail(ctx.sent).map((m) => m.subject)).toEqual([
      'A screening was shared',
      'A screening was shared again',
    ]);
  });

  it('mails when the link is copied and when the screening is revoked, once', async () => {
    const ctx = await setup();
    const videoId = await seedVideo(ctx.member.user.id);
    const created = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [videoId], title: 'Northwind briefing' },
    });
    const { id } = (await created.json()) as { id: string };
    const link = await call(ctx.app, 'GET', `/api/shares/${id}/link`, {
      cookie: ctx.member.cookie,
    });
    expect(link.status).toBe(200);
    const revoke = await call(ctx.app, 'POST', `/api/shares/${id}/revoke`, {
      cookie: ctx.member.cookie,
    });
    expect(revoke.status).toBe(200);
    const again = await call(ctx.app, 'POST', `/api/shares/${id}/revoke`, {
      cookie: ctx.member.cookie,
    });
    expect(again.status).toBe(200);
    expect(operatorMail(ctx.sent).map((m) => m.subject)).toEqual([
      'A screening was shared',
      'A screening link was copied',
      'A screening was revoked',
    ]);
  });

  it('mails once when a screening expires, and skips revoked or stale expiries', async () => {
    const ctx = await setup();
    const videoId = await seedVideo(ctx.member.user.id);
    const other = await seedVideo(ctx.member.user.id, 'Harbor walkthrough');
    const created = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [videoId], title: 'Northwind briefing' },
    });
    const { id } = (await created.json()) as { id: string };
    const stale = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [other], title: 'Harbor walkthrough' },
    });
    expect(stale.status).toBe(201);
    const staleId = ((await stale.json()) as { id: string }).id;
    await env.DB.prepare('UPDATE shares SET expires_at = ? WHERE id = ?')
      .bind(START - 10 * DAY, staleId)
      .run();

    clock.t = START + 7 * DAY;
    const member = await reSignIn(ctx.deps, ctx.member);
    await noticeExpiredShares(ctx.deps);
    const detail = await call(ctx.app, 'GET', `/api/shares/${id}`, { cookie: member.cookie });
    expect(detail.status).toBe(200);
    await noticeExpiredShares(ctx.deps);
    expect(operatorMail(ctx.sent).filter((m) => m.subject === 'A screening expired')).toHaveLength(
      1,
    );
    expect(operatorMail(ctx.sent).some((m) => m.text.includes('Northwind briefing'))).toBe(true);

    expect(
      operatorMail(ctx.sent).filter(
        (m) => m.text.includes('Harbor walkthrough') && m.subject === 'A screening expired',
      ),
    ).toHaveLength(0);

    const later = await reSignIn(ctx.deps, member);
    const revoked = await call(ctx.app, 'POST', '/api/shares', {
      cookie: later.cookie,
      json: { ...base, videoIds: [videoId], title: 'Revoked reel' },
    });
    expect(revoked.status).toBe(201);
    const revokedId = ((await revoked.json()) as { id: string }).id;
    expect(
      (await call(ctx.app, 'POST', `/api/shares/${revokedId}/revoke`, { cookie: later.cookie }))
        .status,
    ).toBe(200);
    clock.t += 2 * DAY;
    await noticeExpiredShares(ctx.deps);
    expect(
      operatorMail(ctx.sent).some(
        (m) => m.subject === 'A screening expired' && m.text.includes('Revoked reel'),
      ),
    ).toBe(false);
  });

  it('dates the expiry notice on the day the screening ended, not the day it was noticed', async () => {
    const ctx = await setup();
    const videoId = await seedVideo(ctx.member.user.id, 'Harbor notice reel');
    const created = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [videoId], title: 'Harbor notice reel' },
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    // 16 November 2023, 22:13 UTC. Noticing it 30 hours later is 18 November, still inside the lookback.
    const expiredAt = START + 2 * DAY;
    await env.DB.prepare('UPDATE shares SET expires_at = ? WHERE id = ?').bind(expiredAt, id).run();
    clock.t = expiredAt + 30 * 60 * 60 * 1000;
    await noticeExpiredShares(ctx.deps);
    const note = operatorMail(ctx.sent).find((m) => m.subject === 'A screening expired');
    expect(note?.text).toContain(`'Harbor notice reel' expired on ${formatUtcDate(expiredAt)}`);
    expect(note?.text).not.toContain(formatUtcDate(clock.t));
  });

  it('still creates, copies and revokes when delivery is off or the mailer throws', async () => {
    const throwing = recordingMailer(async () => {
      throw new Error('smtp down');
    });
    const ctx = await setup({ mailer: throwing.mailer });
    const videoId = await seedVideo(ctx.member.user.id);
    const res = await call(ctx.app, 'POST', '/api/shares', {
      cookie: ctx.member.cookie,
      json: { ...base, videoIds: [videoId], title: 'Northwind briefing' },
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(
      (await call(ctx.app, 'GET', `/api/shares/${id}/link`, { cookie: ctx.member.cookie })).status,
    ).toBe(200);
    expect(
      (await call(ctx.app, 'POST', `/api/shares/${id}/revoke`, { cookie: ctx.member.cookie }))
        .status,
    ).toBe(200);

    const disabled = recordingMailer(async () => {
      throw new MailerDisabledError();
    });
    const off = await setup({
      mailer: disabled.mailer,
      config: testConfig({ MAILER: 'disabled' }),
    });
    const video = await seedVideo(off.member.user.id, 'Quiet reel');
    const created = await call(off.app, 'POST', '/api/shares', {
      cookie: off.member.cookie,
      json: { ...base, videoIds: [video], title: 'Quiet reel' },
    });
    expect(created.status).toBe(201);
    expect(disabled.sent).toEqual([]);
  });
});
