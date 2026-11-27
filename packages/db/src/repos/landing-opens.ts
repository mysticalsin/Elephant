import { desc } from 'drizzle-orm';
import type { Db } from '../client.js';
import { landingOpens } from '../schema.js';

export type LandingOpenRow = typeof landingOpens.$inferSelect;

/** Inserts one open. There is no update and no delete: the log is append-only. */
export async function insertLandingOpen(
  db: Db,
  input: { id: string; pageId: string; visitorLabel: string; openedAt: number },
): Promise<void> {
  await db.insert(landingOpens).values({
    id: input.id,
    pageId: input.pageId,
    visitorLabel: input.visitorLabel,
    openedAt: input.openedAt,
  });
}

/** Newest 200, returned oldest first so the list reads as a log. */
export async function listLandingOpens(db: Db): Promise<LandingOpenRow[]> {
  const rows = await db
    .select()
    .from(landingOpens)
    .orderBy(desc(landingOpens.openedAt), desc(landingOpens.id))
    .limit(200);
  return rows.sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id));
}
