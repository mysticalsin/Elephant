import { AppError, assumptionInRange, assembleRoom, loadBriefStatus, newId, rightsVerdict, transitionBrief, type RoomAssumption } from '@vision/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  assumptionEntries,
  buyerContentClock,
  championBriefs,
  problemTemplates,
  proofBindings,
  shareItems,
  videos,
  viewers,
} from '../schema.js';
import { factsOf, rightsOf } from './rooms.js';

const ERASED = 'erased';

function d1Of(db: Db): D1Database {
  return (db as Db & { $client: D1Database }).$client;
}

export interface SavedAssumption {
  id: string;
  value: number;
  unit: string;
  firstStoredAt: number;
}

function entryKey(shareId: string, viewerId: string, assumptionId: string): string {
  return `${shareId}:${viewerId}:${assumptionId}`;
}

/**
 * In-place upsert. The clock row is created once, with no value or unit, and a later save copies
 * `first_stored_at` from it. The erased-viewer check is inside the batch, so a save cannot recreate
 * a row erasure just removed. An edit does not move the clock.
 */
export async function saveAssumption(
  db: Db,
  input: {
    shareId: string;
    viewerId: string;
    assumptionId: string;
    value: number;
    unit: string;
    min: number;
    max: number;
    at: number;
  },
): Promise<SavedAssumption> {
  if (!assumptionInRange(input.value, input.min, input.max)) {
    throw new AppError('validation', 'assumption out of range');
  }
  const kind = 'entry';
  const key = entryKey(input.shareId, input.viewerId, input.assumptionId);
  const openKind = 'open';
  const openKey = `${input.shareId}:${input.viewerId}`;
  const id = newId(input.at);
  const d1 = d1Of(db);
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO buyer_content_clock (kind, key, first_stored_at)
         SELECT ?1, ?2, ?3 FROM viewers
         WHERE id = ?4 AND email <> ?5 AND email NOT LIKE ?6
         ON CONFLICT (kind, key) DO NOTHING`,
      )
      .bind(kind, key, input.at, input.viewerId, ERASED, `${ERASED}:%`),
    d1
      .prepare(
        `INSERT INTO assumption_entries (id, share_id, viewer_id, assumption_id, value, unit, first_stored_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, c.first_stored_at
         FROM buyer_content_clock c
         JOIN viewers v ON v.id = ?3
         WHERE c.kind = ?7 AND c.key = ?8
           AND v.email <> ?9 AND v.email NOT LIKE ?10
         ON CONFLICT (share_id, viewer_id, assumption_id) DO UPDATE SET
           value = excluded.value,
           unit = excluded.unit`,
      )
      .bind(
        id,
        input.shareId,
        input.viewerId,
        input.assumptionId,
        input.value,
        input.unit,
        kind,
        key,
        ERASED,
        `${ERASED}:%`,
      ),
    d1
      .prepare(
        `INSERT INTO buyer_content_clock (kind, key, first_stored_at)
         SELECT ?1, ?2, ?3 FROM viewers
         WHERE id = ?4 AND email <> 'erased' AND email NOT LIKE 'erased:%'
         ON CONFLICT (kind, key) DO NOTHING`,
      )
      .bind(openKind, openKey, input.at, input.viewerId),
    d1
      .prepare(
        `INSERT INTO calculator_opens (share_id, viewer_id, first_stored_at)
         SELECT ?1, ?2, c.first_stored_at
         FROM buyer_content_clock c
         JOIN viewers v ON v.id = ?2
         WHERE c.kind = ?3 AND c.key = ?4
           AND v.email <> 'erased' AND v.email NOT LIKE 'erased:%'
         ON CONFLICT (share_id, viewer_id) DO NOTHING`,
      )
      .bind(input.shareId, input.viewerId, openKind, openKey),
  ]);
  const [row] = await db
    .select({
      id: assumptionEntries.id,
      value: assumptionEntries.value,
      unit: assumptionEntries.unit,
      firstStoredAt: assumptionEntries.firstStoredAt,
    })
    .from(assumptionEntries)
    .where(
      and(
        eq(assumptionEntries.shareId, input.shareId),
        eq(assumptionEntries.viewerId, input.viewerId),
        eq(assumptionEntries.assumptionId, input.assumptionId),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('forbidden', 'assumption was not stored');
  return row;
}

/** The range comes from the stored template. The body cannot name another buyer. */
export async function saveRoomAssumption(
  db: Db,
  input: { shareId: string; viewerId: string; assumptionId: string; value: number; unit: string; at: number },
): Promise<SavedAssumption> {
  const [template] = await db
    .select({ assumptions: problemTemplates.assumptions, synthetic: problemTemplates.synthetic, status: problemTemplates.status })
    .from(problemTemplates)
    .where(eq(problemTemplates.shareId, input.shareId))
    .limit(1);
  const items = template && template.synthetic && template.status === 'approved' ? parseAssumptions(template.assumptions) : [];
  const item = items.find((entry) => entry.id === input.assumptionId);
  if (!item || input.unit !== item.unit) throw new AppError('validation', 'assumption out of range');
  return saveAssumption(db, { ...input, min: item.min, max: item.max });
}

export async function markOpen(
  db: Db,
  input: { shareId: string; viewerId: string; at: number },
): Promise<void> {
  const kind = 'open';
  const key = `${input.shareId}:${input.viewerId}`;
  const d1 = d1Of(db);
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO buyer_content_clock (kind, key, first_stored_at)
         SELECT ?1, ?2, ?3 FROM viewers
         WHERE id = ?4 AND email <> 'erased' AND email NOT LIKE 'erased:%'
         ON CONFLICT (kind, key) DO NOTHING`,
      )
      .bind(kind, key, input.at, input.viewerId),
    d1
      .prepare(
        `INSERT INTO calculator_opens (share_id, viewer_id, first_stored_at)
         SELECT ?1, ?2, c.first_stored_at
         FROM buyer_content_clock c
         JOIN viewers v ON v.id = ?2
         WHERE c.kind = ?3 AND c.key = ?4
           AND v.email <> 'erased' AND v.email NOT LIKE 'erased:%'
         ON CONFLICT (share_id, viewer_id) DO NOTHING`,
      )
      .bind(input.shareId, input.viewerId, kind, key),
  ]);
}

