import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOOKING_LIFECYCLE_STATES,
  BOOKING_LIFECYCLE_TRANSITIONS,
  CIRCUIT_BREAKER_STATES,
  CIRCUIT_BREAKER_TRANSITIONS,
  ENVELOPE_STATES,
  ENVELOPE_TRANSITIONS,
  OUTBOX_STATES,
  OUTBOX_TRANSITIONS,
  allowedBookingLifecycleTransitions,
  allowedCircuitBreakerTransitions,
  allowedEnvelopeTransitions,
  allowedOutboxTransitions,
  approvalHashFromSha256,
  assertApprovalHash,
  assertBpsRate,
  assertBridgeToken,
  assertNever,
  assertNonNegativeInt,
  assertNormalizedEmail,
  assertSafeHttpUrl,
  assertSha256Hex,
  assertSlotWindow,
  assertTenantId,
  assertTransitionBookingLifecycle,
  assertTransitionCircuitBreaker,
  assertTransitionEnvelope,
  assertTransitionOutbox,
  assertUserId,
  canTransitionBookingLifecycle,
  canTransitionCircuitBreaker,
  canTransitionEnvelope,
  canTransitionOutbox,
  isTerminalBookingLifecycleState,
  isTerminalEnvelopeState,
  isTerminalOutboxState,
  parseApprovalHash,
  parseBookingLifecycleState,
  parseBpsRate,
  parseBridgeToken,
  parseCircuitBreakerState,
  parseEnvelopeState,
  parseNonNegativeInt,
  parseNormalizedEmail,
  parseOutboxState,
  parseSafeHttpUrl,
  parseSha256Hex,
  parseSlotWindow,
  parseTenantId,
  parseUserId,
  slotWindowDurationMs,
  transitionBookingLifecycle,
  transitionCircuitBreaker,
  transitionEnvelope,
  transitionOutbox,
  type BookingLifecycleState,
  type CircuitBreakerState,
  type EnvelopeState,
  type OutboxState,
} from './refinements.js';

const VALID_HEX = 'a'.repeat(64);
const VALID_HEX_2 = '0123456789abcdef'.repeat(4);

