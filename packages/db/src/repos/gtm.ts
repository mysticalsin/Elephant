import { desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  gtmAbmAccounts,
  gtmAbmBatches,
  gtmBattlecards,
  gtmCampaignEvents,
  gtmCampaigns,
  gtmExperiments,
  gtmExperimentVariants,
  gtmLeadCaptures,
  gtmLeadMagnets,
  gtmWidgets,
  personalizedLandings,
  type BattlecardDifferentiator,
  type BattlecardObjection,
} from '../schema.js';

export type GtmCampaignRow = typeof gtmCampaigns.$inferSelect;
export type GtmCampaignEventRow = typeof gtmCampaignEvents.$inferSelect;
export type GtmAbmBatchRow = typeof gtmAbmBatches.$inferSelect;
export type GtmAbmAccountRow = typeof gtmAbmAccounts.$inferSelect;
export type GtmExperimentRow = typeof gtmExperiments.$inferSelect;
export type GtmExperimentVariantRow = typeof gtmExperimentVariants.$inferSelect;
export type GtmLeadMagnetRow = typeof gtmLeadMagnets.$inferSelect;
export type GtmLeadCaptureRow = typeof gtmLeadCaptures.$inferSelect;
export type GtmWidgetRow = typeof gtmWidgets.$inferSelect;
export type GtmBattlecardRow = typeof gtmBattlecards.$inferSelect;

export interface CampaignFunnelCounts {
  click: number;
  impression: number;
  otp_verified: number;
  watched_50: number;
  download: number;
  conversion: number;
}

const EMPTY_FUNNEL: CampaignFunnelCounts = {
  click: 0,
  impression: 0,
  otp_verified: 0,
  watched_50: 0,
  download: 0,
  conversion: 0,
};

// ---------------------------------------------------------------- Campaigns (#8)

export async function createCampaign(
  db: Db,
  row: typeof gtmCampaigns.$inferInsert,
): Promise<GtmCampaignRow> {
  await db.insert(gtmCampaigns).values(row);
  return row as GtmCampaignRow;
}

export async function listCampaigns(
  db: Db,
): Promise<Array<GtmCampaignRow & { funnel: CampaignFunnelCounts }>> {
  const campaigns = await db
    .select()
    .from(gtmCampaigns)
    .orderBy(desc(gtmCampaigns.updatedAt), desc(gtmCampaigns.id))
    .limit(200);
  if (campaigns.length === 0) return [];

  const ids = campaigns.map((c) => c.id);
  const agg = await db
    .select({
      campaignId: gtmCampaignEvents.campaignId,
      eventType: gtmCampaignEvents.eventType,
      count: sql<number>`count(*)`,
    })
    .from(gtmCampaignEvents)
    .where(inArray(gtmCampaignEvents.campaignId, ids))
    .groupBy(gtmCampaignEvents.campaignId, gtmCampaignEvents.eventType);

  const byCampaign = new Map<string, CampaignFunnelCounts>();
  for (const row of agg) {
    const current = byCampaign.get(row.campaignId) ?? { ...EMPTY_FUNNEL };
    current[row.eventType] = Number(row.count) || 0;
    byCampaign.set(row.campaignId, current);
  }

  return campaigns.map((c) => ({
    ...c,
    funnel: byCampaign.get(c.id) ?? { ...EMPTY_FUNNEL },
  }));
}

