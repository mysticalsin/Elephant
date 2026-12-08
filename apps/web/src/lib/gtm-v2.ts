import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ActivityRecord,
  AddSuppressionInput,
  AgentBriefRequest,
  AgentBriefResponse,
  AgentMemoryEntryRecord,
  AgentProposalRecord,
  AgentRunRecord,
  AgentTraceEventRecord,
  AnalyticsOverviewResponse,
  ApproveOutboxRequest,
  AuditChainVerification,
  AuditLogRecord,
  BookingRecord,
  CachedSkillRecord,
  CampaignRecord,
  CompanyRecord,
  ConnectionView,
  ContactRecord,
  CreateCampaignRequest,
  CreateCompanyInput,
  CreateContactInput,
  CreateDealRequest,
  CreateExperimentInput,
  CreateMcpKeyRequest,
  CreateMemoryCandidateRequest,
  CreateMentionRequest,
  CreateObservationRequest,
  CreatePipelineInput,
  CreatePoolInput,
  CreatePropertyDefinitionInput,
  CreatedMcpApiKey,
  DealRecord,
  DecideProposalRequest,
  DispatchOutboxRequest,
  DispatchOutboxResponse,
  DnsHealthInput,
  DraftOutboxRequest,
  DraftOutboxResponse,
  EnrichmentBudgetRecord,
  EntityMentionsView,
  ErrorEnvelope,
  FindingDispositionRequest,
  GdprErasureResult,
  HandoffBrief,
  InboxMessageRecord,
  InboxThreadRecord,
  IngestInboxRequest,
  IngestInboxResponse,
  LinkedinAccountRecord,
  LinkedinConsentRequest,
  LinkedinQuarantineRequest,
  MailboxHealthCheckResponse,
  MailboxRecord,
  McpApiKeyRecord,
  MemoryCandidateRecord,
  MentionRecord,
  MergeCompaniesPreview,
  MergeCompaniesPreviewRequest,
  MergeCompaniesRequest,
  MergeRecord,
  MoveDealOpsRequest,
  ObservationRecord,
  OutboxMessageRecord,
  PipelineAggregateRecord,
  PipelineRecord,
  PromoteMemoryRequest,
  PromoteMemoryResponse,
  PropertyDefinitionRecord,
  RainRoyaltySummary,
  RecordActivityRequest,
  RejectOutboxRequest,
  ReviewMemoryCandidateRequest,
  RevokedConnectionResponse,
  RoundRobinAssignment,
  RouteSkillsHttpRequest,
  RouteSkillsHttpResponse,
  RunLensesResponse,
  SchedulingPoolRecord,
  ScoreFitRequest,
  ScoreFitResponse,
  SecurityFindingRecord,
  SignalCodeRecord,
  SkillExperimentRecord,
  SkillsCatalogResponse,
  SuppressionRecord,
  SyncRainResponse,
  UpdateCompanyInput,
  UploadSkillRequest,
  UpsertConnectionRequest,
  UpsertLinkedinAccountRequest,
  UpsertMailboxInput,
  UpsertSignalCodeInput,
  WasmEvalRequest,
  WasmEvalResponse,
} from '@vision/gtm-contract';
import {
  ApiError,
  type ApiOptions,
  armRequestDeadline,
  isClientError,
  isTimedOutError,
  messageForUi,
} from './api';

const GTM_V2_BASE = '/api/v2/gtm';
const NETWORK_MESSAGE = 'Could not reach the GTM Core service. Check your connection and try again.';

export const GTM_CORE_UNCONFIGURED_CODE = 'gtm_core_unconfigured';
export const GTM_CORE_UNAVAILABLE_CODE = 'gtm_core_unavailable';

export function isGtmCoreUnconfigured(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === GTM_CORE_UNCONFIGURED_CODE ||
      (error.status === 503 && error.code === 'http_503'))
  );
}

export function isGtmCoreUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === GTM_CORE_UNAVAILABLE_CODE ||
      (error.status === 502 && error.code === 'http_502'))
  );
}

export function isGtmForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}

export function gtmCoreOfflineReason(
  errors: readonly unknown[],
): 'unconfigured' | 'unavailable' | null {
  if (errors.some(isGtmCoreUnconfigured)) return 'unconfigured';
  if (errors.some(isGtmCoreUnavailable)) return 'unavailable';
  return null;
}

function shouldRetryGtmQuery(count: number, error: unknown): boolean {
  if (
    isClientError(error) ||
    isTimedOutError(error) ||
    isGtmCoreUnconfigured(error) ||
    isGtmCoreUnavailable(error)
  ) {
    return false;
  }
  return count < 1;
}

