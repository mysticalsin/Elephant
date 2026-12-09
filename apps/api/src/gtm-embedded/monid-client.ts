import { sha256Hex } from '@vision/core';
import {
  checkProviderCircuit,
  GovernanceHttpError,
  isFeatureEnabled,
  recordProviderOutcome,
} from './governance.js';
import { getRecord, listRecords, nowIso, putRecord } from './store.js';

// ============================================================================
// Constants & Configuration
// ============================================================================

export const MONID_API_BASE = 'https://api.monid.ai';
export const MONID_PROVIDER_KEY = 'monid_web_intel';
export const MONID_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const MONID_DEFAULT_TIMEOUT_MS = 20_000;
export const MONID_DEFAULT_POLL_INTERVAL_MS = 1_500;
export const MONID_MAX_MULTI_QUERIES = 4;
export const MONID_MAX_FETCH_URLS = 5;

export const MONID_FREE_TOOLS: readonly string[] = [
  'tinyfish /free/search',
  'tinyfish /free/fetch',
  'sft /free/linkedin/search',
];

const TERMINAL_RUN_STATUSES = new Set([
  'COMPLETED',
  'FAILED',
  'BLOCKED',
  'STOPPED',
  'TIMED_OUT',
]);

const NON_TERMINAL_RUN_STATUSES = new Set(['READY', 'RUNNING', 'PENDING', 'QUEUED']);

// ============================================================================
// Exported Types
// ============================================================================

export type MonidDomainType =
  | 'web'
  | 'news'
  | 'research_paper'
  | 'all'
  | 'blogs'
  | 'social'
  | 'academic'
  | 'government';

function toTinyfishDomainType(raw: MonidDomainType): 'web' | 'news' | 'research_paper' {
  if (raw === 'news') return 'news';
  if (raw === 'research_paper' || raw === 'academic') return 'research_paper';
  return 'web';
}

export interface MonidSearchResultItem {
  position: number;
  title: string;
  url: string;
  canonical_url: string;
  snippet: string;
  site_name: string;
  date: string | null;
  matched_queries: string[];
  markdown_excerpt?: string | null;
}

export interface MonidFetchedPage {
  url: string;
  final_url: string;
  title: string;
  description: string;
  text: string;
  author: string | null;
  published_date: string | null;
  format: string;
  cached: boolean;
}

export interface MonidDiscoveredTool {
  provider: string;
  provider_name: string;
  endpoint: string;
  name: string;
  description: string;
  tags: string[];
  price_usd: number | null;
  price_type: string;
  limits: string | null;
  status: string;
}

export interface MonidLinkedinProfile {
  full_name: string;
  title: string;
  company: string;
  location: string;
  linkedin_url: string | null;
  snippet: string;
}

export interface MonidWalletSnapshot {
  balance_usd: number;
  held_usd: number;
  currency: string;
  reachable: boolean;
}

export interface MonidFreeEndpointInfo {
  provider: string;
  endpoint: string;
  price: string;
  limits: string;
}

export const MONID_FREE_TIER_ENDPOINTS: readonly MonidFreeEndpointInfo[] = [
  {
    provider: 'tinyfish',
    endpoint: '/free/search',
    price: '$0.00/call',
    limits: '30/min, 500/hour per workspace',
  },
  {
    provider: 'tinyfish',
    endpoint: '/free/fetch',
    price: '$0.00/call',
    limits: '150 URLs/min, 1,000 URLs/day',
  },
  {
    provider: 'sft',
    endpoint: '/free/linkedin/search',
    price: '$0.00/call',
    limits: '5/day public profiles',
  },
];

export interface MonidStatusResponse {
  configured: boolean;
  enabled: boolean;
  feature_enabled: boolean;
  mode: 'live' | 'unconfigured' | 'disabled' | 'circuit_open' | 'degraded';
  provider: 'monid';
  base_url: string;
  circuit_state: 'closed' | 'open' | 'half_open';
  circuit_retry_after_seconds: number;
  balance: { value: number; currency: string } | null;
  held: { value: number; currency: string } | null;
  wallet: MonidWalletSnapshot | null;
  cache_entries: number;
  live_calls_today: number;
  free_tier_endpoints: readonly MonidFreeEndpointInfo[];
  free_tools: readonly string[];
  checked_at: string;
}

export interface MonidMultiSearchResult {
  mode: 'live_monid' | 'cache_only' | 'unconfigured' | 'circuit_open' | 'degraded';
  queries_executed: string[];
  results: MonidSearchResultItem[];
  fetched_pages: MonidFetchedPage[];
  cached_hits: number;
  cost_usd: number;
  errors: string[];
  duration_ms: number;
}

export interface MonidFetchMarkdownResult {
  mode: 'live_monid' | 'cache_only' | 'unconfigured' | 'circuit_open' | 'degraded';
  pages: MonidFetchedPage[];
  blocked_urls: string[];
  cached_hits: number;
  cost_usd: number;
  errors: string[];
  duration_ms: number;
}

export interface MonidDiscoverToolsResult {
  mode: 'live_monid' | 'cache_only' | 'unconfigured' | 'circuit_open' | 'degraded';
  query: string;
  free_only: boolean;
  tools: MonidDiscoveredTool[];
  cached_hits: number;
  errors: string[];
  duration_ms: number;
}

export interface MonidCompanySignalsResult {
  mode: 'live_monid' | 'cache_only' | 'unconfigured' | 'circuit_open' | 'degraded';
  company_name: string;
  domain: string | null;
  queries_executed: string[];
  signals: Array<{
    title: string;
    url: string;
    snippet: string;
    site_name: string;
    date: string | null;
    matched_queries: string[];
  }>;
  cached_hits: number;
  cost_usd: number;
  errors: string[];
  duration_ms: number;
}

interface WebIntelCacheEntry<T = unknown> {
  id: string;
  kind: 'search' | 'fetch' | 'discover' | 'linkedin';
  cache_key: string;
  created_at_ms: number;
  expires_at_ms: number;
  created_at: string;
  expires_at: string;
  payload: T;
}

interface CachedSearchPayload {
  query: string;
  domain_type: string;
  results: Array<{
    position: number;
    title: string;
    url: string;
    canonical_url: string;
    snippet: string;
    site_name: string;
    date: string | null;
  }>;
  cost_usd: number;
}

