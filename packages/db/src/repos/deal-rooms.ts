import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  dealRoomAgreements,
  dealRoomAnnotations,
  dealRoomConciergeLogs,
  dealRoomDwellEvents,
  dealRoomMilestones,
  dealRoomRoiScenarios,
  dealRooms,
  dealRoomSyncState,
} from '../schema.js';

export type DealRoomRow = typeof dealRooms.$inferSelect;
export type DealRoomMilestoneRow = typeof dealRoomMilestones.$inferSelect;
export type DealRoomAgreementRow = typeof dealRoomAgreements.$inferSelect;
export type DealRoomRoiRow = typeof dealRoomRoiScenarios.$inferSelect;
export type DealRoomAnnotationRow = typeof dealRoomAnnotations.$inferSelect;
export type DealRoomSyncRow = typeof dealRoomSyncState.$inferSelect;
export type DealRoomConciergeLogRow = typeof dealRoomConciergeLogs.$inferSelect;

export async function createRoom(
  db: Db,
  room: typeof dealRooms.$inferInsert,
  milestones: Array<typeof dealRoomMilestones.$inferInsert>,
): Promise<DealRoomRow> {
  await db.insert(dealRooms).values(room);
  if (milestones.length > 0) {
    await db.insert(dealRoomMilestones).values(milestones);
  }
  return room as DealRoomRow;
}

export async function listRooms(
  db: Db,
  ownerId?: string,
): Promise<
  Array<
    DealRoomRow & {
      milestoneCount: number;
      milestonesDone: number;
      agreementCount: number;
      annotationCount: number;
      roiCount: number;
    }
  >
> {
  const rows = await db
    .select()
    .from(dealRooms)
    .where(ownerId ? eq(dealRooms.createdBy, ownerId) : undefined)
    .orderBy(desc(dealRooms.updatedAt))
    .limit(100);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const [mAgg, aAgg, annAgg, roiAgg] = await Promise.all([
    db
      .select({
        roomId: dealRoomMilestones.roomId,
        total: sql<number>`count(*)`,
        done: sql<number>`sum(case when ${dealRoomMilestones.status} = 'done' then 1 else 0 end)`,
      })
      .from(dealRoomMilestones)
      .where(inArray(dealRoomMilestones.roomId, ids))
      .groupBy(dealRoomMilestones.roomId),
    db
      .select({ roomId: dealRoomAgreements.roomId, count: sql<number>`count(*)` })
      .from(dealRoomAgreements)
      .where(inArray(dealRoomAgreements.roomId, ids))
      .groupBy(dealRoomAgreements.roomId),
    db
      .select({ roomId: dealRoomAnnotations.roomId, count: sql<number>`count(*)` })
      .from(dealRoomAnnotations)
      .where(inArray(dealRoomAnnotations.roomId, ids))
      .groupBy(dealRoomAnnotations.roomId),
    db
      .select({ roomId: dealRoomRoiScenarios.roomId, count: sql<number>`count(*)` })
      .from(dealRoomRoiScenarios)
      .where(inArray(dealRoomRoiScenarios.roomId, ids))
      .groupBy(dealRoomRoiScenarios.roomId),
  ]);

  const mMap = new Map(mAgg.map((r) => [r.roomId, { total: Number(r.total) || 0, done: Number(r.done) || 0 }]));
  const aMap = new Map(aAgg.map((r) => [r.roomId, Number(r.count) || 0]));
  const annMap = new Map(annAgg.map((r) => [r.roomId, Number(r.count) || 0]));
  const roiMap = new Map(roiAgg.map((r) => [r.roomId, Number(r.count) || 0]));

  return rows.map((r) => ({
    ...r,
    milestoneCount: mMap.get(r.id)?.total ?? 0,
    milestonesDone: mMap.get(r.id)?.done ?? 0,
    agreementCount: aMap.get(r.id) ?? 0,
    annotationCount: annMap.get(r.id) ?? 0,
    roiCount: roiMap.get(r.id) ?? 0,
  }));
}

