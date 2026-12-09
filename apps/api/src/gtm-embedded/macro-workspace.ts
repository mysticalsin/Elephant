import type {
  BookingRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import { WORKERS_AI_DRAFT_MODEL } from './ai-engine.js';
import {
  attachQuotaWarningHeader,
  checkProviderCircuit,
  enforceAiGovernance,
  isForbiddenByOwnership,
  ownerForbiddenResponse,
  recordAiSpend,
  recordProviderOutcome,
} from './governance.js';
import {
  appendAudit,
  deleteRecord,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  putRecordsIfMissingBatch,
  type BatchRecordInput,
} from './store.js';

export type MacroAiRunner = Ai | WorkersAiRunner;

export type MacroMentionKind =
  | 'company'
  | 'contact'
  | 'deal'
  | 'channel'
  | 'doc'
  | 'task'
  | 'envelope'
  | 'landing'
  | 'video'
  | 'agent';

export interface MacroMention {
  kind: MacroMentionKind;
  id: string;
  label: string;
  subtitle?: string | undefined;
  href: string;
}

export interface MacroReaction {
  emoji: string;
  users: string[];
}

export interface MacroAttachment {
  kind: 'link' | 'file' | 'video' | 'envelope' | 'landing';
  label: string;
  href: string;
}

export interface MacroChannel {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  kind: 'channel' | 'dm';
  topic: string;
  member_emails: string[];
  pinned: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface MacroChannelSummary extends MacroChannel {
  message_count: number;
  thread_count: number;
  unread_count: number;
  latest_message_preview: string | null;
  latest_message_at: string | null;
  latest_author: string | null;
}

export interface MacroChannelMessage {
  id: string;
  tenant_id: string;
  channel_id: string;
  parent_id: string | null;
  author_id: string;
  author_name: string;
  author_email: string;
  author_role: 'founder' | 'ai' | 'system';
  body: string;
  mentions: MacroMention[];
  reactions: MacroReaction[];
  attachments: MacroAttachment[];
  converted_task_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MacroMessageThread {
  root: MacroChannelMessage;
  replies: MacroChannelMessage[];
}

export interface MacroDoc {
  id: string;
  tenant_id: string;
  title: string;
  folder: string;
  tags: string[];
  content_md: string;
  mentions: MacroMention[];
  author_name: string;
  author_email: string;
  owner_user_id?: string | null | undefined;
  updated_by: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export type MacroTaskStatus = 'todo' | 'in_progress' | 'done';
export type MacroTaskStateGroup =
  | 'triage'
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'completed'
  | 'cancelled';
export type MacroTaskPriority = 'urgent' | 'high' | 'medium' | 'low';

export interface MacroTaskSourceRef {
  kind: 'chat' | 'deal' | 'doc' | 'envelope' | 'landing' | 'intake' | 'workflow';
  id: string;
  label: string;
  href: string;
}

export interface MacroTaskScheduledSlot {
  start_time: string;
  end_time: string;
  duration_minutes: number;
}

export interface MacroTask {
  id: string;
  tenant_id: string;
  title: string;
  description: string;
  status: MacroTaskStatus;
  priority: MacroTaskPriority;
  assignee_name: string;
  assignee_email: string;
  due_date: string | null;
  scheduled_slot: MacroTaskScheduledSlot | null;
  source_ref: MacroTaskSourceRef | null;
  tags: string[];
  mentions: MacroMention[];
  created_by: string;
  owner_user_id?: string | null | undefined;
  state_group?: MacroTaskStateGroup | undefined;
  cycle_id?: string | null | undefined;
  module_id?: string | null | undefined;
  parent_id?: string | null | undefined;
  estimate_points?: number | null | undefined;
  completed_at?: string | null | undefined;
  created_at: string;
  updated_at: string;
}

const VALID_STATE_GROUPS: ReadonlySet<string> = new Set([
  'triage',
  'backlog',
  'unstarted',
  'started',
  'completed',
  'cancelled',
]);

export function isValidTaskStateGroup(raw: unknown): raw is MacroTaskStateGroup {
  return typeof raw === 'string' && VALID_STATE_GROUPS.has(raw);
}

export function statusToStateGroup(status: MacroTaskStatus): MacroTaskStateGroup {
  if (status === 'done') return 'completed';
  if (status === 'in_progress') return 'started';
  return 'unstarted';
}

export function stateGroupToStatus(group: MacroTaskStateGroup): MacroTaskStatus {
  if (group === 'completed' || group === 'cancelled') return 'done';
  if (group === 'started') return 'in_progress';
  return 'todo';
}

export function normalizeTaskStateTransition(input: {
  prevStatus?: MacroTaskStatus | undefined;
  prevStateGroup?: MacroTaskStateGroup | undefined;
  prevCompletedAt?: string | null | undefined;
  nextStatus?: MacroTaskStatus | undefined;
  nextStateGroup?: MacroTaskStateGroup | undefined;
  nextCompletedAt?: string | null | undefined;
  nowStr: string;
}): {
  status: MacroTaskStatus;
  state_group: MacroTaskStateGroup;
  completed_at: string | null;
} {
  const hasNextStatus =
    input.nextStatus === 'todo' || input.nextStatus === 'in_progress' || input.nextStatus === 'done';
  const hasNextGroup = isValidTaskStateGroup(input.nextStateGroup);

  let status: MacroTaskStatus;
  let stateGroup: MacroTaskStateGroup;

  if (hasNextStatus && hasNextGroup) {
    status = input.nextStatus!;
    stateGroup = input.nextStateGroup!;
    if (status === 'done' && stateGroup !== 'completed' && stateGroup !== 'cancelled') {
      stateGroup = 'completed';
    } else if (stateGroup === 'completed' || stateGroup === 'cancelled') {
      status = 'done';
    } else if (stateGroup === 'started') {
      status = 'in_progress';
    } else {
      status = 'todo';
    }
  } else if (hasNextGroup) {
    stateGroup = input.nextStateGroup!;
    status = stateGroupToStatus(stateGroup);
  } else if (hasNextStatus) {
    status = input.nextStatus!;
    stateGroup = statusToStateGroup(status);
  } else {
    status = input.prevStatus ?? 'todo';
    stateGroup = isValidTaskStateGroup(input.prevStateGroup)
      ? input.prevStateGroup
      : statusToStateGroup(status);
  }

  const isDoneNow = status === 'done' || stateGroup === 'completed';
  let completedAt: string | null;
  if (!isDoneNow) {
    completedAt = null;
  } else if (input.nextCompletedAt !== undefined) {
    completedAt = input.nextCompletedAt;
  } else if (input.prevStatus === 'done' && input.prevCompletedAt) {
    completedAt = input.prevCompletedAt;
  } else {
    completedAt = input.nowStr;
  }

  return {
    status,
    state_group: stateGroup,
    completed_at: completedAt,
  };
}

export interface MacroCalendarEvent {
  id: string;
  kind: 'booking' | 'task';
  title: string;
  start_time: string;
  end_time: string;
  status: string;
  owner_label: string;
  attendee_label?: string | undefined;
  href: string;
  source_id: string;
  priority?: MacroTaskPriority | undefined;
  meeting_url?: string | undefined;
  pool_id?: string | null | undefined;
}

export interface MacroCalendarFeed {
  events: MacroCalendarEvent[];
  bookings: BookingRecord[];
  pools: SchedulingPoolRecord[];
  scheduled_tasks: MacroTask[];
}

export interface MacroReferenceItem {
  source_kind: 'chat' | 'doc' | 'task';
  source_id: string;
  title: string;
  snippet: string;
  href: string;
  author_name: string;
  occurred_at: string;
}

export interface WorkspaceDocComment {
  id: string;
  tenant_id: string;
  doc_id: string;
  quote_excerpt: string;
  body: string;
  author_name: string;
  author_email: string;
  resolved: boolean;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export type WorkspaceSavedViewKind = 'tasks' | 'inbox' | 'docs';

export interface WorkspaceSavedViewFilters {
  assignee?: string | null | undefined;
  priority?: string | null | undefined;
  status?: string | null | undefined;
  due_window?: 'all' | 'due_soon' | 'overdue' | null | undefined;
  layout?: 'list' | 'kanban' | 'timeline' | null | undefined;
}

export interface WorkspaceSavedView {
  id: string;
  tenant_id: string;
  kind: WorkspaceSavedViewKind;
  name: string;
  shared: boolean;
  owner_user_id: string;
  owner_email: string;
  owner_name: string;
  filters: WorkspaceSavedViewFilters;
  resolved_assignee_email?: string | null | undefined;
  created_at: string;
  updated_at: string;
}

type EdgeExtCollection = 'doc_comments' | 'saved_views';

async function listEdgeExtRecords<T>(
  d1: D1Database,
  tenantId: string,
  collection: EdgeExtCollection,
): Promise<T[]> {
  const { results } = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? ORDER BY created_at ASC, id ASC',
    )
    .bind(tenantId, collection)
    .all<{ data_json: string }>();
  return results.map((row) => JSON.parse(row.data_json) as T);
}

async function getEdgeExtRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: EdgeExtCollection,
  id: string,
): Promise<T | null> {
  const row = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?',
    )
    .bind(tenantId, collection, id)
    .first<{ data_json: string }>();
  return row ? (JSON.parse(row.data_json) as T) : null;
}

async function putEdgeExtRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: EdgeExtCollection,
  id: string,
  data: T,
  opts: { isSample?: boolean; createdAt: string; updatedAt: string },
): Promise<T> {
  await d1
    .prepare(
      `INSERT INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, collection, id)
       DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
    )
    .bind(
      tenantId,
      collection,
      id,
      JSON.stringify(data),
      opts.isSample ? 1 : 0,
      opts.createdAt,
      opts.updatedAt,
    )
    .run();
  return data;
}

async function deleteEdgeExtRecord(
  d1: D1Database,
  tenantId: string,
  collection: EdgeExtCollection,
  id: string,
): Promise<boolean> {
  const res = await d1
    .prepare('DELETE FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?')
    .bind(tenantId, collection, id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

async function seedDefaultDocCommentsOnce(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  const flag = await d1
    .prepare('SELECT value FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ?')
    .bind(tenantId, '_doc_comments_seeded_v1')
    .first<{ value: string }>();
  if (flag?.value === '1') return;

  const ts = (minutesAgo: number) => nowIso(nowMs - minutesAgo * 60_000);
  const sampleComments: WorkspaceDocComment[] = [
    {
      id: 'dcm_seed_briefing_01',
      tenant_id: tenantId,
      doc_id: 'doc_enterprise_briefing',
      quote_excerpt: 'verifiable approval trails and GDPR erasure compliance',
      body: 'Spendesk InfoSec specifically asked to see the SHA-256 execution receipt format before signing. Let us link the live Elephant Sign sample room here.',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      resolved: false,
      resolved_by: null,
      resolved_at: null,
      created_at: ts(65),
      updated_at: ts(65),
    },
    {
      id: 'dcm_seed_briefing_02',
      tenant_id: tenantId,
      doc_id: 'doc_enterprise_briefing',
      quote_excerpt: 'Six-week pilot milestones',
      body: 'Confirmed with Yanez that Week 1 covers VPC topology sign-off and Week 6 closes with full team handoff.',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      resolved: true,
      resolved_by: 'Tony Walteur',
      resolved_at: ts(30),
      created_at: ts(110),
      updated_at: ts(30),
    },
  ];

  for (const comment of sampleComments) {
    await d1
      .prepare(
        `INSERT OR IGNORE INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        tenantId,
        'doc_comments',
        comment.id,
        JSON.stringify(comment),
        comment.created_at,
        comment.updated_at,
      )
      .run();
  }

  await d1
    .prepare(
      'INSERT INTO _gtm_edge_meta (tenant_id, key, value) VALUES (?, ?, ?) ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value',
    )
    .bind(tenantId, '_doc_comments_seeded_v1', '1')
    .run();
}

function resolveSavedViewForViewer(
  view: WorkspaceSavedView,
  user: StaffUser,
): WorkspaceSavedView {
  const assignee = view.filters.assignee;
  const resolved =
    assignee === 'me'
      ? user.email
      : typeof assignee === 'string' && assignee !== 'all' && assignee.trim().length > 0
        ? assignee.trim()
        : null;
  return {
    ...view,
    resolved_assignee_email: resolved,
  };
}

function sanitizeSavedViewFilters(raw: unknown): WorkspaceSavedViewFilters {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const due =
    obj.due_window === 'due_soon' || obj.due_window === 'overdue' || obj.due_window === 'all'
      ? obj.due_window
      : null;
  const layout =
    obj.layout === 'list' || obj.layout === 'kanban' || obj.layout === 'timeline'
      ? obj.layout
      : null;
  return {
    assignee: typeof obj.assignee === 'string' ? obj.assignee.trim().slice(0, 160) : null,
    priority: typeof obj.priority === 'string' ? obj.priority.trim().slice(0, 32) : null,
    status: typeof obj.status === 'string' ? obj.status.trim().slice(0, 32) : null,
    due_window: due,
    layout,
  };
}

const FOUNDER_EMAILS = [
  'tony.walteur@gmail.com',
  'vincent.maquis@gmail.com',
  'yanezsondagur@gmail.com',
];

const FOUNDER_DIRECTORY: Record<string, string> = {
  'tony.walteur@gmail.com': 'Tony Walteur',
  'vincent.maquis@gmail.com': 'Vincent Maquis',
  'yanezsondagur@gmail.com': 'Yanez Sondagur',
};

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

function displayNameForUser(user: StaffUser): string {
  if (user.name && user.name.trim()) return user.name.trim();
  const mapped = FOUNDER_DIRECTORY[user.email.toLowerCase()];
  if (mapped) return mapped;
  return user.email.split('@')[0] || user.email;
}

function slugifyChannelName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'channel';
}

function sanitizeMentions(raw: unknown): MacroMention[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<MacroMentionKind>([
    'company',
    'contact',
    'deal',
    'channel',
    'doc',
    'task',
    'envelope',
    'landing',
    'video',
    'agent',
  ]);
  const out: MacroMention[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = typeof rec.kind === 'string' && validKinds.has(rec.kind as MacroMentionKind)
      ? (rec.kind as MacroMentionKind)
      : null;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const href = typeof rec.href === 'string' ? rec.href.trim() : '';
    if (!kind || !id || !label || !href) continue;
    out.push({
      kind,
      id,
      label,
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle.trim() : undefined,
      href,
    });
  }
  return out;
}

function sanitizeAttachments(raw: unknown): MacroAttachment[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<MacroAttachment['kind']>([
    'link',
    'file',
    'video',
    'envelope',
    'landing',
  ]);
  const out: MacroAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = typeof rec.kind === 'string' && validKinds.has(rec.kind as MacroAttachment['kind'])
      ? (rec.kind as MacroAttachment['kind'])
      : 'link';
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const href = typeof rec.href === 'string' ? rec.href.trim() : '';
    if (!label || !href) continue;
    out.push({ kind, label, href });
  }
  return out;
}