export async function findCampaignById(db: Db, id: string): Promise<GtmCampaignRow | null> {
  const rows = await db.select().from(gtmCampaigns).where(eq(gtmCampaigns.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findCampaignByShortCode(
  db: Db,
  shortCode: string,
): Promise<GtmCampaignRow | null> {
  const rows = await db
    .select()
    .from(gtmCampaigns)
    .where(eq(gtmCampaigns.shortCode, shortCode))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateCampaign(
  db: Db,
  id: string,
  patch: Partial<
    Pick<GtmCampaignRow, 'name' | 'description' | 'status' | 'targetUrl' | 'goalConversions' | 'updatedAt'>
  >,
): Promise<void> {
  await db.update(gtmCampaigns).set(patch).where(eq(gtmCampaigns.id, id));
}

export async function deleteCampaign(db: Db, id: string): Promise<void> {
  await db.delete(gtmCampaigns).where(eq(gtmCampaigns.id, id));
}

export async function recordCampaignEvent(
  db: Db,
  row: typeof gtmCampaignEvents.$inferInsert,
): Promise<void> {
  await db.insert(gtmCampaignEvents).values(row);
}

export async function getCampaignFunnel(
  db: Db,
  campaignId: string,
): Promise<{ funnel: CampaignFunnelCounts; recentEvents: GtmCampaignEventRow[] }> {
  const [agg, recentEvents] = await Promise.all([
    db
      .select({
        eventType: gtmCampaignEvents.eventType,
        count: sql<number>`count(*)`,
      })
      .from(gtmCampaignEvents)
      .where(eq(gtmCampaignEvents.campaignId, campaignId))
      .groupBy(gtmCampaignEvents.eventType),
    db
      .select()
      .from(gtmCampaignEvents)
      .where(eq(gtmCampaignEvents.campaignId, campaignId))
      .orderBy(desc(gtmCampaignEvents.createdAt))
      .limit(50),
  ]);

  const funnel: CampaignFunnelCounts = { ...EMPTY_FUNNEL };
  for (const row of agg) {
    funnel[row.eventType] = Number(row.count) || 0;
  }
  return { funnel, recentEvents };
}

// ---------------------------------------------------------------- ABM Factory (#1, #2)

export async function createAbmBatch(
  db: Db,
  batch: typeof gtmAbmBatches.$inferInsert,
  accounts: Array<typeof gtmAbmAccounts.$inferInsert>,
): Promise<GtmAbmBatchRow> {
  await db.insert(gtmAbmBatches).values(batch);
  if (accounts.length > 0) {
    for (let i = 0; i < accounts.length; i += 25) {
      await db.insert(gtmAbmAccounts).values(accounts.slice(i, i + 25));
    }
  }
  return batch as GtmAbmBatchRow;
}

export async function listAbmBatches(db: Db): Promise<
  Array<
    GtmAbmBatchRow & {
      accounts: Array<GtmAbmAccountRow & { landingSlug: string }>;
    }
  >
> {
  const batches = await db
    .select()
    .from(gtmAbmBatches)
    .orderBy(desc(gtmAbmBatches.createdAt))
    .limit(50);
  if (batches.length === 0) return [];

  const batchIds = batches.map((b) => b.id);
  const rows = await db
    .select({
      account: gtmAbmAccounts,
      landingSlug: personalizedLandings.slug,
    })
    .from(gtmAbmAccounts)
    .innerJoin(personalizedLandings, eq(gtmAbmAccounts.landingId, personalizedLandings.id))
    .where(inArray(gtmAbmAccounts.batchId, batchIds))
    .orderBy(desc(gtmAbmAccounts.createdAt));

  const byBatch = new Map<string, Array<GtmAbmAccountRow & { landingSlug: string }>>();
  for (const row of rows) {
    const list = byBatch.get(row.account.batchId) ?? [];
    list.push({ ...row.account, landingSlug: row.landingSlug });
    byBatch.set(row.account.batchId, list);
  }

  return batches.map((b) => ({
    ...b,
    accounts: byBatch.get(b.id) ?? [],
  }));
}

export async function findAbmAccountByDomain(
  db: Db,
  domain: string,
): Promise<(GtmAbmAccountRow & { landingSlug: string }) | null> {
  const rows = await db
    .select({
      account: gtmAbmAccounts,
      landingSlug: personalizedLandings.slug,
    })
    .from(gtmAbmAccounts)
    .innerJoin(personalizedLandings, eq(gtmAbmAccounts.landingId, personalizedLandings.id))
    .where(eq(gtmAbmAccounts.domain, domain))
    .orderBy(desc(gtmAbmAccounts.createdAt))
    .limit(1);
  const first = rows[0];
  return first ? { ...first.account, landingSlug: first.landingSlug } : null;
}

// ---------------------------------------------------------------- Experiments (#7)

export async function createExperiment(
  db: Db,
  exp: typeof gtmExperiments.$inferInsert,
  variants: Array<typeof gtmExperimentVariants.$inferInsert>,
): Promise<GtmExperimentRow & { variants: GtmExperimentVariantRow[] }> {
  await db.insert(gtmExperiments).values(exp);
  if (variants.length > 0) {
    await db.insert(gtmExperimentVariants).values(variants);
  }
  return { ...(exp as GtmExperimentRow), variants: variants as GtmExperimentVariantRow[] };
}

export async function listExperiments(
  db: Db,
): Promise<Array<GtmExperimentRow & { variants: GtmExperimentVariantRow[] }>> {
  const exps = await db
    .select()
    .from(gtmExperiments)
    .orderBy(desc(gtmExperiments.updatedAt))
    .limit(100);
  if (exps.length === 0) return [];

  const variants = await db
    .select()
    .from(gtmExperimentVariants)
    .where(
      inArray(
        gtmExperimentVariants.experimentId,
        exps.map((e) => e.id),
      ),
    );
  const byExp = new Map<string, GtmExperimentVariantRow[]>();
  for (const v of variants) {
    const list = byExp.get(v.experimentId) ?? [];
    list.push(v);
    byExp.set(v.experimentId, list);
  }
  return exps.map((e) => ({ ...e, variants: byExp.get(e.id) ?? [] }));
}

export async function findExperimentBySlug(
  db: Db,
  slug: string,
): Promise<(GtmExperimentRow & { variants: GtmExperimentVariantRow[] }) | null> {
  const rows = await db.select().from(gtmExperiments).where(eq(gtmExperiments.slug, slug)).limit(1);
  const exp = rows[0];
  if (!exp) return null;
  const variants = await db
    .select()
    .from(gtmExperimentVariants)
    .where(eq(gtmExperimentVariants.experimentId, exp.id));
  return { ...exp, variants };
}

export async function findExperimentById(
  db: Db,
  id: string,
): Promise<(GtmExperimentRow & { variants: GtmExperimentVariantRow[] }) | null> {
  const rows = await db.select().from(gtmExperiments).where(eq(gtmExperiments.id, id)).limit(1);
  const exp = rows[0];
  if (!exp) return null;
  const variants = await db
    .select()
    .from(gtmExperimentVariants)
    .where(eq(gtmExperimentVariants.experimentId, exp.id));
  return { ...exp, variants };
}

export async function updateExperiment(
  db: Db,
  id: string,
  patch: Partial<Pick<GtmExperimentRow, 'status' | 'allocationMode' | 'winnerVariantId' | 'updatedAt'>>,
): Promise<void> {
  await db.update(gtmExperiments).set(patch).where(eq(gtmExperiments.id, id));
}

export async function incrementVariantImpression(db: Db, variantId: string): Promise<void> {
  await db
    .update(gtmExperimentVariants)
    .set({ impressions: sql`${gtmExperimentVariants.impressions} + 1` })
    .where(eq(gtmExperimentVariants.id, variantId));
}

export async function incrementVariantConversion(db: Db, variantId: string): Promise<void> {
  await db
    .update(gtmExperimentVariants)
    .set({ conversions: sql`${gtmExperimentVariants.conversions} + 1` })
    .where(eq(gtmExperimentVariants.id, variantId));
}

// ---------------------------------------------------------------- Lead Magnets (#4)

export async function createLeadMagnet(
  db: Db,
  row: typeof gtmLeadMagnets.$inferInsert,
): Promise<GtmLeadMagnetRow> {
  await db.insert(gtmLeadMagnets).values(row);
  return row as GtmLeadMagnetRow;
}

export async function listLeadMagnets(
  db: Db,
): Promise<Array<GtmLeadMagnetRow & { totalLeads: number; verifiedLeads: number }>> {
  const items = await db
    .select()
    .from(gtmLeadMagnets)
    .orderBy(desc(gtmLeadMagnets.updatedAt))
    .limit(100);
  if (items.length === 0) return [];

  const counts = await db
    .select({
      leadMagnetId: gtmLeadCaptures.leadMagnetId,
      total: sql<number>`count(*)`,
      verified: sql<number>`sum(case when ${gtmLeadCaptures.verifiedAt} is not null then 1 else 0 end)`,
    })
    .from(gtmLeadCaptures)
    .where(
      inArray(
        gtmLeadCaptures.leadMagnetId,
        items.map((m) => m.id),
      ),
    )
    .groupBy(gtmLeadCaptures.leadMagnetId);

  const byMagnet = new Map<string, { total: number; verified: number }>();
  for (const row of counts) {
    byMagnet.set(row.leadMagnetId, {
      total: Number(row.total) || 0,
      verified: Number(row.verified) || 0,
    });
  }
  return items.map((m) => ({
    ...m,
    totalLeads: byMagnet.get(m.id)?.total ?? 0,
    verifiedLeads: byMagnet.get(m.id)?.verified ?? 0,
  }));
}

export async function findLeadMagnetBySlug(
  db: Db,
  slug: string,
): Promise<GtmLeadMagnetRow | null> {
  const rows = await db.select().from(gtmLeadMagnets).where(eq(gtmLeadMagnets.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function findLeadMagnetById(db: Db, id: string): Promise<GtmLeadMagnetRow | null> {
  const rows = await db.select().from(gtmLeadMagnets).where(eq(gtmLeadMagnets.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function upsertLeadCaptureChallenge(
  db: Db,
  row: typeof gtmLeadCaptures.$inferInsert,
): Promise<void> {
  await db
    .insert(gtmLeadCaptures)
    .values(row)
    .onConflictDoUpdate({
      target: [gtmLeadCaptures.leadMagnetId, gtmLeadCaptures.email],
      set: {
        codeHash: row.codeHash,
        codeExpiresAt: row.codeExpiresAt,
        utmSource: row.utmSource,
        utmCampaign: row.utmCampaign,
      },
    });
}

export async function findLeadCapture(
  db: Db,
  leadMagnetId: string,
  email: string,
): Promise<GtmLeadCaptureRow | null> {
  const rows = await db
    .select()
    .from(gtmLeadCaptures)
    .where(sql`${gtmLeadCaptures.leadMagnetId} = ${leadMagnetId} AND ${gtmLeadCaptures.email} = ${email}`)
    .limit(1);
  return rows[0] ?? null;
}

export async function markLeadVerified(db: Db, captureId: string, now: number): Promise<void> {
  await db
    .update(gtmLeadCaptures)
    .set({ verifiedAt: now, downloadedAt: now, codeHash: null, codeExpiresAt: null })
    .where(eq(gtmLeadCaptures.id, captureId));
}

export async function listLeadCaptures(db: Db, leadMagnetId: string): Promise<GtmLeadCaptureRow[]> {
  return db
    .select()
    .from(gtmLeadCaptures)
    .where(eq(gtmLeadCaptures.leadMagnetId, leadMagnetId))
    .orderBy(desc(gtmLeadCaptures.createdAt))
    .limit(200);
}

// ---------------------------------------------------------------- Widgets (#9)

export async function createWidget(
  db: Db,
  row: typeof gtmWidgets.$inferInsert,
): Promise<GtmWidgetRow> {
  await db.insert(gtmWidgets).values(row);
  return row as GtmWidgetRow;
}

export async function listWidgets(db: Db): Promise<GtmWidgetRow[]> {
  return db.select().from(gtmWidgets).orderBy(desc(gtmWidgets.updatedAt)).limit(100);
}

export async function findWidgetById(db: Db, id: string): Promise<GtmWidgetRow | null> {
  const rows = await db.select().from(gtmWidgets).where(eq(gtmWidgets.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function incrementWidgetImpression(db: Db, id: string): Promise<void> {
  await db
    .update(gtmWidgets)
    .set({ impressions: sql`${gtmWidgets.impressions} + 1` })
    .where(eq(gtmWidgets.id, id));
}

export async function deleteWidget(db: Db, id: string): Promise<void> {
  await db.delete(gtmWidgets).where(eq(gtmWidgets.id, id));
}

// ---------------------------------------------------------------- Battlecards (#10)

export async function createBattlecard(
  db: Db,
  row: typeof gtmBattlecards.$inferInsert,
): Promise<GtmBattlecardRow> {
  await db.insert(gtmBattlecards).values(row);
  return row as GtmBattlecardRow;
}

export async function listBattlecards(db: Db): Promise<GtmBattlecardRow[]> {
  return db.select().from(gtmBattlecards).orderBy(desc(gtmBattlecards.updatedAt)).limit(100);
}

export async function findBattlecardBySlug(
  db: Db,
  slug: string,
): Promise<GtmBattlecardRow | null> {
  const rows = await db.select().from(gtmBattlecards).where(eq(gtmBattlecards.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function findBattlecardById(db: Db, id: string): Promise<GtmBattlecardRow | null> {
  const rows = await db.select().from(gtmBattlecards).where(eq(gtmBattlecards.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function updateBattlecard(
  db: Db,
  id: string,
  patch: Partial<{
    competitorName: string;
    title: string;
    summary: string;
    visibility: 'internal' | 'public';
    differentiatorsJson: BattlecardDifferentiator[];
    objectionsJson: BattlecardObjection[];
    videoIdsJson: string[];
    factIdsJson: string[];
    updatedAt: number;
  }>,
): Promise<void> {
  await db.update(gtmBattlecards).set(patch).where(eq(gtmBattlecards.id, id));
}

export async function incrementBattlecardViews(db: Db, id: string): Promise<void> {
  await db
    .update(gtmBattlecards)
    .set({ views: sql`${gtmBattlecards.views} + 1` })
    .where(eq(gtmBattlecards.id, id));
}

export async function deleteBattlecard(db: Db, id: string): Promise<void> {
  await db.delete(gtmBattlecards).where(eq(gtmBattlecards.id, id));
}