export async function findById(db: Db, id: string): Promise<DealRoomRow | null> {
  const rows = await db.select().from(dealRooms).where(eq(dealRooms.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findByTokenHash(db: Db, tokenHash: string): Promise<DealRoomRow | null> {
  const rows = await db.select().from(dealRooms).where(eq(dealRooms.tokenHash, tokenHash)).limit(1);
  return rows[0] ?? null;
}

export async function updateRoom(
  db: Db,
  id: string,
  patch: Partial<
    Pick<
      DealRoomRow,
      | 'title'
      | 'welcomeMessage'
      | 'requireNda'
      | 'ndaTitle'
      | 'ndaBody'
      | 'ndaVersion'
      | 'introVideoKey'
      | 'introVideoMime'
      | 'introCaption'
      | 'revokedAt'
      | 'updatedAt'
    >
  >,
): Promise<void> {
  await db.update(dealRooms).set(patch).where(eq(dealRooms.id, id));
}

export async function deleteRoom(db: Db, id: string): Promise<void> {
  await db.delete(dealRooms).where(eq(dealRooms.id, id));
}

// ---------------------------------------------------------------- Milestones (#12)

export async function listMilestones(db: Db, roomId: string): Promise<DealRoomMilestoneRow[]> {
  return db
    .select()
    .from(dealRoomMilestones)
    .where(eq(dealRoomMilestones.roomId, roomId))
    .orderBy(asc(dealRoomMilestones.position), asc(dealRoomMilestones.createdAt));
}

export async function createMilestone(
  db: Db,
  row: typeof dealRoomMilestones.$inferInsert,
): Promise<DealRoomMilestoneRow> {
  await db.insert(dealRoomMilestones).values(row);
  return row as DealRoomMilestoneRow;
}

export async function updateMilestone(
  db: Db,
  roomId: string,
  milestoneId: string,
  patch: Partial<Pick<DealRoomMilestoneRow, 'title' | 'ownerSide' | 'ownerName' | 'dueDate' | 'status' | 'updatedAt'>>,
): Promise<void> {
  await db
    .update(dealRoomMilestones)
    .set(patch)
    .where(and(eq(dealRoomMilestones.roomId, roomId), eq(dealRoomMilestones.id, milestoneId)));
}

export async function deleteMilestone(db: Db, roomId: string, milestoneId: string): Promise<void> {
  await db
    .delete(dealRoomMilestones)
    .where(and(eq(dealRoomMilestones.roomId, roomId), eq(dealRoomMilestones.id, milestoneId)));
}

// ---------------------------------------------------------------- NDA Agreements (#18)

export async function recordAgreement(
  db: Db,
  row: typeof dealRoomAgreements.$inferInsert,
): Promise<DealRoomAgreementRow> {
  await db
    .insert(dealRoomAgreements)
    .values(row)
    .onConflictDoUpdate({
      target: [dealRoomAgreements.roomId, dealRoomAgreements.signerEmail, dealRoomAgreements.ndaVersion],
      set: { signerName: row.signerName, acceptedAt: row.acceptedAt, ipPrefix: row.ipPrefix },
    });
  return row as DealRoomAgreementRow;
}

export async function findAgreement(
  db: Db,
  roomId: string,
  email: string,
  ndaVersion: string,
): Promise<DealRoomAgreementRow | null> {
  const rows = await db
    .select()
    .from(dealRoomAgreements)
    .where(
      and(
        eq(dealRoomAgreements.roomId, roomId),
        eq(dealRoomAgreements.signerEmail, email.toLowerCase()),
        eq(dealRoomAgreements.ndaVersion, ndaVersion),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listAgreements(db: Db, roomId: string): Promise<DealRoomAgreementRow[]> {
  return db
    .select()
    .from(dealRoomAgreements)
    .where(eq(dealRoomAgreements.roomId, roomId))
    .orderBy(desc(dealRoomAgreements.acceptedAt));
}

// ---------------------------------------------------------------- ROI Scenarios (#16)

export async function listRoiScenarios(db: Db, roomId: string): Promise<DealRoomRoiRow[]> {
  return db
    .select()
    .from(dealRoomRoiScenarios)
    .where(eq(dealRoomRoiScenarios.roomId, roomId))
    .orderBy(desc(dealRoomRoiScenarios.updatedAt));
}

export async function findRoiScenario(
  db: Db,
  roomId: string,
  scenarioId: string,
): Promise<DealRoomRoiRow | null> {
  const rows = await db
    .select()
    .from(dealRoomRoiScenarios)
    .where(and(eq(dealRoomRoiScenarios.roomId, roomId), eq(dealRoomRoiScenarios.id, scenarioId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function createRoiScenario(
  db: Db,
  row: typeof dealRoomRoiScenarios.$inferInsert,
): Promise<DealRoomRoiRow> {
  await db.insert(dealRoomRoiScenarios).values(row);
  return row as DealRoomRoiRow;
}

// ---------------------------------------------------------------- Annotations & Dwell (#17)

export async function listAnnotations(db: Db, roomId: string): Promise<DealRoomAnnotationRow[]> {
  return db
    .select()
    .from(dealRoomAnnotations)
    .where(eq(dealRoomAnnotations.roomId, roomId))
    .orderBy(desc(dealRoomAnnotations.createdAt))
    .limit(200);
}

export async function createAnnotation(
  db: Db,
  row: typeof dealRoomAnnotations.$inferInsert,
): Promise<DealRoomAnnotationRow> {
  await db.insert(dealRoomAnnotations).values(row);
  return row as DealRoomAnnotationRow;
}

export async function recordDwellEvent(
  db: Db,
  row: typeof dealRoomDwellEvents.$inferInsert,
): Promise<void> {
  await db.insert(dealRoomDwellEvents).values(row);
}

export async function summarizeDwell(
  db: Db,
  roomId: string,
): Promise<Array<{ documentId: string; pageNumber: number; totalDwellMs: number; views: number }>> {
  const rows = await db
    .select({
      documentId: dealRoomDwellEvents.documentId,
      pageNumber: dealRoomDwellEvents.pageNumber,
      totalDwellMs: sql<number>`sum(${dealRoomDwellEvents.dwellMs})`,
      views: sql<number>`count(*)`,
    })
    .from(dealRoomDwellEvents)
    .where(eq(dealRoomDwellEvents.roomId, roomId))
    .groupBy(dealRoomDwellEvents.documentId, dealRoomDwellEvents.pageNumber);
  return rows.map((r) => ({
    documentId: r.documentId,
    pageNumber: r.pageNumber,
    totalDwellMs: Number(r.totalDwellMs) || 0,
    views: Number(r.views) || 0,
  }));
}

// ---------------------------------------------------------------- Co-Browse Sync (#15)

export async function upsertSyncState(
  db: Db,
  row: typeof dealRoomSyncState.$inferInsert,
): Promise<DealRoomSyncRow> {
  await db
    .insert(dealRoomSyncState)
    .values(row)
    .onConflictDoUpdate({
      target: dealRoomSyncState.roomId,
      set: {
        hostEmail: row.hostEmail,
        activeTab: row.activeTab,
        activeVideoId: row.activeVideoId,
        videoTimeSec: row.videoTimeSec,
        videoPlaying: row.videoPlaying,
        activeDocId: row.activeDocId,
        activeDocPage: row.activeDocPage,
        activeRoiScenarioId: row.activeRoiScenarioId,
        updatedAt: row.updatedAt,
      },
    });
  return row as DealRoomSyncRow;
}

export async function getSyncState(db: Db, roomId: string): Promise<DealRoomSyncRow | null> {
  const rows = await db
    .select()
    .from(dealRoomSyncState)
    .where(eq(dealRoomSyncState.roomId, roomId))
    .limit(1);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------- Concierge Logs (#13)

export async function recordConciergeLog(
  db: Db,
  row: typeof dealRoomConciergeLogs.$inferInsert,
): Promise<void> {
  await db.insert(dealRoomConciergeLogs).values(row);
}

export async function listConciergeLogs(
  db: Db,
  roomId: string,
): Promise<DealRoomConciergeLogRow[]> {
  return db
    .select()
    .from(dealRoomConciergeLogs)
    .where(eq(dealRoomConciergeLogs.roomId, roomId))
    .orderBy(desc(dealRoomConciergeLogs.createdAt))
    .limit(30);
}
