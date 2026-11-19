import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import {
  MAX_EXCEPTION_DAYS,
  ROLE_IDS,
  SECTIONS,
  legacyRoleFor,
  type MappingEntry,
  type RegionMapping,
  type ScopeResult,
  type Section,
} from '@vision/core';
import type { Db } from '../client.js';
import { isUniqueViolation } from '../errors.js';
import {
  accessRegionMap,
  accessScopes,
  auditLog,
  roleSections,
  roles,
  scopeDecisions,
  scopeReviews,
  userRoles,
  users,
} from '../schema.js';
import { auditInsertIf, type AuditEntry } from './audit.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RoleRecord {
  id: string;
  name: string;
  system: boolean;
  sections: string[];
  createdAt: number;
  updatedAt: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export async function sectionsForUser(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ section: roleSections.section })
    .from(userRoles)
    .innerJoin(roleSections, eq(roleSections.roleId, userRoles.roleId))
    .where(eq(userRoles.userId, userId));
  const held = new Set(rows.map((row) => row.section));
  return SECTIONS.filter((section) => held.has(section));
}

export async function holdsAdmin(db: Db, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: userRoles.userId })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(
      and(
        eq(userRoles.userId, userId),
        eq(userRoles.roleId, ROLE_IDS.admin),
        isNull(users.disabledAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export async function listUserIds(db: Db): Promise<string[]> {
  const rows = await db.select({ id: users.id }).from(users);
  return rows.map((row) => row.id);
}

export async function rolesForUsers(
  db: Db,
  userIds: readonly string[],
): Promise<Map<string, { id: string; name: string }[]>> {
  const grouped = new Map<string, { id: string; name: string }[]>();
  if (userIds.length === 0) return grouped;
  const rows = await db
    .select({ userId: userRoles.userId, id: roles.id, name: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(
      sql`${userRoles.userId} IN (${sql.join(
        userIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
  for (const row of rows) {
    const list = grouped.get(row.userId) ?? [];
    list.push({ id: row.id, name: row.name });
    grouped.set(row.userId, list);
  }
  for (const list of grouped.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return grouped;
}

export async function listRoles(db: Db): Promise<RoleRecord[]> {
  const roleRows = await db.select().from(roles).orderBy(roles.name);
  const grants = await db.select().from(roleSections);
  return roleRows.map((role) => ({
    id: role.id,
    name: role.name,
    system: role.system,
    sections: SECTIONS.filter((section) =>
      grants.some((grant) => grant.roleId === role.id && grant.section === section),
    ),
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
    createdBy: role.createdBy,
    updatedBy: role.updatedBy,
  }));
}

export async function findRole(db: Db, id: string): Promise<RoleRecord | null> {
  return (await listRoles(db)).find((role) => role.id === id) ?? null;
}

export function actualAdminSql(actorId: string, bootstrapEmail: string): SQL {
  return sql`(
    EXISTS (
      SELECT 1 FROM user_roles ur
      JOIN users u ON u.id = ur.user_id
      WHERE ur.user_id = ${actorId} AND ur.role_id = ${ROLE_IDS.admin} AND u.disabled_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM users u
      WHERE u.id = ${actorId} AND u.email = ${bootstrapEmail} AND u.disabled_at IS NULL
    )
  )`;
}

function actorSectionsSql(actorId: string): SQL {
  return sql`(
    SELECT rs.section FROM user_roles ur
    JOIN role_sections rs ON rs.role_id = ur.role_id
    WHERE ur.user_id = ${actorId}
  )`;
}

export async function createRole(
  db: Db,
  input: {
    id: string;
    name: string;
    actorId: string;
    at: number;
    sections?: readonly Section[];
    bootstrapEmail: string;
  },
): Promise<'ok' | 'conflict' | 'forbidden'> {
  const sections = input.sections ?? [];
  const asksForAdmin = sections.some(
    (section) => section === 'platform.admin' || section === 'access.admin',
  );
  const guard = sql`${asksForAdmin ? actualAdminSql(input.actorId, input.bootstrapEmail) : sql`1 = 1`}
    AND NOT EXISTS (SELECT 1 FROM roles WHERE lower(name) = lower(${input.name}))`;
  const inserted = await db
    .insert(roles)
    .select(
      sql`SELECT ${input.id}, ${input.name}, 0, ${input.actorId}, ${input.actorId}, ${input.at}, ${input.at}
          WHERE ${guard}`,
    )
    .returning({ id: roles.id });
  if (inserted.length === 0) {
    const [clash] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(sql`lower(${roles.name}) = lower(${input.name})`)
      .limit(1);
    return clash ? 'conflict' : 'forbidden';
  }
  if (sections.length > 0) {
    await db
      .insert(roleSections)
      .values(sections.map((section) => ({ roleId: input.id, section })));
  }
  return 'ok';
}

export async function renameRole(
  db: Db,
  id: string,
  name: string,
  actorId: string,
  at: number,
): Promise<'ok' | 'conflict' | 'locked' | 'missing'> {
  const updated = await db
    .update(roles)
    .set({ name, updatedBy: actorId, updatedAt: at })
    .where(
      and(
        eq(roles.id, id),
        sql`${roles.id} <> ${ROLE_IDS.admin}`,
        sql`NOT EXISTS (
          SELECT 1 FROM roles other
          WHERE other.id <> ${id} AND lower(other.name) = lower(${name})
        )`,
      ),
    )
    .returning({ id: roles.id });
  if (updated.length > 0) return 'ok';
  const existing = await findRole(db, id);
  if (!existing) return 'missing';
  if (existing.id === ROLE_IDS.admin) return 'locked';
  return 'conflict';
}

/** Replaces the sections of a role. The Admin role keeps every section. */
export async function setRoleSections(
  db: Db,
  id: string,
  sections: readonly Section[],
  actorId: string,
  at: number,
  bootstrapEmail: string,
): Promise<'ok' | 'locked' | 'forbidden' | 'missing'> {
  const values = sections.length
    ? sql.join(
        sections.map((section) => sql`(${section})`),
        sql`, `,
      )
    : sql`('')`;
  const proposed = sections.length
    ? sql`(SELECT column1 AS section FROM (VALUES ${values}))`
    : sql`(SELECT NULL AS section WHERE 0)`;
  const guard = sql`
    EXISTS (SELECT 1 FROM roles WHERE id = ${id})
    AND (${id} <> ${ROLE_IDS.admin} OR ${sections.length} = ${SECTIONS.length})
    AND (
      NOT EXISTS (
        SELECT 1 FROM ${proposed} proposed
        WHERE proposed.section IN ('platform.admin', 'access.admin')
      )
      OR ${actualAdminSql(actorId, bootstrapEmail)}
    )
    AND (
      NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = ${actorId} AND role_id = ${id})
      OR NOT EXISTS (
        SELECT 1 FROM ${proposed} proposed
        WHERE proposed.section NOT IN ${actorSectionsSql(actorId)}
      )
    )
  `;
  const [touched] = await db.batch([
    db
      .update(roles)
      .set({ updatedBy: actorId, updatedAt: at })
      .where(and(eq(roles.id, id), sql`${guard}`))
      .returning({ id: roles.id }),
    db.delete(roleSections).where(and(eq(roleSections.roleId, id), sql`${guard}`)),
    ...(sections.length === 0
      ? []
      : [
          db
            .insert(roleSections)
            .select(sql`SELECT ${id}, proposed.section FROM ${proposed} proposed WHERE ${guard}`),
        ]),
  ]);
  if (touched.length > 0) return 'ok';
  const existing = await findRole(db, id);
  if (!existing) return 'missing';
  if (existing.id === ROLE_IDS.admin && sections.length !== SECTIONS.length) return 'locked';
  return 'forbidden';
}

export async function deleteRole(db: Db, id: string): Promise<'ok' | 'system' | 'missing'> {
  const [role] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
  if (!role) return 'missing';
  if (role.system) return 'system';
  await db.delete(roles).where(eq(roles.id, id));
  return 'ok';
}

/**
 * Replaces the roles a person holds. Refuses to take Admin away from the bootstrap
 * account or from the last active admin.
 */
export async function setUserRoles(
  db: Db,
  input: {
    userId: string;
    roleIds: readonly string[];
    grantedBy: string;
    at: number;
    bootstrapEmail: string;
    audit?: AuditEntry;
  },
): Promise<'ok' | 'missing' | 'last_admin' | 'unknown_role' | 'forbidden'> {
  const [user] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!user) return 'missing';
  const unique = [...new Set(input.roleIds)];
  if (unique.length > 0) {
    const known = await db
      .select({ id: roles.id })
      .from(roles)
      .where(
        sql`${roles.id} IN (${sql.join(
          unique.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      );
    if (known.length !== unique.length) return 'unknown_role';
  }
  const keepsAdmin = unique.includes(ROLE_IDS.admin);
  if (!keepsAdmin && user.email === input.bootstrapEmail) return 'last_admin';
  const needsAnotherAdmin =
    !keepsAdmin && user.role === 'admin' && user.disabledAt === null
      ? sql`EXISTS (SELECT 1 FROM users other WHERE other.role = 'admin' AND other.disabled_at IS NULL AND other.id <> ${user.id})`
      : sql`1 = 1`;
  const roleList = unique.length
    ? sql.join(
        unique.map((id) => sql`${id}`),
        sql`, `,
      )
    : sql`NULL`;
  const grantGuard = sql`
    (
      ${input.userId} <> ${input.grantedBy}
      OR NOT EXISTS (
        SELECT 1 FROM role_sections rs
        WHERE rs.role_id IN (${roleList})
          AND rs.section NOT IN ${actorSectionsSql(input.grantedBy)}
      )
    )
    AND (
      NOT EXISTS (
        SELECT 1 FROM role_sections rs
        WHERE rs.role_id IN (${roleList})
          AND rs.section IN ('platform.admin', 'access.admin')
          AND rs.section NOT IN ${actorSectionsSql(input.userId)}
      )
      OR (
        ${actualAdminSql(input.grantedBy, input.bootstrapEmail)}
        AND ${input.userId} <> ${input.grantedBy}
      )
    )
  `;
  const guard: SQL = sql`EXISTS (SELECT 1 FROM users WHERE id = ${user.id}) AND ${needsAnotherAdmin} AND ${grantGuard}`;
  const [moved] = await db.batch([
    db
      .update(users)
      .set({ role: legacyRoleFor(unique) })
      .where(and(eq(users.id, user.id), sql`${guard}`))
      .returning({ id: users.id }),
    db.delete(userRoles).where(and(eq(userRoles.userId, user.id), sql`${guard}`)),
    ...unique.map((roleId) =>
      db
        .insert(userRoles)
        .select(sql`SELECT ${user.id}, ${roleId}, ${input.grantedBy}, ${input.at} WHERE ${guard}`),
    ),
    ...(input.audit ? [auditInsertIf(db, input.audit, guard)] : []),
  ]);
  return moved.length > 0 ? 'ok' : keepsAdmin || user.role !== 'admin' ? 'forbidden' : 'last_admin';
}

export async function latestMapping(db: Db): Promise<RegionMapping> {
  const [versionRow] = await db
    .select({ version: sql<number>`max(${accessRegionMap.mappingVersion})` })
    .from(accessRegionMap);
  const version = Number(versionRow?.version ?? 0);
  if (!version) return { version: 0, directorGroup: '', entries: [] };
  const rows = await db
    .select()
    .from(accessRegionMap)
    .where(eq(accessRegionMap.mappingVersion, version));
  const entries: MappingEntry[] = rows.map((row) => ({
    kind: row.kind as MappingEntry['kind'],
    value: row.value,
    region: row.region,
  }));
  const director = entries.find((entry) => entry.kind === 'team' && entry.region === 'all');
  return { version, directorGroup: director?.value ?? '', entries };
}

export async function saveMapping(
  db: Db,
  directorGroup: string,
  entries: readonly MappingEntry[],
): Promise<RegionMapping> {
  const current = await latestMapping(db);
  const version = current.version + 1;
  const group = directorGroup.trim();
  const stored = entries.filter((entry) => !(entry.kind === 'team' && entry.region === 'all'));
  if (group !== '') stored.push({ kind: 'team', value: group, region: 'all' });
  if (stored.length > 0) {
    await db.insert(accessRegionMap).values(
      stored.map((entry) => ({
        mappingVersion: version,
        kind: entry.kind,
        value: entry.value,
        region: entry.region,
      })),
    );
  }
  return { version, directorGroup: group, entries: stored };
}

export interface StoredScope {
  regions: 'all' | string[];
  director: boolean;
  computedAt: number;
  expiresAt: number;
}

export async function readScope(db: Db, userId: string): Promise<StoredScope | null> {
  const [row] = await db
    .select()
    .from(accessScopes)
    .where(eq(accessScopes.userId, userId))
    .limit(1);
  if (!row) return null;
  return {
    regions: row.regions,
    director: row.director,
    computedAt: row.computedAt,
    expiresAt: row.expiresAt,
  };
}

/** The most recent derivation, so a repeat read can skip writing the same value again. */
export async function latestDecision(db: Db, userId: string): Promise<ScopeResult | null> {
  const [row] = await db
    .select({ result: scopeDecisions.result })
    .from(scopeDecisions)
    .where(eq(scopeDecisions.userId, userId))
    .orderBy(desc(scopeDecisions.computedAt), desc(scopeDecisions.id))
    .limit(1);
  if (!row || !row.result || typeof row.result !== 'object') return null;
  return row.result as ScopeResult;
}

export async function writeScope(
  db: Db,
  userId: string,
  result: ScopeResult,
  at: number,
  ttlMs: number,
): Promise<void> {
  await db
    .insert(accessScopes)
    .values({
      userId,
      regions: result.regions === 'all' ? 'all' : [...result.regions],
      director: result.director,
      computedAt: at,
      expiresAt: at + ttlMs,
    })
    .onConflictDoUpdate({
      target: accessScopes.userId,
      set: {
        regions: result.regions === 'all' ? 'all' : [...result.regions],
        director: result.director,
        computedAt: at,
        expiresAt: at + ttlMs,
      },
    });
}

export async function writeDecision(
  db: Db,
  input: {
    id: string;
    userId: string;
    inputs: unknown;
    mappingVersion: number;
    result: unknown;
    reason: string | null;
    at: number;
  },
): Promise<void> {
  await db.insert(scopeDecisions).values({
    id: input.id,
    userId: input.userId,
    inputs: input.inputs,
    mappingVersion: input.mappingVersion,
    result: input.result,
    reason: input.reason,
    computedAt: input.at,
  });
}

export async function listDecisions(db: Db, userId: string) {
  return db
    .select()
    .from(scopeDecisions)
    .where(eq(scopeDecisions.userId, userId))
    .orderBy(desc(scopeDecisions.computedAt), desc(scopeDecisions.id));
}

/** Opens a review unless this person already has an open one for the same reason. */
export async function openReview(
  db: Db,
  userId: string,
  reason: string,
  at: number,
  id: string,
): Promise<void> {
  const [existing] = await db
    .select({ id: scopeReviews.id })
    .from(scopeReviews)
    .where(
      and(
        eq(scopeReviews.userId, userId),
        eq(scopeReviews.reason, reason),
        eq(scopeReviews.status, 'open'),
      ),
    )
    .limit(1);
  if (existing) return;
  try {
    await db.insert(scopeReviews).values({
      id,
      userId,
      reason,
      status: 'open',
      createdAt: at,
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
  }
}

export async function listReviews(db: Db, status: 'open' | 'resolved' | 'all') {
  return db
    .select()
    .from(scopeReviews)
    .where(status === 'all' ? undefined : eq(scopeReviews.status, status))
    .orderBy(desc(scopeReviews.createdAt));
}

export async function findReview(db: Db, id: string) {
  const [row] = await db.select().from(scopeReviews).where(eq(scopeReviews.id, id)).limit(1);
  return row ?? null;
}

export async function resolveReview(
  db: Db,
  input: {
    id: string;
    actorId: string;
    reason: string;
    exceptionRegions: string[] | null;
    exceptionDays: number | null;
    at: number;
  },
): Promise<'ok' | 'missing' | 'closed'> {
  const review = await findReview(db, input.id);
  if (!review) return 'missing';
  if (review.status !== 'open') return 'closed';
  const days = input.exceptionDays;
  if (days !== null && (days < 1 || days > MAX_EXCEPTION_DAYS)) return 'closed';
  await db
    .update(scopeReviews)
    .set({
      status: 'resolved',
      resolvedBy: input.actorId,
      resolutionReason: input.reason,
      resolvedAt: input.at,
      exceptionRegions: input.exceptionRegions,
      exceptionExpiresAt: days === null ? null : input.at + days * DAY_MS,
    })
    .where(and(eq(scopeReviews.id, input.id), eq(scopeReviews.status, 'open')));
  return 'ok';
}

export async function activeException(
  db: Db,
  userId: string,
  now: number,
): Promise<{ reviewId: string; regions: string[] } | null> {
  const rows = await db
    .select()
    .from(scopeReviews)
    .where(and(eq(scopeReviews.userId, userId), eq(scopeReviews.status, 'resolved')));
  const live = rows.find(
    (row) =>
      row.exceptionExpiresAt !== null &&
      row.exceptionExpiresAt > now &&
      (row.exceptionRegions?.length ?? 0) > 0,
  );
  if (!live?.exceptionRegions) return null;
  return { reviewId: live.id, regions: live.exceptionRegions };
}

export async function exceptionAudited(db: Db, reviewId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.action, 'access.exception_expire'), eq(auditLog.targetId, reviewId)))
    .limit(1);
  return row !== undefined;
}
export async function expiredExceptions(db: Db, now: number) {
  const rows = await db
    .select()
    .from(scopeReviews)
    .where(and(eq(scopeReviews.status, 'resolved')));
  return rows.filter(
    (row) =>
      row.exceptionExpiresAt !== null &&
      row.exceptionExpiresAt <= now &&
      row.exceptionRegions !== null,
  );
}
