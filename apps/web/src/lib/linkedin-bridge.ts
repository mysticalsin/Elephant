import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CompanyRecord, ContactRecord } from '@vision/gtm-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { gtmV2Fetch } from './gtm-v2';

/* The Elephant LinkedIn Bridge extension injects a small relay into this page
 * (extensions/elephant-linkedin-bridge/elephant-page.js). Messages travel over
 * window.postMessage on this origin only, and the service worker verifies the
 * tab origin before acting on any command. */

export const ELEPHANT_LINKEDIN_FROM_PAGE = 'elephant-linkedin-page';
export const ELEPHANT_LINKEDIN_FROM_EXTENSION = 'elephant-linkedin-extension';
const LIVE_PING_MS = 15_000;
const PAIR_TIMEOUT_MS = 5_000;

export interface ExtensionStatus {
  version: string;
  paired: boolean;
  state: string;
  running: boolean;
  message: string;
  sessionPresent: boolean;
  accountName: string | null;
  lastPollAt: number | null;
}

export interface BridgePairResult {
  ok: boolean;
  error?: string | undefined;
}

export interface BridgeExtension {
  /** True once the extension content script has answered on this page. */
  detected: boolean;
  status: ExtensionStatus | null;
  /** Hand a fresh long-lived elbr_ token to the extension (one-click pairing). */
  pair: (token: string) => Promise<BridgePairResult>;
  /** Ask the extension to sync immediately after queueing outreach. */
  nudge: () => void;
}

export type BridgeConnectionHealth = 'connected' | 'waiting' | 'disconnected';
export type LinkedinRelationship = 'connected' | 'pending' | 'none' | 'not_found' | 'unknown';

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

export interface LinkedinBridgeStatusResponse {
  ok: boolean;
  connection_health: BridgeConnectionHealth;
  paired: boolean;
  connected: boolean;
  session_present: boolean;
  active_token: {
    id: string;
    token_prefix: string;
    created_at: string;
    last_seen_at: string | null;
    extension_version: string | null;
    browser_agent: string | null;
  } | null;
  active_token_count: number;
  account: {
    member_id: string | null;
    public_identifier: string | null;
    account_name: string | null;
    headline: string | null;
    last_inbox_sync_at: string | null;
    backoff_until: string | null;
    last_error: string | null;
  };
  policy: LinkedinBridgePolicy;
  usage: {
    invites_today: number;
    daily_invite_limit: number;
    invites_7d: number;
    weekly_invite_limit: number;
    dms_today: number;
    daily_dm_limit: number;
    lookups_today: number;
    daily_lookup_limit: number;
  };
  jobs: {
    queued: number;
    leased: number;
    completed_24h: number;
    failed_24h: number;
    fallback_24h: number;
  };
  unread_conversations: number;
  endpoint_base: string;
  bridge_endpoints: {
    poll: string;
    result: string;
    profile_read: string;
    clip: string;
  };
}

export interface PairBridgeResponse {
  ok: boolean;
  token: string;
  token_id: string;
  token_prefix: string;
  endpoint_base: string;
  bridge_endpoints: {
    poll: string;
    result: string;
    profile_read: string;
    clip: string;
  };
  created_at: string;
}

export interface RevokeBridgeResponse {
  ok: boolean;
  revoked_count: number;
  remaining_active: number;
}

export interface LinkedinParticipant {
  member_id: string | null;
  public_identifier: string | null;
  name: string;
  headline: string | null;
  company: string | null;
  profile_url: string | null;
}

