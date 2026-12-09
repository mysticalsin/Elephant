import { sha256Hex } from '@vision/core';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import {
  appendAudit,
  deleteRecord,
  ensureSchema,
  getMeta,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  setMeta,
  verifyAuditChain,
} from './store.js';
import {
  getRuntimeInvariantSnapshot,
  verifyQuotaNonNegativeAndBounded,
} from './invariants.js';

export type FeatureFlagKey =
  | 'ai_generation'
  | 'linkedin_bridge'
  | 'linkedin_autopilot'
  | 'public_leads'
  | 'public_booking'
  | 'public_sign'
  | 'email_dispatch'
  | 'web_intel';

export type FeatureFlagsMap = Record<FeatureFlagKey, boolean>;

export const FEATURE_FLAG_KEYS: readonly FeatureFlagKey[] = [
  'ai_generation',
  'linkedin_bridge',
  'linkedin_autopilot',
  'public_leads',
  'public_booking',
  'public_sign',
  'email_dispatch',
  'web_intel',
];

export const DEFAULT_FEATURE_FLAGS: Readonly<FeatureFlagsMap> = {
  ai_generation: true,
  linkedin_bridge: true,
  linkedin_autopilot: true,
  public_leads: true,
  public_booking: true,
  public_sign: true,
  email_dispatch: true,
  web_intel: true,
};

export const MICROCENTS_PER_CENT = 10_000;
const MINUTE_WINDOW_MS = 60_000;
const CIRCUIT_FAILURE_WINDOW_MS = 60_000;
const CIRCUIT_OPEN_COOLDOWN_MS = 30_000;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const MAX_STORED_ALERTS = 200;

export const DEFAULT_MEMBER_QUOTA = {
  daily_call_limit: 120,
  daily_spend_cap_cents: 500,
  per_minute_limit: 20,
} as const;

export const DEFAULT_ADMIN_QUOTA = {
  daily_call_limit: 1000,
  daily_spend_cap_cents: 2500,
  per_minute_limit: 60,
} as const;

export interface UserQuotaSnapshot {
  user_id: string;
  user_email: string;
  role: string;
  day_key: string;
  calls_today: number;
  daily_call_limit: number;
  spend_today_microcents: number;
  daily_spend_cap_cents: number;
  per_minute_limit: number;
  calls_last_minute: number;
  remaining_calls: number;
  remaining_spend_cents: number;
  pct_used: number;
  reset_at: string;
  updated_at: string;
}

export interface OpsAlertRecord {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  kind: string;
  title: string;
  detail: string;
  actor_id: string | null;
  metadata: Record<string, unknown>;
  acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  created_at: string;
}

export interface ProviderCircuitRecord {
  id: string;
  provider: string;
  state: 'closed' | 'open' | 'half_open';
  consecutive_failures: number;
  failure_timestamps: number[];
  opened_at: string | null;
  open_until_ms: number | null;
  last_error: string | null;
  last_success_at: string | null;
  updated_at: string;
}

export interface BackupRecordRow {
  collection: string;
  id: string;
  data_json: string;
  is_sample: number;
  created_at: string;
  updated_at: string;
}

export interface BackupMetaRow {
  key: string;
  value: string;
}

export interface BackupAuditRow {
  id: string;
  seq: number;
  action: string;
  actor_id: string;
  entity_type: string;
  entity_id: string;
  payload_json: string;
  prev_hash: string;
  entry_hash: string;
  created_at: string;
}

export interface VerifiedBackupSnapshot {
  schema_version: 'elephant-backup-v1';
  tenant_id: string;
  created_at: string;
  created_by: string;
  sha256: string;
  counts: {
    records: number;
    meta: number;
    audit: number;
  };
  records: BackupRecordRow[];
  meta: BackupMetaRow[];
  audit: BackupAuditRow[];
}

export interface EnforceAiGovernanceResult {
  allowed: true;
  warningHeader: string | null;
  quota: UserQuotaSnapshot;
}

export interface ProviderCircuitCheck {
  open: boolean;
  state: 'closed' | 'open' | 'half_open';
  retryAfterSeconds: number;
  record: ProviderCircuitRecord;
}

interface StoredFeatureFlagsRecord {
  id: 'default';
  flags: FeatureFlagsMap;
  updated_at: string;
  updated_by: string;
}

interface StoredUserQuotaRecord {
  id: string;
  user_id: string;
  user_email: string;
  role: string;
  day_key: string;
  calls_today: number;
  daily_call_limit: number;
  spend_today_microcents: number;
  daily_spend_cap_cents: number;
  per_minute_limit: number;
  recent_call_timestamps: number[];
  warned_day_key: string | null;
  last_action: string | null;
  created_at: string;
  updated_at: string;
}

interface StoredSnapshotMeta {
  id: string;
  schema_version: 'elephant-backup-v1';
  tenant_id: string;
  sha256: string;
  counts: { records: number; meta: number; audit: number };
  created_by: string;
  created_at: string;
}

export class GovernanceHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra?: Record<string, unknown> | undefined;
  readonly retryAfterSeconds?: number | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GovernanceHttpError';
    this.status = status;
    this.code = code;
    this.extra = extra;
    if (extra && typeof extra.retry_after_seconds === 'number') {
      this.retryAfterSeconds = extra.retry_after_seconds;
    }
  }
}

export class ProviderCircuitOpenError extends Error {
  readonly provider: string;
  readonly retryAfterSeconds: number;

