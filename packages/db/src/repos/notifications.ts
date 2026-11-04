import { stableId } from '@vision/core';
import { and, desc, eq, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../client.js';
import { notifications } from '../schema.js';

export interface NewNotification {
  userId: string;
  kind: string;
  /** Flat string payload. The same (user, kind, payload) is stored at most once. */
  payload: Record<string, string>;
  at: number;
}

/** D1 allows 100 bound parameters per statement; a row binds 5. */
const ROWS_PER_INSERT = 10;

/**
 * The INSERTs for notifications, for a `db.batch` (an array, never a lone builder: a builder returned from an
 * async function would be awaited, i.e. executed). Each id is derived from (user, kind, payload) and the insert
 * ignores a conflict, so a repeated event (a retried request, a replayed workflow step, a concurrent writer)
 * never produces a second row. D1 has no transactions, so a check-then-insert in code would race.
 * With `guard` (a SQL boolean expression), a row is written only while it holds at that point of the batch.
 */
export async function insertOnce(db: Db, items: readonly NewNotification[], guard?: SQL) {
  const rows = await Promise.all(
    items.map(async (n) => {
      const key = [
        n.kind,
        n.userId,
        ...Object.entries(n.payload)
          .sort()
          .map(([k, v]) => `${k}=${v}`),
      ];
      return {
        id: await stableId(JSON.stringify(key)),
        userId: n.userId,
        kind: n.kind,
        payload: n.payload,
        createdAt: n.at,
      };
    }),
  );
  if (guard) {
    return rows.map((r) =>
      db
        .insert(notifications)
        .select(
          sql`SELECT ${r.id}, ${r.userId}, ${r.kind}, ${JSON.stringify(r.payload)}, ${r.createdAt}, NULL WHERE ${guard}`,
        )
        .onConflictDoNothing(),
    );
  }
  const statements = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    statements.push(
      db
        .insert(notifications)
        .values(rows.slice(i, i + ROWS_PER_INSERT))
        .onConflictDoNothing(),
    );
  }
  return statements;
}

/** One page of a user's notifications, newest first. */
export async function listFor(
  db: Db,
  userId: string,
  f: { limit: number; unreadOnly?: boolean; cursor?: { at: number; id: string } | undefined },
) {
  const rows = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        f.unreadOnly ? isNull(notifications.readAt) : undefined,
        f.cursor
          ? or(
              lt(notifications.createdAt, f.cursor.at),
              and(eq(notifications.createdAt, f.cursor.at), lt(notifications.id, f.cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(f.limit + 1);
  const items = rows.slice(0, f.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > f.limit && last ? { at: last.createdAt, id: last.id } : null,
  };
}

/** Marks the user's own notification read (the first read time is kept). Null when it is not theirs or does not exist. */
export async function markRead(db: Db, userId: string, id: string, at: number) {
  await db
    .update(notifications)
    .set({ readAt: at })
    .where(
      and(eq(notifications.id, id), eq(notifications.userId, userId), isNull(notifications.readAt)),
    );
  const [row] = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
    .limit(1);
  return row ?? null;
}
