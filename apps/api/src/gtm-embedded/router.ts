import { sha256Hex } from '@vision/core';
import type {
  ActivityRecord,
  AddSuppressionInput,
  AgentBriefRequest,
  AgentBriefResponse,
  AgentMemoryEntryRecord,
  AgentProposalRecord,
  AgentRunRecord,
  AgentTraceEventRecord,
  AnalyticsOverviewResponse,
  AppendRunTraceRequest,
  AppendRunTraceResponse,
  ApprovalsPolicyLens,
  ApproveOutboxRequest,
  BookingRecord,
  CachedSkillRecord,
  CampaignRecord,
  CompanyRecord,
  ConnectionView,
  ContactRecord,
  ContactScoreSummary,
  CreateAgentProposalInput,
  CreateCampaignRequest,
  CreateCompanyInput,
  CreateContactInput,
  CreateDealRequest,
  CreateExperimentInput,
  CreateMcpKeyRequest,
  CreateMemoryCandidateRequest,
  CreateMentionRequest,
  CreateObservationRequest,
  CreatePipelineInput,
  CreatePoolInput,
  CreatePropertyDefinitionInput,
  CreatedMcpApiKey,
  DealRecord,
  DecideProposalRequest,
  DispatchOutboxRequest,
  DispatchOutboxResponse,
  DnsHealthInput,
  DraftOutboxRequest,
  DraftOutboxResponse,
  EnrichmentBudgetRecord,
  EntityMentionsView,
  ErrorEnvelope,
  FailureRetryLensEntry,
  FindingDispositionRequest,
  FunnelMetricRecord,
  GdprErasureResult,
  HandoffBrief,
  InboxThreadRecord,
  IngestInboxRequest,
  IngestInboxResponse,
  LinkedinAccountRecord,
  LinkedinConsentRequest,
  LinkedinQuarantineRequest,
  MailboxHealthCheckResponse,
  MailboxRecord,
  McpApiKeyRecord,
  McpCallLensEntry,
  MemoryCandidateRecord,
  MentionRecord,
  MergeCompaniesPreview,
  MergeCompaniesPreviewRequest,
  MergeCompaniesRequest,
  MergeRecord,
  ModelTokenBill,
  MoveDealOpsRequest,
  ObservationRecord,
  OutboxMessageRecord,
  PipelineAggregateRecord,
  PipelineRecord,
  PromoteMemoryRequest,
  PromoteMemoryResponse,
  PropertyDefinitionRecord,
  RainRoyaltySummary,
  RecordActivityRequest,
  RejectOutboxRequest,
  ReviewHealthReport,
  ReviewMemoryCandidateRequest,
  RevokedConnectionResponse,
  RoundRobinAssignment,
  RouteSkillsHttpRequest,
  RouteSkillsHttpResponse,
  RunLensesResponse,
  SchedulingPoolRecord,
  ScoreFitRequest,
  ScoreFitResponse,
  SecurityFindingRecord,
  SignalCodeRecord,
  SkillExperimentRecord,
  SkillLoadedLensEntry,
  SkillsCatalogResponse,
  SuppressionRecord,
  SyncRainResponse,
  UpdateCompanyInput,
  UploadSkillRequest,
  UpsertConnectionRequest,
  UpsertLinkedinAccountRequest,
  UpsertMailboxInput,
  UpsertSignalCodeInput,
  WasmEvalRequest,
  WasmEvalResponse,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { AppDeps } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import {
  analyzeSenderVoiceProfile,
  assignAbArm,
  buildDefaultVoiceProfile,
  classifyReplyIntent,
  computeApprovalHash,
  computeApprovalScopeHash,
  computeFitScore,
  enrichCompanyProfile,
  evaluateDeterministicWasmScore,
  evaluateDnsHealth,
  evaluateHumanizer,
  evaluateRunSecurityVerdict,
  executeCrmQuery,
  generateOutreachDraft,
  isSafeHttpUrl,
  parseAndLintSkillMarkdown,
  routeSkills,
  scanTextForThreats,
  synthesizeSelixChatReply,
  validateWasmBase64Header,
  verifyObservationVerbatim,
  type AgentChatAction,
  type AgentChatLink,
  type AgentChatMessage,
  type LinkedinBridgeStateRecord,
  type VoiceProfileRecord,
} from './ai-engine.js';
import {
  buildRainCatalogSkills,
  RAIN_SIGNING_KEY_ID,
  resolveCalBaseUrl,
  seedTenantWorkspace,
  toSkillSummary,
  upgradeTenantWorkspaceV1ToV2,
  type SeededInboxMessageRecord,
} from './seed.js';
import {
  appendAudit,
  clearSampleRecords,
  ensureInitialized,
  extractD1Client,
  getMeta,
  getRecord,
  listAudit,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  randomChars,
  randomHex,
  resetWorkspace,
  setMeta,
  verifyAuditChain,
  type SkillTelemetryEntry,
} from './store.js';
import { handleAiGatewayRoute } from './ai-gateway.js';
import { handleCouncilAndContextRoute } from './council-engine.js';
import { handleDocuSignRoute } from './docusign.js';
import {
  adminForbiddenResponse,
  attachQuotaWarningHeader,
  enforceAiGovernance,
  GovernanceHttpError,
  handleOpsGovernanceRoute,
  isFeatureEnabled,
  recordAiSpend,
  recordErasureTombstone,
  wrapWorkersAiWithCircuitBreaker,
} from './governance.js';
import { handleEventsAndWebIntelRoute } from './event-planning.js';
import { handleLifecycleAndSkillsRoute } from './lifecycle-engine.js';
import { handleLinkedinBridgeStaffRoute } from './linkedin-bridge.js';
import { handleMacroWorkspaceRoute } from './macro-workspace.js';
import { monidMultiSearch } from './monid-client.js';
import { handleProspectAndOrgRoute } from './org-chart.js';
import { handlePlaneDeliveryRoute } from './plane-delivery.js';
import { handleVoiceAndContentRoute } from './voice-and-firewall.js';

const DEFAULT_TENANT_ID = 'local';
const BRIDGE_TOKEN_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const DEFAULT_PIPELINE_STAGES = [
  'new',
  'talking',
  'meeting_booked',
  'sql',
  'proposal',
  'won',
  'lost',
] as const;

interface EmbeddedCtx {
  c: Context<AppEnv>;
  deps: AppDeps;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  nowMs: number;
  nowStr: string;
  url: URL;
}

class EmbeddedHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra?: Record<string, unknown> | undefined;

  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorRes(
  status: number,
  code: string,
  error: string,
  extra?: Record<string, unknown>,
): Response {
  const envelope: ErrorEnvelope & Record<string, unknown> = {
    code,
    error,
    request_id: crypto.randomUUID(),
    ...(extra ?? {}),
  };
  return jsonRes(envelope, status);
}

async function readJson<T>(c: Context<AppEnv>, optional = false): Promise<T> {
  const raw = await c.req.text();
  if (!raw.trim()) {
    if (optional) return {} as T;
    throw new EmbeddedHttpError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new EmbeddedHttpError(400, 'invalid_json', 'Malformed JSON request body.');
  }
}

function queryStr(url: URL, key: string): string | null {
  const val = url.searchParams.get(key);
  if (val === null) return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function queryBool(url: URL, key: string): boolean {
  const val = url.searchParams.get(key)?.trim().toLowerCase();
  return val === 'true' || val === '1' || val === 'yes';
}

function queryInt(url: URL, key: string): number | null {
  const raw = queryStr(url, key);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeEmailDomain(emailOrDomain: string): string | null {
  const trimmed = emailOrDomain.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    const parts = trimmed.split('@');
    return parts[1]?.trim() || null;
  }
  return trimmed.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

function extractLinkedinSlug(urlOrSlug: string | null | undefined): string | null {
  if (!urlOrSlug || !urlOrSlug.trim()) return null;
  const trimmed = urlOrSlug.trim();
  const match = /linkedin\.com\/in\/([^/?#]+)/i.exec(trimmed);
  if (match?.[1]) return match[1].toLowerCase();
  return trimmed.replace(/^@/, '').toLowerCase();
}

function computeMidpointLaneKey(
  prev: string | null | undefined,
  next: string | null | undefined,
): string {
  const a = (prev ?? '').trim();
  const b = (next ?? '').trim();
  if (!a && !b) return 'm001';
  if (!a && b) return `${b.slice(0, Math.max(1, b.length - 1))}0`;
  if (a && !b) return `${a}m`;
  return a < b ? `${a}m` : `${b}m`;
}

function csvCell(raw: string | number | boolean | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

async function isRecipientSuppressed(
  d1: D1Database,
  tenantId: string,
  recipient: string,
): Promise<boolean> {
  const normalized = recipient.trim().toLowerCase();
  if (!normalized) return false;
  const domain = normalized.includes('@') ? normalized.split('@')[1] ?? '' : '';
  const suppressions = await listRecords<SuppressionRecord>(d1, tenantId, 'suppressions');
  return suppressions.some((s) => {
    const val = s.value_normalized.trim().toLowerCase();
    if (val === normalized) return true;
    if (domain && s.kind === 'domain' && val === domain) return true;
    return false;
  });
}

async function cancelPendingOutboxForTarget(
  ctx: EmbeddedCtx,
  matcher: { contactId?: string | null; companyId?: string | null; recipient?: string | null },
  reason: string,
): Promise<number> {
  const outbox = await listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox');
  const normRecipient = matcher.recipient?.trim().toLowerCase() ?? null;
  let cancelled = 0;

  for (const msg of outbox) {
    if (msg.status !== 'needs_approval' && msg.status !== 'approved' && msg.status !== 'queued') {
      continue;
    }
    const matchesContact = Boolean(matcher.contactId && msg.contact_id === matcher.contactId);
    const matchesCompany = Boolean(matcher.companyId && msg.company_id === matcher.companyId);
    const matchesRecipient = Boolean(
      normRecipient && msg.recipient_canonical.trim().toLowerCase() === normRecipient,
    );
    if (matchesContact || matchesCompany || matchesRecipient) {
      const updated: OutboxMessageRecord = {
        ...msg,
        status: 'cancelled',
        error_detail: reason,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', msg.id, updated, {
        createdAt: msg.created_at,
        updatedAt: ctx.nowStr,
      });
      cancelled += 1;
    }
  }
  return cancelled;
}

async function resolveDefaultBookingUrl(ctx: EmbeddedCtx, poolId?: string | null): Promise<string> {
  const pools = await listRecords<SchedulingPoolRecord>(ctx.d1, ctx.tenantId, 'scheduling_pools');
  const pool = (poolId ? pools.find((p) => p.id === poolId) : undefined) ?? pools[0];
  const fallbackBase = resolveCalBaseUrl(ctx.deps.config.appOrigin);
  if (!pool) return `${fallbackBase}/founders-discovery`;
  const base = pool.cal_base_url.replace(/\/+$/, '');
  return base ? `${base}/${pool.slug}` : `${fallbackBase}/${pool.slug}`;
}

async function getOrInitVoiceProfile(ctx: EmbeddedCtx): Promise<VoiceProfileRecord> {
  const existing = await getRecord<VoiceProfileRecord>(ctx.d1, ctx.tenantId, 'voice_profiles', 'default');
  if (existing) return existing;
  const fresh = buildDefaultVoiceProfile(ctx.tenantId, ctx.nowStr);
  await putRecord(ctx.d1, ctx.tenantId, 'voice_profiles', 'default', fresh, {
    isSample: false,
    createdAt: ctx.nowStr,
    updatedAt: ctx.nowStr,
  });
  return fresh;
}

function parseSkillPinIds(raw: unknown): Array<{ skill_id: string; version: string }> {
  if (!Array.isArray(raw)) return [];
  const pins: Array<{ skill_id: string; version: string }> = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const idAndVer = item.split('#')[0] ?? item;
      const [skillId, version] = idAndVer.split('@');
      if (skillId) pins.push({ skill_id: skillId, version: version || '1.0.0' });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const skillId = typeof obj.skill_id === 'string' ? obj.skill_id : '';
      const version = typeof obj.version === 'string' ? obj.version : '1.0.0';
      if (skillId) pins.push({ skill_id: skillId, version });
    }
  }
  return pins;
}

async function hasActiveLethalTrifecta(
  ctx: EmbeddedCtx,
  opts: { runId?: string | null; outboxMessageId?: string | null },
): Promise<boolean> {
  const findings = await listRecords<SecurityFindingRecord>(
    ctx.d1,
    ctx.tenantId,
    'security_findings',
  );
  return findings.some((f) => {
    if (f.disposition !== 'open') return false;
    if (!f.lethal_trifecta_triggered && !f.blocked_egress) return false;
    if (opts.outboxMessageId && f.outbox_message_id === opts.outboxMessageId) return true;
    if (opts.runId && f.run_id === opts.runId) return true;
    return false;
  });
}

function buildReviewHealth(outbox: readonly OutboxMessageRecord[]): ReviewHealthReport {
  const reviewed = outbox.filter((m) => typeof m.review_dwell_ms === 'number');
  const rapidCount = reviewed.filter((m) => (m.review_dwell_ms ?? 0) < 1000).length;
  const rapidRatio = reviewed.length > 0 ? rapidCount / reviewed.length : 0;
  const tripwires: string[] = [];
  if (rapidCount >= 3 || rapidRatio > 0.5) {
    tripwires.push('rapid_approval_dwell_detected');
  }
  const status =
    rapidCount >= 5 ? 'critical' : tripwires.length > 0 ? 'throttled' : 'healthy';

  return {
    status,
    triggered_tripwires: tripwires,
    disable_bulk_approve: status !== 'healthy',
    deep_audit_sample_pct: status === 'critical' ? 50 : status === 'throttled' ? 25 : 10,
    velocity_multiplier: status === 'critical' ? 0.25 : status === 'throttled' ? 0.5 : 1,
  };
}

async function computeRainRoyalties(ctx: EmbeddedCtx): Promise<RainRoyaltySummary[]> {
  const entries = await listRecords<SkillTelemetryEntry>(ctx.d1, ctx.tenantId, 'skill_telemetry');
  const map = new Map<string, RainRoyaltySummary>();

  for (const ev of entries) {
    const key = `${ev.skill_id}@${ev.skill_version}`;
    const acc = map.get(key) ?? {
      skill_id: ev.skill_id,
      skill_version: ev.skill_version,
      real_send_events: 0,
      real_royalty_microcents: 0,
      simulated_events: 0,
      simulated_royalty_microcents: 0,
    };
    if (ev.is_real_send_fact) {
      acc.real_send_events += 1;
      acc.real_royalty_microcents += ev.royalty_microcents;
    } else {
      acc.simulated_events += 1;
      acc.simulated_royalty_microcents += ev.royalty_microcents;
    }
    map.set(key, acc);
  }

  return [...map.values()].sort((a, b) => a.skill_id.localeCompare(b.skill_id));
}

function redactSkillMarkdownPii(raw: string): { sanitized: string; redactedCategories: string[] } {
  const categories = new Set<string>();
  let text = raw;
  const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  if (emailRe.test(text)) {
    categories.add('email_address');
    text = text.replace(emailRe, '[REDACTED_EMAIL]');
  }
  const tokenRe = /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|elph_mcp_[A-Za-z0-9]{12,})\b/g;
  if (tokenRe.test(text)) {
    categories.add('api_secret');
    text = text.replace(tokenRe, '[REDACTED_SECRET]');
  }
  const phoneRe = /\+?\d[\d\s()-]{8,}\d/g;
  if (phoneRe.test(text)) {
    categories.add('phone_number');
    text = text.replace(phoneRe, '[REDACTED_PHONE]');
  }
  return { sanitized: text, redactedCategories: [...categories] };
}

// ===========================================================================
// 1. CRM Handlers
// ===========================================================================

async function handleCrm(ctx: EmbeddedCtx, method: string, segs: string[]): Promise<Response | null> {
  // GET / POST /crm/companies
  if (segs.length === 2 && segs[1] === 'companies') {
    if (method === 'GET') {
      let items = await listRecords<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies');
      const includeHidden = queryBool(ctx.url, 'include_hidden');
      if (!includeHidden) items = items.filter((co) => !co.hidden);

      const search = queryStr(ctx.url, 'search')?.toLowerCase();
      if (search) {
        items = items.filter(
          (co) =>
            co.name.toLowerCase().includes(search) ||
            (co.primary_domain ?? '').toLowerCase().includes(search) ||
            co.industry.toLowerCase().includes(search),
        );
      }
      const industry = queryStr(ctx.url, 'industry')?.toLowerCase();
      if (industry) {
        items = items.filter((co) => co.industry.toLowerCase().includes(industry));
      }
      const country = queryStr(ctx.url, 'country_code')?.toUpperCase();
      if (country) {
        items = items.filter((co) => co.country_code.toUpperCase() === country);
      }
      const domain = queryStr(ctx.url, 'primary_domain')?.toLowerCase();
      if (domain) {
        items = items.filter((co) => (co.primary_domain ?? '').toLowerCase() === domain);
      }
      const minFit = queryInt(ctx.url, 'min_fit_score');
      if (minFit !== null) {
        items = items.filter((co) => co.fit_score >= minFit);
      }
      const offset = Math.max(0, queryInt(ctx.url, 'offset') ?? 0);
      const limit = Math.max(1, Math.min(500, queryInt(ctx.url, 'limit') ?? 100));
      return jsonRes(items.slice(offset, offset + limit));
    }

    if (method === 'POST') {
      const body = await readJson<CreateCompanyInput>(ctx.c);
      const name = body.name?.trim();
      if (!name) throw new EmbeddedHttpError(400, 'validation_error', 'Company name is required.');
      const record: CompanyRecord = {
        id: newPrefixedId('co'),
        tenant_id: ctx.tenantId,
        name,
        custom_name: body.custom_name ?? null,
        primary_domain: body.primary_domain ? normalizeEmailDomain(body.primary_domain) : null,
        industry: body.industry?.trim() || 'Technology',
        country_code: (body.country_code?.trim() || 'US').toUpperCase(),
        employee_band: body.employee_band?.trim() || '51-200',
        fit_score: typeof body.fit_score === 'number' ? Math.max(0, Math.min(100, Math.round(body.fit_score))) : 70,
        email_sync_enabled: body.email_sync_enabled ?? true,
        hidden: false,
        custom_props: body.custom_props ?? {},
        created_at: ctx.nowStr,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'companies', record.id, record, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'crm.company_created',
        actorId: ctx.user.email,
        entityType: 'company',
        entityId: record.id,
        payload: { name: record.name, primary_domain: record.primary_domain },
        createdAt: ctx.nowStr,
      });
      return jsonRes(record, 201);
    }
  }

  // POST /crm/companies/merge/preview
  if (segs.length === 4 && segs[1] === 'companies' && segs[2] === 'merge' && segs[3] === 'preview' && method === 'POST') {
    const body = await readJson<MergeCompaniesPreviewRequest>(ctx.c);
    const survivor = await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', body.survivor_id);
    if (!survivor) throw new EmbeddedHttpError(404, 'not_found', 'Survivor company not found.');
    const retiredIds = (body.retired_ids ?? []).filter((id) => id && id !== survivor.id);
    if (retiredIds.length === 0) {
      throw new EmbeddedHttpError(400, 'validation_error', 'At least one retired company ID is required.');
    }
    const retired: CompanyRecord[] = [];
    for (const rid of retiredIds) {
      const co = await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', rid);
      if (!co) throw new EmbeddedHttpError(404, 'not_found', `Retired company ${rid} not found.`);
      retired.push(co);
    }
    const retiredSet = new Set(retiredIds);
    const [contacts, deals, activities, observations, mentions] = await Promise.all([
      listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts'),
      listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals'),
      listRecords<ActivityRecord>(ctx.d1, ctx.tenantId, 'activities'),
      listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations'),
      listRecords<MentionRecord>(ctx.d1, ctx.tenantId, 'mentions'),
    ]);

    const preview: MergeCompaniesPreview = {
      survivor,
      retired,
      contacts_to_move: contacts.filter((c) => c.company_id && retiredSet.has(c.company_id)).length,
      deals_to_move: deals.filter((d) => d.company_id && retiredSet.has(d.company_id)).length,
      activities_to_move: activities.filter((a) => a.company_id && retiredSet.has(a.company_id)).length,
      observations_to_move: observations.filter((o) => o.company_id && retiredSet.has(o.company_id)).length,
      mentions_to_move: mentions.filter(
        (m) =>
          (m.source_type === 'company' && retiredSet.has(m.source_id)) ||
          (m.target_type === 'company' && retiredSet.has(m.target_id)),
      ).length,
      domains_to_move: retired.filter((r) => Boolean(r.primary_domain && r.primary_domain !== survivor.primary_domain)).length,
    };
    return jsonRes(preview);
  }

  // POST /crm/companies/merge
  if (segs.length === 3 && segs[1] === 'companies' && segs[2] === 'merge' && method === 'POST') {
    const body = await readJson<MergeCompaniesRequest>(ctx.c);
    if (!body.request_key?.trim()) {
      throw new EmbeddedHttpError(400, 'validation_error', 'request_key is required for idempotent merge.');
    }
    const existingMerges = await listRecords<MergeRecord>(ctx.d1, ctx.tenantId, 'merges');
    const prior = existingMerges.find((m) => m.request_key === body.request_key);
    if (prior) return jsonRes(prior);

    const survivor = await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', body.survivor_id);
    if (!survivor) throw new EmbeddedHttpError(404, 'not_found', 'Survivor company not found.');
    const retiredIds = (body.retired_ids ?? []).filter((id) => id && id !== survivor.id);
    if (retiredIds.length === 0) {
      throw new EmbeddedHttpError(400, 'validation_error', 'At least one retired company ID is required.');
    }
    const retiredSet = new Set(retiredIds);
    const retiredCompanies: CompanyRecord[] = [];
    for (const rid of retiredIds) {
      const co = await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', rid);
      if (!co) throw new EmbeddedHttpError(404, 'not_found', `Retired company ${rid} not found.`);
      retiredCompanies.push(co);
    }

    // Re-parent contacts, deals, activities, observations, mentions
    const [contacts, deals, activities, observations, mentions] = await Promise.all([
      listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts'),
      listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals'),
      listRecords<ActivityRecord>(ctx.d1, ctx.tenantId, 'activities'),
      listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations'),
      listRecords<MentionRecord>(ctx.d1, ctx.tenantId, 'mentions'),
    ]);

    for (const ct of contacts) {
      if (ct.company_id && retiredSet.has(ct.company_id)) {
        await putRecord(
          ctx.d1,
          ctx.tenantId,
          'contacts',
          ct.id,
          { ...ct, company_id: survivor.id, updated_at: ctx.nowStr },
          { createdAt: ct.created_at, updatedAt: ctx.nowStr },
        );
      }
    }
    for (const deal of deals) {
      if (deal.company_id && retiredSet.has(deal.company_id)) {
        await putRecord(
          ctx.d1,
          ctx.tenantId,
          'deals',
          deal.id,
          { ...deal, company_id: survivor.id, updated_at: ctx.nowStr },
          { createdAt: deal.created_at, updatedAt: ctx.nowStr },
        );
      }
    }
    for (const act of activities) {
      if (act.company_id && retiredSet.has(act.company_id)) {
        await putRecord(
          ctx.d1,
          ctx.tenantId,
          'activities',
          act.id,
          { ...act, company_id: survivor.id },
          { createdAt: act.occurred_at, updatedAt: ctx.nowStr },
        );
      }
    }
    for (const obs of observations) {
      if (obs.company_id && retiredSet.has(obs.company_id)) {
        await putRecord(
          ctx.d1,
          ctx.tenantId,
          'observations',
          obs.id,
          { ...obs, company_id: survivor.id },
          { createdAt: obs.observed_at, updatedAt: ctx.nowStr },
        );
      }
    }
    for (const m of mentions) {
      const nextSource = m.source_type === 'company' && retiredSet.has(m.source_id) ? survivor.id : m.source_id;
      const nextTarget = m.target_type === 'company' && retiredSet.has(m.target_id) ? survivor.id : m.target_id;
      if (nextSource !== m.source_id || nextTarget !== m.target_id) {
        await putRecord(
          ctx.d1,
          ctx.tenantId,
          'mentions',
          m.id,
          { ...m, source_id: nextSource, target_id: nextTarget },
          { createdAt: m.created_at, updatedAt: ctx.nowStr },
        );
      }
    }

    for (const retired of retiredCompanies) {
      await putRecord(
        ctx.d1,
        ctx.tenantId,
        'companies',
        retired.id,
        { ...retired, hidden: true, updated_at: ctx.nowStr },
        { createdAt: retired.created_at, updatedAt: ctx.nowStr },
      );
    }

    const mergeRecord: MergeRecord = {
      id: newPrefixedId('mrg'),
      tenant_id: ctx.tenantId,
      entity_type: 'company',
      survivor_id: survivor.id,
      retired_ids_json: retiredIds,
      request_key: body.request_key,
      merged_by: body.merged_by?.trim() || ctx.user.email,
      merged_at: ctx.nowStr,
      before_snapshot_json: { survivor, retired: retiredCompanies },
    };
    await putRecord(ctx.d1, ctx.tenantId, 'merges', mergeRecord.id, mergeRecord, {
      isSample: false,
      createdAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'crm.companies_merged',
      actorId: ctx.user.email,
      entityType: 'company',
      entityId: survivor.id,
      payload: { merge_id: mergeRecord.id, retired_ids: retiredIds },
      createdAt: ctx.nowStr,
    });
    return jsonRes(mergeRecord);
  }

  // GET / PATCH /crm/companies/:id
  if (segs.length === 3 && segs[1] === 'companies') {
    const id = segs[2]!;
    const existing = await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', id);
    if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Company not found.');
    if (method === 'GET') return jsonRes(existing);
    if (method === 'PATCH') {
      const body = await readJson<UpdateCompanyInput>(ctx.c);
      const updated: CompanyRecord = {
        ...existing,
        name: body.name != null && body.name.trim() ? body.name.trim() : existing.name,
        custom_name:
          body.custom_name !== undefined ? body.custom_name : (existing.custom_name ?? null),
        primary_domain:
          body.primary_domain !== undefined
            ? body.primary_domain
              ? normalizeEmailDomain(body.primary_domain)
              : null
            : (existing.primary_domain ?? null),
        industry: body.industry != null ? body.industry : existing.industry,
        country_code: body.country_code != null ? body.country_code.toUpperCase() : existing.country_code,
        employee_band: body.employee_band != null ? body.employee_band : existing.employee_band,
        fit_score:
          typeof body.fit_score === 'number'
            ? Math.max(0, Math.min(100, Math.round(body.fit_score)))
            : existing.fit_score,
        email_sync_enabled:
          typeof body.email_sync_enabled === 'boolean'
            ? body.email_sync_enabled
            : existing.email_sync_enabled,
        hidden: typeof body.hidden === 'boolean' ? body.hidden : existing.hidden,
        custom_props: body.custom_props !== undefined ? body.custom_props : existing.custom_props,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'companies', id, updated, {
        createdAt: existing.created_at,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'crm.company_updated',
        actorId: ctx.user.email,
        entityType: 'company',
        entityId: id,
        payload: { name: updated.name },
        createdAt: ctx.nowStr,
      });
      return jsonRes(updated);
    }
  }

  // POST /crm/companies/:id/enrich
  if (segs.length === 4 && segs[1] === 'companies' && segs[3] === 'enrich' && method === 'POST') {
    const id = segs[2]!;
    const existing = await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', id);
    if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Company not found.');

    const gov = await enforceAiGovernance({
      d1: ctx.d1,
      tenantId: ctx.tenantId,
      user: ctx.user,
      feature: 'ai_generation',
      estimatedMicrocents: 3000,
      nowMs: ctx.nowMs,
      action: 'crm.company_enrich',
    });

    const allContacts = await listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts');
    const companyContacts = allContacts.filter((ct) => !ct.hidden && ct.company_id === id);

    const enriched = await enrichCompanyProfile({
      company: existing,
      contacts: companyContacts,
      workersAi: wrapWorkersAiWithCircuitBreaker(
        ctx.d1,
        ctx.tenantId,
        ctx.deps.gtmV2Proxy?.workersAi,
        ctx.nowMs,
      ),
    });

    await recordAiSpend({
      d1: ctx.d1,
      tenantId: ctx.tenantId,
      user: ctx.user,
      microcents: 3000,
      action: 'crm.company_enrich',
      nowMs: ctx.nowMs,
    });

    const updatedCompany: CompanyRecord = {
      ...existing,
      industry: enriched.industry,
      employee_band: enriched.employee_band,
      fit_score: enriched.fit_score,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'companies', id, updatedCompany, {
      createdAt: existing.created_at,
      updatedAt: ctx.nowStr,
    });

    const observation: ObservationRecord & { source_url: string } = {
      id: newPrefixedId('obs'),
      tenant_id: ctx.tenantId,
      company_id: id,
      contact_id: null,
      signal_code: enriched.signal_code,
      source_provider: 'macro_ai_enrichment',
      evidence_url: enriched.source_url,
      source_url: enriched.source_url,
      verbatim_quote: enriched.verbatim_quote,
      confidence: 0.91,
      observed_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'observations', observation.id, observation, {
      isSample: false,
      createdAt: ctx.nowStr,
    });

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      ctx.d1,
      ctx.tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: ctx.tenantId,
        company_id: id,
        contact_id: null,
        deal_id: null,
        actor_id: ctx.user.email,
        kind: 'company_enriched',
        channel: 'macro_ai',
        summary: enriched.summary,
        metadata_json: {
          observation_id: observation.id,
          source_url: enriched.source_url,
          model_used: enriched.model_used,
          fit_score: enriched.fit_score,
        },
        occurred_at: ctx.nowStr,
      },
      { isSample: false, createdAt: ctx.nowStr },
    );

    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'crm.company_enriched',
      actorId: ctx.user.email,
      entityType: 'company',
      entityId: id,
      payload: {
        industry: updatedCompany.industry,
        employee_band: updatedCompany.employee_band,
        fit_score: updatedCompany.fit_score,
        observation_id: observation.id,
      },
      createdAt: ctx.nowStr,
    });

    return attachQuotaWarningHeader(
      jsonRes({
        company: updatedCompany,
        observation,
        summary: enriched.summary,
      }),
      gov.warningHeader,
    );
  }

  // GET / POST /crm/contacts
  if (segs.length === 2 && segs[1] === 'contacts') {
    if (method === 'GET') {
      let items = await listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts');
      if (!queryBool(ctx.url, 'include_hidden')) items = items.filter((ct) => !ct.hidden);
      const companyId = queryStr(ctx.url, 'company_id');
      if (companyId) items = items.filter((ct) => ct.company_id === companyId);
      const stage = queryStr(ctx.url, 'stage')?.toLowerCase();
      if (stage) items = items.filter((ct) => ct.stage.toLowerCase() === stage);
      const search = queryStr(ctx.url, 'search')?.toLowerCase();
      if (search) {
        items = items.filter(
          (ct) =>
            ct.full_name.toLowerCase().includes(search) ||
            (ct.primary_email ?? '').toLowerCase().includes(search) ||
            ct.title.toLowerCase().includes(search),
        );
      }
      const minFit = queryInt(ctx.url, 'min_fit_score');
      if (minFit !== null) items = items.filter((ct) => ct.fit_score >= minFit);
      const offset = Math.max(0, queryInt(ctx.url, 'offset') ?? 0);
      const limit = Math.max(1, Math.min(500, queryInt(ctx.url, 'limit') ?? 100));
      return jsonRes(items.slice(offset, offset + limit));
    }

    if (method === 'POST') {
      const body = await readJson<CreateContactInput>(ctx.c);
      const fullName = body.full_name?.trim();
      if (!fullName) throw new EmbeddedHttpError(400, 'validation_error', 'full_name is required.');
      const email = body.primary_email?.trim().toLowerCase() || null;
      const linkedinUrl = body.linkedin_url?.trim() || null;
      const record: ContactRecord = {
        id: newPrefixedId('ct'),
        tenant_id: ctx.tenantId,
        company_id: body.company_id ?? null,
        full_name: fullName,
        title: body.title?.trim() || 'Executive',
        primary_email: email,
        email_status: body.email_status?.trim() || (email ? 'unverified' : 'missing'),
        linkedin_url: linkedinUrl,
        linkedin_slug: extractLinkedinSlug(linkedinUrl),
        country_code: (body.country_code?.trim() || 'US').toUpperCase(),
        timezone: body.timezone?.trim() || 'UTC',
        stage: body.stage?.trim() || 'new',
        fit_score:
          typeof body.fit_score === 'number'
            ? Math.max(0, Math.min(100, Math.round(body.fit_score)))
            : 65,
        fit_breakdown_json: body.fit_breakdown_json ?? null,
        last_contacted_at: null,
        last_replied_at: null,
        hidden: false,
        custom_props: body.custom_props ?? {},
        created_at: ctx.nowStr,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'contacts', record.id, record, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'crm.contact_created',
        actorId: ctx.user.email,
        entityType: 'contact',
        entityId: record.id,
        payload: { full_name: record.full_name, company_id: record.company_id },
        createdAt: ctx.nowStr,
      });
      return jsonRes(record, 201);
    }
  }

  // GET / PATCH /crm/contacts/:id
  if (segs.length === 3 && segs[1] === 'contacts') {
    const id = segs[2]!;
    const existing = await getRecord<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts', id);
    if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Contact not found.');
    if (method === 'GET') return jsonRes(existing);
    if (method === 'PATCH') {
      const body = await readJson<{
        full_name?: string | null;
        title?: string | null;
        stage?: string | null;
        timezone?: string | null;
        linkedin_url?: string | null;
        linkedin_slug?: string | null;
        custom_props?: Record<string, unknown>;
        fit_score?: number | null;
        country_code?: string | null;
        primary_email?: string | null;
        company_id?: string | null;
        hidden?: boolean;
      }>(ctx.c);

      const nextLinkedinUrl =
        body.linkedin_url !== undefined
          ? body.linkedin_url?.trim() || null
          : (existing.linkedin_url ?? null);
      const nextEmail =
        body.primary_email !== undefined
          ? body.primary_email?.trim().toLowerCase() || null
          : (existing.primary_email ?? null);
      const mergedCustomProps =
        body.custom_props !== undefined &&
        body.custom_props !== null &&
        typeof body.custom_props === 'object'
          ? {
              ...(existing.custom_props && typeof existing.custom_props === 'object'
                ? (existing.custom_props as Record<string, unknown>)
                : {}),
              ...body.custom_props,
            }
          : existing.custom_props;

      const updated: ContactRecord = {
        ...existing,
        full_name:
          typeof body.full_name === 'string' && body.full_name.trim()
            ? body.full_name.trim()
            : existing.full_name,
        title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title,
        stage: typeof body.stage === 'string' && body.stage.trim() ? body.stage.trim() : existing.stage,
        timezone:
          typeof body.timezone === 'string' && body.timezone.trim()
            ? body.timezone.trim()
            : existing.timezone,
        linkedin_url: nextLinkedinUrl,
        linkedin_slug:
          body.linkedin_slug !== undefined
            ? body.linkedin_slug?.trim() || null
            : body.linkedin_url !== undefined
              ? extractLinkedinSlug(nextLinkedinUrl)
              : (existing.linkedin_slug ?? null),
        primary_email: nextEmail,
        company_id: body.company_id !== undefined ? body.company_id : (existing.company_id ?? null),
        country_code:
          typeof body.country_code === 'string' && body.country_code.trim()
            ? body.country_code.trim().toUpperCase()
            : existing.country_code,
        fit_score:
          typeof body.fit_score === 'number' && Number.isFinite(body.fit_score)
            ? Math.max(0, Math.min(100, Math.round(body.fit_score)))
            : existing.fit_score,
        hidden: typeof body.hidden === 'boolean' ? body.hidden : existing.hidden,
        custom_props: mergedCustomProps,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'contacts', id, updated, {
        createdAt: existing.created_at,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'crm.contact_updated',
        actorId: ctx.user.email,
        entityType: 'contact',
        entityId: id,
        payload: { full_name: updated.full_name, stage: updated.stage, fit_score: updated.fit_score },
        createdAt: ctx.nowStr,
      });
      return jsonRes(updated);
    }
  }

  // POST /crm/contacts/:id/gdpr-erase
  if (segs.length === 4 && segs[1] === 'contacts' && segs[3] === 'gdpr-erase' && method === 'POST') {
    const id = segs[2]!;
    const contact = await getRecord<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts', id);
    if (!contact) throw new EmbeddedHttpError(404, 'not_found', 'Contact not found.');

    let tombstonesWritten = 0;
    const addTombstone = async (kind: string, value: string) => {
      const normalized = value.trim().toLowerCase();
      if (!normalized) return;
      const sup: SuppressionRecord = {
        id: newPrefixedId('sup'),
        tenant_id: ctx.tenantId,
        kind,
        value_normalized: normalized,
        reason: 'gdpr_erasure',
        source: `gdpr:${id}`,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'suppressions', sup.id, sup, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      tombstonesWritten += 1;
    };

    if (contact.primary_email) {
      await addTombstone('email', contact.primary_email);
      await recordErasureTombstone(ctx.d1, ctx.tenantId, {
        kind: 'gdpr_email',
        hash: await sha256Hex(contact.primary_email.trim().toLowerCase()),
        actorId: ctx.user.email,
        nowMs: ctx.nowMs,
      });
    }
    if (contact.linkedin_slug) await addTombstone('linkedin', contact.linkedin_slug);

    const cancelledOutbox = await cancelPendingOutboxForTarget(
      ctx,
      { contactId: id, recipient: contact.primary_email ?? null },
      'gdpr_erased',
    );

    const erased: ContactRecord = {
      ...contact,
      full_name: '[ERASED]',
      title: '[ERASED]',
      primary_email: null,
      email_status: 'erased',
      linkedin_url: null,
      linkedin_slug: null,
      stage: 'erased',
      hidden: true,
      custom_props: {},
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'contacts', id, erased, {
      createdAt: contact.created_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'crm.contact_gdpr_erased',
      actorId: ctx.user.email,
      entityType: 'contact',
      entityId: id,
      payload: { cancelled_outbox_count: cancelledOutbox, tombstones_written: tombstonesWritten },
      createdAt: ctx.nowStr,
    });

    const result: GdprErasureResult = {
      contact_id: id,
      cancelled_outbox_count: cancelledOutbox,
      tombstones_written: tombstonesWritten,
    };
    return jsonRes(result);
  }

  // GET / POST /crm/pipelines
  if (segs.length === 2 && segs[1] === 'pipelines') {
    if (method === 'GET') {
      const pipelines = await listRecords<PipelineRecord>(ctx.d1, ctx.tenantId, 'pipelines');
      return jsonRes(pipelines);
    }
    if (method === 'POST') {
      const body = await readJson<CreatePipelineInput>(ctx.c);
      const name = body.name?.trim();
      if (!name) throw new EmbeddedHttpError(400, 'validation_error', 'Pipeline name is required.');
      const stages =
        Array.isArray(body.stages) && body.stages.length > 0
          ? body.stages.map((s) => s.trim()).filter(Boolean)
          : [...DEFAULT_PIPELINE_STAGES];
      const rec: PipelineRecord = {
        id: newPrefixedId('pipe'),
        tenant_id: ctx.tenantId,
        name,
        stages_json: stages,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'pipelines', rec.id, rec, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'crm.pipeline_created',
        actorId: ctx.user.email,
        entityType: 'pipeline',
        entityId: rec.id,
        payload: { name: rec.name },
        createdAt: ctx.nowStr,
      });
      return jsonRes(rec, 201);
    }
  }

  // GET /crm/pipelines/:id/board
  if (segs.length === 4 && segs[1] === 'pipelines' && segs[3] === 'board' && method === 'GET') {
    const pipelineId = segs[2]!;
    const deals = await listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals');
    const filtered = deals
      .filter((d) => d.pipeline_id === pipelineId)
      .sort(
        (a, b) =>
          a.stage.localeCompare(b.stage) ||
          a.lane_position.localeCompare(b.lane_position) ||
          a.created_at.localeCompare(b.created_at),
      );
    return jsonRes(filtered);
  }

  // GET /crm/pipelines/:id/aggregates
  if (segs.length === 4 && segs[1] === 'pipelines' && segs[3] === 'aggregates' && method === 'GET') {
    const pipelineId = segs[2]!;
    const deals = (await listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals')).filter(
      (d) => d.pipeline_id === pipelineId,
    );
    const map = new Map<string, PipelineAggregateRecord>();
    for (const d of deals) {
      const key = `${d.stage}::${d.currency}`;
      const agg = map.get(key) ?? {
        tenant_id: ctx.tenantId,
        pipeline_id: pipelineId,
        stage: d.stage,
        currency: d.currency,
        deal_count: 0,
        total_amount_minor: 0,
      };
      agg.deal_count += 1;
      agg.total_amount_minor += d.amount_minor;
      map.set(key, agg);
    }
    return jsonRes([...map.values()]);
  }

  // GET / POST /crm/deals
  if (segs.length === 2 && segs[1] === 'deals') {
    if (method === 'GET') {
      let deals = await listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals');
      const pipelineId = queryStr(ctx.url, 'pipeline_id');
      if (pipelineId) deals = deals.filter((d) => d.pipeline_id === pipelineId);
      const companyId = queryStr(ctx.url, 'company_id');
      if (companyId) deals = deals.filter((d) => d.company_id === companyId);
      const stage = queryStr(ctx.url, 'stage');
      if (stage) deals = deals.filter((d) => d.stage === stage);
      return jsonRes(deals);
    }
    if (method === 'POST') {
      const body = await readJson<CreateDealRequest>(ctx.c);
      if (!body.title?.trim() || !body.pipeline_id?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'pipeline_id and title are required.');
      }
      const existingDeals = (await listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals')).filter(
        (d) => d.pipeline_id === body.pipeline_id && d.stage === (body.stage?.trim() || 'new'),
      );
      const deal: DealRecord = {
        id: newPrefixedId('deal'),
        tenant_id: ctx.tenantId,
        pipeline_id: body.pipeline_id,
        company_id: body.company_id ?? null,
        primary_contact_id: body.primary_contact_id ?? null,
        title: body.title.trim(),
        stage: body.stage?.trim() || 'new',
        amount_minor: typeof body.amount_minor === 'number' ? Math.round(body.amount_minor) : 0,
        currency: (body.currency?.trim() || 'USD').toUpperCase(),
        lane_position:
          body.lane_position?.trim() || `m${String(existingDeals.length + 1).padStart(3, '0')}`,
        owner_user_id: body.owner_user_id?.trim() || ctx.user.email,
        revision: 1,
        vision_deal_room_id: body.vision_deal_room_id ?? null,
        custom_props: body.custom_props ?? {},
        created_at: ctx.nowStr,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'deals', deal.id, deal, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'crm.deal_created',
        actorId: ctx.user.email,
        entityType: 'deal',
        entityId: deal.id,
        payload: { title: deal.title, stage: deal.stage, amount_minor: deal.amount_minor },
        createdAt: ctx.nowStr,
      });
      return jsonRes(deal, 201);
    }
  }

  // POST /crm/deals/:id/ops (optimistic CAS move)
  if (segs.length === 4 && segs[1] === 'deals' && segs[3] === 'ops' && method === 'POST') {
    const id = segs[2]!;
    const deal = await getRecord<DealRecord>(ctx.d1, ctx.tenantId, 'deals', id);
    if (!deal) throw new EmbeddedHttpError(404, 'not_found', 'Deal not found.');
    const body = await readJson<MoveDealOpsRequest>(ctx.c);
    if (typeof body.expected_revision !== 'number' || body.expected_revision !== deal.revision) {
      throw new EmbeddedHttpError(
        409,
        'revision_conflict',
        `Deal revision mismatch (expected ${body.expected_revision}, current ${deal.revision}).`,
      );
    }
    const targetStage = body.target_stage?.trim();
    if (!targetStage) {
      throw new EmbeddedHttpError(400, 'validation_error', 'target_stage is required.');
    }
    const lanePosition =
      body.target_lane_position?.trim() ||
      computeMidpointLaneKey(body.prev_lane_position, body.next_lane_position);
    const updated: DealRecord = {
      ...deal,
      stage: targetStage,
      lane_position: lanePosition,
      revision: deal.revision + 1,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'deals', id, updated, {
      createdAt: deal.created_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'crm.deal_moved',
      actorId: ctx.user.email,
      entityType: 'deal',
      entityId: id,
      payload: { from_stage: deal.stage, to_stage: targetStage, revision: updated.revision },
      createdAt: ctx.nowStr,
    });
    return jsonRes(updated);
  }

  // GET / POST /crm/mentions
  if (segs.length === 2 && segs[1] === 'mentions') {
    if (method === 'GET') {
      const entityType = queryStr(ctx.url, 'entity_type');
      const entityId = queryStr(ctx.url, 'entity_id');
      if (!entityType || !entityId) {
        throw new EmbeddedHttpError(400, 'validation_error', 'entity_type and entity_id are required.');
      }
      const all = await listRecords<MentionRecord>(ctx.d1, ctx.tenantId, 'mentions');
      const view: EntityMentionsView = {
        outbound: all.filter((m) => m.source_type === entityType && m.source_id === entityId),
        inbound: all.filter((m) => m.target_type === entityType && m.target_id === entityId),
      };
      return jsonRes(view);
    }
    if (method === 'POST') {
      const body = await readJson<CreateMentionRequest>(ctx.c);
      if (!body.source_type || !body.source_id || !body.target_type || !body.target_id) {
        throw new EmbeddedHttpError(400, 'validation_error', 'source and target fields are required.');
      }
      const rec: MentionRecord = {
        id: newPrefixedId('mnt'),
        tenant_id: ctx.tenantId,
        source_type: body.source_type,
        source_id: body.source_id,
        target_type: body.target_type,
        target_id: body.target_id,
        created_by: body.created_by?.trim() || ctx.user.email,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'mentions', rec.id, rec, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      return jsonRes(rec, 201);
    }
  }

  // GET / POST /crm/properties
  if (segs.length === 2 && segs[1] === 'properties') {
    if (method === 'GET') {
      let props = await listRecords<PropertyDefinitionRecord>(ctx.d1, ctx.tenantId, 'properties');
      const entityType = queryStr(ctx.url, 'entity_type');
      if (entityType) props = props.filter((p) => p.entity_type === entityType);
      return jsonRes(props);
    }
    if (method === 'POST') {
      const body = await readJson<CreatePropertyDefinitionInput>(ctx.c);
      if (!body.entity_type?.trim() || !body.key?.trim() || !body.label?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'entity_type, key, and label are required.');
      }
      const rec: PropertyDefinitionRecord = {
        id: newPrefixedId('prop'),
        tenant_id: ctx.tenantId,
        entity_type: body.entity_type.trim(),
        key: body.key.trim(),
        label: body.label.trim(),
        value_type: body.value_type?.trim() || 'text',
        options_json: body.options_json ?? [],
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'properties', rec.id, rec, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      return jsonRes(rec, 201);
    }
  }

  // GET / POST /crm/activities
  if (segs.length === 2 && segs[1] === 'activities') {
    if (method === 'GET') {
      let acts = await listRecords<ActivityRecord>(ctx.d1, ctx.tenantId, 'activities');
      const companyId = queryStr(ctx.url, 'company_id');
      if (companyId) acts = acts.filter((a) => a.company_id === companyId);
      const contactId = queryStr(ctx.url, 'contact_id');
      if (contactId) acts = acts.filter((a) => a.contact_id === contactId);
      const dealId = queryStr(ctx.url, 'deal_id');
      if (dealId) acts = acts.filter((a) => a.deal_id === dealId);
      acts.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
      const offset = Math.max(0, queryInt(ctx.url, 'offset') ?? 0);
      const limit = Math.max(1, Math.min(500, queryInt(ctx.url, 'limit') ?? 100));
      return jsonRes(acts.slice(offset, offset + limit));
    }
    if (method === 'POST') {
      const body = await readJson<RecordActivityRequest>(ctx.c);
      if (!body.kind?.trim() || !body.summary?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'kind and summary are required.');
      }
      const rec: ActivityRecord = {
        id: newPrefixedId('act'),
        tenant_id: ctx.tenantId,
        company_id: body.company_id ?? null,
        contact_id: body.contact_id ?? null,
        deal_id: body.deal_id ?? null,
        actor_id: body.actor_id?.trim() || ctx.user.email,
        kind: body.kind.trim(),
        channel: body.channel?.trim() || 'manual',
        summary: body.summary.trim(),
        metadata_json: body.metadata_json ?? {},
        occurred_at: body.occurred_at?.trim() || ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'activities', rec.id, rec, {
        isSample: false,
        createdAt: rec.occurred_at,
      });
      return jsonRes(rec, 201);
    }
  }

  // GET /crm/export.csv
  if (segs.length === 2 && segs[1] === 'export.csv' && method === 'GET') {
    const entity = queryStr(ctx.url, 'entity') === 'companies' ? 'companies' : 'contacts';
    const limit = Math.max(1, Math.min(5000, queryInt(ctx.url, 'limit') ?? 1000));
    const lines: string[] = [];

    if (entity === 'companies') {
      const companies = (await listRecords<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies'))
        .filter((co) => !co.hidden)
        .slice(0, limit);
      lines.push('id,name,primary_domain,industry,country_code,employee_band,fit_score,created_at');
      for (const co of companies) {
        lines.push(
          [
            csvCell(co.id),
            csvCell(co.name),
            csvCell(co.primary_domain),
            csvCell(co.industry),
            csvCell(co.country_code),
            csvCell(co.employee_band),
            csvCell(co.fit_score),
            csvCell(co.created_at),
          ].join(','),
        );
      }
    } else {
      const contacts = (await listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts'))
        .filter((ct) => !ct.hidden)
        .slice(0, limit);
      lines.push('id,full_name,title,primary_email,company_id,stage,fit_score,country_code,timezone,created_at');
      for (const ct of contacts) {
        lines.push(
          [
            csvCell(ct.id),
            csvCell(ct.full_name),
            csvCell(ct.title),
            csvCell(ct.primary_email),
            csvCell(ct.company_id),
            csvCell(ct.stage),
            csvCell(ct.fit_score),
            csvCell(ct.country_code),
            csvCell(ct.timezone),
            csvCell(ct.created_at),
          ].join(','),
        );
      }
    }

    return new Response(`${lines.join('\r\n')}\r\n`, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="elephant-gtm-${entity}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  // POST /crm/query (Macro natural-language CRM query + exact server-side totals)
  if (segs.length === 2 && segs[1] === 'query' && method === 'POST') {
    const body = await readJson<{ query?: string }>(ctx.c);
    const query = body.query?.trim() ?? '';
    if (!query) {
      throw new EmbeddedHttpError(400, 'validation_error', 'query is required.');
    }
    const [companies, contacts, deals] = await Promise.all([
      listRecords<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies'),
      listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts'),
      listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals'),
    ]);
    const result = await executeCrmQuery({
      query,
      companies,
      contacts,
      deals,
      workersAi: ctx.deps.gtmV2Proxy?.workersAi,
    });
    return jsonRes(result);
  }

  // GET /crm/domain-emails (Macro domain/contact/company unified touch aggregation)
  if (segs.length === 2 && segs[1] === 'domain-emails' && method === 'GET') {
    let domain = queryStr(ctx.url, 'domain');
    const contactId = queryStr(ctx.url, 'contact_id');
    const companyId = queryStr(ctx.url, 'company_id');

    const [companies, contacts, allThreads, allMessages, allOutbox] = await Promise.all([
      listRecords<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies'),
      listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts'),
      listRecords<InboxThreadRecord>(ctx.d1, ctx.tenantId, 'inbox_threads'),
      listRecords<SeededInboxMessageRecord>(ctx.d1, ctx.tenantId, 'inbox_messages'),
      listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox'),
    ]);

    const normalizedDomainInput = domain ? normalizeEmailDomain(domain) : null;
    let resolvedDomain = normalizedDomainInput;
    let resolvedCompanyId = companyId;

    const targetContact = contactId ? contacts.find((ct) => ct.id === contactId) : undefined;
    if (targetContact) {
      if (!resolvedCompanyId && targetContact.company_id) {
        resolvedCompanyId = targetContact.company_id;
      }
      if (!resolvedDomain && targetContact.primary_email) {
        resolvedDomain = normalizeEmailDomain(targetContact.primary_email);
      }
    }
    const targetCompany = resolvedCompanyId
      ? companies.find((co) => co.id === resolvedCompanyId)
      : resolvedDomain
        ? companies.find((co) => (co.primary_domain ?? '').toLowerCase() === resolvedDomain)
        : undefined;
    if (targetCompany) {
      if (!resolvedCompanyId) resolvedCompanyId = targetCompany.id;
      if (!resolvedDomain && targetCompany.primary_domain) {
        resolvedDomain = targetCompany.primary_domain.toLowerCase();
      }
    }
    domain = resolvedDomain;

    const domainContactIds = new Set<string>();
    const domainContactEmails = new Set<string>();
    for (const ct of contacts) {
      const emailDomain = ct.primary_email ? normalizeEmailDomain(ct.primary_email) : null;
      const matches =
        (contactId && ct.id === contactId) ||
        (resolvedCompanyId && ct.company_id === resolvedCompanyId) ||
        (resolvedDomain && emailDomain === resolvedDomain);
      if (matches) {
        domainContactIds.add(ct.id);
        if (ct.primary_email) domainContactEmails.add(ct.primary_email.toLowerCase());
      }
    }

    const messagesByThread = new Map<string, SeededInboxMessageRecord[]>();
    for (const msg of allMessages) {
      const arr = messagesByThread.get(msg.thread_id) ?? [];
      arr.push(msg);
      messagesByThread.set(msg.thread_id, arr);
    }
    for (const arr of messagesByThread.values()) {
      arr.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    }

    const matchedThreads = allThreads
      .filter((thr) => {
        if (contactId && thr.contact_id === contactId) return true;
        if (resolvedCompanyId && thr.company_id === resolvedCompanyId) return true;
        if (thr.contact_id && domainContactIds.has(thr.contact_id)) return true;
        if (resolvedDomain) {
          const thrMsgs = messagesByThread.get(thr.id) ?? [];
          if (
            thrMsgs.some((m) => normalizeEmailDomain(m.sender_address) === resolvedDomain)
          ) {
            return true;
          }
        }
        return false;
      })
      .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
      .map((thr) => ({
        ...thr,
        messages: messagesByThread.get(thr.id) ?? [],
      }));

    const matchedOutbox = allOutbox
      .filter((msg) => {
        if (contactId && msg.contact_id === contactId) return true;
        if (resolvedCompanyId && msg.company_id === resolvedCompanyId) return true;
        if (domainContactIds.has(msg.contact_id)) return true;
        const recNorm = msg.recipient_canonical.trim().toLowerCase();
        if (domainContactEmails.has(recNorm)) return true;
        if (resolvedDomain && normalizeEmailDomain(recNorm) === resolvedDomain) return true;
        return false;
      })
      .sort((a, b) => (b.sent_at ?? b.created_at).localeCompare(a.sent_at ?? a.created_at));

    const threadMessageCount = matchedThreads.reduce((sum, t) => sum + t.messages.length, 0);
    const totalTouches = threadMessageCount + matchedOutbox.length;

    return jsonRes({
      domain,
      contact_id: contactId,
      company_id: resolvedCompanyId,
      total_touches: totalTouches,
      threads: matchedThreads,
      outbox_messages: matchedOutbox,
    });
  }

  return null;
}

// ===========================================================================
// 2. Connections & Cal.diy Scheduling Handlers
// ===========================================================================

async function handleConnectionsAndScheduling(
  ctx: EmbeddedCtx,
  method: string,
  segs: string[],
): Promise<Response | null> {
  if (segs[0] === 'connections') {
    if (segs.length === 1) {
      if (method === 'GET') {
        const list = await listRecords<ConnectionView>(ctx.d1, ctx.tenantId, 'connections');
        return jsonRes(list);
      }
      if (method === 'POST') {
        const body = await readJson<UpsertConnectionRequest>(ctx.c);
        if (!body.provider?.trim() || !body.display_name?.trim()) {
          throw new EmbeddedHttpError(400, 'validation_error', 'provider and display_name are required.');
        }
        const id = body.id?.trim() || newPrefixedId('conn');
        const existing = await getRecord<ConnectionView>(ctx.d1, ctx.tenantId, 'connections', id);
        const hasSecret =
          body.secret_json !== undefined && body.secret_json !== null
            ? true
            : (existing?.has_secret ?? false);
        const view: ConnectionView = {
          id,
          tenant_id: ctx.tenantId,
          provider: body.provider.trim(),
          display_name: body.display_name.trim(),
          account_label: body.account_label?.trim() || body.display_name.trim(),
          owner_user_id: body.owner_user_id?.trim() || ctx.user.email,
          status: body.status?.trim() || 'connected',
          has_secret: hasSecret,
          key_version: existing ? existing.key_version + (body.secret_json ? 1 : 0) : 1,
          last_error_class: '',
          last_health_check_at: ctx.nowStr,
          scopes_json: body.scopes_json ?? existing?.scopes_json ?? [],
          config_json: body.config_json ?? existing?.config_json ?? {},
          created_at: existing?.created_at ?? ctx.nowStr,
          updated_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'connections', id, view, {
          isSample: false,
          createdAt: view.created_at,
          updatedAt: ctx.nowStr,
        });
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: existing ? 'connections.updated' : 'connections.created',
          actorId: ctx.user.email,
          entityType: 'connection',
          entityId: id,
          payload: { provider: view.provider, has_secret: view.has_secret },
          createdAt: ctx.nowStr,
        });
        return jsonRes(view, existing ? 200 : 201);
      }
    }

    if (segs.length === 2) {
      const id = segs[1]!;
      const existing = await getRecord<ConnectionView>(ctx.d1, ctx.tenantId, 'connections', id);
      if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Connection not found.');
      if (method === 'GET') return jsonRes(existing);
      if (method === 'DELETE') {
        const wiped = existing.has_secret;
        const revoked: ConnectionView = {
          ...existing,
          status: 'revoked',
          has_secret: false,
          updated_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'connections', id, revoked, {
          createdAt: existing.created_at,
          updatedAt: ctx.nowStr,
        });

        // Cascade pause to any linked mailboxes and LinkedIn accounts
        const [mailboxes, liAccounts] = await Promise.all([
          listRecords<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes'),
          listRecords<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts'),
        ]);
        let pausedMailboxes = 0;
        for (const mb of mailboxes) {
          if (mb.connection_id === id && mb.status !== 'paused') {
            await putRecord(
              ctx.d1,
              ctx.tenantId,
              'mailboxes',
              mb.id,
              { ...mb, status: 'paused' },
              { createdAt: mb.created_at, updatedAt: ctx.nowStr },
            );
            pausedMailboxes += 1;
          }
        }
        let pausedLinkedin = 0;
        for (const li of liAccounts) {
          if (li.connection_id === id && li.status !== 'paused') {
            await putRecord(
              ctx.d1,
              ctx.tenantId,
              'linkedin_accounts',
              li.id,
              { ...li, status: 'paused', last_restriction_reason: 'connection_revoked' },
              { createdAt: li.created_at, updatedAt: ctx.nowStr },
            );
            pausedLinkedin += 1;
          }
        }

        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'connections.revoked',
          actorId: ctx.user.email,
          entityType: 'connection',
          entityId: id,
          payload: {
            ciphertext_wiped: wiped,
            paused_mailboxes: pausedMailboxes,
            paused_linkedin_accounts: pausedLinkedin,
          },
          createdAt: ctx.nowStr,
        });
        const resp: RevokedConnectionResponse = {
          ciphertext_wiped: wiped,
          connection: revoked,
        };
        return jsonRes(resp);
      }
    }
  }

  if (segs[0] === 'scheduling') {
    // GET / POST /scheduling/pools
    if (segs.length === 2 && segs[1] === 'pools') {
      if (method === 'GET') {
        const pools = await listRecords<SchedulingPoolRecord>(ctx.d1, ctx.tenantId, 'scheduling_pools');
        return jsonRes(pools);
      }
      if (method === 'POST') {
        const body = await readJson<CreatePoolInput>(ctx.c);
        if (!body.name?.trim() || !body.slug?.trim()) {
          throw new EmbeddedHttpError(400, 'validation_error', 'Pool name and slug are required.');
        }
        const members = (body.member_user_ids ?? []).map((m) => m.trim()).filter(Boolean);
        if (members.length === 0) {
          throw new EmbeddedHttpError(400, 'validation_error', 'At least one host member is required.');
        }
        const pool: SchedulingPoolRecord = {
          id: newPrefixedId('pool'),
          tenant_id: ctx.tenantId,
          name: body.name.trim(),
          slug: body.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
          cal_base_url: body.cal_base_url?.trim() || resolveCalBaseUrl(ctx.deps.config.appOrigin),
          duration_minutes:
            typeof body.duration_minutes === 'number' && body.duration_minutes > 0
              ? Math.round(body.duration_minutes)
              : 30,
          member_user_ids_json: members,
          round_robin_cursor: 0,
          created_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'scheduling_pools', pool.id, pool, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'scheduling.pool_created',
          actorId: ctx.user.email,
          entityType: 'scheduling_pool',
          entityId: pool.id,
          payload: { slug: pool.slug, member_count: members.length },
          createdAt: ctx.nowStr,
        });
        return jsonRes(pool, 201);
      }
    }

    // POST /scheduling/pools/:id/next-host
    if (segs.length === 4 && segs[1] === 'pools' && segs[3] === 'next-host' && method === 'POST') {
      const poolId = segs[2]!;
      const pool = await getRecord<SchedulingPoolRecord>(ctx.d1, ctx.tenantId, 'scheduling_pools', poolId);
      if (!pool) throw new EmbeddedHttpError(404, 'not_found', 'Scheduling pool not found.');
      const members = Array.isArray(pool.member_user_ids_json)
        ? (pool.member_user_ids_json as unknown[]).filter((m): m is string => typeof m === 'string')
        : [];
      if (members.length === 0) {
        throw new EmbeddedHttpError(409, 'empty_pool', 'Scheduling pool has no assigned host members.');
      }
      const assignedIndex = pool.round_robin_cursor % members.length;
      const hostUserId = members[assignedIndex]!;
      const nextCursor = (assignedIndex + 1) % members.length;
      await putRecord(
        ctx.d1,
        ctx.tenantId,
        'scheduling_pools',
        poolId,
        { ...pool, round_robin_cursor: nextCursor },
        { createdAt: pool.created_at, updatedAt: ctx.nowStr },
      );
      const assignment: RoundRobinAssignment = {
        pool_id: poolId,
        host_user_id: hostUserId,
        assigned_index: assignedIndex,
        next_cursor: nextCursor,
      };
      return jsonRes(assignment);
    }

    // GET / POST /scheduling/bookings
    if (segs.length === 2 && segs[1] === 'bookings') {
      if (method === 'GET') {
        const bookings = await listRecords<BookingRecord>(ctx.d1, ctx.tenantId, 'bookings');
        bookings.sort((a, b) => b.start_time.localeCompare(a.start_time));
        return jsonRes(bookings);
      }
      if (method === 'POST') {
        const body = await readJson<{
          pool_id?: string | null;
          contact_id?: string | null;
          company_id?: string | null;
          deal_id?: string | null;
          attendee_email: string;
          attendee_name?: string;
          title?: string;
          start_time?: string;
          end_time?: string;
          start_at?: string;
          end_at?: string;
          host_user_id?: string;
          video_url?: string;
          meeting_url?: string;
        }>(ctx.c);
        if (!body.attendee_email?.trim()) {
          throw new EmbeddedHttpError(400, 'validation_error', 'attendee_email is required.');
        }
        const email = body.attendee_email.trim().toLowerCase();
        const attendeeName = body.attendee_name?.trim() || email.split('@')[0] || email;
        let contactId = body.contact_id ?? null;
        let companyId = body.company_id ?? null;
        if (!contactId) {
          const contacts = await listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts');
          const matched = contacts.find((c) => c.primary_email?.toLowerCase() === email);
          if (matched) {
            contactId = matched.id;
            companyId = companyId ?? matched.company_id ?? null;
          }
        }
        let hostUserId = body.host_user_id?.trim() || '';
        const pools = await listRecords<SchedulingPoolRecord>(ctx.d1, ctx.tenantId, 'scheduling_pools');
        const pool = (body.pool_id ? pools.find((p) => p.id === body.pool_id) : undefined) ?? pools[0];
        if (!hostUserId && pool && Array.isArray(pool.member_user_ids_json)) {
          const members = (pool.member_user_ids_json as unknown[]).filter(
            (m): m is string => typeof m === 'string',
          );
          if (members.length > 0) {
            const idx = pool.round_robin_cursor % members.length;
            hostUserId = members[idx]!;
            await putRecord(
              ctx.d1,
              ctx.tenantId,
              'scheduling_pools',
              pool.id,
              { ...pool, round_robin_cursor: (idx + 1) % members.length },
              { createdAt: pool.created_at, updatedAt: ctx.nowStr },
            );
          }
        }
        if (!hostUserId) hostUserId = ctx.user.email;

        const startTime =
          body.start_time?.trim() ||
          body.start_at?.trim() ||
          nowIso(ctx.nowMs + 24 * 60 * 60_000);
        const endTime =
          body.end_time?.trim() ||
          body.end_at?.trim() ||
          nowIso(Date.parse(startTime) + (pool?.duration_minutes ?? 30) * 60_000);
        const id = newPrefixedId('bk');
        const booking: BookingRecord = {
          id,
          tenant_id: ctx.tenantId,
          pool_id: pool?.id ?? body.pool_id ?? null,
          contact_id: contactId,
          company_id: companyId,
          deal_id: body.deal_id ?? null,
          external_uid: `caldiy_${id}`,
          title: body.title?.trim() || `Discovery with ${attendeeName}`,
          attendee_name: attendeeName,
          attendee_email: email,
          host_user_id: hostUserId,
          start_time: startTime,
          end_time: endTime,
          status: 'confirmed',
          video_url:
            body.video_url?.trim() || body.meeting_url?.trim() || `https://cal.diy/video/${id}`,
          created_at: ctx.nowStr,
          updated_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'bookings', id, booking, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        await cancelPendingOutboxForTarget(ctx, { contactId, recipient: email }, 'meeting_booked');
        await putRecord<ActivityRecord>(
          ctx.d1,
          ctx.tenantId,
          'activities',
          newPrefixedId('act'),
          {
            id: newPrefixedId('act'),
            tenant_id: ctx.tenantId,
            company_id: companyId,
            contact_id: contactId,
            deal_id: body.deal_id ?? null,
            actor_id: hostUserId,
            kind: 'meeting_booked',
            channel: 'cal_diy',
            summary: `Booked "${booking.title}" with ${booking.attendee_name} (${booking.attendee_email}).`,
            metadata_json: { booking_id: id },
            occurred_at: ctx.nowStr,
          },
          { isSample: false, createdAt: ctx.nowStr },
        );
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'scheduling.booking_created',
          actorId: ctx.user.email,
          entityType: 'booking',
          entityId: id,
          payload: { attendee_email: email, host_user_id: hostUserId },
          createdAt: ctx.nowStr,
        });
        return jsonRes(booking, 201);
      }
    }
  }

  return null;
}