export interface TemplateAssumption {
  id: string;
  name: string;
  unit: string;
  min: number;
  max: number;
}

/** Server sets synthetic. A client boolean is not an argument. */
export async function approveTemplate(
  db: Db,
  input: {
    shareId: string;
    name: string;
    statement: string;
    assumptions: readonly TemplateAssumption[];
    by: string;
    at: number;
  },
): Promise<void> {
  const name = input.name.trim();
  const statement = input.statement.trim();
  if (name.length === 0 || statement.length === 0 || input.assumptions.length === 0) {
    throw new AppError('validation', 'template is incomplete');
  }
  for (const item of input.assumptions) {
    if (
      item.id.trim().length === 0 ||
      item.unit.trim().length === 0 ||
      !Number.isFinite(item.min) ||
      !Number.isFinite(item.max) ||
      item.min > item.max
    ) {
      throw new AppError('validation', 'template is incomplete');
    }
  }
  const assumptions = JSON.stringify(
    input.assumptions.map((item) => ({
      id: item.id.trim(),
      name: item.name.trim(),
      unit: item.unit.trim(),
      min: item.min,
      max: item.max,
    })),
  );
  await db
    .insert(problemTemplates)
    .values({
      id: newId(input.at),
      shareId: input.shareId,
      name,
      problemStatement: statement,
      assumptions,
      synthetic: true,
      status: 'approved',
      approvedBy: input.by,
      approvedAt: input.at,
      firstStoredAt: input.at,
    })
    .onConflictDoUpdate({
      target: problemTemplates.shareId,
      set: {
        name,
        problemStatement: statement,
        assumptions,
        synthetic: true,
        status: 'approved',
        approvedBy: input.by,
        approvedAt: input.at,
      },
    });
}

export async function bindProof(
  db: Db,
  input: { shareId: string; videoId: string; by: string; at: number; gate: 'off' | 'enforce' },
): Promise<void> {
  const [template] = await db
    .select()
    .from(problemTemplates)
    .where(eq(problemTemplates.shareId, input.shareId))
    .limit(1);
  const [video] = await db
    .select({ synthetic: videos.synthetic })
    .from(videos)
    .where(eq(videos.id, input.videoId))
    .limit(1);
  const rights = await rightsOf(db, input.videoId);
  const verdict = rights ? factsOf(rights) : null;
  const assembled = assembleRoom(
    template
      ? {
          name: template.name,
          statement: template.problemStatement,
          synthetic: template.synthetic,
          status: template.status,
          assumptions: [],
        }
      : null,
    video
      ? {
          videoId: input.videoId,
          synthetic: video.synthetic,
          caveats: rights?.caveats ?? null,
          verdict: rightsVerdict(verdict, input.gate, input.at),
        }
      : null,
  );
  if (!assembled.available || !template) throw new AppError('validation', 'proof is not cleared synthetic');
  const [existing] = await db
    .select()
    .from(proofBindings)
    .where(eq(proofBindings.templateId, template.id))
    .limit(1);
  if (existing && existing.videoId !== input.videoId) {
    throw new AppError('conflict', 'a proof is already bound');
  }
  if (existing) return;
  await db.insert(proofBindings).values({
    id: newId(input.at),
    templateId: template.id,
    videoId: input.videoId,
    boundBy: input.by,
    boundAt: input.at,
    firstStoredAt: input.at,
  });
}

