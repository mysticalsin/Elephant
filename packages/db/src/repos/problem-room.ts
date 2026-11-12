import { AppError, assumptionInRange, newId } from '@vision/core';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { assumptionEntries, buyerContentClock } from '../schema.js';

const ERASED = 'erased';

export interface SavedAssumption {
  id: string;
  value: number;
  unit: string;
  firstStoredAt: number;
}

function entryKey(shareId: string, viewerId: string, assumptionId: string): string {
  return `${shareId}:${viewerId}:${assumptionId}`;
}

/**
 * In-place upsert. The clock row is created once, with no value or unit, and a later save copies
 * `first_stored_at` from it. The erased-viewer check is inside the batch, so a save cannot recreate
 * a row erasure just removed. An edit does not move the clock.
 */
export async function saveAssumption(
  db: Db,
  input: {
    shareId: string;
    viewerId: string;
    assumptionId: string;
    value: number;
    unit: string;
    min: number;
    max: number;
    at: number;
  },
): Promise<SavedAssumption> {
  if (!assumptionInRange(input.value, input.min, input.max)) {
    throw new AppError('validation', 'assumption out of range');
  }
  const kind = 'entry';
  const key = entryKey(input.shareId, input.viewerId, input.assumptionId);
  const id = newId(input.at);
  const d1 = db.$client;
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO buyer_content_clock (kind, key, first_stored_at)
         SELECT ?1, ?2, ?3 FROM viewers
         WHERE id = ?4 AND email <> ?5 AND email NOT LIKE ?6
         ON CONFLICT (kind, key) DO NOTHING`,
      )
      .bind(kind, key, input.at, input.viewerId, ERASED, `${ERASED}:%`),
    d1
      .prepare(
        `INSERT INTO assumption_entries (id, share_id, viewer_id, assumption_id, value, unit, first_stored_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, c.first_stored_at
         FROM buyer_content_clock c
         JOIN viewers v ON v.id = ?3
         WHERE c.kind = ?7 AND c.key = ?8
           AND v.email <> ?9 AND v.email NOT LIKE ?10
         ON CONFLICT (share_id, viewer_id, assumption_id) DO UPDATE SET
           value = excluded.value,
           unit = excluded.unit`,
      )
      .bind(
        id,
        input.shareId,
        input.viewerId,
        input.assumptionId,
        input.value,
        input.unit,
        kind,
        key,
        ERASED,
        `${ERASED}:%`,
      ),
  ]);
  const [row] = await db
    .select({
      id: assumptionEntries.id,
      value: assumptionEntries.value,
      unit: assumptionEntries.unit,
      firstStoredAt: assumptionEntries.firstStoredAt,
    })
    .from(assumptionEntries)
    .where(
      and(
        eq(assumptionEntries.shareId, input.shareId),
        eq(assumptionEntries.viewerId, input.viewerId),
        eq(assumptionEntries.assumptionId, input.assumptionId),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('forbidden', 'assumption was not stored');
  return row;
}

/** The clock row for a key, if one exists. Used by purge tests to show a content delete leaves it. */
export async function clockOf(db: Db, kind: string, key: string) {
  const [row] = await db
    .select()
    .from(buyerContentClock)
    .where(and(eq(buyerContentClock.kind, kind), eq(buyerContentClock.key, key)))
    .limit(1);
  return row ?? null;
}