function formatMoneyUsd(amountMinor: number): string {
  return `$${Math.round(amountMinor / 100).toLocaleString('en-US')}`;
}

function stripEmDashes(text: string): string {
  return text.replace(/\u2014/g, ' - ').replace(/\u2013/g, '-');
}

function extractAiText(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.response === 'string' && obj.response.trim()) return obj.response.trim();
    if (typeof obj.result === 'string' && obj.result.trim()) return obj.result.trim();
    if (Array.isArray(obj.choices)) {
      const first = obj.choices[0] as Record<string, unknown> | undefined;
      const msg = first?.message as Record<string, unknown> | undefined;
      if (typeof msg?.content === 'string' && msg.content.trim()) return msg.content.trim();
    }
  }
  return null;
}

async function runEdgeAiText(
  ai: MacroAiRunner | undefined,
  systemPrompt: string,
  userPrompt: string,
  circuitCtx?: { d1: D1Database; tenantId: string; nowMs: number },
): Promise<string | null> {
  if (!ai) return null;
  if (circuitCtx) {
    const check = await checkProviderCircuit(
      circuitCtx.d1,
      circuitCtx.tenantId,
      'workers_ai',
      circuitCtx.nowMs,
    );
    if (check.open) return null;
  }
  try {
    const runner = ai as WorkersAiRunner;
    const raw = await runner.run(WORKERS_AI_DRAFT_MODEL, {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 420,
      temperature: 0.35,
    });
    const text = extractAiText(raw);
    if (circuitCtx) {
      await recordProviderOutcome(
        circuitCtx.d1,
        circuitCtx.tenantId,
        'workers_ai',
        true,
        WORKERS_AI_DRAFT_MODEL,
        circuitCtx.nowMs,
      );
    }
    return text ? stripEmDashes(text) : null;
  } catch (err) {
    if (circuitCtx) {
      await recordProviderOutcome(
        circuitCtx.d1,
        circuitCtx.tenantId,
        'workers_ai',
        false,
        err instanceof Error ? err.message : String(err),
        circuitCtx.nowMs,
      );
    }
    return null;
  }
}

async function gatherWorkspaceSnapshot(d1: D1Database, tenantId: string) {
  const [companies, contacts, deals, envelopes, landings, docs, tasks] = await Promise.all([
    listRecords<CompanyRecord>(d1, tenantId, 'companies'),
    listRecords<ContactRecord>(d1, tenantId, 'contacts'),
    listRecords<DealRecord>(d1, tenantId, 'deals'),
    listRecords<Record<string, unknown>>(d1, tenantId, 'sign_envelopes'),
    listRecords<Record<string, unknown>>(d1, tenantId, 'studio_landings'),
    listRecords<MacroDoc>(d1, tenantId, 'workspace_docs'),
    listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
  ]);
  return {
    companies: companies.filter((c) => !c.hidden),
    contacts: contacts.filter((c) => !c.hidden),
    deals,
    envelopes,
    landings,
    docs,
    tasks,
  };
}

function buildGroundedChatReply(
  prompt: string,
  channelName: string,
  snapshot: Awaited<ReturnType<typeof gatherWorkspaceSnapshot>>,
): { body: string; mentions: MacroMention[] } {
  const q = prompt.toLowerCase();
  const totalPipelineMinor = snapshot.deals.reduce((sum, d) => sum + d.amount_minor, 0);
  const topDeals = [...snapshot.deals]
    .sort((a, b) => b.amount_minor - a.amount_minor)
    .slice(0, 3);
  const matchedDeal = snapshot.deals.find(
    (d) =>
      q.includes(d.title.toLowerCase()) ||
      snapshot.companies.some(
        (co) => co.id === d.company_id && q.includes(co.name.toLowerCase()),
      ),
  );

  const openTasks = snapshot.tasks.filter((t) => t.status !== 'done');
  const mentions: MacroMention[] = [];

  if (matchedDeal) {
    const co = snapshot.companies.find((c) => c.id === matchedDeal.company_id);
    const ct = snapshot.contacts.find((c) => c.id === matchedDeal.primary_contact_id);
    mentions.push({
      kind: 'deal',
      id: matchedDeal.id,
      label: matchedDeal.title,
      subtitle: `${formatMoneyUsd(matchedDeal.amount_minor)} | ${matchedDeal.stage}`,
      href: `/gtm/crm?deal=${encodeURIComponent(matchedDeal.id)}`,
    });
    if (co) {
      mentions.push({
        kind: 'company',
        id: co.id,
        label: co.name,
        subtitle: `${co.industry} | Fit ${co.fit_score}`,
        href: `/gtm/crm?company=${encodeURIComponent(co.id)}`,
      });
    }
    const body = [
      `Grounded deal brief for ${matchedDeal.title} (${formatMoneyUsd(matchedDeal.amount_minor)}, stage: ${matchedDeal.stage}):`,
      `- Account: ${co ? `${co.name} (${co.industry}, fit ${co.fit_score}/100)` : 'Linked account'}`,
      `- Champion: ${ct ? `${ct.full_name}, ${ct.title} (${ct.primary_email ?? 'email pending'})` : 'Assign primary contact in Contacts & Deals (/gtm/crm)'}`,
      `- Recommended next move: attach a tailored landing page in Landing Pages (/landings), include the Elephant Booking Founders Discovery link (/book/founders-discovery), update Contacts & Deals (/gtm/crm), and stage the mutual agreement in Elephant Sign (/sign).`,
    ].join('\n');
    return { body, mentions };
  }

  for (const deal of topDeals.slice(0, 2)) {
    mentions.push({
      kind: 'deal',
      id: deal.id,
      label: deal.title,
      subtitle: `${formatMoneyUsd(deal.amount_minor)} | ${deal.stage}`,
      href: `/gtm/crm?deal=${encodeURIComponent(deal.id)}`,
    });
  }

  const dealBullets =
    topDeals.length > 0
      ? topDeals
          .map((d) => `- ${d.title}: ${formatMoneyUsd(d.amount_minor)} (${d.stage})`)
          .join('\n')
      : '- No active deals logged yet. Create a deal via C -> New Deal in Contacts & Deals (/gtm/crm).';

  const body = [
    `Elephant AI live synthesis for ${channelName}:`,
    `Active pipeline in Contacts & Deals (/gtm/crm) stands at ${formatMoneyUsd(totalPipelineMinor)} across ${snapshot.deals.length} deals, with ${openTasks.length} open Tasks and ${snapshot.envelopes.length} Elephant Sign (/sign) envelopes tracked.`,
    dealBullets,
    `Suggested action: press \\ to split Contacts & Deals (/gtm/crm) beside this thread, publish a tailored deck in Landing Pages (/landings), stage agreements in Elephant Sign (/sign), or open Elephant AI (/gtm/agent) to route signed Rain skills for your next sequence.`,
  ].join('\n');

  return { body, mentions };
}

function buildGroundedDocBlock(
  prompt: string,
  doc: MacroDoc,
  snapshot: Awaited<ReturnType<typeof gatherWorkspaceSnapshot>>,
): string {
  const totalPipelineMinor = snapshot.deals.reduce((sum, d) => sum + d.amount_minor, 0);
  const topDeals = [...snapshot.deals]
    .sort((a, b) => b.amount_minor - a.amount_minor)
    .slice(0, 3);
  const topContacts = snapshot.contacts.slice(0, 3);

  const lines = [
    `### Elephant AI Synthesis: ${prompt}`,
    '',
    `Grounded in live Elephant workspace state for **${doc.title}**:`,
    '',
    `- **Pipeline Coverage (Contacts & Deals):** ${formatMoneyUsd(totalPipelineMinor)} across ${snapshot.deals.length} active deals`,
    ...topDeals.map(
      (d) => `- **Priority Deal:** ${d.title} (${formatMoneyUsd(d.amount_minor)}, stage \`${d.stage}\`)`,
    ),
    ...(topContacts.length > 0
      ? [
          `- **Key Champions:** ${topContacts.map((c) => `${c.full_name} (${c.title})`).join(', ')}`,
        ]
      : []),
    '- **Execution Checklist:**',
    '  - [ ] Verify latest buyer observation citations before sending outreach',
    '  - [ ] Attach live Elephant Booking link (`/book/founders-discovery`) and Landing Pages (`/landings`) proof reel',
    '  - [ ] Prepare mutual agreement in Elephant Sign (`/sign`) for 1-click closing',
  ];
  return lines.join('\n');
}

function weekdayIsoInCurrentWeek(
  baseMs: number,
  weekdayIndex0To4: number,
  hourUtc: number,
  minuteUtc = 0,
): string {
  const d = new Date(baseMs);
  const utcDay = d.getUTCDay();
  const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
  d.setUTCDate(d.getUTCDate() + diffToMonday + weekdayIndex0To4);
  d.setUTCHours(hourUtc, minuteUtc, 0, 0);
  return d.toISOString();
}

function dateOnlyAtOffset(baseMs: number, dayOffset: number): string {
  const d = new Date(baseMs);
  d.setUTCDate(d.getUTCDate() + dayOffset);
  return d.toISOString().slice(0, 10);
}

/**
 * Seeds the collaborative Elephant OS workspace (5 channels, 3 founder DMs, threaded messages
 * with curved-spine replies & structured mentions, 5 rich Docs, and 8 Tasks with
 * 4 workweek calendar time-blocks). Idempotent: exits immediately when channels already exist
 * unless `opts.mergeMissing` is true (used once during non-destructive v6 upgrades).
 */
