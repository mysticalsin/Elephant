import { constantTimeEqual, randomToken, sha256Hex } from '@vision/core';
import type {
  ActivityRecord,
  CampaignRecord,
  CompanyRecord,
  ContactRecord,
  LinkedinAccountRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { AppEnv, StaffUser } from '../types.js';
import {
  computeApprovalHash,
  computeApprovalScopeHash,
  evaluateHumanizer,
  scanTextForThreats,
} from './ai-engine.js';
import {
  appendAudit,
  DEFAULT_ELEPHANT_ORIGIN,
  deleteRecord,
  getRecord,
  listRecords,
  listRecordsWithMeta,
  newPrefixedId,
  nowIso,
  putRecord,
  randomChars,
  randomHex,
} from './store.js';

// ===========================================================================
// Constants & Token Security (`elbr_` long-lived Bearer tokens)
// ===========================================================================

export const BRIDGE_TOKEN_PREFIX = 'elbr_' as const;
const BRIDGE_TOKEN_REGEX = /^elbr_[A-Za-z0-9_-]{20,128}$/;
export const LEASE_DURATION_MS = 90_000;
export const HEARTBEAT_CONNECTED_WINDOW_MS = 120_000;
export const INVITE_NOTE_MAX_CHARS = 300;
export const DM_MAX_CHARS = 8_000;
export const DEFAULT_MAX_JOB_ATTEMPTS = 3;
const TRACKING_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export interface GeneratedBridgeToken {
  token: string;
  hash: string;
  prefix: string;
}

export interface LinkedinBridgeTokenRecord {
  id: string;
  tenant_id: string;
  user_id: string;
  user_email: string;
  token_prefix: string;
  token_hash: string;
  created_at: string;
  revoked_at: string | null;
  last_seen_at: string | null;
  extension_version: string | null;
  browser_agent: string | null;
}

export interface VerifiedBridgeTokenContext {
  tokenId: string;
  tenantId: string;
  userId: string;
  userEmail: string;
  tokenPrefix: string;
  extensionVersion: string | null;
  browserAgent: string | null;
}

/** Mints a long-lived `elbr_` token (32 random bytes -> 43-char base64url) and its SHA-256 hash. */
export async function generateBridgeToken(): Promise<GeneratedBridgeToken> {
  const token = `${BRIDGE_TOKEN_PREFIX}${randomToken(32)}`;
  const hash = await hashBridgeToken(token);
  const prefix = `${token.slice(0, 12)}...`;
  return { token, hash, prefix };
}

export async function hashBridgeToken(token: string): Promise<string> {
  return sha256Hex(token);
}

/** Extracts a syntactically valid `elbr_...` Bearer token from an Authorization header. */
export function extractBridgeBearerToken(authHeader: string | null | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  const raw = match?.[1];
  if (!raw || !BRIDGE_TOKEN_REGEX.test(raw)) return null;
  return raw;
}

/**
 * Verifies an `Authorization: Bearer elbr_...` header against SHA-256 digests stored in
 * `linkedin_tokens` using constant-time comparison, and updates `last_seen_at` + extension metadata.
 */
export async function verifyBridgeBearerToken(
  d1: D1Database,
  tenantId: string,
  authHeader: string | null | undefined,
  meta?: {
    extensionVersion?: string | null | undefined;
    browserAgent?: string | null | undefined;
    nowMs?: number | undefined;
  },
): Promise<VerifiedBridgeTokenContext | null> {
  const rawToken = extractBridgeBearerToken(authHeader);
  if (!rawToken) return null;

  const candidateHash = await hashBridgeToken(rawToken);
  const tokens = await listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens');

  let matched: LinkedinBridgeTokenRecord | null = null;
  for (const record of tokens) {
    if (record.revoked_at !== null) continue;
    if (constantTimeEqual(record.token_hash, candidateHash)) {
      matched = record;
    }
  }
  if (!matched) return null;

  const nowStr = nowIso(meta?.nowMs ?? Date.now());
  const nextExtVersion =
    meta?.extensionVersion && meta.extensionVersion.trim()
      ? meta.extensionVersion.trim().slice(0, 40)
      : matched.extension_version;
  const nextBrowserAgent =
    meta?.browserAgent && meta.browserAgent.trim()
      ? meta.browserAgent.trim().slice(0, 180)
      : matched.browser_agent;

  const updated: LinkedinBridgeTokenRecord = {
    ...matched,
    last_seen_at: nowStr,
    extension_version: nextExtVersion,
    browser_agent: nextBrowserAgent,
  };
  await putRecord(d1, tenantId, 'linkedin_tokens', matched.id, updated, {
    isSample: false,
    createdAt: matched.created_at,
    updatedAt: nowStr,
  });

  return {
    tokenId: matched.id,
    tenantId: matched.tenant_id,
    userId: matched.user_id,
    userEmail: matched.user_email,
    tokenPrefix: matched.token_prefix,
    extensionVersion: nextExtVersion,
    browserAgent: nextBrowserAgent,
  };
}

export function randomTrackingId(): string {
  return randomChars(TRACKING_ALPHABET, 16);
}

// ===========================================================================
// Domain Records (Policy, Config, Conversations, Messages, Candidates, Jobs)
// ===========================================================================

export interface CapturedQuery {
  queryId: string;
  variables: string[];
}

export type CapturedQueries = Record<string, CapturedQuery[]>;

export interface LinkedinBridgePolicy {
  daily_invite_limit: number;
  daily_dm_limit: number;
  weekly_invite_limit: number;
  daily_lookup_limit: number;
  quiet_hours_enabled: boolean;
  quiet_hours_start_utc: number;
  quiet_hours_end_utc: number;
  min_gap_seconds: number;
  paused: boolean;
  paused_reason: string | null;
  updated_at: string;
}

export interface LinkedinBridgeConfigRecord {
  id: string;
  tenant_id: string;
  paired: boolean;
  member_id: string | null;
  public_identifier: string | null;
  account_name: string | null;
  headline: string | null;
  mode: 'bridge' | 'assisted_manual';
  session_present: boolean;
  extension_version: string | null;
  browser_agent: string | null;
  last_heartbeat_at: string | null;
  last_seen_at: string | null;
  last_inbox_sync_at: string | null;
  identity_checked_at: string | null;
  backoff_until: string | null;
  last_error: string | null;
  last_error_at: string | null;
  captured_queries: CapturedQueries;
  policy: LinkedinBridgePolicy;
  pair_token_hash: string | null;
  pair_token_expires_at: string | null;
  updated_at: string;
}

export type LinkedinRelationship = 'connected' | 'pending' | 'none' | 'not_found' | 'unknown';

export interface LinkedinParticipant {
  member_id: string | null;
  public_identifier: string | null;
  name: string;
  headline: string | null;
  company: string | null;
  profile_url: string | null;
}

export interface LinkedinConversationRecord {
  id: string;
  tenant_id: string;
  conversation_urn: string;
  contact_id: string | null;
  candidate_id: string | null;
  participant_name: string;
  participant_headline: string | null;
  participant_company: string | null;
  participant_member_id: string | null;
  participant_public_id: string | null;
  participant_profile_url: string | null;
  relationship: LinkedinRelationship;
  participants: LinkedinParticipant[];
  unread: boolean;
  unread_count: number;
  last_message_preview: string | null;
  last_message_direction: 'inbound' | 'outbound' | null;
  last_message_sender: string | null;
  last_activity_at: string;
  needs_message_sync: boolean;
  messages_synced_at: string | null;
  fallback_triggered: boolean;
  fallback_note: string | null;
  created_at: string;
  updated_at: string;
}

export type LinkedinMessageKind = 'dm' | 'invite' | 'invite_fallback' | 'system';

export type LinkedinMessageDeliveryStatus =
  | 'delivered'
  | 'queued'
  | 'leased'
  | 'sent'
  | 'failed'
  | 'fallback_queued'
  | 'withdrawn';

export interface LinkedinMessageRecord {
  id: string;
  tenant_id: string;
  conversation_id: string;
  message_urn: string | null;
  sender_member_id: string | null;
  sender_name: string;
  direction: 'inbound' | 'outbound';
  kind: LinkedinMessageKind;
  body: string;
  delivery_status: LinkedinMessageDeliveryStatus;
  job_id: string | null;
  fallback_from_job_id: string | null;
  error_detail: string | null;
  sent_at: string;
  created_at: string;
}

export interface LinkedinCandidateRecord {
  id: string;
  tenant_id: string;
  public_identifier: string;
  member_id: string | null;
  full_name: string;
  headline: string | null;
  company_name: string | null;
  location: string | null;
  profile_url: string;
  photo_url: string | null;
  relationship: LinkedinRelationship;
  source: 'extension_clip' | 'profile_lookup' | 'conversation_sync' | 'workspace_seed';
  campaign_id: string | null;
  lawful_basis: 'legitimate_interest' | 'consent' | null;
  crm_contact_id: string | null;
  crm_company_id: string | null;
  summary_lines: string[];
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export type LinkedinJobOp =
  | 'send_dm'
  | 'send_invite'
  | 'read_profile'
  | 'sync_conversations'
  | 'sync_messages'
  | 'withdraw_invite'
  | 'resolve_identity';

export type LinkedinJobStatus =
  | 'queued'
  | 'leased'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'fallback_superseded';

export interface LinkedinBridgeJobRecord {
  id: string;
  tenant_id: string;
  op: LinkedinJobOp;
  status: LinkedinJobStatus;
  conversation_id: string | null;
  conversation_urn: string | null;
  message_id: string | null;
  outbox_id: string | null;
  candidate_id: string | null;
  contact_id: string | null;
  recipient_name: string | null;
  recipient_public_id: string | null;
  recipient_member_id: string | null;
  body_text: string | null;
  is_fallback: boolean;
  fallback_from_job_id: string | null;
  fallback_child_job_id: string | null;
  lease_id: string | null;
  leased_until: string | null;
  leased_by_token_id: string | null;
  attempts: number;
  max_attempts: number;
  outcome_kind: string | null;
  error_detail: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

// ===========================================================================
// Voyager Protocol Builders & Parsers (ported cleanly from Aria)
// ===========================================================================

export type BridgeHttpMethod = 'GET' | 'POST';

export interface LinkedInRequestSpec {
  method: BridgeHttpMethod;
  path: string;
  headers: Record<string, string>;
  body?: string | undefined;
}

export interface BridgeTask {
  id: string;
  op:
    | 'identity'
    | 'conversations'
    | 'messages'
    | 'resolveProfile'
    | 'send'
    | 'invite'
    | 'lookupContact';
  ref: string | null;
  leaseId?: string | null | undefined;
  request: LinkedInRequestSpec;
}

export const QUERY_ID_PATTERN = /^(messengerConversations|messengerMessages)\.[0-9a-f]{32}$/;

export const FALLBACK_QUERIES: Readonly<Record<'conversations' | 'messages', CapturedQuery>> = {
  conversations: {
    queryId: 'messengerConversations.f0873b936b43ed663997b215b2c28359',
    variables: ['mailboxUrn'],
  },
  messages: {
    queryId: 'messengerMessages.4088d03bc70c91c3fa68965cb42336de',
    variables: ['deliveredAt', 'conversationUrn', 'countBefore', 'countAfter'],
  },
};

export const PROFILE_CARD_DECORATION =
  'com.linkedin.voyager.dash.deco.identity.profile.WebTopCardCore-19';
export const INVITATION_DECORATION =
  'com.linkedin.voyager.dash.deco.relationships.InvitationCreationResultWithInvitee-2';
const GRAPHQL_PATH = '/voyager/api/voyagerMessagingGraphQL/graphql';
const GRAPHQL_HEADERS = {
  accept: 'application/graphql',
  'x-restli-protocol-version': '2.0.0',
};
const MESSAGES_PER_FETCH = 40;
const MEMBER_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const PROFILE_URN_RE = /urn:li:(?:fsd_profile|fs_miniProfile|fs_profile):([A-Za-z0-9_-]{1,120})/;
const CONVERSATION_URN_RE =
  /^urn:li:msg_conversation:\(urn:li:fsd_profile:[A-Za-z0-9_-]{1,120},[A-Za-z0-9+/=_-]{1,200}\)$/;

export function isMemberId(value: unknown): value is string {
  return typeof value === 'string' && MEMBER_ID_RE.test(value);
}

export function memberIdFromUrn(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return PROFILE_URN_RE.exec(value)?.[1] ?? null;
}

export function fsdProfileUrn(memberId: string): string {
  if (!isMemberId(memberId)) throw new Error('Invalid LinkedIn member id.');
  return `urn:li:fsd_profile:${memberId}`;
}

export function isConversationUrn(value: unknown): value is string {
  return typeof value === 'string' && CONVERSATION_URN_RE.test(value);
}

export function restliEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Extracts a LinkedIn public identifier (`jane-doe`) from a URL, `/in/...` path, or raw handle. */
export function extractPublicIdentifier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fromUrl = /linkedin\.com\/in\/([A-Za-z0-9%._-]{2,120})/i.exec(trimmed);
  if (fromUrl?.[1]) return fromUrl[1].replace(/\/+$/, '');
  const fromPath = /^\/?in\/([A-Za-z0-9%._-]{2,120})/i.exec(trimmed);
  if (fromPath?.[1]) return fromPath[1].replace(/\/+$/, '');
  const cleaned = trimmed.replace(/^@/, '').replace(/\/+$/, '');
  if (/^[A-Za-z0-9%._-]{2,120}$/.test(cleaned) && !cleaned.includes('://')) {
    return cleaned;
  }
  return null;
}

export function canonicalLinkedInProfileUrl(raw: string | null | undefined): string | null {
  const slug = extractPublicIdentifier(raw);
  if (!slug) return null;
  return `https://www.linkedin.com/in/${slug}`;
}

function sameVariableNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');
}

function capturedFor(captured: CapturedQueries | null | undefined, name: string): CapturedQuery[] {
  const list = captured?.[name];
  return Array.isArray(list)
    ? list.filter((q) => QUERY_ID_PATTERN.test(q.queryId) && Array.isArray(q.variables))
    : [];
}

function graphqlRequest(queryId: string, variables: [string, string][]): LinkedInRequestSpec {
  const vars = variables.map(([key, value]) => `${key}:${value}`).join(',');
  return {
    method: 'GET',
    path: `${GRAPHQL_PATH}?queryId=${queryId}&variables=(${vars})`,
    headers: { ...GRAPHQL_HEADERS },
  };
}

export function buildMeRequest(): LinkedInRequestSpec {
  return { method: 'GET', path: '/voyager/api/me', headers: { accept: 'application/json' } };
}

export function buildConversationsRequest(
  selfMemberId: string,
  captured?: CapturedQueries | null,
): LinkedInRequestSpec {
  const mailboxUrn = restliEncode(fsdProfileUrn(selfMemberId));
  const live = capturedFor(captured, 'messengerConversations').find((q) =>
    sameVariableNames(q.variables, ['mailboxUrn']),
  );
  return graphqlRequest((live ?? FALLBACK_QUERIES.conversations).queryId, [
    ['mailboxUrn', mailboxUrn],
  ]);
}

export function buildMessagesRequest(
  conversationUrn: string,
  captured?: CapturedQueries | null,
  nowMs: number = Date.now(),
): LinkedInRequestSpec {
  if (!isConversationUrn(conversationUrn)) throw new Error('Invalid conversation URN.');
  const values: Record<string, string> = {
    conversationUrn: restliEncode(conversationUrn),
    deliveredAt: String(Math.floor(nowMs)),
    countBefore: String(MESSAGES_PER_FETCH),
    countAfter: '0',
  };
  const candidates = [...capturedFor(captured, 'messengerMessages'), FALLBACK_QUERIES.messages];
  const query =
    candidates.find((q) => sameVariableNames(q.variables, ['conversationUrn'])) ??
    candidates.find((q) => sameVariableNames(q.variables, FALLBACK_QUERIES.messages.variables)) ??
    FALLBACK_QUERIES.messages;
  return graphqlRequest(
    query.queryId,
    query.variables.map((name) => [name, values[name] ?? '0']),
  );
}

export function buildProfileLookupRequest(identity: string): LinkedInRequestSpec {
  return {
    method: 'GET',
    path: `/voyager/api/identity/dash/profiles?q=memberIdentity&memberIdentity=${restliEncode(identity)}&decorationId=${PROFILE_CARD_DECORATION}`,
    headers: { accept: 'application/vnd.linkedin.normalized+json+2.1' },
  };
}

export function buildInvitationRequest(input: {
  recipientMemberId: string;
  note?: string | null | undefined;
}): LinkedInRequestSpec {
  const note = (input.note ?? '').trim();
  if (note.length > INVITE_NOTE_MAX_CHARS) {
    throw new Error(`Invitation note must be at most ${INVITE_NOTE_MAX_CHARS} characters.`);
  }
  const payload: Record<string, unknown> = {
    invitee: { inviteeUnion: { memberProfile: fsdProfileUrn(input.recipientMemberId) } },
  };
  if (note) payload.customMessage = note;
  return {
    method: 'POST',
    path: `/voyager/api/voyagerRelationshipsDashMemberRelationships?action=verifyQuotaAndCreateV2&decorationId=${INVITATION_DECORATION}`,
    headers: {
      accept: 'application/vnd.linkedin.normalized+json+2.1',
      'content-type': 'application/json',
      'x-restli-protocol-version': '2.0.0',
    },
    body: JSON.stringify(payload),
  };
}

export function buildSendMessageRequest(input: {
  selfMemberId: string;
  text: string;
  conversationUrn?: string | null | undefined;
  recipientMemberId?: string | null | undefined;
  originToken: string;
  trackingId: string;
}): LinkedInRequestSpec {
  if (!input.text.trim()) throw new Error('Message text must not be empty.');
  const conversationUrn = input.conversationUrn ?? null;
  const recipient = input.recipientMemberId ?? null;
  if ((conversationUrn === null) === (recipient === null)) {
    throw new Error('A message needs exactly one of conversationUrn or recipientMemberId.');
  }
  if (conversationUrn !== null && !isConversationUrn(conversationUrn)) {
    throw new Error('Invalid conversation URN.');
  }
  const message: Record<string, unknown> = {
    body: { attributes: [], text: input.text },
    renderContentUnions: [],
    originToken: input.originToken,
  };
  if (conversationUrn) message.conversationUrn = conversationUrn;
  const payload: Record<string, unknown> = {
    message,
    mailboxUrn: fsdProfileUrn(input.selfMemberId),
    trackingId: input.trackingId,
    dedupeByClientGeneratedToken: false,
  };
  if (recipient) payload.hostRecipientUrns = [fsdProfileUrn(recipient)];
  return {
    method: 'POST',
    path: '/voyager/api/voyagerMessagingDashMessengerMessages?action=createMessage',
    headers: {
      accept: 'application/json',
      'content-type': 'text/plain;charset=UTF-8',
      'x-restli-protocol-version': '2.0.0',
    },
    body: JSON.stringify(payload),
  };
}

export function mergeCapturedQueries(
  known: CapturedQueries | null | undefined,
  reported: unknown,
): CapturedQueries {
  const out: CapturedQueries = {};
  const queryNames = ['messengerConversations', 'messengerMessages'] as const;
  for (const name of queryNames) {
    const incoming =
      reported &&
      typeof reported === 'object' &&
      Array.isArray((reported as Record<string, unknown>)[name])
        ? ((reported as Record<string, unknown>)[name] as unknown[])
        : [];
    const merged: CapturedQuery[] = [];
    for (const raw of [...incoming, ...(known?.[name] ?? [])]) {
      if (!raw || typeof raw !== 'object') continue;
      const { queryId, variables } = raw as { queryId?: unknown; variables?: unknown };
      if (
        typeof queryId !== 'string' ||
        !QUERY_ID_PATTERN.test(queryId) ||
        !queryId.startsWith(`${name}.`)
      ) {
        continue;
      }
      if (!Array.isArray(variables) || variables.length > 8) continue;
      if (!variables.every((v) => typeof v === 'string' && /^[A-Za-z]{1,40}$/.test(v))) continue;
      const key = `${queryId}|${[...variables].sort().join(',')}`;
      if (merged.some((q) => `${q.queryId}|${[...q.variables].sort().join(',')}` === key)) {
        continue;
      }
      merged.push({ queryId, variables: [...variables] });
      if (merged.length >= 6) break;
    }
    if (merged.length > 0) out[name] = merged;
  }
  return out;
}

// ===========================================================================
// Voyager EntityIndex & Parsers (`parseVoyagerProfile`, `parseVoyagerConversations`)
// ===========================================================================

type JsonObj = Record<string, unknown>;

function isObj(value: unknown): value is JsonObj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (isObj(value) && typeof value.text === 'string') return value.text;
  return null;
}

function validTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isObj(value) && Array.isArray(value.elements)) return value.elements;
  return [];
}

function pickDefined(incoming: JsonObj, known: JsonObj): JsonObj {
  const out: JsonObj = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value !== undefined && value !== null && (known[key] === undefined || known[key] === null)) {
      out[key] = value;
    }
  }
  return out;
}

class EntityIndex {
  private readonly byUrn = new Map<string, JsonObj>();