function parseGtmV2Error(status: number, payload: unknown): ApiError {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    // Edge proxy flat error shape: `{ error: "gtm_core_unconfigured" }` or `{ error: "gtm_core_unavailable" }`
    if (typeof record.error === 'string' && typeof record.code !== 'string') {
      if (record.error === GTM_CORE_UNCONFIGURED_CODE) {
        return new ApiError(
          status,
          GTM_CORE_UNCONFIGURED_CODE,
          'GTM Core service is not connected yet.',
        );
      }
      if (record.error === GTM_CORE_UNAVAILABLE_CODE) {
        return new ApiError(status, GTM_CORE_UNAVAILABLE_CODE, 'GTM Core service is unreachable.');
      }
      return new ApiError(status, `http_${status}`, messageForUi(record.error));
    }
    // Rust gtm-http ErrorEnvelope: `{ code, error, request_id? }`
    if (typeof record.code === 'string' && typeof record.error === 'string') {
      const env = payload as ErrorEnvelope;
      return new ApiError(status, env.code, messageForUi(env.error), {
        request_id: env.request_id ?? null,
      });
    }
    // Vision standard nested error shape: `{ error: { code, message, details? } }`
    if (record.error && typeof record.error === 'object') {
      const nested = record.error as Record<string, unknown>;
      return new ApiError(
        status,
        typeof nested.code === 'string' ? nested.code : `http_${status}`,
        messageForUi(nested.message),
        nested.details,
      );
    }
  }
  return new ApiError(status, `http_${status}`, 'Request to GTM Core failed.');
}

function buildQuery(params?: Record<string, string | number | boolean | null | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded.length > 0 ? `?${encoded}` : '';
}

/**
 * Authenticated same-origin fetch wrapper for Vision's Edge-to-Rust `/api/v2/gtm/*` proxy.
 * Always attaches `X-Vision-Request: 1` (required by Vision's CSRF gate) and respects
 * Vision's request deadline.
 */
export async function gtmV2Fetch<T>(subpath: string, options: ApiOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const path = subpath.startsWith(GTM_V2_BASE)
    ? subpath
    : `${GTM_V2_BASE}${subpath.startsWith('/') ? subpath : `/${subpath}`}`;
  const headers: Record<string, string> = {
    'X-Vision-Request': '1',
    Accept: 'application/json',
  };
  const init: RequestInit = {
    method,
    headers,
    credentials: 'same-origin',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const deadline = armRequestDeadline(signal);
  init.signal = deadline.signal;

  try {
    const res = await fetch(path, init);
    const text = await res.text();
    let payload: unknown;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }
    if (!res.ok) throw parseGtmV2Error(res.status, payload);
    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError' && !deadline.expired()) throw err;
    throw new ApiError(
      0,
      'network',
      NETWORK_MESSAGE,
      deadline.expired() ? { timedOut: true } : undefined,
    );
  } finally {
    deadline.clear();
  }
}

export function gtmCrmExportCsvUrl(entity: 'contacts' | 'companies' = 'contacts', limit?: number) {
  return `${GTM_V2_BASE}/crm/export.csv${buildQuery({ entity, limit })}`;
}

export function gtmRunTracesExportUrl(runId: string, format: 'json' | 'jsonl' = 'jsonl') {
  return `${GTM_V2_BASE}/agent/runs/${encodeURIComponent(runId)}/traces${buildQuery({ format })}`;
}

export const gtmV2Keys = {
  companies: (params?: Record<string, unknown>) => ['gtm-v2', 'companies', params ?? {}] as const,
  contacts: (params?: Record<string, unknown>) => ['gtm-v2', 'contacts', params ?? {}] as const,
  pipelines: () => ['gtm-v2', 'pipelines'] as const,
  pipelineBoard: (id: string) => ['gtm-v2', 'pipeline-board', id] as const,
  pipelineAggregates: (id: string) => ['gtm-v2', 'pipeline-aggregates', id] as const,
  mentions: (entityType: string, entityId: string) =>
    ['gtm-v2', 'mentions', entityType, entityId] as const,
  properties: (entityType?: string) => ['gtm-v2', 'properties', entityType ?? 'all'] as const,
  activities: (params?: Record<string, unknown>) => ['gtm-v2', 'activities', params ?? {}] as const,
  domainEmails: (params?: Record<string, unknown>) =>
    ['gtm-v2', 'crm', 'domain-emails', params ?? {}] as const,
  connections: () => ['gtm-v2', 'connections'] as const,
  pools: () => ['gtm-v2', 'scheduling', 'pools'] as const,
  bookings: () => ['gtm-v2', 'scheduling', 'bookings'] as const,
  skills: (params?: Record<string, unknown>) => ['gtm-v2', 'skills', params ?? {}] as const,
  experiments: () => ['gtm-v2', 'skills', 'experiments'] as const,
  royalties: () => ['gtm-v2', 'skills', 'royalties'] as const,
  campaigns: () => ['gtm-v2', 'outreach', 'campaigns'] as const,
  observations: (params?: Record<string, unknown>) =>
    ['gtm-v2', 'prospecting', 'observations', params ?? {}] as const,
  signals: () => ['gtm-v2', 'prospecting', 'signals'] as const,
  suppressions: () => ['gtm-v2', 'prospecting', 'suppressions'] as const,
  budget: () => ['gtm-v2', 'prospecting', 'budget'] as const,
  outbox: (params?: Record<string, unknown>) =>
    ['gtm-v2', 'outreach', 'outbox', params ?? {}] as const,
  mailboxes: () => ['gtm-v2', 'outreach', 'mailboxes'] as const,
  linkedinAccounts: () => ['gtm-v2', 'outreach', 'linkedin-accounts'] as const,
  voiceProfile: () => ['gtm-v2', 'outreach', 'voice-profile'] as const,
  inboxThreads: (params?: Record<string, unknown>) =>
    ['gtm-v2', 'inbox', 'threads', params ?? {}] as const,
  inboxMessages: (threadId: string) => ['gtm-v2', 'inbox', 'messages', threadId] as const,
  agentRuns: () => ['gtm-v2', 'agent', 'runs'] as const,
  agentChat: () => ['gtm-v2', 'agent', 'chat'] as const,
  runLenses: (runId: string) => ['gtm-v2', 'agent', 'lenses', runId] as const,
  runTraces: (runId: string) => ['gtm-v2', 'agent', 'traces', runId] as const,
  runHandoff: (runId: string) => ['gtm-v2', 'agent', 'handoff', runId] as const,
  memoryCandidates: (state?: string) => ['gtm-v2', 'memory', 'candidates', state ?? 'all'] as const,
  approvedMemories: () => ['gtm-v2', 'memory', 'approved'] as const,
  securityFindings: (runId?: string) => ['gtm-v2', 'security', 'findings', runId ?? 'all'] as const,
  proposals: () => ['gtm-v2', 'agent', 'proposals'] as const,
  mcpKeys: () => ['gtm-v2', 'agent', 'mcp-keys'] as const,
  analyticsOverview: () => ['gtm-v2', 'analytics', 'overview'] as const,
  auditLog: () => ['gtm-v2', 'audit', 'log'] as const,
};

