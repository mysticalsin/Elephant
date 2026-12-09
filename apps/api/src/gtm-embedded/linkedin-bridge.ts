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
import { isFeatureEnabled, recordOpsAlert } from './governance.js';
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
  putRecordsIfMissingBatch,
  randomChars,
  randomHex,
  type BatchRecordInput,
} from './store.js';
import { buildElephantExtensionZip } from './linkedin-extension-zip.js';

// ===========================================================================
// Constants & Token Security (`elbr_` long-lived Bearer tokens)
// ===========================================================================

export const BRIDGE_TOKEN_PREFIX = 'elbr_' as const;
const BRIDGE_TOKEN_REGEX = /^elbr_[A-Za-z0-9_-]{20,128}$/;
export const PRIMARY_FOUNDER_EMAIL = 'tony.walteur@gmail.com';
export const LEASE_DURATION_MS = 90_000;
export const HEARTBEAT_CONNECTED_WINDOW_MS = 120_000;
export const INVITE_NOTE_MAX_CHARS = 300;
export const DM_MAX_CHARS = 8_000;
export const DEFAULT_MAX_JOB_ATTEMPTS = 3;
const TRACKING_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Per-user storage key inside the `linkedin_bridge` collection for multi-account isolation. */
export function bridgeConfigKey(userId: string): string {
  return `bridge_${userId}`;
}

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
  owner_user_id?: string | null | undefined;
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
  consecutive_errors?: number | undefined;
  last_error: string | null;
  last_error_at: string | null;
  captured_queries: CapturedQueries;
  policy: LinkedinBridgePolicy;
  pair_token_hash: string | null;
  pair_token_expires_at: string | null;
  updated_at: string;
}

export interface LinkedinBridgeVerifyCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface LinkedinBridgeVerifyResult {
  ok: true;
  ready_for_live_send: boolean;
  heartbeat_age_seconds: number | null;
  session_present: boolean;
  captured_query_count: number;
  identity: {
    member_id: string | null;
    account_name: string | null;
    public_identifier: string | null;
  };
  headroom: {
    invites_remaining: number;
    daily_invite_limit: number;
    dms_remaining: number;
    daily_dm_limit: number;
  };
  backoff_until: string | null;
  last_error: string | null;
  checks: LinkedinBridgeVerifyCheck[];
  probe_job_id: string | null;
  next_action: string;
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
  owner_user_id?: string | null | undefined;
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
  | 'resolve_identity'
  | 'sync_me';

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
  owner_user_id?: string | null | undefined;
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
  autopilot_campaign_id?: string | null | undefined;
  autopilot_enrollment_id?: string | null | undefined;
  fallback_dm_to_invite?: boolean | undefined;
}

export type LinkedinAutopilotStepKind =
  | 'connect_or_dm'
  | 'dm_followup'
  | 'video_or_landing_touch'
  | 'booking_nudge';

export interface LinkedinAutopilotStep {
  step_number: number;
  kind: LinkedinAutopilotStepKind;
  delay_days: number;
  template: string;
  attach_booking_slug?: string | null;
  attach_landing_slug?: string | null;
  attach_video_title?: string | null;
  auto_personalize: boolean;
}

export interface LinkedinAutopilotCampaignStats {
  enrolled: number;
  active: number;
  sent: number;
  replied: number;
  booked: number;
}

export interface LinkedinAutopilotCampaign {
  id: string;
  name: string;
  status: 'active' | 'paused';
  mode: 'autopilot' | 'review_first';
  target_persona: string;
  fallback_dm_to_invite: boolean;
  stop_on_reply: boolean;
  daily_new_prospects_cap: number;
  steps: LinkedinAutopilotStep[];
  stats: LinkedinAutopilotCampaignStats;
  created_at: string;
  updated_at: string;
}

export type LinkedinAutopilotEnrollmentStatus =
  | 'queued'
  | 'in_progress'
  | 'waiting_delay'
  | 'replied'
  | 'completed'
  | 'paused'
  | 'failed';

export interface LinkedinAutopilotHistoryEntry {
  step: number;
  action: string;
  preview: string;
  at: string;
  job_id?: string;
}

export interface LinkedinAutopilotEnrollment {
  id: string;
  campaign_id: string;
  contact_id?: string | null;
  candidate_id?: string | null;
  full_name: string;
  headline: string;
  company: string;
  linkedin_url: string;
  status: LinkedinAutopilotEnrollmentStatus;
  current_step: number;
  next_run_at: string | null;
  last_job_id?: string | null;
  last_message_preview?: string | null;
  history: LinkedinAutopilotHistoryEntry[];
  created_at: string;
  updated_at: string;
}

export interface TickAutopilotResult {
  ok: true;
  checked: number;
  dispatched: number;
  replied_stopped: number;
  paused_or_blocked: number;
  jobs_created: LinkedinBridgeJobRecord[];
  outbox_created: OutboxMessageRecord[];
}

// ===========================================================================
// Voyager Protocol Builders & Parsers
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

export function countCapturedQueries(captured?: CapturedQueries | null): number {
  if (!captured || typeof captured !== 'object') return 0;
  let total = 0;
  for (const list of Object.values(captured)) {
    if (Array.isArray(list)) total += list.length;
  }
  return total;
}

function isPrimaryFounderEmail(userEmail?: string | null): boolean {
  return Boolean(userEmail && userEmail.trim().toLowerCase() === PRIMARY_FOUNDER_EMAIL);
}

function isConversationVisibleToUser(
  conv: LinkedinConversationRecord,
  userId?: string | null,
): boolean {
  if (!userId) return true;
  if (conv.owner_user_id) return conv.owner_user_id === userId;
  // Seeded showcase conversations carry no owner_user_id and stay visible for demo/onboarding.
  return true;
}

function isJobVisibleToUser(
  job: LinkedinBridgeJobRecord,
  userId?: string | null,
  userEmail?: string | null,
): boolean {
  if (!userId) return true;
  if (job.owner_user_id) return job.owner_user_id === userId;
  if (job.created_by === 'system') return true;
  if (userEmail && job.created_by.toLowerCase() === userEmail.toLowerCase()) return true;
  if (isPrimaryFounderEmail(userEmail)) return true;
  return false;
}

function isJobClaimableByUser(
  job: LinkedinBridgeJobRecord,
  userId?: string | null,
  userEmail?: string | null,
  configOwnerUserId?: string | null,
): boolean {
  if (!userId) return true;
  if (job.owner_user_id) return job.owner_user_id === userId;
  if (job.created_by === 'system') return false;
  if (userEmail && job.created_by.toLowerCase() === userEmail.toLowerCase()) return true;
  if (isPrimaryFounderEmail(userEmail)) return true;
  if (configOwnerUserId === userId && job.created_by === 'autopilot') return true;
  return false;
}

