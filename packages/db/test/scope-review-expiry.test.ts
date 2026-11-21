import { env } from 'cloudflare:test';
import { drizzle } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it } from 'vitest';
import { access, recordAudit, schema, type Db } from '../src/index.js';

const NOW = 1_700_000_000_000;
const ROW_COUNT = 4_000;
/**
 * Round trips for the whole pass. One query per review is thousands; a bounded scan stays
 * under this even when every review is already expired.
 */
const MAX_QUERIES = 32;

const USER_A = 'user_scope_a';
const USER_B = 'user_scope_b';
const EMAIL_A = 'scope-a@vision.invalid';
const EMAIL_B = 'scope-b@vision.invalid';

function reviewId(n: number): string {
  return `sr-${n.toString().padStart(4, '0')}`;
}

function userIdFor(n: number): string {
  return n < ROW_COUNT / 2 ? USER_A : USER_B;
}

function regionsFor(n: number): string[] {
  return n % 2 === 0 ? ['emea'] : ['amer', 'emea'];
}

/**
 * What sign-in runs (apps/api/src/access-scope.ts `auditExpiredExceptions`): load expired
 * reviews, then one audit-log read and maybe one insert per row. The repo has to keep this
 * walk from issuing a query per review.
 */
async function expireLikeSignIn(db: Db, now: number): Promise<void> {
  const rows = await access.expiredExceptions(db, now);
  for (const row of rows) {
    if (await access.exceptionAudited(db, row.id)) continue;
    await recordAudit(db, {
      actorType: 'system',
      action: 'access.exception_expire',
      targetType: 'scope_review',
      targetId: row.id,
      metadata: {
        userId: row.userId,
        regions: row.exceptionRegions,
        why: 'The exception reached its expiry',
      },
      at: now,
    });
  }
}

