import { AppError, NotificationListQuery } from '@vision/core';
import { notifications } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { cursorOf, idParam, parseCursor, parseQuery } from '../validate.js';

/** The signed-in member's own notifications; another user's are indistinguishable from missing ones. */
export function notificationRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock } = deps;

  app.use('/api/notifications', requireUser);
  app.use('/api/notifications/*', requireUser);

  app.get('/api/notifications', async (c) => {
    const q = parseQuery(c, NotificationListQuery);
    const page = await notifications.listFor(db, currentUser(c).id, {
      limit: q.limit,
      unreadOnly: q.unread === '1',
      cursor: parseCursor(q.cursor),
    });
    return c.json({
      items: page.items.map((n) => ({
        id: n.id,
        kind: n.kind,
        payload: n.payload,
        createdAt: n.createdAt,
        readAt: n.readAt,
      })),
      nextCursor: cursorOf(page.nextCursor),
    });
  });

  app.post('/api/notifications/:id/read', async (c) => {
    const row = await notifications.markRead(db, currentUser(c).id, idParam(c, 'id'), clock.now());
    if (!row) throw new AppError('not_found', 'Notification not found');
    return c.json({ id: row.id, readAt: row.readAt });
  });

  return app;
}