// ---------------------------------------------------------------------------
// 1. CRM & Pipeline Hooks
// ---------------------------------------------------------------------------

export function useGtmCompanies(params?: { search?: string; industry?: string; limit?: number }) {
  return useQuery({
    queryKey: gtmV2Keys.companies(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<CompanyRecord[]>(`/crm/companies${buildQuery(params)}`, { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCompanyInput) =>
      gtmV2Fetch<CompanyRecord>('/crm/companies', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] }),
  });
}

export function useUpdateGtmCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCompanyInput }) =>
      gtmV2Fetch<CompanyRecord>(`/crm/companies/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] }),
  });
}

export interface EnrichGtmCompanyResponse {
  company: CompanyRecord;
  observation: ObservationRecord;
  summary: string;
}

export function useEnrichGtmCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      gtmV2Fetch<EnrichGtmCompanyResponse>(`/crm/companies/${encodeURIComponent(id)}/enrich`, {
        method: 'POST',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'prospecting', 'observations'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'activities'] });
    },
  });
}

export interface GtmCrmQueryTotals {
  company_count: number;
  contact_count: number;
  deal_count: number;
  pipeline_value_minor: number;
  currency: string;
}

export interface GtmCrmQueryResponse {
  query: string;
  answer: string;
  companies: CompanyRecord[];
  contacts: ContactRecord[];
  deals: DealRecord[];
  totals: GtmCrmQueryTotals;
}

export function useQueryGtmCrm() {
  return useMutation({
    mutationFn: (input: { query: string }) =>
      gtmV2Fetch<GtmCrmQueryResponse>('/crm/query', { method: 'POST', body: input }),
  });
}

export interface GtmDomainEmailsParams {
  domain?: string | null;
  contact_id?: string | null;
  company_id?: string | null;
}

export interface GtmDomainEmailsResponse {
  domain: string | null;
  contact_id: string | null;
  total_touches: number;
  threads: InboxThreadRecord[];
  outbox_messages: OutboxMessageRecord[];
}

export function useGtmDomainEmails(params?: GtmDomainEmailsParams, enabled = true) {
  const hasFilter = Boolean(params?.domain || params?.contact_id || params?.company_id);
  return useQuery({
    queryKey: gtmV2Keys.domainEmails(
      params
        ? {
            domain: params.domain ?? null,
            contact_id: params.contact_id ?? null,
            company_id: params.company_id ?? null,
          }
        : undefined,
    ),
    queryFn: ({ signal }) =>
      gtmV2Fetch<GtmDomainEmailsResponse>(
        `/crm/domain-emails${buildQuery({
          domain: params?.domain,
          contact_id: params?.contact_id,
          company_id: params?.company_id,
        })}`,
        { signal },
      ),
    enabled: enabled && hasFilter,
    retry: shouldRetryGtmQuery,
  });
}

export function usePreviewMergeCompanies() {
  return useMutation({
    mutationFn: (input: MergeCompaniesPreviewRequest) =>
      gtmV2Fetch<MergeCompaniesPreview>('/crm/companies/merge/preview', {
        method: 'POST',
        body: input,
      }),
  });
}

export function useExecuteMergeCompanies() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: MergeCompaniesRequest) =>
      gtmV2Fetch<MergeRecord>('/crm/companies/merge', { method: 'POST', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'contacts'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'pipeline-board'] });
    },
  });
}

export function useGtmContacts(
  params?: { company_id?: string; stage?: string; search?: string; limit?: number },
  enabled = true,
) {
  return useQuery({
    queryKey: gtmV2Keys.contacts(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<ContactRecord[]>(`/crm/contacts${buildQuery(params)}`, { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateContactInput) =>
      gtmV2Fetch<ContactRecord>('/crm/contacts', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'contacts'] }),
  });
}

export interface UpdateGtmContactInput {
  full_name?: string | null;
  primary_email?: string | null;
  title?: string | null;
  company_id?: string | null;
  linkedin_url?: string | null;
  linkedin_slug?: string | null;
  country_code?: string | null;
  timezone?: string | null;
  stage?: string | null;
  fit_score?: number | null;
  custom_props?: Record<string, unknown>;
}

export function useUpdateGtmContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateGtmContactInput }) =>
      gtmV2Fetch<ContactRecord>(`/crm/contacts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'contacts'] }),
  });
}

