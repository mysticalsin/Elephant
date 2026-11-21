import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionRecord } from '@vision/core';
import {
  adminLinks,
  allowedDomains,
  createDb,
  createSessionStore,
  devOutbox,
  schema,
  users,
  type Db,
} from '../src/index.js';

const db: Db = createDb(env.DB);
const NOW = 1_700_000_000_000;

beforeEach(async () => {
  await env.DB.batch(
    ['sessions', 'otp_challenges', 'dev_outbox', 'users'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  await env.DB.prepare(`DELETE FROM allowed_domains WHERE domain = 'extra.test'`).run();
});

describe('session store', () => {
  const store = createSessionStore(db);
  const record = (userId: string, idHash = 'hash-1'): SessionRecord => ({
    idHash,
    userId,
    createdAt: NOW,
    lastSeenAt: NOW,
    expiresAt: NOW + 1000,
    ipPrefix: '1.2.3.0/24',
    userAgent: 'UA',
  });

  it('joins the session to its live user row', async () => {
    const u = await users.create(db, {
      email: 'Sam.Staff@Example.invalid',
      name: 'Sam Staff',
      role: 'admin',
      createdAt: NOW,
    });
    await store.create(record(u.id));
    expect(await store.findWithUser('hash-1')).toEqual({
      session: record(u.id),
      user: { id: u.id, email: 'sam.staff@example.invalid', name: 'Sam Staff', role: 'admin', disabledAt: null },
    });

    await env.DB.prepare('UPDATE users SET role = ?, disabled_at = ? WHERE id = ?')
      .bind('member', NOW + 5, u.id)
      .run();
    expect((await store.findWithUser('hash-1'))?.user).toMatchObject({
      role: 'member',
      disabledAt: NOW + 5,
    });
  });

  it('returns null for an unknown hash', async () => {
    expect(await store.findWithUser('nope')).toBeNull();
  });

  it('touch moves last_seen_at forward but never backwards', async () => {
    const u = await users.create(db, { email: 'a@mantu.com', role: 'member', createdAt: NOW });
    await store.create(record(u.id));
    await store.touch('hash-1', NOW + 600);
    expect((await store.findWithUser('hash-1'))?.session.lastSeenAt).toBe(NOW + 600);
    await store.touch('hash-1', NOW + 100);
    expect((await store.findWithUser('hash-1'))?.session.lastSeenAt).toBe(NOW + 600);
  });

  it('deletes by hash', async () => {
    const u = await users.create(db, { email: 'a@mantu.com', role: 'member', createdAt: NOW });
    await store.create(record(u.id));
    await store.delete('hash-1');
    expect(await store.findWithUser('hash-1')).toBeNull();
  });
});

describe('users.markSignedIn', () => {
  it('sets last_login_at', async () => {
    const u = await users.create(db, { email: 'a@mantu.com', role: 'member', createdAt: NOW });
    await users.markSignedIn(db, u.id, NOW + 42);
    expect((await users.findById(db, u.id))?.lastLoginAt).toBe(NOW + 42);
  });
});

describe('allowedDomains.isAllowed', () => {
  it('is true for the seeded domains and exact matches only', async () => {
    expect(await allowedDomains.isAllowed(db, 'mantu.com')).toBe(true);
    expect(await allowedDomains.isAllowed(db, 'amaris.com')).toBe(true);
    expect(await allowedDomains.isAllowed(db, 'sub.mantu.com')).toBe(false);
    expect(await allowedDomains.isAllowed(db, 'mantu.com.evil.test')).toBe(false);
    expect(await allowedDomains.isAllowed(db, '')).toBe(false);
  });

  it('sees domains added later', async () => {
    await db.insert(schema.allowedDomains).values({ domain: 'extra.test', createdAt: NOW });
    expect(await allowedDomains.isAllowed(db, 'extra.test')).toBe(true);
  });
});

describe('devOutbox.listLatest', () => {
  it('returns the newest messages first, capped at the limit', async () => {
    for (let i = 0; i < 5; i++) {
      await devOutbox.create(db, {
        toEmail: `u${i}@mantu.com`,
        subject: `s${i}`,
        html: '<p>x</p>',
        text: `t${i}`,
        createdAt: NOW + i,
      });
    }
    const latest = await devOutbox.listLatest(db, 3);
    expect(latest.map((m) => m.toEmail)).toEqual(['u4@mantu.com', 'u3@mantu.com', 'u2@mantu.com']);
  });

  it('filters by exact recipient and creation time before applying the limit', async () => {
    const mail = (toEmail: string, createdAt: number) =>
      devOutbox.create(db, { toEmail, subject: 's', html: '<p>x</p>', text: toEmail, createdAt });
    await mail('a@mantu.com', NOW);
    await mail('a@mantu.com', NOW + 10);
    await mail('ab@mantu.com', NOW + 11);
    for (let i = 0; i < 5; i++) await mail('noise@mantu.com', NOW + 20 + i);

    const forA = await devOutbox.listLatest(db, 2, { to: 'a@mantu.com' });
    expect(forA.map((m) => m.createdAt)).toEqual([NOW + 10, NOW]);
    const recent = await devOutbox.listLatest(db, 10, { to: 'a@mantu.com', since: NOW + 5 });
    expect(recent.map((m) => m.createdAt)).toEqual([NOW + 10]);
    expect(await devOutbox.listLatest(db, 10, { since: NOW + 10 })).toHaveLength(7);
  });
});

describe('adminLinks', () => {
  const link = (over: Partial<Parameters<typeof adminLinks.create>[1]> = {}) => ({
    id: 'link-1',
    email: 'sam.staff@example.invalid',
    codeHash: 'h'.repeat(64),
    createdAt: NOW,
    expiresAt: NOW + 15 * 60 * 1000,
    ...over,
  });

  it('consume returns the admin email once, then null', async () => {
    await adminLinks.create(db, link());
    expect(await adminLinks.consume(db, 'h'.repeat(64), NOW + 1)).toBe('sam.staff@example.invalid');
    expect(await adminLinks.consume(db, 'h'.repeat(64), NOW + 2)).toBeNull();
  });

  it('is atomic: of two concurrent consumes exactly one wins', async () => {
    await adminLinks.create(db, link());
    const results = await Promise.all([
      adminLinks.consume(db, 'h'.repeat(64), NOW + 1),
      adminLinks.consume(db, 'h'.repeat(64), NOW + 1),
    ]);
    expect(results.filter((r) => r !== null)).toEqual(['sam.staff@example.invalid']);
  });

  it('rejects an expired link and leaves it unconsumed', async () => {
    await adminLinks.create(db, link());
    expect(await adminLinks.consume(db, 'h'.repeat(64), NOW + 15 * 60 * 1000)).toBeNull();
  });

  it('rejects an unknown hash', async () => {
    expect(await adminLinks.consume(db, 'x'.repeat(64), NOW)).toBeNull();
  });

  it('never consumes a challenge of another purpose even with the same hash', async () => {
    await env.DB.prepare(
      `INSERT INTO otp_challenges (id, purpose, email, share_id, code_hash, attempts, expires_at, consumed_at, created_at)
       VALUES ('c1', 'staff', 'sam.staff@example.invalid', NULL, ?, 0, ?, NULL, ?)`,
    )
      .bind('h'.repeat(64), NOW + 1000, NOW)
      .run();
    expect(await adminLinks.consume(db, 'h'.repeat(64), NOW + 1)).toBeNull();
  });
});
