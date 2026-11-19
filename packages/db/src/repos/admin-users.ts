import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { ROLE_IDS } from '@vision/core';
import type { Db } from '../client.js';
import { auditLog, sessions, shares, userRoles, users } from '../schema.js';
import { actualAdminSql } from './access.js';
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
  /** true disables (ends every session, revokes the user's live screenings); false re-enables. */
  disabled?: boolean;
}

/**
 * Role rows that follow a legacy admin/member change, guarded by the same predicate as the user update.
 * Demotion removes every role that grants an admin section, then leaves Manager so videos and shares remain.
 */
function legacyRoleStatements(
  db: Db,
  userId: string,
  role: 'admin' | 'member',
  grantedBy: string,
  at: number,
  guard: SQL,
) {
  if (role === 'admin') {
    return [
      db.insert(userRoles).select(
        sql`SELECT ${userId}, ${ROLE_IDS.admin}, ${grantedBy}, ${at}
            WHERE ${guard}
              AND NOT EXISTS (
                SELECT 1 FROM user_roles WHERE user_id = ${userId} AND role_id = ${ROLE_IDS.admin}
              )`,
      ),
    ];
  }
  return [
    db.delete(userRoles).where(
      and(
        eq(userRoles.userId, userId),
        sql`${userRoles.roleId} IN (
          SELECT role_id FROM role_sections WHERE section IN ('access.admin', 'platform.admin')
        )`,
        sql`${guard}`,
      ),
    ),
    db.insert(userRoles).select(
      sql`SELECT ${userId}, ${ROLE_IDS.manager}, ${grantedBy}, ${at}
          WHERE ${guard}
            AND NOT EXISTS (
              SELECT 1 FROM user_roles WHERE user_id = ${userId} AND role_id = ${ROLE_IDS.manager}
            )`,
    ),
  ];
}

/**
 * Applies a role and/or enabled change. Demoting or disabling an active admin is refused (resolves
 * `last_admin`) unless another active admin exists; the rule is evaluated inside the UPDATE, so two admins
 * demoting each other at once cannot leave the system without one. Disabling also revokes every live screening
 * of the user, each with the audit row `revokeAudit(shareId)` builds; enabling again does not restore them.
 * A role change and its user_roles rows are in the same batch as that check and the audit rows.
 */
export async function changeUser(
  db: Db,
  target: { id: string; role: 'admin' | 'member'; disabledAt: number | null; email: string },
  change: UserChange,
  at: number,
  grantedBy: string,
  bootstrapEmail: string,
  audits: AuditEntry[],
  revokeAudit: (shareId: string) => AuditEntry,
): Promise<'ok' | 'last_admin' | 'forbidden' | 'protected'> {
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
  const privilege = sql`
    (${change.role !== 'admin'} OR (${actualAdminSql(grantedBy, bootstrapEmail)} AND ${target.id} <> ${grantedBy}))
    AND (
      ${change.disabled !== true}
      OR (
        EXISTS (SELECT 1 FROM users u WHERE u.id = ${target.id} AND u.email <> ${bootstrapEmail})
        AND (
          NOT EXISTS (
            SELECT 1 FROM user_roles ur
            JOIN role_sections rs ON rs.role_id = ur.role_id
            WHERE ur.user_id = ${target.id}
              AND rs.section IN ('platform.admin', 'access.admin')
          )
          OR EXISTS (
            SELECT 1 FROM user_roles ur
            JOIN role_sections rs ON rs.role_id = ur.role_id
            WHERE ur.user_id = ${grantedBy} AND rs.section = 'access.admin'
          )
        )
      )
    )
    AND (
      ${change.role === undefined}
      OR EXISTS (
        SELECT 1 FROM user_roles ur
        JOIN role_sections rs ON rs.role_id = ur.role_id
        WHERE ur.user_id = ${grantedBy} AND rs.section = 'access.admin'
      )
    )
  `;
  const precondition = sql`EXISTS (SELECT 1 FROM users WHERE id = ${target.id}) AND ${needsAnotherAdmin ?? sql`1 = 1`} AND ${privilege}`;
  const roleChanged = change.role !== undefined && change.role !== target.role;
  const liveShares = change.disabled
    ? await db
        .select({ id: shares.id })
        .from(shares)
        .where(and(eq(shares.createdBy, target.id), isNull(shares.revokedAt)))
    : [];
  const [moved] = await db.batch([
    db
      .update(users)
      .set(set)
      .where(and(eq(users.id, target.id), sql`${precondition}`))
      .returning({ id: users.id }),
    ...(change.disabled
      ? [db.delete(sessions).where(and(eq(sessions.userId, target.id), precondition))]
      : []),
    ...audits.map((a) => auditInsertIf(db, a, precondition)),
    // Audit rows first: they stand only while the share is still live. A share created after the read above is
    // still revoked by the UPDATE (it matches on the creator), just without its own row.
    ...liveShares.map(({ id }) =>
      auditInsertIf(
        db,
        revokeAudit(id),
        sql`${precondition} AND EXISTS (SELECT 1 FROM shares WHERE id = ${id} AND revoked_at IS NULL)`,
      ),
    ),
    ...(change.disabled
      ? [
          db
            .update(shares)
            .set({ revokedAt: at })
            .where(
              and(eq(shares.createdBy, target.id), isNull(shares.revokedAt), sql`${precondition}`),
            ),
        ]
      : []),
    ...(roleChanged && change.role
      ? legacyRoleStatements(db, target.id, change.role, grantedBy, at, precondition)
      : []),
  ]);
  if (moved.length > 0) return 'ok';
  if (change.disabled && target.email === bootstrapEmail) return 'protected';
  if (wasActiveAdmin && !stillActiveAdmin && change.role !== undefined) return 'last_admin';
  return 'forbidden';
}

/** `share.` matches every action of that group; `%`, `_` and the escape character in the prefix are literal. */
const prefixLike = (prefix: string) => `${prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

export async function listAudit(
  db: Db,
  f: {
    limit: number;
    cursor?: { at: number; id: string };
    action?: string | undefined;
    prefix?: string | undefined;
    actorId?: string | undefined;
    from?: number | undefined;
    to?: number | undefined;
    targetType?: string | undefined;
    targetId?: string | undefined;
  },
) {
  const where = and(
    f.action ? eq(auditLog.action, f.action) : undefined,
    f.prefix ? sql`${auditLog.action} LIKE ${prefixLike(f.prefix)} ESCAPE '\\'` : undefined,
    f.actorId ? eq(auditLog.actorId, f.actorId) : undefined,
    f.from === undefined ? undefined : gte(auditLog.createdAt, f.from),
    f.to === undefined ? undefined : lte(auditLog.createdAt, f.to),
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
    .select({
      ...getTableColumns(auditLog),
      actorName: sql<string | null>`COALESCE(${users.name}, ${users.email})`,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorId))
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
