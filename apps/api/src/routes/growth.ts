import {
  AppError,
  auditColdEmailCompliance,
  buildExecutiveBriefSummary,
  CreateAdvocateBody,
  CreateBookingLinkBody,
  CreateEventBoothBody,
  CreateExecutiveBriefBody,
  CreateOutboundSequenceBody,
  CreatePartnerPortalBody,
  EnrollOutboundBody,
  EvaluateOutboundEngagementBody,
  generateEventQrSvg,
  generateSignalSequence,
  hasSection,
  matchReferenceAdvocates,
  newId,
  randomToken,
  routeSmartBooking,
  shouldAutoPauseEnrollment,
  slugifySegment,
} from '@vision/core';
import { dealRoomsRepo, growthRepo, recordAudit } from '@vision/db';
import { Hono, type Context } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv, StaffUser } from '../types.js';
import { idParam, parseJson } from '../validate.js';

function requireGrowthAccess(c: Context<AppEnv>): StaffUser {
  const user = currentUser(c);
  if (
    !hasSection(user.sections, 'bid') &&
    !hasSection(user.sections, 'shares') &&
    !hasSection(user.sections, 'platform.admin')
  ) {
    throw new AppError('forbidden', 'Growth loops access requires Bid, Shares, or Admin permissions');
  }
  return user;
}

