import { sha256Hex } from '@vision/core';
import type { AuditChainVerification, AuditLogRecord } from '@vision/gtm-contract';

export const GENESIS_AUDIT_HASH = '0'.repeat(64);
export const SEED_VERSION = 'v9';
export const DEFAULT_ELEPHANT_ORIGIN = 'https://elephant.tony-walteur.workers.dev';

export type GtmCollection =
  | 'companies'
  | 'contacts'
  | 'pipelines'
  | 'deals'
  | 'mentions'
  | 'properties'
  | 'activities'
  | 'merges'
  | 'connections'
  | 'scheduling_pools'
  | 'bookings'
  | 'skills'
  | 'skill_experiments'
  | 'skill_telemetry'
  | 'campaigns'
  | 'observations'
  | 'signals'
  | 'suppressions'
  | 'outbox'
  | 'mailboxes'
  | 'linkedin_accounts'
  | 'linkedin_bridge'
  | 'linkedin_tokens'
  | 'linkedin_conversations'
  | 'linkedin_messages'
  | 'linkedin_candidates'
  | 'linkedin_jobs'
  | 'linkedin_autopilot_campaigns'
  | 'linkedin_autopilot_enrollments'
  | 'voice_profiles'
  | 'inbox_threads'
  | 'inbox_messages'
  | 'agent_runs'
  | 'agent_traces'
  | 'agent_chat'
  | 'council_runs'
  | 'marketing_context'
  | 'memory_candidates'
  | 'approved_memories'
  | 'security_findings'
  | 'agent_proposals'
  | 'mcp_keys'
  | 'channels'
  | 'channel_messages'
  | 'workspace_docs'
  | 'doc_comments'
  | 'workspace_tasks'
  | 'workspace_cycles'
  | 'workspace_modules'
  | 'workspace_intake'
  | 'task_relations'
  | 'workflow_rules'
  | 'workflow_runs'
  | 'saved_views'
  | 'sign_envelopes'
  | 'sign_events'
  | 'ai_profiles'
  | 'studio_landings'
  | 'events'
  | 'event_prospects'
  | 'event_sessions'
  | 'event_dinners'
  | 'web_intel_cache'
  | 'ops_quotas'
  | 'ops_flags'
  | 'ops_alerts'
  | 'ops_circuit_breakers'
  | 'ops_snapshots';

