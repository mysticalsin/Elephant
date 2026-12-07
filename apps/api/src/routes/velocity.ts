import {
  AppError,
  ApproveQuoteBody,
  calculateModularQuote,
  CreatePricingQuoteBody,
  CreateReleaseChannelBody,
  CreateReleaseVersionBody,
  CreateSubprocessorBody,
  CreateTrustArtifactBody,
  hasSection,
  newId,
  slugifySegment,
  SubscribePushBody,
} from '@vision/core';
import { dealRoomsRepo, recordAudit, velocityRepo, videos } from '@vision/db';
import { Hono, type Context } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv, StaffUser } from '../types.js';
import { idParam, parseJson } from '../validate.js';

function requireVelocityAccess(c: Context<AppEnv>): StaffUser {
  const user = currentUser(c);
  if (
    !hasSection(user.sections, 'bid') &&
    !hasSection(user.sections, 'shares') &&
    !hasSection(user.sections, 'platform.admin')
  ) {
    throw new AppError('forbidden', 'Sales velocity access requires Bid, Shares, or Admin permissions');
  }
  return user;
}

export function velocityRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock } = deps;

  app.use('/api/velocity/*', requireUser);
  app.use('/api/companion/*', requireUser);

  const logAudit = (
    c: Context<AppEnv>,
    action: Parameters<typeof auditFor>[2]['action'],
    targetType: string,
    targetId: string,
    metadata?: Record<string, unknown>,
    at?: number,
  ) =>
    recordAudit(
      db,
      auditFor(deps, c, {
        action,
        targetType,
        targetId,
        ...(metadata !== undefined ? { metadata } : {}),
        ...(at !== undefined ? { at } : {}),
      }),
    );

  app.get('/api/velocity/overview', async (c) => {
    const user = requireVelocityAccess(c);
    const [quotes, channels, versions, artifacts, subprocessors, pushSubs] = await Promise.all([
      velocityRepo.listQuotes(db),
      velocityRepo.listReleaseChannels(db),
      velocityRepo.listReleaseVersions(db),
      velocityRepo.listTrustArtifacts(db),
      velocityRepo.listTrustSubprocessors(db),
      velocityRepo.listPushSubscriptions(db, user.id),
    ]);
    return c.json({ quotes, channels, versions, artifacts, subprocessors, pushSubscriptions: pushSubs });
  });

  // #41 Interactive Modular Pricing & Proposal Quotes + Approval Routing
  app.post('/api/velocity/quotes', async (c) => {
    const user = requireVelocityAccess(c);
    const body = await parseJson(c, CreatePricingQuoteBody);
    const now = clock.now();
    const id = newId();
    const calc = calculateModularQuote(body.lineItems, body.discountPct);
    const slug = `${slugifySegment(body.accountName, 'quote')}-${id.slice(-6).toLowerCase()}`;

    const quote = await velocityRepo.createQuote(db, {
      id,
      slug,
      roomId: body.roomId ?? null,
      accountName: body.accountName,
      currency: body.currency,
      lineItemsJson: body.lineItems,
      discountPct: body.discountPct,
      subtotalUsd: calc.subtotalUsd,
      totalUsd: calc.totalUsd,
      marginPct: calc.marginPct,
      approvalStatus: calc.requiresApproval ? 'pending_approval' : 'approved',
      requiresApproval: calc.requiresApproval,
      approvedBy: calc.requiresApproval ? null : user.id,
      acceptedByEmail: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });

    await logAudit(c, 'velocity.quote.create', 'pricing_quote', id, { totalUsd: calc.totalUsd, requiresApproval: calc.requiresApproval }, now);
    return c.json({ quote, calculation: calc, quoteUrl: `/quote/${slug}` }, 201);
  });

  app.post('/api/velocity/quotes/:id/approve', async (c) => {
    const user = currentUser(c);
    if (!hasSection(user.sections, 'bid.pricing.approve') && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Quote approval requires bid.pricing.approve or Admin permissions');
    }
    const id = idParam(c, 'id');
    const body = await parseJson(c, ApproveQuoteBody);
    const now = clock.now();
    const updated = await velocityRepo.approveQuote(db, id, {
      approvalStatus: body.decision,
      approvedBy: user.id,
      updatedAt: now,
    });
    if (!updated) throw new AppError('not_found', 'Pricing quote not found');
    await logAudit(c, 'velocity.quote.approve', 'pricing_quote', id, { decision: body.decision }, now);
    return c.json({ quote: updated });
  });

  // #42 Signed Software & Hardware Release Distribution Hub
  app.post('/api/velocity/releases/channels', async (c) => {
    const user = requireVelocityAccess(c);
    const body = await parseJson(c, CreateReleaseChannelBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.productName, 'release')}-${id.slice(-5).toLowerCase()}`;
    const channel = await velocityRepo.createReleaseChannel(db, {
      id,
      slug,
      productName: body.productName,
      description: body.description,
      createdBy: user.id,
      createdAt: now,
    });
    return c.json({ channel, releaseUrl: `/releases/${slug}` }, 201);
  });

  app.post('/api/velocity/releases/versions', async (c) => {
    requireVelocityAccess(c);
    const body = await parseJson(c, CreateReleaseVersionBody);
    const now = clock.now();
    const id = newId();
    const version = await velocityRepo.createReleaseVersion(db, {
      id,
      channelId: body.channelId,
      version: body.version,
      osTarget: body.osTarget,
      filename: body.filename,
      sha256: body.sha256.toLowerCase(),
      signatureStatus: body.signatureStatus,
      sizeBytes: body.sizeBytes,
      changelogMd: body.changelogMd,
      documentId: body.documentId ?? null,
      downloadsCount: 0,
      publishedAt: now,
    });
    await logAudit(c, 'velocity.release.publish', 'release_version', id, { version: body.version, osTarget: body.osTarget }, now);
    return c.json({ version }, 201);
  });

  // #43 Live Security & Trust Center management
  app.post('/api/velocity/trust/artifacts', async (c) => {
    requireVelocityAccess(c);
    const body = await parseJson(c, CreateTrustArtifactBody);
    const now = clock.now();
    const id = newId();
    const artifact = await velocityRepo.createTrustArtifact(db, {
      id,
      category: body.category,
      title: body.title,
      summary: body.summary,
      status: body.status,
      ndaRequired: body.ndaRequired,
      documentId: body.documentId ?? null,
      updatedAt: now,
    });
    await logAudit(c, 'velocity.trust.update', 'trust_artifact', id, { category: body.category }, now);
    return c.json({ artifact }, 201);
  });

  app.post('/api/velocity/trust/subprocessors', async (c) => {
    requireVelocityAccess(c);
    const body = await parseJson(c, CreateSubprocessorBody);
    const subprocessor = await velocityRepo.createTrustSubprocessor(db, {
      id: newId(),
      name: body.name,
      purpose: body.purpose,
      region: body.region,
      complianceUrl: body.complianceUrl,
      updatedAt: clock.now(),
    });
    return c.json({ subprocessor }, 201);
  });

  // #44 Browser Extension Companion API (Gmail, Outlook, LinkedIn, HubSpot)
  app.get('/api/companion/search', async (c) => {
    requireVelocityAccess(c);
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const [rooms, pubVideos] = await Promise.all([
      dealRoomsRepo.listRooms(db),
      videos.listPublished(db, { scope: { kind: 'library' }, limit: 20 }),
    ]);

    const matchingRooms = rooms
      .filter((r) => !q || r.title.toLowerCase().includes(q) || r.accountName.toLowerCase().includes(q))
      .slice(0, 10)
      .map((r) => ({ id: r.id, title: r.title, accountName: r.accountName, slug: r.slug }));

    const matchingVideos = pubVideos.items
      .filter((v) => !q || v.title.toLowerCase().includes(q))
      .slice(0, 10)
      .map((v) => ({ id: v.id, title: v.title }));

    return c.json({ rooms: matchingRooms, videos: matchingVideos });
  });

  // #45 Mobile Executive PWA Web Push subscription
  app.post('/api/velocity/push/subscribe', async (c) => {
    const user = currentUser(c);
    const body = await parseJson(c, SubscribePushBody);
    const sub = await velocityRepo.upsertPushSubscription(db, {
      id: newId(),
      userId: user.id,
      endpoint: body.endpoint,
      p256dh: body.p256dh,
      auth: body.auth,
      createdAt: clock.now(),
    });
    return c.json({ subscription: sub }, 201);
  });

  return app;
}
