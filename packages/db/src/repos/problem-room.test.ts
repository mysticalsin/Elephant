import { env } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@vision/core';
import { createDb, schema, users, type Db } from '../index.js';
import { saveAssumption } from './problem-room.js';

const db: Db = createDb(env.DB);
let clock = 1_700_000_000_000;
const tick = () => (clock += 1000);

beforeEach(async () => {
  await env.DB.batch(
    [
      'assumption_entries',
      'buyer_content_clock',
      'calculator_opens',
      'champion_briefs',
      'proof_bindings',
      'problem_templates',
      'viewers',
      'share_items',
      'shares',
      'videos',
      'users',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
});

async function seed() {
  const user = await users.create(db, {
    email: 'staff@example.test',
    role: 'admin',
    createdAt: tick(),
  });
  const now = tick();
  const videoId = newId(now);
  await db.insert(schema.videos).values({
    id: videoId,
    title: 'Synthetic story',
    status: 'published',
    section: 'anonymised',
    createdAt: now,
    updatedAt: now,
  });
  const shareId = newId(now);
  await db.insert(schema.shares).values({
    id: shareId,
    tokenHash: `hash-${shareId}`,
    createdBy: user.id,
    createdAt: now,
  });
  const viewerId = newId(now);
  await db.insert(schema.viewers).values({
    id: viewerId,
    shareId,
    email: 'buyer@example.test',
    domain: 'example.test',
    origin: 'invited',
    firstVerifiedAt: now,
    lastSeenAt: now,
  });
  return { shareId, viewerId };
}

describe('assumption entries', () => {
  it('keeps one row per buyer, updates in place, and does not move first_stored_at', async () => {
    const { shareId, viewerId } = await seed();
    const first = await saveAssumption(db, {
      shareId,
      viewerId,
      assumptionId: 'days',
      value: 10,
      unit: 'days',
      min: 0,
      max: 90,
      at: 1_000,
    });
    const replaced = await saveAssumption(db, {
      shareId,
      viewerId,
      assumptionId: 'days',
      value: 12,
      unit: 'days',
      min: 0,
      max: 90,
      at: 9_000,
    });
    expect(replaced.id).toBe(first.id);
    expect(replaced.value).toBe(12);
    expect(replaced.firstStoredAt).toBe(first.firstStoredAt);
    const rows = await db.select().from(schema.assumptionEntries);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.firstStoredAt).toBe(1_000);
  });

  it('refuses a value outside the range and does not store a missing row as zero', async () => {
    const { shareId, viewerId } = await seed();
    await saveAssumption(db, {
      shareId,
      viewerId,
      assumptionId: 'days',
      value: 10,
      unit: 'days',
      min: 0,
      max: 90,
      at: 1_000,
    });
    await expect(
      saveAssumption(db, {
        shareId,
        viewerId,
        assumptionId: 'days',
        value: 200,
        unit: 'days',
        min: 0,
        max: 90,
        at: 2_000,
      }),
    ).rejects.toThrow();
    const [kept] = await db.select().from(schema.assumptionEntries);
    expect(kept?.value).toBe(10);

    const missing = await db
      .select()
      .from(schema.assumptionEntries)
      .where(eq(schema.assumptionEntries.assumptionId, 'never-saved'));
    expect(missing).toEqual([]);
  });
});

describe('buyer content clock', () => {
  it('reuses first_stored_at after a content delete that is not a purge', async () => {
    const { shareId, viewerId } = await seed();
    await saveAssumption(db, {
      shareId,
      viewerId,
      assumptionId: 'days',
      value: 10,
      unit: 'days',
      min: 0,
      max: 90,
      at: 1_000,
    });
    await db.delete(schema.assumptionEntries);
    const clock = await db.select().from(schema.buyerContentClock);
    const entry = clock.find((row) => row.kind === 'entry');
    const open = clock.find((row) => row.kind === 'open');
    expect(entry?.firstStoredAt).toBe(1_000);
    expect(open?.firstStoredAt).toBe(1_000);
    expect(Object.keys(entry ?? {}).sort()).toEqual(['firstStoredAt', 'key', 'kind']);

    const again = await saveAssumption(db, {
      shareId,
      viewerId,
      assumptionId: 'days',
      value: 11,
      unit: 'days',
      min: 0,
      max: 90,
      at: 50_000,
    });
    expect(again.firstStoredAt).toBe(1_000);
    expect(again.value).toBe(11);
  });
});
