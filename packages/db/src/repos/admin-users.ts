import { and, asc, desc, eq, gt, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../client.js';
import { auditLog, sessions, users } from '../schema.js';
import { auditInsertIf, type AuditEntry } from './audit.js';

export async function listUsers(db: Db, f: { limit: number; cursor?: { at: number; id: string } }) {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
      lastLoginAt: users.lastLoginAt,
      disabledAt: users.disabledAt,
    })
    .from(users)
    .where(
      f.cursor
        ? or(
            gt(users.createdAt, f.cursor.at),
            and(eq(users.createdAt, f.cursor.at), gt(users.id, f.cursor.id)),
          )
        : undefined,
    )
    .orderBy(asc(users.createdAt), asc(users.id))
    .limit(f.limit + 1);
  const items = rows.slice(0, f.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > f.limit && last ? { at: last.createdAt, id: last.id } : null,
  };
}

export interface UserChange {
  role?: 'admin' | 'member';
  /** true disables (and ends every session); false re-enables. */
  disabled?: boolean;
}

/**
 * Applies a role and/or enabled change. Demoting or disabling an active admin is refused (resolves
 * `last_admin`) unless another active admin exists; the rule is evaluated inside the UPDATE, so two admins
 * demoting each other at once cannot leave the system without one.
 */
export async function changeUser(
  db: Db,
  target: { id: string; role: 'admin' | 'member'; disabledAt: number | null },
  change: UserChange,
  at: number,
  audits: AuditEntry[],
): Promise<'ok' | 'last_admin'> {
  const set: Partial<typeof users.$inferInsert> = {};
  if (change.role !== undefined) set.role = change.role;
  if (change.disabled !== undefined)
    set.disabledAt = change.disabled ? (target.disabledAt ?? at) : null;

  const wasActiveAdmin = target.role === 'admin' && target.disabledAt === null;
  const stillActiveAdmin =
    (change.role ?? target.role) === 'admin' &&
    (change.disabled === undefined ? target.disabledAt === null : !change.disabled);
  const needsAnotherAdmin: SQL | undefined =
    wasActiveAdmin && !stillActiveAdmin
      ? sql`EXISTS (SELECT 1 FROM users other WHERE other.role = 'admin' AND other.disabled_at IS NULL AND other.id <> ${target.id})`
      : undefined;

  // The audit rows and the session cleanup carry the same rule as the UPDATE (which only touches `target`, so
  // the rule reads the same before and after it): they exist only if the change applies.
  const precondition = sql`EXISTS (SELECT 1 FROM users WHERE id = ${target.id}) AND ${needsAnotherAdmin ?? sql`1 = 1`}`;
  const [moved] = await db.batch([
    db
      .update(users)
      .set(set)
      .where(and(eq(users.id, target.id), needsAnotherAdmin))
      .returning({ id: users.id }),
    ...(change.disabled
      ? [db.delete(sessions).where(and(eq(sessions.userId, target.id), precondition))]
      : []),
    ...audits.map((a) => auditInsertIf(db, a, precondition)),
  ]);
  return moved.length > 0 ? 'ok' : 'last_admin';
}

export async function listAudit(
  db: Db,
  f: {
    limit: number;
    cursor?: { at: number; id: string };
    action?: string | undefined;
    targetType?: string | undefined;
    targetId?: string | undefined;
  },
) {
  const where = and(
    f.action ? eq(auditLog.action, f.action) : undefined,
    f.targetType ? eq(auditLog.targetType, f.targetType) : undefined,
    f.targetId ? eq(auditLog.targetId, f.targetId) : undefined,
    f.cursor
      ? or(
          lt(auditLog.createdAt, f.cursor.at),
          and(eq(auditLog.createdAt, f.cursor.at), lt(auditLog.id, f.cursor.id)),
        )
      : undefined,
  );
  const rows = await db
    .select()
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(f.limit + 1);
  const items = rows.slice(0, f.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > f.limit && last ? { at: last.createdAt, id: last.id } : null,
  };
}