function buildBridgeConfigRecord(
  id: string,
  tenantId: string,
  nowStr: string,
  ownerUserId: string | null,
  existing?: Partial<LinkedinBridgeConfigRecord> | null,
): LinkedinBridgeConfigRecord {
  const basePolicy = defaultBridgePolicy(nowStr);
  if (!existing) {
    return {
      id,
      tenant_id: tenantId,
      owner_user_id: ownerUserId,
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
      consecutive_errors: 0,
      last_error: null,
      last_error_at: null,
      captured_queries: {},
      policy: basePolicy,
      pair_token_hash: null,
      pair_token_expires_at: null,
      updated_at: nowStr,
    };
  }
  return {
    id,
    tenant_id: tenantId,
    owner_user_id: ownerUserId ?? existing.owner_user_id ?? null,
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
    consecutive_errors: typeof existing.consecutive_errors === 'number' ? existing.consecutive_errors : 0,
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
}

export async function getOrInitBridgeConfig(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  userId?: string,
  userEmail?: string,
): Promise<LinkedinBridgeConfigRecord> {
  const nowStr = nowIso(nowMs);
  const cleanUserId = userId?.trim() || '';

  if (!cleanUserId) {
    const existingDefault = await getRecord<Partial<LinkedinBridgeConfigRecord>>(
      d1,
      tenantId,
      'linkedin_bridge',
      'default',
    );
    if (existingDefault) {
      return buildBridgeConfigRecord(
        'default',
        tenantId,
        nowStr,
        existingDefault.owner_user_id ?? null,
        existingDefault,
      );
    }
    const freshDefault = buildBridgeConfigRecord('default', tenantId, nowStr, null, null);
    await putRecord(d1, tenantId, 'linkedin_bridge', 'default', freshDefault, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    return freshDefault;
  }

  const key = bridgeConfigKey(cleanUserId);
  const existingUserConfig = await getRecord<Partial<LinkedinBridgeConfigRecord>>(
    d1,
    tenantId,
    'linkedin_bridge',
    key,
  );
  if (existingUserConfig) {
    let merged = buildBridgeConfigRecord(key, tenantId, nowStr, cleanUserId, existingUserConfig);
    // If legacy callers wrote identity directly to `'default'` for this exact owner, preserve it seamlessly.
    if (!merged.member_id) {
      const legacyDefault = await getRecord<Partial<LinkedinBridgeConfigRecord>>(
        d1,
        tenantId,
        'linkedin_bridge',
        'default',
      );
      if (legacyDefault?.member_id && legacyDefault.owner_user_id === cleanUserId) {
        merged = {
          ...merged,
          member_id: legacyDefault.member_id,
          public_identifier: legacyDefault.public_identifier ?? merged.public_identifier,
          account_name: legacyDefault.account_name ?? merged.account_name,
          headline: legacyDefault.headline ?? merged.headline,
          identity_checked_at: legacyDefault.identity_checked_at ?? merged.identity_checked_at,
        };
        await putRecord(d1, tenantId, 'linkedin_bridge', key, merged, {
          isSample: false,
          createdAt: merged.updated_at,
          updatedAt: nowStr,
        });
      }
    }
    return merged;
  }

  // Per-user key not found yet: migrate `'default'` ONLY for the primary founder or unowned/matching `'default'`.
  const legacyDefault = await getRecord<Partial<LinkedinBridgeConfigRecord>>(
    d1,
    tenantId,
    'linkedin_bridge',
    'default',
  );
  let shouldAdoptDefault = false;
  if (legacyDefault) {
    if (legacyDefault.owner_user_id === cleanUserId) {
      shouldAdoptDefault = true;
    } else if (!legacyDefault.owner_user_id) {
      if (isPrimaryFounderEmail(userEmail)) {
        shouldAdoptDefault = true;
      } else {
        const tokens = await listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens');
        const ownedByAnotherUser = tokens.some(
          (tok) => tok.revoked_at === null && tok.user_id !== cleanUserId,
        );
        if (!ownedByAnotherUser) {
          shouldAdoptDefault = true;
        }
      }
    }
  }

  if (shouldAdoptDefault && legacyDefault) {
    const migrated = buildBridgeConfigRecord(key, tenantId, nowStr, cleanUserId, legacyDefault);
    await putRecord(d1, tenantId, 'linkedin_bridge', key, migrated, {
      isSample: false,
      createdAt: migrated.updated_at,
      updatedAt: nowStr,
    });
    if (legacyDefault.owner_user_id !== cleanUserId) {
      const stampedDefault = buildBridgeConfigRecord(
        'default',
        tenantId,
        nowStr,
        cleanUserId,
        legacyDefault,
      );
      await putRecord(d1, tenantId, 'linkedin_bridge', 'default', stampedDefault, {
        isSample: false,
        createdAt: stampedDefault.updated_at,
        updatedAt: nowStr,
      });
    }
    return migrated;
  }

  const freshIsolated = buildBridgeConfigRecord(key, tenantId, nowStr, cleanUserId, null);
  await putRecord(d1, tenantId, 'linkedin_bridge', key, freshIsolated, {
    isSample: false,
    createdAt: nowStr,
    updatedAt: nowStr,
  });
  return freshIsolated;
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
  userId?: string,
  userEmail?: string,
): Promise<LinkedinUsageSnapshot> {
  const [jobs, liAccounts] = await Promise.all([
    listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
    listRecords<LinkedinAccountRecord>(d1, tenantId, 'linkedin_accounts'),
  ]);

  const cleanUserId = userId?.trim() || '';
  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;

  let invitesToday = 0;
  let invites7d = 0;
  let dmsToday = 0;
  let lookupsToday = 0;
  let lastWriteMs: number | null = null;

  for (const job of jobs) {
    if (cleanUserId) {
      if (job.owner_user_id) {
        if (job.owner_user_id !== cleanUserId) continue;
      } else if (job.created_by === 'system') {
        // Seeded showcase jobs do not consume a real user's daily quota.
        continue;
      } else if (
        !(userEmail && job.created_by.toLowerCase() === userEmail.toLowerCase()) &&
        !isPrimaryFounderEmail(userEmail)
      ) {
        continue;
      }
    }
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

  // Respect account-level counters only for unscoped calls or the matching user's LinkedIn account.
  const matchingLi = cleanUserId
    ? liAccounts.find(
        (acc) =>
          acc.id === `li_${cleanUserId}` ||
          (acc as LinkedinAccountRecord & { owner_user_id?: string }).owner_user_id === cleanUserId,
      ) ?? (isPrimaryFounderEmail(userEmail) ? liAccounts[0] : undefined)
    : liAccounts[0];
  if (matchingLi) {
    invitesToday = Math.max(invitesToday, matchingLi.invites_today ?? 0);
    invites7d = Math.max(invites7d, matchingLi.invites_7d ?? 0);
    dmsToday = Math.max(dmsToday, matchingLi.dms_today ?? 0);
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
 * Enforces Elephant LinkedIn safety guardrails: pause switch, cooldown backoff,
 * quiet hours, daily/weekly invite caps (default 20/day), daily message cap (default 40/day),
 * and minimum spacing gap between outbound actions.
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
      detail: policy.paused_reason || 'Elephant LinkedIn outreach is currently paused.',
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
        detail: 'LinkedIn sync is cooling down briefly after a rate or session notice.',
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
  userId?: string | undefined;
  userEmail?: string | undefined;
}): Promise<{ job: LinkedinBridgeJobRecord | null; blockedPolicy: LinkedinPolicyEvaluation | null }> {
  const { d1, tenantId, tokenId, nowMs, config, userId, userEmail } = opts;
  await recoverExpiredLeases(d1, tenantId, nowMs);

  const [rows, usage] = await Promise.all([
    listRecordsWithMeta<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
    computeLinkedinUsage(d1, tenantId, nowMs, userId, userEmail),
  ]);

  const opPriority = (op: LinkedinJobOp): number =>
    op === 'sync_me' || op === 'resolve_identity' ? 0 : 1;

  const queuedRows = rows
    .filter(
      (row) =>
        row.data.status === 'queued' &&
        isJobClaimableByUser(row.data, userId, userEmail, config.owner_user_id),
    )
    .sort((a, b) => {
      const prioDiff = opPriority(a.data.op) - opPriority(b.data.op);
      if (prioDiff !== 0) return prioDiff;
      return a.data.created_at.localeCompare(b.data.created_at);
    });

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
  opts?: { mergeMissing?: boolean },
): Promise<void> {
  await seedLinkedinAutopilot(d1, tenantId, nowMs, opts);

  const existingConversations = await listRecords<LinkedinConversationRecord>(
    d1,
    tenantId,
    'linkedin_conversations',
  );
  if (!opts?.mergeMissing && existingConversations.length > 0) return;

  await getOrInitBridgeConfig(d1, tenantId, nowMs);

  const hour = 60 * 60 * 1000;
  const min = 60 * 1000;

  // 1. Seed 6 realistic synced 2-way LinkedIn conversations (zero em dashes)
  const conv1Id = 'lconv_clara_northwind';
  const conv2Id = 'lconv_marcus_veridian';
  const conv3Id = 'lconv_elena_helios';
  const conv4Id = 'lconv_soren_nordic';
  const conv5Id = 'lconv_camille_alan';
  const conv6Id = 'lconv_julien_qonto';

  const t1Start = nowIso(nowMs - 18 * hour);
  const t1Reply = nowIso(nowMs - 45 * min);
  const t2Attempt = nowIso(nowMs - 6 * hour);
  const t2Fallback = nowIso(nowMs - 6 * hour + 2 * min);
  const t3Start = nowIso(nowMs - 26 * hour);
  const t3Reply = nowIso(nowMs - 11 * hour);
  const t3Followup = nowIso(nowMs - 3 * hour);
  const t4Attempt = nowIso(nowMs - 8 * hour);
  const t4Fallback = nowIso(nowMs - 8 * hour + 2 * min);
  const t5Start = nowIso(nowMs - 22 * hour);
  const t5Reply = nowIso(nowMs - 2 * hour);
  const t5Followup = nowIso(nowMs - 55 * min);
  const t6Start = nowIso(nowMs - 34 * hour);
  const t6Reply = nowIso(nowMs - 16 * hour);
  const t6Confirm = nowIso(nowMs - 4 * hour);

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
    {
      id: conv4Id,
      tenant_id: tenantId,
      conversation_urn:
        'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-NordicSoren004)',
      contact_id: null,
      candidate_id: 'lcand_soren_nordic',
      participant_name: 'Soren Lindholm',
      participant_headline: 'VP Engineering at Nordic Ledger',
      participant_company: 'Nordic Ledger',
      participant_member_id: 'ACoAASorenNordic04',
      participant_public_id: 'soren-lindholm-eng',
      participant_profile_url: 'https://www.linkedin.com/in/soren-lindholm-eng',
      relationship: 'pending',
      participants: [
        {
          member_id: 'ACoAASorenNordic04',
          public_identifier: 'soren-lindholm-eng',
          name: 'Soren Lindholm',
          headline: 'VP Engineering at Nordic Ledger',
          company: 'Nordic Ledger',
          profile_url: 'https://www.linkedin.com/in/soren-lindholm-eng',
        },
      ],
      unread: false,
      unread_count: 0,
      last_message_preview:
        'Hi Soren, noticed Nordic Ledger scaling EU payments compliance. Would love to connect and share our 2-min sovereign GTM briefing.',
      last_message_direction: 'outbound',
      last_message_sender: 'You',
      last_activity_at: t4Fallback,
      needs_message_sync: false,
      messages_synced_at: t4Fallback,
      fallback_triggered: true,
      fallback_note:
        'DM rejected (NOT_CONNECTED, HTTP 422). Automatically converted to a 131-char personalized connection invite.',
      created_at: t4Attempt,
      updated_at: t4Fallback,
    },
    {
      id: conv5Id,
      tenant_id: tenantId,
      conversation_urn:
        'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-AlanCamille005)',
      contact_id: 'ct_sample_camille',
      candidate_id: null,
      participant_name: 'Camille Laurent',
      participant_headline: 'Chief Revenue Officer at Alan',
      participant_company: 'Alan',
      participant_member_id: 'ACoAACamilleAlan05',
      participant_public_id: 'camille-laurent-cro',
      participant_profile_url: 'https://www.linkedin.com/in/camille-laurent-cro',
      relationship: 'connected',
      participants: [
        {
          member_id: 'ACoAACamilleAlan05',
          public_identifier: 'camille-laurent-cro',
          name: 'Camille Laurent',
          headline: 'Chief Revenue Officer at Alan',
          company: 'Alan',
          profile_url: 'https://www.linkedin.com/in/camille-laurent-cro',
        },
      ],
      unread: true,
      unread_count: 1,
      last_message_preview:
        'Love the Rainmakers Cohort 01 royalty structure. Let us cover both our Paris enterprise proof room and a co-authored InsurTech skill on Tuesday.',
      last_message_direction: 'inbound',
      last_message_sender: 'Camille Laurent',
      last_activity_at: t5Followup,
      needs_message_sync: false,
      messages_synced_at: t5Followup,
      fallback_triggered: false,
      fallback_note: null,
      created_at: t5Start,
      updated_at: t5Followup,
    },
    {
      id: conv6Id,
      tenant_id: tenantId,
      conversation_urn:
        'urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAElephantOwner01,2-QontoJulien006)',
      contact_id: 'ct_sample_julien',
      candidate_id: null,
      participant_name: 'Julien Delacroix',
      participant_headline: 'Head of Enterprise Sales at Qonto',
      participant_company: 'Qonto',
      participant_member_id: 'ACoAAJulienQonto06',
      participant_public_id: 'julien-delacroix-sales',
      participant_profile_url: 'https://www.linkedin.com/in/julien-delacroix-sales',
      relationship: 'connected',
      participants: [
        {
          member_id: 'ACoAAJulienQonto06',
          public_identifier: 'julien-delacroix-sales',
          name: 'Julien Delacroix',
          headline: 'Head of Enterprise Sales at Qonto',
          company: 'Qonto',
          profile_url: 'https://www.linkedin.com/in/julien-delacroix-sales',
        },
      ],
      unread: false,
      unread_count: 0,
      last_message_preview:
        'Booked our Founders Discovery slot for Tuesday morning with Vincent. Bringing Claire from RevOps so we can review the multi-country rollout together.',
      last_message_direction: 'inbound',
      last_message_sender: 'Julien Delacroix',
      last_activity_at: t6Confirm,
      needs_message_sync: false,
      messages_synced_at: t6Confirm,
      fallback_triggered: false,
      fallback_note: null,
      created_at: t6Start,
      updated_at: t6Confirm,
    },
  ];

  // 2. Seed multi-turn messages (including automatic DM -> Invite fallback on Marcus Vance & Soren Lindholm)
  const dmFallbackJobId = 'ljob_marcus_dm_orig';
  const inviteFallbackJobId = 'ljob_marcus_invite_fb';
  const sorenDmFallbackJobId = 'ljob_soren_dm_orig';
  const sorenInviteFallbackJobId = 'ljob_soren_invite_fb';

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
    {
      id: 'lmsg_soren_1',
      tenant_id: tenantId,
      conversation_id: conv4Id,
      message_urn: null,
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Hi Soren, noticed Nordic Ledger scaling EU payments compliance across Stockholm and Frankfurt. Would love to share our 2-minute sovereign GTM briefing and walkthrough.',
      delivery_status: 'fallback_queued',
      job_id: sorenDmFallbackJobId,
      fallback_from_job_id: null,
      error_detail: 'NOT_CONNECTED (HTTP 422): Automatically converted to personalized connection invite.',
      sent_at: t4Attempt,
      created_at: t4Attempt,
    },
    {
      id: 'lmsg_soren_2',
      tenant_id: tenantId,
      conversation_id: conv4Id,
      message_urn: 'urn:li:msg_message:seed-soren-fb',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'invite_fallback',
      body: 'Hi Soren, noticed Nordic Ledger scaling EU payments compliance. Would love to connect and share our 2-min sovereign GTM briefing.',
      delivery_status: 'sent',
      job_id: sorenInviteFallbackJobId,
      fallback_from_job_id: sorenDmFallbackJobId,
      error_detail: null,
      sent_at: t4Fallback,
      created_at: t4Fallback,
    },
    {
      id: 'lmsg_camille_1',
      tenant_id: tenantId,
      conversation_id: conv5Id,
      message_urn: 'urn:li:msg_message:seed-camille-1',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Hi Camille, we are inviting 20 founding European revenue leaders into Rainmakers Cohort 01 to publish signed enterprise GTM playbooks with automatic royalty metering. Would love your perspective given Alan scaling across France, Belgium, and Spain.',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t5Start,
      created_at: t5Start,
    },
    {
      id: 'lmsg_camille_2',
      tenant_id: tenantId,
      conversation_id: conv5Id,
      message_urn: 'urn:li:msg_message:seed-camille-2',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Shared the private Rainmakers Cohort 01 creator brief here: /p/rain-rainmakers-cohort-01. Zero lock-in and full cryptographic attribution per verified send.',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t5Reply,
      created_at: t5Reply,
    },
    {
      id: 'lmsg_camille_3',
      tenant_id: tenantId,
      conversation_id: conv5Id,
      message_urn: 'urn:li:msg_message:seed-camille-3',
      sender_member_id: 'ACoAACamilleAlan05',
      sender_name: 'Camille Laurent',
      direction: 'inbound',
      kind: 'dm',
      body: 'Love the Rainmakers Cohort 01 royalty structure. Let us cover both our Paris enterprise proof room and a co-authored InsurTech skill on Tuesday.',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t5Followup,
      created_at: t5Followup,
    },
    {
      id: 'lmsg_julien_1',
      tenant_id: tenantId,
      conversation_id: conv6Id,
      message_urn: 'urn:li:msg_message:seed-julien-1',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Hi Julien, congrats on Qonto crossing 500k European SMEs. We built Elephant to give pan-EU sales teams cited account research, bespoke landing rooms, and native e-sign under one roof. Open to a quick demo?',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t6Start,
      created_at: t6Start,
    },
    {
      id: 'lmsg_julien_2',
      tenant_id: tenantId,
      conversation_id: conv6Id,
      message_urn: 'urn:li:msg_message:seed-julien-2',
      sender_member_id: 'ACoAAElephantOwner01',
      sender_name: 'You',
      direction: 'outbound',
      kind: 'dm',
      body: 'Here is our direct founders booking link if you want to pick a 30-minute slot with Vincent and Tony: /book/founders-discovery',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t6Reply,
      created_at: t6Reply,
    },
    {
      id: 'lmsg_julien_3',
      tenant_id: tenantId,
      conversation_id: conv6Id,
      message_urn: 'urn:li:msg_message:seed-julien-3',
      sender_member_id: 'ACoAAJulienQonto06',
      sender_name: 'Julien Delacroix',
      direction: 'inbound',
      kind: 'dm',
      body: 'Booked our Founders Discovery slot for Tuesday morning with Vincent. Bringing Claire from RevOps so we can review the multi-country rollout together.',
      delivery_status: 'delivered',
      job_id: null,
      fallback_from_job_id: null,
      error_detail: null,
      sent_at: t6Confirm,
      created_at: t6Confirm,
    },
  ];

  // 3. Seed job history showcasing automatic DM -> Invite fallbacks (zero queued jobs so live leasing stays clean)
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
    {
      id: sorenDmFallbackJobId,
      tenant_id: tenantId,
      op: 'send_dm',
      status: 'fallback_superseded',
      conversation_id: conv4Id,
      conversation_urn: conversations[3]!.conversation_urn,
      message_id: 'lmsg_soren_1',
      outbox_id: null,
      candidate_id: 'lcand_soren_nordic',
      contact_id: null,
      recipient_name: 'Soren Lindholm',
      recipient_public_id: 'soren-lindholm-eng',
      recipient_member_id: 'ACoAASorenNordic04',
      body_text: messages[7]!.body,
      is_fallback: false,
      fallback_from_job_id: null,
      fallback_child_job_id: sorenInviteFallbackJobId,
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 1,
      max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
      outcome_kind: 'not_connected',
      error_detail: 'DM rejected (NOT_CONNECTED, HTTP 422). Superseded by automatic invite fallback.',
      created_by: 'system',
      created_at: t4Attempt,
      updated_at: t4Fallback,
      completed_at: t4Fallback,
    },
    {
      id: sorenInviteFallbackJobId,
      tenant_id: tenantId,
      op: 'send_invite',
      status: 'completed',
      conversation_id: conv4Id,
      conversation_urn: conversations[3]!.conversation_urn,
      message_id: 'lmsg_soren_2',
      outbox_id: null,
      candidate_id: 'lcand_soren_nordic',
      contact_id: null,
      recipient_name: 'Soren Lindholm',
      recipient_public_id: 'soren-lindholm-eng',
      recipient_member_id: 'ACoAASorenNordic04',
      body_text: messages[8]!.body,
      is_fallback: true,
      fallback_from_job_id: sorenDmFallbackJobId,
      fallback_child_job_id: null,
      lease_id: null,
      leased_until: null,
      leased_by_token_id: null,
      attempts: 1,
      max_attempts: DEFAULT_MAX_JOB_ATTEMPTS,
      outcome_kind: 'ok',
      error_detail: null,
      created_by: 'system',
      created_at: t4Fallback,
      updated_at: t4Fallback,
      completed_at: t4Fallback,
    },
  ];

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

  const batch: BatchRecordInput[] = [
    ...conversations.map((conv) => ({
      collection: 'linkedin_conversations' as const,
      id: conv.id,
      data: conv,
      isSample: true,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
    })),
    ...messages.map((msg) => ({
      collection: 'linkedin_messages' as const,
      id: msg.id,
      data: msg,
      isSample: true,
      createdAt: msg.created_at,
      updatedAt: msg.created_at,
    })),
    ...seedJobs.map((job) => ({
      collection: 'linkedin_jobs' as const,
      id: job.id,
      data: job,
      isSample: true,
      createdAt: job.created_at,
      updatedAt: job.updated_at,
    })),
    ...candidates.map((cand) => ({
      collection: 'linkedin_candidates' as const,
      id: cand.id,
      data: cand,
      isSample: true,
      createdAt: cand.created_at,
      updatedAt: cand.updated_at,
    })),
  ];

  await putRecordsIfMissingBatch(d1, tenantId, batch);
}

// ===========================================================================
// Automatic Reach-Out (LinkedIn Autopilot Sequences Engine)
// ===========================================================================

const VALID_AUTOPILOT_STEP_KINDS: ReadonlySet<LinkedinAutopilotStepKind> = new Set([
  'connect_or_dm',
  'dm_followup',
  'video_or_landing_touch',
  'booking_nudge',
]);

