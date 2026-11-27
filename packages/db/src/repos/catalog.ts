import { newId } from '@vision/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  allowedDomains,
  customers,
  detections,
  ignoredOrgs,
  taxonomyTerms,
  videoCustomers,
  videos,
  videoUseCases,
} from '../schema.js';
import type { TaxonomyKind } from '@vision/core';
import { auditInsert, type AuditEntry } from './audit.js';

// ---------------------------------------------------------------- taxonomy

export type TaxonomyTerm = typeof taxonomyTerms.$inferSelect;

export async function listTerms(db: Db, kind: TaxonomyKind) {
  return db
    .select()
    .from(taxonomyTerms)
    .where(eq(taxonomyTerms.kind, kind))
    .orderBy(asc(taxonomyTerms.position), asc(taxonomyTerms.name));
}

export async function findTerm(
  db: Db,
  kind: TaxonomyKind,
  id: string,
): Promise<TaxonomyTerm | null> {
  const [row] = await db
    .select()
    .from(taxonomyTerms)
    .where(and(eq(taxonomyTerms.id, id), eq(taxonomyTerms.kind, kind)))
    .limit(1);
  return row ?? null;
}

/** Terms of `kind` among `ids` that exist and are active (for validating video metadata). */
export async function activeTermIds(db: Db, kind: TaxonomyKind, ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>();
  const rows = await db
    .select({ id: taxonomyTerms.id })
    .from(taxonomyTerms)
    .where(
      and(
        eq(taxonomyTerms.kind, kind),
        eq(taxonomyTerms.active, true),
        inArray(taxonomyTerms.id, [...ids]),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

/** Inserts a term at `position` (default: after the last one). Throws a unique violation for a taken slug. */
export async function createTerm(
  db: Db,
  input: { kind: TaxonomyKind; name: string; slug: string; position?: number; at: number },
  audit: (id: string) => AuditEntry,
): Promise<TaxonomyTerm> {
  const id = newId(input.at);
  await db.batch([
    db.insert(taxonomyTerms).values({
      id,
      kind: input.kind,
      name: input.name,
      slug: input.slug,
      position:
        input.position ??
        sql`(SELECT COALESCE(MAX(${taxonomyTerms.position}), -1) + 1 FROM ${taxonomyTerms} WHERE ${taxonomyTerms.kind} = ${input.kind})`,
      createdAt: input.at,
    }),
    auditInsert(db, audit(id)),
  ]);
  const created = await findTerm(db, input.kind, id);
  if (!created) throw new Error(`taxonomy_terms: row ${id} missing after insert`);
  return created;
}

export async function updateTerm(
  db: Db,
  id: string,
  set: { name?: string; slug?: string; position?: number; active?: boolean },
  audit: AuditEntry,
): Promise<void> {
  await db.batch([
    db.update(taxonomyTerms).set(set).where(eq(taxonomyTerms.id, id)),
    auditInsert(db, audit),
  ]);
}

/** Terms of `kind` among `ids`, active or not. Missing ids are simply absent. */
export async function termsByIds(db: Db, kind: TaxonomyKind, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: taxonomyTerms.id })
    .from(taxonomyTerms)
    .where(and(eq(taxonomyTerms.kind, kind), inArray(taxonomyTerms.id, [...ids])));
}

/** Sets every position and writes one audit row per term, in a single batch. */
export async function reorderTerms(
  db: Db,
  updates: readonly { id: string; position: number; audit: AuditEntry }[],
): Promise<void> {
  const statements = updates.flatMap((update) => [
    db
      .update(taxonomyTerms)
      .set({ position: update.position })
      .where(eq(taxonomyTerms.id, update.id)),
    auditInsert(db, update.audit),
  ]);
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** Whether any video points at the term (as service line, offer or use case). */
export async function termInUse(db: Db, id: string): Promise<boolean> {
  const [row] = await db
    .select({
      n: sql<number>`(SELECT count(*) FROM ${videos} WHERE ${videos.serviceLineId} = ${id} OR ${videos.offerId} = ${id})
        + (SELECT count(*) FROM ${videoUseCases} WHERE ${videoUseCases.termId} = ${id})`,
    })
    .from(sql`(SELECT 1)`);
  return Number(row?.n ?? 0) > 0;
}

export async function deleteTerm(db: Db, id: string, audit: AuditEntry): Promise<void> {
  await db.batch([
    db.delete(taxonomyTerms).where(eq(taxonomyTerms.id, id)),
    auditInsert(db, audit),
  ]);
}

// ---------------------------------------------------------------- customers

export type Customer = typeof customers.$inferSelect;

export async function listCustomers(db: Db) {
  return db
    .select({
      id: customers.id,
      name: customers.name,
      aliases: customers.aliases,
      createdAt: customers.createdAt,
      videoCount: sql<number>`(SELECT count(*) FROM ${videoCustomers} WHERE ${videoCustomers.customerId} = ${customers.id})`,
    })
    .from(customers)
    .orderBy(asc(customers.name), asc(customers.id))
    .limit(2000);
}

export async function findCustomer(db: Db, id: string): Promise<Customer | null> {
  const [row] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  return row ?? null;
}

export async function createCustomer(
  db: Db,
  input: { name: string; aliases: string[]; by: string; at: number },
  audit: (id: string) => AuditEntry,
): Promise<Customer> {
  const id = newId(input.at);
  await db.batch([
    db.insert(customers).values({
      id,
      name: input.name,
      aliases: input.aliases,
      createdAt: input.at,
      createdBy: input.by,
    }),
    auditInsert(db, audit(id)),
  ]);
  const created = await findCustomer(db, id);
  if (!created) throw new Error(`customers: row ${id} missing after insert`);
  return created;
}

export async function updateCustomer(
  db: Db,
  id: string,
  set: { name?: string; aliases?: string[] },
  audit: AuditEntry,
): Promise<void> {
  await db.batch([
    db.update(customers).set(set).where(eq(customers.id, id)),
    auditInsert(db, audit),
  ]);
}

/** A customer is in use while a video lists it or a detection is linked to it. */
export async function customerInUse(db: Db, id: string): Promise<boolean> {
  const [row] = await db
    .select({
      n: sql<number>`(SELECT count(*) FROM ${videoCustomers} WHERE ${videoCustomers.customerId} = ${id})
        + (SELECT count(*) FROM ${detections} WHERE ${detections.matchedCustomerId} = ${id})`,
    })
    .from(sql`(SELECT 1)`);
  return Number(row?.n ?? 0) > 0;
}

export async function deleteCustomer(db: Db, id: string, audit: AuditEntry): Promise<void> {
  await db.batch([db.delete(customers).where(eq(customers.id, id)), auditInsert(db, audit)]);
}

// ---------------------------------------------------------------- ignored organisations

export type IgnoredOrg = typeof ignoredOrgs.$inferSelect;

export async function listIgnored(db: Db) {
  return db.select().from(ignoredOrgs).orderBy(asc(ignoredOrgs.name), asc(ignoredOrgs.id));
}

export async function findIgnored(db: Db, id: string): Promise<IgnoredOrg | null> {
  const [row] = await db.select().from(ignoredOrgs).where(eq(ignoredOrgs.id, id)).limit(1);
  return row ?? null;
}

export async function createIgnored(
  db: Db,
  input: { name: string; normalized: string; reason: string | null; by: string; at: number },
  audit: (id: string) => AuditEntry,
): Promise<IgnoredOrg> {
  const id = newId(input.at);
  await db.batch([
    db.insert(ignoredOrgs).values({
      id,
      name: input.name,
      normalized: input.normalized,
      reason: input.reason,
      createdAt: input.at,
      createdBy: input.by,
    }),
    auditInsert(db, audit(id)),
  ]);
  const created = await findIgnored(db, id);
  if (!created) throw new Error(`ignored_orgs: row ${id} missing after insert`);
  return created;
}

export async function deleteIgnored(db: Db, id: string, audit: AuditEntry): Promise<void> {
  await db.batch([db.delete(ignoredOrgs).where(eq(ignoredOrgs.id, id)), auditInsert(db, audit)]);
}

// ---------------------------------------------------------------- allowed sign-in domains

export async function listDomains(db: Db) {
  return db.select().from(allowedDomains).orderBy(asc(allowedDomains.domain));
}

export async function createDomain(
  db: Db,
  input: { domain: string; by: string; at: number },
  audit: AuditEntry,
): Promise<void> {
  await db.batch([
    db
      .insert(allowedDomains)
      .values({ domain: input.domain, createdAt: input.at, createdBy: input.by }),
    auditInsert(db, audit),
  ]);
}

export async function domainExists(db: Db, domain: string): Promise<boolean> {
  const [row] = await db
    .select({ d: allowedDomains.domain })
    .from(allowedDomains)
    .where(eq(allowedDomains.domain, domain))
    .limit(1);
  return row !== undefined;
}

export async function deleteDomain(db: Db, domain: string, audit: AuditEntry): Promise<void> {
  await db.batch([
    db.delete(allowedDomains).where(eq(allowedDomains.domain, domain)),
    auditInsert(db, audit),
  ]);
}
