import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isClientError, isTimedOutError } from './api';
import {
  gtmV2Fetch,
  gtmV2Keys,
  isGtmCoreUnavailable,
  isGtmCoreUnconfigured,
} from './gtm-v2';

// ---------------------------------------------------------------------------
// 1. Live Web Intelligence Types (Monid Free Tier, Server-Side)
// ---------------------------------------------------------------------------

export interface WebIntelFreeEndpoint {
  provider: string;
  endpoint: string;
  price: string;
  limits: string;
}

export interface WebIntelMoneyAmount {
  value: number;
  currency: string;
}

export interface WebIntelStatusResponse {
  configured: boolean;
  enabled?: boolean;
  feature_enabled?: boolean;
  mode?: string;
  provider: string;
  free_tier_endpoints?: WebIntelFreeEndpoint[];
  free_tools?: string[];
  balance?: WebIntelMoneyAmount | null;
  held?: WebIntelMoneyAmount | null;
  wallet?: {
    balance_usd?: number;
    held_usd?: number;
    currency?: string;
    reachable?: boolean;
  } | null;
  circuit_state: 'closed' | 'open' | 'half_open';
  circuit_retry_after_seconds?: number;
  cache_entries: number;
  live_calls_today?: number;
  checked_at: string;
}

export interface WebIntelSearchRequest {
  query: string;
  queries?: string[] | undefined;
  phrasings?: string[] | undefined;
  domain_type?: 'all' | 'web' | 'news' | 'blogs' | 'social' | undefined;
  fetch_top_urls?: number | undefined;
  bypass_cache?: boolean | undefined;
}

export interface WebIntelSearchResultItem {
  position?: number;
  url: string;
  canonical_url?: string;
  title: string;
  snippet: string;
  site_name: string;
  date: string | null;
  matched_queries: string[];
  markdown_excerpt?: string | null;
}

export interface WebIntelFetchedPage {
  url: string;
  final_url?: string;
  title?: string;
  description?: string;
  text?: string;
  author?: string | null;
  published_date?: string | null;
  cached?: boolean;
}

export interface WebIntelSearchResponse {
  query?: string;
  queries_executed: string[];
  mode: string;
  cost_usd: number;
  cached_hits: number;
  results: WebIntelSearchResultItem[];
  fetched_pages?: WebIntelFetchedPage[];
  errors: string[];
  duration_ms: number;
}

export interface WebIntelDiscoverToolsRequest {
  query: string;
  free_only?: boolean | undefined;
  limit?: number | undefined;
  bypass_cache?: boolean | undefined;
}

export interface WebIntelDiscoveredTool {
  provider: string;
  provider_name?: string;
  name?: string;
  endpoint: string;
  description: string;
  price_usd: number | null;
  price_type?: string;
  tags: string[];
  limits?: string | null;
  status?: string;
}

export interface WebIntelDiscoverToolsResponse {
  query: string;
  mode: string;
  tools: WebIntelDiscoveredTool[];
  cached_hits?: number;
  errors?: string[];
  duration_ms?: number;
}

// ---------------------------------------------------------------------------
// 2. Event Planning Types (Aligned with apps/api/src/gtm-embedded/event-planning.ts)
// ---------------------------------------------------------------------------

export type EventDiscoveryChannel =
  | 'speakers'
  | 'sponsors'
  | 'social'
  | 'side_events'
  | 'alumni'
  | 'crm_overlap';

export type EventSignalTier =
  | 'confirmed_speaker'
  | 'sponsor_exhibitor'
  | 'publicly_attending'
  | 'side_event_host'
  | 'prior_alumni'
  | 'crm_target_overlap';

export type EventProspectStatus =
  | 'discovered'
  | 'shortlisted'
  | 'outreach_queued'
  | 'meeting_booked'
  | 'met_onsite'
  | 'pilot_sent'
  | 'won'
  | 'archived';

export type EventOutreachPhase = 'pre_event' | 'onsite' | 'post_event';

export type EventProofRoomTheme =
  | 'averse_noir'
  | 'bruine_editorial'
  | 'pousse_daylight'
  | 'ardoise_minimal';

