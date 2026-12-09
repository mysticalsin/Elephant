import type {
  ActivityRecord,
  CampaignRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  LinkedinAccountRecord,
  MailboxRecord,
  ObservationRecord,
  OutboxMessageRecord,
  PipelineRecord,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import {
  computeApprovalHash,
  computeApprovalScopeHash,
  evaluateHumanizer,
  extractWorkersAiText,
  isSafeHttpUrl,
  WORKERS_AI_DRAFT_MODEL,
} from './ai-engine.js';
import type {
  StudioLandingRecord,
  StudioLandingSection,
  StudioLandingTheme,
} from './ai-gateway.js';
import {
  attachQuotaWarningHeader,
  enforceAiGovernance,
  GovernanceHttpError,
  recordAiSpend,
} from './governance.js';
import {
  canonicalizeWebUrl,
  getMonidStatus,
  isSafePublicWebUrl,
  monidDiscoverTools,
  monidMultiSearch,
  type MonidDomainType,
  type MonidFetchedPage,
  type MonidSearchResultItem,
} from './monid-client.js';
import {
  classifyBuyingRole,
  type BuyingRole,
  type DepartmentName,
  type SeniorityLevel,
} from './prospect-intel.js';
import {
  appendAudit,
  DEFAULT_ELEPHANT_ORIGIN,
  deleteRecord,
  getMeta,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  putRecordsBatch,
  putRecordsIfMissingBatch,
  setMeta,
  type BatchRecordInput,
} from './store.js';
import { runOutboundFirewall } from './voice-and-firewall.js';

// ============================================================================
// Exported Domain Models
// ============================================================================

export type EventStatus = 'upcoming' | 'live' | 'completed' | 'archived';

export interface EventSideEvent {
  title: string;
  url: string;
  host: string;
  snippet: string;
}

export interface EventRecord {
  id: string;
  name: string;
  slug: string;
  city: string;
  country: string;
  venue: string;
  start_date: string;
  end_date: string;
  status: EventStatus;
  website_url: string;
  luma_url: string;
  booth_number: string;
  target_personas: string[];
  target_industries: string[];
  owners: string[];
  budget_minor: number;
  meetings_target: number;
  proof_room_id: string | null;
  proof_room_slug: string | null;
  last_reverse_engineered_at: string | null;
  last_discovery_mode: string | null;
  side_events: EventSideEvent[];
  notes: string;
  created_at: string;
  updated_at: string;
}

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

export interface EventProspectRecord {
  id: string;
  event_id: string;
  full_name: string;
  title: string;
  company: string;
  company_domain: string | null;
  email: string | null;
  linkedin_url: string | null;
  signal_tier: EventSignalTier;
  signal_channel: string;
  evidence_quote: string;
  evidence_url: string | null;
  talk_or_booth: string;
  confidence: number;
  icp_fit_score: number;
  buying_role: BuyingRole;
  seniority: SeniorityLevel;
  department: DepartmentName;
  status: EventProspectStatus;
  assigned_owner: string;
  coffee_slot: string;
  crm_company_id: string | null;
  crm_contact_id: string | null;
  crm_deal_id: string | null;
  source_mode: 'live_monid' | 'seeded' | 'crm_overlap' | 'manual';
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface EventSessionRecord {
  id: string;
  event_id: string;
  title: string;
  stage: string;
  day_date: string;
  start_time: string;
  end_time: string;
  speaker_names: string[];
  target_companies: string[];
  assigned_owner: string;
  priority: 'must_attend' | 'high' | 'optional';
  status: 'planned' | 'covered' | 'skipped';
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface EventDinnerGuest {
  id: string;
  name: string;
  company: string;
  title: string;
  status: 'confirmed' | 'invited' | 'waitlist' | 'declined';
  dietary: string;
}

export interface EventDinnerRecord {
  id: string;
  event_id: string;
  title: string;
  venue: string;
  address: string;
  date_time: string;
  host_owner: string;
  max_seats: number;
  luma_url: string;
  status: 'planning' | 'confirmed' | 'completed';
  guests: EventDinnerGuest[];
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface DiscoveryTraceStep {
  channel: string;
  label: string;
  query: string;
  status: 'ok' | 'partial' | 'fallback' | 'skipped';
  results_found: number;
  people_extracted: number;
  note: string;
  duration_ms: number;
}

export interface EventOutreachDraft {
  prospect_id: string;
  full_name: string;
  company: string;
  phase: 'pre_event' | 'onsite' | 'post_event';
  channel: 'email' | 'linkedin';
  subject: string;
  body: string;
  booking_url: string;
  firewall_passed: boolean;
  firewall_score: number;
  firewall_violations: string[];
  outbox_id: string | null;
}

export interface EventRoiSummary {
  event_id: string;
  budget_minor: number;
  prospects_discovered: number;
  high_fit_count: number;
  promoted_to_crm: number;
  outreach_queued: number;
  meetings_target: number;
  meetings_booked: number;
  met_onsite: number;
  pilots_sent: number;
  deals_influenced_minor: number;
  signed_revenue_minor: number;
  cost_per_meeting_minor: number;
  roi_multiple: number;
  sla_pace_pct: number;
  channel_breakdown: Record<string, number>;
  founder_leaderboard: Array<{
    owner: string;
    assigned: number;
    meetings_booked: number;
    sessions_covered: number;
  }>;
}

export interface HandleEventsAndWebIntelRouteParams {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  appOrigin?: string | undefined;
  workersAi?: WorkersAiRunner | undefined;
  monidApiKey?: string | undefined;
  fetcher?: typeof fetch | undefined;
}

// ============================================================================
// Constants & Deterministic Helpers
// ============================================================================

const DEFAULT_OWNERS = ['Tony Walteur', 'Vincent Maquis', 'Yanez Sondagur'] as const;

const VALID_EVENT_STATUSES = new Set<EventStatus>(['upcoming', 'live', 'completed', 'archived']);
const VALID_SIGNAL_TIERS = new Set<EventSignalTier>([
  'confirmed_speaker',
  'sponsor_exhibitor',
  'publicly_attending',
  'side_event_host',
  'prior_alumni',
  'crm_target_overlap',
]);
const VALID_PROSPECT_STATUSES = new Set<EventProspectStatus>([
  'discovered',
  'shortlisted',
  'outreach_queued',
  'meeting_booked',
  'met_onsite',
  'pilot_sent',
  'won',
  'archived',
]);
const VALID_SESSION_PRIORITIES = new Set<EventSessionRecord['priority']>([
  'must_attend',
  'high',
  'optional',
]);
const VALID_SESSION_STATUSES = new Set<EventSessionRecord['status']>([
  'planned',
  'covered',
  'skipped',
]);
const VALID_DINNER_STATUSES = new Set<EventDinnerRecord['status']>([
  'planning',
  'confirmed',
  'completed',
]);
const VALID_GUEST_STATUSES = new Set<EventDinnerGuest['status']>([
  'confirmed',
  'invited',
  'waitlist',
  'declined',
]);
const VALID_STUDIO_THEMES = new Set<StudioLandingTheme>([
  'averse_noir',
  'bruine_editorial',
  'pousse_daylight',
  'ardoise_minimal',
]);

const ROLE_SIGNAL_RE =
  /\b(?:ceo|cro|cto|cfo|coo|cmo|cpo|ciso|cio|chief|founder|co-founder|cofounder|president|vp|svp|evp|vice president|head of|director|managing director|general manager|partner|lead|manager|revenue|revops|sales|commercial|growth|operations|enterprise|marketing|product|engineering|security|finance|compliance|strategy)\b/i;

const JUNK_NAME_PHRASES = new Set([
  'paris expo',
  'porte de versailles',
  'stage one',
  'main stage',
  'learn more',
  'read more',
  'register now',
  'get tickets',
  'buy tickets',
  'book now',
  'sign in',
  'sign up',
  'log in',
  'join us',
  'contact us',
  'about us',
  'privacy policy',
  'cookie policy',
  'terms of',
  'all rights',
  'featured speakers',
  'keynote speakers',
  'keynote speaker',
  'full lineup',
  'speaker lineup',
  'see all',
  'view all',
  'discover more',
  'vivatech paris',
  'viva technology',
  'money20 20',
  'saastr europa',
  'rai amsterdam',
  'tobacco dock',
  'united states',
  'united kingdom',
  'european union',
  'new york',
  'san francisco',
  'side events',
  'side event',
  'vip dinner',
  'opening keynote',
  'closing keynote',
  'panel discussion',
  'fireside chat',
  'sponsor showcase',
  'exhibition hall',
]);

const JUNK_SINGLE_TOKENS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'stage',
  'hall',
  'pavilion',
  'summit',
  'conference',
  'festival',
  'forum',
  'expo',
  'agenda',
  'schedule',
  'lineup',
  'speakers',
  'speaker',
  'sponsors',
  'exhibitors',
  'partners',
  'tickets',
  'register',
  'event',
  'events',
  'keynote',
  'panel',
  'session',
  'track',
  'europe',
  'europa',
  'paris',
  'london',
  'amsterdam',
  'berlin',
  'dublin',
  'lisbon',
  'fintech',
  'saas',
  'startup',
  'enterprise',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]);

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
      code,
      error,
      request_id: crypto.randomUUID(),
      ...(extra ?? {}),
    },
    status,
  );
}

