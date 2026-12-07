import {
  detectOfficeFileType,
  previewOfficeDocument,
} from '@vision/cf/documents/office-preview';
import {
  AcceptDealRoomNdaBody,
  answerRoomQuestion,
  AppError,
  AskDealRoomBody,
  buildCfoBusinessCaseMarkdown,
  computeRoiScenario,
  CreateAnnotationBody,
  decryptShareToken,
  newId,
  RecordDwellBody,
  SaveRoiScenarioBody,
  sha256Hex,
  UpdateMilestoneBody,
  UpdateRoomSyncBody,
  type RoiInputs,
  type RoiOutputs,
  type RoomConciergeSource,
} from '@vision/core';
import {
  dealRoomsRepo,
  documents,
  facts,
  personalizedLandingsRepo,
  recordAudit,
  schema,
} from '@vision/db';
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import type { AppDeps } from '../deps.js';
import type { AppEnv } from '../types.js';
import { idParam, parseJson } from '../validate.js';

/**
 * Public Unified Deal Room API (`/api/public/rooms/:token/*`) (#11-#18).
 * Combines Screening Videos, Multi-File Documents (with mandoc Office preview),
 * Personalized Landing blocks, Mutual Action Plan, Clickwrap NDA Gate,
 * Async Rep Video Intro Bubble, Persisted ROI + CFO Business Case,
 * Threaded Annotations + Consent-Gated Dwell, Co-Browse Sync, and Ask-This-Room Concierge.
 */
