import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { settings } from '../schema.js';
import { auditInsert, type AuditEntry } from './audit.js';

export async function get(db: Db, key: string): Promise<unknown> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, key))
    .limit(1);
  return row?.value;
}

/** Upserts the value; the audit row commits with it. */
export async function put(db: Db, key: string, value: unknown, audit: AuditEntry): Promise<void> {
  await db.batch([
    db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } }),
    auditInsert(db, audit),
  ]);
}
