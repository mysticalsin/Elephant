import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  customers,
  searchChunks,
  taxonomyTerms,
  users,
  videoAnalysis,
  videoCustomers,
  videos,
  videoUseCases,
  videoVersions,
} from '../schema.js';
import type { VideoSection } from '../types.js';
import type { Video } from './videos.js';

/** D1 allows 100 bound parameters per statement: lookups by id list go in slices well below that. */
const IN_SLICE = 50;

async function inSlices<T, R>(ids: readonly T[], run: (part: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < ids.length; i += IN_SLICE)
    out.push(...(await run(ids.slice(i, i + IN_SLICE))));
  return out;
}

const present = <T>(values: readonly (T | null | undefined)[]): T[] => [
  ...new Set(values.filter((v): v is T => v !== null && v !== undefined)),
];

// ---------------------------------------------------------------- cards

/** What a library tile shows. Built only from published videos and their published version. */
export interface VideoCard {
  id: string;
  title: string;
  section: VideoSection | null;
  /** Worker URL of the poster, or null when the published version has none. */
  posterUrl: string | null;
  durationMs: number | null;
  serviceLine: { id: string; name: string } | null;
  offer: { id: string; name: string } | null;
  language: string | null;
  customers: { id: string; name: string }[];
  ownerName: string | null;
  publishedAt: number | null;
}

export const posterUrlOf = (videoId: string) => `/api/videos/${videoId}/poster`;

/** Cards for already-fetched published `rows` (caller guarantees the status), in the same order. */
export async function cardsFor(db: Db, rows: readonly Video[]): Promise<VideoCard[]> {
  if (rows.length === 0) return [];

  const [versionRows, termRows, ownerRows, customerRows] = await Promise.all([
    inSlices(present(rows.map((r) => r.publishedVersionId)), (part) =>
      db
        .select({
          id: videoVersions.id,
          durationMs: videoVersions.durationMs,
          posterKey: videoVersions.posterKey,
        })
        .from(videoVersions)
        .where(inArray(videoVersions.id, part)),
    ),
    inSlices(present(rows.flatMap((r) => [r.serviceLineId, r.offerId])), (part) =>
      db
        .select({ id: taxonomyTerms.id, name: taxonomyTerms.name })
        .from(taxonomyTerms)
        .where(inArray(taxonomyTerms.id, part)),
    ),
    inSlices(present(rows.map((r) => r.ownerUserId)), (part) =>
      db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, part)),
    ),
    inSlices(
      rows.map((r) => r.id),
      (part) =>
        db
          .select({ videoId: videoCustomers.videoId, id: customers.id, name: customers.name })
          .from(videoCustomers)
          .innerJoin(customers, eq(customers.id, videoCustomers.customerId))
          .where(inArray(videoCustomers.videoId, part))
          .orderBy(asc(customers.name), asc(customers.id)),
    ),
  ]);

  const versionById = new Map(versionRows.map((v) => [v.id, v]));
  const termById = new Map(termRows.map((t) => [t.id, t]));
  const ownerById = new Map(ownerRows.map((u) => [u.id, u]));
  const term = (id: string | null) => {
    const t = id ? termById.get(id) : undefined;
    return t ? { id: t.id, name: t.name } : null;
  };

  return rows.map((video) => {
    const version = video.publishedVersionId
      ? versionById.get(video.publishedVersionId)
      : undefined;
    const owner = video.ownerUserId ? ownerById.get(video.ownerUserId) : undefined;
    return {
      id: video.id,
      title: video.title,
      section: video.section,
      posterUrl: version?.posterKey ? posterUrlOf(video.id) : null,
      durationMs: version?.durationMs ?? null,
      serviceLine: term(video.serviceLineId),
      offer: term(video.offerId),
      language: video.language,
      customers: customerRows
        .filter((c) => c.videoId === video.id)
        .map((c) => ({ id: c.id, name: c.name })),
      ownerName: owner ? (owner.name ?? owner.email) : null,
      publishedAt: video.publishedAt,
    };
  });
}

/** Customers with at least one published video, A to Z, with how many. */
export async function customersWithCounts(db: Db) {
  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      videoCount: sql<number>`count(*)`,
    })
    .from(customers)
    .innerJoin(videoCustomers, eq(videoCustomers.customerId, customers.id))
    .innerJoin(videos, and(eq(videos.id, videoCustomers.videoId), eq(videos.status, 'published')))
    .groupBy(customers.id)
    .orderBy(sql`${customers.name} COLLATE NOCASE`, asc(customers.id));
  return rows.map((r) => ({ id: r.id, name: r.name, videoCount: Number(r.videoCount) }));
}

/**
 * What the library filters offer: active service lines, offers and use cases, the languages that published
 * videos are in, and the staff who own at least one published video (same display name as on a card).
 */
