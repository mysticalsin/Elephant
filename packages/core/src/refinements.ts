/**
 * Branded refinement types and compile-time exhaustive state machines for Elephant.
 *
 * Runtime-agnostic: zero `node:*`, `cloudflare:*`, or `apps/*` dependencies.
 * Every domain boundary value must be parsed through a smart constructor (`parse*` or `assert*`)
 * so unvalidated primitives cannot cross into core business logic, and every lifecycle transition
 * is enforced both at compile time (via transition maps + `assertNever`) and at runtime.
 */

declare const BRAND: unique symbol;

export type Brand<T, Name extends string> = T & { readonly [BRAND]: Name };

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

export type StateTransitionResult<S extends string> =
  { ok: true; from: S; to: S; state: S } | { ok: false; from: S; to: S; error: string };

/**
 * Compile-time exhaustiveness guard. If a discriminated union gains a new member that is not
 * handled in a `switch`, TypeScript rejects the call at compile time; at runtime it throws.
 */
export function assertNever(value: never, context = 'value'): never {
  throw new Error(`Exhaustiveness check failed for ${context}: unexpected ${String(value)}`);
}

function ok<T>(value: T): ParseResult<T> {
  return { ok: true, value };
}

function fail<T>(error: string): ParseResult<T> {
  return { ok: false, error };
}

function unwrapOrThrow<T>(result: ParseResult<T>, label: string): T {
  if (!result.ok) {
    throw new Error(`Invalid ${label}: ${result.error}`);
  }
  return result.value;
}

// ============================================================================
// Branded Refinement Types
// ============================================================================

export type TenantId = Brand<string, 'TenantId'>;
export type UserId = Brand<string, 'UserId'>;
export type Sha256Hex = Brand<string, 'Sha256Hex'>;
export type ApprovalHash = Brand<string, 'ApprovalHash'>;
export type NormalizedEmail = Brand<string, 'NormalizedEmail'>;
export type SafeHttpUrl = Brand<string, 'SafeHttpUrl'>;
export type BridgeToken = Brand<string, 'BridgeToken'>;
export type NonNegativeInt = Brand<number, 'NonNegativeInt'>;
export type BpsRate = Brand<number, 'BpsRate'>;
export type SlotWindow = Brand<{ readonly startMs: number; readonly endMs: number }, 'SlotWindow'>;

const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const USER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const APPROVAL_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const BRIDGE_TOKEN_RE = /^elbr_[A-Za-z0-9_-]{20,}$/;
const BRIDGE_TOKEN_MAX_LEN = 256;
const EMAIL_LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/;
const EMAIL_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

/**
 * Parses a tenant identifier (`1..128` safe identifier characters, no whitespace, slashes, or `..`).
 */
export function parseTenantId(input: unknown): ParseResult<TenantId> {
  if (typeof input !== 'string') {
    return fail('TenantId must be a string');
  }
  if (input.length === 0) {
    return fail('TenantId must not be empty');
  }
  if (input.trim() !== input) {
    return fail('TenantId must not have leading or trailing whitespace');
  }
  if (input.includes('..')) {
    return fail('TenantId must not contain path traversal segments ("..")');
  }
  if (!TENANT_ID_RE.test(input)) {
    return fail(
      'TenantId must be 1..128 characters starting with an alphanumeric character and containing only [A-Za-z0-9._:-]',
    );
  }
  return ok(input as TenantId);
}

export function assertTenantId(input: unknown): TenantId {
  return unwrapOrThrow(parseTenantId(input), 'TenantId');
}

/**
 * Parses a user identifier (`1..128` safe identifier characters, no whitespace, slashes, or `..`).
 */
