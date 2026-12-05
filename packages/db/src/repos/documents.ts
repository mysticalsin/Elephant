import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  documentShares,
  documentViewerSessions,
  documentViewers,
  documents,
  users,
} from '../schema.js';
import type { UploadPart } from '../types.js';

export type Document = typeof documents.$inferSelect;
export type DocumentShare = typeof documentShares.$inferSelect;

/** How long a completion claim is held before another caller may take it. */
export const DOCUMENT_CLAIM_LEASE_MS = 15 * 60 * 1000;

export interface NewDocument {
  id: string;
  createdBy: string;
  title: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  r2Key: string;
  r2UploadId: string;
  partSize: number;
  accessMode: 'email' | 'public';
  expiresAt: number | null;
  message: string | null;
  createdAt: number;
}

export interface NewDocumentShare {
  id: string;
  documentId: string;
  createdBy: string;
  tokenHash: string;
  tokenEnc: string;
  accessMode: 'email' | 'public';
  expiresAt: number | null;
  message: string | null;
  createdAt: number;
}

export interface PublicDocument {
  shareId: string;
  documentId: string;
  createdBy: string;
  accessMode: 'email' | 'public';
  expiresAt: number | null;
  revokedAt: number | null;
  message: string | null;
  title: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  r2Key: string;
  senderName: string | null;
  senderEmail: string;
}

export interface OwnedDocument {
  id: string;
  title: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  status: 'uploading' | 'ready' | 'aborted';
  createdAt: number;
  shareId: string | null;
  accessMode: 'email' | 'public';
  expiresAt: number | null;
  revokedAt: number | null;
  tokenEnc: string | null;
  message: string | null;
}

function openOrExpiredClaim(at: number) {
  return and(
    eq(documents.status, 'uploading'),
    isNull(documents.completedAt),
    or(isNull(documents.claimedAt), lte(documents.claimedAt, at - DOCUMENT_CLAIM_LEASE_MS)),
  );
}

export async function create(db: Db, input: NewDocument): Promise<void> {
  await db.insert(documents).values({
    ...input,
    parts: [],
    status: 'uploading',
    completedAt: null,
    deletedAt: null,
  });
}

export async function findById(db: Db, id: string): Promise<Document | null> {
  const [row] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
  return row ?? null;
}

export async function recordPart(
  db: Db,
  id: string,
  part: UploadPart,
  now: number,
): Promise<boolean> {
  const rows = await db
    .update(documents)
    .set({
      parts: sql`(
        SELECT json_group_array(json(value)) FROM (
          SELECT value FROM json_each(COALESCE(${documents.parts}, '[]'))
            WHERE json_extract(value, '$.partNumber') <> ${part.partNumber}
          UNION ALL SELECT ${JSON.stringify(part)}
        )
      )`,
    })
    .where(and(eq(documents.id, id), openOrExpiredClaim(now)))
    .returning({ id: documents.id });
  return rows.length > 0;
}

export async function claimCompletion(db: Db, id: string, at: number): Promise<boolean> {
  const rows = await db
    .update(documents)
    .set({ claimedAt: at })
    .where(and(eq(documents.id, id), openOrExpiredClaim(at)))
    .returning({ id: documents.id });
  return rows.length > 0;
}

export async function releaseCompletion(db: Db, id: string, claimedAt: number): Promise<boolean> {
  const rows = await db
    .update(documents)
    .set({ claimedAt: null })
    .where(
      and(
        eq(documents.id, id),
        eq(documents.claimedAt, claimedAt),
        eq(documents.status, 'uploading'),
      ),
    )
    .returning({ id: documents.id });
  return rows.length > 0;
}

export async function markReady(
  db: Db,
  id: string,
  claimedAt: number,
  at: number,
): Promise<boolean> {
  const rows = await db
    .update(documents)
    .set({ status: 'ready', completedAt: at })
    .where(
      and(
        eq(documents.id, id),
        eq(documents.claimedAt, claimedAt),
        eq(documents.status, 'uploading'),
      ),
    )
    .returning({ id: documents.id });
  return rows.length > 0;
}

/** Removes an upload that has not completed and is not held by a live claim. */
export async function deleteIncomplete(db: Db, id: string, now: number): Promise<boolean> {
  const rows = await db
    .update(documents)
    .set({ status: 'aborted', r2UploadId: null, deletedAt: now })
    .where(and(eq(documents.id, id), openOrExpiredClaim(now)))
    .returning({ id: documents.id });
  return rows.length > 0;
}

export async function insertShare(db: Db, input: NewDocumentShare): Promise<void> {
  await db.insert(documentShares).values(input);
}

export async function findShareByDocumentId(
  db: Db,
  documentId: string,
): Promise<DocumentShare | null> {
  const [row] = await db
    .select()
    .from(documentShares)
    .where(eq(documentShares.documentId, documentId))
    .limit(1);
  return row ?? null;
}

export async function findShareById(db: Db, id: string): Promise<DocumentShare | null> {
  const [row] = await db.select().from(documentShares).where(eq(documentShares.id, id)).limit(1);
  return row ?? null;
}