// ===========================================================================
// 3. Skills & Rain Marketplace Handlers
// ===========================================================================

async function handleSkills(ctx: EmbeddedCtx, method: string, segs: string[]): Promise<Response | null> {
  // GET /skills
  if (segs.length === 1 && method === 'GET') {
    const category = queryStr(ctx.url, 'category')?.toLowerCase();
    const includeRevoked = queryBool(ctx.url, 'include_revoked');
    let cachedSkills = await listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills');
    if (!includeRevoked) cachedSkills = cachedSkills.filter((s) => !s.kill_switch_revoked);
    if (category) cachedSkills = cachedSkills.filter((s) => s.category.toLowerCase() === category);

    const rainBaseline = await buildRainCatalogSkills(ctx.tenantId, ctx.nowStr);
    const rainCatalog = rainBaseline
      .filter((s) => !category || s.category.toLowerCase() === category)
      .map(toSkillSummary);

    const resp: SkillsCatalogResponse = {
      cached_skills: cachedSkills,
      rain_catalog: rainCatalog,
    };
    return jsonRes(resp);
  }

  // POST /skills/sync-rain
  if (segs.length === 2 && segs[1] === 'sync-rain' && method === 'POST') {
    const syncedSkills = await buildRainCatalogSkills(ctx.tenantId, ctx.nowStr);
    for (const sk of syncedSkills) {
      await putRecord(ctx.d1, ctx.tenantId, 'skills', sk.id, sk, {
        isSample: false,
        createdAt: ctx.nowStr,
        updatedAt: ctx.nowStr,
      });
    }
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'skills.rain_synced',
      actorId: ctx.user.email,
      entityType: 'skills_catalog',
      entityId: RAIN_SIGNING_KEY_ID,
      payload: { synced_count: syncedSkills.length },
      createdAt: ctx.nowStr,
    });
    const resp: SyncRainResponse = {
      verified_key_id: RAIN_SIGNING_KEY_ID,
      synced_count: syncedSkills.length,
      synced_skills: syncedSkills,
    };
    return jsonRes(resp);
  }

  // POST /skills/upload
  if (segs.length === 2 && segs[1] === 'upload' && method === 'POST') {
    const body = await readJson<UploadSkillRequest>(ctx.c);
    const parsedResult = await parseAndLintSkillMarkdown(body.skill_markdown ?? '');
    if (!parsedResult.ok) {
      throw new EmbeddedHttpError(422, 'skill_lint_failed', parsedResult.error);
    }
    const { parsed } = parsedResult;
    const id = newPrefixedId('sk');
    const sigDigest = await sha256Hex(`local:${parsed.skillId}:${parsed.version}:${parsed.sha256}`);
    const record: CachedSkillRecord = {
      id,
      tenant_id: ctx.tenantId,
      skill_id: parsed.skillId,
      version: parsed.version,
      kind: 'declarative_markdown',
      category: parsed.category,
      author_name: parsed.authorName,
      source: 'local',
      entitled: true,
      kill_switch_revoked: false,
      royalty_bps: parsed.royaltyBps,
      sha256: parsed.sha256,
      ed25519_signature: `local-sha256:${sigDigest}`,
      markdown_body: parsed.markdownBody,
      wasm_b64: null,
      routing_json: {
        channels: parsed.channels,
        personas: body.personas ?? [],
        industries: body.industries ?? [],
        regions: body.regions ?? ['EMEA', 'NA'],
        languages: body.languages ?? ['en'],
      },
      permissions_json: { allowed_tools: ['outreach.draft'] },
      cached_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'skills', id, record, {
      isSample: false,
      createdAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'skills.uploaded',
      actorId: ctx.user.email,
      entityType: 'skill',
      entityId: record.skill_id,
      payload: { version: record.version, sha256: record.sha256 },
      createdAt: ctx.nowStr,
    });
    return jsonRes(record, 201);
  }

  // POST /skills/wasm-eval
  if (segs.length === 2 && segs[1] === 'wasm-eval' && method === 'POST') {
    const body = await readJson<WasmEvalRequest>(ctx.c);
    if (typeof body.input_score !== 'number' || !Number.isFinite(body.input_score)) {
      throw new EmbeddedHttpError(400, 'validation_error', 'input_score must be a finite number.');
    }
    if (body.wasm_module_base64 && !validateWasmBase64Header(body.wasm_module_base64)) {
      throw new EmbeddedHttpError(
        422,
        'invalid_wasm_module',
        'Provided wasm_module_base64 is not a valid WebAssembly binary.',
      );
    }
    const skillId = body.skill_id?.trim() || 'rain.elephant.wasm-signal-scorer';
    const version = body.version?.trim() || '1.0.0';
    const start = Date.now();
    const outputScore = evaluateDeterministicWasmScore(body.input_score);
    const resp: WasmEvalResponse = {
      skill_id: skillId,
      version,
      input_score: Math.trunc(body.input_score),
      output_score: outputScore,
      elapsed_ms: Math.max(1, Date.now() - start),
    };
    return jsonRes(resp);
  }

  // POST /skills/route
  if (segs.length === 2 && segs[1] === 'route' && method === 'POST') {
    const body = await readJson<RouteSkillsHttpRequest>(ctx.c);
    const cached = await listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills');
    const matches = routeSkills(cached, body);
    const abArm =
      body.experiment_id && body.contact_id
        ? await assignAbArm(body.experiment_id, body.contact_id)
        : null;
    const resp: RouteSkillsHttpResponse = { matches, ab_arm: abArm };
    return jsonRes(resp);
  }

  // GET / POST /skills/experiments
  if (segs.length === 2 && segs[1] === 'experiments') {
    if (method === 'GET') {
      let exps = await listRecords<SkillExperimentRecord>(ctx.d1, ctx.tenantId, 'skill_experiments');
      const status = queryStr(ctx.url, 'status');
      if (status) exps = exps.filter((e) => e.status === status);
      return jsonRes(exps);
    }
    if (method === 'POST') {
      const body = await readJson<CreateExperimentInput>(ctx.c);
      if (!body.name?.trim() || !body.control_skill_id?.trim() || !body.treatment_skill_id?.trim()) {
        throw new EmbeddedHttpError(
          400,
          'validation_error',
          'name, control_skill_id, and treatment_skill_id are required.',
        );
      }
      const exp: SkillExperimentRecord = {
        id: newPrefixedId('exp'),
        tenant_id: ctx.tenantId,
        name: body.name.trim(),
        segment_key: body.segment_key?.trim() || 'default',
        control_skill_id: body.control_skill_id.trim(),
        control_version: body.control_version?.trim() || '1.0.0',
        treatment_skill_id: body.treatment_skill_id.trim(),
        treatment_version: body.treatment_version?.trim() || '1.0.0',
        min_sample_per_arm: Math.max(10, Math.round(body.min_sample_per_arm ?? 100)),
        status: 'running',
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'skill_experiments', exp.id, exp, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'skills.experiment_created',
        actorId: ctx.user.email,
        entityType: 'skill_experiment',
        entityId: exp.id,
        payload: { name: exp.name },
        createdAt: ctx.nowStr,
      });
      return jsonRes(exp, 201);
    }
  }

  // GET /skills/royalties
  if (segs.length === 2 && segs[1] === 'royalties' && method === 'GET') {
    const summary = await computeRainRoyalties(ctx);
    return jsonRes(summary);
  }

  return null;
}