export function parseUserId(input: unknown): ParseResult<UserId> {
  if (typeof input !== 'string') {
    return fail('UserId must be a string');
  }
  if (input.length === 0) {
    return fail('UserId must not be empty');
  }
  if (input.trim() !== input) {
    return fail('UserId must not have leading or trailing whitespace');
  }
  if (input.includes('..')) {
    return fail('UserId must not contain path traversal segments ("..")');
  }
  if (!USER_ID_RE.test(input)) {
    return fail(
      'UserId must be 1..128 characters starting with an alphanumeric character and containing only [A-Za-z0-9._:@-]',
    );
  }
  return ok(input as UserId);
}

export function assertUserId(input: unknown): UserId {
  return unwrapOrThrow(parseUserId(input), 'UserId');
}

/**
 * Parses a canonical 64-character lowercase SHA-256 hex digest.
 */
export function parseSha256Hex(input: unknown): ParseResult<Sha256Hex> {
  if (typeof input !== 'string') {
    return fail('Sha256Hex must be a string');
  }
  if (!SHA256_HEX_RE.test(input)) {
    return fail('Sha256Hex must be exactly 64 lowercase hexadecimal characters');
  }
  return ok(input as Sha256Hex);
}

export function assertSha256Hex(input: unknown): Sha256Hex {
  return unwrapOrThrow(parseSha256Hex(input), 'Sha256Hex');
}

/**
 * Parses a canonical approval hash (`sha256:` followed by 64 lowercase hex characters).
 */
export function parseApprovalHash(input: unknown): ParseResult<ApprovalHash> {
  if (typeof input !== 'string') {
    return fail('ApprovalHash must be a string');
  }
  if (!APPROVAL_HASH_RE.test(input)) {
    return fail('ApprovalHash must match "sha256:<64 lowercase hex characters>"');
  }
  return ok(input as ApprovalHash);
}

export function assertApprovalHash(input: unknown): ApprovalHash {
  return unwrapOrThrow(parseApprovalHash(input), 'ApprovalHash');
}

/** Promotes a validated `Sha256Hex` into a prefixed `ApprovalHash`. */
export function approvalHashFromSha256(digest: Sha256Hex): ApprovalHash {
  return `sha256:${digest}` as ApprovalHash;
}

/**
 * Trims, lowercases, and validates an email address, returning a canonical `NormalizedEmail`.
 */
export function parseNormalizedEmail(input: unknown): ParseResult<NormalizedEmail> {
  if (typeof input !== 'string') {
    return fail('NormalizedEmail must be a string');
  }
  if (CONTROL_CHAR_RE.test(input)) {
    return fail('NormalizedEmail must not contain control characters');
  }
  const normalized = input.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 254) {
    return fail('NormalizedEmail must be between 1 and 254 characters');
  }
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return fail('NormalizedEmail must contain a single "@" separating local and domain parts');
  }
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);

  if (
    !EMAIL_LOCAL_RE.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  ) {
    return fail('NormalizedEmail local part is invalid');
  }

  if (domain.length < 3 || domain.length > 253 || !domain.includes('.')) {
    return fail('NormalizedEmail domain must contain a valid domain and TLD');
  }

  const labels = domain.split('.');
  if (labels.some((label) => !EMAIL_LABEL_RE.test(label))) {
    return fail('NormalizedEmail domain contains an invalid DNS label');
  }
  const tld = labels[labels.length - 1] ?? '';
  if (tld.length < 2 || (!/^[a-z]{2,}$/.test(tld) && !tld.startsWith('xn--'))) {
    return fail('NormalizedEmail top-level domain is invalid');
  }

  return ok(normalized as NormalizedEmail);
}

export function assertNormalizedEmail(input: unknown): NormalizedEmail {
  return unwrapOrThrow(parseNormalizedEmail(input), 'NormalizedEmail');
}

// --- SafeHttpUrl SSRF & scheme guards ---

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'localtest.me',
  'lvh.me',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.localhost.localdomain',
  '.local',
  '.internal',
  '.localtest.me',
  '.lvh.me',
  '.nip.io',
  '.sslip.io',
  '.metadata.goog',
  '.metadata.google.internal',
] as const;