export async function seedMacroWorkspace(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  opts?: { mergeMissing?: boolean },
): Promise<void> {
  const existingChannels = await listRecords<MacroChannel>(d1, tenantId, 'channels');
  if (!opts?.mergeMissing && existingChannels.length > 0) return;

  const ts = (minutesAgo: number) => nowIso(nowMs - minutesAgo * 60_000);

  const channels: MacroChannel[] = [
    {
      id: 'chan_general',
      tenant_id: tenantId,
      slug: 'general',
      name: '#general',
      kind: 'channel',
      topic: 'Rain founders daily rhythm and product wins',
      member_emails: FOUNDER_EMAILS,
      pinned: true,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(420),
      updated_at: ts(18),
    },
    {
      id: 'chan_outbound',
      tenant_id: tenantId,
      slug: 'gtm-outbound',
      name: '#gtm-outbound',
      kind: 'channel',
      topic: 'LinkedIn Autopilot, sequences, and warm buyer outreach',
      member_emails: FOUNDER_EMAILS,
      pinned: true,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(415),
      updated_at: ts(14),
    },
    {
      id: 'chan_deals',
      tenant_id: tenantId,
      slug: 'deals',
      name: '#deals',
      kind: 'channel',
      topic: 'Active enterprise pipeline, briefings, and contract reviews',
      member_emails: FOUNDER_EMAILS,
      pinned: true,
      created_by: 'vincent.maquis@gmail.com',
      created_at: ts(410),
      updated_at: ts(8),
    },
    {
      id: 'chan_wins',
      tenant_id: tenantId,
      slug: 'wins',
      name: '#wins',
      kind: 'channel',
      topic: 'Signed agreements, booked demos, and closed-won celebrations',
      member_emails: FOUNDER_EMAILS,
      pinned: false,
      created_by: 'yanezsondagur@gmail.com',
      created_at: ts(405),
      updated_at: ts(22),
    },
    {
      id: 'chan_skills',
      tenant_id: tenantId,
      slug: 'rain-skills',
      name: '#rain-skills',
      kind: 'channel',
      topic: 'Rain playbooks and Elephant AI prompt craft',
      member_emails: FOUNDER_EMAILS,
      pinned: false,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(400),
      updated_at: ts(28),
    },
    {
      id: 'dm_tony_vincent',
      tenant_id: tenantId,
      slug: 'dm-vincent',
      name: 'Vincent Maquis',
      kind: 'dm',
      topic: 'Direct message',
      member_emails: ['tony.walteur@gmail.com', 'vincent.maquis@gmail.com'],
      pinned: false,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(390),
      updated_at: ts(40),
    },
    {
      id: 'dm_tony_yanez',
      tenant_id: tenantId,
      slug: 'dm-yanez',
      name: 'Yanez Sondagur',
      kind: 'dm',
      topic: 'Direct message',
      member_emails: ['tony.walteur@gmail.com', 'yanezsondagur@gmail.com'],
      pinned: false,
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(385),
      updated_at: ts(48),
    },
    {
      id: 'dm_selix',
      tenant_id: tenantId,
      slug: 'dm-elephant-ai',
      name: 'Elephant AI',
      kind: 'dm',
      topic: 'Direct AI copilot thread powered by Local GPU & Edge AI',
      member_emails: FOUNDER_EMAILS,
      pinned: true,
      created_by: 'ai@elephant.rain',
      created_at: ts(380),
      updated_at: ts(6),
    },
  ];

  const messages: MacroChannelMessage[] = [
    // #deals - active enterprise threads with inline spines
    {
      id: 'msg_deals_spendesk_root',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: null,
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Thomas Mercier reviewed our security brief for @Spendesk EMEA RevOps & Approval Governance ($96k). Procurement asked for the Pilot & GDPR DPA envelope today so we can lock Q2 signature.',
      mentions: [
        {
          kind: 'deal',
          id: 'deal_sample_spendesk',
          label: 'Spendesk EMEA RevOps & Approval Governance',
          subtitle: '$96,000 | proposal',
          href: '/gtm/crm?deal=deal_sample_spendesk',
        },
        {
          kind: 'company',
          id: 'co_sample_spendesk',
          label: 'Spendesk',
          subtitle: 'FinTech | Fit 88',
          href: '/gtm/crm?company=co_sample_spendesk',
        },
        {
          kind: 'envelope',
          id: 'env_spendesk_dpa',
          label: 'Rain x Spendesk Enterprise Pilot & DPA',
          subtitle: 'Elephant Sign | sent',
          href: '/sign?envelope=env_spendesk_dpa',
        },
      ],
      reactions: [
        { emoji: '🔥', users: ['Tony Walteur', 'Vincent Maquis'] },
        { emoji: '⚡', users: ['Tony Walteur'] },
      ],
      attachments: [
        {
          kind: 'envelope',
          label: 'Open Spendesk Pilot & DPA in Elephant Sign',
          href: '/sign?envelope=env_spendesk_dpa',
        },
      ],
      converted_task_id: 'task_spendesk_msa',
      created_at: ts(92),
      updated_at: ts(92),
    },
    {
      id: 'msg_deals_spendesk_r1',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: 'msg_deals_spendesk_root',
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Nice momentum. Let us split Elephant Sign beside this channel, attach the Spendesk bespoke landing page with the compliance reel, and send the signing link before 16:00 CET.',
      mentions: [
        {
          kind: 'landing',
          id: 'land_spendesk_exec',
          label: 'Spendesk Executive Briefing Page',
          subtitle: 'Landing Pages',
          href: '/landings',
        },
      ],
      reactions: [{ emoji: '✅', users: ['Yanez Sondagur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(84),
      updated_at: ts(84),
    },
    {
      id: 'msg_deals_spendesk_r2',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: 'msg_deals_spendesk_root',
      author_id: 'ai@elephant.rain',
      author_name: 'Elephant AI',
      author_email: 'ai@elephant.rain',
      author_role: 'ai',
      body: 'Checked Spendesk observation log: finance and procurement require verifiable approval trails. Highlighted the audit chain verification and GDPR erasure & compliance section in the Enterprise AI Briefing Template.',
      mentions: [
        {
          kind: 'doc',
          id: 'doc_enterprise_briefing',
          label: 'Enterprise AI Briefing Template',
          subtitle: 'Deal Craft',
          href: '/docs?doc=doc_enterprise_briefing',
        },
      ],
      reactions: [{ emoji: '👏', users: ['Yanez Sondagur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(79),
      updated_at: ts(79),
    },
    {
      id: 'msg_deals_alan_root',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: null,
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Camille Laurent at @Alan replied positively to our Paris enterprise proof workflow. Moving @Alan Multi-Country Commercial Proof Hub ($78k) into discovery prep for Tuesday afternoon CET.',
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_alan',
          label: 'Alan',
          subtitle: 'InsurTech | Fit 91',
          href: '/gtm/crm?company=co_sample_alan',
        },
        {
          kind: 'deal',
          id: 'deal_sample_alan',
          label: 'Alan Multi-Country Commercial Proof Hub',
          subtitle: '$78,000 | sql',
          href: '/gtm/crm?deal=deal_sample_alan',
        },
      ],
      reactions: [{ emoji: '🔥', users: ['Tony Walteur', 'Yanez Sondagur'] }],
      attachments: [],
      converted_task_id: 'task_alan_landing',
      created_at: ts(38),
      updated_at: ts(38),
    },
    {
      id: 'msg_deals_alan_r1',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: 'msg_deals_alan_root',
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'I sent Camille our /book/founders-discovery slot link from Unified Inbox and queued a tailored Alan briefing deck in Landing Pages.',
      mentions: [],
      reactions: [{ emoji: '⚡', users: ['Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(19),
      updated_at: ts(19),
    },
    {
      id: 'msg_deals_northwind_root',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: null,
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Clara Lindqvist at @Northwind Cloud just replied on LinkedIn asking for Thursday 14:00 CET to walk through their Q3 sovereign cloud compliance signoff. Linked @Northwind Cloud: 6-Week Sovereign AI Proposal and staged the EUR 145k Order Form in Elephant Sign.',
      mentions: [
        {
          kind: 'company',
          id: 'cmp_northwind',
          label: 'Northwind Cloud',
          subtitle: 'Sovereign Cloud Infrastructure | Fit 95',
          href: '/gtm/crm?company=cmp_northwind',
        },
        {
          kind: 'doc',
          id: 'doc_northwind_proposal',
          label: 'Northwind Cloud: 6-Week Sovereign AI Proposal',
          subtitle: 'Deal Craft',
          href: '/docs?doc=doc_northwind_proposal',
        },
        {
          kind: 'envelope',
          id: 'env_northwind_order',
          label: 'Rain x Northwind Cloud Enterprise Order Form',
          subtitle: 'Elephant Sign | sent',
          href: '/sign?envelope=env_northwind_order',
        },
      ],
      reactions: [
        { emoji: '🚀', users: ['Vincent Maquis', 'Yanez Sondagur'] },
        { emoji: '🔥', users: ['Tony Walteur', 'Vincent Maquis'] },
      ],
      attachments: [
        {
          kind: 'landing',
          label: 'Northwind Cloud Microsite (/p/rain-northwind-cloud)',
          href: '/p/rain-northwind-cloud',
        },
      ],
      converted_task_id: 'task_northwind_order_close',
      created_at: ts(16),
      updated_at: ts(16),
    },
    {
      id: 'msg_deals_northwind_r1',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: 'msg_deals_northwind_root',
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Locked Thursday 13:00 UTC (14:00 CET) on our shared Calendar and verified their /p/rain-northwind-cloud briefing page loads cleanly with the live signing link.',
      mentions: [],
      reactions: [{ emoji: '✅', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(12),
      updated_at: ts(12),
    },
    {
      id: 'msg_deals_northwind_r2',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: 'msg_deals_northwind_root',
      author_id: 'ai@elephant.rain',
      author_name: 'Elephant AI',
      author_email: 'ai@elephant.rain',
      author_role: 'ai',
      body: 'Synced Clara Lindqvist reply into Unified Inbox (intent: interested, confidence 97%). Ready to open the Northwind Cloud Order Form (/esign/rain_northwind_order_demo_2026) directly during Thursday call.',
      mentions: [
        {
          kind: 'deal',
          id: 'deal_northwind_sov',
          label: 'Northwind Cloud 6-Week Sovereign AI Rollout',
          subtitle: 'EUR 145,000 | proposal',
          href: '/gtm/crm?deal=deal_northwind_sov',
        },
      ],
      reactions: [{ emoji: '⚡', users: ['Tony Walteur', 'Yanez Sondagur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(9),
      updated_at: ts(9),
    },
    {
      id: 'msg_deals_helios_root',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: null,
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Elena Rostova (CTO at @Helios Grid) referred us directly to Henrik Lind, their Head of Security, to review our zero-cookie browser relay ahead of the EUR 210k transformation MSA.',
      mentions: [
        {
          kind: 'company',
          id: 'cmp_helios',
          label: 'Helios Grid',
          subtitle: 'CleanTech Energy Platforms | Fit 89',
          href: '/gtm/crm?company=cmp_helios',
        },
        {
          kind: 'envelope',
          id: 'env_helios_msa',
          label: 'Rain Advisory Master Services Agreement (Helios Grid)',
          subtitle: 'Elephant Sign | draft',
          href: '/sign?envelope=env_helios_msa',
        },
      ],
      reactions: [{ emoji: '⚡', users: ['Tony Walteur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(11),
      updated_at: ts(11),
    },
    {
      id: 'msg_deals_helios_r1',
      tenant_id: tenantId,
      channel_id: 'chan_deals',
      parent_id: 'msg_deals_helios_root',
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Awesome referral. Let us answer Henrik straight from Unified Inbox with the tenant isolation diagram and finalize the Helios Grid MSA clauses in Elephant Sign.',
      mentions: [],
      reactions: [{ emoji: '✅', users: ['Yanez Sondagur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(8),
      updated_at: ts(8),
    },

    // #gtm-outbound - LinkedIn Sync + approvals + Rainmakers Cohort 01
    {
      id: 'msg_outbound_aria_root',
      tenant_id: tenantId,
      channel_id: 'chan_outbound',
      parent_id: null,
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Elephant LinkedIn Sync paired 14 high-fit EMEA FinTech profiles under safe daily warmup pacing. Two drafts for @Qonto (Claire Moreau) are waiting in the approval queue with 100% Humanizer pass.',
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_qonto',
          label: 'Qonto',
          subtitle: 'FinTech | Fit 94',
          href: '/gtm/crm?company=co_sample_qonto',
        },
        {
          kind: 'doc',
          id: 'doc_aria_safety',
          label: 'LinkedIn Sync & Autopilot Safety Policy',
          subtitle: 'Guardrails',
          href: '/docs?doc=doc_aria_safety',
        },
      ],
      reactions: [
        { emoji: '✅', users: ['Vincent Maquis', 'Yanez Sondagur'] },
        { emoji: '🔥', users: ['Tony Walteur'] },
      ],
      attachments: [],
      converted_task_id: 'task_approve_qonto_drafts',
      created_at: ts(65),
      updated_at: ts(65),
    },
    {
      id: 'msg_outbound_aria_r1',
      tenant_id: tenantId,
      channel_id: 'chan_outbound',
      parent_id: 'msg_outbound_aria_root',
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Reviewed the Qonto observation quote on multi-country RevOps hiring. Approving the email step now and keeping LinkedIn DM on assisted-manual cadence.',
      mentions: [],
      reactions: [{ emoji: '👏', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(52),
      updated_at: ts(52),
    },
    {
      id: 'msg_outbound_aria_r2',
      tenant_id: tenantId,
      channel_id: 'chan_outbound',
      parent_id: 'msg_outbound_aria_root',
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Also tagged @Payhawk in the GDPR objection sequence after Hannah asked about tenant SQLite isolation. Let us pair it with the 90-second architecture proof video.',
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_payhawk',
          label: 'Payhawk',
          subtitle: 'FinTech | Fit 86',
          href: '/gtm/crm?company=co_sample_payhawk',
        },
      ],
      reactions: [{ emoji: '⚡', users: ['Tony Walteur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(33),
      updated_at: ts(33),
    },
    {
      id: 'msg_outbound_cohort_root',
      tenant_id: tenantId,
      channel_id: 'chan_outbound',
      parent_id: null,
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Rainmakers Cohort 01: Expert Creator Invite is live in LinkedIn Autopilot (`review_first` mode). Camille Laurent at @Alan already replied positively to co-author an InsurTech skill, and automatic DM-to-Invite fallback handled Marcus Vance and Soren Lindholm cleanly.',
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_alan',
          label: 'Alan',
          subtitle: 'InsurTech | Fit 91',
          href: '/gtm/crm?company=co_sample_alan',
        },
      ],
      reactions: [
        { emoji: '🔥', users: ['Tony Walteur', 'Yanez Sondagur'] },
        { emoji: '✅', users: ['Tony Walteur'] },
      ],
      attachments: [
        {
          kind: 'landing',
          label: 'Rainmakers Cohort 01 Brief (/p/rain-rainmakers-cohort-01)',
          href: '/p/rain-rainmakers-cohort-01',
        },
      ],
      converted_task_id: null,
      created_at: ts(18),
      updated_at: ts(18),
    },
    {
      id: 'msg_outbound_cohort_r1',
      tenant_id: tenantId,
      channel_id: 'chan_outbound',
      parent_id: 'msg_outbound_cohort_root',
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Zero manual copy-pasting and full daily cap telemetry. Let us review Elena Rostova step 3 draft tomorrow morning before releasing.',
      mentions: [],
      reactions: [{ emoji: '👏', users: ['Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(14),
      updated_at: ts(14),
    },

    // #general - founders daily rhythm
    {
      id: 'msg_general_rhythm_root',
      tenant_id: tenantId,
      channel_id: 'chan_general',
      parent_id: null,
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Morning team. Elephant OS is live across Chat, Docs, Tasks, Calendar, Contacts & Deals, Landing Pages, and Elephant Sign. Press \\ anytime to tile two workspaces side by side or C to create anything instantly.',
      mentions: [
        {
          kind: 'doc',
          id: 'doc_founder_cadence',
          label: 'Founder Weekly Operating Cadence',
          subtitle: 'Operations',
          href: '/docs?doc=doc_founder_cadence',
        },
      ],
      reactions: [
        { emoji: '🔥', users: ['Tony Walteur', 'Vincent Maquis', 'Yanez Sondagur'] },
        { emoji: '👏', users: ['Vincent Maquis'] },
      ],
      attachments: [],
      converted_task_id: null,
      created_at: ts(140),
      updated_at: ts(140),
    },
    {
      id: 'msg_general_rhythm_r1',
      tenant_id: tenantId,
      channel_id: 'chan_general',
      parent_id: 'msg_general_rhythm_root',
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Having #deals on the left and Contacts & Deals Pipeline on the right cuts context switching to zero. Ready for our 10:00 founder standup.',
      mentions: [],
      reactions: [{ emoji: '✅', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(125),
      updated_at: ts(125),
    },
    {
      id: 'msg_general_v6_root',
      tenant_id: tenantId,
      channel_id: 'chan_general',
      parent_id: null,
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Weekly board pulse: every Kanban stage from New to Won is populated across FinTech, Sovereign Cloud, CleanTech, and Logistics. Four prospect discovery calls and four deep-work closing blocks are live on /calendar this week.',
      mentions: [
        {
          kind: 'doc',
          id: 'doc_northwind_proposal',
          label: 'Northwind Cloud: 6-Week Sovereign AI Proposal',
          subtitle: 'Deal Craft',
          href: '/docs?doc=doc_northwind_proposal',
        },
      ],
      reactions: [{ emoji: '🚀', users: ['Tony Walteur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(24),
      updated_at: ts(24),
    },
    {
      id: 'msg_general_v6_r1',
      tenant_id: tenantId,
      channel_id: 'chan_general',
      parent_id: 'msg_general_v6_root',
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Let us keep Thursday afternoon clear for the Northwind Cloud architecture walk-through and Spendesk DPA countersignature.',
      mentions: [],
      reactions: [{ emoji: '✅', users: ['Yanez Sondagur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(18),
      updated_at: ts(18),
    },

    // #wins - booked meetings & signed deals
    {
      id: 'msg_wins_qonto_root',
      tenant_id: tenantId,
      channel_id: 'chan_wins',
      parent_id: null,
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Booked discovery call with Julien Delacroix (Head of Enterprise Sales at @Qonto) through /book/founders-discovery! Deal @Qonto Pan-European Enterprise Outbound ($62k) moved cleanly to meeting_booked.',
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_qonto',
          label: 'Qonto',
          subtitle: 'FinTech | Fit 94',
          href: '/gtm/crm?company=co_sample_qonto',
        },
        {
          kind: 'deal',
          id: 'deal_sample_qonto',
          label: 'Qonto Pan-European Enterprise Outbound',
          subtitle: '$62,000 | meeting_booked',
          href: '/gtm/crm?deal=deal_sample_qonto',
        },
      ],
      reactions: [
        { emoji: '🔥', users: ['Tony Walteur', 'Yanez Sondagur'] },
        { emoji: '👏', users: ['Tony Walteur', 'Vincent Maquis', 'Yanez Sondagur'] },
      ],
      attachments: [],
      converted_task_id: null,
      created_at: ts(110),
      updated_at: ts(110),
    },
    {
      id: 'msg_wins_qonto_r1',
      tenant_id: tenantId,
      channel_id: 'chan_wins',
      parent_id: 'msg_wins_qonto_root',
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Huge win. Let us send Julien the Qonto screening reel right before the call so he sees the proof room live.',
      mentions: [],
      reactions: [{ emoji: '⚡', users: ['Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(98),
      updated_at: ts(98),
    },
    {
      id: 'msg_wins_veridian_root',
      tenant_id: tenantId,
      channel_id: 'chan_wins',
      parent_id: null,
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Closed-Won & Sealed! @Veridian Logistics General Counsel countersigned @Rain x Veridian Logistics Mutual NDA in Elephant Sign with a verified SHA-256 certificate, locking EUR 82,000 Phase 1 freight telemetry rollout.',
      mentions: [
        {
          kind: 'company',
          id: 'cmp_veridian',
          label: 'Veridian Logistics',
          subtitle: 'Enterprise Logistics | Fit 87',
          href: '/gtm/crm?company=cmp_veridian',
        },
        {
          kind: 'envelope',
          id: 'env_veridian_nda',
          label: 'Rain x Veridian Logistics Mutual NDA',
          subtitle: 'Elephant Sign | signed',
          href: '/sign?envelope=env_veridian_nda',
        },
        {
          kind: 'deal',
          id: 'deal_veridian_won',
          label: 'Veridian Logistics European Telemetry & NDA Rollout',
          subtitle: 'EUR 82,000 | won',
          href: '/gtm/crm?deal=deal_veridian_won',
        },
      ],
      reactions: [
        { emoji: '🎉', users: ['Tony Walteur', 'Vincent Maquis', 'Yanez Sondagur'] },
        { emoji: '🔥', users: ['Tony Walteur', 'Vincent Maquis'] },
      ],
      attachments: [
        {
          kind: 'envelope',
          label: 'Inspect Veridian SHA-256 Completion Certificate',
          href: '/sign?envelope=env_veridian_nda',
        },
      ],
      converted_task_id: 'task_veridian_nda_closed',
      created_at: ts(32),
      updated_at: ts(32),
    },
    {
      id: 'msg_wins_veridian_r1',
      tenant_id: tenantId,
      channel_id: 'chan_wins',
      parent_id: 'msg_wins_veridian_root',
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Cleanest closing cycle yet. Marcus Vance also confirmed Phase 2 expansion discussions for early Q3 once Rotterdam depot cutover completes.',
      mentions: [],
      reactions: [{ emoji: '👏', users: ['Yanez Sondagur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(22),
      updated_at: ts(22),
    },

    // #rain-skills
    {
      id: 'msg_skills_root',
      tenant_id: tenantId,
      channel_id: 'chan_skills',
      parent_id: null,
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Pinned `rain.elephant.fintech-vertical-playbook@1.0.0` and `rain.elephant.enterprise-objection-handler@1.0.0` into @Rain Q2 Outbound Playbook. Both pass Ed25519 signature verification and zero-AI-cliche lint.',
      mentions: [
        {
          kind: 'doc',
          id: 'doc_q2_outbound',
          label: 'Rain Q2 Outbound Playbook',
          subtitle: 'GTM Playbooks',
          href: '/docs?doc=doc_q2_outbound',
        },
      ],
      reactions: [{ emoji: '✅', users: ['Vincent Maquis', 'Yanez Sondagur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(75),
      updated_at: ts(75),
    },
    {
      id: 'msg_skills_r1',
      tenant_id: tenantId,
      channel_id: 'chan_skills',
      parent_id: 'msg_skills_root',
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Royalty ledger is already tracking $18.40 across FinTech Vertical Playbook, Concise Email Framework, and Enterprise Objection Handler from our Qonto, Alan, and Payhawk threads.',
      mentions: [],
      reactions: [{ emoji: '🔥', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(60),
      updated_at: ts(60),
    },
    {
      id: 'msg_skills_cohort_root',
      tenant_id: tenantId,
      channel_id: 'chan_skills',
      parent_id: null,
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Should we promote our pending GDPR & Human-Approval Proof Block memory candidate into a signed Rain Marketplace skill before Rainmakers Cohort 01 kicks off?',
      mentions: [],
      reactions: [{ emoji: '⚡', users: ['Tony Walteur', 'Vincent Maquis'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(34),
      updated_at: ts(34),
    },
    {
      id: 'msg_skills_cohort_r1',
      tenant_id: tenantId,
      channel_id: 'chan_skills',
      parent_id: 'msg_skills_cohort_root',
      author_id: 'ai@elephant.rain',
      author_name: 'Elephant AI',
      author_email: 'ai@elephant.rain',
      author_role: 'ai',
      body: 'Candidate `memc_sample_emea_gdpr_opener` scored 0.94 evidence and 0.95 task success across Payhawk and Spendesk security reviews. Approve and promote it from Elephant AI Memory to publish with 750 bps creator royalty.',
      mentions: [
        {
          kind: 'agent',
          id: 'elephant_ai',
          label: 'Elephant AI',
          subtitle: 'Memory & Skills',
          href: '/gtm/agent',
        },
      ],
      reactions: [{ emoji: '✅', users: ['Yanez Sondagur', 'Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(28),
      updated_at: ts(28),
    },

    // DMs
    {
      id: 'msg_dm_vincent_1',
      tenant_id: tenantId,
      channel_id: 'dm_tony_vincent',
      parent_id: null,
      author_id: 'vincent.maquis@gmail.com',
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      author_role: 'founder',
      body: 'Can we run a 25-minute review of the Qonto discovery agenda right after lunch? Time-blocked it on the shared calendar.',
      mentions: [],
      reactions: [{ emoji: '✅', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(44),
      updated_at: ts(44),
    },
    {
      id: 'msg_dm_yanez_1',
      tenant_id: tenantId,
      channel_id: 'dm_tony_yanez',
      parent_id: null,
      author_id: 'yanezsondagur@gmail.com',
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      author_role: 'founder',
      body: 'Just refreshed the Spendesk redline notes. Ready to push the final Pilot & DPA envelope in Elephant Sign once you give thumbs up.',
      mentions: [],
      reactions: [{ emoji: '🔥', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(50),
      updated_at: ts(50),
    },
    {
      id: 'msg_dm_selix_1',
      tenant_id: tenantId,
      channel_id: 'dm_selix',
      parent_id: null,
      author_id: 'ai@elephant.rain',
      author_name: 'Elephant AI',
      author_email: 'ai@elephant.rain',
      author_role: 'ai',
      body: 'Ready when you are. Ask me anything about live Contacts & Deals pipeline, Rain skill routing, meeting prep, or type @Elephant inside any channel for a grounded thread reply.',
      mentions: [
        {
          kind: 'agent',
          id: 'elephant_ai',
          label: 'Elephant AI',
          subtitle: 'Rain GTM Copilot',
          href: '/gtm/agent',
        },
      ],
      reactions: [],
      attachments: [],
      converted_task_id: null,
      created_at: ts(15),
      updated_at: ts(15),
    },
    {
      id: 'msg_dm_selix_2',
      tenant_id: tenantId,
      channel_id: 'dm_selix',
      parent_id: null,
      author_id: 'tony.walteur@gmail.com',
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      author_role: 'founder',
      body: 'Give me a 3-bullet morning brief on our highest-leverage closing moves today.',
      mentions: [],
      reactions: [],
      attachments: [],
      converted_task_id: null,
      created_at: ts(8),
      updated_at: ts(8),
    },
    {
      id: 'msg_dm_selix_3',
      tenant_id: tenantId,
      channel_id: 'dm_selix',
      parent_id: 'msg_dm_selix_2',
      author_id: 'ai@elephant.rain',
      author_name: 'Elephant AI',
      author_email: 'ai@elephant.rain',
      author_role: 'ai',
      body: [
        'Top 3 closing priorities grounded in your live workspace:',
        '1. Confirm Thursday 14:00 CET with Clara Lindqvist at Northwind Cloud and walk through the EUR 145k Order Form (`/esign/rain_northwind_order_demo_2026`).',
        '2. Follow up with Thomas Mercier on the sent Spendesk Pilot & GDPR DPA envelope (EUR 96k) ahead of Wednesday procurement signoff.',
        '3. Reply to Elena Rostova referral at Helios Grid (EUR 210k) introducing Henrik Lind with our 2-page zero-egress security architecture brief.',
      ].join('\n'),
      mentions: [
        {
          kind: 'doc',
          id: 'doc_northwind_proposal',
          label: 'Northwind Cloud: 6-Week Sovereign AI Proposal',
          subtitle: 'Deal Craft',
          href: '/docs?doc=doc_northwind_proposal',
        },
        {
          kind: 'envelope',
          id: 'env_spendesk_dpa',
          label: 'Rain x Spendesk Enterprise Pilot & DPA',
          subtitle: 'Elephant Sign | sent',
          href: '/sign?envelope=env_spendesk_dpa',
        },
        {
          kind: 'deal',
          id: 'deal_northwind_sov',
          label: 'Northwind Cloud 6-Week Sovereign AI Rollout',
          subtitle: 'EUR 145,000 | proposal',
          href: '/gtm/crm?deal=deal_northwind_sov',
        },
      ],
      reactions: [{ emoji: '⚡', users: ['Tony Walteur'] }],
      attachments: [],
      converted_task_id: null,
      created_at: ts(6),
      updated_at: ts(6),
    },
  ];

  const docs: MacroDoc[] = [
    {
      id: 'doc_northwind_proposal',
      tenant_id: tenantId,
      title: 'Northwind Cloud: 6-Week Sovereign AI Proposal',
      folder: 'Deal Craft',
      tags: ['northwind', 'sovereign-ai', 'proposal', 'enterprise'],
      content_md: `# Northwind Cloud: 6-Week Sovereign AI Proposal

## Executive Summary
Prepared for **Clara Lindqvist (VP Platform)** and the **@Northwind Cloud** security & commercial steering committee following Stockholm and Frankfurt EU region expansion.
- **Commercial Investment:** EUR 145,000 annual Enterprise subscription (35 seats)
- **Target Go-Live:** 6 weeks from Order Form execution (\`/esign/rain_northwind_order_demo_2026\`)
- **Live Executive Microsite:** \`/p/rain-northwind-cloud\`

## 6-Week Phased Architecture Milestones
| Phase | Window | Deliverables | Exit Gate |
| --- | --- | --- | --- |
| Phase 1 | Weeks 1 to 2 | Sovereign tenant isolation setup, EU data residency verification, RBAC & audit chain validation | CISO signoff |
| Phase 2 | Weeks 3 to 4 | Rain Playbook routing, Contacts & Deals migration, LinkedIn Sync browser relay pairing | 35 operators onboarded |
| Phase 3 | Weeks 5 to 6 | Bespoke account microsites, native Elephant Sign closing rooms, executive ROI telemetry | Production acceptance |

## Security & Data Sovereignty Commitments
- Zero credentials or LinkedIn session cookies stored on third-party servers
- Local GPU inference option with governed Edge AI failover and tamper-evident SHA-256 audit chain
- One-click GDPR erasure with automatic suppression tombstones and eIDAS/ESIGN cryptographic signing certificates

> Next Step: Review Milestone 1 exit criteria during Thursday 14:00 CET architecture session and countersign the Enterprise Order Form.

/prompt Summarize the top 3 security assurances Clara Lindqvist should share with Northwind Cloud procurement.`,
      mentions: [
        {
          kind: 'company',
          id: 'cmp_northwind',
          label: 'Northwind Cloud',
          subtitle: 'Sovereign Cloud Infrastructure | Fit 95',
          href: '/gtm/crm?company=cmp_northwind',
        },
        {
          kind: 'deal',
          id: 'deal_northwind_sov',
          label: 'Northwind Cloud 6-Week Sovereign AI Rollout',
          subtitle: 'EUR 145,000 | proposal',
          href: '/gtm/crm?deal=deal_northwind_sov',
        },
        {
          kind: 'envelope',
          id: 'env_northwind_order',
          label: 'Rain x Northwind Cloud Enterprise Order Form',
          subtitle: 'Elephant Sign | sent',
          href: '/sign?envelope=env_northwind_order',
        },
        {
          kind: 'landing',
          id: 'land_northwind_cloud',
          label: 'Northwind Cloud Executive Microsite',
          subtitle: '/p/rain-northwind-cloud',
          href: '/landings?slug=rain-northwind-cloud',
        },
      ],
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      updated_by: 'Vincent Maquis',
      pinned: true,
      created_at: ts(170),
      updated_at: ts(15),
    },
    {
      id: 'doc_q2_outbound',
      tenant_id: tenantId,
      title: 'Rain Q2 Outbound Playbook',
      folder: 'GTM Playbooks',
      tags: ['outbound', 'rain-skills', 'emea-fintech'],
      content_md: `# Rain Q2 Outbound Playbook

## Core Thesis
Lead every EMEA FinTech and InsurTech conversation with verifiable public account observations, zero AI cliches, and one clear 20-minute booking link (\`/book/founders-discovery\`).

## Pinned Rain Skills
- \`rain.elephant.fintech-vertical-playbook@1.0.0\`
- \`rain.elephant.concise-email-framework@1.0.0\`
- \`rain.elephant.linkedin-human-etiquette@1.0.0\`

## Sequence Cadence
| Day | Channel | Objective | Guardrail |
| --- | --- | --- | --- |
| Day 1 | Email | Cited observation + concise offer | <= 115 words, human review before sending |
| Day 3 | LinkedIn | Peer founder note via Elephant LinkedIn Sync | Safe Autopilot cap <= 15/day |
| Day 6 | Email | Tailored Landing Page + Rain proof reel | Personalized \`/p/:slug\` URL |

> Callout: Always attach at least one verbatim observation URL before queuing approval.

/prompt Summarize our highest-fit Q2 FinTech accounts and recommend this week's top 3 outreach actions.`,
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_qonto',
          label: 'Qonto',
          subtitle: 'FinTech | Fit 94',
          href: '/gtm/crm?company=co_sample_qonto',
        },
        {
          kind: 'company',
          id: 'co_sample_alan',
          label: 'Alan',
          subtitle: 'InsurTech | Fit 91',
          href: '/gtm/crm?company=co_sample_alan',
        },
      ],
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      updated_by: 'Tony Walteur',
      pinned: true,
      created_at: ts(300),
      updated_at: ts(45),
    },
    {
      id: 'doc_enterprise_briefing',
      tenant_id: tenantId,
      title: 'Enterprise AI Briefing Template',
      folder: 'Deal Craft',
      tags: ['enterprise', 'meddpicc', 'closing'],
      content_md: `# Enterprise AI Briefing Template

## 1. Executive Context
- **Account:** Target Enterprise Account
- **Economic Buyer:** CRO / VP Revenue Operations / CISO
- **Trigger Signal:** Multi-country expansion or procurement governance upgrade

## 2. Verified Security & Sovereignty Proof
- Tenant-isolated edge SQLite persistence with cryptographic audit hash chain
- Explicit human approval hashes before any external dispatch
- Local GPU inference support with seamless Edge AI fallback
- One-click GDPR erasure with suppression tombstones

## 3. Closing Bundle Checklist
- [ ] Publish bespoke Landing Page (\`/landings\`) with Rain proof reel
- [ ] Confirm executive walkthrough via \`/book/founders-discovery\`
- [ ] Send Mutual NDA + MSA envelope via Elephant Sign (\`/sign\`)

/prompt Draft a 5-bullet executive briefing tailored for Spendesk procurement and security review.`,
      mentions: [
        {
          kind: 'deal',
          id: 'deal_sample_spendesk',
          label: 'Spendesk EMEA RevOps & Approval Governance',
          subtitle: '$96,000 | proposal',
          href: '/gtm/crm?deal=deal_sample_spendesk',
        },
      ],
      author_name: 'Yanez Sondagur',
      author_email: 'yanezsondagur@gmail.com',
      updated_by: 'Yanez Sondagur',
      pinned: true,
      created_at: ts(260),
      updated_at: ts(60),
    },
    {
      id: 'doc_founder_cadence',
      tenant_id: tenantId,
      title: 'Founder Weekly Operating Cadence',
      folder: 'Operations',
      tags: ['founders', 'cadence', 'elephant-os'],
      content_md: `# Founder Weekly Operating Cadence

## Daily 15-Minute Command Rhythm (09:30 CET)
1. **Inbox & Signals:** Clear Unified Inbox interested replies and objections first.
2. **Approval Queue:** Review and sign pending Email and LinkedIn drafts.
3. **Pipeline Split View:** Open \`#deals\` on the left and Contacts & Deals Pipeline on the right (\`\\\`).
4. **Calendar Blocks:** Time-block top 2 closing tasks directly on the weekly grid.

## Weekly Focus Ownership
- **Tony Walteur:** Product velocity, Elephant AI briefs, enterprise architecture demos.
- **Vincent Maquis:** FinTech discovery calls, Qonto & Alan expansion, Rain skill curation.
- **Yanez Sondagur:** Procurement security packets, Elephant Sign closing, Spendesk MSA.

/prompt Generate today's founder standup priorities from active deals and open tasks.`,
      mentions: [
        {
          kind: 'channel',
          id: 'chan_general',
          label: '#general',
          subtitle: 'Team Chat',
          href: '/chat?channel=chan_general',
        },
      ],
      author_name: 'Vincent Maquis',
      author_email: 'vincent.maquis@gmail.com',
      updated_by: 'Tony Walteur',
      pinned: false,
      created_at: ts(220),
      updated_at: ts(80),
    },
    {
      id: 'doc_aria_safety',
      tenant_id: tenantId,
      title: 'LinkedIn Sync & Autopilot Safety Policy',
      folder: 'Guardrails',
      tags: ['linkedin', 'autopilot', 'deliverability', 'compliance'],
      content_md: `# LinkedIn Sync & Autopilot Safety Policy

## Assisted-Manual & Autopilot Operating Rules
- Every LinkedIn invite, sequence touch, and DM respects explicit founder consent and human-approved pacing.
- Long-lived \`elbr_\` Bearer tokens for Elephant LinkedIn Sync are stored strictly as SHA-256 hashes server-side.
- Automatic DM-to-Invite fallback engages whenever a prospect is not yet a 1st-degree connection.

## Daily Velocity Ceilings
| Warmup Stage | Max Invites / Day | Max DMs / Day | Quarantine Trigger |
| --- | --- | --- | --- |
| Days 1 to 7 | 8 | 10 | Any restriction warning |
| Days 8 to 21 | 15 | 20 | 2+ rate-limit signals |
| Mature (22+) | 22 | 35 | Immediate manual pause |

> Reminder: Never bypass human review dwell checks or bulk-blast unverified contacts.

/prompt Audit our current outbound policy against EMEA enterprise deliverability best practices.`,
      mentions: [
        {
          kind: 'channel',
          id: 'chan_outbound',
          label: '#gtm-outbound',
          subtitle: 'Team Chat',
          href: '/chat?channel=chan_outbound',
        },
      ],
      author_name: 'Tony Walteur',
      author_email: 'tony.walteur@gmail.com',
      updated_by: 'Tony Walteur',
      pinned: false,
      created_at: ts(190),
      updated_at: ts(110),
    },
  ];

  const tasks: MacroTask[] = [
    {
      id: 'task_spendesk_msa',
      tenant_id: tenantId,
      title: 'Send Spendesk Enterprise Pilot & DPA envelope via Elephant Sign',
      description:
        'Share signing room link (/esign/rain_spendesk_dpa_sent_2026) with Thomas Mercier and confirm GDPR DPA annex before 16:00 CET.',
      status: 'in_progress',
      priority: 'urgent',
      assignee_name: 'Yanez Sondagur',
      assignee_email: 'yanezsondagur@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, 0),
      scheduled_slot: {
        start_time: weekdayIsoInCurrentWeek(nowMs, 0, 14, 0),
        end_time: weekdayIsoInCurrentWeek(nowMs, 0, 15, 0),
        duration_minutes: 60,
      },
      source_ref: {
        kind: 'chat',
        id: 'msg_deals_spendesk_root',
        label: '#deals thread',
        href: '/chat?channel=chan_deals',
      },
      tags: ['closing', 'elephant-sign', 'spendesk'],
      mentions: [
        {
          kind: 'deal',
          id: 'deal_sample_spendesk',
          label: 'Spendesk EMEA RevOps & Approval Governance',
          subtitle: '$96,000 | proposal',
          href: '/gtm/crm?deal=deal_sample_spendesk',
        },
        {
          kind: 'envelope',
          id: 'env_spendesk_dpa',
          label: 'Rain x Spendesk Enterprise Pilot & DPA',
          subtitle: 'Elephant Sign | sent',
          href: '/sign?envelope=env_spendesk_dpa',
        },
      ],
      created_by: 'yanezsondagur@gmail.com',
      created_at: ts(88),
      updated_at: ts(25),
    },
    {
      id: 'task_northwind_order_close',
      tenant_id: tenantId,
      title: 'Finalize Northwind Cloud 6-Week Sovereign AI proposal & EUR 145k Order Form',
      description:
        'Walk Clara Lindqvist through Phase 1 sovereign tenant isolation milestones and countersign /esign/rain_northwind_order_demo_2026.',
      status: 'in_progress',
      priority: 'urgent',
      assignee_name: 'Tony Walteur',
      assignee_email: 'tony.walteur@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, 2),
      scheduled_slot: {
        start_time: weekdayIsoInCurrentWeek(nowMs, 3, 15, 0),
        end_time: weekdayIsoInCurrentWeek(nowMs, 3, 16, 0),
        duration_minutes: 60,
      },
      source_ref: {
        kind: 'doc',
        id: 'doc_northwind_proposal',
        label: 'Northwind Cloud: 6-Week Sovereign AI Proposal',
        href: '/docs?doc=doc_northwind_proposal',
      },
      tags: ['closing', 'northwind', 'sovereign-ai'],
      mentions: [
        {
          kind: 'company',
          id: 'cmp_northwind',
          label: 'Northwind Cloud',
          subtitle: 'Sovereign Cloud Infrastructure | Fit 95',
          href: '/gtm/crm?company=cmp_northwind',
        },
        {
          kind: 'envelope',
          id: 'env_northwind_order',
          label: 'Rain x Northwind Cloud Enterprise Order Form',
          subtitle: 'Elephant Sign | sent',
          href: '/sign?envelope=env_northwind_order',
        },
      ],
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(42),
      updated_at: ts(14),
    },
    {
      id: 'task_alan_landing',
      tenant_id: tenantId,
      title: 'Publish personalized Alan executive landing page & proof reel',
      description:
        'Tailor Rain Soul theme with InsurTech privacy proof, Rain walkthrough clip, and Camille discovery slot.',
      status: 'in_progress',
      priority: 'high',
      assignee_name: 'Tony Walteur',
      assignee_email: 'tony.walteur@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, 1),
      scheduled_slot: {
        start_time: weekdayIsoInCurrentWeek(nowMs, 1, 15, 0),
        end_time: weekdayIsoInCurrentWeek(nowMs, 1, 16, 0),
        duration_minutes: 60,
      },
      source_ref: {
        kind: 'deal',
        id: 'deal_sample_alan',
        label: 'Alan Commercial Proof Hub',
        href: '/gtm/crm?deal=deal_sample_alan',
      },
      tags: ['landings', 'alan', 'proof'],
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_alan',
          label: 'Alan',
          subtitle: 'InsurTech | Fit 91',
          href: '/gtm/crm?company=co_sample_alan',
        },
      ],
      created_by: 'vincent.maquis@gmail.com',
      created_at: ts(36),
      updated_at: ts(18),
    },
    {
      id: 'task_qonto_discovery_prep',
      tenant_id: tenantId,
      title: 'Prep Qonto discovery scorecard & screening reel for Julien',
      description:
        'Review pan-European RevOps observations and verify 3-minute Rain customer proof playlist before call.',
      status: 'todo',
      priority: 'high',
      assignee_name: 'Vincent Maquis',
      assignee_email: 'vincent.maquis@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, 1),
      scheduled_slot: {
        start_time: weekdayIsoInCurrentWeek(nowMs, 2, 10, 0),
        end_time: weekdayIsoInCurrentWeek(nowMs, 2, 10, 45),
        duration_minutes: 45,
      },
      source_ref: {
        kind: 'deal',
        id: 'deal_sample_qonto',
        label: 'Qonto Enterprise Outbound',
        href: '/gtm/crm?deal=deal_sample_qonto',
      },
      tags: ['discovery', 'qonto'],
      mentions: [
        {
          kind: 'deal',
          id: 'deal_sample_qonto',
          label: 'Qonto Pan-European Enterprise Outbound',
          subtitle: '$62,000 | meeting_booked',
          href: '/gtm/crm?deal=deal_sample_qonto',
        },
      ],
      created_by: 'vincent.maquis@gmail.com',
      created_at: ts(70),
      updated_at: ts(35),
    },
    {
      id: 'task_approve_qonto_drafts',
      tenant_id: tenantId,
      title: 'Review and approve pending Qonto email & LinkedIn drafts',
      description:
        'Check citation links and approval scopes in Outbound Studio before releasing afternoon send window.',
      status: 'todo',
      priority: 'medium',
      assignee_name: 'Tony Walteur',
      assignee_email: 'tony.walteur@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, 0),
      scheduled_slot: null,
      source_ref: {
        kind: 'chat',
        id: 'msg_outbound_aria_root',
        label: '#gtm-outbound thread',
        href: '/chat?channel=chan_outbound',
      },
      tags: ['outbound', 'approvals'],
      mentions: [],
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(60),
      updated_at: ts(60),
    },
    {
      id: 'task_payhawk_gdpr_packet',
      tenant_id: tenantId,
      title: 'Share GDPR isolation architecture brief with Hannah at Payhawk',
      description:
        'Send concise response from Unified Inbox detailing tenant-isolated SQLite, audit chain, and one-click erasure.',
      status: 'todo',
      priority: 'medium',
      assignee_name: 'Yanez Sondagur',
      assignee_email: 'yanezsondagur@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, 2),
      scheduled_slot: null,
      source_ref: {
        kind: 'doc',
        id: 'doc_enterprise_briefing',
        label: 'Enterprise AI Briefing Template',
        href: '/docs?doc=doc_enterprise_briefing',
      },
      tags: ['security', 'payhawk'],
      mentions: [
        {
          kind: 'company',
          id: 'co_sample_payhawk',
          label: 'Payhawk',
          subtitle: 'FinTech | Fit 86',
          href: '/gtm/crm?company=co_sample_payhawk',
        },
      ],
      created_by: 'yanezsondagur@gmail.com',
      created_at: ts(50),
      updated_at: ts(50),
    },
    {
      id: 'task_veridian_nda_closed',
      tenant_id: tenantId,
      title: 'Seal Veridian Logistics Mutual NDA & launch Phase 1 telemetry onboarding',
      description:
        'Verify eIDAS SHA-256 completion certificate on env_veridian_nda and hand off Phase 1 depot blueprint to customer engineering.',
      status: 'done',
      priority: 'high',
      assignee_name: 'Vincent Maquis',
      assignee_email: 'vincent.maquis@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, -1),
      scheduled_slot: null,
      source_ref: {
        kind: 'envelope',
        id: 'env_veridian_nda',
        label: 'Rain x Veridian Logistics Mutual NDA',
        href: '/sign?envelope=env_veridian_nda',
      },
      tags: ['won', 'veridian', 'elephant-sign'],
      mentions: [
        {
          kind: 'envelope',
          id: 'env_veridian_nda',
          label: 'Rain x Veridian Logistics Mutual NDA',
          subtitle: 'Elephant Sign | signed',
          href: '/sign?envelope=env_veridian_nda',
        },
      ],
      created_by: 'yanezsondagur@gmail.com',
      created_at: ts(210),
      updated_at: ts(32),
    },
    {
      id: 'task_rain_skills_verify',
      tenant_id: tenantId,
      title: 'Verify Q2 Rain skill signatures and royalty metering',
      description:
        'Confirm all 10 Rain catalog skills pass Ed25519 signature verification and zero-capability WASM scoring checks.',
      status: 'done',
      priority: 'low',
      assignee_name: 'Vincent Maquis',
      assignee_email: 'vincent.maquis@gmail.com',
      due_date: dateOnlyAtOffset(nowMs, -1),
      scheduled_slot: null,
      source_ref: {
        kind: 'doc',
        id: 'doc_q2_outbound',
        label: 'Rain Q2 Outbound Playbook',
        href: '/docs?doc=doc_q2_outbound',
      },
      tags: ['rain-skills', 'audit'],
      mentions: [],
      created_by: 'tony.walteur@gmail.com',
      created_at: ts(180),
      updated_at: ts(90),
    },
  ];

  const batch: BatchRecordInput[] = [
    ...channels.map((ch) => ({
      collection: 'channels' as const,
      id: ch.id,
      data: ch,
      isSample: true,
      createdAt: ch.created_at,
      updatedAt: ch.updated_at,
    })),
    ...messages.map((msg) => ({
      collection: 'channel_messages' as const,
      id: msg.id,
      data: msg,
      isSample: true,
      createdAt: msg.created_at,
      updatedAt: msg.updated_at,
    })),
    ...docs.map((doc) => ({
      collection: 'workspace_docs' as const,
      id: doc.id,
      data: doc,
      isSample: true,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
    })),
    ...tasks.map((task) => ({
      collection: 'workspace_tasks' as const,
      id: task.id,
      data: task,
      isSample: true,
      createdAt: task.created_at,
      updatedAt: task.updated_at,
    })),
  ];

  await putRecordsIfMissingBatch(d1, tenantId, batch);
}

/**
 * Handles all `/macro/*` collaborative workspace routes inside the embedded GTM router.
 * Returns `null` for non-`/macro/` paths so the parent router continues dispatching.
 */
export async function handleMacroWorkspaceRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  ai?: MacroAiRunner | undefined;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, method, path, nowMs, ai } = opts;
  if (!path.startsWith('/macro/')) return null;

  // Guarantee collaborative workspace records exist even for tenants initialized before Macro OS.
  await seedMacroWorkspace(d1, tenantId, nowMs);

  const nowStr = nowIso(nowMs);
  const segs = path.split('/').filter(Boolean); // ['macro', ...]
  const url = new URL(c.req.url);
  const actorName = displayNameForUser(user);

  // =========================================================================
  // 1. Channels: GET / POST /macro/channels
  // =========================================================================
  if (segs.length === 2 && segs[1] === 'channels') {
    if (method === 'GET') {
      const [channels, allMessages] = await Promise.all([
        listRecords<MacroChannel>(d1, tenantId, 'channels'),
        listRecords<MacroChannelMessage>(d1, tenantId, 'channel_messages'),
      ]);

      const summaries: MacroChannelSummary[] = channels.map((ch) => {
        const msgs = allMessages
          .filter((m) => m.channel_id === ch.id)
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        const latest = msgs[msgs.length - 1] ?? null;
        const threadCount = msgs.filter((m) => m.parent_id !== null).length;
        const recentThreshold = nowMs - 45 * 60_000;
        const unreadCount = msgs.filter(
          (m) =>
            m.author_email.toLowerCase() !== user.email.toLowerCase() &&
            Date.parse(m.created_at) >= recentThreshold,
        ).length;

        return {
          ...ch,
          message_count: msgs.length,
          thread_count: threadCount,
          unread_count: unreadCount,
          latest_message_preview: latest ? latest.body.slice(0, 120) : null,
          latest_message_at: latest?.created_at ?? ch.updated_at,
          latest_author: latest?.author_name ?? null,
        };
      });

      summaries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'channel' ? -1 : 1;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      return jsonRes(summaries);
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        name?: string;
        kind?: 'channel' | 'dm';
        topic?: string;
        member_emails?: string[];
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const rawName = body.name?.trim() ?? '';
      if (!rawName) return errorRes(400, 'validation_error', 'Channel name is required.');

      const kind: 'channel' | 'dm' = body.kind === 'dm' ? 'dm' : 'channel';
      const slug = slugifyChannelName(rawName);
      const formattedName =
        kind === 'channel'
          ? rawName.startsWith('#')
            ? rawName.toLowerCase().replace(/\s+/g, '-')
            : `#${slug}`
          : rawName;

      const channel: MacroChannel = {
        id: newPrefixedId(kind === 'dm' ? 'dm' : 'chan'),
        tenant_id: tenantId,
        slug,
        name: formattedName,
        kind,
        topic: body.topic?.trim() || (kind === 'dm' ? 'Direct message' : 'Team discussion'),
        member_emails:
          Array.isArray(body.member_emails) && body.member_emails.length > 0
            ? body.member_emails
            : [...FOUNDER_EMAILS],
        pinned: false,
        created_by: user.email,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'channels', channel.id, channel, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'macro.channel_created',
        actorId: user.email,
        entityType: 'channel',
        entityId: channel.id,
        payload: { name: channel.name, kind: channel.kind },
        createdAt: nowStr,
      });

      return jsonRes(channel, 201);
    }
  }

  // =========================================================================
  // 2. Channel Messages: GET / POST /macro/channels/:id/messages
  // =========================================================================
  if (segs.length === 4 && segs[1] === 'channels' && segs[3] === 'messages') {
    const channelId = segs[2]!;
    const channel = await getRecord<MacroChannel>(d1, tenantId, 'channels', channelId);
    if (!channel) return errorRes(404, 'not_found', 'Channel not found.');

    if (method === 'GET') {
      const all = await listRecords<MacroChannelMessage>(d1, tenantId, 'channel_messages');
      const channelMsgs = all
        .filter((m) => m.channel_id === channelId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));

      const roots: MacroChannelMessage[] = [];
      const repliesByParent = new Map<string, MacroChannelMessage[]>();
      for (const msg of channelMsgs) {
        if (!msg.parent_id) {
          roots.push(msg);
        } else {
          const list = repliesByParent.get(msg.parent_id) ?? [];
          list.push(msg);
          repliesByParent.set(msg.parent_id, list);
        }
      }

      const threads: MacroMessageThread[] = roots.map((root) => ({
        root,
        replies: repliesByParent.get(root.id) ?? [],
      }));

      return jsonRes({
        channel,
        messages: channelMsgs,
        threads,
      });
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        body?: string;
        parent_id?: string | null;
        mentions?: unknown;
        attachments?: unknown;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const text = body.body?.trim() ?? '';
      if (!text) return errorRes(400, 'validation_error', 'Message body is required.');

      let parentId: string | null = body.parent_id?.trim() || null;
      if (parentId) {
        const parentMsg = await getRecord<MacroChannelMessage>(
          d1,
          tenantId,
          'channel_messages',
          parentId,
        );
        if (!parentMsg || parentMsg.channel_id !== channelId) {
          return errorRes(404, 'not_found', 'Parent thread message not found.');
        }
        // Keep threads cleanly 1-level deep under the root message for curved spine display
        parentId = parentMsg.parent_id ?? parentMsg.id;
      }

      const message: MacroChannelMessage = {
        id: newPrefixedId('msg'),
        tenant_id: tenantId,
        channel_id: channelId,
        parent_id: parentId,
        author_id: user.id || user.email,
        author_name: actorName,
        author_email: user.email,
        author_role: 'founder',
        body: stripEmDashes(text),
        mentions: sanitizeMentions(body.mentions),
        reactions: [],
        attachments: sanitizeAttachments(body.attachments),
        converted_task_id: null,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'channel_messages', message.id, message, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await putRecord(
        d1,
        tenantId,
        'channels',
        channel.id,
        { ...channel, updated_at: nowStr },
        { createdAt: channel.created_at, updatedAt: nowStr },
      );

      // Trigger instant threaded AI reply when @Elephant, @Selix, /ai, /brief, /selix, or in dm_selix
      const wantsAi =
        channelId === 'dm_selix' ||
        /@elephant\b/i.test(text) ||
        /@selix\b/i.test(text) ||
        /(?:^|\s)\/(?:ai|brief|selix)\b/i.test(text);

      let aiReply: MacroChannelMessage | null = null;
      let aiWarningHeader: string | null = null;
      if (wantsAi) {
        const gov = await enforceAiGovernance({
          d1,
          tenantId,
          user,
          feature: 'ai_generation',
          estimatedMicrocents: 2000,
          nowMs,
          action: 'macro.chat_ai',
        });
        aiWarningHeader = gov.warningHeader;

        const snapshot = await gatherWorkspaceSnapshot(d1, tenantId);
        const grounded = buildGroundedChatReply(text, channel.name, snapshot);
        const contextLines = [
          `Channel: ${channel.name} (${channel.topic})`,
          `Active deals (${snapshot.deals.length}): ${snapshot.deals
            .slice(0, 5)
            .map((d) => `${d.title} ${formatMoneyUsd(d.amount_minor)} [${d.stage}]`)
            .join('; ')}`,
          `Open tasks (${snapshot.tasks.filter((t) => t.status !== 'done').length}): ${snapshot.tasks
            .filter((t) => t.status !== 'done')
            .slice(0, 4)
            .map((t) => `${t.title} (${t.assignee_name})`)
            .join('; ')}`,
          `Envelopes: ${snapshot.envelopes.length}, Landings: ${snapshot.landings.length}`,
        ].join('\n');

        const aiText = await runEdgeAiText(
          ai,
          'You are Elephant AI inside Elephant OS for Rain founders (Tony, Vincent, Yanez). Give concise, direct, actionable GTM advice grounded in the provided live Contacts & Deals data. Refer to Elephant AI, Contacts & Deals (/gtm/crm), Landing Pages (/landings), and Elephant Sign (/sign). Never use em dashes or fluff.',
          `${contextLines}\n\nFounder message from ${actorName}:\n${text}`,
          { d1, tenantId, nowMs },
        );

        await recordAiSpend({
          d1,
          tenantId,
          user,
          microcents: 2000,
          action: 'macro.chat_ai',
          nowMs,
        });

        const aiTs = nowIso(nowMs + 500);
        aiReply = {
          id: newPrefixedId('msg'),
          tenant_id: tenantId,
          channel_id: channelId,
          parent_id: parentId ?? message.id,
          author_id: 'ai@elephant.rain',
          author_name: 'Elephant AI',
          author_email: 'ai@elephant.rain',
          author_role: 'ai',
          body: aiText ?? grounded.body,
          mentions: grounded.mentions,
          reactions: [],
          attachments: [],
          converted_task_id: null,
          created_at: aiTs,
          updated_at: aiTs,
        };

        await putRecord(d1, tenantId, 'channel_messages', aiReply.id, aiReply, {
          isSample: false,
          createdAt: aiTs,
          updatedAt: aiTs,
        });
      }

      return attachQuotaWarningHeader(jsonRes({ message, ai_reply: aiReply }, 201), aiWarningHeader);
    }
  }

  // =========================================================================
  // 3. Message Reactions: POST /macro/messages/:id/react
  // =========================================================================
  if (segs.length === 4 && segs[1] === 'messages' && segs[3] === 'react' && method === 'POST') {
    const msgId = segs[2]!;
    const msg = await getRecord<MacroChannelMessage>(d1, tenantId, 'channel_messages', msgId);
    if (!msg) return errorRes(404, 'not_found', 'Message not found.');

    const body = await readJsonBody<{ emoji?: string }>(c);
    const emoji = body?.emoji?.trim() ?? '';
    if (!emoji) return errorRes(400, 'validation_error', 'emoji is required.');

    const reactions = msg.reactions.map((r) => ({ ...r, users: [...r.users] }));
    const existing = reactions.find((r) => r.emoji === emoji);
    if (existing) {
      if (existing.users.includes(actorName)) {
        existing.users = existing.users.filter((u) => u !== actorName);
      } else {
        existing.users.push(actorName);
      }
    } else {
      reactions.push({ emoji, users: [actorName] });
    }

    const cleaned = reactions.filter((r) => r.users.length > 0);
    const updated: MacroChannelMessage = {
      ...msg,
      reactions: cleaned,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'channel_messages', msg.id, updated, {
      createdAt: msg.created_at,
      updatedAt: nowStr,
    });

    return jsonRes(updated);
  }

  // =========================================================================
  // 4. Convert Message to Task: POST /macro/messages/:id/to-task
  // =========================================================================
  if (segs.length === 4 && segs[1] === 'messages' && segs[3] === 'to-task' && method === 'POST') {
    const msgId = segs[2]!;
    const msg = await getRecord<MacroChannelMessage>(d1, tenantId, 'channel_messages', msgId);
    if (!msg) return errorRes(404, 'not_found', 'Message not found.');

    const channel = await getRecord<MacroChannel>(d1, tenantId, 'channels', msg.channel_id);
    const body = await readJsonBody<{
      title?: string;
      priority?: MacroTaskPriority;
      assignee_name?: string;
      assignee_email?: string;
      due_date?: string | null;
    }>(c);

    const firstSentence = msg.body.split(/[\n.!?]/)[0]?.trim() || msg.body.slice(0, 88);
    const title = (body?.title?.trim() || firstSentence).slice(0, 120);
    const assigneeEmail = body?.assignee_email?.trim() || user.email;
    const assigneeName =
      body?.assignee_name?.trim() ||
      FOUNDER_DIRECTORY[assigneeEmail.toLowerCase()] ||
      actorName;

    const task: MacroTask = {
      id: newPrefixedId('task'),
      tenant_id: tenantId,
      title,
      description: msg.body,
      status: 'todo',
      state_group: 'unstarted',
      completed_at: null,
      priority: body?.priority ?? 'high',
      assignee_name: assigneeName,
      assignee_email: assigneeEmail,
      due_date: body?.due_date !== undefined ? body.due_date : dateOnlyAtOffset(nowMs, 1),
      scheduled_slot: null,
      source_ref: {
        kind: 'chat',
        id: msg.id,
        label: channel ? `${channel.name} thread` : 'Team Chat',
        href: `/chat?channel=${encodeURIComponent(msg.channel_id)}&msg=${encodeURIComponent(msg.id)}`,
      },
      tags: ['from-chat', channel?.slug ?? 'chat'],
      mentions: [...msg.mentions],
      created_by: user.email,
      owner_user_id: user.id,
      created_at: nowStr,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_tasks', task.id, task, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    const updatedMsg: MacroChannelMessage = {
      ...msg,
      converted_task_id: task.id,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'channel_messages', msg.id, updatedMsg, {
      createdAt: msg.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'macro.task_from_message',
      actorId: user.email,
      entityType: 'workspace_task',
      entityId: task.id,
      payload: { message_id: msg.id, channel_id: msg.channel_id },
      createdAt: nowStr,
    });

    return jsonRes({ task, message: updatedMsg }, 201);
  }

  // =========================================================================
  // 5. Macro Docs: GET / POST /macro/docs, PATCH / DELETE /macro/docs/:id, POST /macro/docs/:id/prompt|ai-assist
  // =========================================================================
  if (segs.length === 2 && segs[1] === 'docs') {
    if (method === 'GET') {
      const allDocs = await listRecords<MacroDoc>(d1, tenantId, 'workspace_docs');
      const docs = allDocs.filter((doc) => !isForbiddenByOwnership(user, doc.owner_user_id));
      docs.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updated_at.localeCompare(a.updated_at);
      });
      return jsonRes(docs);
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        title?: string;
        folder?: string;
        tags?: string[];
        content_md?: string;
        mentions?: unknown;
        pinned?: boolean;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const title = body.title?.trim() || 'Untitled Doc';
      const doc: MacroDoc = {
        id: newPrefixedId('doc'),
        tenant_id: tenantId,
        title: stripEmDashes(title),
        folder: body.folder?.trim() || 'GTM Playbooks',
        tags: Array.isArray(body.tags)
          ? body.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : ['workspace'],
        content_md: stripEmDashes(
          body.content_md ?? `# ${title}\n\nWrite notes, type / for blocks or /prompt to run AI.\n`,
        ),
        mentions: sanitizeMentions(body.mentions),
        author_name: actorName,
        author_email: user.email,
        owner_user_id: user.id,
        updated_by: actorName,
        pinned: Boolean(body.pinned),
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_docs', doc.id, doc, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'macro.doc_created',
        actorId: user.email,
        entityType: 'workspace_doc',
        entityId: doc.id,
        payload: { title: doc.title, folder: doc.folder },
        createdAt: nowStr,
      });

      return jsonRes(doc, 201);
    }
  }

  if (segs.length === 3 && segs[1] === 'docs') {
    const docId = segs[2]!;
    const existing = await getRecord<MacroDoc>(d1, tenantId, 'workspace_docs', docId);
    if (!existing) return errorRes(404, 'not_found', 'Document not found.');

    if (isForbiddenByOwnership(user, existing.owner_user_id)) {
      return ownerForbiddenResponse('document');
    }

    if (method === 'GET') return jsonRes(existing);

    if (method === 'PATCH' || method === 'PUT') {
      const body = await readJsonBody<{
        title?: string;
        folder?: string;
        tags?: string[];
        content_md?: string;
        mentions?: unknown;
        pinned?: boolean;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const updated: MacroDoc = {
        ...existing,
        title:
          body.title !== undefined && body.title.trim()
            ? stripEmDashes(body.title.trim())
            : existing.title,
        folder:
          body.folder !== undefined && body.folder.trim() ? body.folder.trim() : existing.folder,
        tags: Array.isArray(body.tags)
          ? body.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : existing.tags,
        content_md:
          body.content_md !== undefined ? stripEmDashes(body.content_md) : existing.content_md,
        mentions: body.mentions !== undefined ? sanitizeMentions(body.mentions) : existing.mentions,
        pinned: typeof body.pinned === 'boolean' ? body.pinned : existing.pinned,
        updated_by: actorName,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_docs', docId, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });
      return jsonRes(updated);
    }

    if (method === 'DELETE') {
      await deleteRecord(d1, tenantId, 'workspace_docs', docId);
      await appendAudit(d1, {
        tenantId,
        action: 'macro.doc_deleted',
        actorId: user.email,
        entityType: 'workspace_doc',
        entityId: docId,
        payload: { title: existing.title },
        createdAt: nowStr,
      });
      return jsonRes({ deleted: true, id: docId });
    }
  }

  if (
    segs.length === 4 &&
    segs[1] === 'docs' &&
    (segs[3] === 'prompt' || segs[3] === 'ai-assist') &&
    method === 'POST'
  ) {
    const docId = segs[2]!;
    const doc = await getRecord<MacroDoc>(d1, tenantId, 'workspace_docs', docId);
    if (!doc) return errorRes(404, 'not_found', 'Document not found.');

    if (isForbiddenByOwnership(user, doc.owner_user_id)) {
      return ownerForbiddenResponse('document');
    }

    const body = await readJsonBody<{ prompt?: string; append?: boolean }>(c);
    if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    const prompt = body.prompt?.trim() ?? '';
    if (!prompt) return errorRes(400, 'validation_error', 'prompt is required.');

    const gov = await enforceAiGovernance({
      d1,
      tenantId,
      user,
      feature: 'ai_generation',
      estimatedMicrocents: 2500,
      nowMs,
      action: 'macro.doc_ai_assist',
    });

    const snapshot = await gatherWorkspaceSnapshot(d1, tenantId);
    const crmContext = [
      `Document title: ${doc.title}`,
      `Document excerpt: ${doc.content_md.slice(0, 600)}`,
      `Deals: ${snapshot.deals
        .slice(0, 5)
        .map((d) => `${d.title} (${formatMoneyUsd(d.amount_minor)}, ${d.stage})`)
        .join('; ')}`,
      `Contacts: ${snapshot.contacts
        .slice(0, 5)
        .map((ct) => `${ct.full_name} - ${ct.title}`)
        .join('; ')}`,
    ].join('\n');

    const aiGenerated = await runEdgeAiText(
      ai,
      'You write crisp Markdown blocks inside Elephant Docs for Rain founders. Be concrete, grounded in the provided Contacts & Deals data, structured with headings or bullet lists, and never use em dashes.',
      `${crmContext}\n\nRun /prompt instruction:\n${prompt}`,
      { d1, tenantId, nowMs },
    );

    await recordAiSpend({
      d1,
      tenantId,
      user,
      microcents: 2500,
      action: 'macro.doc_ai_assist',
      nowMs,
    });

    const generatedMd = aiGenerated ?? buildGroundedDocBlock(prompt, doc, snapshot);
    const shouldAppend = body.append !== false;

    let savedDoc = doc;
    if (shouldAppend) {
      const nextContent = `${doc.content_md.trimEnd()}\n\n${generatedMd}\n`;
      savedDoc = {
        ...doc,
        content_md: nextContent,
        updated_by: actorName,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'workspace_docs', doc.id, savedDoc, {
        createdAt: doc.created_at,
        updatedAt: nowStr,
      });
    }

    return attachQuotaWarningHeader(
      jsonRes({
        generated_md: generatedMd,
        doc: savedDoc,
        engine: aiGenerated ? 'edge-ai' : 'grounded-synthesis',
      }),
      gov.warningHeader,
    );
  }

  // =========================================================================
  // 5b. Anchored Doc Comments: GET/POST /macro/docs/:id/comments, PATCH/DELETE /macro/docs/:id/comments/:commentId
  // =========================================================================
  if (segs.length === 4 && segs[1] === 'docs' && segs[3] === 'comments') {
    const docId = segs[2]!;
    const doc = await getRecord<MacroDoc>(d1, tenantId, 'workspace_docs', docId);
    if (!doc) return errorRes(404, 'not_found', 'Document not found.');
    if (isForbiddenByOwnership(user, doc.owner_user_id)) {
      return ownerForbiddenResponse('document');
    }

    await seedDefaultDocCommentsOnce(d1, tenantId, nowMs);

    if (method === 'GET') {
      const allComments = await listEdgeExtRecords<WorkspaceDocComment>(d1, tenantId, 'doc_comments');
      const docComments = allComments.filter((item) => item.doc_id === docId);
      docComments.sort((a, b) => {
        if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
        return b.created_at.localeCompare(a.created_at);
      });
      return jsonRes(docComments);
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        quote_excerpt?: string;
        body?: string;
        author_name?: string;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const commentBody = stripEmDashes((body.body ?? '').trim()).slice(0, 2000);
      if (!commentBody) return errorRes(400, 'validation_error', 'Comment body is required.');
      const quoteExcerpt = stripEmDashes((body.quote_excerpt ?? '').trim()).slice(0, 400);

      const comment: WorkspaceDocComment = {
        id: newPrefixedId('dcm'),
        tenant_id: tenantId,
        doc_id: docId,
        quote_excerpt: quoteExcerpt,
        body: commentBody,
        author_name: body.author_name?.trim() ? stripEmDashes(body.author_name.trim()).slice(0, 80) : actorName,
        author_email: user.email,
        resolved: false,
        resolved_by: null,
        resolved_at: null,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putEdgeExtRecord(d1, tenantId, 'doc_comments', comment.id, comment, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'workspace.doc_comment_created',
        actorId: user.email,
        entityType: 'workspace_doc',
        entityId: docId,
        payload: { comment_id: comment.id, has_quote: quoteExcerpt.length > 0 },
        createdAt: nowStr,
      });

      return jsonRes(comment, 201);
    }
  }

  if (segs.length === 5 && segs[1] === 'docs' && segs[3] === 'comments') {
    const docId = segs[2]!;
    const commentId = segs[4]!;
    const doc = await getRecord<MacroDoc>(d1, tenantId, 'workspace_docs', docId);
    if (!doc) return errorRes(404, 'not_found', 'Document not found.');
    if (isForbiddenByOwnership(user, doc.owner_user_id)) {
      return ownerForbiddenResponse('document');
    }

    const existing = await getEdgeExtRecord<WorkspaceDocComment>(d1, tenantId, 'doc_comments', commentId);
    if (!existing || existing.doc_id !== docId) {
      return errorRes(404, 'not_found', 'Document comment not found.');
    }

    if (method === 'PATCH' || method === 'PUT') {
      const body = await readJsonBody<{
        resolved?: boolean;
        body?: string;
        quote_excerpt?: string;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const nextResolved =
        typeof body.resolved === 'boolean' ? body.resolved : existing.resolved;
      const updated: WorkspaceDocComment = {
        ...existing,
        body:
          typeof body.body === 'string' && body.body.trim()
            ? stripEmDashes(body.body.trim()).slice(0, 2000)
            : existing.body,
        quote_excerpt:
          typeof body.quote_excerpt === 'string'
            ? stripEmDashes(body.quote_excerpt.trim()).slice(0, 400)
            : existing.quote_excerpt,
        resolved: nextResolved,
        resolved_by:
          nextResolved !== existing.resolved
            ? nextResolved
              ? actorName
              : null
            : existing.resolved_by,
        resolved_at:
          nextResolved !== existing.resolved
            ? nextResolved
              ? nowStr
              : null
            : existing.resolved_at,
        updated_at: nowStr,
      };

      await putEdgeExtRecord(d1, tenantId, 'doc_comments', existing.id, updated, {
        isSample: false,
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      return jsonRes(updated);
    }

    if (method === 'DELETE') {
      await deleteEdgeExtRecord(d1, tenantId, 'doc_comments', existing.id);
      return jsonRes({ deleted: true, id: existing.id });
    }
  }

  // =========================================================================
  // 6. Macro Tasks: GET / POST /macro/tasks, PATCH / DELETE /macro/tasks/:id
  // =========================================================================
  if (segs.length === 2 && segs[1] === 'tasks') {
    if (method === 'GET') {
      const reqUrl = new URL(c.req.url);
      const cycleFilter = reqUrl.searchParams.get('cycle_id')?.trim() || null;
      const moduleFilter = reqUrl.searchParams.get('module_id')?.trim() || null;
      const parentFilter = reqUrl.searchParams.get('parent_id')?.trim() || null;
      const stateGroupFilter = reqUrl.searchParams.get('state_group')?.trim() || null;

      const allTasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
      const tasks = allTasks.filter((t) => {
        if (isForbiddenByOwnership(user, t.owner_user_id)) return false;
        if (cycleFilter && (t.cycle_id ?? null) !== cycleFilter) return false;
        if (moduleFilter && (t.module_id ?? null) !== moduleFilter) return false;
        if (parentFilter && (t.parent_id ?? null) !== parentFilter) return false;
        if (stateGroupFilter) {
          const effGroup = t.state_group ?? statusToStateGroup(t.status);
          if (effGroup !== stateGroupFilter) return false;
        }
        return true;
      });
      const statusRank: Record<MacroTaskStatus, number> = {
        in_progress: 0,
        todo: 1,
        done: 2,
      };
      const priorityRank: Record<MacroTaskPriority, number> = {
        urgent: 0,
        high: 1,
        medium: 2,
        low: 3,
      };
      tasks.sort((a, b) => {
        if (statusRank[a.status] !== statusRank[b.status]) {
          return statusRank[a.status] - statusRank[b.status];
        }
        if (priorityRank[a.priority] !== priorityRank[b.priority]) {
          return priorityRank[a.priority] - priorityRank[b.priority];
        }
        return b.updated_at.localeCompare(a.updated_at);
      });
      return jsonRes(tasks);
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        title?: string;
        description?: string;
        status?: MacroTaskStatus;
        state_group?: MacroTaskStateGroup;
        priority?: MacroTaskPriority;
        assignee_name?: string;
        assignee_email?: string;
        due_date?: string | null;
        scheduled_slot?: MacroTaskScheduledSlot | null;
        source_ref?: MacroTaskSourceRef | null;
        tags?: string[];
        mentions?: unknown;
        cycle_id?: string | null;
        module_id?: string | null;
        parent_id?: string | null;
        parent_task_id?: string | null;
        estimate_points?: number | null;
        completed_at?: string | null;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const title = body.title?.trim() ?? '';
      if (!title) return errorRes(400, 'validation_error', 'Task title is required.');

      const assigneeEmail = body.assignee_email?.trim() || user.email;
      const assigneeName =
        body.assignee_name?.trim() ||
        FOUNDER_DIRECTORY[assigneeEmail.toLowerCase()] ||
        actorName;

      const syncedState = normalizeTaskStateTransition({
        nextStatus: body.status,
        nextStateGroup: body.state_group,
        nextCompletedAt: body.completed_at,
        nowStr,
      });

      const estimatePoints =
        typeof body.estimate_points === 'number' && Number.isFinite(body.estimate_points)
          ? Math.max(0, Math.min(100, Math.round(body.estimate_points)))
          : body.estimate_points === null
            ? null
            : undefined;
      const rawParentId = body.parent_id !== undefined ? body.parent_id : body.parent_task_id;

      const task: MacroTask = {
        id: newPrefixedId('task'),
        tenant_id: tenantId,
        title: stripEmDashes(title),
        description: stripEmDashes(body.description?.trim() ?? ''),
        status: syncedState.status,
        state_group: syncedState.state_group,
        priority:
          body.priority === 'urgent' ||
          body.priority === 'high' ||
          body.priority === 'medium' ||
          body.priority === 'low'
            ? body.priority
            : 'medium',
        assignee_name: assigneeName,
        assignee_email: assigneeEmail,
        due_date: body.due_date ?? null,
        scheduled_slot: body.scheduled_slot ?? null,
        source_ref: body.source_ref ?? null,
        tags: Array.isArray(body.tags)
          ? body.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : [],
        mentions: sanitizeMentions(body.mentions),
        cycle_id: body.cycle_id !== undefined ? (body.cycle_id?.trim() || null) : null,
        module_id: body.module_id !== undefined ? (body.module_id?.trim() || null) : null,
        parent_id: rawParentId !== undefined ? (rawParentId?.trim() || null) : null,
        ...(estimatePoints !== undefined ? { estimate_points: estimatePoints } : {}),
        completed_at: syncedState.completed_at,
        created_by: user.email,
        owner_user_id: user.id,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_tasks', task.id, task, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'macro.task_created',
        actorId: user.email,
        entityType: 'workspace_task',
        entityId: task.id,
        payload: {
          title: task.title,
          priority: task.priority,
          state_group: task.state_group,
          cycle_id: task.cycle_id ?? null,
          module_id: task.module_id ?? null,
        },
        createdAt: nowStr,
      });

      return jsonRes(task, 201);
    }
  }

  if (segs.length === 3 && segs[1] === 'tasks') {
    const taskId = segs[2]!;
    const existing = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId);
    if (!existing) return errorRes(404, 'not_found', 'Task not found.');

    if (isForbiddenByOwnership(user, existing.owner_user_id)) {
      return ownerForbiddenResponse('task');
    }

    if (method === 'GET') return jsonRes(existing);

    if (method === 'PATCH' || method === 'PUT') {
      const body = await readJsonBody<{
        title?: string;
        description?: string;
        status?: MacroTaskStatus;
        state_group?: MacroTaskStateGroup;
        priority?: MacroTaskPriority;
        assignee_name?: string;
        assignee_email?: string;
        due_date?: string | null;
        scheduled_slot?: MacroTaskScheduledSlot | null;
        tags?: string[];
        mentions?: unknown;
        cycle_id?: string | null;
        module_id?: string | null;
        parent_id?: string | null;
        parent_task_id?: string | null;
        estimate_points?: number | null;
        completed_at?: string | null;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const nextAssigneeEmail =
        body.assignee_email !== undefined && body.assignee_email.trim()
          ? body.assignee_email.trim()
          : existing.assignee_email;
      const nextAssigneeName =
        body.assignee_name !== undefined && body.assignee_name.trim()
          ? body.assignee_name.trim()
          : body.assignee_email !== undefined
            ? FOUNDER_DIRECTORY[nextAssigneeEmail.toLowerCase()] || existing.assignee_name
            : existing.assignee_name;

      const syncedState = normalizeTaskStateTransition({
        prevStatus: existing.status,
        prevStateGroup: existing.state_group,
        prevCompletedAt: existing.completed_at,
        nextStatus: body.status,
        nextStateGroup: body.state_group,
        nextCompletedAt: body.completed_at,
        nowStr,
      });

      const nextEstimatePoints =
        body.estimate_points === undefined
          ? existing.estimate_points
          : body.estimate_points === null
            ? null
            : typeof body.estimate_points === 'number' && Number.isFinite(body.estimate_points)
              ? Math.max(0, Math.min(100, Math.round(body.estimate_points)))
              : existing.estimate_points;
      const rawNextParent = body.parent_id !== undefined ? body.parent_id : body.parent_task_id;

      const updated: MacroTask = {
        ...existing,
        title:
          body.title !== undefined && body.title.trim()
            ? stripEmDashes(body.title.trim())
            : existing.title,
        description:
          body.description !== undefined
            ? stripEmDashes(body.description)
            : existing.description,
        status: syncedState.status,
        state_group: syncedState.state_group,
        completed_at: syncedState.completed_at,
        priority:
          body.priority === 'urgent' ||
          body.priority === 'high' ||
          body.priority === 'medium' ||
          body.priority === 'low'
            ? body.priority
            : existing.priority,
        assignee_email: nextAssigneeEmail,
        assignee_name: nextAssigneeName,
        due_date: body.due_date !== undefined ? body.due_date : existing.due_date,
        scheduled_slot:
          body.scheduled_slot !== undefined ? body.scheduled_slot : existing.scheduled_slot,
        tags: Array.isArray(body.tags)
          ? body.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          : existing.tags,
        mentions: body.mentions !== undefined ? sanitizeMentions(body.mentions) : existing.mentions,
        cycle_id:
          body.cycle_id !== undefined ? (body.cycle_id?.trim() || null) : (existing.cycle_id ?? null),
        module_id:
          body.module_id !== undefined
            ? (body.module_id?.trim() || null)
            : (existing.module_id ?? null),
        parent_id:
          rawNextParent !== undefined
            ? (rawNextParent?.trim() || null)
            : (existing.parent_id ?? null),
        ...(nextEstimatePoints !== undefined ? { estimate_points: nextEstimatePoints } : {}),
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_tasks', taskId, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      return jsonRes(updated);
    }

    if (method === 'DELETE') {
      await deleteRecord(d1, tenantId, 'workspace_tasks', taskId);
      return jsonRes({ deleted: true, id: taskId });
    }
  }

  // =========================================================================
  // 7. Unified Calendar: GET /macro/calendar
  // =========================================================================
  if (segs.length === 2 && segs[1] === 'calendar' && method === 'GET') {
    const [bookings, pools, tasks] = await Promise.all([
      listRecords<BookingRecord>(d1, tenantId, 'bookings'),
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
    ]);

    const scheduledTasks = tasks.filter(
      (t) => Boolean(t.scheduled_slot) && !isForbiddenByOwnership(user, t.owner_user_id),
    );
    const events: MacroCalendarEvent[] = [];

    for (const bk of bookings) {
      events.push({
        id: `cal_bk_${bk.id}`,
        kind: 'booking',
        title: bk.title,
        start_time: bk.start_time,
        end_time: bk.end_time,
        status: bk.status,
        owner_label: FOUNDER_DIRECTORY[bk.host_user_id.toLowerCase()] || bk.host_user_id,
        attendee_label: `${bk.attendee_name} (${bk.attendee_email})`,
        href: bk.deal_id ? `/gtm/crm?deal=${encodeURIComponent(bk.deal_id)}` : '/gtm/crm',
        source_id: bk.id,
        meeting_url: bk.video_url || undefined,
        pool_id: bk.pool_id,
      });
    }

    for (const task of scheduledTasks) {
      if (!task.scheduled_slot) continue;
      events.push({
        id: `cal_task_${task.id}`,
        kind: 'task',
        title: task.title,
        start_time: task.scheduled_slot.start_time,
        end_time: task.scheduled_slot.end_time,
        status: task.status,
        owner_label: task.assignee_name,
        href: `/tasks?task=${encodeURIComponent(task.id)}`,
        source_id: task.id,
        priority: task.priority,
      });
    }

    events.sort((a, b) => a.start_time.localeCompare(b.start_time));

    const feed: MacroCalendarFeed = {
      events,
      bookings,
      pools,
      scheduled_tasks: scheduledTasks,
    };
    return jsonRes(feed);
  }

  // =========================================================================
  // 8. Global @Mention Search: GET /macro/mentions/search?q=...
  // =========================================================================
  if (segs.length === 3 && segs[1] === 'mentions' && segs[2] === 'search' && method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const [companies, contacts, deals, channels, docs, tasks, envelopes, landings] =
      await Promise.all([
        listRecords<CompanyRecord>(d1, tenantId, 'companies'),
        listRecords<ContactRecord>(d1, tenantId, 'contacts'),
        listRecords<DealRecord>(d1, tenantId, 'deals'),
        listRecords<MacroChannel>(d1, tenantId, 'channels'),
        listRecords<MacroDoc>(d1, tenantId, 'workspace_docs'),
        listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
        listRecords<Record<string, unknown>>(d1, tenantId, 'sign_envelopes'),
        listRecords<Record<string, unknown>>(d1, tenantId, 'studio_landings'),
      ]);

    const items: MacroMention[] = [
      {
        kind: 'agent',
        id: 'elephant_ai',
        label: 'Elephant AI',
        subtitle: 'AI GTM Copilot (triggers instant reply via @Elephant)',
        href: '/gtm/agent',
      },
    ];

    for (const co of companies) {
      if (co.hidden) continue;
      items.push({
        kind: 'company',
        id: co.id,
        label: co.custom_name || co.name,
        subtitle: `${co.industry} | Fit ${Math.round(co.fit_score)}`,
        href: `/gtm/crm?company=${encodeURIComponent(co.id)}`,
      });
    }

    for (const ct of contacts) {
      if (ct.hidden) continue;
      items.push({
        kind: 'contact',
        id: ct.id,
        label: ct.full_name,
        subtitle: ct.title || ct.primary_email || ct.stage,
        href: `/gtm/crm?contact=${encodeURIComponent(ct.id)}`,
      });
    }

    for (const deal of deals) {
      items.push({
        kind: 'deal',
        id: deal.id,
        label: deal.title,
        subtitle: `${formatMoneyUsd(deal.amount_minor)} | ${deal.stage}`,
        href: `/gtm/crm?deal=${encodeURIComponent(deal.id)}`,
      });
    }

    for (const ch of channels) {
      items.push({
        kind: 'channel',
        id: ch.id,
        label: ch.name,
        subtitle: ch.topic,
        href: `/chat?channel=${encodeURIComponent(ch.id)}`,
      });
    }

    for (const doc of docs) {
      if (isForbiddenByOwnership(user, doc.owner_user_id)) continue;
      items.push({
        kind: 'doc',
        id: doc.id,
        label: doc.title,
        subtitle: doc.folder,
        href: `/docs?doc=${encodeURIComponent(doc.id)}`,
      });
    }

    for (const task of tasks) {
      if (isForbiddenByOwnership(user, task.owner_user_id)) continue;
      items.push({
        kind: 'task',
        id: task.id,
        label: task.title,
        subtitle: `${task.status} | ${task.assignee_name}`,
        href: `/tasks?task=${encodeURIComponent(task.id)}`,
      });
    }

    for (const env of envelopes) {
      const id = typeof env.id === 'string' ? env.id : '';
      const label =
        (typeof env.title === 'string' && env.title) ||
        (typeof env.subject === 'string' && env.subject) ||
        (typeof env.name === 'string' && env.name) ||
        id;
      const status = typeof env.status === 'string' ? env.status : 'envelope';
      const ownerId = typeof env.owner_user_id === 'string' ? env.owner_user_id : null;
      if (status === 'draft' && isForbiddenByOwnership(user, ownerId)) continue;
      if (!id || !label) continue;
      items.push({
        kind: 'envelope',
        id,
        label,
        subtitle: `Elephant Sign | ${status}`,
        href: `/sign?envelope=${encodeURIComponent(id)}`,
      });
    }

    for (const landing of landings) {
      const id = typeof landing.id === 'string' ? landing.id : '';
      const slug = typeof landing.slug === 'string' ? landing.slug : '';
      const label =
        (typeof landing.title === 'string' && landing.title) ||
        (typeof landing.headline === 'string' && landing.headline) ||
        (typeof landing.customer_name === 'string' && landing.customer_name) ||
        slug ||
        id;
      const status = typeof landing.status === 'string' ? landing.status : 'published';
      const ownerId = typeof landing.owner_user_id === 'string' ? landing.owner_user_id : null;
      if (status === 'draft' && isForbiddenByOwnership(user, ownerId)) continue;
      if (!id || !label) continue;
      items.push({
        kind: 'landing',
        id,
        label,
        subtitle: slug ? `/p/${slug}` : 'Landing Pages',
        href: slug ? `/landings?slug=${encodeURIComponent(slug)}` : '/landings',
      });
    }

    const filtered = q
      ? items.filter((item) => {
          const hay = `${item.label} ${item.subtitle ?? ''} ${item.kind}`.toLowerCase();
          return hay.includes(q);
        })
      : items;

    return jsonRes(filtered.slice(0, 24));
  }

  // =========================================================================
  // 9. Bidirectional References: GET /macro/references?kind=...&id=...
  // =========================================================================
  if (segs.length === 2 && segs[1] === 'references' && method === 'GET') {
    const kind = (url.searchParams.get('kind') ?? '').trim();
    const id = (url.searchParams.get('id') ?? '').trim();
    if (!id) {
      return jsonRes({ kind, id, references: [] as MacroReferenceItem[] });
    }

    const [channels, messages, docs, tasks] = await Promise.all([
      listRecords<MacroChannel>(d1, tenantId, 'channels'),
      listRecords<MacroChannelMessage>(d1, tenantId, 'channel_messages'),
      listRecords<MacroDoc>(d1, tenantId, 'workspace_docs'),
      listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
    ]);

    const channelMap = new Map(channels.map((ch) => [ch.id, ch]));
    const references: MacroReferenceItem[] = [];

    const matchesMention = (mentions: readonly MacroMention[]) =>
      mentions.some((m) => m.id === id && (!kind || m.kind === kind));

    for (const msg of messages) {
      if (matchesMention(msg.mentions) || msg.body.includes(id)) {
        const ch = channelMap.get(msg.channel_id);
        references.push({
          source_kind: 'chat',
          source_id: msg.id,
          title: ch ? `${ch.name} message` : 'Team Chat',
          snippet: msg.body.slice(0, 140),
          href: `/chat?channel=${encodeURIComponent(msg.channel_id)}&msg=${encodeURIComponent(msg.id)}`,
          author_name: msg.author_name,
          occurred_at: msg.created_at,
        });
      }
    }

    for (const doc of docs) {
      if (isForbiddenByOwnership(user, doc.owner_user_id)) continue;
      if (doc.id === id && kind === 'doc') continue;
      if (matchesMention(doc.mentions) || doc.content_md.includes(id)) {
        references.push({
          source_kind: 'doc',
          source_id: doc.id,
          title: doc.title,
          snippet: doc.content_md.replace(/^#+\s*/gm, '').slice(0, 140),
          href: `/docs?doc=${encodeURIComponent(doc.id)}`,
          author_name: doc.updated_by,
          occurred_at: doc.updated_at,
        });
      }
    }

    for (const task of tasks) {
      if (isForbiddenByOwnership(user, task.owner_user_id)) continue;
      if (task.id === id && kind === 'task') continue;
      const matchesSource = Boolean(
        task.source_ref && task.source_ref.id === id && (!kind || task.source_ref.kind === kind),
      );
      if (matchesSource || matchesMention(task.mentions)) {
        references.push({
          source_kind: 'task',
          source_id: task.id,
          title: task.title,
          snippet: `${task.status} | ${task.assignee_name}${task.due_date ? ` | Due ${task.due_date}` : ''}`,
          href: `/tasks?task=${encodeURIComponent(task.id)}`,
          author_name: task.assignee_name,
          occurred_at: task.updated_at,
        });
      }
    }

    references.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

    return jsonRes({ kind, id, references });
  }

  // =========================================================================
  // 10. Saved Views: GET / POST /macro/saved-views, DELETE /macro/saved-views/:id
  // =========================================================================
  if (segs.length === 2 && segs[1] === 'saved-views') {
    if (method === 'GET') {
      const kindFilter = (url.searchParams.get('kind') ?? '').trim().toLowerCase();
      const allViews = await listEdgeExtRecords<WorkspaceSavedView>(d1, tenantId, 'saved_views');
      const visible = allViews
        .filter((view) => {
          if (kindFilter && view.kind !== kindFilter) return false;
          if (view.shared) return true;
          if (user.role === 'admin') return true;
          return (
            view.owner_user_id === user.id ||
            view.owner_email.toLowerCase() === user.email.toLowerCase()
          );
        })
        .map((view) => resolveSavedViewForViewer(view, user));
      visible.sort((a, b) => a.created_at.localeCompare(b.created_at));
      return jsonRes(visible);
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        name?: string;
        kind?: WorkspaceSavedViewKind;
        shared?: boolean;
        filters?: unknown;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const name = stripEmDashes((body.name ?? '').trim()).slice(0, 80);
      if (!name) return errorRes(400, 'validation_error', 'Saved view name is required.');
      const kind: WorkspaceSavedViewKind =
        body.kind === 'inbox' || body.kind === 'docs' ? body.kind : 'tasks';

      const view: WorkspaceSavedView = {
        id: newPrefixedId('svw'),
        tenant_id: tenantId,
        kind,
        name,
        shared: Boolean(body.shared),
        owner_user_id: user.id,
        owner_email: user.email,
        owner_name: actorName,
        filters: sanitizeSavedViewFilters(body.filters),
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putEdgeExtRecord(d1, tenantId, 'saved_views', view.id, view, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'workspace.saved_view_created',
        actorId: user.email,
        entityType: 'saved_view',
        entityId: view.id,
        payload: { name: view.name, kind: view.kind, shared: view.shared },
        createdAt: nowStr,
      });

      return jsonRes(resolveSavedViewForViewer(view, user), 201);
    }
  }

  if (segs.length === 3 && segs[1] === 'saved-views') {
    const viewId = segs[2]!;
    const existing = await getEdgeExtRecord<WorkspaceSavedView>(d1, tenantId, 'saved_views', viewId);
    if (!existing) return errorRes(404, 'not_found', 'Saved view not found.');

    if (method === 'DELETE') {
      const isOwner =
        existing.owner_user_id === user.id ||
        existing.owner_email.toLowerCase() === user.email.toLowerCase();
      if (!isOwner && user.role !== 'admin') {
        return ownerForbiddenResponse('saved view');
      }
      await deleteEdgeExtRecord(d1, tenantId, 'saved_views', viewId);
      await appendAudit(d1, {
        tenantId,
        action: 'workspace.saved_view_deleted',
        actorId: user.email,
        entityType: 'saved_view',
        entityId: viewId,
        payload: { name: existing.name },
        createdAt: nowStr,
      });
      return jsonRes({ deleted: true, id: viewId });
    }
  }

  return errorRes(404, 'not_found', `Unknown Elephant workspace route: ${method} ${path}`);
}
