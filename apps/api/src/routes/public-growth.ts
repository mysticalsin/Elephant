import {
  AppError,
  ApproveAdvocateQuoteBody,
  buildSandboxPreviewSpec,
  CreateSandboxBody,
  EventCheckinBody,
  generateEventQrSvg,
  newId,
  routeSmartBooking,
  slugifySegment,
} from '@vision/core';
import { growthRepo } from '@vision/db';
import { Hono } from 'hono';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

/**
 * Public Wave 5 endpoints:
 * - #35 Viral PLG 60s Sandbox Cloner (/api/public/growth/sandbox)
 * - #36 Partner Portal (/api/public/growth/partners/:slug)
 * - #37 1-Click Advocate Quote Approval (/api/public/growth/advocates/:token/approve)
 * - #38 Event QR Booth Check-In (/api/public/growth/events/:slug)
 * - #39 Smart Booking Router (/api/public/growth/booking-route)
 * - #40 "Forward to My Boss" Executive Brief (/api/public/growth/briefs/:token)
 */
export function publicGrowthRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  app.post('/api/public/growth/sandbox', async (c) => {
    const body = await parseJson(c, CreateSandboxBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.companyName, 'try')}-${id.slice(-6).toLowerCase()}`;
    const spec = buildSandboxPreviewSpec({
      companyName: body.companyName,
      sourceUrl: body.sourceUrl,
    });
    const sandbox = await growthRepo.createSandbox(db, {
      id,
      slug,
      prospectEmail: body.prospectEmail.toLowerCase(),
      companyName: body.companyName,
      sourceUrl: body.sourceUrl,
      generatedSpecJson: spec,
      viewsCount: 0,
      convertedAt: null,
      createdAt: now,
    });
    return c.json({ sandbox, previewUrl: `/try?slug=${slug}` }, 201);
  });

  app.get('/api/public/growth/sandbox/:slug', async (c) => {
    const slug = c.req.param('slug');
    const sandbox = await growthRepo.getSandboxBySlug(db, slug);
    if (!sandbox) throw new AppError('not_found', 'Sandbox preview not found');
    return c.json({ sandbox });
  });

  app.get('/api/public/growth/partners/:slug', async (c) => {
    const portal = await growthRepo.getPartnerPortalBySlug(db, c.req.param('slug'));
    if (!portal) throw new AppError('not_found', 'Partner portal not found');
    return c.json({ portal });
  });

  app.post('/api/public/growth/partners/:slug/register-deal', async (c) => {
    const portal = await growthRepo.getPartnerPortalBySlug(db, c.req.param('slug'));
    if (!portal) throw new AppError('not_found', 'Partner portal not found');
    await growthRepo.incrementPartnerDeals(db, portal.id);
    return c.json({ ok: true, dealsRegistered: portal.dealsRegistered + 1 }, 201);
  });

  app.post('/api/public/growth/advocates/:token/approve', async (c) => {
    const body = await parseJson(c, ApproveAdvocateQuoteBody);
    const updated = await growthRepo.approveAdvocateByToken(db, c.req.param('token'), body.decision);
    if (!updated) throw new AppError('not_found', 'Approval link not found');
    return c.json({ advocate: { id: updated.id, name: updated.name, quoteStatus: updated.quoteStatus } });
  });

  app.get('/api/public/growth/events/:slug', async (c) => {
    const booth = await growthRepo.getEventBoothBySlug(db, c.req.param('slug'));
    if (!booth) throw new AppError('not_found', 'Event booth not found');
    const eventUrl = `${config.appOrigin}/event/${booth.slug}`;
    return c.json({ booth, qrSvg: generateEventQrSvg(eventUrl) });
  });

  app.post('/api/public/growth/events/:slug/checkin', async (c) => {
    const booth = await growthRepo.getEventBoothBySlug(db, c.req.param('slug'));
    if (!booth) throw new AppError('not_found', 'Event booth not found');
    const body = await parseJson(c, EventCheckinBody);
    const checkin = await growthRepo.createEventCheckin(db, {
      id: newId(),
      boothId: booth.id,
      email: body.email.toLowerCase(),
      name: body.name,
      company: body.company,
      topicInterest: body.topicInterest,
      createdAt: clock.now(),
    });
    return c.json({ checkin, booth }, 201);
  });

  app.get('/api/public/growth/booking-route', async (c) => {
    const links = await growthRepo.listBookingLinks(db);
    const matched = routeSmartBooking(links, {
      industry: c.req.query('industry'),
      region: c.req.query('region'),
    });
    return c.json({ link: matched });
  });

  app.get('/api/public/growth/briefs/:token', async (c) => {
    const brief = await growthRepo.getExecutiveBriefByToken(db, c.req.param('token'));
    if (!brief) throw new AppError('not_found', 'Executive brief not found');
    return c.json({ brief });
  });

  return app;
}