/**
 * The server writes synthetic true in the same statement that checks exposure.
 * A later read only picks the status code. It never writes the flag.
 */
export async function markVideoSynthetic(
  db: Db,
  input: { shareId: string; videoId: string; actorId: string; mayWriteAny: boolean; at: number },
): Promise<void> {
  const d1 = d1Of(db);
  const [written] = await d1.batch([
    d1
      .prepare(
        `UPDATE videos
         SET synthetic = 1, updated_at = ?1
         WHERE id = ?2
           AND (?3 = 1 OR owner_user_id = ?4)
           AND EXISTS (
             SELECT 1 FROM share_items
             WHERE share_id = ?5 AND video_id = videos.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM share_items si
             JOIN viewers v ON v.share_id = si.share_id
             WHERE si.video_id = videos.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM view_events e WHERE e.video_id = videos.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM share_items si
             WHERE si.video_id = videos.id AND si.share_id <> ?5
           )`,
      )
      .bind(input.at, input.videoId, input.mayWriteAny ? 1 : 0, input.actorId, input.shareId),
  ]);
  if ((written?.meta.changes ?? 0) > 0) return;

  const [video] = await db
    .select({ ownerUserId: videos.ownerUserId })
    .from(videos)
    .innerJoin(
      shareItems,
      and(eq(shareItems.videoId, videos.id), eq(shareItems.shareId, input.shareId)),
    )
    .where(eq(videos.id, input.videoId))
    .limit(1);
  if (!video) throw new AppError('not_found', 'Screening not found');
  throw new AppError('forbidden', 'This story cannot be marked synthetic');
}

export async function roomFor(db: Db, input: { shareId: string; viewerId: string; at: number; gate: 'off' | 'enforce' }) {
  const [template] = await db
    .select()
    .from(problemTemplates)
    .where(eq(problemTemplates.shareId, input.shareId))
    .limit(1);
  const [binding] = template
    ? await db
        .select({ videoId: proofBindings.videoId, synthetic: videos.synthetic })
        .from(proofBindings)
        .innerJoin(videos, eq(videos.id, proofBindings.videoId))
        .where(eq(proofBindings.templateId, template.id))
        .limit(1)
    : [];
  const rights = binding ? await rightsOf(db, binding.videoId) : null;
  const assembled = assembleRoom(
    template
      ? {
          name: template.name,
          statement: template.problemStatement,
          synthetic: template.synthetic,
          status: template.status,
          assumptions: parseAssumptions(template.assumptions),
        }
      : null,
    binding
      ? {
          videoId: binding.videoId,
          synthetic: binding.synthetic,
          caveats: rights?.caveats ?? null,
          verdict: rightsVerdict(rights ? factsOf(rights) : null, input.gate, input.at),
        }
      : null,
  );
  if (!assembled.available) return { available: false as const, evidence: false as const };
  const saved = await db
    .select({
      assumptionId: assumptionEntries.assumptionId,
      value: assumptionEntries.value,
      unit: assumptionEntries.unit,
    })
    .from(assumptionEntries)
    .where(
      and(eq(assumptionEntries.shareId, input.shareId), eq(assumptionEntries.viewerId, input.viewerId)),
    );
  const [brief] = await db
    .select({ status: championBriefs.status, body: championBriefs.body })
    .from(championBriefs)
    .where(and(eq(championBriefs.shareId, input.shareId), eq(championBriefs.viewerId, input.viewerId)))
    .limit(1);
  return {
    available: true as const,
    evidence: true as const,
    statement: assembled.statement,
    caveats: assembled.caveats,
    assumptions: assembled.assumptions.map((item) => ({
      ...item,
      value: saved.find((row) => row.assumptionId === item.id)?.value ?? null,
      savedUnit: saved.find((row) => row.assumptionId === item.id)?.unit ?? null,
    })),
    brief: brief ? { status: loadBriefStatus(brief.status).status, body: brief.body } : null,
  };
}

