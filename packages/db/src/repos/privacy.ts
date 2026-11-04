import { eq, inArray, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Db } from '../client.js';
import {
  auditLog,
  devOutbox,
  notifications,
  otpChallenges,
  rateLimits,
  shareRecipients,
  viewEvents,
  viewerSessions,
  viewers,
} from '../schema.js';
import { auditInsert, type AuditEntry } from './audit.js';

/** What the erase writes in place of a person's address (and, for viewers and notifications, their domain). */
export const ERASED = 'erased';

/** The viewer rows of one address. Subqueries (not id lists) keep every statement inside D1's 100-parameter limit. */
const viewerIds = (email: string) => sql`(SELECT id FROM viewers WHERE email = ${email})`;

/**
 * Address matching that does not over-match other people (`ann@x.com` must not hit `joann@x.com` or
 * `ann@x.com.au`): a hit needs no address character on either side. `email` is already normalised (lower case).
 */
const ADDRESS_CHAR = 'a-z0-9._%+@-';
const addressPattern = (email: string) =>
  new RegExp(
    `(?<![${ADDRESS_CHAR}])${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![${ADDRESS_CHAR}])`,
    'gi',
  );
const mentionsEmail = (text: string | null, email: string) =>
  text !== null && addressPattern(email).test(text);

/** SQL prefilter for free text and JSON columns: a superset of the true matches, narrowed in code by `mentionsEmail`. */
const maybeMentions = (column: SQL | AnyColumn, email: string) =>
  sql`instr(lower(${column}), ${email}) > 0`;

/** Rate-limit keys end in the address (`otp:email:<email>`, `otp:viewer:<share>:<email>`) or are the address. */
const rateKeyMatches = (email: string) =>
  sql`(lower(${rateLimits.key}) = ${email} OR substr(lower(${rateLimits.key}), -(length(${email}) + 1)) = ':' || ${email})`;

/** The JSON value with every mention of the address replaced; null when nothing changed. */
function redactJson(value: unknown, email: string): unknown {
  let changed = false;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const next = v.replace(addressPattern(email), ERASED);
      if (next !== v) changed = true;
      return next;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  const result = walk(value);
  return changed ? result : null;
}

const parse = (text: string | null): unknown => {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
};

/** Notifications and audit rows that really mention the address (id, kind/action, raw JSON). */
const notificationHits = async (db: Db, email: string) =>
  (
    await db.all<{ id: string; kind: string; json: string | null }>(
      sql`SELECT id, kind, payload AS json FROM notifications WHERE ${maybeMentions(sql.raw('payload'), email)} ORDER BY created_at, id`,
    )
  ).filter((r) => mentionsEmail(r.json, email));
const auditHits = async (db: Db, email: string) =>
  (
    await db.all<{ id: string; action: string; json: string | null }>(
      sql`SELECT id, action, metadata AS json FROM audit_log WHERE ${maybeMentions(sql.raw('metadata'), email)} ORDER BY created_at, id`,
    )
  ).filter((r) => mentionsEmail(r.json, email));