function isPrivateOrReservedIpv4(host: string): boolean {
  const rawParts = host.split('.');
  if (rawParts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of rawParts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return false;
    nums.push(n);
  }
  const a = nums[0]!;
  const b = nums[1]!;
  const c = nums[2]!;

  // 0.0.0.0/8 (current network / unspecified)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol) & 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking) & 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast 255.255.255.255)
  if (a >= 224) return true;

  return false;
}

function decodeHexPairIpv4(highHex: string, lowHex: string): string {
  const high = Number.parseInt(highHex, 16);
  const low = Number.parseInt(lowHex, 16);
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

function isPrivateOrReservedIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === '::' || host === '::1' || host === '0:0:0:0:0:0:0:0' || host === '0:0:0:0:0:0:0:1') {
    return true;
  }
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]?(?::|$)/.test(host)) return true;
  // Unique local fc00::/7 (fc00..fdff)
  if (/^f[cd][0-9a-f]{0,2}(?::|$)/.test(host)) return true;
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{0,2}(?::|$)/.test(host)) return true;
  // Deprecated site-local fec0::/10
  if (/^fe[cdef][0-9a-f]?(?::|$)/.test(host)) return true;

  // IPv4-mapped IPv6 dotted form: ::ffff:a.b.c.d
  const dottedMapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (dottedMapped?.[1]) {
    return isPrivateOrReservedIpv4(dottedMapped[1]);
  }
  // IPv4-mapped IPv6 canonical hex-pair form (emitted by WHATWG URL): ::ffff:7f00:1
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (hexMapped?.[1] && hexMapped[2]) {
    return isPrivateOrReservedIpv4(decodeHexPairIpv4(hexMapped[1], hexMapped[2]));
  }
  // 6to4 2002:xxxx:yyyy:: embedding IPv4
  const sixToFour = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(host);
  if (sixToFour?.[1] && sixToFour[2]) {
    return isPrivateOrReservedIpv4(decodeHexPairIpv4(sixToFour[1], sixToFour[2]));
  }
  return false;
}

function isBlockedHttpHost(hostname: string): boolean {
  const bare = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (bare.length === 0) return true;

  if (bare.includes(':')) {
    return isPrivateOrReservedIpv6(bare);
  }

  // Reject empty DNS labels (`example..com`)
  if (bare.split('.').some((label) => label.length === 0)) {
    return true;
  }

  if (BLOCKED_EXACT_HOSTS.has(bare)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => bare.endsWith(suffix))) return true;
  if (isPrivateOrReservedIpv4(bare)) return true;

  return false;
}

/**
 * Parses an HTTP(S) URL while blocking `javascript:`, `data:`, embedded credentials,
 * loopback, link-local, RFC 1918 private, CGNAT, multicast, metadata, and DNS-rebinding hosts.
 */
