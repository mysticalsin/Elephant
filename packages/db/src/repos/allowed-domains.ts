import { eq } from 'drizzle-orm';
import type { Db } from '../client.js';
import { allowedDomains } from '../schema.js';

/** Exact match on the lowercase domain: `sub.rain.app` is not covered by `rain.app`. */
export async function isAllowed(db: Db, domain: string): Promise<boolean> {
  const [row] = await db
    .select({ domain: allowedDomains.domain })
    .from(allowedDomains)
    .where(eq(allowedDomains.domain, domain))
    .limit(1);
  return row !== undefined;
}
