import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { auditInsert, type AuditEntry } from './audit.js';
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