export interface StoredRecordRow<T> {
  id: string;
  data: T;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SkillTelemetryEntry {
  id: string;
  skill_id: string;
  skill_version: string;
  is_real_send_fact: boolean;
  royalty_microcents: number;
  outbox_message_id: string;
  outcome_type?: string;
  created_at: string;
}

interface RawRecordRow {
  id: string;
  data_json: string;
  is_sample: number;
  created_at: string;
  updated_at: string;
}

interface RawAuditRow {
  tenant_id: string;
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

interface StoredAuditPayload {
  principal_kind: string;
  metadata: unknown;
}

export function newPrefixedId(prefix: string): string {
  const hex = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${hex}`;
}

export function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/** Cryptographically uniform random string from `alphabet` using `crypto.getRandomValues`. */
export function randomChars(alphabet: string, length: number): string {
  const n = alphabet.length;
  const maxValid = Math.floor(256 / n) * n;
  const buf = new Uint8Array(Math.max(16, length * 2));
  let out = '';
  while (out.length < length) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < maxValid) {
        out += alphabet[byte % n]!;
        if (out.length >= length) break;
      }
    }
  }
  return out;
}

export function extractD1Client(db: unknown): D1Database {
  const client = (db as { $client?: D1Database } | null | undefined)?.$client;
  if (!client) {
    throw new Error('Embedded GTM runtime requires a D1-compatible Drizzle $client');
  }
  return client;
}

export function nowIso(clockMs: number): string {
  return new Date(clockMs).toISOString();
}

const CREATE_RECORDS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS _gtm_edge_records (
  tenant_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, collection, id)
)`;

const CREATE_RECORDS_INDEX_SQL = `CREATE INDEX IF NOT EXISTS idx_gtm_edge_records_coll ON _gtm_edge_records (tenant_id, collection, created_at)`;

const CREATE_AUDIT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS _gtm_edge_audit (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
)`;

const CREATE_AUDIT_INDEX_SQL = `CREATE UNIQUE INDEX IF NOT EXISTS idx_gtm_edge_audit_seq ON _gtm_edge_audit (tenant_id, seq)`;

const CREATE_META_TABLE_SQL = `CREATE TABLE IF NOT EXISTS _gtm_edge_meta (
  tenant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
)`;

/** Creates embedded GTM SQLite tables idempotently (works on both ElephantStore DO and Miniflare D1). */
export async function ensureSchema(d1: D1Database): Promise<void> {
  await d1.batch([
    d1.prepare(CREATE_RECORDS_TABLE_SQL),
    d1.prepare(CREATE_RECORDS_INDEX_SQL),
    d1.prepare(CREATE_AUDIT_TABLE_SQL),
    d1.prepare(CREATE_AUDIT_INDEX_SQL),
    d1.prepare(CREATE_META_TABLE_SQL),
  ]);
}

export async function getMeta(
  d1: D1Database,
  tenantId: string,
  key: string,
): Promise<string | null> {
  const row = await d1
    .prepare('SELECT value FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ?')
    .bind(tenantId, key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

export async function setMeta(
  d1: D1Database,
  tenantId: string,
  key: string,
  value: string,
): Promise<void> {
  await d1
    .prepare(
      'INSERT INTO _gtm_edge_meta (tenant_id, key, value) VALUES (?, ?, ?) ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value',
    )
    .bind(tenantId, key, value)
    .run();
}

async function waitForSeedCompletion(
  d1: D1Database,
  tenantId: string,
  lockKey: string,
): Promise<void> {
  // Sleep first and poll with progressive backoff strictly inside the current request context
  // so no Promise is shared across requests and the active seeder is not starved by tight polling.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const rows = await d1
      .prepare('SELECT key, value FROM _gtm_edge_meta WHERE tenant_id = ? AND key IN (?, ?)')
      .bind(tenantId, '_seeded', lockKey)
      .all<{ key: string; value: string }>()
      .then((res) => res.results)
      .catch(() => null);
    if (!rows) continue;
    const seeded = rows.find((r) => r.key === '_seeded')?.value;
    if (seeded === SEED_VERSION) return;
    const lock = rows.find((r) => r.key === lockKey)?.value;
    if (lock === undefined) return;
  }
}

const STALE_LOCK_TTL_MS = 20_000;

async function acquireExpiringLock(
  d1: D1Database,
  tenantId: string,
  lockKey: string,
): Promise<boolean> {
  const now = Date.now();
  const staleBefore = now - STALE_LOCK_TTL_MS;
  // Reclaim any legacy non-timestamp lock ('1') or expired lease from a previously evicted isolate.
  const existing = await getMeta(d1, tenantId, lockKey);
  if (existing !== null) {
    const parsedTs = Number(existing);
    const isStale = !Number.isFinite(parsedTs) || parsedTs < 1_000_000_000_000 || parsedTs < staleBefore;
    if (isStale) {
      await d1
        .prepare('DELETE FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ? AND value = ?')
        .bind(tenantId, lockKey, existing)
        .run();
    }
  }
  const res = await d1
    .prepare('INSERT OR IGNORE INTO _gtm_edge_meta (tenant_id, key, value) VALUES (?, ?, ?)')
    .bind(tenantId, lockKey, String(now))
    .run();
  return (res.meta.changes ?? 0) > 0;
}

async function releaseLock(d1: D1Database, tenantId: string, lockKey: string): Promise<void> {
  await d1
    .prepare('DELETE FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ?')
    .bind(tenantId, lockKey)
    .run()
    .catch(() => undefined);
}

async function runInitialize(
  d1: D1Database,
  tenantId: string,
  seedFn: () => Promise<void>,
  upgradeFn?: () => Promise<void>,
): Promise<void> {
  let schemaEnsured = false;
  let seeded: string | null;
  try {
    seeded = await getMeta(d1, tenantId, '_seeded');
  } catch {
    await ensureSchema(d1);
    schemaEnsured = true;
    seeded = await getMeta(d1, tenantId, '_seeded');
  }

  if (seeded === SEED_VERSION) return;

  if (!schemaEnsured) {
    await ensureSchema(d1);
  }
  const recheck = schemaEnsured ? seeded : await getMeta(d1, tenantId, '_seeded');
  if (recheck === SEED_VERSION) return;

  // Non-destructive one-time upgrade for existing v1..v8 tenants
  if (
    recheck === 'v1' ||
    recheck === 'v2' ||
    recheck === 'v3' ||
    recheck === 'v4' ||
    recheck === 'v5' ||
    recheck === 'v6' ||
    recheck === 'v7' ||
    recheck === 'v8'
  ) {
    const acquired = await acquireExpiringLock(d1, tenantId, '_upgrade_v9_lock');
    if (!acquired) {
      await waitForSeedCompletion(d1, tenantId, '_upgrade_v9_lock');
      return;
    }
    try {
      if (upgradeFn) await upgradeFn();
      await setMeta(d1, tenantId, '_seeded', SEED_VERSION);
    } finally {
      await releaseLock(d1, tenantId, '_upgrade_v9_lock');
    }
    return;
  }

  // Atomic SQLite-level expiring lease prevents duplicate seeding and self-heals after isolate drops
  const acquired = await acquireExpiringLock(d1, tenantId, '_seed_lock');
  if (!acquired) {
    await waitForSeedCompletion(d1, tenantId, '_seed_lock');
    return;
  }

  try {
    await seedFn();
    await setMeta(d1, tenantId, '_seeded', SEED_VERSION);
  } finally {
    await releaseLock(d1, tenantId, '_seed_lock');
  }
}

/**
 * Ensures embedded GTM tables exist and seeds the tenant once (`_seeded = 'v9'`).
 * Runs entirely within the current request context with atomic SQLite locking so no Promise is shared across requests.
 */
export async function ensureInitialized(
  d1: D1Database,
  tenantId: string,
  seedFn: () => Promise<void>,
  upgradeFn?: () => Promise<void>,
): Promise<void> {
  await runInitialize(d1, tenantId, seedFn, upgradeFn);
}

export async function listRecordsWithMeta<T>(
  d1: D1Database,
  tenantId: string,
  collection: GtmCollection,
): Promise<StoredRecordRow<T>[]> {
  const { results } = await d1
    .prepare(
      'SELECT id, data_json, is_sample, created_at, updated_at FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? ORDER BY created_at ASC, id ASC',
    )
    .bind(tenantId, collection)
    .all<RawRecordRow>();

  return results.map((row) => ({
    id: row.id,
    data: JSON.parse(row.data_json) as T,
    isSample: row.is_sample === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function listRecords<T>(
  d1: D1Database,
  tenantId: string,
  collection: GtmCollection,
): Promise<T[]> {
  const rows = await listRecordsWithMeta<T>(d1, tenantId, collection);
  return rows.map((row) => row.data);
}

export async function getRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: GtmCollection,
  id: string,
): Promise<T | null> {
  const row = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?',
    )
    .bind(tenantId, collection, id)
    .first<{ data_json: string }>();
  if (!row) return null;
  return JSON.parse(row.data_json) as T;
}

export async function putRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: GtmCollection,
  id: string,
  data: T,
  opts: { isSample?: boolean; createdAt?: string; updatedAt?: string } = {},
): Promise<T> {
  const fallbackIso = new Date().toISOString();
  const createdAt = opts.createdAt ?? fallbackIso;
  const updatedAt = opts.updatedAt ?? createdAt;
  const isSampleInt = opts.isSample ? 1 : 0;
  const dataJson = JSON.stringify(data);

  await d1
    .prepare(
      `INSERT INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, collection, id)
       DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
    )
    .bind(tenantId, collection, id, dataJson, isSampleInt, createdAt, updatedAt)
    .run();

