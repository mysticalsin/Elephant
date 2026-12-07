import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  dealRooms,
  documents,
  fileScans,
  lifecyclePolicies,
  platformWebhooks,
  studioComments,
  studioTemplates,
  studioVersions,
  tenantDomains,
  tenantPlans,
  tenants,
  users,
  webhookDeliveries,
} from '../schema.js';

export type TenantRow = typeof tenants.$inferSelect;
export type TenantDomainRow = typeof tenantDomains.$inferSelect;
export type PlatformWebhookRow = typeof platformWebhooks.$inferSelect;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;
export type FileScanRow = typeof fileScans.$inferSelect;
export type TenantPlanRow = typeof tenantPlans.$inferSelect;
export type LifecyclePolicyRow = typeof lifecyclePolicies.$inferSelect;
export type StudioTemplateRow = typeof studioTemplates.$inferSelect;
export type StudioCommentRow = typeof studioComments.$inferSelect;
export type StudioVersionRow = typeof studioVersions.$inferSelect;

export const listTenants = (db: Db) => db.select().from(tenants).orderBy(desc(tenants.createdAt)).limit(100);
export async function createTenant(db: Db, row: typeof tenants.$inferInsert): Promise<TenantRow> {
  await db.insert(tenants).values(row);
  return row as TenantRow;
}

export const listTenantDomains = (db: Db) =>
  db.select().from(tenantDomains).orderBy(desc(tenantDomains.createdAt)).limit(200);
export async function addTenantDomain(db: Db, row: typeof tenantDomains.$inferInsert): Promise<TenantDomainRow> {
  await db.insert(tenantDomains).values(row);
  return row as TenantDomainRow;
}
export async function verifyTenantDomain(db: Db, id: string): Promise<TenantDomainRow | null> {
  const rows = await db.select().from(tenantDomains).where(eq(tenantDomains.id, id)).limit(1);
  if (!rows[0]) return null;
  await db.update(tenantDomains).set({ dnsStatus: 'active' }).where(eq(tenantDomains.id, id));
  return { ...rows[0], dnsStatus: 'active' };
}

export const listWebhooks = (db: Db) =>
  db.select().from(platformWebhooks).orderBy(desc(platformWebhooks.createdAt)).limit(100);
export async function getWebhook(db: Db, id: string): Promise<PlatformWebhookRow | null> {
  const rows = await db.select().from(platformWebhooks).where(eq(platformWebhooks.id, id)).limit(1);
  return rows[0] ?? null;
}
export async function createWebhook(db: Db, row: typeof platformWebhooks.$inferInsert): Promise<PlatformWebhookRow> {
  await db.insert(platformWebhooks).values(row);
  return row as PlatformWebhookRow;
}
export const listWebhookDeliveries = (db: Db) =>
  db.select().from(webhookDeliveries).orderBy(desc(webhookDeliveries.createdAt)).limit(100);
export async function recordWebhookDelivery(
  db: Db,
  row: typeof webhookDeliveries.$inferInsert,
): Promise<WebhookDeliveryRow> {
  await db.insert(webhookDeliveries).values(row);
  return row as WebhookDeliveryRow;
}

export const listFileScans = (db: Db) =>
  db.select().from(fileScans).orderBy(desc(fileScans.scannedAt)).limit(100);
export async function createFileScan(db: Db, row: typeof fileScans.$inferInsert): Promise<FileScanRow> {
  await db.insert(fileScans).values(row);
  return row as FileScanRow;
}

export const listTenantPlans = (db: Db) =>
  db.select().from(tenantPlans).orderBy(desc(tenantPlans.updatedAt)).limit(100);
export async function upsertTenantPlan(db: Db, row: typeof tenantPlans.$inferInsert): Promise<TenantPlanRow> {
  const existing = await db.select().from(tenantPlans).where(eq(tenantPlans.tenantId, row.tenantId)).limit(1);
  if (existing[0]) {
    await db
      .update(tenantPlans)
      .set({
        tier: row.tier,
        seatLimit: row.seatLimit,
        storageGbLimit: row.storageGbLimit,
        roomsLimit: row.roomsLimit,
        updatedAt: row.updatedAt,
      })
      .where(eq(tenantPlans.id, existing[0].id));
    return { ...existing[0], ...row, id: existing[0].id } as TenantPlanRow;
  }
  await db.insert(tenantPlans).values(row);
  return row as TenantPlanRow;
}

export const listLifecyclePolicies = (db: Db) =>
  db.select().from(lifecyclePolicies).orderBy(desc(lifecyclePolicies.createdAt)).limit(50);
export async function createLifecyclePolicy(
  db: Db,
  row: typeof lifecyclePolicies.$inferInsert,
): Promise<LifecyclePolicyRow> {
  await db.insert(lifecyclePolicies).values(row);
  return row as LifecyclePolicyRow;
}

export async function gatherLiveUsage(db: Db): Promise<{
  seatsUsed: number;
  storageBytesUsed: number;
  roomsUsed: number;
}> {
  const [uAgg, dAgg, rAgg] = await Promise.all([
    db.select({ count: sql<number>`count(*)` }).from(users),
    db.select({ bytes: sql<number>`coalesce(sum(${documents.sizeBytes}), 0)` }).from(documents),
    db.select({ count: sql<number>`count(*)` }).from(dealRooms),
  ]);
  return {
    seatsUsed: Number(uAgg[0]?.count) || 0,
    storageBytesUsed: Number(dAgg[0]?.bytes) || 0,
    roomsUsed: Number(rAgg[0]?.count) || 0,
  };
}

export const listStudioTemplates = (db: Db) =>
  db.select().from(studioTemplates).orderBy(desc(studioTemplates.createdAt)).limit(100);
export async function createStudioTemplate(
  db: Db,
  row: typeof studioTemplates.$inferInsert,
): Promise<StudioTemplateRow> {
  await db.insert(studioTemplates).values(row);
  return row as StudioTemplateRow;
}

export const listStudioComments = (db: Db, targetKind?: string, targetId?: string) =>
  db
    .select()
    .from(studioComments)
    .where(
      targetKind && targetId
        ? and(eq(studioComments.targetKind, targetKind), eq(studioComments.targetId, targetId))
        : undefined,
    )
    .orderBy(desc(studioComments.createdAt))
    .limit(100);

export async function createStudioComment(
  db: Db,
  row: typeof studioComments.$inferInsert,
): Promise<StudioCommentRow> {
  await db.insert(studioComments).values(row);
  return row as StudioCommentRow;
}

export const listStudioVersions = (db: Db, targetKind?: string, targetId?: string) =>
  db
    .select()
    .from(studioVersions)
    .where(
      targetKind && targetId
        ? and(eq(studioVersions.targetKind, targetKind), eq(studioVersions.targetId, targetId))
        : undefined,
    )
    .orderBy(desc(studioVersions.versionNumber))
    .limit(100);

export async function createStudioVersion(
  db: Db,
  row: typeof studioVersions.$inferInsert,
): Promise<StudioVersionRow> {
  await db.insert(studioVersions).values(row);
  return row as StudioVersionRow;
}
