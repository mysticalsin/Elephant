import { acceptLandingOpen, AppError, hasSection, landingChoice, newId } from '@vision/core';
import { landingOpensRepo } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';

const HOUR_MS = 60 * 60 * 1000;
/** Opens one network may record per hour. The limiter is the existing one; its other limits are unchanged. */
const OPENS_PER_HOUR = 30;

function present(row: { visitorLabel: string; openedAt: number; pageId: string }) {
  return { name: row.visitorLabel, at: row.openedAt, page: row.pageId };
}

/**
 * Who looked at a landing page.
 * A post is stored only after Accept. Refuse is not a route. A GET does not insert.
 */
export function landingOpenRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post('/api/landing-opens', async (c) => {
    const hit = await deps.rateLimiter.hit(
      `landing:open:${c.var.ipPrefix}`,
      OPENS_PER_HOUR,
      HOUR_MS,
    );
    if (!hit.allowed) {
      throw new AppError('rate_limited', 'Too many requests', { retryAfterMs: hit.retryAfterMs });
    }
    const choice = landingChoice(c.req.header('Cookie') ?? '', null);
    if (choice !== 'accepted') throw new AppError('forbidden', 'Accept tracking first');
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new AppError('validation', 'Request body must be valid JSON');
    }
    const record = body as { pageId?: unknown; label?: unknown; at?: unknown };
    const open = acceptLandingOpen({
      choice,
      pageId: record.pageId,
      label: record.label,
      at: record.at,
    });
    if (!open) throw new AppError('validation', 'A name is required');
    const id = newId(deps.clock.now());
    await landingOpensRepo.insertLandingOpen(deps.db, {
      id,
      pageId: open.pageId,
      visitorLabel: open.label,
      openedAt: open.at,
    });
    c.header('Cache-Control', 'no-store');
    return c.json(
      { open: present({ visitorLabel: open.label, openedAt: open.at, pageId: open.pageId }) },
      201,
    );
  });

  app.get('/api/landing-opens', requireUser, async (c) => {
    if (!hasSection(currentUser(c).sections, 'bid')) throw new AppError('not_found', 'Not found');
    const rows = await landingOpensRepo.listLandingOpens(deps.db);
    c.header('Cache-Control', 'no-store');
    return c.json({ opens: rows.map(present) });
  });

  return app;
}