  constructor(root: unknown) {
    this.walk(root, 0);
  }

  private walk(value: unknown, depth: number): void {
    if (depth > 48) return;
    if (Array.isArray(value)) {
      for (const item of value) this.walk(item, depth + 1);
      return;
    }
    if (!isObj(value)) return;
    const urn = nonEmpty(value.entityUrn);
    if (urn) {
      const known = this.byUrn.get(urn);
      this.byUrn.set(urn, known ? { ...value, ...known, ...pickDefined(value, known) } : value);
    }
    for (const child of Object.values(value)) this.walk(child, depth + 1);
  }

  get(urn: string): JsonObj | undefined {
    return this.byUrn.get(urn);
  }

  entitiesOfType(prefix: string): JsonObj[] {
    return [...this.byUrn.entries()]
      .filter(([urn]) => urn.startsWith(prefix))
      .map(([, entity]) => entity);
  }

  field(obj: unknown, key: string): unknown {
    if (!isObj(obj)) return undefined;
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
    const ref = obj[`*${key}`];
    if (typeof ref === 'string') return this.byUrn.get(ref) ?? ref;
    if (Array.isArray(ref)) {
      return ref.map((r) => (typeof r === 'string' ? (this.byUrn.get(r) ?? r) : r));
    }
    return undefined;
  }
}

export interface ParsedVoyagerProfile {
  member_id: string | null;
  public_identifier: string | null;
  full_name: string;
  headline: string | null;
  company: string | null;
  location: string | null;
  profile_url: string | null;
  photo_url: string | null;
  relationship: LinkedinRelationship;
  summary_lines: string[];
}

export interface ParsedVoyagerMessage {
  urn: string;
  conversation_urn: string;
  sender_member_id: string | null;
  sender_name: string;
  direction: 'inbound' | 'outbound';
  body: string;
  sent_at_ms: number;
}

export interface ParsedVoyagerConversation {
  urn: string;
  title: string | null;
  last_activity_at_ms: number | null;
  unread: boolean;
  participants: LinkedinParticipant[];
  messages: ParsedVoyagerMessage[];
}

function inferCompanyFromHeadline(headline: string | null): string | null {
  if (!headline) return null;
  const atMatch = /\b(?:at|@)\s+([A-Z][A-Za-z0-9&.,' -]{1,60})$/.exec(headline.trim());
  if (atMatch?.[1]) return atMatch[1].trim();
  const pipeParts = headline.split(/[|·]/).map((p) => p.trim());
  if (pipeParts.length >= 2) {
    const second = pipeParts[1];
    if (second && second.length <= 60) {
      const cleaned = second.replace(/^(?:at|@)\s+/i, '').trim();
      if (cleaned) return cleaned;
    }
  }
  return null;
}

function relationshipFromIndex(index: EntityIndex, memberId: string): LinkedinRelationship {
  const entity = index.get(`urn:li:fsd_memberRelationship:${memberId}`);
  if (!entity) return 'unknown';
  const union = index.field(entity, 'memberRelationshipUnion');
  if (isObj(union) && index.field(union, 'connection')) return 'connected';
  const none = isObj(union) ? index.field(union, 'noConnection') : undefined;
  if (isObj(none) && none.memberDistance === 'DISTANCE_1') return 'connected';
  const invitationUnion = isObj(none) ? index.field(none, 'invitationUnion') : undefined;
  const data = index.field(entity, 'memberRelationshipData');
  if (
    (isObj(invitationUnion) && index.field(invitationUnion, 'invitation')) ||
    (isObj(data) && index.field(data, 'invitation'))
  ) {
    return 'pending';
  }
  if (isObj(invitationUnion) && 'noInvitation' in invitationUnion) return 'none';
  return isObj(union) ? 'none' : 'unknown';
}

function parseNameFromTitle(title: string | null): string | null {
  if (!title) return null;
  const cleaned = title.replace(/^\(\d+\+?\)\s*/, '');
  const parts = cleaned
    .split(/\s+[|-]\s+/)
    .map((p) => p.trim())
    .filter(
      (p) =>
        p.length > 0 &&
        !/^(?:linkedin|experience|education|skills|activity)$/i.test(p),
    );
  return parts[0] ?? null;
}

function safeLinkedInPhotoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^https:\/\/media\.licdn\.com\//i.test(trimmed)) return trimmed.slice(0, 2000);
  return null;
}

/**
 * Parses either a raw LinkedIn Voyager JSON response (`/voyager/api/me` or
 * `/voyager/api/identity/dash/profiles`) OR a normalized extension page/clip payload.
 */
export function parseVoyagerProfile(
  payload: unknown,
  fallbackIdentity?: string | null,
): ParsedVoyagerProfile | null {
  if (!isObj(payload)) return null;

  // 1. Try Voyager normalized/nested JSON (`urn:li:fsd_profile:` or `urn:li:fs_miniProfile:`)
  const index = new EntityIndex(payload);
  const root = isObj(payload.data) ? payload.data : payload;

  // 1a. `/voyager/api/me` shape (`miniProfile`)
  const miniCandidate =
    index.field(root, 'miniProfile') ?? index.entitiesOfType('urn:li:fs_miniProfile:')[0];
  if (isObj(miniCandidate)) {
    const memberId =
      memberIdFromUrn(miniCandidate.dashEntityUrn) ?? memberIdFromUrn(miniCandidate.entityUrn);
    if (memberId) {
      const fullName = [nonEmpty(miniCandidate.firstName), nonEmpty(miniCandidate.lastName)]
        .filter(Boolean)
        .join(' ')
        .trim();
      const pubId = nonEmpty(miniCandidate.publicIdentifier);
      const headline = nonEmpty(miniCandidate.occupation) ?? nonEmpty(textOf(miniCandidate.headline));
      return {
        member_id: memberId,
        public_identifier: pubId,
        full_name: fullName || pubId || memberId,
        headline,
        company: inferCompanyFromHeadline(headline),
        location: null,
        profile_url: pubId ? `https://www.linkedin.com/in/${pubId}` : null,
        photo_url: null,
        relationship: 'connected',
        summary_lines: [],
      };
    }
  }

  // 1b. `/voyager/api/identity/dash/profiles` WebTopCardCore shape
  const listed = isObj(root)
    ? [...asList(index.field(root, 'elements')), ...asList(root['*elements'])]
    : [];
  const subjectUrn = listed
    .map((item) => (typeof item === 'string' ? item : isObj(item) ? item.entityUrn : null))
    .find((urn): urn is string => typeof urn === 'string' && urn.startsWith('urn:li:fsd_profile:'));
  const profiles = index.entitiesOfType('urn:li:fsd_profile:');
  const wanted = (fallbackIdentity ?? '').toLowerCase();
  const subject =
    (subjectUrn ? (index.get(subjectUrn) ?? { entityUrn: subjectUrn }) : undefined) ??
    (wanted
      ? profiles.find(
          (p) => typeof p.publicIdentifier === 'string' && p.publicIdentifier.toLowerCase() === wanted,
        )
      : undefined) ??
    (fallbackIdentity
      ? profiles.find((p) => memberIdFromUrn(p.entityUrn) === fallbackIdentity)
      : undefined) ??
    (profiles.length === 1 ? profiles[0] : undefined);

  if (subject) {
    const memberId = memberIdFromUrn(subject.entityUrn);
    if (memberId) {
      const fullName = [nonEmpty(subject.firstName), nonEmpty(subject.lastName)]
        .filter(Boolean)
        .join(' ')
        .trim();
      const pubId = nonEmpty(subject.publicIdentifier) ?? extractPublicIdentifier(fallbackIdentity);
      const headline = nonEmpty(textOf(subject.headline));
      const company =
        nonEmpty(subject.companyName) ??
        nonEmpty(textOf(subject.company)) ??
        inferCompanyFromHeadline(headline);
      const location =
        nonEmpty(subject.locationName) ??
        nonEmpty(textOf(subject.geoLocationName)) ??
        null;
      return {
        member_id: memberId,
        public_identifier: pubId,
        full_name: fullName || pubId || memberId,
        headline,
        company,
        location,
        profile_url: pubId ? `https://www.linkedin.com/in/${pubId}` : null,
        photo_url: safeLinkedInPhotoUrl(subject.photoUrl),
        relationship: relationshipFromIndex(index, memberId),
        summary_lines: [],
      };
    }
  }

  // 2. Normalized extension / clipped page payload
  const rawUrl =
    nonEmpty(payload.profile_url) ?? nonEmpty(payload.profileUrl) ?? nonEmpty(payload.url);
  const pubId =
    extractPublicIdentifier(nonEmpty(payload.public_identifier)) ??
    extractPublicIdentifier(nonEmpty(payload.publicIdentifier)) ??
    extractPublicIdentifier(rawUrl) ??
    extractPublicIdentifier(fallbackIdentity);
  const rawLines = Array.isArray(payload.lines)
    ? payload.lines
        .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
        .map((l) => l.trim().slice(0, 400))
        .slice(0, 60)
    : [];
  const rawName =
    nonEmpty(payload.full_name) ??
    nonEmpty(payload.fullName) ??
    nonEmpty(payload.name) ??
    parseNameFromTitle(nonEmpty(payload.title));
  if (!rawName && !pubId) return null;

  const inferredHeadline =
    nonEmpty(payload.headline) ??
    rawLines.find(
      (line) =>
        line !== rawName &&
        line.length >= 6 &&
        line.length <= 220 &&
        !/^(?:1st|2nd|3rd|connect|message|follow|more|about|experience|contact info)$/i.test(line),
    ) ??
    null;
  const company =
    nonEmpty(payload.company) ??
    nonEmpty(payload.company_name) ??
    inferCompanyFromHeadline(inferredHeadline);
  const memberId =
    nonEmpty(payload.member_id) ??
    nonEmpty(payload.memberId) ??
    memberIdFromUrn(payload.member_urn) ??
    memberIdFromUrn(payload.entityUrn);
  const relRaw = nonEmpty(payload.relationship);
  const relationship: LinkedinRelationship =
    relRaw === 'connected' ||
    relRaw === 'pending' ||
    relRaw === 'none' ||
    relRaw === 'not_found'
      ? relRaw
      : 'unknown';

  const fallbackName = pubId
    ? pubId
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')
    : 'LinkedIn Member';

  return {
    member_id: memberId,
    public_identifier: pubId,
    full_name: rawName ?? fallbackName,
    headline: inferredHeadline,
    company,
    location: nonEmpty(payload.location),
    profile_url: canonicalLinkedInProfileUrl(rawUrl ?? pubId),
    photo_url: safeLinkedInPhotoUrl(payload.photo ?? payload.photo_url ?? payload.photoUrl),
    relationship,
    summary_lines: rawLines.slice(0, 20),
  };
}

function parseParticipantFromIndex(index: EntityIndex, raw: unknown): LinkedinParticipant | null {
  const entity = typeof raw === 'string' ? (index.get(raw) ?? { entityUrn: raw }) : raw;
  if (!isObj(entity)) return null;
  const memberId =
    memberIdFromUrn(entity.hostIdentityUrn) ??
    memberIdFromUrn(entity.entityUrn) ??
    memberIdFromUrn(entity.backendUrn) ??
    nonEmpty(entity.member_id);
  const type = index.field(entity, 'participantType');
  const member = isObj(type) ? index.field(type, 'member') : undefined;
  const org = isObj(type) ? index.field(type, 'organization') : undefined;
  if (isObj(member)) {
    const name = [textOf(member.firstName), textOf(member.lastName)]
      .filter(Boolean)
      .join(' ')
      .trim();
    const profileUrl = nonEmpty(member.profileUrl);
    const headline = nonEmpty(textOf(member.headline));
    return {
      member_id: memberId,
      public_identifier: extractPublicIdentifier(profileUrl),
      name: name || 'LinkedIn Member',
      headline,
      company: inferCompanyFromHeadline(headline),
      profile_url: profileUrl,
    };
  }
  if (isObj(org)) {
    return {
      member_id: memberId,
      public_identifier: null,
      name: nonEmpty(textOf(org.name)) ?? 'LinkedIn Organization',
      headline: null,
      company: nonEmpty(textOf(org.name)),
      profile_url: nonEmpty(org.pageUrl),
    };
  }
  if (nonEmpty(entity.name)) {
    const profileUrl = nonEmpty(entity.profile_url) ?? nonEmpty(entity.profileUrl);
    const headline = nonEmpty(entity.headline);
    return {
      member_id: memberId,
      public_identifier:
        nonEmpty(entity.public_identifier) ?? extractPublicIdentifier(profileUrl),
      name: nonEmpty(entity.name) ?? 'LinkedIn Member',
      headline,
      company: nonEmpty(entity.company) ?? inferCompanyFromHeadline(headline),
      profile_url: profileUrl,
    };
  }
  return memberId
    ? {
        member_id: memberId,
        public_identifier: null,
        name: 'LinkedIn Member',
        headline: null,
        company: null,
        profile_url: null,
      }
    : null;
}

function describeVoyagerMessageBody(index: EntityIndex, message: JsonObj): string {
  const text = textOf(index.field(message, 'body'));
  if (message.messageBodyRenderFormat === 'RECALLED') return '[message deleted]';
  if (text && text.trim()) return text.trim().slice(0, DM_MAX_CHARS);
  const parts: string[] = [];
  for (const content of asList(index.field(message, 'renderContent'))) {
    if (!isObj(content)) continue;
    const file = content.file;
    if (isObj(file)) parts.push(`[file: ${nonEmpty(file.name) ?? 'attachment'}]`);
    else if (content.vectorImage) parts.push('[image]');
    else if (content.video) parts.push('[video]');
    else if (content.audio) parts.push('[voice message]');
    else if (content.externalMedia) parts.push('[GIF]');
    else if (content.forwardedMessageContent) parts.push('[forwarded message]');
    else if (content.hostUrnData) parts.push('[shared post]');
    else if (!content.repliedMessageContent) parts.push('[attachment]');
  }
  return parts.join(' ');
}

function conversationUrnOfMessage(index: EntityIndex, message: JsonObj): string | null {
  const conv = index.field(message, 'conversation');
  const candidates = [isObj(conv) ? conv.entityUrn : conv, message.conversationUrn];
  for (const candidate of candidates) {
    if (isConversationUrn(candidate)) return candidate;
  }
  return null;
}

function parseVoyagerMessageEntity(
  index: EntityIndex,
  raw: unknown,
  selfMemberId: string,
  fallbackConversationUrn: string | null,
): ParsedVoyagerMessage | null {
  const message = typeof raw === 'string' ? index.get(raw) : raw;
  if (!isObj(message)) return null;
  const urn = nonEmpty(message.entityUrn) ?? nonEmpty(message.urn);
  if (!urn || !urn.startsWith('urn:li:msg_message:')) return null;
  const sentAtMs = validTimestamp(message.deliveredAt) ?? validTimestamp(message.createdAt);
  const conversationUrn = conversationUrnOfMessage(index, message) ?? fallbackConversationUrn;
  if (sentAtMs === null || !conversationUrn) return null;
  const sender = parseParticipantFromIndex(index, index.field(message, 'sender'));
  const body = describeVoyagerMessageBody(index, message);
  return {
    urn,
    conversation_urn: conversationUrn,
    sender_member_id: sender?.member_id ?? null,
    sender_name: sender?.name ?? 'LinkedIn Member',
    direction:
      sender?.member_id && selfMemberId && sender.member_id === selfMemberId
        ? 'outbound'
        : 'inbound',
    body,
    sent_at_ms: sentAtMs,
  };
}

/**
 * Parses either a raw Voyager `messengerConversations` payload OR an already-normalized
 * extension `{ conversations: [...] }` payload.
 */
export function parseVoyagerConversations(
  payload: unknown,
  selfMemberId: string,
): ParsedVoyagerConversation[] {
  const index = new EntityIndex(payload);
  const out: ParsedVoyagerConversation[] = [];

  for (const conv of index.entitiesOfType('urn:li:msg_conversation:')) {
    const urn = nonEmpty(conv.entityUrn);
    if (!urn || !isConversationUrn(urn)) continue;
    const rawParticipants = asList(index.field(conv, 'conversationParticipants'));
    const lastActivityAtMs = validTimestamp(conv.lastActivityAt);
    if (rawParticipants.length === 0 && lastActivityAtMs === null) continue;
    const participants = rawParticipants
      .map((p) => parseParticipantFromIndex(index, p))
      .filter(
        (p): p is LinkedinParticipant =>
          p !== null && (!selfMemberId || p.member_id !== selfMemberId),
      );
    const messages = asList(index.field(conv, 'messages'))
      .map((m) => parseVoyagerMessageEntity(index, m, selfMemberId, urn))
      .filter((m): m is ParsedVoyagerMessage => m !== null)
      .sort((a, b) => a.sent_at_ms - b.sent_at_ms);
    const unreadCount = typeof conv.unreadCount === 'number' ? conv.unreadCount : 0;
    out.push({
      urn,
      title: nonEmpty(textOf(conv.title)),
      last_activity_at_ms: lastActivityAtMs,
      unread: conv.read === false || unreadCount > 0,
      participants,
      messages,
    });
  }

  if (out.length > 0) {
    return out.sort((a, b) => (b.last_activity_at_ms ?? 0) - (a.last_activity_at_ms ?? 0));
  }

  // Fallback for already-normalized conversation arrays from extension
  const rawList = Array.isArray(payload)
    ? payload
    : isObj(payload) && Array.isArray(payload.conversations)
      ? payload.conversations
      : [];
  for (const item of rawList) {
    if (!isObj(item)) continue;
    const urn = nonEmpty(item.conversation_urn) ?? nonEmpty(item.urn);
    if (!urn) continue;
    const rawParts = Array.isArray(item.participants) ? item.participants : [];
    const participants = rawParts
      .map((p) => parseParticipantFromIndex(index, p))
      .filter((p): p is LinkedinParticipant => p !== null);
    const rawMsgs = Array.isArray(item.messages) ? item.messages : [];
    const messages: ParsedVoyagerMessage[] = [];
    for (const m of rawMsgs) {
      if (!isObj(m)) continue;
      const body = nonEmpty(m.body);
      if (!body) continue;
      messages.push({
        urn: nonEmpty(m.urn) ?? nonEmpty(m.message_urn) ?? `urn:li:msg_message:${newPrefixedId('m')}`,
        conversation_urn: urn,
        sender_member_id: nonEmpty(m.sender_member_id),
        sender_name: nonEmpty(m.sender_name) ?? 'LinkedIn Member',
        direction: m.direction === 'outbound' ? 'outbound' : 'inbound',
        body: body.slice(0, DM_MAX_CHARS),
        sent_at_ms: validTimestamp(m.sent_at_ms ?? m.sent_at) ?? Date.now(),
      });
    }
    out.push({
      urn,
      title: nonEmpty(item.title),
      last_activity_at_ms: validTimestamp(item.last_activity_at_ms ?? item.last_activity_at),
      unread: item.unread === true,
      participants,
      messages: messages.sort((a, b) => a.sent_at_ms - b.sent_at_ms),
    });
  }

  return out.sort((a, b) => (b.last_activity_at_ms ?? 0) - (a.last_activity_at_ms ?? 0));
}

export function parseVoyagerMessages(
  payload: unknown,
  selfMemberId: string,
  conversationUrn: string,
): ParsedVoyagerMessage[] {
  const index = new EntityIndex(payload);
  const seen = new Set<string>();
  return index
    .entitiesOfType('urn:li:msg_message:')
    .map((m) => parseVoyagerMessageEntity(index, m, selfMemberId, conversationUrn))
    .filter((m): m is ParsedVoyagerMessage => m !== null && m.conversation_urn === conversationUrn)
    .filter((m) => {
      if (seen.has(m.urn)) return false;
      seen.add(m.urn);
      return true;
    })
    .sort((a, b) => a.sent_at_ms - b.sent_at_ms);
}

export function parseVoyagerSendResult(
  json: unknown,
  rawText: string,
): { messageUrn: string | null; conversationUrn: string | null; sentAtMs: number | null } {
  const index = new EntityIndex(json);
  const message = index.entitiesOfType('urn:li:msg_message:')[0];
  let conversationUrn = message ? conversationUrnOfMessage(index, message) : null;
  if (!conversationUrn) {
    const match =
      /urn:li:msg_conversation:\(urn:li:fsd_profile:[A-Za-z0-9_-]+,[A-Za-z0-9+/=_-]+\)/.exec(
        rawText,
      );
    conversationUrn = match?.[0] ?? null;
  }
  return {
    messageUrn: message ? nonEmpty(message.entityUrn) : null,
    conversationUrn,
    sentAtMs: message ? validTimestamp(message.deliveredAt) : null,
  };
}

export type ParsedInvitationOutcome =
  | { kind: 'sent'; invitationUrn: string | null }
  | { kind: 'already_pending'; detail: string }
  | { kind: 'already_connected'; detail: string }
  | { kind: 'quota'; detail: string }
  | { kind: 'refused'; detail: string };

export function parseVoyagerInvitationResult(status: number, body: string): ParsedInvitationOutcome {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
  const root = isObj(json) && isObj(json.data) ? json.data : isObj(json) ? json : {};
  const code = String(root.code ?? root.serviceErrorCode ?? '');
  const message = String(root.message ?? '');
  if (status >= 200 && status < 300) {
    const value = root.value;
    const urn = isObj(value) ? (value['*invitation'] ?? value.invitationUrn ?? value.entityUrn) : undefined;
    if (typeof urn === 'string') return { kind: 'sent', invitationUrn: urn };
    if (!code && !message) return { kind: 'sent', invitationUrn: null };
  }
  const text = `${code} ${message} ${body.slice(0, 240)}`.trim();
  const detail = text ? `LinkedIn: ${text}`.slice(0, 300) : `LinkedIn answered HTTP ${status}.`;
  if (/CANT_RESEND|ALREADY_INVITED|already (?:been )?invited|pending/i.test(text)) {
    return { kind: 'already_pending', detail };
  }
  if (/ALREADY_CONNECTED|already connected|FIRST_DEGREE/i.test(text)) {
    return { kind: 'already_connected', detail };
  }
  if (/QUOTA|LIMIT|too many|weekly/i.test(text)) {
    return { kind: 'quota', detail };
  }
  return { kind: 'refused', detail };
}

// ===========================================================================
// Voyager Outcome Classification & Automatic DM-to-Invite Fallback Planner
// ===========================================================================

export interface RelayedVoyagerAnswer {
  status: number;
  body: string;
  error?: string | null | undefined;
  finalUrl?: string | null | undefined;
}

export type ClassifiedVoyagerOutcome =
  | { kind: 'ok'; status: number; json: unknown }
  | { kind: 'not_connected'; status: number; code: string; detail: string }
  | { kind: 'session'; status: number; detail: string }
  | { kind: 'throttled'; status: number; detail: string }
  | { kind: 'challenge'; status: number; detail: string }
  | { kind: 'transport'; status: number; detail: string }
  | { kind: 'error'; status: number; detail: string };

const NOT_CONNECTED_RE =
  /NOT_CONNECTED|CANNOT_MESSAGE|NOT_FIRST_DEGREE|FIRST_DEGREE_CONNECTION|RECIPIENT_NOT_CONNECTED|MESSAGING_NOT_ALLOWED|not a (?:1st-degree )?connection/i;

function extractVoyagerErrorDetail(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as JsonObj;
    const msg =
      nonEmpty(parsed.message) ??
      (isObj(parsed.data) ? nonEmpty(parsed.data.message) : null) ??
      nonEmpty(parsed.code);
    return msg ? msg.slice(0, 240) : null;
  } catch {
    return null;
  }
}