  constructor(provider: string, retryAfterSeconds: number) {
    super(`Provider "${provider}" circuit breaker is open.`);
    this.name = 'ProviderCircuitOpenError';
    this.provider = provider;
    this.retryAfterSeconds = retryAfterSeconds;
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
  return jsonRes(
    {
      code,
      error,
      request_id: crypto.randomUUID(),
      ...(extra ?? {}),
    },
    status,
  );
}

/** Standard 403 response for admin-only governance and destructive operations. */
export function adminForbiddenResponse(): Response {
  return jsonRes(
    {
      error: {
        code: 'forbidden',
        message: 'Admin privileges required.',
      },
    },
    403,
  );
}

/** Standard 403 response for cross-user owner isolation violations. */
export function ownerForbiddenResponse(resource = 'resource'): Response {
  return jsonRes(
    {
      error: {
        code: 'forbidden',
        message: `You do not have permission to access or modify another user's ${resource}.`,
      },
    },
    403,
  );
}

/** Attaches `X-Elephant-Quota-Warning` header to a Response when quota warning is active. */
export function attachQuotaWarningHeader(
  res: Response,
  warningHeader: string | null | undefined,
): Response {
  if (!warningHeader) return res;
  try {
    res.headers.set('X-Elephant-Quota-Warning', warningHeader);
    return res;
  } catch {
    const headers = new Headers(res.headers);
    headers.set('X-Elephant-Quota-Warning', warningHeader);
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }
}

/** Checks whether a non-admin user is blocked from touching a record owned by a different user. */
export function isForbiddenByOwnership(
  user: Pick<StaffUser, 'id' | 'role'>,
  ownerUserId: string | null | undefined,
): boolean {
  if (user.role === 'admin') return false;
  if (!ownerUserId || !ownerUserId.trim()) return false;
  return ownerUserId !== user.id;
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function nextUtcMidnightIso(nowMs: number): string {
  const d = new Date(nowMs);
  const nextMidnightMs = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    0,
    0,
    0,
    0,
  );
  return new Date(nextMidnightMs).toISOString();
}

function defaultLimitsForRole(role: string): {
  daily_call_limit: number;
  daily_spend_cap_cents: number;
  per_minute_limit: number;
} {
  return role === 'admin' ? { ...DEFAULT_ADMIN_QUOTA } : { ...DEFAULT_MEMBER_QUOTA };
}

function quotaRecordId(userId: string): string {
  return `quota_${userId}`;
}

function normalizeQuotaRecord(
  stored: StoredUserQuotaRecord | null,
  user: { id: string; email: string; role: string },
  nowMs: number,
): StoredUserQuotaRecord {
  const dayKey = utcDayKey(nowMs);
  const nowStr = nowIso(nowMs);
  const defaults = defaultLimitsForRole(user.role);

  if (!stored) {
    return {
      id: quotaRecordId(user.id),
      user_id: user.id,
      user_email: user.email,
      role: user.role,
      day_key: dayKey,
      calls_today: 0,
      daily_call_limit: defaults.daily_call_limit,
      spend_today_microcents: 0,
      daily_spend_cap_cents: defaults.daily_spend_cap_cents,
      per_minute_limit: defaults.per_minute_limit,
      recent_call_timestamps: [],
      warned_day_key: null,
      last_action: null,
      created_at: nowStr,
      updated_at: nowStr,
    };
  }

  const sameDay = stored.day_key === dayKey;
  const prunedTimestamps = Array.isArray(stored.recent_call_timestamps)
    ? stored.recent_call_timestamps
        .filter((ts) => typeof ts === 'number' && Number.isFinite(ts) && ts > nowMs - MINUTE_WINDOW_MS)
        .sort((a, b) => a - b)
    : [];

  return {
    ...stored,
    user_id: user.id,
    user_email: user.email || stored.user_email,
    role: user.role || stored.role,
    day_key: dayKey,
    calls_today: sameDay ? Math.max(0, stored.calls_today) : 0,
    spend_today_microcents: sameDay ? Math.max(0, stored.spend_today_microcents) : 0,
    recent_call_timestamps: prunedTimestamps,
    warned_day_key: sameDay ? stored.warned_day_key : null,
  };
}

function toUserQuotaSnapshot(record: StoredUserQuotaRecord, nowMs: number): UserQuotaSnapshot {
  const dayKey = utcDayKey(nowMs);
  const sameDay = record.day_key === dayKey;
  const callsToday = sameDay ? Math.max(0, record.calls_today) : 0;
  const spendMicro = sameDay ? Math.max(0, record.spend_today_microcents) : 0;
  const callsLastMinute = Array.isArray(record.recent_call_timestamps)
    ? record.recent_call_timestamps.filter(
        (ts) => typeof ts === 'number' && Number.isFinite(ts) && ts > nowMs - MINUTE_WINDOW_MS,
      ).length
    : 0;

  const dailyCallLimit = Math.max(0, record.daily_call_limit);
  const dailySpendCapCents = Math.max(0, record.daily_spend_cap_cents);
  const dailyCapMicro = dailySpendCapCents * MICROCENTS_PER_CENT;

  const remainingCalls = Math.max(0, dailyCallLimit - callsToday);
  const remainingSpendCents = Math.max(
    0,
    Number(((dailyCapMicro - spendMicro) / MICROCENTS_PER_CENT).toFixed(2)),
  );

  const callRatio = dailyCallLimit > 0 ? callsToday / dailyCallLimit : callsToday > 0 ? 1 : 0;
  const spendRatio = dailyCapMicro > 0 ? spendMicro / dailyCapMicro : spendMicro > 0 ? 1 : 0;
  const pctUsed = Math.min(100, Math.round(Math.max(callRatio, spendRatio) * 1000) / 10);

  return {
    user_id: record.user_id,
    user_email: record.user_email,
    role: record.role,
    day_key: dayKey,
    calls_today: callsToday,
    daily_call_limit: dailyCallLimit,
    spend_today_microcents: spendMicro,
    daily_spend_cap_cents: dailySpendCapCents,
    per_minute_limit: Math.max(0, record.per_minute_limit),
    calls_last_minute: callsLastMinute,
    remaining_calls: remainingCalls,
    remaining_spend_cents: remainingSpendCents,
    pct_used: pctUsed,
    reset_at: nextUtcMidnightIso(nowMs),
    updated_at: record.updated_at,
  };
}

async function getStoredFlagsRecord(
  d1: D1Database,
  tenantId: string,
): Promise<StoredFeatureFlagsRecord> {
  const stored = await getRecord<StoredFeatureFlagsRecord>(d1, tenantId, 'ops_flags', 'default');
  const merged: FeatureFlagsMap = { ...DEFAULT_FEATURE_FLAGS };
  if (stored && stored.flags && typeof stored.flags === 'object') {
    for (const key of FEATURE_FLAG_KEYS) {
      if (typeof stored.flags[key] === 'boolean') {
        merged[key] = stored.flags[key];
      }
    }
  }
  return {
    id: 'default',
    flags: merged,
    updated_at: stored?.updated_at ?? new Date(0).toISOString(),
    updated_by: stored?.updated_by ?? 'system',
  };
}

/** Loads the tenant's runtime feature kill switches (all `true` by default). */
export async function getFeatureFlags(
  d1: D1Database,
  tenantId: string,
): Promise<FeatureFlagsMap> {
  const record = await getStoredFlagsRecord(d1, tenantId);
  return record.flags;
}

/** Checks whether a specific runtime feature flag is enabled (`true` by default). */
export async function isFeatureEnabled(
  d1: D1Database,
  tenantId: string,
  flag: FeatureFlagKey,
): Promise<boolean> {
  const flags = await getFeatureFlags(d1, tenantId);
  return flags[flag] !== false;
}

/** Persists an operational alert into `ops_alerts` and caps total stored alerts at the latest 200. */
export async function recordOpsAlert(
  d1: D1Database,
  tenantId: string,
  input: {
    severity: 'info' | 'warning' | 'critical';
    kind: string;
    title: string;
    detail: string;
    actor_id?: string | null | undefined;
    metadata?: Record<string, unknown> | undefined;
    nowMs?: number | undefined;
  },
): Promise<OpsAlertRecord> {
  const nowStr = nowIso(input.nowMs ?? Date.now());
  const alert: OpsAlertRecord = {
    id: newPrefixedId('alt'),
    severity: input.severity,
    kind: input.kind,
    title: input.title,
    detail: input.detail,
    actor_id: input.actor_id ?? null,
    metadata: input.metadata ?? {},
    acknowledged: false,
    acknowledged_by: null,
    acknowledged_at: null,
    created_at: nowStr,
  };

  await putRecord(d1, tenantId, 'ops_alerts', alert.id, alert, {
    isSample: false,
    createdAt: nowStr,
    updatedAt: nowStr,
  });

  const allAlerts = await listRecords<OpsAlertRecord>(d1, tenantId, 'ops_alerts');
  if (allAlerts.length > MAX_STORED_ALERTS) {
    const sorted = [...allAlerts].sort(
      (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    );
    const toPrune = sorted.slice(MAX_STORED_ALERTS);
    for (const stale of toPrune) {
      await deleteRecord(d1, tenantId, 'ops_alerts', stale.id);
    }
  }

  return alert;
}

/** Returns the live `UserQuotaSnapshot` for a given user without mutating usage counters. */
export async function getUserQuotaSnapshot(
  d1: D1Database,
  tenantId: string,
  user: Pick<StaffUser, 'id' | 'email' | 'role'>,
  nowMs: number,
): Promise<UserQuotaSnapshot> {
  const stored = await getRecord<StoredUserQuotaRecord>(
    d1,
    tenantId,
    'ops_quotas',
    quotaRecordId(user.id),
  );
  const normalized = normalizeQuotaRecord(stored, user, nowMs);
  return toUserQuotaSnapshot(normalized, nowMs);
}

/**
 * Enforces feature kill switch, per-user sliding 60-second rate limit, daily call limit,
 * and daily spend cap before executing an AI generation request.
 */
export async function enforceAiGovernance(opts: {
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  feature?: FeatureFlagKey | undefined;
  estimatedMicrocents?: number | undefined;
  nowMs: number;
  action: string;
}): Promise<EnforceAiGovernanceResult> {
  const { d1, tenantId, user, nowMs, action } = opts;
  const feature: FeatureFlagKey = opts.feature ?? 'ai_generation';
  const estimatedMicrocents = Math.max(0, Math.round(opts.estimatedMicrocents ?? 2500));

  const enabled = await isFeatureEnabled(d1, tenantId, feature);
  if (!enabled) {
    throw new GovernanceHttpError(
      503,
      'feature_disabled',
      `Feature "${feature}" is currently disabled by an administrator.`,
      { feature },
    );
  }

  const stored = await getRecord<StoredUserQuotaRecord>(
    d1,
    tenantId,
    'ops_quotas',
    quotaRecordId(user.id),
  );
  const record = normalizeQuotaRecord(stored, user, nowMs);
  const nowStr = nowIso(nowMs);
  const resetAt = nextUtcMidnightIso(nowMs);

  // 1. Sliding 60-second rate limit check
  const callsLastMinute = record.recent_call_timestamps.length;
  if (callsLastMinute >= record.per_minute_limit) {
    const oldest = record.recent_call_timestamps[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + MINUTE_WINDOW_MS - nowMs) / 1000));
    throw new GovernanceHttpError(
      429,
      'rate_limited',
      'Per-minute AI rate limit exceeded. Please wait before retrying.',
      {
        retry_after_seconds: retryAfterSeconds,
        per_minute_limit: record.per_minute_limit,
        calls_last_minute: callsLastMinute,
      },
    );
  }

