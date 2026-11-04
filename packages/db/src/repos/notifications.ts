import { stableId } from '@vision/core';
import { sql, type SQL } from 'drizzle-orm';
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
