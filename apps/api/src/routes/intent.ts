import {
  AppError,
  buildBuyingCommitteeGraph,
  buildCrmOutboundPatch,
  buildDropOffHeatmap,
  buildSlackAlertPayload,
  buildTeamsAlertPayload,
  computeContentAttribution,
  CreateAlertRuleBody,
  CreateCrmConnectionBody,
  CreateDealOutcomeBody,
  CRM_PROVIDERS,
  DEFAULT_NDA_BODY,
  DEFAULT_NDA_TITLE,
  encryptShareToken,
  formatNdaVersion,
  hasSection,
  newId,
  normalizeDomain,
  randomToken,
  ReviewAccessRenewalBody,
  sha256Hex,
  shouldAutoCreateDealRoom,
  slugifySegment,
  SyncCrmDealBody,
} from '@vision/core';
import { dealRoomsRepo, intentRepo, recordAudit } from '@vision/db';
import { Hono, type Context } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv, StaffUser } from '../types.js';
import { idParam, parseJson } from '../validate.js';

function requireIntentAccess(c: Context<AppEnv>): StaffUser {
  const user = currentUser(c);
  if (
    !hasSection(user.sections, 'bid') &&
    !hasSection(user.sections, 'shares') &&
    !hasSection(user.sections, 'platform.admin')
  ) {
    throw new AppError('forbidden', 'Intent & RevOps access requires Bid, Shares, or Admin permissions');
  }
  return user;
}

