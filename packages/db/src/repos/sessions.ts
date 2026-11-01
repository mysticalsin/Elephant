import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { sessions } from '../schema.js';

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

/** `idHash` is the SHA-256 of the cookie value; the raw session id is never stored. */
export async function create(db: Db, input: NewSession): Promise<void> {
  await db.insert(sessions).values(input);
}

export async function findByIdHash(db: Db, idHash: string): Promise<Session | null> {
  const [row] = await db.select().from(sessions).where(eq(sessions.idHash, idHash)).limit(1);
  return row ?? null;
}

export async function deleteByIdHash(db: Db, idHash: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.idHash, idHash));
}