export function parseSafeHttpUrl(input: unknown): ParseResult<SafeHttpUrl> {
  if (typeof input !== 'string') {
    return fail('SafeHttpUrl must be a string');
  }
  if (CONTROL_CHAR_RE.test(input)) {
    return fail('SafeHttpUrl must not contain control characters');
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return fail('SafeHttpUrl must not be empty');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return fail('SafeHttpUrl must start with "https://" or "http://"');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fail('SafeHttpUrl is not a valid URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail(
      `SafeHttpUrl scheme "${parsed.protocol}" is forbidden; only http: and https: are allowed`,
    );
  }

  const authority = trimmed.slice(trimmed.indexOf('//') + 2).split(/[/?#]/)[0] ?? '';
  if (authority.includes('@') || parsed.username !== '' || parsed.password !== '') {
    return fail('SafeHttpUrl must not embed username or password credentials');
  }

  if (isBlockedHttpHost(parsed.hostname)) {
    return fail(
      `SafeHttpUrl host "${parsed.hostname}" is blocked (private, link-local, loopback, or metadata)`,
    );
  }

  return ok(parsed.href as SafeHttpUrl);
}

export function assertSafeHttpUrl(input: unknown): SafeHttpUrl {
  return unwrapOrThrow(parseSafeHttpUrl(input), 'SafeHttpUrl');
}

/**
 * Parses an Elephant Bridge token matching `/^elbr_[A-Za-z0-9_-]{20,}$/` (max 256 chars).
 */
export function parseBridgeToken(input: unknown): ParseResult<BridgeToken> {
  if (typeof input !== 'string') {
    return fail('BridgeToken must be a string');
  }
  if (input.length > BRIDGE_TOKEN_MAX_LEN) {
    return fail(`BridgeToken exceeds maximum length of ${BRIDGE_TOKEN_MAX_LEN}`);
  }
  if (!BRIDGE_TOKEN_RE.test(input)) {
    return fail('BridgeToken must match /^elbr_[A-Za-z0-9_-]{20,}$/');
  }
  return ok(input as BridgeToken);
}

export function assertBridgeToken(input: unknown): BridgeToken {
  return unwrapOrThrow(parseBridgeToken(input), 'BridgeToken');
}

/**
 * Parses a non-negative safe integer (`0 <= n <= Number.MAX_SAFE_INTEGER`).
 */
export function parseNonNegativeInt(input: unknown): ParseResult<NonNegativeInt> {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) {
    return fail('NonNegativeInt must be a safe integer >= 0');
  }
  const normalized = input === 0 ? 0 : input;
  return ok(normalized as NonNegativeInt);
}

export function assertNonNegativeInt(input: unknown): NonNegativeInt {
  return unwrapOrThrow(parseNonNegativeInt(input), 'NonNegativeInt');
}

/**
 * Parses a basis-points rate integer in `[0, 10000]`.
 */
export function parseBpsRate(input: unknown): ParseResult<BpsRate> {
  if (typeof input !== 'number' || !Number.isInteger(input) || input < 0 || input > 10_000) {
    return fail('BpsRate must be an integer between 0 and 10000 inclusive');
  }
  const normalized = input === 0 ? 0 : input;
  return ok(normalized as BpsRate);
}

export function assertBpsRate(input: unknown): BpsRate {
  return unwrapOrThrow(parseBpsRate(input), 'BpsRate');
}

/**
 * Parses a time slot window `{ startMs, endMs }` enforcing `Number.isFinite` on both bounds
 * and strict ordering `startMs < endMs`.
 */
export function parseSlotWindow(input: unknown): ParseResult<SlotWindow> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return fail('SlotWindow must be an object with numeric startMs and endMs');
  }
  const record = input as Record<string, unknown>;
  const startMs = record['startMs'];
  const endMs = record['endMs'];

  if (typeof startMs !== 'number' || !Number.isFinite(startMs)) {
    return fail('SlotWindow.startMs must be a finite number');
  }
  if (typeof endMs !== 'number' || !Number.isFinite(endMs)) {
    return fail('SlotWindow.endMs must be a finite number');
  }
  if (!(startMs < endMs)) {
    return fail(
      `SlotWindow requires startMs < endMs (received startMs=${startMs}, endMs=${endMs})`,
    );
  }

  return ok(Object.freeze({ startMs, endMs }) as SlotWindow);
}

export function assertSlotWindow(input: unknown): SlotWindow {
  return unwrapOrThrow(parseSlotWindow(input), 'SlotWindow');
}

export function slotWindowDurationMs(slot: SlotWindow): number {
  return slot.endMs - slot.startMs;
}

// ============================================================================
// Discriminated State Machines (Compile-Time Exhaustive Transition Tables)
// ============================================================================

// --- 1. OutboxState ---

export const OUTBOX_STATES = [
  'draft',
  'pending_approval',
  'approved',
  'dispatched',
  'rejected',
  'cancelled',
] as const;

export type OutboxState = (typeof OUTBOX_STATES)[number];
export type OutboxTerminalState = 'dispatched' | 'rejected' | 'cancelled';