export function intentRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config, mailer } = deps;

  app.use('/api/intent/*', requireUser);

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

  app.get('/api/intent/overview', async (c) => {
    requireIntentAccess(c);
    const now = clock.now();
    const [
      accountSignals,
      connections,
      syncRecords,
      alertRules,
      signalEvents,
      outcomes,
      renewals,
      rawBuckets,
    ] = await Promise.all([
      intentRepo.gatherAccountSignals(db),
      intentRepo.listCrmConnections(db),
      intentRepo.listCrmSyncRecords(db),
      intentRepo.listAlertRules(db),
      intentRepo.listSignalEvents(db, 40),
      intentRepo.listDealOutcomes(db),
      intentRepo.listAccessRenewals(db),
      intentRepo.gatherHeatmapBuckets(db),
    ]);

    const committees = accountSignals
      .map((acc) =>
        buildBuyingCommitteeGraph(
          acc.domain,
          acc.accountName,
          acc.signals,
          {
            ndaSignedCount: acc.ndaSignedCount,
            roiScenariosCount: acc.roiScenariosCount,
            milestonesDone: acc.milestonesDone,
            milestonesTotal: acc.milestonesTotal,
            conciergeQuestions: acc.conciergeQuestions,
            documentDownloads: acc.documentDownloads,
          },
          now,
        ),
      )
      .sort((a, b) => b.heat.score - a.heat.score);

    const attribution = computeContentAttribution(
      outcomes.map((o) => ({
        id: o.id,
        status: o.status,
        amountUsd: o.amountUsd,
        cycleDays: o.cycleDays,
        assetIds: [
          ...(o.videoIdsJson ?? []).map((id) => `video:${id}`),
          ...(o.documentIdsJson ?? []).map((id) => `doc:${id}`),
          ...(o.dealRoomId ? [`room:${o.dealRoomId}`] : []),
          ...(o.landingId ? [`landing:${o.landingId}`] : []),
        ],
      })),
    );

    const heatmap = buildDropOffHeatmap(rawBuckets);

    return c.json({
      committees,
      connections,
      syncRecords,
      alertRules,
      signalEvents,
      outcomes,
      attribution,
      heatmap,
      renewals,
      providers: Object.values(CRM_PROVIDERS),
    });
  });

  app.post('/api/intent/crm/connections', async (c) => {
    const user = requireIntentAccess(c);
    const body = await parseJson(c, CreateCrmConnectionBody);
    const now = clock.now();
    const id = newId();
    const meta = CRM_PROVIDERS[body.provider];

    const row = await intentRepo.createCrmConnection(db, {
      id,
      provider: body.provider,
      name: body.name,
      instanceUrl: body.instanceUrl,
      status: 'connected',
      autoCreateRoomStagesJson:
        body.autoCreateRoomStages.length > 0
          ? body.autoCreateRoomStages
          : meta.defaultStagesForAutoRoom,
      fieldMappingsJson: { ...meta.defaultFieldMappings, ...body.fieldMappings },
      lastSyncedAt: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });

    await logAudit(c, 'intent.crm.connect', 'crm_connection', id, { provider: body.provider }, now);
    return c.json({ connection: row }, 201);
  });

  app.delete('/api/intent/crm/connections/:id', async (c) => {
    requireIntentAccess(c);
    const id = idParam(c, 'id');
    await intentRepo.deleteCrmConnection(db, id);
    return c.json({ ok: true });
  });

  app.post('/api/intent/crm/sync', async (c) => {
    const user = requireIntentAccess(c);
    const body = await parseJson(c, SyncCrmDealBody);
    const conn = await intentRepo.getCrmConnection(db, body.connectionId);
    if (!conn) throw new AppError('not_found', 'CRM connection not found');

    const now = clock.now();
    const domain = body.accountDomain ? (normalizeDomain(body.accountDomain) ?? body.accountDomain.toLowerCase()) : '';

    // Compute live committee & Deal Heat for this account if signals exist
    const allSignals = await intentRepo.gatherAccountSignals(db);
    const matchedAcc = allSignals.find(
      (a) => (domain && a.domain === domain) || a.accountName.toLowerCase() === body.accountName.toLowerCase(),
    );
    const committee = matchedAcc
      ? buildBuyingCommitteeGraph(
          matchedAcc.domain,
          matchedAcc.accountName,
          matchedAcc.signals,
          {
            ndaSignedCount: matchedAcc.ndaSignedCount,
            roiScenariosCount: matchedAcc.roiScenariosCount,
            milestonesDone: matchedAcc.milestonesDone,
            milestonesTotal: matchedAcc.milestonesTotal,
            conciergeQuestions: matchedAcc.conciergeQuestions,
            documentDownloads: matchedAcc.documentDownloads,
          },
          now,
        )
      : null;
    const heatScore = committee?.heat.score ?? 35;

    // Auto-provision a Digital Deal Room when CRM stage matches configured stages (#22)
    let dealRoomId: string | null = null;
    let dealRoomUrl: string | null = null;
    if (shouldAutoCreateDealRoom(body.stage, conn.autoCreateRoomStagesJson ?? [])) {
      const existingRooms = await dealRoomsRepo.listRooms(db);
      const found = existingRooms.find(
        (r) =>
          (domain && r.accountDomain === domain) ||
          r.accountName.toLowerCase() === body.accountName.toLowerCase(),
      );
      if (found) {
        dealRoomId = found.id;
        dealRoomUrl = `${config.appOrigin}/room/${found.slug}`;
      } else if (config.secrets.shareLinkKey) {
        const roomId = newId();
        const rawToken = randomToken(18);
        const tokenHash = await sha256Hex(rawToken);
        const tokenEnc = await encryptShareToken(config.secrets.shareLinkKey, rawToken);
        const slug = `${slugifySegment(body.accountName, 'deal')}-${roomId.slice(-6).toLowerCase()}`;
        await dealRoomsRepo.createRoom(
          db,
          {
            id: roomId,
            slug,
            tokenHash,
            tokenEnc,
            title: `${body.accountName} — ${body.stage} Deal Room`,
            accountName: body.accountName,
            accountDomain: domain,
            welcomeMessage: `Auto-provisioned from ${CRM_PROVIDERS[conn.provider].displayName} (${body.externalDealId}).`,
            accessMode: 'public',
            requireNda: false,
            ndaTitle: DEFAULT_NDA_TITLE,
            ndaBody: DEFAULT_NDA_BODY,
            ndaVersion: formatNdaVersion('v1.0'),
            landingId: null,
            bidId: null,
            shareId: null,
            documentShareId: null,
            introVideoKey: null,
            introVideoMime: null,
            introCaption: '',
            expiresAt: null,
            revokedAt: null,
            createdBy: user.id,
            createdAt: now,
            updatedAt: now,
          },
          [
            {
              id: newId(),
              roomId,
              title: `${body.stage} Alignment & Stakeholder Sign-Off`,
              ownerSide: 'joint',
              ownerName: 'Joint Deal Team',
              dueDate: null,
              status: 'in_progress',
              linkedArtifactUrl: null,
              position: 0,
              createdAt: now,
              updatedAt: now,
            },
          ],
        );
        dealRoomId = roomId;
        dealRoomUrl = `${config.appOrigin}/room/${rawToken}`;
      }
    }

    const record = await intentRepo.upsertCrmSyncRecord(db, {
      id: newId(),
      connectionId: conn.id,
      direction: 'bidirectional',
      externalDealId: body.externalDealId,
      accountName: body.accountName,
      accountDomain: domain,
      stage: body.stage,
      amountUsd: body.amountUsd,
      dealRoomId,
      heatScore,
      lastPushedAt: now,
    });
    await intentRepo.touchCrmConnectionSync(db, conn.id, now);

    const outboundPatch = buildCrmOutboundPatch({
      provider: conn.provider,
      fieldMappings: conn.fieldMappingsJson ?? {},
      heatScore,
      dealRoomUrl,
      committeeCount: committee?.members.length ?? 0,
      championEmail: committee?.championEmail ?? null,
    });

    await logAudit(
      c,
      'intent.crm.sync',
      'crm_sync_record',
      record.id,
      { provider: conn.provider, externalDealId: body.externalDealId, autoRoomCreated: Boolean(dealRoomId) },
      now,
    );

    return c.json({
      record,
      dealRoomUrl,
      outboundPatch,
    });
  });

  app.post('/api/intent/alerts/rules', async (c) => {
    const user = requireIntentAccess(c);
    const body = await parseJson(c, CreateAlertRuleBody);
    const now = clock.now();
    const id = newId();
    const rule = await intentRepo.createAlertRule(db, {
      id,
      name: body.name,
      channel: body.channel,
      destination: body.destination,
      triggerKind: body.triggerKind,
      minHeatScore: body.minHeatScore,
      enabled: true,
      createdBy: user.id,
      createdAt: now,
    });
    await logAudit(c, 'intent.alert_rule.create', 'gtm_alert_rule', id, { channel: body.channel }, now);
    return c.json({ rule }, 201);
  });

  app.delete('/api/intent/alerts/rules/:id', async (c) => {
    requireIntentAccess(c);
    const id = idParam(c, 'id');
    await intentRepo.deleteAlertRule(db, id);
    await logAudit(c, 'intent.alert_rule.delete', 'gtm_alert_rule', id);
    return c.json({ ok: true });
  });

  app.post('/api/intent/alerts/rules/:id/test', async (c) => {
    requireIntentAccess(c);
    const id = idParam(c, 'id');
    const rules = await intentRepo.listAlertRules(db);
    const rule = rules.find((r) => r.id === id);
    if (!rule) throw new AppError('not_found', 'Alert rule not found');

    const now = clock.now();
    const signalInput = {
      accountName: 'Sample Account',
      accountDomain: 'sample.example',
      signalKind: rule.triggerKind,
      summary: `Test alert for rule "${rule.name}" (${rule.triggerKind})`,
      heatScore: Math.max(rule.minHeatScore, 82),
      recommendedAction: 'Follow up with buying committee champion.',
      roomUrl: `${config.appOrigin}/deal-rooms`,
    };

    const payload =
      rule.channel === 'slack'
        ? buildSlackAlertPayload(signalInput)
        : rule.channel === 'teams'
          ? buildTeamsAlertPayload(signalInput)
          : { event: rule.triggerKind, ...signalInput };

    if (rule.channel === 'email' && rule.destination.includes('@')) {
      const text = `${signalInput.summary}\nNext action: ${signalInput.recommendedAction}`;
      await mailer.send({
        to: rule.destination,
        subject: `[Elephant Signal] ${signalInput.accountName} (Heat ${signalInput.heatScore}/100)`,
        text,
        html: `<p>${signalInput.summary}</p><p><strong>Next action:</strong> ${signalInput.recommendedAction}</p>`,
      });
    }

    const event = await intentRepo.recordSignalEvent(db, {
      id: newId(),
      ruleId: rule.id,
      accountDomain: signalInput.accountDomain,
      signalKind: rule.triggerKind,
      summary: signalInput.summary,
      heatScore: signalInput.heatScore,
      payloadJson: payload,
      dispatchedAt: now,
    });

    await logAudit(c, 'intent.alert.dispatch', 'gtm_signal_event', event.id, { channel: rule.channel }, now);
    return c.json({ event, payload });
  });

  app.post('/api/intent/outcomes', async (c) => {
    const user = requireIntentAccess(c);
    const body = await parseJson(c, CreateDealOutcomeBody);
    const now = clock.now();
    const id = newId();
    const domain = body.accountDomain ? (normalizeDomain(body.accountDomain) ?? body.accountDomain.toLowerCase()) : '';

    const outcome = await intentRepo.createDealOutcome(db, {
      id,
      accountName: body.accountName,
      accountDomain: domain,
      status: body.status,
      amountUsd: body.amountUsd,
      cycleDays: body.cycleDays,
      videoIdsJson: body.videoIds,
      documentIdsJson: body.documentIds,
      dealRoomId: body.dealRoomId ?? null,
      landingId: body.landingId ?? null,
      closedAt: body.status === 'open' ? null : now,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'intent.outcome.create', 'deal_outcome', id, { status: body.status, amountUsd: body.amountUsd }, now);
    return c.json({ outcome }, 201);
  });

  app.get('/api/intent/heatmaps', async (c) => {
    requireIntentAccess(c);
    const roomId = c.req.query('roomId');
    const raw = await intentRepo.gatherHeatmapBuckets(db, roomId || undefined);
    return c.json({ buckets: buildDropOffHeatmap(raw) });
  });

  app.post('/api/intent/renewals/:id/review', async (c) => {
    const user = requireIntentAccess(c);
    const id = idParam(c, 'id');
    const body = await parseJson(c, ReviewAccessRenewalBody);
    const now = clock.now();
    const updated = await intentRepo.reviewAccessRenewal(db, id, {
      status: body.decision,
      extendedDays: body.decision === 'approved' ? body.extendDays : null,
      reviewedBy: user.id,
      reviewedAt: now,
    });
    if (!updated) throw new AppError('not_found', 'Access renewal request not found');

    if (body.decision === 'approved') {
      const greeting = updated.requesterName || 'there';
      await mailer.send({
        to: updated.requesterEmail,
        subject: 'Your Elephant access has been renewed',
        text: `Hi ${greeting},\n\nYour access to ${updated.targetKind} (${updated.targetId}) has been extended by ${body.extendDays} days.`,
        html: `<p>Hi ${greeting},</p><p>Your access to <strong>${updated.targetKind}</strong> has been extended by ${body.extendDays} days.</p>`,
      });
    }

    await logAudit(
      c,
      'intent.renewal.review',
      'access_renewal_request',
      id,
      { decision: body.decision, extendDays: body.extendDays },
      now,
    );
    return c.json({ renewal: updated });
  });

  return app;
}
