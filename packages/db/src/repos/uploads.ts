import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import { uploads } from '../schema.js';
import type { UploadKind, UploadPart } from '../types.js';

export type Upload = typeof uploads.$inferSelect;

export interface NewUpload {
  id: string;
  kind: UploadKind;
  key: string;
  r2UploadId: string;
  /** Existing video for a replacement or a source file; null when the upload will create the video. */
  videoId: string | null;
  filename: string;
  size: number;
  contentType: string;
  partSize: number;
  createdBy: string;
  createdAt: number;
  /** True only for the upload that creates a synthetic story. */
  synthetic?: boolean;
}

export async function create(db: Db, input: NewUpload): Promise<void> {
  await db.insert(uploads).values({
    ...input,
    synthetic: input.synthetic === true,
    parts: [],
    completedAt: null,
  });
}

export async function findById(db: Db, id: string): Promise<Upload | null> {
  const [row] = await db.select().from(uploads).where(eq(uploads.id, id)).limit(1);
  return row ?? null;
}

/**
 * Records (or replaces) one uploaded part. A single UPDATE rewrites the JSON list, so parts
 * arriving in parallel never overwrite each other. False when the upload is gone or completed.
 */
export async function recordPart(db: Db, id: string, part: UploadPart): Promise<boolean> {
  const rows = await db
    .update(uploads)
    .set({
      parts: sql`(
        SELECT json_group_array(json(value)) FROM (
          SELECT value FROM json_each(COALESCE(${uploads.parts}, '[]'))
            WHERE json_extract(value, '$.partNumber') <> ${part.partNumber}
          UNION ALL SELECT ${JSON.stringify(part)}
        )
      )`,
    })
    .where(and(eq(uploads.id, id), isNull(uploads.completedAt)))
    .returning({ id: uploads.id });
  return rows.length > 0;
}

/** Atomically takes the right to complete an upload; exactly one caller gets true. */
export async function claimCompletion(db: Db, id: string, at: number): Promise<boolean> {
  const rows = await db
    .update(uploads)
    .set({ completedAt: at })
    .where(and(eq(uploads.id, id), isNull(uploads.completedAt)))
    .returning({ id: uploads.id });
  return rows.length > 0;
}

/** Gives the claim back after a failed completion so the client can retry. */
export async function releaseCompletion(db: Db, id: string): Promise<void> {
  await db.update(uploads).set({ completedAt: null }).where(eq(uploads.id, id));
}

/** Removes an upload that has not completed (abort); false when it is gone or already completed. */
export async function deleteIncomplete(db: Db, id: string): Promise<boolean> {
  const rows = await db
    .delete(uploads)
    .where(and(eq(uploads.id, id), isNull(uploads.completedAt)))
    .returning({ id: uploads.id });
  return rows.length > 0;
}
