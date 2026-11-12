import { env } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { CONSENT_POLICY_VERSION, newId, summarizeViewers } from '@vision/core';
import {
  adminAnalytics,
  createDb,
  isForeignKeyViolation,
  isUniqueViolation,
  rooms,
  schema,
  sessions,
  shares,
  stats,
  users,
  videos,
  type Db,
  type VideoStatus,
} from '../src/index.js';

const db: Db = createDb(env.DB);

// Tests share one D1 database; start each from empty tables.
beforeEach(async () => {
  await env.DB.batch(
    [
      'view_events',
      'view_stats',
      'viewer_consents',
      'viewers',
      'share_items',
      'shares',
      'video_customers',
      'video_use_cases',
      'search_chunks',
      'video_versions',
      'videos',
      'taxonomy_terms',
      'customers',
      'sessions',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
});

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error('expected the promise to reject');
}

let clock = 1_700_000_000_000;
const tick = () => (clock += 1000);

async function seedUser(email = 'tony@mantu.com') {
  return users.create(db, { email, role: 'admin', createdAt: tick() });
}

async function seedVideo(
  overrides: Partial<typeof schema.videos.$inferInsert> & { status?: VideoStatus } = {},
) {
  const now = tick();
  const row: typeof schema.videos.$inferInsert = {
    id: newId(now),
    title: 'A video',
    status: 'published',
    section: 'anonymised',
    createdAt: now,
    updatedAt: now,
    publishedAt: now,
    ...overrides,
  };
  await db.insert(schema.videos).values(row);
  return row.id;
}

const library = { scope: { kind: 'library' } } as const;

describe('users', () => {
  it('finds a user by email and by id', async () => {
    const u = await seedUser();
    expect(await users.findByEmail(db, 'tony@mantu.com')).toMatchObject({
      id: u.id,
      role: 'admin',
    });
    expect(await users.findById(db, u.id)).toMatchObject({ email: 'tony@mantu.com' });
    expect(await users.findByEmail(db, 'nobody@mantu.com')).toBeNull();
  });

  it('normalizes the email on create and lookup', async () => {
    const u = await users.create(db, {
      email: '  Tony@Mantu.COM ',
      role: 'member',
      createdAt: tick(),
    });
    expect(u.email).toBe('tony@mantu.com');
    expect((await users.findByEmail(db, 'TONY@mantu.com'))?.id).toBe(u.id);
  });

  it('enforces unique users.email', async () => {
    await seedUser('dup@mantu.com');
    const err = await rejection(
      users.create(db, { email: 'dup@mantu.com', role: 'member', createdAt: tick() }),
    );
    expect(isUniqueViolation(err)).toBe(true);
  });
});

describe('sessions', () => {
  it('stores, finds and deletes a session by hash', async () => {
    const u = await seedUser();
    const now = tick();
    await sessions.create(db, {
      idHash: 'hash-1',
      userId: u.id,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + 1000,
    });
    expect(await sessions.findByIdHash(db, 'hash-1')).toMatchObject({ userId: u.id });
    await sessions.deleteByIdHash(db, 'hash-1');
    expect(await sessions.findByIdHash(db, 'hash-1')).toBeNull();
  });
});

describe('foreign keys and cascades', () => {
  it('cascades video_customers and video_use_cases when the video is deleted', async () => {
    const videoId = await seedVideo();
    const customerId = newId();
    const termId = newId();
    await db.insert(schema.customers).values({ id: customerId, name: 'Acme', createdAt: tick() });
    await db
      .insert(schema.taxonomyTerms)
      .values({ id: termId, kind: 'use_case', name: 'RCA', slug: 'rca', createdAt: tick() });
    await db.insert(schema.videoCustomers).values({ videoId, customerId });
    await db.insert(schema.videoUseCases).values({ videoId, termId });

    await db.delete(schema.videos).where(eq(schema.videos.id, videoId));

    expect(await db.select().from(schema.videoCustomers)).toEqual([]);
    expect(await db.select().from(schema.videoUseCases)).toEqual([]);
    // The customer itself survives.
    expect(await db.select().from(schema.customers)).toHaveLength(1);
  });

  it('enforces foreign keys', async () => {
    const err = await rejection(
      db.insert(schema.videoCustomers).values({ videoId: newId(), customerId: newId() }),
    );
    expect(isForeignKeyViolation(err)).toBe(true);
  });

  it('cascades shares to items, recipients, viewers and stats', async () => {
    const owner = await seedUser();
    const videoId = await seedVideo();
    const shareId = newId();
    const viewerId = newId();
    await db.insert(schema.shares).values({
      id: shareId,
      tokenHash: 'th',
      createdBy: owner.id,
      createdAt: tick(),
    });
    await db.insert(schema.shareItems).values({ shareId, videoId, position: 0 });
    await db
      .insert(schema.shareRecipients)
      .values({ shareId, email: 'a@client.com', invitedAt: tick() });
    await db.insert(schema.viewers).values({
      id: viewerId,
      shareId,
      email: 'a@client.com',
      domain: 'client.com',
      origin: 'invited',
      firstVerifiedAt: tick(),
      lastSeenAt: tick(),
    });
    await stats.upsertViewStat(db, { shareId, viewerId, videoId }, { opens: 1, at: tick() });

    await db.delete(schema.shares).where(eq(schema.shares.id, shareId));

    for (const t of [schema.shareItems, schema.shareRecipients, schema.viewers, schema.viewStats]) {
      expect(await db.select().from(t)).toEqual([]);
    }
  });
});

describe('videos.listPublished', () => {
  it('never returns a video whose status is not published', async () => {
    const published = await seedVideo({ title: 'live' });
    for (const status of ['processing', 'needs_review', 'archived', 'deleted'] as const) {
      await seedVideo({ title: status, status, publishedAt: null });
      // A stale published_at on a non-published row must not leak it either.
      await seedVideo({ title: `${status}-stale`, status });
    }
    const { items } = await videos.listPublished(db, library);
    expect(items.map((v) => v.id)).toEqual([published]);
  });

  async function pageAll(limit: number): Promise<string[]> {
    const seen: string[] = [];
    let cursor: videos.VideoCursor | undefined;
    do {
      const page = await videos.listPublished(db, { ...library, limit }, cursor);
      seen.push(...page.items.map((v) => v.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return seen;
  }

  it('orders newest first and pages with a cursor without gaps or repeats', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await seedVideo({ title: `v${i}` }));
    const expected = [...ids].reverse();
    expect(await pageAll(3)).toEqual(expected);
    expect(await pageAll(1)).toEqual(expected);
  });

  it('breaks published_at ties by id descending when a page boundary splits the tie', async () => {
    const sameMs = 1_800_000_000_000;
    const older = await seedVideo({ publishedAt: sameMs - 1 });
    const tied = [
      await seedVideo({ publishedAt: sameMs }),
      await seedVideo({ publishedAt: sameMs }),
      await seedVideo({ publishedAt: sameMs }),
    ];
    const newer = await seedVideo({ publishedAt: sameMs + 1 });
    const expected = [newer, ...[...tied].sort().reverse(), older];

    // limit 1: every boundary lands inside the tie; limit 2: the tie straddles pages 1 and 2.
    expect(await pageAll(1)).toEqual(expected);
    expect(await pageAll(2)).toEqual(expected);
    expect(await pageAll(3)).toEqual(expected);
  });

  it('filters by section, customer and use case', async () => {
    const named = await seedVideo({ section: 'customers' });
    const anon = await seedVideo({ section: 'anonymised' });
    const customerId = newId();
    const termId = newId();
    await db.insert(schema.customers).values({ id: customerId, name: 'Acme', createdAt: tick() });
    await db
      .insert(schema.taxonomyTerms)
      .values({ id: termId, kind: 'use_case', name: 'RCA', slug: 'rca', createdAt: tick() });
    await db.insert(schema.videoCustomers).values({ videoId: named, customerId });
    await db.insert(schema.videoUseCases).values({ videoId: anon, termId });

    const ids = async (f: Parameters<typeof videos.listPublished>[1]) =>
      (await videos.listPublished(db, f)).items.map((v) => v.id);

    expect(await ids({ ...library, section: 'customers' })).toEqual([named]);
    expect(await ids({ ...library, section: 'anonymised' })).toEqual([anon]);
    expect(await ids({ ...library, customerId })).toEqual([named]);
    expect(await ids({ ...library, useCaseId: termId })).toEqual([anon]);
  });

  it('restricts to an explicit video id scope', async () => {
    const a = await seedVideo();
    await seedVideo();
    const { items } = await videos.listPublished(db, { scope: { kind: 'videos', videoIds: [a] } });
    expect(items.map((v) => v.id)).toEqual([a]);
    const none = await videos.listPublished(db, { scope: { kind: 'videos', videoIds: [] } });
    expect(none.items).toEqual([]);
  });
});

describe('shares.findByTokenHash', () => {
  it('finds a share by its token hash and returns null otherwise', async () => {
    const owner = await seedUser();
    const share = await shares.create(db, {
      tokenHash: 'abc123',
      createdBy: owner.id,
      title: 'Reel',
      expiresAt: null,
      createdAt: tick(),
    });
    expect(await shares.findByTokenHash(db, 'abc123')).toMatchObject({
      id: share.id,
      watermark: true,
      revokedAt: null,
    });
    expect(await shares.findByTokenHash(db, 'nope')).toBeNull();
  });

  it('enforces unique token_hash', async () => {
    const owner = await seedUser();
    const base = { tokenHash: 'same', createdBy: owner.id, expiresAt: null, createdAt: tick() };
    await shares.create(db, base);
    expect(isUniqueViolation(await rejection(shares.create(db, base)))).toBe(true);
  });
});

describe('viewer counts', () => {
  it('excludes a viewer who declined tracking, and still counts everyone else', async () => {
    const owner = await seedUser();
    const share = await shares.create(db, {
      tokenHash: 'count',
      createdBy: owner.id,
      title: 'Reel',
      expiresAt: null,
      createdAt: tick(),
    });
    const declined = CONSENT_POLICY_VERSION;
    const older = 'viewer-analytics-v0';
    async function person(
      email: string,
      receipts: readonly { analytics: boolean; policy: string }[] = [],
    ) {
      const at = tick();
      const id = newId(at);
      await db.insert(schema.viewers).values({
        id,
        shareId: share.id,
        email,
        domain: 'client.com',
        origin: 'invited',
        firstVerifiedAt: at,
        lastSeenAt: at,
      });
      for (const receipt of receipts) {
        const decidedAt = tick();
        await db.insert(schema.viewerConsents).values({
          id: newId(decidedAt),
          viewerId: id,
          analytics: receipt.analytics,
          policyVersion: receipt.policy,
          decidedAt,
        });
      }
    }
    await person('none@client.com');
    await person('no@client.com', [{ analytics: false, policy: declined }]);
    await person('yes@client.com', [{ analytics: true, policy: declined }]);
    await person('old@client.com', [{ analytics: false, policy: older }]);
    await person('changed@client.com', [
      { analytics: false, policy: declined },
      { analytics: true, policy: declined },
    ]);
    await person('revoked@client.com', [
      { analytics: true, policy: declined },
      { analytics: false, policy: declined },
    ]);

    const now = tick();
    const page = await shares.list(db, { limit: 10, now });
    expect(page.items.map((item) => item.viewerCount)).toEqual([4]);
    expect((await shares.totalsOf(db, share.id)).viewers).toBe(4);
    expect((await adminAnalytics.globalAnalytics(db, { since: 0, now })).totals.viewers).toBe(4);
  });

  it('drops a later decline from totals, completion, timeline, list and admin sums', async () => {
    const owner = await seedUser();
    const at = tick();
    const videoId = newId(at);
    const versionId = newId(at);
    await db.insert(schema.videos).values({
      id: videoId,
      title: 'A video',
      status: 'published',
      section: 'anonymised',
      createdAt: at,
      updatedAt: at,
      publishedAt: at,
    });
    await db.insert(schema.videoVersions).values({
      id: versionId,
      videoId,
      number: 1,
      durationMs: 90_000,
      createdAt: at,
    });
    await db
      .update(schema.videos)
      .set({ publishedVersionId: versionId })
      .where(eq(schema.videos.id, videoId));
    const share = await shares.create(db, {
      tokenHash: 'decline-later',
      createdBy: owner.id,
      title: 'Reel',
      expiresAt: null,
      createdAt: at,
    });
    await db.insert(schema.shareItems).values({ shareId: share.id, videoId, position: 0 });
    const declinedId = newId(tick());
    const keptId = newId(tick());
    await db.insert(schema.viewers).values([
      {
        id: declinedId,
        shareId: share.id,
        email: 'no@client.com',
        domain: 'client.com',
        origin: 'forward',
        firstVerifiedAt: at,
        lastSeenAt: at,
      },
      {
        id: keptId,
        shareId: share.id,
        email: 'yes@client.com',
        domain: 'client.com',
        origin: 'invited',
        firstVerifiedAt: at,
        lastSeenAt: at,
      },
    ]);
    const allowAt = tick();
    await db.insert(schema.viewerConsents).values([
      {
        id: newId(allowAt),
        viewerId: declinedId,
        analytics: true,
        policyVersion: CONSENT_POLICY_VERSION,
        decidedAt: allowAt,
      },
      {
        id: newId(allowAt),
        viewerId: keptId,
        analytics: true,
        policyVersion: CONSENT_POLICY_VERSION,
        decidedAt: allowAt,
      },
    ]);
    await db.insert(schema.viewStats).values([
      {
        shareId: share.id,
        viewerId: declinedId,
        videoId,
        opens: 1,
        plays: 1,
        watchedMs: 40_000,
        maxPositionMs: 80_000,
        completed: false,
        lastAt: allowAt,
      },
      {
        shareId: share.id,
        viewerId: keptId,
        videoId,
        opens: 1,
        plays: 2,
        watchedMs: 1_000,
        maxPositionMs: 45_000,
        completed: false,
        lastAt: allowAt,
      },
    ]);
    await db.insert(schema.viewEvents).values([
      {
        id: newId(allowAt),
        shareId: share.id,
        viewerId: declinedId,
        videoId,
        type: 'play',
        positionMs: 80_000,
        watchedMs: 40_000,
        createdAt: allowAt,
      },
      {
        id: newId(allowAt + 1),
        shareId: share.id,
        viewerId: keptId,
        videoId,
        type: 'play',
        positionMs: 45_000,
        watchedMs: 1_000,
        createdAt: allowAt + 1,
      },
    ]);

    await rooms.recordConsent(db, {
      viewerId: declinedId,
      analytics: false,
      policyVersion: CONSENT_POLICY_VERSION,
      at: tick(),
    });

    const totals = await shares.totalsOf(db, share.id);
    expect(totals).toMatchObject({ viewers: 1, forwards: 0, plays: 2, watchedMs: 1_000, opens: 1 });
    expect(await shares.timelineOf(db, share.id, 20)).toEqual([
      expect.objectContaining({ email: 'yes@client.com', type: 'play' }),
    ]);
    const completion = await shares.completionOf(db, share.id, [videoId]);
    expect(completion.byVideo).toEqual([{ videoId, average: 0.5, started: 1 }]);
    expect(completion.average).toBe(0.5);
    const page = await shares.list(db, { limit: 10, now: tick() });
    expect(page.items.map((item) => ({ opens: item.opens, plays: item.plays }))).toEqual([
      { opens: 1, plays: 2 },
    ]);
    const global = await adminAnalytics.globalAnalytics(db, { since: 0, now: tick() });
    expect(global.totals.plays).toBe(1);
    expect(global.totals.watchedMs).toBe(1_000);
    expect(global.totals.forwards).toBe(0);
    expect(global.recentForwards).toEqual([]);
    expect(global.topByPlays).toEqual([
      expect.objectContaining({ videoId, plays: 1, watchedMs: 1_000 }),
    ]);
    expect(await adminAnalytics.videoEngagement(db, videoId)).toMatchObject({
      views: 1,
      plays: 2,
    });
    const people = await shares.viewersOf(db, share.id, 10);
    const declined = people.find((person) => person.email === 'no@client.com');
    expect(
      summarizeViewers(
        declined ? [declined] : [],
        await shares.viewStatsFor(db, share.id, [declinedId]),
        new Map([[videoId, 90_000]]),
      ),
    ).toEqual([
      expect.objectContaining({
        email: 'no@client.com',
        opens: null,
        plays: null,
        watchedMs: null,
        completionByVideo: null,
      }),
    ]);
  });
});

describe('stats.upsertViewStat', () => {
  async function fixture() {
    const owner = await seedUser();
    const videoId = await seedVideo();
    const share = await shares.create(db, {
      tokenHash: 'h',
      createdBy: owner.id,
      expiresAt: null,
      createdAt: tick(),
    });
    const viewerId = newId();
    await db.insert(schema.viewers).values({
      id: viewerId,
      shareId: share.id,
      email: 'v@client.com',
      domain: 'client.com',
      origin: 'invited',
      firstVerifiedAt: tick(),
      lastSeenAt: tick(),
    });
    return { key: { shareId: share.id, viewerId, videoId } };
  }

  it('creates the row on first call', async () => {
    const { key } = await fixture();
    await stats.upsertViewStat(db, key, { opens: 1, at: 10 });
    expect(await stats.get(db, key)).toMatchObject({
      opens: 1,
      plays: 0,
      watchedMs: 0,
      maxPositionMs: 0,
      completed: false,
      lastAt: 10,
    });
  });

  it('accumulates watched_ms and counters, and keeps the maximum position', async () => {
    const { key } = await fixture();
    await stats.upsertViewStat(db, key, {
      plays: 1,
      watchedMs: 10_000,
      positionMs: 40_000,
      at: 10,
    });
    await stats.upsertViewStat(db, key, { watchedMs: 10_000, positionMs: 20_000, at: 20 });
    await stats.upsertViewStat(db, key, { watchedMs: 5_000, positionMs: 55_000, at: 30 });
    await stats.upsertViewStat(db, key, { watchedMs: 1_000, positionMs: 30_000, at: 25 });
    expect(await stats.get(db, key)).toMatchObject({
      plays: 1,
      watchedMs: 26_000,
      maxPositionMs: 55_000,
      lastAt: 30,
    });
  });

  it('latches completed once true', async () => {
    const { key } = await fixture();
    await stats.upsertViewStat(db, key, { completed: true, at: 10 });
    await stats.upsertViewStat(db, key, { completed: false, watchedMs: 1, at: 11 });
    expect((await stats.get(db, key))?.completed).toBe(true);
  });

  it('is atomic under concurrent updates', async () => {
    const { key } = await fixture();
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        stats.upsertViewStat(db, key, { watchedMs: 1_000, positionMs: i * 1000, at: i }),
      ),
    );
    expect(await stats.get(db, key)).toMatchObject({ watchedMs: 10_000, maxPositionMs: 9_000 });
  });
});