function readableNameFromSlug(slug: string): string {
  const tokens = slug
    .replace(/-[0-9a-f]{6,}$/i, '')
    .split(/[-_.]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !/^\d+$/.test(t));
  if (tokens.length === 0) return 'LinkedIn Prospect';
  return tokens
    .slice(0, 3)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function defaultAutopilotSteps(targetPersona?: string): LinkedinAutopilotStep[] {
  const audienceHint = targetPersona?.trim() || 'your team';
  return [
    {
      step_number: 1,
      kind: 'connect_or_dm',
      delay_days: 0,
      template: `Hi {{first_name}}, noticed {{company}} growing fast. We help teams like ${audienceHint} turn warm LinkedIn threads into booked calls with Rain inside Elephant. Open to connecting?`,
      attach_booking_slug: null,
      attach_landing_slug: null,
      attach_video_title: null,
      auto_personalize: true,
    },
    {
      step_number: 2,
      kind: 'video_or_landing_touch',
      delay_days: 2,
      template:
        'Thanks for connecting {{first_name}}. Put together a tailored 2-minute walkthrough and brief for {{company}} here: {{landing_link}}. Curious how you handle outreach today.',
      attach_booking_slug: null,
      attach_landing_slug: 'rain-northwind-cloud',
      attach_video_title: '2-Min Rain Walkthrough',
      auto_personalize: true,
    },
    {
      step_number: 3,
      kind: 'booking_nudge',
      delay_days: 3,
      template:
        'Hi {{first_name}}, if simplifying warm outbound and bookings is on your list this quarter, you can pick a 15-minute slot directly here: {{booking_link}}',
      attach_booking_slug: 'founders-discovery',
      attach_landing_slug: null,
      attach_video_title: null,
      auto_personalize: true,
    },
  ];
}

function sanitizeAutopilotSteps(rawSteps: unknown, targetPersona?: string): LinkedinAutopilotStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return defaultAutopilotSteps(targetPersona);
  }
  const cleaned: LinkedinAutopilotStep[] = [];
  for (let idx = 0; idx < Math.min(rawSteps.length, 8); idx += 1) {
    const item = rawSteps[idx];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawKind = typeof obj.kind === 'string' ? obj.kind : 'dm_followup';
    const kind: LinkedinAutopilotStepKind = VALID_AUTOPILOT_STEP_KINDS.has(
      rawKind as LinkedinAutopilotStepKind,
    )
      ? (rawKind as LinkedinAutopilotStepKind)
      : 'dm_followup';
    const template =
      typeof obj.template === 'string' && obj.template.trim()
        ? obj.template.trim().replace(/\u2014/g, ', ').slice(0, 2000)
        : 'Hi {{first_name}}, quick follow-up regarding {{company}}.';
    cleaned.push({
      step_number: cleaned.length + 1,
      kind,
      delay_days: clampInt(obj.delay_days, cleaned.length === 0 ? 0 : 2, 0, 30),
      template,
      attach_booking_slug:
        typeof obj.attach_booking_slug === 'string' && obj.attach_booking_slug.trim()
          ? obj.attach_booking_slug.trim().replace(/^\/+|\/+$/g, '').slice(0, 120)
          : null,
      attach_landing_slug:
        typeof obj.attach_landing_slug === 'string' && obj.attach_landing_slug.trim()
          ? obj.attach_landing_slug.trim().replace(/^\/+|\/+$/g, '').slice(0, 120)
          : null,
      attach_video_title:
        typeof obj.attach_video_title === 'string' && obj.attach_video_title.trim()
          ? obj.attach_video_title.trim().slice(0, 140)
          : null,
      auto_personalize: obj.auto_personalize !== false,
    });
  }
  return cleaned.length > 0 ? cleaned : defaultAutopilotSteps(targetPersona);
}

function recomputeAutopilotStats(
  enrollments: readonly LinkedinAutopilotEnrollment[],
  priorBooked = 0,
): LinkedinAutopilotCampaignStats {
  let active = 0;
  let sent = 0;
  let replied = 0;
  for (const enr of enrollments) {
    if (enr.status === 'queued' || enr.status === 'in_progress' || enr.status === 'waiting_delay') {
      active += 1;
    }
    if (enr.status === 'replied') {
      replied += 1;
    }
    const outboundTouches = enr.history.filter(
      (h) =>
        h.action === 'dm_queued' ||
        h.action === 'invite_queued' ||
        h.action === 'invite_fallback_sent' ||
        h.action === 'dm_sent' ||
        h.action === 'queued_for_review',
    ).length;
    sent += outboundTouches;
  }
  return {
    enrolled: enrollments.length,
    active,
    sent,
    replied,
    booked: Math.max(priorBooked, 0),
  };
}

function renderAutopilotTemplate(opts: {
  step: LinkedinAutopilotStep;
  enrollment: LinkedinAutopilotEnrollment;
  appOrigin: string;
  isInvite: boolean;
  voiceBannedPhrases: readonly string[];
}): string {
  const { step, enrollment, appOrigin, isInvite, voiceBannedPhrases } = opts;
  const origin = appOrigin.replace(/\/+$/, '') || DEFAULT_ELEPHANT_ORIGIN;
  const firstName = enrollment.full_name.trim().split(/\s+/)[0] || 'there';
  const company = enrollment.company.trim() || 'your team';
  const headline = enrollment.headline.trim() || 'your role';
  const bookingSlug = step.attach_booking_slug?.trim() || 'founders-discovery';
  const landingSlug = step.attach_landing_slug?.trim() || 'rain-northwind-cloud';
  const bookingLink = `${origin}/book/${bookingSlug}`;
  const landingLink = `${origin}/p/${landingSlug}`;
  const videoTitle = step.attach_video_title?.trim() || '2-minute walkthrough';

  let rendered = step.template
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName)
    .replace(/\{\{\s*full_name\s*\}\}/gi, enrollment.full_name.trim() || firstName)
    .replace(/\{\{\s*company\s*\}\}/gi, company)
    .replace(/\{\{\s*headline\s*\}\}/gi, headline)
    .replace(/\{\{\s*booking_link\s*\}\}/gi, bookingLink)
    .replace(/\{\{\s*landing_link\s*\}\}/gi, landingLink)
    .replace(/\{\{\s*video_title\s*\}\}/gi, videoTitle)
    .replace(/\u2014|\u2013/g, ', ');

  if (step.auto_personalize && voiceBannedPhrases.length > 0) {
    for (const phrase of voiceBannedPhrases) {
      const clean = phrase.trim();
      if (!clean || clean.length < 3) continue;
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      rendered = rendered.replace(new RegExp(escaped, 'gi'), '').replace(/\s{2,}/g, ' ').trim();
    }
  }

  if (!isInvite) {
    if (step.attach_landing_slug && !rendered.includes(landingLink)) {
      rendered = `${rendered}\n\nTailored brief: ${landingLink}`;
    }
    if (step.attach_booking_slug && !rendered.includes(bookingLink)) {
      rendered = `${rendered}\n\nBook a quick slot: ${bookingLink}`;
    }
  }

  rendered = rendered.replace(/\u2014|\u2013/g, ', ').trim();
  if (isInvite && rendered.length > INVITE_NOTE_MAX_CHARS) {
    rendered = buildCompactInviteNote(rendered, enrollment.full_name);
  }
  return rendered.slice(0, DM_MAX_CHARS);
}

/**
 * Idempotently seeds three ready-to-use Rain Automatic Reach-Out sequences
 * and 8 realistic live prospect progress stages.
 */
