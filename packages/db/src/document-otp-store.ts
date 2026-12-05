import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { OtpChallenge, OtpScope, OtpStore } from '@vision/core';
import type { Db } from './client.js';
import { documentOtpChallenges } from './schema.js';

type Row = typeof documentOtpChallenges.$inferSelect;

function toChallenge(row: Row): OtpChallenge {
  if (row.purpose === 'admin_link') {
    throw new Error(`document_otp_challenges: unexpected purpose on ${row.id}`);
  }
  return { ...row, purpose: row.purpose };
}

function inScope(scope: OtpScope) {
  return and(
    eq(documentOtpChallenges.purpose, scope.purpose),
    eq(documentOtpChallenges.email, scope.email),
    scope.shareId === null
      ? isNull(documentOtpChallenges.shareId)
      : eq(documentOtpChallenges.shareId, scope.shareId),
  );
}

/**
 * The same OTP store contract as screening codes, on `document_otp_challenges`.
 * Screening rows stay in `otp_challenges`. A document share id is not a screening id, so it
 * cannot be written there (that column references `shares`).
 */
export function createDocumentOtpStore(db: Db): OtpStore {
  return {
    async create(challenge) {
      await db.insert(documentOtpChallenges).values(challenge);
    },

    async invalidateActive(scope, at) {
      await db
        .update(documentOtpChallenges)
        .set({ consumedAt: at })
        .where(and(inScope(scope), isNull(documentOtpChallenges.consumedAt)));
    },

    async replaceActive(challenge) {
      const scope = {
        purpose: challenge.purpose,
        email: challenge.email,
        shareId: challenge.shareId,
      };
      await db.batch([
        db
          .update(documentOtpChallenges)
          .set({ consumedAt: challenge.createdAt })
          .where(and(inScope(scope), isNull(documentOtpChallenges.consumedAt))),
        db.insert(documentOtpChallenges).values(challenge),
      ]);
    },

    async findLatestActive(scope) {
      const [row] = await db
        .select()
        .from(documentOtpChallenges)
        .where(and(inScope(scope), isNull(documentOtpChallenges.consumedAt)))
        .orderBy(desc(documentOtpChallenges.createdAt), desc(documentOtpChallenges.id))
        .limit(1);
      return row ? toChallenge(row) : null;
    },

    async findActive(scope) {
      const rows = await db
        .select()
        .from(documentOtpChallenges)
        .where(and(inScope(scope), isNull(documentOtpChallenges.consumedAt)))
        .orderBy(desc(documentOtpChallenges.createdAt), desc(documentOtpChallenges.id));
      return rows.map(toChallenge);
    },

    async incrementAttempts(id) {
      const [row] = await db
        .update(documentOtpChallenges)
        .set({ attempts: sql`${documentOtpChallenges.attempts} + 1` })
        .where(eq(documentOtpChallenges.id, id))
        .returning({ attempts: documentOtpChallenges.attempts });
      if (!row) throw new Error(`document_otp_challenges: no such challenge ${id}`);
      return row.attempts;
    },

    async incrementOpenAttempts(scope, now) {
      return db
        .update(documentOtpChallenges)
        .set({ attempts: sql`${documentOtpChallenges.attempts} + 1` })
        .where(
          and(
            inScope(scope),
            isNull(documentOtpChallenges.consumedAt),
            gt(documentOtpChallenges.expiresAt, now),
          ),
        )
        .returning({
          id: documentOtpChallenges.id,
          attempts: documentOtpChallenges.attempts,
          codeHash: documentOtpChallenges.codeHash,
        });
    },

    async consume(id, at) {
      const rows = await db
        .update(documentOtpChallenges)
        .set({ consumedAt: at })
        .where(and(eq(documentOtpChallenges.id, id), isNull(documentOtpChallenges.consumedAt)))
        .returning({ id: documentOtpChallenges.id });
      return rows.length === 1;
    },

    async consumeOpen(scope, matchedIds, at) {
      if (matchedIds.length === 0) return [];
      const share =
        scope.shareId === null ? sql`share_id IS NULL` : sql`share_id = ${scope.shareId}`;
      const ids = sql.join(
        matchedIds.map((id) => sql`${id}`),
        sql`, `,
      );
      const rows = await db.all<{ id: string }>(sql`
        WITH still_open AS MATERIALIZED (
          SELECT id FROM document_otp_challenges
          WHERE id IN (${ids})
            AND consumed_at IS NULL
            AND purpose = ${scope.purpose}
            AND email = ${scope.email}
            AND ${share}
        )
        UPDATE document_otp_challenges
        SET consumed_at = ${at}
        WHERE purpose = ${scope.purpose}
          AND email = ${scope.email}
          AND ${share}
          AND consumed_at IS NULL
          AND EXISTS (SELECT 1 FROM still_open)
        RETURNING id
      `);
      return rows.map((row) => row.id);
    },
  };
}