  // 2. Daily call limit & spend cap check
  const dailyCapMicrocents = record.daily_spend_cap_cents * MICROCENTS_PER_CENT;
  const callsExceeded = record.calls_today >= record.daily_call_limit;
  const spendExceeded =
    record.spend_today_microcents + estimatedMicrocents > dailyCapMicrocents;

  if (callsExceeded || spendExceeded) {
    const dailySpendCents = Number(
      (record.spend_today_microcents / MICROCENTS_PER_CENT).toFixed(2),
    );
    await recordOpsAlert(d1, tenantId, {
      severity: 'critical',
      kind: 'quota_exceeded',
      title: `Daily AI quota exceeded for ${user.email}`,
      detail: callsExceeded
        ? `User reached daily call limit (${record.calls_today}/${record.daily_call_limit}) on ${action}.`
        : `User reached daily spend cap ($${(dailySpendCents / 100).toFixed(2)} / $${(record.daily_spend_cap_cents / 100).toFixed(2)}) on ${action}.`,
      actor_id: user.email,
      metadata: {
        user_id: user.id,
        action,
        calls_today: record.calls_today,
        daily_call_limit: record.daily_call_limit,
        daily_spend_cents: dailySpendCents,
        daily_cap_cents: record.daily_spend_cap_cents,
        estimated_microcents: estimatedMicrocents,
        reset_at: resetAt,
      },
      nowMs,
    });

    throw new GovernanceHttpError(
      429,
      'quota_exceeded',
      'Daily AI call quota or spend cap exceeded.',
      {
        daily_spend_cents: dailySpendCents,
        daily_cap_cents: record.daily_spend_cap_cents,
        calls_today: record.calls_today,
        daily_call_limit: record.daily_call_limit,
        remaining_calls: 0,
        reset_at: resetAt,
      },
    );
  }

  // 3. Soft 80% threshold warning (emit alert once per day per user)
  const projectedCallRatio =
    record.daily_call_limit > 0 ? (record.calls_today + 1) / record.daily_call_limit : 1;
  const projectedSpendRatio =
    dailyCapMicrocents > 0
      ? (record.spend_today_microcents + estimatedMicrocents) / dailyCapMicrocents
      : 1;
  const crossesWarning = Math.max(projectedCallRatio, projectedSpendRatio) >= 0.8;

  let warningHeader: string | null = null;
  if (crossesWarning) {
    warningHeader = '80%';
    if (record.warned_day_key !== record.day_key) {
      const updatedRecord: StoredUserQuotaRecord = {
        ...record,
        warned_day_key: record.day_key,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'ops_quotas', updatedRecord.id, updatedRecord, {
        isSample: false,
        createdAt: updatedRecord.created_at,
        updatedAt: nowStr,
      });
      await recordOpsAlert(d1, tenantId, {
        severity: 'warning',
        kind: 'quota_warning',
        title: `AI quota reached 80% for ${user.email}`,
        detail: `User crossed 80% of daily AI quota (${record.calls_today + 1}/${record.daily_call_limit} calls) on ${action}.`,
        actor_id: user.email,
        metadata: {
          user_id: user.id,
          action,
          calls_today: record.calls_today + 1,
          daily_call_limit: record.daily_call_limit,
          spend_today_microcents: record.spend_today_microcents + estimatedMicrocents,
          daily_spend_cap_cents: record.daily_spend_cap_cents,
        },
        nowMs,
      });
    }
  }

  return {
    allowed: true,
    warningHeader,
    quota: toUserQuotaSnapshot(record, nowMs),
  };
}

/** Increments daily AI calls, spend in microcents, and sliding 60-second call timestamps in `ops_quotas`. */
export async function recordAiSpend(opts: {
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  microcents: number;
  action: string;
  nowMs: number;
}): Promise<UserQuotaSnapshot> {
  const { d1, tenantId, user, action, nowMs } = opts;
  const addedMicrocents = Math.max(0, Math.round(opts.microcents));
  const nowStr = nowIso(nowMs);

  const stored = await getRecord<StoredUserQuotaRecord>(
    d1,
    tenantId,
    'ops_quotas',
    quotaRecordId(user.id),
  );
  const record = normalizeQuotaRecord(stored, user, nowMs);

  const nextCalls = record.calls_today + 1;
  const nextSpend = record.spend_today_microcents + addedMicrocents;
  const nextTimestamps = [...record.recent_call_timestamps, nowMs];

  const dailyCapMicro = record.daily_spend_cap_cents * MICROCENTS_PER_CENT;
  const callRatio = record.daily_call_limit > 0 ? nextCalls / record.daily_call_limit : 1;
  const spendRatio = dailyCapMicro > 0 ? nextSpend / dailyCapMicro : 1;
  let warnedDayKey = record.warned_day_key;

  if (Math.max(callRatio, spendRatio) >= 0.8 && warnedDayKey !== record.day_key) {
    warnedDayKey = record.day_key;
    await recordOpsAlert(d1, tenantId, {
      severity: 'warning',
      kind: 'quota_warning',
      title: `AI quota reached 80% for ${user.email}`,
      detail: `User reached 80% of daily AI quota (${nextCalls}/${record.daily_call_limit} calls) on ${action}.`,
      actor_id: user.email,
      metadata: {
        user_id: user.id,
        action,
        calls_today: nextCalls,
        daily_call_limit: record.daily_call_limit,
        spend_today_microcents: nextSpend,
        daily_spend_cap_cents: record.daily_spend_cap_cents,
      },
      nowMs,
    });
  }

  const updated: StoredUserQuotaRecord = {
    ...record,
    calls_today: nextCalls,
    spend_today_microcents: nextSpend,
    recent_call_timestamps: nextTimestamps,
    warned_day_key: warnedDayKey,
    last_action: action,
    updated_at: nowStr,
  };

  await putRecord(d1, tenantId, 'ops_quotas', updated.id, updated, {
    isSample: false,
    createdAt: updated.created_at,
    updatedAt: nowStr,
  });

  return toUserQuotaSnapshot(updated, nowMs);
}

function circuitBreakerId(provider: string): string {
  const clean = provider.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
  return `cb_${clean || 'default'}`;
}

function defaultCircuitRecord(provider: string, nowStr: string): ProviderCircuitRecord {
  return {
    id: circuitBreakerId(provider),
    provider,
    state: 'closed',
    consecutive_failures: 0,
    failure_timestamps: [],
    opened_at: null,
    open_until_ms: null,
    last_error: null,
    last_success_at: null,
    updated_at: nowStr,
  };
}