describe('refinements runtime-agnostic guarantee', () => {
  it('contains zero node:*, cloudflare:*, or apps/* imports', () => {
    const source = readFileSync(new URL('./refinements.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from\s+['"](?:node:|cloudflare:|@cloudflare\/|apps\/)/);
    expect(source).not.toMatch(/import\(\s*['"](?:node:|cloudflare:|@cloudflare\/|apps\/)/);
  });
});

describe('Branded refinement smart constructors', () => {
  describe('TenantId', () => {
    it.each(['default', 'tenant_01', 'org-prod:eu', '01JABCDEF1234567890ABCDEFG', 'a.b_c:1'])(
      'accepts valid TenantId %s',
      (valid) => {
        const res = parseTenantId(valid);
        expect(res).toEqual({ ok: true, value: valid });
        expect(assertTenantId(valid)).toBe(valid);
      },
    );

    it.each([
      '',
      ' ',
      ' default',
      'default ',
      '-starts-with-dash',
      '../escape',
      'a..b',
      'tenant/sub',
      'tenant\\sub',
      'has space',
      'a'.repeat(129),
      null,
      42,
    ])('rejects invalid TenantId %j', (invalid) => {
      const res = parseTenantId(invalid);
      expect(res.ok).toBe(false);
      expect(() => assertTenantId(invalid)).toThrow(/Invalid TenantId:/);
    });
  });

  describe('UserId', () => {
    it.each(['usr_123', 'admin@elephant.ai', '01JUSER1234567890', 'auth:sub_42'])(
      'accepts valid UserId %s',
      (valid) => {
        expect(parseUserId(valid)).toEqual({ ok: true, value: valid });
        expect(assertUserId(valid)).toBe(valid);
      },
    );

    it.each(['', ' usr_1', 'usr/1', 'usr..1', 'user with spaces', 'u'.repeat(129), undefined, {}])(
      'rejects invalid UserId %j',
      (invalid) => {
        expect(parseUserId(invalid).ok).toBe(false);
        expect(() => assertUserId(invalid)).toThrow(/Invalid UserId:/);
      },
    );
  });

  describe('Sha256Hex and ApprovalHash', () => {
    it('accepts exact 64 lowercase hex digests and constructs ApprovalHash', () => {
      const parsed = parseSha256Hex(VALID_HEX_2);
      expect(parsed).toEqual({ ok: true, value: VALID_HEX_2 });
      const digest = assertSha256Hex(VALID_HEX);
      const approval = approvalHashFromSha256(digest);
      expect(approval).toBe(`sha256:${VALID_HEX}`);
      expect(parseApprovalHash(approval)).toEqual({ ok: true, value: approval });
      expect(assertApprovalHash(approval)).toBe(approval);
    });

    it.each([
      '',
      'A'.repeat(64), // uppercase rejected
      'a'.repeat(63),
      'a'.repeat(65),
      'g'.repeat(64),
      ` ${VALID_HEX}`,
      `sha256:${VALID_HEX}`,
      123,
    ])('rejects invalid Sha256Hex %j', (invalid) => {
      expect(parseSha256Hex(invalid).ok).toBe(false);
      expect(() => assertSha256Hex(invalid)).toThrow(/Invalid Sha256Hex:/);
    });

    it.each([
      VALID_HEX,
      `SHA256:${VALID_HEX}`,
      `sha256:${'A'.repeat(64)}`,
      `sha256:${'a'.repeat(63)}`,
      `sha512:${VALID_HEX}`,
      null,
    ])('rejects invalid ApprovalHash %j', (invalid) => {
      expect(parseApprovalHash(invalid).ok).toBe(false);
      expect(() => assertApprovalHash(invalid)).toThrow(/Invalid ApprovalHash:/);
    });
  });

  describe('NormalizedEmail', () => {
    it('trims, lowercases, and validates emails', () => {
      expect(parseNormalizedEmail('  Alice.Smith+gtm@Example.COM  ')).toEqual({
        ok: true,
        value: 'alice.smith+gtm@example.com',
      });
      expect(assertNormalizedEmail('Founder@Rain.AI')).toBe('founder@rain.ai');
      expect(parseNormalizedEmail('ops@sub.xn--p1ai').ok).toBe(true);
    });

    it.each([
      '',
      'not-an-email',
      'a@b',
      '@example.com',
      'user@',
      'a@@example.com',
      '.leading@example.com',
      'trailing.@example.com',
      'double..dot@example.com',
      'user@-badlabel.com',
      'user@example.c',
      'user@example..com',
      'user\r\n@example.com',
      `${'a'.repeat(65)}@example.com`,
      42,
    ])('rejects invalid NormalizedEmail %j', (invalid) => {
      expect(parseNormalizedEmail(invalid).ok).toBe(false);
      expect(() => assertNormalizedEmail(invalid)).toThrow(/Invalid NormalizedEmail:/);
    });
  });

  describe('SafeHttpUrl', () => {
    it.each([
      'https://example.com',
      'https://app.elephant.ai/book/demo?ref=rain#slots',
      'http://example.org/status',
      '  https://docs.cloudflare.com/workers/  ',
      'https://8.8.8.8/dns-query',
    ])('accepts public HTTP(S) URL %s', (valid) => {
      const res = parseSafeHttpUrl(valid);
      expect(res.ok).toBe(true);
      expect(assertSafeHttpUrl(valid)).toBe(res.ok ? res.value : '');
    });

    it.each([
      // Forbidden schemes
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'ftp://example.com/file.txt',
      'https:/example.com/single-slash',
      // Credentials & control characters
      'https://user:pass@example.com/',
      'https://user@example.com/',
      'https://@example.com/',
      'https://example.com/\r\nX-Injected: 1',
      // Loopback, private, link-local, CGNAT, metadata, rebinding
      'http://localhost/admin',
      'https://localhost:8787/api',
      'https://api.localhost/v1',
      'http://localhost.localdomain/',
      'http://127.0.0.1/',
      'http://127.255.255.254/',
      'http://2130706433/', // decimal 127.0.0.1
      'http://0x7f000001/', // hex 127.0.0.1
      'http://0.0.0.0/',
      'http://10.0.0.1/',
      'http://172.16.0.1/',
      'http://172.31.255.255/',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1/',
      'http://224.0.0.1/',
      'http://255.255.255.255/',
      'http://[::1]/',
      'http://[::]/',
      'http://[fe80::1]/',
      'http://[fc00::1]/',
      'http://[fd12:3456::1]/',
      'http://[ff02::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[::ffff:10.0.0.5]/',
      'http://[2002:7f00:0001::1]/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://foo.metadata.goog/',
      'http://127-0-0-1.nip.io/',
      'http://10.0.0.1.sslip.io/',
      'http://dev.localtest.me/',
      'http://service.internal/',
      'http://printer.local/',
      'https://example..com/',
      '',
      'not a url',
      null,
    ])('blocks unsafe URL %j', (invalid) => {
      expect(parseSafeHttpUrl(invalid).ok).toBe(false);
      expect(() => assertSafeHttpUrl(invalid)).toThrow(/Invalid SafeHttpUrl:/);
    });
  });

  describe('BridgeToken', () => {
    it('accepts tokens matching /^elbr_[A-Za-z0-9_-]{20,}$/', () => {
      const token = `elbr_${'Ab09_-'.repeat(4)}`;
      expect(parseBridgeToken(token)).toEqual({ ok: true, value: token });
      expect(assertBridgeToken(token)).toBe(token);
    });

    it.each([
      '',
      'elbr_short19chars12345',
      'elbr_1234567890123456789', // 19 chars after prefix
      'tok_12345678901234567890',
      'elbr_12345678901234567890!',
      `elbr_${'a'.repeat(252)}`, // > 256 total
      null,
    ])('rejects invalid BridgeToken %j', (invalid) => {
      expect(parseBridgeToken(invalid).ok).toBe(false);
      expect(() => assertBridgeToken(invalid)).toThrow(/Invalid BridgeToken:/);
    });
  });

  describe('NonNegativeInt', () => {
    it('accepts 0, -0 (normalized to 0), positive ints, and MAX_SAFE_INTEGER', () => {
      expect(parseNonNegativeInt(0)).toEqual({ ok: true, value: 0 });
      const negZero = assertNonNegativeInt(-0);
      expect(Object.is(negZero, 0)).toBe(true);
      expect(assertNonNegativeInt(42)).toBe(42);
      expect(assertNonNegativeInt(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    });

    it.each([
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '5',
      null,
    ])('rejects invalid NonNegativeInt %j', (invalid) => {
      expect(parseNonNegativeInt(invalid).ok).toBe(false);
      expect(() => assertNonNegativeInt(invalid)).toThrow(/Invalid NonNegativeInt:/);
    });
  });

  describe('BpsRate', () => {
    it('accepts integers 0..10000', () => {
      expect(assertBpsRate(0)).toBe(0);
      expect(Object.is(assertBpsRate(-0), 0)).toBe(true);
      expect(assertBpsRate(250)).toBe(250);
      expect(assertBpsRate(10_000)).toBe(10_000);
    });

    it.each([-1, 10_001, 50.5, Number.NaN, Number.POSITIVE_INFINITY, '100', undefined])(
      'rejects invalid BpsRate %j',
      (invalid) => {
        expect(parseBpsRate(invalid).ok).toBe(false);
        expect(() => assertBpsRate(invalid)).toThrow(/Invalid BpsRate:/);
      },
    );
  });

  describe('SlotWindow', () => {
    it('accepts finite startMs < endMs and freezes the returned object', () => {
      const startMs = 1_700_000_000_000;
      const endMs = startMs + 30 * 60 * 1000;
      const res = parseSlotWindow({ startMs, endMs });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value).toEqual({ startMs, endMs });
        expect(Object.isFrozen(res.value)).toBe(true);
        expect(slotWindowDurationMs(res.value)).toBe(30 * 60 * 1000);
      }
      expect(assertSlotWindow({ startMs: -10, endMs: 0 })).toEqual({ startMs: -10, endMs: 0 });
    });

    it.each([
      { startMs: 100, endMs: 100 }, // equal rejected
      { startMs: 200, endMs: 100 }, // reversed rejected
      { startMs: Number.NaN, endMs: 100 },
      { startMs: 0, endMs: Number.POSITIVE_INFINITY },
      { startMs: Number.NEGATIVE_INFINITY, endMs: 0 },
      { startMs: '0', endMs: 100 },
      null,
      [],
      'invalid',
    ])('rejects invalid SlotWindow %j', (invalid) => {
      expect(parseSlotWindow(invalid).ok).toBe(false);
      expect(() => assertSlotWindow(invalid)).toThrow(/Invalid SlotWindow:/);
    });
  });
});

describe('Exhaustive discriminated state machines', () => {
  it('assertNever throws with context at runtime', () => {
    expect(() => assertNever('bogus' as never, 'TestMachine')).toThrow(
      /Exhaustiveness check failed for TestMachine/,
    );
  });

  describe('OutboxState', () => {
    it('validates the full transition matrix exhaustively', () => {
      const expected: Record<OutboxState, readonly OutboxState[]> = {
        draft: ['pending_approval', 'rejected'],
        pending_approval: ['approved', 'rejected'],
        approved: ['dispatched', 'cancelled'],
        dispatched: [],
        rejected: [],
        cancelled: [],
      };

      for (const from of OUTBOX_STATES) {
        expect(parseOutboxState(from)).toEqual({ ok: true, value: from });
        expect(allowedOutboxTransitions(from)).toEqual(expected[from]);
        expect(OUTBOX_TRANSITIONS[from]).toEqual(expected[from]);
        expect(isTerminalOutboxState(from)).toBe(expected[from].length === 0);

        for (const to of OUTBOX_STATES) {
          const legal = expected[from].includes(to);
          expect(canTransitionOutbox(from, to)).toBe(legal);
          const result = transitionOutbox(from, to);
          if (legal) {
            expect(result).toEqual({ ok: true, from, to, state: to });
          } else {
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.error).toContain(`Illegal OutboxState transition: ${from} -> ${to}`);
            }
          }
        }
      }

      expect(parseOutboxState('unknown').ok).toBe(false);
    });

    it('enforces compile-time and runtime transition safety with assertTransitionOutbox', () => {
      const s1 = assertTransitionOutbox('draft', 'pending_approval');
      const s2 = assertTransitionOutbox(s1, 'approved');
      const s3 = assertTransitionOutbox(s2, 'dispatched');
      expect(s3).toBe('dispatched');

      expect(() =>
        // @ts-expect-error dispatched is terminal; transitioning to approved is unrepresentable
        assertTransitionOutbox('dispatched', 'approved'),
      ).toThrow(/Illegal OutboxState transition/);
    });
  });

  describe('EnvelopeState', () => {
    it('validates the full transition matrix exhaustively', () => {
      const expected: Record<EnvelopeState, readonly EnvelopeState[]> = {
        draft: ['sent', 'voided'],
        sent: ['partially_signed', 'completed', 'voided', 'declined'],
        partially_signed: ['completed', 'voided', 'declined'],
        completed: [],
        voided: [],
        declined: [],
      };

      for (const from of ENVELOPE_STATES) {
        expect(parseEnvelopeState(from)).toEqual({ ok: true, value: from });
        expect(allowedEnvelopeTransitions(from)).toEqual(expected[from]);
        expect(ENVELOPE_TRANSITIONS[from]).toEqual(expected[from]);
        expect(isTerminalEnvelopeState(from)).toBe(expected[from].length === 0);

        for (const to of ENVELOPE_STATES) {
          const legal = expected[from].includes(to);
          expect(canTransitionEnvelope(from, to)).toBe(legal);
          const result = transitionEnvelope(from, to);
          expect(result.ok).toBe(legal);
        }
      }

      expect(parseEnvelopeState('signed').ok).toBe(false);
    });

    it('enforces compile-time and runtime transition safety with assertTransitionEnvelope', () => {
      const sent = assertTransitionEnvelope('draft', 'sent');
      const partial = assertTransitionEnvelope(sent, 'partially_signed');
      const done = assertTransitionEnvelope(partial, 'completed');
      expect(done).toBe('completed');

      expect(() =>
        // @ts-expect-error cannot jump from draft directly to completed
        assertTransitionEnvelope('draft', 'completed'),
      ).toThrow(/Illegal EnvelopeState transition/);
    });
  });

  describe('BookingLifecycleState', () => {
    it('validates the full transition matrix exhaustively', () => {
      const expected: Record<BookingLifecycleState, readonly BookingLifecycleState[]> = {
        held: ['confirmed', 'expired'],
        confirmed: ['rescheduled', 'cancelled'],
        rescheduled: ['rescheduled', 'cancelled'],
        cancelled: [],
        expired: [],
      };

      for (const from of BOOKING_LIFECYCLE_STATES) {
        expect(parseBookingLifecycleState(from)).toEqual({ ok: true, value: from });
        expect(allowedBookingLifecycleTransitions(from)).toEqual(expected[from]);
        expect(BOOKING_LIFECYCLE_TRANSITIONS[from]).toEqual(expected[from]);
        expect(isTerminalBookingLifecycleState(from)).toBe(expected[from].length === 0);

        for (const to of BOOKING_LIFECYCLE_STATES) {
          const legal = expected[from].includes(to);
          expect(canTransitionBookingLifecycle(from, to)).toBe(legal);
          const result = transitionBookingLifecycle(from, to);
          expect(result.ok).toBe(legal);
        }
      }

      expect(parseBookingLifecycleState('pending').ok).toBe(false);
    });

    it('enforces compile-time and runtime transition safety with assertTransitionBookingLifecycle', () => {
      const confirmed = assertTransitionBookingLifecycle('held', 'confirmed');
      const r1 = assertTransitionBookingLifecycle(confirmed, 'rescheduled');
      const r2 = assertTransitionBookingLifecycle(r1, 'rescheduled');
      const cancelled = assertTransitionBookingLifecycle(r2, 'cancelled');
      expect(cancelled).toBe('cancelled');

      expect(() =>
        // @ts-expect-error expired is terminal
        assertTransitionBookingLifecycle('expired', 'confirmed'),
      ).toThrow(/Illegal BookingLifecycleState transition/);
    });
  });

  describe('CircuitBreakerState', () => {
    it('validates the full transition matrix exhaustively', () => {
      const expected: Record<CircuitBreakerState, readonly CircuitBreakerState[]> = {
        closed: ['open'],
        open: ['half_open'],
        half_open: ['closed', 'open'],
      };

      for (const from of CIRCUIT_BREAKER_STATES) {
        expect(parseCircuitBreakerState(from)).toEqual({ ok: true, value: from });
        expect(allowedCircuitBreakerTransitions(from)).toEqual(expected[from]);
        expect(CIRCUIT_BREAKER_TRANSITIONS[from]).toEqual(expected[from]);

        for (const to of CIRCUIT_BREAKER_STATES) {
          const legal = expected[from].includes(to);
          expect(canTransitionCircuitBreaker(from, to)).toBe(legal);
          const result = transitionCircuitBreaker(from, to);
          expect(result.ok).toBe(legal);
        }
      }

      expect(parseCircuitBreakerState('tripped').ok).toBe(false);
    });

    it('enforces compile-time and runtime transition safety with assertTransitionCircuitBreaker', () => {
      const opened = assertTransitionCircuitBreaker('closed', 'open');
      const probing = assertTransitionCircuitBreaker(opened, 'half_open');
      const recovered = assertTransitionCircuitBreaker(probing, 'closed');
      expect(recovered).toBe('closed');

      expect(() =>
        // @ts-expect-error open cannot jump directly back to closed without half_open probe
        assertTransitionCircuitBreaker('open', 'closed'),
      ).toThrow(/Illegal CircuitBreakerState transition/);
    });
  });
});