export function extractGraphqlError(json: unknown): string | null {
  if (!isObj(json) || !Array.isArray(json.errors) || json.errors.length === 0) return null;
  const first = json.errors[0];
  if (isObj(first) && typeof first.message === 'string') return first.message.slice(0, 200);
  return 'LinkedIn GraphQL query returned an error.';
}

/** Classifies a relayed LinkedIn Voyager HTTP response into structured bridge outcomes. */
export function classifyVoyagerOutcome(answer: RelayedVoyagerAnswer): ClassifiedVoyagerOutcome {
  const { status, body } = answer;
  if (answer.error || status === 0) {
    return {
      kind: 'transport',
      status: 0,
      detail: (answer.error ?? 'LinkedIn could not be reached from the extension tab.').slice(0, 240),
    };
  }
  if (
    answer.finalUrl &&
    /linkedin\.com\/(?:checkpoint|authwall|login|uas\/login)/i.test(answer.finalUrl)
  ) {
    return {
      kind: 'challenge',
      status,
      detail: 'LinkedIn requested a sign-in or security check. Open linkedin.com in Chrome.',
    };
  }

  // Detect NOT_CONNECTED / CANNOT_MESSAGE on HTTP 403..422 BEFORE generic session/error handling
  if (status >= 403 && status <= 422 && NOT_CONNECTED_RE.test(body)) {
    const codeMatch = /(NOT_CONNECTED|CANNOT_MESSAGE|NOT_FIRST_DEGREE|FIRST_DEGREE_CONNECTION|MESSAGING_NOT_ALLOWED)/i.exec(
      body,
    );
    return {
      kind: 'not_connected',
      status,
      code: (codeMatch?.[1] ?? 'NOT_CONNECTED').toUpperCase(),
      detail:
        extractVoyagerErrorDetail(body) ??
        'Recipient is not a 1st-degree connection. Direct messages require an accepted invitation.',
    };
  }

  if (status === 401 || status === 403) {
    return {
      kind: 'session',
      status,
      detail: `LinkedIn rejected the browser session (HTTP ${status}). Re-open linkedin.com in Chrome.`,
    };
  }
  if (status === 429 || status === 999) {
    return {
      kind: 'throttled',
      status,
      detail: `LinkedIn asked to slow down (HTTP ${status}). Bridge entering safety backoff.`,
    };
  }
  if (status < 200 || status >= 300) {
    const msg = extractVoyagerErrorDetail(body);
    return {
      kind: 'error',
      status,
      detail: msg ? `LinkedIn: ${msg}` : `LinkedIn answered HTTP ${status}.`,
    };
  }

  try {
    const parsed = JSON.parse(body);
    return { kind: 'ok', status, json: parsed };
  } catch {
    if (/^\s*</.test(body)) {
      return {
        kind: 'challenge',
        status,
        detail: 'LinkedIn returned an HTML page instead of JSON (possible security checkpoint).',
      };
    }
    return {
      kind: 'error',
      status,
      detail: 'LinkedIn returned an unreadable response payload.',
    };
  }
}

export interface PlannedFallbackResult {
  shouldFallback: boolean;
  fallbackNote: string;
  reason: string;
}

/**
 * Truncates and cleans a DM into a <= 300-character personalized connection invite note
 * when LinkedIn rejects a DM with NOT_CONNECTED / CANNOT_MESSAGE / HTTP 403-422.
 */
export function buildCompactInviteNote(rawBody: string, recipientName?: string | null): string {
  const sanitized = rawBody
    .replace(/[\u2014\u2013]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  const firstName = (recipientName ?? '').trim().split(/\s+/)[0] || '';
  const base =
    sanitized ||
    (firstName
      ? `Hi ${firstName}, would love to connect here and share a quick note on your team's roadmap.`
      : 'Would love to connect here and share a concise note.');
  if (base.length <= INVITE_NOTE_MAX_CHARS) return base;
  const hardCut = base.slice(0, INVITE_NOTE_MAX_CHARS - 3);
  const lastSpace = hardCut.lastIndexOf(' ');
  const trimmed = lastSpace > 180 ? hardCut.slice(0, lastSpace) : hardCut;
  return `${trimmed.replace(/[.,;:\s]+$/, '')}...`;
}

/**
 * Decides whether a failed `send_dm` job should automatically fall back to a personalized
 * `send_invite` job (max 300 chars).
 */
export function planLinkedinFallback(input: {
  failedJob: LinkedinBridgeJobRecord;
  outcome: ClassifiedVoyagerOutcome;
}): PlannedFallbackResult {
  const { failedJob, outcome } = input;
  if (failedJob.op !== 'send_dm' || failedJob.is_fallback) {
    return { shouldFallback: false, fallbackNote: '', reason: 'Not an initial DM send job.' };
  }
  const qualifies =
    outcome.kind === 'not_connected' ||
    (outcome.kind === 'error' &&
      outcome.status >= 403 &&
      outcome.status <= 422 &&
      (NOT_CONNECTED_RE.test(outcome.detail) || outcome.status === 422));

  if (!qualifies) {
    return { shouldFallback: false, fallbackNote: '', reason: 'Outcome does not require invite fallback.' };
  }

  const fallbackNote = buildCompactInviteNote(failedJob.body_text ?? '', failedJob.recipient_name);
  const reason = `DM rejected (${outcome.kind === 'not_connected' ? outcome.code : `HTTP ${outcome.status}`}). Automatically queued a ${fallbackNote.length}-char personalized connection invite.`;
  return {
    shouldFallback: true,
    fallbackNote,
    reason,
  };
}

// ===========================================================================
// Policy Guard (`evaluateLinkedinPolicy`)
// ===========================================================================

export function defaultBridgePolicy(nowStr: string): LinkedinBridgePolicy {
  return {
    daily_invite_limit: 20,
    daily_dm_limit: 40,
    weekly_invite_limit: 80,
    daily_lookup_limit: 80,
    quiet_hours_enabled: false,
    quiet_hours_start_utc: 20,
    quiet_hours_end_utc: 8,
    min_gap_seconds: 60,
    paused: false,
    paused_reason: null,
    updated_at: nowStr,
  };
}

export async function getOrInitBridgeConfig(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<LinkedinBridgeConfigRecord> {
  const nowStr = nowIso(nowMs);
  const existing = await getRecord<Partial<LinkedinBridgeConfigRecord>>(
    d1,
    tenantId,
    'linkedin_bridge',
    'default',
  );
  const basePolicy = defaultBridgePolicy(nowStr);
  if (existing) {
    const merged: LinkedinBridgeConfigRecord = {
      id: 'default',
      tenant_id: tenantId,
      paired: existing.paired ?? false,
      member_id: existing.member_id ?? null,
      public_identifier: existing.public_identifier ?? null,
      account_name: existing.account_name ?? null,
      headline: existing.headline ?? null,
      mode: existing.mode === 'bridge' ? 'bridge' : 'assisted_manual',
      session_present: existing.session_present ?? false,
      extension_version: existing.extension_version ?? null,
      browser_agent: existing.browser_agent ?? null,
      last_heartbeat_at: existing.last_heartbeat_at ?? null,
      last_seen_at: existing.last_seen_at ?? existing.last_heartbeat_at ?? null,
      last_inbox_sync_at: existing.last_inbox_sync_at ?? null,
      identity_checked_at: existing.identity_checked_at ?? null,
      backoff_until: existing.backoff_until ?? null,
      last_error: existing.last_error ?? null,
      last_error_at: existing.last_error_at ?? null,
      captured_queries: existing.captured_queries ?? {},
      policy: {
        ...basePolicy,
        ...(existing.policy ?? {}),
      },
      pair_token_hash: existing.pair_token_hash ?? null,
      pair_token_expires_at: existing.pair_token_expires_at ?? null,
      updated_at: existing.updated_at ?? nowStr,
    };
    return merged;
  }

  const fresh: LinkedinBridgeConfigRecord = {
    id: 'default',
    tenant_id: tenantId,
    paired: false,
    member_id: null,
    public_identifier: null,
    account_name: null,
    headline: null,
    mode: 'assisted_manual',
    session_present: false,
    extension_version: null,
    browser_agent: null,
    last_heartbeat_at: null,
    last_seen_at: null,
    last_inbox_sync_at: null,
    identity_checked_at: null,
    backoff_until: null,
    last_error: null,
    last_error_at: null,
    captured_queries: {},
    policy: basePolicy,
    pair_token_hash: null,
    pair_token_expires_at: null,
    updated_at: nowStr,
  };
  await putRecord(d1, tenantId, 'linkedin_bridge', 'default', fresh, {
    isSample: false,
    createdAt: nowStr,
    updatedAt: nowStr,
  });
  return fresh;
}

export interface LinkedinUsageSnapshot {
  invites_today: number;
  invites_7d: number;
  dms_today: number;
  lookups_today: number;
  last_write_at_ms: number | null;
}

export async function computeLinkedinUsage(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<LinkedinUsageSnapshot> {
  const [jobs, liAccounts] = await Promise.all([
    listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
    listRecords<LinkedinAccountRecord>(d1, tenantId, 'linkedin_accounts'),
  ]);

  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;

  let invitesToday = 0;
  let invites7d = 0;
  let dmsToday = 0;
  let lookupsToday = 0;
  let lastWriteMs: number | null = null;

  for (const job of jobs) {
    const activeWrite = job.status === 'completed' || job.status === 'leased';
    const ts = Date.parse(job.completed_at ?? job.updated_at ?? job.created_at);
    if (!Number.isFinite(ts)) continue;
    if (job.op === 'send_invite' && activeWrite) {
      if (ts > weekAgo) invites7d += 1;
      if (ts > dayAgo) invitesToday += 1;
      if (lastWriteMs === null || ts > lastWriteMs) lastWriteMs = ts;
    } else if (job.op === 'send_dm' && activeWrite) {
      if (ts > dayAgo) dmsToday += 1;
      if (lastWriteMs === null || ts > lastWriteMs) lastWriteMs = ts;
    } else if (job.op === 'read_profile' && activeWrite && ts > dayAgo) {
      lookupsToday += 1;
    }
  }

  // Respect account-level counters as floor if higher (compatibility with existing outreach queue)
  const primaryLi = liAccounts[0];
  if (primaryLi) {
    invitesToday = Math.max(invitesToday, primaryLi.invites_today ?? 0);
    invites7d = Math.max(invites7d, primaryLi.invites_7d ?? 0);
    dmsToday = Math.max(dmsToday, primaryLi.dms_today ?? 0);
  }

  return {
    invites_today: invitesToday,
    invites_7d: invites7d,
    dms_today: dmsToday,
    lookups_today: lookupsToday,
    last_write_at_ms: lastWriteMs,
  };
}

export interface LinkedinPolicyEvaluation {
  allowed: boolean;
  reason:
    | 'ok'
    | 'paused'
    | 'backoff'
    | 'quiet_hours'
    | 'daily_invite_limit'
    | 'weekly_invite_limit'
    | 'daily_dm_limit'
    | 'daily_lookup_limit'
    | 'min_gap';
  detail: string;
  retry_at: string | null;
  usage: LinkedinUsageSnapshot;
  policy: LinkedinBridgePolicy;
}

function isInQuietHours(nowMs: number, startHourUtc: number, endHourUtc: number): boolean {
  const hour = new Date(nowMs).getUTCHours();
  if (startHourUtc === endHourUtc) return false;
  if (startHourUtc < endHourUtc) {
    return hour >= startHourUtc && hour < endHourUtc;
  }
  // Wraps across midnight UTC (e.g. 20 -> 8)
  return hour >= startHourUtc || hour < endHourUtc;
}

function nextQuietHoursOpenIso(nowMs: number, endHourUtc: number): string {
  const d = new Date(nowMs);
  d.setUTCMinutes(0, 0, 0);
  if (d.getUTCHours() >= endHourUtc) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  d.setUTCHours(endHourUtc);
  return d.toISOString();
}

/**
 * Enforces Aria's LinkedIn safety guardrails: emergency kill-switch (`paused`), backoff,
 * quiet hours, daily/weekly invite caps (default 20/day), daily DM cap (default 40/day),
 * and minimum spacing gap between writes.
 */
export function evaluateLinkedinPolicy(input: {
  policy: LinkedinBridgePolicy;
  usage: LinkedinUsageSnapshot;
  op: LinkedinJobOp;
  nowMs: number;
  backoffUntil?: string | null | undefined;
  enforceMinGap?: boolean | undefined;
}): LinkedinPolicyEvaluation {
  const { policy, usage, op, nowMs, backoffUntil, enforceMinGap = true } = input;

  if (policy.paused) {
    return {
      allowed: false,
      reason: 'paused',
      detail: policy.paused_reason || 'LinkedIn bridge is paused by emergency kill-switch.',
      retry_at: null,
      usage,
      policy,
    };
  }

  if (backoffUntil) {
    const backoffMs = Date.parse(backoffUntil);
    if (Number.isFinite(backoffMs) && backoffMs > nowMs) {
      return {
        allowed: false,
        reason: 'backoff',
        detail: 'Bridge is in safety backoff after a LinkedIn rate or session warning.',
        retry_at: backoffUntil,
        usage,
        policy,
      };
    }
  }

  const isOutboundWrite = op === 'send_dm' || op === 'send_invite';

  if (isOutboundWrite && policy.quiet_hours_enabled) {
    if (isInQuietHours(nowMs, policy.quiet_hours_start_utc, policy.quiet_hours_end_utc)) {
      return {
        allowed: false,
        reason: 'quiet_hours',
        detail: `Quiet hours active (${String(policy.quiet_hours_start_utc).padStart(2, '0')}:00 to ${String(policy.quiet_hours_end_utc).padStart(2, '0')}:00 UTC).`,
        retry_at: nextQuietHoursOpenIso(nowMs, policy.quiet_hours_end_utc),
        usage,
        policy,
      };
    }
  }

  if (op === 'send_invite') {
    if (usage.invites_today >= policy.daily_invite_limit) {
      return {
        allowed: false,
        reason: 'daily_invite_limit',
        detail: `Daily invite limit reached (${usage.invites_today}/${policy.daily_invite_limit}).`,
        retry_at: nowIso(nowMs + 60 * 60 * 1000),
        usage,
        policy,
      };
    }
    if (usage.invites_7d >= policy.weekly_invite_limit) {
      return {
        allowed: false,
        reason: 'weekly_invite_limit',
        detail: `Weekly invite limit reached (${usage.invites_7d}/${policy.weekly_invite_limit}).`,
        retry_at: nowIso(nowMs + 6 * 60 * 60 * 1000),
        usage,
        policy,
      };
    }
  }

  if (op === 'send_dm' && usage.dms_today >= policy.daily_dm_limit) {
    return {
      allowed: false,
      reason: 'daily_dm_limit',
      detail: `Daily DM limit reached (${usage.dms_today}/${policy.daily_dm_limit}).`,
      retry_at: nowIso(nowMs + 60 * 60 * 1000),
      usage,
      policy,
    };
  }

  if (op === 'read_profile' && usage.lookups_today >= policy.daily_lookup_limit) {
    return {
      allowed: false,
      reason: 'daily_lookup_limit',
      detail: `Daily profile lookup cap reached (${usage.lookups_today}/${policy.daily_lookup_limit}).`,
      retry_at: nowIso(nowMs + 60 * 60 * 1000),
      usage,
      policy,
    };
  }

  if (isOutboundWrite && enforceMinGap && usage.last_write_at_ms !== null) {
    const gapMs = Math.max(15, policy.min_gap_seconds) * 1000;
    const elapsed = nowMs - usage.last_write_at_ms;
    if (elapsed >= 0 && elapsed < gapMs) {
      return {
        allowed: false,
        reason: 'min_gap',
        detail: `Pacing gap active (${Math.ceil((gapMs - elapsed) / 1000)}s remaining).`,
        retry_at: nowIso(usage.last_write_at_ms + gapMs),
        usage,
        policy,
      };
    }
  }

  return {
    allowed: true,
    reason: 'ok',
    detail: 'Allowed by policy guardrails.',
    retry_at: null,
    usage,
    policy,
  };
}

// ===========================================================================
// CAS At-Most-Once Job Leasing (`claimNextBridgeJob`)
// ===========================================================================

async function recoverExpiredLeases(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<number> {
  const rows = await listRecordsWithMeta<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs');
  const nowStr = nowIso(nowMs);
  let recovered = 0;

  for (const row of rows) {
    const job = row.data;
    if (job.status !== 'leased') continue;
    const expiryMs = job.leased_until ? Date.parse(job.leased_until) : 0;
    if (Number.isFinite(expiryMs) && expiryMs > nowMs) continue;

    const exhausted = job.attempts >= job.max_attempts;
    const nextJob: LinkedinBridgeJobRecord = exhausted
      ? {
          ...job,
          status: 'failed',
          lease_id: null,
          leased_until: null,
          error_detail: 'Extension lease expired after maximum attempts.',
          updated_at: nowStr,
        }
      : {
          ...job,
          status: 'queued',
          lease_id: null,
          leased_until: null,
          error_detail: 'Previous extension lease expired after 90s; automatically requeued.',
          updated_at: nowStr,
        };

    const res = await d1
      .prepare(
        `UPDATE _gtm_edge_records
         SET data_json = ?, updated_at = ?
         WHERE tenant_id = ? AND collection = 'linkedin_jobs' AND id = ? AND updated_at = ?`,
      )
      .bind(JSON.stringify(nextJob), nowStr, tenantId, job.id, row.updatedAt)
      .run();

    if ((res.meta.changes ?? 0) === 1) {
      recovered += 1;
      if (job.message_id) {
        const msg = await getRecord<LinkedinMessageRecord>(
          d1,
          tenantId,
          'linkedin_messages',
          job.message_id,
        );
        if (msg) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_messages',
            msg.id,
            {
              ...msg,
              delivery_status: exhausted ? 'failed' : 'queued',
              error_detail: nextJob.error_detail,
            },
            { createdAt: msg.created_at, updatedAt: nowStr },
          );
        }
      }
    }
  }
  return recovered;
}

/**
 * Atomically leases at most 1 queued job (`queued -> leased`, `leased_until = now + 90_000`)
 * via SQLite CAS on `_gtm_edge_records` after recovering any expired leases.
 */
export async function claimNextBridgeJob(opts: {
  d1: D1Database;
  tenantId: string;
  tokenId: string;
  nowMs: number;
  config: LinkedinBridgeConfigRecord;
}): Promise<{ job: LinkedinBridgeJobRecord | null; blockedPolicy: LinkedinPolicyEvaluation | null }> {
  const { d1, tenantId, tokenId, nowMs, config } = opts;
  await recoverExpiredLeases(d1, tenantId, nowMs);

  const [rows, usage] = await Promise.all([
    listRecordsWithMeta<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
    computeLinkedinUsage(d1, tenantId, nowMs),
  ]);

  const queuedRows = rows
    .filter((row) => row.data.status === 'queued')
    .sort((a, b) => a.data.created_at.localeCompare(b.data.created_at));

  let firstBlocked: LinkedinPolicyEvaluation | null = null;
  const nowStr = nowIso(nowMs);
  const leaseUntilStr = nowIso(nowMs + LEASE_DURATION_MS);

  for (const row of queuedRows) {
    const candidate = row.data;
    const evaluation = evaluateLinkedinPolicy({
      policy: config.policy,
      usage,
      op: candidate.op,
      nowMs,
      backoffUntil: config.backoff_until,
      enforceMinGap: true,
    });
    if (!evaluation.allowed) {
      if (!firstBlocked) firstBlocked = evaluation;
      continue;
    }

    const leaseId = `lease_${randomHex(10)}`;
    const leasedJob: LinkedinBridgeJobRecord = {
      ...candidate,
      status: 'leased',
      lease_id: leaseId,
      leased_until: leaseUntilStr,
      leased_by_token_id: tokenId,
      attempts: candidate.attempts + 1,
      updated_at: nowStr,
    };

    // Atomic CAS: succeeds only if nobody modified this job row concurrently.
    const cas = await d1
      .prepare(
        `UPDATE _gtm_edge_records
         SET data_json = ?, updated_at = ?
         WHERE tenant_id = ? AND collection = 'linkedin_jobs' AND id = ? AND updated_at = ?`,
      )
      .bind(JSON.stringify(leasedJob), nowStr, tenantId, candidate.id, row.updatedAt)
      .run();

    if ((cas.meta.changes ?? 0) === 1) {
      if (leasedJob.message_id) {
        const msg = await getRecord<LinkedinMessageRecord>(
          d1,
          tenantId,
          'linkedin_messages',
          leasedJob.message_id,
        );
        if (msg) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_messages',
            msg.id,
            { ...msg, delivery_status: 'leased' },
            { createdAt: msg.created_at, updatedAt: nowStr },
          );
        }
      }
      return { job: leasedJob, blockedPolicy: null };
    }
  }

  return { job: null, blockedPolicy: firstBlocked };
}