export function growthRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  app.use('/api/growth/*', requireUser);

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

  app.get('/api/growth/overview', async (c) => {
    requireGrowthAccess(c);
    const [
      sequences,
      enrollments,
      sandboxes,
      partnerPortals,
      advocates,
      eventBooths,
      eventCheckins,
      bookingLinks,
      executiveBriefs,
    ] = await Promise.all([
      growthRepo.listSequences(db),
      growthRepo.listEnrollments(db),
      growthRepo.listSandboxes(db),
      growthRepo.listPartnerPortals(db),
      growthRepo.listAdvocates(db),
      growthRepo.listEventBooths(db),
      growthRepo.listEventCheckins(db),
      growthRepo.listBookingLinks(db),
      growthRepo.listExecutiveBriefs(db),
    ]);

    return c.json({
      sequences,
      enrollments,
      sandboxes,
      partnerPortals,
      advocates,
      eventBooths: eventBooths.map((b) => ({
        ...b,
        eventUrl: `${config.appOrigin}/event/${b.slug}`,
        qrSvg: generateEventQrSvg(`${config.appOrigin}/event/${b.slug}`),
      })),
      eventCheckins,
      bookingLinks,
      executiveBriefs,
    });
  });

  // #34 Proof-Triggered Outbound Sequences
  app.post('/api/growth/sequences', async (c) => {
    const user = requireGrowthAccess(c);
    const body = await parseJson(c, CreateOutboundSequenceBody);
    const now = clock.now();
    const id = newId();
    const steps = generateSignalSequence({
      triggerSignal: body.triggerSignal,
      accountName: body.accountName,
      proofHeadline: body.proofHeadline,
      proofUrl: body.proofUrl,
    });
    const compliance = steps.map((s) => auditColdEmailCompliance(s.subject, s.body));

    const sequence = await growthRepo.createSequence(db, {
      id,
      name: body.name,
      triggerSignal: body.triggerSignal,
      stepsJson: steps,
      status: 'active',
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'growth.sequence.create', 'outbound_sequence', id, { triggerSignal: body.triggerSignal }, now);
    return c.json({ sequence, compliance }, 201);
  });

  app.post('/api/growth/sequences/enroll', async (c) => {
    requireGrowthAccess(c);
    const body = await parseJson(c, EnrollOutboundBody);
    const now = clock.now();
    const id = newId();
    const enrollment = await growthRepo.createEnrollment(db, {
      id,
      sequenceId: body.sequenceId,
      prospectEmail: body.prospectEmail.toLowerCase(),
      accountName: body.accountName,
      currentStep: 1,
      status: 'active',
      dealRoomId: body.dealRoomId ?? null,
      enrolledAt: now,
      updatedAt: now,
    });
    await logAudit(c, 'growth.sequence.enroll', 'outbound_enrollment', id, { sequenceId: body.sequenceId }, now);
    return c.json({ enrollment }, 201);
  });

  app.post('/api/growth/enrollments/:id/evaluate', async (c) => {
    requireGrowthAccess(c);
    const id = idParam(c, 'id');
    const body = await parseJson(c, EvaluateOutboundEngagementBody);
    const decision = shouldAutoPauseEnrollment({
      heatScore: body.heatScore,
      roomOpened: body.roomOpened,
      repliedText: body.repliedText,
    });
    if (decision.action !== 'keep_active') {
      const updated = await growthRepo.updateEnrollmentStatus(db, id, decision.action, clock.now());
      if (!updated) throw new AppError('not_found', 'Enrollment not found');
      return c.json({ enrollment: updated, decision });
    }
    return c.json({ decision });
  });

  // #36 Partner & Reseller Enablement Portals
  app.post('/api/growth/partners', async (c) => {
    const user = requireGrowthAccess(c);
    const body = await parseJson(c, CreatePartnerPortalBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.partnerName, 'partner')}-${id.slice(-5).toLowerCase()}`;
    const portal = await growthRepo.createPartnerPortal(db, {
      id,
      slug,
      partnerName: body.partnerName,
      logoUrl: body.logoUrl,
      accentColor: body.accentColor,
      coBrandedHeadline: body.coBrandedHeadline,
      welcomeNote: body.welcomeNote,
      allowedVideoIdsJson: [],
      allowedDocIdsJson: [],
      dealsRegistered: 0,
      createdBy: user.id,
      createdAt: now,
    });
    await logAudit(c, 'growth.partner.create', 'partner_portal', id, { slug }, now);
    return c.json({ portal, publicUrl: `/partner/${slug}` }, 201);
  });

  // #37 Customer Advocacy & Reference Exchange
  app.post('/api/growth/advocates', async (c) => {
    const user = requireGrowthAccess(c);
    const body = await parseJson(c, CreateAdvocateBody);
    const now = clock.now();
    const id = newId();
    const approvalToken = randomToken(16);
    const advocate = await growthRepo.createAdvocate(db, {
      id,
      name: body.name,
      email: body.email.toLowerCase(),
      company: body.company,
      industry: body.industry,
      title: body.title,
      quoteText: body.quoteText,
      quoteStatus: 'pending',
      approvalToken,
      maxCallsPerQuarter: body.maxCallsPerQuarter,
      callsCompleted: 0,
      createdBy: user.id,
      createdAt: now,
    });
    await logAudit(c, 'growth.advocate.create', 'customer_advocate', id, { company: body.company }, now);
    return c.json({ advocate, approvalPath: `/api/public/growth/advocates/${approvalToken}/approve` }, 201);
  });

  app.get('/api/growth/advocates/match', async (c) => {
    requireGrowthAccess(c);
    const industry = c.req.query('industry') ?? '';
    const all = await growthRepo.listAdvocates(db);
    return c.json({ matches: matchReferenceAdvocates(all, industry) });
  });

  // #38 Conference, Webinar & Event QR Follow-Up Machine
  app.post('/api/growth/events', async (c) => {
    const user = requireGrowthAccess(c);
    const body = await parseJson(c, CreateEventBoothBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.eventName, 'event')}-${id.slice(-5).toLowerCase()}`;
    const booth = await growthRepo.createEventBooth(db, {
      id,
      slug,
      eventName: body.eventName,
      boothCode: body.boothCode,
      headline: body.headline,
      followupRoomId: body.followupRoomId ?? null,
      leadMagnetId: body.leadMagnetId ?? null,
      createdBy: user.id,
      createdAt: now,
    });
    const eventUrl = `${config.appOrigin}/event/${slug}`;
    await logAudit(c, 'growth.event.create', 'event_booth', id, { slug }, now);
    return c.json({ booth, eventUrl, qrSvg: generateEventQrSvg(eventUrl) }, 201);
  });

  // #39 Intent-Triggered Smart Booking & Owner Routing
  app.post('/api/growth/bookings', async (c) => {
    const user = requireGrowthAccess(c);
    const body = await parseJson(c, CreateBookingLinkBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.ownerName, 'rep')}-${id.slice(-5).toLowerCase()}`;
    const rules: Record<string, string> = {};
    if (body.industry) rules.industry = body.industry;
    if (body.region) rules.region = body.region;
    const link = await growthRepo.createBookingLink(db, {
      id,
      slug,
      ownerName: body.ownerName,
      ownerEmail: body.ownerEmail.toLowerCase(),
      provider: body.provider,
      bookingUrl: body.bookingUrl,
      segmentRulesJson: rules,
      roundRobinWeight: body.roundRobinWeight,
      bookingsCount: 0,
      createdBy: user.id,
      createdAt: now,
    });
    await logAudit(c, 'growth.booking.create', 'booking_link', id, { provider: body.provider }, now);
    return c.json({ link }, 201);
  });

  app.get('/api/growth/bookings/route', async (c) => {
    requireGrowthAccess(c);
    const links = await growthRepo.listBookingLinks(db);
    const matched = routeSmartBooking(links, {
      industry: c.req.query('industry'),
      region: c.req.query('region'),
    });
    if (matched) await growthRepo.incrementBookingCount(db, matched.id);
    return c.json({ link: matched });
  });

  // #40 "Forward to My Boss" Executive Brief
  app.post('/api/growth/briefs', async (c) => {
    requireGrowthAccess(c);
    const body = await parseJson(c, CreateExecutiveBriefBody);
    const now = clock.now();
    const id = newId();
    const token = randomToken(16);

    let milestonesDone = 0;
    let milestonesTotal = 0;
    let ndaSigned = false;
    if (body.roomId) {
      const [milestones, agreements] = await Promise.all([
        dealRoomsRepo.listMilestones(db, body.roomId),
        dealRoomsRepo.listAgreements(db, body.roomId),
      ]);
      milestonesTotal = milestones.length;
      milestonesDone = milestones.filter((m) => m.status === 'done').length;
      ndaSigned = agreements.length > 0;
    }

    const summary = buildExecutiveBriefSummary({
      accountName: body.accountName,
      championName: body.championName,
      bossTitle: body.bossTitle,
      roiAnnualSavingsUsd: body.roiAnnualSavingsUsd,
      paybackMonths: body.paybackMonths,
      milestonesDone,
      milestonesTotal,
      ndaSigned,
    });

    const brief = await growthRepo.createExecutiveBrief(db, {
      id,
      token,
      roomId: body.roomId ?? null,
      accountName: body.accountName,
      championName: body.championName,
      bossTitle: body.bossTitle,
      headline: summary.headline,
      roiSummary: summary.roiSummary,
      securitySummary: summary.securitySummary,
      timelineSummary: summary.timelineSummary,
      viewsCount: 0,
      createdAt: now,
    });

    await logAudit(c, 'growth.brief.create', 'executive_brief', id, { accountName: body.accountName }, now);
    return c.json({ brief, briefUrl: `/brief/${token}` }, 201);
  });

  return app;
}