export interface OutboxTransitionMap {
  readonly draft: 'pending_approval' | 'rejected';
  readonly pending_approval: 'approved' | 'rejected';
  readonly approved: 'dispatched' | 'cancelled';
  readonly dispatched: never;
  readonly rejected: never;
  readonly cancelled: never;
}

export const OUTBOX_TRANSITIONS = {
  draft: ['pending_approval', 'rejected'],
  pending_approval: ['approved', 'rejected'],
  approved: ['dispatched', 'cancelled'],
  dispatched: [],
  rejected: [],
  cancelled: [],
} as const satisfies Record<OutboxState, readonly OutboxState[]>;

export function parseOutboxState(input: unknown): ParseResult<OutboxState> {
  if (typeof input === 'string' && (OUTBOX_STATES as readonly string[]).includes(input)) {
    return ok(input as OutboxState);
  }
  return fail(`Unknown OutboxState: ${String(input)}`);
}

export function allowedOutboxTransitions(from: OutboxState): readonly OutboxState[] {
  switch (from) {
    case 'draft':
      return OUTBOX_TRANSITIONS.draft;
    case 'pending_approval':
      return OUTBOX_TRANSITIONS.pending_approval;
    case 'approved':
      return OUTBOX_TRANSITIONS.approved;
    case 'dispatched':
      return OUTBOX_TRANSITIONS.dispatched;
    case 'rejected':
      return OUTBOX_TRANSITIONS.rejected;
    case 'cancelled':
      return OUTBOX_TRANSITIONS.cancelled;
    default:
      return assertNever(from, 'OutboxState');
  }
}

export function isTerminalOutboxState(state: OutboxState): state is OutboxTerminalState {
  return allowedOutboxTransitions(state).length === 0;
}

export function canTransitionOutbox(from: OutboxState, to: OutboxState): boolean {
  return allowedOutboxTransitions(from).includes(to);
}

export function transitionOutbox(
  from: OutboxState,
  to: OutboxState,
): StateTransitionResult<OutboxState> {
  const allowed = allowedOutboxTransitions(from);
  if (allowed.includes(to)) {
    return { ok: true, from, to, state: to };
  }
  const allowedDesc = allowed.length > 0 ? allowed.join(', ') : 'none (terminal)';
  return {
    ok: false,
    from,
    to,
    error: `Illegal OutboxState transition: ${from} -> ${to} (allowed: ${allowedDesc})`,
  };
}

/**
 * Compile-time checked transition: illegal `(from, to)` pairs fail typechecking via
 * `OutboxTransitionMap[From]`, and runtime checks guard against unchecked casts.
 */
export function assertTransitionOutbox<
  From extends OutboxState,
  To extends OutboxTransitionMap[From],
>(from: From, to: To): To {
  const result = transitionOutbox(from, to);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.state as To;
}

// --- 2. EnvelopeState ---

export const ENVELOPE_STATES = [
  'draft',
  'sent',
  'partially_signed',
  'completed',
  'voided',
  'declined',
] as const;

export type EnvelopeState = (typeof ENVELOPE_STATES)[number];
export type EnvelopeTerminalState = 'completed' | 'voided' | 'declined';

export interface EnvelopeTransitionMap {
  readonly draft: 'sent' | 'voided';
  readonly sent: 'partially_signed' | 'completed' | 'voided' | 'declined';
  readonly partially_signed: 'completed' | 'voided' | 'declined';
  readonly completed: never;
  readonly voided: never;
  readonly declined: never;
}

export const ENVELOPE_TRANSITIONS = {
  draft: ['sent', 'voided'],
  sent: ['partially_signed', 'completed', 'voided', 'declined'],
  partially_signed: ['completed', 'voided', 'declined'],
  completed: [],
  voided: [],
  declined: [],
} as const satisfies Record<EnvelopeState, readonly EnvelopeState[]>;