// ===========================================================================
// Idempotent Seeding (`seedLinkedinBridgeWorkspace`)
// ===========================================================================

export async function seedLinkedinBridgeWorkspace(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  const existingConversations = await listRecords<LinkedinConversationRecord>(
    d1,
    tenantId,
    'linkedin_conversations',
  );
  if (existingConversations.length > 0) return;

  await getOrInitBridgeConfig(d1, tenantId, nowMs);

  const hour = 60 * 60 * 1000;
  const min = 60 * 1000;

  // 1. Seed 3 realistic synced LinkedIn conversations (zero em dashes)
  const conv1Id = 'lconv_clara_northwind';
  const conv2Id = 'lconv_marcus_veridian';
  const conv3Id = 'lconv_elena_helios';

  const t1Start = nowIso(nowMs - 18 * hour);
  const t1Reply = nowIso(nowMs - 45 * min);
  const t2Attempt = nowIso(nowMs - 6 * hour);
  const t2Fallback = nowIso(nowMs - 6 * hour + 2 * min);
  const t3Start = nowIso(nowMs - 26 * hour);
  const t3Reply = nowIso(nowMs - 11 * hour);
  const t3Followup = nowIso(nowMs - 3 * hour);

  const conversations: LinkedinConversationRecord[] = [
    {
      id: conv1Id,
      tenant_id: tenantId,
      conversation_urn:
        'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-NorthwindClara001)',
      contact_id: null,
      candidate_id: null,
      participant_name: 'Clara Lindqvist',
      participant_headline: 'VP Platform at Northwind Cloud',
      participant_company: 'Northwind Cloud',
      participant_member_id: 'ACoAAClaraNorthwind01',
      participant_public_id: 'clara-lindqvist-platform',
      participant_profile_url: 'https://www.linkedin.com/in/clara-lindqvist-platform',
      relationship: 'connected',
      participants: [
        {
          member_id: 'ACoAAClaraNorthwind01',
          public_identifier: 'clara-lindqvist-platform',
          name: 'Clara Lindqvist',
          headline: 'VP Platform at Northwind Cloud',
          company: 'Northwind Cloud',
          profile_url: 'https://www.linkedin.com/in/clara-lindqvist-platform',
        },
      ],
      unread: true,
      unread_count: 1,
      last_message_preview:
        'Happy to walk through our Q3 compliance signoff bottlenecks. Does Thursday at 14:00 CET work for 15 minutes?',
      last_message_direction: 'inbound',
      last_message_sender: 'Clara Lindqvist',
      last_activity_at: t1Reply,
      needs_message_sync: false,
      messages_synced_at: t1Reply,
      fallback_triggered: false,
      fallback_note: null,
      created_at: t1Start,
      updated_at: t1Reply,
    },
    {
      id: conv2Id,
      tenant_id: tenantId,
      conversation_urn:
        'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-VeridianMarcus002)',
      contact_id: null,
      candidate_id: null,
      participant_name: 'Marcus Vance',
      participant_headline: 'Head of Data at Veridian Logistics',
      participant_company: 'Veridian Logistics',
      participant_member_id: 'ACoAAMarcusVeridian02',
      participant_public_id: 'marcus-vance-data',
      participant_profile_url: 'https://www.linkedin.com/in/marcus-vance-data',
      relationship: 'pending',
      participants: [
        {
          member_id: 'ACoAAMarcusVeridian02',
          public_identifier: 'marcus-vance-data',
          name: 'Marcus Vance',
          headline: 'Head of Data at Veridian Logistics',
          company: 'Veridian Logistics',
          profile_url: 'https://www.linkedin.com/in/marcus-vance-data',
        },
      ],
      unread: false,
      unread_count: 0,
      last_message_preview:
        'Hi Marcus, noticed Veridian expanding European freight telemetry. Would love to connect and share how Rain speeds up enterprise data buyer reviews.',
      last_message_direction: 'outbound',
      last_message_sender: 'You',
      last_activity_at: t2Fallback,
      needs_message_sync: false,
      messages_synced_at: t2Fallback,
      fallback_triggered: true,
      fallback_note:
        'DM rejected (NOT_CONNECTED, HTTP 422). Automatically converted to a 146-char personalized connection invite.',
      created_at: t2Attempt,
      updated_at: t2Fallback,
    },
    {
      id: conv3Id,
      tenant_id: tenantId,
      conversation_urn:
        'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-HeliosElena003)',
      contact_id: null,
      candidate_id: null,
      participant_name: 'Elena Rostova',
      participant_headline: 'CTO at Helios Grid',
      participant_company: 'Helios Grid',
      participant_member_id: 'ACoAAElenaHelios03',
      participant_public_id: 'elena-rostova-cto',
      participant_profile_url: 'https://www.linkedin.com/in/elena-rostova-cto',
      relationship: 'connected',
      participants: [
        {
          member_id: 'ACoAAElenaHelios03',
          public_identifier: 'elena-rostova-cto',
          name: 'Elena Rostova',
          headline: 'CTO at Helios Grid',
          company: 'Helios Grid',
          profile_url: 'https://www.linkedin.com/in/elena-rostova-cto',
        },
      ],
      unread: false,
      unread_count: 0,
      last_message_preview:
        'Sent over the 2-page architecture brief on local browser relay and zero-cookie server storage. Let me know what your security lead thinks.',
      last_message_direction: 'outbound',
      last_message_sender: 'You',
      last_activity_at: t3Followup,
      needs_message_sync: false,
      messages_synced_at: t3Followup,
      fallback_triggered: false,
      fallback_note: null,
      created_at: t3Start,
      updated_at: t3Followup,
    },
  ];

  for (const conv of conversations) {
    await putRecord(d1, tenantId, 'linkedin_conversations', conv.id, conv, {
      isSample: true,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
    });
  }

  // 2. Seed multi-turn messages (including automatic DM -> Invite fallback on Marcus Vance)
  const dmFallbackJobId = 'ljob_marcus_dm_orig';
  const inviteFallbackJobId = 'ljob_marcus_invite_fb';

  const messages: LinkedinMessageRecord[] = [
    {
      id: 'lmsg_clara_1',
      tenant_id: tenantId,
      conversation_id: conv1Id,
      message_urn: 'urn:li:msg_message:seed-clara-1',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Hi Clara, saw Northwind Cloud opened two new EU regions this quarter. Teams running multi-region rollouts use Rain inside Elephant to cut buyer security signoff cycles in half. Worth a quick look?',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t1Start,
      created_at: t1Start,
    },
    {
      id: 'lmsg_clara_2',
      tenant_id: tenantId,
      conversation_id: conv1Id,
      message_urn: 'urn:li:msg_message:seed-clara-2',
      sender_member_id: 'ACoAAClaraNorthwind01',
      sender_name: 'Clara Lindqvist',
      direction: 'inbound',
      kind: 'dm',
      body: 'Happy to walk through our Q3 compliance signoff bottlenecks. Does Thursday at 14:00 CET work for 15 minutes?',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t1Reply,
      created_at: t1Reply,
    },
    {
      id: 'lmsg_marcus_1',
      tenant_id: tenantId,
      conversation_id: conv2Id,
      message_urn: null,
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Hi Marcus, noticed Veridian expanding European freight telemetry. Would love to connect and share how Rain speeds up enterprise data buyer reviews.',
      delivery_status: 'fallback_queued',
      job_id: dmFallbackJobId,
      fallback_from_job_id: null,
      error_detail: 'NOT_CONNECTED (HTTP 422): Automatically converted to personalized connection invite.',
      sent_at: t2Attempt,
      created_at: t2Attempt,
    },
    {
      id: 'lmsg_marcus_2',
      tenant_id: tenantId,
      conversation_id: conv2Id,
      message_urn: 'urn:li:msg_message:seed-marcus-fb',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'invite_fallback',
      body: 'Hi Marcus, noticed Veridian expanding European freight telemetry. Would love to connect and share how Rain speeds up enterprise data buyer reviews.',
      delivery_status: 'sent',
      job_id: inviteFallbackJobId,
      fallback_from_job_id: dmFallbackJobId,
      error_detail: null,
      sent_at: t2Fallback,
      created_at: t2Fallback,
    },
    {
      id: 'lmsg_elena_1',
      tenant_id: tenantId,
      conversation_id: conv3Id,
      message_urn: 'urn:li:msg_message:seed-elena-1',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Hi Elena, congrats on Helios Grid closing the Nordic substation telemetry deployment. Are you evaluating unified GTM and deal room tooling for enterprise utilities this quarter?',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t3Start,
      created_at: t3Start,
    },
    {
      id: 'lmsg_elena_2',
      tenant_id: tenantId,
      conversation_id: conv3Id,
      message_urn: 'urn:li:msg_message:seed-elena-2',
      sender_member_id: 'ACoAAElenaHelios03',
      sender_name: 'Elena Rostova',
      direction: 'inbound',
      kind: 'dm',
      body: 'Yes, we are reviewing options with our security team right now. Can you send a concise architecture overview showing how LinkedIn credentials stay out of your servers?',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t3Reply,
      created_at: t3Reply,
    },
    {
      id: 'lmsg_elena_3',
      tenant_id: tenantId,
      conversation_id: conv3Id,
      message_urn: 'urn:li:msg_message:seed-elena-3',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Sent over the 2-page architecture brief on local browser relay and zero-cookie server storage. Let me know what your security lead thinks.',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t3Followup,
      created_at: t3Followup,
    },
  ];

  for (const msg of messages) {
    await putRecord(d1, tenantId, 'linkedin_messages', msg.id, msg, {
      isSample: true,
      createdAt: msg.created_at,
      updatedAt: msg.created_at,
    });
  }

  // 3. Seed job history showcasing the automatic DM -> Invite fallback
  const seedJobs: LinkedinBridgeJobRecord[] = [
    {
      id: dmFallbackJobId,
      tenant_id: tenantId,
      op: 'send_dm',
      status: 'fallback_superseded',
      conversation_id: conv2Id,
      conversation_urn: conversations[1]!.conversation_urn,
      message_id: 'lmsg_marcus_1',
      outbox_id: null,
      candidate_id: null,
      contact_id: null,
      recipient_name: 'Marcus Vance',
      recipient_public_id: 'marcus-vance-data',
      recipient_member_id: 'ACoAAMarcusVeridian02',
      body_text: messages[2]!.body,
      is_fallback: false,
      fallback_from_job_id: null,
      fallback_child_job_id: inviteFallbackJobId,
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 1,
      max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
      outcome_kind: 'not_connected',
      error_detail: 'DM rejected (NOT_CONNECTED, HTTP 422). Superseded by automatic invite fallback.',
      created_by: 'system',
      created_at: t2Attempt,
      updated_at: t2Fallback,
      completed_at: t2Fallback,
    },
    {
      id: inviteFallbackJobId,
      tenant_id: tenantId,
      op: 'send_invite',
      status: 'completed',
      conversation_id: conv2Id,
      conversation_urn: conversations[1]!.conversation_urn,
      message_id: 'lmsg_marcus_2',
      outbox_id: null,
      candidate_id: null,
      contact_id: null,
      recipient_name: 'Marcus Vance',
      recipient_public_id: 'marcus-vance-data',
      recipient_member_id: 'ACoAAMarcusVeridian02',
      body_text: messages[3]!.body,
      is_fallback: true,
      fallback_from_job_id: dmFallbackJobId,
      fallback_child_job_id: null,
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 1,
      max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
      outcome_kind: 'ok',
      error_detail: null,
      created_by: 'system',
      created_at: t2Fallback,
      updated_at: t2Fallback,
      completed_at: t2Fallback,
    },
  ];

  for (const job of seedJobs) {
    await putRecord(d1, tenantId, 'linkedin_jobs', job.id, job, {
      isSample: true,
      createdAt: job.created_at,
      updatedAt: job.updated_at,
    });
  }

  // 4. Seed 3 clipped LinkedIn candidates ready for 1-click CRM promotion
  const candTs1 = nowIso(nowMs - 4 * hour);
  const candTs2 = nowIso(nowMs - 9 * hour);
  const candTs3 = nowIso(nowMs - 20 * hour);

  const candidates: LinkedinCandidateRecord[] = [
    {
      id: 'lcand_soren_nordic',
      tenant_id: tenantId,
      public_identifier: 'soren-lindholm-eng',
      member_id: 'ACoAASorenNordic04',
      full_name: 'Soren Lindholm',
      headline: 'VP Engineering at Nordic Ledger',
      company_name: 'Nordic Ledger',
      location: 'Stockholm, Sweden',
      profile_url: 'https://www.linkedin.com/in/soren-lindholm-eng',
      photo_url: null,
      relationship: 'none',
      source: 'extension_clip',
      campaign_id: null,
      lawful_basis: 'legitimate_interest',
      crm_contact_id: null,
      crm_company_id: null,
      summary_lines: [
        'VP Engineering at Nordic Ledger (Series C, 240 employees)',
        'Leading core payments platform and European compliance readiness',
      ],
      last_checked_at: candTs1,
      created_at: candTs1,
      updated_at: candTs1,
    },
    {
      id: 'lcand_nadia_kestrel',
      tenant_id: tenantId,
      public_identifier: 'nadia-benali-cro',
      member_id: 'ACoAANadiaKestrel05',
      full_name: 'Nadia Benali',
      headline: 'Chief Revenue Officer at Kestrel Payments',
      company_name: 'Kestrel Payments',
      location: 'Paris, France',
      profile_url: 'https://www.linkedin.com/in/nadia-benali-cro',
      photo_url: null,
      relationship: 'connected',
      source: 'extension_clip',
      campaign_id: null,
      lawful_basis: 'legitimate_interest',
      crm_contact_id: null,
      crm_company_id: null,
      summary_lines: [
        'Chief Revenue Officer at Kestrel Payments',
        'Scaling enterprise GTM across France, UK, and DACH markets',
      ],
      last_checked_at: candTs2,
      created_at: candTs2,
      updated_at: candTs2,
    },
    {
      id: 'lcand_tomasz_baltic',
      tenant_id: tenantId,
      public_identifier: 'tomasz-kowalski-sec',
      member_id: 'ACoAATomaszBaltic06',
      full_name: 'Tomasz Kowalski',
      headline: 'Director of Platform Security at Baltic Cloud Systems',
      company_name: 'Baltic Cloud Systems',
      location: 'Warsaw, Poland',
      profile_url: 'https://www.linkedin.com/in/tomasz-kowalski-sec',
      photo_url: null,
      relationship: 'pending',
      source: 'profile_lookup',
      campaign_id: null,
      lawful_basis: 'legitimate_interest',
      crm_contact_id: null,
      crm_company_id: null,
      summary_lines: [
        'Director of Platform Security at Baltic Cloud Systems',
        'Focused on zero-trust vendor onboarding and SOC2 automation',
      ],
      last_checked_at: candTs3,
      created_at: candTs3,
      updated_at: candTs3,
    },
  ];

  for (const cand of candidates) {
    await putRecord(d1, tenantId, 'linkedin_candidates', cand.id, cand, {
      isSample: true,
      createdAt: cand.created_at,
      updatedAt: cand.updated_at,
    });
  }
}

// ===========================================================================
// Internal Helpers for Staff & Extension Handlers
// ===========================================================================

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
      ok: false,
      code,
      error,
      request_id: crypto.randomUUID(),
      ...(extra ?? {}),
    },
    status,
  );
}

