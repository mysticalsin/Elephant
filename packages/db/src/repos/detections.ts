import { newId, normalizeOrg } from '@vision/core';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { customers, detections, ignoredOrgs } from '../schema.js';
import { auditInsert, type AuditEntry } from './audit.js';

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

/** Links the detection to an existing customer (optionally remembering an alias) and marks it confirmed. */
export async function confirmExisting(
  db: Db,
  detection: Detection,
  customer: { id: string; aliases: string[] },
  addAlias: string | undefined,
  by: Resolver,
  audit: AuditEntry,
): Promise<void> {
  const alias = addAlias && !coversName(customer.aliases, addAlias) ? addAlias : undefined;
  await db.batch([
    db
      .update(detections)
      .set({ status: 'confirmed', matchedCustomerId: customer.id, resolutionNote: null, ...resolved(by) })
      .where(eq(detections.id, detection.id)),
    ...(alias
      ? [
          db
            .update(customers)
            .set({ aliases: [...customer.aliases, alias] })
            .where(eq(customers.id, customer.id)),
        ]
      : []),
    auditInsert(db, audit),
  ]);
}

/** Creates the customer and confirms the detection against it, in one batch. */
export async function confirmNew(
  db: Db,
  detection: Detection,
  customer: { id: string; name: string; aliases: string[] },
  by: Resolver,
  audit: AuditEntry,
): Promise<void> {
  await db.batch([
    db.insert(customers).values({
      id: customer.id,
      name: customer.name,
      aliases: customer.aliases,
      createdAt: by.at,
      createdBy: by.userId,
    }),
    db
      .update(detections)
      .set({ status: 'confirmed', matchedCustomerId: customer.id, resolutionNote: null, ...resolved(by) })
      .where(eq(detections.id, detection.id)),
    auditInsert(db, audit),
  ]);
}

/**
 * Marks the detection dismissed with the reason. With `ignoreForever` the organisation also joins the ignore
 * list (the next pipeline run no longer flags it); an existing entry is left alone.
 */
export async function dismiss(
  db: Db,
  detection: Detection,
  reason: string,
  ignore: { name: string; normalized: string } | null,
  by: Resolver,
  audit: AuditEntry,
): Promise<void> {
  await db.batch([
    db
      .update(detections)
      .set({ status: 'dismissed', resolutionNote: reason, ...resolved(by) })
      .where(eq(detections.id, detection.id)),
    ...(ignore
      ? [
          db
            .insert(ignoredOrgs)
            .values({
              id: newId(by.at),
              name: ignore.name,
              normalized: ignore.normalized,
              reason,
              createdAt: by.at,
              createdBy: by.userId,
            })
            .onConflictDoNothing({ target: ignoredOrgs.normalized }),
        ]
      : []),
    auditInsert(db, audit),
  ]);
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
  return (
    all.find((c) => c.id !== exceptId && coversName([c.name, ...c.aliases], name)) ?? null
  );
}
