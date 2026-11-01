import { desc } from 'drizzle-orm';
import { newId } from '@vision/core';
import type { Db } from '../client.js';
import { devOutbox } from '../schema.js';

export type DevOutboxMessage = typeof devOutbox.$inferSelect;

export interface NewDevOutboxMessage {
  toEmail: string;
  subject: string;
  html: string;
  text: string;
  createdAt: number;
}

/** Development-only: stores an outgoing email so it can be read on the dev outbox page. */
export async function create(db: Db, input: NewDevOutboxMessage): Promise<string> {
  const id = newId(input.createdAt);
  await db.insert(devOutbox).values({ id, ...input });
  return id;
}

/** Newest messages first. */
export async function listLatest(db: Db, limit: number): Promise<DevOutboxMessage[]> {
  return db
    .select()
    .from(devOutbox)
    .orderBy(desc(devOutbox.createdAt), desc(devOutbox.id))
    .limit(limit);
}