  return data;
}

export interface BatchRecordInput<T = unknown> {
  collection: GtmCollection;
  id: string;
  data: T;
  isSample?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** Inserts or updates multiple records in chunked SQLite batch transactions. */
export async function putRecordsBatch(
  d1: D1Database,
  tenantId: string,
  items: readonly BatchRecordInput[],
): Promise<void> {
  if (items.length === 0) return;
  const fallbackIso = new Date().toISOString();
  const stmtSql = `INSERT INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, collection, id)
       DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`;
  const chunkSize = 50;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const stmts = chunk.map((item) => {
      const createdAt = item.createdAt ?? fallbackIso;
      const updatedAt = item.updatedAt ?? createdAt;
      const isSampleInt = item.isSample ? 1 : 0;
      return d1
        .prepare(stmtSql)
        .bind(
          tenantId,
          item.collection,
          item.id,
          JSON.stringify(item.data),
          isSampleInt,
          createdAt,
          updatedAt,
        );
    });
    await d1.batch(stmts);
  }
}

/** Idempotently inserts records whose `(tenant_id, collection, id)` does not yet exist, never overwriting existing rows. */
export async function putRecordsIfMissingBatch(
  d1: D1Database,
  tenantId: string,
  items: readonly BatchRecordInput[],
): Promise<void> {
  if (items.length === 0) return;
  const fallbackIso = new Date().toISOString();
  const stmtSql = `INSERT OR IGNORE INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
  const chunkSize = 50;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const stmts = chunk.map((item) => {
      const createdAt = item.createdAt ?? fallbackIso;
      const updatedAt = item.updatedAt ?? createdAt;
      const isSampleInt = item.isSample ? 1 : 0;
      return d1
        .prepare(stmtSql)
        .bind(
          tenantId,
          item.collection,
          item.id,
          JSON.stringify(item.data),
          isSampleInt,
          createdAt,
          updatedAt,
        );
    });
    await d1.batch(stmts);
  }
}

export async function deleteRecord(
  d1: D1Database,
  tenantId: string,
  collection: GtmCollection,
  id: string,
): Promise<boolean> {
  const res = await d1
    .prepare('DELETE FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?')
    .bind(tenantId, collection, id)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

async function computeAuditEntryHash(parts: {
  tenantId: string;
  seq: number;
  action: string;
  actorId: string;
  entityType: string;
  entityId: string;
  payloadJson: string;
  prevHash: string;
  createdAt: string;
}): Promise<string> {
  const canonical = [
    parts.tenantId,
    String(parts.seq),
    parts.action,
    parts.actorId,
    parts.entityType,
    parts.entityId,
    parts.payloadJson,
    parts.prevHash,
    parts.createdAt,
  ].join('\n');
  return sha256Hex(canonical);
}

function rowToAuditRecord(row: RawAuditRow): AuditLogRecord {
  let principalKind = 'user';
  let metadata: unknown;
  try {
    const parsed = JSON.parse(row.payload_json) as Partial<StoredAuditPayload>;
    if (typeof parsed.principal_kind === 'string') {
      principalKind = parsed.principal_kind;
    }
    metadata = parsed.metadata !== undefined ? parsed.metadata : parsed;
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    seq: row.seq,
    action: row.action,
    actor_id: row.actor_id,
    principal_kind: principalKind,
    target_type: row.entity_type,
    target_id: row.entity_id,
    metadata_json: metadata,
    prev_hash: row.prev_hash,
    entry_hash: row.entry_hash,
    occurred_at: row.created_at,
  };
}

async function insertAuditWithRetry(
  d1: D1Database,
  input: {
    tenantId: string;
    action: string;
    actorId: string;
    principalKind?: string;
    entityType: string;
    entityId: string;
    payload?: unknown;
    createdAt: string;
  },
): Promise<AuditLogRecord> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const latest = await d1
      .prepare(
        'SELECT seq, entry_hash FROM _gtm_edge_audit WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1',
      )
      .bind(input.tenantId)
      .first<{ seq: number; entry_hash: string }>();

    const seq = (latest?.seq ?? 0) + 1;
    const prevHash = latest?.entry_hash ?? GENESIS_AUDIT_HASH;
    const id = newPrefixedId('aud');
    const storedPayload: StoredAuditPayload = {
      principal_kind: input.principalKind ?? 'user',
      metadata: input.payload ?? {},
    };
    const payloadJson = JSON.stringify(storedPayload);
    const entryHash = await computeAuditEntryHash({
      tenantId: input.tenantId,
      seq,
      action: input.action,
      actorId: input.actorId,
      entityType: input.entityType,
      entityId: input.entityId,
      payloadJson,
      prevHash,
      createdAt: input.createdAt,
    });

    try {
      await d1
        .prepare(
          `INSERT INTO _gtm_edge_audit
            (tenant_id, id, seq, action, actor_id, entity_type, entity_id, payload_json, prev_hash, entry_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.tenantId,
          id,
          seq,
          input.action,
          input.actorId,
          input.entityType,
          input.entityId,
          payloadJson,
          prevHash,
          entryHash,
          input.createdAt,
        )
        .run();

      return {
        id,
        tenant_id: input.tenantId,
        seq,
        action: input.action,
        actor_id: input.actorId,
        principal_kind: storedPayload.principal_kind,
        target_type: input.entityType,
        target_id: input.entityId,
        metadata_json: storedPayload.metadata,
        prev_hash: prevHash,
        entry_hash: entryHash,
        occurred_at: input.createdAt,
      };
    } catch (err) {
      lastErr = err;
      const errCause =
        err instanceof Error && 'cause' in err ? (err as { cause?: unknown }).cause : undefined;
      const msg = [
        err instanceof Error ? err.message : String(err),
        errCause instanceof Error ? errCause.message : errCause ? String(errCause) : '',
      ]
        .join(' ')
        .toLowerCase();
      if (!msg.includes('unique')) throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to append audit entry');
}

