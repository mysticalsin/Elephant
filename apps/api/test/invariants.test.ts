import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertRuntimeInvariant,
  createRequestTracer,
  getRuntimeInvariantSnapshot,
  MAX_RECENT_VIOLATIONS,
  QUOTA_MICROCENTS_PER_CENT,
  resetRuntimeInvariantSnapshot,
  RuntimeInvariantError,
  verifyAuditHashShape,
  verifyNoRawSecretInJson,
  verifyQuotaNonNegativeAndBounded,
  verifyTenantScope,
} from '../src/gtm-embedded/invariants.js';

describe('Layer 5: Runtime Verification & Observability (invariants.ts)', () => {
  beforeEach(() => {
    resetRuntimeInvariantSnapshot();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks passing and failing assertions in telemetry and emits structured JSON logs', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const passed = assertRuntimeInvariant({
      name: 'booking_overlap_free',
      ok: true,
      detail: 'All buffered intervals are pairwise disjoint.',
      traceId: 'trace-pass-01',
    });
    expect(passed).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();

    const failed = assertRuntimeInvariant({
      name: 'booking_overlap_free',
      ok: false,
      severity: 'warning',
      detail: 'Overlapping hold detected for slot_99',
      traceId: 'trace-fail-02',
    });
    expect(failed).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    const [eventTag, rawJson] = warnSpy.mock.calls[0] as [string, string];
    expect(eventTag).toBe('elephant.invariant_violation');
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    expect(parsed.name).toBe('booking_overlap_free');
    expect(parsed.severity).toBe('warning');
    expect(parsed.detail).toBe('Overlapping hold detected for slot_99');
    expect(parsed.traceId).toBe('trace-fail-02');
    expect(typeof parsed.id).toBe('string');
    expect(String(parsed.id)).toMatch(/^inv_[0-9a-f]{12}$/);
    expect(typeof parsed.timestamp).toBe('string');

    const snap = getRuntimeInvariantSnapshot();
    expect(snap.totalChecks).toBe(2);
    expect(snap.totalPassed).toBe(1);
    expect(snap.totalViolations).toBe(1);
    expect(snap.byInvariant.booking_overlap_free?.checks).toBe(2);
    expect(snap.byInvariant.booking_overlap_free?.violations).toBe(1);
    expect(snap.byInvariant.booking_overlap_free?.lastViolationAt).toBe(parsed.timestamp);
    expect(snap.recentViolations).toHaveLength(1);
    expect(snap.recentViolations[0]?.id).toBe(parsed.id);
    expect(Date.parse(snap.startedAt)).toBeGreaterThan(0);
  });

  it('throws RuntimeInvariantError only when throwOnViolation is true', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(() =>
      assertRuntimeInvariant({
        name: 'lease_exclusive',
        ok: false,
        detail: 'Duplicate writer observed',
      }),
    ).not.toThrow();

    let caught: unknown;
    try {
      assertRuntimeInvariant({
        name: 'lease_exclusive',
        ok: false,
        severity: 'critical',
        detail: 'Lease ownership diverged',
        traceId: 'tr-throw-1',
        throwOnViolation: true,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(RuntimeInvariantError);
    const invErr = caught as RuntimeInvariantError;
    expect(invErr.code).toBe('runtime_invariant_violation');
    expect(invErr.violation.name).toBe('lease_exclusive');
    expect(invErr.violation.severity).toBe('critical');
    expect(invErr.violation.traceId).toBe('tr-throw-1');
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('bounds recentViolations to a 30-entry FIFO ring buffer and returns defensive snapshot copies', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const total = 45;
    for (let i = 1; i <= total; i += 1) {
      assertRuntimeInvariant({
        name: 'ring_pressure',
        ok: false,
        detail: `violation #${i}`,
        traceId: `tr-${i}`,
      });
    }

    const snap = getRuntimeInvariantSnapshot();
    expect(snap.totalChecks).toBe(total);
    expect(snap.totalViolations).toBe(total);
    expect(snap.recentViolations).toHaveLength(MAX_RECENT_VIOLATIONS);
    expect(MAX_RECENT_VIOLATIONS).toBe(30);
    expect(snap.recentViolations[0]?.detail).toBe('violation #16');
    expect(snap.recentViolations[29]?.detail).toBe('violation #45');

    // Mutating the snapshot must not mutate internal isolate telemetry.
    snap.recentViolations.pop();
    if (snap.byInvariant.ring_pressure) {
      snap.byInvariant.ring_pressure.violations = 0;
    }
    const freshSnap = getRuntimeInvariantSnapshot();
    expect(freshSnap.recentViolations).toHaveLength(30);
    expect(freshSnap.byInvariant.ring_pressure?.violations).toBe(total);

    resetRuntimeInvariantSnapshot();
    const afterReset = getRuntimeInvariantSnapshot();
    expect(afterReset.totalChecks).toBe(0);
    expect(afterReset.totalPassed).toBe(0);
    expect(afterReset.totalViolations).toBe(0);
    expect(afterReset.recentViolations).toHaveLength(0);
    expect(Object.keys(afterReset.byInvariant)).toHaveLength(0);
  });

  it('scrubs raw secrets and emails from detail strings before storing or warning', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const rawOpenAi = 'sk-proj-ABCDEF1234567890secretTokenValue';
    const rawGitHub = 'ghp_1234567890abcdef1234567890abcdef1234';
    const rawBridge = 'elbr_0123456789abcdef0123456789abcdef';
    const rawEmail = 'tony.walteur@gmail.com';

    assertRuntimeInvariant({
      name: 'scrub_check',
      ok: false,
      detail: `Leak test ${rawOpenAi} ${rawGitHub} ${rawBridge} for ${rawEmail}`,
    });

    const logged = String(warnSpy.mock.calls[0]?.[1] ?? '');
    expect(logged).not.toContain(rawOpenAi);
    expect(logged).not.toContain(rawGitHub);
    expect(logged).not.toContain(rawBridge);
    expect(logged).not.toContain(rawEmail);
    expect(logged).toContain('[REDACTED_SECRET]');
    expect(logged).toContain('[REDACTED_EMAIL]');
  });

  it('verifies tenant scope isolation contract', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(verifyTenantScope('tenant_rain', 'tenant_rain', 'contact:ct_1', 'tr-t1')).toBe(true);
    expect(verifyTenantScope('tenant_other', 'tenant_rain', 'contact:ct_2', 'tr-t2')).toBe(false);
    expect(verifyTenantScope(null, 'tenant_rain', 'contact:ct_3')).toBe(false);
    expect(verifyTenantScope(undefined, 'tenant_rain', 'contact:ct_4')).toBe(false);
    expect(verifyTenantScope('   ', 'tenant_rain', 'contact:ct_5')).toBe(false);

    const snap = getRuntimeInvariantSnapshot();
    expect(snap.byInvariant.tenant_scope_isolation?.checks).toBe(5);
    expect(snap.byInvariant.tenant_scope_isolation?.violations).toBe(4);
  });

  it('verifies quota non-negative and bounded contract', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    // Valid nominal + exact boundary values
    expect(verifyQuotaNonNegativeAndBounded(0, 120, 0, 500)).toBe(true);
    expect(
      verifyQuotaNonNegativeAndBounded(120, 120, 500 * QUOTA_MICROCENTS_PER_CENT, 500),
    ).toBe(true);

    // Violations: negative, overshoot calls, overshoot spend, non-finite
    expect(verifyQuotaNonNegativeAndBounded(-1, 120, 0, 500)).toBe(false);
    expect(verifyQuotaNonNegativeAndBounded(121, 120, 0, 500)).toBe(false);
    expect(verifyQuotaNonNegativeAndBounded(10, 120, -5, 500)).toBe(false);
    expect(
      verifyQuotaNonNegativeAndBounded(10, 120, 500 * QUOTA_MICROCENTS_PER_CENT + 1, 500),
    ).toBe(false);
    expect(verifyQuotaNonNegativeAndBounded(Number.NaN, 120, 0, 500)).toBe(false);

    const snap = getRuntimeInvariantSnapshot();
    expect(snap.byInvariant.quota_non_negative_and_bounded?.checks).toBe(7);
    expect(snap.byInvariant.quota_non_negative_and_bounded?.violations).toBe(5);
  });

  it('verifies no raw secrets leak in serialized JSON responses without logging the token value', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    // Clean responses and redacted placeholders must pass
    expect(
      verifyNoRawSecretInJson(
        JSON.stringify({ ok: true, masked: 'sk-proj-[REDACTED]', bridge_prefix: 'elbr_***' }),
        'GET /api/v2/gtm/status',
      ),
    ).toBe(true);

    const openAiSecret = 'sk-proj-9876543210ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const githubSecret = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890';
    const bridgeSecret = 'elbr_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890';

    expect(
      verifyNoRawSecretInJson(
        JSON.stringify({ token: openAiSecret }),
        'GET /api/v2/gtm/ai/profiles',
        'tr-sec-1',
      ),
    ).toBe(false);
    expect(
      verifyNoRawSecretInJson(
        JSON.stringify({ token: githubSecret }),
        'GET /api/v2/gtm/connections',
        'tr-sec-2',
      ),
    ).toBe(false);
    expect(
      verifyNoRawSecretInJson(
        JSON.stringify({ token: bridgeSecret }),
        'GET /api/v2/gtm/linkedin/threads',
        'tr-sec-3',
      ),
    ).toBe(false);

    expect(warnSpy).toHaveBeenCalledTimes(3);
    for (const call of warnSpy.mock.calls) {
      const serialized = String(call[1]);
      expect(serialized).not.toContain(openAiSecret);
      expect(serialized).not.toContain(githubSecret);
      expect(serialized).not.toContain(bridgeSecret);
    }
    expect(String(warnSpy.mock.calls[0]?.[1])).toContain('sk-proj-');
    expect(String(warnSpy.mock.calls[1]?.[1])).toContain('ghp_');
    expect(String(warnSpy.mock.calls[2]?.[1])).toContain('elbr_');
  });

  it('verifies 64-character lowercase SHA-256 audit hash shape', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(verifyAuditHashShape('0'.repeat(64))).toBe(true);
    expect(
      verifyAuditHashShape('a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'),
    ).toBe(true);

    expect(verifyAuditHashShape('A'.repeat(64))).toBe(false); // uppercase invalid
    expect(verifyAuditHashShape('0'.repeat(63))).toBe(false); // too short
    expect(verifyAuditHashShape('g'.repeat(64))).toBe(false); // non-hex
    expect(verifyAuditHashShape(null)).toBe(false);
    expect(verifyAuditHashShape(undefined)).toBe(false);

    const snap = getRuntimeInvariantSnapshot();
    expect(snap.byInvariant.audit_hash_shape?.checks).toBe(7);
    expect(snap.byInvariant.audit_hash_shape?.violations).toBe(5);
  });

  it('builds W3C Server-Timing headers and trace IDs via createRequestTracer', () => {
    const autoTracer = createRequestTracer();
    expect(autoTracer.traceId).toHaveLength(12);
    expect(autoTracer.elapsedMs()).toBeGreaterThanOrEqual(0);
    expect(autoTracer.toServerTimingHeader()).toMatch(/^total;dur=\d+(?:\.\d+)?$/);

    const customTracer = createRequestTracer('req-abc-1234');
    expect(customTracer.traceId).toBe('req-abc-1234');

    customTracer.mark('auth', 1.25);
    customTracer.mark('d1 query', 4.5);
    customTracer.mark('negative_clamp', -3);
    customTracer.mark('nan_clamp', Number.NaN);

    const header = customTracer.toServerTimingHeader();
    expect(header).toMatch(
      /^auth;dur=1\.25, d1_query;dur=4\.5, negative_clamp;dur=0, nan_clamp;dur=0, total;dur=\d+(?:\.\d+)?$/,
    );

    // Explicit total mark is not duplicated.
    const explicitTotal = createRequestTracer('tr-explicit');
    explicitTotal.mark('db', 2.4);
    explicitTotal.mark('total', 9.75);
    expect(explicitTotal.toServerTimingHeader()).toBe('db;dur=2.4, total;dur=9.75');
  });
});