export function publicDealRoomRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config, storage } = deps;

  async function resolveActiveRoom(c: Context<AppEnv>) {
    const rawToken = (c.req.param('token') ?? '').trim();
    if (!rawToken) throw new AppError('not_found', 'Deal room not found');
    const hash = await sha256Hex(rawToken);
    const room = await dealRoomsRepo.findByTokenHash(db, hash);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    const now = clock.now();
    if (room.revokedAt || (room.expiresAt && room.expiresAt < now)) {
      throw new AppError('gone', 'This Deal Room link has expired or been revoked');
    }
    return { room, rawToken };
  }

  async function loadRoomArtifacts(room: NonNullable<Awaited<ReturnType<typeof dealRoomsRepo.findByTokenHash>>>) {
    let screeningUrl: string | null = null;
    let attachedVideos: Array<{ id: string; title: string; summary: string | null }> = [];
    if (room.shareId) {
      const shareRows = await db
        .select()
        .from(schema.shares)
        .where(eq(schema.shares.id, room.shareId))
        .limit(1);
      const shareRow = shareRows[0];
      if (shareRow?.tokenEnc && config.secrets.shareLinkKey) {
        try {
          const t = await decryptShareToken(config.secrets.shareLinkKey, shareRow.tokenEnc);
          screeningUrl = `/s/${t}`;
        } catch {
          screeningUrl = null;
        }
      }
      const shareVideoRows = await db
        .select({ videoId: schema.shareItems.videoId })
        .from(schema.shareItems)
        .where(eq(schema.shareItems.shareId, room.shareId));
      const shareVideos = shareVideoRows.map((r) => r.videoId);
      if (shareVideos.length > 0) {
        const videoRows = await db
          .select({ id: schema.videos.id, title: schema.videos.title })
          .from(schema.videos)
          .where(eq(schema.videos.status, 'published'));
        const wanted = new Set(shareVideos);
        attachedVideos = videoRows
          .filter((v) => wanted.has(v.id))
          .map((v) => ({ id: v.id, title: v.title, summary: null }));
      }
    }

    let documentShareUrl: string | null = null;
    let attachedDocs: Array<{
      id: string;
      filename: string;
      contentType: string;
      sizeBytes: number;
      officePreviewable: boolean;
    }> = [];
    if (room.documentShareId) {
      const docShareRows = await db
        .select()
        .from(schema.documentShares)
        .where(eq(schema.documentShares.id, room.documentShareId))
        .limit(1);
      const docShareRow = docShareRows[0];
      if (docShareRow && config.secrets.shareLinkKey) {
        try {
          const t = await decryptShareToken(config.secrets.shareLinkKey, docShareRow.tokenEnc);
          documentShareUrl = `/files/${t}`;
        } catch {
          documentShareUrl = null;
        }
      }
      const docRows = await documents.listDocumentsByShareId(db, room.documentShareId);
      attachedDocs = docRows.map((d) => ({
        id: d.id,
        filename: d.filename,
        contentType: d.contentType,
        sizeBytes: d.sizeBytes,
        officePreviewable:
          detectOfficeFileType(d.filename, d.contentType) !== null ||
          d.contentType.startsWith('text/'),
      }));
    }

    let landingSlug: string | null = null;
    if (room.landingId) {
      const landing = await personalizedLandingsRepo.findById(db, room.landingId);
      if (landing?.status === 'published') landingSlug = landing.slug;
    }

    return { screeningUrl, attachedVideos, documentShareUrl, attachedDocs, landingSlug };
  }

  // ---------------------------------------------------------------- Room Overview (#11)
  app.get('/api/public/rooms/:token', async (c) => {
    const { room, rawToken } = await resolveActiveRoom(c);
    const viewerEmail = (c.req.query('email') ?? '').trim().toLowerCase();

    let ndaAccepted = !room.requireNda;
    if (room.requireNda && viewerEmail) {
      const agreement = await dealRoomsRepo.findAgreement(db, room.id, viewerEmail, room.ndaVersion);
      ndaAccepted = Boolean(agreement);
    }

    if (room.requireNda && !ndaAccepted) {
      return c.json({
        locked: true,
        reason: 'nda_required',
        room: {
          id: room.id,
          title: room.title,
          accountName: room.accountName,
          welcomeMessage: room.welcomeMessage,
          requireNda: true,
          ndaTitle: room.ndaTitle,
          ndaBody: room.ndaBody,
          ndaVersion: room.ndaVersion,
        },
      });
    }

    const [artifacts, milestones, roiScenarios, annotations, sync] = await Promise.all([
      loadRoomArtifacts(room),
      dealRoomsRepo.listMilestones(db, room.id),
      dealRoomsRepo.listRoiScenarios(db, room.id),
      dealRoomsRepo.listAnnotations(db, room.id),
      dealRoomsRepo.getSyncState(db, room.id),
    ]);

    return c.json({
      locked: false,
      room: {
        id: room.id,
        slug: room.slug,
        title: room.title,
        accountName: room.accountName,
        accountDomain: room.accountDomain,
        welcomeMessage: room.welcomeMessage,
        requireNda: room.requireNda,
        ndaVersion: room.ndaVersion,
        hasIntroVideo: Boolean(room.introVideoKey),
        introVideoUrl: room.introVideoKey
          ? `/api/public/rooms/${encodeURIComponent(rawToken)}/intro`
          : null,
        introCaption: room.introCaption,
        expiresAt: room.expiresAt,
      },
      ...artifacts,
      milestones,
      roiScenarios,
      annotations,
      sync,
    });
  });

  // ---------------------------------------------------------------- Clickwrap NDA Accept (#18)
  app.post('/api/public/rooms/:token/nda/accept', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const body = await parseJson(c, AcceptDealRoomNdaBody);
    const now = clock.now();
    const email = body.signerEmail.toLowerCase();
    const agreement = await dealRoomsRepo.recordAgreement(db, {
      id: newId(),
      roomId: room.id,
      signerEmail: email,
      signerName: body.signerName,
      ndaVersion: room.ndaVersion,
      ipPrefix: c.var.ipPrefix,
      acceptedAt: now,
    });
    await recordAudit(db, {
      actorType: 'viewer',
      actorId: email,
      action: 'deal_room.nda_accept',
      targetType: 'deal_room',
      targetId: room.id,
      metadata: { signerName: body.signerName, ndaVersion: room.ndaVersion },
      ipPrefix: c.var.ipPrefix,
      at: now,
    });
    return c.json({ accepted: true, agreement }, 201);
  });

  // ---------------------------------------------------------------- Async Rep Intro Stream (#14)
  app.get('/api/public/rooms/:token/intro', async (c) => {
    const { room } = await resolveActiveRoom(c);
    if (!room.introVideoKey) throw new AppError('not_found', 'No intro video attached');
    const obj = await storage.get(room.introVideoKey);
    if (!obj) throw new AppError('not_found', 'Intro video unavailable');
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': room.introVideoMime ?? 'video/webm',
        'Cache-Control': 'private, max-age=300',
      },
    });
  });

  // ---------------------------------------------------------------- Inline Office / Text Preview (#17 via mandoc)
  app.get('/api/public/rooms/:token/documents/:docId/preview', async (c) => {
    const { room } = await resolveActiveRoom(c);
    if (!room.documentShareId) throw new AppError('not_found', 'No documents attached to this room');
    const docId = idParam(c, 'docId');
    const docRows = await documents.listDocumentsByShareId(db, room.documentShareId);
    const doc = docRows.find((d) => d.id === docId);
    if (!doc) throw new AppError('not_found', 'Document not found in this room');

    const obj = await storage.get(doc.r2Key);
    if (!obj) throw new AppError('not_found', 'Document content unavailable');
    const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());

    const officeType = detectOfficeFileType(doc.filename, doc.contentType);
    if (officeType) {
      const preview = await previewOfficeDocument(bytes, officeType);
      if (!preview) throw new AppError('validation', 'Could not extract inline Office preview');
      return c.json({ filename: doc.filename, preview });
    }

    if (doc.contentType.startsWith('text/') || /\.(md|txt|csv|json)$/i.test(doc.filename)) {
      const text = new TextDecoder('utf-8').decode(bytes.slice(0, 64_000));
      return c.json({
        filename: doc.filename,
        preview: { kind: 'text', text },
      });
    }

    throw new AppError('validation', 'Inline preview is available for DOCX, PPTX, XLSX, and text files');
  });

  // ---------------------------------------------------------------- Ask This Room Concierge (#13)
  app.post('/api/public/rooms/:token/ask', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const body = await parseJson(c, AskDealRoomBody);
    const [artifacts, milestones, allFacts] = await Promise.all([
      loadRoomArtifacts(room),
      dealRoomsRepo.listMilestones(db, room.id),
      facts.listFacts(db, { admin: true, sections: [] }),
    ]);

    const sources: RoomConciergeSource[] = [];
    for (const v of artifacts.attachedVideos) {
      sources.push({
        kind: 'video_chapter',
        id: v.id,
        title: v.title,
        locator: 'Attached video',
        text: `${v.title} ${v.summary ?? ''}`,
      });
    }
    for (const d of artifacts.attachedDocs) {
      sources.push({
        kind: 'document',
        id: d.id,
        title: d.filename,
        locator: `${Math.max(1, Math.round(d.sizeBytes / 1024))} KB file`,
        text: `${d.filename} (${d.contentType})`,
      });
    }
    for (const [idx, m] of milestones.entries()) {
      sources.push({
        kind: 'milestone',
        id: m.id,
        title: m.title,
        locator: `MAP Step ${idx + 1}`,
        text: `${m.title}. Owner: ${m.ownerName || m.ownerSide}. Status: ${m.status}. Due: ${m.dueDate ?? 'TBD'}.`,
      });
    }
    if (room.welcomeMessage) {
      sources.push({
        kind: 'company_fact',
        id: room.id,
        title: room.title,
        locator: 'Room brief',
        text: room.welcomeMessage,
      });
    }
    for (const f of allFacts.slice(0, 12)) {
      sources.push({
        kind: 'company_fact',
        id: f.id,
        title: f.subject,
        locator: f.source || 'Verified company fact',
        text: `${f.subject}: ${f.value}`,
      });
    }

    const result = answerRoomQuestion(body.question, sources);
    await dealRoomsRepo.recordConciergeLog(db, {
      id: newId(),
      roomId: room.id,
      viewerEmail: body.viewerEmail?.toLowerCase() ?? '',
      question: body.question,
      answer: result.answer,
      citationsJson: result.citations,
      createdAt: clock.now(),
    });

    return c.json(result);
  });

  // ---------------------------------------------------------------- Buyer Milestone Update (#12)
  app.patch('/api/public/rooms/:token/milestones/:milestoneId', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const milestoneId = idParam(c, 'milestoneId');
    const body = await parseJson(c, UpdateMilestoneBody);
    await dealRoomsRepo.updateMilestone(db, room.id, milestoneId, {
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.ownerName !== undefined ? { ownerName: body.ownerName } : {}),
      ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      updatedAt: clock.now(),
    });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- Persisted ROI + CFO Export (#16)
  app.post('/api/public/rooms/:token/roi', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const body = await parseJson(c, SaveRoiScenarioBody);
    const inputs: RoiInputs = {
      teamSize: body.teamSize,
      hourlyCostUsd: body.hourlyCostUsd,
      hoursSavedPerWeekPerPerson: body.hoursSavedPerWeekPerPerson,
      annualSoftwareCostUsd: body.annualSoftwareCostUsd,
      implementationCostUsd: body.implementationCostUsd,
      adoptionRatePct: body.adoptionRatePct,
    };
    const outputs = computeRoiScenario(inputs);
    const now = clock.now();
    const scenario = await dealRoomsRepo.createRoiScenario(db, {
      id: newId(),
      roomId: room.id,
      authorEmail: body.authorEmail?.toLowerCase() ?? '',
      name: body.name,
      inputsJson: inputs as unknown as Record<string, unknown>,
      outputsJson: outputs as unknown as Record<string, unknown>,
      createdAt: now,
      updatedAt: now,
    });
    return c.json({ scenario, outputs }, 201);
  });

  app.get('/api/public/rooms/:token/roi/:scenarioId/cfo-brief', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const scenarioId = idParam(c, 'scenarioId');
    const scenario = await dealRoomsRepo.findRoiScenario(db, room.id, scenarioId);
    if (!scenario) throw new AppError('not_found', 'ROI scenario not found');
    const artifacts = await loadRoomArtifacts(room);
    const markdown = buildCfoBusinessCaseMarkdown({
      accountName: room.accountName,
      roomTitle: room.title,
      scenarioName: scenario.name,
      inputs: scenario.inputsJson as unknown as RoiInputs,
      outputs: scenario.outputsJson as unknown as RoiOutputs,
      proofCitations: artifacts.attachedVideos.map((v) => ({
        title: v.title,
        detail: v.summary ?? 'Verified customer story attached to this Deal Room',
      })),
    });
    return c.text(markdown, 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="cfo-business-case-${room.slug}.md"`,
    });
  });

  // ---------------------------------------------------------------- Annotations & Consent-Gated Dwell (#17)
  app.post('/api/public/rooms/:token/annotations', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const body = await parseJson(c, CreateAnnotationBody);
    const annotation = await dealRoomsRepo.createAnnotation(db, {
      id: newId(),
      roomId: room.id,
      targetKind: body.targetKind,
      targetId: body.targetId,
      anchorLabel: body.anchorLabel,
      authorEmail: body.authorEmail?.toLowerCase() ?? '',
      authorName: body.authorName,
      body: body.body,
      resolved: false,
      createdAt: clock.now(),
    });
    return c.json({ annotation }, 201);
  });

  app.post('/api/public/rooms/:token/dwell', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const body = await parseJson(c, RecordDwellBody);
    // Consent-first invariant: store zero dwell telemetry unless the buyer explicitly allowed analytics.
    if (!body.analyticsConsent) {
      return c.json({ stored: false });
    }
    await dealRoomsRepo.recordDwellEvent(db, {
      id: newId(),
      roomId: room.id,
      viewerEmail: body.viewerEmail?.toLowerCase() ?? '',
      documentId: body.documentId,
      pageNumber: body.pageNumber,
      dwellMs: body.dwellMs,
      createdAt: clock.now(),
    });
    return c.json({ stored: true }, 201);
  });

  // ---------------------------------------------------------------- Live Co-Browse Sync (#15)
  app.get('/api/public/rooms/:token/sync', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const sync = await dealRoomsRepo.getSyncState(db, room.id);
    return c.json({ sync });
  });

  app.put('/api/public/rooms/:token/sync', async (c) => {
    const { room } = await resolveActiveRoom(c);
    const body = await parseJson(c, UpdateRoomSyncBody);
    const sync = await dealRoomsRepo.upsertSyncState(db, {
      roomId: room.id,
      hostEmail: body.hostEmail,
      activeTab: body.activeTab,
      activeVideoId: body.activeVideoId ?? null,
      videoTimeSec: body.videoTimeSec,
      videoPlaying: body.videoPlaying,
      activeDocId: body.activeDocId ?? null,
      activeDocPage: body.activeDocPage,
      activeRoiScenarioId: body.activeRoiScenarioId ?? null,
      updatedAt: clock.now(),
    });
    return c.json({ sync });
  });

  return app;
}
