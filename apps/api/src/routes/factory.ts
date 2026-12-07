import {
  AppError,
  atomizeVideoClip,
  buildCaseStudyPressKit,
  buildLocalizedAsset,
  buildRedactionTrack,
  buildSmartReel,
  CreateClipBody,
  CreatePressKitBody,
  CreateProofClaimBody,
  CreateRedactionTrackBody,
  CreateStoryReelBody,
  detectClaimContradictions,
  hasSection,
  IngestCallBody,
  ingestSalesCallTranscript,
  LocalizeAssetBody,
  newId,
  parseRfpCsv,
  ResolveContradictionBody,
  runBuyerRedTeamReview,
  RunRedTeamBody,
  slugifySegment,
  SolveRfpBody,
  solveRfpQuestions,
} from '@vision/core';
import { factoryRepo, facts, recordAudit } from '@vision/db';
import { Hono, type Context } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv, StaffUser } from '../types.js';
import { idParam, parseJson } from '../validate.js';

function requireFactoryAccess(c: Context<AppEnv>): StaffUser {
  const user = currentUser(c);
  if (
    !hasSection(user.sections, 'bid') &&
    !hasSection(user.sections, 'knowledge') &&
    !hasSection(user.sections, 'platform.admin')
  ) {
    throw new AppError('forbidden', 'Content factory access requires Bid, Knowledge, or Admin permissions');
  }
  return user;
}

