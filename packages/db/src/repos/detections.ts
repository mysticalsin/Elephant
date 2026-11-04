import { newId, normalizeOrg } from '@vision/core';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../client.js';
import { customers, detections, ignoredOrgs } from '../schema.js';
import { auditInsertIf, type AuditEntry } from './audit.js';

export type Detection = typeof detections.$inferSelect;

export async function findById(db: Db, id: string): Promise<Detection | null> {
  const [row] = await db.select().from(detections).where(eq(detections.id, id)).limit(1);
  return row ?? null;
}

/** A version's detections with the name of the customer each is linked to, in video order. */
export async function listForVersion(db: Db, versionId: string) {
  const rows = await db
    .select({ detection: detections, customerName: customers.name })
    .from(detections)
    .leftJoin(customers, eq(customers.id, detections.matchedCustomerId))
    .where(eq(detections.versionId, versionId))
    .orderBy(asc(detections.startMs), asc(detections.id));
  return rows.map((r) => ({ ...r.detection, matchedCustomerName: r.customerName }));
}

export interface Resolver {
  userId: string;
  at: number;
}

const resolved = (r: Resolver) => ({ resolvedBy: r.userId, resolvedAt: r.at });

/** A customer's alias list holds at most this many entries (enforced in SQL, see `confirmExisting`). */
export const MAX_ALIASES_PER_CUSTOMER = 20;

/**
 * The detection may still be resolved: its version is under review (not processing), and it is not the video's
 * published version. Evaluated by the database inside each resolving batch, so a publish that commits between the
 * route's read and the write wins and the resolution is refused.
 */
function resolvable(d: Detection): SQL {
  return sql`EXISTS (SELECT 1 FROM video_versions WHERE id = ${d.versionId} AND status IN ('needs_review', 'ready'))
    AND NOT EXISTS (SELECT 1 FROM videos WHERE id = ${d.videoId} AND published_version_id = ${d.versionId})`;
}

export type ResolveOutcome = 'ok' | 'locked' | 'aliases_full';

const outcomeOf = (moved: unknown): boolean => (moved as { id: string }[]).length > 0;

/**
 * Links the detection to an existing customer (optionally remembering an alias) and marks it confirmed.
 * The alias is appended inside SQL with a `json_array_length < 20` predicate (no lost update from a stale
 * array, no cap bypass). Resolves `locked` when a publish got there first, `aliases_full` when the cap blocks it;
 * in both cases nothing was written.
 */
export async function confirmExisting(
  db: Db,
  detection: Detection,
  customer: { id: string; aliases: string[] },
  addAlias: string | undefined,
  by: Resolver,
  audit: AuditEntry,
): Promise<ResolveOutcome> {
  const alias = addAlias && !coversName(customer.aliases, addAlias) ? addAlias : undefined;
  const room = sql`EXISTS (SELECT 1 FROM customers WHERE id = ${customer.id}
    ${alias ? sql`AND json_array_length(aliases) < ${MAX_ALIASES_PER_CUSTOMER}` : sql``})`;
  const precondition = sql`${resolvable(detection)} AND ${room}`;
  // The audit row goes first: the alias UPDATE below changes what `room` reads, so a gate evaluated after it
  // would be false exactly when the alias fills the list (19 -> 20).
  const [, moved] = await db.batch([
    auditInsertIf(db, audit, precondition),
    db
      .update(detections)
      .set({
        status: 'confirmed',
        matchedCustomerId: customer.id,
        resolutionNote: null,
        ...resolved(by),
      })
      .where(and(eq(detections.id, detection.id), precondition))
      .returning({ id: detections.id }),
    ...(alias
      ? [
          db
            .update(customers)
            .set({ aliases: sql`json_insert(${customers.aliases}, '$[#]', ${alias})` })
            .where(and(eq(customers.id, customer.id), precondition)),
        ]
      : []),
  ]);
  if (outcomeOf(moved)) return 'ok';
  return whyRefused(db, detection, customer.id, !!alias);
}

