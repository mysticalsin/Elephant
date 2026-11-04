import { eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import { auditInsert, auditInsertIf, type AuditEntry } from './audit.js';
import { sourceFiles } from '../schema.js';

export type SourceFile = typeof sourceFiles.$inferSelect;

export interface NewSourceFile {
  id: string;
  videoId: string;
  key: string;
  /** The original filename, as the uploader named it. */
  name: string;
  size: number;
  contentType: string | null;
  createdBy: string;
  createdAt: number;
}

/** Inserts the row; with `audit`, the audit entry commits in the same atomic batch. */
export async function create(db: Db, input: NewSourceFile, audit?: AuditEntry): Promise<void> {
  if (!audit) {
    await db.insert(sourceFiles).values(input);
    return;
  }
  await db.batch([db.insert(sourceFiles).values(input), auditInsert(db, audit)]);
}

export async function findById(db: Db, id: string): Promise<SourceFile | null> {
  const [row] = await db.select().from(sourceFiles).where(eq(sourceFiles.id, id)).limit(1);
  return row ?? null;
}

/**
 * Deletes the row; the audit entry is written in the same batch and only when the row existed, so a repeated delete
 * leaves no second record. Resolves false when there was nothing to delete.
 */
export async function remove(db: Db, id: string, audit: AuditEntry): Promise<boolean> {
  const exists = sql`EXISTS (SELECT 1 FROM source_files WHERE id = ${id})`;
  const [, removed] = await db.batch([
    auditInsertIf(db, audit, exists),
    db.delete(sourceFiles).where(eq(sourceFiles.id, id)).returning({ id: sourceFiles.id }),
  ]);
  return removed.length > 0;
}