export function parseEnvelopeState(input: unknown): ParseResult<EnvelopeState> {
  if (typeof input === 'string' && (ENVELOPE_STATES as readonly string[]).includes(input)) {
    return ok(input as EnvelopeState);
  }
  return fail(`Unknown EnvelopeState: ${String(input)}`);
}

export function allowedEnvelopeTransitions(from: EnvelopeState): readonly EnvelopeState[] {
  switch (from) {
    case 'draft':
      return ENVELOPE_TRANSITIONS.draft;
    case 'sent':
      return ENVELOPE_TRANSITIONS.sent;
    case 'partially_signed':
      return ENVELOPE_TRANSITIONS.partially_signed;
    case 'completed':
      return ENVELOPE_TRANSITIONS.completed;
    case 'voided':
      return ENVELOPE_TRANSITIONS.voided;
    case 'declined':
      return ENVELOPE_TRANSITIONS.declined;
    default:
      return assertNever(from, 'EnvelopeState');
  }
}

export function isTerminalEnvelopeState(state: EnvelopeState): state is EnvelopeTerminalState {
  return allowedEnvelopeTransitions(state).length === 0;
}

export function canTransitionEnvelope(from: EnvelopeState, to: EnvelopeState): boolean {
  return allowedEnvelopeTransitions(from).includes(to);
}

export function transitionEnvelope(
  from: EnvelopeState,
  to: EnvelopeState,
): StateTransitionResult<EnvelopeState> {
  const allowed = allowedEnvelopeTransitions(from);
  if (allowed.includes(to)) {
    return { ok: true, from, to, state: to };
  }
  const allowedDesc = allowed.length > 0 ? allowed.join(', ') : 'none (terminal)';
  return {
    ok: false,
    from,
    to,
    error: `Illegal EnvelopeState transition: ${from} -> ${to} (allowed: ${allowedDesc})`,
  };
}

export function assertTransitionEnvelope<
  From extends EnvelopeState,
  To extends EnvelopeTransitionMap[From],
>(from: From, to: To): To {
  const result = transitionEnvelope(from, to);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.state as To;
}

// --- 3. BookingLifecycleState ---

export const BOOKING_LIFECYCLE_STATES = [
  'held',
  'confirmed',
  'rescheduled',
  'cancelled',
  'expired',
] as const;

export type BookingLifecycleState = (typeof BOOKING_LIFECYCLE_STATES)[number];
export type BookingLifecycleTerminalState = 'cancelled' | 'expired';

export interface BookingLifecycleTransitionMap {
  readonly held: 'confirmed' | 'expired';
  readonly confirmed: 'rescheduled' | 'cancelled';
  readonly rescheduled: 'rescheduled' | 'cancelled';
  readonly cancelled: never;
  readonly expired: never;
}

export const BOOKING_LIFECYCLE_TRANSITIONS = {
  held: ['confirmed', 'expired'],
  confirmed: ['rescheduled', 'cancelled'],
  rescheduled: ['rescheduled', 'cancelled'],
  cancelled: [],
  expired: [],
} as const satisfies Record<BookingLifecycleState, readonly BookingLifecycleState[]>;

export function parseBookingLifecycleState(input: unknown): ParseResult<BookingLifecycleState> {
  if (
    typeof input === 'string' &&
    (BOOKING_LIFECYCLE_STATES as readonly string[]).includes(input)
  ) {
    return ok(input as BookingLifecycleState);
  }
  return fail(`Unknown BookingLifecycleState: ${String(input)}`);
}

export function allowedBookingLifecycleTransitions(
  from: BookingLifecycleState,
): readonly BookingLifecycleState[] {
  switch (from) {
    case 'held':
      return BOOKING_LIFECYCLE_TRANSITIONS.held;
    case 'confirmed':
      return BOOKING_LIFECYCLE_TRANSITIONS.confirmed;
    case 'rescheduled':
      return BOOKING_LIFECYCLE_TRANSITIONS.rescheduled;
    case 'cancelled':
      return BOOKING_LIFECYCLE_TRANSITIONS.cancelled;
    case 'expired':
      return BOOKING_LIFECYCLE_TRANSITIONS.expired;
    default:
      return assertNever(from, 'BookingLifecycleState');
  }
}