export interface SideEventHit {
  title: string;
  url: string;
  host: string;
  snippet: string;
  date?: string | null;
}

export interface EventRecordCounts {
  prospects: number;
  meetings_booked: number;
  sessions: number;
  dinners: number;
}

export interface EventRecord {
  id: string;
  name: string;
  slug?: string;
  city: string;
  country?: string | null;
  venue?: string | null;
  start_date: string;
  end_date: string;
  status?: string;
  website_url?: string | null;
  luma_url?: string | null;
  target_personas?: string[];
  target_industries?: string[];
  budget_minor?: number;
  currency?: string;
  meetings_target?: number;
  meetings_booked?: number;
  prospects_count?: number;
  pipeline_minor?: number;
  booth_number?: string | null;
  owners?: string[];
  notes?: string | null;
  proof_room_id?: string | null;
  proof_room_slug?: string | null;
  proof_room_url?: string | null;
  last_reverse_engineered_at?: string | null;
  last_discovery_at?: string | null;
  last_discovery_mode?: string | null;
  side_events?: SideEventHit[];
  counts?: EventRecordCounts;
  roi_summary?: EventRoiSummary;
  created_at?: string;
  updated_at?: string;
}

export interface EventPortfolioSummary {
  total_events: number;
  total_prospects: number;
  total_meetings_target: number;
  total_meetings_booked: number;
  total_pipeline_minor: number;
  total_budget_minor: number;
  blended_roi_multiple: number;
}

export interface EventsListResponse {
  items: EventRecord[];
  summary: EventPortfolioSummary;
}

export interface CreateEventInput {
  name: string;
  city: string;
  country?: string | undefined;
  venue?: string | undefined;
  start_date: string;
  end_date: string;
  website_url?: string | undefined;
  luma_url?: string | undefined;
  target_personas?: string[] | undefined;
  target_industries?: string[] | undefined;
  budget_minor?: number | undefined;
  meetings_target?: number | undefined;
  booth_number?: string | undefined;
  owners?: string[] | undefined;
  notes?: string | undefined;
}

export type UpdateEventInput = Partial<CreateEventInput> & {
  status?: string | undefined;
};