export async function seedLinkedinAutopilot(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  opts?: { mergeMissing?: boolean },
): Promise<void> {
  const existing = await listRecords<LinkedinAutopilotCampaign>(
    d1,
    tenantId,
    'linkedin_autopilot_campaigns',
  );
  if (!opts?.mergeMissing && existing.length > 0) return;

  const hour = 60 * 60 * 1000;
  const min = 60 * 1000;
  const createdBase = nowIso(nowMs - 48 * hour);
  const updatedBase = nowIso(nowMs - 45 * min);

  const camp1: LinkedinAutopilotCampaign = {
    id: 'lap_eu_fintech_founders',
    name: 'European FinTech Founders: Connect → Video → Booking',
    status: 'active',
    mode: 'autopilot',
    target_persona:
      'Founders, CTOs & VPs Engineering at European FinTech & SaaS teams (50-500 seats)',
    fallback_dm_to_invite: true,
    stop_on_reply: true,
    daily_new_prospects_cap: 15,
    steps: [
      {
        step_number: 1,
        kind: 'connect_or_dm',
        delay_days: 0,
        template:
          'Hi {{first_name}}, saw {{company}} expanding across European markets. We built Rain inside Elephant so founders run warm LinkedIn sequences and bookings right from Chrome. Open to connecting?',
        attach_booking_slug: null,
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
      {
        step_number: 2,
        kind: 'video_or_landing_touch',
        delay_days: 2,
        template:
          'Thanks for connecting {{first_name}}. Put together a tailored brief and 2-minute walkthrough for {{company}} here: {{landing_link}}. Happy to hear your thoughts.',
        attach_booking_slug: null,
        attach_landing_slug: 'rain-northwind-cloud',
        attach_video_title: '2-Min Rain Architecture Walkthrough',
        auto_personalize: true,
      },
      {
        step_number: 3,
        kind: 'booking_nudge',
        delay_days: 3,
        template:
          'Hi {{first_name}}, if cutting enterprise review cycles is a priority this quarter, feel free to grab a quick 15-minute slot here: {{booking_link}}',
        attach_booking_slug: 'founders-discovery',
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
    ],
    stats: { enrolled: 3, active: 2, sent: 2, replied: 1, booked: 1 },
    created_at: createdBase,
    updated_at: updatedBase,
  };

  const camp2: LinkedinAutopilotCampaign = {
    id: 'lap_enterprise_platform',
    name: 'Enterprise Platform Leaders: Warm DM → Agreement',
    status: 'paused',
    mode: 'review_first',
    target_persona: 'CTOs, CISOs & Chief Revenue Officers at Enterprise Infrastructure companies',
    fallback_dm_to_invite: true,
    stop_on_reply: true,
    daily_new_prospects_cap: 10,
    steps: [
      {
        step_number: 1,
        kind: 'connect_or_dm',
        delay_days: 0,
        template:
          'Hi {{first_name}}, noticed {{company}} scaling enterprise deployments across Europe. We help leadership teams unify warm outreach, tailored briefs, and agreements in Elephant. Worth a quick note?',
        attach_booking_slug: null,
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
      {
        step_number: 2,
        kind: 'booking_nudge',
        delay_days: 3,
        template:
          'Hi {{first_name}}, happy to share a concise pilot outline for {{company}} or jump on a 15-minute review: {{booking_link}}',
        attach_booking_slug: 'founders-discovery',
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
    ],
    stats: { enrolled: 2, active: 2, sent: 1, replied: 0, booked: 0 },
    created_at: nowIso(nowMs - 36 * hour),
    updated_at: nowIso(nowMs - 4 * hour),
  };

  const camp3: LinkedinAutopilotCampaign = {
    id: 'lap_rainmakers_cohort_01',
    name: 'Rainmakers Cohort 01: Expert Creator Invite',
    status: 'active',
    mode: 'review_first',
    target_persona: 'Enterprise CROs & Sales Architects publishing verified B2B revenue playbooks',
    fallback_dm_to_invite: true,
    stop_on_reply: true,
    daily_new_prospects_cap: 12,
    steps: [
      {
        step_number: 1,
        kind: 'connect_or_dm',
        delay_days: 0,
        template:
          'Hi {{first_name}}, we have followed your enterprise GTM leadership at {{company}}. We are inviting 20 founding operators into Rainmakers Cohort 01 to publish signed Rain playbooks with automatic royalty metering. Open to connecting?',
        attach_booking_slug: null,
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
      {
        step_number: 2,
        kind: 'video_or_landing_touch',
        delay_days: 2,
        template:
          'Thanks for connecting {{first_name}}. Here is the private Rainmakers Cohort 01 creator brief and royalty model for {{company}}: {{landing_link}}. Curious which playbook you would publish first.',
        attach_booking_slug: null,
        attach_landing_slug: 'rain-rainmakers-cohort-01',
        attach_video_title: 'Rainmakers Cohort 01 Creator Preview',
        auto_personalize: true,
      },
      {
        step_number: 3,
        kind: 'booking_nudge',
        delay_days: 3,
        template:
          'Hi {{first_name}}, we have 4 founding Rainmaker spots remaining for Cohort 01 this month. Pick a direct 15-minute slot with Tony and Vincent here: {{booking_link}}',
        attach_booking_slug: 'founders-discovery',
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
    ],
    stats: { enrolled: 3, active: 1, sent: 7, replied: 1, booked: 1 },
    created_at: nowIso(nowMs - 30 * hour),
    updated_at: nowIso(nowMs - 55 * min),
  };

  const enrollments: LinkedinAutopilotEnrollment[] = [
    {
      id: 'lap_enr_clara',
      campaign_id: camp1.id,
      contact_id: null,
      candidate_id: null,
      full_name: 'Clara Lindqvist',
      headline: 'VP Platform at Northwind Cloud',
      company: 'Northwind Cloud',
      linkedin_url: 'https://www.linkedin.com/in/clara-lindqvist-platform',
      status: 'replied',
      current_step: 2,
      next_run_at: null,
      last_job_id: null,
      last_message_preview:
        'Happy to walk through our Q3 compliance signoff bottlenecks. Does Thursday at 14:00 CET work for 15 minutes?',
      history: [
        {
          step: 1,
          action: 'dm_sent',
          preview:
            'Hi Clara, saw Northwind Cloud opened two new EU regions this quarter. Worth a quick look?',
          at: nowIso(nowMs - 18 * hour),
        },
        {
          step: 1,
          action: 'replied_stopped',
          preview:
            'Happy to walk through our Q3 compliance signoff bottlenecks. Does Thursday at 14:00 CET work?',
          at: nowIso(nowMs - 45 * min),
        },
      ],
      created_at: nowIso(nowMs - 24 * hour),
      updated_at: nowIso(nowMs - 45 * min),
    },
    {
      id: 'lap_enr_marcus',
      campaign_id: camp1.id,
      contact_id: null,
      candidate_id: null,
      full_name: 'Marcus Vance',
      headline: 'Head of Data at Veridian Logistics',
      company: 'Veridian Logistics',
      linkedin_url: 'https://www.linkedin.com/in/marcus-vance-data',
      status: 'waiting_delay',
      current_step: 2,
      next_run_at: nowIso(nowMs + 18 * hour),
      last_job_id: 'ljob_marcus_invite_fb',
      last_message_preview:
        'Hi Marcus, noticed Veridian expanding European freight telemetry. Would love to connect.',
      history: [
        {
          step: 1,
          action: 'invite_fallback_sent',
          preview:
            'Auto-converted DM to personalized 146-char connection invite for Marcus Vance.',
          at: nowIso(nowMs - 6 * hour),
          job_id: 'ljob_marcus_invite_fb',
        },
      ],
      created_at: nowIso(nowMs - 12 * hour),
      updated_at: nowIso(nowMs - 6 * hour),
    },
    {
      id: 'lap_enr_soren',
      campaign_id: camp1.id,
      contact_id: null,
      candidate_id: 'lcand_soren_nordic',
      full_name: 'Soren Lindholm',
      headline: 'VP Engineering at Nordic Ledger',
      company: 'Nordic Ledger',
      linkedin_url: 'https://www.linkedin.com/in/soren-lindholm-eng',
      status: 'queued',
      current_step: 1,
      next_run_at: nowIso(nowMs + 10 * min),
      last_job_id: null,
      last_message_preview: null,
      history: [],
      created_at: nowIso(nowMs - 4 * hour),
      updated_at: nowIso(nowMs - 4 * hour),
    },
    {
      id: 'lap_enr_nadia',
      campaign_id: camp2.id,
      contact_id: null,
      candidate_id: 'lcand_nadia_kestrel',
      full_name: 'Nadia Benali',
      headline: 'Chief Revenue Officer at Kestrel Payments',
      company: 'Kestrel Payments',
      linkedin_url: 'https://www.linkedin.com/in/nadia-benali-cro',
      status: 'queued',
      current_step: 1,
      next_run_at: nowIso(nowMs + 30 * min),
      last_job_id: null,
      last_message_preview: null,
      history: [],
      created_at: nowIso(nowMs - 9 * hour),
      updated_at: nowIso(nowMs - 9 * hour),
    },
    {
      id: 'lap_enr_tomasz',
      campaign_id: camp2.id,
      contact_id: null,
      candidate_id: 'lcand_tomasz_baltic',
      full_name: 'Tomasz Kowalski',
      headline: 'Director of Platform Security at Baltic Cloud Systems',
      company: 'Baltic Cloud Systems',
      linkedin_url: 'https://www.linkedin.com/in/tomasz-kowalski-sec',
      status: 'waiting_delay',
      current_step: 2,
      next_run_at: nowIso(nowMs + 36 * hour),
      last_job_id: null,
      last_message_preview:
        'Hi Tomasz, noticed Baltic Cloud scaling zero-trust onboarding across Europe.',
      history: [
        {
          step: 1,
          action: 'queued_for_review',
          preview:
            'Hi Tomasz, noticed Baltic Cloud scaling zero-trust onboarding across Europe.',
          at: nowIso(nowMs - 14 * hour),
        },
      ],
      created_at: nowIso(nowMs - 20 * hour),
      updated_at: nowIso(nowMs - 14 * hour),
    },
    {
      id: 'lap_enr_camille',
      campaign_id: camp3.id,
      contact_id: 'ct_sample_camille',
      candidate_id: null,
      full_name: 'Camille Laurent',
      headline: 'Chief Revenue Officer at Alan',
      company: 'Alan',
      linkedin_url: 'https://www.linkedin.com/in/camille-laurent-cro',
      status: 'replied',
      current_step: 2,
      next_run_at: null,
      last_job_id: null,
      last_message_preview:
        'Love the Rainmakers Cohort 01 royalty structure. Let us cover a co-authored InsurTech skill on Tuesday.',
      history: [
        {
          step: 1,
          action: 'dm_sent',
          preview:
            'Hi Camille, inviting 20 founding European revenue leaders into Rainmakers Cohort 01.',
          at: nowIso(nowMs - 22 * hour),
        },
        {
          step: 2,
          action: 'dm_sent',
          preview:
            'Shared the private Rainmakers Cohort 01 creator brief: /p/rain-rainmakers-cohort-01.',
          at: nowIso(nowMs - 2 * hour),
        },
        {
          step: 2,
          action: 'replied_stopped',
          preview:
            'Love the Rainmakers Cohort 01 royalty structure. Let us cover a co-authored InsurTech skill on Tuesday.',
          at: nowIso(nowMs - 55 * min),
        },
      ],
      created_at: nowIso(nowMs - 26 * hour),
      updated_at: nowIso(nowMs - 55 * min),
    },
    {
      id: 'lap_enr_julien',
      campaign_id: camp3.id,
      contact_id: 'ct_sample_julien',
      candidate_id: null,
      full_name: 'Julien Delacroix',
      headline: 'Head of Enterprise Sales at Qonto',
      company: 'Qonto',
      linkedin_url: 'https://www.linkedin.com/in/julien-delacroix-sales',
      status: 'completed',
      current_step: 3,
      next_run_at: null,
      last_job_id: null,
      last_message_preview:
        'Booked our Founders Discovery slot for Tuesday morning with Vincent. Bringing Claire from RevOps.',
      history: [
        {
          step: 1,
          action: 'dm_sent',
          preview:
            'Hi Julien, congrats on Qonto crossing 500k European SMEs. Open to Rainmakers Cohort 01?',
          at: nowIso(nowMs - 34 * hour),
        },
        {
          step: 2,
          action: 'dm_sent',
          preview:
            'Shared the Rainmakers Cohort 01 brief and FinTech playbook attribution model.',
          at: nowIso(nowMs - 20 * hour),
        },
        {
          step: 3,
          action: 'dm_sent',
          preview:
            'Shared direct founders booking link: /book/founders-discovery (booked Tuesday 10:00 UTC).',
          at: nowIso(nowMs - 16 * hour),
        },
      ],
      created_at: nowIso(nowMs - 36 * hour),
      updated_at: nowIso(nowMs - 4 * hour),
    },
    {
      id: 'lap_enr_elena',
      campaign_id: camp3.id,
      contact_id: null,
      candidate_id: null,
      full_name: 'Elena Rostova',
      headline: 'CTO at Helios Grid',
      company: 'Helios Grid',
      linkedin_url: 'https://www.linkedin.com/in/elena-rostova-cto',
      status: 'waiting_delay',
      current_step: 3,
      next_run_at: nowIso(nowMs + 28 * hour),
      last_job_id: null,
      last_message_preview:
        'Queued Cohort 01 architecture brief and local browser relay whitepaper for founder review.',
      history: [
        {
          step: 1,
          action: 'dm_sent',
          preview:
            'Hi Elena, congrats on Helios Grid closing the Nordic substation telemetry deployment.',
          at: nowIso(nowMs - 26 * hour),
        },
        {
          step: 2,
          action: 'queued_for_review',
          preview:
            'Prepared Rainmakers Cohort 01 creator brief and zero-cookie browser relay summary.',
          at: nowIso(nowMs - 5 * hour),
        },
      ],
      created_at: nowIso(nowMs - 28 * hour),
      updated_at: nowIso(nowMs - 5 * hour),
    },
  ];

  const autopilotBatch: BatchRecordInput[] = [
    ...[camp1, camp2, camp3].map((camp) => ({
      collection: 'linkedin_autopilot_campaigns' as const,
      id: camp.id,
      data: camp,
      isSample: true,
      createdAt: camp.created_at,
      updatedAt: camp.updated_at,
    })),
    ...enrollments.map((enr) => ({
      collection: 'linkedin_autopilot_enrollments' as const,
      id: enr.id,
      data: enr,
      isSample: true,
      createdAt: enr.created_at,
      updatedAt: enr.updated_at,
    })),
  ];

  await putRecordsIfMissingBatch(d1, tenantId, autopilotBatch);
}

/**
 * Advances due Automatic Reach-Out sequence steps across active Autopilot campaigns.
 * Checks for prospect replies, enforces LinkedIn safety caps, personalizes templates,
 * updates threads, queues live extension jobs (or Review First outbox drafts), and
 * schedules the next sequence delay cleanly.
 */
export async function tickAutopilotSequences(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  opts?: {
    campaignId?: string | undefined;
    maxDispatch?: number | undefined;
    forceQueued?: boolean | undefined;
    actorId?: string | undefined;
    appOrigin?: string | undefined;
    userId?: string | undefined;
    userEmail?: string | undefined;
  },
): Promise<TickAutopilotResult> {
  const nowStr = nowIso(nowMs);
  const maxDispatch = Math.max(1, Math.min(50, opts?.maxDispatch ?? 5));
  const actorId = opts?.actorId ?? 'autopilot';
  const appOrigin = opts?.appOrigin ?? DEFAULT_ELEPHANT_ORIGIN;
  const ownerUserId = opts?.userId?.trim() || undefined;
  const ownerEmail = opts?.userEmail?.trim() || undefined;

  const [campaigns, enrollments, allConversations, messages, config, usageSnapshot, voiceProfile] =
    await Promise.all([
      listRecords<LinkedinAutopilotCampaign>(d1, tenantId, 'linkedin_autopilot_campaigns'),
      listRecords<LinkedinAutopilotEnrollment>(d1, tenantId, 'linkedin_autopilot_enrollments'),
      listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations'),
      listRecords<LinkedinMessageRecord>(d1, tenantId, 'linkedin_messages'),
      getOrInitBridgeConfig(d1, tenantId, nowMs, ownerUserId, ownerEmail),
      computeLinkedinUsage(d1, tenantId, nowMs, ownerUserId, ownerEmail),
      getRecord<{ banned_phrases?: string[] }>(d1, tenantId, 'voice_profiles', 'default'),
    ]);

  const conversations = allConversations.filter((c) => isConversationVisibleToUser(c, ownerUserId));
  const resolvedOwnerUserId = ownerUserId ?? config.owner_user_id ?? null;

  const voiceBannedPhrases = Array.isArray(voiceProfile?.banned_phrases)
    ? voiceProfile.banned_phrases
    : [];

  const liveUsage: LinkedinUsageSnapshot = { ...usageSnapshot };
  const targetCampaigns = campaigns.filter((camp) => {
    if (opts?.campaignId && camp.id !== opts.campaignId) return false;
    if (opts?.forceQueued) return true;
    return camp.status === 'active';
  });

  const enrollmentsByCampaign = new Map<string, LinkedinAutopilotEnrollment[]>();
  for (const enr of enrollments) {
    const list = enrollmentsByCampaign.get(enr.campaign_id) ?? [];
    list.push(enr);
    enrollmentsByCampaign.set(enr.campaign_id, list);
  }

  let checked = 0;
  let dispatched = 0;
  let repliedStopped = 0;
  let pausedOrBlocked = 0;
  const jobsCreated: LinkedinBridgeJobRecord[] = [];
  const outboxCreated: OutboxMessageRecord[] = [];

  for (const camp of targetCampaigns) {
    const campEnrollments = enrollmentsByCampaign.get(camp.id) ?? [];
    const sortedSteps = [...camp.steps].sort((a, b) => a.step_number - b.step_number);
    let campMutated = false;

    for (let i = 0; i < campEnrollments.length; i += 1) {
      if (dispatched >= maxDispatch) break;
      const enr = campEnrollments[i]!;
      if (
        enr.status !== 'queued' &&
        enr.status !== 'in_progress' &&
        enr.status !== 'waiting_delay'
      ) {
        continue;
      }

      const nextRunMs = enr.next_run_at ? Date.parse(enr.next_run_at) : 0;
      const isDue =
        opts?.forceQueued === true ||
        !enr.next_run_at ||
        (Number.isFinite(nextRunMs) && nextRunMs <= nowMs);
      if (!isDue) continue;

      checked += 1;

      const publicId = extractPublicIdentifier(enr.linkedin_url);
      const normPublicId = publicId?.toLowerCase() ?? null;
      let conv =
        conversations.find(
          (c) =>
            (enr.contact_id && c.contact_id === enr.contact_id) ||
            (enr.candidate_id && c.candidate_id === enr.candidate_id) ||
            (normPublicId &&
              c.participant_public_id &&
              c.participant_public_id.toLowerCase() === normPublicId),
        ) ?? null;

      // 1. Check if prospect replied -> stop automatically when stop_on_reply is true
      if (camp.stop_on_reply && conv) {
        const enrolledAtMs = Date.parse(enr.created_at) || 0;
        const inboundReply = messages
          .filter(
            (m) =>
              m.conversation_id === conv!.id &&
              m.direction === 'inbound' &&
              Date.parse(m.sent_at) >= enrolledAtMs,
          )
          .sort((a, b) => b.sent_at.localeCompare(a.sent_at))[0];

        if (inboundReply) {
          const updatedEnr: LinkedinAutopilotEnrollment = {
            ...enr,
            status: 'replied',
            next_run_at: null,
            last_message_preview: previewText(inboundReply.body),
            history: [
              ...enr.history,
              {
                step: enr.current_step,
                action: 'replied_stopped',
                preview: previewText(inboundReply.body),
                at: nowStr,
              },
            ],
            updated_at: nowStr,
          };
          await putRecord(
            d1,
            tenantId,
            'linkedin_autopilot_enrollments',
            updatedEnr.id,
            updatedEnr,
            { isSample: false, createdAt: updatedEnr.created_at, updatedAt: nowStr },
          );
          campEnrollments[i] = updatedEnr;
          repliedStopped += 1;
          campMutated = true;
          continue;
        }
      }

      // 2. Locate current step
      const stepIdx = sortedSteps.findIndex((s) => s.step_number === enr.current_step);
      const step = stepIdx >= 0 ? sortedSteps[stepIdx]! : sortedSteps[enr.current_step - 1];
      if (!step) {
        const doneEnr: LinkedinAutopilotEnrollment = {
          ...enr,
          status: 'completed',
          next_run_at: null,
          updated_at: nowStr,
        };
        await putRecord(d1, tenantId, 'linkedin_autopilot_enrollments', doneEnr.id, doneEnr, {
          isSample: false,
          createdAt: doneEnr.created_at,
          updatedAt: nowStr,
        });
        campEnrollments[i] = doneEnr;
        campMutated = true;
        continue;
      }

      const preferInvite =
        step.kind === 'connect_or_dm' && conv?.relationship === 'none';
      const op: LinkedinJobOp = preferInvite ? 'send_invite' : 'send_dm';

      // 3. Enforce daily limits & pause switch before dispatching live jobs
      if (camp.mode === 'autopilot') {
        const policyEval = evaluateLinkedinPolicy({
          policy: config.policy,
          usage: liveUsage,
          op,
          nowMs,
          backoffUntil: config.backoff_until,
          enforceMinGap: false,
        });
        if (!policyEval.allowed) {
          pausedOrBlocked += 1;
          continue;
        }
      }

      // 4. Personalize template
      const bodyText = renderAutopilotTemplate({
        step,
        enrollment: enr,
        appOrigin,
        isInvite: op === 'send_invite',
        voiceBannedPhrases,
      });

      // 5. Upsert LinkedIn conversation thread
      if (!conv) {
        const convId = newPrefixedId('lconv');
        const slugKey = (publicId ?? convId).replace(/[^A-Za-z0-9_-]/g, '');
        const profileUrl = canonicalLinkedInProfileUrl(enr.linkedin_url) ?? enr.linkedin_url;
        conv = {
          id: convId,
          tenant_id: tenantId,
          owner_user_id: resolvedOwnerUserId,
          conversation_urn: `urn:li:msg_conversation:(urn:li:fsd_profile:${config.member_id ?? 'ACoAAElephantOwner01'},2-${slugKey})`,
          contact_id: enr.contact_id ?? null,
          candidate_id: enr.candidate_id ?? null,
          participant_name: enr.full_name,
          participant_headline: enr.headline || null,
          participant_company: enr.company || null,
          participant_member_id: null,
          participant_public_id: publicId,
          participant_profile_url: profileUrl,
          relationship: 'unknown',
          participants: [
            {
              member_id: null,
              public_identifier: publicId,
              name: enr.full_name,
              headline: enr.headline || null,
              company: enr.company || null,
              profile_url: profileUrl,
            },
          ],
          unread: false,
          unread_count: 0,
          last_message_preview: previewText(bodyText),
          last_message_direction: 'outbound',
          last_message_sender: config.account_name ?? 'You',
          last_activity_at: nowStr,
          needs_message_sync: false,
          messages_synced_at: null,
          fallback_triggered: false,
          fallback_note: null,
          created_at: nowStr,
          updated_at: nowStr,
        };
        await putRecord(d1, tenantId, 'linkedin_conversations', conv.id, conv, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        conversations.push(conv);
      }

      const channel = op === 'send_invite' ? 'linkedin_invite' : 'linkedin_dm';
      const bookingUrl = step.attach_booking_slug
        ? `${appOrigin.replace(/\/+$/, '')}/book/${step.attach_booking_slug}`
        : '';
      const recipientCanonical =
        publicId ?? conv.participant_profile_url ?? enr.linkedin_url ?? enr.full_name;
      const humanizer = evaluateHumanizer({
        channel,
        subject: '',
        body: bodyText,
        requireBookingUrl: false,
        requireObservation: false,
      });
      const approvalHash = await computeApprovalHash({
        channel,
        recipientCanonical,
        subject: '',
        bodyText,
        bookingUrl,
        observationIds: [],
      });
      const scopeHash = await computeApprovalScopeHash({
        campaignId: camp.id,
        contactId: enr.contact_id ?? conv.id,
        channel,
        stepNumber: step.step_number,
      });

      const outboxId = newPrefixedId('out');
      let createdJobId: string | null = null;

      if (camp.mode === 'autopilot') {
        const msgId = newPrefixedId('lmsg');
        const jobId = newPrefixedId('ljob');
        createdJobId = jobId;

        const messageRecord: LinkedinMessageRecord = {
          id: msgId,
          tenant_id: tenantId,
          conversation_id: conv.id,
          message_urn: null,
          sender_member_id: config.member_id,
          sender_name: config.account_name ?? 'You',
          direction: 'outbound',
          kind: op === 'send_invite' ? 'invite' : 'dm',
          body: bodyText,
          delivery_status: 'queued',
          job_id: jobId,
          fallback_from_job_id: null,
          error_detail: null,
          sent_at: nowStr,
          created_at: nowStr,
        };
        await putRecord(d1, tenantId, 'linkedin_messages', msgId, messageRecord, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        messages.push(messageRecord);

        const job: LinkedinBridgeJobRecord = {
          id: jobId,
          tenant_id: tenantId,
          owner_user_id: resolvedOwnerUserId,
          op,
          status: 'queued',
          conversation_id: conv.id,
          conversation_urn: conv.conversation_urn,
          message_id: msgId,
          outbox_id: outboxId,
          candidate_id: enr.candidate_id ?? conv.candidate_id,
          contact_id: enr.contact_id ?? conv.contact_id,
          recipient_name: enr.full_name,
          recipient_public_id: publicId ?? conv.participant_public_id,
          recipient_member_id: conv.participant_member_id,
          body_text: bodyText,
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
          created_by: actorId,
          created_at: nowStr,
          updated_at: nowStr,
          completed_at: null,
          autopilot_campaign_id: camp.id,
          autopilot_enrollment_id: enr.id,
          fallback_dm_to_invite: camp.fallback_dm_to_invite,
        };
        await putRecord(d1, tenantId, 'linkedin_jobs', jobId, job, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        jobsCreated.push(job);

        const updatedConv: LinkedinConversationRecord = {
          ...conv,
          last_message_preview: previewText(bodyText),
          last_message_direction: 'outbound',
          last_message_sender: config.account_name ?? 'You',
          last_activity_at: nowStr,
          updated_at: nowStr,
        };
        await putRecord(d1, tenantId, 'linkedin_conversations', conv.id, updatedConv, {
          createdAt: conv.created_at,
          updatedAt: nowStr,
        });

        if (op === 'send_invite') {
          liveUsage.invites_today += 1;
          liveUsage.invites_7d += 1;
        } else {
          liveUsage.dms_today += 1;
        }
      }

      const outboxRecord: OutboxMessageRecord = {
        id: outboxId,
        tenant_id: tenantId,
        campaign_id: camp.id,
        contact_id: enr.contact_id ?? conv.id,
        company_id: null,
        channel,
        step_number: step.step_number,
        sender_account_id: 'default_linkedin',
        recipient_canonical: recipientCanonical,
        subject: '',
        body_text: bodyText,
        booking_url: bookingUrl,
        skill_pins_json: ['rain.elephant.linkedin-autopilot@1.0.0'],
        observation_ids_json: [],
        gate_report_json: humanizer,
        approval_hash: approvalHash,
        approval_scope_hash: scopeHash,
        status: camp.mode === 'autopilot' ? 'queued' : 'needs_approval',
        is_real_send_fact: false,
        approved_by: camp.mode === 'autopilot' ? actorId : null,
        approved_at: camp.mode === 'autopilot' ? nowStr : null,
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
      outboxCreated.push(outboxRecord);

      // 6. Advance enrollment to next step or completed
      const nextStep = sortedSteps.find((s) => s.step_number > step.step_number) ?? null;
      const actionLabel =
        camp.mode === 'autopilot'
          ? op === 'send_invite'
            ? 'invite_queued'
            : 'dm_queued'
          : 'queued_for_review';

      const updatedEnr: LinkedinAutopilotEnrollment = {
        ...enr,
        status: nextStep ? 'waiting_delay' : 'completed',
        current_step: nextStep ? nextStep.step_number : step.step_number,
        next_run_at: nextStep
          ? nowIso(nowMs + Math.max(1, nextStep.delay_days) * 86_400_000)
          : null,
        last_job_id: createdJobId ?? enr.last_job_id ?? null,
        last_message_preview: previewText(bodyText),
        history: [
          ...enr.history,
          {
            step: step.step_number,
            action: actionLabel,
            preview: previewText(bodyText),
            at: nowStr,
            ...(createdJobId ? { job_id: createdJobId } : {}),
          },
        ],
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_autopilot_enrollments', updatedEnr.id, updatedEnr, {
        isSample: false,
        createdAt: updatedEnr.created_at,
        updatedAt: nowStr,
      });
      campEnrollments[i] = updatedEnr;
      dispatched += 1;
      campMutated = true;

      await appendAudit(d1, {
        tenantId,
        action: 'linkedin.autopilot_step_dispatched',
        actorId,
        entityType: 'linkedin_autopilot_campaign',
        entityId: camp.id,
        payload: {
          enrollment_id: enr.id,
          prospect_name: enr.full_name,
          step_number: step.step_number,
          mode: camp.mode,
          op,
          job_id: createdJobId,
          outbox_id: outboxId,
        },
        createdAt: nowStr,
      });
    }

    if (campMutated) {
      const nextStats = recomputeAutopilotStats(campEnrollments, camp.stats.booked);
      await putRecord(
        d1,
        tenantId,
        'linkedin_autopilot_campaigns',
        camp.id,
        { ...camp, stats: nextStats, updated_at: nowStr },
        { isSample: false, createdAt: camp.created_at, updatedAt: nowStr },
      );
    }
  }

  return {
    ok: true,
    checked,
    dispatched,
    replied_stopped: repliedStopped,
    paused_or_blocked: pausedOrBlocked,
    jobs_created: jobsCreated,
    outbox_created: outboxCreated,
  };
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
  userId?: string,
  userEmail?: string,
): Promise<void> {
  const accounts = await listRecords<LinkedinAccountRecord>(d1, tenantId, 'linkedin_accounts');
  const cleanUserId = userId?.trim() || '';
  const target = cleanUserId
    ? accounts.find(
        (acc) =>
          acc.id === `li_${cleanUserId}` ||
          (acc as LinkedinAccountRecord & { owner_user_id?: string }).owner_user_id === cleanUserId,
      ) ?? (isPrimaryFounderEmail(userEmail) ? accounts[0] : undefined)
    : accounts[0];
  if (!target) return;
  await putRecord(
    d1,
    tenantId,
    'linkedin_accounts',
    target.id,
    {
      ...target,
      invites_today: kind === 'invite' ? target.invites_today + 1 : target.invites_today,
      invites_7d: kind === 'invite' ? target.invites_7d + 1 : target.invites_7d,
      dms_today: kind === 'dm' ? target.dms_today + 1 : target.dms_today,
    },
    { createdAt: target.created_at, updatedAt: nowStr },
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
    owner_user_id: failedJob.owner_user_id ?? null,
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

  const userBridgeKey = bridgeConfigKey(user.id);

  // 1. GET /linkedin/bridge/status
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'status' && method === 'GET') {
    await recoverExpiredLeases(d1, tenantId, nowMs);
    const [config, allTokens, usage, allJobs, allConversations] = await Promise.all([
      getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email),
      listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens'),
      computeLinkedinUsage(d1, tenantId, nowMs, user.id, user.email),
      listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
      listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations'),
    ]);

    const activeTokens = allTokens
      .filter((t) => t.revoked_at === null && t.user_id === user.id)
      .sort((a, b) => (b.last_seen_at ?? b.created_at).localeCompare(a.last_seen_at ?? a.created_at));
    const activeToken = activeTokens[0] ?? null;
    const connectionHealth = deriveConnectionHealth(activeTokens, config, nowMs);
    const latestSeenMs = activeTokens
      .map((t) => (t.last_seen_at ? Date.parse(t.last_seen_at) : 0))
      .concat(config.last_heartbeat_at ? [Date.parse(config.last_heartbeat_at)] : [])
      .concat(config.last_seen_at ? [Date.parse(config.last_seen_at)] : [])
      .reduce((max, ts) => (Number.isFinite(ts) && ts > max ? ts : max), 0);
    const heartbeatAgeSeconds =
      latestSeenMs > 0 ? Math.max(0, Math.round((nowMs - latestSeenMs) / 1000)) : null;
    const capturedQueryCount = countCapturedQueries(config.captured_queries);
    const dayAgo = nowMs - 24 * 60 * 60 * 1000;
    const endpointBase = resolveEndpointBase(c);

    const jobs = allJobs.filter((j) => isJobVisibleToUser(j, user.id, user.email));
    const conversations = allConversations.filter((conv) => isConversationVisibleToUser(conv, user.id));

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
      owner_user_id: user.id,
      connection_health: connectionHealth,
      paired: activeTokens.length > 0,
      connected: connectionHealth === 'connected',
      session_present: config.session_present,
      heartbeat_age_seconds: heartbeatAgeSeconds,
      captured_query_count: capturedQueryCount,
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
        if (tok.revoked_at === null && tok.user_id === user.id) {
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

    const config = await getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email);
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      userBridgeKey,
      {
        ...config,
        id: userBridgeKey,
        owner_user_id: user.id,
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
      payload: {
        user_id: user.id,
        bridge_key: userBridgeKey,
        token_prefix: tokenRecord.token_prefix,
        rotated: rotate,
      },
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
    let body: { token_id?: string; all_users?: boolean };
    try {
      body = await readOptionalJson<{ token_id?: string; all_users?: boolean }>(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const revokeAllUsers = user.role === 'admin' && body.all_users === true;
    const tokens = await listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens');
    let revokedCount = 0;
    let remainingActive = 0;
    let userRemainingActive = 0;
    for (const tok of tokens) {
      if (tok.revoked_at !== null) continue;
      const isOwnToken = tok.user_id === user.id;
      if (!revokeAllUsers && !isOwnToken) continue;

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
        if (isOwnToken) userRemainingActive += 1;
      }
    }

    const config = await getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email);
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      userBridgeKey,
      {
        ...config,
        id: userBridgeKey,
        owner_user_id: user.id,
        paired: userRemainingActive > 0,
        mode: userRemainingActive > 0 ? 'bridge' : 'assisted_manual',
        session_present: userRemainingActive > 0 ? config.session_present : false,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_token_revoked',
      actorId: user.email,
      entityType: 'linkedin_bridge',
      entityId: body.token_id ?? (revokeAllUsers ? 'all_users' : userBridgeKey),
      payload: {
        user_id: user.id,
        all_users: revokeAllUsers,
        revoked_count: revokedCount,
        remaining_active: remainingActive,
      },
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

    const config = await getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email);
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
      userBridgeKey,
      {
        ...config,
        id: userBridgeKey,
        owner_user_id: user.id,
        policy: nextPolicy,
        backoff_until: body.paused === false ? null : config.backoff_until,
        consecutive_errors: body.paused === false ? 0 : (config.consecutive_errors ?? 0),
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_policy_updated',
      actorId: user.email,
      entityType: 'linkedin_bridge',
      entityId: userBridgeKey,
      payload: { user_id: user.id, ...nextPolicy },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, policy: nextPolicy });
  }

  // 4b. POST /linkedin/bridge/verify -> live connection diagnostics + priority sync_me probe
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'verify' && method === 'POST') {
    await recoverExpiredLeases(d1, tenantId, nowMs);
    const [config, allTokens, usage, allJobs, bridgeEnabled] = await Promise.all([
      getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email),
      listRecords<LinkedinBridgeTokenRecord>(d1, tenantId, 'linkedin_tokens'),
      computeLinkedinUsage(d1, tenantId, nowMs, user.id, user.email),
      listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs'),
      isFeatureEnabled(d1, tenantId, 'linkedin_bridge'),
    ]);

    const activeTokens = allTokens
      .filter((t) => t.revoked_at === null && t.user_id === user.id)
      .sort((a, b) => (b.last_seen_at ?? b.created_at).localeCompare(a.last_seen_at ?? a.created_at));
    const activeToken = activeTokens[0] ?? null;
    const isPaired = activeTokens.length > 0;

    const latestSeenMs = activeTokens
      .map((t) => (t.last_seen_at ? Date.parse(t.last_seen_at) : 0))
      .concat(config.last_heartbeat_at ? [Date.parse(config.last_heartbeat_at)] : [])
      .concat(config.last_seen_at ? [Date.parse(config.last_seen_at)] : [])
      .reduce((max, ts) => (Number.isFinite(ts) && ts > max ? ts : max), 0);
    const heartbeatAgeSeconds =
      latestSeenMs > 0 ? Math.max(0, Math.round((nowMs - latestSeenMs) / 1000)) : null;
    const heartbeatFresh =
      heartbeatAgeSeconds !== null && heartbeatAgeSeconds <= HEARTBEAT_CONNECTED_WINDOW_MS / 1000;

    const capturedQueryCount = countCapturedQueries(config.captured_queries);
    const invitesRemaining = Math.max(0, config.policy.daily_invite_limit - usage.invites_today);
    const dmsRemaining = Math.max(0, config.policy.daily_dm_limit - usage.dms_today);
    const backoffActive =
      config.backoff_until !== null &&
      Number.isFinite(Date.parse(config.backoff_until)) &&
      Date.parse(config.backoff_until) > nowMs;
    const identityResolved = Boolean(config.member_id && isMemberId(config.member_id));

    // Enqueue a priority `sync_me` probe when paired and no identity/sync probe is already active
    let probeJobId: string | null = null;
    if (isPaired) {
      const userJobs = allJobs.filter((j) => isJobVisibleToUser(j, user.id, user.email));
      const existingProbe = userJobs.find(
        (j) =>
          (j.op === 'sync_me' || j.op === 'resolve_identity') &&
          (j.status === 'queued' || j.status === 'leased'),
      );
      if (existingProbe) {
        probeJobId = existingProbe.id;
      } else {
        const probeJob: LinkedinBridgeJobRecord = {
          id: newPrefixedId('ljob'),
          tenant_id: tenantId,
          owner_user_id: user.id,
          op: 'sync_me',
          status: 'queued',
          conversation_id: null,
          conversation_urn: null,
          message_id: null,
          outbox_id: null,
          candidate_id: null,
          contact_id: null,
          recipient_name: 'Live Connection Verification Probe',
          recipient_public_id: null,
          recipient_member_id: null,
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
        await putRecord(d1, tenantId, 'linkedin_jobs', probeJob.id, probeJob, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        probeJobId = probeJob.id;
      }
    }

    const extVersion = activeToken?.extension_version ?? config.extension_version;
    const checks: LinkedinBridgeVerifyCheck[] = [
      {
        id: 'connect_token',
        label: 'Connect Token',
        status: isPaired ? 'pass' : 'fail',
        detail: activeToken
          ? `Active token ${activeToken.token_prefix} (${activeTokens.length} active for your account).`
          : 'No active Connect Token found for your user account.',
      },
      {
        id: 'extension_heartbeat',
        label: 'Chrome Extension Heartbeat',
        status: heartbeatFresh
          ? 'pass'
          : heartbeatAgeSeconds !== null && heartbeatAgeSeconds <= 600
            ? 'warn'
            : 'fail',
        detail: heartbeatFresh
          ? `Last seen ${heartbeatAgeSeconds}s ago${extVersion ? ` on v${extVersion}` : ''}.`
          : heartbeatAgeSeconds !== null
            ? `Last seen ${heartbeatAgeSeconds}s ago (over 120s window). Click Sync LinkedIn Now in Chrome.`
            : 'No extension heartbeat received yet. Load the Chrome extension and pair your Connect Token.',
      },
      {
        id: 'linkedin_session',
        label: 'LinkedIn Browser Session',
        status:
          config.session_present && heartbeatFresh
            ? 'pass'
            : config.session_present
              ? 'warn'
              : 'fail',
        detail:
          config.session_present && heartbeatFresh
            ? 'Active LinkedIn browser session cookie (li_at) confirmed by Chrome.'
            : config.session_present
              ? 'LinkedIn session was active on the previous poll, but heartbeat is stale.'
              : 'No active LinkedIn session reported. Sign in to https://www.linkedin.com in Chrome.',
      },
      {
        id: 'resolved_identity',
        label: 'Resolved LinkedIn Identity',
        status: identityResolved ? 'pass' : isPaired && config.session_present ? 'warn' : 'fail',
        detail: identityResolved
          ? `Verified ${config.account_name || 'LinkedIn member'}${config.public_identifier ? ` (/in/${config.public_identifier})` : ''} [${config.member_id}].`
          : isPaired
            ? 'Live identity probe queued. Your LinkedIn profile will resolve on the next extension poll.'
            : 'LinkedIn member identity has not been resolved yet.',
      },
      {
        id: 'captured_queries',
        label: 'Captured Messaging Queries',
        status: capturedQueryCount >= 2 ? 'pass' : 'warn',
        detail:
          capturedQueryCount >= 2
            ? `${capturedQueryCount} live messaging GraphQL query IDs captured from your browser.`
            : capturedQueryCount === 1
              ? '1 live messaging query ID captured. Open linkedin.com/messaging/ once to refresh both inbox and thread queries.'
              : '0 live messaging query IDs captured yet (fallback IDs active). Open linkedin.com/messaging/ in Chrome once.',
      },
      {
        id: 'daily_headroom',
        label: 'Daily Safety Headroom',
        status:
          !bridgeEnabled || config.policy.paused || backoffActive
            ? 'fail'
            : invitesRemaining > 0 && dmsRemaining > 0
              ? 'pass'
              : 'warn',
        detail: !bridgeEnabled
          ? 'LinkedIn bridge is temporarily paused by a workspace administrator.'
          : config.policy.paused
            ? config.policy.paused_reason || 'LinkedIn outreach is paused in your workspace settings.'
            : backoffActive
              ? `Safety cooldown active until ${config.backoff_until}.${config.last_error ? ` ${config.last_error}` : ''}`
              : `${invitesRemaining}/${config.policy.daily_invite_limit} invites and ${dmsRemaining}/${config.policy.daily_dm_limit} messages remaining today.${config.last_error ? ` Last notice: ${config.last_error}` : ''}`,
      },
    ];

    const readyForLiveSend =
      bridgeEnabled &&
      isPaired &&
      heartbeatFresh &&
      config.session_present &&
      identityResolved &&
      !config.policy.paused &&
      !backoffActive &&
      (invitesRemaining > 0 || dmsRemaining > 0);

    let nextAction = 'Your LinkedIn connection is verified and ready for live sending.';
    if (!bridgeEnabled) {
      nextAction = 'Ask a workspace admin to re-enable the LinkedIn bridge feature flag.';
    } else if (!isPaired) {
      nextAction = 'Generate a Connect Token below, then click Auto-Pair Now or paste it into the extension popup.';
    } else if (!heartbeatFresh) {
      nextAction = 'Open Chrome with Elephant LinkedIn Sync loaded and click Sync LinkedIn Now.';
    } else if (!config.session_present) {
      nextAction = 'Sign in to https://www.linkedin.com in Chrome, then click Sync LinkedIn Now.';
    } else if (backoffActive) {
      nextAction = 'Wait for the safety cooldown window to expire or resolve any LinkedIn security prompt in Chrome.';
    } else if (config.policy.paused) {
      nextAction = 'Switch LinkedIn outreach back to Active using the toggle in the top status strip.';
    } else if (!identityResolved) {
      nextAction = 'A priority identity probe was queued. Click Sync LinkedIn Now in Chrome, then run Verify Live Connection again.';
    } else if (invitesRemaining === 0 && dmsRemaining === 0) {
      nextAction = 'Daily invite and message caps are reached for today. Sending resumes automatically after the 24h window.';
    } else if (capturedQueryCount === 0) {
      nextAction = 'Ready for live sending. Open linkedin.com/messaging/ once in Chrome so fresh messaging queries stay captured.';
    }

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_verified',
      actorId: user.email,
      entityType: 'linkedin_bridge',
      entityId: userBridgeKey,
      payload: {
        user_id: user.id,
        ready_for_live_send: readyForLiveSend,
        probe_job_id: probeJobId,
        heartbeat_age_seconds: heartbeatAgeSeconds,
        captured_query_count: capturedQueryCount,
      },
      createdAt: nowStr,
    });

    const verifyPayload: LinkedinBridgeVerifyResult = {
      ok: true,
      ready_for_live_send: readyForLiveSend,
      heartbeat_age_seconds: heartbeatAgeSeconds,
      session_present: config.session_present,
      captured_query_count: capturedQueryCount,
      identity: {
        member_id: config.member_id,
        account_name: config.account_name,
        public_identifier: config.public_identifier,
      },
      headroom: {
        invites_remaining: invitesRemaining,
        daily_invite_limit: config.policy.daily_invite_limit,
        dms_remaining: dmsRemaining,
        daily_dm_limit: config.policy.daily_dm_limit,
      },
      backoff_until: config.backoff_until,
      last_error: config.last_error,
      checks,
      probe_job_id: probeJobId,
      next_action: nextAction,
    };

    return jsonRes(verifyPayload);
  }

  // 5. GET /linkedin/conversations
  if (segs.length === 2 && segs[1] === 'conversations' && method === 'GET') {
    const search = new URL(c.req.url).searchParams.get('search')?.trim().toLowerCase() ?? '';
    const allConversations = await listRecords<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
    );
    let conversations = allConversations.filter((conv) => isConversationVisibleToUser(conv, user.id));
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

  // Helper to resolve or create a user-scoped conversation thread
  const resolveOrCreateConversation = async (input: {
    contact_id?: string | undefined;
    candidate_id?: string | undefined;
    participant_name?: string | undefined;
    profile_url?: string | undefined;
    headline?: string | undefined;
    company?: string | undefined;
  }): Promise<{ ok: true; conversation: LinkedinConversationRecord; created: boolean } | { ok: false; response: Response }> => {
    let name = input.participant_name?.trim() ?? '';
    let headline = input.headline?.trim() ?? null;
    let company = input.company?.trim() ?? null;
    let profileUrl = canonicalLinkedInProfileUrl(input.profile_url);
    let publicId = extractPublicIdentifier(input.profile_url);
    let memberId: string | null = null;
    let relationship: LinkedinRelationship = 'unknown';
    let contactId: string | null = input.contact_id?.trim() || null;
    const candidateId: string | null = input.candidate_id?.trim() || null;

    if (contactId) {
      const ct = await getRecord<ContactRecord>(d1, tenantId, 'contacts', contactId);
      if (!ct) return { ok: false, response: errorRes(404, 'not_found', 'CRM contact not found.') };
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
      if (!cand) {
        return { ok: false, response: errorRes(404, 'not_found', 'LinkedIn candidate not found.') };
      }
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
      return {
        ok: false,
        response: errorRes(400, 'validation_error', 'Provide contact_id, candidate_id, or profile_url.'),
      };
    }

    const existingList = (
      await listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations')
    ).filter((conv) => isConversationVisibleToUser(conv, user.id));
    const matchesTarget = (conv: LinkedinConversationRecord): boolean =>
      Boolean(
        (contactId && conv.contact_id === contactId) ||
          (candidateId && conv.candidate_id === candidateId) ||
          (publicId &&
            conv.participant_public_id &&
            conv.participant_public_id.toLowerCase() === publicId.toLowerCase()),
      );
    const existing =
      existingList.find((conv) => conv.owner_user_id === user.id && matchesTarget(conv)) ??
      existingList.find(matchesTarget);
    if (existing) {
      return { ok: true, conversation: existing, created: false };
    }

    const userConfig = await getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email);
    const convId = newPrefixedId('lconv');
    const slugKey = (publicId ?? convId).replace(/[^A-Za-z0-9_-]/g, '');
    const conversation: LinkedinConversationRecord = {
      id: convId,
      tenant_id: tenantId,
      owner_user_id: user.id,
      conversation_urn: `urn:li:msg_conversation:(urn:li:fsd_profile:${userConfig.member_id ?? 'ACoAAElephantOwner01'},2-${slugKey})`,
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
    return { ok: true, conversation, created: true };
  };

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

    const resolved = await resolveOrCreateConversation(body);
    if (!resolved.ok) return resolved.response;
    return jsonRes(
      { ok: true, conversation: resolved.conversation, created: resolved.created },
      resolved.created ? 201 : 200,
    );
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
    if (!conversation || !isConversationVisibleToUser(conversation, user.id)) {
      return errorRes(404, 'not_found', 'Conversation not found.');
    }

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
      .filter((j) => j.conversation_id === convId && isJobVisibleToUser(j, user.id, user.email))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return jsonRes({ ok: true, conversation: activeConv, messages, jobs });
  }

  // Shared per-user send/invite queueing logic used by `/conversations/:id/send`, `/send`, and `/invite`
  const queueDirectLinkedinMessage = async (
    conversation: LinkedinConversationRecord,
    rawText: string,
    mode: 'dm' | 'invite',
    allowEmptyInviteNote = false,
  ): Promise<Response> => {
    const convId = conversation.id;
    const text = rawText.trim();
    if (!text && !(mode === 'invite' && allowEmptyInviteNote)) {
      return errorRes(400, 'validation_error', 'Message text is required.');
    }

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

    const humanizer = evaluateHumanizer({
      channel: mode === 'invite' ? 'linkedin_invite' : 'linkedin_dm',
      subject: '',
      body: text || 'Connection invitation',
      requireBookingUrl: false,
      requireObservation: false,
    });
    if (text) {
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

      const threats = scanTextForThreats('linkedin-conversation-send', text);
      if (threats.length > 0) {
        return errorRes(
          422,
          'safety_threat_blocked',
          `Blocked by Elephant safety rule ${threats[0]!.rule_id}: ${threats[0]!.reason}`,
        );
      }
    }

    const op: LinkedinJobOp = mode === 'invite' ? 'send_invite' : 'send_dm';
    const [config, usage] = await Promise.all([
      getOrInitBridgeConfig(d1, tenantId, nowMs, user.id, user.email),
      computeLinkedinUsage(d1, tenantId, nowMs, user.id, user.email),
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

    const job: LinkedinBridgeJobRecord = {
      id: jobId,
      tenant_id: tenantId,
      owner_user_id: user.id,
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
      sender_account_id: `li_${user.id}`,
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
      last_message_preview: previewText(text || 'Connection invitation sent'),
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
        metadata_json: {
          job_id: jobId,
          conversation_id: convId,
          outbox_id: outboxId,
          owner_user_id: user.id,
        },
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
      payload: { conversation_id: convId, mode, chars: text.length, owner_user_id: user.id },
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
  };

  // 7. POST /linkedin/conversations/:id/send
  if (segs.length === 4 && segs[1] === 'conversations' && segs[3] === 'send' && method === 'POST') {
    const convId = segs[2]!;
    const conversation = await getRecord<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
      convId,
    );
    if (!conversation || !isConversationVisibleToUser(conversation, user.id)) {
      return errorRes(404, 'not_found', 'Conversation not found.');
    }

    let body: { body_text?: string; text?: string; mode?: 'dm' | 'invite' };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const mode: 'dm' | 'invite' = body.mode === 'invite' ? 'invite' : 'dm';
    return queueDirectLinkedinMessage(conversation, body.body_text ?? body.text ?? '', mode);
  }

  // 7b. POST /linkedin/send & 7c. POST /linkedin/invite (user-scoped direct endpoints)
  if (segs.length === 2 && (segs[1] === 'send' || segs[1] === 'invite') && method === 'POST') {
    let body: {
      conversation_id?: string;
      contact_id?: string;
      candidate_id?: string;
      profile_url?: string;
      recipient_public_id?: string;
      participant_name?: string;
      recipient_name?: string;
      body_text?: string;
      text?: string;
      note?: string;
      mode?: 'dm' | 'invite';
    };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    let conversation: LinkedinConversationRecord;
    if (body.conversation_id) {
      const found = await getRecord<LinkedinConversationRecord>(
        d1,
        tenantId,
        'linkedin_conversations',
        body.conversation_id,
      );
      if (!found || !isConversationVisibleToUser(found, user.id)) {
        return errorRes(404, 'not_found', 'Conversation not found.');
      }
      conversation = found;
    } else {
      const resolved = await resolveOrCreateConversation({
        contact_id: body.contact_id,
        candidate_id: body.candidate_id,
        participant_name: body.participant_name ?? body.recipient_name,
        profile_url: body.profile_url ?? body.recipient_public_id,
      });
      if (!resolved.ok) return resolved.response;
      conversation = resolved.conversation;
    }

    const mode: 'dm' | 'invite' =
      segs[1] === 'invite' || body.mode === 'invite' ? 'invite' : 'dm';
    const rawText = body.body_text ?? body.text ?? body.note ?? '';
    return queueDirectLinkedinMessage(conversation, rawText, mode, segs[1] === 'invite');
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

    // Reuse an already queued/leased read_profile job for this public_identifier if present for this user
    let job =
      jobs.find(
        (j) =>
          j.op === 'read_profile' &&
          (j.status === 'queued' || j.status === 'leased') &&
          isJobVisibleToUser(j, user.id, user.email) &&
          j.recipient_public_id?.toLowerCase() === normPublicId,
      ) ?? null;

    if (!job) {
      job = {
        id: newPrefixedId('ljob'),
        tenant_id: tenantId,
        owner_user_id: user.id,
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
    const allJobs = await listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs');
    let jobs = allJobs.filter((j) => isJobVisibleToUser(j, user.id, user.email));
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
    if (!job || (user.role !== 'admin' && !isJobVisibleToUser(job, user.id, user.email))) {
      return errorRes(404, 'not_found', 'Bridge job not found.');
    }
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
    if (!job || (user.role !== 'admin' && !isJobVisibleToUser(job, user.id, user.email))) {
      return errorRes(404, 'not_found', 'Bridge job not found.');
    }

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
        owner_user_id: job.owner_user_id ?? user.id,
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

  // 14. GET /linkedin/extension/download -> 1-click Chrome MV3 Extension ZIP
  if (segs.length === 3 && segs[1] === 'extension' && segs[2] === 'download' && method === 'GET') {
    const endpointBase = resolveEndpointBase(c);
    const zipBytes = buildElephantExtensionZip(endpointBase);
    return new Response(zipBytes as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="elephant-linkedin-sync-extension.zip"',
        'Cache-Control': 'no-store',
      },
    });
  }

  // 15. POST /linkedin/bridge/test-sync -> queues live sync_me + sync_conversations jobs
  if (segs.length === 3 && segs[1] === 'bridge' && segs[2] === 'test-sync' && method === 'POST') {
    const allJobs = await listRecords<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs');
    const existingJobs = allJobs.filter((j) => isJobVisibleToUser(j, user.id, user.email));
    const queuedJobs: LinkedinBridgeJobRecord[] = [];

    for (const op of ['sync_me', 'sync_conversations'] as const) {
      const existing = existingJobs.find(
        (j) => j.op === op && (j.status === 'queued' || j.status === 'leased'),
      );
      if (existing) {
        queuedJobs.push(existing);
        continue;
      }
      const job: LinkedinBridgeJobRecord = {
        id: newPrefixedId('ljob'),
        tenant_id: tenantId,
        owner_user_id: user.id,
        op,
        status: 'queued',
        conversation_id: null,
        conversation_urn: null,
        message_id: null,
        outbox_id: null,
        candidate_id: null,
        contact_id: null,
        recipient_name: op === 'sync_me' ? 'LinkedIn Account Profile' : 'LinkedIn Inbox Threads',
        recipient_public_id: null,
        recipient_member_id: null,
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
      queuedJobs.push(job);
    }

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.bridge_test_sync',
      actorId: user.email,
      entityType: 'linkedin_bridge',
      entityId: userBridgeKey,
      payload: { user_id: user.id, queued_job_ids: queuedJobs.map((j) => j.id) },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, queued_jobs: queuedJobs }, 201);
  }

  // 16. GET /linkedin/autopilot/campaigns
  if (segs.length === 3 && segs[1] === 'autopilot' && segs[2] === 'campaigns' && method === 'GET') {
    const [campaigns, enrollments] = await Promise.all([
      listRecords<LinkedinAutopilotCampaign>(d1, tenantId, 'linkedin_autopilot_campaigns'),
      listRecords<LinkedinAutopilotEnrollment>(d1, tenantId, 'linkedin_autopilot_enrollments'),
    ]);
    const byCampaign = new Map<string, LinkedinAutopilotEnrollment[]>();
    for (const enr of enrollments) {
      const list = byCampaign.get(enr.campaign_id) ?? [];
      list.push(enr);
      byCampaign.set(enr.campaign_id, list);
    }
    const hydrated = campaigns
      .map((camp) => ({
        ...camp,
        stats: recomputeAutopilotStats(byCampaign.get(camp.id) ?? [], camp.stats.booked),
      }))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return jsonRes({ ok: true, campaigns: hydrated });
  }

  // 17. POST /linkedin/autopilot/campaigns
  if (
    segs.length === 3 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    method === 'POST'
  ) {
    let body: {
      name?: string;
      status?: 'active' | 'paused';
      mode?: 'autopilot' | 'review_first';
      target_persona?: string;
      fallback_dm_to_invite?: boolean;
      stop_on_reply?: boolean;
      daily_new_prospects_cap?: number;
      steps?: LinkedinAutopilotStep[];
    };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const name = (body.name ?? '').trim().replace(/\u2014/g, ', ').slice(0, 140);
    if (!name) {
      return errorRes(400, 'validation_error', 'Sequence name is required.');
    }
    const targetPersona =
      (body.target_persona ?? '').trim().replace(/\u2014/g, ', ').slice(0, 220) ||
      'Founders & GTM leaders';
    const campaign: LinkedinAutopilotCampaign = {
      id: newPrefixedId('lap'),
      name,
      status: body.status === 'paused' ? 'paused' : 'active',
      mode: body.mode === 'review_first' ? 'review_first' : 'autopilot',
      target_persona: targetPersona,
      fallback_dm_to_invite: body.fallback_dm_to_invite !== false,
      stop_on_reply: body.stop_on_reply !== false,
      daily_new_prospects_cap: clampInt(body.daily_new_prospects_cap, 15, 1, 100),
      steps: sanitizeAutopilotSteps(body.steps, targetPersona),
      stats: { enrolled: 0, active: 0, sent: 0, replied: 0, booked: 0 },
      created_at: nowStr,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'linkedin_autopilot_campaigns', campaign.id, campaign, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.autopilot_campaign_created',
      actorId: user.email,
      entityType: 'linkedin_autopilot_campaign',
      entityId: campaign.id,
      payload: { name: campaign.name, mode: campaign.mode, steps: campaign.steps.length },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, campaign }, 201);
  }

  // 18. PATCH /linkedin/autopilot/campaigns/:id
  if (
    segs.length === 4 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    method === 'PATCH'
  ) {
    const campaignId = segs[3]!;
    const existing = await getRecord<LinkedinAutopilotCampaign>(
      d1,
      tenantId,
      'linkedin_autopilot_campaigns',
      campaignId,
    );
    if (!existing) return errorRes(404, 'not_found', 'Autopilot sequence not found.');

    let body: Partial<LinkedinAutopilotCampaign>;
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const nextTarget =
      typeof body.target_persona === 'string'
        ? body.target_persona.trim().replace(/\u2014/g, ', ').slice(0, 220) ||
          existing.target_persona
        : existing.target_persona;

    const updated: LinkedinAutopilotCampaign = {
      ...existing,
      name:
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().replace(/\u2014/g, ', ').slice(0, 140)
          : existing.name,
      status:
        body.status === 'active' || body.status === 'paused' ? body.status : existing.status,
      mode:
        body.mode === 'autopilot' || body.mode === 'review_first' ? body.mode : existing.mode,
      target_persona: nextTarget,
      fallback_dm_to_invite:
        typeof body.fallback_dm_to_invite === 'boolean'
          ? body.fallback_dm_to_invite
          : existing.fallback_dm_to_invite,
      stop_on_reply:
        typeof body.stop_on_reply === 'boolean' ? body.stop_on_reply : existing.stop_on_reply,
      daily_new_prospects_cap: clampInt(
        body.daily_new_prospects_cap,
        existing.daily_new_prospects_cap,
        1,
        100,
      ),
      steps: Array.isArray(body.steps)
        ? sanitizeAutopilotSteps(body.steps, nextTarget)
        : existing.steps,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'linkedin_autopilot_campaigns', updated.id, updated, {
      isSample: false,
      createdAt: updated.created_at,
      updatedAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.autopilot_campaign_updated',
      actorId: user.email,
      entityType: 'linkedin_autopilot_campaign',
      entityId: updated.id,
      payload: { status: updated.status, mode: updated.mode, steps: updated.steps.length },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, campaign: updated });
  }

  // 19. DELETE /linkedin/autopilot/campaigns/:id
  if (
    segs.length === 4 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    method === 'DELETE'
  ) {
    const campaignId = segs[3]!;
    const deleted = await deleteRecord(
      d1,
      tenantId,
      'linkedin_autopilot_campaigns',
      campaignId,
    );
    if (!deleted) return errorRes(404, 'not_found', 'Autopilot sequence not found.');

    const enrollments = await listRecords<LinkedinAutopilotEnrollment>(
      d1,
      tenantId,
      'linkedin_autopilot_enrollments',
    );
    let deletedEnrollments = 0;
    for (const enr of enrollments) {
      if (enr.campaign_id === campaignId) {
        await deleteRecord(d1, tenantId, 'linkedin_autopilot_enrollments', enr.id);
        deletedEnrollments += 1;
      }
    }

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.autopilot_campaign_deleted',
      actorId: user.email,
      entityType: 'linkedin_autopilot_campaign',
      entityId: campaignId,
      payload: { deleted_enrollments: deletedEnrollments },
      createdAt: nowStr,
    });

    return jsonRes({ ok: true, deleted: true, deleted_enrollments: deletedEnrollments });
  }

  // 20. GET /linkedin/autopilot/campaigns/:id/enrollments
  if (
    segs.length === 5 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    segs[4] === 'enrollments' &&
    method === 'GET'
  ) {
    const campaignId = segs[3]!;
    const campaign = await getRecord<LinkedinAutopilotCampaign>(
      d1,
      tenantId,
      'linkedin_autopilot_campaigns',
      campaignId,
    );
    if (!campaign) return errorRes(404, 'not_found', 'Autopilot sequence not found.');

    const allEnrollments = await listRecords<LinkedinAutopilotEnrollment>(
      d1,
      tenantId,
      'linkedin_autopilot_enrollments',
    );
    const enrollments = allEnrollments
      .filter((enr) => enr.campaign_id === campaignId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const stats = recomputeAutopilotStats(enrollments, campaign.stats.booked);

    return jsonRes({ ok: true, campaign: { ...campaign, stats }, enrollments });
  }

  // 21. POST /linkedin/autopilot/campaigns/:id/enroll
  if (
    segs.length === 5 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    segs[4] === 'enroll' &&
    method === 'POST'
  ) {
    const campaignId = segs[3]!;
    const campaign = await getRecord<LinkedinAutopilotCampaign>(
      d1,
      tenantId,
      'linkedin_autopilot_campaigns',
      campaignId,
    );
    if (!campaign) return errorRes(404, 'not_found', 'Autopilot sequence not found.');

    let body: {
      contact_ids?: string[];
      candidate_ids?: string[];
      linkedin_urls?: string[] | string;
    };
    try {
      body = await readOptionalJson(c);
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON body.');
    }

    const [contacts, companies, candidates, existingEnrollments] = await Promise.all([
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<CompanyRecord>(d1, tenantId, 'companies'),
      listRecords<LinkedinCandidateRecord>(d1, tenantId, 'linkedin_candidates'),
      listRecords<LinkedinAutopilotEnrollment>(d1, tenantId, 'linkedin_autopilot_enrollments'),
    ]);

    const companyMap = new Map(companies.map((co) => [co.id, co.name]));
    const campaignEnrollments = existingEnrollments.filter((e) => e.campaign_id === campaignId);
    const seenSlugs = new Set(
      campaignEnrollments
        .map((e) => extractPublicIdentifier(e.linkedin_url)?.toLowerCase())
        .filter((s): s is string => Boolean(s)),
    );
    const seenContactIds = new Set(
      campaignEnrollments.map((e) => e.contact_id).filter((id): id is string => Boolean(id)),
    );

    const enrolled: LinkedinAutopilotEnrollment[] = [];
    let skippedDuplicates = 0;

    const addProspect = async (input: {
      contact_id?: string | null;
      candidate_id?: string | null;
      full_name: string;
      headline: string;
      company: string;
      linkedin_url: string;
    }) => {
      const slug = extractPublicIdentifier(input.linkedin_url);
      const normSlug = slug?.toLowerCase() ?? null;
      if ((normSlug && seenSlugs.has(normSlug)) || (input.contact_id && seenContactIds.has(input.contact_id))) {
        skippedDuplicates += 1;
        return;
      }
      if (normSlug) seenSlugs.add(normSlug);
      if (input.contact_id) seenContactIds.add(input.contact_id);

      const canonicalUrl =
        canonicalLinkedInProfileUrl(input.linkedin_url) ?? input.linkedin_url.trim();
      const record: LinkedinAutopilotEnrollment = {
        id: newPrefixedId('lap_enr'),
        campaign_id: campaignId,
        contact_id: input.contact_id ?? null,
        candidate_id: input.candidate_id ?? null,
        full_name: input.full_name.trim() || (slug ? readableNameFromSlug(slug) : 'LinkedIn Prospect'),
        headline: input.headline.trim(),
        company: input.company.trim(),
        linkedin_url: canonicalUrl,
        status: 'queued',
        current_step: campaign.steps[0]?.step_number ?? 1,
        next_run_at: nowStr,
        last_job_id: null,
        last_message_preview: null,
        history: [],
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'linkedin_autopilot_enrollments', record.id, record, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      enrolled.push(record);
      campaignEnrollments.push(record);
    };

    // Enroll from CRM contact_ids
    if (Array.isArray(body.contact_ids)) {
      for (const ctId of body.contact_ids) {
        const ct = contacts.find((item) => item.id === ctId);
        if (!ct) continue;
        const url =
          canonicalLinkedInProfileUrl(ct.linkedin_url ?? ct.linkedin_slug) ??
          `https://www.linkedin.com/in/${ct.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
        await addProspect({
          contact_id: ct.id,
          candidate_id: null,
          full_name: ct.full_name,
          headline: ct.title ?? '',
          company: (ct.company_id ? companyMap.get(ct.company_id) : null) ?? '',
          linkedin_url: url,
        });
      }
    }

    // Enroll from clipped LinkedIn candidate_ids
    if (Array.isArray(body.candidate_ids)) {
      for (const candId of body.candidate_ids) {
        const cand = candidates.find((item) => item.id === candId);
        if (!cand) continue;
        await addProspect({
          contact_id: cand.crm_contact_id ?? null,
          candidate_id: cand.id,
          full_name: cand.full_name,
          headline: cand.headline ?? '',
          company: cand.company_name ?? '',
          linkedin_url: cand.profile_url,
        });
      }
    }

    // Enroll from raw linkedin_urls (array or newline/comma-separated text)
    const rawUrls: string[] = Array.isArray(body.linkedin_urls)
      ? body.linkedin_urls
      : typeof body.linkedin_urls === 'string'
        ? body.linkedin_urls.split(/[\n,;]+/)
        : [];
    for (const rawUrl of rawUrls) {
      const slug = extractPublicIdentifier(rawUrl);
      if (!slug) continue;
      const existingCand = candidates.find(
        (cand) => cand.public_identifier.toLowerCase() === slug.toLowerCase(),
      );
      await addProspect({
        contact_id: existingCand?.crm_contact_id ?? null,
        candidate_id: existingCand?.id ?? null,
        full_name: existingCand?.full_name ?? readableNameFromSlug(slug),
        headline: existingCand?.headline ?? '',
        company: existingCand?.company_name ?? '',
        linkedin_url: `https://www.linkedin.com/in/${slug}`,
      });
    }

    const updatedCampaign: LinkedinAutopilotCampaign = {
      ...campaign,
      stats: recomputeAutopilotStats(campaignEnrollments, campaign.stats.booked),
      updated_at: nowStr,
    };
    await putRecord(
      d1,
      tenantId,
      'linkedin_autopilot_campaigns',
      updatedCampaign.id,
      updatedCampaign,
      { isSample: false, createdAt: updatedCampaign.created_at, updatedAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.autopilot_prospects_enrolled',
      actorId: user.email,
      entityType: 'linkedin_autopilot_campaign',
      entityId: campaignId,
      payload: { enrolled_count: enrolled.length, skipped_duplicates: skippedDuplicates },
      createdAt: nowStr,
    });

    return jsonRes(
      {
        ok: true,
        enrolled,
        skipped_duplicates: skippedDuplicates,
        campaign: updatedCampaign,
      },
      201,
    );
  }

  // 22. POST /linkedin/autopilot/campaigns/:id/run-now
  if (
    segs.length === 5 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    segs[4] === 'run-now' &&
    method === 'POST'
  ) {
    const autopilotEnabled = await isFeatureEnabled(d1, tenantId, 'linkedin_autopilot');
    if (!autopilotEnabled) {
      return errorRes(
        503,
        'feature_disabled',
        'LinkedIn autopilot is temporarily paused by workspace administrator.',
      );
    }

    const campaignId = segs[3]!;
    const campaign = await getRecord<LinkedinAutopilotCampaign>(
      d1,
      tenantId,
      'linkedin_autopilot_campaigns',
      campaignId,
    );
    if (!campaign) return errorRes(404, 'not_found', 'Autopilot sequence not found.');

    const tickResult = await tickAutopilotSequences(d1, tenantId, nowMs, {
      campaignId,
      maxDispatch: 20,
      forceQueued: true,
      actorId: user.email,
      appOrigin: resolveEndpointBase(c),
      userId: user.id,
      userEmail: user.email,
    });

    const [freshCampaign, allEnrollments] = await Promise.all([
      getRecord<LinkedinAutopilotCampaign>(
        d1,
        tenantId,
        'linkedin_autopilot_campaigns',
        campaignId,
      ),
      listRecords<LinkedinAutopilotEnrollment>(d1, tenantId, 'linkedin_autopilot_enrollments'),
    ]);
    const enrollments = allEnrollments
      .filter((e) => e.campaign_id === campaignId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

    return jsonRes({
      ...tickResult,
      campaign: freshCampaign ?? campaign,
      enrollments,
    });
  }

  // 23. DELETE /linkedin/autopilot/campaigns/:id/enrollments/:enrollmentId
  if (
    segs.length === 6 &&
    segs[1] === 'autopilot' &&
    segs[2] === 'campaigns' &&
    segs[4] === 'enrollments' &&
    method === 'DELETE'
  ) {
    const campaignId = segs[3]!;
    const enrollmentId = segs[5]!;
    const deleted = await deleteRecord(
      d1,
      tenantId,
      'linkedin_autopilot_enrollments',
      enrollmentId,
    );
    if (!deleted) return errorRes(404, 'not_found', 'Enrollment not found.');

    const [campaign, allEnrollments] = await Promise.all([
      getRecord<LinkedinAutopilotCampaign>(
        d1,
        tenantId,
        'linkedin_autopilot_campaigns',
        campaignId,
      ),
      listRecords<LinkedinAutopilotEnrollment>(d1, tenantId, 'linkedin_autopilot_enrollments'),
    ]);
    if (campaign) {
      const remaining = allEnrollments.filter((e) => e.campaign_id === campaignId);
      await putRecord(
        d1,
        tenantId,
        'linkedin_autopilot_campaigns',
        campaign.id,
        {
          ...campaign,
          stats: recomputeAutopilotStats(remaining, campaign.stats.booked),
          updated_at: nowStr,
        },
        { isSample: false, createdAt: campaign.created_at, updatedAt: nowStr },
      );
    }
    return jsonRes({ ok: true, deleted: true });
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
  const configKey = bridgeConfigKey(tokenCtx.userId);
  const config = await getOrInitBridgeConfig(
    d1,
    tenantId,
    nowMs,
    tokenCtx.userId,
    tokenCtx.userEmail,
  );
  const sessionPresent = body.sessionPresent === true;
  const mergedQueries = mergeCapturedQueries(config.captured_queries, body.queries);

  const nextConfig: LinkedinBridgeConfigRecord = {
    ...config,
    id: configKey,
    owner_user_id: tokenCtx.userId,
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
  await putRecord(d1, tenantId, 'linkedin_bridge', configKey, nextConfig, {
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
    // 0. Automatically advance any due Automatic Reach-Out sequence steps when autopilot flag is enabled
    const autopilotEnabled = await isFeatureEnabled(d1, tenantId, 'linkedin_autopilot');
    if (autopilotEnabled) {
      await tickAutopilotSequences(d1, tenantId, nowMs, {
        maxDispatch: 5,
        actorId: tokenCtx.userEmail,
        userId: tokenCtx.userId,
        userEmail: tokenCtx.userEmail,
      });
    }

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

    // 2. CAS lease at most 1 queued job belonging to this user
    const claimed = await claimNextBridgeJob({
      d1,
      tenantId,
      tokenId: tokenCtx.tokenId,
      nowMs,
      config: nextConfig,
      userId: tokenCtx.userId,
      userEmail: tokenCtx.userEmail,
    });
    leasedJob = claimed.job;
    if (claimed.blockedPolicy?.retry_at) {
      nextSendAt = claimed.blockedPolicy.retry_at;
    }

    if (leasedJob) {
      if (leasedJob.op === 'sync_me' || leasedJob.op === 'resolve_identity') {
        tasks.push({
          id: leasedJob.id,
          op: 'identity',
          ref: leasedJob.id,
          leaseId: leasedJob.lease_id,
          request: buildMeRequest(),
        });
      } else if (leasedJob.op === 'send_dm') {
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
      } else if (leasedJob.op === 'sync_conversations') {
        if (nextConfig.member_id) {
          tasks.push({
            id: leasedJob.id,
            op: 'conversations',
            ref: leasedJob.id,
            leaseId: leasedJob.lease_id,
            request: buildConversationsRequest(nextConfig.member_id, mergedQueries),
          });
        } else if (!tasks.some((t) => t.op === 'identity')) {
          tasks.push({
            id: `identity:${nowMs}`,
            op: 'identity',
            ref: null,
            request: buildMeRequest(),
          });
        }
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
        .filter(
          (conv) =>
            conv.owner_user_id === tokenCtx.userId &&
            conv.needs_message_sync &&
            isConversationUrn(conv.conversation_urn),
        )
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

  const [usage, allConversations] = await Promise.all([
    computeLinkedinUsage(d1, tenantId, nowMs, tokenCtx.userId, tokenCtx.userEmail),
    listRecords<LinkedinConversationRecord>(d1, tenantId, 'linkedin_conversations'),
  ]);
  const unread = allConversations.filter(
    (conv) => isConversationVisibleToUser(conv, tokenCtx.userId) && conv.unread,
  ).length;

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
  const configKey = bridgeConfigKey(tokenCtx.userId);
  const config = await getOrInitBridgeConfig(
    d1,
    tenantId,
    nowMs,
    tokenCtx.userId,
    tokenCtx.userEmail,
  );
  const rawStatus = Number(body.status ?? 0);
  const outcome = classifyVoyagerOutcome({
    status: rawStatus,
    body: typeof body.body === 'string' ? body.body : JSON.stringify(body.body ?? {}),
    finalUrl: body.finalUrl ?? null,
    error: body.error ?? null,
  });

  const isAlertableVoyagerFailure = (
    o: ClassifiedVoyagerOutcome,
  ): o is Exclude<ClassifiedVoyagerOutcome, { kind: 'ok' | 'not_connected' }> => {
    if (o.kind === 'ok' || o.kind === 'not_connected') return false;
    return (
      o.kind === 'session' ||
      o.kind === 'throttled' ||
      o.kind === 'challenge' ||
      o.status === 401 ||
      o.status === 403 ||
      o.status === 429 ||
      o.status === 999
    );
  };

  const recordSessionBackoff = async (detail: string, baseMinutes: number) => {
    const nextErrors = (config.consecutive_errors ?? 0) + 1;
    const base =
      outcome.status === 999 || outcome.kind === 'challenge'
        ? Math.max(baseMinutes, 30)
        : outcome.status === 429 || outcome.kind === 'throttled'
          ? Math.max(baseMinutes, 15)
          : Math.max(baseMinutes, 10);
    const backoffMinutes = Math.min(360, base * Math.pow(2, Math.min(nextErrors - 1, 4)));
    const backoffUntil = nowIso(nowMs + backoffMinutes * 60 * 1000);

    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      configKey,
      {
        ...config,
        id: configKey,
        owner_user_id: tokenCtx.userId,
        consecutive_errors: nextErrors,
        last_error: detail,
        last_error_at: nowStr,
        backoff_until: backoffUntil,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );

    if (isAlertableVoyagerFailure(outcome)) {
      const severity: 'warning' | 'critical' =
        outcome.status === 999 || outcome.kind === 'challenge' || nextErrors >= 3
          ? 'critical'
          : 'warning';
      const title =
        outcome.status === 999
          ? 'LinkedIn security block (HTTP 999)'
          : outcome.status === 429 || outcome.kind === 'throttled'
            ? 'LinkedIn rate limit hit (HTTP 429)'
            : outcome.kind === 'challenge'
              ? 'LinkedIn security checkpoint or sign-in challenge'
              : `LinkedIn session error (HTTP ${outcome.status || rawStatus})`;
      try {
        await recordOpsAlert(d1, tenantId, {
          severity,
          kind: 'linkedin_voyager_error',
          title,
          detail,
          actor_id: tokenCtx.userEmail,
          metadata: {
            user_id: tokenCtx.userId,
            token_id: tokenCtx.tokenId,
            op: body.op,
            status: outcome.status,
            outcome_kind: outcome.kind,
            consecutive_errors: nextErrors,
            backoff_minutes: backoffMinutes,
            backoff_until: backoffUntil,
            member_id: config.member_id,
            account_name: config.account_name,
          },
          nowMs,
        });
      } catch {
        // Alert persistence is best-effort and must not fail extension result handling
      }
    }
  };

  const finishSyncJobIfPresent = async (
    status: 'completed' | 'failed',
    outcomeKind: string,
    errorDetail: string | null,
  ) => {
    const syncJobId = body.jobId ?? body.ref ?? body.taskId ?? '';
    if (!syncJobId || !syncJobId.startsWith('ljob_')) return;
    const syncJob = await getRecord<LinkedinBridgeJobRecord>(
      d1,
      tenantId,
      'linkedin_jobs',
      syncJobId,
    );
    if (!syncJob) return;
    if (syncJob.owner_user_id && syncJob.owner_user_id !== tokenCtx.userId) return;
    await putRecord(
      d1,
      tenantId,
      'linkedin_jobs',
      syncJob.id,
      {
        ...syncJob,
        status,
        lease_id: null,
        leased_until: null,
        outcome_kind: outcomeKind,
        error_detail: errorDetail,
        updated_at: nowStr,
        completed_at: nowStr,
      },
      { createdAt: syncJob.created_at, updatedAt: nowStr },
    );
  };

  // 1. Identity (`/voyager/api/me`)
  if (body.op === 'identity' || body.op === 'resolve_identity' || body.op === 'sync_me') {
    if (outcome.kind !== 'ok') {
      await recordSessionBackoff(outcome.detail, outcome.kind === 'throttled' ? 30 : 10);
      await finishSyncJobIfPresent('failed', outcome.kind, outcome.detail);
      return { ok: true, outcome: outcome.kind };
    }
    const parsed = parseVoyagerProfile(outcome.json);
    if (!parsed || !parsed.member_id) {
      await finishSyncJobIfPresent('failed', 'unparseable_identity', 'Could not read LinkedIn profile.');
      return { ok: true, outcome: 'unparseable_identity' };
    }
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      configKey,
      {
        ...config,
        id: configKey,
        owner_user_id: tokenCtx.userId,
        member_id: parsed.member_id,
        public_identifier: parsed.public_identifier,
        account_name: parsed.full_name,
        headline: parsed.headline,
        identity_checked_at: nowStr,
        backoff_until: null,
        consecutive_errors: 0,
        last_error: null,
        last_error_at: null,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );
    await finishSyncJobIfPresent('completed', 'ok', null);
    return { ok: true, outcome: 'ok', member_id: parsed.member_id, account_name: parsed.full_name };
  }

  // 2. Conversations Sync
  if (body.op === 'conversations' || body.op === 'sync_conversations') {
    await putRecord(
      d1,
      tenantId,
      'linkedin_bridge',
      configKey,
      {
        ...config,
        id: configKey,
        owner_user_id: tokenCtx.userId,
        last_inbox_sync_at: nowStr,
        updated_at: nowStr,
      },
      { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
    );
    if (outcome.kind !== 'ok') {
      if (isAlertableVoyagerFailure(outcome)) {
        await recordSessionBackoff(outcome.detail, outcome.kind === 'throttled' ? 30 : 10);
      }
      await finishSyncJobIfPresent('failed', outcome.kind, outcome.detail);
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
        configKey,
        {
          ...config,
          id: configKey,
          owner_user_id: tokenCtx.userId,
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
    const allExistingConvs = await listRecords<LinkedinConversationRecord>(
      d1,
      tenantId,
      'linkedin_conversations',
    );
    const ownedConvs = allExistingConvs.filter((c) => c.owner_user_id === tokenCtx.userId);
    const byUrn = new Map(ownedConvs.map((c) => [c.conversation_urn, c]));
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
        owner_user_id: tokenCtx.userId,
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
        const msgId = `lmsg_${(await sha256Hex(`${tokenCtx.userId}:${m.urn}`)).slice(0, 16)}`;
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
    if ((config.consecutive_errors ?? 0) > 0) {
      await putRecord(
        d1,
        tenantId,
        'linkedin_bridge',
        configKey,
        {
          ...config,
          id: configKey,
          owner_user_id: tokenCtx.userId,
          last_inbox_sync_at: nowStr,
          consecutive_errors: 0,
          backoff_until: null,
          last_error: null,
          last_error_at: null,
          updated_at: nowStr,
        },
        { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
      );
    }
    await finishSyncJobIfPresent('completed', 'ok', null);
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
    const conv =
      existingConvs.find(
        (c) => c.conversation_urn === convUrn && c.owner_user_id === tokenCtx.userId,
      ) ??
      existingConvs.find((c) => c.conversation_urn === convUrn && !c.owner_user_id);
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
      if (isAlertableVoyagerFailure(outcome)) {
        await recordSessionBackoff(outcome.detail, 15);
      }
      return { ok: true, outcome: outcome.kind };
    }

    const parsedMsgs = parseVoyagerMessages(outcome.json, config.member_id ?? '', convUrn);
    for (const m of parsedMsgs) {
      const msgId = `lmsg_${(await sha256Hex(`${tokenCtx.userId}:${m.urn}`)).slice(0, 16)}`;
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
        owner_user_id: conv.owner_user_id ?? tokenCtx.userId,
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
  if (job.owner_user_id && job.owner_user_id !== tokenCtx.userId) {
    return { ok: true, outcome: 'job_owner_mismatch' };
  }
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
      if (isAlertableVoyagerFailure(outcome)) {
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
      if (job.fallback_dm_to_invite !== false && fallbackPlan.shouldFallback) {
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
      if (isAlertableVoyagerFailure(outcome)) {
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

    if ((config.consecutive_errors ?? 0) > 0) {
      await putRecord(
        d1,
        tenantId,
        'linkedin_bridge',
        configKey,
        {
          ...config,
          id: configKey,
          owner_user_id: tokenCtx.userId,
          consecutive_errors: 0,
          backoff_until: null,
          last_error: null,
          last_error_at: null,
          updated_at: nowStr,
        },
        { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
      );
    }

    await incrementLinkedinAccountCounter(
      d1,
      tenantId,
      'dm',
      nowStr,
      tokenCtx.userId,
      tokenCtx.userEmail,
    );
    await appendAudit(d1, {
      tenantId,
      action: 'linkedin.dm_sent',
      actorId: tokenCtx.userEmail,
      principalKind: 'extension',
      entityType: 'linkedin_job',
      entityId: job.id,
      payload: {
        user_id: tokenCtx.userId,
        conversation_id: job.conversation_id,
        message_urn: sent.messageUrn,
      },
      createdAt: nowStr,
    });
    return { ok: true, outcome: 'sent', message_urn: sent.messageUrn };
  }

  // 6. Connection Invitation (`invite` / `send_invite`)
  if (body.op === 'invite' || body.op === 'send_invite') {
    if (isAlertableVoyagerFailure(outcome)) {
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
      if ((config.consecutive_errors ?? 0) > 0) {
        await putRecord(
          d1,
          tenantId,
          'linkedin_bridge',
          configKey,
          {
            ...config,
            id: configKey,
            owner_user_id: tokenCtx.userId,
            consecutive_errors: 0,
            backoff_until: null,
            last_error: null,
            last_error_at: null,
            updated_at: nowStr,
          },
          { isSample: false, createdAt: config.updated_at, updatedAt: nowStr },
        );
      }
      await incrementLinkedinAccountCounter(
        d1,
        tenantId,
        'invite',
        nowStr,
        tokenCtx.userId,
        tokenCtx.userEmail,
      );
      await appendAudit(d1, {
        tenantId,
        action: 'linkedin.invite_sent',
        actorId: tokenCtx.userEmail,
        principalKind: 'extension',
        entityType: 'linkedin_job',
        entityId: job.id,
        payload: {
          user_id: tokenCtx.userId,
          is_fallback: job.is_fallback,
          invitation_urn: invOutcome.invitationUrn,
        },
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
    if (isAlertableVoyagerFailure(outcome)) {
      await recordSessionBackoff(outcome.detail, 15);
    }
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
  await getOrInitBridgeConfig(d1, tenantId, nowMs, tokenCtx.userId, tokenCtx.userEmail);
  const jobId = body.jobId ?? body.readId ?? null;
  const rawJob = jobId
    ? await getRecord<LinkedinBridgeJobRecord>(d1, tenantId, 'linkedin_jobs', jobId)
    : null;
  const job =
    rawJob && (!rawJob.owner_user_id || rawJob.owner_user_id === tokenCtx.userId) ? rawJob : null;
  if (rawJob && !job) {
    return { ok: true, status: 'ignored', outcome: 'job_owner_mismatch' };
  }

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
    payload: {
      user_id: tokenCtx.userId,
      public_identifier: candidate.public_identifier,
      lines: candidate.summary_lines.length,
    },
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
  await getOrInitBridgeConfig(d1, tenantId, nowMs, tokenCtx.userId, tokenCtx.userEmail);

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
