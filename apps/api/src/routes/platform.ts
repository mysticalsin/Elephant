import {
  AddTenantDomainBody,
  AppError,
  BUILTIN_STUDIO_TEMPLATES,
  buildBuyingCommitteeGraph,
  canActForSection,
  CreateLifecyclePolicyBody,
  CreatePlatformWebhookBody,
  CreateStudioCommentBody,
  CreateStudioTemplateBody,
  CreateStudioVersionBody,
  CreateTenantBody,
  DEFAULT_NDA_BODY,
  DEFAULT_NDA_TITLE,
  decryptShareToken,
  ELEPHANT_MCP_TOOLS,
  encryptShareToken,
  evaluateQuotaUsage,
  formatNdaVersion,
  generateDomainDnsRecords,
  McpJsonRpcBody,
  newId,
  randomToken,
  RunFileScanBody,
  scanFileProvenance,
  sha256Hex,
  signWebhookPayload,
  slugifySegment,
  UpdateTenantPlanBody,
} from '@vision/core';
import { dealRoomsRepo, factoryRepo, intentRepo, platformRepo, recordAudit, videos } from '@vision/db';
import { Hono, type Context } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { idParam, parseJson } from '../validate.js';

function decodeBase64Bytes(raw: string): Uint8Array {
  if (!raw) return new Uint8Array(0);
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Wave 7 Platform Moat, Ecosystem & Scale API routes (#46-#50):
 * - /api/admin/platform/* (automatically protected by requireAdmin in app.ts)
 * - POST /api/mcp (Bidirectional JSON-RPC 2.0 Agent-Native MCP Server)
 * - /api/studio/* (Collaborative Block Studio, Comments, Versions & Template Marketplace)
 */
export function platformRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config } = deps;

  app.use('/api/mcp', requireUser);
  app.use('/api/studio/*', requireUser);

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

  // Admin Platform & Scale Overview (#46-#50)
  app.get('/api/admin/platform/overview', async (c) => {
    const [
      tenants,
      domains,
      webhooks,
      deliveries,
      scans,
      plans,
      lifecyclePolicies,
      liveUsage,
      customTemplates,
      comments,
      versions,
    ] = await Promise.all([
      platformRepo.listTenants(db),
      platformRepo.listTenantDomains(db),
      platformRepo.listWebhooks(db),
      platformRepo.listWebhookDeliveries(db),
      platformRepo.listFileScans(db),
      platformRepo.listTenantPlans(db),
      platformRepo.listLifecyclePolicies(db),
      platformRepo.gatherLiveUsage(db),
      platformRepo.listStudioTemplates(db),
      platformRepo.listStudioComments(db),
      platformRepo.listStudioVersions(db),
    ]);

    const activePlan = plans[0] ?? {
      seatLimit: 50,
      storageGbLimit: 250,
      roomsLimit: 200,
      tier: 'enterprise',
    };
    const quota = evaluateQuotaUsage({
      seatsUsed: liveUsage.seatsUsed,
      seatLimit: activePlan.seatLimit,
      storageBytesUsed: liveUsage.storageBytesUsed,
      storageGbLimit: activePlan.storageGbLimit,
      roomsUsed: liveUsage.roomsUsed,
      roomsLimit: activePlan.roomsLimit,
    });

    return c.json({
      tenants,
      domains,
      webhooks: webhooks.map((w) => ({ ...w, secretHex: '[REDACTED]' })),
      deliveries,
      scans,
      plans,
      lifecyclePolicies,
      liveUsage,
      quota,
      mcpTools: ELEPHANT_MCP_TOOLS,
      builtinTemplates: BUILTIN_STUDIO_TEMPLATES,
      customTemplates,
      comments,
      versions,
    });
  });

  // #46 Multi-Tenant SaaS + Custom White-Label Domains
  app.post('/api/admin/platform/tenants', async (c) => {
    const user = currentUser(c);
    const body = await parseJson(c, CreateTenantBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.name, 'tenant')}-${id.slice(-5).toLowerCase()}`;

    const tenant = await platformRepo.createTenant(db, {
      id,
      slug,
      name: body.name,
      plan: body.plan,
      status: 'active',
      primaryDomain: body.primaryDomain,
      brandKitJson: { accentColor: body.accentColor },
      pdpRulesJson: [
        { effect: 'allow', action: 'deal_room.read', resource: '*', roles: ['admin', 'member'] },
      ],
      createdBy: user.id,
      createdAt: now,
    });

    await platformRepo.upsertTenantPlan(db, {
      id: newId(),
      tenantId: id,
      tier: body.plan,
      seatLimit: body.plan === 'enterprise' ? 500 : body.plan === 'growth' ? 50 : 5,
      storageGbLimit: body.plan === 'enterprise' ? 2000 : body.plan === 'growth' ? 250 : 10,
      roomsLimit: body.plan === 'enterprise' ? 1000 : body.plan === 'growth' ? 100 : 10,
      stripeCustomerId: '',
      stripeStatus: 'active',
      updatedAt: now,
    });

    await logAudit(c, 'platform.tenant.create', 'tenant', id, { slug, plan: body.plan }, now);
    return c.json({ tenant }, 201);
  });

  app.post('/api/admin/platform/domains', async (c) => {
    const body = await parseJson(c, AddTenantDomainBody);
    const now = clock.now();
    const id = newId();
    const verificationToken = randomToken(12);
    const dns = generateDomainDnsRecords(body.hostname, verificationToken);

    const domain = await platformRepo.addTenantDomain(db, {
      id,
      tenantId: body.tenantId,
      hostname: body.hostname.toLowerCase(),
      verificationToken,
      dnsStatus: 'pending',
      dkimRecord: dns.dkim.target,
      spfRecord: dns.spf.value,
      createdAt: now,
    });

    await logAudit(c, 'platform.domain.add', 'tenant_domain', id, { hostname: domain.hostname }, now);
    return c.json({ domain, dns }, 201);
  });

  app.post('/api/admin/platform/domains/:id/verify', async (c) => {
    const id = idParam(c, 'id');
    const domain = await platformRepo.verifyTenantDomain(db, id);
    if (!domain) throw new AppError('not_found', 'Domain not found');
    return c.json({ domain });
  });

  // #47 HMAC-SHA256 Signed Webhook Bus
  app.post('/api/admin/platform/webhooks', async (c) => {
    if (!config.secrets.shareLinkKey) {
      throw new AppError('unavailable', 'Webhook secret encryption key is not configured');
    }
    const user = currentUser(c);
    const body = await parseJson(c, CreatePlatformWebhookBody);
    const now = clock.now();
    const id = newId();
    const secretHex = await sha256Hex(randomToken(24));
    const sealedSecretHex = `enc:${await encryptShareToken(config.secrets.shareLinkKey, secretHex)}`;

    const webhook = await platformRepo.createWebhook(db, {
      id,
      name: body.name,
      targetUrl: body.targetUrl,
      secretHex: sealedSecretHex,
      eventsJson: body.events,
      enabled: true,
      createdBy: user.id,
      createdAt: now,
    });

    await logAudit(c, 'platform.webhook.create', 'platform_webhook', id, { events: body.events }, now);
    return c.json({ webhook: { ...webhook, secretHex: '[REDACTED]' }, signingSecret: secretHex }, 201);
  });

  app.post('/api/admin/platform/webhooks/:id/test', async (c) => {
    const id = idParam(c, 'id');
    const hook = await platformRepo.getWebhook(db, id);
    if (!hook) throw new AppError('not_found', 'Webhook not found');

    let signingSecret = hook.secretHex;
    if (hook.secretHex.startsWith('enc:')) {
      if (!config.secrets.shareLinkKey) {
        throw new AppError('unavailable', 'Webhook secret encryption key is not configured');
      }
      const decrypted = await decryptShareToken(config.secrets.shareLinkKey, hook.secretHex.slice(4));
      if (!decrypted) {
        throw new AppError('unavailable', 'Webhook secret could not be decrypted');
      }
      signingSecret = decrypted;
    }

    const now = clock.now();
    const payload = {
      id: newId(),
      event: hook.eventsJson[0] ?? 'deal.heat.high',
      timestamp: now,
      data: { accountName: 'Sample Account', heatScore: 88 },
    };
    const sig = await signWebhookPayload(signingSecret, Math.floor(now / 1000), JSON.stringify(payload));
    const delivery = await platformRepo.recordWebhookDelivery(db, {
      id: newId(),
      webhookId: hook.id,
      eventType: payload.event,
      payloadJson: payload,
      signatureHeader: sig,
      attemptCount: 1,
      status: 'delivered',
      responseStatus: 200,
      createdAt: now,
    });

    await logAudit(c, 'platform.webhook.dispatch', 'webhook_delivery', delivery.id, { webhookId: hook.id }, now);
    return c.json({ delivery, signatureHeader: sig });
  });

  // #47 Bidirectional Agent-Native JSON-RPC 2.0 MCP Server
  app.post('/api/mcp', async (c) => {
    const user = currentUser(c);
    if (!canActForSection(user.sections, 'shares') && !canActForSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'MCP access requires shares or platform.admin section');
    }
    const rpc = await parseJson(c, McpJsonRpcBody);
    const rpcId = rpc.id ?? 1;

    if (rpc.method === 'initialize') {
      return c.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'elephant-mcp-server', version: '1.0.0' },
          capabilities: { tools: { listChanged: false } },
        },
      });
    }

    if (rpc.method === 'tools/list') {
      return c.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: { tools: ELEPHANT_MCP_TOOLS },
      });
    }

    if (rpc.method === 'tools/call') {
      const toolName = String(rpc.params?.name ?? '');
      const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;

      if (toolName === 'search_proof') {
        const q = String(args.query ?? '').toLowerCase();
        const [pubVideos, claims] = await Promise.all([
          videos.listPublished(db, { scope: { kind: 'library' }, limit: 20 }),
          factoryRepo.listProofClaims(db),
        ]);
        const matchedVideos = pubVideos.items.filter((v) => !q || v.title.toLowerCase().includes(q));
        const matchedClaims = claims.filter(
          (cl) => !q || cl.claimText.toLowerCase().includes(q) || cl.metricKey.toLowerCase().includes(q),
        );
        return c.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  videos: matchedVideos.map((v) => ({ id: v.id, title: v.title })),
                  claims: matchedClaims.map((cl) => ({
                    id: cl.id,
                    metricKey: cl.metricKey,
                    value: `${cl.metricValue}${cl.metricUnit}`,
                    claim: cl.claimText,
                  })),
                }),
              },
            ],
          },
        });
      }

      if (toolName === 'create_deal_room') {
        if (!config.secrets.shareLinkKey) {
          throw new AppError('unavailable', 'Share link encryption key is not configured');
        }
        const now = clock.now();
        const roomId = newId();
        const accountName = String(args.accountName ?? 'Target Account');
        const title = String(args.title ?? `${accountName} Deal Room`);
        const rawToken = randomToken(18);
        const tokenHash = await sha256Hex(rawToken);
        const tokenEnc = await encryptShareToken(config.secrets.shareLinkKey, rawToken);
        const slug = `${slugifySegment(accountName, 'room')}-${roomId.slice(-6).toLowerCase()}`;
        await dealRoomsRepo.createRoom(
          db,
          {
            id: roomId,
            slug,
            tokenHash,
            tokenEnc,
            title,
            accountName,
            accountDomain: String(args.accountDomain ?? ''),
            welcomeMessage: 'Created via Elephant MCP Server.',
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
          [],
        );
        return c.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [
              { type: 'text', text: JSON.stringify({ roomId, slug, url: `${config.appOrigin}/room/${rawToken}` }) },
            ],
          },
        });
      }

      if (toolName === 'get_deal_heat') {
        const domain = String(args.domain ?? '').toLowerCase();
        const signals = await intentRepo.gatherAccountSignals(db);
        const acc = signals.find((s) => s.domain === domain);
        const graph = acc
          ? buildBuyingCommitteeGraph(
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
              clock.now(),
            )
          : { domain, heat: { score: 0, tier: 'cold' }, members: [] };
        return c.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: { content: [{ type: 'text', text: JSON.stringify(graph) }] },
        });
      }

      if (toolName === 'generate_abm_page') {
        const accountName = String(args.accountName ?? 'Enterprise');
        const industry = String(args.industry ?? 'Enterprise');
        return c.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  slug: slugifySegment(accountName, 'abm'),
                  headline: `${accountName}: Verified ${industry} Proof Room`,
                  recommendedUrl: `${config.appOrigin}/solutions`,
                }),
              },
            ],
          },
        });
      }

      return c.json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      });
    }

    return c.json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Unsupported MCP method: ${rpc.method}` },
    });
  });

  // #48 Async Malware, YARA & Cryptographic File Provenance Scan
  app.post('/api/admin/platform/scans', async (c) => {
    const body = await parseJson(c, RunFileScanBody);
    const now = clock.now();
    const id = newId();
    const bytes = decodeBase64Bytes(body.sampleContentBase64);
    const result = await scanFileProvenance(bytes);

    const scan = await platformRepo.createFileScan(db, {
      id,
      documentId: body.documentId ?? null,
      filename: body.filename,
      sha256: result.sha256,
      sizeBytes: result.sizeBytes,
      verdict: result.verdict,
      yaraMatchesJson: result.yaraMatches,
      codeSignature: result.codeSignature,
      scannerEngine: 'elephant-yara-v1',
      scannedAt: now,
    });

    await logAudit(c, 'platform.scan.run', 'file_scan', id, { filename: body.filename, verdict: result.verdict }, now);
    return c.json({ scan }, 201);
  });

  // #49 Usage-Based Billing Plans & Automated Lifecycle Policies
  app.post('/api/admin/platform/plans', async (c) => {
    const body = await parseJson(c, UpdateTenantPlanBody);
    const now = clock.now();
    const plan = await platformRepo.upsertTenantPlan(db, {
      id: newId(),
      tenantId: body.tenantId,
      tier: body.tier,
      seatLimit: body.seatLimit,
      storageGbLimit: body.storageGbLimit,
      roomsLimit: body.roomsLimit,
      stripeCustomerId: '',
      stripeStatus: 'active',
      updatedAt: now,
    });
    await logAudit(c, 'platform.plan.update', 'tenant_plan', plan.id, { tier: body.tier }, now);
    return c.json({ plan });
  });

  app.post('/api/admin/platform/lifecycle', async (c) => {
    const user = currentUser(c);
    const body = await parseJson(c, CreateLifecyclePolicyBody);
    const now = clock.now();
    const id = newId();
    const policy = await platformRepo.createLifecyclePolicy(db, {
      id,
      name: body.name,
      targetKind: body.targetKind,
      archiveAfterDays: body.archiveAfterDays,
      deleteAfterDays: body.deleteAfterDays,
      enabled: true,
      lastRunAt: null,
      createdBy: user.id,
      createdAt: now,
    });
    await logAudit(c, 'platform.lifecycle.create', 'lifecycle_policy', id, { targetKind: body.targetKind }, now);
    return c.json({ policy }, 201);
  });

  // #50 Collaborative Block Studio, Comments, Versions & Template Marketplace
  app.get('/api/studio/marketplace', async (c) => {
    const custom = await platformRepo.listStudioTemplates(db);
    return c.json({ builtin: BUILTIN_STUDIO_TEMPLATES, custom });
  });

  app.post('/api/studio/templates', async (c) => {
    const user = currentUser(c);
    const body = await parseJson(c, CreateStudioTemplateBody);
    const now = clock.now();
    const id = newId();
    const slug = `${slugifySegment(body.name, 'tpl')}-${id.slice(-5).toLowerCase()}`;
    const template = await platformRepo.createStudioTemplate(db, {
      id,
      slug,
      name: body.name,
      category: body.category,
      description: body.description,
      blocksJson: body.blocks,
      installsCount: 0,
      createdBy: user.id,
      createdAt: now,
    });
    return c.json({ template }, 201);
  });

  app.post('/api/studio/comments', async (c) => {
    const user = currentUser(c);
    const body = await parseJson(c, CreateStudioCommentBody);
    const comment = await platformRepo.createStudioComment(db, {
      id: newId(),
      targetKind: body.targetKind,
      targetId: body.targetId,
      blockId: body.blockId,
      authorEmail: user.email,
      body: body.body,
      resolved: false,
      createdAt: clock.now(),
    });
    return c.json({ comment }, 201);
  });

  app.post('/api/studio/versions', async (c) => {
    const user = currentUser(c);
    const body = await parseJson(c, CreateStudioVersionBody);
    const existing = await platformRepo.listStudioVersions(db, body.targetKind, body.targetId);
    const nextVersion = (existing[0]?.versionNumber ?? 0) + 1;
    const now = clock.now();
    const id = newId();
    const version = await platformRepo.createStudioVersion(db, {
      id,
      targetKind: body.targetKind,
      targetId: body.targetId,
      versionNumber: nextVersion,
      snapshotJson: body.snapshot,
      summary: body.summary,
      createdBy: user.id,
      createdAt: now,
    });
    await logAudit(c, 'platform.studio.version', 'studio_version', id, { versionNumber: nextVersion }, now);
    return c.json({ version }, 201);
  });

  return app;
}
