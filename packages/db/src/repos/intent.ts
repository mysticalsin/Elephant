import { and, desc, eq, sql } from 'drizzle-orm';
import type { StakeholderSignalInput } from '@vision/core';
import type { Db } from '../client.js';
import {
  accessRenewalRequests,
  crmConnections,
  crmSyncRecords,
  dealOutcomes,
  dealRoomAgreements,
  dealRoomAnnotations,
  dealRoomConciergeLogs,
  dealRoomDwellEvents,
  dealRoomMilestones,
  dealRoomRoiScenarios,
  dealRooms,
  documentShares,
  documentViewers,
  gtmAlertRules,
  gtmLeadCaptures,
  gtmSignalEvents,
  shares,
  viewers,
} from '../schema.js';

export type CrmConnectionRow = typeof crmConnections.$inferSelect;
export type CrmSyncRecordRow = typeof crmSyncRecords.$inferSelect;
export type GtmAlertRuleRow = typeof gtmAlertRules.$inferSelect;
export type GtmSignalEventRow = typeof gtmSignalEvents.$inferSelect;
export type DealOutcomeRow = typeof dealOutcomes.$inferSelect;
export type AccessRenewalRow = typeof accessRenewalRequests.$inferSelect;

export async function listCrmConnections(db: Db): Promise<CrmConnectionRow[]> {
  return db.select().from(crmConnections).orderBy(desc(crmConnections.updatedAt)).limit(50);
}