export function isTerminalBookingLifecycleState(
  state: BookingLifecycleState,
): state is BookingLifecycleTerminalState {
  return allowedBookingLifecycleTransitions(state).length === 0;
}

export function canTransitionBookingLifecycle(
  from: BookingLifecycleState,
  to: BookingLifecycleState,
): boolean {
  return allowedBookingLifecycleTransitions(from).includes(to);
}

export function transitionBookingLifecycle(
  from: BookingLifecycleState,
  to: BookingLifecycleState,
): StateTransitionResult<BookingLifecycleState> {
  const allowed = allowedBookingLifecycleTransitions(from);
  if (allowed.includes(to)) {
    return { ok: true, from, to, state: to };
  }
  const allowedDesc = allowed.length > 0 ? allowed.join(', ') : 'none (terminal)';
  return {
    ok: false,
    from,
    to,
    error: `Illegal BookingLifecycleState transition: ${from} -> ${to} (allowed: ${allowedDesc})`,
  };
}

export function assertTransitionBookingLifecycle<
  From extends BookingLifecycleState,
  To extends BookingLifecycleTransitionMap[From],
>(from: From, to: To): To {
  const result = transitionBookingLifecycle(from, to);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.state as To;
}

// --- 4. CircuitBreakerState ---

export const CIRCUIT_BREAKER_STATES = ['closed', 'open', 'half_open'] as const;

export type CircuitBreakerState = (typeof CIRCUIT_BREAKER_STATES)[number];

export interface CircuitBreakerTransitionMap {
  readonly closed: 'open';
  readonly open: 'half_open';
  readonly half_open: 'closed' | 'open';
}

export const CIRCUIT_BREAKER_TRANSITIONS = {
  closed: ['open'],
  open: ['half_open'],
  half_open: ['closed', 'open'],
} as const satisfies Record<CircuitBreakerState, readonly CircuitBreakerState[]>;

export function parseCircuitBreakerState(input: unknown): ParseResult<CircuitBreakerState> {
  if (typeof input === 'string' && (CIRCUIT_BREAKER_STATES as readonly string[]).includes(input)) {
    return ok(input as CircuitBreakerState);
  }
  return fail(`Unknown CircuitBreakerState: ${String(input)}`);
}

export function allowedCircuitBreakerTransitions(
  from: CircuitBreakerState,
): readonly CircuitBreakerState[] {
  switch (from) {
    case 'closed':
      return CIRCUIT_BREAKER_TRANSITIONS.closed;
    case 'open':
      return CIRCUIT_BREAKER_TRANSITIONS.open;
    case 'half_open':
      return CIRCUIT_BREAKER_TRANSITIONS.half_open;
    default:
      return assertNever(from, 'CircuitBreakerState');
  }
}

export function canTransitionCircuitBreaker(
  from: CircuitBreakerState,
  to: CircuitBreakerState,
): boolean {
  return allowedCircuitBreakerTransitions(from).includes(to);
}

export function transitionCircuitBreaker(
  from: CircuitBreakerState,
  to: CircuitBreakerState,
): StateTransitionResult<CircuitBreakerState> {
  const allowed = allowedCircuitBreakerTransitions(from);
  if (allowed.includes(to)) {
    return { ok: true, from, to, state: to };
  }
  const allowedDesc = allowed.length > 0 ? allowed.join(', ') : 'none (terminal)';
  return {
    ok: false,
    from,
    to,
    error: `Illegal CircuitBreakerState transition: ${from} -> ${to} (allowed: ${allowedDesc})`,
  };
}

export function assertTransitionCircuitBreaker<
  From extends CircuitBreakerState,
  To extends CircuitBreakerTransitionMap[From],
>(from: From, to: To): To {
  const result = transitionCircuitBreaker(from, to);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.state as To;
}
