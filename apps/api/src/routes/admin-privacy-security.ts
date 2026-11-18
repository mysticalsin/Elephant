import {
  assertCan,
  ConsentListQuery,
  CONSENT_POLICY_VERSION,
  refusalErasesStoredEvents,
  resolveRetentionMonths,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  VIEWER_SESSION_MAX_MS,
} from '@vision/core';
import { rooms, settingsRepo } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import { currentUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { cursorOf, parseCursor, parseQuery } from '../validate.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_KEY = 'retentionMonths';

/** Read side of Privacy and security. It does not delete watch rows and it does not purge buyer data. */
export function adminPrivacySecurityRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/api/admin/privacy-security', async (c) => {
    assertCan(currentUser(c).role, 'settings.write');
    const stored = await settingsRepo.get(deps.db, RETENTION_KEY);
    const months = resolveRetentionMonths(stored);
    const usingDefault = !(
      typeof stored === 'number' &&
      Number.isInteger(stored) &&
      stored === months
    );
    return c.json({
      cookies: {
        banner: false,
        trackingCookies: false,
        trackingWaitsForAllow: true,
        necessary: [
          {
            name: '__Host-vision_session',
            purpose: 'Staff session',
            lifetime: `${SESSION_ABSOLUTE_MS / DAY_MS} days, or ${SESSION_IDLE_MS / (60 * 60 * 1000)} hours idle`,
          },
          {
            name: '__Host-vision_viewer',
            purpose: 'Viewer session',
            lifetime: `Until the screening ends, or ${VIEWER_SESSION_MAX_MS / DAY_MS} days`,
          },
        ],
      },
      consentRule: {
        policyVersion: CONSENT_POLICY_VERSION,
        recordsBeforeChoice: false,
        refusalStopsFutureEvents: true,
        refusalErasesStoredEvents: refusalErasesStoredEvents(),
        adminCanDisable: false,
      },
      videoAccess: {
        editedOn: 'screening',
        emptyLockMeans: 'anyone with the link',
        lockMeans: 'exact domains, plus invited addresses',
      },
      email: { normalises: true, maxCharacters: 254 },
      retention: {
        months,
        usingDefault,
        appliesTo: ['view events', 'audit log'],
        fixed: [
          { data: 'sign-in codes', period: '24 hours' },
          { data: 'read notifications', period: '90 days' },
          {
            data: 'buyer questions',
            period: 'Stated target: 90 days, then a scheduled purge. Not automated yet.',
          },
          {
            data: 'calculator entries',
            period: 'Stated target: 90 days, then deleted fully, once stored. Not automated yet.',
          },
          {
            data: 'champion-brief text',
            period: 'Stated target: 90 days, then deleted fully, once stored. Not automated yet.',
          },
        ],
      },
    });
  });

  app.get('/api/admin/privacy-security/consents', async (c) => {
    assertCan(currentUser(c).role, 'settings.write');
    const query = parseQuery(c, ConsentListQuery);
    const cursor = parseCursor(query.cursor);
    const page = await rooms.listConsentReceipts(
      deps.db,
      cursor === undefined ? { limit: query.limit } : { limit: query.limit, cursor },
    );
    return c.json({ items: page.items, nextCursor: cursorOf(page.nextCursor) });
  });

  return app;
}
