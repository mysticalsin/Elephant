import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { videoVersions } from '../schema.js';

export type VideoVersion = typeof videoVersions.$inferSelect;

export async function findById(db: Db, id: string): Promise<VideoVersion | null> {
  const [row] = await db.select().from(videoVersions).where(eq(videoVersions.id, id)).limit(1);
  return row ?? null;
}

export async function setWorkflowId(db: Db, id: string, workflowId: string): Promise<void> {
  await db.update(videoVersions).set({ workflowId }).where(eq(videoVersions.id, id));
}

export async function markFailed(db: Db, id: string, error: string): Promise<void> {
  await db.update(videoVersions).set({ status: 'failed', error }).where(eq(videoVersions.id, id));
}
