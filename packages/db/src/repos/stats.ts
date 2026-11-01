import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import { viewStats } from '../schema.js';

export type ViewStat = typeof viewStats.$inferSelect;

export interface ViewStatKey {
  shareId: string;
  viewerId: string;
  videoId: string;
}

/** What one event adds to the aggregate. Omitted counters add zero. */
export interface ViewStatDelta {
  opens?: number;
  plays?: number;
  watchedMs?: number;
  /** Playback position seen in this event; only raises `max_position_ms`. */
  positionMs?: number;
  /** Once true stays true. */
  completed?: boolean;
  /** Event time, epoch ms; only moves `last_at` forward. */
  at: number;
}

/**
 * Atomic upsert of the (share, viewer, video) aggregate in a single statement, so concurrent
 * heartbeats cannot lose updates: counters add, `max_position_ms` and `last_at` take the maximum,
 * `completed` latches.
 */
export async function upsertViewStat(
  db: Db,
  key: ViewStatKey,
  delta: ViewStatDelta,
): Promise<void> {
  const opens = delta.opens ?? 0;
  const plays = delta.plays ?? 0;
  const watchedMs = delta.watchedMs ?? 0;
  const maxPositionMs = delta.positionMs ?? 0;
  const completed = delta.completed ?? false;

  await db
    .insert(viewStats)
    .values({ ...key, opens, plays, watchedMs, maxPositionMs, completed, lastAt: delta.at })
    .onConflictDoUpdate({
      target: [viewStats.shareId, viewStats.viewerId, viewStats.videoId],
      set: {
        opens: sql`${viewStats.opens} + excluded.opens`,
        plays: sql`${viewStats.plays} + excluded.plays`,
        watchedMs: sql`${viewStats.watchedMs} + excluded.watched_ms`,
        maxPositionMs: sql`max(${viewStats.maxPositionMs}, excluded.max_position_ms)`,
        completed: sql`max(${viewStats.completed}, excluded.completed)`,
        lastAt: sql`max(${viewStats.lastAt}, excluded.last_at)`,
      },
    });
}

export async function get(db: Db, key: ViewStatKey): Promise<ViewStat | null> {
  const [row] = await db
    .select()
    .from(viewStats)
    .where(
      and(
        eq(viewStats.shareId, key.shareId),
        eq(viewStats.viewerId, key.viewerId),
        eq(viewStats.videoId, key.videoId),
      ),
    )
    .limit(1);
  return row ?? null;
}