/** Checks provider circuit breaker state, auto-transitioning expired open circuits to `half_open`. */
export async function checkProviderCircuit(
  d1: D1Database,
  tenantId: string,
  provider: string,
  nowMs: number,
): Promise<ProviderCircuitCheck> {
  const id = circuitBreakerId(provider);
  const nowStr = nowIso(nowMs);
  const existing = await getRecord<ProviderCircuitRecord>(
    d1,
    tenantId,
    'ops_circuit_breakers',
    id,
  );
  if (!existing) {
    return {
      open: false,
      state: 'closed',
      retryAfterSeconds: 0,
      record: defaultCircuitRecord(provider, nowStr),
    };
  }

  if (existing.state === 'open') {
    if (existing.open_until_ms !== null && nowMs < existing.open_until_ms) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.open_until_ms - nowMs) / 1000));
      return {
        open: true,
        state: 'open',
        retryAfterSeconds,
        record: existing,
      };
    }

    const halfOpen: ProviderCircuitRecord = {
      ...existing,
      state: 'half_open',
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'ops_circuit_breakers', id, halfOpen, {
      isSample: false,
      createdAt: existing.opened_at ?? nowStr,
      updatedAt: nowStr,
    });
    return {
      open: false,
      state: 'half_open',
      retryAfterSeconds: 0,
      record: halfOpen,
    };
  }

  return {
    open: false,
    state: existing.state,
    retryAfterSeconds: 0,
    record: existing,
  };
}

/**
 * Records an AI provider invocation outcome.
 * Opens the circuit for 30 seconds after 3 consecutive failures within 60 seconds and emits a critical alert.
 */
export async function recordProviderOutcome(
  d1: D1Database,
  tenantId: string,
  provider: string,
  ok: boolean,
  detail: string | null | undefined,
  nowMs: number,
): Promise<ProviderCircuitRecord> {
  const id = circuitBreakerId(provider);
  const nowStr = nowIso(nowMs);
  const existing =
    (await getRecord<ProviderCircuitRecord>(d1, tenantId, 'ops_circuit_breakers', id)) ??
    defaultCircuitRecord(provider, nowStr);

  if (ok) {
    const closed: ProviderCircuitRecord = {
      ...existing,
      provider,
      state: 'closed',
      consecutive_failures: 0,
      failure_timestamps: [],
      opened_at: null,
      open_until_ms: null,
      last_error: null,
      last_success_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'ops_circuit_breakers', id, closed, {
      isSample: false,
      createdAt: existing.updated_at || nowStr,
      updatedAt: nowStr,
    });
    return closed;
  }

  const recentFailures = (existing.failure_timestamps ?? []).filter(
    (ts) => typeof ts === 'number' && Number.isFinite(ts) && ts > nowMs - CIRCUIT_FAILURE_WINDOW_MS,
  );
  recentFailures.push(nowMs);

  const wasHalfOpen = existing.state === 'half_open';
  const nextConsecutive = Math.min(existing.consecutive_failures + 1, recentFailures.length);
  const shouldOpen = wasHalfOpen || (nextConsecutive >= CIRCUIT_FAILURE_THRESHOLD && recentFailures.length >= CIRCUIT_FAILURE_THRESHOLD);
  const errDetail = (detail ?? 'Provider request failed').slice(0, 300);

  const nextRecord: ProviderCircuitRecord = {
    ...existing,
    provider,
    state: shouldOpen ? 'open' : 'closed',
    consecutive_failures: wasHalfOpen ? Math.max(CIRCUIT_FAILURE_THRESHOLD, nextConsecutive) : nextConsecutive,
    failure_timestamps: recentFailures,
    opened_at: shouldOpen ? nowStr : existing.opened_at,
    open_until_ms: shouldOpen ? nowMs + CIRCUIT_OPEN_COOLDOWN_MS : null,
    last_error: errDetail,
    updated_at: nowStr,
  };

  await putRecord(d1, tenantId, 'ops_circuit_breakers', id, nextRecord, {
    isSample: false,
    createdAt: existing.updated_at || nowStr,
    updatedAt: nowStr,
  });

  if (shouldOpen) {
    await recordOpsAlert(d1, tenantId, {
      severity: 'critical',
      kind: 'provider_circuit_opened',
      title: `AI provider circuit opened: ${provider}`,
      detail: `Provider "${provider}" failed ${nextRecord.consecutive_failures} consecutive time(s) within 60s. Circuit opened for 30s. Last error: ${errDetail}`,
      actor_id: 'system',
      metadata: {
        provider,
        consecutive_failures: nextRecord.consecutive_failures,
        open_until_ms: nextRecord.open_until_ms,
        last_error: errDetail,
      },
      nowMs,
    });
  }

  return nextRecord;
}

/** Wraps a `WorkersAiRunner` with persistent provider circuit-breaker protection. */
export function wrapWorkersAiWithCircuitBreaker(
  d1: D1Database,
  tenantId: string,
  workersAi: WorkersAiRunner | undefined,
  nowMs: number,
  provider = 'workers_ai',
): WorkersAiRunner | undefined {
  if (!workersAi) return undefined;
  return {
    async run(model: string, input: Record<string, unknown>): Promise<unknown> {
      const check = await checkProviderCircuit(d1, tenantId, provider, nowMs);
      if (check.open) {
        throw new ProviderCircuitOpenError(provider, check.retryAfterSeconds);
      }
      try {
        const result = await workersAi.run(model, input);
        await recordProviderOutcome(d1, tenantId, provider, true, model, nowMs);
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await recordProviderOutcome(d1, tenantId, provider, false, message, nowMs);
        throw err;
      }
    },
  };
}

function redactAiProfileJson(collection: string, dataJson: string): string {
  if (collection !== 'ai_profiles') return dataJson;
  try {
    const parsed = JSON.parse(dataJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const copy = { ...(parsed as Record<string, unknown>) };
      let changed = false;
      if ('remote_api_key' in copy) {
        delete copy.remote_api_key;
        changed = true;
      }
      if ('api_key' in copy) {
        delete copy.api_key;
        changed = true;
      }
      if (changed) {
        return JSON.stringify(copy);
      }
    }
  } catch {
    // Keep original JSON if unparseable
  }
  return dataJson;
}

async function computeBackupSha256(payload: {
  schema_version: 'elephant-backup-v1';
  tenant_id: string;
  records: BackupRecordRow[];
  meta: BackupMetaRow[];
  audit: BackupAuditRow[];
}): Promise<string> {
  return sha256Hex(JSON.stringify(payload));
}

async function readJsonObject(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  const raw = await c.req.text();
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isValidBackupRecordRow(row: unknown): row is BackupRecordRow {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.collection === 'string' &&
    typeof r.id === 'string' &&
    typeof r.data_json === 'string' &&
    typeof r.is_sample === 'number' &&
    typeof r.created_at === 'string' &&
    typeof r.updated_at === 'string'
  );
}

function isValidBackupMetaRow(row: unknown): row is BackupMetaRow {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const r = row as Record<string, unknown>;
  return typeof r.key === 'string' && typeof r.value === 'string';
}

function isValidBackupAuditRow(row: unknown): row is BackupAuditRow {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const r = row as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.seq === 'number' &&
    typeof r.action === 'string' &&
    typeof r.actor_id === 'string' &&
    typeof r.entity_type === 'string' &&
    typeof r.entity_id === 'string' &&
    typeof r.payload_json === 'string' &&
    typeof r.prev_hash === 'string' &&
    typeof r.entry_hash === 'string' &&
    typeof r.created_at === 'string'
  );
}

export const ERASURE_TOMBSTONES_META_KEY = '_erasure_tombstones_v1';

export type ErasureTombstoneKind = 'gdpr_email' | 'revoked_token_hash';

export interface ErasureTombstoneEntry {
  kind: ErasureTombstoneKind;
  hash: string;
  recorded_at: string;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

async function normalizeTombstoneHash(raw: string): Promise<string> {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    throw new GovernanceHttpError(400, 'validation_error', 'Erasure tombstone hash is required.');
  }
  if (SHA256_HEX_RE.test(cleaned)) {
    return cleaned;
  }
  return sha256Hex(cleaned);
}