export function useGdprEraseContact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      gtmV2Fetch<GdprErasureResult>(`/crm/contacts/${encodeURIComponent(id)}/gdpr-erase`, {
        method: 'POST',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'contacts'] }),
  });
}

export function useGtmPipelines() {
  return useQuery({
    queryKey: gtmV2Keys.pipelines(),
    queryFn: ({ signal }) => gtmV2Fetch<PipelineRecord[]>('/crm/pipelines', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmPipeline() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePipelineInput) =>
      gtmV2Fetch<PipelineRecord>('/crm/pipelines', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.pipelines() }),
  });
}

export function useGtmPipelineBoard(pipelineId: string | null) {
  return useQuery({
    queryKey: gtmV2Keys.pipelineBoard(pipelineId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<DealRecord[]>(`/crm/pipelines/${encodeURIComponent(pipelineId ?? '')}/board`, {
        signal,
      }),
    enabled: Boolean(pipelineId),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmPipelineAggregates(pipelineId: string | null) {
  return useQuery({
    queryKey: gtmV2Keys.pipelineAggregates(pipelineId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<PipelineAggregateRecord[]>(
        `/crm/pipelines/${encodeURIComponent(pipelineId ?? '')}/aggregates`,
        { signal },
      ),
    enabled: Boolean(pipelineId),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmDeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateDealRequest) =>
      gtmV2Fetch<DealRecord>('/crm/deals', { method: 'POST', body: input }),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: gtmV2Keys.pipelineBoard(vars.pipeline_id) });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.pipelineAggregates(vars.pipeline_id) });
    },
  });
}

export function useMoveGtmDeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; pipelineId: string; input: MoveDealOpsRequest }) =>
      gtmV2Fetch<DealRecord>(`/crm/deals/${encodeURIComponent(id)}/ops`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: gtmV2Keys.pipelineBoard(vars.pipelineId) });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.pipelineAggregates(vars.pipelineId) });
    },
  });
}

export function useGtmMentions(entityType: string | null, entityId: string | null) {
  return useQuery({
    queryKey: gtmV2Keys.mentions(entityType ?? '', entityId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<EntityMentionsView>(
        `/crm/mentions${buildQuery({ entity_type: entityType, entity_id: entityId })}`,
        { signal },
      ),
    enabled: Boolean(entityType && entityId),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmMention() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMentionRequest) =>
      gtmV2Fetch<MentionRecord>('/crm/mentions', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'mentions'] }),
  });
}

export function useGtmProperties(entityType?: string) {
  return useQuery({
    queryKey: gtmV2Keys.properties(entityType),
    queryFn: ({ signal }) =>
      gtmV2Fetch<PropertyDefinitionRecord[]>(
        `/crm/properties${buildQuery({ entity_type: entityType })}`,
        { signal },
      ),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmProperty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePropertyDefinitionInput) =>
      gtmV2Fetch<PropertyDefinitionRecord>('/crm/properties', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'properties'] }),
  });
}

export function useGtmActivities(
  params?: {
    company_id?: string;
    contact_id?: string;
    deal_id?: string;
    limit?: number;
  },
  enabled = true,
) {
  return useQuery({
    queryKey: gtmV2Keys.activities(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<ActivityRecord[]>(`/crm/activities${buildQuery(params)}`, { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmActivity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RecordActivityRequest) =>
      gtmV2Fetch<ActivityRecord>('/crm/activities', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'activities'] }),
  });
}

// ---------------------------------------------------------------------------
// 2. Connections & Cal.diy Scheduling Hooks
// ---------------------------------------------------------------------------

export function useGtmConnections() {
  return useQuery({
    queryKey: gtmV2Keys.connections(),
    queryFn: ({ signal }) => gtmV2Fetch<ConnectionView[]>('/connections', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useUpsertGtmConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpsertConnectionRequest) =>
      gtmV2Fetch<ConnectionView>('/connections', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.connections() }),
  });
}

