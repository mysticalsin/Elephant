/**
 * Elephant Layer 5: Runtime Verification, Invariant Contracts & Observability Tracer.
 *
 * Strictly Cloudflare-Workers-native (zero Node-only imports):
 * - In-isolate telemetry store with bounded ring buffer of the last 30 violations.
 * - Reusable runtime invariant contracts for tenant isolation, quota bounds,
 *   secret-leak detection, and audit hash integrity.
 * - Structured JSON `console.warn('elephant.invariant_violation', ...)` logging
 *   with automatic linear secret/PII scrubbing so raw tokens or emails are never logged.
 * - Lightweight RFC 7230 `Server-Timing` request tracer using `performance.now()`
 *   and `crypto.randomUUID().slice(0, 12)`.
 */

export const MAX_RECENT_VIOLATIONS = 30;
export const QUOTA_MICROCENTS_PER_CENT = 10_000;
const MAX_DETAIL_LENGTH = 280;
const MAX_TRACE_ID_LENGTH = 64;

export type RuntimeInvariantSeverity = 'warning' | 'critical';

export interface RuntimeInvariantViolation {
  id: string;
  name: string;
  severity: RuntimeInvariantSeverity;
  detail: string;
  timestamp: string;
  traceId: string | null;
}

export interface RuntimeInvariantCounter {
  checks: number;
  violations: number;
  lastViolationAt: string | null;
}

export interface RuntimeInvariantSnapshot {
  totalChecks: number;
  totalPassed: number;
  totalViolations: number;
  byInvariant: Record<string, RuntimeInvariantCounter>;
  recentViolations: RuntimeInvariantViolation[];
  startedAt: string;
}

export interface AssertRuntimeInvariantOptions {
  name: string;
  ok: boolean;
  severity?: RuntimeInvariantSeverity | undefined;
  detail: string;
  traceId?: string | undefined;
  throwOnViolation?: boolean | undefined;
}

export class RuntimeInvariantError extends Error {
  readonly code = 'runtime_invariant_violation' as const;
  readonly violation: RuntimeInvariantViolation;

  constructor(violation: RuntimeInvariantViolation) {
    super(`Runtime invariant "${violation.name}" violated: ${violation.detail}`);
    this.name = 'RuntimeInvariantError';
    this.violation = violation;
  }
}

interface InternalTelemetryState {
  totalChecks: number;
  totalPassed: number;
  totalViolations: number;
  byInvariant: Map<string, RuntimeInvariantCounter>;
  recentViolations: RuntimeInvariantViolation[];
  startedAt: string;
}

const state: InternalTelemetryState = {
  totalChecks: 0,
  totalPassed: 0,
  totalViolations: 0,
  byInvariant: new Map<string, RuntimeInvariantCounter>(),
  recentViolations: [],
  startedAt: new Date().toISOString(),
};

const AUDIT_HASH_HEX_RE = /^[0-9a-f]{64}$/;

// Strictly linear secret-leak specs (fast substring guard + bounded char classes, zero backtracking).
const RESPONSE_SECRET_SPECS: ReadonlyArray<{
  label: string;
  needle: string;
  regex: RegExp;
}> = [
  { label: 'sk-proj-', needle: 'sk-proj-', regex: /\bsk-proj-[A-Za-z0-9_-]{8,200}\b/ },
  { label: 'ghp_', needle: 'ghp_', regex: /\bghp_[A-Za-z0-9]{8,120}\b/ },
  { label: 'elbr_', needle: 'elbr_', regex: /\belbr_[A-Za-z0-9_-]{8,160}\b/ },
];

// Strictly linear scrubbers applied to violation detail strings before storage or logging.
const DETAIL_SCRUB_PATTERNS: ReadonlyArray<{ regex: RegExp; replacement: string }> = [
  { regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{8,200}\b/g, replacement: '[REDACTED_SECRET]' },
  {
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{8,120}|github_pat_[A-Za-z0-9_]{16,120})\b/g,
    replacement: '[REDACTED_SECRET]',
  },
  { regex: /\belbr_[A-Za-z0-9_-]{8,160}\b/g, replacement: '[REDACTED_SECRET]' },
  { regex: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, replacement: '[REDACTED_SECRET]' },
  { regex: /\bBearer[ \t]+[A-Za-z0-9._~+/=-]{8,256}/gi, replacement: 'Bearer [REDACTED_SECRET]' },
  {
    regex: /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,128}\.[A-Za-z]{2,24}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
];

function sanitizeDetail(raw: string): string {
  let clean = (raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  for (const spec of DETAIL_SCRUB_PATTERNS) {
    spec.regex.lastIndex = 0;
    clean = clean.replace(spec.regex, spec.replacement);
  }
  if (clean.length > MAX_DETAIL_LENGTH) {
    return `${clean.slice(0, MAX_DETAIL_LENGTH - 3)}...`;
  }
  return clean;
}

function sanitizeTraceId(traceId?: string | undefined): string | null {
  if (typeof traceId !== 'string') return null;
  const trimmed = traceId.trim();
  if (!trimmed) return null;
  const safe = trimmed.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, MAX_TRACE_ID_LENGTH);
  return safe || null;
}

