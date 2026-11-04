import {
  assertCan,
  DEFAULT_RETENTION_MONTHS,
  MAX_RETENTION_MONTHS,
  MIN_RETENTION_MONTHS,
  PutSettingsBody,
} from '@vision/core';
import { settingsRepo } from '@vision/db';
import { Hono } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

const RETENTION_KEY = 'retentionMonths';

/** Platform settings: retention (editable) and the AI provider (read-only, from configuration). */
export function adminSettingsRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  async function view() {
    const stored = await settingsRepo.get(db, RETENTION_KEY);
    // A stored value outside the allowed range (edited by hand) falls back to the default rather than being served.
    const retentionMonths =
      typeof stored === 'number' &&
      Number.isInteger(stored) &&
      stored >= MIN_RETENTION_MONTHS &&
      stored <= MAX_RETENTION_MONTHS
        ? stored
        : DEFAULT_RETENTION_MONTHS;
    return {
      retentionMonths,
      aiProvider: config.aiProvider,
      demoAiBanner: config.aiProvider === 'workers-ai',
    };
  }

  app.get('/api/admin/settings', async (c) => {
    assertCan(currentUser(c).role, 'settings.write');
    return c.json(await view());
  });

  app.put('/api/admin/settings', async (c) => {
    assertCan(currentUser(c).role, 'settings.write');
    const body = await parseJson(c, PutSettingsBody);
    const before = await view();
    await settingsRepo.put(
      db,
      RETENTION_KEY,
      body.retentionMonths,
      auditFor(deps, c, {
        action: 'settings.update',
        targetType: 'settings',
        targetId: RETENTION_KEY,
        metadata: { from: before.retentionMonths, to: body.retentionMonths },
        at: clock.now(),
      }),
    );
    return c.json(await view());
  });

  return app;
}