export interface EventProspectRecord {
  id: string;
  event_id: string;
  full_name: string;
  title?: string | null;
  company?: string | null;
  company_name?: string | null;
  company_domain?: string | null;
  email?: string | null;
  linkedin_url?: string | null;
  buying_role?: string | null;
  seniority?: string | null;
  department?: string | null;
  icp_fit_score?: number;
  fit_score?: number;
  signal_tier: EventSignalTier | string;
  signal_channel?: string;
  confidence?: number;
  evidence_quote?: string | null;
  evidence_snippet?: string | null;
  evidence_url?: string | null;
  source_url?: string | null;
  source_title?: string | null;
  talk_or_booth?: string | null;
  coffee_slot?: string | null;
  source_mode?: string | null;
  status: EventProspectStatus | string;
  assigned_owner?: string | null;
  assigned_founder?: string | null;
  owner?: string | null;
  crm_company_id?: string | null;
  crm_contact_id?: string | null;
  crm_deal_id?: string | null;
  crm_observation_id?: string | null;
  deal_value_minor?: number;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CreateEventProspectInput {
  full_name: string;
  company: string;
  title?: string | undefined;
  company_domain?: string | undefined;
  email?: string | undefined;
  linkedin_url?: string | undefined;
  signal_tier?: EventSignalTier | string | undefined;
  signal_channel?: string | undefined;
  evidence_quote?: string | undefined;
  evidence_url?: string | undefined;
  talk_or_booth?: string | undefined;
  icp_fit_score?: number | undefined;
  status?: EventProspectStatus | undefined;
  assigned_owner?: string | undefined;
  coffee_slot?: string | undefined;
  notes?: string | undefined;
}

export type UpdateEventProspectInput = Partial<CreateEventProspectInput>;

export interface PromoteProspectToCrmResponse {
  prospect: EventProspectRecord;
  company_id: string;
  contact_id: string;
  observation_id: string;
  deal_id: string | null;
  created_company: boolean;
  created_contact: boolean;
}

export interface DiscoveryTraceStep {
  channel: string;
  label?: string;
  status: string;
  query?: string;
  queries?: string[];
  results_count?: number;
  results_found?: number;
  prospects_extracted?: number;
  people_extracted?: number;
  duration_ms?: number;
  cost_usd?: number;
  adaptation_note?: string | null;
  note?: string | null;
  error?: string | null;
}

export interface ReverseEngineerRequest {
  channels?: EventDiscoveryChannel[] | undefined;
  custom_query?: string | undefined;
  target_roles?: string[] | undefined;
  fetch_pages?: boolean | undefined;
  bypass_cache?: boolean | undefined;
}

export interface ReverseEngineerResponse {
  event: EventRecord;
  mode: string;
  added_count: number;
  updated_count: number;
  total_prospects: number;
  cost_usd: number;
  duration_ms: number;
  cached_hits?: number;
  fetched_pages_count?: number;
  trace: DiscoveryTraceStep[];
  prospects: EventProspectRecord[];
  side_events_found: SideEventHit[];
}

export interface EventSessionRecord {
  id: string;
  event_id: string;
  title: string;
  stage?: string | null;
  room?: string | null;
  day_date?: string | null;
  day?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  speaker_names?: string[];
  speakers?: string[];
  target_companies?: string[];
  priority?: 'must_attend' | 'high' | 'optional' | string;
  assigned_owner?: string | null;
  assigned_founder?: string | null;
  status?: 'planned' | 'covered' | 'skipped' | string;
  booking_url?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CreateEventSessionInput {
  title: string;
  stage?: string | undefined;
  day_date?: string | undefined;
  start_time?: string | undefined;
  end_time?: string | undefined;
  speaker_names?: string[] | undefined;
  target_companies?: string[] | undefined;
  priority?: 'must_attend' | 'high' | 'optional' | undefined;
  assigned_owner?: string | undefined;
  status?: 'planned' | 'covered' | 'skipped' | undefined;
  notes?: string | undefined;
}

export type UpdateEventSessionInput = Partial<CreateEventSessionInput>;

export interface EventDinnerGuest {
  id?: string | undefined;
  name: string;
  company?: string | undefined;
  title?: string | undefined;
  status: 'confirmed' | 'invited' | 'waitlist' | 'declined' | string;
  rsvp_status?: 'confirmed' | 'invited' | 'waitlist' | 'declined' | string | undefined;
  dietary?: string | undefined;
}

export interface EventDinnerRecord {
  id: string;
  event_id: string;
  title?: string;
  name?: string;
  venue: string;
  address?: string | null;
  date_time?: string | null;
  host_owner?: string | null;
  host_founder?: string | null;
  max_seats?: number;
  capacity?: number;
  luma_url?: string | null;
  status?: 'planning' | 'confirmed' | 'completed' | string;
  budget_minor?: number;
  guests: EventDinnerGuest[];
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CreateEventDinnerInput {
  title: string;
  venue: string;
  address?: string | undefined;
  date_time?: string | undefined;
  host_owner?: string | undefined;
  max_seats?: number | undefined;
  luma_url?: string | undefined;
  status?: 'planning' | 'confirmed' | 'completed' | undefined;
  guests?: EventDinnerGuest[] | undefined;
  notes?: string | undefined;
}

export type UpdateEventDinnerInput = Partial<CreateEventDinnerInput>;

export interface EventOutreachDraft {
  id?: string;
  prospect_id: string;
  full_name?: string;
  prospect_name?: string;
  company?: string | null;
  company_name?: string | null;
  title?: string | null;
  phase: EventOutreachPhase | string;
  channel: 'email' | 'linkedin' | string;
  subject?: string | null;
  body?: string;
  body_text?: string;
  booking_url?: string | null;
  proof_room_url?: string | null;
  firewall_score?: number;
  firewall_verdict?: string;
  firewall_passed?: boolean;
  firewall_violations?: string[];
  firewall?: {
    ok?: boolean;
    verdict?: string;
    score?: number;
    severe_count?: number;
    mild_count?: number;
  };
  outbox_id?: string | null;
}

export interface GenerateEventOutreachRequest {
  prospect_ids?: string[] | undefined;
  phase: EventOutreachPhase;
  channel: 'email' | 'linkedin';
  push_to_outbox?: boolean | undefined;
  language?: string | undefined;
}

export interface GenerateEventOutreachResponse {
  phase: string;
  channel: string;
  booking_url?: string;
  pushed_to_outbox?: boolean;
  drafts: EventOutreachDraft[];
  outbox_created_ids: string[];
}

export interface EventProofRoomSummary {
  id: string;
  slug: string;
  url: string;
  title?: string;
  status?: string;
  views_count: number;
  leads_count: number;
}

export interface GenerateProofRoomRequest {
  theme?: EventProofRoomTheme | undefined;
  headline?: string | undefined;
  video_id?: string | null | undefined;
  booking_slug?: string | null | undefined;
}

export interface GenerateProofRoomResponse {
  event: EventRecord;
  landing: {
    id: string;
    slug: string;
    title: string;
    url: string;
    status: string;
  };
  public_path?: string;
  public_url?: string;
}

export interface EventRoiChannelStat {
  channel: string;
  label?: string;
  prospects: number;
  meetings: number;
  pipeline_minor: number;
}

export interface EventRoiFounderStat {
  owner?: string;
  founder?: string;
  assigned?: number;
  prospects?: number;
  meetings_booked: number;
  met_onsite?: number;
  pilots_sent?: number;
  sessions_covered?: number;
  pipeline_minor?: number;
}

export interface EventRoiSummary {
  event_id?: string;
  budget_minor: number;
  prospects_discovered?: number;
  high_fit_count?: number;
  promoted_to_crm?: number;
  outreach_queued?: number;
  meetings_target: number;
  meetings_booked: number;
  met_onsite?: number;
  meetings_held?: number;
  pilots_sent?: number;
  deals_won?: number;
  deals_influenced_minor?: number;
  pipeline_minor?: number;
  influenced_pipeline_minor?: number;
  signed_revenue_minor?: number;
  won_revenue_minor?: number;
  cost_per_meeting_minor?: number;
  roi_multiple: number;
  sla_pace_pct?: number;
  channel_breakdown?: Record<string, number>;
  by_signal_tier?:
    | Record<string, { prospects: number; meetings: number; pipeline_minor?: number }>
    | EventRoiChannelStat[];
  channel_attribution?: EventRoiChannelStat[];
  by_founder?: EventRoiFounderStat[];
  founder_leaderboard?: EventRoiFounderStat[];
}

export interface EventDetailResponse {
  event: EventRecord;
  prospects: EventProspectRecord[];
  sessions: EventSessionRecord[];
  dinners: EventDinnerRecord[];
  roi: EventRoiSummary;
  proof_room: EventProofRoomSummary | null;
}

// ---------------------------------------------------------------------------
// 3. Query Keys & Retry Policy
// ---------------------------------------------------------------------------

export const eventKeys = {
  webIntelStatus: () => ['gtm-v2', 'web-intel', 'status'] as const,
  events: () => ['gtm-v2', 'events'] as const,
  eventDetail: (id: string) => ['gtm-v2', 'events', id] as const,
  eventRoi: (id: string) => ['gtm-v2', 'events', id, 'roi'] as const,
};

function shouldRetryEventQuery(count: number, error: unknown): boolean {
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

// ---------------------------------------------------------------------------
// 4. Response Normalizers & Low-Level API Functions
// ---------------------------------------------------------------------------

function normalizeEventListItem(ev: EventRecord): EventRecord {
  return {
    ...ev,
    prospects_count: ev.prospects_count ?? ev.counts?.prospects ?? ev.roi_summary?.prospects_discovered ?? 0,
    meetings_booked: ev.meetings_booked ?? ev.counts?.meetings_booked ?? ev.roi_summary?.meetings_booked ?? 0,
    pipeline_minor:
      ev.pipeline_minor ??
      ev.roi_summary?.deals_influenced_minor ??
      ev.roi_summary?.pipeline_minor ??
      0,
  };
}

export function fetchWebIntelStatus(signal?: AbortSignal) {
  return gtmV2Fetch<WebIntelStatusResponse>('/web-intel/status', signal ? { signal } : {});
}

export function runWebIntelSearch(input: WebIntelSearchRequest) {
  return gtmV2Fetch<WebIntelSearchResponse>('/web-intel/search', {
    method: 'POST',
    body: {
      ...input,
      domain_type: input.domain_type === 'web' ? 'all' : input.domain_type,
    },
  });
}

export function discoverWebIntelTools(input: WebIntelDiscoverToolsRequest) {
  return gtmV2Fetch<WebIntelDiscoverToolsResponse>('/web-intel/discover-tools', {
    method: 'POST',
    body: input,
  });
}

export async function listEvents(signal?: AbortSignal): Promise<EventsListResponse> {
  const raw = await gtmV2Fetch<
    | EventsListResponse
    | { events: EventRecord[]; total: number; summary?: EventPortfolioSummary }
  >('/events', signal ? { signal } : {});

  const rawItems = 'items' in raw && Array.isArray(raw.items)
    ? raw.items
    : 'events' in raw && Array.isArray(raw.events)
      ? raw.events
      : [];
  const items = rawItems.map(normalizeEventListItem);

  if ('summary' in raw && raw.summary) {
    return { items, summary: raw.summary };
  }

  const totalProspects = items.reduce((sum, ev) => sum + (ev.prospects_count ?? 0), 0);
  const totalTarget = items.reduce((sum, ev) => sum + (ev.meetings_target ?? 0), 0);
  const totalBooked = items.reduce((sum, ev) => sum + (ev.meetings_booked ?? 0), 0);
  const totalPipeline = items.reduce((sum, ev) => sum + (ev.pipeline_minor ?? 0), 0);
  const totalBudget = items.reduce((sum, ev) => sum + (ev.budget_minor ?? 0), 0);
  const blendedRoi = totalBudget > 0 ? Number((totalPipeline / totalBudget).toFixed(1)) : 0;

  return {
    items,
    summary: {
      total_events: items.length,
      total_prospects: totalProspects,
      total_meetings_target: totalTarget,
      total_meetings_booked: totalBooked,
      total_pipeline_minor: totalPipeline,
      total_budget_minor: totalBudget,
      blended_roi_multiple: blendedRoi,
    },
  };
}

export async function createEvent(input: CreateEventInput): Promise<{ event: EventRecord }> {
  const raw = await gtmV2Fetch<EventRecord | { event: EventRecord }>('/events', {
    method: 'POST',
    body: input,
  });
  return 'event' in raw ? raw : { event: raw };
}

export async function getEventDetail(
  id: string,
  signal?: AbortSignal,
): Promise<EventDetailResponse> {
  const raw = await gtmV2Fetch<
    Omit<EventDetailResponse, 'proof_room'> & { proof_room?: EventProofRoomSummary | null }
  >(`/events/${encodeURIComponent(id)}`, signal ? { signal } : {});

  const fallbackProofRoom: EventProofRoomSummary | null =
    raw.proof_room ??
    (raw.event.proof_room_slug
      ? {
          id: raw.event.proof_room_id ?? raw.event.proof_room_slug,
          slug: raw.event.proof_room_slug,
          url: raw.event.proof_room_url ?? `/p/${raw.event.proof_room_slug}`,
          title: `${raw.event.name} Proof Room`,
          status: 'published',
          views_count: 0,
          leads_count: 0,
        }
      : null);

  return {
    ...raw,
    proof_room: fallbackProofRoom,
  };
}

export async function updateEvent(
  id: string,
  input: UpdateEventInput,
): Promise<{ event: EventRecord }> {
  const raw = await gtmV2Fetch<EventRecord | { event: EventRecord }>(
    `/events/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: input,
    },
  );
  return 'event' in raw ? raw : { event: raw };
}

export function deleteEvent(id: string) {
  return gtmV2Fetch<{ ok?: boolean; deleted?: boolean; id: string }>(
    `/events/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function reverseEngineerEvent(
  id: string,
  input: ReverseEngineerRequest,
): Promise<ReverseEngineerResponse> {
  const raw = await gtmV2Fetch<
    Omit<ReverseEngineerResponse, 'added_count' | 'updated_count' | 'duration_ms' | 'side_events_found'> & {
      added_count?: number;
      newly_discovered?: number;
      updated_count?: number;
      updated_existing?: number;
      duration_ms?: number;
      side_events_found?: SideEventHit[] | number;
    }
  >(`/events/${encodeURIComponent(id)}/reverse-engineer`, {
    method: 'POST',
    body: input,
  });

  const traceDuration = (raw.trace ?? []).reduce((acc, s) => acc + (s.duration_ms ?? 0), 0);
  const sideEvents: SideEventHit[] = Array.isArray(raw.side_events_found)
    ? raw.side_events_found
    : (raw.event?.side_events ?? []);

  return {
    event: raw.event,
    mode: raw.mode,
    added_count: raw.added_count ?? raw.newly_discovered ?? 0,
    updated_count: raw.updated_count ?? raw.updated_existing ?? 0,
    total_prospects: raw.total_prospects ?? raw.prospects?.length ?? 0,
    cost_usd: raw.cost_usd ?? 0,
    duration_ms: raw.duration_ms ?? traceDuration,
    cached_hits: raw.cached_hits ?? 0,
    fetched_pages_count: raw.fetched_pages_count ?? 0,
    trace: raw.trace ?? [],
    prospects: raw.prospects ?? [],
    side_events_found: sideEvents,
  };
}

export async function createEventProspect(
  eventId: string,
  input: CreateEventProspectInput,
): Promise<{ prospect: EventProspectRecord }> {
  const raw = await gtmV2Fetch<EventProspectRecord | { prospect: EventProspectRecord }>(
    `/events/${encodeURIComponent(eventId)}/prospects`,
    {
      method: 'POST',
      body: input,
    },
  );
  return 'prospect' in raw ? raw : { prospect: raw };
}

export async function updateEventProspect(
  eventId: string,
  prospectId: string,
  input: UpdateEventProspectInput,
): Promise<{ prospect: EventProspectRecord }> {
  const raw = await gtmV2Fetch<EventProspectRecord | { prospect: EventProspectRecord }>(
    `/events/${encodeURIComponent(eventId)}/prospects/${encodeURIComponent(prospectId)}`,
    {
      method: 'PATCH',
      body: input,
    },
  );
  return 'prospect' in raw ? raw : { prospect: raw };
}

export function deleteEventProspect(eventId: string, prospectId: string) {
  return gtmV2Fetch<{ ok?: boolean; deleted?: boolean; id: string }>(
    `/events/${encodeURIComponent(eventId)}/prospects/${encodeURIComponent(prospectId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function promoteProspectToCrm(
  eventId: string,
  prospectId: string,
): Promise<PromoteProspectToCrmResponse> {
  const raw = await gtmV2Fetch<
    | PromoteProspectToCrmResponse
    | {
        prospect: EventProspectRecord;
        company?: { id: string };
        contact?: { id: string };
        observation?: { id: string };
        deal?: { id: string } | null;
        created?: { company?: boolean; contact?: boolean };
      }
  >(
    `/events/${encodeURIComponent(eventId)}/prospects/${encodeURIComponent(prospectId)}/promote-crm`,
    {
      method: 'POST',
      body: {},
    },
  );

  if ('company_id' in raw) return raw;
  return {
    prospect: raw.prospect,
    company_id: raw.company?.id ?? raw.prospect.crm_company_id ?? '',
    contact_id: raw.contact?.id ?? raw.prospect.crm_contact_id ?? '',
    observation_id: raw.observation?.id ?? '',
    deal_id: raw.deal?.id ?? raw.prospect.crm_deal_id ?? null,
    created_company: Boolean(raw.created?.company),
    created_contact: Boolean(raw.created?.contact),
  };
}

export async function generateEventOutreach(
  eventId: string,
  input: GenerateEventOutreachRequest,
): Promise<GenerateEventOutreachResponse> {
  const raw = await gtmV2Fetch<
    Omit<GenerateEventOutreachResponse, 'outbox_created_ids'> & {
      outbox_created_ids?: string[];
    }
  >(`/events/${encodeURIComponent(eventId)}/generate-outreach`, {
    method: 'POST',
    body: input,
  });

  const outboxIds =
    raw.outbox_created_ids ??
    (raw.drafts ?? [])
      .map((d) => d.outbox_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

  return {
    ...raw,
    drafts: raw.drafts ?? [],
    outbox_created_ids: outboxIds,
  };
}

export async function generateEventProofRoom(
  eventId: string,
  input: GenerateProofRoomRequest,
): Promise<GenerateProofRoomResponse> {
  const raw = await gtmV2Fetch<{
    event: EventRecord;
    landing: { id: string; slug: string; title: string; url?: string; status: string };
    public_path?: string;
    public_url?: string;
  }>(`/events/${encodeURIComponent(eventId)}/generate-proof-room`, {
    method: 'POST',
    body: input,
  });

  const url = raw.public_path || raw.landing.url || `/p/${raw.landing.slug}`;
  return {
    event: raw.event,
    landing: {
      id: raw.landing.id,
      slug: raw.landing.slug,
      title: raw.landing.title,
      url,
      status: raw.landing.status || 'published',
    },
    ...(raw.public_path ? { public_path: raw.public_path } : {}),
    ...(raw.public_url ? { public_url: raw.public_url } : {}),
  };
}

export async function createEventSession(
  eventId: string,
  input: CreateEventSessionInput,
): Promise<{ session: EventSessionRecord }> {
  const raw = await gtmV2Fetch<EventSessionRecord | { session: EventSessionRecord }>(
    `/events/${encodeURIComponent(eventId)}/sessions`,
    {
      method: 'POST',
      body: input,
    },
  );
  return 'session' in raw ? raw : { session: raw };
}

export async function updateEventSession(
  eventId: string,
  sessionId: string,
  input: UpdateEventSessionInput,
): Promise<{ session: EventSessionRecord }> {
  const raw = await gtmV2Fetch<EventSessionRecord | { session: EventSessionRecord }>(
    `/events/${encodeURIComponent(eventId)}/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      body: input,
    },
  );
  return 'session' in raw ? raw : { session: raw };
}

export function deleteEventSession(eventId: string, sessionId: string) {
  return gtmV2Fetch<{ ok?: boolean; deleted?: boolean; id: string }>(
    `/events/${encodeURIComponent(eventId)}/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'DELETE',
    },
  );
}

export async function createEventDinner(
  eventId: string,
  input: CreateEventDinnerInput,
): Promise<{ dinner: EventDinnerRecord }> {
  const raw = await gtmV2Fetch<EventDinnerRecord | { dinner: EventDinnerRecord }>(
    `/events/${encodeURIComponent(eventId)}/dinners`,
    {
      method: 'POST',
      body: input,
    },
  );
  return 'dinner' in raw ? raw : { dinner: raw };
}

export async function updateEventDinner(
  eventId: string,
  dinnerId: string,
  input: UpdateEventDinnerInput,
): Promise<{ dinner: EventDinnerRecord }> {
  const raw = await gtmV2Fetch<EventDinnerRecord | { dinner: EventDinnerRecord }>(
    `/events/${encodeURIComponent(eventId)}/dinners/${encodeURIComponent(dinnerId)}`,
    {
      method: 'PATCH',
      body: input,
    },
  );
  return 'dinner' in raw ? raw : { dinner: raw };
}

export function deleteEventDinner(eventId: string, dinnerId: string) {
  return gtmV2Fetch<{ ok?: boolean; deleted?: boolean; id: string }>(
    `/events/${encodeURIComponent(eventId)}/dinners/${encodeURIComponent(dinnerId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function getEventRoi(eventId: string, signal?: AbortSignal) {
  return gtmV2Fetch<EventRoiSummary>(
    `/events/${encodeURIComponent(eventId)}/roi`,
    signal ? { signal } : {},
  );
}

// ---------------------------------------------------------------------------
// 5. React Query Hooks
// ---------------------------------------------------------------------------

export function useWebIntelStatus() {
  return useQuery({
    queryKey: eventKeys.webIntelStatus(),
    queryFn: ({ signal }) => fetchWebIntelStatus(signal),
    retry: shouldRetryEventQuery,
    staleTime: 60_000,
  });
}

export function useEventsList() {
  return useQuery({
    queryKey: eventKeys.events(),
    queryFn: ({ signal }) => listEvents(signal),
    retry: shouldRetryEventQuery,
  });
}

export function useEventDetail(eventId: string | null) {
  return useQuery({
    queryKey: eventKeys.eventDetail(eventId ?? ''),
    queryFn: ({ signal }) => getEventDetail(eventId!, signal),
    enabled: Boolean(eventId),
    retry: shouldRetryEventQuery,
  });
}

export function useCreateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEventInput) => createEvent(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
    },
  });
}

export function useUpdateEvent(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateEventInput) => updateEvent(eventId!, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useDeleteEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteEvent(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
    },
  });
}

export function useReverseEngineerEvent(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ReverseEngineerRequest) => reverseEngineerEvent(eventId!, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      void qc.invalidateQueries({ queryKey: eventKeys.webIntelStatus() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useCreateEventProspect(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEventProspectInput) => createEventProspect(eventId!, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useUpdateEventProspect(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ prospectId, input }: { prospectId: string; input: UpdateEventProspectInput }) =>
      updateEventProspect(eventId!, prospectId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useDeleteEventProspect(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (prospectId: string) => deleteEventProspect(eventId!, prospectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function usePromoteProspectToCrm(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (prospectId: string) => promoteProspectToCrm(eventId!, prospectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.companies() });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.contacts() });
      void qc.invalidateQueries({ queryKey: gtmV2Keys.observations() });
    },
  });
}

export function useGenerateEventOutreach(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: GenerateEventOutreachRequest) => generateEventOutreach(eventId!, input),
    onSuccess: (_data, variables) => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
      if (variables.push_to_outbox) {
        void qc.invalidateQueries({ queryKey: gtmV2Keys.outbox() });
      }
    },
  });
}