/** Everything held about one external email address. Never includes OTP code hashes or other people's data. */
export async function exportFor(db: Db, email: string) {
  const [
    viewers,
    viewEvents,
    viewStats,
    shareRecipients,
    otpChallenges,
    rateLimitKeys,
    notifications,
    auditMentions,
  ] = await Promise.all([
    db.all<{
      id: string;
      shareId: string;
      shareTitle: string | null;
      origin: string;
      firstVerifiedAt: number;
      lastSeenAt: number;
    }>(sql`SELECT v.id AS id, v.share_id AS shareId, s.title AS shareTitle, v.origin AS origin,
                    v.first_verified_at AS firstVerifiedAt, v.last_seen_at AS lastSeenAt
             FROM viewers v JOIN shares s ON s.id = v.share_id
             WHERE v.email = ${email} ORDER BY v.first_verified_at, v.id`),
    db.all<{
      id: string;
      shareId: string;
      viewerId: string;
      videoId: string;
      type: string;
      positionMs: number;
      watchedMs: number;
      createdAt: number;
    }>(sql`SELECT id, share_id AS shareId, viewer_id AS viewerId, video_id AS videoId, type,
                    position_ms AS positionMs, watched_ms AS watchedMs, created_at AS createdAt
             FROM view_events WHERE viewer_id IN ${viewerIds(email)} ORDER BY created_at, id`),
    db.all<{
      shareId: string;
      viewerId: string;
      videoId: string;
      opens: number;
      plays: number;
      watchedMs: number;
      maxPositionMs: number;
      completed: number;
      lastAt: number;
    }>(sql`SELECT share_id AS shareId, viewer_id AS viewerId, video_id AS videoId, opens, plays,
                    watched_ms AS watchedMs, max_position_ms AS maxPositionMs, completed, last_at AS lastAt
             FROM view_stats WHERE viewer_id IN ${viewerIds(email)} ORDER BY share_id, video_id`),
    db.all<{ shareId: string; shareTitle: string | null; invitedAt: number }>(
      sql`SELECT r.share_id AS shareId, s.title AS shareTitle, r.invited_at AS invitedAt
            FROM share_recipients r JOIN shares s ON s.id = r.share_id
            WHERE r.email = ${email} ORDER BY r.invited_at, r.share_id`,
    ),
    db.all<{
      id: string;
      purpose: string;
      createdAt: number;
      expiresAt: number;
      consumedAt: number | null;
    }>(sql`SELECT id, purpose, created_at AS createdAt, expires_at AS expiresAt, consumed_at AS consumedAt
             FROM otp_challenges WHERE email = ${email} ORDER BY created_at, id`),
    db.all<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM rate_limits WHERE ${rateKeyMatches(email)}`,
    ),
    notificationHits(db, email),
    auditHits(db, email),
  ]);
  return {
    viewers,
    viewEvents,
    viewStats: viewStats.map((s) => ({ ...s, completed: s.completed === 1 })),
    shareRecipients,
    otpChallenges,
    rateLimitKeys: rateLimitKeys[0]?.n ?? 0,
    notifications: notifications.map(({ id, kind }) => ({ id, kind })),
    auditMentions: auditMentions.map(({ id, action }) => ({ id, action })),
  };
}

/**
 * Erases everything held about `email`, in one atomic batch together with `audit` (which must not contain the
 * address). Returns how many viewer rows it anonymised.
 *
 * Viewer rows stay (same ids) with the address and domain replaced, so `view_stats` and every share total are
 * unchanged. Their `view_events` are deleted: the timeline of who watched what and when is personal data, the
 * totals are not. Notification payloads and audit metadata that quote the address have it replaced in place.
 * Idempotent: a second run finds nothing to change.
 */
export async function erase(db: Db, email: string, audit: AuditEntry): Promise<number> {
  const [row] = await db.all<{ n: number }>(
    sql`SELECT COUNT(*) AS n FROM viewers WHERE email = ${email}`,
  );
  // Rows that quote the address are rewritten value by value (case-insensitively, whole addresses only).
  const noteRewrites = (await notificationHits(db, email)).flatMap(({ id, json }) => {
    const payload = redactJson(parse(json), email) as Record<string, unknown> | null;
    if (!payload) return [];
    if (typeof payload['domain'] === 'string') payload['domain'] = ERASED;
    return [db.update(notifications).set({ payload }).where(eq(notifications.id, id))];
  });
  const auditRewrites = (await auditHits(db, email)).flatMap(({ id, json }) => {
    const metadata = redactJson(parse(json), email) as Record<string, unknown> | null;
    return metadata ? [db.update(auditLog).set({ metadata }).where(eq(auditLog.id, id))] : [];
  });
  // Outbox rows addressed to the person, or quoting the address in subject or body (development only).
  const outbox = await db
    .select()
    .from(devOutbox)
    .where(
      or(
        eq(devOutbox.toEmail, email),
        maybeMentions(
          sql`${devOutbox.subject} || ' ' || ${devOutbox.text} || ' ' || ${devOutbox.html}`,
          email,
        ),
      ),
    );
  const outboxIds = outbox
    .filter(
      (m) =>
        m.toEmail === email || [m.subject, m.text, m.html].some((t) => mentionsEmail(t, email)),
    )
    .map((m) => m.id);
  const outboxDeletes = [];
  for (let i = 0; i < outboxIds.length; i += 90) {
    outboxDeletes.push(
      db.delete(devOutbox).where(inArray(devOutbox.id, outboxIds.slice(i, i + 90))),
    );
  }

  await db.batch([
    // Children first: these select by the viewers' address, which the update below replaces.
    db.delete(viewEvents).where(sql`${viewEvents.viewerId} IN ${viewerIds(email)}`),
    db.delete(viewerSessions).where(sql`${viewerSessions.viewerId} IN ${viewerIds(email)}`),
    // (share, email) is unique, so a second erased person in the same screening gets a suffixed marker.
    db
      .update(viewers)
      .set({
        email: sql`CASE WHEN EXISTS (SELECT 1 FROM viewers o WHERE o.share_id = ${viewers.shareId} AND o.email = ${ERASED})
                        THEN ${ERASED} || ':' || ${viewers.id} ELSE ${ERASED} END`,
        domain: ERASED,
      })
      .where(eq(viewers.email, email)),
    db.delete(shareRecipients).where(eq(shareRecipients.email, email)),
    db.delete(otpChallenges).where(eq(otpChallenges.email, email)),
    db.delete(rateLimits).where(rateKeyMatches(email)),
    ...noteRewrites,
    ...auditRewrites,
    ...outboxDeletes,
    auditInsert(db, audit),
  ]);
  return row?.n ?? 0;
}
