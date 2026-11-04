import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { newId } from '@vision/core';
import type { Db } from '../client.js';
import {
  customers,
  shareItems,
  shareRecipients,
  shares,
  users,
  videoCustomers,
  videos,
  videoVersions,
  viewEvents,
  viewers,
  viewStats,
} from '../schema.js';
import { auditInsert, auditInsertIf, type AuditEntry } from './audit.js';

export type Share = typeof shares.$inferSelect;

export interface NewShare {
  /** SHA-256 of the share token; the token itself is never stored. */
  tokenHash: string;
  /** The token sealed for later retrieval; omitted when there is none. */
  tokenEnc?: string | null;
  createdBy: string;
  title?: string | null;
  message?: string | null;
  /** Epoch ms; null = never expires. */
  expiresAt: number | null;
  watermark?: boolean;
  namedAckAt?: number | null;
  createdAt: number;
}

export async function create(db: Db, input: NewShare): Promise<Share> {
  const row: typeof shares.$inferInsert = {
    id: newId(input.createdAt),
    tokenHash: input.tokenHash,
    createdBy: input.createdBy,
    title: input.title ?? null,
    message: input.message ?? null,
    expiresAt: input.expiresAt,
    namedAckAt: input.namedAckAt ?? null,
    createdAt: input.createdAt,
    ...(input.watermark === undefined ? {} : { watermark: input.watermark }),
  };
  await db.insert(shares).values(row);
  const created = await findById(db, row.id);
  if (!created) throw new Error(`shares: row ${row.id} missing after insert`);
  return created;
}

export async function findById(db: Db, id: string): Promise<Share | null> {
  const [row] = await db.select().from(shares).where(eq(shares.id, id)).limit(1);
  return row ?? null;
}

/** Returns the share regardless of expiry/revocation; the caller decides how to present those states. */
export async function findByTokenHash(db: Db, tokenHash: string): Promise<Share | null> {
  const [row] = await db.select().from(shares).where(eq(shares.tokenHash, tokenHash)).limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------- creating

/** D1 allows 100 bound parameters per statement; a recipient row binds 3. */
const RECIPIENTS_PER_INSERT = 30;

export interface NewScreening extends NewShare {
  title: string;
  /** Distinct, in display order. */
  videoIds: readonly string[];
  /** Distinct, normalised. */
  recipients: readonly string[];
  /** Written in the same atomic batch as the share. */
  audits: readonly AuditEntry[];
}

/** The share, its items, its recipients and its audit rows in one atomic batch. Resolves to the share id. */
export async function createScreening(db: Db, input: NewScreening): Promise<string> {
  const id = newId(input.createdAt);
  const recipientRows = input.recipients.map((email) => ({
    shareId: id,
    email,
    invitedAt: input.createdAt,
  }));
  const recipientInserts = [];
  for (let i = 0; i < recipientRows.length; i += RECIPIENTS_PER_INSERT) {
    recipientInserts.push(
      db.insert(shareRecipients).values(recipientRows.slice(i, i + RECIPIENTS_PER_INSERT)),
    );
  }
  await db.batch([
    db.insert(shares).values({
      id,
      tokenHash: input.tokenHash,
      tokenEnc: input.tokenEnc ?? null,
      createdBy: input.createdBy,
      title: input.title,
      message: input.message ?? null,
      expiresAt: input.expiresAt,
      namedAckAt: input.namedAckAt ?? null,
      createdAt: input.createdAt,
      ...(input.watermark === undefined ? {} : { watermark: input.watermark }),
    }),
    db
      .insert(shareItems)
      .values(input.videoIds.map((videoId, position) => ({ shareId: id, videoId, position }))),
    ...recipientInserts,
    ...input.audits.map((a) => auditInsert(db, { ...a, targetId: id })),
  ]);
  return id;
}

/** Id, title and status of the videos among `ids` that exist (any status). */
export async function videosById(db: Db, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: videos.id, title: videos.title, status: videos.status })
    .from(videos)
    .where(inArray(videos.id, [...ids]));
}

/** Customers named on each of `videoIds` (A to Z), as flat rows. */
export async function namedCustomersOf(db: Db, videoIds: readonly string[]) {
  if (videoIds.length === 0) return [];
  return db
    .select({ videoId: videoCustomers.videoId, name: customers.name })
    .from(videoCustomers)
    .innerJoin(customers, eq(customers.id, videoCustomers.customerId))
    .where(inArray(videoCustomers.videoId, [...videoIds]))
    .orderBy(sql`${customers.name} COLLATE NOCASE`, customers.id);
}