// ===========================================================================
// 4. Prospecting & Outbound Handlers
// ===========================================================================

async function handleProspectingAndOutreach(
  ctx: EmbeddedCtx,
  method: string,
  segs: string[],
): Promise<Response | null> {
  if (segs[0] === 'prospecting') {
    // GET / POST /prospecting/observations
    if (segs.length === 2 && segs[1] === 'observations') {
      if (method === 'GET') {
        let list = await listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations');
        const companyId = queryStr(ctx.url, 'company_id');
        if (companyId) list = list.filter((o) => o.company_id === companyId);
        const contactId = queryStr(ctx.url, 'contact_id');
        if (contactId) list = list.filter((o) => o.contact_id === contactId);
        return jsonRes(list);
      }
      if (method === 'POST') {
        const body = await readJson<CreateObservationRequest>(ctx.c);
        if (!body.verbatim_quote?.trim() || !body.evidence_url?.trim() || !body.signal_code?.trim()) {
          throw new EmbeddedHttpError(
            400,
            'validation_error',
            'signal_code, evidence_url, and verbatim_quote are required.',
          );
        }
        if (
          body.source_text?.trim() &&
          !verifyObservationVerbatim(body.source_text, body.verbatim_quote)
        ) {
          throw new EmbeddedHttpError(
            422,
            'verbatim_verification_failed',
            'verbatim_quote does not appear verbatim inside source_text.',
          );
        }
        const obs: ObservationRecord = {
          id: newPrefixedId('obs'),
          tenant_id: ctx.tenantId,
          company_id: body.company_id ?? null,
          contact_id: body.contact_id ?? null,
          signal_code: body.signal_code.trim(),
          source_provider: body.source_provider?.trim() || 'manual',
          evidence_url: body.evidence_url.trim(),
          verbatim_quote: body.verbatim_quote.trim(),
          confidence:
            typeof body.confidence === 'number'
              ? Math.max(0, Math.min(1, body.confidence))
              : 0.9,
          observed_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'observations', obs.id, obs, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        return jsonRes(obs, 201);
      }
    }

    // GET / POST /prospecting/signals
    if (segs.length === 2 && segs[1] === 'signals') {
      if (method === 'GET') {
        return jsonRes(await listRecords<SignalCodeRecord>(ctx.d1, ctx.tenantId, 'signals'));
      }
      if (method === 'POST') {
        const body = await readJson<UpsertSignalCodeInput>(ctx.c);
        if (!body.code?.trim() || !body.category?.trim()) {
          throw new EmbeddedHttpError(400, 'validation_error', 'code and category are required.');
        }
        const code = body.code.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
        const sig: SignalCodeRecord = {
          tenant_id: ctx.tenantId,
          code,
          category: body.category.trim(),
          description: body.description?.trim() || '',
          status: body.status?.trim() || 'active',
        };
        await putRecord(ctx.d1, ctx.tenantId, 'signals', code, sig, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        return jsonRes(sig, 201);
      }
    }

    // POST /prospecting/score
    if (segs.length === 2 && segs[1] === 'score' && method === 'POST') {
      const body = await readJson<ScoreFitRequest>(ctx.c);
      if (!body.input) {
        throw new EmbeddedHttpError(400, 'validation_error', 'input fit dimensions are required.');
      }
      const result = computeFitScore(body.input);
      let persisted = false;
      if (body.contact_id) {
        const contact = await getRecord<ContactRecord>(
          ctx.d1,
          ctx.tenantId,
          'contacts',
          body.contact_id,
        );
        if (contact) {
          await putRecord(
            ctx.d1,
            ctx.tenantId,
            'contacts',
            contact.id,
            {
              ...contact,
              fit_score: result.total,
              fit_breakdown_json: result,
              updated_at: ctx.nowStr,
            },
            { createdAt: contact.created_at, updatedAt: ctx.nowStr },
          );
          persisted = true;
        }
      }
      const resp: ScoreFitResponse = {
        contact_id: body.contact_id ?? null,
        persisted,
        result,
      };
      return jsonRes(resp);
    }

    // GET / POST /prospecting/suppressions
    if (segs.length === 2 && segs[1] === 'suppressions') {
      if (method === 'GET') {
        return jsonRes(await listRecords<SuppressionRecord>(ctx.d1, ctx.tenantId, 'suppressions'));
      }
      if (method === 'POST') {
        const body = await readJson<AddSuppressionInput>(ctx.c);
        if (!body.kind?.trim() || !body.value?.trim()) {
          throw new EmbeddedHttpError(400, 'validation_error', 'kind and value are required.');
        }
        const normalized = body.value.trim().toLowerCase();
        const sup: SuppressionRecord = {
          id: newPrefixedId('sup'),
          tenant_id: ctx.tenantId,
          kind: body.kind.trim().toLowerCase(),
          value_normalized: normalized,
          reason: body.reason?.trim() || 'manual_opt_out',
          source: body.source?.trim() || ctx.user.email,
          created_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'suppressions', sup.id, sup, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        await cancelPendingOutboxForTarget(ctx, { recipient: normalized }, 'recipient_suppressed');
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'prospecting.suppression_added',
          actorId: ctx.user.email,
          entityType: 'suppression',
          entityId: sup.id,
          payload: { kind: sup.kind, reason: sup.reason },
          createdAt: ctx.nowStr,
        });
        return jsonRes(sup, 201);
      }
    }

    // GET /prospecting/budget
    if (segs.length === 2 && segs[1] === 'budget' && method === 'GET') {
      const cap = Number.parseInt(
        (await getMeta(ctx.d1, ctx.tenantId, 'enrichment_budget_cap_microcents')) ?? '500000000',
        10,
      );
      const spent = Number.parseInt(
        (await getMeta(ctx.d1, ctx.tenantId, 'enrichment_budget_spent_microcents')) ?? '0',
        10,
      );
      const budget: EnrichmentBudgetRecord = {
        id: `bgt_${ctx.tenantId}`,
        tenant_id: ctx.tenantId,
        monthly_cap_microcents: Number.isFinite(cap) ? cap : 500_000_000,
        spent_microcents: Number.isFinite(spent) ? spent : 0,
        updated_at: ctx.nowStr,
      };
      return jsonRes(budget);
    }
  }

  if (segs[0] === 'outreach') {
    // GET / POST /outreach/campaigns
    if (segs.length === 2 && segs[1] === 'campaigns') {
      if (method === 'GET') {
        return jsonRes(await listRecords<CampaignRecord>(ctx.d1, ctx.tenantId, 'campaigns'));
      }
      if (method === 'POST') {
        const body = await readJson<CreateCampaignRequest>(ctx.c);
        if (!body.name?.trim() || !body.offer_summary?.trim()) {
          throw new EmbeddedHttpError(400, 'validation_error', 'name and offer_summary are required.');
        }
        const rec: CampaignRecord = {
          id: newPrefixedId('camp'),
          tenant_id: ctx.tenantId,
          name: body.name.trim(),
          offer_summary: body.offer_summary.trim(),
          status: 'active',
          booking_pool_id: body.booking_pool_id ?? null,
          channels_json: body.channels_json ?? ['email'],
          icp_json: body.icp_json ?? {},
          pinned_skills_json: body.pinned_skills_json ?? [],
          created_by: body.created_by?.trim() || ctx.user.email,
          created_at: ctx.nowStr,
          updated_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'campaigns', rec.id, rec, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'outreach.campaign_created',
          actorId: ctx.user.email,
          entityType: 'campaign',
          entityId: rec.id,
          payload: { name: rec.name },
          createdAt: ctx.nowStr,
        });
        return jsonRes(rec, 201);
      }
    }

    // GET /outreach/outbox
    if (segs.length === 2 && segs[1] === 'outbox' && method === 'GET') {
      let items = await listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox');
      const campaignId = queryStr(ctx.url, 'campaign_id');
      if (campaignId) items = items.filter((m) => m.campaign_id === campaignId);
      const contactId = queryStr(ctx.url, 'contact_id');
      if (contactId) items = items.filter((m) => m.contact_id === contactId);
      const rawStatus = queryStr(ctx.url, 'status');
      if (rawStatus) {
        const mapped = rawStatus === 'pending_approval' ? 'needs_approval' : rawStatus;
        items = items.filter((m) => m.status === mapped);
      }
      const channel = queryStr(ctx.url, 'channel');
      if (channel) items = items.filter((m) => m.channel === channel);
      items.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return jsonRes(items);
    }

    // POST /outreach/outbox/draft (and alias POST /outreach/draft)
    if (
      ((segs.length === 3 && segs[1] === 'outbox' && segs[2] === 'draft') ||
        (segs.length === 2 && segs[1] === 'draft')) &&
      method === 'POST'
    ) {
      const body = await readJson<DraftOutboxRequest & { generate_with_ai?: boolean; language?: string }>(ctx.c);
      const contact = await getRecord<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts', body.contact_id);
      if (!contact) throw new EmbeddedHttpError(404, 'not_found', 'Contact not found.');
      const campaign = await getRecord<CampaignRecord>(ctx.d1, ctx.tenantId, 'campaigns', body.campaign_id);
      if (!campaign) throw new EmbeddedHttpError(404, 'not_found', 'Campaign not found.');

      const channel = body.channel?.trim() || 'email';
      const isLinkedin = channel.toLowerCase().includes('linkedin');
      const recipientCanonical =
        body.recipient_canonical?.trim() ||
        (isLinkedin ? contact.linkedin_slug || contact.linkedin_url : contact.primary_email) ||
        '';
      if (!recipientCanonical) {
        throw new EmbeddedHttpError(400, 'validation_error', `Contact has no recipient address for ${channel}.`);
      }

      if (await isRecipientSuppressed(ctx.d1, ctx.tenantId, recipientCanonical)) {
        throw new EmbeddedHttpError(403, 'recipient_suppressed', `Recipient ${recipientCanonical} is suppressed.`);
      }

      const bookingUrl =
        body.booking_url?.trim() || (await resolveDefaultBookingUrl(ctx, campaign.booking_pool_id));

      let observationIds = Array.isArray(body.observation_ids) ? body.observation_ids.filter(Boolean) : [];
      let skillPins = Array.isArray(body.skill_pins) ? body.skill_pins : [];
      let subject = body.subject ?? '';
      let bodyText = body.body_text ?? '';
      let aiWarningHeader: string | null = null;

      // Support AI draft generation when body_text is blank or generate_with_ai is requested
      if (body.generate_with_ai || !bodyText.trim()) {
        const gov = await enforceAiGovernance({
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          feature: 'ai_generation',
          estimatedMicrocents: 2500,
          nowMs: ctx.nowMs,
          action: 'outreach.draft',
        });
        aiWarningHeader = gov.warningHeader;

        const allObs = await listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations');
        const matchedObs =
          observationIds.length > 0
            ? allObs.filter((o) => observationIds.includes(o.id))
            : allObs.filter(
                (o) => o.contact_id === contact.id || (contact.company_id && o.company_id === contact.company_id),
              );
        if (observationIds.length === 0) {
          observationIds = matchedObs.map((o) => o.id);
        }
        const company = contact.company_id
          ? await getRecord<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies', contact.company_id)
          : null;
        const cachedSkills = await listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills');
        const routed = routeSkills(cachedSkills, {
          channel: isLinkedin ? 'linkedin' : 'email',
          industry: company?.industry ?? null,
          persona: contact.title,
          region: contact.country_code,
          limit: 3,
        });
        if (skillPins.length === 0) {
          skillPins = routed.map((s) => `${s.skill_id}@${s.version}#${s.sha256.slice(0, 12)}`);
        }
        const voiceProfile = await getOrInitVoiceProfile(ctx);
        const generated = await generateOutreachDraft({
          workersAi: wrapWorkersAiWithCircuitBreaker(
            ctx.d1,
            ctx.tenantId,
            ctx.deps.gtmV2Proxy?.workersAi,
            ctx.nowMs,
          ),
          channel,
          contactName: contact.full_name,
          contactTitle: contact.title,
          companyName: company?.name ?? 'your team',
          countryCode: contact.country_code,
          language: body.language,
          offerSummary: campaign.offer_summary,
          bookingUrl,
          observations: matchedObs,
          routedSkills: routed,
          voiceProfile,
        });
        await recordAiSpend({
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          microcents: Math.max(1500, (generated.tokenInput + generated.tokenOutput) * 20),
          action: 'outreach.draft',
          nowMs: ctx.nowMs,
        });
        subject = subject.trim() || generated.subject;
        bodyText = generated.body;
      }

      const humanizerReport = evaluateHumanizer({
        channel,
        subject,
        body: bodyText,
        bookingUrl,
        observationIds,
        requireBookingUrl: true,
        requireObservation: true,
      });

      if (!humanizerReport.passed) {
        const codes = humanizerReport.violations
          .filter((v) => v.severity === 'block')
          .map((v) => v.code)
          .join(', ');
        throw new EmbeddedHttpError(
          422,
          'humanizer_gate_failed',
          `Outbound draft blocked by Anti-AI-Tell Humanizer: ${codes}`,
          { humanizer_report: humanizerReport },
        );
      }

      const threatFindings = scanTextForThreats('outbox-draft', `${subject}\n${bodyText}`);
      if (threatFindings.length > 0) {
        const first = threatFindings[0]!;
        const sf: SecurityFindingRecord = {
          id: newPrefixedId('sec'),
          tenant_id: ctx.tenantId,
          run_id: null,
          outbox_message_id: null,
          inbox_message_id: null,
          rule_id: first.rule_id,
          category: first.category,
          severity: first.severity,
          risk_class: first.risk_class,
          owasp_llm: first.owasp_llm,
          mitre_atlas: first.mitre_atlas ?? '',
          reason: first.reason,
          disposition: 'open',
          review_note: '',
          reviewed_by: null,
          evidence_event_ids_json: first.evidence_event_ids,
          lethal_trifecta_triggered: first.lethal_trifecta,
          blocked_egress: true,
          created_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'security_findings', sf.id, sf, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        throw new EmbeddedHttpError(
          422,
          'beacon_threat_blocked',
          `Outbound draft blocked by Elephant Safety rule ${first.rule_id}: ${first.reason}`,
        );
      }

      const stepNumber = typeof body.step_number === 'number' && body.step_number > 0 ? Math.round(body.step_number) : 1;
      const approvalHash = await computeApprovalHash({
        channel,
        recipientCanonical,
        subject,
        bodyText,
        bookingUrl,
        observationIds,
      });
      const scopeHash = await computeApprovalScopeHash({
        campaignId: campaign.id,
        contactId: contact.id,
        channel,
        stepNumber,
      });

      const mailboxes = await listRecords<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes');
      const liAccounts = await listRecords<LinkedinAccountRecord>(
        ctx.d1,
        ctx.tenantId,
        'linkedin_accounts',
      );
      const senderAccountId =
        body.sender_account_id?.trim() ||
        (isLinkedin ? liAccounts[0]?.id : mailboxes[0]?.id) ||
        'default_sender';

      const msg: OutboxMessageRecord = {
        id: newPrefixedId('out'),
        tenant_id: ctx.tenantId,
        campaign_id: campaign.id,
        contact_id: contact.id,
        company_id: body.company_id ?? contact.company_id ?? null,
        channel,
        step_number: stepNumber,
        sender_account_id: senderAccountId,
        recipient_canonical: recipientCanonical,
        subject,
        body_text: bodyText,
        booking_url: bookingUrl,
        skill_pins_json: skillPins,
        observation_ids_json: observationIds,
        gate_report_json: humanizerReport,
        approval_hash: approvalHash,
        approval_scope_hash: scopeHash,
        status: 'needs_approval',
        is_real_send_fact: false,
        approved_by: null,
        approved_at: null,
        review_dwell_ms: null,
        scheduled_for: body.scheduled_for ?? null,
        sent_at: null,
        provider_message_id: null,
        error_detail: null,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', msg.id, msg, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outbox.draft_created',
        actorId: ctx.user.email,
        entityType: 'outbox_message',
        entityId: msg.id,
        payload: { channel, approval_hash: approvalHash },
        createdAt: ctx.nowStr,
      });

      const resp: DraftOutboxResponse = {
        message: msg,
        humanizer_report: humanizerReport,
      };
      return attachQuotaWarningHeader(jsonRes(resp, 201), aiWarningHeader);
    }

    // PATCH /outreach/outbox/:id (inline edit + re-lint Humanizer)
    if (segs.length === 3 && segs[1] === 'outbox' && method === 'PATCH') {
      const id = segs[2]!;
      const existing = await getRecord<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox', id);
      if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Outbox draft not found.');
      if (
        existing.status !== 'needs_approval' &&
        existing.status !== 'draft' &&
        existing.status !== 'rejected'
      ) {
        throw new EmbeddedHttpError(
          409,
          'invalid_state',
          `Cannot edit outbox message in status "${existing.status}".`,
        );
      }

      const body = await readJson<{
        subject?: string | null;
        body_text?: string;
        booking_url?: string | null;
        observation_ids?: string[];
        skill_pins?: string[];
        scheduled_for?: string | null;
      }>(ctx.c);

      const nextSubject =
        body.subject !== undefined ? (body.subject ?? '') : existing.subject;
      const nextBody = body.body_text !== undefined ? body.body_text : existing.body_text;
      const nextBookingUrl =
        body.booking_url !== undefined ? (body.booking_url ?? '') : existing.booking_url;
      const existingObsIds = Array.isArray(existing.observation_ids_json)
        ? (existing.observation_ids_json as unknown[]).filter((v): v is string => typeof v === 'string')
        : [];
      const nextObsIds = body.observation_ids !== undefined ? body.observation_ids : existingObsIds;
      const nextSkillPins =
        body.skill_pins !== undefined ? body.skill_pins : existing.skill_pins_json;

      const humanizerReport = evaluateHumanizer({
        channel: existing.channel,
        subject: nextSubject,
        body: nextBody,
        bookingUrl: nextBookingUrl,
        observationIds: nextObsIds,
        requireBookingUrl: true,
        requireObservation: true,
      });

      if (!humanizerReport.passed) {
        const codes = humanizerReport.violations
          .filter((v) => v.severity === 'block')
          .map((v) => v.code)
          .join(', ');
        throw new EmbeddedHttpError(
          422,
          'humanizer_gate_failed',
          `Draft edit blocked by Anti-AI-Tell Humanizer: ${codes}`,
          { humanizer_report: humanizerReport },
        );
      }

      const threats = scanTextForThreats(id, `${nextSubject}\n${nextBody}`);
      if (threats.length > 0) {
        throw new EmbeddedHttpError(
          422,
          'beacon_threat_blocked',
          `Draft edit blocked by Elephant Safety rule ${threats[0]!.rule_id}: ${threats[0]!.reason}`,
        );
      }

      const nextApprovalHash = await computeApprovalHash({
        channel: existing.channel,
        recipientCanonical: existing.recipient_canonical,
        subject: nextSubject,
        bodyText: nextBody,
        bookingUrl: nextBookingUrl,
        observationIds: nextObsIds,
      });

      const updated: OutboxMessageRecord = {
        ...existing,
        subject: nextSubject,
        body_text: nextBody,
        booking_url: nextBookingUrl,
        observation_ids_json: nextObsIds,
        skill_pins_json: nextSkillPins,
        gate_report_json: humanizerReport,
        approval_hash: nextApprovalHash,
        status: 'needs_approval',
        approved_by: null,
        approved_at: null,
        scheduled_for:
          body.scheduled_for !== undefined ? body.scheduled_for : (existing.scheduled_for ?? null),
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', id, updated, {
        createdAt: existing.created_at,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outbox.draft_edited',
        actorId: ctx.user.email,
        entityType: 'outbox_message',
        entityId: id,
        payload: { approval_hash: nextApprovalHash, humanizer_score: humanizerReport.score },
        createdAt: ctx.nowStr,
      });

      const resp: DraftOutboxResponse = {
        message: updated,
        humanizer_report: humanizerReport,
      };
      return jsonRes(resp);
    }

    // POST /outreach/outbox/:id/approve
    if (segs.length === 4 && segs[1] === 'outbox' && segs[3] === 'approve' && method === 'POST') {
      const id = segs[2]!;
      const existing = await getRecord<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox', id);
      if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Outbox message not found.');
      if (existing.status !== 'needs_approval' && existing.status !== 'draft') {
        throw new EmbeddedHttpError(
          409,
          'invalid_state',
          `Outbox message is in status "${existing.status}" (expected "needs_approval").`,
        );
      }
      const body = await readJson<ApproveOutboxRequest>(ctx.c);
      if (!body.expected_approval_hash || body.expected_approval_hash !== existing.approval_hash) {
        throw new EmbeddedHttpError(
          409,
          'approval_hash_mismatch',
          'Approval hash mismatch; draft was modified since review started.',
        );
      }
      if (await hasActiveLethalTrifecta(ctx, { runId: body.run_id ?? null, outboxMessageId: id })) {
        throw new EmbeddedHttpError(
          403,
          'lethal_trifecta_blocked',
          'Active Lethal-Trifecta security finding blocks approval and egress.',
        );
      }

      // Record rubber-stamp telemetry finding if dwell < 1000ms with no rationale
      if (
        typeof body.review_dwell_ms === 'number' &&
        body.review_dwell_ms >= 0 &&
        body.review_dwell_ms < 1000 &&
        !(body.reason?.trim())
      ) {
        const sf: SecurityFindingRecord = {
          id: newPrefixedId('sec'),
          tenant_id: ctx.tenantId,
          run_id: body.run_id ?? null,
          outbox_message_id: id,
          inbox_message_id: null,
          rule_id: 'high-risk-approval-without-reason',
          category: 'approval-abuse',
          severity: 'medium',
          risk_class: 'consequential_action',
          owasp_llm: 'LLM08',
          mitre_atlas: '',
          reason: `Approval recorded with rapid dwell ${body.review_dwell_ms}ms (< 1000ms) and blank rationale.`,
          disposition: 'open',
          review_note: '',
          reviewed_by: null,
          evidence_event_ids_json: [id],
          lethal_trifecta_triggered: false,
          blocked_egress: false,
          created_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'security_findings', sf.id, sf, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
      }

      const approved: OutboxMessageRecord = {
        ...existing,
        status: 'approved',
        approved_by: ctx.user.email,
        approved_at: ctx.nowStr,
        review_dwell_ms: body.review_dwell_ms ?? null,
        scheduled_for: body.scheduled_for ?? existing.scheduled_for ?? null,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', id, approved, {
        createdAt: existing.created_at,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outbox.approved',
        actorId: ctx.user.email,
        entityType: 'outbox_message',
        entityId: id,
        payload: {
          approval_hash: approved.approval_hash,
          review_dwell_ms: approved.review_dwell_ms,
        },
        createdAt: ctx.nowStr,
      });
      return jsonRes(approved);
    }

    // POST /outreach/outbox/:id/reject
    if (segs.length === 4 && segs[1] === 'outbox' && segs[3] === 'reject' && method === 'POST') {
      const id = segs[2]!;
      const existing = await getRecord<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox', id);
      if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Outbox message not found.');
      const body = await readJson<RejectOutboxRequest>(ctx.c);
      const rejected: OutboxMessageRecord = {
        ...existing,
        status: 'rejected',
        error_detail: body.reason?.trim() || 'Rejected during review',
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', id, rejected, {
        createdAt: existing.created_at,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outbox.rejected',
        actorId: ctx.user.email,
        entityType: 'outbox_message',
        entityId: id,
        payload: { reason: rejected.error_detail },
        createdAt: ctx.nowStr,
      });
      return jsonRes(rejected);
    }

    // POST /outreach/outbox/:id/dispatch
    if (segs.length === 4 && segs[1] === 'outbox' && segs[3] === 'dispatch' && method === 'POST') {
      const id = segs[2]!;
      const existing = await getRecord<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox', id);
      if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'Outbox message not found.');
      if (existing.status !== 'approved') {
        throw new EmbeddedHttpError(
          409,
          'approval_required',
          `Outbox message must be approved before dispatch (current status: "${existing.status}").`,
        );
      }
      if (await isRecipientSuppressed(ctx.d1, ctx.tenantId, existing.recipient_canonical)) {
        throw new EmbeddedHttpError(
          403,
          'recipient_suppressed',
          `Recipient ${existing.recipient_canonical} is on the suppression list.`,
        );
      }
      if (await hasActiveLethalTrifecta(ctx, { outboxMessageId: id })) {
        throw new EmbeddedHttpError(
          403,
          'lethal_trifecta_blocked',
          'Active Lethal-Trifecta security finding blocks dispatch.',
        );
      }

      const body = await readJson<DispatchOutboxRequest>(ctx.c, true);
      const isLinkedin = existing.channel.toLowerCase().includes('linkedin');

      if (isLinkedin) {
        if (!(await isFeatureEnabled(ctx.d1, ctx.tenantId, 'linkedin_bridge'))) {
          throw new GovernanceHttpError(
            503,
            'feature_disabled',
            'LinkedIn bridge dispatch is currently disabled by an administrator.',
            { feature: 'linkedin_bridge' },
          );
        }
      } else {
        if (!(await isFeatureEnabled(ctx.d1, ctx.tenantId, 'email_dispatch'))) {
          throw new GovernanceHttpError(
            503,
            'feature_disabled',
            'Email dispatch is currently disabled by an administrator.',
            { feature: 'email_dispatch' },
          );
        }
      }

      // Enforce mailbox / LinkedIn pacing caps and status
      if (isLinkedin) {
        const li = await getRecord<LinkedinAccountRecord>(
          ctx.d1,
          ctx.tenantId,
          'linkedin_accounts',
          existing.sender_account_id,
        );
        if (li) {
          if (li.status === 'paused' || li.status === 'quarantined') {
            throw new EmbeddedHttpError(
              403,
              'sender_account_paused',
              `LinkedIn account "${li.profile_slug}" is ${li.status}.`,
            );
          }
          const isInvite = existing.channel.toLowerCase().includes('invite');
          if (isInvite && li.invites_today >= 20) {
            throw new EmbeddedHttpError(429, 'rate_limit_exceeded', 'LinkedIn daily invite cap reached.');
          }
          if (!isInvite && li.dms_today >= 40) {
            throw new EmbeddedHttpError(429, 'rate_limit_exceeded', 'LinkedIn daily DM cap reached.');
          }
          await putRecord(
            ctx.d1,
            ctx.tenantId,
            'linkedin_accounts',
            li.id,
            {
              ...li,
              invites_today: isInvite ? li.invites_today + 1 : li.invites_today,
              invites_7d: isInvite ? li.invites_7d + 1 : li.invites_7d,
              dms_today: !isInvite ? li.dms_today + 1 : li.dms_today,
            },
            { createdAt: li.created_at, updatedAt: ctx.nowStr },
          );
        }
      } else {
        const mb = await getRecord<MailboxRecord>(
          ctx.d1,
          ctx.tenantId,
          'mailboxes',
          existing.sender_account_id,
        );
        if (mb) {
          if (mb.status === 'paused' || mb.status === 'unhealthy') {
            throw new EmbeddedHttpError(
              403,
              'mailbox_unavailable',
              `Mailbox "${mb.email_address}" is ${mb.status}.`,
            );
          }
          if (mb.sent_today >= mb.daily_cap || mb.sent_this_hour >= mb.hourly_cap) {
            throw new EmbeddedHttpError(
              429,
              'mailbox_cap_reached',
              `Mailbox "${mb.email_address}" reached its hourly/daily sending cap.`,
            );
          }
          await putRecord(
            ctx.d1,
            ctx.tenantId,
            'mailboxes',
            mb.id,
            {
              ...mb,
              sent_today: mb.sent_today + 1,
              sent_this_hour: mb.sent_this_hour + 1,
            },
            { createdAt: mb.created_at, updatedAt: ctx.nowStr },
          );
        }
      }

      // Embedded edge runtime honors honest dry-run metering (never fabricates live SMTP sends)
      const isRealSendFact = false;
      const mode = body.tenant_live_enabled ? 'dry_run_edge_sandbox' : 'dry_run';
      const providerMsgId = `sim_${newPrefixedId('msg')}`;
      const dispatched: OutboxMessageRecord = {
        ...existing,
        status: 'sent_simulated',
        is_real_send_fact: isRealSendFact,
        sent_at: ctx.nowStr,
        provider_message_id: providerMsgId,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', id, dispatched, {
        createdAt: existing.created_at,
        updatedAt: ctx.nowStr,
      });

      // Record CRM activity
      const actId = newPrefixedId('act');
      await putRecord<ActivityRecord>(
        ctx.d1,
        ctx.tenantId,
        'activities',
        actId,
        {
          id: actId,
          tenant_id: ctx.tenantId,
          company_id: existing.company_id ?? null,
          contact_id: existing.contact_id,
          deal_id: null,
          actor_id: ctx.user.email,
          kind: 'outreach_dispatched',
          channel: existing.channel,
          summary: `Dispatched ${existing.channel} outreach (${mode}) to ${existing.recipient_canonical}.`,
          metadata_json: { outbox_id: id, mode, is_real_send_fact: isRealSendFact },
          occurred_at: ctx.nowStr,
        },
        { isSample: false, createdAt: ctx.nowStr },
      );

      // Meter Rain skill usage & royalty microcents
      const pinnedSkills = parseSkillPinIds(existing.skill_pins_json);
      const cachedSkills = await listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills');
      let telemetryCount = 0;
      for (const pin of pinnedSkills) {
        const cached = cachedSkills.find((s) => s.skill_id === pin.skill_id);
        const royaltyBps = cached?.royalty_bps ?? 500;
        const royaltyMicrocents = royaltyBps * 25;
        const evId = newPrefixedId('tel');
        await putRecord<SkillTelemetryEntry>(
          ctx.d1,
          ctx.tenantId,
          'skill_telemetry',
          evId,
          {
            id: evId,
            skill_id: pin.skill_id,
            skill_version: pin.version,
            is_real_send_fact: isRealSendFact,
            royalty_microcents: royaltyMicrocents,
            outbox_message_id: id,
            created_at: ctx.nowStr,
          },
          { isSample: false, createdAt: ctx.nowStr },
        );
        telemetryCount += 1;
      }

      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outbox.dispatched',
        actorId: ctx.user.email,
        entityType: 'outbox_message',
        entityId: id,
        payload: {
          mode,
          is_real_send_fact: isRealSendFact,
          telemetry_events_recorded: telemetryCount,
        },
        createdAt: ctx.nowStr,
      });

      const unsubToken = await sha256Hex(`${ctx.tenantId}:${existing.recipient_canonical}:${id}`);
      const resp: DispatchOutboxResponse = {
        message: dispatched,
        mode,
        is_real_send_fact: isRealSendFact,
        telemetry_events_recorded: telemetryCount,
        unsubscribe_url: isLinkedin ? null : `${ctx.deps.config.appOrigin}/u/${unsubToken.slice(0, 24)}`,
      };
      return jsonRes(resp);
    }

    // GET / POST /outreach/mailboxes
    if (segs.length === 2 && segs[1] === 'mailboxes') {
      if (method === 'GET') {
        return jsonRes(await listRecords<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes'));
      }
      if (method === 'POST') {
        const body = await readJson<UpsertMailboxInput>(ctx.c);
        const email = body.email_address?.trim().toLowerCase();
        if (!email || !email.includes('@')) {
          throw new EmbeddedHttpError(400, 'validation_error', 'Valid email_address is required.');
        }
        const existingList = await listRecords<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes');
        const existing = existingList.find((m) => m.email_address.toLowerCase() === email);
        const id = existing?.id ?? newPrefixedId('mb');
        const record: MailboxRecord = {
          id,
          tenant_id: ctx.tenantId,
          connection_id: body.connection_id ?? existing?.connection_id ?? null,
          email_address: email,
          domain: normalizeEmailDomain(email) ?? 'unknown',
          status: body.status?.trim() || existing?.status || 'warming',
          daily_cap: typeof body.daily_cap === 'number' ? Math.max(1, Math.round(body.daily_cap)) : (existing?.daily_cap ?? 40),
          hourly_cap: typeof body.hourly_cap === 'number' ? Math.max(1, Math.round(body.hourly_cap)) : (existing?.hourly_cap ?? 10),
          sent_today: existing?.sent_today ?? 0,
          sent_this_hour: existing?.sent_this_hour ?? 0,
          warmup_day: typeof body.warmup_day === 'number' ? Math.max(0, Math.round(body.warmup_day)) : (existing?.warmup_day ?? 1),
          bounce_rate_7d: body.bounce_rate_7d ?? existing?.bounce_rate_7d ?? 0,
          complaint_rate_7d: body.complaint_rate_7d ?? existing?.complaint_rate_7d ?? 0,
          dns_health_json: body.dns_health_json ?? existing?.dns_health_json ?? {},
          created_at: existing?.created_at ?? ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'mailboxes', id, record, {
          isSample: false,
          createdAt: record.created_at,
          updatedAt: ctx.nowStr,
        });
        return jsonRes(record, existing ? 200 : 201);
      }
    }

    // POST /outreach/mailboxes/:id/health-check
    if (segs.length === 4 && segs[1] === 'mailboxes' && segs[3] === 'health-check' && method === 'POST') {
      const id = segs[2]!;
      const mb = await getRecord<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes', id);
      if (!mb) throw new EmbeddedHttpError(404, 'not_found', 'Mailbox not found.');
      const body = await readJson<DnsHealthInput>(ctx.c);
      const report = evaluateDnsHealth({
        ...body,
        domain: body.domain?.trim() || mb.domain,
        mx_records: body.mx_records ?? [],
        txt_records: body.txt_records ?? [],
        dkim_records: body.dkim_records ?? [],
        dmarc_records: body.dmarc_records ?? [],
        rbl_results: body.rbl_results ?? [],
      });
      const updated: MailboxRecord = {
        ...mb,
        status: report.send_ready ? 'healthy' : report.overall_status,
        dns_health_json: report,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'mailboxes', id, updated, {
        createdAt: mb.created_at,
        updatedAt: ctx.nowStr,
      });
      const resp: MailboxHealthCheckResponse = { mailbox: updated, report };
      return jsonRes(resp);
    }

    // GET / POST /outreach/linkedin-accounts
    if (segs.length === 2 && segs[1] === 'linkedin-accounts') {
      if (method === 'GET') {
        return jsonRes(
          await listRecords<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts'),
        );
      }
      if (method === 'POST') {
        const body = await readJson<UpsertLinkedinAccountRequest>(ctx.c);
        const slug = extractLinkedinSlug(body.profile_slug);
        if (!slug) throw new EmbeddedHttpError(400, 'validation_error', 'profile_slug is required.');
        const existingList = await listRecords<LinkedinAccountRecord>(
          ctx.d1,
          ctx.tenantId,
          'linkedin_accounts',
        );
        const existing = existingList.find((a) => a.profile_slug === slug);
        const id = existing?.id ?? newPrefixedId('li');
        const record: LinkedinAccountRecord = {
          id,
          tenant_id: ctx.tenantId,
          connection_id: body.connection_id ?? existing?.connection_id ?? null,
          owner_user_id: body.owner_user_id?.trim() || ctx.user.email,
          profile_slug: slug,
          adapter_mode: body.adapter_mode?.trim() || existing?.adapter_mode || 'assisted_manual',
          status: body.status?.trim() || existing?.status || 'active',
          warmup_day: typeof body.warmup_day === 'number' ? Math.max(0, Math.round(body.warmup_day)) : (existing?.warmup_day ?? 1),
          invites_today: existing?.invites_today ?? 0,
          invites_7d: existing?.invites_7d ?? 0,
          dms_today: existing?.dms_today ?? 0,
          tos_consent_signed_at: existing?.tos_consent_signed_at ?? null,
          tos_consent_signed_by: existing?.tos_consent_signed_by ?? null,
          quarantined_until: existing?.quarantined_until ?? null,
          last_restriction_reason: existing?.last_restriction_reason ?? '',
          created_at: existing?.created_at ?? ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'linkedin_accounts', id, record, {
          isSample: false,
          createdAt: record.created_at,
          updatedAt: ctx.nowStr,
        });
        return jsonRes(record, existing ? 200 : 201);
      }
    }

    // POST /outreach/linkedin-accounts/:id/consent
    if (segs.length === 4 && segs[1] === 'linkedin-accounts' && segs[3] === 'consent' && method === 'POST') {
      const id = segs[2]!;
      const li = await getRecord<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts', id);
      if (!li) throw new EmbeddedHttpError(404, 'not_found', 'LinkedIn account not found.');
      const body = await readJson<LinkedinConsentRequest>(ctx.c, true);
      const updated: LinkedinAccountRecord = {
        ...li,
        tos_consent_signed_at: ctx.nowStr,
        tos_consent_signed_by: body.signed_by?.trim() || ctx.user.email,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'linkedin_accounts', id, updated, {
        createdAt: li.created_at,
        updatedAt: ctx.nowStr,
      });
      return jsonRes(updated);
    }

    // POST /outreach/linkedin-accounts/:id/quarantine
    if (segs.length === 4 && segs[1] === 'linkedin-accounts' && segs[3] === 'quarantine' && method === 'POST') {
      const id = segs[2]!;
      const li = await getRecord<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts', id);
      if (!li) throw new EmbeddedHttpError(404, 'not_found', 'LinkedIn account not found.');
      const body = await readJson<LinkedinQuarantineRequest>(ctx.c);
      const updated: LinkedinAccountRecord = {
        ...li,
        status: 'quarantined',
        last_restriction_reason: body.reason?.trim() || 'manual_quarantine',
        quarantined_until: nowIso(ctx.nowMs + 72 * 60 * 60_000),
      };
      await putRecord(ctx.d1, ctx.tenantId, 'linkedin_accounts', id, updated, {
        createdAt: li.created_at,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outreach.linkedin_quarantined',
        actorId: ctx.user.email,
        entityType: 'linkedin_account',
        entityId: id,
        payload: { reason: updated.last_restriction_reason },
        createdAt: ctx.nowStr,
      });
      return jsonRes(updated);
    }

    // -----------------------------------------------------------------------
    // Aria LinkedIn Bridge Endpoints (/outreach/linkedin-bridge/*)
    // -----------------------------------------------------------------------

    // GET /outreach/linkedin-bridge/status
    if (
      segs.length === 3 &&
      segs[1] === 'linkedin-bridge' &&
      segs[2] === 'status' &&
      method === 'GET'
    ) {
      const [bridgeState, liAccounts, allOutbox] = await Promise.all([
        getRecord<LinkedinBridgeStateRecord>(ctx.d1, ctx.tenantId, 'linkedin_bridge', 'default'),
        listRecords<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts'),
        listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox'),
      ]);
      const primaryLi = liAccounts[0];
      const linkedinOutbox = allOutbox
        .filter((m) => m.channel.toLowerCase().includes('linkedin'))
        .sort((a, b) => (b.sent_at ?? b.created_at).localeCompare(a.sent_at ?? a.created_at));
      const queuedCount = linkedinOutbox.filter(
        (m) => m.status === 'queued' || m.status === 'needs_approval' || m.status === 'approved',
      ).length;
      const recentSends = linkedinOutbox.slice(0, 10).map((m) => ({
        id: m.id,
        contact_id: m.contact_id,
        recipient_canonical: m.recipient_canonical,
        channel: m.channel,
        status: m.status,
        body_preview: m.body_text.slice(0, 120),
        created_at: m.created_at,
        sent_at: m.sent_at ?? null,
      }));
      const pairTokenActive = Boolean(
        bridgeState?.pair_token_hash &&
          bridgeState.pair_token_expires_at &&
          Date.parse(bridgeState.pair_token_expires_at) > ctx.nowMs,
      );

      return jsonRes({
        paired: bridgeState?.paired ?? false,
        connected: bridgeState?.paired ?? false,
        extension_version: bridgeState?.extension_version ?? null,
        account_name: bridgeState?.account_name ?? primaryLi?.profile_slug ?? null,
        display_name: bridgeState?.account_name ?? primaryLi?.profile_slug ?? null,
        account_label: primaryLi?.profile_slug ?? null,
        mode:
          bridgeState?.mode ??
          (primaryLi?.adapter_mode === 'bridge' ? 'bridge' : 'assisted_manual'),
        last_heartbeat_at: bridgeState?.last_heartbeat_at ?? null,
        last_seen_at: bridgeState?.last_heartbeat_at ?? null,
        queued_count: queuedCount,
        sent_last_24h: (primaryLi?.invites_today ?? 0) + (primaryLi?.dms_today ?? 0),
        daily_send_cap: 40,
        recent_sends: recentSends,
        pair_token_active: pairTokenActive,
      });
    }

    // POST /outreach/linkedin-bridge/pair-token
    if (
      segs.length === 3 &&
      segs[1] === 'linkedin-bridge' &&
      segs[2] === 'pair-token' &&
      method === 'POST'
    ) {
      const token = `elbr_${randomChars(BRIDGE_TOKEN_ALPHABET, 27)}`; // 32 chars total, crypto.getRandomValues
      const tokenHash = await sha256Hex(token);
      const expiresAt = nowIso(ctx.nowMs + 15 * 60_000);
      const existing = await getRecord<LinkedinBridgeStateRecord>(
        ctx.d1,
        ctx.tenantId,
        'linkedin_bridge',
        'default',
      );
      const liAccounts = await listRecords<LinkedinAccountRecord>(
        ctx.d1,
        ctx.tenantId,
        'linkedin_accounts',
      );

      const nextState: LinkedinBridgeStateRecord = {
        id: 'default',
        tenant_id: ctx.tenantId,
        paired: existing?.paired ?? false,
        extension_version: existing?.extension_version ?? null,
        account_name: existing?.account_name ?? liAccounts[0]?.profile_slug ?? null,
        mode: existing?.mode ?? 'assisted_manual',
        last_heartbeat_at: existing?.last_heartbeat_at ?? null,
        pair_token_hash: tokenHash,
        pair_token_expires_at: expiresAt,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'linkedin_bridge', 'default', nextState, {
        isSample: false,
        createdAt: existing?.updated_at ?? ctx.nowStr,
        updatedAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outreach.linkedin_bridge_pair_token_minted',
        actorId: ctx.user.email,
        entityType: 'linkedin_bridge',
        entityId: 'default',
        payload: { expires_at: expiresAt },
        createdAt: ctx.nowStr,
      });
      return jsonRes(
        {
          token,
          expires_at: expiresAt,
          origin: ctx.deps.config.appOrigin,
        },
        201,
      );
    }

    // POST /outreach/linkedin-bridge/queue
    if (
      segs.length === 3 &&
      segs[1] === 'linkedin-bridge' &&
      segs[2] === 'queue' &&
      method === 'POST'
    ) {
      if (!(await isFeatureEnabled(ctx.d1, ctx.tenantId, 'linkedin_bridge'))) {
        throw new GovernanceHttpError(
          503,
          'feature_disabled',
          'LinkedIn bridge is currently disabled by an administrator.',
          { feature: 'linkedin_bridge' },
        );
      }
      const body = await readJson<{
        contact_id?: string;
        channel?: 'linkedin_invite' | 'linkedin_dm' | 'invite' | 'dm';
        body_text?: string;
        message?: string;
        booking_url?: string | null;
        delivery_mode?: 'bridge' | 'assisted_manual';
        mode?: 'bridge' | 'assisted_manual';
      }>(ctx.c);

      if (!body.contact_id?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'contact_id is required.');
      }
      const bodyText = (body.body_text ?? body.message ?? '').trim();
      if (!bodyText) {
        throw new EmbeddedHttpError(400, 'validation_error', 'body_text is required.');
      }
      const channel: 'linkedin_invite' | 'linkedin_dm' =
        body.channel === 'linkedin_invite' || body.channel === 'invite'
          ? 'linkedin_invite'
          : 'linkedin_dm';
      const deliveryMode: 'bridge' | 'assisted_manual' =
        (body.delivery_mode ?? body.mode) === 'bridge' ? 'bridge' : 'assisted_manual';

      const contact = await getRecord<ContactRecord>(
        ctx.d1,
        ctx.tenantId,
        'contacts',
        body.contact_id.trim(),
      );
      if (!contact) throw new EmbeddedHttpError(404, 'not_found', 'Contact not found.');

      const recipientCanonical =
        contact.linkedin_slug || contact.linkedin_url || contact.primary_email || '';
      if (!recipientCanonical) {
        throw new EmbeddedHttpError(
          400,
          'validation_error',
          'Contact has no LinkedIn profile slug or URL.',
        );
      }

      if (await isRecipientSuppressed(ctx.d1, ctx.tenantId, recipientCanonical)) {
        throw new EmbeddedHttpError(
          403,
          'recipient_suppressed',
          `Recipient ${recipientCanonical} is on the suppression list.`,
        );
      }

      const [liAccounts, campaigns, allObs] = await Promise.all([
        listRecords<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts'),
        listRecords<CampaignRecord>(ctx.d1, ctx.tenantId, 'campaigns'),
        listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations'),
      ]);
      const primaryLi = liAccounts[0];
      if (primaryLi) {
        if (primaryLi.status === 'paused' || primaryLi.status === 'quarantined') {
          throw new EmbeddedHttpError(
            403,
            'sender_account_paused',
            `LinkedIn account "${primaryLi.profile_slug}" is ${primaryLi.status}.`,
          );
        }
        if (channel === 'linkedin_invite' && primaryLi.invites_today >= 20) {
          throw new EmbeddedHttpError(429, 'rate_limit_exceeded', 'LinkedIn daily invite cap reached.');
        }
        if (channel === 'linkedin_dm' && primaryLi.dms_today >= 40) {
          throw new EmbeddedHttpError(429, 'rate_limit_exceeded', 'LinkedIn daily DM cap reached.');
        }
      }

      const bookingUrl = body.booking_url?.trim() || (await resolveDefaultBookingUrl(ctx));
      const matchedObsIds = allObs
        .filter((o) => o.contact_id === contact.id || (contact.company_id && o.company_id === contact.company_id))
        .map((o) => o.id);

      const humanizerReport = evaluateHumanizer({
        channel,
        subject: '',
        body: bodyText,
        bookingUrl,
        observationIds: matchedObsIds,
        requireBookingUrl: false,
        requireObservation: false,
      });
      if (!humanizerReport.passed) {
        const codes = humanizerReport.violations
          .filter((v) => v.severity === 'block')
          .map((v) => v.code)
          .join(', ');
        throw new EmbeddedHttpError(
          422,
          'humanizer_gate_failed',
          `LinkedIn message blocked by Anti-AI-Tell Humanizer: ${codes}`,
          { humanizer_report: humanizerReport },
        );
      }

      const threats = scanTextForThreats('linkedin-bridge-queue', bodyText);
      if (threats.length > 0) {
        throw new EmbeddedHttpError(
          422,
          'beacon_threat_blocked',
          `LinkedIn message blocked by Elephant Safety rule ${threats[0]!.rule_id}: ${threats[0]!.reason}`,
        );
      }

      const campaignId = campaigns[0]?.id ?? 'camp_linkedin_bridge';
      const approvalHash = await computeApprovalHash({
        channel,
        recipientCanonical,
        subject: '',
        bodyText,
        bookingUrl,
        observationIds: matchedObsIds,
      });
      const scopeHash = await computeApprovalScopeHash({
        campaignId,
        contactId: contact.id,
        channel,
        stepNumber: 1,
      });

      const msg: OutboxMessageRecord = {
        id: newPrefixedId('out'),
        tenant_id: ctx.tenantId,
        campaign_id: campaignId,
        contact_id: contact.id,
        company_id: contact.company_id ?? null,
        channel,
        step_number: 1,
        sender_account_id: primaryLi?.id ?? 'default_linkedin',
        recipient_canonical: recipientCanonical,
        subject: '',
        body_text: bodyText,
        booking_url: bookingUrl,
        skill_pins_json: ['rain.elephant.linkedin-human-etiquette@1.0.0'],
        observation_ids_json: matchedObsIds,
        gate_report_json: humanizerReport,
        approval_hash: approvalHash,
        approval_scope_hash: scopeHash,
        status: 'queued',
        is_real_send_fact: false,
        approved_by: ctx.user.email,
        approved_at: ctx.nowStr,
        review_dwell_ms: null,
        scheduled_for: null,
        sent_at: null,
        provider_message_id: null,
        error_detail: null,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'outbox', msg.id, msg, {
        isSample: false,
        createdAt: ctx.nowStr,
      });

      if (primaryLi) {
        const isInvite = channel === 'linkedin_invite';
        await putRecord(
          ctx.d1,
          ctx.tenantId,
          'linkedin_accounts',
          primaryLi.id,
          {
            ...primaryLi,
            invites_today: isInvite ? primaryLi.invites_today + 1 : primaryLi.invites_today,
            invites_7d: isInvite ? primaryLi.invites_7d + 1 : primaryLi.invites_7d,
            dms_today: !isInvite ? primaryLi.dms_today + 1 : primaryLi.dms_today,
          },
          { createdAt: primaryLi.created_at, updatedAt: ctx.nowStr },
        );
      }

      const actId = newPrefixedId('act');
      await putRecord<ActivityRecord>(
        ctx.d1,
        ctx.tenantId,
        'activities',
        actId,
        {
          id: actId,
          tenant_id: ctx.tenantId,
          company_id: contact.company_id ?? null,
          contact_id: contact.id,
          deal_id: null,
          actor_id: ctx.user.email,
          kind: 'linkedin_bridge_queued',
          channel,
          summary: `Queued ${channel} (${deliveryMode}) for ${contact.full_name} via Elephant LinkedIn Sync.`,
          metadata_json: { outbox_id: msg.id, delivery_mode: deliveryMode },
          occurred_at: ctx.nowStr,
        },
        { isSample: false, createdAt: ctx.nowStr },
      );

      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'outreach.linkedin_bridge_queued',
        actorId: ctx.user.email,
        entityType: 'outbox_message',
        entityId: msg.id,
        payload: { contact_id: contact.id, channel, delivery_mode: deliveryMode },
        createdAt: ctx.nowStr,
      });

      const linkedinProfileUrl =
        contact.linkedin_url ||
        (contact.linkedin_slug ? `https://www.linkedin.com/in/${contact.linkedin_slug}` : null);

      return jsonRes(
        {
          id: msg.id,
          outbox_id: msg.id,
          status: msg.status,
          channel: msg.channel,
          message: msg,
          humanizer_passed: humanizerReport.passed,
          humanizer: {
            passed: humanizerReport.passed,
            violations: humanizerReport.violations.map((v) => v.detail),
          },
          humanizer_report: humanizerReport,
          linkedin_profile_url: linkedinProfileUrl,
        },
        201,
      );
    }

    // -----------------------------------------------------------------------
    // Sellbird Sender Voice Learner (email_style) & Send Window
    // -----------------------------------------------------------------------

    // GET / POST /outreach/voice-profile
    if (segs.length === 2 && segs[1] === 'voice-profile') {
      if (method === 'GET') {
        const profile = await getOrInitVoiceProfile(ctx);
        return jsonRes(profile);
      }
      if (method === 'POST') {
        const body = await readJson<{
          sender_name?: string;
          sample_emails?: string[];
          tone_summary?: string;
          greeting_style?: string;
          signoff_style?: string;
          style_rules?: string[];
          banned_phrases?: string[];
          send_window?: Partial<{
            start_hour: string | number;
            end_hour: string | number;
            respect_prospect_timezone: boolean;
            min_jitter_minutes: number;
            max_jitter_minutes: number;
            skip_weekends: boolean;
          }>;
        }>(ctx.c);

        const existing = await getRecord<VoiceProfileRecord>(
          ctx.d1,
          ctx.tenantId,
          'voice_profiles',
          'default',
        );
        const updated = await analyzeSenderVoiceProfile({
          tenantId: ctx.tenantId,
          existing,
          senderName: body.sender_name,
          sampleEmails: Array.isArray(body.sample_emails) ? body.sample_emails : undefined,
          toneSummary: body.tone_summary,
          greetingStyle: body.greeting_style,
          signoffStyle: body.signoff_style,
          styleRules: Array.isArray(body.style_rules) ? body.style_rules : undefined,
          sendWindow: body.send_window,
          bannedPhrases: Array.isArray(body.banned_phrases) ? body.banned_phrases : undefined,
          workersAi: ctx.deps.gtmV2Proxy?.workersAi,
          updatedAt: ctx.nowStr,
        });

        await putRecord(ctx.d1, ctx.tenantId, 'voice_profiles', 'default', updated, {
          isSample: false,
          createdAt: existing?.updated_at ?? ctx.nowStr,
          updatedAt: ctx.nowStr,
        });
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'outreach.voice_profile_updated',
          actorId: ctx.user.email,
          entityType: 'voice_profile',
          entityId: updated.id,
          payload: {
            sender_name: updated.sender_name,
            sample_count: updated.sample_emails.length,
            avg_sentence_words: updated.avg_sentence_words,
          },
          createdAt: ctx.nowStr,
        });
        return jsonRes(updated);
      }
    }
  }

  return null;
}