export function factoryRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  app.use('/api/factory/*', requireUser);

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

  app.get('/api/factory/overview', async (c) => {
    requireFactoryAccess(c);
    const [
      clips,
      pressKits,
      proofClaims,
      proofLinks,
      localizedAssets,
      redactionTracks,
      rfpQuestionnaires,
      callIngests,
      contradictions,
      storyReels,
    ] = await Promise.all([
      factoryRepo.listClips(db),
      factoryRepo.listPressKits(db),
      factoryRepo.listProofClaims(db),
      factoryRepo.listProofLinks(db),
      factoryRepo.listLocalizedAssets(db),
      factoryRepo.listRedactionTracks(db),
      factoryRepo.listRfpQuestionnaires(db),
      factoryRepo.listCallIngests(db),
      factoryRepo.listContradictions(db),
      factoryRepo.listStoryReels(db),
    ]);

    return c.json({
      clips,
      pressKits,
      proofClaims,
      proofLinks,
      localizedAssets,
      redactionTracks,
      rfpQuestionnaires,
      callIngests,
      contradictions,
      storyReels,
    });
  });

  // #5 Social & Ad Clip Atomizer
  app.post('/api/factory/clips', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, CreateClipBody);
    const now = clock.now();
    const id = newId();

    const transcript = body.transcriptText
      ? [{ startMs: body.startMs, endMs: body.endMs, text: body.transcriptText }]
      : [];

    const result = atomizeVideoClip({
      title: body.title,
      aspectRatio: body.aspectRatio,
      startMs: body.startMs,
      endMs: body.endMs,
      transcript,
      customerName: body.customerName,
      ctaUrl: `${config.appOrigin}/solutions`,
    });

    const clip = await factoryRepo.createClip(db, {
      id,
      videoId: body.videoId ?? null,
      title: body.title,
      aspectRatio: result.aspectRatio,
      startMs: result.startMs,
      endMs: result.endMs,
      captionsVtt: result.captionsVtt,
      captionsSrt: result.captionsSrt,
      hookFormula: result.hookFormula,
      linkedinPost: result.linkedinPost,
      adCopy: result.adCopy,
      ffmpegCrop: result.ffmpegCrop,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'factory.clip.create', 'video_clip', id, { aspectRatio: result.aspectRatio }, now);
    return c.json({ clip }, 201);
  });

  // #6 AI Case Study & Press Kit Builder
  app.post('/api/factory/press-kits', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, CreatePressKitBody);
    const now = clock.now();
    const id = newId();

    const kit = buildCaseStudyPressKit({
      title: body.title,
      customerName: body.customerName,
      industry: body.industry,
      challenge: body.challenge,
      solution: body.solution,
      metrics: body.metrics,
      quote: body.quote,
    });

    const row = await factoryRepo.createPressKit(db, {
      id,
      title: body.title,
      customerName: body.customerName,
      industry: body.industry,
      briefMarkdown: kit.briefMarkdown,
      carouselSlidesJson: kit.carouselSlides,
      coldEmailsJson: kit.coldEmails,
      battlecardMarkdown: kit.battlecardMarkdown,
      sourceVideoIdsJson: body.sourceVideoIds,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'factory.press_kit.create', 'press_kit', id, { customerName: body.customerName }, now);
    return c.json({ pressKit: row }, 201);
  });

  // #26 Living Proof Graph + #32 Automated Contradiction Detection
  app.post('/api/factory/proof-claims', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, CreateProofClaimBody);
    const now = clock.now();
    const id = newId();

    const claim = await factoryRepo.createProofClaim(
      db,
      {
        id,
        claimText: body.claimText,
        metricKey: body.metricKey.toLowerCase(),
        metricValue: body.metricValue,
        metricUnit: body.metricUnit,
        sourceKind: body.sourceKind,
        sourceId: body.sourceId,
        sourceLocator: body.sourceLocator,
        status: 'current',
        supersededById: null,
        verifiedAt: now,
        createdBy: user.id,
        createdAt: now,
      },
      body.linkTargets.map((t) => ({
        id: newId(),
        claimId: id,
        targetKind: t.targetKind,
        targetId: t.targetId,
        needsRefresh: false,
        createdAt: now,
      })),
    );

    const allClaims = await factoryRepo.listProofClaims(db);
    const existingConflicts = await factoryRepo.listContradictions(db);
    const existingPairs = new Set(
      existingConflicts.map((x) => [x.claimAId, x.claimBId].sort().join(':')),
    );

    const detected = detectClaimContradictions(allClaims);
    const newContradictions = [];
    for (const d of detected) {
      const pairKey = [d.claimAId, d.claimBId].sort().join(':');
      if (existingPairs.has(pairKey)) continue;
      existingPairs.add(pairKey);
      const created = await factoryRepo.createContradiction(db, {
        id: newId(),
        metricKey: d.metricKey,
        claimAId: d.claimAId,
        claimBId: d.claimBId,
        summary: d.summary,
        severity: d.severity,
        status: 'open',
        resolvedBy: null,
        resolvedAt: null,
        createdAt: now,
      });
      newContradictions.push(created);
    }

    await logAudit(c, 'factory.proof_claim.create', 'proof_claim', id, { metricKey: body.metricKey }, now);
    return c.json({ claim, newContradictions }, 201);
  });

  // #32 Resolve Contradiction + cascade Proof Graph refresh alerts (#26)
  app.post('/api/factory/contradictions/:id/resolve', async (c) => {
    const user = requireFactoryAccess(c);
    const id = idParam(c, 'id');
    const body = await parseJson(c, ResolveContradictionBody);
    const now = clock.now();
    const updated = await factoryRepo.resolveContradiction(db, id, {
      status: body.decision,
      resolvedBy: user.id,
      resolvedAt: now,
      winningClaimId: body.winningClaimId,
    });
    if (!updated) throw new AppError('not_found', 'Contradiction not found');
    await logAudit(c, 'factory.contradiction.resolve', 'knowledge_contradiction', id, { decision: body.decision }, now);
    return c.json({ contradiction: updated });
  });

  // #27 Multi-Language Localization & Dubbing Manifest
  app.post('/api/factory/localize', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, LocalizeAssetBody);
    const now = clock.now();
    const loc = buildLocalizedAsset({
      title: body.title,
      summary: body.summary,
      locale: body.locale,
    });

    const asset = await factoryRepo.upsertLocalizedAsset(db, {
      id: newId(),
      sourceKind: body.sourceKind,
      sourceId: body.sourceId,
      locale: body.locale,
      translatedTitle: loc.translatedTitle,
      translatedSummary: loc.translatedSummary,
      captionsVtt: loc.captionsVtt,
      dubbingManifestJson: loc.dubbingManifest as unknown as Record<string, unknown>,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'factory.localize.create', 'localized_asset', asset.id, { locale: body.locale }, now);
    return c.json({ asset }, 201);
  });

  // #28 Automated PII, Logo & Screen-Blur Redaction Track
  app.post('/api/factory/redactions', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, CreateRedactionTrackBody);
    const now = clock.now();
    const id = newId();
    const generated = buildRedactionTrack({ detections: body.detections });

    const track = await factoryRepo.createRedactionTrack(db, {
      id,
      videoId: body.videoId ?? null,
      title: body.title,
      status: 'draft',
      blurBoxesJson: generated.blurBoxes,
      audioBleepsJson: generated.audioBleeps,
      ffmpegFilterGraph: generated.ffmpegFilterGraph,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(
      c,
      'factory.redaction.create',
      'redaction_track',
      id,
      { blurBoxes: generated.blurBoxes.length, audioBleeps: generated.audioBleeps.length },
      now,
    );
    return c.json({ track }, 201);
  });

  // #29 Autonomous RFP & Security Questionnaire Solver
  app.post('/api/factory/rfp/solve', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, SolveRfpBody);
    const now = clock.now();
    const qId = newId();

    const parsedQuestions = parseRfpCsv(body.csvText);
    if (parsedQuestions.length === 0) {
      throw new AppError('validation', 'Provide at least one RFP or security question line');
    }

    const [companyFacts, proofClaims] = await Promise.all([
      facts.listFacts(db, { admin: true, sections: [] }),
      factoryRepo.listProofClaims(db),
    ]);

    const evidence = [
      ...companyFacts.map((f) => ({ id: f.id, title: f.subject, text: `${f.value} (${f.source})` })),
      ...proofClaims
        .filter((cl) => cl.status === 'current')
        .map((cl) => ({
          id: cl.id,
          title: `Proof Claim: ${cl.metricKey}`,
          text: `${cl.claimText} (${cl.metricValue}${cl.metricUnit})`,
        })),
    ];

    const solved = solveRfpQuestions(parsedQuestions, evidence);
    const answeredCount = solved.filter((r) => !r.needsReview).length;
    const redTeam = runBuyerRedTeamReview({
      accountName: body.accountName,
      proposalText: solved.map((r) => `${r.question} ${r.answer}`).join('\n'),
    });

    const questionnaire = await factoryRepo.createRfpQuestionnaire(
      db,
      {
        id: qId,
        title: body.title,
        accountName: body.accountName,
        framework: body.framework,
        totalRows: solved.length,
        answeredRows: answeredCount,
        redTeamJson: redTeam as unknown as Record<string, unknown>,
        createdBy: user.id,
        createdAt: now,
      },
      solved.map((r) => ({
        id: newId(),
        questionnaireId: qId,
        rowIndex: r.rowIndex,
        category: r.category,
        question: r.question,
        answer: r.answer,
        confidence: r.confidence,
        citationsJson: r.citations,
        needsReview: r.needsReview,
        createdAt: now,
      })),
    );

    await logAudit(c, 'factory.rfp.solve', 'rfp_questionnaire', qId, { totalRows: solved.length, answeredCount }, now);
    return c.json({ questionnaire, rows: solved, redTeam }, 201);
  });

  app.get('/api/factory/rfp/:id/rows', async (c) => {
    requireFactoryAccess(c);
    const id = idParam(c, 'id');
    const rows = await factoryRepo.listRfpRows(db, id);
    return c.json({ rows });
  });

  // #30 Standalone Council-powered Buyer Red-Team Reviewer
  app.post('/api/factory/red-team', async (c) => {
    requireFactoryAccess(c);
    const body = await parseJson(c, RunRedTeamBody);
    const report = runBuyerRedTeamReview({
      accountName: body.accountName,
      proposalText: body.proposalText,
      dealValueUsd: body.dealValueUsd,
    });
    return c.json({ report });
  });

  // #31 Sales Call Recording Ingest (Gong/Zoom/Teams/Meet)
  app.post('/api/factory/calls/ingest', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, IngestCallBody);
    const now = clock.now();
    const id = newId();
    const extracted = ingestSalesCallTranscript(body.transcriptText);

    const job = await factoryRepo.createCallIngest(db, {
      id,
      provider: body.provider,
      title: body.title,
      accountName: body.accountName,
      transcriptText: body.transcriptText,
      quotesJson: extracted.quotes,
      objectionsJson: extracted.objections,
      competitorsJson: extracted.competitors,
      painPointsJson: extracted.painPoints,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'factory.call.ingest', 'call_ingest_job', id, { provider: body.provider }, now);
    return c.json({ job }, 201);
  });

  // #33 Dynamic Story Remixing ("Smart Reels")
  app.post('/api/factory/story-reels', async (c) => {
    const user = requireFactoryAccess(c);
    const body = await parseJson(c, CreateStoryReelBody);
    const now = clock.now();
    const id = newId();
    const manifest = buildSmartReel(body.segments);
    const slug = `${slugifySegment(body.title, 'reel')}-${id.slice(-6).toLowerCase()}`;

    const reel = await factoryRepo.createStoryReel(db, {
      id,
      slug,
      title: body.title,
      persona: body.persona,
      introText: body.introText,
      outroText: body.outroText,
      segmentsJson: manifest.segments,
      totalDurationMs: manifest.totalDurationMs,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'factory.story_reel.create', 'story_reel', id, { segments: manifest.segments.length }, now);
    return c.json({ reel, cueSheetVtt: manifest.cueSheetVtt }, 201);
  });

  return app;
}