export function useRevokeGtmConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      gtmV2Fetch<RevokedConnectionResponse>(`/connections/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.connections() }),
  });
}

export function useGtmSchedulingPools(enabled = true) {
  return useQuery({
    queryKey: gtmV2Keys.pools(),
    queryFn: ({ signal }) => gtmV2Fetch<SchedulingPoolRecord[]>('/scheduling/pools', { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmSchedulingPool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePoolInput) =>
      gtmV2Fetch<SchedulingPoolRecord>('/scheduling/pools', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.pools() }),
  });
}

export function useClaimNextPoolHost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (poolId: string) =>
      gtmV2Fetch<RoundRobinAssignment>(`/scheduling/pools/${encodeURIComponent(poolId)}/next-host`, {
        method: 'POST',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.pools() }),
  });
}

export function useGtmBookings() {
  return useQuery({
    queryKey: gtmV2Keys.bookings(),
    queryFn: ({ signal }) => gtmV2Fetch<BookingRecord[]>('/scheduling/bookings', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export interface CreateGtmBookingRequest {
  pool_id?: string | null;
  contact_id?: string | null;
  company_id?: string | null;
  deal_id?: string | null;
  host_user_id?: string;
  attendee_email: string;
  attendee_name?: string;
  title?: string;
  start_at: string;
  end_at: string;
  video_provider?: string;
  meeting_url?: string;
}

export function useCreateGtmBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateGtmBookingRequest) =>
      gtmV2Fetch<BookingRecord>('/scheduling/bookings', {
        method: 'POST',
        body: {
          ...input,
          start_time: input.start_at,
          end_time: input.end_at,
          ...(input.meeting_url ? { video_url: input.meeting_url } : {}),
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: gtmV2Keys.bookings() });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.pools() });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'activities'] });
    },
  });
}

// ---------------------------------------------------------------------------
// 3. Skills & Rain Marketplace Hooks
// ---------------------------------------------------------------------------

export function useGtmSkillsCatalog(
  params?: { category?: string; include_revoked?: boolean },
  enabled = true,
) {
  return useQuery({
    queryKey: gtmV2Keys.skills(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<SkillsCatalogResponse>(`/skills${buildQuery(params)}`, { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useSyncRainSkills() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => gtmV2Fetch<SyncRainResponse>('/skills/sync-rain', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'skills'] }),
  });
}

export function useUploadGtmSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UploadSkillRequest) =>
      gtmV2Fetch<CachedSkillRecord>('/skills/upload', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'skills'] }),
  });
}

export function useWasmEvalSkill() {
  return useMutation({
    mutationFn: (input: WasmEvalRequest) =>
      gtmV2Fetch<WasmEvalResponse>('/skills/wasm-eval', { method: 'POST', body: input }),
  });
}

export function useRouteGtmSkills() {
  return useMutation({
    mutationFn: (input: RouteSkillsHttpRequest) =>
      gtmV2Fetch<RouteSkillsHttpResponse>('/skills/route', { method: 'POST', body: input }),
  });
}

export function useGtmSkillExperiments() {
  return useQuery({
    queryKey: gtmV2Keys.experiments(),
    queryFn: ({ signal }) => gtmV2Fetch<SkillExperimentRecord[]>('/skills/experiments', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmSkillExperiment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateExperimentInput) =>
      gtmV2Fetch<SkillExperimentRecord>('/skills/experiments', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.experiments() }),
  });
}

export function useGtmRainRoyalties() {
  return useQuery({
    queryKey: gtmV2Keys.royalties(),
    queryFn: ({ signal }) => gtmV2Fetch<RainRoyaltySummary[]>('/skills/royalties', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

// ---------------------------------------------------------------------------
// 4. Outbound, Prospecting & Approvals Hooks
// ---------------------------------------------------------------------------

export function useGtmV2Campaigns() {
  return useQuery({
    queryKey: gtmV2Keys.campaigns(),
    queryFn: ({ signal }) => gtmV2Fetch<CampaignRecord[]>('/outreach/campaigns', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmV2Campaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCampaignRequest) =>
      gtmV2Fetch<CampaignRecord>('/outreach/campaigns', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.campaigns() }),
  });
}

export function useGtmObservations(
  params?: { company_id?: string; contact_id?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: gtmV2Keys.observations(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<ObservationRecord[]>(`/prospecting/observations${buildQuery(params)}`, { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmObservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateObservationRequest) =>
      gtmV2Fetch<ObservationRecord>('/prospecting/observations', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'prospecting', 'observations'] }),
  });
}

export function useGtmSignals() {
  return useQuery({
    queryKey: gtmV2Keys.signals(),
    queryFn: ({ signal }) => gtmV2Fetch<SignalCodeRecord[]>('/prospecting/signals', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useUpsertGtmSignal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpsertSignalCodeInput) =>
      gtmV2Fetch<SignalCodeRecord>('/prospecting/signals', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.signals() }),
  });
}

export function useScoreGtmFit() {
  return useMutation({
    mutationFn: (input: ScoreFitRequest) =>
      gtmV2Fetch<ScoreFitResponse>('/prospecting/score', { method: 'POST', body: input }),
  });
}

export function useGtmSuppressions() {
  return useQuery({
    queryKey: gtmV2Keys.suppressions(),
    queryFn: ({ signal }) =>
      gtmV2Fetch<SuppressionRecord[]>('/prospecting/suppressions', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useAddGtmSuppression() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AddSuppressionInput) =>
      gtmV2Fetch<SuppressionRecord>('/prospecting/suppressions', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.suppressions() }),
  });
}

export function useGtmEnrichmentBudget() {
  return useQuery({
    queryKey: gtmV2Keys.budget(),
    queryFn: ({ signal }) => gtmV2Fetch<EnrichmentBudgetRecord>('/prospecting/budget', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmOutbox(params?: {
  campaign_id?: string;
  contact_id?: string;
  status?: string;
  channel?: string;
}) {
  return useQuery({
    queryKey: gtmV2Keys.outbox(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<OutboxMessageRecord[]>(`/outreach/outbox${buildQuery(params)}`, { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export type DraftGtmOutboxInput = Omit<DraftOutboxRequest, 'body_text'> & {
  body_text?: string;
  language?: 'en' | 'fr' | 'es' | 'pt';
  generate_with_ai?: boolean;
};

export function useDraftGtmOutbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DraftGtmOutboxInput) =>
      gtmV2Fetch<DraftOutboxResponse>('/outreach/outbox/draft', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] }),
  });
}

export interface UpdateGtmOutboxDraftRequest {
  subject?: string | null;
  body_text?: string;
  booking_url?: string | null;
}

export function useUpdateGtmOutboxDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: UpdateGtmOutboxDraftRequest }) => {
      const res = await gtmV2Fetch<OutboxMessageRecord | DraftOutboxResponse>(
        `/outreach/outbox/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: input,
        },
      );
      return 'message' in res && res.message ? res.message : (res as OutboxMessageRecord);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] }),
  });
}

