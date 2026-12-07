import {
  buildSlackAlertPayload,
  newId,
  RequestAccessRenewalBody,
} from '@vision/core';
import { intentRepo } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

/**
 * Public Wave 3 endpoints:
 * - POST /api/public/access-renewals (#25 Smart Link Expiry Renewal Flow)
 */
export function publicIntentRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  app.post('/api/public/access-renewals', async (c) => {
    const body = await parseJson(c, RequestAccessRenewalBody);
    const now = clock.now();
    const email = body.requesterEmail.toLowerCase();
    const domain = email.split('@')[1] ?? 'unknown';

    const renewal = await intentRepo.createAccessRenewal(db, {
      id: newId(),
      targetKind: body.targetKind,
      targetId: body.targetId,
      requesterEmail: email,
      requesterName: body.requesterName,
      note: body.note,
      status: 'pending',
      extendedDays: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: now,
    });

    // Fire any enabled access_renewal alert rules so reps can approve in 1 click
    const rules = (await intentRepo.listAlertRules(db)).filter(
      (r) => r.enabled && r.triggerKind === 'access_renewal',
    );
    for (const rule of rules) {
      await intentRepo.recordSignalEvent(db, {
        id: newId(),
        ruleId: rule.id,
        accountDomain: domain,
        signalKind: 'access_renewal',
        summary: `${email} requested renewed access to ${body.targetKind} ${body.targetId}`,
        heatScore: 75,
        payloadJson: buildSlackAlertPayload({
          accountName: domain,
          accountDomain: domain,
          signalKind: 'access_renewal',
          summary: `${email} requested fresh access (${body.note || 'expired link'})`,
          heatScore: 75,
          recommendedAction: 'Approve in 1 click inside Intent & RevOps -> Access Renewals.',
          roomUrl: `${config.appOrigin}/bids/intent`,
        }),
        dispatchedAt: now,
      });
    }

    return c.json({ renewal }, 201);
  });

  return app;
}
