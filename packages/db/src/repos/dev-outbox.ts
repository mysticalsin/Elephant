import { and, desc, eq, gte, type SQL } from 'drizzle-orm';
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

export interface OutboxFilter {
  /** Only messages sent to exactly this address. */
  to?: string;
  /** Only messages created at or after this epoch-millisecond time. */
  since?: number;
}

/** Newest messages first, optionally narrowed to one recipient and/or to messages created since a time. */
export async function listLatest(
  db: Db,
  limit: number,
  filter: OutboxFilter = {},
): Promise<DevOutboxMessage[]> {
  const conditions: SQL[] = [];
  if (filter.to !== undefined) conditions.push(eq(devOutbox.toEmail, filter.to));
  if (filter.since !== undefined) conditions.push(gte(devOutbox.createdAt, filter.since));
  return db
    .select()
    .from(devOutbox)
    .where(and(...conditions))
    .orderBy(desc(devOutbox.createdAt), desc(devOutbox.id))
    .limit(limit);
}
