import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Db } from '../client.js';
import { otpChallenges } from '../schema.js';

export interface NewAdminLink {
  id: string;
  /** Normalized email of the admin the link signs in. */
  email: string;
  /** SHA-256 hex of the link token (see core `hashAdminLinkToken`). */
  codeHash: string;
  createdAt: number;
  expiresAt: number;
}

/** Admin sign-in links are `otp_challenges` rows with purpose 'admin_link'. */
export async function create(db: Db, input: NewAdminLink): Promise<void> {
  await db.insert(otpChallenges).values({ ...input, purpose: 'admin_link', shareId: null });
}

/**
 * Single-use redemption: one UPDATE ... RETURNING marks an unexpired, unused link consumed and
 * yields its admin email; any concurrent or later redemption gets null.
 */
export async function consume(db: Db, codeHash: string, now: number): Promise<string | null> {
  const [row] = await db
    .update(otpChallenges)
    .set({ consumedAt: now })
    .where(
      and(
        eq(otpChallenges.purpose, 'admin_link'),
        eq(otpChallenges.codeHash, codeHash),
        isNull(otpChallenges.consumedAt),
        gt(otpChallenges.expiresAt, now),
      ),
    )
    .returning({ email: otpChallenges.email });
  return row?.email ?? null;
}