export function useGenerateEventProofRoom(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: GenerateProofRoomRequest) => generateEventProofRoom(eventId!, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.events() });
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useCreateEventSession(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEventSessionInput) => createEventSession(eventId!, input),
    onSuccess: () => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useUpdateEventSession(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, input }: { sessionId: string; input: UpdateEventSessionInput }) =>
      updateEventSession(eventId!, sessionId, input),
    onSuccess: () => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useDeleteEventSession(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => deleteEventSession(eventId!, sessionId),
    onSuccess: () => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useCreateEventDinner(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEventDinnerInput) => createEventDinner(eventId!, input),
    onSuccess: () => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useUpdateEventDinner(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ dinnerId, input }: { dinnerId: string; input: UpdateEventDinnerInput }) =>
      updateEventDinner(eventId!, dinnerId, input),
    onSuccess: () => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useDeleteEventDinner(eventId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dinnerId: string) => deleteEventDinner(eventId!, dinnerId),
    onSuccess: () => {
      if (eventId) void qc.invalidateQueries({ queryKey: eventKeys.eventDetail(eventId) });
    },
  });
}

export function useWebIntelSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WebIntelSearchRequest) => runWebIntelSearch(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: eventKeys.webIntelStatus() });
    },
  });
}

export function useWebIntelDiscoverTools() {
  return useMutation({
    mutationFn: (input: WebIntelDiscoverToolsRequest) => discoverWebIntelTools(input),
  });
}