async function readOptionalJson<T>(c: Context<AppEnv>): Promise<T> {
  const raw = await c.req.text();
  if (!raw.trim()) return {} as T;
  return JSON.parse(raw) as T;
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function previewText(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 180 ? `${flat.slice(0, 177)}...` : flat;
}

function resolveEndpointBase(c: Context<AppEnv>): string {
  try {
    const origin = new URL(c.req.url).origin;
    if (origin && origin !== 'null') return origin;
  } catch {
    // fallback below
  }
  return DEFAULT_ELEPHANT_ORIGIN;
}

function deriveConnectionHealth(
  activeTokens: readonly LinkedinBridgeTokenRecord[],
  config: LinkedinBridgeConfigRecord,
  nowMs: number,
): 'connected' | 'waiting' | 'disconnected' {
  if (activeTokens.length === 0) return 'disconnected';
  const latestSeen = activeTokens
    .map((t) => (t.last_seen_at ? Date.parse(t.last_seen_at) : 0))
    .concat(config.last_seen_at ? [Date.parse(config.last_seen_at)] : [])
    .reduce((max, ts) => (Number.isFinite(ts) && ts > max ? ts : max), 0);
  if (latestSeen > 0 && nowMs - latestSeen <= HEARTBEAT_CONNECTED_WINDOW_MS && config.session_present) {
    return 'connected';
  }
  return 'waiting';
}

async function incrementLinkedinAccountCounter(
  d1: D1Database,
  tenantId: string,
  kind: 'invite' | 'dm',
  nowStr: string,
): Promise<void> {
  const accounts = await listRecords<LinkedinAccountRecord>(d1, tenantId, 'linkedin_accounts');
  const primary = accounts[0];
  if (!primary) return;
  await putRecord(
    d1,
    tenantId,
    'linkedin_accounts',
    primary.id,
    {
      ...primary,
      invites_today: kind === 'invite' ? primary.invites_today + 1 : primary.invites_today,
      invites_7d: kind === 'invite' ? primary.invites_7d + 1 : primary.invites_7d,
      dms_today: kind === 'dm' ? primary.dms_today + 1 : primary.dms_today,
    },
    { createdAt: primary.created_at, updatedAt: nowStr },
  );
}

async function createAutomaticFallbackJob(opts: {
  d1: D1Database;
  tenantId: string;
  failedJob: LinkedinBridgeJobRecord;
  fallbackNote: string;
  reason: string;
  nowMs: number;
  actorId: string;
}): Promise<LinkedinBridgeJobRecord> {
  const { d1, tenantId, failedJob, fallbackNote, reason, nowMs, actorId } = opts;
  const nowStr = nowIso(nowMs);
  const childJobId = newPrefixedId('ljob');
  const fallbackMsgId = newPrefixedId('lmsg');

  // 1. Create fallback send_invite job
  const childJob: LinkedinBridgeJobRecord = {
    id: childJobId,
    tenant_id: tenantId,
    op: 'send_invite',
    status: 'queued',
    conversation_id: failedJob.conversation_id,
    conversation_urn: failedJob.conversation_urn,
    message_id: fallbackMsgId,
    outbox_id: failedJob.outbox_id,
    candidate_id: failedJob.candidate_id,
    contact_id: failedJob.contact_id,
    recipient_name: failedJob.recipient_name,
    recipient_public_id: failedJob.recipient_public_id,
    recipient_member_id: failedJob.recipient_member_id,
    body_text: fallbackNote,
    is_fallback: true,
    fallback_from_job_id: failedJob.id,
    fallback_child_job_id: null,
    lease_id: null,
    leased_until: null,
    leased_by_token_id: null,
    attempts: 0,
    max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
    outcome_kind: null,
    error_detail: null,
    created_by: actorId,
    created_at: nowStr,
    updated_at: nowStr,
    completed_at: null,
  };
  await putRecord(d1, tenantId, 'linkedin_jobs', childJob.id, childJob, {
    isSample: false,
    createdAt: nowStr,
    updatedAt: nowStr,
  });

  // 2. Mark original DM job as fallback_superseded
  const superseded: LinkedinBridgeJobRecord = {
    ...failedJob,
    status: 'fallback_superseded',
    fallback_child_job_id: childJobId,
    lease_id: null,
    leased_until: null,
    outcome_kind: 'not_connected',
    error_detail: reason,
    updated_at: nowStr,
    completed_at: nowStr,
  };
  await putRecord(d1, tenantId, 'linkedin_jobs', superseded.id, superseded, {
    isSample: false,
    createdAt: superseded.created_at,
    updatedAt: nowStr,
  });

  // 3. Update original outbound message & append fallback invite message on the thread
  if (failedJob.message_id) {
    const origMsg = await getRecord<LinkedinMessageRecord>(
      d1,
      tenantId,
      'linkedin_messages',
      failedJob.message_id,
    );
    if (origMsg) {
      await putRecord(
        d1,
        tenantId,
        'linkedin_messages',
        origMsg.id,
        {
          ...origMsg,
          delivery_status: 'fallback_queued',
          error_detail: reason,
        },
        { createdAt: origMsg.created_at, updatedAt: nowStr },
      );
    }
  }

  if (failedJob.conversation_id) {
    const fallbackMessage: LinkedinMessageRecord = {
      id: fallbackMsgId,
      tenant_id: tenantId,
      conversation_id: failedJob.conversation_id,
      message_urn: null,
      sender_member_id: null,
      sender_name: 'You',
      direction: 'outbound',
      kind: 'invite_fallback',
      body: fallbackNote,
      delivery_status: 'queued',
      job_id: childJobId,
      fallback_from_job_id: failedJob.id,
      error_detail: null,
      sent_at: nowStr,
      created_at: nowStr,
    };
    await putRecord(d1, tenantId, 'linkedin_messages', fallbackMessage.id, fallbackMessage, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    const conv = await getRecord<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
      failedJob.conversation_id,
    );
    if (conv) {
      await putRecord(
        d1,
        tenantId,
        'linkedin_conversations',
        conv.id,
        {
          ...conv,
          relationship: 'none',
          fallback_triggered: true,
          fallback_note: reason,
          last_message_preview: previewText(fallbackNote),
          last_message_direction: 'outbound',
          last_message_sender: 'You',
          last_activity_at: nowStr,
          updated_at: nowStr,
        },
        { createdAt: conv.created_at, updatedAt: nowStr },
      );
    }
  }

  // 4. Mirror automatic DM -> Invite fallback onto Outbound Studio `outbox`
  if (failedJob.outbox_id) {
    const outboxMsg = await getRecord<OutboxMessageRecord>(
      d1,
      tenantId,
      'outbox',
      failedJob.outbox_id,
    );
    if (outboxMsg) {
      await putRecord(
        d1,
        tenantId,
        'outbox',
        outboxMsg.id,
        {
          ...outboxMsg,
          channel: 'linkedin_invite',
          body_text: fallbackNote,
          status: 'queued',
          error_detail: reason,
        },
        { createdAt: outboxMsg.created_at, updatedAt: nowStr },
      );
    }
  }

  await appendAudit(d1, {
    tenantId,
    action: 'linkedin.dm_to_invite_fallback',
    actorId,
    principalKind: 'extension',
    entityType: 'linkedin_job',
    entityId: childJobId,
    payload: {
      original_job_id: failedJob.id,
      conversation_id: failedJob.conversation_id,
      note_length: fallbackNote.length,
      reason,
    },
    createdAt: nowStr,
  });

  return childJob;
}

// ===========================================================================
// Staff Routes (`/api/v2/gtm/linkedin/*`)
// ===========================================================================

export async function handleLinkedinBridgeStaffRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, method, nowMs } = opts;
  const nowStr = nowIso(nowMs);
  const rawPath = opts.path.replace(/^\/api\/v2\/gtm/, '').replace(/\/+$/, '');
  const segs = rawPath.split('/').filter(Boolean);

  if (segs[0] !== 'linkedin') return null;

  // Ensure initial workspace conversations & clipped candidates exist if brand new
  await seedLinkedinBridgeWorkspace(d1, tenantId, nowMs);

  // 1. GET /linkedin/bridge/status
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'status' && method === 'GET') {
    await recoverExpiredLeases(d1, tenantId, nowMs);
    const [config, tokens, usage, jobs, conversations] = await Promise.all([
      getOrInitBridgeConfig(d1, tenantId, nowMs),
      listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens'),
      computeLinkedinUsage(d1, tenantId, nowMs),
      listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
      listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations'),
    ]);

    const activeTokens = tokens
      .filter((t) => t.revoked_at === null)
      .sort((a, b) => (b.last_seen_at ?? b.created_at).localeCompare(a.last_seen_at ?? a.created_at));
    const activeToken = activeTokens[0] ?? null;
    const connectionHealth = deriveConnectionHealth(activeTokens, config, nowMs);
    const dayAgo = nowMs - 24 * 60 * 60 * 1000;
    const endpointBase = resolveEndpointBase(c);

    const queuedCount = jobs.filter((j) => j.status === 'queued').length;
    const leasedCount = jobs.filter((j) => j.status === 'leased').length;
    const completed24h = jobs.filter(
      (j) => j.status === 'completed' && Date.parse(j.completed_at ?? j.updated_at) > dayAgo,
    ).length;
    const failed24h = jobs.filter(
      (j) => j.status === 'failed' && Date.parse(j.updated_at) > dayAgo,
    ).length;
    const fallback24h = jobs.filter(
      (j) => j.is_fallback && Date.parse(j.created_at) > dayAgo,
    ).length;
    const unreadConversations = conversations.filter((conv) => conv.unread).length;

    return jsonRes({
      ok: true,
      connection_health: connectionHealth,
      paired: activeTokens.length > 0,
      connected: connectionHealth === 'connected',
      session_present: config.session_present,
      active_token: activeToken
        ? {
            id: activeToken.id,
            token_prefix: activeToken.token_prefix,
            created_at: activeToken.created_at,
            last_seen_at: activeToken.last_seen_at,
            extension_version: activeToken.extension_version ?? config.extension_version,
            browser_agent: activeToken.browser_agent ?? config.browser_agent,
          }
        : null,
      active_token_count: activeTokens.length,
      account: {
        member_id: config.member_id,
        public_identifier: config.public_identifier,
        account_name: config.account_name,
        headline: config.headline,
        last_inbox_sync_at: config.last_inbox_sync_at,
        backoff_until: config.backoff_until,
        last_error: config.last_error,
      },
      policy: config.policy,
      usage: {
        invites_today: usage.invites_today,
        daily_invite_limit: config.policy.daily_invite_limit,
        invites_7d: usage.invites_7d,
        weekly_invite_limit: config.policy.weekly_invite_limit,
        dms_today: usage.dms_today,
        daily_dm_limit: config.policy.daily_dm_limit,
        lookups_today: usage.lookups_today,
        daily_lookup_limit: config.policy.daily_lookup_limit,
      },
      jobs: {
        queued: queuedCount,
        leased: leasedCount,
        completed_24h: completed24h,
        failed_24h: failed24h,
        fallback_24h: fallback24h,
      },
      unread_conversations: unreadConversations,
      endpoint_base: endpointBase,
      bridge_endpoints: {
        poll: `${endpointBase}/bridge/linkedin/poll`,
        result: `${endpointBase}/bridge/linkedin/result`,
        profile_read: `${endpointBase}/bridge/linkedin/profile-read`,
        clip: `${endpointBase}/bridge/linkedin/clip`,
      },
    });
  }

  // 2. POST /linkedin/bridge/pair
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'pair' && method === 'POST') {
    let body: { rotate?: boolean };
    try {
      body = await readOptionalJson<{ rotate?: boolean }>(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }
    const rotate = body.rotate !== false;

    if (rotate) {
      const existingTokens = await listRecords<LinkedinBridgeTokenRecord>(
        d1,
        tenantId,
        'linkedin_tokens',
      );
      for (const tok of existingTokens) {
        if (tok.revoked_at === null) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_tokens',
            tok.id,
            { ...tok, revoked_at: nowStr },
            { createdAt: tok.created_at, updatedAt: nowStr },
          );
        }
      }
    }

    const generated = await generateBridgeToken();
    const tokenRecord: LinkedinBridgeTokenRecord = {
      id: newPrefixedId('lbt'),
      tenant_id: tenantId,
      user_id: user.id,
      user_email: user.email,
      token_prefix: generated.prefix,
      token_hash: generated.hash,
      created_at: nowStr,
      revoked_at: null,
      last_seen_at: null,
      extension_version: null,
      browser_agent: null,
    };
    await putRecord(d1, tenantId, 'linkedin_tokens', tokenRecord.id, tokenRecord, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    const config = await getOrInitBridgeConfig(d1, tenantId, nowMs);
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
      {
        ...config,
        paired: true,
        mode: 'bridge',
        pair_token_hash: null,
        pair_token_expires_at: null,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_token_minted',
      actorId: user.email,
      entityType: 'linkedin_token',
      entityId: tokenRecord.id,
      payload: { token_prefix: tokenRecord.token_prefix, rotated: rotate },
      createdAt: nowStr,
    });

    const endpointBase = resolveEndpointBase(c);
    return jsonRes(
      {
        ok: true,
        token: generated.token,
        token_id: tokenRecord.id,
        token_prefix: generated.prefix,
        endpoint_base: endpointBase,
        bridge_endpoints: {
          poll: `${endpointBase}/bridge/linkedin/poll`,
          result: `${endpointBase}/bridge/linkedin/result`,
          profile_read: `${endpointBase}/bridge/linkedin/profile-read`,
          clip: `${endpointBase}/bridge/linkedin/clip`,
        },
        created_at: nowStr,
      },
      201,
    );
  }

  // 3. POST /linkedin/bridge/revoke
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'revoke' && method === 'POST') {
    let body: { token_id?: string };
    try {
      body = await readOptionalJson<{ token_id?: string }>(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const tokens = await listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens');
    let revokedCount = 0;
    let remainingActive = 0;
    for (const tok of tokens) {
      if (tok.revoked_at !== null) continue;
      if (!body.token_id || tok.id === body.token_id) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_tokens',
          tok.id,
          { ...tok, revoked_at: nowStr },
          { createdAt: tok.created_at, updatedAt: nowStr },
        );
        revokedCount += 1;
      } else {
        remainingActive += 1;
      }
    }

    const config = await getOrInitBridgeConfig(d1, tenantId, nowMs);
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
      {
        ...config,
        paired: remainingActive > 0,
        mode: remainingActive > 0 ? 'bridge' : 'assisted_manual',
        session_present: remainingActive > 0 ? config.session_present : false,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_token_revoked',
      actorId: user.email,
      entityType: 'linkedin_bridge',
      entityId: body.token_id ?? 'all',
      payload: { revoked_count: revokedCount, remaining_active: remainingActive },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, revoked_count: revokedCount, remaining_active: remainingActive });
  }

  // 4. PATCH /linkedin/bridge/policy
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'policy' && method === 'PATCH') {
    let body: Partial<LinkedinBridgePolicy> & { min_jitter_gap_seconds?: number };
    try {
      body = await readOptionalJson<
        Partial<LinkedinBridgePolicy> & { min_jitter_gap_seconds?: number }
      >(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const config = await getOrInitBridgeConfig(d1, tenantId, nowMs);
    const prev = config.policy;
    const rawGap = body.min_gap_seconds ?? body.min_jitter_gap_seconds;
    const nextPolicy: LinkedinBridgePolicy = {
      daily_invite_limit: clampInt(body.daily_invite_limit, prev.daily_invite_limit, 1, 100),
      daily_dm_limit: clampInt(body.daily_dm_limit, prev.daily_dm_limit, 1, 150),
      weekly_invite_limit: clampInt(body.weekly_invite_limit, prev.weekly_invite_limit, 1, 200),
      daily_lookup_limit: clampInt(body.daily_lookup_limit, prev.daily_lookup_limit, 1, 300),
      quiet_hours_enabled:
        typeof body.quiet_hours_enabled === 'boolean'
          ? body.quiet_hours_enabled
          : prev.quiet_hours_enabled,
      quiet_hours_start_utc: clampInt(
        body.quiet_hours_start_utc,
        prev.quiet_hours_start_utc,
        0,
        23,
      ),
      quiet_hours_end_utc: clampInt(body.quiet_hours_end_utc, prev.quiet_hours_end_utc, 0, 23),
      min_gap_seconds: clampInt(rawGap, prev.min_gap_seconds, 15, 3600),
      paused: typeof body.paused === 'boolean' ? body.paused : prev.paused,
      paused_reason:
        body.paused === false
          ? null
          : typeof body.paused_reason === 'string'
            ? body.paused_reason.trim().slice(0, 240) || null
            : prev.paused_reason,
      updated_at: nowStr,
    };

    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
      {
        ...config,
        policy: nextPolicy,
        backoff_until: body.paused === false ? null : config.backoff_until,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_policy_updated',
      actorId: user.email,
      entityType: 'linkedin_bridge',
      entityId: 'policy',
      payload: nextPolicy,
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, policy: nextPolicy });
  }

  // 5. GET /linkedin/conversations
  if (segs.length === 2 && segs[1] === 'conversations' && method === 'GET') {
    const search = new URL(c.req.url).searchParams.get('search')?.trim().toLowerCase() ?? '';
    let conversations = await listRecords<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
    );
    if (search) {
      conversations = conversations.filter(
        (conv) =>
          conv.participant_name.toLowerCase().includes(search) ||
          (conv.participant_headline ?? '').toLowerCase().includes(search) ||
          (conv.participant_company ?? '').toLowerCase().includes(search) ||
          (conv.last_message_preview ?? '').toLowerCase().includes(search),
      );
    }
    conversations.sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
    const unreadCount = conversations.filter((conv) => conv.unread).length;
    return jsonRes({ ok: true, conversations, unread_count: unreadCount });
  }

  // 5b. POST /linkedin/conversations/start (create/open a thread for a CRM contact or candidate)
  if (segs.length === 3 && segs[1] === 'conversations' && segs[2] === 'start' && method === 'POST') {
    let body: {
      contact_id?: string;
      candidate_id?: string;
      participant_name?: string;
      profile_url?: string;
      headline?: string;
      company?: string;
    };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    let name = body.participant_name?.trim() ?? '';
    let headline = body.headline?.trim() ?? null;
    let company = body.company?.trim() ?? null;
    let profileUrl = canonicalLinkedInProfileUrl(body.profile_url);
    let publicId = extractPublicIdentifier(body.profile_url);
    let memberId: string | null = null;
    let relationship: LinkedinRelationship = 'unknown';
    let contactId: string | null = body.contact_id?.trim() || null;
    const candidateId: string | null = body.candidate_id?.trim() || null;

    if (contactId) {
      const ct = await getRecord<ContactRecord>(d1, tenantId, 'contacts', contactId);
      if (!ct) return errorRes(404, 'not_found', 'CRM contact not found.');
      name = name || ct.full_name;
      headline = headline ?? (ct.title || null);
      publicId = publicId ?? extractPublicIdentifier(ct.linkedin_slug ?? ct.linkedin_url);
      profileUrl = profileUrl ?? canonicalLinkedInProfileUrl(ct.linkedin_url ?? ct.linkedin_slug);
      if (ct.company_id && !company) {
        const co = await getRecord<CompanyRecord>(d1, tenantId, 'companies', ct.company_id);
        company = co?.name ?? null;
      }
    } else if (candidateId) {
      const cand = await getRecord<LinkedinCandidateRecord>(
        d1,
        tenantId,
        'linkedin_candidates',
        candidateId,
      );
      if (!cand) return errorRes(404, 'not_found', 'LinkedIn candidate not found.');
      name = name || cand.full_name;
      headline = headline ?? cand.headline;
      company = company ?? cand.company_name;
      publicId = publicId ?? cand.public_identifier;
      profileUrl = profileUrl ?? cand.profile_url;
      memberId = cand.member_id;
      relationship = cand.relationship;
      contactId = cand.crm_contact_id;
    }

    if (!name && !publicId) {
      return errorRes(400, 'validation_error', 'Provide contact_id, candidate_id, or profile_url.');
    }

    const existingList = await listRecords<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
    );
    const existing = existingList.find(
      (conv) =>
        (contactId && conv.contact_id === contactId) ||
        (candidateId && conv.candidate_id === candidateId) ||
        (publicId &&
          conv.participant_public_id &&
          conv.participant_public_id.toLowerCase() === publicId.toLowerCase()),
    );
    if (existing) {
      return jsonRes({ ok: true, conversation: existing, created: false });
    }

    const convId = newPrefixedId('lconv');
    const slugKey = (publicId ?? convId).replace(/[^A-Za-z0-9_-]/g, '');
    const conversation: LinkedinConversationRecord = {
      id: convId,
      tenant_id: tenantId,
      conversation_urn: `urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-${slugKey})`,
      contact_id: contactId,
      candidate_id: candidateId,
      participant_name: name || publicId || 'LinkedIn Prospect',
      participant_headline: headline,
      participant_company: company,
      participant_member_id: memberId,
      participant_public_id: publicId,
      participant_profile_url: profileUrl,
      relationship,
      participants: [
        {
          member_id: memberId,
          public_identifier: publicId,
          name: name || publicId || 'LinkedIn Prospect',
          headline,
          company,
          profile_url: profileUrl,
        },
      ],
      unread: false,
      unread_count: 0,
      last_message_preview: null,
      last_message_direction: null,
      last_message_sender: null,
      last_activity_at: nowStr,
      needs_message_sync: false,
      messages_synced_at: null,
      fallback_triggered: false,
      fallback_note: null,
      created_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'linkedin_conversations', conversation.id, conversation, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    return jsonRes({ ok: true, conversation, created: true }, 201);
  }

  // 6. GET /linkedin/conversations/:id/messages
  if (
    segs.length === 4 &&
    segs[1] === 'conversations' &&
    segs[3] === 'messages' &&
    method === 'GET'
  ) {
    const convId = segs[2]!;
    const conversation = await getRecord<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
      convId,
    );
    if (!conversation) return errorRes(404, 'not_found', 'Conversation not found.');

    let activeConv = conversation;
    if (conversation.unread) {
      activeConv = { ...conversation, unread: false, unread_count: 0, updated_at: nowStr };
      await putRecord(d1, tenantId, 'linkedin_conversations', convId, activeConv, {
        createdAt: conversation.created_at,
        updatedAt: nowStr,
      });
    }

    const [allMessages, allJobs] = await Promise.all([
      listRecords<LinkedinMessageRecord>(d1, tenantId, 'linkedin_messages'),
      listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
    ]);
    const messages = allMessages
      .filter((m) => m.conversation_id === convId)
      .sort((a, b) => a.sent_at.localeCompare(b.sent_at));
    const jobs = allJobs
      .filter((j) => j.conversation_id === convId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return jsonRes({ ok: true, conversation: activeConv, messages, jobs });
  }

  // 7. POST /linkedin/conversations/:id/send
  if (segs.length === 4 && segs[1] === 'conversations' && segs[3] === 'send' && method === 'POST') {
    const convId = segs[2]!;
    const conversation = await getRecord<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
      convId,
    );
    if (!conversation) return errorRes(404, 'not_found', 'Conversation not found.');

    let body: { body_text?: string; text?: string; mode?: 'dm' | 'invite' };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const text = (body.body_text ?? body.text ?? '').trim();
    if (!text) return errorRes(400, 'validation_error', 'Message text is required.');

    const mode: 'dm' | 'invite' = body.mode === 'invite' ? 'invite' : 'dm';
    if (mode === 'invite' && text.length > INVITE_NOTE_MAX_CHARS) {
      return errorRes(
        400,
        'invite_too_long',
        `Connection invite notes cannot exceed ${INVITE_NOTE_MAX_CHARS} characters.`,
      );
    }
    if (text.length > DM_MAX_CHARS) {
      return errorRes(400, 'message_too_long', `Message exceeds ${DM_MAX_CHARS} characters.`);
    }

    // Run Anti-AI-Tell Humanizer (blocking em dashes, AI clichés, fake urgency, unresolved tags)
    const humanizer = evaluateHumanizer({
      channel: mode === 'invite' ? 'linkedin_invite' : 'linkedin_dm',
      subject: '',
      body: text,
      requireBookingUrl: false,
      requireObservation: false,
    });
    const blockingViolations = humanizer.violations.filter(
      (v) => v.severity === 'block' && v.code !== 'copy_too_long',
    );
    if (blockingViolations.length > 0) {
      return errorRes(
        422,
        'humanizer_gate_failed',
        `Blocked by Anti-AI-Tell Humanizer: ${blockingViolations.map((v) => v.detail).join(' ')}`,
        { humanizer_report: humanizer },
      );
    }

    // Run Beacon threat scan
    const threats = scanTextForThreats('linkedin-conversation-send', text);
    if (threats.length > 0) {
      return errorRes(
        422,
        'beacon_threat_blocked',
        `Blocked by Beacon safety rule ${threats[0]!.rule_id}: ${threats[0]!.reason}`,
      );
    }

    const op: LinkedinJobOp = mode === 'invite' ? 'send_invite' : 'send_dm';
    const [config, usage] = await Promise.all([
      getOrInitBridgeConfig(d1, tenantId, nowMs),
      computeLinkedinUsage(d1, tenantId, nowMs),
    ]);
    const policyEval = evaluateLinkedinPolicy({
      policy: config.policy,
      usage,
      op,
      nowMs,
      backoffUntil: config.backoff_until,
      enforceMinGap: false, // min_gap is enforced when extension leases the job
    });
    if (!policyEval.allowed) {
      const status =
        policyEval.reason === 'paused' || policyEval.reason === 'quiet_hours' ? 403 : 429;
      return errorRes(status, `policy_${policyEval.reason}`, policyEval.detail, {
        retry_at: policyEval.retry_at,
        policy: policyEval.policy,
      });
    }

    const msgId = newPrefixedId('lmsg');
    const jobId = newPrefixedId('ljob');
    const outboxId = newPrefixedId('out');

    // Create optimistic outbound message
    const message: LinkedinMessageRecord = {
      id: msgId,
      tenant_id: tenantId,
      conversation_id: convId,
      message_urn: null,
      sender_member_id: config.member_id,
      sender_name: config.account_name ?? user.name ?? 'You',
      direction: 'outbound',
      kind: mode === 'invite' ? 'invite' : 'dm',
      body: text,
      delivery_status: 'queued',
      job_id: jobId,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: nowStr,
      created_at: nowStr,
    };
    await putRecord(d1, tenantId, 'linkedin_messages', msgId, message, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    // Queue bridge job for extension pickup
    const job: LinkedinBridgeJobRecord = {
      id: jobId,
      tenant_id: tenantId,
      op,
      status: 'queued',
      conversation_id: convId,
      conversation_urn: conversation.conversation_urn,
      message_id: msgId,
      outbox_id: outboxId,
      candidate_id: conversation.candidate_id,
      contact_id: conversation.contact_id,
      recipient_name: conversation.participant_name,
      recipient_public_id: conversation.participant_public_id,
      recipient_member_id: conversation.participant_member_id,
      body_text: text,
      is_fallback: false,
      fallback_from_job_id: null,
      fallback_child_job_id: null,
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 0,
      max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
      outcome_kind: null,
      error_detail: null,
      created_by: user.email,
      created_at: nowStr,
      updated_at: nowStr,
      completed_at: null,
    };
    await putRecord(d1, tenantId, 'linkedin_jobs', jobId, job, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    // Mirror into unified GTM outbox & activities
    const recipientCanonical =
      conversation.participant_public_id ??
      conversation.participant_profile_url ??
      conversation.participant_name;
    const channel = mode === 'invite' ? 'linkedin_invite' : 'linkedin_dm';
    const approvalHash = await computeApprovalHash({
      channel,
      recipientCanonical,
      subject: '',
      bodyText: text,
      bookingUrl: '',
      observationIds: [],
    });
    const scopeHash = await computeApprovalScopeHash({
      campaignId: 'camp_linkedin_bridge',
      contactId: conversation.contact_id ?? convId,
      channel,
      stepNumber: 1,
    });
    const outboxRecord: OutboxMessageRecord = {
      id: outboxId,
      tenant_id: tenantId,
      campaign_id: 'camp_linkedin_bridge',
      contact_id: conversation.contact_id ?? convId,
      company_id: null,
      channel,
      step_number: 1,
      sender_account_id: 'default_linkedin',
      recipient_canonical: recipientCanonical,
      subject: '',
      body_text: text,
      booking_url: '',
      skill_pins_json: ['rain.elephant.linkedin-human-etiquette@1.0.0'],
      observation_ids_json: [],
      gate_report_json: humanizer,
      approval_hash: approvalHash,
      approval_scope_hash: scopeHash,
      status: 'queued',
      is_real_send_fact: false,
      approved_by: user.email,
      approved_at: nowStr,
      review_dwell_ms: null,
      scheduled_for: null,
      sent_at: null,
      provider_message_id: null,
      error_detail: null,
      created_at: nowStr,
    };
    await putRecord(d1, tenantId, 'outbox', outboxId, outboxRecord, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    const updatedConv: LinkedinConversationRecord = {
      ...conversation,
      unread: false,
      unread_count: 0,
      last_message_preview: previewText(text),
      last_message_direction: 'outbound',
      last_message_sender: config.account_name ?? user.name ?? 'You',
      last_activity_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'linkedin_conversations', convId, updatedConv, {
      createdAt: conversation.created_at,
      updatedAt: nowStr,
    });

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      d1,
      tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: tenantId,
        company_id: null,
        contact_id: conversation.contact_id,
        deal_id: null,
        actor_id: user.email,
        kind: mode === 'invite' ? 'linkedin_invite_queued' : 'linkedin_dm_queued',
        channel,
        summary: `Queued LinkedIn ${mode === 'invite' ? 'connection invite' : 'direct message'} for ${conversation.participant_name}.`,
        metadata_json: { job_id: jobId, conversation_id: convId, outbox_id: outboxId },
        occurred_at: nowStr,
      },
      { isSample: false, createdAt: nowStr, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.message_queued',
      actorId: user.email,
      entityType: 'linkedin_job',
      entityId: jobId,
      payload: { conversation_id: convId, mode, chars: text.length },
      createdAt: nowStr,
    });

    return jsonRes(
      {
        ok: true,
        message,
        job,
        conversation: updatedConv,
        humanizer_report: humanizer,
      },
      201,
    );
  }

  // 8. POST /linkedin/profiles/lookup
  if (segs.length === 3 && segs[1] === 'profiles' && segs[2] === 'lookup' && method === 'POST') {
    let body: {
      profile_url?: string;
      url?: string;
      handle?: string;
      public_identifier?: string;
    };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const rawInput = body.profile_url ?? body.url ?? body.handle ?? body.public_identifier ?? '';
    const publicId = extractPublicIdentifier(rawInput);
    if (!publicId) {
      return errorRes(
        400,
        'validation_error',
        'Provide a valid LinkedIn profile URL (linkedin.com/in/username) or handle.',
      );
    }
    const profileUrl = `https://www.linkedin.com/in/${publicId}`;

    const [candidates, contacts, jobs] = await Promise.all([
      listRecords<LinkedinCandidateRecord>(d1, tenantId, 'linkedin_candidates'),
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
    ]);

    const normPublicId = publicId.toLowerCase();
    const matchedContact =
      contacts.find(
        (ct) =>
          !ct.hidden &&
          (extractPublicIdentifier(ct.linkedin_slug)?.toLowerCase() === normPublicId ||
            extractPublicIdentifier(ct.linkedin_url)?.toLowerCase() === normPublicId),
      ) ?? null;

    let candidate =
      candidates.find((cand) => cand.public_identifier.toLowerCase() === normPublicId) ?? null;
    const instantMatch = Boolean(candidate || matchedContact);

    if (!candidate) {
      const displayName =
        matchedContact?.full_name ||
        publicId
          .split(/[-_]+/)
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
      candidate = {
        id: newPrefixedId('lcand'),
        tenant_id: tenantId,
        public_identifier: publicId,
        member_id: null,
        full_name: displayName,
        headline: matchedContact?.title || null,
        company_name: null,
        location: null,
        profile_url: profileUrl,
        photo_url: null,
        relationship: 'unknown',
        source: 'profile_lookup',
        campaign_id: null,
        lawful_basis: 'legitimate_interest',
        crm_contact_id: matchedContact?.id ?? null,
        crm_company_id: matchedContact?.company_id ?? null,
        summary_lines: [],
        last_checked_at: null,
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_candidates', candidate.id, candidate, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
    } else if (matchedContact && !candidate.crm_contact_id) {
      candidate = {
        ...candidate,
        crm_contact_id: matchedContact.id,
        crm_company_id: matchedContact.company_id ?? candidate.crm_company_id,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_candidates', candidate.id, candidate, {
        createdAt: candidate.created_at,
        updatedAt: nowStr,
      });
    }

    // Reuse an already queued/leased read_profile job for this public_identifier if present
    let job =
      jobs.find(
        (j) =>
          j.op === 'read_profile' &&
          (j.status === 'queued' || j.status === 'leased') &&
          j.recipient_public_id?.toLowerCase() === normPublicId,
      ) ?? null;

    if (!job) {
      job = {
        id: newPrefixedId('ljob'),
        tenant_id: tenantId,
        op: 'read_profile',
        status: 'queued',
        conversation_id: null,
        conversation_urn: null,
        message_id: null,
        outbox_id: null,
        candidate_id: candidate.id,
        contact_id: matchedContact?.id ?? null,
        recipient_name: candidate.full_name,
        recipient_public_id: publicId,
        recipient_member_id: candidate.member_id,
        body_text: null,
        is_fallback: false,
        fallback_from_job_id: null,
        fallback_child_job_id: null,
        lease_id: null,
        leased_until: null,
        leased_by_token_id: null,
        attempts: 0,
        max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
        outcome_kind: null,
        error_detail: null,
        created_by: user.email,
        created_at: nowStr,
        updated_at: nowStr,
        completed_at: null,
      };
      await putRecord(d1, tenantId, 'linkedin_jobs', job.id, job, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
    }

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.profile_lookup_queued',
      actorId: user.email,
      entityType: 'linkedin_candidate',
      entityId: candidate.id,
      payload: { public_identifier: publicId, job_id: job.id, instant_match: instantMatch },
      createdAt: nowStr,
    });

    return jsonRes(
      {
        ok: true,
        candidate,
        matched_contact: matchedContact,
        job,
        instant_match: instantMatch,
      },
      201,
    );
  }

  // 9. GET /linkedin/candidates
  if (segs.length === 2 && segs[1] === 'candidates' && method === 'GET') {
    const search = new URL(c.req.url).searchParams.get('search')?.trim().toLowerCase() ?? '';
    let candidates = await listRecords<LinkedinCandidateRecord>(
      d1,
      tenantId,
      'linkedin_candidates',
    );
    if (search) {
      candidates = candidates.filter(
        (cand) =>
          cand.full_name.toLowerCase().includes(search) ||
          cand.public_identifier.toLowerCase().includes(search) ||
          (cand.headline ?? '').toLowerCase().includes(search) ||
          (cand.company_name ?? '').toLowerCase().includes(search),
      );
    }
    candidates.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return jsonRes({
      ok: true,
      candidates: candidates.map((cand) => ({
        ...cand,
        crm_linked: Boolean(cand.crm_contact_id),
      })),
    });
  }

  // 10. POST /linkedin/candidates/:id/promote-crm
  if (
    segs.length === 4 &&
    segs[1] === 'candidates' &&
    segs[3] === 'promote-crm' &&
    method === 'POST'
  ) {
    const candidateId = segs[2]!;
    const candidate = await getRecord<LinkedinCandidateRecord>(
      d1,
      tenantId,
      'linkedin_candidates',
      candidateId,
    );
    if (!candidate) return errorRes(404, 'not_found', 'LinkedIn candidate not found.');

    let body: { stage?: string; industry?: string };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const [companies, contacts, conversations] = await Promise.all([
      listRecords<CompanyRecord>(d1, tenantId, 'companies'),
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations'),
    ]);

    // Resolve or create CompanyRecord
    let company: CompanyRecord | null = null;
    const companyName = candidate.company_name?.trim() || inferCompanyFromHeadline(candidate.headline);
    if (candidate.crm_company_id) {
      company = companies.find((co) => co.id === candidate.crm_company_id) ?? null;
    }
    if (!company && companyName) {
      company =
        companies.find(
          (co) => !co.hidden && co.name.trim().toLowerCase() === companyName.toLowerCase(),
        ) ?? null;
      if (!company) {
        const domainSlug = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '');
        company = {
          id: newPrefixedId('co'),
          tenant_id: tenantId,
          name: companyName,
          custom_name: null,
          primary_domain: domainSlug ? `${domainSlug}.com` : null,
          industry: body.industry?.trim() || 'Technology',
          country_code: 'US',
          employee_band: '51-200',
          fit_score: 78,
          email_sync_enabled: true,
          hidden: false,
          custom_props: { source: 'linkedin_bridge_clip' },
          created_at: nowStr,
          updated_at: nowStr,
        };
        await putRecord(d1, tenantId, 'companies', company.id, company, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
      }
    }

    // Resolve or create ContactRecord (idempotent on linkedin_slug)
    const normSlug = candidate.public_identifier.toLowerCase();
    let contact: ContactRecord | null =
      (candidate.crm_contact_id
        ? contacts.find((ct) => ct.id === candidate.crm_contact_id)
        : undefined) ??
      contacts.find(
        (ct) =>
          !ct.hidden &&
          (extractPublicIdentifier(ct.linkedin_slug)?.toLowerCase() === normSlug ||
            extractPublicIdentifier(ct.linkedin_url)?.toLowerCase() === normSlug),
      ) ??
      null;
    const alreadyExisted = Boolean(contact);

    if (!contact) {
      contact = {
        id: newPrefixedId('ct'),
        tenant_id: tenantId,
        company_id: company?.id ?? null,
        full_name: candidate.full_name,
        title: candidate.headline ?? 'LinkedIn Prospect',
        primary_email: null,
        email_status: 'unknown',
        linkedin_slug: candidate.public_identifier,
        linkedin_url: candidate.profile_url,
        country_code: 'US',
        timezone: 'UTC',
        stage: body.stage?.trim() || 'new',
        fit_score: 80,
        fit_breakdown_json: { source: 'linkedin_bridge_clip', relationship: candidate.relationship },
        hidden: false,
        custom_props: { linkedin_candidate_id: candidate.id, member_id: candidate.member_id },
        last_contacted_at: null,
        last_replied_at: null,
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'contacts', contact.id, contact, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
    }

    const updatedCandidate: LinkedinCandidateRecord = {
      ...candidate,
      company_name: company?.name ?? candidate.company_name,
      crm_contact_id: contact.id,
      crm_company_id: company?.id ?? contact.company_id ?? null,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'linkedin_candidates', candidate.id, updatedCandidate, {
      createdAt: candidate.created_at,
      updatedAt: nowStr,
    });

    // Link any existing conversation with this candidate
    for (const conv of conversations) {
      if (
        conv.candidate_id === candidate.id ||
        (conv.participant_public_id &&
          conv.participant_public_id.toLowerCase() === normSlug)
      ) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_conversations',
          conv.id,
          { ...conv, contact_id: contact.id, candidate_id: candidate.id, updated_at: nowStr },
          { createdAt: conv.created_at, updatedAt: nowStr },
        );
      }
    }

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      d1,
      tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: tenantId,
        company_id: company?.id ?? null,
        contact_id: contact.id,
        deal_id: null,
        actor_id: user.email,
        kind: 'linkedin_candidate_promoted',
        channel: 'linkedin',
        summary: `Promoted LinkedIn candidate ${candidate.full_name} to CRM${company ? ` (${company.name})` : ''}.`,
        metadata_json: { candidate_id: candidate.id, already_existed: alreadyExisted },
        occurred_at: nowStr,
      },
      { isSample: false, createdAt: nowStr, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.candidate_promoted_crm',
      actorId: user.email,
      entityType: 'contact',
      entityId: contact.id,
      payload: {
        candidate_id: candidate.id,
        company_id: company?.id ?? null,
        already_existed: alreadyExisted,
      },
      createdAt: nowStr,
    });

    return jsonRes({
      ok: true,
      candidate: { ...updatedCandidate, crm_linked: true },
      company,
      contact,
      already_existed: alreadyExisted,
    });
  }

  // 11. GET /linkedin/jobs
  if (segs.length === 2 && segs[1] === 'jobs' && method === 'GET') {
    await recoverExpiredLeases(d1, tenantId, nowMs);
    const statusFilter = new URL(c.req.url).searchParams.get('status')?.trim().toLowerCase() ?? '';
    let jobs = await listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs');
    const summary = {
      total: jobs.length,
      queued: jobs.filter((j) => j.status === 'queued').length,
      leased: jobs.filter((j) => j.status === 'leased').length,
      completed: jobs.filter((j) => j.status === 'completed').length,
      failed: jobs.filter((j) => j.status === 'failed').length,
      fallback_superseded: jobs.filter((j) => j.status === 'fallback_superseded').length,
      cancelled: jobs.filter((j) => j.status === 'cancelled').length,
    };
    if (statusFilter && statusFilter !== 'all') {
      jobs = jobs.filter((j) => j.status === statusFilter);
    }
    jobs.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return jsonRes({ ok: true, jobs: jobs.slice(0, 100), summary });
  }

  // 12. POST /linkedin/jobs/:id/retry
  if (segs.length === 4 && segs[1] === 'jobs' && segs[3] === 'retry' && method === 'POST') {
    const jobId = segs[2]!;
    const job = await getRecord<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs', jobId);
    if (!job) return errorRes(404, 'not_found', 'Bridge job not found.');
    if (job.status === 'completed') {
      return errorRes(409, 'already_completed', 'Completed jobs cannot be retried.');
    }

    const retried: LinkedinBridgeJobRecord = {
      ...job,
      status: 'queued',
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 0,
      error_detail: null,
      outcome_kind: null,
      updated_at: nowStr,
      completed_at: null,
    };
    await putRecord(d1, tenantId, 'linkedin_jobs', jobId, retried, {
      createdAt: job.created_at,
      updatedAt: nowStr,
    });

    if (job.message_id) {
      const msg = await getRecord<LinkedinMessageRecord>(
        d1,
        tenantId,
        'linkedin_messages',
        job.message_id,
      );
      if (msg) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_messages',
          msg.id,
          { ...msg, delivery_status: 'queued', error_detail: null },
          { createdAt: msg.created_at, updatedAt: nowStr },
        );
      }
    }

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.job_retried',
      actorId: user.email,
      entityType: 'linkedin_job',
      entityId: jobId,
      payload: { op: job.op },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, job: retried });
  }

  // 13. POST /linkedin/jobs/:id/withdraw
  if (segs.length === 4 && segs[1] === 'jobs' && segs[3] === 'withdraw' && method === 'POST') {
    const jobId = segs[2]!;
    const job = await getRecord<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs', jobId);
    if (!job) return errorRes(404, 'not_found', 'Bridge job not found.');

    if (job.status === 'queued' || job.status === 'leased' || job.status === 'failed') {
      const cancelled: LinkedinBridgeJobRecord = {
        ...job,
        status: 'cancelled',
        lease_id: null,
        leased_until: null,
        error_detail: 'Withdrawn by operator.',
        updated_at: nowStr,
        completed_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_jobs', jobId, cancelled, {
        createdAt: job.created_at,
        updatedAt: nowStr,
      });

      if (job.message_id) {
        const msg = await getRecord<LinkedinMessageRecord>(
          d1,
          tenantId,
          'linkedin_messages',
          job.message_id,
        );
        if (msg) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_messages',
            msg.id,
            { ...msg, delivery_status: 'withdrawn', error_detail: 'Withdrawn by operator.' },
            { createdAt: msg.created_at, updatedAt: nowStr },
          );
        }
      }
      if (job.outbox_id) {
        const outboxMsg = await getRecord<OutboxMessageRecord>(
          d1,
          tenantId,
          'outbox',
          job.outbox_id,
        );
        if (outboxMsg) {
          await putRecord(
            d1,
            tenantId,
            'outbox',
            outboxMsg.id,
            { ...outboxMsg, status: 'cancelled', error_detail: 'Withdrawn by operator.' },
            { createdAt: outboxMsg.created_at, updatedAt: nowStr },
          );
        }
      }

      await appendAudit(d1, {
        tenantId,
        action: 'linkedin.job_withdrawn',
        actorId: user.email,
        entityType: 'linkedin_job',
        entityId: jobId,
        payload: { op: job.op, mode: 'cancelled_before_send' },
        createdAt: nowStr,
      });

      return jsonRes({ ok: true, job: cancelled, withdraw_job: null });
    }

    if (job.op === 'send_invite' && job.status === 'completed') {
      const withdrawJob: LinkedinBridgeJobRecord = {
        id: newPrefixedId('ljob'),
        tenant_id: tenantId,
        op: 'withdraw_invite',
        status: 'queued',
        conversation_id: job.conversation_id,
        conversation_urn: job.conversation_urn,
        message_id: job.message_id,
        outbox_id: job.outbox_id,
        candidate_id: job.candidate_id,
        contact_id: job.contact_id,
        recipient_name: job.recipient_name,
        recipient_public_id: job.recipient_public_id,
        recipient_member_id: job.recipient_member_id,
        body_text: null,
        is_fallback: false,
        fallback_from_job_id: job.id,
        fallback_child_job_id: null,
        lease_id: null,
        leased_until: null,
        leased_by_token_id: null,
        attempts: 0,
        max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
        outcome_kind: null,
        error_detail: null,
        created_by: user.email,
        created_at: nowStr,
        updated_at: nowStr,
        completed_at: null,
      };
      await putRecord(d1, tenantId, 'linkedin_jobs', withdrawJob.id, withdrawJob, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'linkedin.invite_withdraw_queued',
        actorId: user.email,
        entityType: 'linkedin_job',
        entityId: withdrawJob.id,
        payload: { original_invite_job_id: job.id },
        createdAt: nowStr,
      });

      return jsonRes({ ok: true, job, withdraw_job: withdrawJob }, 201);
    }

    return errorRes(409, 'cannot_withdraw', `Job in status "${job.status}" cannot be withdrawn.`);
  }

  // Optional cleanup helper for deleting a single clipped candidate if needed
  if (segs.length === 3 && segs[1] === 'candidates' && method === 'DELETE') {
    const deleted = await deleteRecord(d1, tenantId, 'linkedin_candidates', segs[2]!);
    if (!deleted) return errorRes(404, 'not_found', 'Candidate not found.');
    return jsonRes({ ok: true, deleted: true });
  }

  return null;
}

