import { and, eq, lt } from 'drizzle-orm';
import type { Db } from '../client.js';
import { sessions, users } from '../schema.js';

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

/** `idHash` is the hex HMAC-SHA256 (SESSION_PEPPER) of the cookie value; the raw session id is never stored. */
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

export type SessionWithUser = {
  session: Session;
  user: Pick<typeof users.$inferSelect, 'id' | 'email' | 'name' | 'role' | 'disabledAt'>;
};

export async function findWithUser(db: Db, idHash: string): Promise<SessionWithUser | null> {
  const [row] = await db
    .select({
      session: sessions,
      user: {
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        disabledAt: users.disabledAt,
      },
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.idHash, idHash))
    .limit(1);
  return row ?? null;
}

/** Moves `last_seen_at` forward to `at`; an older `at` (clock skew, a racing request) is ignored. */
export async function touch(db: Db, idHash: string, at: number): Promise<void> {
  await db
    .update(sessions)
    .set({ lastSeenAt: at })
    .where(and(eq(sessions.idHash, idHash), lt(sessions.lastSeenAt, at)));
}