export function useApproveGtmOutbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ApproveOutboxRequest }) =>
      gtmV2Fetch<OutboxMessageRecord>(`/outreach/outbox/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] }),
  });
}

export function useRejectGtmOutbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RejectOutboxRequest }) =>
      gtmV2Fetch<OutboxMessageRecord>(`/outreach/outbox/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] }),
  });
}

export function useDispatchGtmOutbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input?: DispatchOutboxRequest }) =>
      gtmV2Fetch<DispatchOutboxResponse>(`/outreach/outbox/${encodeURIComponent(id)}/dispatch`, {
        method: 'POST',
        body: input ?? { tenant_live_enabled: false },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.mailboxes() });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.linkedinAccounts() });
    },
  });
}

export function useGtmMailboxes() {
  return useQuery({
    queryKey: gtmV2Keys.mailboxes(),
    queryFn: ({ signal }) => gtmV2Fetch<MailboxRecord[]>('/outreach/mailboxes', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useUpsertGtmMailbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpsertMailboxInput) =>
      gtmV2Fetch<MailboxRecord>('/outreach/mailboxes', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.mailboxes() }),
  });
}

export function useCheckMailboxHealth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: DnsHealthInput }) =>
      gtmV2Fetch<MailboxHealthCheckResponse>(
        `/outreach/mailboxes/${encodeURIComponent(id)}/health-check`,
        { method: 'POST', body: input },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.mailboxes() }),
  });
}

export function useGtmLinkedinAccounts() {
  return useQuery({
    queryKey: gtmV2Keys.linkedinAccounts(),
    queryFn: ({ signal }) =>
      gtmV2Fetch<LinkedinAccountRecord[]>('/outreach/linkedin-accounts', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useUpsertGtmLinkedinAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpsertLinkedinAccountRequest) =>
      gtmV2Fetch<LinkedinAccountRecord>('/outreach/linkedin-accounts', {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.linkedinAccounts() }),
  });
}

export function useSignLinkedinConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: LinkedinConsentRequest }) =>
      gtmV2Fetch<LinkedinAccountRecord>(
        `/outreach/linkedin-accounts/${encodeURIComponent(id)}/consent`,
        { method: 'POST', body: input },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.linkedinAccounts() }),
  });
}

export function useQuarantineLinkedinAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: LinkedinQuarantineRequest }) =>
      gtmV2Fetch<LinkedinAccountRecord>(
        `/outreach/linkedin-accounts/${encodeURIComponent(id)}/quarantine`,
        { method: 'POST', body: input },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.linkedinAccounts() }),
  });
}

export interface GtmSendWindow {
  start_hour: number;
  end_hour: number;
  respect_prospect_timezone: boolean;
  min_jitter_minutes: number;
  max_jitter_minutes: number;
  skip_weekends: boolean;
}

export interface GtmVoiceProfile {
  id: string;
  sender_name: string;
  tone_summary: string;
  avg_sentence_words: number;
  greeting_style: string;
  signoff_style: string;
  banned_phrases: string[];
  style_rules: string[];
  sample_emails: string[];
  send_window: GtmSendWindow;
  updated_at: string;
}