export async function appendAudit(
  d1: D1Database,
  input: {
    tenantId: string;
    action: string;
    actorId: string;
    principalKind?: string;
    entityType: string;
    entityId: string;
    payload?: unknown;
    createdAt: string;
  },
): Promise<AuditLogRecord> {
  return insertAuditWithRetry(d1, input);
}

export async function listAudit(
  d1: D1Database,
  tenantId: string,
  limit = 100,
): Promise<AuditLogRecord[]> {
  const clamped = Math.max(1, Math.min(500, Math.floor(limit)));
  const { results } = await d1
    .prepare(
      'SELECT tenant_id, id, seq, action, actor_id, entity_type, entity_id, payload_json, prev_hash, entry_hash, created_at FROM _gtm_edge_audit WHERE tenant_id = ? ORDER BY seq DESC LIMIT ?',
    )
    .bind(tenantId, clamped)
    .all<RawAuditRow>();
  return results.map(rowToAuditRecord);
}

export async function verifyAuditChain(
  d1: D1Database,
  tenantId: string,
): Promise<AuditChainVerification> {
  const { results } = await d1
    .prepare(
      'SELECT tenant_id, id, seq, action, actor_id, entity_type, entity_id, payload_json, prev_hash, entry_hash, created_at FROM _gtm_edge_audit WHERE tenant_id = ? ORDER BY seq ASC',
    )
    .bind(tenantId)
    .all<RawAuditRow>();

  let expectedSeq = 1;
  let expectedPrevHash = GENESIS_AUDIT_HASH;
  let headSeq = 0;
  let headHash = GENESIS_AUDIT_HASH;
  let verified = true;

  for (const row of results) {
    if (row.seq !== expectedSeq || row.prev_hash !== expectedPrevHash) {
      verified = false;
      break;
    }
    const recomputed = await computeAuditEntryHash({
      tenantId: row.tenant_id,
      seq: row.seq,
      action: row.action,
      actorId: row.actor_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      payloadJson: row.payload_json,
      prevHash: row.prev_hash,
      createdAt: row.created_at,
    });
    if (recomputed !== row.entry_hash) {
      verified = false;
      break;
    }
    headSeq = row.seq;
    headHash = row.entry_hash;
    expectedPrevHash = row.entry_hash;
    expectedSeq += 1;
  }

  return {
    tenant_id: tenantId,
    verified,
    entry_count: results.length,
    head_seq: headSeq,
    head_hash: headHash,
  };
}

/** Deletes ONLY sample founder workspace records (`is_sample = 1`), preserving all platform primitives and real user records. */
export async function clearSampleRecords(
  d1: D1Database,
  tenantId: string,
): Promise<{ deleted_records: number }> {
  const res = await d1
    .prepare('DELETE FROM _gtm_edge_records WHERE tenant_id = ? AND is_sample = 1')
    .bind(tenantId)
    .run();
  return { deleted_records: res.meta.changes ?? 0 };
}

/** Wipes all tenant embedded GTM records, audit entries, and metadata, then re-runs the seed initializer. */
export async function resetWorkspace(
  d1: D1Database,
  tenantId: string,
  seedFn: () => Promise<void>,
): Promise<void> {
  await ensureSchema(d1);
  await d1.batch([
    d1.prepare('DELETE FROM _gtm_edge_records WHERE tenant_id = ?').bind(tenantId),
    d1.prepare('DELETE FROM _gtm_edge_audit WHERE tenant_id = ?').bind(tenantId),
    d1.prepare('DELETE FROM _gtm_edge_meta WHERE tenant_id = ?').bind(tenantId),
  ]);
  await seedFn();
  await setMeta(d1, tenantId, '_seeded', SEED_VERSION);
}
