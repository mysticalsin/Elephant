import { DEFAULT_RETENTION_MONTHS, MAX_RETENTION_MONTHS, MIN_RETENTION_MONTHS } from './audit.js';
import { SESSION_IDLE_MS } from './sessions.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Fixed windows for the short-lived tables (spec §11 and Global Constraints). */
export const OTP_RETENTION_MS = 24 * HOUR_MS;
export const RATE_LIMIT_RETENTION_MS = 24 * HOUR_MS;
export const DEV_OUTBOX_RETENTION_MS = 7 * DAY_MS;
export const READ_NOTIFICATION_RETENTION_MS = 90 * DAY_MS;

/** A calendar month is approximated as 30.44 days (365.25 / 12); exact month arithmetic is not worth a date library. */
export const MONTH_MS = 30.44 * DAY_MS;

/**
 * Rows per statement, and statements per job per run. 11 jobs x 80 statements = 880 (plus one settings read)
 * stays under 900 D1 statements per run; a bigger backlog drains over the following days.
 */
export const RETENTION_BATCH = 500;
export const MAX_BATCHES_PER_TABLE = 80;

/** The stored `retentionMonths` setting when it is a whole number in range, else the default. */
export function resolveRetentionMonths(stored: unknown): number {
  return typeof stored === 'number' &&
    Number.isInteger(stored) &&
    stored >= MIN_RETENTION_MONTHS &&
    stored <= MAX_RETENTION_MONTHS
    ? stored
    : DEFAULT_RETENTION_MONTHS;
}

/** Rows older than this (epoch ms) are past a retention of `months`. */
export function retentionCutoff(now: number, months: number): number {
  return Math.round(now - months * MONTH_MS);
}

/**
 * What the retention job needs from storage. Every method deletes at most `limit` matching rows and returns how
 * many it deleted; a result below `limit` means nothing matching is left.
 */
export interface RetentionStore {
  /** The raw stored `retentionMonths` setting (undefined when never set). */
  retentionSetting(): Promise<unknown>;
  /** Codes created before `before`. */
  deleteOtpChallenges(before: number, limit: number): Promise<number>;
  /** Staff sessions with `expires_at <= now` or last seen at or before `idleBefore`. */
  deleteSessions(now: number, idleBefore: number, limit: number): Promise<number>;
  deleteViewerSessions(now: number, limit: number): Promise<number>;
  /** Rate-limit windows started before `before` (their keys can hold raw email addresses). */
  deleteRateLimits(before: number, limit: number): Promise<number>;
  deleteDevOutbox(before: number, limit: number): Promise<number>;
  /** Detail rows only; `view_stats` totals are kept. */
  deleteViewEvents(before: number, limit: number): Promise<number>;
  deleteAuditLog(before: number, limit: number): Promise<number>;
  /** Notifications whose `read_at` is before `before`; unread ones are kept. */
  deleteReadNotifications(before: number, limit: number): Promise<number>;
  /**
   * Viewers of screenings that ended (expired or revoked, whichever came first) before `endedBefore`: email and
   * domain are replaced by the `erased` marker, the row and its `view_stats` totals stay. Already-erased rows are
   * not touched, so a result below `limit` means none are left.
   */
  anonymiseEndedViewers(endedBefore: number, limit: number): Promise<number>;
  /** Invited addresses of screenings that ended before `endedBefore`. */
  deleteEndedShareRecipients(endedBefore: number, limit: number): Promise<number>;
  /** Viewer sessions of screenings that ended before `endedBefore` (a revoked screening's sessions outlive it). */
  deleteEndedShareViewerSessions(endedBefore: number, limit: number): Promise<number>;
}

export interface RetentionDeps {
  store: RetentionStore;
  /** Receives table names and counts only, never row content. */
  log?: (event: string, data: Record<string, unknown>) => void;
}

export interface RetentionResult {
  otpChallenges: number;
  sessions: number;
  viewerSessions: number;
  rateLimits: number;
  devOutbox: number;
  viewEvents: number;
  auditLog: number;
  readNotifications: number;
  viewersAnonymised: number;
  shareRecipients: number;
  endedShareSessions: number;
}

async function drain(deleteBatch: (limit: number) => Promise<number>): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES_PER_TABLE; i += 1) {
    const n = await deleteBatch(RETENTION_BATCH);
    total += n;
    if (n < RETENTION_BATCH) break;
  }
  return total;
}

/**
 * Purges data past its retention (daily cron). Each table is drained in bounded batches; a failing table is
 * logged by name and skipped so the others still run, and the run then fails so the cron shows the error.
 */
export async function runRetention(deps: RetentionDeps, now: number): Promise<RetentionResult> {
  const { store, log } = deps;
  const months = resolveRetentionMonths(await store.retentionSetting());
  const eventsBefore = retentionCutoff(now, months);

  const jobs: [keyof RetentionResult, (limit: number) => Promise<number>][] = [
    ['otpChallenges', (l) => store.deleteOtpChallenges(now - OTP_RETENTION_MS, l)],
    ['sessions', (l) => store.deleteSessions(now, now - SESSION_IDLE_MS, l)],
    ['viewerSessions', (l) => store.deleteViewerSessions(now, l)],
    ['rateLimits', (l) => store.deleteRateLimits(now - RATE_LIMIT_RETENTION_MS, l)],
    ['devOutbox', (l) => store.deleteDevOutbox(now - DEV_OUTBOX_RETENTION_MS, l)],
    ['viewEvents', (l) => store.deleteViewEvents(eventsBefore, l)],
    ['auditLog', (l) => store.deleteAuditLog(eventsBefore, l)],
    [
      'readNotifications',
      (l) => store.deleteReadNotifications(now - READ_NOTIFICATION_RETENTION_MS, l),
    ],
    // Personal data of external people outlives their events otherwise: the viewer's address and the invite list
    // go with the screening they belonged to, on the same clock as the viewing events.
    ['viewersAnonymised', (l) => store.anonymiseEndedViewers(eventsBefore, l)],
    ['shareRecipients', (l) => store.deleteEndedShareRecipients(eventsBefore, l)],
    ['endedShareSessions', (l) => store.deleteEndedShareViewerSessions(eventsBefore, l)],
  ];

  const result: RetentionResult = {
    otpChallenges: 0,
    sessions: 0,
    viewerSessions: 0,
    rateLimits: 0,
    devOutbox: 0,
    viewEvents: 0,
    auditLog: 0,
    readNotifications: 0,
    viewersAnonymised: 0,
    shareRecipients: 0,
    endedShareSessions: 0,
  };
  const failed: string[] = [];
  for (const [table, deleteBatch] of jobs) {
    try {
      result[table] = await drain(deleteBatch);
    } catch (err) {
      failed.push(table);
      // The class name only: messages from the database can quote row content.
      log?.('retention.failed', { table, error: err instanceof Error ? err.name : typeof err });
    }
  }
  if (failed.length > 0) throw new Error(`retention failed for: ${failed.join(', ')}`);
  log?.('retention.done', { ...result });
  return result;
}