// ===========================================================================
// Public Chrome Extension Handlers (called by `linkedin-bridge-public.ts`)
// ===========================================================================

export interface BridgePollBody {
  extensionVersion?: string | undefined;
  sessionPresent?: boolean | undefined;
  live?: boolean | undefined;
  activity?: boolean | undefined;
  queries?: unknown;
}

export async function handleBridgePoll(
  d1: D1Database,
  tenantId: string,
  tokenCtx: VerifiedBridgeTokenContext,
  body: BridgePollBody,
  nowMs: number,
): Promise<Record<string, unknown>> {
  const nowStr = nowIso(nowMs);
  const config = await getOrInitBridgeConfig(d1, tenantId, nowMs);
  const sessionPresent = body.sessionPresent === true;
  const mergedQueries = mergeCapturedQueries(config.captured_queries, body.queries);

  const nextConfig: LinkedinBridgeConfigRecord = {
    ...config,
    paired: true,
    mode: 'bridge',
    session_present: sessionPresent,
    extension_version: body.extensionVersion?.trim().slice(0, 40) || tokenCtx.extensionVersion || config.extension_version,
    browser_agent: tokenCtx.browserAgent ?? config.browser_agent,
    last_heartbeat_at: nowStr,
    last_seen_at: nowStr,
    captured_queries: mergedQueries,
    updated_at: nowStr,
  };
  await putRecord(d1, tenantId, 'linkedin_bridge', 'default', nextConfig, {
    isSample: false,
    createdAt: config.updated_at,
    updatedAt: nowStr,
  });

  const tasks: BridgeTask[] = [];
  const reads: Array<{ id: string; url: string }> = [];
  let leasedJob: LinkedinBridgeJobRecord | null = null;
  let nextSendAt: string | null = null;

  const backoffActive =
    nextConfig.backoff_until !== null && Date.parse(nextConfig.backoff_until) > nowMs;

  if (sessionPresent && !nextConfig.policy.paused && !backoffActive) {
    // 1. Identity resolution if member_id missing or stale (> 12h)
    const identityAge = nextConfig.identity_checked_at
      ? nowMs - Date.parse(nextConfig.identity_checked_at)
      : Number.POSITIVE_INFINITY;
    if (!nextConfig.member_id || identityAge > 12 * 60 * 60 * 1000) {
      tasks.push({
        id: `identity:${nowMs}`,
        op: 'identity',
        ref: null,
        request: buildMeRequest(),
      });
    }

    // 2. CAS lease at most 1 queued job
    const claimed = await claimNextBridgeJob({
      d1,
      tenantId,
      tokenId: tokenCtx.tokenId,
      nowMs,
      config: nextConfig,
    });
    leasedJob = claimed.job;
    if (claimed.blockedPolicy?.retry_at) {
      nextSendAt = claimed.blockedPolicy.retry_at;
    }

    if (leasedJob) {
      if (leasedJob.op === 'send_dm') {
        const hasValidUrn = isConversationUrn(leasedJob.conversation_urn);
        const hasMemberId = isMemberId(leasedJob.recipient_member_id);
        if (nextConfig.member_id && (hasValidUrn || hasMemberId)) {
          tasks.push({
            id: leasedJob.id,
            op: 'send',
            ref: leasedJob.id,
            leaseId: leasedJob.lease_id,
            request: buildSendMessageRequest({
              selfMemberId: nextConfig.member_id,
              text: leasedJob.body_text ?? '',
              conversationUrn: hasValidUrn ? leasedJob.conversation_urn : null,
              recipientMemberId: hasValidUrn ? null : leasedJob.recipient_member_id,
              originToken: leasedJob.id,
              trackingId: randomTrackingId(),
            }),
          });
        } else if (leasedJob.recipient_public_id) {
          tasks.push({
            id: leasedJob.id,
            op: 'resolveProfile',
            ref: leasedJob.id,
            leaseId: leasedJob.lease_id,
            request: buildProfileLookupRequest(leasedJob.recipient_public_id),
          });
        }
      } else if (leasedJob.op === 'send_invite') {
        if (isMemberId(leasedJob.recipient_member_id)) {
          tasks.push({
            id: leasedJob.id,
            op: 'invite',
            ref: leasedJob.id,
            leaseId: leasedJob.lease_id,
            request: buildInvitationRequest({
              recipientMemberId: leasedJob.recipient_member_id,
              note: leasedJob.body_text,
            }),
          });
        } else if (leasedJob.recipient_public_id) {
          tasks.push({
            id: leasedJob.id,
            op: 'resolveProfile',
            ref: leasedJob.id,
            leaseId: leasedJob.lease_id,
            request: buildProfileLookupRequest(leasedJob.recipient_public_id),
          });
        }
      } else if (leasedJob.op === 'read_profile' && leasedJob.recipient_public_id) {
        tasks.push({
          id: leasedJob.id,
          op: 'lookupContact',
          ref: leasedJob.id,
          leaseId: leasedJob.lease_id,
          request: buildProfileLookupRequest(leasedJob.recipient_public_id),
        });
        reads.push({
          id: leasedJob.id,
          url: `https://www.linkedin.com/in/${leasedJob.recipient_public_id}/`,
        });
      } else if (leasedJob.op === 'sync_conversations' && nextConfig.member_id) {
        tasks.push({
          id: leasedJob.id,
          op: 'conversations',
          ref: leasedJob.id,
          leaseId: leasedJob.lease_id,
          request: buildConversationsRequest(nextConfig.member_id, mergedQueries),
        });
      } else if (
        leasedJob.op === 'sync_messages' &&
        isConversationUrn(leasedJob.conversation_urn)
      ) {
        tasks.push({
          id: leasedJob.id,
          op: 'messages',
          ref: leasedJob.conversation_urn,
          leaseId: leasedJob.lease_id,
          request: buildMessagesRequest(leasedJob.conversation_urn, mergedQueries, nowMs),
        });
      }
    }

    // 3. Periodic conversation inbox refresh when member_id is known
    if (nextConfig.member_id) {
      const sinceSync = nextConfig.last_inbox_sync_at
        ? nowMs - Date.parse(nextConfig.last_inbox_sync_at)
        : Number.POSITIVE_INFINITY;
      const syncInterval = body.live ? 30_000 : 180_000;
      const activityDue = body.activity === true && sinceSync >= 15_000;
      if (
        (sinceSync >= syncInterval || activityDue) &&
        !tasks.some((t) => t.op === 'conversations')
      ) {
        tasks.push({
          id: `conversations:${nowMs}`,
          op: 'conversations',
          ref: null,
          request: buildConversationsRequest(nextConfig.member_id, mergedQueries),
        });
      }

      const conversations = await listRecords<LinkedinConversationRecord>(
        d1,
        tenantId,
        'linkedin_conversations',
      );
      const toRefresh = conversations
        .filter((conv) => conv.needs_message_sync && isConversationUrn(conv.conversation_urn))
        .sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at))
        .slice(0, 2);
      for (const conv of toRefresh) {
        tasks.push({
          id: `messages:${conv.conversation_urn}`,
          op: 'messages',
          ref: conv.conversation_urn,
          request: buildMessagesRequest(conv.conversation_urn, mergedQueries, nowMs),
        });
      }
    }
  }

  const [usage, conversations] = await Promise.all([
    computeLinkedinUsage(d1, tenantId, nowMs),
    listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations'),
  ]);
  const unread = conversations.filter((conv) => conv.unread).length;

  return {
    ok: true,
    tasks,
    reads,
    moreReads: false,
    readGapMs: 10_000,
    pollAfterSeconds: 60,
    leased_job: leasedJob,
    nextSendAt,
    policy: {
      paused: nextConfig.policy.paused,
      daily_invite_limit: nextConfig.policy.daily_invite_limit,
      daily_dm_limit: nextConfig.policy.daily_dm_limit,
    },
    account: {
      memberId: nextConfig.member_id,
      displayName: nextConfig.account_name,
      backoffUntil: nextConfig.backoff_until,
      lastError: nextConfig.last_error,
    },
    stats: {
      unread,
      sentLast24h: usage.dms_today,
      dailySendCap: nextConfig.policy.daily_dm_limit,
      invitesToday: usage.invites_today,
      dailyInviteCap: nextConfig.policy.daily_invite_limit,
    },
  };
}