function parseAssumptions(raw: string): RoomAssumption[] {
  try {
    const parsed = JSON.parse(raw) as RoomAssumption[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** The clock row for a key, if one exists. Used by purge tests to show a content delete leaves it. */
export async function clockOf(db: Db, kind: string, key: string) {
  const [row] = await db
    .select()
    .from(buyerContentClock)
    .where(and(eq(buyerContentClock.kind, kind), eq(buyerContentClock.key, key)))
    .limit(1);
  return row ?? null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Drafts and released briefs for staff who can already read the screening. */
export async function briefsFor(db: Db, shareId: string) {
  const rows = await db
    .select({
      viewerId: championBriefs.viewerId,
      email: viewers.email,
      status: championBriefs.status,
      body: championBriefs.body,
    })
    .from(championBriefs)
    .innerJoin(viewers, eq(viewers.id, championBriefs.viewerId))
    .where(eq(championBriefs.shareId, shareId));
  return rows.map((row) => ({
    viewerId: row.viewerId,
    email: row.email,
    status: loadBriefStatus(row.status).status,
    body: row.body,
  }));
}

/** Counts buyers who saved, and rooms that opened. A purged or erased row is already gone. */
export async function roomMetric(db: Db, shareId: string, now: number) {
  const since30 = now - 30 * DAY_MS;
  const since90 = now - 90 * DAY_MS;
  const [row] = await db.all<{
    opens30: number;
    saves30: number;
    opens90: number;
    saves90: number;
    neverOpened: number;
  }>(sql`
    SELECT
      (SELECT COUNT(*) FROM calculator_opens WHERE share_id = ${shareId} AND first_stored_at >= ${since30}) AS opens30,
      (SELECT COUNT(DISTINCT viewer_id) FROM assumption_entries WHERE share_id = ${shareId} AND first_stored_at >= ${since30}) AS saves30,
      (SELECT COUNT(*) FROM calculator_opens WHERE share_id = ${shareId} AND first_stored_at >= ${since90}) AS opens90,
      (SELECT COUNT(DISTINCT viewer_id) FROM assumption_entries WHERE share_id = ${shareId} AND first_stored_at >= ${since90}) AS saves90,
      (SELECT COUNT(*) FROM viewers v WHERE v.share_id = ${shareId} AND NOT EXISTS (
        SELECT 1 FROM calculator_opens o WHERE o.share_id = v.share_id AND o.viewer_id = v.id
      )) AS neverOpened
  `);
  return {
    asOf: now,
    days30: { opens: Number(row?.opens30 ?? 0), saves: Number(row?.saves30 ?? 0) },
    days90: { opens: Number(row?.opens90 ?? 0), saves: Number(row?.saves90 ?? 0) },
    neverOpened: Number(row?.neverOpened ?? 0),
  };
}

export async function saveBrief(
  db: Db,
  input: { shareId: string; viewerId: string; body: string; at: number },
): Promise<void> {
  const kind = 'brief';
  const key = `${input.shareId}:${input.viewerId}`;
  const id = newId(input.at);
  const d1 = d1Of(db);
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO buyer_content_clock (kind, key, first_stored_at)
         SELECT ?1, ?2, ?3 FROM viewers
         WHERE id = ?4 AND email <> 'erased' AND email NOT LIKE 'erased:%'
         ON CONFLICT (kind, key) DO NOTHING`,
      )
      .bind(kind, key, input.at, input.viewerId),
    d1
      .prepare(
        `INSERT INTO champion_briefs (id, share_id, viewer_id, status, body, first_stored_at)
         SELECT ?1, ?2, ?3, 'draft', ?4, c.first_stored_at
         FROM buyer_content_clock c
         JOIN viewers v ON v.id = ?3
         WHERE c.kind = ?5 AND c.key = ?6
           AND v.email <> 'erased' AND v.email NOT LIKE 'erased:%'
         ON CONFLICT (share_id, viewer_id) DO UPDATE SET body = excluded.body
           WHERE champion_briefs.status = 'draft'`,
      )
      .bind(id, input.shareId, input.viewerId, input.body, kind, key),
  ]);
}

export async function releaseBrief(
  db: Db,
  input: { shareId: string; viewerId: string; by: string; at: number },
): Promise<void> {
  const [row] = await db
    .select({ status: championBriefs.status })
    .from(championBriefs)
    .where(and(eq(championBriefs.shareId, input.shareId), eq(championBriefs.viewerId, input.viewerId)))
    .limit(1);
  const transition = transitionBrief(loadBriefStatus(row?.status), { type: 'release', actor: 'staff' });
  if (!row || !transition.ok) throw new AppError('validation', 'brief was not released');
  await db
    .update(championBriefs)
    .set({ status: 'released', releasedBy: input.by, releasedAt: input.at })
    .where(
      and(
        eq(championBriefs.shareId, input.shareId),
        eq(championBriefs.viewerId, input.viewerId),
        eq(championBriefs.status, 'draft'),
      ),
    );
}
