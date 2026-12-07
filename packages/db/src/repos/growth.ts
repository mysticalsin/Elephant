import { desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  bookingLinks,
  customerAdvocates,
  eventBooths,
  eventCheckins,
  executiveBriefs,
  outboundEnrollments,
  outboundSequences,
  partnerPortals,
  sandboxPreviews,
} from '../schema.js';

export type OutboundSequenceRow = typeof outboundSequences.$inferSelect;
export type OutboundEnrollmentRow = typeof outboundEnrollments.$inferSelect;
export type SandboxPreviewRow = typeof sandboxPreviews.$inferSelect;
export type PartnerPortalRow = typeof partnerPortals.$inferSelect;
export type CustomerAdvocateRow = typeof customerAdvocates.$inferSelect;
export type EventBoothRow = typeof eventBooths.$inferSelect;
export type EventCheckinRow = typeof eventCheckins.$inferSelect;
export type BookingLinkRow = typeof bookingLinks.$inferSelect;
export type ExecutiveBriefRow = typeof executiveBriefs.$inferSelect;

export const listSequences = (db: Db) =>
  db.select().from(outboundSequences).orderBy(desc(outboundSequences.createdAt)).limit(50);
export async function createSequence(db: Db, row: typeof outboundSequences.$inferInsert): Promise<OutboundSequenceRow> {
  await db.insert(outboundSequences).values(row);
  return row as OutboundSequenceRow;
}

export const listEnrollments = (db: Db) =>
  db.select().from(outboundEnrollments).orderBy(desc(outboundEnrollments.updatedAt)).limit(200);
export async function createEnrollment(db: Db, row: typeof outboundEnrollments.$inferInsert): Promise<OutboundEnrollmentRow> {
  await db.insert(outboundEnrollments).values(row);
  return row as OutboundEnrollmentRow;
}
export async function updateEnrollmentStatus(
  db: Db,
  id: string,
  status: OutboundEnrollmentRow['status'],
  updatedAt: number,
): Promise<OutboundEnrollmentRow | null> {
  const existing = await db.select().from(outboundEnrollments).where(eq(outboundEnrollments.id, id)).limit(1);
  if (!existing[0]) return null;
  await db.update(outboundEnrollments).set({ status, updatedAt }).where(eq(outboundEnrollments.id, id));
  return { ...existing[0], status, updatedAt };
}

export const listSandboxes = (db: Db) =>
  db.select().from(sandboxPreviews).orderBy(desc(sandboxPreviews.createdAt)).limit(100);
export async function createSandbox(db: Db, row: typeof sandboxPreviews.$inferInsert): Promise<SandboxPreviewRow> {
  await db.insert(sandboxPreviews).values(row);
  return row as SandboxPreviewRow;
}
export async function getSandboxBySlug(db: Db, slug: string): Promise<SandboxPreviewRow | null> {
  const rows = await db.select().from(sandboxPreviews).where(eq(sandboxPreviews.slug, slug)).limit(1);
  if (!rows[0]) return null;
  await db
    .update(sandboxPreviews)
    .set({ viewsCount: sql`${sandboxPreviews.viewsCount} + 1` })
    .where(eq(sandboxPreviews.id, rows[0].id));
  return { ...rows[0], viewsCount: rows[0].viewsCount + 1 };
}

export const listPartnerPortals = (db: Db) =>
  db.select().from(partnerPortals).orderBy(desc(partnerPortals.createdAt)).limit(50);
export async function createPartnerPortal(db: Db, row: typeof partnerPortals.$inferInsert): Promise<PartnerPortalRow> {
  await db.insert(partnerPortals).values(row);
  return row as PartnerPortalRow;
}
export async function getPartnerPortalBySlug(db: Db, slug: string): Promise<PartnerPortalRow | null> {
  const rows = await db.select().from(partnerPortals).where(eq(partnerPortals.slug, slug)).limit(1);
  return rows[0] ?? null;
}
export async function incrementPartnerDeals(db: Db, id: string): Promise<void> {
  await db
    .update(partnerPortals)
    .set({ dealsRegistered: sql`${partnerPortals.dealsRegistered} + 1` })
    .where(eq(partnerPortals.id, id));
}

export const listAdvocates = (db: Db) =>
  db.select().from(customerAdvocates).orderBy(desc(customerAdvocates.createdAt)).limit(100);
export async function createAdvocate(db: Db, row: typeof customerAdvocates.$inferInsert): Promise<CustomerAdvocateRow> {
  await db.insert(customerAdvocates).values(row);
  return row as CustomerAdvocateRow;
}
export async function approveAdvocateByToken(
  db: Db,
  token: string,
  decision: 'approved' | 'declined',
): Promise<CustomerAdvocateRow | null> {
  const rows = await db.select().from(customerAdvocates).where(eq(customerAdvocates.approvalToken, token)).limit(1);
  if (!rows[0]) return null;
  await db.update(customerAdvocates).set({ quoteStatus: decision }).where(eq(customerAdvocates.id, rows[0].id));
  return { ...rows[0], quoteStatus: decision };
}

export const listEventBooths = (db: Db) =>
  db.select().from(eventBooths).orderBy(desc(eventBooths.createdAt)).limit(50);
export const listEventCheckins = (db: Db) =>
  db.select().from(eventCheckins).orderBy(desc(eventCheckins.createdAt)).limit(200);
export async function createEventBooth(db: Db, row: typeof eventBooths.$inferInsert): Promise<EventBoothRow> {
  await db.insert(eventBooths).values(row);
  return row as EventBoothRow;
}
export async function getEventBoothBySlug(db: Db, slug: string): Promise<EventBoothRow | null> {
  const rows = await db.select().from(eventBooths).where(eq(eventBooths.slug, slug)).limit(1);
  return rows[0] ?? null;
}
export async function createEventCheckin(db: Db, row: typeof eventCheckins.$inferInsert): Promise<EventCheckinRow> {
  await db.insert(eventCheckins).values(row);
  return row as EventCheckinRow;
}

export const listBookingLinks = (db: Db) =>
  db.select().from(bookingLinks).orderBy(desc(bookingLinks.createdAt)).limit(50);
export async function createBookingLink(db: Db, row: typeof bookingLinks.$inferInsert): Promise<BookingLinkRow> {
  await db.insert(bookingLinks).values(row);
  return row as BookingLinkRow;
}
export async function incrementBookingCount(db: Db, id: string): Promise<void> {
  await db
    .update(bookingLinks)
    .set({ bookingsCount: sql`${bookingLinks.bookingsCount} + 1` })
    .where(eq(bookingLinks.id, id));
}

export const listExecutiveBriefs = (db: Db) =>
  db.select().from(executiveBriefs).orderBy(desc(executiveBriefs.createdAt)).limit(100);
export async function createExecutiveBrief(db: Db, row: typeof executiveBriefs.$inferInsert): Promise<ExecutiveBriefRow> {
  await db.insert(executiveBriefs).values(row);
  return row as ExecutiveBriefRow;
}
export async function getExecutiveBriefByToken(db: Db, token: string): Promise<ExecutiveBriefRow | null> {
  const rows = await db.select().from(executiveBriefs).where(eq(executiveBriefs.token, token)).limit(1);
  if (!rows[0]) return null;
  await db
    .update(executiveBriefs)
    .set({ viewsCount: sql`${executiveBriefs.viewsCount} + 1` })
    .where(eq(executiveBriefs.id, rows[0].id));
  return { ...rows[0], viewsCount: rows[0].viewsCount + 1 };
}