export interface LinkedinConversation {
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

export interface LinkedinMessage {
  id: string;
  tenant_id: string;
  conversation_id: string;
  message_urn: string | null;
  sender_member_id: string | null;
  sender_name: string;
  direction: 'inbound' | 'outbound';
  kind: 'dm' | 'invite' | 'invite_fallback' | 'system';
  body: string;
  delivery_status:
    | 'delivered'
    | 'queued'
    | 'leased'
    | 'sent'
    | 'failed'
    | 'fallback_queued'
    | 'withdrawn';
  job_id: string | null;
  fallback_from_job_id: string | null;
  error_detail: string | null;
  sent_at: string;
  created_at: string;
}

export interface LinkedinCandidate {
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
  crm_linked?: boolean | undefined;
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

export interface LinkedinBridgeJob {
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
  autopilot_campaign_id?: string | null | undefined;
  autopilot_enrollment_id?: string | null | undefined;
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

export interface CreateAutopilotCampaignInput {
  name: string;
  status?: 'active' | 'paused' | undefined;
  mode?: 'autopilot' | 'review_first' | undefined;
  target_persona?: string | undefined;
  fallback_dm_to_invite?: boolean | undefined;
  stop_on_reply?: boolean | undefined;
  daily_new_prospects_cap?: number | undefined;
  steps?: LinkedinAutopilotStep[] | undefined;
}

export interface UpdateAutopilotCampaignInput {
  name?: string | undefined;
  status?: 'active' | 'paused' | undefined;
  mode?: 'autopilot' | 'review_first' | undefined;
  target_persona?: string | undefined;
  fallback_dm_to_invite?: boolean | undefined;
  stop_on_reply?: boolean | undefined;
  daily_new_prospects_cap?: number | undefined;
  steps?: LinkedinAutopilotStep[] | undefined;
}

export interface EnrollAutopilotInput {
  contact_ids?: string[] | undefined;
  candidate_ids?: string[] | undefined;
  linkedin_urls?: string[] | string | undefined;
}

export interface ListAutopilotCampaignsResponse {
  ok: boolean;
  campaigns: LinkedinAutopilotCampaign[];
}

export interface ListAutopilotEnrollmentsResponse {
  ok: boolean;
  campaign: LinkedinAutopilotCampaign;
  enrollments: LinkedinAutopilotEnrollment[];
}

export interface EnrollAutopilotResponse {
  ok: boolean;
  enrolled: LinkedinAutopilotEnrollment[];
  skipped_duplicates: number;
  campaign: LinkedinAutopilotCampaign;
}

export interface RunAutopilotNowResponse {
  ok: boolean;
  checked: number;
  dispatched: number;
  replied_stopped: number;
  paused_or_blocked: number;
  jobs_created: LinkedinBridgeJob[];
  campaign: LinkedinAutopilotCampaign;
  enrollments: LinkedinAutopilotEnrollment[];
}

export interface TestBridgeSyncResponse {
  ok: boolean;
  queued_jobs: LinkedinBridgeJob[];
}

export interface ListConversationsResponse {
  ok: boolean;
  conversations: LinkedinConversation[];
  unread_count: number;
}

export interface ConversationMessagesResponse {
  ok: boolean;
  conversation: LinkedinConversation;
  messages: LinkedinMessage[];
  jobs: LinkedinBridgeJob[];
}

export interface SendConversationMessageResponse {
  ok: boolean;
  message: LinkedinMessage;
  job: LinkedinBridgeJob;
  conversation: LinkedinConversation;
}

export interface LookupProfileResponse {
  ok: boolean;
  candidate: LinkedinCandidate;
  matched_contact: ContactRecord | null;
  job: LinkedinBridgeJob;
  instant_match: boolean;
}

export interface ListCandidatesResponse {
  ok: boolean;
  candidates: LinkedinCandidate[];
}

export interface PromoteCandidateResponse {
  ok: boolean;
  candidate: LinkedinCandidate;
  company: CompanyRecord | null;
  contact: ContactRecord;
  already_existed: boolean;
}

export interface ListBridgeJobsResponse {
  ok: boolean;
  jobs: LinkedinBridgeJob[];
  summary: {
    total: number;
    queued: number;
    leased: number;
    completed: number;
    failed: number;
    fallback_superseded: number;
    cancelled: number;
  };
}

export const LINKEDIN_BRIDGE_KEYS = {
  all: ['gtm-v2', 'linkedin-bridge'] as const,
  status: () => ['gtm-v2', 'linkedin-bridge', 'status'] as const,
  conversations: (search?: string) =>
    ['gtm-v2', 'linkedin-bridge', 'conversations', search ?? ''] as const,
  messages: (conversationId: string) =>
    ['gtm-v2', 'linkedin-bridge', 'messages', conversationId] as const,
  candidates: (search?: string) =>
    ['gtm-v2', 'linkedin-bridge', 'candidates', search ?? ''] as const,
  jobs: (status?: string) => ['gtm-v2', 'linkedin-bridge', 'jobs', status ?? 'all'] as const,
  autopilotCampaigns: () => ['gtm-v2', 'linkedin-bridge', 'autopilot', 'campaigns'] as const,
  autopilotEnrollments: (campaignId: string) =>
    ['gtm-v2', 'linkedin-bridge', 'autopilot', 'enrollments', campaignId] as const,
};

export function downloadExtensionZipUrl(): string {
  return '/api/v2/gtm/linkedin/extension/download';
}

// ===========================================================================
// Typed API Clients (`/api/v2/gtm/linkedin/*`)
// ===========================================================================

export function getBridgeStatus(signal?: AbortSignal): Promise<LinkedinBridgeStatusResponse> {
  return gtmV2Fetch<LinkedinBridgeStatusResponse>('/linkedin/bridge/status', {
    ...(signal ? { signal } : {}),
  });
}

export function pairBridge(opts?: { rotate?: boolean }): Promise<PairBridgeResponse> {
  return gtmV2Fetch<PairBridgeResponse>('/linkedin/bridge/pair', {
    method: 'POST',
    body: { rotate: opts?.rotate ?? true },
  });
}

export function revokeBridge(opts?: { token_id?: string }): Promise<RevokeBridgeResponse> {
  return gtmV2Fetch<RevokeBridgeResponse>('/linkedin/bridge/revoke', {
    method: 'POST',
    body: opts?.token_id ? { token_id: opts.token_id } : {},
  });
}

export function updateBridgePolicy(
  patch: Partial<LinkedinBridgePolicy>,
): Promise<{ ok: boolean; policy: LinkedinBridgePolicy }> {
  return gtmV2Fetch<{ ok: boolean; policy: LinkedinBridgePolicy }>('/linkedin/bridge/policy', {
    method: 'PATCH',
    body: patch,
  });
}

export function listConversations(
  search?: string,
  signal?: AbortSignal,
): Promise<ListConversationsResponse> {
  const qs = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  return gtmV2Fetch<ListConversationsResponse>(`/linkedin/conversations${qs}`, {
    ...(signal ? { signal } : {}),
  });
}

export function startConversation(input: {
  contact_id?: string | undefined;
  candidate_id?: string | undefined;
  participant_name?: string | undefined;
  profile_url?: string | undefined;
  headline?: string | undefined;
  company?: string | undefined;
}): Promise<{ ok: boolean; conversation: LinkedinConversation; created: boolean }> {
  return gtmV2Fetch<{ ok: boolean; conversation: LinkedinConversation; created: boolean }>(
    '/linkedin/conversations/start',
    {
      method: 'POST',
      body: input,
    },
  );
}

export function listConversationMessages(
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationMessagesResponse> {
  return gtmV2Fetch<ConversationMessagesResponse>(
    `/linkedin/conversations/${encodeURIComponent(conversationId)}/messages`,
    { ...(signal ? { signal } : {}) },
  );
}

export function sendConversationMessage(
  conversationId: string,
  input: { body_text: string; mode?: 'dm' | 'invite' | undefined },
): Promise<SendConversationMessageResponse> {
  return gtmV2Fetch<SendConversationMessageResponse>(
    `/linkedin/conversations/${encodeURIComponent(conversationId)}/send`,
    {
      method: 'POST',
      body: {
        body_text: input.body_text,
        mode: input.mode ?? 'dm',
      },
    },
  );
}

export function lookupProfile(input: {
  profile_url: string;
}): Promise<LookupProfileResponse> {
  return gtmV2Fetch<LookupProfileResponse>('/linkedin/profiles/lookup', {
    method: 'POST',
    body: { profile_url: input.profile_url },
  });
}

export function listCandidates(
  search?: string,
  signal?: AbortSignal,
): Promise<ListCandidatesResponse> {
  const qs = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  return gtmV2Fetch<ListCandidatesResponse>(`/linkedin/candidates${qs}`, {
    ...(signal ? { signal } : {}),
  });
}

export function promoteCandidateToCrm(
  candidateId: string,
  input?: { stage?: string | undefined; industry?: string | undefined },
): Promise<PromoteCandidateResponse> {
  return gtmV2Fetch<PromoteCandidateResponse>(
    `/linkedin/candidates/${encodeURIComponent(candidateId)}/promote-crm`,
    {
      method: 'POST',
      body: input ?? {},
    },
  );
}

export function listBridgeJobs(
  status?: string,
  signal?: AbortSignal,
): Promise<ListBridgeJobsResponse> {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  return gtmV2Fetch<ListBridgeJobsResponse>(`/linkedin/jobs${qs}`, {
    ...(signal ? { signal } : {}),
  });
}

export function retryBridgeJob(jobId: string): Promise<{ ok: boolean; job: LinkedinBridgeJob }> {
  return gtmV2Fetch<{ ok: boolean; job: LinkedinBridgeJob }>(
    `/linkedin/jobs/${encodeURIComponent(jobId)}/retry`,
    {
      method: 'POST',
      body: {},
    },
  );
}

export function withdrawBridgeJob(
  jobId: string,
): Promise<{ ok: boolean; job: LinkedinBridgeJob; withdraw_job: LinkedinBridgeJob | null }> {
  return gtmV2Fetch<{
    ok: boolean;
    job: LinkedinBridgeJob;
    withdraw_job: LinkedinBridgeJob | null;
  }>(`/linkedin/jobs/${encodeURIComponent(jobId)}/withdraw`, {
    method: 'POST',
    body: {},
  });
}

export function testBridgeSync(): Promise<TestBridgeSyncResponse> {
  return gtmV2Fetch<TestBridgeSyncResponse>('/linkedin/bridge/test-sync', {
    method: 'POST',
    body: {},
  });
}

export function listAutopilotCampaigns(
  signal?: AbortSignal,
): Promise<ListAutopilotCampaignsResponse> {
  return gtmV2Fetch<ListAutopilotCampaignsResponse>('/linkedin/autopilot/campaigns', {
    ...(signal ? { signal } : {}),
  });
}

export function createAutopilotCampaign(
  input: CreateAutopilotCampaignInput,
): Promise<{ ok: boolean; campaign: LinkedinAutopilotCampaign }> {
  return gtmV2Fetch<{ ok: boolean; campaign: LinkedinAutopilotCampaign }>(
    '/linkedin/autopilot/campaigns',
    {
      method: 'POST',
      body: input,
    },
  );
}

export function updateAutopilotCampaign(
  campaignId: string,
  patch: UpdateAutopilotCampaignInput,
): Promise<{ ok: boolean; campaign: LinkedinAutopilotCampaign }> {
  return gtmV2Fetch<{ ok: boolean; campaign: LinkedinAutopilotCampaign }>(
    `/linkedin/autopilot/campaigns/${encodeURIComponent(campaignId)}`,
    {
      method: 'PATCH',
      body: patch,
    },
  );
}

export function deleteAutopilotCampaign(
  campaignId: string,
): Promise<{ ok: boolean; deleted: boolean; deleted_enrollments: number }> {
  return gtmV2Fetch<{ ok: boolean; deleted: boolean; deleted_enrollments: number }>(
    `/linkedin/autopilot/campaigns/${encodeURIComponent(campaignId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function listAutopilotEnrollments(
  campaignId: string,
  signal?: AbortSignal,
): Promise<ListAutopilotEnrollmentsResponse> {
  return gtmV2Fetch<ListAutopilotEnrollmentsResponse>(
    `/linkedin/autopilot/campaigns/${encodeURIComponent(campaignId)}/enrollments`,
    { ...(signal ? { signal } : {}) },
  );
}

export function enrollAutopilotProspects(
  campaignId: string,
  input: EnrollAutopilotInput,
): Promise<EnrollAutopilotResponse> {
  return gtmV2Fetch<EnrollAutopilotResponse>(
    `/linkedin/autopilot/campaigns/${encodeURIComponent(campaignId)}/enroll`,
    {
      method: 'POST',
      body: input,
    },
  );
}

export function deleteAutopilotEnrollment(
  campaignId: string,
  enrollmentId: string,
): Promise<{ ok: boolean; deleted: boolean }> {
  return gtmV2Fetch<{ ok: boolean; deleted: boolean }>(
    `/linkedin/autopilot/campaigns/${encodeURIComponent(campaignId)}/enrollments/${encodeURIComponent(enrollmentId)}`,
    { method: 'DELETE' },
  );
}

export function runAutopilotNow(campaignId: string): Promise<RunAutopilotNowResponse> {
  return gtmV2Fetch<RunAutopilotNowResponse>(
    `/linkedin/autopilot/campaigns/${encodeURIComponent(campaignId)}/run-now`,
    {
      method: 'POST',
      body: {},
    },
  );
}

// ===========================================================================
// TanStack Query Hooks
// ===========================================================================

export function useBridgeStatus() {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.status(),
    queryFn: ({ signal }) => getBridgeStatus(signal),
    refetchInterval: 20_000,
    retry: false,
  });
}

export function useLinkedinConversations(search?: string) {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.conversations(search),
    queryFn: ({ signal }) => listConversations(search, signal),
    refetchInterval: 20_000,
    retry: false,
  });
}

export function useConversationMessages(conversationId: string | null) {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.messages(conversationId ?? ''),
    queryFn: ({ signal }) => listConversationMessages(conversationId!, signal),
    enabled: Boolean(conversationId),
    refetchInterval: 15_000,
    retry: false,
  });
}

export function useLinkedinCandidates(search?: string) {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.candidates(search),
    queryFn: ({ signal }) => listCandidates(search, signal),
    retry: false,
  });
}

export function useBridgeJobs(status?: string) {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.jobs(status),
    queryFn: ({ signal }) => listBridgeJobs(status, signal),
    refetchInterval: 15_000,
    retry: false,
  });
}

export function useAutopilotCampaigns() {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns(),
    queryFn: ({ signal }) => listAutopilotCampaigns(signal),
    refetchInterval: 20_000,
    retry: false,
  });
}

export function useAutopilotEnrollments(campaignId: string | null) {
  return useQuery({
    queryKey: LINKEDIN_BRIDGE_KEYS.autopilotEnrollments(campaignId ?? ''),
    queryFn: ({ signal }) => listAutopilotEnrollments(campaignId!, signal),
    enabled: Boolean(campaignId),
    refetchInterval: 15_000,
    retry: false,
  });
}

export function usePairBridge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (opts?: { rotate?: boolean }) => pairBridge(opts),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
    },
  });
}

export function useRevokeBridge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (opts?: { token_id?: string }) => revokeBridge(opts),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
    },
  });
}

export function useUpdateBridgePolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<LinkedinBridgePolicy>) => updateBridgePolicy(patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
    },
  });
}

export function useTestBridgeSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => testBridgeSync(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.jobs() });
    },
  });
}

export function useCreateAutopilotCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAutopilotCampaignInput) => createAutopilotCampaign(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns() });
    },
  });
}

export function useUpdateAutopilotCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { campaignId: string; patch: UpdateAutopilotCampaignInput }) =>
      updateAutopilotCampaign(vars.campaignId, vars.patch),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns() });
      void qc.invalidateQueries({
        queryKey: LINKEDIN_BRIDGE_KEYS.autopilotEnrollments(vars.campaignId),
      });
    },
  });
}

export function useDeleteAutopilotCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (campaignId: string) => deleteAutopilotCampaign(campaignId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns() });
    },
  });
}

export function useEnrollAutopilot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { campaignId: string; input: EnrollAutopilotInput }) =>
      enrollAutopilotProspects(vars.campaignId, vars.input),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns() });
      void qc.invalidateQueries({
        queryKey: LINKEDIN_BRIDGE_KEYS.autopilotEnrollments(vars.campaignId),
      });
    },
  });
}

export function useDeleteAutopilotEnrollment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { campaignId: string; enrollmentId: string }) =>
      deleteAutopilotEnrollment(vars.campaignId, vars.enrollmentId),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns() });
      void qc.invalidateQueries({
        queryKey: LINKEDIN_BRIDGE_KEYS.autopilotEnrollments(vars.campaignId),
      });
    },
  });
}

export function useRunAutopilotNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (campaignId: string) => runAutopilotNow(campaignId),
    onSuccess: (_res, campaignId) => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.autopilotCampaigns() });
      void qc.invalidateQueries({
        queryKey: LINKEDIN_BRIDGE_KEYS.autopilotEnrollments(campaignId),
      });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.conversations() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.jobs() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outbox'] });
    },
  });
}

export function useStartConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: startConversation,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.all });
    },
  });
}

export function useSendConversationMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      conversationId: string;
      body_text: string;
      mode?: 'dm' | 'invite' | undefined;
    }) => sendConversationMessage(vars.conversationId, { body_text: vars.body_text, mode: vars.mode }),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.messages(vars.conversationId) });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.conversations() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.jobs() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outbox'] });
    },
  });
}

export function useLookupProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { profile_url: string }) => lookupProfile(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.candidates() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.jobs() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
    },
  });
}

export function usePromoteCandidateToCrm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      candidateId: string;
      stage?: string | undefined;
      industry?: string | undefined;
    }) => promoteCandidateToCrm(vars.candidateId, { stage: vars.stage, industry: vars.industry }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.candidates() });
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.conversations() });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'contacts'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] });
    },
  });
}

export function useRetryBridgeJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => retryBridgeJob(jobId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.all });
    },
  });
}

export function useWithdrawBridgeJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => withdrawBridgeJob(jobId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.all });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outbox'] });
    },
  });
}

// ===========================================================================
// Chrome Extension `window.postMessage` Relay Hook
// ===========================================================================

function postToExtension(message: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  window.postMessage(
    { source: ELEPHANT_LINKEDIN_FROM_PAGE, ...message },
    window.location.origin,
  );
}

function parseExtensionStatus(raw: unknown): ExtensionStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  return {
    version: typeof record.version === 'string' ? record.version : '',
    paired: record.paired === true,
    state: typeof record.state === 'string' ? record.state : 'idle',
    running: record.running === true,
    message: typeof record.message === 'string' ? record.message : '',
    sessionPresent: record.sessionPresent === true,
    accountName: typeof record.accountName === 'string' ? record.accountName : null,
    lastPollAt: typeof record.lastPollAt === 'number' ? record.lastPollAt : null,
  };
}

/**
 * Connects React components to the Elephant LinkedIn Bridge Chrome extension
 * over origin-checked `window.postMessage`.
 */
export function useBridgeExtension(live: boolean): BridgeExtension {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const pendingRef = useRef<{
    resolve: (answer: BridgePairResult) => void;
    timer: number;
  } | null>(null);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.source !== ELEPHANT_LINKEDIN_FROM_EXTENSION) return;
      if (data.type === 'status') {
        const next = parseExtensionStatus(data.status);
        if (next) setStatus(next);
      } else if (data.type === 'paired' && pendingRef.current) {
        const current = pendingRef.current;
        pendingRef.current = null;
        window.clearTimeout(current.timer);
        current.resolve(
          typeof data.error === 'string'
            ? { ok: data.ok === true, error: data.error }
            : { ok: data.ok === true },
        );
      }
    }

    window.addEventListener('message', onMessage);
    postToExtension({ type: 'hello' });
    return () => {
      window.removeEventListener('message', onMessage);
      if (pendingRef.current) {
        window.clearTimeout(pendingRef.current.timer);
        pendingRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!live) return;
    const ping = () => {
      if (document.visibilityState === 'visible') postToExtension({ type: 'live' });
    };
    ping();
    const timer = window.setInterval(ping, LIVE_PING_MS);
    document.addEventListener('visibilitychange', ping);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', ping);
    };
  }, [live]);

  const pair = useCallback(
    (token: string) =>
      new Promise<BridgePairResult>((resolve) => {
        if (pendingRef.current) {
          window.clearTimeout(pendingRef.current.timer);
          pendingRef.current.resolve({ ok: false, error: 'Superseded by a newer pairing request.' });
        }
        const timer = window.setTimeout(() => {
          pendingRef.current = null;
          resolve({ ok: false, error: 'The extension did not answer.' });
        }, PAIR_TIMEOUT_MS);
        pendingRef.current = { resolve, timer };
        postToExtension({ type: 'pair', token });
      }),
    [],
  );

  const nudge = useCallback(() => {
    postToExtension({ type: 'nudge' });
  }, []);

  return { detected: status !== null, status, pair, nudge };
}
