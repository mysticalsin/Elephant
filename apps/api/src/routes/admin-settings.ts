import {
  assertCan,
  PutRoomSettingsBody,
  PutSettingsBody,
  resolveAnalyticsConsentMode,
  resolveRetentionMonths,
  resolveRightsGate,
  ROOM_SETTING_KEYS,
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
    const retentionMonths = resolveRetentionMonths(stored);
    const [rightsGate, analyticsConsent] = await Promise.all([
      settingsRepo.get(db, ROOM_SETTING_KEYS.rightsGate),
      settingsRepo.get(db, ROOM_SETTING_KEYS.viewerAnalyticsConsent),
    ]);
    return {
      retentionMonths,
      rightsGate: resolveRightsGate(rightsGate),
      viewerAnalyticsConsent: resolveAnalyticsConsentMode(analyticsConsent),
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

  /** The screening room policy: the rights gate for new links and whether watch analytics need opt-in. */
  app.put('/api/admin/settings/rooms', async (c) => {
    assertCan(currentUser(c).role, 'settings.write');
    const body = await parseJson(c, PutRoomSettingsBody);
    const before = await view();
    const storedGate = await settingsRepo.get(db, ROOM_SETTING_KEYS.rightsGate);
    // A stored gate that only resolves to its value (other case, or unknown and failing closed) is rewritten as saved.
    const gateCanonical = storedGate === undefined || storedGate === before.rightsGate;
    const at = clock.now();
    for (const key of ['rightsGate', 'viewerAnalyticsConsent'] as const) {
      if (before[key] === body[key] && (key !== 'rightsGate' || gateCanonical)) continue;
      await settingsRepo.put(
        db,
        ROOM_SETTING_KEYS[key],
        body[key],
        auditFor(deps, c, {
          action: 'settings.rooms_update',
          targetType: 'settings',
          targetId: ROOM_SETTING_KEYS[key],
          metadata: {
            from: before[key],
            to: body[key],
            // `from` is the resolved gate, so a hand-edited value would vanish; keep what was stored.
            ...(key === 'rightsGate' && !gateCanonical ? { stored: storedGate } : {}),
          },
          at,
        }),
      );
    }
    return c.json(await view());
  });

  return app;
}
