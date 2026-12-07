import {
  AppError,
  buildSolutionHubPages,
  buildWidgetEmbedScript,
  constantTimeEqual,
  decryptShareToken,
  generateCode,
  hmacSha256Hex,
  newId,
  normalizeDomain,
  parseLeadEmail,
  RequestLeadMagnetOtpBody,
  resolveFirmographicContext,
  selectExperimentVariant,
  VerifyLeadMagnetOtpBody,
  type SolutionFactInput,
  type SolutionStoryInput,
} from '@vision/core';
import { documents, facts, gtmRepo, library, schema, videos } from '@vision/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

const ConvertExperimentBody = z.object({
  variantId: z.string().min(1).max(64),
});

const LEAD_OTP_TTL_MS = 10 * 60_000;

/**
 * Public marketing & edge delivery routes for Wave 1:
 * - Vanity short-link redirector (/go/:code) (#8)
 * - Dynamic firmographic edge personalization (/api/public/gtm/personalize) (#2)
 * - Programmatic SEO Proof Hub (/api/public/gtm/solutions*) (#3)
 * - A/B & UCB1 Bandit assignment + conversion (/api/public/gtm/experiments/*) (#7)
 * - OTP-gated corporate lead magnets (/api/public/gtm/lead-magnets/*) (#4)
 * - Embeddable proof widgets & script (/api/public/gtm/widgets/*) (#9)
 * - Competitive battlecard micro-pages (/api/public/gtm/battlecards/:slug) (#10)
 */
