import { describe, expect, it } from 'vitest';
import { AppError } from './errors.js';
import type { RateLimiter } from './ports.js';
import { enforceShareCreateLimit } from './rate-limit.js';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Fixed-window counter with the production rule: a hit is allowed while the key's count is within
 * `limit`, a denied hit still counts, and two keys never share a tally.
 */
function countingLimiter() {
  const counts = new Map<string, number>();
  const hits: { key: string; limit: number; windowMs: number }[] = [];
  const limiter: RateLimiter = {
    hit(key, limit, windowMs) {
      hits.push({ key, limit, windowMs });
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      const allowed = count <= limit;
      return Promise.resolve({ allowed, retryAfterMs: allowed ? 0 : HOUR_MS });
    },
  };
  return { limiter, hits };
}

describe('enforceShareCreateLimit bucket', () => {
  it('denies create 31 for one user on shares:create:${userId} and allows a different user', async () => {
    const { limiter, hits } = countingLimiter();
    const first = 'user-a';
    const second = 'user-b';

    for (let n = 1; n <= 30; n++) {
      await enforceShareCreateLimit(limiter, first);
    }

    const denied = await enforceShareCreateLimit(limiter, first).catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(AppError);
    expect(denied).toMatchObject({
      code: 'rate_limited',
      status: 429,
      details: { retryAfterMs: HOUR_MS },
    });

    await enforceShareCreateLimit(limiter, second);

    const firstKey = `shares:create:${first}`;
    const secondKey = `shares:create:${second}`;
    expect(hits.filter((hit) => hit.key === firstKey)).toHaveLength(31);
    expect(hits.filter((hit) => hit.key === secondKey)).toEqual([
      { key: secondKey, limit: 30, windowMs: HOUR_MS },
    ]);
    expect(hits.every((hit) => hit.limit === 30 && hit.windowMs === HOUR_MS)).toBe(true);
    expect(new Set(hits.map((hit) => hit.key))).toEqual(new Set([firstKey, secondKey]));
  });
});