// ---------------------------------------------------------------- reading

const creatorName = sql<string>`COALESCE(${users.name}, ${users.email})`;

/** The columns of a share the staff API shows: everything except the token hash. */
const publicShareColumns = {
  id: shares.id,
  title: shares.title,
  message: shares.message,
  createdBy: shares.createdBy,
  creatorName,
  createdAt: shares.createdAt,
  expiresAt: shares.expiresAt,
  revokedAt: shares.revokedAt,
  flaggedAt: shares.flaggedAt,
  watermark: shares.watermark,
  namedAckAt: shares.namedAckAt,
};

export type ShareStatusFilter = 'active' | 'expired' | 'revoked';

function statusCondition(status: ShareStatusFilter, now: number): SQL | undefined {
  switch (status) {
    case 'revoked':
      return isNotNull(shares.revokedAt);
    case 'expired':
      return and(
        isNull(shares.revokedAt),
        isNotNull(shares.expiresAt),
        sql`${shares.expiresAt} <= ${now}`,
      );
    case 'active':
      return and(
        isNull(shares.revokedAt),
        or(isNull(shares.expiresAt), sql`${shares.expiresAt} > ${now}`),
      );
  }
}

/** One page of shares, newest first, with item, viewer and view counts. `createdBy` limits it to one user's shares. */
export async function list(
  db: Db,
  f: {
    limit: number;
    now: number;
    createdBy?: string;
    status?: ShareStatusFilter | undefined;
    cursor?: { at: number; id: string } | undefined;
  },
) {
  const rows = await db
    .select({
      ...publicShareColumns,
      itemCount: sql<number>`(SELECT count(*) FROM share_items WHERE share_items.share_id = ${shares.id})`,
      viewerCount: sql<number>`(SELECT count(*) FROM viewers WHERE viewers.share_id = ${shares.id})`,
      opens: sql<number>`(SELECT COALESCE(sum(opens), 0) FROM view_stats WHERE view_stats.share_id = ${shares.id})`,
      plays: sql<number>`(SELECT COALESCE(sum(plays), 0) FROM view_stats WHERE view_stats.share_id = ${shares.id})`,
    })
    .from(shares)
    .innerJoin(users, eq(users.id, shares.createdBy))
    .where(
      and(
        f.createdBy ? eq(shares.createdBy, f.createdBy) : undefined,
        f.status ? statusCondition(f.status, f.now) : undefined,
        f.cursor
          ? or(
              lt(shares.createdAt, f.cursor.at),
              and(eq(shares.createdAt, f.cursor.at), lt(shares.id, f.cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(shares.createdAt), desc(shares.id))
    .limit(f.limit + 1);
  const items = rows.slice(0, f.limit).map((r) => ({
    ...r,
    itemCount: Number(r.itemCount),
    viewerCount: Number(r.viewerCount),
    opens: Number(r.opens),
    plays: Number(r.plays),
  }));
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > f.limit && last ? { at: last.createdAt, id: last.id } : null,
  };
}

/** A share as the staff API shows it (never the token hash), with its creator's display name. */
export async function findPublicById(db: Db, id: string) {
  const [row] = await db
    .select(publicShareColumns)
    .from(shares)
    .innerJoin(users, eq(users.id, shares.createdBy))
    .where(eq(shares.id, id))
    .limit(1);
  return row ?? null;
}

/** The sealed token of a share (null when it has none). Callers authorise first and never log the result. */
export async function tokenEncOf(db: Db, id: string): Promise<string | null> {
  const [row] = await db
    .select({ tokenEnc: shares.tokenEnc })
    .from(shares)
    .where(eq(shares.id, id))
    .limit(1);
  return row?.tokenEnc ?? null;
}

/** The share's videos in order, with what the published version says about them (null columns when there is none). */
export async function itemsOf(db: Db, shareId: string) {
  return db
    .select({
      videoId: shareItems.videoId,
      title: videos.title,
      status: videos.status,
      posterKey: videoVersions.posterKey,
      durationMs: videoVersions.durationMs,
    })
    .from(shareItems)
    .innerJoin(videos, eq(videos.id, shareItems.videoId))
    .leftJoin(videoVersions, eq(videoVersions.id, videos.publishedVersionId))
    .where(eq(shareItems.shareId, shareId))
    .orderBy(shareItems.position);
}

/** The `limit` most recently seen viewers of a share (callers ask for one more than they show to detect truncation). */
export async function viewersOf(db: Db, shareId: string, limit: number) {
  return db
    .select({
      id: viewers.id,
      email: viewers.email,
      origin: viewers.origin,
      firstVerifiedAt: viewers.firstVerifiedAt,
      lastSeenAt: viewers.lastSeenAt,
    })
    .from(viewers)
    .where(eq(viewers.shareId, shareId))
    .orderBy(desc(viewers.lastSeenAt), desc(viewers.id))
    .limit(limit);
}

/** View stats of the given viewers only (D1 caps bound parameters, so the id list goes in slices). */
export async function viewStatsFor(db: Db, shareId: string, viewerIds: readonly string[]) {
  const out = [];
  for (let i = 0; i < viewerIds.length; i += 50) {
    out.push(
      ...(await db
        .select({
          viewerId: viewStats.viewerId,
          videoId: viewStats.videoId,
          opens: viewStats.opens,
          plays: viewStats.plays,
          watchedMs: viewStats.watchedMs,
          maxPositionMs: viewStats.maxPositionMs,
          completed: viewStats.completed,
        })
        .from(viewStats)
        .where(
          and(
            eq(viewStats.shareId, shareId),
            inArray(viewStats.viewerId, viewerIds.slice(i, i + 50)),
          ),
        )),
    );
  }
  return out;
}

/** Totals over every viewer of the share, computed in SQL so they stay right beyond any display cap. */
export async function totalsOf(db: Db, shareId: string) {
  const [stats, people] = await Promise.all([
    db
      .select({
        opens: sql<number>`COALESCE(sum(${viewStats.opens}), 0)`,
        plays: sql<number>`COALESCE(sum(${viewStats.plays}), 0)`,
        watchedMs: sql<number>`COALESCE(sum(${viewStats.watchedMs}), 0)`,
      })
      .from(viewStats)
      .where(eq(viewStats.shareId, shareId)),
    db
      .select({
        viewers: sql<number>`count(*)`,
        forwards: sql<number>`COALESCE(sum(${viewers.origin} = 'forward'), 0)`,
      })
      .from(viewers)
      .where(eq(viewers.shareId, shareId)),
  ]);
  return {
    opens: Number(stats[0]?.opens ?? 0),
    plays: Number(stats[0]?.plays ?? 0),
    watchedMs: Number(stats[0]?.watchedMs ?? 0),
    viewers: Number(people[0]?.viewers ?? 0),
    forwards: Number(people[0]?.forwards ?? 0),
  };
}

/** The latest `limit` view events, newest first, with the viewer's email. */
export async function timelineOf(db: Db, shareId: string, limit: number) {
  return db
    .select({
      id: viewEvents.id,
      email: viewers.email,
      type: viewEvents.type,
      videoId: viewEvents.videoId,
      at: viewEvents.createdAt,
    })
    .from(viewEvents)
    .innerJoin(viewers, eq(viewers.id, viewEvents.viewerId))
    .where(eq(viewEvents.shareId, shareId))
    .orderBy(desc(viewEvents.createdAt), desc(viewEvents.id))
    .limit(limit);
}

// ---------------------------------------------------------------- changing

/**
 * Sets the expiry of a share that is not revoked, with its audit row, atomically. False when the share is
 * revoked (or gone): then nothing was written. The audit row goes first and carries the same guard as the UPDATE.
 */
export async function setExpiry(
  db: Db,
  input: { shareId: string; expiresAt: number | null; audit: AuditEntry },
): Promise<boolean> {
  const notRevoked = sql`EXISTS (SELECT 1 FROM shares WHERE id = ${input.shareId} AND revoked_at IS NULL)`;
  const [, updated] = await db.batch([
    auditInsertIf(db, input.audit, notRevoked),
    db
      .update(shares)
      .set({ expiresAt: input.expiresAt })
      .where(and(eq(shares.id, input.shareId), isNull(shares.revokedAt)))
      .returning({ id: shares.id }),
  ]);
  return updated.length > 0;
}

/**
 * Revokes a share with its audit row, atomically. Idempotent: an already revoked share keeps its first
 * `revoked_at` and gets no second audit row. Resolves to whether this call did the revoking.
 */
export async function revoke(
  db: Db,
  input: { shareId: string; at: number; audit: AuditEntry },
): Promise<boolean> {
  const notRevoked = sql`EXISTS (SELECT 1 FROM shares WHERE id = ${input.shareId} AND revoked_at IS NULL)`;
  const [, updated] = await db.batch([
    auditInsertIf(db, input.audit, notRevoked),
    db
      .update(shares)
      .set({ revokedAt: input.at })
      .where(and(eq(shares.id, input.shareId), isNull(shares.revokedAt)))
      .returning({ id: shares.id }),
  ]);
  return updated.length > 0;
}
