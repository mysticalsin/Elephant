import type { RetentionStore } from '@vision/core';
import { sql } from 'drizzle-orm';
import type { Db } from './client.js';
import * as settingsRepo from './repos/settings.js';

/**
 * Adapts D1 to core's RetentionStore. Each method is one `DELETE ... WHERE rowid IN (SELECT rowid ... LIMIT n)`,
 * since SQLite has no `DELETE ... LIMIT`. Table and column names are fixed literals; only values are bound.
 */
export function createRetentionStore(db: Db): RetentionStore {
  async function deleteLimited(table: string, where: ReturnType<typeof sql>, limit: number) {
    const result = await db.run(
      sql`DELETE FROM ${sql.raw(table)} WHERE rowid IN (SELECT rowid FROM ${sql.raw(table)} WHERE ${where} LIMIT ${limit})`,
    );
    return result.meta.changes;
  }
  return {
    retentionSetting: () => settingsRepo.get(db, 'retentionMonths'),
    deleteOtpChallenges: (before, limit) =>
      deleteLimited('otp_challenges', sql`created_at < ${before}`, limit),
    deleteSessions: (now, idleBefore, limit) =>
      deleteLimited('sessions', sql`expires_at <= ${now} OR last_seen_at <= ${idleBefore}`, limit),
    deleteViewerSessions: (now, limit) =>
      deleteLimited('viewer_sessions', sql`expires_at <= ${now}`, limit),
    deleteRateLimits: (before, limit) =>
      deleteLimited('rate_limits', sql`window_start < ${before}`, limit),
    deleteDevOutbox: (before, limit) =>
      deleteLimited('dev_outbox', sql`created_at < ${before}`, limit),
    deleteViewEvents: (before, limit) =>
      deleteLimited('view_events', sql`created_at < ${before}`, limit),
    deleteAuditLog: (before, limit) =>
      deleteLimited('audit_log', sql`created_at < ${before}`, limit),
    deleteReadNotifications: (before, limit) =>
      deleteLimited('notifications', sql`read_at IS NOT NULL AND read_at < ${before}`, limit),
  };
}
