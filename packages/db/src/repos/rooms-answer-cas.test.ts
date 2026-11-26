import { env } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@vision/core';
import { createDb, schema, users, type Db } from '../index.js';
import { answerLoadedQuestion, answerQuestion, resolveQuestion } from './rooms.js';

const db: Db = createDb(env.DB);
let clock = 1_700_000_000_000;
const tick = () => (clock += 1000);

beforeEach(async () => {
  await env.DB.batch(
    ['audit_log', 'share_questions', 'viewers', 'share_items', 'shares', 'videos', 'users'].map(
      (t) => env.DB.prepare(`DELETE FROM ${t}`),
    ),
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
  const askedAt = tick();
  const questionId = newId(askedAt);
  await db.insert(schema.shareQuestions).values({
    id: questionId,
    shareId,
    viewerId,
    videoId,
    body: 'How many days?',
    status: 'open',
    createdAt: askedAt,
  });
  return { user, shareId, viewerId, questionId };
}

function answerInput(shareId: string, questionId: string, answer: string, by: string, at: number) {
  return {
    shareId,
    questionId,
    answer,
    by,
    at,
    audit: {
      actorType: 'user' as const,
      actorId: by,
      action: 'share.question_answer',
      targetType: 'share',
      targetId: shareId,
      metadata: { questionId },
      at,
    },
  };
}

async function stored(questionId: string) {
  const [row] = await db
    .select({
      status: schema.shareQuestions.status,
      answer: schema.shareQuestions.answer,
      answeredBy: schema.shareQuestions.answeredBy,
      answeredAt: schema.shareQuestions.answeredAt,
      resolvedAt: schema.shareQuestions.resolvedAt,
    })
    .from(schema.shareQuestions)
    .where(eq(schema.shareQuestions.id, questionId));
  if (!row) throw new Error(`question ${questionId} missing`);
  return row;
}

describe('question answer compare-and-swap', () => {
  it('answers the status just loaded, and a later call that reloads', async () => {
    const { user, shareId, questionId } = await seed();
    const firstAt = tick();
    const first = await answerQuestion(
      db,
      answerInput(shareId, questionId, 'Ten days', user.id, firstAt),
    );
    expect(first).toBe(true);
    expect(await stored(questionId)).toEqual({
      status: 'answered',
      answer: 'Ten days',
      answeredBy: user.id,
      answeredAt: firstAt,
      resolvedAt: null,
    });

    const secondAt = tick();
    const second = await answerQuestion(
      db,
      answerInput(shareId, questionId, 'Twelve days', user.id, secondAt),
    );
    expect(second).toBe(true);
    expect(await stored(questionId)).toEqual({
      status: 'answered',
      answer: 'Twelve days',
      answeredBy: user.id,
      answeredAt: secondAt,
      resolvedAt: null,
    });
  });

  it('does not answer a resolved question', async () => {
    const { user, shareId, viewerId, questionId } = await seed();
    const answeredAt = tick();
    expect(
      await answerQuestion(db, answerInput(shareId, questionId, 'Ten days', user.id, answeredAt)),
    ).toBe(true);
    const resolvedAt = tick();
    expect(await resolveQuestion(db, { shareId, viewerId, questionId, at: resolvedAt })).toBe(true);

    const later = tick();
    const applied = await answerQuestion(
      db,
      answerInput(shareId, questionId, 'Replaced', user.id, later),
    );
    expect(applied).toBe(false);
    expect(await stored(questionId)).toEqual({
      status: 'resolved',
      answer: 'Ten days',
      answeredBy: user.id,
      answeredAt,
      resolvedAt,
    });
  });

  it('leaves the stored answer when the snapshot status is stale', async () => {
    const { user, shareId, viewerId, questionId } = await seed();
    const keptAt = tick();
    expect(
      await answerQuestion(db, answerInput(shareId, questionId, 'Kept answer', user.id, keptAt)),
    ).toBe(true);

    const staleAt = tick();
    const applied = await answerLoadedQuestion(
      db,
      answerInput(shareId, questionId, 'Overwrite', user.id, staleAt),
      { status: 'open', viewerId },
    );
    expect(applied).toBe(false);
    expect(await stored(questionId)).toEqual({
      status: 'answered',
      answer: 'Kept answer',
      answeredBy: user.id,
      answeredAt: keptAt,
      resolvedAt: null,
    });
    const audits = await db
      .select({ createdAt: schema.auditLog.createdAt })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'share.question_answer'));
    expect(audits.map((row) => row.createdAt)).toEqual([keptAt]);
  });

  it('leaves the stored answer when the caller still holds open', async () => {
    const { user, shareId, questionId } = await seed();
    const keptAt = tick();
    expect(
      await answerQuestion(db, answerInput(shareId, questionId, 'Kept answer', user.id, keptAt)),
    ).toBe(true);

    const staleAt = tick();
    const applied = await answerQuestion(
      db,
      answerInput(shareId, questionId, 'Overwrite', user.id, staleAt),
      'open',
    );
    expect(applied).toBe(false);
    expect(await stored(questionId)).toEqual({
      status: 'answered',
      answer: 'Kept answer',
      answeredBy: user.id,
      answeredAt: keptAt,
      resolvedAt: null,
    });
    const audits = await db
      .select({ createdAt: schema.auditLog.createdAt })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'share.question_answer'));
    expect(audits.map((row) => row.createdAt)).toEqual([keptAt]);
  });

  it('replaces the text when the caller holds the answered status', async () => {
    const { user, shareId, questionId } = await seed();
    const keptAt = tick();
    expect(
      await answerQuestion(db, answerInput(shareId, questionId, 'Kept answer', user.id, keptAt)),
    ).toBe(true);

    const nextAt = tick();
    const applied = await answerQuestion(
      db,
      answerInput(shareId, questionId, 'Twelve days', user.id, nextAt),
      'answered',
    );
    expect(applied).toBe(true);
    expect(await stored(questionId)).toEqual({
      status: 'answered',
      answer: 'Twelve days',
      answeredBy: user.id,
      answeredAt: nextAt,
      resolvedAt: null,
    });
  });
});