/** Deterministic FNV-1a 32-bit hash for tie-breaking and scoring (zero Math.random). */
function deterministicHash(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Removes em dashes, en dashes, and spaced double hyphens from prose and outreach copy. */
function stripAiDashes(raw: string): string {
  return raw
    .replace(/\s*[\u2014\u2013]\s*/g, ', ')
    .replace(/\s+--\s+/g, ', ')
    .replace(/\s+,/g, ',')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function slugifyText(raw: string, fallback = 'rain-event'): string {
  const clean = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean.length >= 3 ? clean : fallback;
}

function cleanStringArray(raw: unknown, maxItems = 20, maxLen = 80): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = stripAiDashes(item).slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

async function readBodyJson(c: Context<AppEnv>, optional = false): Promise<Record<string, unknown> | null> {
  const raw = await c.req.text();
  if (!raw.trim()) {
    return optional ? {} : null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function inferCompanyDomain(company: string, evidenceUrl?: string | null): string | null {
  if (evidenceUrl && isSafePublicWebUrl(evidenceUrl)) {
    try {
      const host = new URL(evidenceUrl).hostname.toLowerCase().replace(/^www\./, '');
      const genericHosts = new Set([
        'linkedin.com',
        'lu.ma',
        'eventbrite.com',
        'vivatechnology.com',
        'vivatech.com',
        'europe.money2020.com',
        'money2020.com',
        'saastreuropa.com',
        'saastr.com',
        'techcrunch.com',
        'sifted.eu',
        'medium.com',
        'substack.com',
        'youtube.com',
        'x.com',
        'twitter.com',
        'seedtable.com',
      ]);
      const companySlug = company.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (
        !genericHosts.has(host) &&
        companySlug.length >= 3 &&
        host.replace(/[^a-z0-9]/g, '').includes(companySlug.slice(0, Math.min(companySlug.length, 6)))
      ) {
        return host;
      }
    } catch {
      // ignore invalid URL
    }
  }
  const clean = company
    .toLowerCase()
    .replace(/\b(?:inc|llc|ltd|sas|sa|gmbh|bv|plc|corp|technologies|technology|group|ai|hq)\b/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
  if (clean.length >= 3 && clean.length <= 28) {
    return `${clean}.com`;
  }
  return null;
}

function computeProspectIcpFitScore(input: {
  fullName: string;
  title: string;
  company: string;
  signalTier: EventSignalTier;
  targetPersonas: readonly string[];
  targetIndustries: readonly string[];
  evidenceText: string;
}): {
  icpFitScore: number;
  buyingRole: BuyingRole;
  seniority: SeniorityLevel;
  department: DepartmentName;
} {
  const roleInfo = classifyBuyingRole(input.title);
  let score = 52;

  const seniorityPoints: Record<SeniorityLevel, number> = {
    'C-Suite': 20,
    VP: 17,
    Director: 13,
    Manager: 8,
    IC: 4,
  };
  score += seniorityPoints[roleInfo.seniority];

  const rolePoints: Record<BuyingRole, number> = {
    'Economic Buyer': 14,
    Champion: 12,
    'Technical Evaluator': 7,
    Blocker: 5,
    'End User': 2,
  };
  score += rolePoints[roleInfo.buying_role];

  const tierPoints: Record<EventSignalTier, number> = {
    confirmed_speaker: 8,
    crm_target_overlap: 9,
    side_event_host: 7,
    sponsor_exhibitor: 6,
    publicly_attending: 5,
    prior_alumni: 4,
  };
  score += tierPoints[input.signalTier];

  const titleLower = input.title.toLowerCase();
  const hayLower = `${input.company} ${input.title} ${input.evidenceText}`.toLowerCase();
  if (
    input.targetPersonas.some((p) => {
      const words = p
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      return words.some((w) => titleLower.includes(w));
    })
  ) {
    score += 5;
  }
  if (
    input.targetIndustries.some((ind) => {
      const norm = ind.toLowerCase().trim();
      return norm.length >= 3 && hayLower.includes(norm);
    })
  ) {
    score += 3;
  }

  // Deterministic -2..+2 variance for realistic ranking separation without Math.random
  const jitter = (deterministicHash(`${input.fullName}::${input.company}`) % 5) - 2;
  const clamped = Math.max(55, Math.min(98, score + jitter));

  return {
    icpFitScore: clamped,
    buyingRole: roleInfo.buying_role,
    seniority: roleInfo.seniority,
    department: roleInfo.department,
  };
}

function pickAssignedOwner(owners: readonly string[], key: string): string {
  const pool = owners.length > 0 ? owners : DEFAULT_OWNERS;
  const idx = deterministicHash(key) % pool.length;
  return pool[idx] ?? 'Tony Walteur';
}

function normalizePersonKey(fullName: string, company: string): string {
  const normName = fullName
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normCo = company
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${normName}::${normCo}`;
}

function confidenceForTier(tier: EventSignalTier): number {
  switch (tier) {
    case 'confirmed_speaker':
      return 0.94;
    case 'crm_target_overlap':
      return 0.91;
    case 'side_event_host':
      return 0.88;
    case 'sponsor_exhibitor':
      return 0.85;
    case 'publicly_attending':
      return 0.82;
    case 'prior_alumni':
      return 0.72;
  }
}

// ============================================================================
// Seed Data: 3 Flagship European Rain Events (100% Idempotent)
// ============================================================================

/**
 * Idempotently seeds 3 flagship European Rain events (VivaTech Paris 2026,
 * Money20/20 Europe Amsterdam, SaaStr Europa London) along with pre-populated
 * prospects across all 6 signal tiers, conference sessions, and VIP dinners.
 * Uses `putRecordsIfMissingBatch` so existing records are never overwritten.
 */
export async function seedEventsWorkspace(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  appOrigin?: string,
): Promise<void> {
  const nowStr = nowIso(nowMs);
  const origin = (appOrigin?.trim() || DEFAULT_ELEPHANT_ORIGIN).replace(/\/+$/, '');

  const [companies, contacts, deals] = await Promise.all([
    listRecords<CompanyRecord>(d1, tenantId, 'companies'),
    listRecords<ContactRecord>(d1, tenantId, 'contacts'),
    listRecords<DealRecord>(d1, tenantId, 'deals'),
  ]);

  const companyById = new Map(companies.map((co) => [co.id, co]));
  const contactById = new Map(contacts.map((ct) => [ct.id, ct]));
  const dealById = new Map(deals.map((d) => [d.id, d]));

  const linkCompany = (id: string) => (companyById.has(id) ? id : null);
  const linkContact = (id: string) => (contactById.has(id) ? id : null);
  const linkDeal = (id: string) => (dealById.has(id) ? id : null);

  const items: BatchRecordInput[] = [];
  const queue = (
    collection: BatchRecordInput['collection'],
    id: string,
    data: unknown,
    isSample = true,
  ) => {
    items.push({
      collection,
      id,
      data,
      isSample,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
  };

  // --------------------------------------------------------------------------
  // 1. Three Flagship European Events
  // --------------------------------------------------------------------------
  const events: EventRecord[] = [
    {
      id: 'evt_vivatech_paris_2026',
      name: 'VivaTech Paris 2026',
      slug: 'vivatech-paris-2026',
      city: 'Paris',
      country: 'FR',
      venue: 'Paris Expo Porte de Versailles',
      start_date: '2026-06-17',
      end_date: '2026-06-20',
      status: 'upcoming',
      website_url: 'https://vivatechnology.com',
      luma_url: 'https://lu.ma/rain-vivatech-paris-2026',
      booth_number: 'Hall 1 - D42',
      target_personas: [
        'Chief Revenue Officer',
        'VP Sales',
        'VP Revenue Operations',
        'Head of Enterprise Sales',
        'Founder',
      ],
      target_industries: ['FinTech', 'InsurTech', 'Enterprise SaaS', 'AI'],
      owners: [...DEFAULT_OWNERS],
      budget_minor: 1850000, // $18,500
      meetings_target: 24,
      proof_room_id: null,
      proof_room_slug: null,
      last_reverse_engineered_at: null,
      last_discovery_mode: 'seeded',
      side_events: [
        {
          title: 'Paris FinTech CRO & Founders Rooftop Mixer',
          url: 'https://lu.ma/paris-fintech-cro-mixer-2026',
          host: 'Pigment & European FinTech Guild',
          snippet: 'Invite-only evening reception for 45 European SaaS and FinTech CROs during VivaTech week.',
        },
        {
          title: 'Enterprise AI Governance Breakfast in Saint-Germain',
          url: 'https://lu.ma/enterprise-ai-governance-paris',
          host: 'Rain Founders Circle',
          snippet: 'Off-the-record roundtable on EU AI compliance, proof rooms, and verifiable outbound workflows.',
        },
      ],
      notes: `Flagship Paris flagship presence for Rain & Elephant. Focus on FinTech, InsurTech, and Series B+ SaaS revenue leaders. Booking hub: ${origin}/book/founders-discovery`,
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evt_money2020_amsterdam_2026',
      name: 'Money20/20 Europe Amsterdam',
      slug: 'money2020-europe-amsterdam-2026',
      city: 'Amsterdam',
      country: 'NL',
      venue: 'RAI Amsterdam',
      start_date: '2026-06-02',
      end_date: '2026-06-04',
      status: 'upcoming',
      website_url: 'https://europe.money2020.com',
      luma_url: 'https://lu.ma/rain-money2020-amsterdam-2026',
      booth_number: 'Fintech Lounge B14',
      target_personas: [
        'Chief Revenue Officer',
        'VP Commercial Operations',
        'VP Sales',
        'Chief Risk Officer',
        'Head of Partnerships',
      ],
      target_industries: ['FinTech', 'Payments', 'Banking', 'InsurTech'],
      owners: [...DEFAULT_OWNERS],
      budget_minor: 2400000, // $24,000
      meetings_target: 20,
      proof_room_id: null,
      proof_room_slug: null,
      last_reverse_engineered_at: null,
      last_discovery_mode: 'seeded',
      side_events: [
        {
          title: 'Amsterdam Canal House Payments Leadership Reception',
          url: 'https://lu.ma/amsterdam-payments-leaders-2026',
          host: 'Benelux Payments Collective',
          snippet: 'Private canal-side drinks for European payments executives and commercial ops directors.',
        },
      ],
      notes: 'High-value European banking and payments leadership summit. Target regulated buyer committees needing auditable proof rooms.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evt_saastr_europa_2026',
      name: 'SaaStr Europa London',
      slug: 'saastr-europa-london-2026',
      city: 'London',
      country: 'GB',
      venue: 'Tobacco Dock London',
      start_date: '2026-05-12',
      end_date: '2026-05-13',
      status: 'completed',
      website_url: 'https://www.saastreuropa.com',
      luma_url: 'https://lu.ma/rain-saastr-europa-london',
      booth_number: 'Vaults Lounge A08',
      target_personas: [
        'Chief Revenue Officer',
        'VP Sales',
        'VP Commercial Operations',
        'VP Revenue Operations',
      ],
      target_industries: ['Enterprise SaaS', 'FinTech', 'B2B Cloud'],
      owners: [...DEFAULT_OWNERS],
      budget_minor: 1200000, // $12,000
      meetings_target: 16,
      proof_room_id: null,
      proof_room_slug: null,
      last_reverse_engineered_at: nowStr,
      last_discovery_mode: 'seeded',
      side_events: [
        {
          title: 'Shoreditch B2B SaaS CRO Nightcap',
          url: 'https://lu.ma/shoreditch-cro-nightcap',
          host: 'Rainmakers UK Guild',
          snippet: 'Post-keynote founders and CRO gathering near Tobacco Dock.',
        },
      ],
      notes: 'Completed flagship London field blitz with strong closed-loop pipeline conversion into active Rain pilots.',
      created_at: nowStr,
      updated_at: nowStr,
    },
  ];

  for (const evt of events) {
    queue('events', evt.id, evt);
  }

  // --------------------------------------------------------------------------
  // 2. Seeded Event Prospects (VivaTech: 8, Money20/20: 5, SaaStr Europa: 4)
  // --------------------------------------------------------------------------
  const buildSeededProspect = (spec: {
    id: string;
    event_id: string;
    full_name: string;
    title: string;
    company: string;
    company_domain: string | null;
    email: string | null;
    linkedin_url: string | null;
    signal_tier: EventSignalTier;
    signal_channel: string;
    evidence_quote: string;
    evidence_url: string | null;
    talk_or_booth: string;
    icp_fit_score: number;
    status: EventProspectStatus;
    assigned_owner: string;
    coffee_slot: string;
    crm_company_id?: string | null;
    crm_contact_id?: string | null;
    crm_deal_id?: string | null;
    source_mode?: EventProspectRecord['source_mode'];
    notes: string;
  }): EventProspectRecord => {
    const role = classifyBuyingRole(spec.title);
    return {
      id: spec.id,
      event_id: spec.event_id,
      full_name: spec.full_name,
      title: spec.title,
      company: spec.company,
      company_domain: spec.company_domain,
      email: spec.email,
      linkedin_url: spec.linkedin_url,
      signal_tier: spec.signal_tier,
      signal_channel: spec.signal_channel,
      evidence_quote: spec.evidence_quote,
      evidence_url: spec.evidence_url,
      talk_or_booth: spec.talk_or_booth,
      confidence: confidenceForTier(spec.signal_tier),
      icp_fit_score: spec.icp_fit_score,
      buying_role: role.buying_role,
      seniority: role.seniority,
      department: role.department,
      status: spec.status,
      assigned_owner: spec.assigned_owner,
      coffee_slot: spec.coffee_slot,
      crm_company_id: spec.crm_company_id ?? null,
      crm_contact_id: spec.crm_contact_id ?? null,
      crm_deal_id: spec.crm_deal_id ?? null,
      source_mode: spec.source_mode ?? 'seeded',
      notes: spec.notes,
      created_at: nowStr,
      updated_at: nowStr,
    };
  };

  const prospects: EventProspectRecord[] = [
    // VivaTech Paris 2026 (8 attendees across all 6 signal tiers)
    buildSeededProspect({
      id: 'evp_vt_1',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Arthur Mensch',
      title: 'CEO & Co-Founder',
      company: 'Mistral AI',
      company_domain: 'mistral.ai',
      email: null,
      linkedin_url: 'https://www.linkedin.com/in/arthur-mensch',
      signal_tier: 'confirmed_speaker',
      signal_channel: 'speakers',
      evidence_quote: 'Confirmed Stage One keynote speaker on European sovereign enterprise AI deployment at VivaTech Paris 2026.',
      evidence_url: 'https://vivatechnology.com/speakers',
      talk_or_booth: 'Stage One Keynote: Sovereign Enterprise AI in Europe',
      icp_fit_score: 96,
      status: 'shortlisted',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 1, 14:30 VIP Lounge',
      notes: 'Catch right after Stage One keynote Q&A; invite to Le Jules Verne founders dinner.',
    }),
    buildSeededProspect({
      id: 'evp_vt_2',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Alexandre Prot',
      title: 'CEO & Co-Founder',
      company: 'Qonto',
      company_domain: 'qonto.com',
      email: 'alexandre.prot@qonto.com',
      linkedin_url: 'https://www.linkedin.com/in/alexandre-prot',
      signal_tier: 'confirmed_speaker',
      signal_channel: 'speakers',
      evidence_quote: 'Scheduled on the FinTech Scale Stage discussing Pan-European SME expansion and commercial rigor.',
      evidence_url: 'https://vivatechnology.com/speakers',
      talk_or_booth: 'FinTech Scale Stage: Scaling to 1M European Businesses',
      icp_fit_score: 95,
      status: 'meeting_booked',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 1, 16:00 Hall 1 - D42',
      crm_company_id: linkCompany('co_sample_qonto'),
      crm_deal_id: linkDeal('deal_sample_qonto'),
      notes: 'Coordinate joint exec briefing alongside Claire Moreau.',
    }),
    buildSeededProspect({
      id: 'evp_vt_3',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Claire Moreau',
      title: 'VP Revenue Operations',
      company: 'Qonto',
      company_domain: 'qonto.com',
      email: 'claire.moreau@qonto.com',
      linkedin_url: 'https://www.linkedin.com/in/claire-moreau-revops',
      signal_tier: 'crm_target_overlap',
      signal_channel: 'crm_overlap',
      evidence_quote: 'Active CRM target based in Paris scaling Revenue Operations across France, Germany, Italy, and Spain.',
      evidence_url: 'https://qonto.com/en/careers',
      talk_or_booth: 'CRM Active Target (Paris HQ)',
      icp_fit_score: 94,
      status: 'meeting_booked',
      assigned_owner: 'Vincent Maquis',
      coffee_slot: 'Day 2, 10:30 Hall 1 - D42',
      crm_company_id: linkCompany('co_sample_qonto'),
      crm_contact_id: linkContact('ct_sample_claire'),
      crm_deal_id: linkDeal('deal_sample_qonto'),
      source_mode: 'crm_overlap',
      notes: 'Confirmed 20 minute proof room walkthrough at Rain booth.',
    }),
    buildSeededProspect({
      id: 'evp_vt_4',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Camille Laurent',
      title: 'Chief Revenue Officer',
      company: 'Alan',
      company_domain: 'alan.com',
      email: 'camille.laurent@alan.com',
      linkedin_url: 'https://www.linkedin.com/in/camille-laurent-cro',
      signal_tier: 'crm_target_overlap',
      signal_channel: 'crm_overlap',
      evidence_quote: 'Active SQL opportunity in Paris accelerating enterprise health benefits adoption across France, Belgium, and Spain.',
      evidence_url: 'https://alan.com/blog',
      talk_or_booth: 'CRM Active SQL (Paris HQ)',
      icp_fit_score: 93,
      status: 'meeting_booked',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 2, 15:00 Le Jules Verne Dinner',
      crm_company_id: linkCompany('co_sample_alan'),
      crm_contact_id: linkContact('ct_sample_camille'),
      crm_deal_id: linkDeal('deal_sample_alan'),
      source_mode: 'crm_overlap',
      notes: 'Confirmed seat for the Le Jules Verne executive dinner.',
    }),
    buildSeededProspect({
      id: 'evp_vt_5',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Thomas Mercier',
      title: 'VP Sales EMEA',
      company: 'Spendesk',
      company_domain: 'spendesk.com',
      email: 'thomas.mercier@spendesk.com',
      linkedin_url: 'https://www.linkedin.com/in/thomas-mercier-emea',
      signal_tier: 'sponsor_exhibitor',
      signal_channel: 'sponsors',
      evidence_quote: 'Spendesk is exhibiting at Hall 1 FinTech Pavilion B22 with enterprise finance and procurement demos.',
      evidence_url: 'https://www.spendesk.com/blog/',
      talk_or_booth: 'Hall 1 FinTech Pavilion - Booth B22',
      icp_fit_score: 91,
      status: 'outreach_queued',
      assigned_owner: 'Yanez Sondagur',
      coffee_slot: 'Day 2, 11:30 Booth B22 Collision',
      crm_company_id: linkCompany('co_sample_spendesk'),
      crm_contact_id: linkContact('ct_sample_thomas'),
      crm_deal_id: linkDeal('deal_sample_spendesk'),
      notes: 'Proposal stage deal; review Spendesk DPA status onsite.',
    }),
    buildSeededProspect({
      id: 'evp_vt_6',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Sophie Viger',
      title: 'VP Enterprise Sales',
      company: 'Pennylane',
      company_domain: 'pennylane.com',
      email: 'sophie.viger@pennylane.com',
      linkedin_url: 'https://www.linkedin.com/in/sophie-viger-pennylane',
      signal_tier: 'publicly_attending',
      signal_channel: 'social',
      evidence_quote: 'Posted on LinkedIn: Excited to be at VivaTech Paris with the Pennylane leadership team meeting European CFOs and SaaS founders.',
      evidence_url: 'https://www.linkedin.com/posts/pennylane-vivatech-2026',
      talk_or_booth: 'Attending Days 1 and 2',
      icp_fit_score: 88,
      status: 'shortlisted',
      assigned_owner: 'Vincent Maquis',
      coffee_slot: 'Day 1, 17:00 Cafe Collision',
      notes: 'Strong fit for Rain Reservoir commercial playbooks.',
    }),
    buildSeededProspect({
      id: 'evp_vt_7',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Eléonore Crespo',
      title: 'Co-CEO & Co-Founder',
      company: 'Pigment',
      company_domain: 'pigment.com',
      email: null,
      linkedin_url: 'https://www.linkedin.com/in/eleonore-crespo',
      signal_tier: 'side_event_host',
      signal_channel: 'side_events',
      evidence_quote: 'Co-hosting the Paris FinTech CRO & Founders Rooftop Mixer on Lu.ma during VivaTech evening sessions.',
      evidence_url: 'https://lu.ma/paris-fintech-cro-mixer-2026',
      talk_or_booth: 'Host: Paris FinTech CRO Rooftop Mixer',
      icp_fit_score: 90,
      status: 'discovered',
      assigned_owner: 'Yanez Sondagur',
      coffee_slot: 'Day 1, 19:30 Rooftop Mixer',
      notes: 'Attend Pigment rooftop mixer and introduce Rain proof rooms.',
    }),
    buildSeededProspect({
      id: 'evp_vt_8',
      event_id: 'evt_vivatech_paris_2026',
      full_name: 'Marc-Antoine Lacroix',
      title: 'Chief Revenue Officer',
      company: 'Swan',
      company_domain: 'swan.io',
      email: 'marc.lacroix@swan.io',
      linkedin_url: 'https://www.linkedin.com/in/marc-antoine-lacroix',
      signal_tier: 'prior_alumni',
      signal_channel: 'alumni',
      evidence_quote: 'Featured speaker in prior VivaTech Embedded Finance recap and active Paris B2B fintech executive.',
      evidence_url: 'https://www.swan.io/blog',
      talk_or_booth: 'Prior VivaTech Embedded Finance Panelist',
      icp_fit_score: 85,
      status: 'discovered',
      assigned_owner: 'Vincent Maquis',
      coffee_slot: 'TBD',
      notes: 'Verify attendance for 2026 and send breakfast invitation.',
    }),

    // Money20/20 Europe Amsterdam (5 attendees)
    buildSeededProspect({
      id: 'evp_m20_1',
      event_id: 'evt_money2020_amsterdam_2026',
      full_name: 'Ingo Uytdehaage',
      title: 'Co-CEO',
      company: 'Adyen',
      company_domain: 'adyen.com',
      email: null,
      linkedin_url: 'https://www.linkedin.com/in/ingo-uytdehaage',
      signal_tier: 'confirmed_speaker',
      signal_channel: 'speakers',
      evidence_quote: 'Main Stage speaker at Money20/20 Europe Amsterdam on global enterprise payments compliance and scale.',
      evidence_url: 'https://europe.money2020.com/speakers',
      talk_or_booth: 'Main Stage: Enterprise Payments Infrastructure at Scale',
      icp_fit_score: 94,
      status: 'shortlisted',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 1, 13:30 Lounge B14',
      notes: 'Target enterprise commercial leadership attending alongside Co-CEO.',
    }),
    buildSeededProspect({
      id: 'evp_m20_2',
      event_id: 'evt_money2020_amsterdam_2026',
      full_name: 'Koen Koppens',
      title: 'VP Commercial Operations',
      company: 'Mollie',
      company_domain: 'mollie.com',
      email: 'koen.koppens@mollie.com',
      linkedin_url: 'https://www.linkedin.com/in/koen-koppens',
      signal_tier: 'sponsor_exhibitor',
      signal_channel: 'sponsors',
      evidence_quote: 'Mollie is a headline Amsterdam sponsor hosting merchant and enterprise commercial briefings at RAI.',
      evidence_url: 'https://europe.money2020.com/sponsors',
      talk_or_booth: 'Headline Sponsor Pavilion - Hall 2',
      icp_fit_score: 91,
      status: 'meeting_booked',
      assigned_owner: 'Vincent Maquis',
      coffee_slot: 'Day 1, 15:30 Fintech Lounge B14',
      notes: 'High-priority Benelux payments commercial ops buyer.',
    }),
    buildSeededProspect({
      id: 'evp_m20_3',
      event_id: 'evt_money2020_amsterdam_2026',
      full_name: 'Anouk van Dijk',
      title: 'Chief Revenue Officer',
      company: 'Silverflow',
      company_domain: 'silverflow.com',
      email: 'anouk.vandijk@silverflow.com',
      linkedin_url: 'https://www.linkedin.com/in/anouk-van-dijk',
      signal_tier: 'publicly_attending',
      signal_channel: 'social',
      evidence_quote: 'Shared on LinkedIn that the Silverflow enterprise team will be taking meetings throughout Money20/20 Europe.',
      evidence_url: 'https://www.linkedin.com/posts/silverflow-money2020',
      talk_or_booth: 'RAI Amsterdam Meetings Zone',
      icp_fit_score: 89,
      status: 'outreach_queued',
      assigned_owner: 'Yanez Sondagur',
      coffee_slot: 'Day 2, 10:00 Coffee',
      notes: 'Invite to Canal House executive dinner.',
    }),
    buildSeededProspect({
      id: 'evp_m20_4',
      event_id: 'evt_money2020_amsterdam_2026',
      full_name: 'Hendrik Vermeer',
      title: 'Head of Enterprise Partnerships',
      company: 'Fourthline',
      company_domain: 'fourthline.com',
      email: 'hendrik.vermeer@fourthline.com',
      linkedin_url: 'https://www.linkedin.com/in/hendrik-vermeer',
      signal_tier: 'side_event_host',
      signal_channel: 'side_events',
      evidence_quote: 'Co-hosting the Amsterdam Canal House Payments Leadership Reception on Lu.ma.',
      evidence_url: 'https://lu.ma/amsterdam-payments-leaders-2026',
      talk_or_booth: 'Host: Canal House Reception',
      icp_fit_score: 84,
      status: 'shortlisted',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 1, 18:30 Canal House',
      notes: 'Strong KYC compliance alignment with Rain audit governance.',
    }),
    buildSeededProspect({
      id: 'evp_m20_5',
      event_id: 'evt_money2020_amsterdam_2026',
      full_name: 'Hannah Brooks',
      title: 'VP Commercial Operations',
      company: 'Payhawk',
      company_domain: 'payhawk.com',
      email: 'hannah.brooks@payhawk.com',
      linkedin_url: 'https://www.linkedin.com/in/hannah-brooks-commercial',
      signal_tier: 'crm_target_overlap',
      signal_channel: 'crm_overlap',
      evidence_quote: 'CRM FinTech buyer expanding UK and EU spend governance across European banking partners.',
      evidence_url: 'https://payhawk.com/news',
      talk_or_booth: 'CRM Overlap Target (FinTech)',
      icp_fit_score: 90,
      status: 'meeting_booked',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 2, 14:00 Lounge B14',
      crm_company_id: linkCompany('co_sample_payhawk'),
      crm_contact_id: linkContact('ct_sample_hannah'),
      crm_deal_id: linkDeal('deal_sample_payhawk'),
      source_mode: 'crm_overlap',
      notes: 'Follow up on UK/EU compliance rollout scope.',
    }),

    // SaaStr Europa London (4 completed-event attendees showing closed-loop ROI)
    buildSeededProspect({
      id: 'evp_se_1',
      event_id: 'evt_saastr_europa_2026',
      full_name: 'Hannah Brooks',
      title: 'VP Commercial Operations',
      company: 'Payhawk',
      company_domain: 'payhawk.com',
      email: 'hannah.brooks@payhawk.com',
      linkedin_url: 'https://www.linkedin.com/in/hannah-brooks-commercial',
      signal_tier: 'crm_target_overlap',
      signal_channel: 'crm_overlap',
      evidence_quote: 'Met onsite at Tobacco Dock Vaults Lounge and reviewed live Elephant compliance workflows.',
      evidence_url: 'https://payhawk.com/news',
      talk_or_booth: 'Vaults Lounge A08 Executive Briefing',
      icp_fit_score: 92,
      status: 'pilot_sent',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Day 1, 11:00 Completed',
      crm_company_id: linkCompany('co_sample_payhawk'),
      crm_contact_id: linkContact('ct_sample_hannah'),
      crm_deal_id: linkDeal('deal_sample_payhawk'),
      source_mode: 'crm_overlap',
      notes: 'Pilot proposal sent 24 hours after London briefing.',
    }),
    buildSeededProspect({
      id: 'evp_se_2',
      event_id: 'evt_saastr_europa_2026',
      full_name: 'Thomas Mercier',
      title: 'VP Sales EMEA',
      company: 'Spendesk',
      company_domain: 'spendesk.com',
      email: 'thomas.mercier@spendesk.com',
      linkedin_url: 'https://www.linkedin.com/in/thomas-mercier-emea',
      signal_tier: 'confirmed_speaker',
      signal_channel: 'speakers',
      evidence_quote: 'Spoke on EMEA Mid-Market to Enterprise Sales Transition at SaaStr Europa London.',
      evidence_url: 'https://www.saastreuropa.com/speakers',
      talk_or_booth: 'Main Stage: Scaling EMEA Sales Rigor',
      icp_fit_score: 93,
      status: 'won',
      assigned_owner: 'Yanez Sondagur',
      coffee_slot: 'Day 1, 16:00 Completed',
      crm_company_id: linkCompany('co_sample_spendesk'),
      crm_contact_id: linkContact('ct_sample_thomas'),
      crm_deal_id: linkDeal('deal_sample_spendesk'),
      notes: 'Converted from SaaStr Europa dinner directly into enterprise proposal and rollout.',
    }),
    buildSeededProspect({
      id: 'evp_se_3',
      event_id: 'evt_saastr_europa_2026',
      full_name: 'Oliver Grant',
      title: 'Chief Revenue Officer',
      company: 'Paddle',
      company_domain: 'paddle.com',
      email: 'oliver.grant@paddle.com',
      linkedin_url: 'https://www.linkedin.com/in/oliver-grant-cro',
      signal_tier: 'confirmed_speaker',
      signal_channel: 'speakers',
      evidence_quote: 'SaaStr Europa London speaker on B2B SaaS billing expansion and net revenue retention.',
      evidence_url: 'https://www.saastreuropa.com/speakers',
      talk_or_booth: 'Revenue Stage Keynote',
      icp_fit_score: 89,
      status: 'met_onsite',
      assigned_owner: 'Vincent Maquis',
      coffee_slot: 'Day 2, 10:30 Completed',
      notes: 'Great onsite discussion on Rainmakers curated playbooks; scheduling technical follow-up.',
    }),
    buildSeededProspect({
      id: 'evp_se_4',
      event_id: 'evt_saastr_europa_2026',
      full_name: 'Priya Nair',
      title: 'VP Revenue Operations',
      company: 'GoCardless',
      company_domain: 'gocardless.com',
      email: 'priya.nair@gocardless.com',
      linkedin_url: 'https://www.linkedin.com/in/priya-nair-revops',
      signal_tier: 'publicly_attending',
      signal_channel: 'social',
      evidence_quote: 'Attended Rain Shoreditch dinner and requested sovereign proof room demo.',
      evidence_url: 'https://www.linkedin.com/posts/saastr-europa-london',
      talk_or_booth: 'Dishoom Shoreditch Founders Dinner',
      icp_fit_score: 87,
      status: 'meeting_booked',
      assigned_owner: 'Tony Walteur',
      coffee_slot: 'Post-event Zoom booked',
      notes: 'Follow-up technical review scheduled for next Tuesday.',
    }),
  ];

  for (const prospect of prospects) {
    queue('event_prospects', prospect.id, prospect);
  }

  // --------------------------------------------------------------------------
  // 3. Seeded Conference Sessions & Stage Collisions
  // --------------------------------------------------------------------------
  const sessions: EventSessionRecord[] = [
    // VivaTech Paris (4 sessions)
    {
      id: 'evsess_vt_1',
      event_id: 'evt_vivatech_paris_2026',
      title: 'Sovereign Enterprise AI in Europe: From Pilots to Governed Scale',
      stage: 'Stage One',
      day_date: '2026-06-17',
      start_time: '13:45',
      end_time: '14:30',
      speaker_names: ['Arthur Mensch'],
      target_companies: ['Mistral AI', 'Alan', 'Qonto'],
      assigned_owner: 'Tony Walteur',
      priority: 'must_attend',
      status: 'planned',
      notes: 'Sit front-left for post-talk speaker exit collision.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evsess_vt_2',
      event_id: 'evt_vivatech_paris_2026',
      title: 'Scaling European FinTech Commercial Engines Beyond 500K Customers',
      stage: 'FinTech Scale Stage',
      day_date: '2026-06-17',
      start_time: '15:15',
      end_time: '15:55',
      speaker_names: ['Alexandre Prot'],
      target_companies: ['Qonto', 'Spendesk', 'Swan'],
      assigned_owner: 'Vincent Maquis',
      priority: 'must_attend',
      status: 'planned',
      notes: 'Escort Qonto leadership straight to Hall 1 - D42 after panel.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evsess_vt_3',
      event_id: 'evt_vivatech_paris_2026',
      title: 'CFO & Procurement Reality Check: What Passes Enterprise Security Review',
      stage: 'Discovery Stage Hall 1',
      day_date: '2026-06-18',
      start_time: '10:30',
      end_time: '11:15',
      speaker_names: ['Thomas Mercier', 'Sophie Viger'],
      target_companies: ['Spendesk', 'Pennylane', 'Pigment'],
      assigned_owner: 'Yanez Sondagur',
      priority: 'high',
      status: 'planned',
      notes: 'Directly aligns with Rain Proof Room and SHA-256 audit narrative.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evsess_vt_4',
      event_id: 'evt_vivatech_paris_2026',
      title: 'European InsurTech & Regulated B2B Growth Playbooks',
      stage: 'Future of Work Stage',
      day_date: '2026-06-18',
      start_time: '14:00',
      end_time: '14:45',
      speaker_names: ['Camille Laurent'],
      target_companies: ['Alan', 'Resilience'],
      assigned_owner: 'Tony Walteur',
      priority: 'high',
      status: 'planned',
      notes: 'Walk with Camille toward VIP dinner venue afterwards.',
      created_at: nowStr,
      updated_at: nowStr,
    },

    // Money20/20 Europe Amsterdam (3 sessions)
    {
      id: 'evsess_m20_1',
      event_id: 'evt_money2020_amsterdam_2026',
      title: 'Enterprise Payments Infrastructure & Cross-Border Compliance',
      stage: 'Main Stage RAI',
      day_date: '2026-06-02',
      start_time: '11:00',
      end_time: '11:45',
      speaker_names: ['Ingo Uytdehaage'],
      target_companies: ['Adyen', 'Mollie'],
      assigned_owner: 'Tony Walteur',
      priority: 'must_attend',
      status: 'planned',
      notes: 'Collect key regulatory soundbites for same-day LinkedIn follow-ups.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evsess_m20_2',
      event_id: 'evt_money2020_amsterdam_2026',
      title: 'Modern Commercial Ops for Multi-Country European FinTechs',
      stage: 'The Exchange Stage',
      day_date: '2026-06-02',
      start_time: '14:15',
      end_time: '15:00',
      speaker_names: ['Koen Koppens', 'Hannah Brooks'],
      target_companies: ['Mollie', 'Payhawk', 'Silverflow'],
      assigned_owner: 'Vincent Maquis',
      priority: 'must_attend',
      status: 'planned',
      notes: 'High overlap with Rain CRM prospects.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evsess_m20_3',
      event_id: 'evt_money2020_amsterdam_2026',
      title: 'KYC, Audit Trails & AI Trust in Regulated Financial Institutions',
      stage: 'Trust & Risk Theater',
      day_date: '2026-06-03',
      start_time: '10:30',
      end_time: '11:15',
      speaker_names: ['Hendrik Vermeer'],
      target_companies: ['Fourthline', 'Silverflow'],
      assigned_owner: 'Yanez Sondagur',
      priority: 'high',
      status: 'planned',
      notes: 'Position Elephant Safety Engine and zero-training warranty.',
      created_at: nowStr,
      updated_at: nowStr,
    },

    // SaaStr Europa London (2 completed sessions)
    {
      id: 'evsess_se_1',
      event_id: 'evt_saastr_europa_2026',
      title: 'Scaling EMEA Sales Rigor from Series B to $100M ARR',
      stage: 'Main Stage Tobacco Dock',
      day_date: '2026-05-12',
      start_time: '11:30',
      end_time: '12:15',
      speaker_names: ['Thomas Mercier'],
      target_companies: ['Spendesk', 'Payhawk'],
      assigned_owner: 'Yanez Sondagur',
      priority: 'must_attend',
      status: 'covered',
      notes: 'Covered live; converted into direct booth walkthrough.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evsess_se_2',
      event_id: 'evt_saastr_europa_2026',
      title: 'High-Velocity Revenue Operations in Regulated B2B Markets',
      stage: 'Revenue Stage',
      day_date: '2026-05-12',
      start_time: '14:30',
      end_time: '15:15',
      speaker_names: ['Oliver Grant', 'Priya Nair'],
      target_companies: ['Paddle', 'GoCardless'],
      assigned_owner: 'Vincent Maquis',
      priority: 'high',
      status: 'covered',
      notes: 'Covered live; invited both panelists to Shoreditch founders dinner.',
      created_at: nowStr,
      updated_at: nowStr,
    },
  ];

  for (const session of sessions) {
    queue('event_sessions', session.id, session);
  }

  // --------------------------------------------------------------------------
  // 4. Seeded VIP Dinners & Private Salons
  // --------------------------------------------------------------------------
  const dinners: EventDinnerRecord[] = [
    // VivaTech Paris (2 VIP dinners)
    {
      id: 'evdin_vt_1',
      event_id: 'evt_vivatech_paris_2026',
      title: 'Rain Founders & European FinTech CRO Dinner at Le Jules Verne',
      venue: 'Le Jules Verne',
      address: 'Avenue Gustave Eiffel, 75007 Paris, France',
      date_time: '2026-06-18T20:00:00+02:00',
      host_owner: 'Tony Walteur',
      max_seats: 12,
      luma_url: 'https://lu.ma/rain-vivatech-jules-verne',
      status: 'confirmed',
      guests: [
        {
          id: 'gst_vt_1',
          name: 'Camille Laurent',
          company: 'Alan',
          title: 'Chief Revenue Officer',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_vt_2',
          name: 'Claire Moreau',
          company: 'Qonto',
          title: 'VP Revenue Operations',
          status: 'confirmed',
          dietary: 'Vegetarian',
        },
        {
          id: 'gst_vt_3',
          name: 'Thomas Mercier',
          company: 'Spendesk',
          title: 'VP Sales EMEA',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_vt_4',
          name: 'Alexandre Prot',
          company: 'Qonto',
          title: 'CEO & Co-Founder',
          status: 'invited',
          dietary: 'None',
        },
        {
          id: 'gst_vt_5',
          name: 'Sophie Viger',
          company: 'Pennylane',
          title: 'VP Enterprise Sales',
          status: 'confirmed',
          dietary: 'Pescatarian',
        },
        {
          id: 'gst_vt_6',
          name: 'Arthur Mensch',
          company: 'Mistral AI',
          title: 'CEO & Co-Founder',
          status: 'waitlist',
          dietary: 'None',
        },
      ],
      notes: 'Chatham House Rule executive salon. No slide decks, one sharp peer question per course.',
      created_at: nowStr,
      updated_at: nowStr,
    },
    {
      id: 'evdin_vt_2',
      event_id: 'evt_vivatech_paris_2026',
      title: 'AI Revenue Leaders Breakfast at Hotel Lutetia',
      venue: 'Hotel Lutetia Salon Saint-Germain',
      address: '45 Boulevard Raspail, 75006 Paris, France',
      date_time: '2026-06-19T08:30:00+02:00',
      host_owner: 'Vincent Maquis',
      max_seats: 10,
      luma_url: 'https://lu.ma/rain-vivatech-lutetia-breakfast',
      status: 'planning',
      guests: [
        {
          id: 'gst_vt_7',
          name: 'Marc-Antoine Lacroix',
          company: 'Swan',
          title: 'Chief Revenue Officer',
          status: 'invited',
          dietary: 'None',
        },
        {
          id: 'gst_vt_8',
          name: 'Eléonore Crespo',
          company: 'Pigment',
          title: 'Co-CEO & Co-Founder',
          status: 'invited',
          dietary: 'Gluten-free',
        },
      ],
      notes: '8:30 AM sharp before Day 3 floor opens. Live 10-minute Rain Proof Room demo at coffee.',
      created_at: nowStr,
      updated_at: nowStr,
    },

    // Money20/20 Europe Amsterdam (1 VIP dinner)
    {
      id: 'evdin_m20_1',
      event_id: 'evt_money2020_amsterdam_2026',
      title: 'Amsterdam Canal House FinTech Executive Dinner',
      venue: 'Restaurant De Kas Private Conservatory',
      address: 'Kamerlingh Onneslaan 3, 1097 DE Amsterdam, Netherlands',
      date_time: '2026-06-02T19:30:00+02:00',
      host_owner: 'Yanez Sondagur',
      max_seats: 10,
      luma_url: 'https://lu.ma/rain-money2020-canal-dinner',
      status: 'confirmed',
      guests: [
        {
          id: 'gst_m20_1',
          name: 'Koen Koppens',
          company: 'Mollie',
          title: 'VP Commercial Operations',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_m20_2',
          name: 'Hannah Brooks',
          company: 'Payhawk',
          title: 'VP Commercial Operations',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_m20_3',
          name: 'Anouk van Dijk',
          company: 'Silverflow',
          title: 'Chief Revenue Officer',
          status: 'invited',
          dietary: 'Vegetarian',
        },
      ],
      notes: 'Seasonal conservatory table reserved for 10 Benelux & European FinTech leaders.',
      created_at: nowStr,
      updated_at: nowStr,
    },

    // SaaStr Europa London (1 completed VIP dinner)
    {
      id: 'evdin_se_1',
      event_id: 'evt_saastr_europa_2026',
      title: 'Rain Founders Post-Keynote Dinner at Dishoom Shoreditch',
      venue: 'Dishoom Shoreditch Private Room',
      address: '7 Boundary St, London E2 7JE, United Kingdom',
      date_time: '2026-05-12T19:30:00+01:00',
      host_owner: 'Tony Walteur',
      max_seats: 10,
      luma_url: 'https://lu.ma/rain-saastr-london-dinner',
      status: 'completed',
      guests: [
        {
          id: 'gst_se_1',
          name: 'Thomas Mercier',
          company: 'Spendesk',
          title: 'VP Sales EMEA',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_se_2',
          name: 'Hannah Brooks',
          company: 'Payhawk',
          title: 'VP Commercial Operations',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_se_3',
          name: 'Oliver Grant',
          company: 'Paddle',
          title: 'Chief Revenue Officer',
          status: 'confirmed',
          dietary: 'None',
        },
        {
          id: 'gst_se_4',
          name: 'Priya Nair',
          company: 'GoCardless',
          title: 'VP Revenue Operations',
          status: 'confirmed',
          dietary: 'Vegetarian',
        },
      ],
      notes: '100% attendance. Produced 1 pilot sent and 1 enterprise rollout conversion.',
      created_at: nowStr,
      updated_at: nowStr,
    },
  ];

  for (const dinner of dinners) {
    queue('event_dinners', dinner.id, dinner);
  }

  await putRecordsIfMissingBatch(d1, tenantId, items);
}

async function ensureEventsSeededOnce(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
  appOrigin?: string,
): Promise<void> {
  const marker = await getMeta(d1, tenantId, '_events_seeded');
  if (marker === 'v1') return;
  await seedEventsWorkspace(d1, tenantId, nowMs, appOrigin);
  await setMeta(d1, tenantId, '_events_seeded', 'v1');
}

// ============================================================================
// Autonomous Attendee Entity Extraction (Deterministic + Bounded Workers AI)
// ============================================================================

export interface ExtractedPersonCandidate {
  full_name: string;
  title: string;
  company: string;
  talk_or_booth: string;
  evidence_quote: string;
  evidence_url: string | null;
  linkedin_url: string | null;
  signal_tier: EventSignalTier;
  signal_channel: string;
}

function isPlausibleHumanName(rawName: string): boolean {
  const cleaned = rawName.replace(/[*_`#[\]()]/g, '').trim();
  if (cleaned.length < 5 || cleaned.length > 52) return false;
  if (/\d/.test(cleaned)) return false;

  const lower = cleaned.toLowerCase();
  if (JUNK_NAME_PHRASES.has(lower)) return false;

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;

  for (const w of words) {
    const bare = w.toLowerCase().replace(/^['’-]+|['’-]+$/g, '');
    if (!bare || JUNK_SINGLE_TOKENS.has(bare)) return false;
    // Allow noble particles in middle position (de, van, von, di, la, du)
    if (
      words.length >= 3 &&
      /^(?:de|du|la|le|van|von|der|den|di|da|dos|del)$/i.test(w)
    ) {
      continue;
    }
    if (!/^\p{Lu}[\p{L}'’.-]{1,22}$/u.test(w)) {
      return false;
    }
  }
  return true;
}

function cleanExtractedCompany(raw: string): string {
  return stripAiDashes(
    raw
      .replace(/\|?\s*LinkedIn.*$/i, '')
      .replace(/\s*\((?:formerly|ex-).*$/i, '')
      .replace(/^[@atof\s]+/i, (match) =>
        /^(?:at|of|@)\s+/i.test(match) ? '' : match,
      )
      .replace(/[.;:!?]+$/, '')
      .trim(),
  ).slice(0, 72);
}

function cleanExtractedTitle(raw: string): string {
  return stripAiDashes(
    raw
      .replace(/^[-:|•·*\s]+/, '')
      .replace(/[-:|•·*\s]+$/, '')
      .trim(),
  ).slice(0, 100);
}

/**
 * Deterministic multi-pattern entity parser extracting real named speakers, sponsors,
 * hosts, and attendees from search result titles, snippets, and fetched Markdown pages.
 */
export function extractPeopleFromWebContent(opts: {
  items: readonly {
    title: string;
    snippet: string;
    url: string;
    text?: string;
    signal_tier: EventSignalTier;
    signal_channel: string;
  }[];
  eventName: string;
}): ExtractedPersonCandidate[] {
  const candidates: ExtractedPersonCandidate[] = [];
  const seen = new Set<string>();
  const eventNameLower = opts.eventName.toLowerCase();

  const tryPush = (raw: {
    name: string;
    title: string;
    company: string;
    talkOrBooth: string;
    quote: string;
    url: string;
    signalTier: EventSignalTier;
    signalChannel: string;
  }) => {
    const fullName = raw.name.replace(/[*_`#[\]()]/g, '').replace(/\s+/g, ' ').trim();
    const title = cleanExtractedTitle(raw.title);
    const company = cleanExtractedCompany(raw.company);

    if (!isPlausibleHumanName(fullName)) return;
    if (!title || title.length < 2 || !ROLE_SIGNAL_RE.test(title)) return;
    if (/\b(?:french president|prime minister|us president)\b/i.test(`${title} ${company}`)) return;
    if (!company || company.length < 2 || company.length > 68) return;
    if (company.toLowerCase() === eventNameLower) return;
    if (/^(?:stage|hall|keynote|panel|session|paris|london|amsterdam|linkedin|vivatech)$/i.test(company)) {
      return;
    }

    const key = normalizePersonKey(fullName, company);
    if (seen.has(key)) return;
    seen.add(key);

    const isLinkedinUrl = /linkedin\.com\/in\/[a-z0-9_-]+/i.test(raw.url);
    candidates.push({
      full_name: fullName,
      title,
      company,
      talk_or_booth: stripAiDashes(raw.talkOrBooth).slice(0, 140),
      evidence_quote: stripAiDashes(raw.quote).slice(0, 280),
      evidence_url: isSafePublicWebUrl(raw.url) ? raw.url : null,
      linkedin_url: isLinkedinUrl && isSafePublicWebUrl(raw.url) ? raw.url : null,
      signal_tier: raw.signalTier,
      signal_channel: raw.signalChannel,
    });
  };

  // Unicode-aware name pattern (supports Jean-Charles, Eléonore, Céline, O'Connor, van Dijk)
  const NAME_PART = String.raw`(?:\p{Lu}[\p{L}'’-]{1,22}(?:\s+(?:(?:de|du|la|le|van|von|der|den|di|da)\s+)?\p{Lu}[\p{L}'’-]{1,22}){1,2})`;

  const patternLinkedInTitle = new RegExp(
    `^(${NAME_PART})\\s*[-|·•]\\s*([^|\\-•·]{2,90}?)\\s*(?:[-|·•]|\\bat\\b|@)\\s*([^|\\-•·]{2,64}?)(?:\\s*\\|\\s*LinkedIn)?$`,
    'u',
  );
  const patternCommaAt = new RegExp(
    `(${NAME_PART})\\s*,\\s*([^,.()\n;]{2,80}?)\\s+(?:at|of|@)\\s+([A-Z0-9][^,.;()\n|]{1,56})`,
    'gu',
  );
  const patternTripleComma = new RegExp(
    `(${NAME_PART})\\s*,\\s*([^,.()\n;]{2,70}?)\\s*,\\s*([A-Z0-9][^,.;()\n|]{1,56})`,
    'gu',
  );
  const patternParens = new RegExp(
    `(${NAME_PART})\\s*\\(([^()]{2,75}?)(?:\\s+(?:at|of|@)\\s+|\\s*,\\s*)([^()]{2,56})\\)`,
    'gu',
  );
  const patternPipeOrBullet = new RegExp(
    `(?:^|\\n)\\s*(?:[-*•]\\s*)?(?:\\*\\*)?(${NAME_PART})(?:\\*\\*)?\\s*(?:[|·•]|\\s+-\\s+)\\s*([^|\\n]{2,80}?)\\s*(?:[|·•]|\\s+-\\s+|\\s+(?:at|@)\\s+)\\s*([^|\\n]{2,60})`,
    'gmu',
  );
  const patternHeadingNextLine = new RegExp(
    `(?:^|\\n)#{2,4}\\s+(?:\\*\\*)?(${NAME_PART})(?:\\*\\*)?\\s*\\n+\\s*(?:\\*\\*)?([^\\n,|]{2,75}?)(?:\\s*,\\s*|\\s+(?:at|of|@)\\s+|\\s*[-|·]\\s*)([^\\n|]{2,60})`,
    'gmu',
  );
  const patternTwoLineCard = new RegExp(
    `(?:^|\\n)\\s*(${NAME_PART})\\s*\\n\\s*([^\\n|·•]{2,70}?)\\s*[·•|]\\s*([A-Z0-9][^\\n|·•]{1,56})`,
    'gmu',
  );

  for (const item of opts.items) {
    const cleanTitle = item.title.replace(/\u2014|\u2013/g, '-').replace(/\*\*|__/g, '').trim();
    const cleanSnippet = item.snippet.replace(/\u2014|\u2013/g, '-').replace(/\*\*|__/g, '').trim();
    const cleanBody = (item.text ?? '')
      .replace(/\u2014|\u2013/g, '-')
      .replace(/\*\*|__/g, '')
      .slice(0, 14_000);

    // 1. LinkedIn / profile page title match
    const liMatch = patternLinkedInTitle.exec(cleanTitle);
    if (liMatch?.[1] && liMatch[2] && liMatch[3]) {
      tryPush({
        name: liMatch[1],
        title: liMatch[2],
        company: liMatch[3],
        talkOrBooth: cleanTitle,
        quote: cleanSnippet || cleanTitle,
        url: item.url,
        signalTier: item.signal_tier,
        signalChannel: item.signal_channel,
      });
    }

    const surfaces = [cleanTitle, cleanSnippet, cleanBody].filter((s) => s.length > 0);
    for (const surface of surfaces) {
      // 2. Markdown heading followed by "Title, Company" or "Title at Company"
      for (const m of surface.matchAll(patternHeadingNextLine)) {
        if (m[1] && m[2] && m[3]) {
          tryPush({
            name: m[1],
            title: m[2],
            company: m[3],
            talkOrBooth: cleanTitle || `${opts.eventName} lineup`,
            quote: m[0].replace(/\s+/g, ' ').trim(),
            url: item.url,
            signalTier: item.signal_tier,
            signalChannel: item.signal_channel,
          });
        }
      }

      // 2b. Two-line speaker card ("Alexandr Wang\nFounder & CEO · Scale AI")
      for (const m of surface.matchAll(patternTwoLineCard)) {
        if (m[1] && m[2] && m[3]) {
          tryPush({
            name: m[1],
            title: m[2],
            company: m[3],
            talkOrBooth: cleanTitle || `${opts.eventName} speaker`,
            quote: m[0].replace(/\s+/g, ' ').trim(),
            url: item.url,
            signalTier: item.signal_tier,
            signalChannel: item.signal_channel,
          });
        }
      }

      // 3. Pipe / bullet / dash list rows ("- **Name** | Title | Company")
      for (const m of surface.matchAll(patternPipeOrBullet)) {
        if (m[1] && m[2] && m[3]) {
          tryPush({
            name: m[1],
            title: m[2],
            company: m[3],
            talkOrBooth: cleanTitle || `${opts.eventName} listing`,
            quote: m[0].replace(/\s+/g, ' ').trim(),
            url: item.url,
            signalTier: item.signal_tier,
            signalChannel: item.signal_channel,
          });
        }
      }

      // 4. Parenthesized ("Name (Title at Company)")
      for (const m of surface.matchAll(patternParens)) {
        if (m[1] && m[2] && m[3]) {
          tryPush({
            name: m[1],
            title: m[2],
            company: m[3],
            talkOrBooth: cleanTitle || `${opts.eventName} listing`,
            quote: m[0].replace(/\s+/g, ' ').trim(),
            url: item.url,
            signalTier: item.signal_tier,
            signalChannel: item.signal_channel,
          });
        }
      }

      // 5. "Name, Title at Company"
      for (const m of surface.matchAll(patternCommaAt)) {
        if (m[1] && m[2] && m[3]) {
          tryPush({
            name: m[1],
            title: m[2],
            company: m[3],
            talkOrBooth: cleanTitle || `${opts.eventName} speaker`,
            quote: m[0].replace(/\s+/g, ' ').trim(),
            url: item.url,
            signalTier: item.signal_tier,
            signalChannel: item.signal_channel,
          });
        }
      }

      // 6. "Name, Title, Company"
      for (const m of surface.matchAll(patternTripleComma)) {
        if (m[1] && m[2] && m[3]) {
          tryPush({
            name: m[1],
            title: m[2],
            company: m[3],
            talkOrBooth: cleanTitle || `${opts.eventName} speaker`,
            quote: m[0].replace(/\s+/g, ' ').trim(),
            url: item.url,
            signalTier: item.signal_tier,
            signalChannel: item.signal_channel,
          });
        }
      }
    }
  }

  return candidates;
}

/**
 * Bounded Cloudflare Workers AI structured extraction helper (<= 6000ms Promise.race,
 * max_tokens 750, inside try/catch) to augment deterministic parsing with complex web text.
 */
async function extractPeopleWithWorkersAi(opts: {
  workersAi?: WorkersAiRunner | undefined;
  eventName: string;
  excerpts: readonly { url: string; channel: string; signal_tier: EventSignalTier; text: string }[];
}): Promise<ExtractedPersonCandidate[]> {
  if (!opts.workersAi || opts.excerpts.length === 0) return [];

  const combinedInput = opts.excerpts
    .slice(0, 8)
    .map((ex, i) => `[Source ${i + 1} | ${ex.channel} | ${ex.url}]\n${ex.text.slice(0, 700)}`)
    .join('\n\n')
    .slice(0, 5200);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw = await Promise.race([
      opts.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
        messages: [
          {
            role: 'system',
            content:
              'Extract ONLY real named business executives or speakers explicitly mentioned in the provided conference sources. Return STRICT JSON array of objects with keys: full_name, title, company, talk_or_booth, evidence_quote, source_index (1-based integer). Never invent names. Never use em dashes. Return JSON array only.',
          },
          {
            role: 'user',
            content: `Event: ${opts.eventName}\n\n${combinedInput}`,
          },
        ],
        max_tokens: 750,
        temperature: 0.15,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Workers AI event extraction timed out')), 6000);
      }),
    ]);

    const text = extractWorkersAiText(raw).trim();
    const arrayMatch = /\[[\s\S]*\]/.exec(text);
    if (!arrayMatch?.[0]) return [];

    const parsed = JSON.parse(arrayMatch[0]) as unknown;
    if (!Array.isArray(parsed)) return [];

    const out: ExtractedPersonCandidate[] = [];
    for (const row of parsed.slice(0, 20)) {
      if (!row || typeof row !== 'object') continue;
      const obj = row as Record<string, unknown>;
      const fullName = typeof obj.full_name === 'string' ? stripAiDashes(obj.full_name) : '';
      const title = typeof obj.title === 'string' ? cleanExtractedTitle(obj.title) : '';
      const company = typeof obj.company === 'string' ? cleanExtractedCompany(obj.company) : '';
      if (!isPlausibleHumanName(fullName) || !title || !company) continue;

      const srcIdx =
        typeof obj.source_index === 'number' && Number.isInteger(obj.source_index)
          ? obj.source_index - 1
          : 0;
      const source = opts.excerpts[Math.max(0, Math.min(opts.excerpts.length - 1, srcIdx))] ?? opts.excerpts[0]!;
      const talk =
        typeof obj.talk_or_booth === 'string' && obj.talk_or_booth.trim()
          ? stripAiDashes(obj.talk_or_booth).slice(0, 140)
          : `${opts.eventName} extracted mention`;
      const quote =
        typeof obj.evidence_quote === 'string' && obj.evidence_quote.trim()
          ? stripAiDashes(obj.evidence_quote).slice(0, 280)
          : `${fullName}, ${title} at ${company}, cited in ${opts.eventName} discovery.`;

      const isLi = /linkedin\.com\/in\/[a-z0-9_-]+/i.test(source.url);
      out.push({
        full_name: fullName,
        title,
        company,
        talk_or_booth: talk,
        evidence_quote: quote,
        evidence_url: isSafePublicWebUrl(source.url) ? source.url : null,
        linkedin_url: isLi && isSafePublicWebUrl(source.url) ? source.url : null,
        signal_tier: source.signal_tier,
        signal_channel: source.channel,
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function extractSideEventsFromResults(
  results: readonly MonidSearchResultItem[],
): EventSideEvent[] {
  const out: EventSideEvent[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    if (!isSafePublicWebUrl(r.url)) continue;
    const lowerUrl = r.url.toLowerCase();
    const isSideHost =
      lowerUrl.includes('lu.ma/') ||
      lowerUrl.includes('eventbrite.') ||
      /mixer|dinner|breakfast|reception|afterparty|salon|roundtable|vip/i.test(
        `${r.title} ${r.snippet}`,
      );
    if (!isSideHost) continue;
    const canon = canonicalizeWebUrl(r.url);
    if (seen.has(canon)) continue;
    seen.add(canon);

    const hostMatch = /(?:hosted by|by)\s+([A-Z][^.,|]{2,45})/i.exec(`${r.title} ${r.snippet}`);
    out.push({
      title: stripAiDashes(r.title || r.site_name || 'Event Side Gathering').slice(0, 140),
      url: r.url,
      host: stripAiDashes(hostMatch?.[1] ?? r.site_name ?? 'Community Host').slice(0, 80),
      snippet: stripAiDashes(r.snippet || '').slice(0, 240),
    });
  }
  return out;
}

// ============================================================================
// ROI Calculation Engine
// ============================================================================

/** Computes real closed-loop Event ROI attribution across prospects, sessions, and CRM deals. */
export function computeEventRoi(
  event: EventRecord,
  prospects: readonly EventProspectRecord[],
  sessions: readonly EventSessionRecord[],
  allDeals: readonly DealRecord[],
): EventRoiSummary {
  const activeProspects = prospects.filter((p) => p.status !== 'archived');
  const prospectsDiscovered = activeProspects.length;
  const highFitCount = activeProspects.filter((p) => p.icp_fit_score >= 80).length;
  const promotedToCrm = activeProspects.filter(
    (p) => Boolean(p.crm_company_id || p.crm_contact_id),
  ).length;

  const outreachStatuses = new Set<EventProspectStatus>([
    'outreach_queued',
    'meeting_booked',
    'met_onsite',
    'pilot_sent',
    'won',
  ]);
  const meetingStatuses = new Set<EventProspectStatus>([
    'meeting_booked',
    'met_onsite',
    'pilot_sent',
    'won',
  ]);
  const onsiteStatuses = new Set<EventProspectStatus>(['met_onsite', 'pilot_sent', 'won']);
  const pilotStatuses = new Set<EventProspectStatus>(['pilot_sent', 'won']);

  const outreachQueued = activeProspects.filter((p) => outreachStatuses.has(p.status)).length;
  const meetingsBooked = activeProspects.filter((p) => meetingStatuses.has(p.status)).length;
  const metOnsite = activeProspects.filter((p) => onsiteStatuses.has(p.status)).length;
  const pilotsSent = activeProspects.filter((p) => pilotStatuses.has(p.status)).length;

  // Deduplicated CRM deal attribution (by explicit crm_deal_id or engaged company match)
  const dealsById = new Map(allDeals.map((d) => [d.id, d]));
  const influencedDeals = new Map<string, DealRecord>();

  for (const p of activeProspects) {
    if (p.crm_deal_id) {
      const direct = dealsById.get(p.crm_deal_id);
      if (direct && direct.stage !== 'lost') {
        influencedDeals.set(direct.id, direct);
      }
    } else if (p.crm_company_id && outreachStatuses.has(p.status)) {
      for (const d of allDeals) {
        if (d.company_id === p.crm_company_id && d.stage !== 'lost') {
          influencedDeals.set(d.id, d);
        }
      }
    }
  }

  let dealsInfluencedMinor = 0;
  let signedRevenueMinor = 0;
  for (const deal of influencedDeals.values()) {
    const amount = Number.isFinite(deal.amount_minor) ? Math.max(0, deal.amount_minor) : 0;
    dealsInfluencedMinor += amount;
    if (deal.stage === 'won') {
      signedRevenueMinor += amount;
    }
  }

  const costPerMeetingMinor =
    meetingsBooked > 0 ? Math.round(event.budget_minor / meetingsBooked) : 0;
  const roiMultiple =
    event.budget_minor > 0
      ? Number((dealsInfluencedMinor / event.budget_minor).toFixed(2))
      : 0;
  const slaPacePct =
    event.meetings_target > 0
      ? Math.min(200, Math.round((meetingsBooked / event.meetings_target) * 100))
      : 0;

  const channelBreakdown: Record<string, number> = {
    confirmed_speaker: 0,
    sponsor_exhibitor: 0,
    publicly_attending: 0,
    side_event_host: 0,
    prior_alumni: 0,
    crm_target_overlap: 0,
  };
  for (const p of activeProspects) {
    channelBreakdown[p.signal_tier] = (channelBreakdown[p.signal_tier] ?? 0) + 1;
  }

  const ownerNames = new Set<string>(event.owners);
  for (const p of activeProspects) {
    if (p.assigned_owner.trim()) ownerNames.add(p.assigned_owner.trim());
  }
  for (const s of sessions) {
    if (s.assigned_owner.trim()) ownerNames.add(s.assigned_owner.trim());
  }

  const founderLeaderboard = [...ownerNames]
    .map((owner) => {
      const assigned = activeProspects.filter((p) => p.assigned_owner === owner).length;
      const booked = activeProspects.filter(
        (p) => p.assigned_owner === owner && meetingStatuses.has(p.status),
      ).length;
      const sessionsCovered = sessions.filter(
        (s) => s.assigned_owner === owner && s.status === 'covered',
      ).length;
      return {
        owner,
        assigned,
        meetings_booked: booked,
        sessions_covered: sessionsCovered,
      };
    })
    .sort(
      (a, b) =>
        b.meetings_booked - a.meetings_booked ||
        b.sessions_covered - a.sessions_covered ||
        a.owner.localeCompare(b.owner),
    );

  return {
    event_id: event.id,
    budget_minor: event.budget_minor,
    prospects_discovered: prospectsDiscovered,
    high_fit_count: highFitCount,
    promoted_to_crm: promotedToCrm,
    outreach_queued: outreachQueued,
    meetings_target: event.meetings_target,
    meetings_booked: meetingsBooked,
    met_onsite: metOnsite,
    pilots_sent: pilotsSent,
    deals_influenced_minor: dealsInfluencedMinor,
    signed_revenue_minor: signedRevenueMinor,
    cost_per_meeting_minor: costPerMeetingMinor,
    roi_multiple: roiMultiple,
    sla_pace_pct: slaPacePct,
    channel_breakdown: channelBreakdown,
    founder_leaderboard: founderLeaderboard,
  };
}

// ============================================================================
// Outreach Draft Composition (Zero Em Dashes, Anti-AI-Tell Verified)
// ============================================================================

function composeEventOutreachCopy(opts: {
  event: EventRecord;
  prospect: EventProspectRecord;
  phase: 'pre_event' | 'onsite' | 'post_event';
  channel: 'email' | 'linkedin';
  bookingUrl: string;
  senderName: string;
}): { subject: string; body: string } {
  const firstName = opts.prospect.full_name.trim().split(/\s+/)[0] || 'there';
  const company = stripAiDashes(opts.prospect.company);
  const eventName = stripAiDashes(opts.event.name);
  const city = stripAiDashes(opts.event.city || 'the event');
  const booth = stripAiDashes(opts.event.booth_number || 'the founder lounge');
  const sender = stripAiDashes(opts.senderName || 'Tony Walteur');
  const rawHook = opts.prospect.talk_or_booth.trim() || opts.prospect.evidence_quote.trim();
  const hook = stripAiDashes(rawHook).replace(/\.$/, '').slice(0, 96);

  if (opts.channel === 'linkedin') {
    if (opts.phase === 'onsite') {
      return {
        subject: '',
        body: stripAiDashes(
          `Hi ${firstName}, saw you are at ${eventName} (${hook}). We are hosting quick 15 minute Rain proof room demos near ${booth} today. Open to grabbing a coffee between sessions? ${opts.bookingUrl}`,
        ),
      };
    }
    if (opts.phase === 'post_event') {
      return {
        subject: '',
        body: stripAiDashes(
          `Hi ${firstName}, great crossing paths around ${eventName} (${hook}). Putting together a short sovereign proof room recap for ${company} on human-approved outbound governance. Worth a 15 minute look next week? ${opts.bookingUrl}`,
        ),
      };
    }
    return {
      subject: '',
      body: stripAiDashes(
        `Hi ${firstName}, saw your ${eventName} note (${hook}). Our founders will be in ${city} at ${booth} meeting European revenue teams from companies like ${company}. Open to a quick 15 minute coffee? ${opts.bookingUrl}`,
      ),
    };
  }

  // Email channel (concise <= 115 words, zero em dashes, zero AI cliches)
  if (opts.phase === 'onsite') {
    return {
      subject: `${eventName} coffee near ${booth}`,
      body: stripAiDashes(
        `Hi ${firstName},\n\nNoticed your ${eventName} schedule (${hook}). Our founders are on the floor in ${city} near ${booth} today.\n\nWe built Rain and Elephant so European revenue teams ship verified buyer proof rooms and human-approved outreach without burning domain trust.\n\nIf you have 15 minutes between sessions for a quick coffee, pick any open slot here: ${opts.bookingUrl}\n\nBest, ${sender}`,
      ),
    };
  }

  if (opts.phase === 'post_event') {
    return {
      subject: `${company} follow-up after ${eventName}`,
      body: stripAiDashes(
        `Hi ${firstName},\n\nFollowing up after ${eventName} in ${city}, especially given your focus around ${hook}.\n\nSeveral teams we met on the floor asked how Rain cuts enterprise security review cycles using private proof rooms and auditable outreach approvals. Happy to walk through a 15 minute setup tailored to ${company}.\n\nDirect calendar link if useful next week: ${opts.bookingUrl}\n\nBest, ${sender}`,
      ),
    };
  }

  return {
    subject: `${company} at ${eventName} in ${city}`,
    body: stripAiDashes(
      `Hi ${firstName},\n\nSaw your upcoming ${eventName} presence (${hook}). Our founders are heading to ${city} and hosting a small executive booth at ${booth}.\n\nWe work with European revenue leaders to pair cited account research with human-approved outreach and live customer proof rooms.\n\nOpen to a 15 minute coffee while we are both in ${city}? Direct calendar link: ${opts.bookingUrl}\n\nBest, ${sender}`,
    ),
  };
}

// ============================================================================
// Proof Room Builder (Published `studio_landings` at `/p/event-<slug>`)
// ============================================================================

function buildEventProofRoomRecord(opts: {
  existing: StudioLandingRecord | null;
  event: EventRecord;
  slug: string;
  theme: StudioLandingTheme;
  bookingSlug: string;
  videoId: string | null;
  videoTitle: string | null;
  ownerUserId: string;
  nowStr: string;
}): StudioLandingRecord {
  const { event, slug, theme, bookingSlug, nowStr } = opts;
  const eventTitle = stripAiDashes(event.name);
  const cityLabel = [event.city, event.country].filter(Boolean).join(', ');
  const dateRange =
    event.start_date && event.end_date
      ? `${event.start_date} to ${event.end_date}`
      : event.start_date || '2026';

  const sections: StudioLandingSection[] = [
    {
      id: `sec_${slug}_narrative`,
      kind: 'narrative',
      enabled: true,
      title: `Meet Rain and Elephant at ${eventTitle}`,
      subtitle: `Live founder briefings in ${cityLabel || 'Europe'} (${dateRange}) at ${event.booth_number || 'our private executive lounge'}.`,
      items: [
        {
          heading: 'Verified buyer proof instead of noisy outbound',
          body: 'Inspect how European revenue teams combine cited live web intelligence, human-approved SHA-256 outreach, and sovereign proof rooms.',
          tag: '01 · Verified GTM',
        },
        {
          heading: '15-minute live founder briefings on the floor',
          body: `Meet Tony Walteur, Vincent Maquis, and Yanez Sondagur at ${event.booth_number || event.venue} for a tailored walkthrough built around your buying committee.`,
          tag: '02 · Onsite Access',
        },
        {
          heading: 'Curated executive dinners and peer roundtables',
          body: 'Request a seat at our private Chatham House Rule dinners with European FinTech and SaaS CROs, VPs of Sales, and RevOps leaders.',
          tag: '03 · Founders Salon',
        },
      ],
    },
    {
      id: `sec_${slug}_proof`,
      kind: 'proof_grid',
      enabled: true,
      title: 'Why regulated European teams run on Rain',
      subtitle: 'Built from day one for GDPR discipline, verifiable provenance, and human approval.',
      items: [
        {
          heading: 'Zero Unapproved Sends',
          body: 'Every outbound email and LinkedIn draft passes the V3 Anti-AI-Tell Firewall and receives a cryptographic SHA-256 human approval hash.',
          tag: 'Verified',
        },
        {
          heading: 'Live Account & Event Intelligence',
          body: 'Real-time speaker, sponsor, and buying committee discovery with verbatim source URLs and confidence scoring.',
          tag: 'Provenance',
        },
        {
          heading: '14-Day Security & Procurement Readiness',
          body: 'Pre-packaged EU data flow documentation, zero-training guarantees, and instant audit receipt exports.',
          tag: 'EU Ready',
        },
      ],
    },
  ];

  if (opts.videoId) {
    sections.push({
      id: `sec_${slug}_video`,
      kind: 'video_reel',
      enabled: true,
      title: opts.videoTitle || `${eventTitle} Executive Preview Film`,
      subtitle: 'Two-minute briefing before we meet onsite.',
      items: [
        {
          heading: '00:00 Sovereign proof rooms & live buying signals',
          body: 'See how Rain turns event collisions into qualified pipeline within 48 hours.',
          tag: 'Chapter 01',
        },
      ],
    });
  }

  sections.push(
    {
      id: `sec_${slug}_booking`,
      kind: 'booking_embed',
      enabled: true,
      title: `Reserve a 15-minute coffee at ${eventTitle}`,
      subtitle: `Pick an open founder slot directly in ${event.city || 'the event'} or right after the conference.`,
      items: [
        {
          heading: `${eventTitle} Founder Briefing (${event.booth_number || 'VIP Lounge'})`,
          body: 'Direct round-robin booking with Tony, Vincent, or Yanez. Instant calendar confirmation.',
          tag: 'Elephant Booking',
        },
      ],
    },
    {
      id: `sec_${slug}_faq`,
      kind: 'faq',
      enabled: true,
      title: 'Event briefing FAQ',
      subtitle: 'Quick answers before booking a table or coffee slot.',
      items: [
        {
          heading: `Where can we meet at ${eventTitle}?`,
          body: `Find us at ${event.booth_number || 'the executive lounge'} inside ${event.venue || event.city}, or book a nearby coffee slot directly above.`,
        },
        {
          heading: 'Will we see a generic slide deck?',
          body: 'No. We prepare a live buying-committee and proof-room brief tailored to your company before you sit down.',
        },
      ],
    },
    {
      id: `sec_${slug}_lead`,
      kind: 'lead_form',
      enabled: true,
      title: `Request the ${eventTitle} Executive Dossier or Dinner Seat`,
      subtitle: 'Leave your work email to receive our event briefing pack and private dinner availability.',
      items: [],
    },
  );

  return {
    id: opts.existing?.id ?? newPrefixedId('land'),
    slug,
    title: `${eventTitle} Proof Room | Rain & Elephant`,
    target_company: eventTitle,
    target_persona: event.target_personas.slice(0, 3).join(', ') || 'Revenue & GTM Leaders',
    status: 'published',
    theme,
    eyebrow: `RAIN FIELD BRIEFING · ${event.city.toUpperCase() || 'EUROPE'} · ${dateRange}`,
    headline: `Meet Rain at ${eventTitle}: verified GTM execution for European revenue teams.`,
    subheadline: `Book a 15-minute founder briefing at ${event.booth_number || event.venue || eventTitle} or request a seat at our private executive dinner.`,
    cta_primary_label: `Book ${event.city || 'Onsite'} Coffee Slot`,
    cta_primary_href: `/book/${bookingSlug}`,
    metrics: [
      {
        label: 'Event Dates',
        value: dateRange,
        detail: `${event.venue || event.city} (${event.booth_number || 'Executive Lounge'})`,
      },
      {
        label: 'Target Briefings',
        value: `${event.meetings_target} Slots`,
        detail: '15-minute live founder walkthroughs tailored to your target accounts.',
      },
      {
        label: 'Governance Standard',
        value: '100% Cited',
        detail: 'Zero unapproved outbound sends, SHA-256 receipts, and EU GDPR controls.',
      },
    ],
    sections,
    embeds: {
      video_id: opts.videoId,
      video_title: opts.videoTitle,
      booking_slug: bookingSlug,
      envelope_token: null,
      envelope_title: null,
      lead_capture_enabled: true,
    },
    generated_by_model: 'Rain Event Proof Room Engine',
    views_count: opts.existing?.views_count ?? 0,
    leads_count: opts.existing?.leads_count ?? 0,
    owner_user_id: opts.existing?.owner_user_id ?? opts.ownerUserId,
    created_at: opts.existing?.created_at ?? nowStr,
    updated_at: nowStr,
    published_at: opts.existing?.published_at ?? nowStr,
  };
}

// ============================================================================
// Main Route Dispatcher: `/web-intel/*` and `/events/*`
// ============================================================================

export async function handleEventsAndWebIntelRoute(
  params: HandleEventsAndWebIntelRouteParams,
): Promise<Response | null> {
  const { c, d1, tenantId, user, method, path, nowMs, workersAi, monidApiKey, fetcher } = params;
  const nowStr = nowIso(nowMs);
  const origin = (params.appOrigin?.trim() || DEFAULT_ELEPHANT_ORIGIN).replace(/\/+$/, '');
  const segs = path.split('/').filter(Boolean);
  const head = segs[0] ?? '';

  if (head !== 'web-intel' && head !== 'events') {
    return null;
  }

  try {
    // ========================================================================
    // A. Web Intelligence Routes (`/web-intel/*`)
    // ========================================================================
    if (head === 'web-intel') {
      // GET /web-intel/status
      if (segs.length === 2 && segs[1] === 'status' && method === 'GET') {
        const status = await getMonidStatus({
          d1,
          tenantId,
          monidApiKey,
          nowMs,
          fetcher,
        });
        return jsonRes(status);
      }

      // POST /web-intel/search
      if (segs.length === 2 && segs[1] === 'search' && method === 'POST') {
        const gov = await enforceAiGovernance({
          d1,
          tenantId,
          user,
          feature: 'web_intel',
          estimatedMicrocents: 1500,
          nowMs,
          action: 'web_intel.search',
        });

        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

        const primaryQuery = typeof body.query === 'string' ? body.query.trim() : '';
        const phrasingList = Array.isArray(body.phrasings)
          ? body.phrasings.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
          : [];
        const rawQueries = Array.isArray(body.queries)
          ? body.queries.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
          : primaryQuery
            ? [primaryQuery, ...phrasingList]
            : phrasingList;

        if (rawQueries.length === 0) {
          return errorRes(
            400,
            'validation_error',
            'Provide at least one search phrasing in `query` or `queries[]`.',
          );
        }

        const validDomainTypes = new Set<MonidDomainType>([
          'web',
          'news',
          'research_paper',
          'all',
          'blogs',
          'social',
          'academic',
          'government',
        ]);
        const domainType: MonidDomainType =
          typeof body.domain_type === 'string' &&
          validDomainTypes.has(body.domain_type as MonidDomainType)
            ? (body.domain_type as MonidDomainType)
            : 'web';

        const fetchTopUrls =
          typeof body.fetch_top_urls === 'number' && Number.isFinite(body.fetch_top_urls)
            ? Math.max(0, Math.min(5, Math.floor(body.fetch_top_urls)))
            : 0;
        const bypassCache = body.bypass_cache === true;

        const searchRes = await monidMultiSearch({
          d1,
          tenantId,
          monidApiKey,
          queries: rawQueries,
          domainType,
          fetchTopUrls,
          bypassCache,
          nowMs,
          fetcher,
        });

        await recordAiSpend({
          d1,
          tenantId,
          user,
          microcents: Math.max(500, Math.round(searchRes.cost_usd * 1_000_000)),
          action: 'web_intel.search',
          nowMs,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'web_intel.search_executed',
          actorId: user.email,
          entityType: 'web_intel',
          entityId: 'monid_search',
          payload: {
            mode: searchRes.mode,
            query_count: searchRes.queries_executed.length,
            results_count: searchRes.results.length,
            fetched_pages: searchRes.fetched_pages.length,
            cached_hits: searchRes.cached_hits,
            cost_usd: searchRes.cost_usd,
          },
          createdAt: nowStr,
        });

        const pageTextByUrl = new Map<string, string>();
        for (const page of searchRes.fetched_pages) {
          if (page.text) {
            pageTextByUrl.set(page.url, page.text.slice(0, 1200));
            pageTextByUrl.set(page.final_url, page.text.slice(0, 1200));
          }
        }
        const resultsWithMarkdown = searchRes.results.map((item) => ({
          ...item,
          markdown_excerpt:
            pageTextByUrl.get(item.url) ?? pageTextByUrl.get(item.canonical_url) ?? null,
        }));

        return attachQuotaWarningHeader(
          jsonRes({
            ...searchRes,
            query: primaryQuery || rawQueries[0] || '',
            results: resultsWithMarkdown,
          }),
          gov.warningHeader,
        );
      }

      // POST /web-intel/discover-tools
      if (segs.length === 2 && segs[1] === 'discover-tools' && method === 'POST') {
        const gov = await enforceAiGovernance({
          d1,
          tenantId,
          user,
          feature: 'web_intel',
          estimatedMicrocents: 1000,
          nowMs,
          action: 'web_intel.discover_tools',
        });

        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');
        const query = typeof body.query === 'string' ? body.query.trim() : '';
        if (!query) {
          return errorRes(400, 'validation_error', '`query` is required to discover Monid tools.');
        }
        const freeOnly = body.free_only !== false;
        const limit =
          typeof body.limit === 'number' && Number.isFinite(body.limit)
            ? Math.max(1, Math.min(25, Math.floor(body.limit)))
            : 10;

        const discovered = await monidDiscoverTools({
          d1,
          tenantId,
          monidApiKey,
          query,
          freeOnly,
          limit,
          bypassCache: body.bypass_cache === true,
          nowMs,
          fetcher,
        });

        await recordAiSpend({
          d1,
          tenantId,
          user,
          microcents: 500,
          action: 'web_intel.discover_tools',
          nowMs,
        });

        return attachQuotaWarningHeader(jsonRes(discovered), gov.warningHeader);
      }

      return null;
    }

    // ========================================================================
    // B. Event Planning & Autonomous Discovery Routes (`/events/*`)
    // ========================================================================
    await ensureEventsSeededOnce(d1, tenantId, nowMs, origin);

    // 1. GET /events
    if (segs.length === 1 && method === 'GET') {
      const [events, allProspects, allSessions, allDinners, allDeals] = await Promise.all([
        listRecords<EventRecord>(d1, tenantId, 'events'),
        listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects'),
        listRecords<EventSessionRecord>(d1, tenantId, 'event_sessions'),
        listRecords<EventDinnerRecord>(d1, tenantId, 'event_dinners'),
        listRecords<DealRecord>(d1, tenantId, 'deals'),
      ]);

      const enriched = events
        .map((evt) => {
          const evtProspects = allProspects.filter((p) => p.event_id === evt.id);
          const evtSessions = allSessions.filter((s) => s.event_id === evt.id);
          const evtDinners = allDinners.filter((d) => d.event_id === evt.id);
          const roi = computeEventRoi(evt, evtProspects, evtSessions, allDeals);
          return {
            ...evt,
            counts: {
              prospects: evtProspects.filter((p) => p.status !== 'archived').length,
              meetings_booked: roi.meetings_booked,
              sessions: evtSessions.length,
              dinners: evtDinners.length,
            },
            roi_summary: roi,
          };
        })
        .sort((a, b) => {
          const rank = (s: EventStatus): number =>
            s === 'live' ? 0 : s === 'upcoming' ? 1 : s === 'completed' ? 2 : 3;
          return (
            rank(a.status) - rank(b.status) ||
            b.meetings_target - a.meetings_target ||
            a.start_date.localeCompare(b.start_date) ||
            a.name.localeCompare(b.name)
          );
        });

      const totalProspects = enriched.reduce((sum, e) => sum + e.counts.prospects, 0);
      const totalMeetingsTarget = enriched.reduce((sum, e) => sum + e.meetings_target, 0);
      const totalMeetingsBooked = enriched.reduce((sum, e) => sum + e.counts.meetings_booked, 0);
      const totalPipelineMinor = enriched.reduce(
        (sum, e) => sum + e.roi_summary.deals_influenced_minor,
        0,
      );
      const totalBudgetMinor = enriched.reduce((sum, e) => sum + e.budget_minor, 0);
      const blendedRoiMultiple =
        totalBudgetMinor > 0 ? Number((totalPipelineMinor / totalBudgetMinor).toFixed(2)) : 0;

      return jsonRes({
        items: enriched,
        events: enriched,
        total: enriched.length,
        summary: {
          total_events: enriched.length,
          total_prospects: totalProspects,
          total_meetings_target: totalMeetingsTarget,
          total_meetings_booked: totalMeetingsBooked,
          total_pipeline_minor: totalPipelineMinor,
          total_budget_minor: totalBudgetMinor,
          blended_roi_multiple: blendedRoiMultiple,
        },
      });
    }

    // 2. POST /events
    if (segs.length === 1 && method === 'POST') {
      const body = await readBodyJson(c);
      if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

      const name = typeof body.name === 'string' ? stripAiDashes(body.name).slice(0, 140) : '';
      if (name.length < 2) {
        return errorRes(400, 'validation_error', 'Event `name` must be at least 2 characters.');
      }

      const existingEvents = await listRecords<EventRecord>(d1, tenantId, 'events');
      const baseSlug =
        typeof body.slug === 'string' && body.slug.trim()
          ? slugifyText(body.slug)
          : slugifyText(name);
      let slug = baseSlug;
      let suffix = 2;
      while (existingEvents.some((e) => e.slug === slug)) {
        slug = `${baseSlug.slice(0, 56)}-${suffix}`;
        suffix += 1;
      }

      const status: EventStatus =
        typeof body.status === 'string' && VALID_EVENT_STATUSES.has(body.status as EventStatus)
          ? (body.status as EventStatus)
          : 'upcoming';

      const websiteUrl =
        typeof body.website_url === 'string' && isSafePublicWebUrl(body.website_url)
          ? body.website_url.trim()
          : '';
      const lumaUrl =
        typeof body.luma_url === 'string' && isSafePublicWebUrl(body.luma_url)
          ? body.luma_url.trim()
          : '';

      const owners = cleanStringArray(body.owners, 10, 80);
      const record: EventRecord = {
        id: newPrefixedId('evt'),
        name,
        slug,
        city: typeof body.city === 'string' ? stripAiDashes(body.city).slice(0, 80) : '',
        country:
          typeof body.country === 'string'
            ? body.country.trim().toUpperCase().slice(0, 8)
            : 'FR',
        venue: typeof body.venue === 'string' ? stripAiDashes(body.venue).slice(0, 140) : '',
        start_date:
          typeof body.start_date === 'string' && body.start_date.trim()
            ? body.start_date.trim().slice(0, 32)
            : nowStr.slice(0, 10),
        end_date:
          typeof body.end_date === 'string' && body.end_date.trim()
            ? body.end_date.trim().slice(0, 32)
            : typeof body.start_date === 'string' && body.start_date.trim()
              ? body.start_date.trim().slice(0, 32)
              : nowStr.slice(0, 10),
        status,
        website_url: websiteUrl,
        luma_url: lumaUrl,
        booth_number:
          typeof body.booth_number === 'string'
            ? stripAiDashes(body.booth_number).slice(0, 64)
            : '',
        target_personas: cleanStringArray(body.target_personas, 15, 80),
        target_industries: cleanStringArray(body.target_industries, 15, 80),
        owners: owners.length > 0 ? owners : [...DEFAULT_OWNERS],
        budget_minor:
          typeof body.budget_minor === 'number' && Number.isFinite(body.budget_minor)
            ? Math.max(0, Math.round(body.budget_minor))
            : 1000000,
        meetings_target:
          typeof body.meetings_target === 'number' && Number.isFinite(body.meetings_target)
            ? Math.max(1, Math.min(500, Math.round(body.meetings_target)))
            : 15,
        proof_room_id: null,
        proof_room_slug: null,
        last_reverse_engineered_at: null,
        last_discovery_mode: null,
        side_events: [],
        notes: typeof body.notes === 'string' ? stripAiDashes(body.notes).slice(0, 2000) : '',
        created_at: nowStr,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'events', record.id, record, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'events.created',
        actorId: user.email,
        entityType: 'event',
        entityId: record.id,
        payload: { name: record.name, city: record.city, slug: record.slug },
        createdAt: nowStr,
      });

      return jsonRes({ ...record, event: record }, 201);
    }

    // All remaining routes target `/events/:id/...`
    const eventId = decodeURIComponent(segs[1] ?? '');
    if (!eventId) return null;

    const event = await getRecord<EventRecord>(d1, tenantId, 'events', eventId);
    if (!event) {
      return errorRes(404, 'not_found', `Event "${eventId}" not found.`);
    }

    // 3. GET /events/:id
    if (segs.length === 2 && method === 'GET') {
      const [allProspects, allSessions, allDinners, allDeals, proofLanding] = await Promise.all([
        listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects'),
        listRecords<EventSessionRecord>(d1, tenantId, 'event_sessions'),
        listRecords<EventDinnerRecord>(d1, tenantId, 'event_dinners'),
        listRecords<DealRecord>(d1, tenantId, 'deals'),
        event.proof_room_id
          ? getRecord<StudioLandingRecord>(d1, tenantId, 'studio_landings', event.proof_room_id)
          : Promise.resolve(null),
      ]);

      const prospects = allProspects
        .filter((p) => p.event_id === event.id)
        .sort((a, b) => b.icp_fit_score - a.icp_fit_score || a.full_name.localeCompare(b.full_name));
      const sessions = allSessions
        .filter((s) => s.event_id === event.id)
        .sort(
          (a, b) =>
            a.day_date.localeCompare(b.day_date) || a.start_time.localeCompare(b.start_time),
        );
      const dinners = allDinners
        .filter((d) => d.event_id === event.id)
        .sort((a, b) => a.date_time.localeCompare(b.date_time));
      const roi = computeEventRoi(event, prospects, sessions, allDeals);

      const proofRoom = proofLanding
        ? {
            id: proofLanding.id,
            slug: proofLanding.slug,
            url: `/p/${proofLanding.slug}`,
            views_count: proofLanding.views_count,
            leads_count: proofLanding.leads_count,
          }
        : event.proof_room_slug
          ? {
              id: event.proof_room_id ?? '',
              slug: event.proof_room_slug,
              url: `/p/${event.proof_room_slug}`,
              views_count: 0,
              leads_count: 0,
            }
          : null;

      return jsonRes({
        event,
        prospects,
        sessions,
        dinners,
        roi,
        proof_room: proofRoom,
      });
    }

    // 4. PATCH /events/:id
    if (segs.length === 2 && method === 'PATCH') {
      const body = await readBodyJson(c);
      if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

      const updated: EventRecord = {
        ...event,
        name:
          typeof body.name === 'string' && body.name.trim()
            ? stripAiDashes(body.name).slice(0, 140)
            : event.name,
        city:
          typeof body.city === 'string'
            ? stripAiDashes(body.city).slice(0, 80)
            : event.city,
        country:
          typeof body.country === 'string'
            ? body.country.trim().toUpperCase().slice(0, 8)
            : event.country,
        venue:
          typeof body.venue === 'string'
            ? stripAiDashes(body.venue).slice(0, 140)
            : event.venue,
        start_date:
          typeof body.start_date === 'string' && body.start_date.trim()
            ? body.start_date.trim().slice(0, 32)
            : event.start_date,
        end_date:
          typeof body.end_date === 'string' && body.end_date.trim()
            ? body.end_date.trim().slice(0, 32)
            : event.end_date,
        status:
          typeof body.status === 'string' && VALID_EVENT_STATUSES.has(body.status as EventStatus)
            ? (body.status as EventStatus)
            : event.status,
        website_url:
          typeof body.website_url === 'string'
            ? body.website_url.trim() === ''
              ? ''
              : isSafePublicWebUrl(body.website_url)
                ? body.website_url.trim()
                : event.website_url
            : event.website_url,
        luma_url:
          typeof body.luma_url === 'string'
            ? body.luma_url.trim() === ''
              ? ''
              : isSafePublicWebUrl(body.luma_url)
                ? body.luma_url.trim()
                : event.luma_url
            : event.luma_url,
        booth_number:
          typeof body.booth_number === 'string'
            ? stripAiDashes(body.booth_number).slice(0, 64)
            : event.booth_number,
        target_personas:
          body.target_personas !== undefined
            ? cleanStringArray(body.target_personas, 15, 80)
            : event.target_personas,
        target_industries:
          body.target_industries !== undefined
            ? cleanStringArray(body.target_industries, 15, 80)
            : event.target_industries,
        owners:
          body.owners !== undefined ? cleanStringArray(body.owners, 10, 80) : event.owners,
        budget_minor:
          typeof body.budget_minor === 'number' && Number.isFinite(body.budget_minor)
            ? Math.max(0, Math.round(body.budget_minor))
            : event.budget_minor,
        meetings_target:
          typeof body.meetings_target === 'number' && Number.isFinite(body.meetings_target)
            ? Math.max(1, Math.min(500, Math.round(body.meetings_target)))
            : event.meetings_target,
        notes:
          typeof body.notes === 'string'
            ? stripAiDashes(body.notes).slice(0, 2000)
            : event.notes,
        updated_at: nowStr,
      };

      await putRecord(d1, tenantId, 'events', updated.id, updated, {
        isSample: false,
        createdAt: updated.created_at,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'events.updated',
        actorId: user.email,
        entityType: 'event',
        entityId: updated.id,
        payload: { status: updated.status, meetings_target: updated.meetings_target },
        createdAt: nowStr,
      });

      return jsonRes(updated);
    }

    // 5. DELETE /events/:id
    if (segs.length === 2 && method === 'DELETE') {
      const [allProspects, allSessions, allDinners] = await Promise.all([
        listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects'),
        listRecords<EventSessionRecord>(d1, tenantId, 'event_sessions'),
        listRecords<EventDinnerRecord>(d1, tenantId, 'event_dinners'),
      ]);

      await deleteRecord(d1, tenantId, 'events', event.id);
      for (const p of allProspects) {
        if (p.event_id === event.id) await deleteRecord(d1, tenantId, 'event_prospects', p.id);
      }
      for (const s of allSessions) {
        if (s.event_id === event.id) await deleteRecord(d1, tenantId, 'event_sessions', s.id);
      }
      for (const d of allDinners) {
        if (d.event_id === event.id) await deleteRecord(d1, tenantId, 'event_dinners', d.id);
      }

      await appendAudit(d1, {
        tenantId,
        action: 'events.deleted',
        actorId: user.email,
        entityType: 'event',
        entityId: event.id,
        payload: { name: event.name },
        createdAt: nowStr,
      });

      return jsonRes({ deleted: true, id: event.id });
    }

    const sub = segs[2] ?? '';

    // 6. POST /events/:id/reverse-engineer (Autonomous 6-Channel Attendee Discovery)
    if (segs.length === 3 && sub === 'reverse-engineer' && method === 'POST') {
      const gov = await enforceAiGovernance({
        d1,
        tenantId,
        user,
        feature: 'web_intel',
        estimatedMicrocents: 2500,
        nowMs,
        action: 'events.reverse_engineer',
      });

      const body = (await readBodyJson(c, true)) ?? {};
      const bypassCache = body.bypass_cache === true;
      const fetchPages = body.fetch_pages !== false;
      const maxFetchUrls =
        typeof body.max_fetch_urls === 'number' && Number.isFinite(body.max_fetch_urls)
          ? Math.max(0, Math.min(5, Math.floor(body.max_fetch_urls)))
          : fetchPages
            ? 2
            : 0;
      const requestedChannels = Array.isArray(body.channels)
        ? new Set(body.channels.filter((ch): ch is string => typeof ch === 'string'))
        : null;

      const isChannelEnabled = (key: string) => !requestedChannels || requestedChannels.has(key);

      const customAngle =
        typeof body.custom_query === 'string' ? stripAiDashes(body.custom_query).slice(0, 120) : '';
      const eventCityToken =
        event.city && !event.name.toLowerCase().includes(event.city.toLowerCase())
          ? ` ${event.city}`
          : '';
      const baseEventQuery = `${event.name}${eventCityToken}`.trim();
      const angleSuffix = customAngle ? ` ${customAngle}` : '';

      const channelSpecs: Array<{
        channel: string;
        label: string;
        signal_tier: EventSignalTier;
        query: string;
      }> = [
        {
          channel: 'speakers',
          label: 'Confirmed Speakers & Keynotes',
          signal_tier: 'confirmed_speaker',
          query: `${baseEventQuery} speakers lineup${angleSuffix}`,
        },
        {
          channel: 'sponsors',
          label: 'Sponsors & Exhibitors',
          signal_tier: 'sponsor_exhibitor',
          query: `${baseEventQuery} sponsors exhibitors partners${angleSuffix}`,
        },
        {
          channel: 'social',
          label: 'Public LinkedIn Attendance Signals',
          signal_tier: 'publicly_attending',
          query: `site:linkedin.com ${event.name} attending OR speaking${angleSuffix}`,
        },
        {
          channel: 'side_events',
          label: 'Lu.ma & Eventbrite Side-Events',
          signal_tier: 'side_event_host',
          query: `(site:lu.ma OR site:eventbrite.com) ${baseEventQuery}`,
        },
        {
          channel: 'alumni',
          label: 'Prior Edition Keynote Alumni',
          signal_tier: 'prior_alumni',
          query: `${event.name} keynote speakers recap`,
        },
      ];

      const primarySpecs = channelSpecs
        .slice(0, 4)
        .filter((spec) => isChannelEnabled(spec.channel));
      const alumniSpec = channelSpecs[4]!;
      const runAlumni = isChannelEnabled(alumniSpec.channel);

      const webStart = Date.now();
      const [primaryRes, alumniRes] = await Promise.all([
        primarySpecs.length > 0
          ? monidMultiSearch({
              d1,
              tenantId,
              monidApiKey,
              queries: primarySpecs.map((s) => s.query),
              domainType: 'web',
              fetchTopUrls: maxFetchUrls,
              bypassCache,
              nowMs,
              fetcher,
            })
          : Promise.resolve(null),
        runAlumni
          ? monidMultiSearch({
              d1,
              tenantId,
              monidApiKey,
              queries: [alumniSpec.query],
              domainType: 'all',
              fetchTopUrls: 0,
              bypassCache,
              nowMs,
              fetcher,
            })
          : Promise.resolve(null),
      ]);
      const webDurationMs = Math.max(1, Date.now() - webStart);

      const allSearchResults: MonidSearchResultItem[] = [
        ...(primaryRes?.results ?? []),
        ...(alumniRes?.results ?? []),
      ];
      const fetchedPages: MonidFetchedPage[] = primaryRes?.fetched_pages ?? [];
      const fetchedByCanonical = new Map(
        fetchedPages.map((pg) => [canonicalizeWebUrl(pg.url), pg]),
      );

      const trace: DiscoveryTraceStep[] = [];
      const webCandidates: ExtractedPersonCandidate[] = [];
      const aiExcerpts: Array<{
        url: string;
        channel: string;
        signal_tier: EventSignalTier;
        text: string;
      }> = [];

      // Process each of the 5 web channels
      for (const spec of channelSpecs) {
        if (!isChannelEnabled(spec.channel)) {
          trace.push({
            channel: spec.channel,
            label: spec.label,
            query: spec.query,
            status: 'skipped',
            results_found: 0,
            people_extracted: 0,
            note: 'Channel skipped by request filter.',
            duration_ms: 0,
          });
          continue;
        }

        const batchRes = spec.channel === 'alumni' ? alumniRes : primaryRes;
        const matched = (batchRes?.results ?? []).filter((r) =>
          r.matched_queries.includes(spec.query),
        );

        const parseInputs = matched.map((r) => {
          const fetched = fetchedByCanonical.get(r.canonical_url);
          return {
            title: r.title,
            snippet: r.snippet,
            url: r.url,
            text: fetched?.text ?? '',
            signal_tier: spec.signal_tier,
            signal_channel: spec.channel,
          };
        });

        const extracted = extractPeopleFromWebContent({
          items: parseInputs,
          eventName: event.name,
        });
        webCandidates.push(...extracted);

        for (const p of parseInputs.slice(0, 2)) {
          const textBody = [p.title, p.snippet, p.text.slice(0, 600)].filter(Boolean).join('\n');
          if (textBody.trim()) {
            aiExcerpts.push({
              url: p.url,
              channel: spec.channel,
              signal_tier: spec.signal_tier,
              text: textBody,
            });
          }
        }

        const batchMode = batchRes?.mode ?? 'degraded';
        const stepStatus: DiscoveryTraceStep['status'] =
          batchMode === 'unconfigured' || batchMode === 'circuit_open' || batchMode === 'degraded'
            ? matched.length > 0
              ? 'partial'
              : 'fallback'
            : 'ok';

        const stepNote =
          batchMode === 'unconfigured'
            ? 'MONID_API_KEY unset on server; skipped live upstream search.'
            : batchMode === 'circuit_open'
              ? 'Monid circuit breaker open; degraded gracefully.'
              : batchMode === 'cache_only'
                ? `Served from 6h SQLite web_intel_cache (${matched.length} result(s)).`
                : `Live tinyfish /free/search returned ${matched.length} result(s), parsed ${extracted.length} candidate(s).`;

        trace.push({
          channel: spec.channel,
          label: spec.label,
          query: spec.query,
          status: stepStatus,
          results_found: matched.length,
          people_extracted: extracted.length,
          note: stepNote,
          duration_ms: Math.max(1, Math.round(webDurationMs / Math.max(1, primarySpecs.length + (runAlumni ? 1 : 0)))),
        });
      }

      // Optional bounded Cloudflare Workers AI enrichment on live web excerpts
      if (workersAi && aiExcerpts.length > 0) {
        const aiExtracted = await extractPeopleWithWorkersAi({
          workersAi,
          eventName: event.name,
          excerpts: aiExcerpts,
        });
        const existingKeys = new Set(
          webCandidates.map((c) => normalizePersonKey(c.full_name, c.company)),
        );
        for (const cand of aiExtracted) {
          const key = normalizePersonKey(cand.full_name, cand.company);
          if (!existingKeys.has(key)) {
            existingKeys.add(key);
            webCandidates.push(cand);
          }
        }
      }

      // Channel 6: CRM Target Overlap Scan
      const crmOverlapStart = Date.now();
      const crmOverlapCandidates: Array<
        ExtractedPersonCandidate & {
          crm_company_id: string | null;
          crm_contact_id: string | null;
          crm_deal_id: string | null;
          email: string | null;
          company_domain: string | null;
        }
      > = [];

      if (isChannelEnabled('crm_overlap')) {
        const [companies, contacts, deals] = await Promise.all([
          listRecords<CompanyRecord>(d1, tenantId, 'companies'),
          listRecords<ContactRecord>(d1, tenantId, 'contacts'),
          listRecords<DealRecord>(d1, tenantId, 'deals'),
        ]);

        const companyMap = new Map(companies.filter((co) => !co.hidden).map((co) => [co.id, co]));
        const targetIndustriesLower = event.target_industries.map((i) => i.toLowerCase());
        const targetPersonasLower = event.target_personas.map((p) => p.toLowerCase());
        const eventCityLower = event.city.toLowerCase();
        const eventCountryUpper = event.country.toUpperCase();

        for (const ct of contacts) {
          if (ct.hidden) continue;
          const co = ct.company_id ? companyMap.get(ct.company_id) : undefined;
          const coIndustryLower = (co?.industry ?? '').toLowerCase();
          const coCountryUpper = (co?.country_code ?? ct.country_code ?? '').toUpperCase();
          const coHqLower = String(
            (co?.custom_props as Record<string, unknown> | undefined)?.hq ?? '',
          ).toLowerCase();
          const titleLower = ct.title.toLowerCase();

          const industryMatch =
            targetIndustriesLower.length > 0 &&
            targetIndustriesLower.some(
              (ind) => coIndustryLower.includes(ind) || ind.includes(coIndustryLower),
            );
          const geoMatch =
            (eventCountryUpper && coCountryUpper === eventCountryUpper) ||
            (eventCityLower && coHqLower.includes(eventCityLower));
          const personaMatch =
            targetPersonasLower.length > 0 &&
            targetPersonasLower.some((p) =>
              p
                .split(/\s+/)
                .filter((w) => w.length >= 3)
                .some((w) => titleLower.includes(w)),
            );

          if (geoMatch || (industryMatch && (personaMatch || ct.fit_score >= 80))) {
            const linkedDeal = deals.find(
              (d) =>
                d.stage !== 'lost' &&
                (d.primary_contact_id === ct.id || (co && d.company_id === co.id)),
            );
            const reasonParts: string[] = [];
            if (geoMatch) reasonParts.push(`regional match (${event.city || event.country})`);
            if (industryMatch && co) reasonParts.push(`ICP industry (${co.industry})`);
            if (personaMatch) reasonParts.push(`target persona (${ct.title})`);

            crmOverlapCandidates.push({
              full_name: ct.full_name,
              title: ct.title,
              company: co?.name ?? 'CRM Target Account',
              company_domain: co?.primary_domain ?? null,
              email: ct.primary_email ?? null,
              linkedin_url: ct.linkedin_url ?? null,
              talk_or_booth: `CRM Overlap (${reasonParts.join(', ') || 'High ICP Fit'})`,
              evidence_quote: `${ct.full_name} (${ct.title} at ${co?.name ?? 'CRM Account'}) matched ${event.name} via ${reasonParts.join(', ') || 'CRM ICP score'}.`,
              evidence_url: co?.primary_domain ? `https://${co.primary_domain}` : null,
              signal_tier: 'crm_target_overlap',
              signal_channel: 'crm_overlap',
              crm_company_id: co?.id ?? null,
              crm_contact_id: ct.id,
              crm_deal_id: linkedDeal?.id ?? null,
            });
          }
        }

        trace.push({
          channel: 'crm_overlap',
          label: 'Elephant CRM Target Overlap',
          query: `CRM scan (${event.city || event.country}, ${event.target_industries.join(', ') || 'all industries'})`,
          status: 'ok',
          results_found: contacts.filter((ct) => !ct.hidden).length,
          people_extracted: crmOverlapCandidates.length,
          note: `Matched ${crmOverlapCandidates.length} CRM buyer contact(s) against event region, industry, and persona.`,
          duration_ms: Math.max(1, Date.now() - crmOverlapStart),
        });
      } else {
        trace.push({
          channel: 'crm_overlap',
          label: 'Elephant CRM Target Overlap',
          query: 'CRM scan',
          status: 'skipped',
          results_found: 0,
          people_extracted: 0,
          note: 'Channel skipped by request filter.',
          duration_ms: 0,
        });
      }

      // Deduplicate & persist new or upgraded prospects
      const existingProspects = (
        await listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects')
      ).filter((p) => p.event_id === event.id);

      const existingByKey = new Map(
        existingProspects.map((p) => [normalizePersonKey(p.full_name, p.company), p]),
      );

      const toPersist: BatchRecordInput[] = [];
      let newlyDiscovered = 0;
      let updatedExisting = 0;

      const upsertCandidate = (
        cand: ExtractedPersonCandidate & {
          crm_company_id?: string | null;
          crm_contact_id?: string | null;
          crm_deal_id?: string | null;
          email?: string | null;
          company_domain?: string | null;
        },
        sourceMode: EventProspectRecord['source_mode'],
      ) => {
        const key = normalizePersonKey(cand.full_name, cand.company);
        const existing = existingByKey.get(key);
        const scored = computeProspectIcpFitScore({
          fullName: cand.full_name,
          title: cand.title,
          company: cand.company,
          signalTier: cand.signal_tier,
          targetPersonas: event.target_personas,
          targetIndustries: event.target_industries,
          evidenceText: cand.evidence_quote,
        });

        if (existing) {
          const upgraded: EventProspectRecord = {
            ...existing,
            title: existing.title || cand.title,
            company_domain:
              existing.company_domain ??
              cand.company_domain ??
              inferCompanyDomain(cand.company, cand.evidence_url),
            email: existing.email ?? cand.email ?? null,
            linkedin_url: existing.linkedin_url ?? cand.linkedin_url ?? null,
            evidence_url: existing.evidence_url ?? cand.evidence_url ?? null,
            confidence: Math.max(existing.confidence, confidenceForTier(cand.signal_tier)),
            icp_fit_score: Math.max(existing.icp_fit_score, scored.icpFitScore),
            crm_company_id: existing.crm_company_id ?? cand.crm_company_id ?? null,
            crm_contact_id: existing.crm_contact_id ?? cand.crm_contact_id ?? null,
            crm_deal_id: existing.crm_deal_id ?? cand.crm_deal_id ?? null,
            updated_at: nowStr,
          };
          existingByKey.set(key, upgraded);
          toPersist.push({
            collection: 'event_prospects',
            id: upgraded.id,
            data: upgraded,
            isSample: false,
            createdAt: upgraded.created_at,
            updatedAt: nowStr,
          });
          updatedExisting += 1;
          return;
        }

        const created: EventProspectRecord = {
          id: newPrefixedId('evp'),
          event_id: event.id,
          full_name: cand.full_name,
          title: cand.title,
          company: cand.company,
          company_domain:
            cand.company_domain ?? inferCompanyDomain(cand.company, cand.evidence_url),
          email: cand.email ?? null,
          linkedin_url: cand.linkedin_url,
          signal_tier: cand.signal_tier,
          signal_channel: cand.signal_channel,
          evidence_quote: cand.evidence_quote,
          evidence_url: cand.evidence_url,
          talk_or_booth: cand.talk_or_booth,
          confidence: confidenceForTier(cand.signal_tier),
          icp_fit_score: scored.icpFitScore,
          buying_role: scored.buyingRole,
          seniority: scored.seniority,
          department: scored.department,
          status: 'discovered',
          assigned_owner: pickAssignedOwner(event.owners, key),
          coffee_slot: '',
          crm_company_id: cand.crm_company_id ?? null,
          crm_contact_id: cand.crm_contact_id ?? null,
          crm_deal_id: cand.crm_deal_id ?? null,
          source_mode: sourceMode,
          notes: '',
          created_at: nowStr,
          updated_at: nowStr,
        };
        existingByKey.set(key, created);
        toPersist.push({
          collection: 'event_prospects',
          id: created.id,
          data: created,
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        newlyDiscovered += 1;
      };

      for (const cand of webCandidates) {
        upsertCandidate(cand, 'live_monid');
      }
      for (const cand of crmOverlapCandidates) {
        upsertCandidate(cand, 'crm_overlap');
      }

      if (toPersist.length > 0) {
        await putRecordsBatch(d1, tenantId, toPersist);
      }

      // Merge newly discovered Lu.ma / Eventbrite side-events onto EventRecord
      const discoveredSideEvents = extractSideEventsFromResults(allSearchResults);
      const mergedSideEventsMap = new Map<string, EventSideEvent>();
      for (const se of [...event.side_events, ...discoveredSideEvents]) {
        const key = canonicalizeWebUrl(se.url);
        if (!mergedSideEventsMap.has(key)) {
          mergedSideEventsMap.set(key, se);
        }
      }
      const mergedSideEvents = [...mergedSideEventsMap.values()].slice(0, 20);

      const discoveryMode =
        primaryRes?.mode ?? alumniRes?.mode ?? (crmOverlapCandidates.length > 0 ? 'crm_overlap' : 'degraded');

      const updatedEvent: EventRecord = {
        ...event,
        last_reverse_engineered_at: nowStr,
        last_discovery_mode: discoveryMode,
        side_events: mergedSideEvents,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'events', updatedEvent.id, updatedEvent, {
        isSample: false,
        createdAt: updatedEvent.created_at,
        updatedAt: nowStr,
      });

      const totalCostUsd = Number(
        ((primaryRes?.cost_usd ?? 0) + (alumniRes?.cost_usd ?? 0)).toFixed(6),
      );
      const totalCachedHits = (primaryRes?.cached_hits ?? 0) + (alumniRes?.cached_hits ?? 0);

      await recordAiSpend({
        d1,
        tenantId,
        user,
        microcents: Math.max(1500, Math.round(totalCostUsd * 1_000_000)),
        action: 'events.reverse_engineer',
        nowMs,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'events.reverse_engineered',
        actorId: user.email,
        entityType: 'event',
        entityId: event.id,
        payload: {
          mode: discoveryMode,
          newly_discovered: newlyDiscovered,
          updated_existing: updatedExisting,
          side_events_found: discoveredSideEvents.length,
          fetched_pages: fetchedPages.length,
          cached_hits: totalCachedHits,
          cost_usd: totalCostUsd,
        },
        createdAt: nowStr,
      });

      const finalProspects = [...existingByKey.values()].sort(
        (a, b) => b.icp_fit_score - a.icp_fit_score || a.full_name.localeCompare(b.full_name),
      );

      return attachQuotaWarningHeader(
        jsonRes({
          event: updatedEvent,
          mode: discoveryMode,
          trace,
          added_count: newlyDiscovered,
          updated_count: updatedExisting,
          newly_discovered: newlyDiscovered,
          updated_existing: updatedExisting,
          total_prospects: finalProspects.length,
          side_events_found: discoveredSideEvents,
          side_events_found_count: discoveredSideEvents.length,
          fetched_pages_count: fetchedPages.length,
          cached_hits: totalCachedHits,
          cost_usd: totalCostUsd,
          duration_ms: trace.reduce((sum, step) => sum + step.duration_ms, 0),
          prospects: finalProspects,
        }),
        gov.warningHeader,
      );
    }

    // 7. Prospects sub-routes (`/events/:id/prospects*`)
    if (sub === 'prospects') {
      // POST /events/:id/prospects
      if (segs.length === 3 && method === 'POST') {
        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

        const fullName =
          typeof body.full_name === 'string' ? stripAiDashes(body.full_name).slice(0, 120) : '';
        const company =
          typeof body.company === 'string' ? stripAiDashes(body.company).slice(0, 120) : '';
        if (fullName.length < 2 || company.length < 2) {
          return errorRes(
            400,
            'validation_error',
            'Both `full_name` and `company` are required.',
          );
        }

        const title =
          typeof body.title === 'string' && body.title.trim()
            ? stripAiDashes(body.title).slice(0, 120)
            : 'Executive Attendee';
        const signalTier: EventSignalTier =
          typeof body.signal_tier === 'string' &&
          VALID_SIGNAL_TIERS.has(body.signal_tier as EventSignalTier)
            ? (body.signal_tier as EventSignalTier)
            : 'publicly_attending';
        const status: EventProspectStatus =
          typeof body.status === 'string' &&
          VALID_PROSPECT_STATUSES.has(body.status as EventProspectStatus)
            ? (body.status as EventProspectStatus)
            : 'discovered';
        const evidenceQuote =
          typeof body.evidence_quote === 'string' && body.evidence_quote.trim()
            ? stripAiDashes(body.evidence_quote).slice(0, 400)
            : `Manually added ${event.name} target attendee (${fullName}, ${title} at ${company}).`;
        const evidenceUrl =
          typeof body.evidence_url === 'string' && isSafePublicWebUrl(body.evidence_url)
            ? body.evidence_url.trim()
            : null;
        const linkedinUrl =
          typeof body.linkedin_url === 'string' && isSafePublicWebUrl(body.linkedin_url)
            ? body.linkedin_url.trim()
            : null;

        const scored = computeProspectIcpFitScore({
          fullName,
          title,
          company,
          signalTier,
          targetPersonas: event.target_personas,
          targetIndustries: event.target_industries,
          evidenceText: evidenceQuote,
        });

        const record: EventProspectRecord = {
          id: newPrefixedId('evp'),
          event_id: event.id,
          full_name: fullName,
          title,
          company,
          company_domain:
            typeof body.company_domain === 'string' && body.company_domain.trim()
              ? body.company_domain.trim().toLowerCase().slice(0, 120)
              : inferCompanyDomain(company, evidenceUrl),
          email:
            typeof body.email === 'string' && body.email.includes('@')
              ? body.email.trim().toLowerCase().slice(0, 254)
              : null,
          linkedin_url: linkedinUrl,
          signal_tier: signalTier,
          signal_channel:
            typeof body.signal_channel === 'string' && body.signal_channel.trim()
              ? body.signal_channel.trim().slice(0, 40)
              : 'manual',
          evidence_quote: evidenceQuote,
          evidence_url: evidenceUrl,
          talk_or_booth:
            typeof body.talk_or_booth === 'string'
              ? stripAiDashes(body.talk_or_booth).slice(0, 160)
              : '',
          confidence:
            typeof body.confidence === 'number' && Number.isFinite(body.confidence)
              ? Math.max(0.1, Math.min(1, Number(body.confidence.toFixed(2))))
              : confidenceForTier(signalTier),
          icp_fit_score:
            typeof body.icp_fit_score === 'number' && Number.isFinite(body.icp_fit_score)
              ? Math.max(0, Math.min(100, Math.round(body.icp_fit_score)))
              : scored.icpFitScore,
          buying_role: scored.buyingRole,
          seniority: scored.seniority,
          department: scored.department,
          status,
          assigned_owner:
            typeof body.assigned_owner === 'string' && body.assigned_owner.trim()
              ? stripAiDashes(body.assigned_owner).slice(0, 80)
              : pickAssignedOwner(event.owners, normalizePersonKey(fullName, company)),
          coffee_slot:
            typeof body.coffee_slot === 'string'
              ? stripAiDashes(body.coffee_slot).slice(0, 80)
              : '',
          crm_company_id:
            typeof body.crm_company_id === 'string' && body.crm_company_id.trim()
              ? body.crm_company_id.trim()
              : null,
          crm_contact_id:
            typeof body.crm_contact_id === 'string' && body.crm_contact_id.trim()
              ? body.crm_contact_id.trim()
              : null,
          crm_deal_id:
            typeof body.crm_deal_id === 'string' && body.crm_deal_id.trim()
              ? body.crm_deal_id.trim()
              : null,
          source_mode: 'manual',
          notes: typeof body.notes === 'string' ? stripAiDashes(body.notes).slice(0, 1000) : '',
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'event_prospects', record.id, record, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'events.prospect_created',
          actorId: user.email,
          entityType: 'event_prospect',
          entityId: record.id,
          payload: { event_id: event.id, full_name: record.full_name, company: record.company },
          createdAt: nowStr,
        });

        return jsonRes(record, 201);
      }

      const prospectId = decodeURIComponent(segs[3] ?? '');
      if (!prospectId) return null;
      const prospect = await getRecord<EventProspectRecord>(
        d1,
        tenantId,
        'event_prospects',
        prospectId,
      );
      if (!prospect || prospect.event_id !== event.id) {
        return errorRes(404, 'not_found', `Event prospect "${prospectId}" not found.`);
      }

      // PATCH /events/:id/prospects/:pid
      if (segs.length === 4 && method === 'PATCH') {
        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

        const nextTitle =
          typeof body.title === 'string' && body.title.trim()
            ? stripAiDashes(body.title).slice(0, 120)
            : prospect.title;
        const roleInfo = classifyBuyingRole(nextTitle);

        const updated: EventProspectRecord = {
          ...prospect,
          full_name:
            typeof body.full_name === 'string' && body.full_name.trim()
              ? stripAiDashes(body.full_name).slice(0, 120)
              : prospect.full_name,
          title: nextTitle,
          company:
            typeof body.company === 'string' && body.company.trim()
              ? stripAiDashes(body.company).slice(0, 120)
              : prospect.company,
          company_domain:
            typeof body.company_domain === 'string'
              ? body.company_domain.trim().toLowerCase() || null
              : prospect.company_domain,
          email:
            typeof body.email === 'string'
              ? body.email.trim().toLowerCase() || null
              : prospect.email,
          linkedin_url:
            typeof body.linkedin_url === 'string'
              ? body.linkedin_url.trim() === ''
                ? null
                : isSafePublicWebUrl(body.linkedin_url)
                  ? body.linkedin_url.trim()
                  : prospect.linkedin_url
              : prospect.linkedin_url,
          signal_tier:
            typeof body.signal_tier === 'string' &&
            VALID_SIGNAL_TIERS.has(body.signal_tier as EventSignalTier)
              ? (body.signal_tier as EventSignalTier)
              : prospect.signal_tier,
          talk_or_booth:
            typeof body.talk_or_booth === 'string'
              ? stripAiDashes(body.talk_or_booth).slice(0, 160)
              : prospect.talk_or_booth,
          icp_fit_score:
            typeof body.icp_fit_score === 'number' && Number.isFinite(body.icp_fit_score)
              ? Math.max(0, Math.min(100, Math.round(body.icp_fit_score)))
              : prospect.icp_fit_score,
          buying_role: roleInfo.buying_role,
          seniority: roleInfo.seniority,
          department: roleInfo.department,
          status:
            typeof body.status === 'string' &&
            VALID_PROSPECT_STATUSES.has(body.status as EventProspectStatus)
              ? (body.status as EventProspectStatus)
              : prospect.status,
          assigned_owner:
            typeof body.assigned_owner === 'string'
              ? stripAiDashes(body.assigned_owner).slice(0, 80)
              : prospect.assigned_owner,
          coffee_slot:
            typeof body.coffee_slot === 'string'
              ? stripAiDashes(body.coffee_slot).slice(0, 80)
              : prospect.coffee_slot,
          crm_company_id:
            typeof body.crm_company_id === 'string'
              ? body.crm_company_id.trim() || null
              : prospect.crm_company_id,
          crm_contact_id:
            typeof body.crm_contact_id === 'string'
              ? body.crm_contact_id.trim() || null
              : prospect.crm_contact_id,
          crm_deal_id:
            typeof body.crm_deal_id === 'string'
              ? body.crm_deal_id.trim() || null
              : prospect.crm_deal_id,
          notes:
            typeof body.notes === 'string'
              ? stripAiDashes(body.notes).slice(0, 1000)
              : prospect.notes,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'event_prospects', updated.id, updated, {
          isSample: false,
          createdAt: updated.created_at,
          updatedAt: nowStr,
        });

        return jsonRes(updated);
      }

      // DELETE /events/:id/prospects/:pid
      if (segs.length === 4 && method === 'DELETE') {
        await deleteRecord(d1, tenantId, 'event_prospects', prospect.id);
        return jsonRes({ deleted: true, id: prospect.id });
      }

      // POST /events/:id/prospects/:pid/promote-crm
      if (segs.length === 5 && segs[4] === 'promote-crm' && method === 'POST') {
        const body = (await readBodyJson(c, true)) ?? {};
        const createDeal =
          body.create_deal === true || typeof body.deal_amount_minor === 'number';
        const dealAmountMinor =
          typeof body.deal_amount_minor === 'number' && Number.isFinite(body.deal_amount_minor)
            ? Math.max(0, Math.round(body.deal_amount_minor))
            : 5400000; // $54,000 default mid-market enterprise target

        const [companies, contacts, pipelines, deals] = await Promise.all([
          listRecords<CompanyRecord>(d1, tenantId, 'companies'),
          listRecords<ContactRecord>(d1, tenantId, 'contacts'),
          listRecords<PipelineRecord>(d1, tenantId, 'pipelines'),
          listRecords<DealRecord>(d1, tenantId, 'deals'),
        ]);

        let companyCreated = false;
        let contactCreated = false;
        let dealCreated = false;

        // 1. Find or create CompanyRecord
        let company =
          (prospect.crm_company_id
            ? companies.find((co) => co.id === prospect.crm_company_id)
            : undefined) ??
          (prospect.company_domain
            ? companies.find(
                (co) =>
                  !co.hidden &&
                  (co.primary_domain ?? '').trim().toLowerCase() ===
                    prospect.company_domain!.trim().toLowerCase(),
              )
            : undefined) ??
          companies.find(
            (co) =>
              !co.hidden &&
              co.name.trim().toLowerCase() === prospect.company.trim().toLowerCase(),
          );

        if (!company) {
          company = {
            id: newPrefixedId('co'),
            tenant_id: tenantId,
            name: prospect.company,
            custom_name: null,
            primary_domain: prospect.company_domain,
            industry: event.target_industries[0] ?? 'Enterprise SaaS',
            country_code: event.country || 'FR',
            employee_band: '201-500',
            fit_score: prospect.icp_fit_score,
            email_sync_enabled: true,
            hidden: false,
            custom_props: {
              source_event_id: event.id,
              source_event_name: event.name,
              hq: event.city,
            },
            created_at: nowStr,
            updated_at: nowStr,
          };
          await putRecord(d1, tenantId, 'companies', company.id, company, {
            isSample: false,
            createdAt: nowStr,
            updatedAt: nowStr,
          });
          companyCreated = true;
        }

        // 2. Find or create ContactRecord
        let contact =
          (prospect.crm_contact_id
            ? contacts.find((ct) => ct.id === prospect.crm_contact_id)
            : undefined) ??
          (prospect.email
            ? contacts.find(
                (ct) =>
                  !ct.hidden &&
                  (ct.primary_email ?? '').trim().toLowerCase() ===
                    prospect.email!.trim().toLowerCase(),
              )
            : undefined) ??
          contacts.find(
            (ct) =>
              !ct.hidden &&
              ct.company_id === company!.id &&
              ct.full_name.trim().toLowerCase() === prospect.full_name.trim().toLowerCase(),
          );

        if (!contact) {
          const liSlugMatch = prospect.linkedin_url
            ? /linkedin\.com\/in\/([^/?#]+)/i.exec(prospect.linkedin_url)
            : null;
          contact = {
            id: newPrefixedId('ct'),
            tenant_id: tenantId,
            company_id: company.id,
            full_name: prospect.full_name,
            title: prospect.title,
            primary_email: prospect.email,
            email_status: prospect.email ? 'verified' : 'unknown',
            linkedin_slug: liSlugMatch?.[1]?.toLowerCase() ?? null,
            linkedin_url: prospect.linkedin_url,
            country_code: event.country || 'FR',
            timezone: event.country === 'GB' ? 'Europe/London' : 'Europe/Paris',
            stage: prospect.status === 'meeting_booked' ? 'meeting_booked' : 'talking',
            fit_score: prospect.icp_fit_score,
            fit_breakdown_json: null,
            last_contacted_at: null,
            last_replied_at: null,
            hidden: false,
            custom_props: {
              source_event_id: event.id,
              source_event_name: event.name,
              signal_tier: prospect.signal_tier,
            },
            created_at: nowStr,
            updated_at: nowStr,
          };
          await putRecord(d1, tenantId, 'contacts', contact.id, contact, {
            isSample: false,
            createdAt: nowStr,
            updatedAt: nowStr,
          });
          contactCreated = true;
        }

        // 3. Create verbatim ObservationRecord citing the event signal
        const observation: ObservationRecord = {
          id: newPrefixedId('obs'),
          tenant_id: tenantId,
          company_id: company.id,
          contact_id: contact.id,
          signal_code: `event_${prospect.signal_tier}`,
          source_provider: 'elephant_events',
          evidence_url:
            prospect.evidence_url ??
            (isSafeHttpUrl(event.website_url) ? event.website_url : `${origin}/gtm/events`),
          verbatim_quote:
            prospect.evidence_quote ||
            `${prospect.full_name} (${prospect.title}, ${prospect.company}) identified for ${event.name}.`,
          confidence: prospect.confidence,
          observed_at: nowStr,
        };
        await putRecord(d1, tenantId, 'observations', observation.id, observation, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });

        // 4. Optional DealRecord creation or linking
        let deal: DealRecord | null = prospect.crm_deal_id
          ? (deals.find((d) => d.id === prospect.crm_deal_id) ?? null)
          : null;

        if (!deal && createDeal) {
          const pipelineId = pipelines[0]?.id ?? 'pipe_default';
          deal = {
            id: newPrefixedId('deal'),
            tenant_id: tenantId,
            pipeline_id: pipelineId,
            company_id: company.id,
            primary_contact_id: contact.id,
            title:
              typeof body.deal_title === 'string' && body.deal_title.trim()
                ? stripAiDashes(body.deal_title).slice(0, 140)
                : `${company.name} | ${event.name} Pipeline`,
            stage:
              typeof body.deal_stage === 'string' && body.deal_stage.trim()
                ? body.deal_stage.trim()
                : prospect.status === 'meeting_booked'
                  ? 'meeting_booked'
                  : 'talking',
            amount_minor: dealAmountMinor,
            currency: 'USD',
            lane_position: `m${String(deals.length + 1).padStart(3, '0')}`,
            owner_user_id: user.email,
            revision: 1,
            vision_deal_room_id: null,
            custom_props: {
              source: 'elephant_events',
              event_id: event.id,
              event_name: event.name,
            },
            created_at: nowStr,
            updated_at: nowStr,
          };
          await putRecord(d1, tenantId, 'deals', deal.id, deal, {
            isSample: false,
            createdAt: nowStr,
            updatedAt: nowStr,
          });
          dealCreated = true;
        }

        // 5. Update EventProspectRecord with CRM links
        const updatedProspect: EventProspectRecord = {
          ...prospect,
          crm_company_id: company.id,
          crm_contact_id: contact.id,
          crm_deal_id: deal?.id ?? prospect.crm_deal_id,
          status: prospect.status === 'discovered' ? 'shortlisted' : prospect.status,
          updated_at: nowStr,
        };
        await putRecord(d1, tenantId, 'event_prospects', updatedProspect.id, updatedProspect, {
          isSample: false,
          createdAt: updatedProspect.created_at,
          updatedAt: nowStr,
        });

        // 6. Log CRM Activity + Audit
        const activity: ActivityRecord = {
          id: newPrefixedId('act'),
          tenant_id: tenantId,
          company_id: company.id,
          contact_id: contact.id,
          deal_id: deal?.id ?? null,
          actor_id: user.email,
          kind: 'event_prospect_promoted',
          channel: 'elephant_events',
          summary: `Promoted ${prospect.full_name} (${prospect.company}) from ${event.name} into Elephant CRM.`,
          metadata_json: {
            event_id: event.id,
            prospect_id: prospect.id,
            signal_tier: prospect.signal_tier,
            observation_id: observation.id,
          },
          occurred_at: nowStr,
        };
        await putRecord(d1, tenantId, 'activities', activity.id, activity, {
          isSample: false,
          createdAt: nowStr,
        });

        await appendAudit(d1, {
          tenantId,
          action: 'events.prospect_promoted_crm',
          actorId: user.email,
          entityType: 'event_prospect',
          entityId: prospect.id,
          payload: {
            event_id: event.id,
            company_id: company.id,
            contact_id: contact.id,
            observation_id: observation.id,
            deal_id: deal?.id ?? null,
          },
          createdAt: nowStr,
        });

        return jsonRes({
          prospect: updatedProspect,
          company_id: company.id,
          contact_id: contact.id,
          observation_id: observation.id,
          deal_id: deal?.id ?? null,
          created_company: companyCreated,
          created_contact: contactCreated,
          company,
          contact,
          observation,
          deal,
          created: {
            company: companyCreated,
            contact: contactCreated,
            observation: true,
            deal: dealCreated,
          },
        });
      }

      return null;
    }

    // 8. POST /events/:id/generate-outreach
    if (segs.length === 3 && sub === 'generate-outreach' && method === 'POST') {
      const gov = await enforceAiGovernance({
        d1,
        tenantId,
        user,
        feature: 'ai_generation',
        estimatedMicrocents: 2000,
        nowMs,
        action: 'events.generate_outreach',
      });

      const body = (await readBodyJson(c, true)) ?? {};
      const phase: 'pre_event' | 'onsite' | 'post_event' =
        body.phase === 'onsite' || body.phase === 'post_event' ? body.phase : 'pre_event';
      const channel: 'email' | 'linkedin' =
        body.channel === 'linkedin' ? 'linkedin' : 'email';
      const pushToOutbox = body.push_to_outbox === true;
      const senderName =
        typeof body.sender_name === 'string' && body.sender_name.trim()
          ? stripAiDashes(body.sender_name).slice(0, 80)
          : user.name?.trim() || 'Tony Walteur';

      const [allProspects, pools, mailboxes, linkedinAccounts, campaigns] = await Promise.all([
        listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects'),
        listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
        listRecords<MailboxRecord>(d1, tenantId, 'mailboxes'),
        listRecords<LinkedinAccountRecord>(d1, tenantId, 'linkedin_accounts'),
        listRecords<CampaignRecord>(d1, tenantId, 'campaigns'),
      ]);

      const eventProspects = allProspects.filter(
        (p) => p.event_id === event.id && p.status !== 'archived',
      );

      const requestedIds = Array.isArray(body.prospect_ids)
        ? new Set(body.prospect_ids.filter((id): id is string => typeof id === 'string'))
        : null;

      const selectedProspects = requestedIds
        ? eventProspects.filter((p) => requestedIds.has(p.id))
        : [...eventProspects]
            .sort((a, b) => b.icp_fit_score - a.icp_fit_score)
            .slice(0, 5);

      if (selectedProspects.length === 0) {
        return errorRes(
          400,
          'no_prospects_selected',
          'No eligible event prospects matched for outreach generation.',
        );
      }

      const poolSlug =
        typeof body.booking_slug === 'string' && body.booking_slug.trim()
          ? body.booking_slug.trim()
          : pools[0]?.slug ?? 'founders-discovery';
      const bookingUrl = `${origin}/book/${poolSlug}`;
      let bookingHost = 'elephant.tony-walteur.workers.dev';
      try {
        bookingHost = new URL(bookingUrl).hostname.toLowerCase();
      } catch {
        // default host stands
      }

      const outboxChannel = channel === 'linkedin' ? 'linkedin_dm' : 'email';
      const senderAccountId =
        channel === 'linkedin'
          ? (linkedinAccounts[0]?.id ?? 'li_tony_assisted')
          : (mailboxes[0]?.id ?? 'mb_founders_primary');
      const campaignId = campaigns[0]?.id ?? 'camp_sample_emea_fintech';

      const drafts: EventOutreachDraft[] = [];

      for (const prospect of selectedProspects) {
        const composed = composeEventOutreachCopy({
          event,
          prospect,
          phase,
          channel,
          bookingUrl,
          senderName,
        });

        const obsId = `obs_evt_${prospect.id}`;
        const humanizer = evaluateHumanizer({
          channel: outboxChannel,
          subject: composed.subject,
          body: composed.body,
          bookingUrl,
          observationIds: [obsId],
          requireBookingUrl: true,
          requireObservation: true,
        });

        const firewall = runOutboundFirewall({
          subject: composed.subject,
          body: composed.body,
          channel: outboxChannel,
          booking_url: bookingUrl,
          recipient_email: prospect.email ?? undefined,
          allowed_domains: [
            bookingHost,
            'elephant.tony-walteur.workers.dev',
            'elephant-gtm.io',
            'rain.app',
          ],
          strict_em_dash_ban: true,
        });

        const violations = [
          ...humanizer.violations.map((v) => `${v.rule}: ${v.detail}`),
          ...firewall.security_blocks.map((f) => `${f.code}: ${f.detail}`),
          ...firewall.ai_tells.map((f) => `${f.code}: ${f.detail}`),
        ];
        const firewallPassed = humanizer.passed && firewall.verdict !== 'block';
        const firewallScore = Math.min(humanizer.score, firewall.score);

        let outboxId: string | null = null;
        if (pushToOutbox) {
          // Ensure a concrete observation record exists for outbox provenance
          const existingObs = await getRecord<ObservationRecord>(
            d1,
            tenantId,
            'observations',
            obsId,
          );
          if (!existingObs) {
            const obsRecord: ObservationRecord = {
              id: obsId,
              tenant_id: tenantId,
              company_id: prospect.crm_company_id ?? `co_evt_${prospect.id}`,
              contact_id: prospect.crm_contact_id ?? `ct_evt_${prospect.id}`,
              signal_code: `event_${prospect.signal_tier}`,
              source_provider: 'elephant_events',
              evidence_url:
                prospect.evidence_url ??
                (isSafeHttpUrl(event.website_url) ? event.website_url : `${origin}/gtm/events`),
              verbatim_quote: prospect.evidence_quote,
              confidence: prospect.confidence,
              observed_at: nowStr,
            };
            await putRecord(d1, tenantId, 'observations', obsRecord.id, obsRecord, {
              isSample: false,
              createdAt: nowStr,
              updatedAt: nowStr,
            });
          }

          const recipientCanonical =
            channel === 'linkedin'
              ? (prospect.linkedin_url ?? slugifyText(prospect.full_name))
              : (prospect.email ??
                `${slugifyText(prospect.full_name)}@${prospect.company_domain ?? 'example.com'}`);

          const approvalHash = await computeApprovalHash({
            channel: outboxChannel,
            recipientCanonical,
            subject: composed.subject,
            bodyText: composed.body,
            bookingUrl,
            observationIds: [obsId],
          });
          const approvalScopeHash = await computeApprovalScopeHash({
            campaignId,
            contactId: prospect.crm_contact_id ?? prospect.id,
            channel: outboxChannel,
            stepNumber: phase === 'pre_event' ? 1 : phase === 'onsite' ? 2 : 3,
          });

          const outboxRecord: OutboxMessageRecord = {
            id: newPrefixedId('out'),
            tenant_id: tenantId,
            campaign_id: campaignId,
            contact_id: prospect.crm_contact_id ?? prospect.id,
            company_id: prospect.crm_company_id ?? `co_evt_${prospect.id}`,
            channel: outboxChannel,
            step_number: phase === 'pre_event' ? 1 : phase === 'onsite' ? 2 : 3,
            sender_account_id: senderAccountId,
            recipient_canonical: recipientCanonical,
            subject: composed.subject,
            body_text: composed.body,
            booking_url: bookingUrl,
            skill_pins_json: [`rain.elephant.event-${phase}@1.0.0`],
            observation_ids_json: [obsId],
            gate_report_json: humanizer,
            approval_hash: approvalHash,
            approval_scope_hash: approvalScopeHash,
            status: 'needs_approval',
            is_real_send_fact: false,
            approved_by: null,
            approved_at: null,
            review_dwell_ms: null,
            scheduled_for: null,
            sent_at: null,
            provider_message_id: null,
            error_detail: null,
            created_at: nowStr,
          };
          await putRecord(d1, tenantId, 'outbox', outboxRecord.id, outboxRecord, {
            isSample: false,
            createdAt: nowStr,
            updatedAt: nowStr,
          });
          outboxId = outboxRecord.id;

          if (prospect.status === 'discovered' || prospect.status === 'shortlisted') {
            await putRecord(
              d1,
              tenantId,
              'event_prospects',
              prospect.id,
              {
                ...prospect,
                status: 'outreach_queued',
                updated_at: nowStr,
              } satisfies EventProspectRecord,
              {
                isSample: false,
                createdAt: prospect.created_at,
                updatedAt: nowStr,
              },
            );
          }
        }

        drafts.push({
          prospect_id: prospect.id,
          full_name: prospect.full_name,
          company: prospect.company,
          phase,
          channel,
          subject: composed.subject,
          body: composed.body,
          booking_url: bookingUrl,
          firewall_passed: firewallPassed,
          firewall_score: firewallScore,
          firewall_violations: violations,
          outbox_id: outboxId,
        });
      }

      await recordAiSpend({
        d1,
        tenantId,
        user,
        microcents: 1500,
        action: 'events.generate_outreach',
        nowMs,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'events.outreach_generated',
        actorId: user.email,
        entityType: 'event',
        entityId: event.id,
        payload: {
          phase,
          channel,
          drafts_count: drafts.length,
          pushed_to_outbox: pushToOutbox,
          all_passed: drafts.every((d) => d.firewall_passed),
        },
        createdAt: nowStr,
      });

      const outboxCreatedIds = drafts
        .map((d) => d.outbox_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);

      return attachQuotaWarningHeader(
        jsonRes({
          event_id: event.id,
          phase,
          channel,
          booking_url: bookingUrl,
          pushed_to_outbox: pushToOutbox,
          outbox_created_ids: outboxCreatedIds,
          drafts,
        }),
        gov.warningHeader,
      );
    }

    // 9. POST /events/:id/generate-proof-room
    if (segs.length === 3 && sub === 'generate-proof-room' && method === 'POST') {
      const body = (await readBodyJson(c, true)) ?? {};
      const theme: StudioLandingTheme =
        typeof body.theme === 'string' && VALID_STUDIO_THEMES.has(body.theme as StudioLandingTheme)
          ? (body.theme as StudioLandingTheme)
          : 'averse_noir';

      const [existingLandings, pools] = await Promise.all([
        listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings'),
        listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      ]);

      const slug = slugifyText(`event-${event.slug}`, `event-${event.id}`).slice(0, 76);
      const bookingSlug =
        typeof body.booking_slug === 'string' && body.booking_slug.trim()
          ? body.booking_slug.trim()
          : pools[0]?.slug ?? 'founders-discovery';
      const videoId =
        typeof body.video_id === 'string' && body.video_id.trim() ? body.video_id.trim() : null;
      const videoTitle =
        typeof body.video_title === 'string' && body.video_title.trim()
          ? stripAiDashes(body.video_title).slice(0, 140)
          : videoId
            ? `${event.name} Executive Preview`
            : null;

      const existing =
        (event.proof_room_id
          ? existingLandings.find((l) => l.id === event.proof_room_id)
          : undefined) ??
        existingLandings.find((l) => l.slug.toLowerCase() === slug) ??
        null;

      const landing = buildEventProofRoomRecord({
        existing,
        event,
        slug,
        theme,
        bookingSlug,
        videoId,
        videoTitle,
        ownerUserId: user.id,
        nowStr,
      });

      if (typeof body.headline === 'string' && body.headline.trim()) {
        landing.headline = stripAiDashes(body.headline).slice(0, 180);
      }

      await putRecord(d1, tenantId, 'studio_landings', landing.id, landing, {
        isSample: false,
        createdAt: landing.created_at,
        updatedAt: nowStr,
      });

      const updatedEvent: EventRecord = {
        ...event,
        proof_room_id: landing.id,
        proof_room_slug: landing.slug,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'events', updatedEvent.id, updatedEvent, {
        isSample: false,
        createdAt: updatedEvent.created_at,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'events.proof_room_published',
        actorId: user.email,
        entityType: 'event',
        entityId: event.id,
        payload: {
          landing_id: landing.id,
          slug: landing.slug,
          theme: landing.theme,
          booking_slug: bookingSlug,
        },
        createdAt: nowStr,
      });

      const publicPath = `/p/${landing.slug}`;
      return jsonRes({
        event: updatedEvent,
        landing: { ...landing, url: publicPath },
        public_path: publicPath,
        public_url: `${origin}${publicPath}`,
      });
    }

    // 10. Sessions CRUD (`/events/:id/sessions*`)
    if (sub === 'sessions') {
      if (segs.length === 3 && method === 'GET') {
        const sessions = (await listRecords<EventSessionRecord>(d1, tenantId, 'event_sessions'))
          .filter((s) => s.event_id === event.id)
          .sort(
            (a, b) =>
              a.day_date.localeCompare(b.day_date) || a.start_time.localeCompare(b.start_time),
          );
        return jsonRes({ sessions, total: sessions.length });
      }

      if (segs.length === 3 && method === 'POST') {
        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');
        const title =
          typeof body.title === 'string' ? stripAiDashes(body.title).slice(0, 180) : '';
        if (title.length < 2) {
          return errorRes(400, 'validation_error', 'Session `title` is required.');
        }

        const record: EventSessionRecord = {
          id: newPrefixedId('evsess'),
          event_id: event.id,
          title,
          stage: typeof body.stage === 'string' ? stripAiDashes(body.stage).slice(0, 80) : 'Main Stage',
          day_date:
            typeof body.day_date === 'string' && body.day_date.trim()
              ? body.day_date.trim().slice(0, 32)
              : event.start_date,
          start_time:
            typeof body.start_time === 'string' && body.start_time.trim()
              ? body.start_time.trim().slice(0, 16)
              : '10:00',
          end_time:
            typeof body.end_time === 'string' && body.end_time.trim()
              ? body.end_time.trim().slice(0, 16)
              : '10:45',
          speaker_names: cleanStringArray(body.speaker_names, 12, 80),
          target_companies: cleanStringArray(body.target_companies, 15, 80),
          assigned_owner:
            typeof body.assigned_owner === 'string' && body.assigned_owner.trim()
              ? stripAiDashes(body.assigned_owner).slice(0, 80)
              : pickAssignedOwner(event.owners, title),
          priority:
            typeof body.priority === 'string' &&
            VALID_SESSION_PRIORITIES.has(body.priority as EventSessionRecord['priority'])
              ? (body.priority as EventSessionRecord['priority'])
              : 'high',
          status:
            typeof body.status === 'string' &&
            VALID_SESSION_STATUSES.has(body.status as EventSessionRecord['status'])
              ? (body.status as EventSessionRecord['status'])
              : 'planned',
          notes: typeof body.notes === 'string' ? stripAiDashes(body.notes).slice(0, 1000) : '',
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'event_sessions', record.id, record, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        return jsonRes(record, 201);
      }

      const sessionId = decodeURIComponent(segs[3] ?? '');
      if (!sessionId) return null;
      const session = await getRecord<EventSessionRecord>(
        d1,
        tenantId,
        'event_sessions',
        sessionId,
      );
      if (!session || session.event_id !== event.id) {
        return errorRes(404, 'not_found', `Session "${sessionId}" not found.`);
      }

      if (segs.length === 4 && method === 'PATCH') {
        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

        const updated: EventSessionRecord = {
          ...session,
          title:
            typeof body.title === 'string' && body.title.trim()
              ? stripAiDashes(body.title).slice(0, 180)
              : session.title,
          stage:
            typeof body.stage === 'string'
              ? stripAiDashes(body.stage).slice(0, 80)
              : session.stage,
          day_date:
            typeof body.day_date === 'string' && body.day_date.trim()
              ? body.day_date.trim().slice(0, 32)
              : session.day_date,
          start_time:
            typeof body.start_time === 'string' && body.start_time.trim()
              ? body.start_time.trim().slice(0, 16)
              : session.start_time,
          end_time:
            typeof body.end_time === 'string' && body.end_time.trim()
              ? body.end_time.trim().slice(0, 16)
              : session.end_time,
          speaker_names:
            body.speaker_names !== undefined
              ? cleanStringArray(body.speaker_names, 12, 80)
              : session.speaker_names,
          target_companies:
            body.target_companies !== undefined
              ? cleanStringArray(body.target_companies, 15, 80)
              : session.target_companies,
          assigned_owner:
            typeof body.assigned_owner === 'string'
              ? stripAiDashes(body.assigned_owner).slice(0, 80)
              : session.assigned_owner,
          priority:
            typeof body.priority === 'string' &&
            VALID_SESSION_PRIORITIES.has(body.priority as EventSessionRecord['priority'])
              ? (body.priority as EventSessionRecord['priority'])
              : session.priority,
          status:
            typeof body.status === 'string' &&
            VALID_SESSION_STATUSES.has(body.status as EventSessionRecord['status'])
              ? (body.status as EventSessionRecord['status'])
              : session.status,
          notes:
            typeof body.notes === 'string'
              ? stripAiDashes(body.notes).slice(0, 1000)
              : session.notes,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'event_sessions', updated.id, updated, {
          isSample: false,
          createdAt: updated.created_at,
          updatedAt: nowStr,
        });
        return jsonRes(updated);
      }

      if (segs.length === 4 && method === 'DELETE') {
        await deleteRecord(d1, tenantId, 'event_sessions', session.id);
        return jsonRes({ deleted: true, id: session.id });
      }

      return null;
    }

    // 11. Dinners CRUD (`/events/:id/dinners*`)
    if (sub === 'dinners') {
      const parseGuests = (raw: unknown): EventDinnerGuest[] => {
        if (!Array.isArray(raw)) return [];
        const out: EventDinnerGuest[] = [];
        for (const item of raw.slice(0, 60)) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const gName = typeof obj.name === 'string' ? stripAiDashes(obj.name).slice(0, 100) : '';
          if (!gName) continue;
          const gStatus: EventDinnerGuest['status'] =
            typeof obj.status === 'string' &&
            VALID_GUEST_STATUSES.has(obj.status as EventDinnerGuest['status'])
              ? (obj.status as EventDinnerGuest['status'])
              : 'invited';
          out.push({
            id:
              typeof obj.id === 'string' && obj.id.trim()
                ? obj.id.trim().slice(0, 64)
                : newPrefixedId('gst'),
            name: gName,
            company:
              typeof obj.company === 'string' ? stripAiDashes(obj.company).slice(0, 100) : '',
            title: typeof obj.title === 'string' ? stripAiDashes(obj.title).slice(0, 100) : '',
            status: gStatus,
            dietary:
              typeof obj.dietary === 'string' ? stripAiDashes(obj.dietary).slice(0, 80) : 'None',
          });
        }
        return out;
      };

      if (segs.length === 3 && method === 'GET') {
        const dinners = (await listRecords<EventDinnerRecord>(d1, tenantId, 'event_dinners'))
          .filter((d) => d.event_id === event.id)
          .sort((a, b) => a.date_time.localeCompare(b.date_time));
        return jsonRes({ dinners, total: dinners.length });
      }

      if (segs.length === 3 && method === 'POST') {
        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');
        const title =
          typeof body.title === 'string' ? stripAiDashes(body.title).slice(0, 180) : '';
        if (title.length < 2) {
          return errorRes(400, 'validation_error', 'Dinner `title` is required.');
        }

        const record: EventDinnerRecord = {
          id: newPrefixedId('evdin'),
          event_id: event.id,
          title,
          venue: typeof body.venue === 'string' ? stripAiDashes(body.venue).slice(0, 120) : '',
          address:
            typeof body.address === 'string' ? stripAiDashes(body.address).slice(0, 200) : '',
          date_time:
            typeof body.date_time === 'string' && body.date_time.trim()
              ? body.date_time.trim().slice(0, 48)
              : `${event.start_date}T20:00:00Z`,
          host_owner:
            typeof body.host_owner === 'string' && body.host_owner.trim()
              ? stripAiDashes(body.host_owner).slice(0, 80)
              : event.owners[0] ?? 'Tony Walteur',
          max_seats:
            typeof body.max_seats === 'number' && Number.isFinite(body.max_seats)
              ? Math.max(2, Math.min(120, Math.round(body.max_seats)))
              : 12,
          luma_url:
            typeof body.luma_url === 'string' && isSafePublicWebUrl(body.luma_url)
              ? body.luma_url.trim()
              : '',
          status:
            typeof body.status === 'string' &&
            VALID_DINNER_STATUSES.has(body.status as EventDinnerRecord['status'])
              ? (body.status as EventDinnerRecord['status'])
              : 'planning',
          guests: parseGuests(body.guests),
          notes: typeof body.notes === 'string' ? stripAiDashes(body.notes).slice(0, 1000) : '',
          created_at: nowStr,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'event_dinners', record.id, record, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
        return jsonRes(record, 201);
      }

      const dinnerId = decodeURIComponent(segs[3] ?? '');
      if (!dinnerId) return null;
      const dinner = await getRecord<EventDinnerRecord>(d1, tenantId, 'event_dinners', dinnerId);
      if (!dinner || dinner.event_id !== event.id) {
        return errorRes(404, 'not_found', `Dinner "${dinnerId}" not found.`);
      }

      if (segs.length === 4 && method === 'PATCH') {
        const body = await readBodyJson(c);
        if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

        const updated: EventDinnerRecord = {
          ...dinner,
          title:
            typeof body.title === 'string' && body.title.trim()
              ? stripAiDashes(body.title).slice(0, 180)
              : dinner.title,
          venue:
            typeof body.venue === 'string'
              ? stripAiDashes(body.venue).slice(0, 120)
              : dinner.venue,
          address:
            typeof body.address === 'string'
              ? stripAiDashes(body.address).slice(0, 200)
              : dinner.address,
          date_time:
            typeof body.date_time === 'string' && body.date_time.trim()
              ? body.date_time.trim().slice(0, 48)
              : dinner.date_time,
          host_owner:
            typeof body.host_owner === 'string' && body.host_owner.trim()
              ? stripAiDashes(body.host_owner).slice(0, 80)
              : dinner.host_owner,
          max_seats:
            typeof body.max_seats === 'number' && Number.isFinite(body.max_seats)
              ? Math.max(2, Math.min(120, Math.round(body.max_seats)))
              : dinner.max_seats,
          luma_url:
            typeof body.luma_url === 'string'
              ? body.luma_url.trim() === ''
                ? ''
                : isSafePublicWebUrl(body.luma_url)
                  ? body.luma_url.trim()
                  : dinner.luma_url
              : dinner.luma_url,
          status:
            typeof body.status === 'string' &&
            VALID_DINNER_STATUSES.has(body.status as EventDinnerRecord['status'])
              ? (body.status as EventDinnerRecord['status'])
              : dinner.status,
          guests: body.guests !== undefined ? parseGuests(body.guests) : dinner.guests,
          notes:
            typeof body.notes === 'string'
              ? stripAiDashes(body.notes).slice(0, 1000)
              : dinner.notes,
          updated_at: nowStr,
        };

        await putRecord(d1, tenantId, 'event_dinners', updated.id, updated, {
          isSample: false,
          createdAt: updated.created_at,
          updatedAt: nowStr,
        });
        return jsonRes(updated);
      }

      if (segs.length === 4 && method === 'DELETE') {
        await deleteRecord(d1, tenantId, 'event_dinners', dinner.id);
        return jsonRes({ deleted: true, id: dinner.id });
      }

      return null;
    }

    // 12. GET /events/:id/roi
    if (segs.length === 3 && sub === 'roi' && method === 'GET') {
      const [allProspects, allSessions, allDeals] = await Promise.all([
        listRecords<EventProspectRecord>(d1, tenantId, 'event_prospects'),
        listRecords<EventSessionRecord>(d1, tenantId, 'event_sessions'),
        listRecords<DealRecord>(d1, tenantId, 'deals'),
      ]);

      const evtProspects = allProspects.filter((p) => p.event_id === event.id);
      const evtSessions = allSessions.filter((s) => s.event_id === event.id);
      const roi = computeEventRoi(event, evtProspects, evtSessions, allDeals);
      return jsonRes(roi);
    }

    return null;
  } catch (err) {
    if (err instanceof GovernanceHttpError) {
      const res = errorRes(err.status, err.code, err.message, err.extra);
      if (err.retryAfterSeconds !== undefined) {
        res.headers.set('Retry-After', String(err.retryAfterSeconds));
      }
      return res;
    }
    throw err;
  }
}
