import { AppError, assertCan } from '@vision/core';
import { recordAudit, sourceFiles } from '@vision/db';
import { Hono } from 'hono';
import { attachmentDisposition } from '../content-disposition.js';
import type { AppDeps } from '../deps.js';
import { currentUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';

/** Admin-only access to raw/source files. */
export function adminSourceRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/api/admin/sources/:id/download', async (c) => {
    const user = currentUser(c);
    assertCan(user.role, 'source.read');
    const source = await sourceFiles.findById(deps.db, c.req.param('id'));
    if (!source) throw new AppError('not_found', 'Source file not found');
    const object = await deps.storage.get(source.key);
    if (!object) throw new AppError('not_found', 'Source file not found');

    // Audited before any byte is sent: no record, no download.
    await recordAudit(deps.db, {
      actorType: 'user',
      actorId: user.id,
      action: 'source.download',
      targetType: 'source_file',
      targetId: source.id,
      metadata: { videoId: source.videoId, size: object.size, contentType: object.contentType },
      ipPrefix: c.var.ipPrefix,
      at: deps.clock.now(),
    });

    return new Response(object.body, {
      headers: {
        'Content-Type': object.contentType,
        'Content-Length': String(object.size),
        'Content-Disposition': attachmentDisposition(source.name),
        'Cache-Control': 'private, no-store',
      },
    });
  });

  return app;
}