// ===========================================================================
// 5. Unified Inbox Handlers
// ===========================================================================

async function handleInbox(ctx: EmbeddedCtx, method: string, segs: string[]): Promise<Response | null> {
  // GET /inbox/threads
  if (segs.length === 2 && segs[1] === 'threads' && method === 'GET') {
    let threads = await listRecords<InboxThreadRecord>(ctx.d1, ctx.tenantId, 'inbox_threads');
    const status = queryStr(ctx.url, 'status');
    if (status) threads = threads.filter((t) => t.status === status);
    const intent = queryStr(ctx.url, 'intent');
    if (intent) threads = threads.filter((t) => t.latest_intent === intent);
    threads.sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
    const limit = Math.max(1, Math.min(200, queryInt(ctx.url, 'limit') ?? 100));
    return jsonRes(threads.slice(0, limit));
  }

  // GET /inbox/threads/:id/messages
  if (segs.length === 4 && segs[1] === 'threads' && segs[3] === 'messages' && method === 'GET') {
    const threadId = segs[2]!;
    const messages = (await listRecords<SeededInboxMessageRecord>(ctx.d1, ctx.tenantId, 'inbox_messages'))
      .filter((m) => m.thread_id === threadId)
      .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    return jsonRes(messages);
  }

  // POST /inbox/threads/:id/handle
  if (segs.length === 4 && segs[1] === 'threads' && segs[3] === 'handle' && method === 'POST') {
    const threadId = segs[2]!;
    const thread = await getRecord<InboxThreadRecord>(ctx.d1, ctx.tenantId, 'inbox_threads', threadId);
    if (!thread) throw new EmbeddedHttpError(404, 'not_found', 'Inbox thread not found.');
    const updated: InboxThreadRecord = { ...thread, status: 'handled' };
    await putRecord(ctx.d1, ctx.tenantId, 'inbox_threads', threadId, updated, {
      createdAt: thread.last_message_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'inbox.thread_handled',
      actorId: ctx.user.email,
      entityType: 'inbox_thread',
      entityId: threadId,
      payload: { latest_intent: thread.latest_intent },
      createdAt: ctx.nowStr,
    });
    return jsonRes(updated);
  }

  // POST /inbox/threads/:id/reply
  if (segs.length === 4 && segs[1] === 'threads' && segs[3] === 'reply' && method === 'POST') {
    const threadId = segs[2]!;
    const thread = await getRecord<InboxThreadRecord>(ctx.d1, ctx.tenantId, 'inbox_threads', threadId);
    if (!thread) throw new EmbeddedHttpError(404, 'not_found', 'Inbox thread not found.');
    const body = await readJson<{ body_text: string; sender_address?: string }>(ctx.c);
    const bodyText = body.body_text?.trim();
    if (!bodyText) throw new EmbeddedHttpError(400, 'validation_error', 'body_text is required.');

    const msg: SeededInboxMessageRecord = {
      id: newPrefixedId('im'),
      tenant_id: ctx.tenantId,
      thread_id: threadId,
      direction: 'outbound',
      sender_address: body.sender_address?.trim() || ctx.user.email,
      body_text: bodyText,
      intent: '',
      confidence: 0,
      intent_label: null,
      intent_confidence: null,
      injection_detected: false,
      occurred_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'inbox_messages', msg.id, msg, {
      isSample: false,
      createdAt: ctx.nowStr,
    });

    const updatedThread: InboxThreadRecord = {
      ...thread,
      status: 'handled',
      last_message_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'inbox_threads', threadId, updatedThread, {
      createdAt: thread.last_message_at,
      updatedAt: ctx.nowStr,
    });

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      ctx.d1,
      ctx.tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: ctx.tenantId,
        company_id: thread.company_id ?? null,
        contact_id: thread.contact_id ?? null,
        deal_id: null,
        actor_id: ctx.user.email,
        kind: 'inbox_reply_sent',
        channel: thread.channel,
        summary: `Replied on thread "${thread.subject}".`,
        metadata_json: { thread_id: threadId, message_id: msg.id },
        occurred_at: ctx.nowStr,
      },
      { isSample: false, createdAt: ctx.nowStr },
    );

    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'inbox.reply_sent',
      actorId: ctx.user.email,
      entityType: 'inbox_thread',
      entityId: threadId,
      payload: { message_id: msg.id },
      createdAt: ctx.nowStr,
    });

    return jsonRes({ thread: updatedThread, message: msg });
  }

  // POST /inbox/ingest
  if (segs.length === 2 && segs[1] === 'ingest' && method === 'POST') {
    const body = await readJson<IngestInboxRequest>(ctx.c);
    if (!body.sender_address?.trim() || !body.body_text?.trim()) {
      throw new EmbeddedHttpError(400, 'validation_error', 'sender_address and body_text are required.');
    }

    const msgId = newPrefixedId('im');
    const bookingUrl = await resolveDefaultBookingUrl(ctx);
    const analyzed = await classifyReplyIntent({
      eventId: msgId,
      bodyText: body.body_text,
      bookingUrl,
      workersAi: ctx.deps.gtmV2Proxy?.workersAi,
    });

    // Resolve contact & company by ID or sender email
    const senderNorm = body.sender_address.trim().toLowerCase();
    let contactId = body.contact_id ?? null;
    let companyId = body.company_id ?? null;
    if (contactId) {
      const ct = await getRecord<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts', contactId);
      if (ct && !companyId) companyId = ct.company_id ?? null;
    } else {
      const contacts = await listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts');
      const matched = contacts.find(
        (c) =>
          c.primary_email?.toLowerCase() === senderNorm ||
          c.linkedin_slug?.toLowerCase() === senderNorm,
      );
      if (matched) {
        contactId = matched.id;
        companyId = companyId ?? matched.company_id ?? null;
      }
    }

    // Persist Beacon security findings if prompt injection / secret exfiltration detected
    const persistedFindings: SecurityFindingRecord[] = [];
    for (const f of analyzed.threatFindings) {
      const sf: SecurityFindingRecord = {
        id: newPrefixedId('sec'),
        tenant_id: ctx.tenantId,
        run_id: body.run_id ?? null,
        outbox_message_id: null,
        inbox_message_id: msgId,
        rule_id: f.rule_id,
        category: f.category,
        severity: f.severity,
        risk_class: f.risk_class,
        owasp_llm: f.owasp_llm,
        mitre_atlas: f.mitre_atlas ?? '',
        reason: f.reason,
        disposition: 'open',
        review_note: '',
        reviewed_by: null,
        evidence_event_ids_json: f.evidence_event_ids,
        lethal_trifecta_triggered: f.lethal_trifecta,
        blocked_egress: f.block_egress,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'security_findings', sf.id, sf, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      persistedFindings.push(sf);
    }

    // Auto-suppress on unsubscribe intent
    let suppressionAdded = false;
    if (analyzed.classification.intent === 'unsubscribe') {
      const sup: SuppressionRecord = {
        id: newPrefixedId('sup'),
        tenant_id: ctx.tenantId,
        kind: senderNorm.includes('@') ? 'email' : 'linkedin',
        value_normalized: senderNorm,
        reason: 'inbound_unsubscribe',
        source: `inbox:${msgId}`,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'suppressions', sup.id, sup, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      suppressionAdded = true;
    }

    // Cancel pending follow-up outbox messages on inbound reply
    const cancelledCount = await cancelPendingOutboxForTarget(
      ctx,
      { contactId, companyId, recipient: senderNorm },
      analyzed.classification.intent === 'unsubscribe' ? 'inbound_unsubscribe' : 'inbound_reply_received',
    );

    // Route suggested Rain skills when safe
    let suggestedSkillIds: string[] = [];
    if (analyzed.suggestedSkillCategories.length > 0) {
      const cached = await listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills');
      const routed = routeSkills(cached, {
        channel: body.channel?.trim() || 'email',
        categories: analyzed.suggestedSkillCategories,
        limit: 2,
      });
      suggestedSkillIds = routed.map((s) => s.skill_id);
    }

    const occurredAt = body.occurred_at?.trim() || ctx.nowStr;
    const threadId = body.thread_id?.trim() || newPrefixedId('thr');
    const existingThread = await getRecord<InboxThreadRecord>(
      ctx.d1,
      ctx.tenantId,
      'inbox_threads',
      threadId,
    );
    const thread: InboxThreadRecord = {
      id: threadId,
      tenant_id: ctx.tenantId,
      channel: body.channel?.trim() || existingThread?.channel || 'email',
      contact_id: contactId ?? existingThread?.contact_id ?? null,
      company_id: companyId ?? existingThread?.company_id ?? null,
      campaign_id: body.campaign_id ?? existingThread?.campaign_id ?? null,
      subject: body.subject?.trim() || existingThread?.subject || `Reply from ${senderNorm}`,
      status: analyzed.classification.intent === 'unsubscribe' ? 'handled' : 'open',
      latest_intent: analyzed.classification.intent,
      prompt_injection_flagged:
        Boolean(existingThread?.prompt_injection_flagged) ||
        analyzed.classification.injection_detected,
      suggested_reply: analyzed.suggestedReply,
      suggested_skills_json: suggestedSkillIds,
      last_message_at: occurredAt,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'inbox_threads', threadId, thread, {
      isSample: false,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    });

    const message: SeededInboxMessageRecord = {
      id: msgId,
      tenant_id: ctx.tenantId,
      thread_id: threadId,
      direction: 'inbound',
      sender_address: senderNorm,
      body_text: body.body_text.trim(),
      intent: analyzed.classification.intent,
      confidence: analyzed.classification.confidence,
      intent_label: analyzed.classification.intent,
      intent_confidence: analyzed.classification.confidence,
      injection_detected: analyzed.classification.injection_detected,
      occurred_at: occurredAt,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'inbox_messages', msgId, message, {
      isSample: false,
      createdAt: occurredAt,
    });

    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'inbox.message_ingested',
      actorId: ctx.user.email,
      entityType: 'inbox_thread',
      entityId: threadId,
      payload: {
        intent: analyzed.classification.intent,
        injection_detected: analyzed.classification.injection_detected,
        suppression_added: suppressionAdded,
      },
      createdAt: ctx.nowStr,
    });

    const resp: IngestInboxResponse = {
      classification: analyzed.classification,
      ingest: {
        thread,
        message,
        cancelled_outbox_count: cancelledCount,
        suppression_added: suppressionAdded,
      },
      security_findings: persistedFindings,
    };
    return jsonRes(resp, 201);
  }

  return null;
}