describe('search_fts (FTS5)', () => {
  async function chunk(videoId: string, versionId: string, text: string) {
    const id = newId();
    await db
      .insert(schema.searchChunks)
      .values({ id, videoId, versionId, kind: 'transcript', text });
    return id;
  }
  async function match(q: string): Promise<string[]> {
    const { results } = await env.DB.prepare(
      `SELECT c.id FROM search_fts f JOIN search_chunks c ON c.rowid = f.rowid WHERE search_fts MATCH ?1 ORDER BY c.id`,
    )
      .bind(q)
      .all<{ id: string }>();
    return results.map((r) => r.id);
  }
  async function version() {
    const videoId = await seedVideo();
    const versionId = newId();
    await db
      .insert(schema.videoVersions)
      .values({ id: versionId, videoId, number: 1, createdAt: tick() });
    return { videoId, versionId };
  }

  it('makes an inserted chunk matchable', async () => {
    const { videoId, versionId } = await version();
    const a = await chunk(videoId, versionId, 'Please settle the invoice by Friday');
    await chunk(videoId, versionId, 'Nothing relevant here');
    expect(await match('invoice')).toEqual([a]);
  });

  it('stops matching deleted chunks and re-indexes updated ones', async () => {
    const { videoId, versionId } = await version();
    const a = await chunk(videoId, versionId, 'the invoice');
    const b = await chunk(videoId, versionId, 'the contract');

    await db.delete(schema.searchChunks).where(eq(schema.searchChunks.id, a));
    expect(await match('invoice')).toEqual([]);

    await db
      .update(schema.searchChunks)
      .set({ text: 'the invoice again' })
      .where(eq(schema.searchChunks.id, b));
    expect(await match('invoice')).toEqual([b]);
    expect(await match('contract')).toEqual([]);
  });
});
