import { sql } from 'drizzle-orm';
import type { Clock, RateLimiter } from '@vision/core';
import type { Db } from './client.js';
import { rateLimits } from './schema.js';

/**
 * Fixed-window counter in D1. One `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` statement does
 * the window reset, the increment and the read, so concurrent hits cannot lose counts (SQLite
 * evaluates every SET expression against the old row, so both CASEs see the same window_start).
 * Denied hits still count; the window is anchored at its first hit and ends `windowMs` later.
 */
export function createRateLimiter(db: Db, clock: Clock): RateLimiter {
  return {
    async hit(key, limit, windowMs) {
      const now = clock.now();
      const expired = sql`${now} - ${rateLimits.windowStart} >= ${windowMs}`;
      const [row] = await db
        .insert(rateLimits)
        .values({ key, windowStart: now, count: 1 })
        .onConflictDoUpdate({
          target: rateLimits.key,
          set: {
            windowStart: sql`CASE WHEN ${expired} THEN ${now} ELSE ${rateLimits.windowStart} END`,
            count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimits.count} + 1 END`,
          },
        })
        .returning({ windowStart: rateLimits.windowStart, count: rateLimits.count });
      if (!row) throw new Error('rate_limits: upsert returned no row');
      const allowed = row.count <= limit;
      return { allowed, retryAfterMs: allowed ? 0 : Math.max(row.windowStart + windowMs - now, 1) };
    },
  };
}