export interface BridgeResultBody {
  taskId?: string | undefined;
  jobId?: string | undefined;
  op: string;
  ref?: string | null | undefined;
  leaseId?: string | null | undefined;
  status: number;
  body: string;
  finalUrl?: string | null | undefined;
  error?: string | null | undefined;
}

export async function handleBridgeResult(
  d1: D1Database,
  tenantId: string,
  tokenCtx: VerifiedBridgeTokenContext,
  body: BridgeResultBody,
  nowMs: number,
): Promise<Record<string, unknown>> {
  const nowStr = nowIso(nowMs);
  const config = await getOrInitBridgeConfig(d1, tenantId, nowMs);
  const outcome = classifyVoyagerOutcome({
    status: Number(body.status ?? 0),
    body: typeof body.body === 'string' ? body.body : JSON.stringify(body.body ?? {}),
    finalUrl: body.finalUrl ?? null,
    error: body.error ?? null,
  });

  const recordSessionBackoff = async (detail: string, minutes: number) => {
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
      {
        ...config,
        last_error: detail,
        last_error_at: nowStr,
        backoff_until: nowIso(nowMs + minutes * 60 * 1000),
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );
  };

  // 1. Identity (`/voyager/api/me`)
  if (body.op === 'identity' || body.op === 'resolve_identity') {
    if (outcome.kind !== 'ok') {
      await recordSessionBackoff(outcome.detail, outcome.kind === 'throttled' ? 30 : 10);
      return { ok: true, outcome: outcome.kind };
    }
    const parsed = parseVoyagerProfile(outcome.json);
    if (!parsed || !parsed.member_id) {
      return { ok: true, outcome: 'unparseable_identity' };
    }
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
      {
        ...config,
        member_id: parsed.member_id,
        public_identifier: parsed.public_identifier,
        account_name: parsed.full_name,
        headline: parsed.headline,
        identity_checked_at: nowStr,
        backoff_until: null,
        last_error: null,
        last_error_at: null,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );
    return { ok: true, outcome: 'ok', member_id: parsed.member_id, account_name: parsed.full_name };
  }

  // 2. Conversations Sync
  if (body.op === 'conversations' || body.op === 'sync_conversations') {
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
      { ...config, last_inbox_sync_at: nowStr, updated_at: nowStr },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );
    if (outcome.kind !== 'ok') {
      if (outcome.kind === 'session' || outcome.kind === 'throttled' || outcome.kind === 'challenge') {
        await recordSessionBackoff(outcome.detail, outcome.kind === 'throttled' ? 30 : 10);
      }
      return { ok: true, outcome: outcome.kind };
    }
    const gqlErr = extractGraphqlError(outcome.json);
    if (gqlErr) {
      const nextQueries = { ...config.captured_queries };
      delete nextQueries.messengerConversations;
      await putRecord(
        d1,
        tenantId,
        'linkedin_bridge',
        'default',
        {
          ...config,
          captured_queries: nextQueries,
          last_error: `Inbox sync failed: ${gqlErr}`,
          last_error_at: nowStr,
          updated_at: nowStr,
        },
        { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
      );
      return { ok: true, outcome: 'graphql_error', detail: gqlErr };
    }

    const parsedConvs = parseVoyagerConversations(outcome.json, config.member_id ?? '');
    const existingConvs = await listRecords<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
    );
    const byUrn = new Map(existingConvs.map((c) => [c.conversation_urn, c]));
    let syncedCount = 0;

    for (const pc of parsedConvs) {
      const known = byUrn.get(pc.urn);
      const primaryParticipant = pc.participants[0];
      const latestMsg = pc.messages[pc.messages.length - 1];
      const lastActivityStr = pc.last_activity_at_ms
        ? nowIso(pc.last_activity_at_ms)
        : (known?.last_activity_at ?? nowStr);

      const convId = known?.id ?? newPrefixedId('lconv');
      const convRecord: LinkedinConversationRecord = {
        id: convId,
        tenant_id: tenantId,
        conversation_urn: pc.urn,
        contact_id: known?.contact_id ?? null,
        candidate_id: known?.candidate_id ?? null,
        participant_name:
          primaryParticipant?.name ?? pc.title ?? known?.participant_name ?? 'LinkedIn Member',
        participant_headline: primaryParticipant?.headline ?? known?.participant_headline ?? null,
        participant_company: primaryParticipant?.company ?? known?.participant_company ?? null,
        participant_member_id: primaryParticipant?.member_id ?? known?.participant_member_id ?? null,
        participant_public_id:
          primaryParticipant?.public_identifier ?? known?.participant_public_id ?? null,
        participant_profile_url:
          primaryParticipant?.profile_url ?? known?.participant_profile_url ?? null,
        relationship: known?.relationship ?? 'connected',
        participants: pc.participants.length > 0 ? pc.participants : (known?.participants ?? []),
        unread: pc.unread,
        unread_count: pc.unread ? Math.max(1, known?.unread_count ?? 1) : 0,
        last_message_preview: latestMsg
          ? previewText(latestMsg.body)
          : (known?.last_message_preview ?? null),
        last_message_direction: latestMsg
          ? latestMsg.direction
          : (known?.last_message_direction ?? null),
        last_message_sender: latestMsg
          ? latestMsg.sender_name
          : (known?.last_message_sender ?? null),
        last_activity_at: lastActivityStr,
        needs_message_sync: !known || !known.messages_synced_at,
        messages_synced_at: known?.messages_synced_at ?? null,
        fallback_triggered: known?.fallback_triggered ?? false,
        fallback_note: known?.fallback_note ?? null,
        created_at: known?.created_at ?? nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_conversations', convId, convRecord, {
        isSample: false,
        createdAt: convRecord.created_at,
        updatedAt: nowStr,
      });
      syncedCount += 1;

      for (const m of pc.messages) {
        const msgId = `lmsg_${(await sha256Hex(m.urn)).slice(0, 16)}`;
        const sentStr = nowIso(m.sent_at_ms);
        await putRecord<LinkedinMessageRecord>(
          d1,
          tenantId,
          'linkedin_messages',
          msgId,
          {
            id: msgId,
            tenant_id: tenantId,
            conversation_id: convId,
            message_urn: m.urn,
            sender_member_id: m.sender_member_id,
            sender_name: m.sender_name,
            direction: m.direction,
            kind: 'dm',
            body: m.body,
            delivery_status: 'delivered',
            job_id: null,
            fallback_from_job_id: null,
            error_detail: null,
            sent_at: sentStr,
            created_at: sentStr,
          },
          { isSample: false, createdAt: sentStr, updatedAt: nowStr },
        );
      }
    }
    return { ok: true, outcome: 'ok', synced_conversations: syncedCount };
  }

  // 3. Messages Sync for a single conversation
  if (body.op === 'messages' || body.op === 'sync_messages') {
    const convUrn = body.ref ?? '';
    const existingConvs = await listRecords<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
    );
    const conv = existingConvs.find((c) => c.conversation_urn === convUrn);
    if (!conv) return { ok: true, outcome: 'conversation_not_found' };

    if (outcome.kind !== 'ok') {
      await putRecord(
        d1,
        tenantId,
        'linkedin_conversations',
        conv.id,
        { ...conv, needs_message_sync: false, messages_synced_at: nowStr, updated_at: nowStr },
        { createdAt: conv.created_at, updatedAt: nowStr },
      );
      if (outcome.kind === 'session' || outcome.kind === 'throttled' || outcome.kind === 'challenge') {
        await recordSessionBackoff(outcome.detail, 15);
      }
      return { ok: true, outcome: outcome.kind };
    }

    const parsedMsgs = parseVoyagerMessages(outcome.json, config.member_id ?? '', convUrn);
    for (const m of parsedMsgs) {
      const msgId = `lmsg_${(await sha256Hex(m.urn)).slice(0, 16)}`;
      const sentStr = nowIso(m.sent_at_ms);
      await putRecord<LinkedinMessageRecord>(
        d1,
        tenantId,
        'linkedin_messages',
        msgId,
        {
          id: msgId,
          tenant_id: tenantId,
          conversation_id: conv.id,
          message_urn: m.urn,
          sender_member_id: m.sender_member_id,
          sender_name: m.sender_name,
          direction: m.direction,
          kind: 'dm',
          body: m.body,
          delivery_status: 'delivered',
          job_id: null,
          fallback_from_job_id: null,
          error_detail: null,
          sent_at: sentStr,
          created_at: sentStr,
        },
        { isSample: false, createdAt: sentStr, updatedAt: nowStr },
      );
    }

    const latest = parsedMsgs[parsedMsgs.length - 1];
    await putRecord(
      d1,
      tenantId,
      'linkedin_conversations',
      conv.id,
      {
        ...conv,
        needs_message_sync: false,
        messages_synced_at: nowStr,
        last_message_preview: latest ? previewText(latest.body) : conv.last_message_preview,
        last_message_direction: latest ? latest.direction : conv.last_message_direction,
        last_message_sender: latest ? latest.sender_name : conv.last_message_sender,
        last_activity_at: latest ? nowIso(latest.sent_at_ms) : conv.last_activity_at,
        updated_at: nowStr,
      },
      { createdAt: conv.created_at, updatedAt: nowStr },
    );
    return { ok: true, outcome: 'ok', synced_messages: parsedMsgs.length };
  }

  // Locate target bridge job for send/invite/resolveProfile/lookupContact/withdraw_invite
  const jobId = body.jobId ?? body.ref ?? body.taskId ?? '';
  const job = jobId
    ? await getRecord<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs', jobId)
    : null;
  if (!job) return { ok: true, outcome: 'job_not_found' };
  if (body.leaseId && job.lease_id && job.lease_id !== body.leaseId) {
    return { ok: true, outcome: 'stale_lease_ignored' };
  }

  // 4. Profile Resolution / Lookup (`resolveProfile`, `lookupContact`, `read_profile`)
  if (body.op === 'resolveProfile' || body.op === 'lookupContact' || body.op === 'read_profile') {
    if (outcome.kind !== 'ok') {
      const failedJob: LinkedinBridgeJobRecord = {
        ...job,
        status: 'failed',
        lease_id: null,
        leased_until: null,
        outcome_kind: outcome.kind,
        error_detail: outcome.detail,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_jobs', job.id, failedJob, {
        createdAt: job.created_at,
        updatedAt: nowStr,
      });
      if (outcome.kind === 'session' || outcome.kind === 'throttled' || outcome.kind === 'challenge') {
        await recordSessionBackoff(outcome.detail, 15);
      }
      return { ok: true, outcome: outcome.kind };
    }

    const parsed = parseVoyagerProfile(outcome.json, job.recipient_public_id);
    if (parsed && job.candidate_id) {
      const cand = await getRecord<LinkedinCandidateRecord>(
        d1,
        tenantId,
        'linkedin_candidates',
        job.candidate_id,
      );
      if (cand) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_candidates',
          cand.id,
          {
            ...cand,
            member_id: parsed.member_id ?? cand.member_id,
            full_name: parsed.full_name || cand.full_name,
            headline: parsed.headline ?? cand.headline,
            company_name: parsed.company ?? cand.company_name,
            location: parsed.location ?? cand.location,
            relationship: parsed.relationship !== 'unknown' ? parsed.relationship : cand.relationship,
            last_checked_at: nowStr,
            updated_at: nowStr,
          },
          { createdAt: cand.created_at, updatedAt: nowStr },
        );
      }
    }

    if (body.op === 'resolveProfile' && parsed?.member_id) {
      // If a DM was attempted to a non-connection, immediately plan DM -> Invite fallback!
      if (job.op === 'send_dm' && parsed.relationship === 'none') {
        const plan = planLinkedinFallback({
          failedJob: { ...job, recipient_member_id: parsed.member_id, recipient_name: parsed.full_name },
          outcome: {
            kind: 'not_connected',
            status: 422,
            code: 'NOT_CONNECTED',
            detail: 'Profile check showed recipient is not a 1st-degree connection.',
          },
        });
        if (plan.shouldFallback) {
          const fallbackJob = await createAutomaticFallbackJob({
            d1,
            tenantId,
            failedJob: { ...job, recipient_member_id: parsed.member_id, recipient_name: parsed.full_name },
            fallbackNote: plan.fallbackNote,
            reason: plan.reason,
            nowMs,
            actorId: tokenCtx.userEmail,
          });
          return { ok: true, outcome: 'fallback_queued', fallback_job: fallbackJob };
        }
      }

      // Otherwise requeue the job now that member_id is resolved
      await putRecord(
        d1,
        tenantId,
        'linkedin_jobs',
        job.id,
        {
          ...job,
          status: 'queued',
          recipient_member_id: parsed.member_id,
          recipient_name: parsed.full_name || job.recipient_name,
          lease_id: null,
          leased_until: null,
          attempts: 0,
          updated_at: nowStr,
        },
        { createdAt: job.created_at, updatedAt: nowStr },
      );
      return { ok: true, outcome: 'resolved_and_requeued', member_id: parsed.member_id };
    }

    // Standard `read_profile` / `lookupContact` job completion
    await putRecord(
      d1,
      tenantId,
      'linkedin_jobs',
      job.id,
      {
        ...job,
        status: 'completed',
        recipient_member_id: parsed?.member_id ?? job.recipient_member_id,
        lease_id: null,
        leased_until: null,
        outcome_kind: 'ok',
        error_detail: null,
        updated_at: nowStr,
        completed_at: nowStr,
      },
      { createdAt: job.created_at, updatedAt: nowStr },
    );
    return { ok: true, outcome: 'ok', profile: parsed };
  }

  // 5. Direct Message Delivery (`send` / `send_dm`)
  if (body.op === 'send' || body.op === 'send_dm') {
    if (outcome.kind !== 'ok') {
      // Check automatic DM -> Invite fallback planner!
      const fallbackPlan = planLinkedinFallback({ failedJob: job, outcome });
      if (fallbackPlan.shouldFallback) {
        const fallbackJob = await createAutomaticFallbackJob({
          d1,
          tenantId,
          failedJob: job,
          fallbackNote: fallbackPlan.fallbackNote,
          reason: fallbackPlan.reason,
          nowMs,
          actorId: tokenCtx.userEmail,
        });
        return { ok: true, outcome: 'fallback_queued', fallback_job: fallbackJob };
      }

      await putRecord(
        d1,
        tenantId,
        'linkedin_jobs',
        job.id,
        {
          ...job,
          status: 'failed',
          lease_id: null,
          leased_until: null,
          outcome_kind: outcome.kind,
          error_detail: outcome.detail,
          updated_at: nowStr,
        },
        { createdAt: job.created_at, updatedAt: nowStr },
      );
      if (job.message_id) {
        const msg = await getRecord<LinkedinMessageRecord>(
          d1,
          tenantId,
          'linkedin_messages',
          job.message_id,
        );
        if (msg) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_messages',
            msg.id,
            { ...msg, delivery_status: 'failed', error_detail: outcome.detail },
            { createdAt: msg.created_at, updatedAt: nowStr },
          );
        }
      }
      if (outcome.kind === 'session' || outcome.kind === 'throttled' || outcome.kind === 'challenge') {
        await recordSessionBackoff(outcome.detail, outcome.kind === 'throttled' ? 30 : 10);
      }
      return { ok: true, outcome: outcome.kind, detail: outcome.detail };
    }

    const sent = parseVoyagerSendResult(outcome.json, body.body);
    const sentStr = sent.sentAtMs ? nowIso(sent.sentAtMs) : nowStr;

    await putRecord(
      d1,
      tenantId,
      'linkedin_jobs',
      job.id,
      {
        ...job,
        status: 'completed',
        conversation_urn: sent.conversationUrn ?? job.conversation_urn,
        lease_id: null,
        leased_until: null,
        outcome_kind: 'ok',
        error_detail: null,
        updated_at: nowStr,
        completed_at: sentStr,
      },
      { createdAt: job.created_at, updatedAt: nowStr },
    );

    if (job.message_id) {
      const msg = await getRecord<LinkedinMessageRecord>(
        d1,
        tenantId,
        'linkedin_messages',
        job.message_id,
      );
      if (msg) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_messages',
          msg.id,
          {
            ...msg,
            message_urn: sent.messageUrn ?? msg.message_urn,
            delivery_status: 'sent',
            error_detail: null,
            sent_at: sentStr,
          },
          { createdAt: msg.created_at, updatedAt: nowStr },
        );
      }
    }

    if (job.conversation_id) {
      const conv = await getRecord<LinkedinConversationRecord>(
        d1,
        tenantId,
        'linkedin_conversations',
        job.conversation_id,
      );
      if (conv) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_conversations',
          conv.id,
          {
            ...conv,
            conversation_urn: sent.conversationUrn ?? conv.conversation_urn,
            relationship: 'connected',
            last_activity_at: sentStr,
            updated_at: nowStr,
          },
          { createdAt: conv.created_at, updatedAt: nowStr },
        );
      }
    }

    if (job.outbox_id) {
      const outboxMsg = await getRecord<OutboxMessageRecord>(d1, tenantId, 'outbox', job.outbox_id);
      if (outboxMsg) {
        await putRecord(
          d1,
          tenantId,
          'outbox',
          outboxMsg.id,
          {
            ...outboxMsg,
            status: 'sent',
            is_real_send_fact: true,
            sent_at: sentStr,
            provider_message_id: sent.messageUrn ?? job.id,
            error_detail: null,
          },
          { createdAt: outboxMsg.created_at, updatedAt: nowStr },
        );
      }
    }

    await incrementLinkedinAccountCounter(d1, tenantId, 'dm', nowStr);
    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.dm_sent',
      actorId: tokenCtx.userEmail,
      principalKind: 'extension',
      entityType: 'linkedin_job',
      entityId: job.id,
      payload: { conversation_id: job.conversation_id, message_urn: sent.messageUrn },
      createdAt: nowStr,
    });
    return { ok: true, outcome: 'sent', message_urn: sent.messageUrn };
  }

  // 6. Connection Invitation (`invite` / `send_invite`)
  if (body.op === 'invite' || body.op === 'send_invite') {
    if (outcome.kind === 'session' || outcome.kind === 'throttled' || outcome.kind === 'challenge') {
      await recordSessionBackoff(outcome.detail, outcome.kind === 'throttled' ? 30 : 10);
      await putRecord(
        d1,
        tenantId,
        'linkedin_jobs',
        job.id,
        {
          ...job,
          status: 'failed',
          lease_id: null,
          leased_until: null,
          outcome_kind: outcome.kind,
          error_detail: outcome.detail,
          updated_at: nowStr,
        },
        { createdAt: job.created_at, updatedAt: nowStr },
      );
      return { ok: true, outcome: outcome.kind };
    }

    const invOutcome = parseVoyagerInvitationResult(body.status, body.body);
    if (invOutcome.kind === 'sent') {
      await putRecord(
        d1,
        tenantId,
        'linkedin_jobs',
        job.id,
        {
          ...job,
          status: 'completed',
          lease_id: null,
          leased_until: null,
          outcome_kind: 'sent',
          error_detail: null,
          updated_at: nowStr,
          completed_at: nowStr,
        },
        { createdAt: job.created_at, updatedAt: nowStr },
      );
      if (job.message_id) {
        const msg = await getRecord<LinkedinMessageRecord>(
          d1,
          tenantId,
          'linkedin_messages',
          job.message_id,
        );
        if (msg) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_messages',
            msg.id,
            { ...msg, delivery_status: 'sent', error_detail: null, sent_at: nowStr },
            { createdAt: msg.created_at, updatedAt: nowStr },
          );
        }
      }
      if (job.conversation_id) {
        const conv = await getRecord<LinkedinConversationRecord>(
          d1,
          tenantId,
          'linkedin_conversations',
          job.conversation_id,
        );
        if (conv) {
          await putRecord(
            d1,
            tenantId,
            'linkedin_conversations',
            conv.id,
            { ...conv, relationship: 'pending', updated_at: nowStr },
            { createdAt: conv.created_at, updatedAt: nowStr },
          );
        }
      }
      if (job.outbox_id) {
        const outboxMsg = await getRecord<OutboxMessageRecord>(
          d1,
          tenantId,
          'outbox',
          job.outbox_id,
        );
        if (outboxMsg) {
          await putRecord(
            d1,
            tenantId,
            'outbox',
            outboxMsg.id,
            {
              ...outboxMsg,
              status: 'sent',
              is_real_send_fact: true,
              sent_at: nowStr,
              provider_message_id: invOutcome.invitationUrn ?? job.id,
            },
            { createdAt: outboxMsg.created_at, updatedAt: nowStr },
          );
        }
      }
      await incrementLinkedinAccountCounter(d1, tenantId, 'invite', nowStr);
      await appendAudit(d1, {
        tenantId,
        action: 'linkedin.invite_sent',
        actorId: tokenCtx.userEmail,
        principalKind: 'extension',
        entityType: 'linkedin_job',
        entityId: job.id,
        payload: { is_fallback: job.is_fallback, invitation_urn: invOutcome.invitationUrn },
        createdAt: nowStr,
      });
      return { ok: true, outcome: 'sent', invitation_urn: invOutcome.invitationUrn };
    }

    await putRecord(
      d1,
      tenantId,
      'linkedin_jobs',
      job.id,
      {
        ...job,
        status: 'failed',
        lease_id: null,
        leased_until: null,
        outcome_kind: invOutcome.kind,
        error_detail: invOutcome.detail,
        updated_at: nowStr,
      },
      { createdAt: job.created_at, updatedAt: nowStr },
    );
    if (job.message_id) {
      const msg = await getRecord<LinkedinMessageRecord>(
        d1,
        tenantId,
        'linkedin_messages',
        job.message_id,
      );
      if (msg) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_messages',
          msg.id,
          { ...msg, delivery_status: 'failed', error_detail: invOutcome.detail },
          { createdAt: msg.created_at, updatedAt: nowStr },
        );
      }
    }
    return { ok: true, outcome: invOutcome.kind, detail: invOutcome.detail };
  }

  // 7. Withdraw Invite
  if (body.op === 'withdraw_invite') {
    await putRecord(
      d1,
      tenantId,
      'linkedin_jobs',
      job.id,
      {
        ...job,
        status: outcome.kind === 'ok' ? 'completed' : 'failed',
        lease_id: null,
        leased_until: null,
        outcome_kind: outcome.kind,
        error_detail: outcome.kind === 'ok' ? null : outcome.detail,
        updated_at: nowStr,
        completed_at: outcome.kind === 'ok' ? nowStr : null,
      },
      { createdAt: job.created_at, updatedAt: nowStr },
    );
    return { ok: true, outcome: outcome.kind };
  }

  return { ok: true, outcome: 'ignored' };
}

