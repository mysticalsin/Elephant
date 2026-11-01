import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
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

export async function create(db: Db, input: NewSourceFile): Promise<void> {
  await db.insert(sourceFiles).values(input);
}

export async function findById(db: Db, id: string): Promise<SourceFile | null> {
  const [row] = await db.select().from(sourceFiles).where(eq(sourceFiles.id, id)).limit(1);
  return row ?? null;
}