function countedDb(): { db: Db; queries: { n: number } } {
  const queries = { n: 0 };
  const base = drizzle(env.DB, {
    schema,
    logger: {
      logQuery() {
        queries.n += 1;
      },
    },
  });
  const db = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'batch') {
        return (...args: unknown[]) => {
          // D1 counts db.batch as one query. The logger does not see statements inside it.
          queries.n += 1;
          return (target.batch as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as Db;
  return { db, queries };
}

async function insertUser(id: string, email: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO users (id, email, name, role, created_at) VALUES (?, ?, 'Scope Scan', 'member', ?)`,
  )
    .bind(id, email, NOW - 60_000)
    .run();
}

const REVIEW_INSERT = `INSERT INTO scope_reviews (
  id, user_id, reason, status, exception_regions, exception_expires_at,
  resolved_by, resolution_reason, created_at, resolved_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

async function insertReviews(
  rows: readonly (readonly [
    string,
    string,
    string,
    string,
    string | null,
    number | null,
    string | null,
    string | null,
    number,
    number | null,
  ])[],
): Promise<void> {
  const stmt = env.DB.prepare(REVIEW_INSERT);
  const chunk = 80;
  for (let i = 0; i < rows.length; i += chunk) {
    await env.DB.batch(rows.slice(i, i + chunk).map((args) => stmt.bind(...args)));
  }
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM audit_log WHERE target_id IN (
        SELECT id FROM scope_reviews WHERE user_id IN (
          SELECT id FROM users WHERE email LIKE '%@vision.invalid'
        )
      )`,
    ),
    env.DB.prepare(
      `DELETE FROM scope_reviews WHERE user_id IN (
        SELECT id FROM users WHERE email LIKE '%@vision.invalid'
      )`,
    ),
    env.DB.prepare(
      `DELETE FROM user_roles WHERE user_id IN (
        SELECT id FROM users WHERE email LIKE '%@vision.invalid'
      )`,
    ),
    env.DB.prepare(`DELETE FROM users WHERE email LIKE '%@vision.invalid'`),
  ]);
});

describe('expired scope-review audits', () => {
  const db = drizzle(env.DB, { schema });

  it('audits each expired exception once and leaves the others alone', async () => {
    await insertUser('user_scope_cases', 'cases@vision.invalid');
    const base = [
      'missing:location',
      'resolved',
      '["emea"]',
      NOW - 1,
      'user_scope_cases',
      'Office confirmed',
      NOW - 10_000,
      NOW - 10_000,
    ] as const;
    await insertReviews([
      ['case-expired', 'user_scope_cases', ...base],
      ['case-future', 'user_scope_cases', ...base.slice(0, 3), NOW + 86_400_000, ...base.slice(4)],
      ['case-no-expiry', 'user_scope_cases', ...base.slice(0, 3), null, ...base.slice(4)],
      ['case-no-regions', 'user_scope_cases', base[0], base[1], null, NOW - 1, ...base.slice(4)],
      [
        'case-open',
        'user_scope_cases',
        'unmapped:team:exec',
        'open',
        '["emea"]',
        NOW - 1,
        null,
        null,
        NOW - 10_000,
        null,
      ],
      ['case-empty', 'user_scope_cases', base[0], base[1], '[]', NOW - 1, ...base.slice(4)],
      ['case-done', 'user_scope_cases', base[0], base[1], '["apac"]', NOW - 1, ...base.slice(4)],
    ]);
    await env.DB.prepare(
      `INSERT INTO audit_log (
        id, actor_type, actor_id, action, target_type, target_id, metadata, ip_prefix, created_at
      ) VALUES (?, 'system', NULL, 'access.exception_expire', 'scope_review', 'case-done', ?, NULL, ?)`,
    )
      .bind('audit-case-done', '{"why":"already recorded"}', NOW - 5)
      .run();

    await expireLikeSignIn(db, NOW);
    await expireLikeSignIn(db, NOW);

    const rows = await env.DB.prepare(
      `SELECT target_id, metadata, actor_type, actor_id, action, target_type, ip_prefix, created_at
       FROM audit_log WHERE action = 'access.exception_expire' ORDER BY target_id`,
    ).all<{
      target_id: string;
      metadata: string;
      actor_type: string;
      actor_id: string | null;
      action: string;
      target_type: string;
      ip_prefix: string | null;
      created_at: number;
    }>();
    expect(rows.results.map((row) => row.target_id)).toEqual([
      'case-done',
      'case-empty',
      'case-expired',
    ]);
    const byId = new Map(rows.results.map((row) => [row.target_id, row]));
    expect(JSON.parse(byId.get('case-done')?.metadata ?? 'null')).toEqual({
      why: 'already recorded',
    });
    expect(byId.get('case-done')).toMatchObject({ created_at: NOW - 5 });
    for (const id of ['case-expired', 'case-empty'] as const) {
      const row = byId.get(id);
      expect(row).toMatchObject({
        actor_type: 'system',
        actor_id: null,
        action: 'access.exception_expire',
        target_type: 'scope_review',
        ip_prefix: null,
        created_at: NOW,
      });
      expect(JSON.parse(row?.metadata ?? 'null')).toEqual({
        userId: 'user_scope_cases',
        regions: id === 'case-empty' ? [] : ['emea'],
        why: 'The exception reached its expiry',
      });
    }
  });

  it('audits 4000 expired reviews with a bounded query count, once', async () => {
    await insertUser(USER_A, EMAIL_A);
    await insertUser(USER_B, EMAIL_B);
    const expired: (readonly [
      string,
      string,
      string,
      string,
      string | null,
      number | null,
      string | null,
      string | null,
      number,
      number | null,
    ])[] = [];
    for (let n = 0; n < ROW_COUNT; n++) {
      const userId = userIdFor(n);
      expired.push([
        reviewId(n),
        userId,
        'missing:location',
        'resolved',
        JSON.stringify(regionsFor(n)),
        NOW - 1,
        userId,
        'Office confirmed',
        NOW - 10_000,
        NOW - 10_000,
      ]);
    }
    await insertReviews(expired);
    await insertReviews([
      [
        'sr-future',
        USER_A,
        'missing:location',
        'resolved',
        '["emea"]',
        NOW + 86_400_000,
        USER_A,
        'Still open',
        NOW - 10_000,
        NOW - 10_000,
      ],
      [
        'sr-no-expiry',
        USER_A,
        'missing:location',
        'resolved',
        '["emea"]',
        null,
        USER_A,
        'No clock',
        NOW - 10_000,
        NOW - 10_000,
      ],
      [
        'sr-no-regions',
        USER_B,
        'missing:location',
        'resolved',
        null,
        NOW - 1,
        USER_B,
        'No regions',
        NOW - 10_000,
        NOW - 10_000,
      ],
      [
        'sr-open',
        USER_B,
        'unmapped:team:exec',
        'open',
        '["emea"]',
        NOW - 1,
        null,
        null,
        NOW - 10_000,
        null,
      ],
      [
        'sr-done',
        USER_A,
        'missing:location',
        'resolved',
        '["apac"]',
        NOW - 1,
        USER_A,
        'Already audited',
        NOW - 10_000,
        NOW - 10_000,
      ],
    ]);
    await env.DB.prepare(
      `INSERT INTO audit_log (
          id, actor_type, actor_id, action, target_type, target_id, metadata, ip_prefix, created_at
        ) VALUES ('audit-sr-done', 'system', NULL, 'access.exception_expire', 'scope_review', 'sr-done', ?, NULL, ?)`,
    )
      .bind('{"why":"already recorded"}', NOW - 5)
      .run();

    const { db: counted, queries } = countedDb();
    await expireLikeSignIn(counted, NOW);
    const firstQueries = queries.n;

    const rows = await env.DB.prepare(
      `SELECT id, target_id, metadata, actor_type, actor_id, action, target_type, ip_prefix, created_at
         FROM audit_log WHERE action = 'access.exception_expire'`,
    ).all<{
      id: string;
      target_id: string;
      metadata: string;
      actor_type: string;
      actor_id: string | null;
      action: string;
      target_type: string;
      ip_prefix: string | null;
      created_at: number;
    }>();
    expect(rows.results).toHaveLength(ROW_COUNT + 1);
    const byTarget = new Map(rows.results.map((row) => [row.target_id, row]));
    expect(JSON.parse(byTarget.get('sr-done')?.metadata ?? 'null')).toEqual({
      why: 'already recorded',
    });
    expect(byTarget.get('sr-done')).toMatchObject({ created_at: NOW - 5, id: 'audit-sr-done' });
    for (const extra of ['sr-future', 'sr-no-expiry', 'sr-no-regions', 'sr-open']) {
      expect(byTarget.has(extra), extra).toBe(false);
    }
    for (let n = 0; n < ROW_COUNT; n++) {
      const row = byTarget.get(reviewId(n));
      expect(row, reviewId(n)).toMatchObject({
        actor_type: 'system',
        actor_id: null,
        action: 'access.exception_expire',
        target_type: 'scope_review',
        ip_prefix: null,
        created_at: NOW,
      });
      expect(JSON.parse(row?.metadata ?? 'null')).toEqual({
        userId: userIdFor(n),
        regions: regionsFor(n),
        why: 'The exception reached its expiry',
      });
    }
    const ids = rows.results.map((row) => row.id).sort();
    expect(new Set(ids).size).toBe(ids.length);

    queries.n = 0;
    await expireLikeSignIn(counted, NOW);
    expect(
      queries.n,
      `repeat walked history (${queries.n} queries for ${ROW_COUNT} audited reviews)`,
    ).toBeLessThanOrEqual(2);
    expect(
      firstQueries,
      `first pass issued ${firstQueries} queries for ${ROW_COUNT} reviews`,
    ).toBeLessThanOrEqual(MAX_QUERIES);

    const again = await env.DB.prepare(
      `SELECT id FROM audit_log WHERE action = 'access.exception_expire' ORDER BY id`,
    ).all<{ id: string }>();
    expect(again.results.map((row) => row.id)).toEqual(ids);
  }, 180_000);
});