async function whyRefused(
  db: Db,
  detection: Detection,
  customerId: string,
  wantsAlias: boolean,
): Promise<ResolveOutcome> {
  if (wantsAlias) {
    const [row] = await db
      .select({ n: sql<number>`json_array_length(${customers.aliases})` })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    const [open] = await db
      .select({
        n: sql<number>`(SELECT count(*) FROM video_versions WHERE id = ${detection.versionId} AND status IN ('needs_review', 'ready'))
        - (SELECT count(*) FROM videos WHERE id = ${detection.videoId} AND published_version_id = ${detection.versionId})`,
      })
      .from(sql`(SELECT 1)`);
    if (Number(open?.n ?? 0) > 0 && Number(row?.n ?? 0) >= MAX_ALIASES_PER_CUSTOMER)
      return 'aliases_full';
  }
  return 'locked';
}

/** Creates the customer and confirms the detection against it, in one guarded batch. Resolves `locked` if refused. */
export async function confirmNew(
  db: Db,
  detection: Detection,
  customer: { id: string; name: string; aliases: string[] },
  by: Resolver,
  audit: AuditEntry,
): Promise<ResolveOutcome> {
  const precondition = resolvable(detection);
  // The customer goes in first: the detection's foreign key must find it.
  const [, moved] = await db.batch([
    db.insert(customers).select(
      sql`SELECT ${customer.id}, ${customer.name}, ${JSON.stringify(customer.aliases)}, ${by.at}, ${by.userId}
        WHERE ${precondition}`,
    ),
    db
      .update(detections)
      .set({
        status: 'confirmed',
        matchedCustomerId: customer.id,
        resolutionNote: null,
        ...resolved(by),
      })
      .where(and(eq(detections.id, detection.id), precondition))
      .returning({ id: detections.id }),
    auditInsertIf(db, audit, precondition),
  ]);
  return outcomeOf(moved) ? 'ok' : 'locked';
}

/**
 * Marks the detection dismissed with the reason. With `ignoreForever` the organisation also joins the ignore
 * list (the next pipeline run no longer flags it); an existing entry is left alone. Resolves `locked` if refused.
 */
export async function dismiss(
  db: Db,
  detection: Detection,
  reason: string,
  ignore: { name: string; normalized: string } | null,
  by: Resolver,
  audit: AuditEntry,
): Promise<ResolveOutcome> {
  const precondition = resolvable(detection);
  const [moved] = await db.batch([
    db
      .update(detections)
      .set({ status: 'dismissed', resolutionNote: reason, ...resolved(by) })
      .where(and(eq(detections.id, detection.id), precondition))
      .returning({ id: detections.id }),
    ...(ignore
      ? [
          db
            .insert(ignoredOrgs)
            .select(
              sql`SELECT ${newId(by.at)}, ${ignore.name}, ${ignore.normalized}, ${reason}, ${by.at}, ${by.userId}
                WHERE ${precondition}`,
            )
            .onConflictDoNothing({ target: ignoredOrgs.normalized }),
        ]
      : []),
    auditInsertIf(db, audit, precondition),
  ]);
  return outcomeOf(moved) ? 'ok' : 'locked';
}

/** True when `name` equals (after normalisation) any of `names`. */
export function coversName(names: readonly string[], name: string): boolean {
  const wanted = normalizeOrg(name);
  return wanted !== '' && names.some((n) => normalizeOrg(n) === wanted);
}

/** The customer whose name or alias normalises to the same text as `name`, if any (excluding `exceptId`). */
export async function customerNamed(db: Db, name: string, exceptId?: string) {
  const all = await db
    .select({ id: customers.id, name: customers.name, aliases: customers.aliases })
    .from(customers);
  return all.find((c) => c.id !== exceptId && coversName([c.name, ...c.aliases], name)) ?? null;
}
