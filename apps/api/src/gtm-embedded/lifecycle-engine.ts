import type {
  CachedSkillRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  InboxThreadRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { AppEnv, StaffUser } from '../types.js';
import {
  computeApprovalHash,
  computeApprovalScopeHash,
  evaluateHumanizer,
} from './ai-engine.js';
import type { StudioLandingRecord } from './ai-gateway.js';
import type { SignEnvelopeRecord } from './docusign.js';
import type { EventProspectRecord } from './event-planning.js';
import type {
  MacroChannel,
  MacroChannelMessage,
  MacroTask,
} from './macro-workspace.js';
import {
  ensurePlaneStarterData,
  listCyclesWithMetrics,
  listIntakeWithAutoUnsnooze,
  toUtcDateStr,
  type WorkspaceIntakeItem,
  type WorkspaceModule,
} from './plane-delivery.js';
import {
  EXTRA_RAIN_PLAYBOOKS,
  LINKEDIN_HOOK_FORMULAS_20,
  LINKEDIN_VOICE_RULES,
  type LinkedinHookFormulaSpec,
  type LinkedinHookGoal,
  type RainSkillSeedSpec,
} from './rain-playbooks-catalog.js';
import {
  appendAudit,
  DEFAULT_ELEPHANT_ORIGIN,
  deleteRecord,
  getMeta,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  putRecordsIfMissingBatch,
  setMeta,
  type BatchRecordInput,
} from './store.js';

// ============================================================================
// 1. NocoBase Revenue Workflows & SLA Engine Types
// ============================================================================

export type WorkflowTriggerType =
  | 'deal_stale'
  | 'proof_room_hot'
  | 'reply_interested'
  | 'event_speaker_found'
  | 'esign_unsigned'
  | 'intake_submitted';

export type WorkflowActionType =
  | 'create_task'
  | 'queue_outreach_draft'
  | 'post_channel_alert';

export interface WorkflowRule {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  trigger: WorkflowTriggerType;
  action: WorkflowActionType;
  enabled: boolean;
  threshold_hours: number;
  threshold_score: number;
  target_channel_id: string | null;
  assignee_email: string;
  template_title: string;
  template_body: string;
  mermaid_flow: string;
  run_count: number;
  last_run_at: string | null;
  last_matched_count: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowMatchedEntity {
  entity_type: string;
  entity_id: string;
  label: string;
  reason: string;
  href: string;
  recipient?: string | undefined;
  company_id?: string | null | undefined;
  contact_id?: string | null | undefined;
}

export interface WorkflowExecutedAction {
  action: WorkflowActionType;
  entity_id: string;
  created_record_id: string | null;
  summary: string;
  skipped_duplicate: boolean;
}

export interface WorkflowRunLog {
  id: string;
  tenant_id: string;
  rule_id: string;
  rule_name: string;
  trigger: WorkflowTriggerType;
  action: WorkflowActionType;
  dry_run: boolean;
  actor: string;
  status: 'completed' | 'no_matches';
  matched_count: number;
  executed_count: number;
  skipped_duplicate_count: number;
  matched_entities: WorkflowMatchedEntity[];
  actions: WorkflowExecutedAction[];
  mermaid_flow: string;
  duration_ms: number;
  created_at: string;
}

// ============================================================================
// 2. LinkedIn 12-Skill Runner Types
// ============================================================================

export interface LinkedinSkillToolkitItem {
  id: string;
  skill_id: string;
  slug: string;
  title: string;
  description: string;
  category: 'linkedin_skills';
  author_name: string;
  version: string;
  channels: string[];
  personas: string[];
  default_goal: LinkedinHookGoal;
  recommended_formulas: string[];
  input_hint: string;
  output_shape: string;
  markdown_body: string;
}

export interface LinkedinHumanizerAudit {
  score: number;
  passed: boolean;
  tells_removed: string[];
  remaining_tells: string[];
  char_count: number;
  word_count: number;
  hook_chars: number;
  within_hook_fold: boolean;
  sweet_spot: boolean;
}

export interface RunLinkedinSkillInput {
  skill_id: string;
  topic?: string | undefined;
  source_text?: string | undefined;
  hook_formula_id?: string | undefined;
  goal?: LinkedinHookGoal | undefined;
  audience?: string | undefined;
  author_name?: string | undefined;
  target_url?: string | undefined;
  icp_criteria?: string | undefined;
  team_size?: number | undefined;
  queue_for_approval?: boolean | undefined;
  recipient?: string | undefined;
}

export interface RunLinkedinSkillResult {
  skill_id: string;
  skill_name: string;
  formula_used: LinkedinHookFormulaSpec;
  goal: LinkedinHookGoal;
  output_text: string;
  first_comment_link: string | null;
  extracted_links: string[];
  structured_output: Record<string, unknown>;
  humanizer_audit: LinkedinHumanizerAudit;
  posting_window: string;
  queued_for_approval: boolean;
  queued_outbox_id: string | null;
  outbox_message: OutboxMessageRecord | null;
}

// ============================================================================
// 3. Basalt Hex Telemetry Feed Types
// ============================================================================

export type HexTelemetryMode = 'signals' | 'experts' | 'coverage';
export type HexTelemetryTier = 't0' | 't1' | 't2';

export interface BasaltHexCell {
  index: number;
  id: string;
  tier: HexTelemetryTier;
  tier_index?: 0 | 1 | 2 | undefined;
  recency: number;
  hot: boolean;
  label: string;
  category: string;
  detail: string;
  metric: string;
  href: string;
  route?: string | undefined;
  is_live: boolean;
}

export interface BasaltHexMatrixResponse {
  mode: HexTelemetryMode;
  generated_at: string;
  total_cells: number;
  live_cells: number;
  hot_count: number;
  tier_counts: {
    t0: number;
    t1: number;
    t2: number;
  };
  summary: {
    deals_count: number;
    contacts_count: number;
    skills_count: number;
    linkedin_skills_count: number;
    pending_approvals_count: number;
    pending_intake_count: number;
    active_workflows_count: number;
    active_cycles_count: number;
  };
  sparkline: number[];
  cells: BasaltHexCell[];
}

// ============================================================================
// Shared Utilities (Deterministic FNV-1a, JSON Responses, Copy Sanitization)
// ============================================================================

const FOUNDER_DIRECTORY: Record<string, string> = {
  'tony.walteur@gmail.com': 'Tony Walteur',
  'vincent.maquis@gmail.com': 'Vincent Maquis',
  'yanezsondagur@gmail.com': 'Yanez Sondagur',
};

const VALID_TRIGGERS: ReadonlySet<string> = new Set([
  'deal_stale',
  'proof_room_hot',
  'reply_interested',
  'event_speaker_found',
  'esign_unsigned',
  'intake_submitted',
]);

const VALID_ACTIONS: ReadonlySet<string> = new Set([
  'create_task',
  'queue_outreach_draft',
  'post_channel_alert',
]);

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorRes(status: number, code: string, message: string): Response {
  return jsonRes(
    {
      code,
      error: message,
      request_id: crypto.randomUUID(),
    },
    status,
  );
}

async function readJsonBody<T>(c: Context<AppEnv>): Promise<T | null> {
  const raw = await c.req.text();
  if (!raw.trim()) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Deterministic 32-bit FNV-1a hash (zero Math.random()). */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function stripEmAndEnDashes(text: string): string {
  return text.replace(/\u2014/g, ', ').replace(/\u2013/g, '-');
}

function buildWorkflowMermaid(
  trigger: WorkflowTriggerType,
  action: WorkflowActionType,
  thresholdLabel: string,
): string {
  const triggerLabels: Record<WorkflowTriggerType, string> = {
    deal_stale: 'Deal Stale SLA',
    proof_room_hot: 'Proof Room Hot View',
    reply_interested: 'Interested Reply',
    event_speaker_found: 'Event VIP Speaker',
    esign_unsigned: 'E-Sign Unsigned SLA',
    intake_submitted: 'Inbound Intake Item',
  };
  const actionLabels: Record<WorkflowActionType, string> = {
    create_task: 'Create Workspace Task',
    queue_outreach_draft: 'Queue Approval Outbox Draft',
    post_channel_alert: 'Post #deals Channel Alert',
  };
  return [
    'flowchart LR',
    `  T["Trigger: ${triggerLabels[trigger]}"] --> G{"Gate: ${thresholdLabel}"}`,
    `  G -->|Matched| A["Action: ${actionLabels[action]}"]`,
    '  A --> L["Audit & Workflow Run Log"]',
  ].join('\n');
}

// ============================================================================
// PART A: NocoBase Revenue Workflows & SLA Engine
// ============================================================================

const WORKFLOW_SEED_META_KEY = '_workflow_rules_seeded_v1';

export async function ensureWorkflowRulesSeeded(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  const seeded = await getMeta(d1, tenantId, WORKFLOW_SEED_META_KEY);
  if (seeded === '1') return;

  const nowStr = nowIso(nowMs);
  const starterRules: WorkflowRule[] = [
    {
      id: 'wf_stale_proposal_sla',
      tenant_id: tenantId,
      name: 'Stale Proposal SLA Guard (72h)',
      description:
        'Flags any active proposal or SQL deal untouched for 72+ hours and creates an executive follow-up task for founder review.',
      trigger: 'deal_stale',
      action: 'create_task',
      enabled: true,
      threshold_hours: 72,
      threshold_score: 0,
      target_channel_id: null,
      assignee_email: 'tony.walteur@gmail.com',
      template_title: 'SLA Rescue: Review stalled proposal for {{label}}',
      template_body:
        'Deal {{label}} exceeded the 72h stage SLA ({{reason}}). Inspect mutual action plan, check proof-room views, and unblock next executive step.',
      mermaid_flow: buildWorkflowMermaid('deal_stale', 'create_task', 'Age >= 72h'),
      run_count: 3,
      last_run_at: nowIso(nowMs - 4 * 3_600_000),
      last_matched_count: 1,
      created_by: 'tony.walteur@gmail.com',
      created_at: nowIso(nowMs - 48 * 3_600_000),
      updated_at: nowStr,
    },
    {
      id: 'wf_hot_proof_room',
      tenant_id: tenantId,
      name: 'Hot Buyer Proof Room Acceleration',
      description:
        'Detects published sovereign proof rooms crossing high-intent views or lead capture and stages a tailored follow-up draft in the Approval Outbox.',
      trigger: 'proof_room_hot',
      action: 'queue_outreach_draft',
      enabled: true,
      threshold_hours: 0,
      threshold_score: 10,
      target_channel_id: null,
      assignee_email: 'vincent.maquis@gmail.com',
      template_title: 'Quick note after your proof room review',
      template_body:
        'Noticed your team spent time inside the {{label}} proof room ({{reason}}). Happy to walk your security lead through our tenant isolation dossier in 15 minutes this week.',
      mermaid_flow: buildWorkflowMermaid(
        'proof_room_hot',
        'queue_outreach_draft',
        'Views >= 10 or Leads >= 1',
      ),
      run_count: 5,
      last_run_at: nowIso(nowMs - 2 * 3_600_000),
      last_matched_count: 2,
      created_by: 'vincent.maquis@gmail.com',
      created_at: nowIso(nowMs - 40 * 3_600_000),
      updated_at: nowStr,
    },
    {
      id: 'wf_interested_reply_stl',
      tenant_id: tenantId,
      name: 'Interested Reply Speed-to-Lead',
      description:
        'Converts warm or interested Unified Inbox replies into an urgent speed-to-lead task with an Elephant Booking handoff checklist.',
      trigger: 'reply_interested',
      action: 'create_task',
      enabled: true,
      threshold_hours: 2,
      threshold_score: 0,
      target_channel_id: null,
      assignee_email: 'tony.walteur@gmail.com',
      template_title: 'Speed-to-Lead: Respond and book discovery for {{label}}',
      template_body:
        'Warm buyer reply detected on {{label}} ({{reason}}). Respond within 2 hours with a Founders Discovery booking link and cited proof room.',
      mermaid_flow: buildWorkflowMermaid('reply_interested', 'create_task', 'Intent = Interested'),
      run_count: 4,
      last_run_at: nowIso(nowMs - 3 * 3_600_000),
      last_matched_count: 1,
      created_by: 'tony.walteur@gmail.com',
      created_at: nowIso(nowMs - 36 * 3_600_000),
      updated_at: nowStr,
    },
    {
      id: 'wf_event_vip_speaker',
      tenant_id: tenantId,
      name: 'Event VIP Speaker Auto-Action',
      description:
        'Identifies confirmed event speakers and side-event hosts scoring >= 75 ICP fit and stages a T-21 dinner/coffee outreach draft for human approval.',
      trigger: 'event_speaker_found',
      action: 'queue_outreach_draft',
      enabled: true,
      threshold_hours: 0,
      threshold_score: 75,
      target_channel_id: null,
      assignee_email: 'tony.walteur@gmail.com',
      template_title: 'Paris founder dinner invite around your talk',
      template_body:
        'Saw your confirmed session for {{label}} ({{reason}}). We are hosting a small 12-person EMEA FinTech revenue dinner two blocks from the venue and would love to reserve a seat for you.',
      mermaid_flow: buildWorkflowMermaid(
        'event_speaker_found',
        'queue_outreach_draft',
        'Speaker & Fit >= 75',
      ),
      run_count: 2,
      last_run_at: nowIso(nowMs - 5 * 3_600_000),
      last_matched_count: 2,
      created_by: 'tony.walteur@gmail.com',
      created_at: nowIso(nowMs - 30 * 3_600_000),
      updated_at: nowStr,
    },
    {
      id: 'wf_esign_unsigned_48h',
      tenant_id: tenantId,
      name: 'Unsigned E-Sign Agreement Follow-Up (48h)',
      description:
        'Monitors sent or viewed Elephant Sign envelopes awaiting signature beyond 48 hours and assigns a legal/founder closing follow-up task.',
      trigger: 'esign_unsigned',
      action: 'create_task',
      enabled: true,
      threshold_hours: 48,
      threshold_score: 0,
      target_channel_id: null,
      assignee_email: 'yanezsondagur@gmail.com',
      template_title: 'E-Sign Follow-Up: Unblock signature on {{label}}',
      template_body:
        'Agreement {{label}} has remained unsigned past the 48h SLA ({{reason}}). Check signer view telemetry and clarify any remaining DPA clause.',
      mermaid_flow: buildWorkflowMermaid('esign_unsigned', 'create_task', 'Sent >= 48h Unsigned'),
      run_count: 2,
      last_run_at: nowIso(nowMs - 6 * 3_600_000),
      last_matched_count: 1,
      created_by: 'yanezsondagur@gmail.com',
      created_at: nowIso(nowMs - 24 * 3_600_000),
      updated_at: nowStr,
    },
    {
      id: 'wf_intake_fast_track',
      tenant_id: tenantId,
      name: 'Inbound Intake Fast-Track Alert',
      description:
        'Broadcasts pending high-priority triage intake requests directly into #deals so founders can accept or assign them immediately.',
      trigger: 'intake_submitted',
      action: 'post_channel_alert',
      enabled: true,
      threshold_hours: 0,
      threshold_score: 0,
      target_channel_id: 'chan_deals',
      assignee_email: 'tony.walteur@gmail.com',
      template_title: 'Inbound Intake Alert: {{label}}',
      template_body:
        'New triage request ready in Plane Intake: {{label}} ({{reason}}). Review in Tasks > Intake to Accept into current sprint.',
      mermaid_flow: buildWorkflowMermaid(
        'intake_submitted',
        'post_channel_alert',
        'Status = Pending',
      ),
      run_count: 3,
      last_run_at: nowIso(nowMs - 1 * 3_600_000),
      last_matched_count: 4,
      created_by: 'tony.walteur@gmail.com',
      created_at: nowIso(nowMs - 20 * 3_600_000),
      updated_at: nowStr,
    },
  ];

  const batch: BatchRecordInput[] = starterRules.map((rule) => ({
    collection: 'workflow_rules' as const,
    id: rule.id,
    data: rule,
    isSample: true,
    createdAt: rule.created_at,
    updatedAt: rule.updated_at,
  }));

  await putRecordsIfMissingBatch(d1, tenantId, batch);
  await setMeta(d1, tenantId, WORKFLOW_SEED_META_KEY, '1');
}

function renderTemplate(tpl: string, vars: Record<string, string>): string {
  let out = tpl;
  for (const [key, val] of Object.entries(vars)) {
    out = out.replaceAll(`{{${key}}}`, val);
  }
  return stripEmAndEnDashes(out);
}

async function evaluateWorkflowTrigger(
  d1: D1Database,
  tenantId: string,
  rule: WorkflowRule,
  nowMs: number,
): Promise<WorkflowMatchedEntity[]> {
  const matches: WorkflowMatchedEntity[] = [];

  switch (rule.trigger) {
    case 'deal_stale': {
      const deals = await listRecords<DealRecord>(d1, tenantId, 'deals');
      const thresholdMs = Math.max(0, rule.threshold_hours) * 3_600_000;
      for (const deal of deals) {
        if (deal.stage === 'won' || deal.stage === 'lost') continue;
        const updatedMs = Date.parse(deal.updated_at);
        const ageMs = Number.isFinite(updatedMs) ? Math.max(0, nowMs - updatedMs) : thresholdMs;
        if (ageMs >= thresholdMs) {
          const ageHrs = Math.round(ageMs / 3_600_000);
          matches.push({
            entity_type: 'deal',
            entity_id: deal.id,
            label: deal.title,
            reason: `Stage ${deal.stage} idle for ${ageHrs}h (threshold ${rule.threshold_hours}h)`,
            href: `/gtm/crm?deal=${encodeURIComponent(deal.id)}`,
            company_id: deal.company_id ?? null,
            contact_id: deal.primary_contact_id ?? null,
          });
        }
      }
      break;
    }

    case 'proof_room_hot': {
      const landings = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
      const contacts = await listRecords<ContactRecord>(d1, tenantId, 'contacts');
      const minViews = Math.max(1, rule.threshold_score || 10);
      for (const landing of landings) {
        if (landing.status !== 'published') continue;
        if (landing.views_count >= minViews || landing.leads_count >= 1) {
          const matchedContact = contacts.find(
            (ct) =>
              landing.target_company &&
              ct.primary_email &&
              ct.primary_email.toLowerCase().includes(
                landing.target_company.toLowerCase().replace(/[^a-z0-9]/g, ''),
              ),
          );
          matches.push({
            entity_type: 'studio_landing',
            entity_id: landing.id,
            label: `${landing.target_company || landing.title}`,
            reason: `${landing.views_count} views, ${landing.leads_count} captured leads`,
            href: `/landings?id=${encodeURIComponent(landing.id)}`,
            recipient:
              matchedContact?.primary_email ||
              `team@${(landing.target_company || 'prospect').toLowerCase().replace(/[^a-z0-9]+/g, '')}.example`,
            contact_id: matchedContact?.id ?? null,
            company_id: matchedContact?.company_id ?? null,
          });
        }
      }
      break;
    }

    case 'reply_interested': {
      const threads = await listRecords<InboxThreadRecord>(d1, tenantId, 'inbox_threads');
      const warmIntents = new Set(['interested', 'meeting_request', 'positive', 'question']);
      for (const thread of threads) {
        if (thread.status === 'closed' || thread.status === 'archived') continue;
        const intent = (thread.latest_intent || '').toLowerCase();
        if (warmIntents.has(intent)) {
          matches.push({
            entity_type: 'inbox_thread',
            entity_id: thread.id,
            label: thread.subject || `Inbox Thread ${thread.id}`,
            reason: `Latest intent: ${thread.latest_intent} via ${thread.channel}`,
            href: `/gtm/inbox?thread=${encodeURIComponent(thread.id)}`,
            contact_id: thread.contact_id ?? null,
            company_id: thread.company_id ?? null,
          });
        }
      }
      break;
    }

    case 'event_speaker_found': {
      const prospects = await listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects');
      const minFit = Math.max(0, rule.threshold_score || 75);
      for (const p of prospects) {
        if (p.status === 'archived') continue;
        const isVipSpeaker =
          p.signal_tier === 'confirmed_speaker' || p.signal_tier === 'side_event_host';
        if (isVipSpeaker && p.icp_fit_score >= minFit) {
          const slug = p.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
          const domain =
            p.company_domain || `${p.company.toLowerCase().replace(/[^a-z0-9]+/g, '')}.example`;
          matches.push({
            entity_type: 'event_prospect',
            entity_id: p.id,
            label: `${p.full_name} (${p.company})`,
            reason: `${p.signal_tier}, ICP fit ${p.icp_fit_score}/100`,
            href: `/events?event=${encodeURIComponent(p.event_id)}`,
            recipient: p.email || `${slug}@${domain}`,
            contact_id: p.crm_contact_id ?? null,
            company_id: p.crm_company_id ?? null,
          });
        }
      }
      break;
    }

    case 'esign_unsigned': {
      const envelopes = await listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes');
      const thresholdMs = Math.max(0, rule.threshold_hours) * 3_600_000;
      for (const env of envelopes) {
        if (env.status !== 'sent' && env.status !== 'viewed') continue;
        const refTs = Date.parse(env.sent_at ?? env.updated_at);
        const ageMs = Number.isFinite(refTs) ? Math.max(0, nowMs - refTs) : thresholdMs;
        if (ageMs >= thresholdMs) {
          const ageHrs = Math.round(ageMs / 3_600_000);
          matches.push({
            entity_type: 'sign_envelope',
            entity_id: env.id,
            label: env.title,
            reason: `Status ${env.status} awaiting signature for ${ageHrs}h`,
            href: `/sign?envelope=${encodeURIComponent(env.id)}`,
          });
        }
      }
      break;
    }

    case 'intake_submitted': {
      await ensurePlaneStarterData(d1, tenantId, nowMs);
      const intakeItems = await listRecords<WorkspaceIntakeItem>(d1, tenantId, 'workspace_intake');
      for (const item of intakeItems) {
        if (item.status !== 'pending') continue;
        matches.push({
          entity_type: 'workspace_intake',
          entity_id: item.id,
          label: item.title,
          reason: `${item.priority} priority ${item.source} request from ${item.source_name}`,
          href: `/tasks?tab=intake&intake=${encodeURIComponent(item.id)}`,
        });
      }
      break;
    }
  }

  return matches.slice(0, 12);
}

export async function executeWorkflowRule(
  d1: D1Database,
  tenantId: string,
  ruleId: string,
  opts: {
    dryRun: boolean;
    actor: string;
    nowMs: number;
    appOrigin?: string | undefined;
  },
): Promise<
  | { ok: true; rule: WorkflowRule; run: WorkflowRunLog }
  | { ok: false; status: number; code: string; error: string }
> {
  const startWall = Date.now();
  await ensureWorkflowRulesSeeded(d1, tenantId, opts.nowMs);
  const rule = await getRecord<WorkflowRule>(d1, tenantId, 'workflow_rules', ruleId);
  if (!rule) {
    return { ok: false, status: 404, code: 'not_found', error: 'Workflow rule not found.' };
  }

  const nowStr = nowIso(opts.nowMs);
  const matched = await evaluateWorkflowTrigger(d1, tenantId, rule, opts.nowMs);
  const actions: WorkflowExecutedAction[] = [];
  let executedCount = 0;
  let skippedDupCount = 0;

  const origin = (opts.appOrigin?.trim() || DEFAULT_ELEPHANT_ORIGIN).replace(/\/+$/, '');
  const bookingUrl = `${origin}/book/founders-discovery`;

  // Preload target collections once when live executing for strict idempotency checks
  const [existingTasks, existingOutbox, existingChannels, existingMessages] = opts.dryRun
    ? [[], [], [], []]
    : await Promise.all([
        listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
        listRecords<OutboxMessageRecord>(d1, tenantId, 'outbox'),
        listRecords<MacroChannel>(d1, tenantId, 'channels'),
        listRecords<MacroChannelMessage>(d1, tenantId, 'channel_messages'),
      ]);

  const targetChannel =
    existingChannels.find(
      (ch) =>
        (rule.target_channel_id && ch.id === rule.target_channel_id) ||
        ch.slug === 'deals' ||
        ch.id === 'chan_deals',
    ) ?? existingChannels[0];

  for (const entity of matched) {
    const idempMarker = `wf-src:${rule.id}:${entity.entity_id}`;
    const renderedTitle = renderTemplate(rule.template_title, {
      label: entity.label,
      reason: entity.reason,
    });
    const renderedBody = renderTemplate(rule.template_body, {
      label: entity.label,
      reason: entity.reason,
    });

    if (opts.dryRun) {
      actions.push({
        action: rule.action,
        entity_id: entity.entity_id,
        created_record_id: null,
        summary: `[DRY RUN] Would execute ${rule.action}: ${renderedTitle}`,
        skipped_duplicate: false,
      });
      continue;
    }

    if (rule.action === 'create_task') {
      const dup = existingTasks.find((t) => Array.isArray(t.tags) && t.tags.includes(idempMarker));
      if (dup) {
        skippedDupCount += 1;
        actions.push({
          action: 'create_task',
          entity_id: entity.entity_id,
          created_record_id: dup.id,
          summary: `Task already exists (${dup.id}); skipped duplicate.`,
          skipped_duplicate: true,
        });
        continue;
      }

      const assigneeEmail = rule.assignee_email || opts.actor;
      const assigneeName =
        FOUNDER_DIRECTORY[assigneeEmail.toLowerCase()] || assigneeEmail.split('@')[0] || 'Founder';

      const task: MacroTask = {
        id: newPrefixedId('task'),
        tenant_id: tenantId,
        title: renderedTitle.slice(0, 140),
        description: renderedBody,
        status: 'todo',
        state_group: 'unstarted',
        priority: rule.trigger === 'reply_interested' || rule.trigger === 'deal_stale' ? 'urgent' : 'high',
        assignee_name: assigneeName,
        assignee_email: assigneeEmail,
        due_date: toUtcDateStr(opts.nowMs + 86_400_000),
        scheduled_slot: null,
        source_ref: {
          kind: 'workflow',
          id: rule.id,
          label: rule.name,
          href: entity.href,
        },
        tags: ['workflow', rule.trigger, idempMarker],
        mentions: [],
        cycle_id: null,
        module_id: null,
        parent_id: null,
        estimate_points: 2,
        completed_at: null,
        created_by: opts.actor,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_tasks', task.id, task, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      existingTasks.push(task);
      executedCount += 1;
      actions.push({
        action: 'create_task',
        entity_id: entity.entity_id,
        created_record_id: task.id,
        summary: `Created task "${task.title}" assigned to ${assigneeName}.`,
        skipped_duplicate: false,
      });
    } else if (rule.action === 'queue_outreach_draft') {
      const dup = existingOutbox.find(
        (m) =>
          Array.isArray(m.skill_pins_json) &&
          (m.skill_pins_json as unknown[]).some((p) => p === idempMarker),
      );
      if (dup) {
        skippedDupCount += 1;
        actions.push({
          action: 'queue_outreach_draft',
          entity_id: entity.entity_id,
          created_record_id: dup.id,
          summary: `Approval draft already queued (${dup.id}); skipped duplicate.`,
          skipped_duplicate: true,
        });
        continue;
      }

      const recipient = (entity.recipient || `buyer+${entity.entity_id}@prospect.example`).toLowerCase();
      const channel = rule.trigger === 'event_speaker_found' ? 'linkedin_dm' : 'email';
      const subject = renderedTitle.slice(0, 120);
      const bodyText = `${renderedBody}\n\nBooking link: ${bookingUrl}`;
      const campaignId = `cmp_${rule.id}`;
      const contactId = entity.contact_id || newPrefixedId('ct');

      const approvalHash = await computeApprovalHash({
        channel,
        recipientCanonical: recipient,
        subject,
        bodyText,
        bookingUrl,
        observationIds: [],
      });
      const scopeHash = await computeApprovalScopeHash({
        campaignId,
        contactId,
        channel,
        stepNumber: 1,
      });
      const gateReport = evaluateHumanizer({
        channel,
        subject,
        body: bodyText,
        bookingUrl,
        observationIds: [],
        requireBookingUrl: false,
        requireObservation: false,
      });

      const draft: OutboxMessageRecord = {
        id: newPrefixedId('out'),
        tenant_id: tenantId,
        campaign_id: campaignId,
        contact_id: contactId,
        company_id: entity.company_id ?? null,
        channel,
        step_number: 1,
        sender_account_id: 'default_sender',
        recipient_canonical: recipient,
        subject,
        body_text: bodyText,
        booking_url: bookingUrl,
        skill_pins_json: [idempMarker],
        observation_ids_json: [],
        gate_report_json: gateReport,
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
        created_at: nowStr,
      };

      await putRecord(d1, tenantId, 'outbox', draft.id, draft, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      existingOutbox.push(draft);
      executedCount += 1;
      actions.push({
        action: 'queue_outreach_draft',
        entity_id: entity.entity_id,
        created_record_id: draft.id,
        summary: `Queued approval-gated ${channel} draft (${draft.id}) for ${recipient}.`,
        skipped_duplicate: false,
      });
    } else if (rule.action === 'post_channel_alert') {
      const alertTag = `[${idempMarker}]`;
      const dup = existingMessages.find((m) => m.body.includes(alertTag));
      if (dup) {
        skippedDupCount += 1;
        actions.push({
          action: 'post_channel_alert',
          entity_id: entity.entity_id,
          created_record_id: dup.id,
          summary: `Channel alert already posted (${dup.id}); skipped duplicate.`,
          skipped_duplicate: true,
        });
        continue;
      }

      const channelId = targetChannel?.id ?? 'chan_deals';
      const msg: MacroChannelMessage = {
        id: newPrefixedId('msg'),
        tenant_id: tenantId,
        channel_id: channelId,
        parent_id: null,
        author_id: 'workflow-engine@elephant.rain',
        author_name: 'Elephant Workflow Engine',
        author_email: 'workflow-engine@elephant.rain',
        author_role: 'system',
        body: `${renderedTitle}\n${renderedBody}\n${alertTag}`,
        mentions: [],
        reactions: [],
        attachments: [{ kind: 'link', label: entity.label, href: entity.href }],
        converted_task_id: null,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'channel_messages', msg.id, msg, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      existingMessages.push(msg);
      executedCount += 1;
      actions.push({
        action: 'post_channel_alert',
        entity_id: entity.entity_id,
        created_record_id: msg.id,
        summary: `Posted alert to ${targetChannel?.name ?? '#deals'} (${msg.id}).`,
        skipped_duplicate: false,
      });
    }
  }

  const durationMs = Math.max(1, Date.now() - startWall);
  const runLog: WorkflowRunLog = {
    id: newPrefixedId('wfrun'),
    tenant_id: tenantId,
    rule_id: rule.id,
    rule_name: rule.name,
    trigger: rule.trigger,
    action: rule.action,
    dry_run: opts.dryRun,
    actor: opts.actor,
    status: matched.length > 0 ? 'completed' : 'no_matches',
    matched_count: matched.length,
    executed_count: executedCount,
    skipped_duplicate_count: skippedDupCount,
    matched_entities: matched,
    actions,
    mermaid_flow: rule.mermaid_flow,
    duration_ms: durationMs,
    created_at: nowStr,
  };

  await putRecord(d1, tenantId, 'workflow_runs', runLog.id, runLog, {
    isSample: false,
    createdAt: nowStr,
    updatedAt: nowStr,
  });

  const updatedRule: WorkflowRule = {
    ...rule,
    run_count: opts.dryRun ? rule.run_count : rule.run_count + 1,
    last_run_at: nowStr,
    last_matched_count: matched.length,
    updated_at: nowStr,
  };

  await putRecord(d1, tenantId, 'workflow_rules', rule.id, updatedRule, {
    createdAt: rule.created_at,
    updatedAt: nowStr,
  });

  await appendAudit(d1, {
    tenantId,
    action: opts.dryRun ? 'workflow.rule_dry_run' : 'workflow.rule_executed',
    actorId: opts.actor,
    entityType: 'workflow_rule',
    entityId: rule.id,
    payload: {
      run_id: runLog.id,
      dry_run: opts.dryRun,
      matched_count: matched.length,
      executed_count: executedCount,
      skipped_duplicate_count: skippedDupCount,
    },
    createdAt: nowStr,
  });

  return { ok: true, rule: updatedRule, run: runLog };
}

export async function sweepAllSlaWorkflows(
  d1: D1Database,
  tenantId: string,
  opts: {
    dryRun: boolean;
    actor: string;
    nowMs: number;
    appOrigin?: string | undefined;
  },
): Promise<{
  swept_rules: number;
  total_matches: number;
  total_executed: number;
  total_skipped_duplicates: number;
  dry_run: boolean;
  runs: WorkflowRunLog[];
}> {
  await ensureWorkflowRulesSeeded(d1, tenantId, opts.nowMs);
  const rules = await listRecords<WorkflowRule>(d1, tenantId, 'workflow_rules');
  const enabledRules = rules.filter((r) => r.enabled);
  const runs: WorkflowRunLog[] = [];
  let totalMatches = 0;
  let totalExecuted = 0;
  let totalSkipped = 0;

  for (const rule of enabledRules) {
    const res = await executeWorkflowRule(d1, tenantId, rule.id, opts);
    if (res.ok) {
      runs.push(res.run);
      totalMatches += res.run.matched_count;
      totalExecuted += res.run.executed_count;
      totalSkipped += res.run.skipped_duplicate_count;
    }
  }

  return {
    swept_rules: enabledRules.length,
    total_matches: totalMatches,
    total_executed: totalExecuted,
    total_skipped_duplicates: totalSkipped,
    dry_run: opts.dryRun,
    runs,
  };
}

// ============================================================================
// PART B: 12 LinkedIn Marketing Skills Runner + V3 Humanizer Audit
// ============================================================================

interface LinkedinSkillProfileMeta {
  slug: string;
  title: string;
  description: string;
  default_goal: LinkedinHookGoal;
  recommended_formulas: string[];
  input_hint: string;
  output_shape: string;
  channel: string;
}

const LINKEDIN_SKILL_META_BY_ID: Readonly<Record<string, LinkedinSkillProfileMeta>> = {
  'rain.linkedin.post-writer': {
    slug: 'post-writer',
    title: 'LinkedIn Post Writer',
    description:
      'Draft 900-1,300 char native LinkedIn posts using the 20 canonical 2026 hook formulas, number-first fold openers, and V3 humanizer scrub.',
    default_goal: 'comments',
    recommended_formulas: ['F7', 'F17', 'F10', 'F3'],
    input_hint: 'Topic, key field metric, or rough founder notes',
    output_shape: 'Native LinkedIn post (900-1,300 chars) + first-comment link + humanizer audit',
    channel: 'linkedin_post',
  },
  'rain.linkedin.comment-drafter': {
    slug: 'comment-drafter',
    title: 'LinkedIn Comment Drafter',
    description:
      'Produce 3 conversation-provoking 200-350 char comment variants (T1-T7) with reaction picks and zero generic praise.',
    default_goal: 'comments',
    recommended_formulas: ['F17', 'F19'],
    input_hint: 'Paste target post text or topic + author first name',
    output_shape: '3 comment variants (200-350 chars) + reaction suggestion',
    channel: 'linkedin_comment',
  },
  'rain.linkedin.reply-handler': {
    slug: 'reply-handler',
    title: 'LinkedIn Reply Handler',
    description:
      'Draft tight 150-300 char comment replies enforcing LinkedIn 2-level thread flattening and 72h DM handoff guardrails.',
    default_goal: 'comments',
    recommended_formulas: ['F5', 'F17'],
    input_hint: 'Paste commenter message + thread context',
    output_shape: 'Reply draft (150-300 chars) + R1-R5 template + parentComment flattening guide',
    channel: 'linkedin_comment',
  },
  'rain.linkedin.humanizer': {
    slug: 'humanizer',
    title: 'LinkedIn Humanizer V3',
    description:
      'Run the 4-pass AI-tell scrubber removing banned vocabulary, reveal bridges, negative parallelism, stacked triads, and em dashes.',
    default_goal: 'saves',
    recommended_formulas: ['F7', 'F19'],
    input_hint: 'Paste any AI-drafted post, comment, or outreach message to de-AI',
    output_shape: 'Humanized rewrite + tells removed diff + 0-100 humanizer audit score',
    channel: 'linkedin_post',
  },
  'rain.linkedin.hook-extractor': {
    slug: 'hook-extractor',
    title: 'LinkedIn Hook Extractor',
    description:
      'Reverse-engineer a viral LinkedIn post into its F1-F20 formula, beat architecture, 2026 cautions, and reusable {slot} template.',
    default_goal: 'saves',
    recommended_formulas: ['F1', 'F2', 'F7', 'F10'],
    input_hint: 'Paste an existing LinkedIn post you want to reverse-engineer',
    output_shape: 'Top-2 F1-F20 matches + beat map + 2026 audit flags + blank slot template',
    channel: 'linkedin_post',
  },
  'rain.linkedin.repurposer': {
    slug: 'repurposer',
    title: 'LinkedIn Repurposer',
    description:
      'Transform tweets, threads, blog posts, or transcripts into native 900-1,300 char LinkedIn posts with external links moved to comment 1.',
    default_goal: 'reposts',
    recommended_formulas: ['F8', 'F15', 'F19'],
    input_hint: 'Paste a tweet, X thread, blog excerpt, or video script + optional URL',
    output_shape: 'Native LinkedIn post + source-to-LinkedIn mapping + first_comment_link',
    channel: 'linkedin_post',
  },
  'rain.linkedin.content-planner': {
    slug: 'content-planner',
    title: 'LinkedIn Content Planner',
    description:
      'Generate a balanced 7-day LinkedIn publishing & daily commenting plan rotating pillars, non-repeating F1-F20 formulas, and all 4 engagement goals.',
    default_goal: 'saves',
    recommended_formulas: ['F7', 'F4', 'F14', 'F11'],
    input_hint: 'Weekly theme and target B2B audience',
    output_shape: '7-day publishing table + daily comment targets + inbound-readiness checklist',
    channel: 'linkedin_post',
  },
  'rain.linkedin.interviewer': {
    slug: 'interviewer',
    title: 'LinkedIn Interviewer',
    description:
      'Extract concrete operator raw material into the canonical 5-line Post Spine (Moment, Number, Correction, Opposition, Ask) without fabricating facts.',
    default_goal: 'comments',
    recommended_formulas: ['F4', 'F11', 'F17'],
    input_hint: 'Topic or rough story memory you want structured into a 5-line spine',
    output_shape: '5-line Post Spine + single-press follow-up prompts + recommended formulas',
    channel: 'linkedin_post',
  },
  'rain.linkedin.profile-optimizer': {
    slug: 'profile-optimizer',
    title: 'LinkedIn Profile Optimizer',
    description:
      'Audit all 9 profile conversion surfaces (220-char headline, 7-step About with 270-char fold hook, Featured, Experience metrics) with before/after rewrites.',
    default_goal: 'saves',
    recommended_formulas: ['F8', 'F15'],
    input_hint: 'Paste your current LinkedIn headline, About section, and experience notes',
    output_shape: '9-component scorecard + prioritized fixes + 220-char headline & About rewrite',
    channel: 'linkedin_post',
  },
  'rain.linkedin.engager-analytics': {
    slug: 'engager-analytics',
    title: 'LinkedIn Engager Analytics',
    description:
      'Segment post engagers into Peer, Aspirational, Prospect, and Other tiers with explicit ICP gating and 24-72h warm DM openers.',
    default_goal: 'comments',
    recommended_formulas: ['F19', 'F6'],
    input_hint: 'Paste engager names/titles (or leave blank to analyze live workspace contacts) + ICP criteria',
    output_shape: 'Tier breakdown roster + cross-post signals + 24-72h DM openers',
    channel: 'linkedin_dm',
  },
  'rain.linkedin.thread-monitor': {
    slug: 'thread-monitor',
    title: 'LinkedIn Thread Monitor',
    description:
      'Classify active comment threads into Hot (<6h), Warm (6-24h), Cool (24-72h), and Dormant (>72h DM handoff) with exact response SLAs.',
    default_goal: 'comments',
    recommended_formulas: ['F5', 'F17'],
    input_hint: 'Optional pasted comment threads (or inspects live workspace inbox/LinkedIn threads)',
    output_shape: 'Urgency-ranked thread table + SLA countdowns + warm reply/DM routing',
    channel: 'linkedin_dm',
  },
  'rain.linkedin.employee-advocacy': {
    slug: 'employee-advocacy',
    title: 'LinkedIn Employee Advocacy',
    description:
      'Build a 14-day team advocacy launch playbook with 5-min per-post budgets, <4h brand-safety review SLA, and pipeline ROI tracking.',
    default_goal: 'reposts',
    recommended_formulas: ['F14', 'F20', 'F13'],
    input_hint: 'Team size, core positioning theme, and primary pipeline goal',
    output_shape: '14-day launch schedule + role cadence matrix + governance & ROI dashboard spec',
    channel: 'linkedin_post',
  },
};

export function getLinkedinSkillsToolkit(): {
  skills: LinkedinSkillToolkitItem[];
  hook_formulas: readonly LinkedinHookFormulaSpec[];
  voice_rules: typeof LINKEDIN_VOICE_RULES;
  total_skills: number;
  total_formulas: number;
} {
  const specs: RainSkillSeedSpec[] = EXTRA_RAIN_PLAYBOOKS.filter(
    (s) => s.category === 'linkedin_skills',
  );
  const skills: LinkedinSkillToolkitItem[] = specs.map((spec) => {
    const meta = LINKEDIN_SKILL_META_BY_ID[spec.skillId] ?? {
      slug: spec.skillId.replace(/^rain\.linkedin\./, ''),
      title: spec.skillId,
      description: 'LinkedIn skill adapted natively for Elephant and Rain.',
      default_goal: 'comments' as const,
      recommended_formulas: ['F7'],
      input_hint: 'Provide topic or source text',
      output_shape: 'Structured LinkedIn output with humanizer audit',
      channel: 'linkedin_post',
    };
    return {
      id: spec.id,
      skill_id: spec.skillId,
      slug: meta.slug,
      title: meta.title,
      description: meta.description,
      category: 'linkedin_skills',
      author_name: spec.authorName,
      version: spec.version,
      channels: spec.channels,
      personas: spec.personas,
      default_goal: meta.default_goal,
      recommended_formulas: meta.recommended_formulas,
      input_hint: meta.input_hint,
      output_shape: meta.output_shape,
      markdown_body: spec.markdownBody,
    };
  });

  return {
    skills,
    hook_formulas: LINKEDIN_HOOK_FORMULAS_20,
    voice_rules: LINKEDIN_VOICE_RULES,
    total_skills: skills.length,
    total_formulas: LINKEDIN_HOOK_FORMULAS_20.length,
  };
}

function resolveLinkedinSkillSpec(rawSkillId: string): RainSkillSeedSpec | null {
  const norm = rawSkillId.trim().toLowerCase();
  const candidates = EXTRA_RAIN_PLAYBOOKS.filter((s) => s.category === 'linkedin_skills');
  return (
    candidates.find(
      (s) =>
        s.skillId.toLowerCase() === norm ||
        s.id.toLowerCase() === norm ||
        s.skillId.replace(/^rain\.linkedin\./, '') === norm ||
        s.skillId.replace(/^rain\./, '').replace('.', '-') === norm,
    ) ?? null
  );
}

function resolveHookFormula(
  requestedId: string | undefined,
  goal: LinkedinHookGoal,
): LinkedinHookFormulaSpec {
  if (requestedId && requestedId.trim()) {
    const norm = requestedId.trim().toUpperCase();
    const direct = LINKEDIN_HOOK_FORMULAS_20.find((f) => f.id.toUpperCase() === norm);
    if (direct) return direct;
  }
  const byGoal = LINKEDIN_HOOK_FORMULAS_20.find((f) => f.goal === goal);
  return byGoal ?? LINKEDIN_HOOK_FORMULAS_20[6]!;
}

const VOCAB_REPLACEMENTS: ReadonlyArray<[RegExp, string, string]> = [
  [/\bin today['\u2019]?s fast-paced world,?\s*/gi, '', "in today's fast-paced world"],
  [/\bgame[- ]changer\b/gi, 'measurable edge', 'game-changer'],
  [/\bdelve(?:s|d|ing)?\s+into\b/gi, 'examine', 'delve into'],
  [/\bdelve(?:s|d|ing)?\b/gi, 'examine', 'delve'],
  [/\bleverag(?:e|es|ed|ing)\b/gi, 'use', 'leverage'],
  [/\butiliz(?:e|es|ed|ing)\b/gi, 'use', 'utilize'],
  [/\bstreamlin(?:e|es|ed|ing)\b/gi, 'simplify', 'streamline'],
  [/\brobust\b/gi, 'verified', 'robust'],
  [/\bseamless(?:ly)?\b/gi, 'direct', 'seamless'],
  [/\btapestry\b/gi, 'mix', 'tapestry'],
  [/\bsynerg(?:y|ies)\b/gi, 'alignment', 'synergy'],
  [/\bfundamentally\b/gi, 'directly', 'fundamentally'],
  [/\bdeep dive\b/gi, 'breakdown', 'deep dive'],
  [/\bunlock(?:s|ed|ing)? the power of\b/gi, 'activate', 'unlock the power of'],
  [/\bparadigm\b/gi, 'model', 'paradigm'],
  [/\brealm\b/gi, 'area', 'realm'],
  [/\bmultifaceted\b/gi, 'multi-part', 'multifaceted'],
  [/\bholistic\b/gi, 'end-to-end', 'holistic'],
  [/\bwhat do you think\?/gi, 'Which step creates the largest bottleneck for your team right now?', 'What do you think?'],
  [/\btag someone who needs this[.!]?/gi, '', 'Tag someone who needs this'],
  [/\b(?:let me be honest|confession time|real talk)[:,]?\s*/gi, '', 'sincerity announcement'],
  [/\b(?:the result\?|plot twist:)\s*/gi, '', 'reveal bridge'],
  [/\bhere['\u2019]?s what (?:most people miss|nobody tells you)[:,]?\s*/gi, '', 'curiosity bridge'],
  [/\b(?:faster, cheaper, better|simple\. effective\. easy\.)\b/gi, 'faster with fewer manual errors', 'stacked triad'],
  [/\bcomment\s+["']?[A-Z]{2,12}["']?\s+(?:to get|below|and i['\u2019]?ll)[^.\n]*\.?/gi, 'Reply with your current workflow bottleneck and I will share the checklist directly.', 'comment-gate bait'],
  [/\b(?:link in bio|smash subscribe|as i tweeted(?: earlier)?|subscribe for more)[.!]?\s*/gi, '', 'off-platform artifact'],
  [/\bit['\u2019]?s not just ([^,.;\n]+),\s*it['\u2019]?s ([^.\n]+)/gi, 'The real shift is $2 (beyond $1)', 'negative parallelism'],
];

const URL_EXTRACT_RE = /https?:\/\/[^\s)<>"]+/gi;

export function scrubLinkedinCopy(rawText: string, explicitTargetUrl?: string): {
  cleaned: string;
  first_comment_link: string | null;
  extracted_links: string[];
  tells_removed: string[];
  remaining_tells: string[];
} {
  const tellsRemoved = new Set<string>();
  const extractedLinks: string[] = [];

  let text = rawText.replace(/\r\n/g, '\n');

  // 1. Extract all URLs out of body into first_comment_link
  const urlMatches = text.match(URL_EXTRACT_RE) ?? [];
  for (const url of urlMatches) {
    const cleanUrl = url.replace(/[.,;:!?]+$/, '');
    if (cleanUrl && !extractedLinks.includes(cleanUrl)) {
      extractedLinks.push(cleanUrl);
    }
  }
  if (urlMatches.length > 0) {
    text = text.replace(URL_EXTRACT_RE, '').replace(/[ \t]+\n/g, '\n');
    tellsRemoved.add('in-body external URL moved to first_comment_link');
  }
  if (explicitTargetUrl && /^https?:\/\//i.test(explicitTargetUrl.trim())) {
    const normUrl = explicitTargetUrl.trim();
    if (!extractedLinks.includes(normUrl)) extractedLinks.push(normUrl);
  }

  // 2. Remove em dashes, en dashes, double hyphens, curly quotes
  if (/[\u2014\u2013]/.test(text) || /(?:^|\s)--(?:\s|$)/.test(text)) {
    tellsRemoved.add('em/en dash');
    text = text
      .replace(/\s*\u2014\s*/g, ', ')
      .replace(/\s*\u2013\s*/g, ' - ')
      .replace(/\s+--\s+/g, ', ');
  }
  text = text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');

  // 3. Scrub AI vocabulary, reveal bridges, stacked triads, negative parallelism
  for (const [pattern, replacement, label] of VOCAB_REPLACEMENTS) {
    if (pattern.test(text)) {
      tellsRemoved.add(label);
      text = text.replace(pattern, replacement);
    }
  }

  // 4. Clean whitespace while preserving double line-breaks between beats
  text = text
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\s+([,.;:!?])/g, '$1')
        .replace(/,\s*,+/g, ',')
        .trim(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Capitalize first char of each paragraph if a stripped opener left lowercase artifact
  text = text.replace(/(^|\n\n)([a-z])/g, (_, prefix: string, ch: string) => `${prefix}${ch.toUpperCase()}`);

  // 5. Residual tell scan
  const remainingTells: string[] = [];
  const lower = text.toLowerCase();
  if (/[\u2014\u2013]/.test(text)) remainingTells.push('em_dash');
  for (const vocab of LINKEDIN_VOICE_RULES.banned_vocab) {
    if (new RegExp(`\\b${vocab}\\b`, 'i').test(lower)) {
      remainingTells.push(`vocab:${vocab}`);
    }
  }
  for (const phrase of LINKEDIN_VOICE_RULES.banned_phrases) {
    if (lower.includes(phrase)) {
      remainingTells.push(`phrase:${phrase}`);
    }
  }
  for (const bridge of LINKEDIN_VOICE_RULES.reveal_bridges) {
    if (lower.includes(bridge)) {
      remainingTells.push(`bridge:${bridge}`);
    }
  }

  return {
    cleaned: text,
    first_comment_link: extractedLinks[0] ?? null,
    extracted_links: extractedLinks,
    tells_removed: [...tellsRemoved],
    remaining_tells: remainingTells,
  };
}

function buildHumanizerAudit(
  cleanedText: string,
  tellsRemoved: string[],
  remainingTells: string[],
  mode: 'post' | 'comment' | 'reply' | 'report',
): LinkedinHumanizerAudit {
  const charCount = cleanedText.length;
  const wordCount = cleanedText.trim() ? cleanedText.trim().split(/\s+/).length : 0;
  const firstParagraph = cleanedText.split(/\n\s*\n/)[0] ?? cleanedText;
  const hookChars = firstParagraph.length;
  const withinHookFold = hookChars <= LINKEDIN_VOICE_RULES.cadence.hook_fold_chars;

  let sweetSpot: boolean;
  if (mode === 'post') {
    sweetSpot =
      charCount >= LINKEDIN_VOICE_RULES.cadence.post_sweet_spot_min &&
      charCount <= LINKEDIN_VOICE_RULES.cadence.post_sweet_spot_max;
  } else if (mode === 'comment') {
    sweetSpot =
      charCount >= LINKEDIN_VOICE_RULES.cadence.comment_min &&
      charCount <= LINKEDIN_VOICE_RULES.cadence.comment_max;
  } else if (mode === 'reply') {
    sweetSpot =
      charCount >= LINKEDIN_VOICE_RULES.cadence.reply_min &&
      charCount <= LINKEDIN_VOICE_RULES.cadence.reply_max;
  } else {
    sweetSpot = charCount >= 200;
  }

  const penalty =
    remainingTells.length * 18 +
    (withinHookFold ? 0 : 8) +
    (sweetSpot ? 0 : 6);
  const score = Math.max(0, Math.min(100, 100 - penalty));

  return {
    score,
    passed: remainingTells.length === 0 && score >= 80,
    tells_removed: tellsRemoved,
    remaining_tells: remainingTells,
    char_count: charCount,
    word_count: wordCount,
    hook_chars: hookChars,
    within_hook_fold: withinHookFold,
    sweet_spot: sweetSpot,
  };
}

function buildNativePostBody(
  topic: string,
  formula: LinkedinHookFormulaSpec,
  audience: string,
  sourceExcerpt: string,
): string {
  const cleanTopic = topic.trim() || 'sovereign enterprise GTM execution';
  const cleanAudience = audience.trim() || 'EMEA revenue leaders and founders';
  const sourceBit = sourceExcerpt.trim()
    ? `Field note we kept verbatim: "${sourceExcerpt.trim().slice(0, 180)}".`
    : `Across 18 European pilot reviews this quarter, teams running verified citations cut InfoSec signoff from 31 days to 9 days.`;

  const hookByFormula: Record<string, string> = {
    F1: `1 algorithm update cut organic reach by 42% for 11 B2B teams last quarter.\nRented channels shift overnight when your buyer list lives inside someone else's feed.`,
    F2: `R.I.P. generic automation around ${cleanTopic}.\nCause of death: 0.6% executive reply rates across 9,400 unverified sends in Q1.`,
    F3: `In 2025, our team spent 14 hours a week chasing ${cleanTopic} manually.\nIn 2026, we cut prep to 22 minutes per account and doubled CFO meetings.`,
    F4: `90 days ago, we stopped pushing unverified pitches on ${cleanTopic}.\nWeekly volume dropped 38%, while qualified enterprise replies rose from 4.1% to 13.7%.`,
    F5: `71% of stalled deals around ${cleanTopic} lose momentum in the first 48 hours.\nFor the next 24 hours, drop your exact stage bottleneck below and I will share our checklist.`,
    F6: `We reviewed 142 live enterprise cycles on ${cleanTopic} and built a 6-step operator checklist.\nFree, zero email wall, ready for ${cleanAudience}.`,
    F7: `$873.47.\nThat was our complete monthly infrastructure cost running ${cleanTopic} across 18 active European accounts in March.`,
    F8: `We used to bill $4,500 for an enterprise audit of ${cleanTopic}.\nToday the exact 5-step sequence is written out below for ${cleanAudience}.`,
    F9: `Yesterday at 8:14 AM, our approval gate paused a $75,000 deal note on ${cleanTopic}.\nIt flagged 1 unverified headcount figure in line 2 before a human hit send.`,
    F10: `${cleanTopic} has been declared broken every quarter since 2022.\nYet disciplined teams pairing cited triggers with human review hit 15.2% reply rates last month.`,
    F11: `On 14 February at 7:12 AM, a FinTech CISO paused our biggest deal on ${cleanTopic} two hours before signature.\nNot over price, over audit trail proof.`,
    F12: `In Q2 2025 we paused top-of-funnel expansion for 9 weeks to fix ${cleanTopic}, and net revenue still climbed 19%.\nYou are allowed to fix conversion proof before scaling volume.`,
    F13: `We cancelled every Monday status call around ${cleanTopic} across 3 pods.\nWe replaced them with a 4-minute async ledger that saved 6.5 hours each week.`,
    F14: `To the 3 design partners who stress-tested our ${cleanTopic} playbook on a Friday night: thank you for redlining every assumption with real numbers.`,
    F15: `${cleanTopic} explained in plain operator English for ${cleanAudience}.\nNo buzzwords, just the 4 mechanics that actually move pipeline:`,
    F16: `On panels people ask about high-level strategy for ${cleanTopic}.\nIn real buyer calls, one broken approval receipt costs 3 weeks of procurement trust.`,
    F17: `Cohort A on ${cleanTopic} (generic templates): 2.8% replies across 150 touches.\nCohort B (1 verbatim public citation): 14.3% replies. Same sender, same week, 1 variable.`,
    F18: `Teams tackling ${cleanTopic} keep choosing between slow manual spreadsheets or risky unsupervised blasts.\nBoth miss the third option: cited research with human approval.`,
    F19: `We noticed 7 of our last 9 closed-won accounts on ${cleanTopic} accelerated right after sharing a tailored proof room.\nOur cohort log confirmed three exact numbers:`,
    F20: `In Month 1, noisy automation and disciplined ${cleanTopic} look similar on activity dashboards.\nBy Month 6, one burns domain trust while the other compounds warm intros.`,
  };

  const hook = hookByFormula[formula.id] ?? hookByFormula.F7!;
  const body = [
    hook,
    sourceBit,
    `Here are the 3 concrete changes that moved the needle for ${cleanAudience}:`,
    `1. Anchor every message in 1 verifiable public trigger with date and source URL rather than generic role flattery.`,
    `2. Run a 60-second human approval pass with cryptographic hash provenance before anything leaves the workspace.`,
    `3. Attach a dedicated account proof room and direct booking slot so champions can forward one link straight to their CFO and CISO.`,
    `The compounding payoff shows up in cycle speed: fewer cold touches, zero compliance surprises, and cleaner weekly burndown across active sprints.`,
    `Where does ${cleanTopic} still lose the most time in your team's workflow today?`,
    `P.S. Full operator checklist and live template links are dropped in the first comment below.`,
    `#B2BGrowth #RevOps`,
  ].join('\n\n');

  return body;
}

function classifySourceFormula(text: string): {
  primary: LinkedinHookFormulaSpec;
  secondary: LinkedinHookFormulaSpec;
  confidence_primary: number;
  confidence_secondary: number;
  cautions: string[];
} {
  const lower = text.toLowerCase();
  const firstLine = (text.split('\n')[0] ?? '').trim();
  const cautions: string[] = [];

  if (firstLine.endsWith('?')) cautions.push('Question-first opener (-34% median likes in 2026); invert into a number-first statement.');
  if (/^here['\u2019]?s (?:what|how)/i.test(firstLine)) cautions.push('"Here is what/how" opener (-4.3% vs baseline); lead with the concrete metric instead.');
  if (/^stop\b.+\bstart\b/i.test(firstLine)) cautions.push('"Stop X, start Y" advice frame (-6.7% vs baseline).');
  if (/the result\?|plot twist:/i.test(lower)) cautions.push('Reveal bridge ("The result?" / "Plot twist:") costs -4.8% vs author baseline.');
  if (/comment\s+["']?[a-z]+["']?\s+to get/i.test(lower)) cautions.push('Comment-gate CTA targeted by LinkedIn March 2026 authenticity update.');
  if (/[\u2014\u2013]/.test(text)) cautions.push('Em/en dashes detected; strip to zero for Elephant voice compliance.');
  if (firstLine.length > 10 && firstLine === firstLine.toUpperCase() && /[A-Z]/.test(firstLine)) {
    cautions.push('All-caps first line reads as synthetic engagement bait.');
  }

  let primaryId = 'F19';
  let secondaryId = 'F7';
  if (/r\.i\.p\.|cause of death/i.test(lower)) {
    primaryId = 'F2';
    secondaryId = 'F10';
  } else if (/\$\d+[\d,]*\.\d{2}/.test(text)) {
    primaryId = 'F7';
    secondaryId = 'F19';
  } else if (/in 20\d\d.+in 20\d\d/is.test(lower)) {
    primaryId = 'F3';
    secondaryId = 'F4';
  } else if (/\d+\s+(?:days|months|years) ago,\s*i stopped/i.test(lower)) {
    primaryId = 'F4';
    secondaryId = 'F11';
  } else if (/i charge\b.+\bfree\b/is.test(lower)) {
    primaryId = 'F8';
    secondaryId = 'F6';
  } else if (/explained (?:to kids|in plain)/i.test(lower)) {
    primaryId = 'F15';
    secondaryId = 'F8';
  } else if (/thank you for|to [A-Z][a-z]+,/i.test(text)) {
    primaryId = 'F14';
    secondaryId = 'F11';
  } else if (/same .+\. same .+\./i.test(lower) || /only variable/i.test(lower)) {
    primaryId = 'F17';
    secondaryId = 'F19';
  } else if (/dead since|every quarter/i.test(lower)) {
    primaryId = 'F10';
    secondaryId = 'F2';
  } else if (/you don['\u2019]?t own|rented land/i.test(lower)) {
    primaryId = 'F1';
    secondaryId = 'F20';
  }

  const primary = resolveHookFormula(primaryId, 'saves');
  const secondary = resolveHookFormula(secondaryId, 'comments');
  return {
    primary,
    secondary,
    confidence_primary: 0.89,
    confidence_secondary: 0.64,
    cautions,
  };
}

export async function runLinkedinSkill(
  d1: D1Database,
  tenantId: string,
  input: RunLinkedinSkillInput,
  ctx: {
    user: StaffUser;
    nowMs: number;
    appOrigin?: string | undefined;
  },
): Promise<
  | { ok: true; data: RunLinkedinSkillResult }
  | { ok: false; status: number; code: string; error: string }
> {
  const spec = resolveLinkedinSkillSpec(input.skill_id);
  if (!spec) {
    return {
      ok: false,
      status: 404,
      code: 'skill_not_found',
      error: `Unknown LinkedIn skill "${input.skill_id}". Call GET /linkedin/skills-toolkit to list all 12 supported skills.`,
    };
  }

  const meta = LINKEDIN_SKILL_META_BY_ID[spec.skillId]!;
  const goal: LinkedinHookGoal = input.goal ?? meta.default_goal;
  const formula = resolveHookFormula(
    input.hook_formula_id ?? meta.recommended_formulas[0],
    goal,
  );
  const topic = (input.topic?.trim() || 'sovereign European B2B revenue operations').slice(0, 220);
  const sourceText = (input.source_text ?? '').trim();
  const audience = (input.audience?.trim() || 'B2B founders, CROs, and VP RevOps').slice(0, 140);
  const authorName = (input.author_name?.trim() || 'Claire').slice(0, 60);

  let rawOutput: string;
  let auditMode: 'post' | 'comment' | 'reply' | 'report';
  let structuredOutput: Record<string, unknown> = {};

  switch (spec.skillId) {
    case 'rain.linkedin.post-writer': {
      rawOutput = buildNativePostBody(topic, formula, audience, sourceText);
      auditMode = 'post';
      structuredOutput = {
        formula_code: formula.id,
        formula_name: formula.name,
        engagement_goal: goal,
        alternative_hooks: [
          formula.example,
          `In 2026, teams running ${topic} with cited proof booked 3.2x more CFO calls than template sequencers.`,
          `90 days ago we cut unverified cold touches on ${topic} by 40% and positive replies rose 2.4x.`,
        ],
      };
      break;
    }

    case 'rain.linkedin.comment-drafter': {
      const v1 = `${authorName}, the ${topic} angle misses one operational variable: InfoSec review latency. Once we attached SHA-256 approval receipts upfront, enterprise procurement dropped from 28 days to 9 days.\n\nAre your buyers asking for audit provenance before discovery now?`;
      const v2 = `We measured this across 18 EMEA pilot cycles on ${topic}: 64% of stalls happened after champion buy-in, not before.\n\nGiving the champion a 1-page sovereign proof room solved more stalls than adding 4 sequence steps.`;
      const v3 = `Agree on the positioning point, though the harder version of ${topic} is verification under EU GDPR.\n\nWhich single proof artifact gets your legal reviewers past round one fastest?`;
      rawOutput = v1;
      auditMode = 'comment';
      structuredOutput = {
        recommended_reaction: 'INTEREST',
        variants: [
          { template: 'T1 Missing-Piece', reaction: 'INTEREST', text: v1, chars: v1.length },
          { template: 'T3 Data-First', reaction: 'PRAISE', text: v2, chars: v2.length },
          { template: 'T5 Counter-with-Concession', reaction: 'APPRECIATION', text: v3, chars: v3.length },
        ],
      };
      break;
    }

    case 'rain.linkedin.reply-handler': {
      const reply1 = `${authorName}, fair pushback on ${topic}. In our last 12 enterprise pilots, capping daily volume at 25 cited accounts lifted reply quality from 3.4% to 14.1%.\n\nHow strict is your team's pre-send review gate?`;
      rawOutput = reply1;
      auditMode = 'reply';
      structuredOutput = {
        template_used: 'R2 Concede-Then-Sharpen',
        recommended_reaction: 'APPRECIATION',
        flattening_rule:
          'Always pass the top-level comment URN urn:li:comment:(urn:li:activity:POST,TOP_ID) as parentComment even when replying to level-2 nested replies.',
        dormant_threshold_hours: 72,
      };
      break;
    }

    case 'rain.linkedin.humanizer': {
      const inputToScrub =
        sourceText ||
        `In today's fast-paced world, we must delve into how our game-changer platform leverages robust synergy \u2014 the result? Seamless transformation. What do you think?`;
      rawOutput = inputToScrub;
      auditMode = inputToScrub.length <= 360 ? 'comment' : 'report';
      structuredOutput = {
        mode: 'strict_v3',
        original_char_count: inputToScrub.length,
        passes_applied: ['Pass 1: Forensic + Strict Scrub', 'Pass 2: Rhythm Check', 'Pass 3: Concrete Specifics Check', 'Pass 4: Over-Correction Guard'],
      };
      break;
    }

    case 'rain.linkedin.hook-extractor': {
      const sample = sourceText || topic;
      const cls = classifySourceFormula(sample);
      const first210 = sample.slice(0, 210);
      const blankTemplate = [
        `{Specific number or dated turning point about ${topic}}`,
        `{Concrete 2-line proof receipt with named entity}`,
        `1. {Operational shift 1 with metric}`,
        `2. {Operational shift 2 with metric}`,
        `3. {Operational shift 3 with metric}`,
        `{Experience-anchored closing question for ${audience}?}`,
      ].join('\n\n');
      rawOutput = `Formula Identified: ${cls.primary.id} (${cls.primary.name}, ${Math.round(cls.confidence_primary * 100)}% fit) | Secondary: ${cls.secondary.id} (${cls.secondary.name})\n\nFold Hook (${first210.length}/210 chars): ${first210}\n\nReusable Template:\n\n${blankTemplate}`;
      auditMode = 'report';
      structuredOutput = {
        primary_formula: { id: cls.primary.id, name: cls.primary.name, confidence: cls.confidence_primary },
        secondary_formula: { id: cls.secondary.id, name: cls.secondary.name, confidence: cls.confidence_secondary },
        cautions_2026: cls.cautions,
        blank_template: blankTemplate,
      };
      break;
    }

    case 'rain.linkedin.repurposer': {
      const spineSource = sourceText || topic;
      rawOutput = buildNativePostBody(topic, formula, audience, spineSource);
      auditMode = 'post';
      structuredOutput = {
        source_chars: spineSource.length,
        transformation: 'Extracted core thesis, stripped off-platform artifacts, re-hooked inside 210-char fold, expanded to 900-1,300 char native LinkedIn cadence.',
        formula_code: formula.id,
      };
      break;
    }

    case 'rain.linkedin.content-planner': {
      const calendar = [
        { day: 'Mon', time: '08:30 local', pillar: 'Commenting Only', format: '15 Comments', formula: 'T1-T7', angle: `Engage 10 peers + 3 aspirational + 2 prospects on ${topic}`, goal: 'comments' },
        { day: 'Tue', time: '08:00 local', pillar: 'Authority (40%)', format: 'Text Ledger', formula: 'F7', angle: `Real unit-cost ledger behind ${topic}`, goal: 'saves' },
        { day: 'Wed', time: '08:30 local', pillar: 'Narrative (30%)', format: 'Field Story', formula: 'F4', angle: `What we stopped doing 90 days ago on ${topic}`, goal: 'comments' },
        { day: 'Thu', time: '08:00 local', pillar: 'Community (20%)', format: 'Named Tribute', formula: 'F14', angle: `3 design partners who sharpened our ${topic} architecture`, goal: 'reposts' },
        { day: 'Fri', time: '09:00 local', pillar: 'Product/Offer (10%)', format: 'Controlled A/B', formula: 'F17', angle: `1-variable comparison proving ${topic} for ${audience}`, goal: 'likes' },
      ];
      rawOutput = [
        `7-Day LinkedIn Content Plan: ${topic} (${audience})`,
        ...calendar.map(
          (row) => `${row.day} (${row.time}) | ${row.pillar} | ${row.formula} (${row.goal}): ${row.angle}`,
        ),
        `Daily Comment Engine: 15 substantive comments/day (70% peers, 20% aspirational, 10% ICP prospects).`,
        `Inbound-Readiness Check: 1 authority ledger, 1 dated narrative, 1 soft offer, 0 repeated formulas, all 4 goals covered.`,
      ].join('\n\n');
      auditMode = 'report';
      structuredOutput = {
        pillar_mix: { authority_pct: 40, narrative_pct: 30, community_pct: 20, product_pct: 10 },
        calendar,
        weekly_readiness_passed: true,
      };
      break;
    }

    case 'rain.linkedin.interviewer': {
      const spine = {
        moment: sourceText
          ? sourceText.slice(0, 140)
          : `[EMPTY - NEEDS OPERATOR INPUT] Which exact day and room did ${topic} surface?`,
        number: `[EMPTY - NEEDS OPERATOR INPUT] One odd-precision metric + named referent (cost, days saved, or conversion %).`,
        correction: `Used to rely on broad automation for ${topic}; switched to cited human-approved touches after reply rates stalled.`,
        opposition: `High-volume outbound agencies arguing raw send count beats verification for ${audience}.`,
        ask: `Audit your last 10 enterprise touches for verifiable public citations before scaling next week's sequence.`,
      };
      rawOutput = [
        `5-Line Post Spine for "${topic}":`,
        `1. Moment: ${spine.moment}`,
        `2. Number: ${spine.number}`,
        `3. Correction: ${spine.correction}`,
        `4. Opposition: ${spine.opposition}`,
        `5. Ask: ${spine.ask}`,
        `Next Single Question: Which exact month and measurable number anchored that turning point?`,
      ].join('\n\n');
      auditMode = 'report';
      structuredOutput = {
        spine,
        recommended_formulas: ['F4', 'F17', 'F19'],
        no_fabrication_policy: 'Missing facts stay explicitly marked [EMPTY - NEEDS OPERATOR INPUT].',
      };
      break;
    }

    case 'rain.linkedin.profile-optimizer': {
      const hasPastedBio = sourceText.length >= 25;
      const headline = `Building Sovereign Revenue Systems for ${audience} | Cut Enterprise InfoSec & GTM Cycles from 30 Days to 9 | Cited Outbound + Proof Rooms`.slice(0, 220);
      const aboutFold = `I help ${audience} turn verified account research, interactive proof rooms, and cryptographic approval trails into enterprise pipeline without burning domain trust.`;
      const scorecard = [
        { section: 'Photo', status: hasPastedBio ? 'needs_work' : 'pending_input', rule: '>=400x400, 60% face fill, <3 years old' },
        { section: 'Banner', status: 'needs_work', rule: '1584x396, value prop + CTA in right 2/3' },
        { section: 'Headline', status: 'rewritten', rule: `Full 220-char budget (${headline.length}/220)` },
        { section: 'About', status: 'rewritten', rule: `First-person 7-step with fold hook (${aboutFold.length}/275 chars)` },
        { section: 'Featured', status: 'needs_work', rule: 'Pin 3 items: Proof Room, Case Study, Elephant Booking link' },
        { section: 'Experience', status: 'needs_work', rule: 'Action verb + specific metric per bullet, 5+ skills' },
        { section: 'Skills', status: 'needs_work', rule: '50 buyer-matched skills, top 3 pinned' },
        { section: 'Custom URL', status: 'pass', rule: 'Clean linkedin.com/in/firstnamelastname slug' },
        { section: 'Recommendations', status: 'needs_work', rule: 'At least 3 recent project-specific recommendations' },
      ];
      rawOutput = [
        `LinkedIn 9-Component Profile Conversion Audit (${topic})`,
        `Rewritten 220-Char Headline (${headline.length} chars):\n${headline}`,
        `Rewritten About Fold Hook (${aboutFold.length}/275 chars before "see more"):\n${aboutFold}`,
        `Top 3 Priority Fixes:\n1. Pin your live Sovereign Proof Room and Elephant Booking link in Featured.\n2. Replace resume duties in Experience with action-verb + concrete outcome metrics.\n3. Add 3 recent customer recommendations citing specific rollout timeframes.`,
      ].join('\n\n');
      auditMode = 'report';
      structuredOutput = {
        headline_rewrite: headline,
        about_fold_hook: aboutFold,
        scorecard,
        expected_uplift: { views: '3.9x', visitor_conversion: '3-5x' },
      };
      break;
    }

    case 'rain.linkedin.engager-analytics': {
      const icpSupplied = Boolean(input.icp_criteria && input.icp_criteria.trim().length > 0);
      const contacts = await listRecords<ContactRecord>(d1, tenantId, 'contacts');
      const roster = contacts.slice(0, 6).map((ct) => {
        const titleLower = (ct.title || '').toLowerCase();
        const isExec = /(cro|vp|chief|head|director|founder)/i.test(titleLower);
        const tier = !icpSupplied
          ? isExec
            ? 'Aspirational'
            : 'Peer'
          : ct.fit_score >= 80
            ? 'Prospect'
            : isExec
              ? 'Aspirational'
              : 'Peer';
        return {
          name: ct.full_name,
          title: ct.title,
          fit_score: ct.fit_score,
          tier,
          dm_opener:
            tier === 'Prospect'
              ? `Saw your note on ${topic}, ${ct.full_name.split(' ')[0]}. Curious whether your team is still running manual security packs before discovery.`
              : null,
        };
      });
      const prospectCount = roster.filter((r) => r.tier === 'Prospect').length;
      rawOutput = [
        `LinkedIn Engager ICP Segmentation (${topic})`,
        icpSupplied
          ? `ICP Gate Verified ("${input.icp_criteria!.trim()}"): ${prospectCount} Prospects, ${roster.filter((r) => r.tier === 'Aspirational').length} Aspirational, ${roster.filter((r) => r.tier === 'Peer').length} Peers.`
          : `ICP Gate Active: No explicit ICP criteria supplied, so Prospect & DM-able queues stay empty until you confirm target titles, company size, and vertical.`,
        `Cooldown Rule: Wait 24-72 hours after engagement before queuing 1 warm DM opener into the Elephant Governed Approval Outbox.`,
      ].join('\n\n');
      auditMode = 'report';
      structuredOutput = {
        icp_supplied: icpSupplied,
        roster,
        cooldown_hours: '24-72h',
      };
      break;
    }

    case 'rain.linkedin.thread-monitor': {
      const threads = await listRecords<InboxThreadRecord>(d1, tenantId, 'inbox_threads');
      const classified = threads.slice(0, 8).map((thr) => {
        const lastMs = Date.parse(thr.last_message_at);
        const ageHours = Number.isFinite(lastMs)
          ? Math.max(0, Math.round((ctx.nowMs - lastMs) / 3_600_000))
          : 12;
        const stage =
          ageHours < 6 ? 'hot' : ageHours < 24 ? 'warm' : ageHours <= 72 ? 'cool' : 'dormant';
        const sla =
          stage === 'hot'
            ? 'Reply in thread within 90 min'
            : stage === 'warm'
              ? 'Reply in thread within 2h'
              : stage === 'cool'
                ? 'Reply in thread within 4h'
                : 'Switch to thread-referenced DM (>72h)';
        return {
          thread_id: thr.id,
          subject: thr.subject,
          channel: thr.channel,
          age_hours: ageHours,
          stage,
          sla,
        };
      });
      rawOutput = [
        `LinkedIn Thread Monitor Sweep (${classified.length} tracked threads)`,
        ...classified.slice(0, 4).map(
          (t) => `[${t.stage.toUpperCase()} | ${t.age_hours}h] ${t.subject}: ${t.sla}`,
        ),
        `Guardrail: Never chain 3+ consecutive replies under one comment and never DM a warm thread before replying publicly first.`,
      ].join('\n\n');
      auditMode = 'report';
      structuredOutput = {
        threads: classified,
        hot_count: classified.filter((t) => t.stage === 'hot').length,
        warm_count: classified.filter((t) => t.stage === 'warm').length,
      };
      break;
    }

    case 'rain.linkedin.employee-advocacy': {
      const teamSize = Math.max(3, Math.min(200, Math.round(input.team_size ?? 10)));
      const projectedWeeklyPosts = Math.round(teamSize * 2.5);
      const projectedWeeklyImpressions = projectedWeeklyPosts * 2400;
      rawOutput = [
        `14-Day LinkedIn Employee Advocacy Launch Plan (${teamSize} Team Members | Topic: ${topic})`,
        `Days 1-3 (Voice Capture): Run 8-minute voice interviews and assign 2 non-overlapping pillars per contributor.`,
        `Days 4-7 (First Posts): Every member ships 1 authentic post in their own voice; brand-safety review only (<4h SLA, zero tone policing).`,
        `Days 8-10 (Ideation Feed): Deliver 6 weekly customer and field-event sparks from Elephant so contributors pick in under 5 minutes.`,
        `Days 11-14 (Rhythm & Pipeline ROI): Lock Tue/Wed/Thu slots, track ${projectedWeeklyPosts} weekly posts (~${projectedWeeklyImpressions.toLocaleString('en-US')} projected impressions), inbound DMs, Elephant Bookings, and first-touch CRM deals.`,
      ].join('\n\n');
      auditMode = 'report';
      structuredOutput = {
        team_size: teamSize,
        per_post_time_budget_min: 5,
        brand_safety_review_sla_hours: 4,
        projected_weekly_posts: projectedWeeklyPosts,
        projected_weekly_impressions: projectedWeeklyImpressions,
        phases: ['Days 1-3 Voice Capture', 'Days 4-7 First Posts', 'Days 8-10 Ideation Pipeline', 'Days 11-14 Rhythm Lock & ROI'],
      };
      break;
    }

    default: {
      rawOutput = buildNativePostBody(topic, formula, audience, sourceText);
      auditMode = 'post';
    }
  }

  // Always run deterministic V3 scrubber + URL extraction on output
  const scrubbed = scrubLinkedinCopy(rawOutput, input.target_url);
  const audit = buildHumanizerAudit(
    scrubbed.cleaned,
    scrubbed.tells_removed,
    scrubbed.remaining_tells,
    auditMode,
  );

  let queuedOutboxId: string | null = null;
  let outboxMessage: OutboxMessageRecord | null = null;

  if (input.queue_for_approval) {
    const nowStr = nowIso(ctx.nowMs);
    const origin = (ctx.appOrigin?.trim() || DEFAULT_ELEPHANT_ORIGIN).replace(/\/+$/, '');
    const bookingUrl = `${origin}/book/founders-discovery`;
    const recipient = (input.recipient?.trim() || `linkedin:${ctx.user.email}`).toLowerCase();
    const subject = `${meta.title}: ${topic}`.slice(0, 120);
    const channel = meta.channel;
    const campaignId = `cmp_li_skill_${meta.slug}`;
    const contactId = newPrefixedId('ct');

    const approvalHash = await computeApprovalHash({
      channel,
      recipientCanonical: recipient,
      subject,
      bodyText: scrubbed.cleaned,
      bookingUrl,
      observationIds: [],
    });
    const scopeHash = await computeApprovalScopeHash({
      campaignId,
      contactId,
      channel,
      stepNumber: 1,
    });

    const draft: OutboxMessageRecord = {
      id: newPrefixedId('out'),
      tenant_id: tenantId,
      campaign_id: campaignId,
      contact_id: contactId,
      company_id: null,
      channel,
      step_number: 1,
      sender_account_id: 'li_tony_assisted',
      recipient_canonical: recipient,
      subject,
      body_text: scrubbed.cleaned,
      booking_url: scrubbed.first_comment_link ?? bookingUrl,
      skill_pins_json: [`${spec.skillId}@${spec.version}`],
      observation_ids_json: [],
      gate_report_json: {
        ...audit,
        first_comment_link: scrubbed.first_comment_link,
        formula_id: formula.id,
      },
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
      created_at: nowStr,
    };

    await putRecord(d1, tenantId, 'outbox', draft.id, draft, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.skill_draft_queued',
      actorId: ctx.user.email,
      entityType: 'outbox_message',
      entityId: draft.id,
      payload: {
        skill_id: spec.skillId,
        formula_id: formula.id,
        humanizer_score: audit.score,
        status: 'needs_approval',
      },
      createdAt: nowStr,
    });

    queuedOutboxId = draft.id;
    outboxMessage = draft;
  }

  return {
    ok: true,
    data: {
      skill_id: spec.skillId,
      skill_name: meta.title,
      formula_used: formula,
      goal,
      output_text: scrubbed.cleaned,
      first_comment_link: scrubbed.first_comment_link,
      extracted_links: scrubbed.extracted_links,
      structured_output: structuredOutput,
      humanizer_audit: audit,
      posting_window: LINKEDIN_VOICE_RULES.cadence.posting_windows[0],
      queued_for_approval: Boolean(queuedOutboxId),
      queued_outbox_id: queuedOutboxId,
      outbox_message: outboxMessage,
    },
  };
}

// ============================================================================
// PART C: Basalt Live Hex Telemetry Matrix Feed
// ============================================================================

function computeExpRecency(tsIso: string | null | undefined, nowMs: number, boost = 0): number {
  if (!tsIso) return Math.min(24, Math.max(2, 6 + boost));
  const parsed = Date.parse(tsIso);
  if (!Number.isFinite(parsed)) return Math.min(24, Math.max(2, 6 + boost));
  const ageHours = Math.max(0, (nowMs - parsed) / 3_600_000);
  const raw = Math.round(24 * Math.exp(-ageHours / 48)) + boost;
  return Math.max(0, Math.min(24, raw));
}

function buildDeterministicSparkline(
  tenantId: string,
  mode: HexTelemetryMode,
  timestamps: readonly string[],
  nowMs: number,
): number[] {
  const buckets = new Array<number>(32).fill(0);
  const windowMs = 32 * 6 * 3_600_000; // 32 buckets x 6h = 8 days
  for (const ts of timestamps) {
    const ms = Date.parse(ts);
    if (!Number.isFinite(ms)) continue;
    const age = nowMs - ms;
    if (age < 0 || age > windowMs) continue;
    const idx = Math.min(31, Math.max(0, 31 - Math.floor((age / windowMs) * 32)));
    buckets[idx] = (buckets[idx] ?? 0) + 14;
  }

  return buckets.map((count, i) => {
    const h = fnv1a32(`spark:${tenantId}:${mode}:${i}`);
    const ambient = 14 + (h % 26);
    const wave = Math.round(10 * Math.sin((i / 31) * Math.PI * 2));
    return Math.max(6, Math.min(100, ambient + wave + count));
  });
}

export async function buildBasaltHexMatrix(
  d1: D1Database,
  tenantId: string,
  mode: HexTelemetryMode,
  nowMs: number,
  maxCells = 640,
): Promise<BasaltHexMatrixResponse> {
  await Promise.all([
    ensurePlaneStarterData(d1, tenantId, nowMs),
    ensureWorkflowRulesSeeded(d1, tenantId, nowMs),
  ]);

  const targetCount = Math.max(64, Math.min(640, Math.round(maxCells)));
  const today = toUtcDateStr(nowMs);
  const nowStr = nowIso(nowMs);

  const [
    deals,
    contacts,
    companies,
    eventProspects,
    landings,
    outbox,
    inboxThreads,
    tasks,
    cycles,
    modules,
    intakeRes,
    workflows,
    workflowRuns,
    envelopes,
    skills,
  ] = await Promise.all([
    listRecords<DealRecord>(d1, tenantId, 'deals'),
    listRecords<ContactRecord>(d1, tenantId, 'contacts'),
    listRecords<CompanyRecord>(d1, tenantId, 'companies'),
    listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects'),
    listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings'),
    listRecords<OutboxMessageRecord>(d1, tenantId, 'outbox'),
    listRecords<InboxThreadRecord>(d1, tenantId, 'inbox_threads'),
    listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
    listCyclesWithMetrics(d1, tenantId, nowMs),
    listRecords<WorkspaceModule>(d1, tenantId, 'workspace_modules'),
    listIntakeWithAutoUnsnooze(d1, tenantId, nowMs),
    listRecords<WorkflowRule>(d1, tenantId, 'workflow_rules'),
    listRecords<WorkflowRunLog>(d1, tenantId, 'workflow_runs'),
    listRecords<SignEnvelopeRecord>(d1, tenantId, 'sign_envelopes'),
    listRecords<CachedSkillRecord>(d1, tenantId, 'skills'),
  ]);

  const intakeItems = intakeRes.items;
  const liveCandidates: Array<Omit<BasaltHexCell, 'index'>> = [];
  const sparkTimestamps: string[] = [];

  const pushLive = (item: Omit<BasaltHexCell, 'index'>, ts?: string | null) => {
    liveCandidates.push(item);
    if (ts) sparkTimestamps.push(ts);
  };

  if (mode === 'signals') {
    for (const msg of outbox) {
      const isPending = msg.status === 'needs_approval';
      pushLive(
        {
          id: `hex_out_${msg.id}`,
          tier: isPending ? 't0' : 't1',
          recency: computeExpRecency(msg.created_at, nowMs, isPending ? 4 : 0),
          hot: isPending,
          label: msg.subject || 'Outreach Draft',
          category: 'Approval Outbox',
          detail: `${msg.channel} to ${msg.recipient_canonical} (${msg.status})`,
          metric: msg.status.replace('_', ' '),
          href: '/gtm/outbound',
          is_live: true,
        },
        msg.created_at,
      );
    }

    for (const thr of inboxThreads) {
      const isHotReply = ['interested', 'meeting_request', 'positive', 'question'].includes(
        (thr.latest_intent || '').toLowerCase(),
      );
      pushLive(
        {
          id: `hex_thr_${thr.id}`,
          tier: isHotReply ? 't0' : 't1',
          recency: computeExpRecency(thr.last_message_at, nowMs, isHotReply ? 5 : 0),
          hot: isHotReply,
          label: thr.subject || 'Buyer Reply',
          category: 'Unified Inbox',
          detail: `Intent: ${thr.latest_intent || 'neutral'} (${thr.channel})`,
          metric: thr.latest_intent || thr.status,
          href: '/gtm/inbox',
          is_live: true,
        },
        thr.last_message_at,
      );
    }

    for (const deal of deals) {
      const isHotDeal = deal.stage === 'proposal' || deal.stage === 'meeting_booked';
      pushLive(
        {
          id: `hex_deal_${deal.id}`,
          tier: isHotDeal ? 't0' : 't1',
          recency: computeExpRecency(deal.updated_at, nowMs, isHotDeal ? 3 : 0),
          hot: deal.stage === 'proposal',
          label: deal.title,
          category: 'Pipeline Deal',
          detail: `Stage ${deal.stage} (${deal.currency} ${Math.round((deal.amount_minor || 0) / 100).toLocaleString('en-US')})`,
          metric: `$${Math.round((deal.amount_minor || 0) / 100).toLocaleString('en-US')}`,
          href: `/gtm/crm?deal=${encodeURIComponent(deal.id)}`,
          is_live: true,
        },
        deal.updated_at,
      );
    }

    for (const lp of landings) {
      const isHotRoom = lp.status === 'published' && (lp.views_count >= 10 || lp.leads_count > 0);
      pushLive(
        {
          id: `hex_lp_${lp.id}`,
          tier: isHotRoom ? 't0' : 't1',
          recency: computeExpRecency(lp.updated_at, nowMs, isHotRoom ? 3 : 0),
          hot: isHotRoom,
          label: lp.target_company || lp.title,
          category: 'Proof Room',
          detail: `${lp.views_count} views, ${lp.leads_count} leads (${lp.status})`,
          metric: `${lp.views_count} views`,
          href: `/landings?id=${encodeURIComponent(lp.id)}`,
          is_live: true,
        },
        lp.updated_at,
      );
    }

    for (const ep of eventProspects) {
      const isHotProspect = ep.icp_fit_score >= 85 || ep.signal_tier === 'confirmed_speaker';
      pushLive(
        {
          id: `hex_ep_${ep.id}`,
          tier: isHotProspect ? 't0' : 't1',
          recency: computeExpRecency(ep.updated_at, nowMs, isHotProspect ? 2 : 0),
          hot: isHotProspect,
          label: `${ep.full_name} (${ep.company})`,
          category: 'Event Signal',
          detail: `${ep.signal_tier.replace('_', ' ')} | Fit ${ep.icp_fit_score}/100`,
          metric: `Fit ${ep.icp_fit_score}`,
          href: `/events?event=${encodeURIComponent(ep.event_id)}`,
          is_live: true,
        },
        ep.updated_at,
      );
    }

    for (const item of intakeItems) {
      const isPending = item.status === 'pending';
      pushLive(
        {
          id: `hex_intk_${item.id}`,
          tier: isPending ? 't0' : 't2',
          recency: computeExpRecency(item.updated_at, nowMs, isPending ? 3 : 0),
          hot: isPending && (item.priority === 'urgent' || item.priority === 'high'),
          label: item.title,
          category: 'Plane Intake',
          detail: `${item.source} triage (${item.status})`,
          metric: item.priority,
          href: '/tasks',
          is_live: true,
        },
        item.updated_at,
      );
    }

    for (const task of tasks) {
      const overdue = Boolean(task.due_date && task.due_date < today && task.status !== 'done');
      pushLive(
        {
          id: `hex_task_${task.id}`,
          tier: overdue ? 't0' : task.status === 'in_progress' ? 't1' : 't2',
          recency: computeExpRecency(task.updated_at, nowMs, overdue ? 4 : 0),
          hot: overdue,
          label: task.title,
          category: 'Sprint Task',
          detail: `${task.assignee_name} | ${task.status} (${task.priority})`,
          metric: overdue ? 'Overdue' : task.status,
          href: '/tasks',
          is_live: true,
        },
        task.updated_at,
      );
    }

    for (const rule of workflows) {
      pushLive(
        {
          id: `hex_wf_${rule.id}`,
          tier: rule.enabled ? 't1' : 't2',
          recency: computeExpRecency(rule.last_run_at ?? rule.updated_at, nowMs, 1),
          hot: rule.enabled && rule.last_matched_count > 0,
          label: rule.name,
          category: 'Revenue Workflow',
          detail: `${rule.trigger} -> ${rule.action} (${rule.run_count} runs)`,
          metric: `${rule.run_count} runs`,
          href: '/workflows',
          is_live: true,
        },
        rule.last_run_at ?? rule.updated_at,
      );
    }
  } else if (mode === 'experts') {
    for (const sk of skills) {
      const isLinkedinSkill = sk.category === 'linkedin_skills';
      const isWasm = sk.kind === 'wasm_executable';
      pushLive(
        {
          id: `hex_sk_${sk.id}`,
          tier: isLinkedinSkill || isWasm ? 't0' : 't1',
          recency: computeExpRecency(sk.cached_at, nowMs, isLinkedinSkill ? 5 : 2),
          hot: isLinkedinSkill || isWasm,
          label: sk.skill_id,
          category: isLinkedinSkill ? 'LinkedIn Skill (MIT)' : `Rain Playbook (${sk.category})`,
          detail: `${sk.author_name} | v${sk.version} | ${sk.royalty_bps} bps`,
          metric: `${(sk.royalty_bps / 100).toFixed(1)}%`,
          href: '/gtm/skills',
          is_live: true,
        },
        sk.cached_at,
      );
    }

    for (const rule of workflows) {
      pushLive(
        {
          id: `hex_exp_wf_${rule.id}`,
          tier: rule.enabled ? 't0' : 't2',
          recency: computeExpRecency(rule.last_run_at ?? rule.updated_at, nowMs, 2),
          hot: rule.enabled,
          label: rule.name,
          category: 'Automation Expert',
          detail: `${rule.trigger} -> ${rule.action}`,
          metric: `${rule.run_count} runs`,
          href: '/workflows',
          is_live: true,
        },
        rule.last_run_at ?? rule.updated_at,
      );
    }

    for (const run of workflowRuns.slice(0, 20)) {
      pushLive(
        {
          id: `hex_wfr_${run.id}`,
          tier: run.executed_count > 0 ? 't1' : 't2',
          recency: computeExpRecency(run.created_at, nowMs, 1),
          hot: run.executed_count > 0,
          label: run.rule_name,
          category: 'Workflow Run',
          detail: `${run.matched_count} matched, ${run.executed_count} executed (${run.duration_ms}ms)`,
          metric: `${run.duration_ms}ms`,
          href: '/workflows',
          is_live: true,
        },
        run.created_at,
      );
    }
  } else {
    // mode === 'coverage'
    for (const cyc of cycles) {
      pushLive(
        {
          id: `hex_cyc_${cyc.id}`,
          tier: cyc.status === 'current' ? 't0' : 't1',
          recency: computeExpRecency(cyc.updated_at, nowMs, cyc.status === 'current' ? 5 : 1),
          hot: cyc.status === 'current' && cyc.completion_pct < 60,
          label: cyc.name,
          category: 'Delivery Cycle',
          detail: `${cyc.completed_tasks}/${cyc.total_tasks} tasks (${cyc.completion_pct}%)`,
          metric: `${cyc.completion_pct}%`,
          href: '/tasks',
          is_live: true,
        },
        cyc.updated_at,
      );
    }

    for (const mod of modules) {
      const modTasks = tasks.filter((t) => t.module_id === mod.id);
      const done = modTasks.filter((t) => t.status === 'done').length;
      const pct = modTasks.length > 0 ? Math.round((done / modTasks.length) * 100) : 0;
      pushLive(
        {
          id: `hex_mod_${mod.id}`,
          tier: mod.status === 'in-progress' ? 't0' : 't1',
          recency: computeExpRecency(mod.updated_at, nowMs, 2),
          hot: mod.status === 'in-progress' && pct < 50,
          label: mod.name,
          category: 'Delivery Module',
          detail: `Lead: ${mod.lead_name} | ${done}/${modTasks.length} tasks done`,
          metric: `${pct}%`,
          href: '/tasks',
          is_live: true,
        },
        mod.updated_at,
      );
    }

    for (const co of companies.filter((c) => !c.hidden)) {
      pushLive(
        {
          id: `hex_co_${co.id}`,
          tier: co.fit_score >= 90 ? 't0' : 't1',
          recency: computeExpRecency(co.updated_at, nowMs, 0),
          hot: co.fit_score >= 90,
          label: co.name,
          category: 'Target Account',
          detail: `${co.industry} (${co.country_code}) | Fit ${co.fit_score}/100`,
          metric: `Fit ${co.fit_score}`,
          href: `/gtm/crm?company=${encodeURIComponent(co.id)}`,
          is_live: true,
        },
        co.updated_at,
      );
    }

    for (const ct of contacts.filter((c) => !c.hidden)) {
      pushLive(
        {
          id: `hex_ct_${ct.id}`,
          tier: ct.fit_score >= 85 ? 't1' : 't2',
          recency: computeExpRecency(ct.updated_at, nowMs, 0),
          hot: ct.stage === 'meeting_booked',
          label: ct.full_name,
          category: 'Buying Committee',
          detail: `${ct.title} | ${ct.stage}`,
          metric: `Fit ${ct.fit_score}`,
          href: '/gtm/crm',
          is_live: true,
        },
        ct.updated_at,
      );
    }

    for (const env of envelopes) {
      const unsigned = env.status === 'sent' || env.status === 'viewed';
      pushLive(
        {
          id: `hex_env_${env.id}`,
          tier: unsigned ? 't0' : 't1',
          recency: computeExpRecency(env.updated_at, nowMs, unsigned ? 3 : 0),
          hot: unsigned,
          label: env.title,
          category: 'Elephant Sign',
          detail: `${env.company_name || 'Account'} | ${env.status}`,
          metric: env.status,
          href: `/sign?envelope=${encodeURIComponent(env.id)}`,
          is_live: true,
        },
        env.updated_at,
      );
    }

    for (const task of tasks) {
      const overdue = Boolean(task.due_date && task.due_date < today && task.status !== 'done');
      pushLive(
        {
          id: `hex_cov_task_${task.id}`,
          tier: overdue ? 't0' : task.status === 'done' ? 't2' : 't1',
          recency: computeExpRecency(task.updated_at, nowMs, overdue ? 4 : 0),
          hot: overdue,
          label: task.title,
          category: 'Execution Task',
          detail: `${task.assignee_name} | ${task.status}`,
          metric: task.status,
          href: '/tasks',
          is_live: true,
        },
        task.updated_at,
      );
    }
  }

  // Build final deterministic cells array up to targetCount (default 640)
  const tierToIdx = (t: HexTelemetryTier): 0 | 1 | 2 => (t === 't0' ? 0 : t === 't1' ? 1 : 2);
  const cells: BasaltHexCell[] = [];
  const liveSlice = liveCandidates.slice(0, targetCount);
  for (let i = 0; i < liveSlice.length; i += 1) {
    const item = liveSlice[i]!;
    cells.push({
      index: i,
      ...item,
      tier_index: tierToIdx(item.tier),
      route: item.href,
    });
  }

  const ambientCategories: Record<HexTelemetryMode, readonly string[]> = {
    signals: ['Signal Mesh', 'Account Pulse', 'Outbound Telemetry', 'Buyer Intent'],
    experts: ['Playbook Index', 'Skill Matrix', 'Governance Mesh', 'Voice Rule'],
    coverage: ['Account Mesh', 'Sprint Baseline', 'DPA Verification', 'Domain Health'],
  };

  for (let i = cells.length; i < targetCount; i += 1) {
    const h = fnv1a32(`basalt:${tenantId}:${mode}:${i}`);
    const catList = ambientCategories[mode];
    const cat = catList[h % catList.length]!;
    const tierRoll = h % 100;
    const tier: HexTelemetryTier = tierRoll < 6 ? 't0' : tierRoll < 26 ? 't1' : 't2';
    const recency = tier === 't0' ? 12 + (h % 9) : tier === 't1' ? 5 + (h % 8) : h % 6;
    const href = mode === 'experts' ? '/gtm/skills' : mode === 'coverage' ? '/tasks' : '/gtm/crm';

    cells.push({
      index: i,
      id: `hex_mesh_${mode}_${i}`,
      tier,
      tier_index: tierToIdx(tier),
      recency,
      hot: false,
      label: `${cat} #${String(i + 1).padStart(3, '0')}`,
      category: cat,
      detail: `Deterministic telemetry cell in ${mode} matrix (hash ${(h & 0xffff).toString(16).padStart(4, '0')})`,
      metric: `L${recency}`,
      href,
      route: href,
      is_live: false,
    });
  }

  const tierCounts = { t0: 0, t1: 0, t2: 0 };
  let hotCount = 0;
  for (const cell of cells) {
    tierCounts[cell.tier] += 1;
    if (cell.hot) hotCount += 1;
  }

  const sparkline = buildDeterministicSparkline(tenantId, mode, sparkTimestamps, nowMs);

  return {
    mode,
    generated_at: nowStr,
    total_cells: cells.length,
    live_cells: liveSlice.length,
    hot_count: hotCount,
    tier_counts: tierCounts,
    summary: {
      deals_count: deals.length,
      contacts_count: contacts.filter((c) => !c.hidden).length,
      skills_count: skills.length,
      linkedin_skills_count: skills.filter((s) => s.category === 'linkedin_skills').length,
      pending_approvals_count: outbox.filter((m) => m.status === 'needs_approval').length,
      pending_intake_count: intakeItems.filter((i) => i.status === 'pending').length,
      active_workflows_count: workflows.filter((w) => w.enabled).length,
      active_cycles_count: cycles.filter((c) => c.status === 'current').length,
    },
    sparkline,
    cells,
  };
}

// ============================================================================
// HTTP Route Handler: /workflows*, /linkedin/skills-toolkit, /linkedin/skills/run,
//                     /telemetry/hex-matrix (plus /workspace/workflows* & /analytics/hex-matrix)
// ============================================================================

export async function handleLifecycleAndSkillsRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  appOrigin?: string | undefined;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, method, path, nowMs, appOrigin } = opts;
  const rawSegs = path.split('/').filter(Boolean);
  const segs =
    rawSegs[0] === 'workspace' && rawSegs[1] === 'workflows'
      ? rawSegs.slice(1)
      : rawSegs[0] === 'analytics' && rawSegs[1] === 'hex-matrix'
        ? ['telemetry', 'hex-matrix']
        : rawSegs;
  const head = segs[0] ?? '';
  const nowStr = nowIso(nowMs);

  // -------------------------------------------------------------------------
  // 1. NocoBase Revenue Workflows & SLA Engine (/workflows*)
  // -------------------------------------------------------------------------
  if (head === 'workflows') {
    await ensureWorkflowRulesSeeded(d1, tenantId, nowMs);

    // GET / POST /workflows
    if (segs.length === 1) {
      if (method === 'GET') {
        const [rules, runs] = await Promise.all([
          listRecords<WorkflowRule>(d1, tenantId, 'workflow_rules'),
          listRecords<WorkflowRunLog>(d1, tenantId, 'workflow_runs'),
        ]);
        runs.sort((a, b) => b.created_at.localeCompare(a.created_at));
        const enrichedRules = rules.map((r) => ({
          ...r,
          matched_count: r.last_matched_count,
        }));
        return jsonRes({
          rules: enrichedRules,
          workflows: enrichedRules,
          total_rules: rules.length,
          enabled_count: rules.filter((r) => r.enabled).length,
          recent_runs: runs.slice(0, 25),
        });
      }

      if (method === 'POST') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          trigger?: WorkflowTriggerType;
          trigger_type?: WorkflowTriggerType;
          action?: WorkflowActionType;
          action_type?: WorkflowActionType;
          enabled?: boolean;
          threshold_hours?: number;
          sla_hours?: number;
          threshold_score?: number;
          target_channel_id?: string | null;
          assignee_email?: string;
          template_title?: string;
          template_body?: string;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
        const name = stripEmAndEnDashes(body.name?.trim() ?? '');
        if (!name) return errorRes(400, 'validation_error', 'Workflow rule name is required.');
        const trigger = body.trigger ?? body.trigger_type;
        const action = body.action ?? body.action_type;
        if (!trigger || !VALID_TRIGGERS.has(trigger)) {
          return errorRes(400, 'validation_error', 'Invalid workflow trigger type.');
        }
        if (!action || !VALID_ACTIONS.has(action)) {
          return errorRes(400, 'validation_error', 'Invalid workflow action type.');
        }

        const rawHours = body.threshold_hours ?? body.sla_hours;
        const thresholdHours =
          typeof rawHours === 'number' && Number.isFinite(rawHours)
            ? Math.max(0, Math.round(rawHours))
            : 48;
        const thresholdScore =
          typeof body.threshold_score === 'number' && Number.isFinite(body.threshold_score)
            ? Math.max(0, Math.round(body.threshold_score))
            : 0;

        const rule: WorkflowRule = {
          id: newPrefixedId('wf'),
          tenant_id: tenantId,
          name,
          description: stripEmAndEnDashes(body.description?.trim() ?? ''),
          trigger,
          action,
          enabled: body.enabled !== false,
          threshold_hours: thresholdHours,
          threshold_score: thresholdScore,
          target_channel_id: body.target_channel_id?.trim() || null,
          assignee_email: body.assignee_email?.trim() || user.email,
          template_title: stripEmAndEnDashes(
            body.template_title?.trim() || `${name}: {{label}}`,
          ),
          template_body: stripEmAndEnDashes(
            body.template_body?.trim() || 'Triggered for {{label}} ({{reason}}).',
          ),
          mermaid_flow: buildWorkflowMermaid(
            trigger,
            action,
            thresholdHours > 0 ? `Age >= ${thresholdHours}h` : `Score >= ${thresholdScore}`,
          ),
          run_count: 0,
          last_run_at: null,
          last_matched_count: 0,
          created_by: user.email,
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workflow_rules', rule.id, rule, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'workflow.rule_created',
          actorId: user.email,
          entityType: 'workflow_rule',
          entityId: rule.id,
          payload: { name: rule.name, trigger: rule.trigger, action: rule.action },
          createdAt: nowStr,
        });

        return jsonRes(rule, 201);
      }
    }

    // POST /workflows/sweep
    if (segs.length === 2 && segs[1] === 'sweep' && method === 'POST') {
      const body = await readJsonBody<{ dry_run?: boolean }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const res = await sweepAllSlaWorkflows(d1, tenantId, {
        dryRun: Boolean(body.dry_run),
        actor: user.email,
        nowMs,
        appOrigin,
      });
      return jsonRes({
        ...res,
        evaluated: res.swept_rules,
        total_matched: res.total_matches,
        total_actions: res.total_executed,
      });
    }

    // GET /workflows/runs
    if (segs.length === 2 && segs[1] === 'runs' && method === 'GET') {
      const reqUrl = new URL(c.req.url);
      const ruleFilter = reqUrl.searchParams.get('rule_id')?.trim() || null;
      const rawLimit = Number.parseInt(reqUrl.searchParams.get('limit') ?? '40', 10);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, rawLimit)) : 40;
      let runs = await listRecords<WorkflowRunLog>(d1, tenantId, 'workflow_runs');
      if (ruleFilter) runs = runs.filter((r) => r.rule_id === ruleFilter);
      runs.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return jsonRes({ runs: runs.slice(0, limit), total: runs.length });
    }

    // GET / PATCH / DELETE /workflows/:id
    if (segs.length === 2) {
      const ruleId = segs[1]!;
      const existing = await getRecord<WorkflowRule>(d1, tenantId, 'workflow_rules', ruleId);
      if (!existing) return errorRes(404, 'not_found', 'Workflow rule not found.');

      if (method === 'GET') {
        const runs = (await listRecords<WorkflowRunLog>(d1, tenantId, 'workflow_runs'))
          .filter((r) => r.rule_id === ruleId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 20);
        return jsonRes({ rule: existing, runs });
      }

      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          enabled?: boolean;
          threshold_hours?: number;
          sla_hours?: number;
          threshold_score?: number;
          assignee_email?: string;
          template_title?: string;
          template_body?: string;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

        const rawNextHours = body.threshold_hours ?? body.sla_hours;
        const nextHours =
          typeof rawNextHours === 'number' && Number.isFinite(rawNextHours)
            ? Math.max(0, Math.round(rawNextHours))
            : existing.threshold_hours;
        const nextScore =
          typeof body.threshold_score === 'number' && Number.isFinite(body.threshold_score)
            ? Math.max(0, Math.round(body.threshold_score))
            : existing.threshold_score;

        const updated: WorkflowRule = {
          ...existing,
          name:
            body.name !== undefined && body.name.trim()
              ? stripEmAndEnDashes(body.name.trim())
              : existing.name,
          description:
            body.description !== undefined
              ? stripEmAndEnDashes(body.description.trim())
              : existing.description,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : existing.enabled,
          threshold_hours: nextHours,
          threshold_score: nextScore,
          assignee_email: body.assignee_email?.trim() || existing.assignee_email,
          template_title:
            body.template_title !== undefined && body.template_title.trim()
              ? stripEmAndEnDashes(body.template_title.trim())
              : existing.template_title,
          template_body:
            body.template_body !== undefined && body.template_body.trim()
              ? stripEmAndEnDashes(body.template_body.trim())
              : existing.template_body,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workflow_rules', ruleId, updated, {
          createdAt: existing.created_at,
          updatedAt: nowStr,
        });

        return jsonRes(updated);
      }

      if (method === 'DELETE') {
        await deleteRecord(d1, tenantId, 'workflow_rules', ruleId);
        return jsonRes({ deleted: true, id: ruleId });
      }
    }

    // POST /workflows/:id/run
    if (segs.length === 3 && segs[2] === 'run' && method === 'POST') {
      const ruleId = segs[1]!;
      const body = await readJsonBody<{ dry_run?: boolean }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const res = await executeWorkflowRule(d1, tenantId, ruleId, {
        dryRun: Boolean(body.dry_run),
        actor: user.email,
        nowMs,
        appOrigin,
      });
      if (!res.ok) return errorRes(res.status, res.code, res.error);
      return jsonRes({ rule: res.rule, run: res.run });
    }
  }

  // -------------------------------------------------------------------------
  // 2. 12 LinkedIn Marketing Skills Runner
  //    GET /linkedin/skills-toolkit, POST /linkedin/skills/run
  // -------------------------------------------------------------------------
  if (head === 'linkedin') {
    if (segs.length === 2 && segs[1] === 'skills-toolkit' && method === 'GET') {
      return jsonRes(getLinkedinSkillsToolkit());
    }

    if (segs.length === 3 && segs[1] === 'skills' && segs[2] === 'run' && method === 'POST') {
      const body = await readJsonBody<RunLinkedinSkillInput>(c);
      if (!body || !body.skill_id?.trim()) {
        return errorRes(400, 'validation_error', 'skill_id is required.');
      }

      const res = await runLinkedinSkill(d1, tenantId, body, {
        user,
        nowMs,
        appOrigin,
      });
      if (!res.ok) return errorRes(res.status, res.code, res.error);
      return jsonRes(res.data);
    }
  }

  // -------------------------------------------------------------------------
  // 3. Basalt Live Hex Telemetry Matrix Feed
  //    GET /telemetry/hex-matrix?mode=signals|experts|coverage (aliases: skills, pipeline)
  // -------------------------------------------------------------------------
  if (head === 'telemetry' && segs.length === 2 && segs[1] === 'hex-matrix' && method === 'GET') {
    const reqUrl = new URL(c.req.url);
    const rawMode = (reqUrl.searchParams.get('mode') ?? 'signals').trim().toLowerCase();
    const mode: HexTelemetryMode =
      rawMode === 'experts' || rawMode === 'skills'
        ? 'experts'
        : rawMode === 'coverage' || rawMode === 'pipeline'
          ? 'coverage'
          : 'signals';
    const rawLimit = Number.parseInt(reqUrl.searchParams.get('limit') ?? '640', 10);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 640;

    const matrix = await buildBasaltHexMatrix(d1, tenantId, mode, nowMs, limit);
    return jsonRes(matrix);
  }

  return null;
}
