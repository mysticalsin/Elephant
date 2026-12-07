import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  pricingQuotes,
  pushSubscriptions,
  releaseChannels,
  releaseVersions,
  trustArtifacts,
  trustSubprocessors,
} from '../schema.js';

export type PricingQuoteRow = typeof pricingQuotes.$inferSelect;
export type ReleaseChannelRow = typeof releaseChannels.$inferSelect;
export type ReleaseVersionRow = typeof releaseVersions.$inferSelect;
export type TrustArtifactRow = typeof trustArtifacts.$inferSelect;
export type TrustSubprocessorRow = typeof trustSubprocessors.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

export const listQuotes = (db: Db) =>
  db.select().from(pricingQuotes).orderBy(desc(pricingQuotes.updatedAt)).limit(100);
export async function createQuote(db: Db, row: typeof pricingQuotes.$inferInsert): Promise<PricingQuoteRow> {
  await db.insert(pricingQuotes).values(row);
  return row as PricingQuoteRow;
}
export async function getQuoteBySlug(db: Db, slug: string): Promise<PricingQuoteRow | null> {
  const rows = await db.select().from(pricingQuotes).where(eq(pricingQuotes.slug, slug)).limit(1);
  return rows[0] ?? null;
}
export async function approveQuote(
  db: Db,
  id: string,
  patch: { approvalStatus: 'approved' | 'rejected'; approvedBy: string; updatedAt: number },
): Promise<PricingQuoteRow | null> {
  const rows = await db.select().from(pricingQuotes).where(eq(pricingQuotes.id, id)).limit(1);
  if (!rows[0]) return null;
  await db.update(pricingQuotes).set(patch).where(eq(pricingQuotes.id, id));
  return { ...rows[0], ...patch };
}
export async function acceptQuoteBySlug(
  db: Db,
  slug: string,
  signerEmail: string,
  updatedAt: number,
): Promise<PricingQuoteRow | null> {
  const existing = await getQuoteBySlug(db, slug);
  if (!existing) return null;
  await db
    .update(pricingQuotes)
    .set({ approvalStatus: 'accepted', acceptedByEmail: signerEmail, updatedAt })
    .where(eq(pricingQuotes.id, existing.id));
  return { ...existing, approvalStatus: 'accepted', acceptedByEmail: signerEmail, updatedAt };
}

export const listReleaseChannels = (db: Db) =>
  db.select().from(releaseChannels).orderBy(desc(releaseChannels.createdAt)).limit(50);
export async function getReleaseChannelBySlug(db: Db, slug: string): Promise<ReleaseChannelRow | null> {
  const rows = await db.select().from(releaseChannels).where(eq(releaseChannels.slug, slug)).limit(1);
  return rows[0] ?? null;
}
export async function createReleaseChannel(
  db: Db,
  row: typeof releaseChannels.$inferInsert,
): Promise<ReleaseChannelRow> {
  await db.insert(releaseChannels).values(row);
  return row as ReleaseChannelRow;
}

export const listReleaseVersions = (db: Db, channelId?: string) =>
  db
    .select()
    .from(releaseVersions)
    .where(channelId ? eq(releaseVersions.channelId, channelId) : undefined)
    .orderBy(desc(releaseVersions.publishedAt))
    .limit(100);

export async function createReleaseVersion(
  db: Db,
  row: typeof releaseVersions.$inferInsert,
): Promise<ReleaseVersionRow> {
  await db.insert(releaseVersions).values(row);
  return row as ReleaseVersionRow;
}

export async function recordReleaseDownload(db: Db, versionId: string): Promise<void> {
  await db
    .update(releaseVersions)
    .set({ downloadsCount: sql`${releaseVersions.downloadsCount} + 1` })
    .where(eq(releaseVersions.id, versionId));
}

export const listTrustArtifacts = (db: Db) =>
  db.select().from(trustArtifacts).orderBy(desc(trustArtifacts.updatedAt)).limit(100);
export async function createTrustArtifact(
  db: Db,
  row: typeof trustArtifacts.$inferInsert,
): Promise<TrustArtifactRow> {
  await db.insert(trustArtifacts).values(row);
  return row as TrustArtifactRow;
}

export const listTrustSubprocessors = (db: Db) =>
  db.select().from(trustSubprocessors).orderBy(desc(trustSubprocessors.updatedAt)).limit(100);
export async function createTrustSubprocessor(
  db: Db,
  row: typeof trustSubprocessors.$inferInsert,
): Promise<TrustSubprocessorRow> {
  await db.insert(trustSubprocessors).values(row);
  return row as TrustSubprocessorRow;
}

export async function upsertPushSubscription(
  db: Db,
  row: typeof pushSubscriptions.$inferInsert,
): Promise<PushSubscriptionRow> {
  const existing = await db
    .select()
    .from(pushSubscriptions)
    .where(
      and(eq(pushSubscriptions.userId, row.userId), eq(pushSubscriptions.endpoint, row.endpoint)),
    )
    .limit(1);
  if (existing[0]) return existing[0];
  await db.insert(pushSubscriptions).values(row);
  return row as PushSubscriptionRow;
}

export const listPushSubscriptions = (db: Db, userId: string) =>
  db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).limit(20);