export interface SaveGtmVoiceProfileInput {
  sender_name?: string;
  sample_emails?: string[];
  tone_summary?: string;
  greeting_style?: string;
  signoff_style?: string;
  banned_phrases?: string[];
  style_rules?: string[];
  send_window?: Partial<GtmSendWindow>;
}

export function useGtmVoiceProfile(enabled = true) {
  return useQuery({
    queryKey: gtmV2Keys.voiceProfile(),
    queryFn: ({ signal }) => gtmV2Fetch<GtmVoiceProfile>('/outreach/voice-profile', { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useSaveGtmVoiceProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveGtmVoiceProfileInput) =>
      gtmV2Fetch<GtmVoiceProfile>('/outreach/voice-profile', { method: 'POST', body: input }),
    onSuccess: (profile) => {
      qc.setQueryData(gtmV2Keys.voiceProfile(), profile);
      void qc.invalidateQueries({ queryKey: gtmV2Keys.voiceProfile() });
    },
  });
}

// ---------------------------------------------------------------------------
// 5. Unified Inbox Hooks
// ---------------------------------------------------------------------------

export function useGtmInboxThreads(params?: { status?: string; intent?: string; limit?: number }) {
  return useQuery({
    queryKey: gtmV2Keys.inboxThreads(params),
    queryFn: ({ signal }) =>
      gtmV2Fetch<InboxThreadRecord[]>(`/inbox/threads${buildQuery(params)}`, { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmInboxMessages(threadId: string | null) {
  return useQuery({
    queryKey: gtmV2Keys.inboxMessages(threadId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<InboxMessageRecord[]>(
        `/inbox/threads/${encodeURIComponent(threadId ?? '')}/messages`,
        { signal },
      ),
    enabled: Boolean(threadId),
    retry: shouldRetryGtmQuery,
  });
}

export function useHandleGtmInboxThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (threadId: string) =>
      gtmV2Fetch<InboxThreadRecord>(`/inbox/threads/${encodeURIComponent(threadId)}/handle`, {
        method: 'POST',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'inbox', 'threads'] }),
  });
}

export function useIngestGtmInboxReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: IngestInboxRequest) =>
      gtmV2Fetch<IngestInboxResponse>('/inbox/ingest', { method: 'POST', body: input }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'inbox', 'threads'] });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.inboxMessages(res.ingest.thread.id) });
    },
  });
}

export interface ReplyGtmInboxThreadRequest {
  body_text: string;
  booking_url?: string | null;
}

export interface ReplyGtmInboxThreadResponse {
  thread: InboxThreadRecord;
  message: InboxMessageRecord;
}

export function useReplyGtmInboxThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ReplyGtmInboxThreadRequest }) =>
      gtmV2Fetch<ReplyGtmInboxThreadResponse>(`/inbox/threads/${encodeURIComponent(id)}/reply`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: (res, vars) => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'inbox', 'threads'] });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.inboxMessages(res.thread.id || vars.id) });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'activities'] });
    },
  });
}

// ---------------------------------------------------------------------------
// 6. GTM Agent, Lenses, Memory, Security, Analytics & Audit Hooks
// ---------------------------------------------------------------------------

export interface GtmAgentChatLink {
  label: string;
  to: string;
}

export interface GtmAgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  actions_taken?: string[];
  links?: GtmAgentChatLink[];
}

export interface GtmAgentChatResponse {
  messages: GtmAgentChatMessage[];
}

export interface SendGtmAgentChatInput {
  message: string;
  language?: string;
}

export interface SendGtmAgentChatResponse {
  user_message: GtmAgentChatMessage;
  assistant_message: GtmAgentChatMessage;
  messages: GtmAgentChatMessage[];
}

export function useGtmAgentChat(enabled = true) {
  return useQuery({
    queryKey: gtmV2Keys.agentChat(),
    queryFn: ({ signal }) => gtmV2Fetch<GtmAgentChatResponse>('/agent/chat', { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useSendGtmAgentChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendGtmAgentChatInput) =>
      gtmV2Fetch<SendGtmAgentChatResponse>('/agent/chat', { method: 'POST', body: input }),
    onSuccess: (res) => {
      qc.setQueryData<GtmAgentChatResponse>(gtmV2Keys.agentChat(), {
        messages: res.messages,
      });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'contacts'] });
    },
  });
}

export function useRunGtmAgentBrief() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AgentBriefRequest) =>
      gtmV2Fetch<AgentBriefResponse>('/agent/brief', { method: 'POST', body: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: gtmV2Keys.agentRuns() });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outreach', 'outbox'] });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.campaigns() });
    },
  });
}