export interface BridgeProfileReadBody {
  readId?: string | undefined;
  jobId?: string | undefined;
  page?: {
    url?: string | undefined;
    section?: string | undefined;
    name?: string | undefined;
    title?: string | undefined;
    photo?: string | undefined;
    lines?: string[] | undefined;
  } | undefined;
  profile?: unknown;
  error?: string | undefined;
}

export async function handleBridgeProfileRead(
  d1: D1Database,
  tenantId: string,
  tokenCtx: VerifiedBridgeTokenContext,
  body: BridgeProfileReadBody,
  nowMs: number,
): Promise<Record<string, unknown>> {
  const nowStr = nowIso(nowMs);
  const jobId = body.jobId ?? body.readId ?? null;
  const job = jobId
    ? await getRecord<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs', jobId)
    : null;

  if (body.error && !body.page && !body.profile) {
    if (job) {
      await putRecord(
        d1,
        tenantId,
        'linkedin_jobs',
        job.id,
        {
          ...job,
          status: 'failed',
          lease_id: null,
          leased_until: null,
          error_detail: body.error.slice(0, 300),
          updated_at: nowStr,
        },
        { createdAt: job.created_at, updatedAt: nowStr },
      );
    }
    return { ok: true, status: 'failed', error: body.error };
  }

  const parsed = parseVoyagerProfile(body.page ?? body.profile, job?.recipient_public_id);
  if (!parsed || !parsed.public_identifier) {
    return { ok: false, error: 'Could not parse LinkedIn profile payload.' };
  }

  const candidates = await listRecords<LinkedinCandidateRecord>(
    d1,
    tenantId,
    'linkedin_candidates',
  );
  const normSlug = parsed.public_identifier.toLowerCase();
  const existing = candidates.find((c) => c.public_identifier.toLowerCase() === normSlug) ?? null;

  const candidate: LinkedinCandidateRecord = existing
    ? {
        ...existing,
        member_id: parsed.member_id ?? existing.member_id,
        full_name: parsed.full_name || existing.full_name,
        headline: parsed.headline ?? existing.headline,
        company_name: parsed.company ?? existing.company_name,
        location: parsed.location ?? existing.location,
        photo_url: parsed.photo_url ?? existing.photo_url,
        relationship:
          parsed.relationship !== 'unknown' ? parsed.relationship : existing.relationship,
        summary_lines:
          parsed.summary_lines.length > 0 ? parsed.summary_lines : existing.summary_lines,
        last_checked_at: nowStr,
        updated_at: nowStr,
      }
    : {
        id: newPrefixedId('lcand'),
        tenant_id: tenantId,
        public_identifier: parsed.public_identifier,
        member_id: parsed.member_id,
        full_name: parsed.full_name,
        headline: parsed.headline,
        company_name: parsed.company,
        location: parsed.location,
        profile_url:
          parsed.profile_url ?? `https://www.linkedin.com/in/${parsed.public_identifier}`,
        photo_url: parsed.photo_url,
        relationship: parsed.relationship,
        source: 'profile_lookup',
        campaign_id: null,
        lawful_basis: 'legitimate_interest',
        crm_contact_id: null,
        crm_company_id: null,
        summary_lines: parsed.summary_lines,
        last_checked_at: nowStr,
        created_at: nowStr,
        updated_at: nowStr,
      };

  await putRecord(d1, tenantId, 'linkedin_candidates', candidate.id, candidate, {
    isSample: false,
    createdAt: candidate.created_at,
    updatedAt: nowStr,
  });

  if (job) {
    await putRecord(
      d1,
      tenantId,
      'linkedin_jobs',
      job.id,
      {
        ...job,
        status: 'completed',
        candidate_id: candidate.id,
        recipient_name: candidate.full_name,
        recipient_member_id: candidate.member_id,
        lease_id: null,
        leased_until: null,
        outcome_kind: 'ok',
        error_detail: null,
        updated_at: nowStr,
        completed_at: nowStr,
      },
      { createdAt: job.created_at, updatedAt: nowStr },
    );
  }

  await appendAudit(d1, {
    tenantId,
    action: 'linkedin.profile_read_completed',
    actorId: tokenCtx.userEmail,
    principalKind: 'extension',
    entityType: 'linkedin_candidate',
    entityId: candidate.id,
    payload: { public_identifier: candidate.public_identifier, lines: candidate.summary_lines.length },
    createdAt: nowStr,
  });

  return { ok: true, status: 'done', candidate };
}

export interface BridgeClipBody {
  action?: 'campaigns' | 'add' | undefined;
  campaignId?: string | undefined;
  lawfulBasis?: 'legitimate_interest' | 'consent' | undefined;
  promoteToCrm?: boolean | undefined;
  page?: {
    url?: string | undefined;
    section?: string | undefined;
    name?: string | undefined;
    title?: string | undefined;
    photo?: string | undefined;
    lines?: string[] | undefined;
  } | undefined;
  url?: string | undefined;
  name?: string | undefined;
  headline?: string | undefined;
  company?: string | undefined;
}

export async function handleBridgeClip(
  d1: D1Database,
  tenantId: string,
  tokenCtx: VerifiedBridgeTokenContext,
  body: BridgeClipBody,
  nowMs: number,
): Promise<Record<string, unknown>> {
  const nowStr = nowIso(nowMs);

  // 1. Return available campaigns for the Chrome extension popup picker
  if (body.action === 'campaigns') {
    const campaigns = await listRecords<CampaignRecord>(d1, tenantId, 'campaigns');
    const items = campaigns.map((camp) => ({
      id: camp.id,
      title: camp.name,
      name: camp.name,
      status: camp.status,
    }));
    const list =
      items.length > 0
        ? [
            { id: 'crm_general', title: 'Elephant CRM (General Pipeline)', name: 'Elephant CRM (General Pipeline)', status: 'active' },
            ...items,
          ]
        : [
            { id: 'crm_general', title: 'Elephant CRM (General Pipeline)', name: 'Elephant CRM (General Pipeline)', status: 'active' },
          ];
    return {
      ok: true,
      campaigns: list,
      activeCampaignId: list[0]?.id ?? 'crm_general',
    };
  }

  // 2. Clip profile into `linkedin_candidates`
  const payloadSource = body.page ?? {
    url: body.url,
    name: body.name,
    headline: body.headline,
    company: body.company,
  };
  const parsed = parseVoyagerProfile(payloadSource);
  if (!parsed || !parsed.public_identifier) {
    return {
      ok: true,
      outcome: {
        status: 'refused',
        reason: 'This page is not a LinkedIn profile (linkedin.com/in/...).',
      },
    };
  }

  const [candidates, contacts] = await Promise.all([
    listRecords<LinkedinCandidateRecord>(d1, tenantId, 'linkedin_candidates'),
    listRecords<ContactRecord>(d1, tenantId, 'contacts'),
  ]);

  const normSlug = parsed.public_identifier.toLowerCase();
  const existing = candidates.find((c) => c.public_identifier.toLowerCase() === normSlug) ?? null;
  const matchedContact =
    contacts.find(
      (ct) =>
        !ct.hidden &&
        (extractPublicIdentifier(ct.linkedin_slug)?.toLowerCase() === normSlug ||
          extractPublicIdentifier(ct.linkedin_url)?.toLowerCase() === normSlug),
    ) ?? null;

  const lawfulBasis =
    body.lawfulBasis === 'consent' ? 'consent' : 'legitimate_interest';
  const campaignId =
    body.campaignId && body.campaignId !== 'crm_general'
      ? body.campaignId.trim().slice(0, 120)
      : (existing?.campaign_id ?? null);

  const candidate: LinkedinCandidateRecord = existing
    ? {
        ...existing,
        member_id: parsed.member_id ?? existing.member_id,
        full_name: parsed.full_name || existing.full_name,
        headline: parsed.headline ?? existing.headline,
        company_name: parsed.company ?? existing.company_name,
        location: parsed.location ?? existing.location,
        photo_url: parsed.photo_url ?? existing.photo_url,
        source: 'extension_clip',
        campaign_id: campaignId,
        lawful_basis: lawfulBasis,
        crm_contact_id: existing.crm_contact_id ?? matchedContact?.id ?? null,
        crm_company_id: existing.crm_company_id ?? matchedContact?.company_id ?? null,
        summary_lines:
          parsed.summary_lines.length > 0 ? parsed.summary_lines : existing.summary_lines,
        last_checked_at: nowStr,
        updated_at: nowStr,
      }
    : {
        id: newPrefixedId('lcand'),
        tenant_id: tenantId,
        public_identifier: parsed.public_identifier,
        member_id: parsed.member_id,
        full_name: parsed.full_name,
        headline: parsed.headline,
        company_name: parsed.company,
        location: parsed.location,
        profile_url:
          parsed.profile_url ?? `https://www.linkedin.com/in/${parsed.public_identifier}`,
        photo_url: parsed.photo_url,
        relationship: parsed.relationship,
        source: 'extension_clip',
        campaign_id: campaignId,
        lawful_basis: lawfulBasis,
        crm_contact_id: matchedContact?.id ?? null,
        crm_company_id: matchedContact?.company_id ?? null,
        summary_lines: parsed.summary_lines,
        last_checked_at: nowStr,
        created_at: nowStr,
        updated_at: nowStr,
      };

  await putRecord(d1, tenantId, 'linkedin_candidates', candidate.id, candidate, {
    isSample: false,
    createdAt: candidate.created_at,
    updatedAt: nowStr,
  });

  await appendAudit(d1, {
    tenantId,
    action: 'linkedin.profile_clipped',
    actorId: tokenCtx.userEmail,
    principalKind: 'extension',
    entityType: 'linkedin_candidate',
    entityId: candidate.id,
    payload: {
      public_identifier: candidate.public_identifier,
      campaign_id: campaignId,
      status: existing ? 'updated' : 'added',
    },
    createdAt: nowStr,
  });

  return {
    ok: true,
    candidate,
    outcome: {
      status: existing ? 'updated' : 'added',
      name: candidate.full_name,
      candidateId: candidate.id,
      read: {
        lines: candidate.summary_lines.length,
        jobs: Math.max(1, candidate.summary_lines.filter((l) => /\b20\d{2}\b/.test(l)).length),
        sections: ['Top Card', 'Experience'],
      },
    },
  };
}
