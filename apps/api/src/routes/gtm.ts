import {
  AppError,
  auditConversionAsset,
  buildLandingPackForSpec,
  buildWidgetEmbedSnippet,
  computeVariantLift,
  CreateAbmBatchBody,
  CreateBattlecardBody,
  CreateExperimentBody,
  CreateGtmCampaignBody,
  CreateLeadMagnetBody,
  CreateWidgetBody,
  critiqueAndPolishLanding,
  hasSection,
  LAARC_OBJECTION_PLAYBOOK,
  makeLandingSlug,
  matchProofForAccount,
  newId,
  normalizeDomain,
  parseAbmCsv,
  RecordCampaignEventBody,
  sanitizeHexColor,
  SIGNAL_OUTREACH_PLAYBOOK,
  slugifySegment,
  synthesizePersonalizedLanding,
  UpdateBattlecardBody,
  UpdateExperimentBody,
  UpdateGtmCampaignBody,
  type LandingArchetype,
  type LandingInputFact,
  type LandingVideoAttachment,
  type ProofVideoCandidate,
} from '@vision/core';
import {
  facts,
  gtmRepo,
  library,
  personalizedLandingsRepo,
  recordAudit,
  videos,
} from '@vision/db';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv, StaffUser } from '../types.js';
import { idParam, parseJson } from '../validate.js';

const CroAuditBody = z.object({
  headline: z.string().trim().min(1).max(200),
  hasSpecificMetric: z.boolean().optional().default(false),
  hasVerifiedVideoProof: z.boolean().optional().default(false),
  ctaLabel: z.string().trim().min(1).max(100),
  requiresCorporateEmail: z.boolean().optional(),
  fieldCount: z.number().int().min(1).max(20).optional(),
});

function requireGtmAccess(c: Context<AppEnv>): StaffUser {
  const user = currentUser(c);
  if (!hasSection(user.sections, 'bid') && !hasSection(user.sections, 'platform.admin')) {
    throw new AppError('forbidden', 'GTM access requires Bid Pipeline or Admin permissions');
  }
  return user;
}

function uniqueSlug(base: string): string {
  const stem = slugifySegment(base, 'item').slice(0, 44);
  const suffix = newId().slice(-6).toLowerCase();
  return `${stem}-${suffix}`;
}