export async function filterOptions(db: Db) {
  const [terms, languageRows, ownerRows] = await Promise.all([
    db
      .select({ id: taxonomyTerms.id, kind: taxonomyTerms.kind, name: taxonomyTerms.name })
      .from(taxonomyTerms)
      .where(eq(taxonomyTerms.active, true))
      .orderBy(asc(taxonomyTerms.position), asc(taxonomyTerms.name)),
    db
      .selectDistinct({ language: videos.language })
      .from(videos)
      .where(and(eq(videos.status, 'published'), isNotNull(videos.language)))
      .orderBy(asc(videos.language)),
    db
      .selectDistinct({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .innerJoin(videos, and(eq(videos.ownerUserId, users.id), eq(videos.status, 'published'))),
  ]);
  const ofKind = (kind: (typeof terms)[number]['kind']) =>
    terms.filter((t) => t.kind === kind).map((t) => ({ id: t.id, name: t.name }));
  return {
    serviceLines: ofKind('service_line'),
    offers: ofKind('offer'),
    useCases: ofKind('use_case'),
    languages: present(languageRows.map((r) => r.language)),
    owners: ownerRows
      .map((u) => ({ id: u.id, name: u.name ?? u.email }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  };
}

// ---------------------------------------------------------------- one published video

/**
 * The video and its published version, only while the video is `published` and has one: processing,
 * needs_review, archived and deleted videos, and unknown ids, all give null (callers answer 404).
 */
export async function findPublished(db: Db, videoId: string) {
  const [row] = await db
    .select({ video: videos, version: videoVersions })
    .from(videos)
    .innerJoin(
      videoVersions,
      and(eq(videoVersions.id, videos.publishedVersionId), eq(videoVersions.videoId, videos.id)),
    )
    .where(and(eq(videos.id, videoId), eq(videos.status, 'published')))
    .limit(1);
  return row ?? null;
}

/** The published version's analysis (summary, chapters, transcript) and the video's use cases. */
export async function publishedDetail(db: Db, video: Video) {
  const versionId = video.publishedVersionId;
  const [analysis, useCases] = await Promise.all([
    versionId
      ? db
          .select({
            summary: videoAnalysis.summary,
            chapters: videoAnalysis.chapters,
            transcript: videoAnalysis.transcript,
          })
          .from(videoAnalysis)
          .where(eq(videoAnalysis.versionId, versionId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : null,
    db
      .select({ id: taxonomyTerms.id, name: taxonomyTerms.name })
      .from(videoUseCases)
      .innerJoin(taxonomyTerms, eq(taxonomyTerms.id, videoUseCases.termId))
      .where(eq(videoUseCases.videoId, video.id))
      .orderBy(asc(taxonomyTerms.position), asc(taxonomyTerms.name)),
  ]);
  return { analysis, useCases };
}

/** Published videos among `ids` (any order). */
export async function publishedByIds(db: Db, ids: readonly string[]): Promise<Video[]> {
  return inSlices(ids, (part) =>
    db
      .select()
      .from(videos)
      .where(and(inArray(videos.id, part), eq(videos.status, 'published'))),
  );
}

// ---------------------------------------------------------------- search

/** A search chunk that is currently visible: its version is the published version of a published video. */
export interface LiveChunk {
  id: string;
  videoId: string;
  kind: string;
  startMs: number | null;
  text: string;
}

/**
 * Full-text hits for an FTS5 MATCH expression (build it with `ftsMatchQuery`; never pass user text),
 * best bm25 first. Restricted to visible chunks inside the query, so stale versions cannot crowd out the `limit`.
 */
export async function ftsChunkIds(db: Db, match: string, limit: number): Promise<string[]> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT c.id AS id
    FROM search_fts
    JOIN search_chunks c ON c.rowid = search_fts.rowid
    JOIN videos v ON v.id = c.video_id
    WHERE search_fts MATCH ${match}
      AND v.status = 'published'
      AND c.version_id = v.published_version_id
    ORDER BY bm25(search_fts), c.id
    LIMIT ${limit}`);
  return rows.map((r) => r.id);
}

/**
 * The visible chunks among `ids`: drops vectors that outlived their chunk, chunks of unpublished, archived and
 * deleted videos, and of any version other than the published one (e.g. a replacement still in review).
 */
export async function liveChunks(db: Db, ids: readonly string[]): Promise<LiveChunk[]> {
  return inSlices(ids, (part) =>
    db
      .select({
        id: searchChunks.id,
        videoId: searchChunks.videoId,
        kind: searchChunks.kind,
        startMs: searchChunks.startMs,
        text: searchChunks.text,
      })
      .from(searchChunks)
      .innerJoin(videos, eq(videos.id, searchChunks.videoId))
      .where(
        and(
          inArray(searchChunks.id, part),
          eq(videos.status, 'published'),
          eq(searchChunks.versionId, videos.publishedVersionId),
        ),
      ),
  );
}