export function useGtmAgentRuns() {
  return useQuery({
    queryKey: gtmV2Keys.agentRuns(),
    queryFn: ({ signal }) => gtmV2Fetch<AgentRunRecord[]>('/agent/runs', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmRunLenses(runId: string | null) {
  return useQuery({
    queryKey: gtmV2Keys.runLenses(runId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<RunLensesResponse>(`/agent/runs/${encodeURIComponent(runId ?? '')}/lenses`, {
        signal,
      }),
    enabled: Boolean(runId),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmRunTraces(runId: string | null) {
  return useQuery({
    queryKey: gtmV2Keys.runTraces(runId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<AgentTraceEventRecord[]>(
        `/agent/runs/${encodeURIComponent(runId ?? '')}/traces`,
        { signal },
      ),
    enabled: Boolean(runId),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmRunHandoff(runId: string | null, enabled = false) {
  return useQuery({
    queryKey: gtmV2Keys.runHandoff(runId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<HandoffBrief>(`/agent/runs/${encodeURIComponent(runId ?? '')}/handoff`, {
        signal,
      }),
    enabled: Boolean(runId && enabled),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmMemoryCandidates(state?: string) {
  return useQuery({
    queryKey: gtmV2Keys.memoryCandidates(state),
    queryFn: ({ signal }) =>
      gtmV2Fetch<MemoryCandidateRecord[]>(`/memory/candidates${buildQuery({ state })}`, { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmMemoryCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMemoryCandidateRequest) =>
      gtmV2Fetch<MemoryCandidateRecord>('/memory/candidates', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2', 'memory', 'candidates'] }),
  });
}

export function useReviewGtmMemoryCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ReviewMemoryCandidateRequest }) =>
      gtmV2Fetch<MemoryCandidateRecord>(`/memory/candidates/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'memory', 'candidates'] });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.approvedMemories() });
    },
  });
}

export function usePromoteGtmMemoryCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: PromoteMemoryRequest }) =>
      gtmV2Fetch<PromoteMemoryResponse>(`/memory/candidates/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'memory', 'candidates'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'skills'] });
    },
  });
}

export function useGtmApprovedMemories() {
  return useQuery({
    queryKey: gtmV2Keys.approvedMemories(),
    queryFn: ({ signal }) => gtmV2Fetch<AgentMemoryEntryRecord[]>('/memory/approved', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmSecurityFindings(runId?: string) {
  return useQuery({
    queryKey: gtmV2Keys.securityFindings(runId),
    queryFn: ({ signal }) =>
      gtmV2Fetch<SecurityFindingRecord[]>(`/security/findings${buildQuery({ run_id: runId })}`, {
        signal,
      }),
    retry: shouldRetryGtmQuery,
  });
}

export function useUpdateGtmFindingDisposition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: FindingDispositionRequest }) =>
      gtmV2Fetch<SecurityFindingRecord>(
        `/security/findings/${encodeURIComponent(id)}/disposition`,
        { method: 'POST', body: input },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'security', 'findings'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'agent', 'lenses'] });
    },
  });
}

export function useGtmProposals() {
  return useQuery({
    queryKey: gtmV2Keys.proposals(),
    queryFn: ({ signal }) => gtmV2Fetch<AgentProposalRecord[]>('/agent/proposals', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useDecideGtmProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: DecideProposalRequest }) =>
      gtmV2Fetch<AgentProposalRecord>(`/agent/proposals/${encodeURIComponent(id)}/decide`, {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.proposals() }),
  });
}

export function useGtmMcpKeys() {
  return useQuery({
    queryKey: gtmV2Keys.mcpKeys(),
    queryFn: ({ signal }) => gtmV2Fetch<McpApiKeyRecord[]>('/agent/mcp-keys', { signal }),
    retry: shouldRetryGtmQuery,
  });
}

export function useCreateGtmMcpKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMcpKeyRequest) =>
      gtmV2Fetch<CreatedMcpApiKey>('/agent/mcp-keys', { method: 'POST', body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.mcpKeys() }),
  });
}

export function useRevokeGtmMcpKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      gtmV2Fetch<McpApiKeyRecord>(`/agent/mcp-keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: gtmV2Keys.mcpKeys() }),
  });
}

export function useGtmAnalyticsOverview(enabled = true) {
  return useQuery({
    queryKey: gtmV2Keys.analyticsOverview(),
    queryFn: ({ signal }) =>
      gtmV2Fetch<AnalyticsOverviewResponse>('/analytics/overview', { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useGtmAuditLog(enabled = true) {
  return useQuery({
    queryKey: gtmV2Keys.auditLog(),
    queryFn: ({ signal }) => gtmV2Fetch<AuditLogRecord[]>('/audit', { signal }),
    enabled,
    retry: shouldRetryGtmQuery,
  });
}

export function useVerifyGtmAuditChain() {
  return useMutation({
    mutationFn: () => gtmV2Fetch<AuditChainVerification>('/audit/verify'),
  });
}

// ---------------------------------------------------------------------------
// 7. Workspace Lifecycle Hooks
// ---------------------------------------------------------------------------

export interface WorkspaceResetResponse {
  ok: true;
  seeded: boolean;
}

export function useResetGtmWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => gtmV2Fetch<WorkspaceResetResponse>('/workspace/reset', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2'] }),
  });
}

export interface WorkspaceClearSampleResponse {
  ok: true;
  cleared: number;
}

export function useClearSampleGtmWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      gtmV2Fetch<WorkspaceClearSampleResponse>('/workspace/clear-sample', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gtm-v2'] }),
  });
}