function sanitizeInvariantName(name: string): string {
  const trimmed = (name || '').trim();
  return trimmed ? trimmed.slice(0, 96) : 'unnamed_invariant';
}

function getOrCreateCounter(name: string): RuntimeInvariantCounter {
  let counter = state.byInvariant.get(name);
  if (!counter) {
    counter = { checks: 0, violations: 0, lastViolationAt: null };
    state.byInvariant.set(name, counter);
  }
  return counter;
}

function recordViolationInRing(violation: RuntimeInvariantViolation): void {
  if (state.recentViolations.length >= MAX_RECENT_VIOLATIONS) {
    state.recentViolations.shift();
  }
  state.recentViolations.push(violation);
}

/**
 * Evaluates a runtime invariant check, updates in-isolate telemetry counters,
 * logs a structured JSON `elephant.invariant_violation` warning on failure (never raw PII/tokens),
 * and throws `RuntimeInvariantError` only when `throwOnViolation: true`.
 */
export function assertRuntimeInvariant(opts: AssertRuntimeInvariantOptions): boolean {
  const name = sanitizeInvariantName(opts.name);
  const counter = getOrCreateCounter(name);

  state.totalChecks += 1;
  counter.checks += 1;

  if (opts.ok) {
    state.totalPassed += 1;
    return true;
  }

  const timestamp = new Date().toISOString();
  const severity: RuntimeInvariantSeverity = opts.severity ?? 'critical';
  const traceId = sanitizeTraceId(opts.traceId);
  const detail = sanitizeDetail(opts.detail);
  const id = `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

  const violation: RuntimeInvariantViolation = {
    id,
    name,
    severity,
    detail,
    timestamp,
    traceId,
  };

  state.totalViolations += 1;
  counter.violations += 1;
  counter.lastViolationAt = timestamp;
  recordViolationInRing(violation);

  console.warn('elephant.invariant_violation', JSON.stringify(violation));

  if (opts.throwOnViolation === true) {
    throw new RuntimeInvariantError(violation);
  }

  return false;
}

/**
 * Verifies that a loaded/mutated entity strictly belongs to `expectedTenantId`.
 */
export function verifyTenantScope(
  recordTenantId: string | null | undefined,
  expectedTenantId: string,
  entityLabel: string,
  traceId?: string,
): boolean {
  const expected = typeof expectedTenantId === 'string' ? expectedTenantId.trim() : '';
  const actual = typeof recordTenantId === 'string' ? recordTenantId.trim() : '';
  const ok = expected.length > 0 && actual.length > 0 && actual === expected;

  return assertRuntimeInvariant({
    name: 'tenant_scope_isolation',
    ok,
    severity: 'critical',
    detail: ok
      ? `Tenant scope verified for ${entityLabel}.`
      : `Tenant scope mismatch on ${entityLabel}: expected "${expected || 'empty'}", got "${actual || 'missing'}".`,
    traceId,
  });
}

/**
 * Verifies that per-user AI call and spend counters are finite, non-negative,
 * and strictly bounded by `dailyLimit` and `capCents` (`capCents * 10_000` microcents).
 */
export function verifyQuotaNonNegativeAndBounded(
  callsToday: number,
  dailyLimit: number,
  spendMicrocents: number,
  capCents: number,
  traceId?: string,
): boolean {
  const allFinite =
    Number.isFinite(callsToday) &&
    Number.isFinite(dailyLimit) &&
    Number.isFinite(spendMicrocents) &&
    Number.isFinite(capCents);

  const capMicrocents = capCents * QUOTA_MICROCENTS_PER_CENT;
  const ok =
    allFinite &&
    callsToday >= 0 &&
    dailyLimit >= 0 &&
    spendMicrocents >= 0 &&
    capCents >= 0 &&
    callsToday <= dailyLimit &&
    spendMicrocents <= capMicrocents;

  return assertRuntimeInvariant({
    name: 'quota_non_negative_and_bounded',
    ok,
    severity: 'critical',
    detail: ok
      ? 'Quota counters within bounds.'
      : `Quota invariant violated: calls=${String(callsToday)}/${String(dailyLimit)}, spend_microcents=${String(spendMicrocents)}/${String(capMicrocents)}.`,
    traceId,
  });
}

/**
 * Fast linear check ensuring serialized staff JSON responses do not leak raw
 * `sk-proj-`, `ghp_`, or `elbr_` secret credentials. Never logs matched token values.
 */
export function verifyNoRawSecretInJson(
  serializedJson: string,
  routeLabel: string,
  traceId?: string,
): boolean {
  const payload = typeof serializedJson === 'string' ? serializedJson : '';
  const leakedPrefixes: string[] = [];

  if (payload.length > 0) {
    for (const spec of RESPONSE_SECRET_SPECS) {
      if (!payload.includes(spec.needle)) continue;
      if (spec.regex.test(payload)) {
        leakedPrefixes.push(spec.label);
      }
    }
  }

  const ok = leakedPrefixes.length === 0;
  const cleanRoute = (routeLabel || 'unknown_route').trim().slice(0, 120);

  return assertRuntimeInvariant({
    name: 'no_raw_secret_in_json',
    ok,
    severity: 'critical',
    detail: ok
      ? `No raw secret prefixes detected on ${cleanRoute}.`
      : `Detected leaked secret prefix (${leakedPrefixes.join(', ')}) in serialized JSON response on ${cleanRoute}.`,
    traceId,
  });
}

/**
 * Verifies that an audit chain hash is a valid 64-character lowercase SHA-256 hex digest.
 */
export function verifyAuditHashShape(
  hashHex: string | null | undefined,
  traceId?: string,
): boolean {
  const ok = typeof hashHex === 'string' && AUDIT_HASH_HEX_RE.test(hashHex);
  const actualKind =
    typeof hashHex === 'string' ? `string(len=${hashHex.length})` : String(hashHex === null ? 'null' : typeof hashHex);

  return assertRuntimeInvariant({
    name: 'audit_hash_shape',
    ok,
    severity: 'critical',
    detail: ok
      ? 'Audit hash matches 64-hex SHA-256 shape.'
      : `Invalid audit hash shape: expected 64-char lowercase hex, got ${actualKind}.`,
    traceId,
  });
}

/**
 * Returns a defensive copy of the current in-isolate runtime invariant telemetry store.
 */
export function getRuntimeInvariantSnapshot(): RuntimeInvariantSnapshot {
  const byInvariant: Record<string, RuntimeInvariantCounter> = {};
  for (const [name, counter] of state.byInvariant.entries()) {
    byInvariant[name] = {
      checks: counter.checks,
      violations: counter.violations,
      lastViolationAt: counter.lastViolationAt,
    };
  }

  return {
    totalChecks: state.totalChecks,
    totalPassed: state.totalPassed,
    totalViolations: state.totalViolations,
    byInvariant,
    recentViolations: state.recentViolations.map((v) => ({ ...v })),
    startedAt: state.startedAt,
  };
}

/**
 * Resets all in-isolate runtime invariant telemetry counters and clears the ring buffer (for tests).
 */
export function resetRuntimeInvariantSnapshot(): void {
  state.totalChecks = 0;
  state.totalPassed = 0;
  state.totalViolations = 0;
  state.byInvariant.clear();
  state.recentViolations.length = 0;
  state.startedAt = new Date().toISOString();
}

// ============================================================================
// Request Observability & RFC Server-Timing Tracer
// ============================================================================

export interface RequestTracer {
  readonly traceId: string;
  mark(phase: string, durMs: number): void;
  toServerTimingHeader(): string;
  elapsedMs(): number;
}

interface TimingMark {
  phase: string;
  durMs: number;
}

function sanitizeTimingPhase(phase: string): string {
  const safe = (phase || '')
    .trim()
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 48);
  return safe || 'phase';
}

function formatDurationMs(durMs: number): string {
  const clamped = Number.isFinite(durMs) && durMs >= 0 ? durMs : 0;
  return String(Number(clamped.toFixed(2)));
}

/**
 * Creates a lightweight per-request observability tracer backed by `performance.now()`
 * and `crypto.randomUUID().slice(0, 12)` that formats W3C `Server-Timing` headers.
 */
export function createRequestTracer(traceId?: string): RequestTracer {
  const resolvedTraceId = sanitizeTraceId(traceId) ?? crypto.randomUUID().slice(0, 12);
  const startedAtPerf = performance.now();
  const marks: TimingMark[] = [];

  const elapsedMs = (): number => {
    const raw = performance.now() - startedAtPerf;
    if (!Number.isFinite(raw) || raw < 0) return 0;
    return Number(raw.toFixed(3));
  };

  const mark = (phase: string, durMs: number): void => {
    const cleanPhase = sanitizeTimingPhase(phase);
    const cleanDur = Number.isFinite(durMs) && durMs >= 0 ? durMs : 0;
    marks.push({ phase: cleanPhase, durMs: cleanDur });
  };

  const toServerTimingHeader = (): string => {
    const parts = marks.map((entry) => `${entry.phase};dur=${formatDurationMs(entry.durMs)}`);
    const hasTotal = marks.some((entry) => entry.phase === 'total');
    if (!hasTotal) {
      parts.push(`total;dur=${formatDurationMs(elapsedMs())}`);
    }
    return parts.join(', ');
  };

  return {
    traceId: resolvedTraceId,
    mark,
    toServerTimingHeader,
    elapsedMs,
  };
}
