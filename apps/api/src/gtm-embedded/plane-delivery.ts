import type { Context } from 'hono';
import type { AppEnv, StaffUser } from '../types.js';
import { isForbiddenByOwnership, ownerForbiddenResponse } from './governance.js';
import {
  isValidTaskStateGroup,
  normalizeTaskStateTransition,
  statusToStateGroup,
  type MacroTask,
  type MacroTaskPriority,
  type MacroTaskStateGroup,
  type MacroTaskStatus,
} from './macro-workspace.js';
import {
  appendAudit,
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
// Domain Types: Plane Cycles, Modules, Intake Triage & Bidirectional Relations
// ============================================================================

export type CycleStatus = 'current' | 'upcoming' | 'completed' | 'draft';

export interface CycleBurndownPoint {
  date: string;
  remaining_tasks: number | null;
  remaining_points: number | null;
  ideal_tasks: number;
  ideal_points: number;
  completed_tasks_cumulative: number;
  completed_points_cumulative: number;
}

export interface CycleProgressSnapshot {
  captured_at: string;
  total_tasks: number;
  completed_tasks: number;
  incomplete_tasks: number;
  total_points: number;
  completed_points: number;
  completion_pct: number;
  rolled_over_task_ids: string[];
  target_cycle_id: string | null;
}

export interface WorkspaceCycle {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  start_date: string | null;
  end_date: string | null;
  owned_by: string;
  owner_email: string;
  archived_at: string | null;
  progress_snapshot: CycleProgressSnapshot | null;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceCycleWithMetrics extends WorkspaceCycle {
  status: CycleStatus;
  total_tasks: number;
  completed_tasks: number;
  started_tasks: number;
  unstarted_tasks: number;
  total_points: number;
  completed_points: number;
  completion_pct: number;
  days_remaining: number;
  burndown: CycleBurndownPoint[];
  tasks?: MacroTask[] | undefined;
}

export type ModuleStatus =
  | 'backlog'
  | 'planned'
  | 'in-progress'
  | 'paused'
  | 'completed'
  | 'cancelled';

export interface WorkspaceModuleLink {
  title: string;
  url: string;
}

export interface WorkspaceModule {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  status: ModuleStatus;
  lead_name: string;
  lead_email: string;
  start_date: string | null;
  target_date: string | null;
  links: WorkspaceModuleLink[];
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface WorkspaceModuleWithMetrics extends WorkspaceModule {
  total_tasks: number;
  completed_tasks: number;
  in_progress_tasks: number;
  todo_tasks: number;
  total_points: number;
  completed_points: number;
  completion_pct: number;
  tasks?: MacroTask[] | undefined;
}

export type IntakeStatus = 'pending' | 'accepted' | 'snoozed' | 'duplicate' | 'declined';
export type IntakeSource =
  | 'proof_room'
  | 'event_vip'
  | 'webhook'
  | 'internal'
  | 'email'
  | 'linkedin';

export interface WorkspaceIntakeItem {
  id: string;
  tenant_id: string;
  title: string;
  description: string;
  source: IntakeSource;
  source_email: string | null;
  source_name: string;
  source_company: string | null;
  priority: MacroTaskPriority;
  status: IntakeStatus;
  snoozed_till: string | null;
  duplicate_to_id: string | null;
  converted_task_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export type TaskRelationType = 'blocked_by' | 'blocking' | 'relates_to' | 'duplicate';

export interface TaskRelationRecord {
  id: string;
  tenant_id: string;
  source_task_id: string;
  target_task_id: string;
  relation_type: TaskRelationType;
  created_by: string;
  created_at: string;
}

export interface EnrichedTaskRelation extends TaskRelationRecord {
  target_title: string;
  target_status: MacroTaskStatus | null;
  target_state_group: MacroTaskStateGroup | null;
  target_priority: MacroTaskPriority | null;
}

// ============================================================================
// Pure Utilities & Plane Math
// ============================================================================

const FOUNDER_DIRECTORY: Record<string, string> = {
  'tony.walteur@gmail.com': 'Tony Walteur',
  'vincent.maquis@gmail.com': 'Vincent Maquis',
  'yanezsondagur@gmail.com': 'Yanez Sondagur',
};

const VALID_MODULE_STATUSES: ReadonlySet<string> = new Set([
  'backlog',
  'planned',
  'in-progress',
  'paused',
  'completed',
  'cancelled',
]);

const VALID_INTAKE_SOURCES: ReadonlySet<string> = new Set([
  'proof_room',
  'event_vip',
  'webhook',
  'internal',
  'email',
  'linkedin',
]);

const VALID_RELATION_TYPES: ReadonlySet<string> = new Set([
  'blocked_by',
  'blocking',
  'relates_to',
  'duplicate',
]);

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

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

function stripDashes(text: string): string {
  return text.replace(/\u2014/g, ' - ').replace(/\u2013/g, '-');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function toUtcDateStr(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseDateOnly(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  if (!DATE_ONLY_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

export function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function diffDaysUtc(fromDateStr: string, toDateStr: string): number {
  const fromMs = Date.parse(`${fromDateStr}T00:00:00.000Z`);
  const toMs = Date.parse(`${toDateStr}T00:00:00.000Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function isTaskCompleted(task: MacroTask): boolean {
  return task.status === 'done' || task.state_group === 'completed';
}

function taskPoints(task: MacroTask): number {
  if (typeof task.estimate_points === 'number' && Number.isFinite(task.estimate_points)) {
    return Math.max(0, task.estimate_points);
  }
  return 1;
}

function sanitizePriority(raw: unknown, fallback: MacroTaskPriority = 'medium'): MacroTaskPriority {
  if (raw === 'urgent' || raw === 'high' || raw === 'medium' || raw === 'low') return raw;
  return fallback;
}

function sanitizeLinks(raw: unknown): WorkspaceModuleLink[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkspaceModuleLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? stripDashes(obj.title.trim()) : '';
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!title || !url) continue;
    out.push({ title: title.slice(0, 120), url: url.slice(0, 400) });
  }
  return out;
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim().slice(0, 48));
}

/**
 * Plane derived cycle status rule:
 * - Closed/rolled-over cycles (with frozen progress_snapshot) -> 'completed'
 * - Null start or end date -> 'draft'
 * - start <= today <= end -> 'current'
 * - start > today -> 'upcoming'
 * - end < today -> 'completed'
 */
export function deriveCycleStatus(
  cycle: Pick<WorkspaceCycle, 'start_date' | 'end_date' | 'progress_snapshot'>,
  todayDateStr: string,
): CycleStatus {
  if (cycle.progress_snapshot) return 'completed';
  if (!cycle.start_date || !cycle.end_date) return 'draft';
  if (cycle.start_date <= todayDateStr && todayDateStr <= cycle.end_date) return 'current';
  if (cycle.start_date > todayDateStr) return 'upcoming';
  return 'completed';
}

/**
 * Plane daily burndown series:
 * Generates daily points `[start_date .. end_date]` inclusive with:
 * - `remaining_tasks` & `remaining_points` (`null` for future dates `> todayDateStr`)
 * - linear ideal lines `total * (1 - i / Math.max(1, N - 1))`
 */
export function computeCycleBurndown(
  cycle: Pick<WorkspaceCycle, 'start_date' | 'end_date'>,
  tasks: readonly MacroTask[],
  todayDateStr: string,
): CycleBurndownPoint[] {
  const start = parseDateOnly(cycle.start_date);
  const end = parseDateOnly(cycle.end_date);
  if (!start || !end || end < start) return [];

  const totalDays = Math.min(120, diffDaysUtc(start, end) + 1);
  const dates: string[] = [];
  for (let i = 0; i < totalDays; i += 1) {
    dates.push(addDaysToDateStr(start, i));
  }

  const totalTasks = tasks.length;
  const totalPoints = tasks.reduce((sum, t) => sum + taskPoints(t), 0);
  const denom = Math.max(1, dates.length - 1);

  return dates.map((date, i) => {
    const idealTasks = round2(totalTasks * (1 - i / denom));
    const idealPoints = round2(totalPoints * (1 - i / denom));

    if (date > todayDateStr) {
      return {
        date,
        remaining_tasks: null,
        remaining_points: null,
        ideal_tasks: idealTasks,
        ideal_points: idealPoints,
        completed_tasks_cumulative: 0,
        completed_points_cumulative: 0,
      };
    }

    let completedTasks = 0;
    let completedPoints = 0;
    for (const task of tasks) {
      if (!isTaskCompleted(task)) continue;
      const doneDate = (task.completed_at ?? task.updated_at).slice(0, 10);
      if (doneDate <= date) {
        completedTasks += 1;
        completedPoints += taskPoints(task);
      }
    }

    return {
      date,
      remaining_tasks: Math.max(0, totalTasks - completedTasks),
      remaining_points: Math.max(0, totalPoints - completedPoints),
      ideal_tasks: idealTasks,
      ideal_points: idealPoints,
      completed_tasks_cumulative: completedTasks,
      completed_points_cumulative: completedPoints,
    };
  });
}

/** Returns the exact inverse relation for bidirectional task links. */
export function inverseRelationType(type: TaskRelationType): TaskRelationType {
  if (type === 'blocked_by') return 'blocking';
  if (type === 'blocking') return 'blocked_by';
  return type;
}

/** Normalizes any date/ISO input to UTC midnight (`YYYY-MM-DDT00:00:00.000Z`). */
export function normalizeUtcMidnightIso(
  raw: string | null | undefined,
  fallbackNowMs: number,
  defaultDaysOffset = 3,
): string {
  const parsedDate = parseDateOnly(raw);
  if (parsedDate) return `${parsedDate}T00:00:00.000Z`;
  if (raw && typeof raw === 'string') {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return `${toUtcDateStr(ms)}T00:00:00.000Z`;
    }
  }
  const todayStr = toUtcDateStr(fallbackNowMs);
  return `${addDaysToDateStr(todayStr, defaultDaysOffset)}T00:00:00.000Z`;
}

// ============================================================================
// Idempotent Starter Seed for Cycles, Modules, Sprint Tasks & Intake Triage
// ============================================================================

const PLANE_SEED_META_KEY = '_plane_delivery_seeded_v1';

export async function ensurePlaneStarterData(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  const seeded = await getMeta(d1, tenantId, PLANE_SEED_META_KEY);
  if (seeded === '1') return;

  const today = toUtcDateStr(nowMs);
  const nowStr = nowIso(nowMs);
  const dayIso = (deltaDays: number, hourUtc = 14) => {
    const d = addDaysToDateStr(today, deltaDays);
    const hh = String(hourUtc).padStart(2, '0');
    return `${d}T${hh}:00:00.000Z`;
  };

  const cycles: WorkspaceCycle[] = [
    {
      id: 'cyc_q4_revenue_sprint',
      tenant_id: tenantId,
      name: 'Q4 Revenue Execution Sprint',
      description:
        '14-day revenue execution sprint covering sovereign proof rooms, VivaTech VIP outreach, and enterprise E-Sign closings.',
      start_date: addDaysToDateStr(today, -6),
      end_date: addDaysToDateStr(today, 7),
      owned_by: 'Tony Walteur',
      owner_email: 'tony.walteur@gmail.com',
      archived_at: null,
      progress_snapshot: null,
      created_at: dayIso(-7, 9),
      updated_at: nowStr,
    },
    {
      id: 'cyc_q1_sovereign_wave',
      tenant_id: tenantId,
      name: 'Q1 Sovereign Expansion Cycle',
      description:
        'Next 14-day delivery wave focused on EMEA regulated expansion, DACH FinTech proof rooms, and automated SLA guards.',
      start_date: addDaysToDateStr(today, 8),
      end_date: addDaysToDateStr(today, 21),
      owned_by: 'Vincent Maquis',
      owner_email: 'vincent.maquis@gmail.com',
      archived_at: null,
      progress_snapshot: null,
      created_at: dayIso(-4, 10),
      updated_at: nowStr,
    },
  ];

  const modules: WorkspaceModule[] = [
    {
      id: 'mod_vivatech_paris_gtm',
      tenant_id: tenantId,
      name: 'VivaTech Paris GTM Launch',
      description:
        'Speaker intelligence, executive dinner curation, T-21 warm outreach drafts, and onsite proof-room booking links for Paris.',
      status: 'in-progress',
      lead_name: 'Tony Walteur',
      lead_email: 'tony.walteur@gmail.com',
      start_date: addDaysToDateStr(today, -10),
      target_date: addDaysToDateStr(today, 12),
      links: [
        { title: 'Field Events Cockpit', url: '/events' },
        { title: 'Founders Discovery Booking', url: '/book/founders-discovery' },
      ],
      tags: ['events', 'paris', 'vivatech'],
      created_at: dayIso(-10, 9),
      updated_at: nowStr,
    },
    {
      id: 'mod_sovereign_proof_rooms',
      tenant_id: tenantId,
      name: 'Sovereign AI Proof Rooms',
      description:
        'Account-tailored interactive landing pages with embedded Rain briefing videos, live ROI calculators, and GDPR architecture specs.',
      status: 'in-progress',
      lead_name: 'Vincent Maquis',
      lead_email: 'vincent.maquis@gmail.com',
      start_date: addDaysToDateStr(today, -8),
      target_date: addDaysToDateStr(today, 18),
      links: [
        { title: 'Landing Pages Studio', url: '/landings' },
        { title: 'Elephant Video Library', url: '/videos' },
      ],
      tags: ['landings', 'proof', 'sovereign'],
      created_at: dayIso(-8, 11),
      updated_at: nowStr,
    },
    {
      id: 'mod_enterprise_esign_wave',
      tenant_id: tenantId,
      name: 'Enterprise E-Sign Close Wave',
      description:
        'Mutual NDA, EU DPA, and pilot Order Form sealing workflow with SHA-256 completion certificates and 48h follow-up SLAs.',
      status: 'planned',
      lead_name: 'Yanez Sondagur',
      lead_email: 'yanezsondagur@gmail.com',
      start_date: addDaysToDateStr(today, -3),
      target_date: addDaysToDateStr(today, 25),
      links: [
        { title: 'Elephant Sign Envelopes', url: '/sign' },
        { title: 'Contacts & Deals Pipeline', url: '/gtm/crm' },
      ],
      tags: ['esign', 'legal', 'closing'],
      created_at: dayIso(-3, 15),
      updated_at: nowStr,
    },
  ];

  const sprintTasks: MacroTask[] = [
    {
      id: 'task_sprint_01_vivatech_speakers',
      tenant_id: tenantId,
      title: 'Verify top 15 VivaTech Paris FinTech speakers with public citations',
      description:
        'Cross-check speaker roster via Elephant Live Web Intel and link matching Qonto, Alan, and Spendesk accounts.',
      status: 'done',
      state_group: 'completed',
      priority: 'high',
      assignee_name: 'Tony Walteur',
      assignee_email: 'tony.walteur@gmail.com',
      due_date: addDaysToDateStr(today, -4),
      scheduled_slot: null,
      source_ref: {
        kind: 'deal',
        id: 'deal_sample_qonto',
        label: 'Qonto Enterprise Outbound',
        href: '/gtm/crm?deal=deal_sample_qonto',
      },
      tags: ['sprint', 'vivatech', 'intel'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_vivatech_paris_gtm',
      parent_id: null,
      estimate_points: 3,
      completed_at: dayIso(-5, 16),
      created_by: 'tony.walteur@gmail.com',
      created_at: dayIso(-6, 9),
      updated_at: dayIso(-5, 16),
    },
    {
      id: 'task_sprint_02_proof_room_metrics',
      tenant_id: tenantId,
      title: 'Publish Alan EU sovereign proof room with 3-minute screening reel',
      description:
        'Wire CRO proof-proximity blocks, tenant isolation table, and direct Founders Discovery booking embed.',
      status: 'done',
      state_group: 'completed',
      priority: 'high',
      assignee_name: 'Vincent Maquis',
      assignee_email: 'vincent.maquis@gmail.com',
      due_date: addDaysToDateStr(today, -2),
      scheduled_slot: null,
      source_ref: {
        kind: 'deal',
        id: 'deal_sample_alan',
        label: 'Alan Commercial Proof Hub',
        href: '/gtm/crm?deal=deal_sample_alan',
      },
      tags: ['sprint', 'proof-room', 'alan'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_sovereign_proof_rooms',
      parent_id: null,
      estimate_points: 5,
      completed_at: dayIso(-3, 17),
      created_by: 'vincent.maquis@gmail.com',
      created_at: dayIso(-6, 10),
      updated_at: dayIso(-3, 17),
    },
    {
      id: 'task_sprint_03_esign_dpa_pack',
      tenant_id: tenantId,
      title: 'Assemble standard EU DPA & SHA-256 audit receipt pack for InfoSec',
      description:
        'Attach tamper-evident audit verification guide to Elephant Sign mutual agreement templates.',
      status: 'done',
      state_group: 'completed',
      priority: 'medium',
      assignee_name: 'Yanez Sondagur',
      assignee_email: 'yanezsondagur@gmail.com',
      due_date: addDaysToDateStr(today, -1),
      scheduled_slot: null,
      source_ref: {
        kind: 'envelope',
        id: 'env_veridian_nda',
        label: 'Veridian Mutual NDA',
        href: '/sign',
      },
      tags: ['sprint', 'esign', 'gdpr'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_enterprise_esign_wave',
      parent_id: null,
      estimate_points: 3,
      completed_at: dayIso(-1, 15),
      created_by: 'yanezsondagur@gmail.com',
      created_at: dayIso(-5, 11),
      updated_at: dayIso(-1, 15),
    },
    {
      id: 'task_sprint_04_spendesk_redline',
      tenant_id: tenantId,
      title: 'Finalize Spendesk DPA Clause 7.2 and route updated Order Form',
      description:
        'Incorporate procurement feedback on EU data residency clause and resend via Elephant Sign.',
      status: 'in_progress',
      state_group: 'started',
      priority: 'urgent',
      assignee_name: 'Yanez Sondagur',
      assignee_email: 'yanezsondagur@gmail.com',
      due_date: addDaysToDateStr(today, 2),
      scheduled_slot: null,
      source_ref: {
        kind: 'deal',
        id: 'deal_sample_spendesk',
        label: 'Spendesk Proposal',
        href: '/gtm/crm',
      },
      tags: ['sprint', 'esign', 'spendesk'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_enterprise_esign_wave',
      parent_id: null,
      estimate_points: 5,
      completed_at: null,
      created_by: 'tony.walteur@gmail.com',
      created_at: dayIso(-4, 9),
      updated_at: dayIso(0, 8),
    },
    {
      id: 'task_sprint_04_sub_security_faq',
      tenant_id: tenantId,
      title: 'Verify sub-processor list appendix for Spendesk CISO review',
      description: 'Double-check Cloudflare EU region pinning and zero-retention AI boundary notes.',
      status: 'todo',
      state_group: 'unstarted',
      priority: 'high',
      assignee_name: 'Vincent Maquis',
      assignee_email: 'vincent.maquis@gmail.com',
      due_date: addDaysToDateStr(today, 1),
      scheduled_slot: null,
      source_ref: null,
      tags: ['subtask', 'security', 'spendesk'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_enterprise_esign_wave',
      parent_id: 'task_sprint_04_spendesk_redline',
      estimate_points: 2,
      completed_at: null,
      created_by: 'yanezsondagur@gmail.com',
      created_at: dayIso(-2, 11),
      updated_at: dayIso(-1, 10),
    },
    {
      id: 'task_sprint_05_vivatech_dinner',
      tenant_id: tenantId,
      title: 'Confirm 12 VIP dinner seats and queue T-14 LinkedIn notes for approval',
      description:
        'Finalize Paris private dinner seating chart and stage assisted-manual LinkedIn invites in Approval Outbox.',
      status: 'in_progress',
      state_group: 'started',
      priority: 'high',
      assignee_name: 'Tony Walteur',
      assignee_email: 'tony.walteur@gmail.com',
      due_date: addDaysToDateStr(today, 3),
      scheduled_slot: null,
      source_ref: null,
      tags: ['sprint', 'vivatech', 'linkedin'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_vivatech_paris_gtm',
      parent_id: null,
      estimate_points: 3,
      completed_at: null,
      created_by: 'tony.walteur@gmail.com',
      created_at: dayIso(-3, 14),
      updated_at: dayIso(0, 9),
    },
    {
      id: 'task_sprint_06_payhawk_proof_room',
      tenant_id: tenantId,
      title: 'Launch Payhawk CFO proof room with ROI payback sensitivity model',
      description:
        'Clone sovereign template for Payhawk London team and embed GDPR isolation FAQ.',
      status: 'todo',
      state_group: 'unstarted',
      priority: 'medium',
      assignee_name: 'Vincent Maquis',
      assignee_email: 'vincent.maquis@gmail.com',
      due_date: addDaysToDateStr(today, 5),
      scheduled_slot: null,
      source_ref: null,
      tags: ['sprint', 'proof-room', 'payhawk'],
      mentions: [],
      cycle_id: 'cyc_q4_revenue_sprint',
      module_id: 'mod_sovereign_proof_rooms',
      parent_id: null,
      estimate_points: 3,
      completed_at: null,
      created_by: 'vincent.maquis@gmail.com',
      created_at: dayIso(-2, 13),
      updated_at: dayIso(-1, 12),
    },
  ];

  const starterRelations: TaskRelationRecord[] = [
    {
      id: 'trel_seed_01_fwd',
      tenant_id: tenantId,
      source_task_id: 'task_sprint_04_spendesk_redline',
      target_task_id: 'task_sprint_04_sub_security_faq',
      relation_type: 'blocked_by',
      created_by: 'yanezsondagur@gmail.com',
      created_at: dayIso(-2, 12),
    },
    {
      id: 'trel_seed_01_inv',
      tenant_id: tenantId,
      source_task_id: 'task_sprint_04_sub_security_faq',
      target_task_id: 'task_sprint_04_spendesk_redline',
      relation_type: 'blocking',
      created_by: 'yanezsondagur@gmail.com',
      created_at: dayIso(-2, 12),
    },
  ];

  const intakeItems: WorkspaceIntakeItem[] = [
    {
      id: 'intk_01_qonto_proof',
      tenant_id: tenantId,
      title: 'Qonto VP RevOps requested custom EU sovereign hosting appendix',
      description:
        'Claire Moreau opened the Qonto proof room twice and asked for the Cloudflare regional routing diagram before Monday committee review.',
      source: 'proof_room',
      source_email: 'claire.moreau@qonto.com',
      source_name: 'Claire Moreau',
      source_company: 'Qonto',
      priority: 'urgent',
      status: 'pending',
      snoozed_till: null,
      duplicate_to_id: null,
      converted_task_id: null,
      decided_by: null,
      decided_at: null,
      decision_note: null,
      tags: ['proof-room', 'qonto', 'infosec'],
      created_at: dayIso(-1, 16),
      updated_at: dayIso(-1, 16),
    },
    {
      id: 'intk_02_vivatech_vip',
      tenant_id: tenantId,
      title: 'VivaTech Paris speaker dinner seat request from Payhawk CFO office',
      description:
        'Inbound request via event landing page for 2 executive seats at the Thursday Paris founder dinner.',
      source: 'event_vip',
      source_email: 'hannah.reid@payhawk.com',
      source_name: 'Hannah Reid',
      source_company: 'Payhawk',
      priority: 'high',
      status: 'pending',
      snoozed_till: null,
      duplicate_to_id: null,
      converted_task_id: null,
      decided_by: null,
      decided_at: null,
      decision_note: null,
      tags: ['event', 'vivatech', 'vip'],
      created_at: dayIso(-1, 11),
      updated_at: dayIso(-1, 11),
    },
    {
      id: 'intk_03_webhook_alan',
      tenant_id: tenantId,
      title: 'Webhook lead: Alan CRO watched 92% of sovereign video screening',
      description:
        'Automated proof-room telemetry webhook triggered after Camille Laurent shared the Alan screening link with 2 security stakeholders.',
      source: 'webhook',
      source_email: 'camille.laurent@alan.com',
      source_name: 'Camille Laurent',
      source_company: 'Alan',
      priority: 'high',
      status: 'pending',
      snoozed_till: null,
      duplicate_to_id: null,
      converted_task_id: null,
      decided_by: null,
      decided_at: null,
      decision_note: null,
      tags: ['webhook', 'alan', 'high-intent'],
      created_at: dayIso(0, 7),
      updated_at: dayIso(0, 7),
    },
    {
      id: 'intk_04_esign_redline',
      tenant_id: tenantId,
      title: 'Internal sales ask: Expedite Spendesk DPA redline turnaround',
      description:
        'Deal desk asked for founder sign-off on liability cap wording before Thursday afternoon CFO review.',
      source: 'internal',
      source_email: 'vincent.maquis@gmail.com',
      source_name: 'Vincent Maquis',
      source_company: 'Spendesk',
      priority: 'high',
      status: 'pending',
      snoozed_till: null,
      duplicate_to_id: null,
      converted_task_id: null,
      decided_by: null,
      decided_at: null,
      decision_note: null,
      tags: ['legal', 'spendesk', 'closing'],
      created_at: dayIso(0, 8),
      updated_at: dayIso(0, 8),
    },
    {
      id: 'intk_05_nordic_partner',
      tenant_id: tenantId,
      title: 'Nordic FinTech reseller co-sell inquiry deferred to next sprint',
      description:
        'Stockholm advisory boutique proposed co-selling Rain playbooks in Q1. Snoozed until Q1 planning opens.',
      source: 'email',
      source_email: 'erik.lind@nordicfin.example',
      source_name: 'Erik Lind',
      source_company: 'NordicFin Advisory',
      priority: 'low',
      status: 'snoozed',
      snoozed_till: `${addDaysToDateStr(today, 4)}T00:00:00.000Z`,
      duplicate_to_id: null,
      converted_task_id: null,
      decided_by: 'tony.walteur@gmail.com',
      decided_at: dayIso(-2, 15),
      decision_note: 'Revisit once Q4 closing sprint finishes.',
      tags: ['partner', 'nordics'],
      created_at: dayIso(-3, 10),
      updated_at: dayIso(-2, 15),
    },
  ];

  const batch: BatchRecordInput[] = [
    ...cycles.map((c) => ({
      collection: 'workspace_cycles' as const,
      id: c.id,
      data: c,
      isSample: true,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    })),
    ...modules.map((m) => ({
      collection: 'workspace_modules' as const,
      id: m.id,
      data: m,
      isSample: true,
      createdAt: m.created_at,
      updatedAt: m.updated_at,
    })),
    ...sprintTasks.map((t) => ({
      collection: 'workspace_tasks' as const,
      id: t.id,
      data: t,
      isSample: true,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    })),
    ...starterRelations.map((r) => ({
      collection: 'task_relations' as const,
      id: r.id,
      data: r,
      isSample: true,
      createdAt: r.created_at,
      updatedAt: r.created_at,
    })),
    ...intakeItems.map((item) => ({
      collection: 'workspace_intake' as const,
      id: item.id,
      data: item,
      isSample: true,
      createdAt: item.created_at,
      updatedAt: item.updated_at,
    })),
  ];

  await putRecordsIfMissingBatch(d1, tenantId, batch);
  await setMeta(d1, tenantId, PLANE_SEED_META_KEY, '1');
}

// ============================================================================
// Core Service Functions (Reusable by HTTP Router, Lifecycle Engine & MCP)
// ============================================================================

function enrichCycleWithMetrics(
  cycle: WorkspaceCycle,
  allTasks: readonly MacroTask[],
  todayDateStr: string,
  includeTasks = false,
): WorkspaceCycleWithMetrics {
  const attachedTasks = allTasks.filter((t) => t.cycle_id === cycle.id);
  const status = deriveCycleStatus(cycle, todayDateStr);
  const burndown = computeCycleBurndown(cycle, attachedTasks, todayDateStr);

  const snap = cycle.progress_snapshot;
  let totalTasks: number;
  let completedTasks: number;
  let startedTasks: number;
  let unstartedTasks: number;
  let totalPoints: number;
  let completedPoints: number;
  let completionPct: number;

  if (snap) {
    totalTasks = snap.total_tasks;
    completedTasks = snap.completed_tasks;
    startedTasks = 0;
    unstartedTasks = snap.incomplete_tasks;
    totalPoints = snap.total_points;
    completedPoints = snap.completed_points;
    completionPct = snap.completion_pct;
  } else {
    totalTasks = attachedTasks.length;
    completedTasks = attachedTasks.filter(isTaskCompleted).length;
    startedTasks = attachedTasks.filter(
      (t) => !isTaskCompleted(t) && (t.status === 'in_progress' || t.state_group === 'started'),
    ).length;
    unstartedTasks = Math.max(0, totalTasks - completedTasks - startedTasks);
    totalPoints = attachedTasks.reduce((s, t) => s + taskPoints(t), 0);
    completedPoints = attachedTasks
      .filter(isTaskCompleted)
      .reduce((s, t) => s + taskPoints(t), 0);
    completionPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  }

  const daysRemaining =
    cycle.end_date && status === 'current'
      ? Math.max(0, diffDaysUtc(todayDateStr, cycle.end_date))
      : cycle.end_date && status === 'upcoming'
        ? Math.max(0, diffDaysUtc(todayDateStr, cycle.end_date))
        : 0;

  return {
    ...cycle,
    status,
    total_tasks: totalTasks,
    completed_tasks: completedTasks,
    started_tasks: startedTasks,
    unstarted_tasks: unstartedTasks,
    total_points: totalPoints,
    completed_points: completedPoints,
    completion_pct: completionPct,
    days_remaining: daysRemaining,
    burndown,
    ...(includeTasks ? { tasks: attachedTasks } : {}),
  };
}

function enrichModuleWithMetrics(
  mod: WorkspaceModule,
  allTasks: readonly MacroTask[],
  includeTasks = false,
): WorkspaceModuleWithMetrics {
  const attachedTasks = allTasks.filter((t) => t.module_id === mod.id);
  const totalTasks = attachedTasks.length;
  const completedTasks = attachedTasks.filter(isTaskCompleted).length;
  const inProgressTasks = attachedTasks.filter(
    (t) => !isTaskCompleted(t) && (t.status === 'in_progress' || t.state_group === 'started'),
  ).length;
  const todoTasks = Math.max(0, totalTasks - completedTasks - inProgressTasks);
  const totalPoints = attachedTasks.reduce((s, t) => s + taskPoints(t), 0);
  const completedPoints = attachedTasks
    .filter(isTaskCompleted)
    .reduce((s, t) => s + taskPoints(t), 0);
  const completionPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  return {
    ...mod,
    total_tasks: totalTasks,
    completed_tasks: completedTasks,
    in_progress_tasks: inProgressTasks,
    todo_tasks: todoTasks,
    total_points: totalPoints,
    completed_points: completedPoints,
    completion_pct: completionPct,
    ...(includeTasks ? { tasks: attachedTasks } : {}),
  };
}

export async function listCyclesWithMetrics(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  user?: StaffUser,
): Promise<WorkspaceCycleWithMetrics[]> {
  await ensurePlaneStarterData(d1, tenantId, nowMs);
  const today = toUtcDateStr(nowMs);
  const [cycles, rawTasks] = await Promise.all([
    listRecords<WorkspaceCycle>(d1, tenantId, 'workspace_cycles'),
    listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
  ]);
  const visibleTasks = user
    ? rawTasks.filter((t) => !isForbiddenByOwnership(user, t.owner_user_id))
    : rawTasks;

  const statusOrder: Record<CycleStatus, number> = {
    current: 0,
    upcoming: 1,
    draft: 2,
    completed: 3,
  };

  return cycles
    .map((cycle) => enrichCycleWithMetrics(cycle, visibleTasks, today, false))
    .sort((a, b) => {
      if (statusOrder[a.status] !== statusOrder[b.status]) {
        return statusOrder[a.status] - statusOrder[b.status];
      }
      return (b.start_date ?? '').localeCompare(a.start_date ?? '');
    });
}

export async function listModulesWithMetrics(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  user?: StaffUser,
): Promise<WorkspaceModuleWithMetrics[]> {
  await ensurePlaneStarterData(d1, tenantId, nowMs);
  const [modules, rawTasks] = await Promise.all([
    listRecords<WorkspaceModule>(d1, tenantId, 'workspace_modules'),
    listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
  ]);
  const visibleTasks = user
    ? rawTasks.filter((t) => !isForbiddenByOwnership(user, t.owner_user_id))
    : rawTasks;

  return modules
    .map((mod) => enrichModuleWithMetrics(mod, visibleTasks, false))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function listIntakeWithAutoUnsnooze(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  statusFilter?: string | null,
): Promise<{ items: WorkspaceIntakeItem[]; auto_unsnoozed_ids: string[] }> {
  await ensurePlaneStarterData(d1, tenantId, nowMs);
  const today = toUtcDateStr(nowMs);
  const nowStr = nowIso(nowMs);
  const allItems = await listRecords<WorkspaceIntakeItem>(d1, tenantId, 'workspace_intake');
  const autoUnsnoozedIds: string[] = [];

  const updatedItems: WorkspaceIntakeItem[] = [];
  for (const item of allItems) {
    if (item.status === 'snoozed' && item.snoozed_till && item.snoozed_till.slice(0, 10) <= today) {
      const unsnoozed: WorkspaceIntakeItem = {
        ...item,
        status: 'pending',
        snoozed_till: null,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'workspace_intake', item.id, unsnoozed, {
        createdAt: item.created_at,
        updatedAt: nowStr,
      });
      autoUnsnoozedIds.push(item.id);
      updatedItems.push(unsnoozed);
    } else {
      updatedItems.push(item);
    }
  }

  const statusOrder: Record<IntakeStatus, number> = {
    pending: 0,
    snoozed: 1,
    accepted: 2,
    duplicate: 3,
    declined: 4,
  };

  const filtered = statusFilter
    ? updatedItems.filter((i) => i.status === statusFilter)
    : updatedItems;

  filtered.sort((a, b) => {
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return b.created_at.localeCompare(a.created_at);
  });

  return { items: filtered, auto_unsnoozed_ids: autoUnsnoozedIds };
}

export interface RolloverCycleResult {
  closed_cycle: WorkspaceCycleWithMetrics;
  target_cycle: WorkspaceCycleWithMetrics;
  snapshot: CycleProgressSnapshot;
  moved_task_ids: string[];
  moved_count: number;
}

export async function rolloverCycle(
  d1: D1Database,
  tenantId: string,
  cycleId: string,
  opts: {
    targetCycleId?: string | null | undefined;
    nextCycleName?: string | undefined;
    actorEmail: string;
    actorName: string;
    nowMs: number;
  },
): Promise<{ ok: true; data: RolloverCycleResult } | { ok: false; status: number; code: string; error: string }> {
  await ensurePlaneStarterData(d1, tenantId, opts.nowMs);
  const closing = await getRecord<WorkspaceCycle>(d1, tenantId, 'workspace_cycles', cycleId);
  if (!closing) {
    return { ok: false, status: 404, code: 'not_found', error: 'Cycle not found.' };
  }
  if (closing.progress_snapshot) {
    return {
      ok: false,
      status: 409,
      code: 'cycle_already_rolled_over',
      error: 'Cycle has already been rolled over and its progress_snapshot is immutable.',
    };
  }

  const today = toUtcDateStr(opts.nowMs);
  const nowStr = nowIso(opts.nowMs);
  const [allCycles, allTasks] = await Promise.all([
    listRecords<WorkspaceCycle>(d1, tenantId, 'workspace_cycles'),
    listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
  ]);

  let targetCycle: WorkspaceCycle | null;
  if (opts.targetCycleId && opts.targetCycleId.trim()) {
    if (opts.targetCycleId.trim() === cycleId) {
      return {
        ok: false,
        status: 400,
        code: 'validation_error',
        error: 'Target rollover cycle must differ from the closing cycle.',
      };
    }
    targetCycle = allCycles.find((c) => c.id === opts.targetCycleId!.trim()) ?? null;
    if (!targetCycle) {
      return {
        ok: false,
        status: 404,
        code: 'not_found',
        error: 'Target rollover cycle not found.',
      };
    }
  } else {
    targetCycle =
      allCycles
        .filter((c) => c.id !== cycleId && deriveCycleStatus(c, today) === 'upcoming')
        .sort((a, b) => (a.start_date ?? '').localeCompare(b.start_date ?? ''))[0] ?? null;

    if (!targetCycle) {
      const nextStart = addDaysToDateStr(closing.end_date ?? today, 1);
      const nextEnd = addDaysToDateStr(nextStart, 13);
      targetCycle = {
        id: newPrefixedId('cyc'),
        tenant_id: tenantId,
        name: stripDashes(opts.nextCycleName?.trim() || `${closing.name} - Rollover`),
        description: `Auto-created rollover cycle continuing incomplete work from ${closing.name}.`,
        start_date: nextStart,
        end_date: nextEnd,
        owned_by: opts.actorName,
        owner_email: opts.actorEmail,
        archived_at: null,
        progress_snapshot: null,
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'workspace_cycles', targetCycle.id, targetCycle, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
    }
  }

  const cycleTasks = allTasks.filter((t) => t.cycle_id === cycleId);
  const completedTasks = cycleTasks.filter(isTaskCompleted);
  const incompleteTasks = cycleTasks.filter((t) => !isTaskCompleted(t));

  const totalPoints = cycleTasks.reduce((s, t) => s + taskPoints(t), 0);
  const completedPoints = completedTasks.reduce((s, t) => s + taskPoints(t), 0);
  const completionPct =
    cycleTasks.length > 0 ? Math.round((completedTasks.length / cycleTasks.length) * 100) : 100;

  const movedTaskIds: string[] = [];
  for (const task of incompleteTasks) {
    const moved: MacroTask = {
      ...task,
      cycle_id: targetCycle.id,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'workspace_tasks', task.id, moved, {
      createdAt: task.created_at,
      updatedAt: nowStr,
    });
    movedTaskIds.push(task.id);
  }

  const snapshot: CycleProgressSnapshot = {
    captured_at: nowStr,
    total_tasks: cycleTasks.length,
    completed_tasks: completedTasks.length,
    incomplete_tasks: incompleteTasks.length,
    total_points: totalPoints,
    completed_points: completedPoints,
    completion_pct: completionPct,
    rolled_over_task_ids: movedTaskIds,
    target_cycle_id: targetCycle.id,
  };

  const closedCycleRecord: WorkspaceCycle = {
    ...closing,
    archived_at: nowStr,
    progress_snapshot: snapshot,
    updated_at: nowStr,
  };

  await putRecord(d1, tenantId, 'workspace_cycles', closing.id, closedCycleRecord, {
    createdAt: closing.created_at,
    updatedAt: nowStr,
  });

  await appendAudit(d1, {
    tenantId,
    action: 'plane.cycle_rolled_over',
    actorId: opts.actorEmail,
    entityType: 'workspace_cycle',
    entityId: closing.id,
    payload: {
      target_cycle_id: targetCycle.id,
      moved_count: movedTaskIds.length,
      completion_pct: completionPct,
    },
    createdAt: nowStr,
  });

  const refreshedTasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
  return {
    ok: true,
    data: {
      closed_cycle: enrichCycleWithMetrics(closedCycleRecord, refreshedTasks, today, true),
      target_cycle: enrichCycleWithMetrics(targetCycle, refreshedTasks, today, true),
      snapshot,
      moved_task_ids: movedTaskIds,
      moved_count: movedTaskIds.length,
    },
  };
}

export async function decideIntakeItem(
  d1: D1Database,
  tenantId: string,
  intakeId: string,
  input: {
    action: string;
    snoozed_till?: string | null | undefined;
    snooze_days?: number | undefined;
    duplicate_to_id?: string | null | undefined;
    note?: string | null | undefined;
    cycle_id?: string | null | undefined;
    module_id?: string | null | undefined;
    priority?: MacroTaskPriority | undefined;
    assignee_email?: string | undefined;
    assignee_name?: string | undefined;
    estimate_points?: number | undefined;
    user: StaffUser;
    nowMs: number;
  },
): Promise<
  | { ok: true; item: WorkspaceIntakeItem; task: MacroTask | null }
  | { ok: false; status: number; code: string; error: string }
> {
  await ensurePlaneStarterData(d1, tenantId, input.nowMs);
  const existing = await getRecord<WorkspaceIntakeItem>(d1, tenantId, 'workspace_intake', intakeId);
  if (!existing) {
    return { ok: false, status: 404, code: 'not_found', error: 'Intake item not found.' };
  }

  const nowStr = nowIso(input.nowMs);
  const rawAction = input.action.trim().toLowerCase();
  const actorName =
    input.user.name?.trim() ||
    FOUNDER_DIRECTORY[input.user.email.toLowerCase()] ||
    input.user.email;

  if (rawAction === 'accept' || rawAction === 'accepted') {
    const assigneeEmail = input.assignee_email?.trim() || input.user.email;
    const assigneeName =
      input.assignee_name?.trim() ||
      FOUNDER_DIRECTORY[assigneeEmail.toLowerCase()] ||
      actorName;

    const estimatePoints =
      typeof input.estimate_points === 'number' && Number.isFinite(input.estimate_points)
        ? Math.max(0, Math.min(100, Math.round(input.estimate_points)))
        : 2;

    const task: MacroTask = {
      id: newPrefixedId('task'),
      tenant_id: tenantId,
      title: existing.title,
      description: existing.description,
      status: 'todo',
      state_group: 'unstarted',
      priority: sanitizePriority(input.priority, existing.priority),
      assignee_name: assigneeName,
      assignee_email: assigneeEmail,
      due_date: addDaysToDateStr(toUtcDateStr(input.nowMs), 2),
      scheduled_slot: null,
      source_ref: {
        kind: 'intake',
        id: existing.id,
        label: `Intake (${existing.source})`,
        href: `/tasks?tab=intake&intake=${encodeURIComponent(existing.id)}`,
      },
      tags: [...new Set(['from-intake', existing.source, ...existing.tags])],
      mentions: [],
      cycle_id: input.cycle_id?.trim() || null,
      module_id: input.module_id?.trim() || null,
      parent_id: null,
      estimate_points: estimatePoints,
      completed_at: null,
      created_by: input.user.email,
      owner_user_id: input.user.id,
      created_at: nowStr,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_tasks', task.id, task, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    const updated: WorkspaceIntakeItem = {
      ...existing,
      status: 'accepted',
      snoozed_till: null,
      duplicate_to_id: null,
      converted_task_id: task.id,
      decided_by: input.user.email,
      decided_at: nowStr,
      decision_note: input.note !== undefined ? input.note : existing.decision_note,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_intake', existing.id, updated, {
      createdAt: existing.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'plane.intake_accepted',
      actorId: input.user.email,
      entityType: 'workspace_intake',
      entityId: existing.id,
      payload: { task_id: task.id, cycle_id: task.cycle_id, module_id: task.module_id },
      createdAt: nowStr,
    });

    return { ok: true, item: updated, task };
  }

  if (rawAction === 'snooze' || rawAction === 'snoozed') {
    const snoozeDays =
      typeof input.snooze_days === 'number' && Number.isFinite(input.snooze_days)
        ? Math.max(1, Math.min(90, Math.round(input.snooze_days)))
        : 3;
    const snoozedTill = normalizeUtcMidnightIso(input.snoozed_till, input.nowMs, snoozeDays);

    const updated: WorkspaceIntakeItem = {
      ...existing,
      status: 'snoozed',
      snoozed_till: snoozedTill,
      duplicate_to_id: null,
      decided_by: input.user.email,
      decided_at: nowStr,
      decision_note: input.note !== undefined ? input.note : existing.decision_note,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_intake', existing.id, updated, {
      createdAt: existing.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'plane.intake_snoozed',
      actorId: input.user.email,
      entityType: 'workspace_intake',
      entityId: existing.id,
      payload: { snoozed_till: snoozedTill },
      createdAt: nowStr,
    });

    return { ok: true, item: updated, task: null };
  }

  if (rawAction === 'duplicate' || rawAction === 'duplicated') {
    const dupId = input.duplicate_to_id?.trim() || '';
    if (!dupId) {
      return {
        ok: false,
        status: 400,
        code: 'validation_error',
        error: 'duplicate_to_id is required when marking an intake item as duplicate.',
      };
    }

    const updated: WorkspaceIntakeItem = {
      ...existing,
      status: 'duplicate',
      snoozed_till: null,
      duplicate_to_id: dupId,
      decided_by: input.user.email,
      decided_at: nowStr,
      decision_note: input.note !== undefined ? input.note : existing.decision_note,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_intake', existing.id, updated, {
      createdAt: existing.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'plane.intake_marked_duplicate',
      actorId: input.user.email,
      entityType: 'workspace_intake',
      entityId: existing.id,
      payload: { duplicate_to_id: dupId },
      createdAt: nowStr,
    });

    return { ok: true, item: updated, task: null };
  }

  if (rawAction === 'reject' || rawAction === 'decline' || rawAction === 'declined') {
    const updated: WorkspaceIntakeItem = {
      ...existing,
      status: 'declined',
      snoozed_till: null,
      decided_by: input.user.email,
      decided_at: nowStr,
      decision_note: input.note !== undefined ? input.note : existing.decision_note,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_intake', existing.id, updated, {
      createdAt: existing.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'plane.intake_declined',
      actorId: input.user.email,
      entityType: 'workspace_intake',
      entityId: existing.id,
      payload: { note: updated.decision_note },
      createdAt: nowStr,
    });

    return { ok: true, item: updated, task: null };
  }

  if (rawAction === 'reopen' || rawAction === 'pending') {
    const updated: WorkspaceIntakeItem = {
      ...existing,
      status: 'pending',
      snoozed_till: null,
      duplicate_to_id: null,
      decided_by: input.user.email,
      decided_at: nowStr,
      decision_note: input.note !== undefined ? input.note : existing.decision_note,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'workspace_intake', existing.id, updated, {
      createdAt: existing.created_at,
      updatedAt: nowStr,
    });

    return { ok: true, item: updated, task: null };
  }

  return {
    ok: false,
    status: 400,
    code: 'validation_error',
    error: `Unsupported intake action "${input.action}". Use accept, snooze, duplicate, decline, or reopen.`,
  };
}

/** Consolidated Plane delivery snapshot used by MCP `elephant_list_cycles_and_intake`. */
export async function listPlaneCyclesAndIntakeSummary(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  opts: {
    user?: StaffUser | undefined;
    includeBurndown?: boolean | undefined;
    intakeStatus?: string | null | undefined;
  } = {},
): Promise<{
  cycles: WorkspaceCycleWithMetrics[];
  modules: WorkspaceModuleWithMetrics[];
  intake: WorkspaceIntakeItem[];
  auto_unsnoozed_ids: string[];
  counts: {
    active_cycles: number;
    upcoming_cycles: number;
    modules: number;
    pending_intake: number;
    snoozed_intake: number;
  };
}> {
  const [cycles, modules, intakeRes] = await Promise.all([
    listCyclesWithMetrics(d1, tenantId, nowMs, opts.user),
    listModulesWithMetrics(d1, tenantId, nowMs, opts.user),
    listIntakeWithAutoUnsnooze(d1, tenantId, nowMs, opts.intakeStatus ?? null),
  ]);

  const includeBurndown = opts.includeBurndown !== false;
  const formattedCycles = includeBurndown
    ? cycles
    : cycles.map((c) => ({ ...c, burndown: [] }));

  return {
    cycles: formattedCycles,
    modules,
    intake: intakeRes.items,
    auto_unsnoozed_ids: intakeRes.auto_unsnoozed_ids,
    counts: {
      active_cycles: cycles.filter((c) => c.status === 'current').length,
      upcoming_cycles: cycles.filter((c) => c.status === 'upcoming').length,
      modules: modules.length,
      pending_intake: intakeRes.items.filter((i) => i.status === 'pending').length,
      snoozed_intake: intakeRes.items.filter((i) => i.status === 'snoozed').length,
    },
  };
}

// ============================================================================
// HTTP Route Handler: /macro/cycles*, /macro/modules*, /macro/intake*,
//                     /macro/tasks/bulk, /macro/tasks/:id/relations*, /subtasks
// ============================================================================

export async function handlePlaneDeliveryRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, method, path, nowMs } = opts;
  if (!path.startsWith('/macro/')) return null;

  const segs = path.split('/').filter(Boolean);
  if (segs[0] !== 'macro') return null;
  const head = segs[1] ?? '';

  const isPlaneRoute =
    head === 'cycles' ||
    head === 'modules' ||
    head === 'intake' ||
    (head === 'tasks' && segs[2] === 'bulk') ||
    (head === 'tasks' &&
      segs.length >= 4 &&
      (segs[3] === 'relations' || segs[3] === 'subtasks'));

  if (!isPlaneRoute) return null;

  await ensurePlaneStarterData(d1, tenantId, nowMs);
  const nowStr = nowIso(nowMs);
  const today = toUtcDateStr(nowMs);
  const actorName =
    user.name?.trim() || FOUNDER_DIRECTORY[user.email.toLowerCase()] || user.email;

  // -------------------------------------------------------------------------
  // 1. Cycles: GET/POST /macro/cycles, GET/PATCH/DELETE /macro/cycles/:id,
  //            POST /macro/cycles/:id/tasks, DELETE /macro/cycles/:id/tasks/:taskId,
  //            POST /macro/cycles/:id/rollover
  // -------------------------------------------------------------------------
  if (head === 'cycles') {
    if (segs.length === 2) {
      if (method === 'GET') {
        const cycles = await listCyclesWithMetrics(d1, tenantId, nowMs, user);
        return jsonRes({ cycles, total: cycles.length });
      }
      if (method === 'POST') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          start_date?: string | null;
          end_date?: string | null;
          owned_by?: string;
          owner_email?: string;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
        const name = stripDashes(body.name?.trim() ?? '');
        if (!name) return errorRes(400, 'validation_error', 'Cycle name is required.');

        const startDate = parseDateOnly(body.start_date);
        const endDate = parseDateOnly(body.end_date);
        if (startDate && endDate && endDate < startDate) {
          return errorRes(400, 'validation_error', 'end_date must be on or after start_date.');
        }

        const ownerEmail = body.owner_email?.trim() || user.email;
        const ownedBy =
          body.owned_by?.trim() || FOUNDER_DIRECTORY[ownerEmail.toLowerCase()] || actorName;

        const cycle: WorkspaceCycle = {
          id: newPrefixedId('cyc'),
          tenant_id: tenantId,
          name,
          description: stripDashes(body.description?.trim() ?? ''),
          start_date: startDate,
          end_date: endDate,
          owned_by: ownedBy,
          owner_email: ownerEmail,
          archived_at: null,
          progress_snapshot: null,
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workspace_cycles', cycle.id, cycle, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'plane.cycle_created',
          actorId: user.email,
          entityType: 'workspace_cycle',
          entityId: cycle.id,
          payload: { name: cycle.name, start_date: cycle.start_date, end_date: cycle.end_date },
          createdAt: nowStr,
        });

        return jsonRes(enrichCycleWithMetrics(cycle, [], today, true), 201);
      }
    }

    if (segs.length === 3) {
      const cycleId = segs[2]!;
      const existing = await getRecord<WorkspaceCycle>(d1, tenantId, 'workspace_cycles', cycleId);
      if (!existing) return errorRes(404, 'not_found', 'Cycle not found.');

      if (method === 'GET') {
        const tasks = (await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks')).filter(
          (t) => !isForbiddenByOwnership(user, t.owner_user_id),
        );
        return jsonRes(enrichCycleWithMetrics(existing, tasks, today, true));
      }

      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          start_date?: string | null;
          end_date?: string | null;
          owned_by?: string;
          owner_email?: string;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

        const nextStart =
          body.start_date !== undefined ? parseDateOnly(body.start_date) : existing.start_date;
        const nextEnd =
          body.end_date !== undefined ? parseDateOnly(body.end_date) : existing.end_date;
        if (nextStart && nextEnd && nextEnd < nextStart) {
          return errorRes(400, 'validation_error', 'end_date must be on or after start_date.');
        }

        const updated: WorkspaceCycle = {
          ...existing,
          name:
            body.name !== undefined && body.name.trim()
              ? stripDashes(body.name.trim())
              : existing.name,
          description:
            body.description !== undefined
              ? stripDashes(body.description.trim())
              : existing.description,
          start_date: nextStart,
          end_date: nextEnd,
          owned_by: body.owned_by?.trim() || existing.owned_by,
          owner_email: body.owner_email?.trim() || existing.owner_email,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workspace_cycles', cycleId, updated, {
          createdAt: existing.created_at,
          updatedAt: nowStr,
        });

        const tasks = (await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks')).filter(
          (t) => !isForbiddenByOwnership(user, t.owner_user_id),
        );
        return jsonRes(enrichCycleWithMetrics(updated, tasks, today, true));
      }

      if (method === 'DELETE') {
        const tasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
        for (const t of tasks) {
          if (t.cycle_id === cycleId) {
            await putRecord(
              d1,
              tenantId,
              'workspace_tasks',
              t.id,
              { ...t, cycle_id: null, updated_at: nowStr },
              { createdAt: t.created_at, updatedAt: nowStr },
            );
          }
        }
        await deleteRecord(d1, tenantId, 'workspace_cycles', cycleId);
        return jsonRes({ deleted: true, id: cycleId });
      }
    }

    // GET /macro/cycles/:id/burndown
    if (segs.length === 4 && segs[3] === 'burndown' && method === 'GET') {
      const cycleId = segs[2]!;
      const cycle = await getRecord<WorkspaceCycle>(d1, tenantId, 'workspace_cycles', cycleId);
      if (!cycle) return errorRes(404, 'not_found', 'Cycle not found.');
      const tasks = (await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks')).filter(
        (t) => !isForbiddenByOwnership(user, t.owner_user_id),
      );
      const enriched = enrichCycleWithMetrics(cycle, tasks, today, false);
      return jsonRes({
        cycle_id: cycle.id,
        start_date: cycle.start_date ?? '',
        end_date: cycle.end_date ?? '',
        total_tasks: enriched.total_tasks,
        total_points: enriched.total_points,
        series: enriched.burndown,
        burndown: enriched.burndown,
      });
    }

    // POST /macro/cycles/:id/tasks
    if (segs.length === 4 && segs[3] === 'tasks' && method === 'POST') {
      const cycleId = segs[2]!;
      const cycle = await getRecord<WorkspaceCycle>(d1, tenantId, 'workspace_cycles', cycleId);
      if (!cycle) return errorRes(404, 'not_found', 'Cycle not found.');

      const body = await readJsonBody<{ task_ids?: string[] }>(c);
      if (!body || !Array.isArray(body.task_ids) || body.task_ids.length === 0) {
        return errorRes(400, 'validation_error', 'task_ids must be a non-empty array.');
      }

      const attachedIds: string[] = [];
      for (const taskId of body.task_ids) {
        if (typeof taskId !== 'string' || !taskId.trim()) continue;
        const task = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId.trim());
        if (!task || isForbiddenByOwnership(user, task.owner_user_id)) continue;
        await putRecord(
          d1,
          tenantId,
          'workspace_tasks',
          task.id,
          { ...task, cycle_id: cycleId, updated_at: nowStr },
          { createdAt: task.created_at, updatedAt: nowStr },
        );
        attachedIds.push(task.id);
      }

      const allTasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
      return jsonRes({
        cycle: enrichCycleWithMetrics(cycle, allTasks, today, true),
        attached_task_ids: attachedIds,
      });
    }

    // DELETE /macro/cycles/:id/tasks/:taskId
    if (segs.length === 5 && segs[3] === 'tasks' && method === 'DELETE') {
      const cycleId = segs[2]!;
      const taskId = segs[4]!;
      const task = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId);
      if (!task) return errorRes(404, 'not_found', 'Task not found.');
      if (isForbiddenByOwnership(user, task.owner_user_id)) {
        return ownerForbiddenResponse('task');
      }
      if (task.cycle_id === cycleId) {
        await putRecord(
          d1,
          tenantId,
          'workspace_tasks',
          task.id,
          { ...task, cycle_id: null, updated_at: nowStr },
          { createdAt: task.created_at, updatedAt: nowStr },
        );
      }
      return jsonRes({ removed: true, cycle_id: cycleId, task_id: taskId });
    }

    // POST /macro/cycles/:id/rollover
    if (segs.length === 4 && segs[3] === 'rollover' && method === 'POST') {
      const cycleId = segs[2]!;
      const body = await readJsonBody<{
        target_cycle_id?: string | null;
        next_cycle_name?: string;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const result = await rolloverCycle(d1, tenantId, cycleId, {
        targetCycleId: body.target_cycle_id,
        nextCycleName: body.next_cycle_name,
        actorEmail: user.email,
        actorName,
        nowMs,
      });

      if (!result.ok) {
        return errorRes(result.status, result.code, result.error);
      }
      return jsonRes(result.data);
    }
  }

  // -------------------------------------------------------------------------
  // 2. Modules (Initiatives): GET/POST /macro/modules, GET/PATCH/DELETE /macro/modules/:id,
  //                           POST /macro/modules/:id/tasks
  // -------------------------------------------------------------------------
  if (head === 'modules') {
    if (segs.length === 2) {
      if (method === 'GET') {
        const modules = await listModulesWithMetrics(d1, tenantId, nowMs, user);
        return jsonRes({ modules, total: modules.length });
      }
      if (method === 'POST') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          status?: ModuleStatus;
          lead_name?: string;
          lead_email?: string;
          start_date?: string | null;
          target_date?: string | null;
          links?: unknown;
          tags?: unknown;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
        const name = stripDashes(body.name?.trim() ?? '');
        if (!name) return errorRes(400, 'validation_error', 'Module name is required.');

        const leadEmail = body.lead_email?.trim() || user.email;
        const leadName =
          body.lead_name?.trim() || FOUNDER_DIRECTORY[leadEmail.toLowerCase()] || actorName;
        const status: ModuleStatus =
          typeof body.status === 'string' && VALID_MODULE_STATUSES.has(body.status)
            ? (body.status as ModuleStatus)
            : 'planned';

        const mod: WorkspaceModule = {
          id: newPrefixedId('mod'),
          tenant_id: tenantId,
          name,
          description: stripDashes(body.description?.trim() ?? ''),
          status,
          lead_name: leadName,
          lead_email: leadEmail,
          start_date: parseDateOnly(body.start_date),
          target_date: parseDateOnly(body.target_date),
          links: sanitizeLinks(body.links),
          tags: sanitizeTags(body.tags),
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workspace_modules', mod.id, mod, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'plane.module_created',
          actorId: user.email,
          entityType: 'workspace_module',
          entityId: mod.id,
          payload: { name: mod.name, status: mod.status },
          createdAt: nowStr,
        });

        return jsonRes(enrichModuleWithMetrics(mod, [], true), 201);
      }
    }

    if (segs.length === 3) {
      const moduleId = segs[2]!;
      const existing = await getRecord<WorkspaceModule>(d1, tenantId, 'workspace_modules', moduleId);
      if (!existing) return errorRes(404, 'not_found', 'Module not found.');

      if (method === 'GET') {
        const tasks = (await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks')).filter(
          (t) => !isForbiddenByOwnership(user, t.owner_user_id),
        );
        return jsonRes(enrichModuleWithMetrics(existing, tasks, true));
      }

      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          status?: ModuleStatus;
          lead_name?: string;
          lead_email?: string;
          start_date?: string | null;
          target_date?: string | null;
          links?: unknown;
          tags?: unknown;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

        const updated: WorkspaceModule = {
          ...existing,
          name:
            body.name !== undefined && body.name.trim()
              ? stripDashes(body.name.trim())
              : existing.name,
          description:
            body.description !== undefined
              ? stripDashes(body.description.trim())
              : existing.description,
          status:
            typeof body.status === 'string' && VALID_MODULE_STATUSES.has(body.status)
              ? (body.status as ModuleStatus)
              : existing.status,
          lead_name: body.lead_name?.trim() || existing.lead_name,
          lead_email: body.lead_email?.trim() || existing.lead_email,
          start_date:
            body.start_date !== undefined ? parseDateOnly(body.start_date) : existing.start_date,
          target_date:
            body.target_date !== undefined ? parseDateOnly(body.target_date) : existing.target_date,
          links: body.links !== undefined ? sanitizeLinks(body.links) : existing.links,
          tags: body.tags !== undefined ? sanitizeTags(body.tags) : existing.tags,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workspace_modules', moduleId, updated, {
          createdAt: existing.created_at,
          updatedAt: nowStr,
        });

        const tasks = (await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks')).filter(
          (t) => !isForbiddenByOwnership(user, t.owner_user_id),
        );
        return jsonRes(enrichModuleWithMetrics(updated, tasks, true));
      }

      if (method === 'DELETE') {
        const tasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
        for (const t of tasks) {
          if (t.module_id === moduleId) {
            await putRecord(
              d1,
              tenantId,
              'workspace_tasks',
              t.id,
              { ...t, module_id: null, updated_at: nowStr },
              { createdAt: t.created_at, updatedAt: nowStr },
            );
          }
        }
        await deleteRecord(d1, tenantId, 'workspace_modules', moduleId);
        return jsonRes({ deleted: true, id: moduleId });
      }
    }

    // POST /macro/modules/:id/tasks
    if (segs.length === 4 && segs[3] === 'tasks' && method === 'POST') {
      const moduleId = segs[2]!;
      const mod = await getRecord<WorkspaceModule>(d1, tenantId, 'workspace_modules', moduleId);
      if (!mod) return errorRes(404, 'not_found', 'Module not found.');

      const body = await readJsonBody<{ task_ids?: string[] }>(c);
      if (!body || !Array.isArray(body.task_ids) || body.task_ids.length === 0) {
        return errorRes(400, 'validation_error', 'task_ids must be a non-empty array.');
      }

      const attachedIds: string[] = [];
      for (const taskId of body.task_ids) {
        if (typeof taskId !== 'string' || !taskId.trim()) continue;
        const task = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId.trim());
        if (!task || isForbiddenByOwnership(user, task.owner_user_id)) continue;
        await putRecord(
          d1,
          tenantId,
          'workspace_tasks',
          task.id,
          { ...task, module_id: moduleId, updated_at: nowStr },
          { createdAt: task.created_at, updatedAt: nowStr },
        );
        attachedIds.push(task.id);
      }

      const allTasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
      return jsonRes({
        module: enrichModuleWithMetrics(mod, allTasks, true),
        attached_task_ids: attachedIds,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 3. Intake / Triage: GET/POST /macro/intake, GET/PATCH/DELETE /macro/intake/:id,
  //                     POST /macro/intake/:id/decide
  // -------------------------------------------------------------------------
  if (head === 'intake') {
    if (segs.length === 2) {
      if (method === 'GET') {
        const reqUrl = new URL(c.req.url);
        const statusFilter = reqUrl.searchParams.get('status')?.trim() || null;
        const { items, auto_unsnoozed_ids } = await listIntakeWithAutoUnsnooze(
          d1,
          tenantId,
          nowMs,
          statusFilter,
        );
        return jsonRes({
          items,
          total: items.length,
          auto_unsnoozed_ids,
          pending_count: items.filter((i) => i.status === 'pending').length,
        });
      }

      if (method === 'POST') {
        const body = await readJsonBody<{
          title?: string;
          description?: string;
          source?: IntakeSource;
          source_email?: string | null;
          source_name?: string;
          source_company?: string | null;
          company_name?: string | null;
          priority?: MacroTaskPriority;
          tags?: unknown;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
        const title = stripDashes(body.title?.trim() ?? '');
        if (!title) return errorRes(400, 'validation_error', 'Intake title is required.');

        const source: IntakeSource =
          typeof body.source === 'string' && VALID_INTAKE_SOURCES.has(body.source)
            ? (body.source as IntakeSource)
            : 'internal';

        const item: WorkspaceIntakeItem = {
          id: newPrefixedId('intk'),
          tenant_id: tenantId,
          title,
          description: stripDashes(body.description?.trim() ?? ''),
          source,
          source_email: body.source_email?.trim() || user.email,
          source_name: body.source_name?.trim() || actorName,
          source_company: body.source_company?.trim() || body.company_name?.trim() || null,
          priority: sanitizePriority(body.priority, 'medium'),
          status: 'pending',
          snoozed_till: null,
          duplicate_to_id: null,
          converted_task_id: null,
          decided_by: null,
          decided_at: null,
          decision_note: null,
          tags: sanitizeTags(body.tags),
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'workspace_intake', item.id, item, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'plane.intake_submitted',
          actorId: user.email,
          entityType: 'workspace_intake',
          entityId: item.id,
          payload: { title: item.title, source: item.source, priority: item.priority },
          createdAt: nowStr,
        });

        return jsonRes(item, 201);
      }
    }

    if (segs.length === 3) {
      const intakeId = segs[2]!;
      const existing = await getRecord<WorkspaceIntakeItem>(
        d1,
        tenantId,
        'workspace_intake',
        intakeId,
      );
      if (!existing) return errorRes(404, 'not_found', 'Intake item not found.');

      if (method === 'GET') return jsonRes(existing);

      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody<{
          action?: string;
          decision?: string;
          status?: string;
          snoozed_till?: string | null;
          snooze_days?: number;
          duplicate_to_id?: string | null;
          note?: string | null;
          cycle_id?: string | null;
          module_id?: string | null;
          priority?: MacroTaskPriority;
          assignee_email?: string;
          assignee_name?: string;
          estimate_points?: number;
        }>(c);
        if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
        const action = body.action?.trim() || body.decision?.trim() || body.status?.trim();
        if (!action) {
          return errorRes(400, 'validation_error', 'action or status is required.');
        }
        const res = await decideIntakeItem(d1, tenantId, intakeId, {
          action,
          snoozed_till: body.snoozed_till,
          snooze_days: body.snooze_days,
          duplicate_to_id: body.duplicate_to_id,
          note: body.note,
          cycle_id: body.cycle_id,
          module_id: body.module_id,
          priority: body.priority,
          assignee_email: body.assignee_email,
          assignee_name: body.assignee_name,
          estimate_points: body.estimate_points,
          user,
          nowMs,
        });
        if (!res.ok) return errorRes(res.status, res.code, res.error);
        return jsonRes({ item: res.item, task: res.task, created_task: res.task });
      }

      if (method === 'DELETE') {
        await deleteRecord(d1, tenantId, 'workspace_intake', intakeId);
        return jsonRes({ deleted: true, id: intakeId });
      }
    }

    // POST /macro/intake/:id/decide (and alias /decision)
    if (
      segs.length === 4 &&
      (segs[3] === 'decide' || segs[3] === 'decision') &&
      method === 'POST'
    ) {
      const intakeId = segs[2]!;
      const body = await readJsonBody<{
        action?: string;
        decision?: string;
        snoozed_till?: string | null;
        snooze_days?: number;
        duplicate_to_id?: string | null;
        note?: string | null;
        cycle_id?: string | null;
        module_id?: string | null;
        priority?: MacroTaskPriority;
        assignee_email?: string;
        assignee_name?: string;
        estimate_points?: number;
      }>(c);
      const chosenAction = body?.action?.trim() || body?.decision?.trim() || '';
      if (!body || !chosenAction) {
        return errorRes(400, 'validation_error', 'action is required (accept, snooze, duplicate, decline, reopen).');
      }

      const res = await decideIntakeItem(d1, tenantId, intakeId, {
        action: chosenAction,
        snoozed_till: body.snoozed_till,
        snooze_days: body.snooze_days,
        duplicate_to_id: body.duplicate_to_id,
        note: body.note,
        cycle_id: body.cycle_id,
        module_id: body.module_id,
        priority: body.priority,
        assignee_email: body.assignee_email,
        assignee_name: body.assignee_name,
        estimate_points: body.estimate_points,
        user,
        nowMs,
      });
      if (!res.ok) return errorRes(res.status, res.code, res.error);
      return jsonRes({ item: res.item, task: res.task, created_task: res.task });
    }
  }

  // -------------------------------------------------------------------------
  // 4. Bulk Task Operations: POST /macro/tasks/bulk
  // -------------------------------------------------------------------------
  if (head === 'tasks' && segs.length === 3 && segs[2] === 'bulk' && method === 'POST') {
    const body = await readJsonBody<{
      task_ids?: string[];
      action?: 'update' | 'delete';
      patch?: {
        status?: MacroTaskStatus;
        state_group?: MacroTaskStateGroup;
        priority?: MacroTaskPriority;
        assignee_email?: string;
        assignee_name?: string;
        cycle_id?: string | null;
        module_id?: string | null;
        estimate_points?: number | null;
        tags?: string[];
      };
      status?: MacroTaskStatus;
      state_group?: MacroTaskStateGroup;
      priority?: MacroTaskPriority;
      assignee_email?: string;
      assignee_name?: string;
      cycle_id?: string | null;
      module_id?: string | null;
      estimate_points?: number | null;
      tags?: string[];
    }>(c);
    if (!body || !Array.isArray(body.task_ids) || body.task_ids.length === 0) {
      return errorRes(400, 'validation_error', 'task_ids must be a non-empty array.');
    }

    const action = body.action === 'delete' ? 'delete' : 'update';
    const patch = body.patch ?? {
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.state_group !== undefined ? { state_group: body.state_group } : {}),
      ...(body.priority !== undefined ? { priority: body.priority } : {}),
      ...(body.assignee_email !== undefined ? { assignee_email: body.assignee_email } : {}),
      ...(body.assignee_name !== undefined ? { assignee_name: body.assignee_name } : {}),
      ...(body.cycle_id !== undefined ? { cycle_id: body.cycle_id } : {}),
      ...(body.module_id !== undefined ? { module_id: body.module_id } : {}),
      ...(body.estimate_points !== undefined ? { estimate_points: body.estimate_points } : {}),
      ...(body.tags !== undefined ? { tags: body.tags } : {}),
    };

    const updatedTasks: MacroTask[] = [];
    const updatedIds: string[] = [];
    const deletedIds: string[] = [];
    const skippedIds: string[] = [];

    for (const rawId of body.task_ids) {
      if (typeof rawId !== 'string' || !rawId.trim()) continue;
      const taskId = rawId.trim();
      const existing = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId);
      if (!existing || isForbiddenByOwnership(user, existing.owner_user_id)) {
        skippedIds.push(taskId);
        continue;
      }

      if (action === 'delete') {
        await deleteRecord(d1, tenantId, 'workspace_tasks', taskId);
        deletedIds.push(taskId);
        continue;
      }

      const syncedState = normalizeTaskStateTransition({
        prevStatus: existing.status,
        prevStateGroup: existing.state_group,
        prevCompletedAt: existing.completed_at,
        nextStatus: patch.status,
        nextStateGroup: isValidTaskStateGroup(patch.state_group) ? patch.state_group : undefined,
        nowStr,
      });

      const nextAssigneeEmail = patch.assignee_email?.trim() || existing.assignee_email;
      const nextAssigneeName =
        patch.assignee_name?.trim() ||
        (patch.assignee_email
          ? FOUNDER_DIRECTORY[nextAssigneeEmail.toLowerCase()] || existing.assignee_name
          : existing.assignee_name);

      const nextPoints =
        patch.estimate_points === undefined
          ? existing.estimate_points
          : patch.estimate_points === null
            ? null
            : Math.max(0, Math.min(100, Math.round(patch.estimate_points)));

      const updated: MacroTask = {
        ...existing,
        status: syncedState.status,
        state_group: syncedState.state_group,
        completed_at: syncedState.completed_at,
        priority: patch.priority ? sanitizePriority(patch.priority, existing.priority) : existing.priority,
        assignee_email: nextAssigneeEmail,
        assignee_name: nextAssigneeName,
        cycle_id:
          patch.cycle_id !== undefined ? (patch.cycle_id?.trim() || null) : (existing.cycle_id ?? null),
        module_id:
          patch.module_id !== undefined
            ? (patch.module_id?.trim() || null)
            : (existing.module_id ?? null),
        ...(nextPoints !== undefined ? { estimate_points: nextPoints } : {}),
        tags: Array.isArray(patch.tags) ? sanitizeTags(patch.tags) : existing.tags,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_tasks', taskId, updated, {
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });
      updatedTasks.push(updated);
      updatedIds.push(taskId);
    }

    await appendAudit(d1, {
      tenantId,
      action: action === 'delete' ? 'plane.tasks_bulk_deleted' : 'plane.tasks_bulk_updated',
      actorId: user.email,
      entityType: 'workspace_task',
      entityId: updatedIds[0] ?? deletedIds[0] ?? 'bulk',
      payload: {
        action,
        updated_count: updatedIds.length,
        deleted_count: deletedIds.length,
        skipped_count: skippedIds.length,
      },
      createdAt: nowStr,
    });

    return jsonRes({
      action,
      updated_count: updatedIds.length,
      deleted_count: deletedIds.length,
      skipped_count: skippedIds.length,
      updated_ids: updatedIds,
      deleted_ids: deletedIds,
      tasks: updatedTasks,
    });
  }

  // -------------------------------------------------------------------------
  // 5. Bidirectional Task Relations & Sub-Tasks:
  //    GET/POST /macro/tasks/:id/relations, DELETE /macro/tasks/:id/relations/:relationId,
  //    GET/POST /macro/tasks/:id/subtasks
  // -------------------------------------------------------------------------
  if (head === 'tasks' && segs.length >= 4 && segs[3] === 'relations') {
    const taskId = segs[2]!;
    const sourceTask = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', taskId);
    if (!sourceTask) return errorRes(404, 'not_found', 'Task not found.');
    if (isForbiddenByOwnership(user, sourceTask.owner_user_id)) {
      return ownerForbiddenResponse('task');
    }

    if (segs.length === 4 && method === 'GET') {
      const [allRelations, allTasks] = await Promise.all([
        listRecords<TaskRelationRecord>(d1, tenantId, 'task_relations'),
        listRecords<MacroTask>(d1, tenantId, 'workspace_tasks'),
      ]);
      const taskById = new Map(allTasks.map((t) => [t.id, t]));
      const relations: EnrichedTaskRelation[] = allRelations
        .filter((r) => r.source_task_id === taskId)
        .map((r) => {
          const target = taskById.get(r.target_task_id);
          return {
            ...r,
            target_title: target?.title ?? 'Unknown Task',
            target_status: target?.status ?? null,
            target_state_group: target
              ? (target.state_group ?? statusToStateGroup(target.status))
              : null,
            target_priority: target?.priority ?? null,
          };
        });
      const subtasks = allTasks.filter(
        (t) => t.parent_id === taskId && !isForbiddenByOwnership(user, t.owner_user_id),
      );
      return jsonRes({ task_id: taskId, relations, subtasks });
    }

    if (segs.length === 4 && method === 'POST') {
      const body = await readJsonBody<{
        target_task_id?: string;
        related_task_id?: string;
        relation_type?: TaskRelationType;
        kind?: TaskRelationType;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');

      const targetTaskId = body.target_task_id?.trim() || body.related_task_id?.trim() || '';
      const relType = body.relation_type ?? body.kind;
      if (!targetTaskId) {
        return errorRes(400, 'validation_error', 'target_task_id is required.');
      }
      if (targetTaskId === taskId) {
        return errorRes(400, 'validation_error', 'A task cannot relate to itself.');
      }
      if (!relType || !VALID_RELATION_TYPES.has(relType)) {
        return errorRes(
          400,
          'validation_error',
          'relation_type must be blocked_by, blocking, relates_to, or duplicate.',
        );
      }

      const targetTask = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', targetTaskId);
      if (!targetTask) return errorRes(404, 'not_found', 'Target task not found.');

      const existingRels = await listRecords<TaskRelationRecord>(d1, tenantId, 'task_relations');
      const inverseType = inverseRelationType(relType);

      const alreadyFwd = existingRels.find(
        (r) =>
          r.source_task_id === taskId &&
          r.target_task_id === targetTaskId &&
          r.relation_type === relType,
      );
      const alreadyInv = existingRels.find(
        (r) =>
          r.source_task_id === targetTaskId &&
          r.target_task_id === taskId &&
          r.relation_type === inverseType,
      );

      if (alreadyFwd && alreadyInv) {
        return jsonRes({ relation: alreadyFwd, inverse_relation: alreadyInv, idempotent: true });
      }

      const forward: TaskRelationRecord = alreadyFwd ?? {
        id: newPrefixedId('trel'),
        tenant_id: tenantId,
        source_task_id: taskId,
        target_task_id: targetTaskId,
        relation_type: relType,
        created_by: user.email,
        created_at: nowStr,
      };
      const inverse: TaskRelationRecord = alreadyInv ?? {
        id: newPrefixedId('trel'),
        tenant_id: tenantId,
        source_task_id: targetTaskId,
        target_task_id: taskId,
        relation_type: inverseType,
        created_by: user.email,
        created_at: nowStr,
      };

      await putRecord(d1, tenantId, 'task_relations', forward.id, forward, {
        isSample: false,
        createdAt: forward.created_at,
        updatedAt: nowStr,
      });
      await putRecord(d1, tenantId, 'task_relations', inverse.id, inverse, {
        isSample: false,
        createdAt: inverse.created_at,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'plane.task_relation_created',
        actorId: user.email,
        entityType: 'workspace_task',
        entityId: taskId,
        payload: {
          target_task_id: targetTaskId,
          relation_type: relType,
          inverse_type: inverseType,
        },
        createdAt: nowStr,
      });

      return jsonRes({ relation: forward, inverse_relation: inverse }, 201);
    }

    if (segs.length === 5 && method === 'DELETE') {
      const relationId = segs[4]!;
      const rel = await getRecord<TaskRelationRecord>(d1, tenantId, 'task_relations', relationId);
      if (!rel || rel.source_task_id !== taskId) {
        return errorRes(404, 'not_found', 'Task relation not found.');
      }

      const allRels = await listRecords<TaskRelationRecord>(d1, tenantId, 'task_relations');
      const inverseType = inverseRelationType(rel.relation_type);
      const inverseRel = allRels.find(
        (r) =>
          r.source_task_id === rel.target_task_id &&
          r.target_task_id === rel.source_task_id &&
          r.relation_type === inverseType,
      );

      await deleteRecord(d1, tenantId, 'task_relations', rel.id);
      if (inverseRel) {
        await deleteRecord(d1, tenantId, 'task_relations', inverseRel.id);
      }

      return jsonRes({
        deleted: true,
        id: rel.id,
        inverse_deleted_id: inverseRel?.id ?? null,
      });
    }
  }

  if (head === 'tasks' && segs.length === 4 && segs[3] === 'subtasks') {
    const parentId = segs[2]!;
    const parentTask = await getRecord<MacroTask>(d1, tenantId, 'workspace_tasks', parentId);
    if (!parentTask) return errorRes(404, 'not_found', 'Parent task not found.');
    if (isForbiddenByOwnership(user, parentTask.owner_user_id)) {
      return ownerForbiddenResponse('task');
    }

    if (method === 'GET') {
      const allTasks = await listRecords<MacroTask>(d1, tenantId, 'workspace_tasks');
      const subtasks = allTasks.filter(
        (t) => t.parent_id === parentId && !isForbiddenByOwnership(user, t.owner_user_id),
      );
      return jsonRes({ parent_id: parentId, subtasks, total: subtasks.length });
    }

    if (method === 'POST') {
      const body = await readJsonBody<{
        title?: string;
        description?: string;
        priority?: MacroTaskPriority;
        assignee_email?: string;
        assignee_name?: string;
        estimate_points?: number;
      }>(c);
      if (!body) return errorRes(400, 'invalid_json', 'Malformed JSON body.');
      const title = stripDashes(body.title?.trim() ?? '');
      if (!title) return errorRes(400, 'validation_error', 'Subtask title is required.');

      const assigneeEmail = body.assignee_email?.trim() || parentTask.assignee_email;
      const assigneeName =
        body.assignee_name?.trim() ||
        FOUNDER_DIRECTORY[assigneeEmail.toLowerCase()] ||
        parentTask.assignee_name;

      const subtask: MacroTask = {
        id: newPrefixedId('task'),
        tenant_id: tenantId,
        title,
        description: stripDashes(body.description?.trim() ?? ''),
        status: 'todo',
        state_group: 'unstarted',
        priority: sanitizePriority(body.priority, parentTask.priority),
        assignee_name: assigneeName,
        assignee_email: assigneeEmail,
        due_date: parentTask.due_date,
        scheduled_slot: null,
        source_ref: null,
        tags: ['subtask'],
        mentions: [],
        cycle_id: parentTask.cycle_id ?? null,
        module_id: parentTask.module_id ?? null,
        parent_id: parentId,
        estimate_points:
          typeof body.estimate_points === 'number' && Number.isFinite(body.estimate_points)
            ? Math.max(0, Math.min(100, Math.round(body.estimate_points)))
            : 1,
        completed_at: null,
        created_by: user.email,
        owner_user_id: user.id,
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'workspace_tasks', subtask.id, subtask, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      return jsonRes(subtask, 201);
    }
  }

  return null;
}