export function gtmRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  app.use('/api/gtm/*', requireUser);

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

  // ---------------------------------------------------------------- Overview & Playbooks
  app.get('/api/gtm/playbooks', (c) => {
    requireGtmAccess(c);
    return c.json({
      objections: LAARC_OBJECTION_PLAYBOOK,
      signals: SIGNAL_OUTREACH_PLAYBOOK,
    });
  });

  app.post('/api/gtm/cro-audit', async (c) => {
    requireGtmAccess(c);
    const body = await parseJson(c, CroAuditBody);
    return c.json({ audit: auditConversionAsset(body) });
  });

  // ---------------------------------------------------------------- Campaigns & Funnels (#8)
  app.get('/api/gtm/campaigns', async (c) => {
    requireGtmAccess(c);
    const items = await gtmRepo.listCampaigns(db);
    return c.json({
      items: items.map((item) => ({
        ...item,
        shortUrl: `${config.appOrigin.replace(/\/+$/, '')}/go/${item.shortCode}`,
      })),
    });
  });

  app.post('/api/gtm/campaigns', async (c) => {
    const user = requireGtmAccess(c);
    const body = await parseJson(c, CreateGtmCampaignBody);
    const now = clock.now();
    const id = newId();
    const slug = uniqueSlug(body.name);
    const shortCode = body.shortCode ?? slugifySegment(body.name, 'go').slice(0, 24) + '-' + id.slice(-4).toLowerCase();
    const row = await gtmRepo.createCampaign(db, {
      id,
      name: body.name,
      slug,
      description: body.description,
      channel: body.channel,
      status: body.status,
      utmSource: body.utmSource,
      utmMedium: body.utmMedium,
      utmCampaign: body.utmCampaign?.trim() || slug,
      shortCode,
      targetUrl: body.targetUrl,
      goalConversions: body.goalConversions,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });
    await logAudit(c, 'gtm.campaign.create', 'gtm_campaign', id, {
      name: row.name,
      channel: row.channel,
      shortCode: row.shortCode,
    }, now);
    return c.json(
      {
        campaign: {
          ...row,
          shortUrl: `${config.appOrigin.replace(/\/+$/, '')}/go/${row.shortCode}`,
        },
      },
      201,
    );
  });

  app.patch('/api/gtm/campaigns/:id', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findCampaignById(db, id);
    if (!existing) throw new AppError('not_found', 'Campaign not found');
    const body = await parseJson(c, UpdateGtmCampaignBody);
    const now = clock.now();
    await gtmRepo.updateCampaign(db, id, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.targetUrl !== undefined ? { targetUrl: body.targetUrl } : {}),
      ...(body.goalConversions !== undefined ? { goalConversions: body.goalConversions } : {}),
      updatedAt: now,
    });
    await logAudit(c, 'gtm.campaign.update', 'gtm_campaign', id, body, now);
    const updated = await gtmRepo.findCampaignById(db, id);
    return c.json({ campaign: updated });
  });

  app.delete('/api/gtm/campaigns/:id', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findCampaignById(db, id);
    if (!existing) throw new AppError('not_found', 'Campaign not found');
    await gtmRepo.deleteCampaign(db, id);
    await logAudit(c, 'gtm.campaign.delete', 'gtm_campaign', id, { name: existing.name });
    return c.json({ deleted: true });
  });

  app.get('/api/gtm/campaigns/:id/funnel', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findCampaignById(db, id);
    if (!existing) throw new AppError('not_found', 'Campaign not found');
    const report = await gtmRepo.getCampaignFunnel(db, id);
    return c.json({ campaign: existing, ...report });
  });

  app.post('/api/gtm/campaigns/:id/events', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findCampaignById(db, id);
    if (!existing) throw new AppError('not_found', 'Campaign not found');
    const body = await parseJson(c, RecordCampaignEventBody);
    const now = clock.now();
    await gtmRepo.recordCampaignEvent(db, {
      id: newId(),
      campaignId: id,
      eventType: body.eventType,
      visitorDomain: body.visitorDomain ? normalizeDomain(body.visitorDomain) || body.visitorDomain : null,
      utmContent: body.utmContent ?? null,
      utmTerm: body.utmTerm ?? null,
      metadataJson: body.metadata ?? {},
      createdAt: now,
    });
    return c.json({ ok: true }, 201);
  });

  // ---------------------------------------------------------------- ABM Microsite Factory (#1)
  app.get('/api/gtm/abm/batches', async (c) => {
    requireGtmAccess(c);
    const items = await gtmRepo.listAbmBatches(db);
    return c.json({ items });
  });

  app.post('/api/gtm/abm/batches', async (c) => {
    const user = requireGtmAccess(c);
    const body = await parseJson(c, CreateAbmBatchBody);
    const parsedAccounts = body.csv
      ? parseAbmCsv(body.csv)
      : (body.accounts ?? []).map((a) => ({
          companyName: a.companyName.trim(),
          domain: normalizeDomain(a.domain),
          industry: a.industry.trim(),
          persona: a.persona.trim(),
          painPoint: a.painPoint.trim(),
        }));

    if (parsedAccounts.length === 0) {
      throw new AppError('validation', 'No valid accounts found in batch input');
    }

    const now = clock.now();
    const batchId = newId();

    const [publishedPage, companyFactRows] = await Promise.all([
      videos.listPublished(db, { scope: { kind: 'library' }, limit: 60 }),
      facts.listFacts(db, { admin: true, sections: [] }),
    ]);
    const publishedCards = await library.cardsFor(db, publishedPage.items);

    const videoCandidates: ProofVideoCandidate[] = publishedCards.map((v) => ({
      id: v.id,
      title: v.title,
      summary: null,
      customerNames: v.customers.map((c) => c.name),
      sectors: v.serviceLine ? [v.serviceLine.name] : [],
      tags: v.offer ? [v.offer.name] : [],
    }));

    const factInputs: LandingInputFact[] = companyFactRows
      .filter((f) => f.company === body.customer)
      .slice(0, 8)
      .map((f) => ({
        subject: f.subject,
        value: f.value,
        source: f.source,
      }));

    const accountRows: Array<typeof import('@vision/db').schema.gtmAbmAccounts.$inferInsert> = [];
    const createdPreview: Array<{
      id: string;
      companyName: string;
      domain: string;
      industry: string;
      landingId: string;
      landingSlug: string;
      landingUrl: string;
      matchedVideoIds: string[];
    }> = [];

    for (const acc of parsedAccounts.slice(0, 100)) {
      const matched = matchProofForAccount(acc, videoCandidates, 3);
      const videoAttachments: LandingVideoAttachment[] = matched.map((v, idx) => ({
        id: v.id,
        kind: 'library',
        title: v.title,
        src: `/api/videos/${v.id}/poster`,
        anonymized: body.anonymized,
        featured: idx === 0,
      }));

      const contextLines = [
        `Target Account: ${acc.companyName}`,
        acc.industry ? `Industry: ${acc.industry}` : '',
        acc.persona ? `Primary Persona: ${acc.persona}` : '',
        acc.painPoint ? `Focus Pain Point: ${acc.painPoint}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const baseline = synthesizePersonalizedLanding({
        customer: body.customer,
        recipientCompany: acc.companyName,
        archetype: body.archetype as LandingArchetype,
        anonymized: body.anonymized,
        context: contextLines,
        companyFacts: factInputs,
        videos: videoAttachments,
      });
      const polished = critiqueAndPolishLanding(baseline.spec, {
        recipientCompany: acc.companyName,
      });
      const pack = buildLandingPackForSpec(polished.spec, polished.quality);
      const landingId = newId();
      const baseSlug = makeLandingSlug(
        body.anonymized ? 'brief' : body.customer,
        `${acc.companyName}-${landingId.slice(-4).toLowerCase()}`,
      );

      await personalizedLandingsRepo.insertLanding(db, {
        id: landingId,
        slug: baseSlug,
        customer: body.customer,
        recipientCompany: acc.companyName,
        title: `${acc.companyName} — ${body.name}`,
        status: 'published',
        archetype: body.archetype,
        anonymized: body.anonymized,
        specJson: polished.spec as unknown as Record<string, unknown>,
        packJson: pack as unknown as Record<string, unknown>,
        qualityJson: polished.quality as unknown as Record<string, unknown>,
        sourcesJson: [{ kind: 'abm_batch', batchId, domain: acc.domain }],
        engine: 'deterministic',
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
        publishedAt: now,
        videos: matched.map((v, position) => ({
          videoId: v.id,
          position,
          featured: position === 0,
        })),
      });

      const accountId = newId();
      const matchedIds = matched.map((v) => v.id);
      accountRows.push({
        id: accountId,
        batchId,
        landingId,
        companyName: acc.companyName,
        domain: acc.domain,
        industry: acc.industry,
        persona: acc.persona,
        painPoint: acc.painPoint,
        matchedVideoIdsJson: matchedIds,
        status: 'published',
        createdAt: now,
      });
      createdPreview.push({
        id: accountId,
        companyName: acc.companyName,
        domain: acc.domain,
        industry: acc.industry,
        landingId,
        landingSlug: baseSlug,
        landingUrl: `/p/${baseSlug}`,
        matchedVideoIds: matchedIds,
      });
    }

    const batch = await gtmRepo.createAbmBatch(
      db,
      {
        id: batchId,
        campaignId: body.campaignId ?? null,
        name: body.name,
        customer: body.customer,
        archetype: body.archetype,
        anonymized: body.anonymized,
        totalAccounts: accountRows.length,
        createdBy: user.id,
        createdAt: now,
      },
      accountRows,
    );

    await logAudit(c, 'gtm.abm.batch_create', 'gtm_abm_batch', batchId, {
      name: batch.name,
      totalAccounts: batch.totalAccounts,
    }, now);

    return c.json({ batch, accounts: createdPreview }, 201);
  });

  // ---------------------------------------------------------------- A/B & Bandit Lab (#7)
  app.get('/api/gtm/experiments', async (c) => {
    requireGtmAccess(c);
    const items = await gtmRepo.listExperiments(db);
    return c.json({
      items: items.map((exp) => ({
        ...exp,
        report: computeVariantLift(exp.variants),
      })),
    });
  });

  app.post('/api/gtm/experiments', async (c) => {
    const user = requireGtmAccess(c);
    const body = await parseJson(c, CreateExperimentBody);
    const now = clock.now();
    const id = newId();
    const slug = uniqueSlug(body.name);

    const created = await gtmRepo.createExperiment(
      db,
      {
        id,
        campaignId: body.campaignId ?? null,
        name: body.name,
        slug,
        surface: body.surface,
        allocationMode: body.allocationMode,
        status: 'running',
        winnerVariantId: null,
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
      },
      body.variants.map((v) => ({
        id: newId(),
        experimentId: id,
        variantKey: v.variantKey,
        label: v.label,
        weight: v.weight,
        configJson: v.config,
        impressions: 0,
        conversions: 0,
        createdAt: now,
      })),
    );

    await logAudit(c, 'gtm.experiment.create', 'gtm_experiment', id, {
      name: created.name,
      mode: created.allocationMode,
      variants: created.variants.length,
    }, now);

    return c.json(
      {
        experiment: {
          ...created,
          report: computeVariantLift(created.variants),
        },
      },
      201,
    );
  });

  app.patch('/api/gtm/experiments/:id', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findExperimentById(db, id);
    if (!existing) throw new AppError('not_found', 'Experiment not found');
    const body = await parseJson(c, UpdateExperimentBody);
    if (body.winnerVariantId && !existing.variants.some((v) => v.id === body.winnerVariantId)) {
      throw new AppError('validation', 'Winner variant does not belong to this experiment');
    }
    const now = clock.now();
    await gtmRepo.updateExperiment(db, id, {
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.allocationMode !== undefined ? { allocationMode: body.allocationMode } : {}),
      ...(body.winnerVariantId !== undefined ? { winnerVariantId: body.winnerVariantId } : {}),
      updatedAt: now,
    });
    const updated = await gtmRepo.findExperimentById(db, id);
    await logAudit(c, 'gtm.experiment.update', 'gtm_experiment', id, body, now);
    return c.json({
      experiment: updated ? { ...updated, report: computeVariantLift(updated.variants) } : null,
    });
  });

  // ---------------------------------------------------------------- Lead Magnets (#4)
  app.get('/api/gtm/lead-magnets', async (c) => {
    requireGtmAccess(c);
    const items = await gtmRepo.listLeadMagnets(db);
    return c.json({
      items: items.map((m) => ({
        ...m,
        publicUrl: `/m/${m.slug}`,
        croAudit: auditConversionAsset({
          headline: m.headline,
          hasSpecificMetric: /\d+/.test(m.headline),
          hasVerifiedVideoProof: Boolean(m.videoId),
          ctaLabel: `Unlock ${m.title}`,
          requiresCorporateEmail: m.requireCorporateEmail,
          fieldCount: 1,
        }),
      })),
    });
  });

  app.post('/api/gtm/lead-magnets', async (c) => {
    const user = requireGtmAccess(c);
    const body = await parseJson(c, CreateLeadMagnetBody);
    const now = clock.now();
    const id = newId();
    const slug = uniqueSlug(body.title);
    const created = await gtmRepo.createLeadMagnet(db, {
      id,
      campaignId: body.campaignId ?? null,
      slug,
      title: body.title,
      headline: body.headline,
      description: body.description,
      documentShareId: body.documentShareId ?? null,
      videoId: body.videoId ?? null,
      requireCorporateEmail: body.requireCorporateEmail,
      status: body.status,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });
    await logAudit(c, 'gtm.lead_magnet.create', 'gtm_lead_magnet', id, {
      title: created.title,
      slug: created.slug,
    }, now);
    return c.json({ leadMagnet: { ...created, publicUrl: `/m/${created.slug}` } }, 201);
  });

  app.get('/api/gtm/lead-magnets/:id/leads', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const magnet = await gtmRepo.findLeadMagnetById(db, id);
    if (!magnet) throw new AppError('not_found', 'Lead magnet not found');
    const leads = await gtmRepo.listLeadCaptures(db, id);
    return c.json({
      leadMagnet: magnet,
      leads: leads.map((l) => ({
        id: l.id,
        email: l.email,
        domain: l.domain,
        company: l.company,
        verifiedAt: l.verifiedAt,
        downloadedAt: l.downloadedAt,
        utmSource: l.utmSource,
        utmCampaign: l.utmCampaign,
        createdAt: l.createdAt,
      })),
    });
  });

  // ---------------------------------------------------------------- Proof Widgets (#9)
  app.get('/api/gtm/widgets', async (c) => {
    requireGtmAccess(c);
    const items = await gtmRepo.listWidgets(db);
    return c.json({
      items: items.map((w) => ({
        ...w,
        embedUrl: `/embed/${w.id}`,
        embedSnippet: buildWidgetEmbedSnippet(config.appOrigin, w.id),
      })),
    });
  });

  app.post('/api/gtm/widgets', async (c) => {
    const user = requireGtmAccess(c);
    const body = await parseJson(c, CreateWidgetBody);
    const now = clock.now();
    const id = newId();
    const created = await gtmRepo.createWidget(db, {
      id,
      name: body.name,
      kind: body.kind,
      theme: body.theme,
      accentColor: sanitizeHexColor(body.accentColor),
      videoIdsJson: body.videoIds,
      allowedOriginsJson: body.allowedOrigins,
      impressions: 0,
      clicks: 0,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });
    await logAudit(c, 'gtm.widget.create', 'gtm_widget', id, {
      name: created.name,
      kind: created.kind,
    }, now);
    return c.json(
      {
        widget: {
          ...created,
          embedUrl: `/embed/${created.id}`,
          embedSnippet: buildWidgetEmbedSnippet(config.appOrigin, created.id),
        },
      },
      201,
    );
  });

  app.delete('/api/gtm/widgets/:id', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findWidgetById(db, id);
    if (!existing) throw new AppError('not_found', 'Widget not found');
    await gtmRepo.deleteWidget(db, id);
    await logAudit(c, 'gtm.widget.delete', 'gtm_widget', id, { name: existing.name });
    return c.json({ deleted: true });
  });

  // ---------------------------------------------------------------- Battlecards (#10)
  app.get('/api/gtm/battlecards', async (c) => {
    requireGtmAccess(c);
    const items = await gtmRepo.listBattlecards(db);
    return c.json({
      items: items.map((b) => ({
        ...b,
        publicUrl: b.visibility === 'public' ? `/vs/${b.slug}` : null,
      })),
    });
  });

  app.post('/api/gtm/battlecards', async (c) => {
    const user = requireGtmAccess(c);
    const body = await parseJson(c, CreateBattlecardBody);
    const now = clock.now();
    const id = newId();
    const slug = uniqueSlug(`vs-${body.competitorName}`);
    const created = await gtmRepo.createBattlecard(db, {
      id,
      slug,
      competitorName: body.competitorName,
      title: body.title,
      summary: body.summary,
      visibility: body.visibility,
      differentiatorsJson: body.differentiators,
      objectionsJson: body.objections,
      videoIdsJson: body.videoIds,
      factIdsJson: body.factIds,
      views: 0,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });
    await logAudit(c, 'gtm.battlecard.create', 'gtm_battlecard', id, {
      competitorName: created.competitorName,
      visibility: created.visibility,
    }, now);
    return c.json(
      {
        battlecard: {
          ...created,
          publicUrl: created.visibility === 'public' ? `/vs/${created.slug}` : null,
        },
      },
      201,
    );
  });

  app.patch('/api/gtm/battlecards/:id', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findBattlecardById(db, id);
    if (!existing) throw new AppError('not_found', 'Battlecard not found');
    const body = await parseJson(c, UpdateBattlecardBody);
    const now = clock.now();
    await gtmRepo.updateBattlecard(db, id, {
      ...(body.competitorName !== undefined ? { competitorName: body.competitorName } : {}),
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.summary !== undefined ? { summary: body.summary } : {}),
      ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
      ...(body.differentiators !== undefined ? { differentiatorsJson: body.differentiators } : {}),
      ...(body.objections !== undefined ? { objectionsJson: body.objections } : {}),
      ...(body.videoIds !== undefined ? { videoIdsJson: body.videoIds } : {}),
      ...(body.factIds !== undefined ? { factIdsJson: body.factIds } : {}),
      updatedAt: now,
    });
    const updated = await gtmRepo.findBattlecardById(db, id);
    await logAudit(c, 'gtm.battlecard.update', 'gtm_battlecard', id, {
      competitorName: updated?.competitorName,
    }, now);
    return c.json({ battlecard: updated });
  });

  app.delete('/api/gtm/battlecards/:id', async (c) => {
    requireGtmAccess(c);
    const id = idParam(c, 'id');
    const existing = await gtmRepo.findBattlecardById(db, id);
    if (!existing) throw new AppError('not_found', 'Battlecard not found');
    await gtmRepo.deleteBattlecard(db, id);
    await logAudit(c, 'gtm.battlecard.delete', 'gtm_battlecard', id, {
      competitorName: existing.competitorName,
    });
    return c.json({ deleted: true });
  });

  return app;
}