interface MonidRunRawEnvelope {
  id?: unknown;
  runId?: unknown;
  run_id?: unknown;
  status?: unknown;
  output?: unknown;
  error?: unknown;
  message?: unknown;
  providerResponse?: { httpStatus?: unknown } | unknown;
  billing?: { reportedCost?: { value?: unknown; currency?: unknown } } | unknown;
}

// ============================================================================
// Secret Scrubbing & SSRF Protection
// ============================================================================

/** Ensures no Monid credential or Bearer secret can ever leak into errors, traces, or logs. */
function scrubMonidSecrets(text: string): string {
  return text
    .replace(/\bmonid_(?:live|test|sk)_[A-Za-z0-9._-]{6,}\b/gi, '[REDACTED_MONID_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi, 'Bearer [REDACTED]')
    .slice(0, 400);
}

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return false;
    nums.push(n);
  }
  const a = nums[0] ?? 0;
  const b = nums[1] ?? 0;
  const c = nums[2] ?? 0;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Strict SSRF guard for outbound web URLs passed to Monid fetch or returned by search.
 * Allows ONLY public `https:` or `http:` DNS hosts on default ports (80/443).
 * Blocks loopback, RFC1918, cloud metadata, link-local, IPv6 literals, private TLDs,
 * userinfo (`user:pass@`), non-standard ports, and non-HTTP(S) schemes.
 */
export function isSafePublicWebUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/[\r\n\t\0]/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return false;

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!hostname || hostname.length > 253) return false;

  // Reject IPv6 literals (bracketed or colon-separated) including [::1], [fe80:*], [fc*], [fd*]
  if (hostname.includes(':') || hostname.startsWith('[') || hostname.endsWith(']')) {
    return false;
  }

  // Reject bare IPv4 literals (private or public) and obfuscated integer/hex/octal IPs
  if (isPrivateOrReservedIpv4(hostname)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return false;
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(hostname)) return false;

  // Reject loopback, local, internal, and cloud metadata hostnames
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home') ||
    hostname.endsWith('.corp') ||
    hostname.endsWith('.intranet') ||
    hostname.endsWith('.arpa') ||
    hostname.endsWith('.localdomain') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'instance-data'
  ) {
    return false;
  }

  // Must be a valid multi-label DNS domain with an alphabetic TLD
  const labels = hostname.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1] ?? '';
  if (!/^[a-z]{2,24}$/.test(tld)) return false;

  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) return false;
  }

  return true;
}

/** Normalizes a public URL for deterministic deduplication across multi-query searches. */
export function canonicalizeWebUrl(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const dropKeys: string[] = [];
    for (const key of parsed.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith('utm_') ||
        lower === 'fbclid' ||
        lower === 'gclid' ||
        lower === 'ref' ||
        lower === 'mc_cid' ||
        lower === 'mc_eid'
      ) {
        dropKeys.push(key);
      }
    }
    for (const key of dropKeys) {
      parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    parsed.pathname = pathname;
    return parsed.toString();
  } catch {
    return raw.trim().toLowerCase();
  }
}

// ============================================================================
// Internal Helpers: Timeout, Cache, Feature Gate & Monid REST Transport
// ============================================================================

async function enforceWebIntelEnabled(d1: D1Database, tenantId: string): Promise<void> {
  const enabled = await isFeatureEnabled(d1, tenantId, 'web_intel');
  if (!enabled) {
    throw new GovernanceHttpError(
      503,
      'feature_disabled',
      'Live Web Intelligence is currently disabled by an administrator.',
      { feature: 'web_intel' },
    );
  }
}

async function computeCacheRecordId(prefix: string, rawKey: string): Promise<string> {
  const digest = await sha256Hex(rawKey);
  return `wic_${prefix}_${digest.slice(0, 28)}`;
}

async function readCacheEntry<T>(
  d1: D1Database,
  tenantId: string,
  cacheRecordId: string,
  nowMs: number,
  bypassCache: boolean,
): Promise<T | null> {
  if (bypassCache) return null;
  const entry = await getRecord<WebIntelCacheEntry<T>>(
    d1,
    tenantId,
    'web_intel_cache',
    cacheRecordId,
  );
  if (!entry || typeof entry.expires_at_ms !== 'number') return null;
  if (entry.expires_at_ms <= nowMs) return null;
  return entry.payload;
}

async function writeCacheEntry<T>(
  d1: D1Database,
  tenantId: string,
  kind: WebIntelCacheEntry['kind'],
  cacheRecordId: string,
  cacheKey: string,
  payload: T,
  nowMs: number,
): Promise<void> {
  const createdAt = nowIso(nowMs);
  const expiresAtMs = nowMs + MONID_CACHE_TTL_MS;
  const record: WebIntelCacheEntry<T> = {
    id: cacheRecordId,
    kind,
    cache_key: cacheKey,
    created_at_ms: nowMs,
    expires_at_ms: expiresAtMs,
    created_at: createdAt,
    expires_at: nowIso(expiresAtMs),
    payload,
  };
  await putRecord(d1, tenantId, 'web_intel_cache', cacheRecordId, record, {
    isSample: false,
    createdAt,
    updatedAt: createdAt,
  });
}

function buildAbortSignal(timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const clamped = Math.max(500, Math.min(60_000, Math.floor(timeoutMs)));
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return {
      signal: AbortSignal.timeout(clamped),
      cleanup: () => undefined,
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Monid request timed out')), clamped);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function extractReportedCostUsd(envelope: MonidRunRawEnvelope): number {
  const billing = envelope.billing;
  if (!billing || typeof billing !== 'object') return 0;
  const reported = (billing as { reportedCost?: unknown }).reportedCost;
  if (!reported || typeof reported !== 'object') return 0;
  const val = (reported as { value?: unknown }).value;
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return Number(val.toFixed(6));
  }
  return 0;
}