export async function getCrmConnection(db: Db, id: string): Promise<CrmConnectionRow | null> {
  const rows = await db.select().from(crmConnections).where(eq(crmConnections.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createCrmConnection(
  db: Db,
  row: typeof crmConnections.$inferInsert,
): Promise<CrmConnectionRow> {
  await db.insert(crmConnections).values(row);
  return row as CrmConnectionRow;
}

export async function deleteCrmConnection(db: Db, id: string): Promise<void> {
  await db.delete(crmConnections).where(eq(crmConnections.id, id));
}

export async function touchCrmConnectionSync(db: Db, id: string, syncedAt: number): Promise<void> {
  await db
    .update(crmConnections)
    .set({ lastSyncedAt: syncedAt, updatedAt: syncedAt })
    .where(eq(crmConnections.id, id));
}

export async function listCrmSyncRecords(db: Db, connectionId?: string): Promise<CrmSyncRecordRow[]> {
  return db
    .select()
    .from(crmSyncRecords)
    .where(connectionId ? eq(crmSyncRecords.connectionId, connectionId) : undefined)
    .orderBy(desc(crmSyncRecords.lastPushedAt))
    .limit(100);
}

export async function upsertCrmSyncRecord(
  db: Db,
  row: typeof crmSyncRecords.$inferInsert,
): Promise<CrmSyncRecordRow> {
  const existing = await db
    .select()
    .from(crmSyncRecords)
    .where(
      and(
        eq(crmSyncRecords.connectionId, row.connectionId),
        eq(crmSyncRecords.externalDealId, row.externalDealId),
      ),
    )
    .limit(1);

  if (existing[0]) {
    const updated: Partial<typeof crmSyncRecords.$inferInsert> = {
      accountName: row.accountName,
      accountDomain: row.accountDomain,
      stage: row.stage,
      amountUsd: row.amountUsd,
      heatScore: row.heatScore,
      lastPushedAt: row.lastPushedAt,
      ...(row.dealRoomId ? { dealRoomId: row.dealRoomId } : {}),
    };
    await db.update(crmSyncRecords).set(updated).where(eq(crmSyncRecords.id, existing[0].id));
    return { ...existing[0], ...updated } as CrmSyncRecordRow;
  }

  await db.insert(crmSyncRecords).values(row);
  return row as CrmSyncRecordRow;
}

export async function listAlertRules(db: Db): Promise<GtmAlertRuleRow[]> {
  return db.select().from(gtmAlertRules).orderBy(desc(gtmAlertRules.createdAt)).limit(100);
}

export async function createAlertRule(
  db: Db,
  row: typeof gtmAlertRules.$inferInsert,
): Promise<GtmAlertRuleRow> {
  await db.insert(gtmAlertRules).values(row);
  return row as GtmAlertRuleRow;
}

export async function deleteAlertRule(db: Db, id: string): Promise<void> {
  await db.delete(gtmAlertRules).where(eq(gtmAlertRules.id, id));
}

export async function recordSignalEvent(
  db: Db,
  row: typeof gtmSignalEvents.$inferInsert,
): Promise<GtmSignalEventRow> {
  await db.insert(gtmSignalEvents).values(row);
  return row as GtmSignalEventRow;
}

export async function listSignalEvents(db: Db, limit = 50): Promise<GtmSignalEventRow[]> {
  return db.select().from(gtmSignalEvents).orderBy(desc(gtmSignalEvents.dispatchedAt)).limit(limit);
}

export async function listDealOutcomes(db: Db): Promise<DealOutcomeRow[]> {
  return db.select().from(dealOutcomes).orderBy(desc(dealOutcomes.createdAt)).limit(200);
}

export async function createDealOutcome(
  db: Db,
  row: typeof dealOutcomes.$inferInsert,
): Promise<DealOutcomeRow> {
  await db.insert(dealOutcomes).values(row);
  return row as DealOutcomeRow;
}

export async function listAccessRenewals(db: Db): Promise<AccessRenewalRow[]> {
  return db
    .select()
    .from(accessRenewalRequests)
    .orderBy(desc(accessRenewalRequests.createdAt))
    .limit(100);
}

export async function getAccessRenewal(db: Db, id: string): Promise<AccessRenewalRow | null> {
  const rows = await db
    .select()
    .from(accessRenewalRequests)
    .where(eq(accessRenewalRequests.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function createAccessRenewal(
  db: Db,
  row: typeof accessRenewalRequests.$inferInsert,
): Promise<AccessRenewalRow> {
  await db.insert(accessRenewalRequests).values(row);
  return row as AccessRenewalRow;
}

export async function reviewAccessRenewal(
  db: Db,
  id: string,
  patch: { status: 'approved' | 'denied'; extendedDays: number | null; reviewedBy: string; reviewedAt: number },
): Promise<AccessRenewalRow | null> {
  const existing = await getAccessRenewal(db, id);
  if (!existing) return null;
  await db.update(accessRenewalRequests).set(patch).where(eq(accessRenewalRequests.id, id));

  if (patch.status === 'approved' && patch.extendedDays && patch.extendedDays > 0) {
    const newExpiry = patch.reviewedAt + patch.extendedDays * 86_400_000;
    if (existing.targetKind === 'deal_room') {
      await db
        .update(dealRooms)
        .set({ expiresAt: newExpiry, updatedAt: patch.reviewedAt })
        .where(eq(dealRooms.id, existing.targetId));
    } else if (existing.targetKind === 'document') {
      await db
        .update(documentShares)
        .set({ expiresAt: newExpiry })
        .where(eq(documentShares.id, existing.targetId));
    } else if (existing.targetKind === 'screening') {
      await db
        .update(shares)
        .set({ expiresAt: newExpiry })
        .where(eq(shares.id, existing.targetId));
    }
  }

  return { ...existing, ...patch };
}

export interface AggregatedAccountSignals {
  domain: string;
  accountName: string;
  signals: StakeholderSignalInput[];
  ndaSignedCount: number;
  roiScenariosCount: number;
  milestonesDone: number;
  milestonesTotal: number;
  conciergeQuestions: number;
  documentDownloads: number;
}

/**
 * Aggregates verified buying-committee signals across screenings, document shares,
 * deal rooms (NDAs, annotations, ROI, MAP milestones, concierge), and lead magnets (#19, #20).
 */
export async function gatherAccountSignals(db: Db): Promise<AggregatedAccountSignals[]> {
  const [
    screeningViewers,
    docViewers,
    leads,
    rooms,
    agreements,
    annotations,
    roiRows,
    milestones,
    conciergeRows,
  ] = await Promise.all([
    db.select().from(viewers).limit(500),
    db.select().from(documentViewers).limit(500),
    db.select().from(gtmLeadCaptures).limit(500),
    db.select().from(dealRooms).limit(200),
    db.select().from(dealRoomAgreements).limit(500),
    db.select().from(dealRoomAnnotations).limit(500),
    db.select().from(dealRoomRoiScenarios).limit(500),
    db.select().from(dealRoomMilestones).limit(1000),
    db.select().from(dealRoomConciergeLogs).limit(500),
  ]);

  const byDomain = new Map<string, AggregatedAccountSignals>();
  const ensure = (domainRaw: string, fallbackName?: string): AggregatedAccountSignals => {
    const domain = domainRaw.trim().toLowerCase() || 'unknown';
    const existing = byDomain.get(domain);
    if (existing) {
      if (fallbackName && existing.accountName === domain) {
        existing.accountName = fallbackName;
      }
      return existing;
    }
    const created: AggregatedAccountSignals = {
      domain,
      accountName: fallbackName && fallbackName.trim() ? fallbackName.trim() : domain,
      signals: [],
      ndaSignedCount: 0,
      roiScenariosCount: 0,
      milestonesDone: 0,
      milestonesTotal: 0,
      conciergeQuestions: 0,
      documentDownloads: 0,
    };
    byDomain.set(domain, created);
    return created;
  };

  const roomDomain = new Map<string, string>();
  for (const r of rooms) {
    const d = (r.accountDomain || r.accountName.toLowerCase().replace(/[^a-z0-9]/g, '') + '.account').toLowerCase();
    roomDomain.set(r.id, d);
    ensure(d, r.accountName);
  }

  for (const v of screeningViewers) {
    const acc = ensure(v.domain);
    acc.signals.push({
      email: v.email,
      domain: v.domain,
      source: 'screening',
      forwarded: v.origin === 'forward',
      firstSeenAt: v.firstVerifiedAt,
      lastSeenAt: v.lastSeenAt,
      interactions: 1,
    });
  }

  for (const dv of docViewers) {
    const acc = ensure(dv.domain);
    acc.documentDownloads += 1;
    acc.signals.push({
      email: dv.email,
      domain: dv.domain,
      source: 'document',
      firstSeenAt: dv.firstVerifiedAt,
      lastSeenAt: dv.lastSeenAt,
      interactions: 1,
    });
  }

  for (const l of leads) {
    const acc = ensure(l.domain, l.company || undefined);
    if (l.downloadedAt) acc.documentDownloads += 1;
    acc.signals.push({
      email: l.email,
      domain: l.domain,
      source: 'lead_magnet',
      firstSeenAt: l.createdAt,
      lastSeenAt: l.downloadedAt ?? l.verifiedAt ?? l.createdAt,
      interactions: l.downloadedAt ? 2 : 1,
    });
  }

  for (const ag of agreements) {
    const domain = ag.signerEmail.split('@')[1]?.toLowerCase() ?? roomDomain.get(ag.roomId) ?? 'unknown';
    const acc = ensure(domain);
    acc.ndaSignedCount += 1;
    acc.signals.push({
      email: ag.signerEmail,
      domain,
      source: 'deal_room_nda',
      firstSeenAt: ag.acceptedAt,
      lastSeenAt: ag.acceptedAt,
      interactions: 2,
    });
  }

  for (const ann of annotations) {
    if (!ann.authorEmail) continue;
    const domain = ann.authorEmail.split('@')[1]?.toLowerCase() ?? roomDomain.get(ann.roomId) ?? 'unknown';
    const acc = ensure(domain);
    acc.signals.push({
      email: ann.authorEmail,
      domain,
      source: 'annotation',
      firstSeenAt: ann.createdAt,
      lastSeenAt: ann.createdAt,
      interactions: 1,
    });
  }

  for (const roi of roiRows) {
    const domain = roi.authorEmail.split('@')[1]?.toLowerCase() ?? roomDomain.get(roi.roomId);
    if (domain) ensure(domain).roiScenariosCount += 1;
  }

  for (const m of milestones) {
    const domain = roomDomain.get(m.roomId);
    if (!domain) continue;
    const acc = ensure(domain);
    acc.milestonesTotal += 1;
    if (m.status === 'done') acc.milestonesDone += 1;
  }

  for (const c of conciergeRows) {
    const domain = c.viewerEmail.split('@')[1]?.toLowerCase() ?? roomDomain.get(c.roomId);
    if (domain) ensure(domain).conciergeQuestions += 1;
  }

  return [...byDomain.values()];
}

export async function gatherHeatmapBuckets(
  db: Db,
  roomId?: string,
): Promise<
  Array<{
    bucketIndex: number;
    label: string;
    views: number;
    replays: number;
    questionsAsked: number;
    avgDwellMs: number;
  }>
> {
  const dwellRows = await db
    .select({
      pageNumber: dealRoomDwellEvents.pageNumber,
      views: sql<number>`count(*)`,
      avgDwellMs: sql<number>`avg(${dealRoomDwellEvents.dwellMs})`,
    })
    .from(dealRoomDwellEvents)
    .where(roomId ? eq(dealRoomDwellEvents.roomId, roomId) : undefined)
    .groupBy(dealRoomDwellEvents.pageNumber);

  const annRows = await db
    .select({
      anchorLabel: dealRoomAnnotations.anchorLabel,
      count: sql<number>`count(*)`,
    })
    .from(dealRoomAnnotations)
    .where(roomId ? eq(dealRoomAnnotations.roomId, roomId) : undefined)
    .groupBy(dealRoomAnnotations.anchorLabel);

  const questionsByPage = new Map<number, number>();
  for (const a of annRows) {
    const match = /(\d+)/.exec(a.anchorLabel);
    const page = match ? Number(match[1]) : 1;
    questionsByPage.set(page, (questionsByPage.get(page) ?? 0) + (Number(a.count) || 0));
  }

  return dwellRows.map((d) => ({
    bucketIndex: d.pageNumber,
    label: `Page / Chapter ${d.pageNumber}`,
    views: Number(d.views) || 0,
    replays: Math.max(0, (Number(d.views) || 0) - 1),
    questionsAsked: questionsByPage.get(d.pageNumber) ?? 0,
    avgDwellMs: Math.round(Number(d.avgDwellMs) || 0),
  }));
}