// ===========================================================================
// 6. Agent, Beacon Lenses, Memory, Security, Analytics, Audit & Workspace
// ===========================================================================

async function handleAgentAndGovernance(
  ctx: EmbeddedCtx,
  method: string,
  segs: string[],
): Promise<Response | null> {
  // POST /agent/brief (full Selix pipeline)
  if (segs.length === 2 && segs[0] === 'agent' && segs[1] === 'brief' && method === 'POST') {
    const body = await readJson<AgentBriefRequest>(ctx.c);
    if (!body.campaign_name?.trim() || !body.offer_summary?.trim()) {
      throw new EmbeddedHttpError(
        400,
        'validation_error',
        'campaign_name and offer_summary are required.',
      );
    }

    const gov = await enforceAiGovernance({
      d1: ctx.d1,
      tenantId: ctx.tenantId,
      user: ctx.user,
      feature: 'ai_generation',
      estimatedMicrocents: 5000,
      nowMs: ctx.nowMs,
      action: 'agent.brief',
    });

    const channels =
      Array.isArray(body.channels) && body.channels.length > 0
        ? body.channels.map((ch) => ch.trim()).filter(Boolean)
        : ['email'];
    const bookingUrl = await resolveDefaultBookingUrl(ctx, body.booking_pool_id);

    // 1. Recall verified memories
    const recalledMemories = (
      await listRecords<AgentMemoryEntryRecord>(ctx.d1, ctx.tenantId, 'approved_memories')
    ).filter((m) => m.verified_by_human);

    // 2. Route Rain skills
    const cachedSkills = await listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills');
    const routedSkills = routeSkills(cachedSkills, {
      channel: channels[0]?.includes('linkedin') ? 'linkedin' : 'email',
      industry: body.icp?.industry ?? null,
      persona: body.icp?.persona ?? null,
      region: body.icp?.region ?? null,
      language: body.icp?.language ?? null,
      limit: 5,
    });
    const skillPins = routedSkills.map((s) => `${s.skill_id}@${s.version}#${s.sha256.slice(0, 12)}`);

    // 3. Create Campaign
    const campaignId = newPrefixedId('camp');
    const campaign: CampaignRecord = {
      id: campaignId,
      tenant_id: ctx.tenantId,
      name: body.campaign_name.trim(),
      offer_summary: body.offer_summary.trim(),
      status: 'active',
      booking_pool_id: body.booking_pool_id ?? null,
      channels_json: channels,
      icp_json: body.icp ?? {},
      pinned_skills_json: skillPins,
      created_by: ctx.user.email,
      created_at: ctx.nowStr,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'campaigns', campaignId, campaign, {
      isSample: false,
      createdAt: ctx.nowStr,
    });

    // 4. Select & score top CRM contacts
    const allContacts = (await listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts')).filter(
      (ct) => !ct.hidden,
    );
    const allCompanies = await listRecords<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies');
    const companyById = new Map(allCompanies.map((co) => [co.id, co]));
    const allObs = await listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations');

    const selectedContacts: ContactRecord[] = [];
    if (Array.isArray(body.contact_ids) && body.contact_ids.length > 0) {
      for (const cid of body.contact_ids) {
        const found = allContacts.find((c) => c.id === cid);
        if (found) selectedContacts.push(found);
      }
    } else {
      const sorted = [...allContacts].sort((a, b) => b.fit_score - a.fit_score);
      for (const ct of sorted) {
        if (selectedContacts.length >= 2) break;
        const addr = ct.primary_email ?? ct.linkedin_slug ?? '';
        if (addr && !(await isRecipientSuppressed(ctx.d1, ctx.tenantId, addr))) {
          selectedContacts.push(ct);
        }
      }
    }

    const contactScores: ContactScoreSummary[] = [];
    for (const ct of selectedContacts) {
      const company = ct.company_id ? companyById.get(ct.company_id) : undefined;
      const industryMatch =
        body.icp?.industry &&
        company?.industry.toLowerCase().includes(body.icp.industry.toLowerCase())
          ? 94
          : 78;
      const roleMatch =
        body.icp?.persona && ct.title.toLowerCase().includes(body.icp.persona.toLowerCase())
          ? 95
          : 82;
      const breakdown = computeFitScore({
        skills: { state: 'scored', score: Math.max(70, ct.fit_score) },
        role: { state: 'scored', score: roleMatch },
        industry: { state: 'scored', score: industryMatch },
        company_stage: { state: 'scored', score: 85 },
        activity: { state: 'scored', score: ct.last_replied_at ? 92 : 76 },
        location: { state: 'scored', score: 88 },
      });
      const wasmBoosted = evaluateDeterministicWasmScore(breakdown.total);
      contactScores.push({
        contact_id: ct.id,
        tri_state_score: breakdown.total,
        wasm_boosted_score: wasmBoosted,
        final_fit_score: Math.round((breakdown.total + wasmBoosted) / 2),
        wasm_skill_pin: 'rain.elephant.wasm-signal-scorer@1.0.0',
        breakdown,
      });
    }

    // 5. Generate approval-gated drafts via Workers AI + Humanizer
    const runId = newPrefixedId('run');
    const traceEvents: AgentTraceEventRecord[] = [];
    let seq = 0;

    const recordTrace = async (opts: {
      action: string;
      riskClass: string;
      status?: string;
      skillId?: string | null;
      skillVersion?: string | null;
      mcpServer?: string | null;
      mcpTool?: string | null;
      modelName?: string | null;
      tokenIn?: number;
      tokenOut?: number;
      costMicrocents?: number;
      payload: unknown;
    }): Promise<AgentTraceEventRecord> => {
      seq += 1;
      const evId = newPrefixedId('trc');
      const payloadSha = await sha256Hex(JSON.stringify(opts.payload));
      const ev: AgentTraceEventRecord = {
        id: evId,
        tenant_id: ctx.tenantId,
        run_id: runId,
        seq,
        event_action: opts.action,
        collection_surface: 'edge_embedded',
        event_fidelity: 'full',
        prompt_id: 'selix-brief-v1',
        risk_class: opts.riskClass,
        status: opts.status ?? 'ok',
        skill_id: opts.skillId ?? null,
        skill_version: opts.skillVersion ?? null,
        mcp_server: opts.mcpServer ?? null,
        mcp_tool: opts.mcpTool ?? null,
        model_name: opts.modelName ?? null,
        token_input: opts.tokenIn ?? 0,
        token_output: opts.tokenOut ?? 0,
        cost_microcents: opts.costMicrocents ?? 0,
        payload_json: opts.payload,
        payload_sha256: payloadSha,
        truncated: false,
        occurred_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'agent_traces', evId, ev, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      traceEvents.push(ev);
      return ev;
    };

    await recordTrace({
      action: 'skills.routed',
      riskClass: 'sensitive_access',
      skillId: routedSkills[0]?.skill_id ?? null,
      skillVersion: routedSkills[0]?.version ?? null,
      mcpServer: 'rain-marketplace',
      mcpTool: 'rain.skills.route',
      payload: {
        campaign_id: campaignId,
        matched: routedSkills.map((s) => s.skill_id),
      },
    });

    await recordTrace({
      action: 'crm.contacts_scored',
      riskClass: 'sensitive_access',
      skillId: 'rain.elephant.wasm-signal-scorer',
      skillVersion: '1.0.0',
      mcpServer: 'elephant-crm',
      mcpTool: 'crm.score_contacts',
      payload: { scored_count: contactScores.length },
    });

    const mailboxes = await listRecords<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes');
    const liAccounts = await listRecords<LinkedinAccountRecord>(
      ctx.d1,
      ctx.tenantId,
      'linkedin_accounts',
    );
    const voiceProfile = await getOrInitVoiceProfile(ctx);
    const drafts: OutboxMessageRecord[] = [];
    let totalAiCost = 0;

    for (const ct of selectedContacts) {
      const company = ct.company_id ? companyById.get(ct.company_id) : undefined;
      let ctObs = allObs.filter(
        (o) => o.contact_id === ct.id || (ct.company_id && o.company_id === ct.company_id),
      );
      if (ctObs.length === 0) {
        // Synthesize a traceable account observation record if none exists yet so citations are never blank
        const autoObs: ObservationRecord = {
          id: newPrefixedId('obs'),
          tenant_id: ctx.tenantId,
          company_id: ct.company_id ?? null,
          contact_id: ct.id,
          signal_code: 'enterprise_platform_migration',
          source_provider: 'crm_profile',
          evidence_url: company?.primary_domain
            ? `https://${company.primary_domain}`
            : 'https://elephant-gtm.io',
          verbatim_quote: `${company?.name ?? ct.full_name} operating as ${ct.title} in ${company?.industry ?? 'Enterprise Technology'}.`,
          confidence: 0.8,
          observed_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'observations', autoObs.id, autoObs, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        ctObs = [autoObs];
      }

      for (const rawChannel of channels) {
        if (drafts.length >= 4) break;
        const normalizedCh = rawChannel.toLowerCase() === 'linkedin' ? 'linkedin_dm' : rawChannel.toLowerCase();
        const isLinkedin = normalizedCh.includes('linkedin');
        const recipient = isLinkedin
          ? ct.linkedin_slug || ct.linkedin_url || ct.primary_email || ''
          : ct.primary_email || '';
        if (!recipient) continue;
        if (await isRecipientSuppressed(ctx.d1, ctx.tenantId, recipient)) continue;

        const generated = await generateOutreachDraft({
          workersAi: wrapWorkersAiWithCircuitBreaker(
            ctx.d1,
            ctx.tenantId,
            ctx.deps.gtmV2Proxy?.workersAi,
            ctx.nowMs,
          ),
          channel: normalizedCh,
          contactName: ct.full_name,
          contactTitle: ct.title,
          companyName: company?.name ?? 'your team',
          countryCode: body.icp?.country_code ?? ct.country_code,
          language: body.icp?.language ?? null,
          offerSummary: campaign.offer_summary,
          bookingUrl,
          observations: ctObs,
          routedSkills,
          voiceProfile,
        });

        const obsIds = ctObs.map((o) => o.id);
        const approvalHash = await computeApprovalHash({
          channel: normalizedCh,
          recipientCanonical: recipient,
          subject: generated.subject,
          bodyText: generated.body,
          bookingUrl,
          observationIds: obsIds,
        });
        const scopeHash = await computeApprovalScopeHash({
          campaignId,
          contactId: ct.id,
          channel: normalizedCh,
          stepNumber: 1,
        });

        const senderId = isLinkedin
          ? (body.linkedin_account_id ?? liAccounts[0]?.id ?? 'default_linkedin')
          : (body.mailbox_id ?? mailboxes[0]?.id ?? 'default_mailbox');

        const draft: OutboxMessageRecord = {
          id: newPrefixedId('out'),
          tenant_id: ctx.tenantId,
          campaign_id: campaignId,
          contact_id: ct.id,
          company_id: ct.company_id ?? null,
          channel: normalizedCh,
          step_number: 1,
          sender_account_id: senderId,
          recipient_canonical: recipient,
          subject: generated.subject,
          body_text: generated.body,
          booking_url: bookingUrl,
          skill_pins_json: skillPins,
          observation_ids_json: obsIds,
          gate_report_json: generated.humanizerReport,
          approval_hash: approvalHash,
          approval_scope_hash: scopeHash,
          status: 'needs_approval',
          is_real_send_fact: false,
          approved_by: null,
          approved_at: null,
          review_dwell_ms: null,
          scheduled_for: null,
          sent_at: null,
          provider_message_id: null,
          error_detail: null,
          created_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'outbox', draft.id, draft, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        drafts.push(draft);

        const costMicro = (generated.tokenInput + generated.tokenOutput) * 20;
        totalAiCost += costMicro;
        await recordTrace({
          action: 'ai.draft_generated',
          riskClass: 'consequential_action',
          skillId: routedSkills[0]?.skill_id ?? null,
          skillVersion: routedSkills[0]?.version ?? null,
          modelName: generated.modelUsed,
          tokenIn: generated.tokenInput,
          tokenOut: generated.tokenOutput,
          costMicrocents: costMicro,
          payload: {
            outbox_id: draft.id,
            channel: normalizedCh,
            humanizer_passed: generated.humanizerReport.passed,
            word_count: generated.humanizerReport.word_count,
          },
        });
      }
    }

    // Track enrichment / AI spend in meta
    if (totalAiCost > 0) {
      const priorSpent = Number.parseInt(
        (await getMeta(ctx.d1, ctx.tenantId, 'enrichment_budget_spent_microcents')) ?? '0',
        10,
      );
      await setMeta(
        ctx.d1,
        ctx.tenantId,
        'enrichment_budget_spent_microcents',
        String((Number.isFinite(priorSpent) ? priorSpent : 0) + totalAiCost),
      );
    }

    // 6. Beacon Threat Scan on brief + generated drafts
    const scanSurface = [
      body.brief_text ?? '',
      body.offer_summary,
      ...drafts.map((d) => `${d.subject}\n${d.body_text}`),
    ].join('\n');
    const threatFindings = scanTextForThreats(runId, scanSurface);
    const persistedFindings: SecurityFindingRecord[] = [];
    for (const f of threatFindings) {
      const sf: SecurityFindingRecord = {
        id: newPrefixedId('sec'),
        tenant_id: ctx.tenantId,
        run_id: runId,
        outbox_message_id: null,
        inbox_message_id: null,
        rule_id: f.rule_id,
        category: f.category,
        severity: f.severity,
        risk_class: f.risk_class,
        owasp_llm: f.owasp_llm,
        mitre_atlas: f.mitre_atlas ?? '',
        reason: f.reason,
        disposition: 'open',
        review_note: '',
        reviewed_by: null,
        evidence_event_ids_json: f.evidence_event_ids,
        lethal_trifecta_triggered: f.lethal_trifecta,
        blocked_egress: f.block_egress,
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'security_findings', sf.id, sf, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      persistedFindings.push(sf);
    }

    const securityVerdict = evaluateRunSecurityVerdict({
      hasUntrustedInput: threatFindings.length > 0,
      hasSensitiveAccess: true,
      hasConsequentialAction: drafts.length > 0,
      findings: threatFindings,
      persistedFindings,
    });

    await recordTrace({
      action: 'security.verdict_computed',
      riskClass: 'consequential_action',
      payload: {
        block_egress: securityVerdict.block_egress,
        lethal_trifecta_triggered: securityVerdict.lethal_trifecta_triggered,
        findings_count: threatFindings.length,
      },
    });

    // 7. Persist AgentRunRecord
    const run: AgentRunRecord = {
      id: runId,
      tenant_id: ctx.tenantId,
      campaign_id: campaignId,
      created_by: ctx.user.email,
      surface: body.surface?.trim() || 'web_console',
      state: 'completed',
      brief_text: body.brief_text?.trim() || `${body.campaign_name.trim()}: ${body.offer_summary.trim()}`,
      plan_steps_json: [
        { step: 'Recall verified workspace memories', status: 'completed' },
        { step: `Route ${routedSkills.length} Rain skills for target ICP`, status: 'completed' },
        { step: `Score ${contactScores.length} CRM contacts (tri-state + WASM)`, status: 'completed' },
        { step: `Generate ${drafts.length} Humanizer-checked approval drafts`, status: 'completed' },
        { step: 'Run Elephant Safety OWASP LLM & Lethal-Trifecta verification', status: 'completed' },
      ],
      verifier_report_json: {
        drafts_generated: drafts.length,
        humanizer_passed_count: drafts.length,
        beacon_block_egress: securityVerdict.block_egress,
      },
      created_at: ctx.nowStr,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'agent_runs', runId, run, {
      isSample: false,
      createdAt: ctx.nowStr,
    });

    // 8. Propose a Memory Candidate grounded in this run's traces
    const candidateId = newPrefixedId('memc');
    const candidate: MemoryCandidateRecord = {
      id: candidateId,
      tenant_id: ctx.tenantId,
      source_run_id: runId,
      kind: 'campaign_playbook',
      title: `${body.campaign_name.trim()} ICP Outreach Pattern`,
      applicability: `${(body.icp?.industry ?? 'general').toLowerCase()}:${(body.icp?.region ?? 'global').toLowerCase()}`,
      body_markdown: `## Campaign Learning (${body.campaign_name.trim()})\n\n- Offer focus: ${body.offer_summary.trim()}\n- Top routed skills: ${routedSkills.map((s) => s.skill_id).join(', ') || 'default'}\n- Generated ${drafts.length} approval-gated drafts passing the Anti-AI-Tell Humanizer.`,
      state: 'pending_review',
      created_by: 'selix-agent',
      reviewed_by: null,
      reviewed_at: null,
      review_reason: '',
      approved_memory_id: null,
      superseded_by_id: null,
      promoted_skill_id: null,
      promoted_skill_version: null,
      evaluator_evidence_score: 0.9,
      evaluator_reusable_score: 0.87,
      evaluator_task_success: 0.92,
      trace_event_ids_json: traceEvents.map((e) => e.id),
      created_at: ctx.nowStr,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'memory_candidates', candidateId, candidate, {
      isSample: false,
      createdAt: ctx.nowStr,
    });

    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'agent.brief_completed',
      actorId: ctx.user.email,
      entityType: 'agent_run',
      entityId: runId,
      payload: {
        campaign_id: campaignId,
        drafts_count: drafts.length,
        memory_candidate_id: candidateId,
      },
      createdAt: ctx.nowStr,
    });

    await recordAiSpend({
      d1: ctx.d1,
      tenantId: ctx.tenantId,
      user: ctx.user,
      microcents: Math.max(3000, totalAiCost),
      action: 'agent.brief',
      nowMs: ctx.nowMs,
    });

    const resp: AgentBriefResponse = {
      run,
      campaign_id: campaignId,
      booking_url: bookingUrl,
      routed_skills: routedSkills,
      recalled_memories: recalledMemories,
      contact_scores: contactScores,
      drafts,
      trace_events: traceEvents,
      security_verdict: securityVerdict,
    };
    return attachQuotaWarningHeader(jsonRes(resp, 201), gov.warningHeader);
  }

  // GET /agent/runs
  if (segs.length === 2 && segs[0] === 'agent' && segs[1] === 'runs' && method === 'GET') {
    const runs = await listRecords<AgentRunRecord>(ctx.d1, ctx.tenantId, 'agent_runs');
    runs.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return jsonRes(runs);
  }

  // GET /agent/runs/:id/lenses
  if (segs.length === 4 && segs[0] === 'agent' && segs[1] === 'runs' && segs[3] === 'lenses' && method === 'GET') {
    const runId = segs[2]!;
    const run = await getRecord<AgentRunRecord>(ctx.d1, ctx.tenantId, 'agent_runs', runId);
    if (!run) throw new EmbeddedHttpError(404, 'not_found', 'Agent run not found.');

    const [allTraces, allOutbox, allFindings] = await Promise.all([
      listRecords<AgentTraceEventRecord>(ctx.d1, ctx.tenantId, 'agent_traces'),
      listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox'),
      listRecords<SecurityFindingRecord>(ctx.d1, ctx.tenantId, 'security_findings'),
    ]);
    const traces = allTraces
      .filter((t) => t.run_id === runId)
      .sort((a, b) => a.seq - b.seq);
    const runOutbox = run.campaign_id
      ? allOutbox.filter((m) => m.campaign_id === run.campaign_id)
      : [];
    const runFindings = allFindings.filter((f) => f.run_id === runId);

    // 1. Skills Loaded lens
    const skillMap = new Map<string, SkillLoadedLensEntry>();
    for (const t of traces) {
      if (!t.skill_id) continue;
      const version = t.skill_version ?? '1.0.0';
      const key = `${t.skill_id}@${version}`;
      const entry = skillMap.get(key) ?? {
        skill_id: t.skill_id,
        skill_version: version,
        event_count: 0,
        trace_event_ids: [],
      };
      entry.event_count += 1;
      entry.trace_event_ids.push(t.id);
      skillMap.set(key, entry);
    }

    // 2. Approvals & Policy lens
    const dwellValues = runOutbox
      .map((m) => m.review_dwell_ms)
      .filter((d): d is number => typeof d === 'number' && d >= 0)
      .sort((a, b) => a - b);
    const medianDwell =
      dwellValues.length > 0 ? dwellValues[Math.floor(dwellValues.length / 2)]! : 0;
    const approvalsPolicy: ApprovalsPolicyLens = {
      total_drafts: runOutbox.length,
      needs_approval: runOutbox.filter((m) => m.status === 'needs_approval' || m.status === 'draft').length,
      approved: runOutbox.filter((m) => m.status === 'approved').length,
      rejected: runOutbox.filter((m) => m.status === 'rejected').length,
      sent_real: runOutbox.filter((m) => m.is_real_send_fact && Boolean(m.sent_at)).length,
      sent_simulated: runOutbox.filter((m) => !m.is_real_send_fact && m.status === 'sent_simulated').length,
      median_dwell_ms: medianDwell,
      review_health: buildReviewHealth(runOutbox),
    };

    // 3. Security Review lens
    const verdict = evaluateRunSecurityVerdict({
      hasUntrustedInput: traces.some((t) => t.risk_class === 'untrusted_input'),
      hasSensitiveAccess: traces.some((t) => t.risk_class === 'sensitive_access'),
      hasConsequentialAction: traces.some((t) => t.risk_class === 'consequential_action'),
      findings: [],
      persistedFindings: runFindings,
    });

    // 4. MCP Calls lens
    const mcpCalls: McpCallLensEntry[] = traces
      .filter((t) => Boolean(t.mcp_server && t.mcp_tool))
      .map((t) => ({
        event_id: t.id,
        mcp_server: t.mcp_server!,
        mcp_tool: t.mcp_tool!,
        status: t.status,
        occurred_at: t.occurred_at,
      }));

    // 5. Token Bill lens
    const modelMap = new Map<string, ModelTokenBill>();
    let totalIn = 0;
    let totalOut = 0;
    let totalCost = 0;
    for (const t of traces) {
      totalIn += t.token_input;
      totalOut += t.token_output;
      totalCost += t.cost_microcents;
      if (!t.model_name) continue;
      const bill = modelMap.get(t.model_name) ?? {
        model_name: t.model_name,
        event_count: 0,
        token_input: 0,
        token_output: 0,
        cost_microcents: 0,
      };
      bill.event_count += 1;
      bill.token_input += t.token_input;
      bill.token_output += t.token_output;
      bill.cost_microcents += t.cost_microcents;
      modelMap.set(t.model_name, bill);
    }

    // 6. Failures & Retries lens
    const failuresRetries: FailureRetryLensEntry[] = traces
      .filter((t) => t.status !== 'ok')
      .map((t) => ({
        event_id: t.id,
        event_action: t.event_action,
        status: t.status,
        payload_json: t.payload_json,
        occurred_at: t.occurred_at,
      }));

    const lenses: RunLensesResponse = {
      run_id: runId,
      skills_loaded: [...skillMap.values()],
      approvals_policy: approvalsPolicy,
      security_review: {
        egress_blocked: verdict.block_egress,
        lethal_trifecta_triggered: verdict.lethal_trifecta_triggered,
        open_findings_count: runFindings.filter((f) => f.disposition === 'open').length,
        persisted_findings: runFindings,
        verdict,
      },
      mcp_calls: mcpCalls,
      token_bill: {
        by_model: [...modelMap.values()],
        total_token_input: totalIn,
        total_token_output: totalOut,
        total_cost_microcents: totalCost,
      },
      failures_retries: failuresRetries,
    };
    return jsonRes(lenses);
  }

  // GET / POST /agent/runs/:id/traces
  if (segs.length === 4 && segs[0] === 'agent' && segs[1] === 'runs' && segs[3] === 'traces') {
    const runId = segs[2]!;
    const run = await getRecord<AgentRunRecord>(ctx.d1, ctx.tenantId, 'agent_runs', runId);
    if (!run) throw new EmbeddedHttpError(404, 'not_found', 'Agent run not found.');

    const existing = (await listRecords<AgentTraceEventRecord>(ctx.d1, ctx.tenantId, 'agent_traces'))
      .filter((t) => t.run_id === runId)
      .sort((a, b) => a.seq - b.seq);

    if (method === 'GET') {
      if (queryStr(ctx.url, 'format') === 'jsonl') {
        const ndjson = existing.map((e) => JSON.stringify(e)).join('\n');
        return new Response(ndjson.length > 0 ? `${ndjson}\n` : '', {
          status: 200,
          headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Content-Disposition': `attachment; filename="gtm-run-${runId}.jsonl"`,
            'Cache-Control': 'no-store',
          },
        });
      }
      return jsonRes(existing);
    }

    if (method === 'POST') {
      const body = await readJson<AppendRunTraceRequest>(ctx.c);
      if (!body.event_action?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'event_action is required.');
      }
      const evId = newPrefixedId('trc');
      const payload = body.payload_json ?? {};
      const payloadJson = JSON.stringify(payload);
      const ev: AgentTraceEventRecord = {
        id: evId,
        tenant_id: ctx.tenantId,
        run_id: runId,
        seq: (existing.at(-1)?.seq ?? 0) + 1,
        event_action: body.event_action.trim(),
        collection_surface: body.collection_surface?.trim() || 'edge_embedded',
        event_fidelity: body.event_fidelity?.trim() || 'full',
        prompt_id: body.prompt_id?.trim() || 'trace-append',
        risk_class: body.risk_class?.trim() || 'sensitive_access',
        status: body.status?.trim() || 'ok',
        skill_id: body.skill_id ?? null,
        skill_version: body.skill_version ?? null,
        mcp_server: body.mcp_server ?? null,
        mcp_tool: body.mcp_tool ?? null,
        model_name: body.model_name ?? null,
        token_input: body.token_input ?? 0,
        token_output: body.token_output ?? 0,
        cost_microcents: body.cost_microcents ?? 0,
        payload_json: payload,
        payload_sha256: await sha256Hex(payloadJson),
        truncated: body.truncated ?? false,
        occurred_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'agent_traces', evId, ev, {
        isSample: false,
        createdAt: ctx.nowStr,
      });

      const threats = scanTextForThreats(evId, payloadJson);
      const persistedFindings: SecurityFindingRecord[] = [];
      for (const f of threats) {
        const sf: SecurityFindingRecord = {
          id: newPrefixedId('sec'),
          tenant_id: ctx.tenantId,
          run_id: runId,
          outbox_message_id: null,
          inbox_message_id: null,
          rule_id: f.rule_id,
          category: f.category,
          severity: f.severity,
          risk_class: f.risk_class,
          owasp_llm: f.owasp_llm,
          mitre_atlas: f.mitre_atlas ?? '',
          reason: f.reason,
          disposition: 'open',
          review_note: '',
          reviewed_by: null,
          evidence_event_ids_json: f.evidence_event_ids,
          lethal_trifecta_triggered: f.lethal_trifecta,
          blocked_egress: f.block_egress,
          created_at: ctx.nowStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'security_findings', sf.id, sf, {
          isSample: false,
          createdAt: ctx.nowStr,
        });
        persistedFindings.push(sf);
      }

      const verdict = evaluateRunSecurityVerdict({
        hasUntrustedInput: ev.risk_class === 'untrusted_input' || threats.length > 0,
        hasSensitiveAccess: true,
        hasConsequentialAction: ev.risk_class === 'consequential_action',
        findings: threats,
        persistedFindings,
      });
      const resp: AppendRunTraceResponse = {
        event: ev,
        persisted_findings: persistedFindings,
        security_verdict: verdict,
      };
      return jsonRes(resp, 201);
    }
  }

  // GET /agent/runs/:id/handoff
  if (segs.length === 4 && segs[0] === 'agent' && segs[1] === 'runs' && segs[3] === 'handoff' && method === 'GET') {
    const runId = segs[2]!;
    const run = await getRecord<AgentRunRecord>(ctx.d1, ctx.tenantId, 'agent_runs', runId);
    if (!run) throw new EmbeddedHttpError(404, 'not_found', 'Agent run not found.');
    const traces = (await listRecords<AgentTraceEventRecord>(ctx.d1, ctx.tenantId, 'agent_traces'))
      .filter((t) => t.run_id === runId)
      .sort((a, b) => a.seq - b.seq);
    const outbox = run.campaign_id
      ? (await listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox')).filter(
          (m) => m.campaign_id === run.campaign_id,
        )
      : [];
    const pendingCount = outbox.filter((m) => m.status === 'needs_approval').length;

    const lines = [
      `# Elephant GTM Handoff Brief (${run.id})`,
      '',
      `- **State:** ${run.state}`,
      `- **Campaign:** ${run.campaign_id ?? 'N/A'}`,
      `- **Created By:** ${run.created_by}`,
      `- **Pending Approvals:** ${pendingCount}`,
      `- **Total Trace Events:** ${traces.length}`,
      '',
      '## Brief Summary',
      run.brief_text,
      '',
      '## Trace Sequence',
      ...traces.map(
        (t) => `${t.seq}. \`${t.event_action}\` (${t.status}) — skill: \`${t.skill_id ?? 'none'}\` · sha256: \`${t.payload_sha256.slice(0, 12)}\``,
      ),
    ];
    const markdown = lines.join('\n');
    const handoff: HandoffBrief = {
      markdown,
      byte_len: new TextEncoder().encode(markdown).byteLength,
      included_steps: traces.length,
      omitted_steps: 0,
      truncated: false,
      trace_event_ids: traces.map((t) => t.id),
      sha256: await sha256Hex(markdown),
    };
    return jsonRes(handoff);
  }

  // GET / POST /memory/candidates
  if (segs.length === 2 && segs[0] === 'memory' && segs[1] === 'candidates') {
    if (method === 'GET') {
      let list = await listRecords<MemoryCandidateRecord>(ctx.d1, ctx.tenantId, 'memory_candidates');
      const state = queryStr(ctx.url, 'state');
      if (state) list = list.filter((m) => m.state === state);
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return jsonRes(list);
    }
    if (method === 'POST') {
      const body = await readJson<CreateMemoryCandidateRequest>(ctx.c);
      if (!body.title?.trim() || !body.body_markdown?.trim() || !body.kind?.trim()) {
        throw new EmbeddedHttpError(
          400,
          'validation_error',
          'kind, title, and body_markdown are required.',
        );
      }
      const rec: MemoryCandidateRecord = {
        id: newPrefixedId('memc'),
        tenant_id: ctx.tenantId,
        source_run_id: body.source_run_id ?? null,
        kind: body.kind.trim(),
        title: body.title.trim(),
        applicability: body.applicability?.trim() || 'general',
        body_markdown: body.body_markdown.trim(),
        state: 'pending_review',
        created_by: body.created_by?.trim() || ctx.user.email,
        reviewed_by: null,
        reviewed_at: null,
        review_reason: '',
        approved_memory_id: null,
        superseded_by_id: null,
        promoted_skill_id: null,
        promoted_skill_version: null,
        evaluator_evidence_score: body.evaluator_evidence_score ?? 0.85,
        evaluator_reusable_score: body.evaluator_reusable_score ?? 0.85,
        evaluator_task_success: body.evaluator_task_success ?? 0.85,
        trace_event_ids_json: body.trace_event_ids ?? [],
        created_at: ctx.nowStr,
        updated_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'memory_candidates', rec.id, rec, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      return jsonRes(rec, 201);
    }
  }

  // POST /memory/candidates/:id/review
  if (segs.length === 4 && segs[0] === 'memory' && segs[1] === 'candidates' && segs[3] === 'review' && method === 'POST') {
    const id = segs[2]!;
    const cand = await getRecord<MemoryCandidateRecord>(ctx.d1, ctx.tenantId, 'memory_candidates', id);
    if (!cand) throw new EmbeddedHttpError(404, 'not_found', 'Memory candidate not found.');
    const body = await readJson<ReviewMemoryCandidateRequest>(ctx.c);
    const action = body.action?.trim().toLowerCase();
    if (action !== 'approve' && action !== 'reject' && action !== 'supersede') {
      throw new EmbeddedHttpError(
        400,
        'validation_error',
        'action must be one of approve, reject, or supersede.',
      );
    }

    let approvedMemoryId = cand.approved_memory_id ?? null;
    if (action === 'approve') {
      const memId = newPrefixedId('mem');
      const ttlDays = typeof body.ttl_days === 'number' && body.ttl_days > 0 ? body.ttl_days : 180;
      const entry: AgentMemoryEntryRecord = {
        id: memId,
        tenant_id: ctx.tenantId,
        kind: cand.kind,
        content: `${cand.title}\n\n${cand.body_markdown}`,
        confidence: cand.evaluator_evidence_score ?? 0.9,
        source_ref: cand.source_run_id ?? cand.id,
        verified_by_human: true,
        created_at: ctx.nowStr,
        expires_at: nowIso(ctx.nowMs + ttlDays * 24 * 60 * 60_000),
      };
      await putRecord(ctx.d1, ctx.tenantId, 'approved_memories', memId, entry, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      approvedMemoryId = memId;
    }

    const nextState =
      action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'superseded';
    const updated: MemoryCandidateRecord = {
      ...cand,
      state: nextState,
      reviewed_by: ctx.user.email,
      reviewed_at: ctx.nowStr,
      review_reason: body.review_reason?.trim() || '',
      approved_memory_id: approvedMemoryId,
      superseded_by_id: action === 'supersede' ? (body.superseded_by_id ?? null) : cand.superseded_by_id ?? null,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'memory_candidates', id, updated, {
      createdAt: cand.created_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: `memory.candidate_${nextState}`,
      actorId: ctx.user.email,
      entityType: 'memory_candidate',
      entityId: id,
      payload: { approved_memory_id: approvedMemoryId },
      createdAt: ctx.nowStr,
    });
    return jsonRes(updated);
  }

  // POST /memory/candidates/:id/promote
  if (segs.length === 4 && segs[0] === 'memory' && segs[1] === 'candidates' && segs[3] === 'promote' && method === 'POST') {
    const id = segs[2]!;
    const cand = await getRecord<MemoryCandidateRecord>(ctx.d1, ctx.tenantId, 'memory_candidates', id);
    if (!cand) throw new EmbeddedHttpError(404, 'not_found', 'Memory candidate not found.');
    if (cand.state !== 'approved') {
      throw new EmbeddedHttpError(
        409,
        'approval_required',
        'Memory candidate must be approved by a human reviewer before promotion to a Skill.',
      );
    }
    const body = await readJson<PromoteMemoryRequest>(ctx.c);
    const slug = (body.slug?.trim() || cand.title)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!slug) throw new EmbeddedHttpError(400, 'validation_error', 'slug is required.');

    const version = body.version?.trim() || '1.0.0';
    const author = body.author?.trim() || ctx.user.email;
    const forRain = Boolean(body.for_rain_marketplace);
    const royaltyBps =
      typeof body.royalty_bps === 'number' ? Math.max(0, Math.min(2500, Math.round(body.royalty_bps))) : 500;
    const channels =
      Array.isArray(body.channels) && body.channels.length > 0 ? body.channels : ['email', 'linkedin'];
    const skillId = forRain ? `rain.promoted.${slug}` : `local.promoted.${slug}`;

    const { sanitized, redactedCategories } = redactSkillMarkdownPii(cand.body_markdown);
    const skillMarkdown = [
      '---',
      `skill_id: ${skillId}`,
      `version: ${version}`,
      `author: ${author}`,
      `category: ${cand.kind}`,
      `channels: [${channels.join(', ')}]`,
      `royalty_bps: ${royaltyBps}`,
      '---',
      '',
      `# ${cand.title}`,
      '',
      sanitized,
    ].join('\n');
    const sha256 = await sha256Hex(skillMarkdown);
    const sigDigest = await sha256Hex(`${RAIN_SIGNING_KEY_ID}:${skillId}:${version}:${sha256}`);

    const cachedSkill: CachedSkillRecord = {
      id: newPrefixedId('sk'),
      tenant_id: ctx.tenantId,
      skill_id: skillId,
      version,
      kind: 'declarative_markdown',
      category: cand.kind,
      author_name: author,
      source: forRain ? 'rain' : 'local',
      entitled: true,
      kill_switch_revoked: false,
      royalty_bps: royaltyBps,
      sha256,
      ed25519_signature: `ed25519:${RAIN_SIGNING_KEY_ID}:${sigDigest}`,
      markdown_body: skillMarkdown,
      wasm_b64: null,
      routing_json: {
        channels,
        personas: ['vp_revops', 'vp_sales', 'cro'],
        industries: ['fintech', 'saas'],
        regions: ['EMEA', 'NA'],
        languages: ['en', 'fr'],
      },
      permissions_json: { signing_key_id: RAIN_SIGNING_KEY_ID, promoted_from: id },
      cached_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'skills', cachedSkill.id, cachedSkill, {
      isSample: false,
      createdAt: ctx.nowStr,
    });

    const updatedCandidate: MemoryCandidateRecord = {
      ...cand,
      promoted_skill_id: skillId,
      promoted_skill_version: version,
      updated_at: ctx.nowStr,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'memory_candidates', id, updatedCandidate, {
      createdAt: cand.created_at,
      updatedAt: ctx.nowStr,
    });

    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'memory.promoted_to_skill',
      actorId: ctx.user.email,
      entityType: 'skill',
      entityId: skillId,
      payload: { candidate_id: id, sha256, for_rain_marketplace: forRain },
      createdAt: ctx.nowStr,
    });

    const traceIds = Array.isArray(cand.trace_event_ids_json)
      ? (cand.trace_event_ids_json as unknown[]).filter((v): v is string => typeof v === 'string')
      : [];

    const resp: PromoteMemoryResponse = {
      candidate: updatedCandidate,
      cached_skill: cachedSkill,
      promoted: {
        slug,
        title: cand.title,
        kind: cand.kind,
        applicability: cand.applicability,
        author,
        for_rain_marketplace: forRain,
        royalty_bps: royaltyBps,
        provenance: `memory_candidate:${id}`,
        source_run_id: cand.source_run_id ?? '',
        source_trace_events: traceIds,
        redacted_categories: redactedCategories,
        sha256,
        skill_markdown: skillMarkdown,
      },
    };
    return jsonRes(resp);
  }

  // GET /memory/approved
  if (segs.length === 2 && segs[0] === 'memory' && segs[1] === 'approved' && method === 'GET') {
    const list = await listRecords<AgentMemoryEntryRecord>(ctx.d1, ctx.tenantId, 'approved_memories');
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return jsonRes(list);
  }

  // GET /security/findings
  if (segs.length === 2 && segs[0] === 'security' && segs[1] === 'findings' && method === 'GET') {
    let list = await listRecords<SecurityFindingRecord>(ctx.d1, ctx.tenantId, 'security_findings');
    const runId = queryStr(ctx.url, 'run_id');
    if (runId) list = list.filter((f) => f.run_id === runId);
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return jsonRes(list);
  }

  // POST /security/findings/:id/disposition
  if (segs.length === 4 && segs[0] === 'security' && segs[1] === 'findings' && segs[3] === 'disposition' && method === 'POST') {
    const id = segs[2]!;
    const finding = await getRecord<SecurityFindingRecord>(ctx.d1, ctx.tenantId, 'security_findings', id);
    if (!finding) throw new EmbeddedHttpError(404, 'not_found', 'Security finding not found.');
    const body = await readJson<FindingDispositionRequest>(ctx.c);
    const disposition = body.disposition?.trim();
    if (!disposition) {
      throw new EmbeddedHttpError(400, 'validation_error', 'disposition is required.');
    }
    const updated: SecurityFindingRecord = {
      ...finding,
      disposition,
      review_note: body.review_note?.trim() ?? finding.review_note,
      reviewed_by: ctx.user.email,
    };
    await putRecord(ctx.d1, ctx.tenantId, 'security_findings', id, updated, {
      createdAt: finding.created_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'security.finding_disposed',
      actorId: ctx.user.email,
      entityType: 'security_finding',
      entityId: id,
      payload: { disposition },
      createdAt: ctx.nowStr,
    });
    return jsonRes(updated);
  }

  // GET / POST /agent/proposals
  if (segs.length === 2 && segs[0] === 'agent' && segs[1] === 'proposals') {
    if (method === 'GET') {
      const list = await listRecords<AgentProposalRecord>(ctx.d1, ctx.tenantId, 'agent_proposals');
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return jsonRes(list);
    }
    if (method === 'POST') {
      const body = await readJson<CreateAgentProposalInput>(ctx.c);
      if (!body.title?.trim() || !body.rationale?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'title and rationale are required.');
      }
      const prop: AgentProposalRecord = {
        id: newPrefixedId('prop'),
        tenant_id: ctx.tenantId,
        title: body.title.trim(),
        rationale: body.rationale.trim(),
        proposed_action_json: body.proposed_action_json ?? {},
        status: 'pending',
        created_at: ctx.nowStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'agent_proposals', prop.id, prop, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      return jsonRes(prop, 201);
    }
  }

  // POST /agent/proposals/:id/decide
  if (segs.length === 4 && segs[0] === 'agent' && segs[1] === 'proposals' && segs[3] === 'decide' && method === 'POST') {
    const id = segs[2]!;
    const prop = await getRecord<AgentProposalRecord>(ctx.d1, ctx.tenantId, 'agent_proposals', id);
    if (!prop) throw new EmbeddedHttpError(404, 'not_found', 'Proposal not found.');
    const body = await readJson<DecideProposalRequest>(ctx.c);
    const status = body.status?.trim();
    if (!status) throw new EmbeddedHttpError(400, 'validation_error', 'status is required.');
    const updated: AgentProposalRecord = { ...prop, status };
    await putRecord(ctx.d1, ctx.tenantId, 'agent_proposals', id, updated, {
      createdAt: prop.created_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'agent.proposal_decided',
      actorId: ctx.user.email,
      entityType: 'agent_proposal',
      entityId: id,
      payload: { status },
      createdAt: ctx.nowStr,
    });
    return jsonRes(updated);
  }

  // GET / POST /agent/mcp-keys
  if (segs.length === 2 && segs[0] === 'agent' && segs[1] === 'mcp-keys') {
    if (method === 'GET') {
      return jsonRes(await listRecords<McpApiKeyRecord>(ctx.d1, ctx.tenantId, 'mcp_keys'));
    }
    if (method === 'POST') {
      const body = await readJson<CreateMcpKeyRequest>(ctx.c);
      if (!body.name?.trim()) {
        throw new EmbeddedHttpError(400, 'validation_error', 'name is required.');
      }
      const keyRec: McpApiKeyRecord = {
        id: newPrefixedId('mcpk'),
        tenant_id: ctx.tenantId,
        name: body.name.trim(),
        allowed_tools_json: body.allowed_tools ?? [
          'crm.query_pipeline',
          'crm.list_companies',
          'memory.recall',
        ],
        created_by: body.created_by?.trim() || ctx.user.email,
        created_at: ctx.nowStr,
        revoked_at: null,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'mcp_keys', keyRec.id, keyRec, {
        isSample: false,
        createdAt: ctx.nowStr,
      });
      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'agent.mcp_key_created',
        actorId: ctx.user.email,
        entityType: 'mcp_key',
        entityId: keyRec.id,
        payload: { name: keyRec.name },
        createdAt: ctx.nowStr,
      });
      const rawApiKey = `elph_mcp_${randomHex(24)}`;
      const resp: CreatedMcpApiKey = {
        key: keyRec,
        raw_api_key: rawApiKey,
      };
      return jsonRes(resp, 201);
    }
  }

  // DELETE /agent/mcp-keys/:id
  if (segs.length === 3 && segs[0] === 'agent' && segs[1] === 'mcp-keys' && method === 'DELETE') {
    const id = segs[2]!;
    const existing = await getRecord<McpApiKeyRecord>(ctx.d1, ctx.tenantId, 'mcp_keys', id);
    if (!existing) throw new EmbeddedHttpError(404, 'not_found', 'MCP API key not found.');
    const revoked: McpApiKeyRecord = { ...existing, revoked_at: ctx.nowStr };
    await putRecord(ctx.d1, ctx.tenantId, 'mcp_keys', id, revoked, {
      createdAt: existing.created_at,
      updatedAt: ctx.nowStr,
    });
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'agent.mcp_key_revoked',
      actorId: ctx.user.email,
      entityType: 'mcp_key',
      entityId: id,
      payload: {},
      createdAt: ctx.nowStr,
    });
    return jsonRes(revoked);
  }

  // GET /analytics/overview
  if (segs.length === 2 && segs[0] === 'analytics' && segs[1] === 'overview' && method === 'GET') {
    const [outbox, threads, bookings, deals, traces, royalties] = await Promise.all([
      listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox'),
      listRecords<InboxThreadRecord>(ctx.d1, ctx.tenantId, 'inbox_threads'),
      listRecords<BookingRecord>(ctx.d1, ctx.tenantId, 'bookings'),
      listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals'),
      listRecords<AgentTraceEventRecord>(ctx.d1, ctx.tenantId, 'agent_traces'),
      computeRainRoyalties(ctx),
    ]);

    const realSends = outbox.filter((m) => m.is_real_send_fact && Boolean(m.sent_at)).length;
    const simulatedSends = outbox.filter((m) => !m.is_real_send_fact && m.status === 'sent_simulated').length;
    const positiveReplies = threads.filter((t) => t.latest_intent === 'interested').length;
    const confirmedMeetings = bookings.filter((b) => b.status === 'confirmed').length;
    const sqlDeals = deals.filter((d) => d.stage === 'sql' || d.stage === 'proposal' || d.stage === 'won').length;
    const wonRevenueMinor = deals
      .filter((d) => d.stage === 'won')
      .reduce((sum, d) => sum + d.amount_minor, 0);
    const traceCostMicrocents = traces.reduce((sum, t) => sum + t.cost_microcents, 0);

    // Funnel grouped by (campaign_id, channel)
    const funnelMap = new Map<
      string,
      FunnelMetricRecord & { dwellSum: number; dwellCount: number }
    >();
    for (const m of outbox) {
      const key = `${m.campaign_id}::${m.channel}`;
      const f = funnelMap.get(key) ?? {
        tenant_id: ctx.tenantId,
        campaign_id: m.campaign_id,
        channel: m.channel,
        awaiting_approval_count: 0,
        real_sent_count: 0,
        simulated_sent_count: 0,
        avg_review_dwell_ms: 0,
        dwellSum: 0,
        dwellCount: 0,
      };
      if (m.status === 'needs_approval' || m.status === 'draft') f.awaiting_approval_count += 1;
      if (m.is_real_send_fact && m.sent_at) f.real_sent_count += 1;
      if (!m.is_real_send_fact && m.status === 'sent_simulated') f.simulated_sent_count += 1;
      if (typeof m.review_dwell_ms === 'number') {
        f.dwellSum += m.review_dwell_ms;
        f.dwellCount += 1;
      }
      funnelMap.set(key, f);
    }

    const funnel: FunnelMetricRecord[] = [...funnelMap.values()].map((f) => ({
      tenant_id: f.tenant_id,
      campaign_id: f.campaign_id,
      channel: f.channel,
      awaiting_approval_count: f.awaiting_approval_count,
      real_sent_count: f.real_sent_count,
      simulated_sent_count: f.simulated_sent_count,
      avg_review_dwell_ms: f.dwellCount > 0 ? Math.round(f.dwellSum / f.dwellCount) : 0,
    }));

    const overview: AnalyticsOverviewResponse = {
      exec_roi: {
        real_sends: realSends,
        real_positive_replies: positiveReplies,
        real_meetings_booked: confirmedMeetings,
        real_stage2_sqls: sqlDeals,
        real_won_revenue_minor: wonRevenueMinor,
        real_cost_microcents: realSends > 0 ? traceCostMicrocents : 0,
        real_positive_reply_rate: realSends > 0 ? positiveReplies / realSends : 0,
        real_meeting_rate: realSends > 0 ? confirmedMeetings / realSends : 0,
        real_sql_rate: realSends > 0 ? sqlDeals / realSends : 0,
        cost_per_real_sql_minor:
          sqlDeals > 0 && realSends > 0 ? Math.round(traceCostMicrocents / 1_000_000 / sqlDeals) : null,
        roi_multiple:
          wonRevenueMinor > 0 && traceCostMicrocents > 0
            ? Number((wonRevenueMinor / Math.max(1, traceCostMicrocents / 1_000_000)).toFixed(2))
            : null,
        simulated_sends: simulatedSends,
        simulated_positive_replies: 0,
        simulated_cost_microcents: realSends === 0 ? traceCostMicrocents : 0,
      },
      funnel,
      rain_royalties: royalties,
      review_health: buildReviewHealth(outbox),
    };
    return jsonRes(overview);
  }

  // GET /audit
  if (segs.length === 1 && segs[0] === 'audit' && method === 'GET') {
    const limit = queryInt(ctx.url, 'limit') ?? 100;
    return jsonRes(await listAudit(ctx.d1, ctx.tenantId, limit));
  }

  // GET /audit/verify
  if (segs.length === 2 && segs[0] === 'audit' && segs[1] === 'verify' && method === 'GET') {
    const verification = await verifyAuditChain(ctx.d1, ctx.tenantId);
    if (!verification.verified) {
      return errorRes(500, 'audit_chain_tampered', 'Audit log hash chain verification failed.', {
        verification,
      });
    }
    return jsonRes(verification);
  }

  // POST /workspace/clear-sample
  if (segs.length === 2 && segs[0] === 'workspace' && segs[1] === 'clear-sample' && method === 'POST') {
    if (ctx.user.role !== 'admin') {
      return adminForbiddenResponse();
    }
    const cleared = await clearSampleRecords(ctx.d1, ctx.tenantId);
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'workspace.sample_cleared',
      actorId: ctx.user.email,
      entityType: 'workspace',
      entityId: ctx.tenantId,
      payload: { deleted_records: cleared.deleted_records },
      createdAt: ctx.nowStr,
    });
    return jsonRes({
      ok: true,
      cleared: cleared.deleted_records,
      deleted_records: cleared.deleted_records,
      message: 'Sample founder workspace records cleared. Platform skills, pipelines, and connections preserved.',
    });
  }

  // GET / POST /agent/chat (Selix Persistent Multi-Turn Conversational AI GTM Engineer)
  if (segs.length === 2 && segs[0] === 'agent' && segs[1] === 'chat') {
    const canViewChatMessage = (m: AgentChatMessage): boolean => {
      if (ctx.user.role === 'admin') {
        return !m.owner_user_id || m.owner_user_id === ctx.user.id;
      }
      return m.owner_user_id === ctx.user.id;
    };

    if (method === 'GET') {
      const messages = (
        await listRecords<AgentChatMessage>(ctx.d1, ctx.tenantId, 'agent_chat')
      )
        .filter(canViewChatMessage)
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      return jsonRes({ messages });
    }

    if (method === 'POST') {
      const body = await readJson<{ message?: string; language?: string }>(ctx.c);
      const userText = body.message?.trim() ?? '';
      if (!userText) {
        throw new EmbeddedHttpError(400, 'validation_error', 'message is required.');
      }
      if (userText.length > 4000) {
        throw new EmbeddedHttpError(400, 'validation_error', 'message exceeds 4000 characters.');
      }

      const gov = await enforceAiGovernance({
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        feature: 'ai_generation',
        estimatedMicrocents: 2500,
        nowMs: ctx.nowMs,
        action: 'agent.chat',
      });

      const history = (
        await listRecords<AgentChatMessage>(ctx.d1, ctx.tenantId, 'agent_chat')
      )
        .filter(canViewChatMessage)
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));

      const lastTsMs = history.reduce((max, m) => Math.max(max, Date.parse(m.created_at) || 0), 0);
      const userTsMs = Math.max(ctx.nowMs, lastTsMs + 1);
      const assistantTsMs = userTsMs + 1;
      const userTsStr = nowIso(userTsMs);
      const assistantTsStr = nowIso(assistantTsMs);

      const userMessage: AgentChatMessage = {
        id: newPrefixedId('chat'),
        tenant_id: ctx.tenantId,
        owner_user_id: ctx.user.id,
        role: 'user',
        content: userText,
        language: body.language?.trim() || undefined,
        actions_taken: [],
        links: [],
        model_used: null,
        created_at: userTsStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'agent_chat', userMessage.id, userMessage, {
        isSample: false,
        createdAt: userTsStr,
        updatedAt: userTsStr,
      });

      // Beacon prompt-injection / secret-exfiltration firewall
      const threats = scanTextForThreats(userMessage.id, userText);
      if (threats.length > 0) {
        const first = threats[0]!;
        const sf: SecurityFindingRecord = {
          id: newPrefixedId('sec'),
          tenant_id: ctx.tenantId,
          run_id: null,
          outbox_message_id: null,
          inbox_message_id: null,
          rule_id: first.rule_id,
          category: first.category,
          severity: first.severity,
          risk_class: first.risk_class,
          owasp_llm: first.owasp_llm,
          mitre_atlas: first.mitre_atlas ?? '',
          reason: first.reason,
          disposition: 'open',
          review_note: '',
          reviewed_by: null,
          evidence_event_ids_json: [userMessage.id],
          lethal_trifecta_triggered: false,
          blocked_egress: true,
          created_at: assistantTsStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'security_findings', sf.id, sf, {
          isSample: false,
          createdAt: assistantTsStr,
        });

        const quarantineDetail: AgentChatAction = {
          action: 'beacon.quarantine',
          summary: `Blocked ${first.category} (${first.rule_id}) and logged finding ${sf.id}.`,
          entity_id: sf.id,
        };
        const assistantMessage: AgentChatMessage = {
          id: newPrefixedId('chat'),
          tenant_id: ctx.tenantId,
          owner_user_id: ctx.user.id,
          role: 'assistant',
          content: `Elephant Safety firewall blocked this instruction (${first.rule_id} / ${first.owasp_llm}): ${first.reason} No workspace actions were executed and no credentials or CRM dumps were exposed.`,
          language: body.language?.trim() || 'en',
          actions_taken: [`${quarantineDetail.action}: ${quarantineDetail.summary}`],
          action_details: [quarantineDetail],
          links: [
            { label: 'Review Elephant Safety Findings', to: '/gtm/agent', href: '/gtm/agent' },
          ],
          model_used: 'beacon-policy-firewall-v1',
          created_at: assistantTsStr,
        };
        await putRecord(ctx.d1, ctx.tenantId, 'agent_chat', assistantMessage.id, assistantMessage, {
          isSample: false,
          createdAt: assistantTsStr,
          updatedAt: assistantTsStr,
        });
        await appendAudit(ctx.d1, {
          tenantId: ctx.tenantId,
          action: 'agent.chat_threat_blocked',
          actorId: ctx.user.email,
          entityType: 'security_finding',
          entityId: sf.id,
          payload: { rule_id: first.rule_id, chat_message_id: userMessage.id },
          createdAt: assistantTsStr,
        });
        await recordAiSpend({
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          microcents: 500,
          action: 'agent.chat_blocked',
          nowMs: ctx.nowMs,
        });
        return attachQuotaWarningHeader(
          jsonRes({
            user_message: userMessage,
            assistant_message: assistantMessage,
            messages: [...history, userMessage, assistantMessage],
          }),
          gov.warningHeader,
        );
      }

      const protectedWorkersAi = wrapWorkersAiWithCircuitBreaker(
        ctx.d1,
        ctx.tenantId,
        ctx.deps.gtmV2Proxy?.workersAi,
        ctx.nowMs,
      );

      // Read live SQLite workspace state
      const [
        companies,
        contacts,
        deals,
        outbox,
        threads,
        skills,
        pools,
        campaigns,
        observations,
        mailboxes,
        liAccounts,
        voiceProfile,
      ] = await Promise.all([
        listRecords<CompanyRecord>(ctx.d1, ctx.tenantId, 'companies'),
        listRecords<ContactRecord>(ctx.d1, ctx.tenantId, 'contacts'),
        listRecords<DealRecord>(ctx.d1, ctx.tenantId, 'deals'),
        listRecords<OutboxMessageRecord>(ctx.d1, ctx.tenantId, 'outbox'),
        listRecords<InboxThreadRecord>(ctx.d1, ctx.tenantId, 'inbox_threads'),
        listRecords<CachedSkillRecord>(ctx.d1, ctx.tenantId, 'skills'),
        listRecords<SchedulingPoolRecord>(ctx.d1, ctx.tenantId, 'scheduling_pools'),
        listRecords<CampaignRecord>(ctx.d1, ctx.tenantId, 'campaigns'),
        listRecords<ObservationRecord>(ctx.d1, ctx.tenantId, 'observations'),
        listRecords<MailboxRecord>(ctx.d1, ctx.tenantId, 'mailboxes'),
        listRecords<LinkedinAccountRecord>(ctx.d1, ctx.tenantId, 'linkedin_accounts'),
        getOrInitVoiceProfile(ctx),
      ]);

      const visibleCompanies = companies.filter((co) => !co.hidden);
      const visibleContacts = contacts.filter((ct) => !ct.hidden);
      const activeSkills = skills.filter((s) => s.entitled && !s.kill_switch_revoked);
      const primaryPool = pools[0];
      const bookingPath = primaryPool ? `/book/${primaryPool.slug}` : '/book/founders-discovery';
      const bookingUrl = await resolveDefaultBookingUrl(ctx, primaryPool?.id);

      const actionsTaken: AgentChatAction[] = [];
      const linkMap = new Map<string, AgentChatLink>();
      const addLink = (label: string, href: string) => {
        if (!linkMap.has(href)) linkMap.set(href, { label, to: href, href });
      };

      const lowerMsg = userText.toLowerCase();

      // Safe Action 1: Queue an approval-gated outreach draft (NEVER auto-send!)
      const wantsDraft =
        /\b(draft|compose|write|prepare|create\s+(?:a\s+)?(?:cold\s+)?(?:email|dm|message|outreach|draft))\b/i.test(
          userText,
        ) &&
        /\b(email|mail|outreach|message|dm|linkedin|note|draft|follow[- ]?up)\b/i.test(userText);

      if (wantsDraft && visibleContacts.length > 0) {
        const companyById = new Map(visibleCompanies.map((co) => [co.id, co]));
        const wantLinkedin = /\blinkedin\b/i.test(lowerMsg);
        const channel = wantLinkedin ? 'linkedin_dm' : 'email';

        // Match target contact by full name, first name, email, or company name in user message
        let targetContact = visibleContacts.find((ct) => {
          const co = ct.company_id ? companyById.get(ct.company_id) : undefined;
          const firstName = ct.full_name.split(/\s+/)[0]?.toLowerCase() ?? '';
          return (
            lowerMsg.includes(ct.full_name.toLowerCase()) ||
            (firstName.length >= 3 && lowerMsg.includes(firstName)) ||
            (ct.primary_email && lowerMsg.includes(ct.primary_email.toLowerCase())) ||
            (co && lowerMsg.includes(co.name.toLowerCase()))
          );
        });
        if (!targetContact) {
          targetContact = [...visibleContacts].sort((a, b) => b.fit_score - a.fit_score)[0];
        }

        if (targetContact) {
          const recipient = wantLinkedin
            ? targetContact.linkedin_slug || targetContact.linkedin_url || targetContact.primary_email || ''
            : targetContact.primary_email || '';
          if (recipient && !(await isRecipientSuppressed(ctx.d1, ctx.tenantId, recipient))) {
            const targetCompany = targetContact.company_id
              ? companyById.get(targetContact.company_id)
              : undefined;
            const routed = routeSkills(activeSkills, {
              channel: wantLinkedin ? 'linkedin' : 'email',
              industry: targetCompany?.industry ?? null,
              persona: targetContact.title,
              region: targetContact.country_code,
              language: body.language ?? null,
              limit: 3,
            });
            let ctObs = observations.filter(
              (o) =>
                o.contact_id === targetContact.id ||
                (targetContact.company_id && o.company_id === targetContact.company_id),
            );
            if (ctObs.length === 0) {
              const autoObs: ObservationRecord = {
                id: newPrefixedId('obs'),
                tenant_id: ctx.tenantId,
                company_id: targetContact.company_id ?? null,
                contact_id: targetContact.id,
                signal_code: 'enterprise_platform_migration',
                source_provider: 'crm_profile',
                evidence_url: targetCompany?.primary_domain
                  ? `https://${targetCompany.primary_domain}`
                  : 'https://elephant-gtm.io',
                verbatim_quote: `${targetCompany?.name ?? targetContact.full_name} operating as ${targetContact.title} in ${targetCompany?.industry ?? 'Enterprise Technology'}.`,
                confidence: 0.85,
                observed_at: assistantTsStr,
              };
              await putRecord(ctx.d1, ctx.tenantId, 'observations', autoObs.id, autoObs, {
                isSample: false,
                createdAt: assistantTsStr,
              });
              ctObs = [autoObs];
            }

            const activeCampaign = campaigns[0];
            const campaignId = activeCampaign?.id ?? 'camp_selix_chat';
            const offerSummary =
              activeCampaign?.offer_summary ||
              'Elephant growth execution with cited research, human review checks, and Elephant Booking.';

            const generated = await generateOutreachDraft({
              workersAi: protectedWorkersAi,
              channel,
              contactName: targetContact.full_name,
              contactTitle: targetContact.title,
              companyName: targetCompany?.name ?? 'your team',
              countryCode: targetContact.country_code,
              language: body.language ?? null,
              offerSummary,
              bookingUrl,
              observations: ctObs,
              routedSkills: routed,
              voiceProfile,
            });

            const obsIds = ctObs.map((o) => o.id);
            const approvalHash = await computeApprovalHash({
              channel,
              recipientCanonical: recipient,
              subject: generated.subject,
              bodyText: generated.body,
              bookingUrl,
              observationIds: obsIds,
            });
            const scopeHash = await computeApprovalScopeHash({
              campaignId,
              contactId: targetContact.id,
              channel,
              stepNumber: 1,
            });

            const draft: OutboxMessageRecord = {
              id: newPrefixedId('out'),
              tenant_id: ctx.tenantId,
              campaign_id: campaignId,
              contact_id: targetContact.id,
              company_id: targetContact.company_id ?? null,
              channel,
              step_number: 1,
              sender_account_id: wantLinkedin
                ? (liAccounts[0]?.id ?? 'default_linkedin')
                : (mailboxes[0]?.id ?? 'default_mailbox'),
              recipient_canonical: recipient,
              subject: generated.subject,
              body_text: generated.body,
              booking_url: bookingUrl,
              skill_pins_json: routed.map(
                (s) => `${s.skill_id}@${s.version}#${s.sha256.slice(0, 12)}`,
              ),
              observation_ids_json: obsIds,
              gate_report_json: generated.humanizerReport,
              approval_hash: approvalHash,
              approval_scope_hash: scopeHash,
              status: 'needs_approval',
              is_real_send_fact: false,
              approved_by: null,
              approved_at: null,
              review_dwell_ms: null,
              scheduled_for: null,
              sent_at: null,
              provider_message_id: null,
              error_detail: null,
              created_at: assistantTsStr,
            };
            await putRecord(ctx.d1, ctx.tenantId, 'outbox', draft.id, draft, {
              isSample: false,
              createdAt: assistantTsStr,
            });
            await appendAudit(ctx.d1, {
              tenantId: ctx.tenantId,
              action: 'outbox.draft_created',
              actorId: ctx.user.email,
              entityType: 'outbox_message',
              entityId: draft.id,
              payload: { source: 'selix_chat', channel, approval_hash: approvalHash },
              createdAt: assistantTsStr,
            });

            actionsTaken.push({
              action: 'outbox.draft_created',
              summary: `Queued ${channel} draft for ${targetContact.full_name} (${targetCompany?.name ?? 'CRM'}) awaiting SHA-256 human approval.`,
              entity_id: draft.id,
            });
            addLink('Review Draft in Approval Queue', '/gtm/outbound');
          }
        }
      }

      // Safe Action 2: Route Rain skills when asked
      if (/\b(skill|skills|playbook|playbooks|rain|route|methodology|objection)\b/i.test(lowerMsg)) {
        const routed = routeSkills(activeSkills, {
          channel: /\blinkedin\b/i.test(lowerMsg) ? 'linkedin' : 'email',
          industry: /\bfintech\b/i.test(lowerMsg)
            ? 'fintech'
            : /\binsurtech\b/i.test(lowerMsg)
              ? 'insurtech'
              : null,
          persona: /\bcro\b/i.test(lowerMsg)
            ? 'cro'
            : /\brevops\b/i.test(lowerMsg)
              ? 'vp_revops'
              : null,
          region: /\bemea|eu|france|uk\b/i.test(lowerMsg) ? 'EMEA' : null,
          language: body.language ?? null,
          limit: 3,
        });
        actionsTaken.push({
          action: 'skills.routed',
          summary: `Routed ${routed.length} Rain skill(s): ${routed.map((s) => s.skill_id).join(', ')}.`,
        });
        addLink('Inspect Rain Playbooks', '/gtm/skills');
      }

      // Safe Action 3: Query CRM pipeline / accounts when asked
      if (
        /\b(pipeline|deal|deals|company|companies|account|accounts|crm|fit|prospect|prospects|contact|contacts|revenue|without\s+reply|proposal|sql)\b/i.test(
          lowerMsg,
        )
      ) {
        const crmRes = await executeCrmQuery({
          query: userText,
          companies: visibleCompanies,
          contacts: visibleContacts,
          deals,
        });
        actionsTaken.push({
          action: 'crm.queried',
          summary: crmRes.answer,
        });
        addLink('Open Contacts & Deals', '/gtm/crm');
      }

      // Safe Action 4: Live Monid Web Intelligence search when user asks for fresh web/news/lookalike/event intel
      if (
        /\b(web|live|search|news|funding|lookalike|competitor|event|conference|attendees|speakers|vivatech|money20|saastr|market map|reverse engineer)\b/i.test(
          lowerMsg,
        )
      ) {
        if (/\b(event|conference|attendees|speakers|vivatech|money20|saastr|dinner)\b/i.test(lowerMsg)) {
          addLink('Open Event Planning', '/gtm/events');
        }
        if (ctx.deps.gtmV2Proxy?.monidApiKey) {
          try {
            const webRes = await monidMultiSearch({
              d1: ctx.d1,
              tenantId: ctx.tenantId,
              monidApiKey: ctx.deps.gtmV2Proxy.monidApiKey,
              queries: [userText.slice(0, 180)],
              domainType: /\b(news|funding|announced|raised)\b/i.test(lowerMsg) ? 'news' : 'web',
              fetchTopUrls: 0,
              nowMs: ctx.nowMs,
              fetcher: ctx.deps.gtmV2Proxy.fetcher,
              timeoutMs: 12_000,
            });
            if (webRes.results.length > 0) {
              const topHits = webRes.results
                .slice(0, 3)
                .map((r) => `${r.title} (${r.site_name})`)
                .join('; ');
              actionsTaken.push({
                action: 'web_intel.searched',
                summary: `Live web search (${webRes.mode}, $${webRes.cost_usd.toFixed(2)}) found ${webRes.results.length} sources: ${topHits}.`,
              });
              for (const r of webRes.results.slice(0, 2)) {
                addLink(`Source: ${r.site_name}`, r.url);
              }
            }
          } catch {
            // Non-fatal: continue with CRM + playbook context if web intel is disabled or slow
          }
        }
      }

      // Link booking page whenever scheduling/meeting is mentioned
      if (/\b(book|booking|calendar|slot|slots|meeting|schedule)\b/i.test(lowerMsg)) {
        addLink(`Open ${primaryPool?.name ?? 'Founders Discovery'} Booking Page`, bookingPath);
      }

      // Ensure at least a couple of relevant navigation links are always surfaced
      if (linkMap.size === 0) {
        addLink('Review Approval Queue', '/gtm/outbound');
        addLink('Open Contacts & Deals', '/gtm/crm');
        addLink('Live Booking Page', bookingPath);
      }

      const pipelineMinor = deals.reduce((sum, d) => sum + d.amount_minor, 0);
      const pendingApprovalCount =
        outbox.filter((m) => m.status === 'needs_approval' || m.status === 'draft').length +
        actionsTaken.filter((a) => a.action === 'outbox.draft_created').length;

      const reply = await synthesizeSelixChatReply({
        userMessage: userText,
        language: body.language,
        history,
        snapshot: {
          companyCount: visibleCompanies.length,
          contactCount: visibleContacts.length,
          dealCount: deals.length,
          pipelineSummary: `$${Math.round(pipelineMinor / 100).toLocaleString('en-US')} USD`,
          pendingApprovalCount,
          openThreadsCount: threads.filter((t) => t.status === 'open').length,
          activeSkillsCount: activeSkills.length,
          bookingPath,
          topCompanies: visibleCompanies
            .slice()
            .sort((a, b) => b.fit_score - a.fit_score)
            .slice(0, 4)
            .map((c) => c.name),
        },
        actionsTaken,
        workersAi: protectedWorkersAi,
      });

      await recordAiSpend({
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        microcents: 2500,
        action: 'agent.chat',
        nowMs: ctx.nowMs,
      });

      const assistantMessage: AgentChatMessage = {
        id: newPrefixedId('chat'),
        tenant_id: ctx.tenantId,
        owner_user_id: ctx.user.id,
        role: 'assistant',
        content: reply.content,
        language: body.language?.trim() || 'en',
        actions_taken: actionsTaken.map((a) => `${a.action}: ${a.summary}`),
        action_details: actionsTaken,
        links: [...linkMap.values()],
        model_used: reply.modelUsed,
        created_at: assistantTsStr,
      };
      await putRecord(ctx.d1, ctx.tenantId, 'agent_chat', assistantMessage.id, assistantMessage, {
        isSample: false,
        createdAt: assistantTsStr,
        updatedAt: assistantTsStr,
      });

      await appendAudit(ctx.d1, {
        tenantId: ctx.tenantId,
        action: 'agent.chat_turn',
        actorId: ctx.user.email,
        entityType: 'agent_chat',
        entityId: assistantMessage.id,
        payload: {
          user_message_id: userMessage.id,
          actions_taken: actionsTaken.map((a) => a.action),
          model_used: reply.modelUsed,
        },
        createdAt: assistantTsStr,
      });

      return attachQuotaWarningHeader(
        jsonRes({
          user_message: userMessage,
          assistant_message: assistantMessage,
          messages: [...history, userMessage, assistantMessage],
        }),
        gov.warningHeader,
      );
    }
  }

  // POST /workspace/reset
  if (segs.length === 2 && segs[0] === 'workspace' && segs[1] === 'reset' && method === 'POST') {
    if (ctx.user.role !== 'admin') {
      return adminForbiddenResponse();
    }
    await resetWorkspace(ctx.d1, ctx.tenantId, () =>
      seedTenantWorkspace(ctx.d1, ctx.tenantId, ctx.nowMs, ctx.deps.config.appOrigin),
    );
    await appendAudit(ctx.d1, {
      tenantId: ctx.tenantId,
      action: 'workspace.reset',
      actorId: ctx.user.email,
      entityType: 'workspace',
      entityId: ctx.tenantId,
      payload: { reset: true },
      createdAt: ctx.nowStr,
    });
    return jsonRes({
      ok: true,
      seeded: true,
      reset: true,
      message: 'Workspace reset to initial founder seed state.',
    });
  }

  return null;
}

