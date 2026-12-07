import { AcceptQuoteBody, AppError, detectOsFromUserAgent } from '@vision/core';
import { velocityRepo } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';
import { idParam, parseJson } from '../validate.js';

/**
 * Public Wave 6 endpoints:
 * - #41 Public Interactive Modular Quote acceptance (/api/public/quotes/:slug)
 * - #42 Public Signed Release Hub with OS auto-detect (/api/public/releases/:slug)
 * - #43 Public Live Security & Trust Center (/api/public/trust)
 */
export function publicVelocityRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock } = deps;

  app.get('/api/public/quotes/:slug', async (c) => {
    const quote = await velocityRepo.getQuoteBySlug(db, c.req.param('slug'));
    if (!quote) throw new AppError('not_found', 'Pricing quote not found');
    return c.json({ quote });
  });

  app.post('/api/public/quotes/:slug/accept', async (c) => {
    const body = await parseJson(c, AcceptQuoteBody);
    const existing = await velocityRepo.getQuoteBySlug(db, c.req.param('slug'));
    if (!existing) throw new AppError('not_found', 'Pricing quote not found');
    if (existing.approvalStatus === 'pending_approval' || existing.approvalStatus === 'rejected') {
      throw new AppError('conflict', 'Quote requires internal pricing approval before acceptance');
    }
    const updated = await velocityRepo.acceptQuoteBySlug(
      db,
      c.req.param('slug'),
      body.signerEmail.toLowerCase(),
      clock.now(),
    );
    return c.json({ quote: updated });
  });

  app.get('/api/public/releases/:slug', async (c) => {
    const channel = await velocityRepo.getReleaseChannelBySlug(db, c.req.param('slug'));
    if (!channel) throw new AppError('not_found', 'Release channel not found');
    const versions = await velocityRepo.listReleaseVersions(db, channel.id);
    const detectedOs = detectOsFromUserAgent(c.req.header('user-agent') ?? '');
    const recommended = versions.find((v) => v.osTarget === detectedOs) ?? versions[0] ?? null;
    return c.json({ channel, versions, detectedOs, recommended });
  });

  app.post('/api/public/releases/versions/:id/download', async (c) => {
    const id = idParam(c, 'id');
    await velocityRepo.recordReleaseDownload(db, id);
    return c.json({ ok: true });
  });

  app.get('/api/public/trust', async (c) => {
    const [artifacts, subprocessors] = await Promise.all([
      velocityRepo.listTrustArtifacts(db),
      velocityRepo.listTrustSubprocessors(db),
    ]);
    return c.json({
      posture: {
        residency: 'EU (Cloudflare Workers, D1 & R2 EU Jurisdiction)',
        analyticsPolicy: 'Consent-first · Zero third-party ad trackers',
        encryption: 'TLS 1.3 in transit · AES-256 at rest · Sealed share tokens',
      },
      artifacts,
      subprocessors,
    });
  });

  return app;
}