function extractRunId(envelope: MonidRunRawEnvelope): string | null {
  for (const candidate of [envelope.runId, envelope.run_id, envelope.id]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function normalizeRunStatus(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

async function executeMonidJsonRequest(opts: {
  path: string;
  method: 'GET' | 'POST';
  monidApiKey: string;
  body?: unknown;
  timeoutMs: number;
  fetcher: typeof fetch;
}): Promise<{ ok: boolean; status: number; data: unknown; error: string | null }> {
  const url = `${MONID_API_BASE}${opts.path}`;
  const { signal, cleanup } = buildAbortSignal(opts.timeoutMs);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${opts.monidApiKey}`,
    };
    const init: RequestInit = {
      method: opts.method,
      headers,
      signal,
    };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    const res = await opts.fetcher(url, init);
    const text = await res.text();
    let parsed: unknown = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw_text: scrubMonidSecrets(text.slice(0, 300)) };
      }
    }
    if (!res.ok && res.status !== 202) {
      const msgFromBody =
        parsed && typeof parsed === 'object'
          ? String(
              (parsed as { error?: unknown; message?: unknown }).error ??
                (parsed as { message?: unknown }).message ??
                '',
            )
          : '';
      const errMsg = scrubMonidSecrets(
        msgFromBody
          ? `Monid HTTP ${res.status}: ${msgFromBody}`
          : `Monid upstream returned HTTP ${res.status}`,
      );
      return { ok: false, status: res.status, data: parsed, error: errMsg };
    }
    return { ok: true, status: res.status, data: parsed, error: null };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 0,
      data: null,
      error: scrubMonidSecrets(`Monid request failed: ${rawMsg}`),
    };
  } finally {
    cleanup();
  }
}

async function executeMonidRun(opts: {
  provider: string;
  endpoint: string;
  input?: {
    body?: Record<string, unknown>;
    queryParams?: Record<string, unknown>;
    pathParams?: Record<string, unknown>;
  };
  monidApiKey: string;
  fetcher: typeof fetch;
  timeoutMs?: number | undefined;
  pollIntervalMs?: number | undefined;
}): Promise<{
  ok: boolean;
  status: string;
  output: unknown;
  costUsd: number;
  error: string | null;
}> {
  const budgetMs = Math.max(2_000, opts.timeoutMs ?? MONID_DEFAULT_TIMEOUT_MS);
  const pollIntervalMs = Math.max(0, opts.pollIntervalMs ?? MONID_DEFAULT_POLL_INTERVAL_MS);
  const deadlineMs = Date.now() + budgetMs;

  const initial = await executeMonidJsonRequest({
    path: '/v1/run',
    method: 'POST',
    monidApiKey: opts.monidApiKey,
    body: {
      provider: opts.provider,
      endpoint: opts.endpoint,
      ...(opts.input ? { input: opts.input } : {}),
    },
    timeoutMs: budgetMs,
    fetcher: opts.fetcher,
  });

  if (!initial.ok) {
    return {
      ok: false,
      status: 'FAILED',
      output: null,
      costUsd: 0,
      error: initial.error ?? 'Monid run request failed.',
    };
  }

  let envelope = (
    initial.data && typeof initial.data === 'object' ? initial.data : {}
  ) as MonidRunRawEnvelope;
  let runStatus = normalizeRunStatus(envelope.status);
  let costUsd = extractReportedCostUsd(envelope);

  const needsPolling =
    initial.status === 202 ||
    NON_TERMINAL_RUN_STATUSES.has(runStatus) ||
    (!TERMINAL_RUN_STATUSES.has(runStatus) && envelope.output === undefined && extractRunId(envelope) !== null);

  if (needsPolling) {
    const runId = extractRunId(envelope);
    if (!runId) {
      return {
        ok: false,
        status: runStatus || 'FAILED',
        output: null,
        costUsd,
        error: 'Monid returned async status without a pollable runId.',
      };
    }

    const maxPolls = 16;
    for (let attempt = 0; attempt < maxPolls; attempt += 1) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 150) {
        return {
          ok: false,
          status: 'TIMED_OUT',
          output: null,
          costUsd,
          error: `Monid run ${runId} timed out after ${budgetMs}ms.`,
        };
      }

      if (pollIntervalMs > 0) {
        await sleepMs(Math.min(pollIntervalMs, Math.max(0, remainingMs - 100)));
      }

      const pollBudget = Math.max(500, deadlineMs - Date.now());
      const polled = await executeMonidJsonRequest({
        path: `/v1/runs/${encodeURIComponent(runId)}`,
        method: 'GET',
        monidApiKey: opts.monidApiKey,
        timeoutMs: pollBudget,
        fetcher: opts.fetcher,
      });

      if (!polled.ok) {
        return {
          ok: false,
          status: 'FAILED',
          output: null,
          costUsd,
          error: polled.error ?? `Failed polling Monid run ${runId}.`,
        };
      }

      envelope = (
        polled.data && typeof polled.data === 'object' ? polled.data : {}
      ) as MonidRunRawEnvelope;
      runStatus = normalizeRunStatus(envelope.status);
      const nextCost = extractReportedCostUsd(envelope);
      if (nextCost > 0) costUsd = nextCost;

      if (TERMINAL_RUN_STATUSES.has(runStatus)) {
        break;
      }
    }
  }

  if (
    runStatus === 'FAILED' ||
    runStatus === 'BLOCKED' ||
    runStatus === 'STOPPED' ||
    runStatus === 'TIMED_OUT'
  ) {
    const detail = scrubMonidSecrets(
      String(envelope.error ?? envelope.message ?? `Monid run ended with status ${runStatus}.`),
    );
    return {
      ok: false,
      status: runStatus,
      output: envelope.output ?? null,
      costUsd,
      error: detail,
    };
  }

  if (!TERMINAL_RUN_STATUSES.has(runStatus) && envelope.output === undefined) {
    return {
      ok: false,
      status: 'TIMED_OUT',
      output: null,
      costUsd,
      error: 'Monid run did not reach a terminal status within the poll budget.',
    };
  }

  return {
    ok: true,
    status: runStatus || 'COMPLETED',
    output: envelope.output ?? null,
    costUsd,
    error: null,
  };
}

// ============================================================================
// High-Level Exported Functions
// ============================================================================

/**
 * Returns live server-side Monid health, governance flag state, circuit-breaker state,
 * cache count, and wallet balance without ever exposing the API key or key substrings.
 */
export async function getMonidStatus(opts: {
  d1: D1Database;
  tenantId: string;
  monidApiKey?: string | null | undefined;
  nowMs: number;
  fetcher?: typeof fetch | undefined;
}): Promise<MonidStatusResponse> {
  const { d1, tenantId, nowMs } = opts;
  const apiKey = (opts.monidApiKey ?? '').trim();
  const configured = apiKey.length > 0;
  const fetcher: typeof fetch = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));

  const [featureEnabled, circuit, cacheRows] = await Promise.all([
    isFeatureEnabled(d1, tenantId, 'web_intel'),
    checkProviderCircuit(d1, tenantId, MONID_PROVIDER_KEY, nowMs),
    listRecords<WebIntelCacheEntry>(d1, tenantId, 'web_intel_cache'),
  ]);

  const activeCacheEntries = cacheRows.filter(
    (entry) => typeof entry.expires_at_ms === 'number' && entry.expires_at_ms > nowMs,
  ).length;

  let wallet: MonidWalletSnapshot | null = null;
  let mode: MonidStatusResponse['mode'];

  if (!featureEnabled) {
    mode = 'disabled';
  } else if (!configured) {
    mode = 'unconfigured';
  } else if (circuit.open) {
    mode = 'circuit_open';
  } else {
    const res = await executeMonidJsonRequest({
      path: '/v1/wallet/balance',
      method: 'GET',
      monidApiKey: apiKey,
      timeoutMs: 6_000,
      fetcher,
    });

    if (res.ok && res.data && typeof res.data === 'object') {
      const dataObj = res.data as {
        balance?: { value?: unknown; currency?: unknown } | number;
        held?: { value?: unknown; currency?: unknown } | number;
      };
      const balanceVal =
        typeof dataObj.balance === 'number'
          ? dataObj.balance
          : typeof dataObj.balance?.value === 'number'
            ? dataObj.balance.value
            : 0;
      const heldVal =
        typeof dataObj.held === 'number'
          ? dataObj.held
          : typeof dataObj.held?.value === 'number'
            ? dataObj.held.value
            : 0;
      const currency =
        typeof dataObj.balance === 'object' && typeof dataObj.balance?.currency === 'string'
          ? dataObj.balance.currency
          : 'USD';

      wallet = {
        balance_usd: Number(balanceVal.toFixed(4)),
        held_usd: Number(heldVal.toFixed(4)),
        currency,
        reachable: true,
      };
      mode = 'live';
    } else {
      wallet = {
        balance_usd: 0,
        held_usd: 0,
        currency: 'USD',
        reachable: false,
      };
      mode = 'degraded';
    }
  }

  const todayPrefix = nowIso(nowMs).slice(0, 10);
  const liveCallsToday = cacheRows.filter(
    (entry) => typeof entry.created_at === 'string' && entry.created_at.startsWith(todayPrefix),
  ).length;

  return {
    configured,
    enabled: featureEnabled,
    feature_enabled: featureEnabled,
    mode,
    provider: 'monid',
    base_url: MONID_API_BASE,
    circuit_state: circuit.state,
    circuit_retry_after_seconds: circuit.retryAfterSeconds,
    balance: wallet ? { value: wallet.balance_usd, currency: wallet.currency } : null,
    held: wallet ? { value: wallet.held_usd, currency: wallet.currency } : null,
    wallet,
    cache_entries: activeCacheEntries,
    live_calls_today: liveCallsToday,
    free_tier_endpoints: MONID_FREE_TIER_ENDPOINTS,
    free_tools: MONID_FREE_TOOLS,
    checked_at: nowIso(nowMs),
  };
}

/**
 * Fetches clean Markdown pages via `tinyfish /free/fetch` with strict SSRF filtering
 * and 6-hour SQLite TTL caching per canonical URL.
 */
export async function monidFetchMarkdown(opts: {
  d1: D1Database;
  tenantId: string;
  monidApiKey?: string | null | undefined;
  urls: readonly string[];
  bypassCache?: boolean | undefined;
  nowMs: number;
  fetcher?: typeof fetch | undefined;
  pollIntervalMs?: number | undefined;
  timeoutMs?: number | undefined;
}): Promise<MonidFetchMarkdownResult> {
  const startedAt = Date.now();
  const { d1, tenantId, nowMs } = opts;
  const bypassCache = Boolean(opts.bypassCache);
  const fetcher: typeof fetch = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const apiKey = (opts.monidApiKey ?? '').trim();

  await enforceWebIntelEnabled(d1, tenantId);

  const blockedUrls: string[] = [];
  const safeUrls: string[] = [];
  const seenCanonical = new Set<string>();

  for (const raw of opts.urls) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) continue;
    if (!isSafePublicWebUrl(trimmed)) {
      blockedUrls.push(trimmed);
      continue;
    }
    const canonical = canonicalizeWebUrl(trimmed);
    if (seenCanonical.has(canonical)) continue;
    seenCanonical.add(canonical);
    safeUrls.push(trimmed);
    if (safeUrls.length >= MONID_MAX_FETCH_URLS) break;
  }

  const pages: MonidFetchedPage[] = [];
  const uncachedUrls: string[] = [];
  const errors: string[] = [];
  let cachedHits = 0;

  for (const url of safeUrls) {
    const canonical = canonicalizeWebUrl(url);
    const cacheId = await computeCacheRecordId('fetch', `tinyfish:fetch:${canonical}`);
    const cached = await readCacheEntry<MonidFetchedPage>(
      d1,
      tenantId,
      cacheId,
      nowMs,
      bypassCache,
    );
    if (cached) {
      pages.push({ ...cached, cached: true });
      cachedHits += 1;
    } else {
      uncachedUrls.push(url);
    }
  }

  if (uncachedUrls.length === 0) {
    return {
      mode: cachedHits > 0 ? 'cache_only' : 'live_monid',
      pages,
      blocked_urls: blockedUrls,
      cached_hits: cachedHits,
      cost_usd: 0,
      errors,
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  if (!apiKey) {
    errors.push('MONID_API_KEY is not configured on the server.');
    return {
      mode: cachedHits > 0 ? 'cache_only' : 'unconfigured',
      pages,
      blocked_urls: blockedUrls,
      cached_hits: cachedHits,
      cost_usd: 0,
      errors,
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  const circuit = await checkProviderCircuit(d1, tenantId, MONID_PROVIDER_KEY, nowMs);
  if (circuit.open) {
    errors.push(
      `Monid web intelligence circuit breaker is open. Retry in ${circuit.retryAfterSeconds}s.`,
    );
    return {
      mode: 'circuit_open',
      pages,
      blocked_urls: blockedUrls,
      cached_hits: cachedHits,
      cost_usd: 0,
      errors,
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  const run = await executeMonidRun({
    provider: 'tinyfish',
    endpoint: '/free/fetch',
    input: {
      body: {
        urls: uncachedUrls,
        format: 'markdown',
        per_url_timeout_ms: 12_000,
      },
    },
    monidApiKey: apiKey,
    fetcher,
    timeoutMs: opts.timeoutMs,
    pollIntervalMs: opts.pollIntervalMs,
  });

  const costUsd = run.costUsd;

  if (!run.ok) {
    const detail = run.error ?? 'Monid fetch run failed.';
    errors.push(detail);
    await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, false, detail, nowMs);
    return {
      mode: 'degraded',
      pages,
      blocked_urls: blockedUrls,
      cached_hits: cachedHits,
      cost_usd: costUsd,
      errors,
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, true, 'tinyfish/free/fetch', nowMs);

  const outputObj = (run.output && typeof run.output === 'object' ? run.output : {}) as {
    results?: unknown;
    errors?: unknown;
  };
  const rawResults = Array.isArray(outputObj.results) ? outputObj.results : [];

  for (const item of rawResults) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rawUrl = typeof row.url === 'string' ? row.url.trim() : '';
    const rawFinal = typeof row.final_url === 'string' ? row.final_url.trim() : rawUrl;
    const effectiveUrl = isSafePublicWebUrl(rawUrl)
      ? rawUrl
      : isSafePublicWebUrl(rawFinal)
        ? rawFinal
        : '';
    if (!effectiveUrl) continue;

    const page: MonidFetchedPage = {
      url: effectiveUrl,
      final_url: isSafePublicWebUrl(rawFinal) ? rawFinal : effectiveUrl,
      title: typeof row.title === 'string' ? row.title.trim().slice(0, 300) : '',
      description: typeof row.description === 'string' ? row.description.trim().slice(0, 600) : '',
      text: typeof row.text === 'string' ? row.text.slice(0, 24_000) : '',
      author: typeof row.author === 'string' && row.author.trim() ? row.author.trim().slice(0, 160) : null,
      published_date:
        typeof row.published_date === 'string' && row.published_date.trim()
          ? row.published_date.trim().slice(0, 64)
          : null,
      format: typeof row.format === 'string' && row.format.trim() ? row.format.trim() : 'markdown',
      cached: false,
    };
    pages.push(page);

    const canonical = canonicalizeWebUrl(effectiveUrl);
    const cacheId = await computeCacheRecordId('fetch', `tinyfish:fetch:${canonical}`);
    await writeCacheEntry(d1, tenantId, 'fetch', cacheId, `tinyfish:fetch:${canonical}`, page, nowMs);
  }

  if (Array.isArray(outputObj.errors)) {
    for (const fetchErr of outputObj.errors) {
      if (typeof fetchErr === 'string' && fetchErr.trim()) {
        errors.push(scrubMonidSecrets(fetchErr.trim()));
      } else if (fetchErr && typeof fetchErr === 'object') {
        const errObj = fetchErr as { url?: unknown; error?: unknown; message?: unknown };
        const msg = String(errObj.error ?? errObj.message ?? 'Fetch error');
        const target = typeof errObj.url === 'string' ? `${errObj.url}: ` : '';
        errors.push(scrubMonidSecrets(`${target}${msg}`));
      }
    }
  }

  return {
    mode: 'live_monid',
    pages,
    blocked_urls: blockedUrls,
    cached_hits: cachedHits,
    cost_usd: Number(costUsd.toFixed(6)),
    errors,
    duration_ms: Math.max(1, Date.now() - startedAt),
  };
}

/**
 * Executes up to 4 distinct search phrasings IN PARALLEL via `tinyfish /free/search`,
 * deduplicates by canonical URL while preserving `matched_queries[]`, optionally batch-fetches
 * up to 5 clean Markdown pages, and caches results for 6 hours in `web_intel_cache`.
 */
export async function monidMultiSearch(opts: {
  d1: D1Database;
  tenantId: string;
  monidApiKey?: string | null | undefined;
  queries: readonly string[];
  domainType?: MonidDomainType | undefined;
  fetchTopUrls?: number | undefined;
  bypassCache?: boolean | undefined;
  nowMs: number;
  fetcher?: typeof fetch | undefined;
  pollIntervalMs?: number | undefined;
  timeoutMs?: number | undefined;
}): Promise<MonidMultiSearchResult> {
  const startedAt = Date.now();
  const { d1, tenantId, nowMs } = opts;
  const domainType = toTinyfishDomainType(opts.domainType ?? 'web');
  const bypassCache = Boolean(opts.bypassCache);
  const fetcher: typeof fetch = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const apiKey = (opts.monidApiKey ?? '').trim();
  const fetchTopUrls = Math.max(
    0,
    Math.min(MONID_MAX_FETCH_URLS, Math.floor(opts.fetchTopUrls ?? 0)),
  );

  await enforceWebIntelEnabled(d1, tenantId);

  // Deduplicate and cap up to 4 distinct search phrasings
  const queries: string[] = [];
  const seenQueryKeys = new Set<string>();
  for (const raw of opts.queries) {
    const clean = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
    if (!clean) continue;
    const norm = clean.toLowerCase();
    if (seenQueryKeys.has(norm)) continue;
    seenQueryKeys.add(norm);
    queries.push(clean.slice(0, 320));
    if (queries.length >= MONID_MAX_MULTI_QUERIES) break;
  }

  if (queries.length === 0) {
    return {
      mode: 'live_monid',
      queries_executed: [],
      results: [],
      fetched_pages: [],
      cached_hits: 0,
      cost_usd: 0,
      errors: ['No valid search queries provided.'],
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  const perQueryResults = new Map<string, CachedSearchPayload>();
  const uncachedQueries: string[] = [];
  const errors: string[] = [];
  let cachedHits = 0;
  let totalCostUsd = 0;

  for (const query of queries) {
    const normKey = `tinyfish:search:${domainType}:${query.toLowerCase()}`;
    const cacheId = await computeCacheRecordId('search', normKey);
    const cached = await readCacheEntry<CachedSearchPayload>(
      d1,
      tenantId,
      cacheId,
      nowMs,
      bypassCache,
    );
    if (cached) {
      perQueryResults.set(query, cached);
      cachedHits += 1;
    } else {
      uncachedQueries.push(query);
    }
  }

  let mode: MonidMultiSearchResult['mode'] = cachedHits > 0 ? 'cache_only' : 'live_monid';

  if (uncachedQueries.length > 0) {
    if (!apiKey) {
      errors.push('MONID_API_KEY is not configured on the server.');
      mode = cachedHits > 0 ? 'cache_only' : 'unconfigured';
    } else {
      const circuit = await checkProviderCircuit(d1, tenantId, MONID_PROVIDER_KEY, nowMs);
      if (circuit.open) {
        errors.push(
          `Monid web intelligence circuit breaker is open. Retry in ${circuit.retryAfterSeconds}s.`,
        );
        mode = 'circuit_open';
      } else {
        // Execute all uncached search phrasings concurrently
        const settled = await Promise.allSettled(
          uncachedQueries.map(async (query) => {
            const run = await executeMonidRun({
              provider: 'tinyfish',
              endpoint: '/free/search',
              input: {
                queryParams: {
                  query,
                  domain_type: domainType,
                },
              },
              monidApiKey: apiKey,
              fetcher,
              timeoutMs: opts.timeoutMs,
              pollIntervalMs: opts.pollIntervalMs,
            });
            return { query, run };
          }),
        );

        let successCount = 0;
        const failureMessages: string[] = [];

        for (const outcome of settled) {
          if (outcome.status === 'rejected') {
            const msg = scrubMonidSecrets(
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
            );
            failureMessages.push(msg);
            errors.push(msg);
            continue;
          }

          const { query, run } = outcome.value;
          totalCostUsd += run.costUsd;

          if (!run.ok) {
            const msg = run.error ?? `Search failed for "${query}".`;
            failureMessages.push(msg);
            errors.push(msg);
            continue;
          }

          successCount += 1;
          const outObj = (run.output && typeof run.output === 'object' ? run.output : {}) as {
            results?: unknown;
          };
          const rawRows = Array.isArray(outObj.results) ? outObj.results : [];
          const normalizedRows: CachedSearchPayload['results'] = [];

          for (let i = 0; i < rawRows.length; i += 1) {
            const rawRow = rawRows[i];
            if (!rawRow || typeof rawRow !== 'object') continue;
            const row = rawRow as Record<string, unknown>;
            const url = typeof row.url === 'string' ? row.url.trim() : '';
            if (!isSafePublicWebUrl(url)) continue;

            const canonicalUrl = canonicalizeWebUrl(url);
            let siteName = typeof row.site_name === 'string' ? row.site_name.trim() : '';
            if (!siteName) {
              try {
                siteName = new URL(url).hostname.replace(/^www\./, '');
              } catch {
                siteName = '';
              }
            }

            normalizedRows.push({
              position:
                typeof row.position === 'number' && Number.isFinite(row.position)
                  ? row.position
                  : i + 1,
              title: typeof row.title === 'string' ? row.title.trim().slice(0, 300) : '',
              url,
              canonical_url: canonicalUrl,
              snippet: typeof row.snippet === 'string' ? row.snippet.trim().slice(0, 800) : '',
              site_name: siteName.slice(0, 120),
              date:
                typeof row.date === 'string' && row.date.trim() ? row.date.trim().slice(0, 64) : null,
            });
          }

          const payload: CachedSearchPayload = {
            query,
            domain_type: domainType,
            results: normalizedRows,
            cost_usd: run.costUsd,
          };
          perQueryResults.set(query, payload);

          const normKey = `tinyfish:search:${domainType}:${query.toLowerCase()}`;
          const cacheId = await computeCacheRecordId('search', normKey);
          await writeCacheEntry(d1, tenantId, 'search', cacheId, normKey, payload, nowMs);
        }

        // Record circuit-breaker outcomes sequentially so concurrent runs never race on SQLite state
        if (successCount > 0) {
          await recordProviderOutcome(
            d1,
            tenantId,
            MONID_PROVIDER_KEY,
            true,
            `tinyfish/free/search (${successCount}/${uncachedQueries.length})`,
            nowMs,
          );
          mode = 'live_monid';
        } else if (failureMessages.length > 0) {
          for (const errMsg of failureMessages) {
            await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, false, errMsg, nowMs);
          }
          mode = cachedHits > 0 ? 'degraded' : 'degraded';
        }
      }
    }
  }

  // Merge and deduplicate across all query phrasings by canonical URL
  const dedupedByCanonical = new Map<string, MonidSearchResultItem>();

  for (const query of queries) {
    const payload = perQueryResults.get(query);
    if (!payload) continue;
    for (const row of payload.results) {
      const existing = dedupedByCanonical.get(row.canonical_url);
      if (existing) {
        if (!existing.matched_queries.includes(query)) {
          existing.matched_queries.push(query);
        }
        if (row.position < existing.position) {
          existing.position = row.position;
        }
        if (row.snippet.length > existing.snippet.length) {
          existing.snippet = row.snippet;
        }
        if (!existing.date && row.date) {
          existing.date = row.date;
        }
      } else {
        dedupedByCanonical.set(row.canonical_url, {
          position: row.position,
          title: row.title,
          url: row.url,
          canonical_url: row.canonical_url,
          snippet: row.snippet,
          site_name: row.site_name,
          date: row.date,
          matched_queries: [query],
        });
      }
    }
  }

  // Rank results: more matched phrasings first, then better search position, then deterministic URL order
  const mergedResults = [...dedupedByCanonical.values()].sort((a, b) => {
    if (b.matched_queries.length !== a.matched_queries.length) {
      return b.matched_queries.length - a.matched_queries.length;
    }
    if (a.position !== b.position) {
      return a.position - b.position;
    }
    return a.canonical_url.localeCompare(b.canonical_url);
  });

  // Optional batch Markdown page fetch on top safe URLs
  let fetchedPages: MonidFetchedPage[] = [];
  if (fetchTopUrls > 0 && mergedResults.length > 0 && mode !== 'circuit_open' && mode !== 'unconfigured') {
    const candidateUrls = mergedResults
      .map((r) => r.url)
      .filter((u) => isSafePublicWebUrl(u))
      .slice(0, fetchTopUrls);
    if (candidateUrls.length > 0) {
      const fetched = await monidFetchMarkdown({
        d1,
        tenantId,
        monidApiKey: apiKey,
        urls: candidateUrls,
        bypassCache,
        nowMs,
        fetcher,
        pollIntervalMs: opts.pollIntervalMs,
        timeoutMs: opts.timeoutMs,
      });
      fetchedPages = fetched.pages;
      cachedHits += fetched.cached_hits;
      totalCostUsd += fetched.cost_usd;
      errors.push(...fetched.errors);
    }
  }

  return {
    mode,
    queries_executed: queries,
    results: mergedResults,
    fetched_pages: fetchedPages,
    cached_hits: cachedHits,
    cost_usd: Number(totalCostUsd.toFixed(6)),
    errors,
    duration_ms: Math.max(1, Date.now() - startedAt),
  };
}

/**
 * Discovers available Monid data-provider tools via `POST /v1/discover` (supports `freeOnly` tag filter).
 */
export async function monidDiscoverTools(opts: {
  d1: D1Database;
  tenantId: string;
  monidApiKey?: string | null | undefined;
  query: string;
  freeOnly?: boolean | undefined;
  limit?: number | undefined;
  bypassCache?: boolean | undefined;
  nowMs: number;
  fetcher?: typeof fetch | undefined;
}): Promise<MonidDiscoverToolsResult> {
  const startedAt = Date.now();
  const { d1, tenantId, nowMs } = opts;
  const query = opts.query.trim().slice(0, 240);
  const freeOnly = opts.freeOnly ?? true;
  const limit = Math.max(1, Math.min(25, Math.floor(opts.limit ?? 10)));
  const bypassCache = Boolean(opts.bypassCache);
  const apiKey = (opts.monidApiKey ?? '').trim();
  const fetcher: typeof fetch = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));

  await enforceWebIntelEnabled(d1, tenantId);

  const normKey = `monid:discover:${freeOnly ? 'free' : 'all'}:${limit}:${query.toLowerCase()}`;
  const cacheId = await computeCacheRecordId('discover', normKey);
  const cached = await readCacheEntry<MonidDiscoveredTool[]>(
    d1,
    tenantId,
    cacheId,
    nowMs,
    bypassCache,
  );
  if (cached) {
    return {
      mode: 'cache_only',
      query,
      free_only: freeOnly,
      tools: cached,
      cached_hits: 1,
      errors: [],
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  if (!apiKey) {
    return {
      mode: 'unconfigured',
      query,
      free_only: freeOnly,
      tools: [],
      cached_hits: 0,
      errors: ['MONID_API_KEY is not configured on the server.'],
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  const circuit = await checkProviderCircuit(d1, tenantId, MONID_PROVIDER_KEY, nowMs);
  if (circuit.open) {
    return {
      mode: 'circuit_open',
      query,
      free_only: freeOnly,
      tools: [],
      cached_hits: 0,
      errors: [
        `Monid web intelligence circuit breaker is open. Retry in ${circuit.retryAfterSeconds}s.`,
      ],
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  const res = await executeMonidJsonRequest({
    path: '/v1/discover',
    method: 'POST',
    monidApiKey: apiKey,
    body: {
      query,
      limit,
      ...(freeOnly ? { tags: ['free'] } : {}),
    },
    timeoutMs: 12_000,
    fetcher,
  });

  if (!res.ok) {
    const detail = res.error ?? 'Monid tool discovery failed.';
    await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, false, detail, nowMs);
    return {
      mode: 'degraded',
      query,
      free_only: freeOnly,
      tools: [],
      cached_hits: 0,
      errors: [detail],
      duration_ms: Math.max(1, Date.now() - startedAt),
    };
  }

  await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, true, 'monid/v1/discover', nowMs);

  const rawData = res.data;
  const rawList: unknown[] = Array.isArray(rawData)
    ? rawData
    : rawData && typeof rawData === 'object'
      ? ((rawData as { tools?: unknown[]; results?: unknown[]; endpoints?: unknown[]; items?: unknown[] })
          .tools ??
          (rawData as { results?: unknown[] }).results ??
          (rawData as { endpoints?: unknown[] }).endpoints ??
          (rawData as { items?: unknown[] }).items ??
          [])
      : [];

  const tools: MonidDiscoveredTool[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const provider = typeof obj.provider === 'string' ? obj.provider.trim() : '';
    const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
    if (!provider && !endpoint) continue;
    const rawTags = Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === 'string')
      : [];
    const priceObj =
      obj.price && typeof obj.price === 'object' ? (obj.price as Record<string, unknown>) : null;
    const priceAmt =
      priceObj?.amount && typeof priceObj.amount === 'object'
        ? (priceObj.amount as Record<string, unknown>)
        : null;
    const rawPrice =
      typeof obj.price_usd === 'number'
        ? obj.price_usd
        : typeof obj.price === 'number'
          ? obj.price
          : typeof priceAmt?.value === 'number'
            ? priceAmt.value
            : rawTags.includes('free')
              ? 0
              : null;
    const priceType =
      typeof priceObj?.type === 'string'
        ? priceObj.type
        : rawPrice === 0
          ? 'FREE'
          : 'PER_CALL';
    const metricsObj =
      obj.metrics && typeof obj.metrics === 'object'
        ? (obj.metrics as Record<string, unknown>)
        : null;
    const providerName =
      typeof obj.providerName === 'string' && obj.providerName.trim()
        ? obj.providerName.trim()
        : provider || 'monid';
    const limits = typeof obj.limits === 'string' && obj.limits.trim() ? obj.limits.trim() : null;
    const toolStatus =
      typeof metricsObj?.status === 'string' && metricsObj.status.trim()
        ? metricsObj.status.trim()
        : 'healthy';
    tools.push({
      provider: provider || 'monid',
      provider_name: providerName,
      endpoint: endpoint || '/',
      name:
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : `${providerName} ${endpoint}`.trim(),
      description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 300) : '',
      tags: rawTags,
      price_usd: rawPrice,
      price_type: priceType,
      limits,
      status: toolStatus,
    });
  }

  await writeCacheEntry(d1, tenantId, 'discover', cacheId, normKey, tools, nowMs);

  return {
    mode: 'live_monid',
    query,
    free_only: freeOnly,
    tools,
    cached_hits: 0,
    errors: [],
    duration_ms: Math.max(1, Date.now() - startedAt),
  };
}

/**
 * Optional helper for `sft /free/linkedin/search` people search via Monid free tier.
 */
export async function monidLinkedinSearch(opts: {
  d1: D1Database;
  tenantId: string;
  monidApiKey?: string | null | undefined;
  title?: string | undefined;
  company?: string | undefined;
  location?: string | undefined;
  keywords?: string | undefined;
  limit?: number | undefined;
  bypassCache?: boolean | undefined;
  nowMs: number;
  fetcher?: typeof fetch | undefined;
  pollIntervalMs?: number | undefined;
  timeoutMs?: number | undefined;
}): Promise<{
  mode: 'live_monid' | 'cache_only' | 'unconfigured' | 'circuit_open' | 'degraded';
  profiles: MonidLinkedinProfile[];
  cached_hits: number;
  cost_usd: number;
  errors: string[];
}> {
  const { d1, tenantId, nowMs } = opts;
  const apiKey = (opts.monidApiKey ?? '').trim();
  const fetcher: typeof fetch = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const bypassCache = Boolean(opts.bypassCache);
  const limit = Math.max(1, Math.min(20, Math.floor(opts.limit ?? 10)));

  await enforceWebIntelEnabled(d1, tenantId);

  const body: Record<string, unknown> = { limit };
  if (opts.title?.trim()) body.title = opts.title.trim();
  if (opts.company?.trim()) body.company = opts.company.trim();
  if (opts.location?.trim()) body.location = opts.location.trim();
  if (opts.keywords?.trim()) body.keywords = opts.keywords.trim();

  const normKey = `sft:linkedin:${JSON.stringify(body).toLowerCase()}`;
  const cacheId = await computeCacheRecordId('linkedin', normKey);
  const cached = await readCacheEntry<MonidLinkedinProfile[]>(
    d1,
    tenantId,
    cacheId,
    nowMs,
    bypassCache,
  );
  if (cached) {
    return {
      mode: 'cache_only',
      profiles: cached,
      cached_hits: 1,
      cost_usd: 0,
      errors: [],
    };
  }

  if (!apiKey) {
    return {
      mode: 'unconfigured',
      profiles: [],
      cached_hits: 0,
      cost_usd: 0,
      errors: ['MONID_API_KEY is not configured on the server.'],
    };
  }

  const circuit = await checkProviderCircuit(d1, tenantId, MONID_PROVIDER_KEY, nowMs);
  if (circuit.open) {
    return {
      mode: 'circuit_open',
      profiles: [],
      cached_hits: 0,
      cost_usd: 0,
      errors: [
        `Monid web intelligence circuit breaker is open. Retry in ${circuit.retryAfterSeconds}s.`,
      ],
    };
  }

  const run = await executeMonidRun({
    provider: 'sft',
    endpoint: '/free/linkedin/search',
    input: { body },
    monidApiKey: apiKey,
    fetcher,
    timeoutMs: opts.timeoutMs,
    pollIntervalMs: opts.pollIntervalMs,
  });

  if (!run.ok) {
    const detail = run.error ?? 'Monid LinkedIn search failed.';
    await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, false, detail, nowMs);
    return {
      mode: 'degraded',
      profiles: [],
      cached_hits: 0,
      cost_usd: run.costUsd,
      errors: [detail],
    };
  }

  await recordProviderOutcome(d1, tenantId, MONID_PROVIDER_KEY, true, 'sft/free/linkedin/search', nowMs);

  const outObj = (run.output && typeof run.output === 'object' ? run.output : {}) as {
    results?: unknown;
    profiles?: unknown;
    people?: unknown;
  };
  const rawList = Array.isArray(outObj.results)
    ? outObj.results
    : Array.isArray(outObj.profiles)
      ? outObj.profiles
      : Array.isArray(outObj.people)
        ? outObj.people
        : [];

  const profiles: MonidLinkedinProfile[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const fullName = String(row.full_name ?? row.name ?? '').trim();
    if (!fullName) continue;
    const rawUrl = typeof row.linkedin_url === 'string'
      ? row.linkedin_url.trim()
      : typeof row.url === 'string'
        ? row.url.trim()
        : '';
    profiles.push({
      full_name: fullName.slice(0, 120),
      title: String(row.title ?? row.headline ?? '').trim().slice(0, 160),
      company: String(row.company ?? row.organization ?? '').trim().slice(0, 120),
      location: String(row.location ?? '').trim().slice(0, 120),
      linkedin_url: rawUrl && isSafePublicWebUrl(rawUrl) ? rawUrl : null,
      snippet: String(row.snippet ?? row.summary ?? '').trim().slice(0, 400),
    });
  }

  await writeCacheEntry(d1, tenantId, 'linkedin', cacheId, normKey, profiles, nowMs);

  return {
    mode: 'live_monid',
    profiles,
    cached_hits: 0,
    cost_usd: run.costUsd,
    errors: [],
  };
}

/**
 * Fast 2-phrasing live web & news signal search tailored for CRM Company Recon and AI Copilot.
 */
export async function monidCompanyLiveSignals(opts: {
  d1: D1Database;
  tenantId: string;
  monidApiKey?: string | null | undefined;
  companyName: string;
  domain?: string | null | undefined;
  bypassCache?: boolean | undefined;
  nowMs: number;
  fetcher?: typeof fetch | undefined;
  pollIntervalMs?: number | undefined;
  timeoutMs?: number | undefined;
}): Promise<MonidCompanySignalsResult> {
  const companyName = opts.companyName.trim().slice(0, 120);
  const cleanDomain = (opts.domain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');

  const queryA = cleanDomain
    ? `"${companyName}" ("${cleanDomain}" OR funding OR expansion OR hiring) news`
    : `"${companyName}" funding expansion hiring leadership news`;
  const queryB = cleanDomain
    ? `"${companyName}" "${cleanDomain}" product launch partnership enterprise`
    : `"${companyName}" product launch partnership enterprise`;

  const searchRes = await monidMultiSearch({
    d1: opts.d1,
    tenantId: opts.tenantId,
    monidApiKey: opts.monidApiKey,
    queries: [queryA, queryB],
    domainType: 'news',
    fetchTopUrls: 0,
    bypassCache: opts.bypassCache,
    nowMs: opts.nowMs,
    fetcher: opts.fetcher,
    pollIntervalMs: opts.pollIntervalMs,
    timeoutMs: opts.timeoutMs,
  });

  return {
    mode: searchRes.mode,
    company_name: companyName,
    domain: cleanDomain || null,
    queries_executed: searchRes.queries_executed,
    signals: searchRes.results.slice(0, 12).map((item) => ({
      title: item.title,
      url: item.url,
      snippet: item.snippet,
      site_name: item.site_name,
      date: item.date,
      matched_queries: item.matched_queries,
    })),
    cached_hits: searchRes.cached_hits,
    cost_usd: searchRes.cost_usd,
    errors: searchRes.errors,
    duration_ms: searchRes.duration_ms,
  };
}