function parseTombstonesJson(raw: string | null | undefined): ErasureTombstoneEntry[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: ErasureTombstoneEntry[] = [];
    for (const item of parsed) {
      if (typeof item === 'string') {
        const cleaned = item.trim().toLowerCase();
        if (SHA256_HEX_RE.test(cleaned)) {
          // Bare 64-hex SHA-256 string: enforce for both email and token tombstones
          out.push({ kind: 'gdpr_email', hash: cleaned, recorded_at: new Date(0).toISOString() });
          out.push({
            kind: 'revoked_token_hash',
            hash: cleaned,
            recorded_at: new Date(0).toISOString(),
          });
        }
        continue;
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      const kind = obj.kind;
      const hash = typeof obj.hash === 'string' ? obj.hash.trim().toLowerCase() : '';
      if (
        (kind !== 'gdpr_email' && kind !== 'revoked_token_hash') ||
        !SHA256_HEX_RE.test(hash)
      ) {
        continue;
      }
      const recordedAt =
        typeof obj.recorded_at === 'string' && obj.recorded_at.trim()
          ? obj.recorded_at.trim()
          : new Date(0).toISOString();
      out.push({ kind, hash, recorded_at: recordedAt });
    }
    return out;
  } catch {
    return [];
  }
}

function mergeTombstones(
  existing: readonly ErasureTombstoneEntry[],
  incoming: readonly ErasureTombstoneEntry[],
): ErasureTombstoneEntry[] {
  const byKey = new Map<string, ErasureTombstoneEntry>();
  for (const entry of [...existing, ...incoming]) {
    const key = `${entry.kind}:${entry.hash}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, entry);
    } else if (entry.recorded_at && prev.recorded_at && entry.recorded_at < prev.recorded_at) {
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.hash.localeCompare(b.hash),
  );
}

/**
 * Persists an immutable anti-resurrection erasure tombstone under `_gtm_edge_meta`
 * key `_erasure_tombstones_v1`. Stores only SHA-256 hashes (never raw PII) and appends
 * a tamper-evident audit entry.
 */
export async function recordErasureTombstone(
  d1: D1Database,
  tenantId: string,
  input: {
    kind: ErasureTombstoneKind;
    hash: string;
    actorId: string;
    nowMs: number;
  },
): Promise<{
  recorded: boolean;
  tombstone: ErasureTombstoneEntry;
  total_tombstones: number;
}> {
  await ensureSchema(d1);
  const normalizedHash = await normalizeTombstoneHash(input.hash);
  const nowStr = nowIso(input.nowMs);
  const existing = parseTombstonesJson(await getMeta(d1, tenantId, ERASURE_TOMBSTONES_META_KEY));

  const alreadyPresent = existing.some(
    (entry) => entry.kind === input.kind && entry.hash === normalizedHash,
  );
  const tombstone: ErasureTombstoneEntry = {
    kind: input.kind,
    hash: normalizedHash,
    recorded_at: nowStr,
  };
  const merged = mergeTombstones(existing, [tombstone]);

  await setMeta(d1, tenantId, ERASURE_TOMBSTONES_META_KEY, JSON.stringify(merged));

  await appendAudit(d1, {
    tenantId,
    action: 'ops.erasure_tombstone_recorded',
    actorId: input.actorId,
    entityType: 'erasure_tombstone',
    entityId: `${input.kind}:${normalizedHash.slice(0, 16)}`,
    payload: {
      kind: input.kind,
      hash_sha256: normalizedHash,
      already_present: alreadyPresent,
      total_tombstones: merged.length,
    },
    createdAt: nowStr,
  });

  return {
    recorded: !alreadyPresent,
    tombstone,
    total_tombstones: merged.length,
  };
}

async function filterRestoredRecordsByTombstones(
  records: readonly BackupRecordRow[],
  tombstones: readonly ErasureTombstoneEntry[],
): Promise<{ filteredRecords: BackupRecordRow[]; tombstonesEnforced: number }> {
  if (tombstones.length === 0) {
    return { filteredRecords: [...records], tombstonesEnforced: 0 };
  }

  const gdprEmailHashes = new Set<string>();
  const revokedTokenHashes = new Set<string>();
  for (const entry of tombstones) {
    if (entry.kind === 'gdpr_email') {
      gdprEmailHashes.add(entry.hash);
    } else if (entry.kind === 'revoked_token_hash') {
      revokedTokenHashes.add(entry.hash);
    }
  }

  const filteredRecords: BackupRecordRow[] = [];
  let tombstonesEnforced = 0;

  for (const row of records) {
    if (
      row.collection !== 'contacts' &&
      row.collection !== 'suppressions' &&
      row.collection !== 'linkedin_tokens'
    ) {
      filteredRecords.push(row);
      continue;
    }

    let parsed: Record<string, unknown> | null = null;
    try {
      const obj = JSON.parse(row.data_json) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }

    if (!parsed) {
      filteredRecords.push(row);
      continue;
    }

    let tombstoned = false;

    if (row.collection === 'contacts' && gdprEmailHashes.size > 0) {
      const candidates = [parsed.primary_email, parsed.email];
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
          const emailHash = await sha256Hex(candidate.trim().toLowerCase());
          if (gdprEmailHashes.has(emailHash)) {
            tombstoned = true;
            break;
          }
        }
      }
    } else if (row.collection === 'suppressions' && gdprEmailHashes.size > 0) {
      const candidates = [parsed.value_normalized, parsed.email, parsed.value];
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
          const valHash = await sha256Hex(candidate.trim().toLowerCase());
          if (gdprEmailHashes.has(valHash)) {
            tombstoned = true;
            break;
          }
        }
      }
    } else if (row.collection === 'linkedin_tokens') {
      if (revokedTokenHashes.size > 0) {
        if (typeof parsed.token_hash === 'string' && parsed.token_hash.trim()) {
          const normHash = parsed.token_hash.trim().toLowerCase();
          if (revokedTokenHashes.has(normHash)) {
            tombstoned = true;
          }
        }
        if (!tombstoned && typeof parsed.token === 'string' && parsed.token.trim()) {
          const hashedToken = await sha256Hex(parsed.token.trim());
          if (revokedTokenHashes.has(hashedToken)) {
            tombstoned = true;
          }
        }
      }
      if (!tombstoned && gdprEmailHashes.size > 0) {
        if (typeof parsed.user_email === 'string' && parsed.user_email.trim()) {
          const userEmailHash = await sha256Hex(parsed.user_email.trim().toLowerCase());
          if (gdprEmailHashes.has(userEmailHash)) {
            tombstoned = true;
          }
        }
      }
    }

    if (tombstoned) {
      tombstonesEnforced += 1;
    } else {
      filteredRecords.push(row);
    }
  }

  return { filteredRecords, tombstonesEnforced };
}

/**
 * Handles `/ops/*` governance endpoints under `/api/v2/gtm/ops/*`.
 * Authenticated users may read `/ops/health`, `/ops/my-quota`, and `/ops/flags`.
 * All administrative write/inspect routes require `user.role === 'admin'`.
 */
export async function handleOpsGovernanceRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, nowMs } = opts;
  const method = opts.method.toUpperCase();
  const normalizedPath = opts.path.replace(/^\/+/, '').replace(/\/+$/, '');
  const segs = normalizedPath.split('/').filter(Boolean);

  if (segs[0] !== 'ops') return null;

  const nowStr = nowIso(nowMs);

  // =========================================================================
  // Any Authenticated User Endpoints
  // =========================================================================

  // GET /ops/health
  if (segs.length === 2 && segs[1] === 'health' && method === 'GET') {
    const [flags, rawBreakers, alerts, myQuota, auditCheck] = await Promise.all([
      getFeatureFlags(d1, tenantId),
      listRecords<ProviderCircuitRecord>(d1, tenantId, 'ops_circuit_breakers'),
      listRecords<OpsAlertRecord>(d1, tenantId, 'ops_alerts'),
      getUserQuotaSnapshot(d1, tenantId, user, nowMs),
      verifyAuditChain(d1, tenantId),
    ]);

    const circuitBreakers = rawBreakers.map((cb) => {
      if (cb.state === 'open' && cb.open_until_ms !== null && nowMs >= cb.open_until_ms) {
        return { ...cb, state: 'half_open' as const };
      }
      return cb;
    });

    const openAlertsCount = alerts.filter((a) => !a.acknowledged).length;
    const traceId = c.req.header('X-Elephant-Trace-Id') ?? undefined;
    verifyQuotaNonNegativeAndBounded(
      myQuota.calls_today,
      myQuota.daily_call_limit,
      myQuota.spend_today_microcents,
      myQuota.daily_spend_cap_cents,
      traceId,
    );

    return jsonRes({
      ok: true,
      flags,
      circuit_breakers: circuitBreakers,
      open_alerts_count: openAlertsCount,
      my_quota: myQuota,
      audit_chain_valid: auditCheck.verified,
      runtime_invariants: getRuntimeInvariantSnapshot(),
    });
  }

  // GET /ops/invariants
  if (segs.length === 2 && segs[1] === 'invariants' && method === 'GET') {
    return jsonRes({
      ok: true,
      invariants: getRuntimeInvariantSnapshot(),
    });
  }

  // GET /ops/my-quota
  if (segs.length === 2 && segs[1] === 'my-quota' && method === 'GET') {
    const quota = await getUserQuotaSnapshot(d1, tenantId, user, nowMs);
    verifyQuotaNonNegativeAndBounded(
      quota.calls_today,
      quota.daily_call_limit,
      quota.spend_today_microcents,
      quota.daily_spend_cap_cents,
      c.req.header('X-Elephant-Trace-Id') ?? undefined,
    );
    return jsonRes({ ok: true, quota });
  }

  // GET /ops/flags
  if (segs.length === 2 && segs[1] === 'flags' && method === 'GET') {
    const record = await getStoredFlagsRecord(d1, tenantId);
    return jsonRes({
      ok: true,
      flags: record.flags,
      updated_at: record.updated_at,
      updated_by: record.updated_by,
    });
  }

  // =========================================================================
  // Strict Admin-Only Governance Endpoints
  // =========================================================================
  const isKnownAdminRoute =
    (segs.length === 2 && segs[1] === 'flags' && method === 'PATCH') ||
    (segs.length === 2 && segs[1] === 'quotas' && method === 'GET') ||
    (segs.length === 3 && segs[1] === 'quotas' && method === 'PATCH') ||
    (segs.length === 2 && segs[1] === 'alerts' && method === 'GET') ||
    (segs.length === 4 && segs[1] === 'alerts' && segs[3] === 'ack' && method === 'POST') ||
    (segs.length === 2 && segs[1] === 'backup' && method === 'POST') ||
    (segs.length === 2 && segs[1] === 'restore' && method === 'POST') ||
    (segs.length === 2 && segs[1] === 'rotate-keys' && method === 'POST');

  if (!isKnownAdminRoute) {
    return null;
  }

  if (user.role !== 'admin') {
    return adminForbiddenResponse();
  }

  // PATCH /ops/flags
  if (segs.length === 2 && segs[1] === 'flags' && method === 'PATCH') {
    const body = await readJsonObject(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

    const candidateSource =
      body.flags && typeof body.flags === 'object' && !Array.isArray(body.flags)
        ? (body.flags as Record<string, unknown>)
        : body;

    const current = await getStoredFlagsRecord(d1, tenantId);
    const nextFlags: FeatureFlagsMap = { ...current.flags };
    const changes: Record<string, boolean> = {};

    for (const key of FEATURE_FLAG_KEYS) {
      if (key in candidateSource) {
        const val = candidateSource[key];
        if (typeof val !== 'boolean') {
          return errorRes(
            400,
            'validation_error',
            `Feature flag "${key}" must be a boolean.`,
          );
        }
        nextFlags[key] = val;
        changes[key] = val;
      }
    }

    if (Object.keys(changes).length === 0) {
      return errorRes(
        400,
        'validation_error',
        'Provide at least one valid boolean feature flag to update.',
      );
    }

    const updated: StoredFeatureFlagsRecord = {
      id: 'default',
      flags: nextFlags,
      updated_at: nowStr,
      updated_by: user.email,
    };

    await putRecord(d1, tenantId, 'ops_flags', 'default', updated, {
      isSample: false,
      createdAt: current.updated_at || nowStr,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'ops.flags_updated',
      actorId: user.email,
      entityType: 'ops_flags',
      entityId: 'default',
      payload: { changes, flags: nextFlags },
      createdAt: nowStr,
    });

    return jsonRes({
      ok: true,
      flags: updated.flags,
      updated_at: updated.updated_at,
      updated_by: updated.updated_by,
    });
  }

  // GET /ops/quotas
  if (segs.length === 2 && segs[1] === 'quotas' && method === 'GET') {
    const stored = await listRecords<StoredUserQuotaRecord>(d1, tenantId, 'ops_quotas');
    const quotas = stored
      .map((rec) => toUserQuotaSnapshot(rec, nowMs))
      .sort(
        (a, b) =>
          b.spend_today_microcents - a.spend_today_microcents ||
          b.calls_today - a.calls_today ||
          a.user_email.localeCompare(b.user_email),
      );
    return jsonRes({ ok: true, quotas });
  }

  // PATCH /ops/quotas/:userId
  if (segs.length === 3 && segs[1] === 'quotas' && method === 'PATCH') {
    const targetUserId = decodeURIComponent(segs[2] ?? '').trim();
    if (!targetUserId) {
      return errorRes(400, 'validation_error', 'Target userId is required.');
    }

    const body = await readJsonObject(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

    const existing = await getRecord<StoredUserQuotaRecord>(
      d1,
      tenantId,
      'ops_quotas',
      quotaRecordId(targetUserId),
    );
    const inferredRole =
      typeof body.role === 'string' && (body.role === 'admin' || body.role === 'member')
        ? body.role
        : existing?.role ?? (targetUserId === user.id ? user.role : 'member');
    const inferredEmail =
      typeof body.user_email === 'string' && body.user_email.trim()
        ? body.user_email.trim()
        : existing?.user_email ?? (targetUserId === user.id ? user.email : targetUserId);

    const record = normalizeQuotaRecord(
      existing,
      { id: targetUserId, email: inferredEmail, role: inferredRole },
      nowMs,
    );

    let dailyCallLimit = record.daily_call_limit;
    if (body.daily_call_limit !== undefined) {
      if (
        typeof body.daily_call_limit !== 'number' ||
        !Number.isFinite(body.daily_call_limit) ||
        body.daily_call_limit < 0
      ) {
        return errorRes(
          400,
          'validation_error',
          'daily_call_limit must be a non-negative finite number.',
        );
      }
      dailyCallLimit = Math.floor(body.daily_call_limit);
    }

    let dailySpendCapCents = record.daily_spend_cap_cents;
    if (body.daily_spend_cap_cents !== undefined) {
      if (
        typeof body.daily_spend_cap_cents !== 'number' ||
        !Number.isFinite(body.daily_spend_cap_cents) ||
        body.daily_spend_cap_cents < 0
      ) {
        return errorRes(
          400,
          'validation_error',
          'daily_spend_cap_cents must be a non-negative finite number.',
        );
      }
      dailySpendCapCents = Math.floor(body.daily_spend_cap_cents);
    }

    let perMinuteLimit = record.per_minute_limit;
    if (body.per_minute_limit !== undefined) {
      if (
        typeof body.per_minute_limit !== 'number' ||
        !Number.isFinite(body.per_minute_limit) ||
        body.per_minute_limit < 0
      ) {
        return errorRes(
          400,
          'validation_error',
          'per_minute_limit must be a non-negative finite number.',
        );
      }
      perMinuteLimit = Math.floor(body.per_minute_limit);
    }

    const resetUsage = body.reset_usage === true;

    const updated: StoredUserQuotaRecord = {
      ...record,
      daily_call_limit: dailyCallLimit,
      daily_spend_cap_cents: dailySpendCapCents,
      per_minute_limit: perMinuteLimit,
      calls_today: resetUsage ? 0 : record.calls_today,
      spend_today_microcents: resetUsage ? 0 : record.spend_today_microcents,
      recent_call_timestamps: resetUsage ? [] : record.recent_call_timestamps,
      warned_day_key: resetUsage ? null : record.warned_day_key,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'ops_quotas', updated.id, updated, {
      isSample: false,
      createdAt: updated.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'ops.quota_updated',
      actorId: user.email,
      entityType: 'ops_quota',
      entityId: targetUserId,
      payload: {
        daily_call_limit: updated.daily_call_limit,
        daily_spend_cap_cents: updated.daily_spend_cap_cents,
        per_minute_limit: updated.per_minute_limit,
        reset_usage: resetUsage,
      },
      createdAt: nowStr,
    });

    return jsonRes({
      ok: true,
      quota: toUserQuotaSnapshot(updated, nowMs),
    });
  }

  // GET /ops/alerts
  if (segs.length === 2 && segs[1] === 'alerts' && method === 'GET') {
    const url = new URL(c.req.url);
    const unackOnly = url.searchParams.get('unacknowledged') === 'true';
    const allAlerts = await listRecords<OpsAlertRecord>(d1, tenantId, 'ops_alerts');
    allAlerts.sort(
      (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    );
    const openCount = allAlerts.filter((a) => !a.acknowledged).length;
    const alerts = unackOnly ? allAlerts.filter((a) => !a.acknowledged) : allAlerts;
    return jsonRes({ ok: true, alerts, open_count: openCount });
  }

  // POST /ops/alerts/:id/ack
  if (segs.length === 4 && segs[1] === 'alerts' && segs[3] === 'ack' && method === 'POST') {
    const alertId = segs[2]!;
    const existing = await getRecord<OpsAlertRecord>(d1, tenantId, 'ops_alerts', alertId);
    if (!existing) {
      return errorRes(404, 'not_found', 'Operational alert not found.');
    }

    const acknowledged: OpsAlertRecord = {
      ...existing,
      acknowledged: true,
      acknowledged_by: user.email,
      acknowledged_at: nowStr,
    };

    await putRecord(d1, tenantId, 'ops_alerts', alertId, acknowledged, {
      isSample: false,
      createdAt: existing.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'ops.alert_acknowledged',
      actorId: user.email,
      entityType: 'ops_alert',
      entityId: alertId,
      payload: { kind: existing.kind, severity: existing.severity },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, alert: acknowledged });
  }

  // POST /ops/backup
  if (segs.length === 2 && segs[1] === 'backup' && method === 'POST') {
    await ensureSchema(d1);

    const [rawRecordsRes, rawMetaRes, rawAuditRes] = await Promise.all([
      d1
        .prepare(
          `SELECT collection, id, data_json, is_sample, created_at, updated_at
           FROM _gtm_edge_records
           WHERE tenant_id = ? AND collection != 'ops_snapshots'
           ORDER BY collection ASC, id ASC`,
        )
        .bind(tenantId)
        .all<BackupRecordRow>(),
      d1
        .prepare(
          `SELECT key, value
           FROM _gtm_edge_meta
           WHERE tenant_id = ?
           ORDER BY key ASC`,
        )
        .bind(tenantId)
        .all<BackupMetaRow>(),
      d1
        .prepare(
          `SELECT id, seq, action, actor_id, entity_type, entity_id, payload_json, prev_hash, entry_hash, created_at
           FROM _gtm_edge_audit
           WHERE tenant_id = ?
           ORDER BY seq ASC`,
        )
        .bind(tenantId)
        .all<BackupAuditRow>(),
    ]);

    const records: BackupRecordRow[] = rawRecordsRes.results.map((row) => ({
      collection: row.collection,
      id: row.id,
      data_json: redactAiProfileJson(row.collection, row.data_json),
      is_sample: row.is_sample,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));

    const meta: BackupMetaRow[] = rawMetaRes.results.map((row) => ({
      key: row.key,
      value: row.value,
    }));

    const audit: BackupAuditRow[] = rawAuditRes.results.map((row) => ({
      id: row.id,
      seq: row.seq,
      action: row.action,
      actor_id: row.actor_id,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      payload_json: row.payload_json,
      prev_hash: row.prev_hash,
      entry_hash: row.entry_hash,
      created_at: row.created_at,
    }));

    const sha256 = await computeBackupSha256({
      schema_version: 'elephant-backup-v1',
      tenant_id: tenantId,
      records,
      meta,
      audit,
    });

    const snapshot: VerifiedBackupSnapshot = {
      schema_version: 'elephant-backup-v1',
      tenant_id: tenantId,
      created_at: nowStr,
      created_by: user.email,
      sha256,
      counts: {
        records: records.length,
        meta: meta.length,
        audit: audit.length,
      },
      records,
      meta,
      audit,
    };

    const snapshotReceipt: StoredSnapshotMeta = {
      id: newPrefixedId('snap'),
      schema_version: 'elephant-backup-v1',
      tenant_id: tenantId,
      sha256,
      counts: snapshot.counts,
      created_by: user.email,
      created_at: nowStr,
    };

    await putRecord(d1, tenantId, 'ops_snapshots', snapshotReceipt.id, snapshotReceipt, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'ops.backup_exported',
      actorId: user.email,
      entityType: 'ops_snapshot',
      entityId: snapshotReceipt.id,
      payload: {
        sha256,
        counts: snapshot.counts,
      },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, ...snapshot });
  }

  // POST /ops/restore
  if (segs.length === 2 && segs[1] === 'restore' && method === 'POST') {
    const body = await readJsonObject(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

    const dryRun = body.dry_run === true;
    const rawSnapshot =
      body.snapshot && typeof body.snapshot === 'object' && !Array.isArray(body.snapshot)
        ? (body.snapshot as Record<string, unknown>)
        : body;

    if (rawSnapshot.schema_version !== 'elephant-backup-v1') {
      return errorRes(
        400,
        'invalid_backup_schema',
        'Backup schema_version must be "elephant-backup-v1".',
      );
    }

    const snapshotTenantId =
      typeof rawSnapshot.tenant_id === 'string' ? rawSnapshot.tenant_id.trim() : '';
    if (!snapshotTenantId) {
      return errorRes(400, 'validation_error', 'Backup tenant_id is required.');
    }
    if (snapshotTenantId !== tenantId) {
      return errorRes(
        400,
        'tenant_mismatch',
        `Backup tenant_id "${snapshotTenantId}" does not match active tenant "${tenantId}".`,
      );
    }

    const providedSha256 =
      typeof rawSnapshot.sha256 === 'string' ? rawSnapshot.sha256.trim().toLowerCase() : '';
    if (!providedSha256) {
      return errorRes(400, 'checksum_mismatch', 'Backup sha256 checksum is required.');
    }

    if (
      !Array.isArray(rawSnapshot.records) ||
      !Array.isArray(rawSnapshot.meta) ||
      !Array.isArray(rawSnapshot.audit)
    ) {
      return errorRes(
        400,
        'validation_error',
        'Backup must contain records, meta, and audit arrays.',
      );
    }

    if (
      !rawSnapshot.records.every(isValidBackupRecordRow) ||
      !rawSnapshot.meta.every(isValidBackupMetaRow) ||
      !rawSnapshot.audit.every(isValidBackupAuditRow)
    ) {
      return errorRes(
        400,
        'validation_error',
        'Backup contains malformed record, meta, or audit rows.',
      );
    }

    const records: BackupRecordRow[] = rawSnapshot.records.map((row) => ({
      collection: row.collection,
      id: row.id,
      data_json: row.data_json,
      is_sample: row.is_sample,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
    const meta: BackupMetaRow[] = rawSnapshot.meta.map((row) => ({
      key: row.key,
      value: row.value,
    }));
    const audit: BackupAuditRow[] = rawSnapshot.audit.map((row) => ({
      id: row.id,
      seq: row.seq,
      action: row.action,
      actor_id: row.actor_id,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      payload_json: row.payload_json,
      prev_hash: row.prev_hash,
      entry_hash: row.entry_hash,
      created_at: row.created_at,
    }));

    const expectedSha256 = await computeBackupSha256({
      schema_version: 'elephant-backup-v1',
      tenant_id: snapshotTenantId,
      records,
      meta,
      audit,
    });

    if (!constantTimeHexEqual(providedSha256, expectedSha256)) {
      return errorRes(
        400,
        'checksum_mismatch',
        'Backup SHA-256 verification failed; restore aborted without modifying data.',
        {
          expected_sha256: expectedSha256,
          provided_sha256: providedSha256,
        },
      );
    }

    await ensureSchema(d1);

    // Anti-resurrection erasure tombstone enforcement:
    // Read live tombstones BEFORE wiping tenant tables, merge with snapshot tombstones,
    // purge matching contacts / suppressions / linkedin_tokens, and persist the union.
    const liveTombstones = parseTombstonesJson(
      await getMeta(d1, tenantId, ERASURE_TOMBSTONES_META_KEY),
    );
    const snapshotTombstoneRow = meta.find((row) => row.key === ERASURE_TOMBSTONES_META_KEY);
    const snapshotTombstones = parseTombstonesJson(snapshotTombstoneRow?.value);
    const mergedTombstones = mergeTombstones(liveTombstones, snapshotTombstones);

    const { filteredRecords, tombstonesEnforced } = await filterRestoredRecordsByTombstones(
      records,
      mergedTombstones,
    );

    const restoredMeta: BackupMetaRow[] = meta.filter(
      (row) => row.key !== ERASURE_TOMBSTONES_META_KEY,
    );
    if (mergedTombstones.length > 0) {
      restoredMeta.push({
        key: ERASURE_TOMBSTONES_META_KEY,
        value: JSON.stringify(mergedTombstones),
      });
    }

    const counts = {
      records: filteredRecords.length,
      meta: restoredMeta.length,
      audit: audit.length,
    };

    if (dryRun) {
      return jsonRes({
        ok: true,
        dry_run: true,
        verified: true,
        restored: false,
        sha256: expectedSha256,
        counts,
        tombstones_enforced: tombstonesEnforced,
      });
    }

    const stmts: D1PreparedStatement[] = [
      d1.prepare('DELETE FROM _gtm_edge_records WHERE tenant_id = ?').bind(tenantId),
      d1.prepare('DELETE FROM _gtm_edge_meta WHERE tenant_id = ?').bind(tenantId),
      d1.prepare('DELETE FROM _gtm_edge_audit WHERE tenant_id = ?').bind(tenantId),
    ];

    const insertRecordSql = `INSERT INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
    for (const row of filteredRecords) {
      const safeDataJson = redactAiProfileJson(row.collection, row.data_json);
      stmts.push(
        d1
          .prepare(insertRecordSql)
          .bind(
            tenantId,
            row.collection,
            row.id,
            safeDataJson,
            row.is_sample ? 1 : 0,
            row.created_at,
            row.updated_at,
          ),
      );
    }

    const insertMetaSql = `INSERT INTO _gtm_edge_meta (tenant_id, key, value) VALUES (?, ?, ?)`;
    for (const row of restoredMeta) {
      stmts.push(d1.prepare(insertMetaSql).bind(tenantId, row.key, row.value));
    }

    const insertAuditSql = `INSERT INTO _gtm_edge_audit
      (tenant_id, id, seq, action, actor_id, entity_type, entity_id, payload_json, prev_hash, entry_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    for (const row of audit) {
      stmts.push(
        d1
          .prepare(insertAuditSql)
          .bind(
            tenantId,
            row.id,
            row.seq,
            row.action,
            row.actor_id,
            row.entity_type,
            row.entity_id,
            row.payload_json,
            row.prev_hash,
            row.entry_hash,
            row.created_at,
          ),
      );
    }

    await d1.batch(stmts);

    await appendAudit(d1, {
      tenantId,
      action: 'ops.backup_restored',
      actorId: user.email,
      entityType: 'workspace',
      entityId: tenantId,
      payload: {
        sha256: expectedSha256,
        counts,
        tombstones_enforced: tombstonesEnforced,
        tombstones_active: mergedTombstones.length,
      },
      createdAt: nowStr,
    });

    return jsonRes({
      ok: true,
      dry_run: false,
      verified: true,
      restored: true,
      sha256: expectedSha256,
      counts,
      tombstones_enforced: tombstonesEnforced,
    });
  }

  // POST /ops/rotate-keys
  if (segs.length === 2 && segs[1] === 'rotate-keys' && method === 'POST') {
    const body = await readJsonObject(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

    const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
    if (
      scope !== 'linkedin_tokens' &&
      scope !== 'mcp_keys' &&
      scope !== 'remote_ai_key' &&
      scope !== 'all'
    ) {
      return errorRes(
        400,
        'validation_error',
        'scope must be one of: linkedin_tokens, mcp_keys, remote_ai_key, all.',
      );
    }

    let revokedLinkedinTokens = 0;
    let revokedMcpKeys = 0;
    let clearedAiProfiles = 0;

    if (scope === 'linkedin_tokens' || scope === 'all') {
      const tokens = await listRecords<
        Record<string, unknown> & {
          id: string;
          token_hash?: string;
          created_at?: string;
          revoked_at?: string | null;
        }
      >(d1, tenantId, 'linkedin_tokens');
      for (const tok of tokens) {
        if (tok.revoked_at === null || tok.revoked_at === undefined) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_tokens',
            tok.id,
            { ...tok, revoked_at: nowStr },
            {
              isSample: false,
              createdAt: typeof tok.created_at === 'string' ? tok.created_at : nowStr,
              updatedAt: nowStr,
            },
          );
          if (typeof tok.token_hash === 'string' && tok.token_hash.trim()) {
            await recordErasureTombstone(d1, tenantId, {
              kind: 'revoked_token_hash',
              hash: tok.token_hash,
              actorId: user.email,
              nowMs,
            });
          }
          revokedLinkedinTokens += 1;
        }
      }
    }

    if (scope === 'mcp_keys' || scope === 'all') {
      const keys = await listRecords<
        Record<string, unknown> & { id: string; created_at?: string; revoked_at?: string | null }
      >(d1, tenantId, 'mcp_keys');
      for (const keyRec of keys) {
        if (keyRec.revoked_at === null || keyRec.revoked_at === undefined) {
          await putRecord(
            d1,
            tenantId,
            'mcp_keys',
            keyRec.id,
            { ...keyRec, revoked_at: nowStr },
            {
              isSample: false,
              createdAt: typeof keyRec.created_at === 'string' ? keyRec.created_at : nowStr,
              updatedAt: nowStr,
            },
          );
          revokedMcpKeys += 1;
        }
      }
    }

    if (scope === 'remote_ai_key' || scope === 'all') {
      const profiles = await listRecords<Record<string, unknown> & { id: string }>(
        d1,
        tenantId,
        'ai_profiles',
      );
      for (const profile of profiles) {
        const cleaned: Record<string, unknown> = {
          ...profile,
          has_remote_key: false,
          updated_at: nowStr,
        };
        delete cleaned.remote_api_key;
        delete cleaned.api_key;
        await putRecord(d1, tenantId, 'ai_profiles', profile.id, cleaned, {
          isSample: false,
          createdAt: typeof profile.updated_at === 'string' ? profile.updated_at : nowStr,
          updatedAt: nowStr,
        });
        clearedAiProfiles += 1;
      }
    }

    await appendAudit(d1, {
      tenantId,
      action: 'ops.keys_rotated',
      actorId: user.email,
      entityType: 'ops_keys',
      entityId: scope,
      payload: {
        scope,
        revoked_linkedin_tokens: revokedLinkedinTokens,
        revoked_mcp_keys: revokedMcpKeys,
        cleared_ai_profiles: clearedAiProfiles,
      },
      createdAt: nowStr,
    });

    return jsonRes({
      ok: true,
      scope,
      revoked_linkedin_tokens: revokedLinkedinTokens,
      revoked_mcp_keys: revokedMcpKeys,
      cleared_ai_profiles: clearedAiProfiles,
      rotated_at: nowStr,
    });
  }

  return null;
}
