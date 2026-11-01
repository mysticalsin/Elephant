import { eq } from 'drizzle-orm';
import { newId } from '@vision/core';
import type { Db } from '../client.js';
import { shares } from '../schema.js';

export type Share = typeof shares.$inferSelect;

export interface NewShare {
  /** SHA-256 of the share token; the token itself is never stored. */
  tokenHash: string;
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
