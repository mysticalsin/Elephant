import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  callIngestJobs,
  knowledgeContradictions,
  localizedAssets,
  pressKits,
  proofClaims,
  proofLinks,
  redactionTracks,
  rfpQuestionnaires,
  rfpRows,
  storyReels,
  videoClips,
} from '../schema.js';

export type VideoClipRow = typeof videoClips.$inferSelect;
export type PressKitRow = typeof pressKits.$inferSelect;
export type ProofClaimRow = typeof proofClaims.$inferSelect;
export type ProofLinkRow = typeof proofLinks.$inferSelect;
export type LocalizedAssetRow = typeof localizedAssets.$inferSelect;
export type RedactionTrackRow = typeof redactionTracks.$inferSelect;
export type RfpQuestionnaireRow = typeof rfpQuestionnaires.$inferSelect;
export type RfpRowRecord = typeof rfpRows.$inferSelect;
export type CallIngestRow = typeof callIngestJobs.$inferSelect;
export type ContradictionRow = typeof knowledgeContradictions.$inferSelect;
export type StoryReelRow = typeof storyReels.$inferSelect;

export const listClips = (db: Db) => db.select().from(videoClips).orderBy(desc(videoClips.createdAt)).limit(100);
export async function createClip(db: Db, row: typeof videoClips.$inferInsert): Promise<VideoClipRow> {
  await db.insert(videoClips).values(row);
  return row as VideoClipRow;
}

export const listPressKits = (db: Db) => db.select().from(pressKits).orderBy(desc(pressKits.createdAt)).limit(50);
export async function createPressKit(db: Db, row: typeof pressKits.$inferInsert): Promise<PressKitRow> {
  await db.insert(pressKits).values(row);
  return row as PressKitRow;
}

export const listProofClaims = (db: Db) => db.select().from(proofClaims).orderBy(desc(proofClaims.createdAt)).limit(200);
export const listProofLinks = (db: Db) => db.select().from(proofLinks).orderBy(desc(proofLinks.createdAt)).limit(300);

export async function createProofClaim(
  db: Db,
  row: typeof proofClaims.$inferInsert,
  links: Array<typeof proofLinks.$inferInsert>,
): Promise<ProofClaimRow> {
  await db.insert(proofClaims).values(row);
  if (links.length > 0) await db.insert(proofLinks).values(links);
  return row as ProofClaimRow;
}

export const listLocalizedAssets = (db: Db) =>
  db.select().from(localizedAssets).orderBy(desc(localizedAssets.createdAt)).limit(100);

export async function upsertLocalizedAsset(
  db: Db,
  row: typeof localizedAssets.$inferInsert,
): Promise<LocalizedAssetRow> {
  const existing = await db
    .select()
    .from(localizedAssets)
    .where(
      and(
        eq(localizedAssets.sourceKind, row.sourceKind),
        eq(localizedAssets.sourceId, row.sourceId),
        eq(localizedAssets.locale, row.locale),
      ),
    )
    .limit(1);
  if (existing[0]) {
    await db
      .update(localizedAssets)
      .set({
        translatedTitle: row.translatedTitle,
        translatedSummary: row.translatedSummary,
        captionsVtt: row.captionsVtt,
        dubbingManifestJson: row.dubbingManifestJson,
      })
      .where(eq(localizedAssets.id, existing[0].id));
    return { ...existing[0], ...row, id: existing[0].id } as LocalizedAssetRow;
  }
  await db.insert(localizedAssets).values(row);
  return row as LocalizedAssetRow;
}

export const listRedactionTracks = (db: Db) =>
  db.select().from(redactionTracks).orderBy(desc(redactionTracks.createdAt)).limit(100);

export async function createRedactionTrack(
  db: Db,
  row: typeof redactionTracks.$inferInsert,
): Promise<RedactionTrackRow> {
  await db.insert(redactionTracks).values(row);
  return row as RedactionTrackRow;
}

export const listRfpQuestionnaires = (db: Db) =>
  db.select().from(rfpQuestionnaires).orderBy(desc(rfpQuestionnaires.createdAt)).limit(50);

export const listRfpRows = (db: Db, questionnaireId: string) =>
  db
    .select()
    .from(rfpRows)
    .where(eq(rfpRows.questionnaireId, questionnaireId))
    .orderBy(asc(rfpRows.rowIndex))
    .limit(250);

export async function createRfpQuestionnaire(
  db: Db,
  q: typeof rfpQuestionnaires.$inferInsert,
  rows: Array<typeof rfpRows.$inferInsert>,
): Promise<RfpQuestionnaireRow> {
  await db.insert(rfpQuestionnaires).values(q);
  if (rows.length > 0) await db.insert(rfpRows).values(rows);
  return q as RfpQuestionnaireRow;
}

export const listCallIngests = (db: Db) =>
  db.select().from(callIngestJobs).orderBy(desc(callIngestJobs.createdAt)).limit(50);

export async function createCallIngest(
  db: Db,
  row: typeof callIngestJobs.$inferInsert,
): Promise<CallIngestRow> {
  await db.insert(callIngestJobs).values(row);
  return row as CallIngestRow;
}

export const listContradictions = (db: Db) =>
  db.select().from(knowledgeContradictions).orderBy(desc(knowledgeContradictions.createdAt)).limit(100);

export async function createContradiction(
  db: Db,
  row: typeof knowledgeContradictions.$inferInsert,
): Promise<ContradictionRow> {
  await db.insert(knowledgeContradictions).values(row);
  return row as ContradictionRow;
}

export async function resolveContradiction(
  db: Db,
  id: string,
  patch: {
    status: 'resolved' | 'dismissed';
    resolvedBy: string;
    resolvedAt: number;
    winningClaimId?: string | undefined;
  },
): Promise<ContradictionRow | null> {
  const existing = await db
    .select()
    .from(knowledgeContradictions)
    .where(eq(knowledgeContradictions.id, id))
    .limit(1);
  if (!existing[0]) return null;

  await db
    .update(knowledgeContradictions)
    .set({
      status: patch.status,
      resolvedBy: patch.resolvedBy,
      resolvedAt: patch.resolvedAt,
    })
    .where(eq(knowledgeContradictions.id, id));

  if (patch.status === 'resolved' && patch.winningClaimId) {
    const losingId =
      existing[0].claimAId === patch.winningClaimId ? existing[0].claimBId : existing[0].claimAId;
    await db
      .update(proofClaims)
      .set({ status: 'superseded', supersededById: patch.winningClaimId })
      .where(eq(proofClaims.id, losingId));
    // Mark all linked Deal Rooms / Landings / Battlecards referencing the superseded claim as needing refresh (#26)
    await db.update(proofLinks).set({ needsRefresh: true }).where(eq(proofLinks.claimId, losingId));
  }

  return {
    ...existing[0],
    status: patch.status,
    resolvedBy: patch.resolvedBy,
    resolvedAt: patch.resolvedAt,
  };
}

export const listStoryReels = (db: Db) =>
  db.select().from(storyReels).orderBy(desc(storyReels.createdAt)).limit(50);

export async function createStoryReel(
  db: Db,
  row: typeof storyReels.$inferInsert,
): Promise<StoryReelRow> {
  await db.insert(storyReels).values(row);
  return row as StoryReelRow;
}