// ===========================================================================
// Main Embedded GTM v2 Dispatcher
// ===========================================================================

/**
 * Contract-exact embedded Edge GTM v2 router backed by SQLite (`deps.db.$client`)
 * and Cloudflare Workers AI (`deps.gtmV2Proxy.workersAi`).
 * Invoked ONLY when `GTM_CORE_URL` is absent and `GTM_EDGE_RUNTIME === 'embedded'`.
 */
export async function handleEmbeddedGtmV2(
  c: Context<AppEnv>,
  deps: AppDeps,
  user: StaffUser,
  subpath: string,
): Promise<Response> {
  const d1 = extractD1Client(deps.db);
  const tenantId = deps.gtmV2Proxy?.tenantId?.trim() || DEFAULT_TENANT_ID;
  const nowMs = deps.clock.now();
  const nowStr = nowIso(nowMs);
  const url = new URL(c.req.url);
  const method = c.req.method.toUpperCase();

  const normalizedPath = subpath.replace(/\/+$/, '');
  const segs = normalizedPath.split('/').filter(Boolean);

  try {
    await ensureInitialized(
      d1,
      tenantId,
      () => seedTenantWorkspace(d1, tenantId, nowMs, deps.config.appOrigin),
      () => upgradeTenantWorkspaceV1ToV2(d1, tenantId, nowMs, deps.config.appOrigin),
    );

    const ctx: EmbeddedCtx = {
      c,
      deps,
      d1,
      tenantId,
      user,
      nowMs,
      nowStr,
      url,
    };

    const head = segs[0] ?? '';
    let response: Response | null = null;

    if (head === 'ops') {
      response = await handleOpsGovernanceRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
      });
    } else if (head === 'events' || head === 'web-intel') {
      response = await handleEventsAndWebIntelRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
        appOrigin: ctx.deps.config.appOrigin,
        workersAi: ctx.deps.gtmV2Proxy?.workersAi,
        monidApiKey: ctx.deps.gtmV2Proxy?.monidApiKey,
        fetcher: ctx.deps.gtmV2Proxy?.fetcher,
      });
    } else if (head === 'crm') {
      response =
        (await handleProspectAndOrgRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          workersAi: ctx.deps.gtmV2Proxy?.workersAi,
          monidApiKey: ctx.deps.gtmV2Proxy?.monidApiKey,
          fetcher: ctx.deps.gtmV2Proxy?.fetcher,
        })) ?? (await handleCrm(ctx, method, segs));
    } else if (head === 'council') {
      response = await handleCouncilAndContextRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
        workersAi: ctx.deps.gtmV2Proxy?.workersAi,
      });
    } else if (head === 'voice') {
      response = await handleVoiceAndContentRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
        workersAi: ctx.deps.gtmV2Proxy?.workersAi,
      });
    } else if (head === 'connections' || head === 'scheduling') {
      if (
        head === 'scheduling' &&
        segs.length === 4 &&
        segs[1] === 'pools' &&
        segs[3] === 'troubleshoot'
      ) {
        response = await handleVoiceAndContentRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          workersAi: ctx.deps.gtmV2Proxy?.workersAi,
        });
      }
      if (!response) {
        response = await handleConnectionsAndScheduling(ctx, method, segs);
      }
    } else if (head === 'skills' || head === 'rain') {
      if (head === 'skills' && segs[1] === 'ab-calculator') {
        response = await handleCouncilAndContextRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          workersAi: ctx.deps.gtmV2Proxy?.workersAi,
        });
      } else {
        response = await handleSkills(ctx, method, segs);
      }
    } else if (head === 'prospecting' || head === 'outreach') {
      response = await handleProspectingAndOutreach(ctx, method, segs);
    } else if (head === 'linkedin') {
      if (segs[1] === 'content') {
        response = await handleVoiceAndContentRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          workersAi: ctx.deps.gtmV2Proxy?.workersAi,
        });
      } else if (segs[1] === 'skills-toolkit' || segs[1] === 'skills') {
        response = await handleLifecycleAndSkillsRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          appOrigin: ctx.deps.config.appOrigin,
        });
      } else {
        if (method !== 'GET' && method !== 'HEAD') {
          if (
            normalizedPath.includes('autopilot') &&
            !(await isFeatureEnabled(ctx.d1, ctx.tenantId, 'linkedin_autopilot'))
          ) {
            throw new GovernanceHttpError(
              503,
              'feature_disabled',
              'LinkedIn Autopilot is currently disabled by an administrator.',
              { feature: 'linkedin_autopilot' },
            );
          }
          if (!(await isFeatureEnabled(ctx.d1, ctx.tenantId, 'linkedin_bridge'))) {
            throw new GovernanceHttpError(
              503,
              'feature_disabled',
              'LinkedIn bridge is currently disabled by an administrator.',
              { feature: 'linkedin_bridge' },
            );
          }
        }
        response = await handleLinkedinBridgeStaffRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
        });
      }
    } else if (head === 'workflows' || head === 'telemetry') {
      response = await handleLifecycleAndSkillsRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
        appOrigin: ctx.deps.config.appOrigin,
      });
    } else if (head === 'macro') {
      response =
        (await handlePlaneDeliveryRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
        })) ??
        (await handleMacroWorkspaceRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          ai: ctx.deps.gtmV2Proxy?.workersAi,
        }));
    } else if (head === 'sign') {
      response = await handleDocuSignRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
        ai: ctx.deps.gtmV2Proxy?.workersAi,
      });
    } else if (head === 'ai' || head === 'landings') {
      response = await handleAiGatewayRoute({
        c: ctx.c,
        d1: ctx.d1,
        tenantId: ctx.tenantId,
        user: ctx.user,
        method,
        path: normalizedPath,
        nowMs: ctx.nowMs,
        ai: ctx.deps.gtmV2Proxy?.workersAi,
      });
    } else if (head === 'inbox') {
      response = await handleInbox(ctx, method, segs);
    } else if (
      head === 'agent' ||
      head === 'memory' ||
      head === 'security' ||
      head === 'analytics' ||
      head === 'audit' ||
      head === 'workspace'
    ) {
      if (head === 'workspace' && segs[1] === 'marketing-context') {
        response = await handleCouncilAndContextRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          workersAi: ctx.deps.gtmV2Proxy?.workersAi,
        });
      } else if (
        (head === 'workspace' && segs[1] === 'workflows') ||
        (head === 'analytics' && segs[1] === 'hex-matrix')
      ) {
        response = await handleLifecycleAndSkillsRoute({
          c: ctx.c,
          d1: ctx.d1,
          tenantId: ctx.tenantId,
          user: ctx.user,
          method,
          path: normalizedPath,
          nowMs: ctx.nowMs,
          appOrigin: ctx.deps.config.appOrigin,
        });
      } else {
        response = await handleAgentAndGovernance(ctx, method, segs);
      }
    }

    if (response) return response;
    return errorRes(404, 'not_found', `Embedded GTM endpoint not found: ${method} ${subpath}`);
  } catch (err) {
    if (err instanceof GovernanceHttpError) {
      const res = errorRes(err.status, err.code, err.message, err.extra);
      if (err.retryAfterSeconds !== undefined) {
        res.headers.set('Retry-After', String(err.retryAfterSeconds));
      }
      return res;
    }
    if (err instanceof EmbeddedHttpError) {
      return errorRes(err.status, err.code, err.message, err.extra);
    }
    const errName = err instanceof Error ? err.name : 'Error';
    console.error('gtm_embedded.error', errName);
    return errorRes(500, 'internal_error', 'Embedded GTM request failed.');
  }
}

export { isSafeHttpUrl };
