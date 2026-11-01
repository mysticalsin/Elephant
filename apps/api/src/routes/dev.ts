import { devOutbox } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';

const OUTBOX_LIMIT = 50;

/**
 * Development and e2e only (createApp does not register these routes in production).
 * The dev outbox is where MAILER=dev-outbox "sends" sign-in codes, so tests and developers can read them.
 */
export function devRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/api/dev/outbox', async (c) => {
    const messages = await devOutbox.listLatest(deps.db, OUTBOX_LIMIT);
    return c.json(
      messages.map((m) => ({
        to: m.toEmail,
        subject: m.subject,
        text: m.text,
        createdAt: m.createdAt,
      })),
    );
  });

  return app;
}