export async function findByTokenHash(db: Db, tokenHash: string): Promise<PublicDocument | null> {
  const [row] = await db
    .select({
      shareId: documentShares.id,
      documentId: documents.id,
      createdBy: documentShares.createdBy,
      accessMode: documentShares.accessMode,
      expiresAt: documentShares.expiresAt,
      revokedAt: documentShares.revokedAt,
      message: documentShares.message,
      title: documents.title,
      filename: documents.filename,
      contentType: documents.contentType,
      sizeBytes: documents.sizeBytes,
      r2Key: documents.r2Key,
      senderName: users.name,
      senderEmail: users.email,
    })
    .from(documentShares)
    .innerJoin(documents, eq(documents.id, documentShares.documentId))
    .innerJoin(users, eq(users.id, documentShares.createdBy))
    .where(and(eq(documentShares.tokenHash, tokenHash), eq(documents.status, 'ready')))
    .limit(1);
  return row ?? null;
}

export async function listOwned(db: Db, userId: string): Promise<OwnedDocument[]> {
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      filename: documents.filename,
      contentType: documents.contentType,
      sizeBytes: documents.sizeBytes,
      status: documents.status,
      createdAt: documents.createdAt,
      shareId: documentShares.id,
      accessMode: sql<string>`coalesce(${documentShares.accessMode}, ${documents.accessMode})`,
      expiresAt: sql<number | null>`coalesce(${documentShares.expiresAt}, ${documents.expiresAt})`,
      revokedAt: documentShares.revokedAt,
      tokenEnc: documentShares.tokenEnc,
      message: documents.message,
    })
    .from(documents)
    .leftJoin(documentShares, eq(documentShares.documentId, documents.id))
    .where(and(eq(documents.createdBy, userId), isNull(documents.deletedAt)))
    .orderBy(desc(documents.createdAt))
    .limit(100);
  return rows.flatMap((row) => {
    if (row.status !== 'uploading' && row.status !== 'ready' && row.status !== 'aborted') return [];
    const accessMode = row.accessMode === 'public' ? 'public' : 'email';
    return [{ ...row, status: row.status, accessMode }];
  });
}

/** Sets the mode on a share that is still open. False when it is missing or already revoked. */
export async function setAccess(
  db: Db,
  shareId: string,
  accessMode: 'email' | 'public',
): Promise<boolean> {
  const rows = await db
    .update(documentShares)
    .set({ accessMode })
    .where(and(eq(documentShares.id, shareId), isNull(documentShares.revokedAt)))
    .returning({ id: documentShares.id });
  return rows.length > 0;
}

export async function revoke(db: Db, shareId: string, at: number): Promise<boolean> {
  const rows = await db
    .update(documentShares)
    .set({ revokedAt: at })
    .where(and(eq(documentShares.id, shareId), isNull(documentShares.revokedAt)))
    .returning({ id: documentShares.id });
  return rows.length > 0;
}

export async function ensureViewer(
  db: Db,
  input: { id: string; shareId: string; email: string; domain: string; at: number },
): Promise<{ id: string }> {
  const [existing] = await db
    .select({ id: documentViewers.id })
    .from(documentViewers)
    .where(and(eq(documentViewers.shareId, input.shareId), eq(documentViewers.email, input.email)))
    .limit(1);
  if (existing) {
    await db
      .update(documentViewers)
      .set({ lastSeenAt: input.at })
      .where(eq(documentViewers.id, existing.id));
    return existing;
  }
  await db.insert(documentViewers).values({
    id: input.id,
    shareId: input.shareId,
    email: input.email,
    domain: input.domain,
    firstVerifiedAt: input.at,
    lastSeenAt: input.at,
  });
  return { id: input.id };
}

export async function createSession(
  db: Db,
  input: {
    idHash: string;
    viewerId: string;
    shareId: string;
    expiresAt: number;
    createdAt: number;
  },
): Promise<void> {
  await db.insert(documentViewerSessions).values(input);
}

export async function findSession(
  db: Db,
  hashes: readonly string[],
  shareId: string,
  now: number,
): Promise<{ viewerId: string; email: string } | null> {
  if (hashes.length === 0) return null;
  const rows = await db
    .select({
      viewerId: documentViewerSessions.viewerId,
      email: documentViewers.email,
      createdAt: documentViewerSessions.createdAt,
    })
    .from(documentViewerSessions)
    .innerJoin(documentViewers, eq(documentViewers.id, documentViewerSessions.viewerId))
    .where(
      and(
        eq(documentViewerSessions.shareId, shareId),
        sql`${documentViewerSessions.idHash} IN (${sql.join(
          hashes.map((hash) => sql`${hash}`),
          sql`, `,
        )})`,
        sql`${documentViewerSessions.expiresAt} > ${now}`,
      ),
    )
    .orderBy(desc(documentViewerSessions.createdAt))
    .limit(1);
  const row = rows[0];
  return row ? { viewerId: row.viewerId, email: row.email } : null;
}

export async function listViewers(
  db: Db,
  shareId: string,
): Promise<{ email: string; firstVerifiedAt: number; lastSeenAt: number }[]> {
  return db
    .select({
      email: documentViewers.email,
      firstVerifiedAt: documentViewers.firstVerifiedAt,
      lastSeenAt: documentViewers.lastSeenAt,
    })
    .from(documentViewers)
    .where(eq(documentViewers.shareId, shareId))
    .orderBy(desc(documentViewers.lastSeenAt))
    .limit(100);
}
