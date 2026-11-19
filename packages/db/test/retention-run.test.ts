import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { RETENTION_COUNT_KEYS, type RetentionRunCounts } from '@vision/core';
import { createDb, latestRetentionRun, recordAudit, type Db } from '../src/index.js';

const db: Db = createDb(env.DB);

function counts(): RetentionRunCounts {
  return Object.fromEntries(RETENTION_COUNT_KEYS.map((key) => [key, 0])) as RetentionRunCounts;
}

function metadata(startedAt: number) {
  return { startedAt, endedAt: startedAt + 1, outcome: 'ok', counts: counts() };
}

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM audit_log').run();
});

describe('latestRetentionRun', () => {
  it('ignores a retention.run row that is not the system actor with a null actor id', async () => {
    await recordAudit(db, {
      actorType: 'system',
      action: 'retention.run',
      metadata: metadata(10),
      at: 10,
    });
    await recordAudit(db, {
      actorType: 'user',
      actorId: 'staff-1',
      action: 'retention.run',
      metadata: metadata(99),
      at: 99,
    });
    await recordAudit(db, {
      actorType: 'system',
      actorId: 'staff-2',
      action: 'retention.run',
      metadata: metadata(50),
      at: 50,
    });
    expect((await latestRetentionRun(db))?.startedAt).toBe(10);
  });

  it('returns null when the only retention.run row has an actor id', async () => {
    await recordAudit(db, {
      actorType: 'user',
      actorId: 'staff-1',
      action: 'retention.run',
      metadata: metadata(20),
      at: 20,
    });
    expect(await latestRetentionRun(db)).toBeNull();
  });
});