export function publicGtmRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config, mailer } = deps;

  // ---------------------------------------------------------------- Vanity Short Link (#8)
  app.get('/go/:code', async (c) => {
    const code = (c.req.param('code') ?? '').trim().toLowerCase();
    const campaign = await gtmRepo.findCampaignByShortCode(db, code);
    if (!campaign || campaign.status === 'archived') {
      throw new AppError('not_found', 'Short link not found');
    }

    const now = clock.now();
    await gtmRepo.recordCampaignEvent(db, {
      id: newId(),
      campaignId: campaign.id,
      eventType: 'click',
      visitorDomain: normalizeDomain(c.req.query('domain')) || null,
      utmContent: c.req.query('utm_content') ?? null,
      utmTerm: c.req.query('utm_term') ?? null,
      metadataJson: { shortCode: code },
      createdAt: now,
    });

    const dest = campaign.targetUrl.startsWith('/')
      ? new URL(campaign.targetUrl, config.appOrigin)
      : new URL(campaign.targetUrl);
    if (!dest.searchParams.has('utm_source')) dest.searchParams.set('utm_source', campaign.utmSource);
    if (!dest.searchParams.has('utm_medium')) dest.searchParams.set('utm_medium', campaign.utmMedium);
    if (!dest.searchParams.has('utm_campaign')) {
      dest.searchParams.set('utm_campaign', campaign.utmCampaign || campaign.slug);
    }
    return c.redirect(dest.toString(), 302);
  });

  // ---------------------------------------------------------------- Firmographic Edge Personalizer (#2)
  app.get('/api/public/gtm/personalize', async (c) => {
    const domain = normalizeDomain(c.req.query('domain'));
    const known = domain ? await gtmRepo.findAbmAccountByDomain(db, domain) : null;
    const context = resolveFirmographicContext({
      domain,
      company: c.req.query('company'),
      industry: c.req.query('industry'),
      persona: c.req.query('persona'),
      utmSource: c.req.query('utm_source'),
      utmCampaign: c.req.query('utm_campaign'),
      knownAbmAccount: known
        ? {
            companyName: known.companyName,
            domain: known.domain,
            industry: known.industry,
            persona: known.persona,
            painPoint: known.painPoint,
            landingSlug: known.landingSlug,
          }
        : null,
    });
    return c.json({ context });
  });

  // ---------------------------------------------------------------- SEO Proof Hub (#3)
  async function loadSolutionPages() {
    const [page, allFacts] = await Promise.all([
      videos.listPublished(db, { scope: { kind: 'library' }, limit: 100 }),
      facts.listFacts(db, { admin: true, sections: [] }),
    ]);
    const cards = await library.cardsFor(db, page.items);

    const stories: SolutionStoryInput[] = cards.map((v) => ({
      id: v.id,
      title: v.title,
      summary: null,
      durationSeconds: v.durationMs ? Math.round(v.durationMs / 1000) : null,
      sector: v.serviceLine?.name ?? 'Enterprise',
      useCase: v.offer?.name ?? 'Customer Outcomes',
      publishedAt: v.publishedAt,
      anonymized: v.section === 'anonymised',
    }));

    const factInputs: SolutionFactInput[] = allFacts.slice(0, 12).map((f) => ({
      id: f.id,
      label: f.subject,
      value: f.value,
      category: f.kind,
    }));

    return buildSolutionHubPages(stories, factInputs, config.appOrigin);
  }

  app.get('/api/public/gtm/solutions', async (c) => {
    const pages = await loadSolutionPages();
    return c.json({
      pages: pages.map((p) => ({
        industrySlug: p.industrySlug,
        industryLabel: p.industryLabel,
        useCaseSlug: p.useCaseSlug,
        useCaseLabel: p.useCaseLabel,
        path: p.path,
        headline: p.headline,
        metaDescription: p.metaDescription,
        storyCount: p.stories.length,
      })),
    });
  });

  app.get('/api/public/gtm/solutions/:industry/:useCase', async (c) => {
    const industry = (c.req.param('industry') ?? '').toLowerCase();
    const useCase = (c.req.param('useCase') ?? '').toLowerCase();
    const pages = await loadSolutionPages();
    const found = pages.find((p) => p.industrySlug === industry && p.useCaseSlug === useCase);
    if (!found) throw new AppError('not_found', 'Solution page not found');
    return c.json({ page: found });
  });

  // ---------------------------------------------------------------- A/B & Bandit Assign/Convert (#7)
  app.get('/api/public/gtm/experiments/:slug/assign', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim();
    const exp = await gtmRepo.findExperimentBySlug(db, slug);
    if (!exp || exp.variants.length === 0) {
      throw new AppError('not_found', 'Experiment not found');
    }
    const seed =
      c.req.query('seed') ??
      c.var.ipPrefix ??
      `${slug}-${clock.now()}`;
    const chosen = selectExperimentVariant(
      {
        allocationMode: exp.allocationMode,
        winnerVariantId: exp.winnerVariantId,
        visitorSeed: seed,
      },
      exp.variants,
    );
    await gtmRepo.incrementVariantImpression(db, chosen.id);
    return c.json({
      experiment: {
        id: exp.id,
        slug: exp.slug,
        allocationMode: exp.allocationMode,
        status: exp.status,
      },
      variant: {
        id: chosen.id,
        key: chosen.variantKey,
        label: chosen.label,
        config: chosen.configJson,
      },
    });
  });

  app.post('/api/public/gtm/experiments/:slug/convert', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim();
    const exp = await gtmRepo.findExperimentBySlug(db, slug);
    if (!exp) throw new AppError('not_found', 'Experiment not found');
    const body = await parseJson(c, ConvertExperimentBody);
    const variant = exp.variants.find((v) => v.id === body.variantId);
    if (!variant) throw new AppError('not_found', 'Variant not found');
    await gtmRepo.incrementVariantConversion(db, variant.id);
    if (exp.campaignId) {
      await gtmRepo.recordCampaignEvent(db, {
        id: newId(),
        campaignId: exp.campaignId,
        eventType: 'conversion',
        visitorDomain: null,
        utmContent: variant.variantKey,
        utmTerm: null,
        metadataJson: { experimentId: exp.id, variantId: variant.id },
        createdAt: clock.now(),
      });
    }
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- Lead Magnets (#4)
  app.get('/api/public/gtm/lead-magnets/:slug', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim();
    const magnet = await gtmRepo.findLeadMagnetBySlug(db, slug);
    if (!magnet || magnet.status !== 'published') {
      throw new AppError('not_found', 'Lead magnet not found');
    }
    return c.json({
      leadMagnet: {
        id: magnet.id,
        slug: magnet.slug,
        title: magnet.title,
        headline: magnet.headline,
        description: magnet.description,
        requireCorporateEmail: magnet.requireCorporateEmail,
        hasDocumentPack: Boolean(magnet.documentShareId),
        hasVideo: Boolean(magnet.videoId),
      },
    });
  });

  app.post('/api/public/gtm/lead-magnets/:slug/request-otp', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim();
    const magnet = await gtmRepo.findLeadMagnetBySlug(db, slug);
    if (!magnet || magnet.status !== 'published') {
      throw new AppError('not_found', 'Lead magnet not found');
    }
    const body = await parseJson(c, RequestLeadMagnetOtpBody);
    const parsed = parseLeadEmail(body.email);
    if (!parsed) throw new AppError('validation', 'Enter a valid email address');
    if (magnet.requireCorporateEmail && !parsed.isCorporate) {
      throw new AppError(
        'validation',
        'Please use your work email address to unlock this toolkit',
      );
    }

    const code = generateCode();
    const codeHash = await hmacSha256Hex(config.secrets.otpPepper, `lead:${magnet.id}:${parsed.email}:${code}`);
    const now = clock.now();
    await gtmRepo.upsertLeadCaptureChallenge(db, {
      id: newId(),
      leadMagnetId: magnet.id,
      email: parsed.email,
      domain: parsed.domain,
      company: parsed.company,
      codeHash,
      codeExpiresAt: now + LEAD_OTP_TTL_MS,
      verifiedAt: null,
      downloadedAt: null,
      utmSource: body.utmSource ?? null,
      utmCampaign: body.utmCampaign ?? null,
      createdAt: now,
    });

    await mailer.send({
      to: parsed.email,
      subject: `Your ${magnet.title} verification code: ${code}`,
      text: `Enter code ${code} to unlock "${magnet.title}". This code expires in 10 minutes.`,
      html: `<p>Enter code <strong>${code}</strong> to unlock <strong>${magnet.title}</strong>. This code expires in 10 minutes.</p>`,
    });

    return c.json({ ok: true, message: 'Verification code sent' });
  });

  app.post('/api/public/gtm/lead-magnets/:slug/verify', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim();
    const magnet = await gtmRepo.findLeadMagnetBySlug(db, slug);
    if (!magnet || magnet.status !== 'published') {
      throw new AppError('not_found', 'Lead magnet not found');
    }
    const body = await parseJson(c, VerifyLeadMagnetOtpBody);
    const parsed = parseLeadEmail(body.email);
    if (!parsed) throw new AppError('validation', 'Enter a valid email address');

    const capture = await gtmRepo.findLeadCapture(db, magnet.id, parsed.email);
    const now = clock.now();
    if (!capture || !capture.codeHash || !capture.codeExpiresAt || capture.codeExpiresAt < now) {
      throw new AppError('validation', 'Invalid or expired code');
    }
    const expectedHash = await hmacSha256Hex(
      config.secrets.otpPepper,
      `lead:${magnet.id}:${parsed.email}:${body.code}`,
    );
    if (!constantTimeEqual(expectedHash, capture.codeHash)) {
      throw new AppError('validation', 'Invalid or expired code');
    }

    await gtmRepo.markLeadVerified(db, capture.id, now);
    if (magnet.campaignId) {
      await gtmRepo.recordCampaignEvent(db, {
        id: newId(),
        campaignId: magnet.campaignId,
        eventType: 'otp_verified',
        visitorDomain: parsed.domain,
        utmContent: magnet.slug,
        utmTerm: null,
        metadataJson: { leadMagnetId: magnet.id },
        createdAt: now,
      });
    }

    let documentShareUrl: string | null = null;
    if (magnet.documentShareId) {
      const shareRows = await db
        .select()
        .from(schema.documentShares)
        .where(eq(schema.documentShares.id, magnet.documentShareId))
        .limit(1);
      const shareRow = shareRows[0];
      if (shareRow && config.secrets.shareLinkKey) {
        try {
          const rawToken = await decryptShareToken(
            config.secrets.shareLinkKey,
            shareRow.tokenEnc,
          );
          documentShareUrl = `/files/${rawToken}`;
        } catch {
          documentShareUrl = null;
        }
      }
      if (!documentShareUrl && shareRow) {
        const docs = await documents.listDocumentsByShareId(db, shareRow.id);
        if (docs.length > 0) documentShareUrl = `/documents/${docs[0]!.id}`;
      }
    }

    return c.json({
      unlocked: true,
      company: parsed.company,
      domain: parsed.domain,
      documentShareUrl,
      videoId: magnet.videoId,
    });
  });

  // ---------------------------------------------------------------- Proof Widgets (#9)
  app.get('/api/public/gtm/widgets/:id', async (c) => {
    const id = (c.req.param('id') ?? '').trim();
    const widget = await gtmRepo.findWidgetById(db, id);
    if (!widget) throw new AppError('not_found', 'Widget not found');
    await gtmRepo.incrementWidgetImpression(db, widget.id);

    const page = await videos.listPublished(db, { scope: { kind: 'library' }, limit: 40 });
    const cards = await library.cardsFor(db, page.items);
    const selectedIds = new Set(widget.videoIdsJson);
    const items =
      selectedIds.size > 0
        ? cards.filter((v) => selectedIds.has(v.id))
        : cards.slice(0, 4);

    return c.json({
      widget: {
        id: widget.id,
        name: widget.name,
        kind: widget.kind,
        theme: widget.theme,
        accentColor: widget.accentColor,
      },
      stories: items.map((v) => ({
        id: v.id,
        title: v.title,
        summary: null,
        durationSeconds: v.durationMs ? Math.round(v.durationMs / 1000) : null,
        sector: v.serviceLine?.name ?? 'Enterprise',
        customer:
          v.section === 'anonymised'
            ? 'Verified Enterprise Customer'
            : (v.customers[0]?.name ?? 'Customer'),
      })),
    });
  });

  app.get('/api/public/gtm/widgets/:id/embed.js', async (c) => {
    const id = (c.req.param('id') ?? '').trim();
    const widget = await gtmRepo.findWidgetById(db, id);
    if (!widget) return c.text('// widget not found', 404, { 'Content-Type': 'application/javascript' });
    const script = buildWidgetEmbedScript(config.appOrigin, widget);
    return c.text(script, 200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    });
  });

  // ---------------------------------------------------------------- Public Battlecards (#10)
  app.get('/api/public/gtm/battlecards/:slug', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim();
    const card = await gtmRepo.findBattlecardBySlug(db, slug);
    if (!card || card.visibility !== 'public') {
      throw new AppError('not_found', 'Battlecard not found');
    }
    await gtmRepo.incrementBattlecardViews(db, card.id);
    return c.json({
      battlecard: {
        id: card.id,
        slug: card.slug,
        competitorName: card.competitorName,
        title: card.title,
        summary: card.summary,
        differentiators: card.differentiatorsJson,
        objections: card.objectionsJson,
        views: card.views + 1,
      },
    });
  });

  return app;
}
