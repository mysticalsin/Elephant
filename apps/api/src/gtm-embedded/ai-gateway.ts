import type {
  ActivityRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  PipelineRecord,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import { extractWorkersAiText, isSafeHttpUrl } from './ai-engine.js';
import {
  adminForbiddenResponse,
  attachQuotaWarningHeader,
  checkProviderCircuit,
  enforceAiGovernance,
  GovernanceHttpError,
  isForbiddenByOwnership,
  ownerForbiddenResponse,
  recordAiSpend,
  recordProviderOutcome,
} from './governance.js';
import {
  appendAudit,
  deleteRecord,
  ensureSchema,
  getMeta,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
  setMeta,
} from './store.js';
import {
  auditLandingCro,
  buildLandingJsonLd,
  renderLandingLlmsTxt,
  type ValueEquationInput,
} from './landing-cro.js';

export type AiProviderMode = 'lmstudio_local' | 'lmstudio_remote' | 'edge_ai';

export type StudioLandingTheme =
  | 'averse_noir'
  | 'bruine_editorial'
  | 'pousse_daylight'
  | 'ardoise_minimal';

export type StudioLandingSectionKind =
  | 'narrative'
  | 'proof_grid'
  | 'video_reel'
  | 'booking_embed'
  | 'docusign_cta'
  | 'lead_form'
  | 'faq';

export interface StudioLandingMetric {
  label: string;
  value: string;
  detail: string;
}

export interface StudioLandingSectionItem {
  heading: string;
  body: string;
  tag?: string;
}

export interface StudioLandingSection {
  id: string;
  kind: StudioLandingSectionKind;
  enabled: boolean;
  title: string;
  subtitle: string;
  items: StudioLandingSectionItem[];
}

export interface StudioLandingEmbeds {
  video_id: string | null;
  video_title: string | null;
  booking_slug: string | null;
  envelope_token: string | null;
  envelope_title: string | null;
  lead_capture_enabled: boolean;
}

export interface StudioLandingRecord {
  id: string;
  slug: string;
  title: string;
  target_company: string;
  target_persona: string;
  status: 'draft' | 'published';
  theme: StudioLandingTheme;
  eyebrow: string;
  headline: string;
  subheadline: string;
  cta_primary_label: string;
  cta_primary_href: string;
  metrics: StudioLandingMetric[];
  sections: StudioLandingSection[];
  embeds: StudioLandingEmbeds;
  generated_by_model: string;
  views_count: number;
  leads_count: number;
  owner_user_id?: string | null | undefined;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface AiProfileRecord {
  id: string;
  active_provider: AiProviderMode;
  local_url: string;
  remote_url: string;
  default_model: string;
  temperature: number;
  fallback_to_edge: boolean;
  has_remote_key: boolean;
  updated_at: string;
}

export interface AiModelDescriptor {
  id: string;
  name: string;
  provider: AiProviderMode;
  context_window?: number;
}

export interface StudioLandingLeadInput {
  name: string;
  email: string;
  company?: string | undefined;
  role?: string | undefined;
  note?: string | undefined;
}

export interface StudioLandingLeadResult {
  ok: true;
  message: string;
  contact_id: string;
  company_id: string | null;
  deal_id: string | null;
  leads_count: number;
}

export const EDGE_AI_PRIMARY_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const EDGE_AI_COMPACT_MODEL = '@cf/meta/llama-3.1-8b-instruct';

export const BUILTIN_EDGE_MODELS: readonly AiModelDescriptor[] = [
  {
    id: EDGE_AI_PRIMARY_MODEL,
    name: 'Llama 3.3 70B Instruct (Edge Fast)',
    provider: 'edge_ai',
    context_window: 32768,
  },
  {
    id: EDGE_AI_COMPACT_MODEL,
    name: 'Llama 3.1 8B Instruct (Edge Compact)',
    provider: 'edge_ai',
    context_window: 16384,
  },
];

const SLUG_RE = /^[a-z0-9-]{3,80}$/;
const REMOTE_TIMEOUT_MS = 15_000;
const VALID_THEMES: ReadonlySet<StudioLandingTheme> = new Set([
  'averse_noir',
  'bruine_editorial',
  'pousse_daylight',
  'ardoise_minimal',
]);
const VALID_SECTION_KINDS: ReadonlySet<StudioLandingSectionKind> = new Set([
  'narrative',
  'proof_grid',
  'video_reel',
  'booking_embed',
  'docusign_cta',
  'lead_form',
  'faq',
]);
const VALID_PROVIDERS: ReadonlySet<AiProviderMode> = new Set([
  'lmstudio_local',
  'lmstudio_remote',
  'edge_ai',
]);
const CONSUMER_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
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

function errorRes(status: number, code: string, error: string): Response {
  return jsonRes(
    {
      code,
      error,
      request_id: crypto.randomUUID(),
    },
    status,
  );
}

/** Strips em/en dashes and double hyphens from generated copy. */
function sanitizeCopy(raw: string): string {
  return raw
    .replace(/\s*[\u2014\u2013]\s*/g, ', ')
    .replace(/\s+--\s+/g, ', ')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isValidStudioSlug(slug: string): boolean {
  const clean = slug.trim().toLowerCase();
  return SLUG_RE.test(clean) && !clean.includes('montu');
}

function slugifyTarget(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/montu/g, 'rain')
    .slice(0, 52);
  const candidate = clean.length >= 2 ? `rain-${clean}` : 'rain-briefing';
  return candidate.slice(0, 72);
}

function isPrivateOrRestrictedIpv4(hostname: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const octets = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ];
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

/**
 * Strict SSRF guard for server-side outbound calls to remote OpenAI-compatible servers.
 * Permits public HTTPS endpoints only, rejecting loopback, RFC1918, link-local, metadata,
 * IPv6 literals, credentials-in-URL, and obfuscated numeric hosts.
 */
export function isSafePublicHttpsUrl(raw: string | null | undefined): string | null {
  if (!isSafeHttpUrl(raw)) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return null;
  if (host.startsWith('[') || host.includes(':')) return null;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host === 'metadata.google.internal'
  ) {
    return null;
  }
  // Reject integer / hex / octal IP representations (e.g. 2130706433 or 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && isPrivateOrRestrictedIpv4(host)) return null;

  return parsed.toString().replace(/\/+$/, '');
}

function isSafeLocalEndpointUrl(raw: string): boolean {
  if (!isSafeHttpUrl(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

interface StoredAiProfileRecord extends AiProfileRecord {
  /** True once a user explicitly saves AI settings via PUT /ai/profile. */
  user_configured?: boolean;
}

function defaultAiProfile(nowStr: string): AiProfileRecord {
  return {
    id: 'default',
    active_provider: 'edge_ai',
    local_url: 'http://localhost:1234/v1',
    remote_url: '',
    default_model: EDGE_AI_PRIMARY_MODEL,
    temperature: 0.4,
    fallback_to_edge: true,
    has_remote_key: false,
    updated_at: nowStr,
  };
}

/**
 * Normalizes stored AI profiles so untouched legacy records seeded with `'lmstudio_local'`
 * (without a custom remote URL or explicit user configuration) automatically upgrade to `'edge_ai'`.
 */
function normalizeAiProfile(record: StoredAiProfileRecord): AiProfileRecord {
  if (
    !record.user_configured &&
    record.active_provider === 'lmstudio_local' &&
    !record.remote_url &&
    !record.default_model
  ) {
    return {
      ...record,
      active_provider: 'edge_ai',
      default_model: EDGE_AI_PRIMARY_MODEL,
    };
  }
  if (record.active_provider === 'edge_ai' && !record.default_model) {
    return {
      ...record,
      default_model: EDGE_AI_PRIMARY_MODEL,
    };
  }
  return record;
}

async function getOrInitAiProfile(
  d1: D1Database,
  tenantId: string,
  nowStr: string,
): Promise<AiProfileRecord> {
  const stored = await getRecord<StoredAiProfileRecord>(d1, tenantId, 'ai_profiles', 'default');
  return normalizeAiProfile(stored ?? defaultAiProfile(nowStr));
}

function toPublicAiProfile(record: AiProfileRecord): AiProfileRecord {
  return {
    id: record.id,
    active_provider: record.active_provider,
    local_url: record.local_url,
    remote_url: record.remote_url,
    default_model: record.default_model,
    temperature: record.temperature,
    fallback_to_edge: record.fallback_to_edge,
    has_remote_key: Boolean(record.has_remote_key),
    updated_at: record.updated_at,
  };
}

const STUDIO_LANDINGS_SHOWCASE_META_KEY = 'studio_landings_showcase_v3';

function buildSeededLandings(nowStr: string): StudioLandingRecord[] {
  return [
    {
      id: 'land_rain_northwind_cloud',
      slug: 'rain-northwind-cloud',
      title: 'Rain x Northwind Cloud: Sovereign AI Delivery in 6 Weeks',
      target_company: 'Northwind Cloud',
      target_persona: 'VP of Platform Engineering',
      status: 'published',
      theme: 'averse_noir',
      eyebrow: 'RAIN ENTERPRISE · DROP BRIEFING · NORTHWIND CLOUD',
      headline: 'Sovereign AI delivery in 6 weeks, built inside your infrastructure.',
      subheadline:
        'A dedicated Rain Enterprise pod deploying a private Reservoir of verified engineering methods, tenant-isolated model routing, and cryptographic execution receipts without exposing proprietary intellectual property.',
      cta_primary_label: 'Book Architecture Briefing',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Time to Production',
          value: '6 Weeks',
          detail: 'From security baseline sign-off to live rollout across 120 platform engineers.',
        },
        {
          label: 'EU Data Residency',
          value: '100%',
          detail: 'Zero external model training retention with tenant-isolated inference routing.',
        },
        {
          label: 'Engineering Velocity',
          value: '3.4x',
          detail: 'Measured reduction in platform ticket and incident triage cycle times.',
        },
      ],
      sections: [
        {
          id: 'sec_nw_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'Why Northwind Cloud partners with Rain Enterprise',
          subtitle: 'Built for regulated infrastructure teams that keep full authority over rights, versions, budget, and receipts.',
          items: [
            {
              heading: 'Sovereign Reservoir gateway from day one',
              body: 'Retain Northwind architecture methods in a private Reservoir that routes sensitive repository context inside your VPC boundaries with deterministic policy checks.',
              tag: 'Reservoir',
            },
            {
              heading: 'Co-delivered with named Rainmakers',
              body: 'Principal architects embed alongside Northwind staff leads so internal ownership transfers cleanly at week six with peer-reviewed runbooks and frozen v2.1 baselines.',
              tag: 'Rainmakers',
            },
            {
              heading: 'Cryptographic execution receipts on every run',
              body: 'Every prompt, method version, budget ceiling, and automated action emits a verifiable receipt designed for enterprise security and board audits.',
              tag: 'Governance',
            },
          ],
        },
        {
          id: 'sec_nw_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Six-week delivery milestones & Reservoir proof',
          subtitle: 'Concrete production checkpoints reviewed fortnightly with Northwind platform leadership.',
          items: [
            {
              heading: 'Weeks 1 to 2: VPC Topology & Security Baseline',
              body: 'Establish tenant-isolated routing, zero-egress policy checks, and benchmark sovereign models against live Northwind engineering workflows.',
              tag: 'Phase 01 · v2.1',
            },
            {
              heading: 'Weeks 3 to 4: Pilot Workflow Integration',
              body: 'Ship CI triage, incident synthesis, and internal SDK methods directly into platform squads with real-time latency and cost ceilings.',
              tag: 'Phase 02 · v2.2',
            },
            {
              heading: 'Weeks 5 to 6: Fleet Rollout & Handoff',
              body: 'Graduate to 120 engineers with Reservoir rights governance, automated evaluation harnesses, and internal Rainmaker certification.',
              tag: 'Phase 03 · v3.0',
            },
          ],
        },
        {
          id: 'sec_nw_video',
          kind: 'video_reel',
          enabled: true,
          title: 'Architecture walkthrough proof film',
          subtitle: 'Watch the Rain sovereign Reservoir gateway executing end-to-end inside enterprise cloud boundaries.',
          items: [
            {
              heading: '00:00 Sovereign routing & zero-egress guardrails',
              body: 'Live policy inspection showing how sensitive source code stays isolated inside EU cloud boundaries.',
              tag: 'Chapter 01',
            },
            {
              heading: '01:05 Reservoir version locking & budget caps',
              body: 'Walkthrough of frozen v2.1 engineering methods, role-scoped permissions, and real-time spend ceilings.',
              tag: 'Chapter 02',
            },
            {
              heading: '02:10 Execution receipts & week-six handoff',
              body: 'Tamper-evident audit ledger review built for CISO sign-off and automated compliance reporting.',
              tag: 'Chapter 03',
            },
          ],
        },
        {
          id: 'sec_nw_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Schedule your technical scoping session',
          subtitle: 'Pick a live slot with Rain principal architects to map Northwind deployment boundaries and pilot milestones.',
          items: [
            {
              heading: '30-minute Principal Architecture Session',
              body: 'Review target workloads, VPC deployment topology, and the week-one security checklist.',
              tag: 'Live 5-Day Slots',
            },
          ],
        },
        {
          id: 'sec_nw_docusign',
          kind: 'docusign_cta',
          enabled: true,
          title: 'Fast-track Phase 1 kickoff in the Agreement Room',
          subtitle: 'Review the fixed-scope order form, inspect SHA-256 verification, and countersign directly online.',
          items: [
            {
              heading: 'Rain x Northwind Cloud Enterprise Order Form',
              body: 'Includes mutual confidentiality terms, 6-week milestone acceptance criteria, and full IP ownership transfer.',
              tag: 'Elephant Sign',
            },
          ],
        },
        {
          id: 'sec_nw_faq',
          kind: 'faq',
          enabled: true,
          title: 'Executive & architecture FAQ',
          subtitle: 'Direct answers for Northwind engineering leadership, InfoSec, and procurement.',
          items: [
            {
              heading: 'Does any Northwind source code or prompt data ever leave our EU cloud boundary?',
              body: 'Never. All Reservoir methods and model inference execute inside tenant-isolated EU boundaries with zero external retention or third-party model training.',
            },
            {
              heading: 'How does Reservoir versioning prevent silent workflow regressions?',
              body: 'Every published engineering method is pinned to an immutable version such as v2.1. Squads promote upgrades through peer review and keep deterministic rollback receipts.',
            },
            {
              heading: 'Who owns the playbooks and custom adapters delivered during the 6-week rollout?',
              body: 'Northwind Cloud retains 100% ownership of all custom methods, evaluation harnesses, and integration adapters built in your private Reservoir.',
            },
            {
              heading: 'What telemetry do InfoSec and FinOps receive each week?',
              body: 'Both teams receive cryptographic execution receipts covering actor identity, method version, token spend against budget ceiling, and policy verification status.',
            },
          ],
        },
        {
          id: 'sec_nw_lead',
          kind: 'lead_form',
          enabled: true,
          title: 'Request the full technical dossier',
          subtitle: 'Share your stakeholders or deployment questions and Rain will respond within one business day.',
          items: [],
        },
      ],
      embeds: {
        video_id: 'vid_rain_northwind_arch',
        video_title: 'Northwind Cloud Sovereign AI Architecture Walkthrough',
        booking_slug: 'founders-discovery',
        envelope_token: 'rain_northwind_order_demo_2026',
        envelope_title: 'Rain x Northwind Cloud Enterprise Order Form',
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 184,
      leads_count: 14,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
    {
      id: 'land_rain_qonto_revops',
      slug: 'rain-qonto-revops',
      title: 'Rain x Qonto: Pan-European Revenue Governance Across 5 Markets',
      target_company: 'Qonto',
      target_persona: 'VP of Revenue Operations',
      status: 'published',
      theme: 'bruine_editorial',
      eyebrow: 'RAIN ENTERPRISE DOSSIER · QONTO · EMEA REVOPS',
      headline: 'Pan-European revenue governance across 5 markets, built on one Reservoir.',
      subheadline:
        'Unify multi-country account research, cited outbound playbooks, and executive deal reviews inside a governed private Reservoir shared by commercial teams in France, Germany, Italy, Spain, and Austria.',
      cta_primary_label: 'Book RevOps Architecture Review',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Qualified Pipeline Lift',
          value: '€2.4M',
          detail: 'Incremental enterprise pipeline attributed to governed multi-market revenue methods.',
        },
        {
          label: 'Cycle Compression',
          value: '42%',
          detail: 'Faster progression from first executive buying signal to countersigned order form.',
        },
        {
          label: 'EMEA Coverage',
          value: '5 Markets',
          detail: 'FR, DE, IT, ES, and AT playbooks governed under one versioned Reservoir.',
        },
      ],
      sections: [
        {
          id: 'sec_qo_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'Calm revenue discipline across every European territory',
          subtitle: 'Replace ad-hoc prompts and fragmented regional sheets with peer-reviewed commercial methods.',
          items: [
            {
              heading: 'Cited account research before every commercial touch',
              body: 'Every outbound brief and executive note cites verified company filings, hiring signals, and local market nuances before human approval.',
              tag: 'Precision',
            },
            {
              heading: 'One Reservoir, five localized market dialects',
              body: 'RevOps locks core qualification standards at v2.1 while country leads maintain localized tone and compliance guardrails across France, Germany, Italy, Spain, and Austria.',
              tag: 'Localization',
            },
            {
              heading: 'Transparent attribution from signal to closed-won',
              body: 'Every outreach touch, booked briefing, and signed agreement writes back to Qonto pipeline analytics with full execution receipts.',
              tag: 'Attribution',
            },
          ],
        },
        {
          id: 'sec_qo_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Verified EMEA RevOps pilot milestones',
          subtitle: 'Structured rollout designed for multi-country commercial teams without disrupting active quarters.',
          items: [
            {
              heading: 'Weeks 1 to 2: CRM Signal Mapping & GDPR Audit',
              body: 'Connect existing account hierarchy, verify suppression rules across all five EU jurisdictions, and publish initial v2.0 outbound methods.',
              tag: 'Phase 01 · FR + DE',
            },
            {
              heading: 'Weeks 3 to 4: Live Multi-Market Pod Execution',
              body: 'Enable 45 enterprise AEs and BDRs with human-approved drafting, live booking routing, and executive account microsites.',
              tag: 'Phase 02 · IT + ES',
            },
            {
              heading: 'Weeks 5 to 6: Full 5-Market Scale & Forecast Sync',
              body: 'Standardize weekly executive pipeline reviews on live Reservoir conversion receipts with automated rep coaching signals.',
              tag: 'Phase 03 · 5 Markets',
            },
          ],
        },
        {
          id: 'sec_qo_video',
          kind: 'video_reel',
          enabled: true,
          title: 'Qonto EMEA RevOps pilot walkthrough film',
          subtitle: 'Inspect live multi-market playbook governance, human approval gates, and deal room conversion.',
          items: [
            {
              heading: '00:00 Multi-country account briefing synthesis',
              body: 'See how FR and DE squads generate cited executive dossiers in under 90 seconds.',
              tag: 'Chapter 01',
            },
            {
              heading: '01:12 Humanizer quality gate & GDPR suppression',
              body: 'Every outbound note passes deterministic tone, citation, and regional opt-out checks before send.',
              tag: 'Chapter 02',
            },
            {
              heading: '02:05 Executive microsite to signed agreement',
              body: 'Follow a live EMEA prospect from bespoke briefing link to booked call and signed NDA.',
              tag: 'Chapter 03',
            },
          ],
        },
        {
          id: 'sec_qo_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Review the 5-market Qonto blueprint',
          subtitle: 'Choose a live 30-minute slot with Rain RevOps partners to inspect territory rollout metrics.',
          items: [
            {
              heading: 'EMEA Revenue Governance Working Session',
              body: 'Walk through country-specific playbooks, CRM sync architecture, and pilot success criteria.',
              tag: 'Direct Availability',
            },
          ],
        },
        {
          id: 'sec_qo_docusign',
          kind: 'docusign_cta',
          enabled: true,
          title: 'Mutual NDA & RevOps pilot scope',
          subtitle: 'Inspect the verified legal agreement room and execute online with cryptographic SHA-256 sealing.',
          items: [
            {
              heading: 'Rain x Qonto Pan-European RevOps Mutual NDA',
              body: 'Standard EU confidentiality protection, GDPR processing terms, and 6-week pilot boundaries.',
              tag: 'Elephant Sign',
            },
          ],
        },
        {
          id: 'sec_qo_faq',
          kind: 'faq',
          enabled: true,
          title: 'RevOps & compliance clarity',
          subtitle: 'Key answers for Qonto revenue leadership, legal counsel, and country general managers.',
          items: [
            {
              heading: 'How does Rain handle strict GDPR opt-out rules across France and Germany?',
              body: 'Regional suppression lists and automated unsubscribe detectors are enforced centrally before any draft enters the approval queue, leaving an immutable compliance receipt.',
            },
            {
              heading: 'Can our country heads tailor messaging without breaking RevOps governance?',
              body: 'Yes. Reservoir separates locked core qualification criteria from localized language modules so regional leaders keep authenticity while leadership keeps consistency.',
            },
            {
              heading: 'Does Rain replace our existing CRM or enrich it in place?',
              body: 'Rain operates cleanly alongside your existing CRM, syncing contacts, booked sessions, and conversion receipts without requiring a disruptive data migration.',
            },
            {
              heading: 'How quickly do AEs and BDRs see measurable time savings?',
              body: 'Pilot squads typically save 6 to 8 hours per rep per week by week two while lifting executive reply quality through cited account briefs.',
            },
          ],
        },
        {
          id: 'sec_qo_lead',
          kind: 'lead_form',
          enabled: true,
          title: 'Share your priority EMEA territories',
          subtitle: 'Tell us which markets and commercial squads you want included in the initial pilot cohort.',
          items: [],
        },
      ],
      embeds: {
        video_id: 'vid_rain_qonto_pilot',
        video_title: 'Qonto Pan-European RevOps Governance Pilot Film',
        booking_slug: 'founders-discovery',
        envelope_token: 'rain_veridian_nda_signed_2026',
        envelope_title: 'Rain x Qonto Pan-European RevOps Mutual NDA',
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 142,
      leads_count: 11,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
    {
      id: 'land_rain_spendesk_governance',
      slug: 'rain-spendesk-governance',
      title: 'Rain Enterprise for Spendesk: Governed Reservoir & AI Compliance',
      target_company: 'Spendesk',
      target_persona: 'CISO & VP of Procurement',
      status: 'published',
      theme: 'pousse_daylight',
      eyebrow: 'RAIN ENTERPRISE · RESERVOIR GOVERNANCE · SPENDESK',
      headline: 'Your expertise, kept and raised under verifiable enterprise governance.',
      subheadline:
        'Retain internal Spendesk finance, legal, and procurement methods inside a private Reservoir with role-scoped rights, frozen method versions, hard budget ceilings, and cryptographic execution receipts.',
      cta_primary_label: 'Schedule Security & Governance Review',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Governed SLA',
          value: '99.9%',
          detail: 'Deterministic policy enforcement with real-time execution receipt verification.',
        },
        {
          label: 'Compliance Posture',
          value: 'Zero PII Leak',
          detail: 'Strict EU boundary isolation with automated sensitive-field redaction before inference.',
        },
        {
          label: 'Procurement Velocity',
          value: '14 Days',
          detail: 'Complete DPA execution, security review pack, and private Reservoir launch.',
        },
      ],
      sections: [
        {
          id: 'sec_sp_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'You stay in command at every step: Rights, Versions, Budget, Receipts',
          subtitle: 'Enterprise AI adoption succeeds when security, legal, and finance controls are built into the product architecture.',
          items: [
            {
              heading: 'Granular rights per business unit and method',
              body: 'Assign publication, review, and execution permissions across Legal, Procurement, Finance, and Sales Ops with full SSO and RBAC alignment.',
              tag: 'Rights',
            },
            {
              heading: 'Frozen production versions (v2.1) with peer sign-off',
              body: 'Lock high-stakes vendor review and contract workflows to audited revisions so no team executes unverified prompts in production.',
              tag: 'Versions',
            },
            {
              heading: 'Hard budget ceilings and transparent full-cost reporting',
              body: 'Enforce department-level inference caps with automatic alerting and per-execution cost attribution tied directly to accepted business outcomes.',
              tag: 'Budget',
            },
          ],
        },
        {
          id: 'sec_sp_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Spendesk Reservoir controls & compliance proof',
          subtitle: 'Built to satisfy modern European fintech security, audit, and procurement standards.',
          items: [
            {
              heading: 'Automated PII & Secret Redaction Gate',
              body: 'Inspect every payload before inference, scrubbing IBANs, employee identifiers, and confidential contract clauses automatically.',
              tag: 'Verified · v2.1',
            },
            {
              heading: 'Immutable SHA-256 Execution Receipts',
              body: 'Every Reservoir method run produces a signed cryptographic audit record linking user, input policy check, version hash, and cost.',
              tag: 'Verified · v3.0',
            },
            {
              heading: '14-Day Procurement & DPA Fast-Track',
              body: 'Pre-assembled EU Data Processing Addendum, sub-processor register, and architectural data-flow diagrams ready for legal review.',
              tag: 'Procurement',
            },
          ],
        },
        {
          id: 'sec_sp_video',
          kind: 'video_reel',
          enabled: true,
          title: 'Spendesk security & Reservoir governance film',
          subtitle: 'Inspect live RBAC controls, PII redaction, version locking, and cryptographic audit verification.',
          items: [
            {
              heading: '00:00 Reservoir private vault & role boundaries',
              body: 'Live walkthrough of department-level rights and internal Rainmaker publication approval.',
              tag: 'Chapter 01',
            },
            {
              heading: '01:08 Real-time PII firewall & budget ceilings',
              body: 'Demonstration of deterministic policy blocking before any sensitive token leaves the boundary.',
              tag: 'Chapter 02',
            },
            {
              heading: '02:02 Verifiable SHA-256 receipt export',
              body: 'Exporting complete audit trails for quarterly risk committees and external auditors.',
              tag: 'Chapter 03',
            },
          ],
        },
        {
          id: 'sec_sp_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Book a joint CISO & Procurement walkthrough',
          subtitle: 'Reserve 30 minutes with Rain security architects to inspect live controls and DPA clauses.',
          items: [
            {
              heading: 'Security Architecture & Compliance Review',
              body: 'Live Q&A covering EU residency, encryption keys, sub-processors, and budget controls.',
              tag: 'CISO Briefing',
            },
          ],
        },
        {
          id: 'sec_sp_docusign',
          kind: 'docusign_cta',
          enabled: true,
          title: 'Review & countersign the Spendesk DPA',
          subtitle: 'Open the Elephant Sign Agreement Room with locked SHA-256 integrity hash.',
          items: [
            {
              heading: 'Rain Enterprise x Spendesk Data Processing Addendum (DPA)',
              body: 'EU GDPR Article 28 compliant terms, zero training warranty, and 30-day data erasure SLA.',
              tag: 'Elephant Sign',
            },
          ],
        },
        {
          id: 'sec_sp_faq',
          kind: 'faq',
          enabled: true,
          title: 'Security, legal & procurement FAQ',
          subtitle: 'Clear, verifiable answers prepared for Spendesk InfoSec and Legal Counsel.',
          items: [
            {
              heading: 'Are Spendesk workflows or documents ever used to train shared AI models?',
              body: 'Strictly no. Zero training retention is contractually guaranteed inside the DPA and enforced technically via stateless EU inference gateways.',
            },
            {
              heading: 'How can Procurement enforce spend limits across multiple departments?',
              body: 'Each Reservoir space carries an explicit monthly budget ceiling with soft alerts at 75% and hard enforcement at 100%, eliminating surprise AI invoices.',
            },
            {
              heading: 'What happens if an internal expert leaves Spendesk?',
              body: 'Their peer-reviewed methods remain preserved and versioned inside the Spendesk private Reservoir, ensuring institutional expertise never walks out the door.',
            },
            {
              heading: 'How fast can we execute the security questionnaire and DPA?',
              body: 'Our pre-packaged EU security dossier and standard Article 28 DPA allow most fintech procurement teams to clear full review within 14 calendar days.',
            },
          ],
        },
        {
          id: 'sec_sp_lead',
          kind: 'lead_form',
          enabled: true,
          title: 'Request the Spendesk security & DPA pack',
          subtitle: 'Invite InfoSec, DPO, or Legal stakeholders and receive the full compliance dossier immediately.',
          items: [],
        },
      ],
      embeds: {
        video_id: 'vid_rain_spendesk_security',
        video_title: 'Spendesk Reservoir Security, Rights & Audit Walkthrough',
        booking_slug: 'founders-discovery',
        envelope_token: 'rain_spendesk_dpa_sent_2026',
        envelope_title: 'Rain Enterprise x Spendesk Data Processing Addendum (DPA)',
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 168,
      leads_count: 13,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
    {
      id: 'land_rain_rainmakers_cohort_01',
      slug: 'rain-rainmakers-cohort-01',
      title: 'Rainmakers Cohort 01: Rain Falls. Expertise Rises.',
      target_company: 'Rainmakers Cohort 01',
      target_persona: 'Principal Operators & Method Creators',
      status: 'published',
      theme: 'ardoise_minimal',
      eyebrow: 'DROP #01 · RAINMAKERS COHORT 01 · LIMITED SELECTION',
      headline: 'Rain falls. Expertise rises. Turn lived mastery into signed Rain Drops.',
      subheadline:
        'Every great method carries a human signature. Join the founding cohort of 25 peer-reviewed practitioners launching curated Rain Drops with transparent 7.5% to 9.0% Ce qui pousse creator attribution.',
      cta_primary_label: 'Book Cohort 01 Selection Call',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Ce Qui Pousse Share',
          value: '7.5%-9.0%',
          detail: 'Transparent, verifiable revenue attribution paid to named Rainmakers on every licensed run.',
        },
        {
          label: 'Founding Selection',
          value: '25 Seats',
          detail: 'Curated Cohort 01 circle with peer review, attribution status badge, and dedicated Drop launch.',
        },
        {
          label: 'Release Ritual',
          value: 'Drop #01',
          detail: 'Monthly curated releases featuring one named author, one peer review, and transparent proof.',
        },
      ],
      sections: [
        {
          id: 'sec_rm_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'Le savoir-faire s’élève: why Rainmakers publish on Rain',
          subtitle: 'The rain creates the conditions; human practitioners make the value rise. Never an anonymous prompt marketplace.',
          items: [
            {
              heading: 'Signed methods with a real face and reputation',
              body: 'Every skill published on Rain carries your name, years of craft, peer-review endorsements, and verified team adoption rather than an anonymous catalog ID.',
              tag: '01 · Signature',
            },
            {
              heading: 'Selection and peer review over raw volume',
              body: 'Instead of ten thousand unverified templates, Rain launches curated monthly Rain Drops reviewed by seasoned operators before reaching enterprise teams.',
              tag: '02 · Rain Drops',
            },
            {
              heading: 'Ce qui pousse: radical reciprocity in the open',
              body: 'Our public attribution ledger shows exactly how creators earn 7.5% to 9.0% recurring royalties on every verified enterprise execution of their methods.',
              tag: '03 · Ce Qui Pousse',
            },
          ],
        },
        {
          id: 'sec_rm_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Drop #01 cohort architecture & creator terms',
          subtitle: 'Designed for VP Sales, Principal Architects, CFOs, and RevOps leaders ready to codify real operating craft.',
          items: [
            {
              heading: 'Co-Editorial Production & Peer Review',
              body: 'Rain editorial engineers pair with you to encode your methodology into a clean, versioned, testable skill package in under 10 days.',
              tag: 'Drop #01 · Build',
            },
            {
              heading: '7.5% to 9.0% Ce Qui Pousse Attribution',
              body: 'Tiered creator royalties tracked cryptographically per execution receipt, settled monthly with full dashboard transparency.',
              tag: 'Drop #01 · Reciprocity',
            },
            {
              heading: 'Monthly Forecast Spotlight & Status Edition',
              body: 'Featured across the monthly Rain Forecast executive briefing plus the limited non-commercial Rainmakers edition mark.',
              tag: 'Drop #01 · Status',
            },
          ],
        },
        {
          id: 'sec_rm_video',
          kind: 'video_reel',
          enabled: true,
          title: 'Inside Drop #01: practitioner proof film',
          subtitle: 'See how real enterprise operators transform lived domain playbooks into governed Rain methods.',
          items: [
            {
              heading: '00:00 From operating craft to signed skill',
              body: 'How founding practitioners structure discovery, qualification, and review methods for enterprise teams.',
              tag: 'Chapter 01',
            },
            {
              heading: '01:02 Peer review & Alan field validation',
              body: 'Real-world validation showing how peer-reviewed methods outperform generic prompts.',
              tag: 'Chapter 02',
            },
            {
              heading: '01:58 Live Ce qui pousse royalty ledger',
              body: 'Walkthrough of cryptographic usage receipts and monthly 7.5% to 9.0% creator attribution.',
              tag: 'Chapter 03',
            },
          ],
        },
        {
          id: 'sec_rm_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Book your Cohort 01 selection conversation',
          subtitle: 'Meet directly with Tony, Vincent, or Yanez to pitch your signature method for Drop #01 or Drop #02.',
          items: [
            {
              heading: '30-minute Rainmakers Selection Call',
              body: 'Discuss your domain specialty, method structure, IP rights, and launch Drop calendar.',
              tag: 'Cohort 01 Open',
            },
          ],
        },
        {
          id: 'sec_rm_faq',
          kind: 'faq',
          enabled: true,
          title: 'Rainmakers Cohort 01 FAQ',
          subtitle: 'Transparent rules covering IP ownership, Ce qui pousse attribution, and peer review.',
          items: [
            {
              heading: 'How is the 7.5% to 9.0% Ce qui pousse creator attribution calculated?',
              body: 'Founding Cohort 01 creators start at 7.5% on licensed enterprise executions and rise to 9.0% once a method crosses three peer-verified enterprise deployments.',
            },
            {
              heading: 'Do I retain intellectual property rights to my methodology?',
              body: 'Yes. You keep full authorship and underlying IP ownership of your craft; Rain holds a clean distribution license to package, govern, and meter executions with enterprise teams.',
            },
            {
              heading: 'Do I need to write code to publish a Rain Drop?',
              body: 'No. Rain editorial engineers work alongside you to turn your frameworks, rubrics, and review checklists into structured, tested Reservoir methods.',
            },
            {
              heading: 'How many practitioners are accepted into Cohort 01?',
              body: 'Cohort 01 is strictly capped at 25 operators across GTM, Finance, Architecture, Legal, and Operations so every launch Drop receives dedicated editorial craft.',
            },
          ],
        },
        {
          id: 'sec_rm_lead',
          kind: 'lead_form',
          enabled: true,
          title: 'Apply for Rainmakers Cohort 01',
          subtitle: 'Share your domain specialty and the signature method you want to launch as an upcoming Rain Drop.',
          items: [],
        },
      ],
      embeds: {
        video_id: 'vid_rain_alan_proof',
        video_title: 'Rainmakers Drop #01: Inside Alan & Founding Practitioner Proof',
        booking_slug: 'founders-discovery',
        envelope_token: null,
        envelope_title: null,
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 274,
      leads_count: 29,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
  ];
}

/**
 * Idempotently upserts any missing seeded Rain showcase landing pages by ID/slug
 * without ever overwriting existing user edits.
 */
export async function seedStudioLandings(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  let alreadySeededV2: string | null;
  try {
    alreadySeededV2 = await getMeta(d1, tenantId, STUDIO_LANDINGS_SHOWCASE_META_KEY);
  } catch {
    await ensureSchema(d1);
    alreadySeededV2 = await getMeta(d1, tenantId, STUDIO_LANDINGS_SHOWCASE_META_KEY);
  }
  if (alreadySeededV2 === '1') {
    return;
  }

  const nowStr = nowIso(nowMs);
  const existingLandings = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
  const existingById = new Map(existingLandings.map((item) => [item.id, item]));
  const existingBySlug = new Map(
    existingLandings.map((item) => [item.slug.trim().toLowerCase(), item]),
  );

  const toUpsert: StudioLandingRecord[] = [];
  for (const template of buildSeededLandings(nowStr)) {
    const existing =
      existingById.get(template.id) ?? existingBySlug.get(template.slug.trim().toLowerCase());
    if (!existing) {
      toUpsert.push(template);
      continue;
    }
    const hasLegacyVisionTag = existing.sections.some((sec) =>
      sec.items.some((it) => (it.tag ?? '').toLowerCase().includes('vision film')),
    );
    const missingFaqOrVideo =
      !existing.sections.some((sec) => sec.kind === 'faq') || !existing.embeds.video_id;
    if (hasLegacyVisionTag || missingFaqOrVideo) {
      toUpsert.push({
        ...template,
        id: existing.id,
        views_count: Math.max(existing.views_count, template.views_count),
        leads_count: Math.max(existing.leads_count, template.leads_count),
        created_at: existing.created_at,
        published_at: existing.published_at ?? template.published_at,
      });
    }
  }

  if (toUpsert.length > 0) {
    await Promise.all(
      toUpsert.map((landing) =>
        putRecord(d1, tenantId, 'studio_landings', landing.id, landing, {
          isSample: false,
          createdAt: landing.created_at,
          updatedAt: nowStr,
        }),
      ),
    );
  }

  await setMeta(d1, tenantId, STUDIO_LANDINGS_SHOWCASE_META_KEY, '1');
}

/**
 * Idempotently seeds the default AI profile (`ai_profiles`) and 4 showcase Rain
 * standalone landing pages (`studio_landings`), upserting any missing showcase page cleanly.
 */
export async function seedAiAndLandingsWorkspace(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  const nowStr = nowIso(nowMs);
  await Promise.all([
    (async () => {
      const existingProfiles = await listRecords<AiProfileRecord>(d1, tenantId, 'ai_profiles');
      if (existingProfiles.length === 0) {
        const profile = defaultAiProfile(nowStr);
        await putRecord(d1, tenantId, 'ai_profiles', profile.id, profile, {
          isSample: false,
          createdAt: nowStr,
          updatedAt: nowStr,
        });
      }
    })(),
    seedStudioLandings(d1, tenantId, nowMs),
  ]);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = REMOTE_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

function synthesizeDeterministicCompletion(prompt: string, system?: string): string {
  const cleanPrompt = sanitizeCopy(prompt).slice(0, 260);
  const focus = cleanPrompt || 'executive briefing for strategic enterprise accounts';
  const isJsonHint =
    (system ?? '').toLowerCase().includes('json') || focus.toLowerCase().includes('json');
  if (isJsonHint) {
    return JSON.stringify({
      eyebrow: 'RAIN EXECUTIVE BRIEFING',
      headline: 'Measured enterprise delivery with sovereign AI precision.',
      subheadline: `Tailored Rain engagement architecture addressing: ${focus}.`,
      cta_primary_label: 'Schedule Executive Briefing',
      metrics: [
        { label: 'Delivery Horizon', value: '6 Weeks', detail: 'Pilot to production handoff.' },
        { label: 'Data Sovereignty', value: '100%', detail: 'Zero third-party training egress.' },
        { label: 'Executive Clarity', value: '3.2x', detail: 'Faster stakeholder alignment.' },
      ],
    });
  }
  return sanitizeCopy(
    `Rain Executive Synthesis: Focused on "${focus}". Recommend a 6-week phased rollout anchored in tenant-isolated data boundaries, measurable operational KPIs, and direct principal engineering handoff. Next concrete step: review architecture constraints in a 30-minute scoping session and confirm pilot milestones.`,
  );
}

async function runEdgeAiModel(
  ai: WorkersAiRunner | Ai | undefined,
  model: string,
  messages: Array<{ role: string; content: string }>,
  temperature: number,
  maxTokens: number,
  circuitCtx?: { d1: D1Database; tenantId: string; nowMs: number },
): Promise<{ content: string; model: string }> {
  const selectedModel =
    model && model.startsWith('@cf/') ? model : EDGE_AI_PRIMARY_MODEL;

  if (ai && typeof (ai as { run?: unknown }).run === 'function') {
    const circuitCheck = circuitCtx
      ? await checkProviderCircuit(circuitCtx.d1, circuitCtx.tenantId, 'workers_ai', circuitCtx.nowMs)
      : null;

    if (!circuitCheck?.open) {
      const runner = ai as {
        run: (modelName: string, input: Record<string, unknown>) => Promise<unknown>;
      };
      const candidates =
        selectedModel === EDGE_AI_COMPACT_MODEL
          ? [selectedModel]
          : [selectedModel, EDGE_AI_COMPACT_MODEL];
      let lastErrMsg = 'Edge AI returned empty output';
      for (const candidateModel of candidates) {
        try {
          const raw = await runner.run(candidateModel, {
            messages,
            temperature,
            max_tokens: maxTokens,
          });
          const text = sanitizeCopy(extractWorkersAiText(raw));
          if (text) {
            if (circuitCtx) {
              await recordProviderOutcome(
                circuitCtx.d1,
                circuitCtx.tenantId,
                'workers_ai',
                true,
                candidateModel,
                circuitCtx.nowMs,
              );
            }
            return { content: text, model: candidateModel };
          }
        } catch (err) {
          lastErrMsg = err instanceof Error ? err.message : String(err);
          // Try compact edge model or fall through cleanly to deterministic Rain synthesis
        }
      }
      if (circuitCtx) {
        await recordProviderOutcome(
          circuitCtx.d1,
          circuitCtx.tenantId,
          'workers_ai',
          false,
          lastErrMsg,
          circuitCtx.nowMs,
        );
      }
    }
  }

  const userPrompt = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  const sysPrompt = messages.find((m) => m.role === 'system')?.content;
  return {
    content: synthesizeDeterministicCompletion(userPrompt, sysPrompt),
    model: 'rain-editorial-composer',
  };
}

function normalizeMetrics(raw: unknown, fallback: StudioLandingMetric[]): StudioLandingMetric[] {
  if (!Array.isArray(raw)) return fallback;
  const out: StudioLandingMetric[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? sanitizeCopy(obj.label).slice(0, 60) : '';
    const value = typeof obj.value === 'string' ? sanitizeCopy(obj.value).slice(0, 32) : '';
    const detail = typeof obj.detail === 'string' ? sanitizeCopy(obj.detail).slice(0, 180) : '';
    if (label && value) out.push({ label, value, detail });
    if (out.length >= 4) break;
  }
  return out.length > 0 ? out : fallback;
}

function normalizeSections(
  raw: unknown,
  fallback: StudioLandingSection[],
): StudioLandingSection[] {
  if (!Array.isArray(raw)) return fallback;
  const out: StudioLandingSection[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const kind =
      typeof obj.kind === 'string' && VALID_SECTION_KINDS.has(obj.kind as StudioLandingSectionKind)
        ? (obj.kind as StudioLandingSectionKind)
        : null;
    if (!kind) continue;
    const id =
      typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : `sec_${kind}_${i + 1}`;
    const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
    const title = typeof obj.title === 'string' ? sanitizeCopy(obj.title).slice(0, 140) : '';
    const subtitle = typeof obj.subtitle === 'string' ? sanitizeCopy(obj.subtitle).slice(0, 260) : '';
    const rawItems = Array.isArray(obj.items) ? obj.items : [];
    const items: StudioLandingSectionItem[] = [];
    for (const sub of rawItems) {
      if (!sub || typeof sub !== 'object') continue;
      const s = sub as Record<string, unknown>;
      const heading = typeof s.heading === 'string' ? sanitizeCopy(s.heading).slice(0, 120) : '';
      const body = typeof s.body === 'string' ? sanitizeCopy(s.body).slice(0, 420) : '';
      const tag = typeof s.tag === 'string' && s.tag.trim() ? sanitizeCopy(s.tag).slice(0, 40) : undefined;
      if (heading || body) {
        items.push(tag ? { heading, body, tag } : { heading, body });
      }
      if (items.length >= 6) break;
    }
    out.push({ id, kind, enabled, title: title || 'Section', subtitle, items });
    if (out.length >= 10) break;
  }
  return out.length > 0 ? out : fallback;
}

function buildEditorialBlueprint(input: {
  targetCompany: string;
  targetPersona: string;
  objective: string;
  tone: string;
  theme: StudioLandingTheme;
  embeds: StudioLandingEmbeds;
}): Omit<
  StudioLandingRecord,
  'id' | 'slug' | 'status' | 'generated_by_model' | 'views_count' | 'leads_count' | 'created_at' | 'updated_at' | 'published_at'
> {
  const company = sanitizeCopy(input.targetCompany) || 'Strategic Enterprise Account';
  const persona = sanitizeCopy(input.targetPersona) || 'Executive Leadership';
  const objective =
    sanitizeCopy(input.objective) ||
    'Deliver sovereign AI workflows and measurable operational velocity in six weeks.';
  const tone = sanitizeCopy(input.tone) || 'Executive Direct';

  const ctaHref = input.embeds.booking_slug
    ? `/book/${input.embeds.booking_slug}`
    : input.embeds.envelope_token
      ? `/esign/${input.embeds.envelope_token}`
      : '#lead-capture';
  const ctaLabel = input.embeds.booking_slug
    ? 'Book Executive Briefing'
    : input.embeds.envelope_token
      ? 'Review Pilot Agreement'
      : 'Connect with Rain';

  const sections: StudioLandingSection[] = [
    {
      id: 'sec_narrative',
      kind: 'narrative',
      enabled: true,
      title: `Designed specifically for ${company}`,
      subtitle: `Built for ${persona} with a ${tone.toLowerCase()} focus on Reservoir governance and execution certainty.`,
      items: [
        {
          heading: 'Clear commercial & technical scope from day one',
          body: `${objective} Rain Enterprise translates this directly into a phased six-week delivery cadence with transparent KPI gates.`,
          tag: 'Focus',
        },
        {
          heading: 'Private Reservoir with zero data leakage',
          body: `Retain ${company} operating methods inside a tenant-isolated EU Reservoir governed by role-scoped rights, frozen versions, and budget ceilings.`,
          tag: 'Reservoir',
        },
        {
          heading: 'Co-owned handoff with named Rainmakers',
          body: `Rain principal specialists work directly alongside ${company} leads so institutional expertise rises and compounds long after initial rollout.`,
          tag: 'Rainmakers',
        },
      ],
    },
    {
      id: 'sec_proof_grid',
      kind: 'proof_grid',
      enabled: true,
      title: 'Execution milestones & Reservoir proof',
      subtitle: 'Structured deliverables aligned to fortnightly executive steering checkpoints.',
      items: [
        {
          heading: 'Weeks 1 to 2: Alignment & Security Baseline',
          body: `Map ${company} source systems, confirm EU data residency boundaries, and publish initial frozen v2.0 Reservoir methods.`,
          tag: 'Phase 01 · v2.0',
        },
        {
          heading: 'Weeks 3 to 4: Live Production Pilot',
          body: `Deploy the first production workflow for ${persona} teams with real-time execution receipts and human-in-the-loop review gates.`,
          tag: 'Phase 02 · v2.1',
        },
        {
          heading: 'Weeks 5 to 6: Fleet Scale & Governance Transfer',
          body: 'Expand to full operational adoption with budget ceilings, peer-review workflows, and internal Rainmaker certification.',
          tag: 'Phase 03 · v3.0',
        },
      ],
    },
    {
      id: 'sec_video_reel',
      kind: 'video_reel',
      enabled: true,
      title: 'Executive proof film & live walkthrough',
      subtitle: `Curated visual walkthrough prepared specifically for ${company}.`,
      items: [
        {
          heading: '00:00 Sovereign Reservoir architecture overview',
          body: 'Walkthrough of tenant-isolated EU boundaries, role-scoped permissions, and policy enforcement.',
          tag: 'Chapter 01',
        },
        {
          heading: '01:05 Live workflow execution & budget caps',
          body: `See how ${persona} teams run verified methods with deterministic latency and spend controls.`,
          tag: 'Chapter 02',
        },
        {
          heading: '02:00 Cryptographic receipts & team handoff',
          body: 'Inspect tamper-evident execution logs built for security, finance, and legal reviews.',
          tag: 'Chapter 03',
        },
      ],
    },
    {
      id: 'sec_booking_embed',
      kind: 'booking_embed',
      enabled: Boolean(input.embeds.booking_slug),
      title: 'Book a direct working session',
      subtitle: `Reserve 30 minutes with Rain principal leads to tailor this plan for ${company}.`,
      items: [
        {
          heading: 'Executive Scoping & Architecture Review',
          body: 'Direct 5-day live calendar availability with instant invite confirmation and video link.',
          tag: 'Live 5-Day Slots',
        },
      ],
    },
    {
      id: 'sec_docusign_cta',
      kind: 'docusign_cta',
      enabled: Boolean(input.embeds.envelope_token),
      title: 'Self-serve Elephant Sign agreement room',
      subtitle: 'Review commercial scope, inspect SHA-256 integrity seal, and countersign directly online.',
      items: [
        {
          heading: input.embeds.envelope_title || `${company} Pilot Scope & Mutual NDA`,
          body: 'Fixed-scope deliverables, clear milestone acceptance criteria, and full IP ownership.',
          tag: 'Elephant Sign',
        },
      ],
    },
    {
      id: 'sec_faq',
      kind: 'faq',
      enabled: true,
      title: 'Stakeholder questions answered',
      subtitle: `Practical clarity for ${company} engineering, procurement, and security leaders.`,
      items: [
        {
          heading: 'How fast can we launch the initial pilot?',
          body: 'Most enterprise pilots reach shadow production in week two and live stakeholder rollout inside six weeks.',
        },
        {
          heading: 'How is proprietary company data protected?',
          body: 'Tenant-isolated EU storage, zero external model training retention, and deterministic policy gates ensure complete data sovereignty.',
        },
        {
          heading: 'How are Reservoir versions and spend ceilings governed?',
          body: 'Every published method carries an immutable version tag, role-scoped execution rights, and an enforceable monthly budget cap.',
        },
        {
          heading: 'Who owns the custom workflows created during the engagement?',
          body: `${company} retains 100% ownership of all custom methods, evaluation suites, and integration connectors stored in your private Reservoir.`,
        },
      ],
    },
    {
      id: 'sec_lead_form',
      kind: 'lead_form',
      enabled: input.embeds.lead_capture_enabled,
      title: 'Continue the conversation with Rain',
      subtitle: `Share priorities or invite colleagues from ${company} to receive the tailored briefing package.`,
      items: [],
    },
  ];

  return {
    title: `Rain x ${company}: Executive Briefing`,
    target_company: company,
    target_persona: persona,
    theme: input.theme,
    eyebrow: `RAIN ENTERPRISE BRIEFING · ${company.toUpperCase()}`,
    headline: `Accelerating ${company} with sovereign AI delivery built for ${persona}.`,
    subheadline: objective,
    cta_primary_label: ctaLabel,
    cta_primary_href: ctaHref,
    metrics: [
      {
        label: 'Time to Value',
        value: '6 Weeks',
        detail: `Focused deployment roadmap tailored to ${company} priorities.`,
      },
      {
        label: 'EU Data Residency',
        value: '100%',
        detail: 'Zero external AI training retention with cryptographic execution receipts.',
      },
      {
        label: 'Team Velocity',
        value: '3.2x',
        detail: 'Measured operational acceleration across initial rollout squads.',
      },
    ],
    sections,
    embeds: input.embeds,
  };
}

function tryExtractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function mergeAiJsonIntoBlueprint(
  aiJson: Record<string, unknown>,
  base: ReturnType<typeof buildEditorialBlueprint>,
): ReturnType<typeof buildEditorialBlueprint> {
  const str = (key: string, fallback: string, maxLen: number): string => {
    const val = aiJson[key];
    if (typeof val !== 'string' || !val.trim()) return fallback;
    return sanitizeCopy(val).slice(0, maxLen) || fallback;
  };

  const rawTheme = aiJson.theme;
  const theme: StudioLandingTheme =
    typeof rawTheme === 'string' && VALID_THEMES.has(rawTheme as StudioLandingTheme)
      ? (rawTheme as StudioLandingTheme)
      : base.theme;

  return {
    ...base,
    title: str('title', base.title, 140),
    theme,
    eyebrow: str('eyebrow', base.eyebrow, 96),
    headline: str('headline', base.headline, 180),
    subheadline: str('subheadline', base.subheadline, 360),
    cta_primary_label: str('cta_primary_label', base.cta_primary_label, 60),
    metrics: normalizeMetrics(aiJson.metrics, base.metrics),
    sections: normalizeSections(aiJson.sections, base.sections),
  };
}

async function allocateUniqueSlug(
  d1: D1Database,
  tenantId: string,
  preferredSlug: string,
  ignoreId?: string,
): Promise<string> {
  const existing = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
  const taken = new Set(
    existing
      .filter((r) => r.id !== ignoreId)
      .map((r) => r.slug.trim().toLowerCase()),
  );
  const base = isValidStudioSlug(preferredSlug)
    ? preferredSlug.trim().toLowerCase()
    : slugifyTarget(preferredSlug);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 999; n += 1) {
    const candidate = `${base.slice(0, 72)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, 64)}-${crypto.randomUUID().slice(0, 6)}`;
}

async function readBodyJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  const raw = await c.req.text();
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Handles authenticated `/ai/*` and `/landings/*` sub-routes inside the embedded GTM v2 router.
 * Returns `null` if the path does not belong to `/ai/*` or `/landings/*`.
 */
export async function handleAiGatewayRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  ai?: WorkersAiRunner | Ai | undefined;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, nowMs, ai } = opts;
  const method = opts.method.toUpperCase();
  const normalizedPath = opts.path.replace(/^\/+/, '').replace(/\/+$/, '');
  const segs = normalizedPath.split('/').filter(Boolean);
  const head = segs[0] ?? '';

  if (head !== 'ai' && head !== 'landings') {
    return null;
  }

  const nowStr = nowIso(nowMs);
  await seedAiAndLandingsWorkspace(d1, tenantId, nowMs);

  // =========================================================================
  // /ai/* routes
  // =========================================================================

  if (head === 'ai') {
    // GET /ai/profile
    if (segs.length === 2 && segs[1] === 'profile' && method === 'GET') {
      const profile = await getOrInitAiProfile(d1, tenantId, nowStr);
      return jsonRes(toPublicAiProfile(profile));
    }

    // PUT /ai/profile
    if (segs.length === 2 && segs[1] === 'profile' && method === 'PUT') {
      if (user.role !== 'admin') {
        return adminForbiddenResponse();
      }
      const body = await readBodyJson(c);
      if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

      const existing = await getOrInitAiProfile(d1, tenantId, nowStr);

      let activeProvider = existing.active_provider;
      if (typeof body.active_provider === 'string') {
        if (!VALID_PROVIDERS.has(body.active_provider as AiProviderMode)) {
          return errorRes(400, 'validation_error', 'Invalid active_provider value.');
        }
        activeProvider = body.active_provider as AiProviderMode;
      }

      let localUrl = existing.local_url;
      if (typeof body.local_url === 'string') {
        const trimmed = body.local_url.trim().replace(/\/+$/, '');
        if (trimmed && !isSafeLocalEndpointUrl(trimmed)) {
          return errorRes(400, 'validation_error', 'local_url must be a valid HTTP or HTTPS URL.');
        }
        localUrl = trimmed || 'http://localhost:1234/v1';
      }

      let remoteUrl = existing.remote_url;
      if (typeof body.remote_url === 'string') {
        const trimmed = body.remote_url.trim().replace(/\/+$/, '');
        if (trimmed) {
          const safeRemote = isSafePublicHttpsUrl(trimmed);
          if (!safeRemote) {
            return errorRes(
              400,
              'ssrf_blocked',
              'remote_url must be a public HTTPS endpoint (private, loopback, and link-local hosts are blocked).',
            );
          }
          remoteUrl = safeRemote;
        } else {
          remoteUrl = '';
        }
      }

      const defaultModel =
        typeof body.default_model === 'string'
          ? body.default_model.trim().slice(0, 160)
          : existing.default_model;

      let temperature = existing.temperature;
      if (typeof body.temperature === 'number' && Number.isFinite(body.temperature)) {
        temperature = Math.max(0, Math.min(1.5, Number(body.temperature.toFixed(2))));
      }

      const fallbackToEdge =
        typeof body.fallback_to_edge === 'boolean'
          ? body.fallback_to_edge
          : existing.fallback_to_edge;

      // Never persist or echo plaintext remote bearer API keys; only track masked status.
      let hasRemoteKey = existing.has_remote_key;
      if (typeof body.remote_api_key === 'string') {
        hasRemoteKey = body.remote_api_key.trim().length > 0;
      } else if (typeof body.has_remote_key === 'boolean') {
        hasRemoteKey = body.has_remote_key;
      }

      const updated: StoredAiProfileRecord = {
        id: 'default',
        active_provider: activeProvider,
        local_url: localUrl,
        remote_url: remoteUrl,
        default_model:
          activeProvider === 'edge_ai' && !defaultModel ? EDGE_AI_PRIMARY_MODEL : defaultModel,
        temperature,
        fallback_to_edge: fallbackToEdge,
        has_remote_key: hasRemoteKey,
        updated_at: nowStr,
        user_configured: true,
      };

      await putRecord(d1, tenantId, 'ai_profiles', 'default', updated, {
        isSample: false,
        createdAt: existing.updated_at || nowStr,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action: 'ai.profile_updated',
        actorId: user.email,
        entityType: 'ai_profile',
        entityId: 'default',
        payload: {
          active_provider: updated.active_provider,
          has_remote_url: Boolean(updated.remote_url),
          fallback_to_edge: updated.fallback_to_edge,
        },
        createdAt: nowStr,
      });

      return jsonRes(toPublicAiProfile(updated));
    }

    // POST /ai/models
    if (segs.length === 2 && segs[1] === 'models' && method === 'POST') {
      const body = await readBodyJson(c);
      if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

      const profile = await getOrInitAiProfile(d1, tenantId, nowStr);

      const candidateRemote =
        typeof body.remote_url === 'string' && body.remote_url.trim()
          ? body.remote_url.trim()
          : profile.remote_url;

      const transientApiKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';

      let remoteModels: AiModelDescriptor[] = [];
      let remoteReachable = false;
      let remoteLatencyMs = 0;
      let remoteError: string | null = null;

      if (candidateRemote) {
        const safeUrl = isSafePublicHttpsUrl(candidateRemote);
        if (!safeUrl) {
          return errorRes(
            400,
            'ssrf_blocked',
            'Remote AI endpoint must be a valid public HTTPS URL (private/link-local addresses are rejected).',
          );
        }

        const startedAt = Date.now();
        try {
          const headers: Record<string, string> = { Accept: 'application/json' };
          if (transientApiKey) {
            headers.Authorization = `Bearer ${transientApiKey}`;
          }
          const endpoint = safeUrl.endsWith('/models') ? safeUrl : `${safeUrl}/models`;
          const res = await fetchWithTimeout(endpoint, { method: 'GET', headers });
          remoteLatencyMs = Math.max(1, Date.now() - startedAt);
          if (!res.ok) {
            remoteError = `Remote endpoint returned HTTP ${res.status}.`;
          } else {
            const payload = (await res.json()) as { data?: Array<{ id?: unknown }> };
            const rows = Array.isArray(payload.data) ? payload.data : [];
            remoteModels = rows
              .filter((r) => typeof r?.id === 'string' && r.id.trim().length > 0)
              .map((r) => ({
                id: String(r.id).trim(),
                name: String(r.id).trim(),
                provider: 'lmstudio_remote' as const,
              }));
            remoteReachable = true;
          }
        } catch (err) {
          remoteLatencyMs = Math.max(1, Date.now() - startedAt);
          remoteError =
            err instanceof Error && err.name === 'AbortError'
              ? 'Remote endpoint timed out after 15 seconds.'
              : 'Could not reach remote OpenAI-compatible server.';
        }
      }

      return jsonRes({
        edge_models: [...BUILTIN_EDGE_MODELS],
        remote_models: remoteModels,
        remote_reachable: remoteReachable,
        remote_latency_ms: remoteLatencyMs,
        remote_error: remoteError,
      });
    }

    // POST /ai/complete and alias POST /ai/generate
    if (segs.length === 2 && (segs[1] === 'complete' || segs[1] === 'generate') && method === 'POST') {
      const body = await readBodyJson(c);
      if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

      const profile = await getOrInitAiProfile(d1, tenantId, nowStr);

      const requestedProvider: 'lmstudio_remote' | 'edge_ai' =
        body.provider === 'lmstudio_remote' ? 'lmstudio_remote' : 'edge_ai';

      const temperature =
        typeof body.temperature === 'number' && Number.isFinite(body.temperature)
          ? Math.max(0, Math.min(1.5, body.temperature))
          : profile.temperature;

      const maxTokens =
        typeof body.max_tokens === 'number' && Number.isFinite(body.max_tokens)
          ? Math.max(64, Math.min(4096, Math.round(body.max_tokens)))
          : 1200;

      const messages: Array<{ role: string; content: string }> = [];
      if (Array.isArray(body.messages) && body.messages.length > 0) {
        for (const item of body.messages) {
          if (!item || typeof item !== 'object') continue;
          const m = item as Record<string, unknown>;
          const role =
            m.role === 'system' || m.role === 'assistant' || m.role === 'user' ? m.role : 'user';
          const content = typeof m.content === 'string' ? m.content.trim() : '';
          if (content) messages.push({ role, content: content.slice(0, 12_000) });
        }
      } else {
        const system = typeof body.system === 'string' ? body.system.trim() : '';
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (system) messages.push({ role: 'system', content: system.slice(0, 6000) });
        if (prompt) messages.push({ role: 'user', content: prompt.slice(0, 12_000) });
      }

      if (messages.length === 0) {
        return errorRes(400, 'validation_error', 'Either messages or prompt is required.');
      }

      const gov = await enforceAiGovernance({
        d1,
        tenantId,
        user,
        feature: 'ai_generation',
        estimatedMicrocents: 2500,
        nowMs,
        action: segs[1] === 'generate' ? 'ai.generate' : 'ai.complete',
      });

      const startedAt = Date.now();

      if (requestedProvider === 'lmstudio_remote') {
        const rawRemoteUrl =
          typeof body.remote_url === 'string' && body.remote_url.trim()
            ? body.remote_url.trim()
            : profile.remote_url;
        const safeRemote = isSafePublicHttpsUrl(rawRemoteUrl);
        if (!safeRemote) {
          return errorRes(
            400,
            'ssrf_blocked',
            'Remote completion requires a valid public HTTPS URL.',
          );
        }

        const remoteCircuit = await checkProviderCircuit(d1, tenantId, 'lmstudio_remote', nowMs);
        if (remoteCircuit.open) {
          if (!profile.fallback_to_edge) {
            throw new GovernanceHttpError(
              503,
              'provider_circuit_open',
              'Remote AI provider circuit is temporarily open due to repeated failures.',
              {
                provider: 'lmstudio_remote',
                retry_after_seconds: remoteCircuit.retryAfterSeconds,
              },
            );
          }
        } else {
          const remoteModel =
            typeof body.model === 'string' && body.model.trim()
              ? body.model.trim()
              : profile.default_model || 'local-model';
          const transientApiKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';

          try {
            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            };
            if (transientApiKey) {
              headers.Authorization = `Bearer ${transientApiKey}`;
            }
            const endpoint = safeRemote.endsWith('/chat/completions')
              ? safeRemote
              : `${safeRemote}/chat/completions`;
            const res = await fetchWithTimeout(endpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify({
                model: remoteModel,
                messages,
                temperature,
                max_tokens: maxTokens,
                stream: false,
              }),
            });

            if (res.ok) {
              const payload = (await res.json()) as unknown;
              const content = sanitizeCopy(extractWorkersAiText(payload));
              if (content) {
                await recordProviderOutcome(d1, tenantId, 'lmstudio_remote', true, remoteModel, nowMs);
                const tokensEst = estimateTokens(content);
                await recordAiSpend({
                  d1,
                  tenantId,
                  user,
                  microcents: Math.max(1500, tokensEst * 20),
                  action: segs[1] === 'generate' ? 'ai.generate' : 'ai.complete',
                  nowMs,
                });
                const latencyMs = Math.max(1, Date.now() - startedAt);
                return attachQuotaWarningHeader(
                  jsonRes({
                    content,
                    model: remoteModel,
                    provider: 'lmstudio_remote',
                    latency_ms: latencyMs,
                    tokens_estimate: tokensEst,
                  }),
                  gov.warningHeader,
                );
              }
              await recordProviderOutcome(
                d1,
                tenantId,
                'lmstudio_remote',
                false,
                'Remote AI returned empty completion.',
                nowMs,
              );
            } else {
              await recordProviderOutcome(
                d1,
                tenantId,
                'lmstudio_remote',
                false,
                `Remote AI returned HTTP ${res.status}.`,
                nowMs,
              );
            }
            if (!profile.fallback_to_edge) {
              return errorRes(502, 'remote_ai_unavailable', 'Remote AI endpoint could not complete request.');
            }
          } catch (err) {
            await recordProviderOutcome(
              d1,
              tenantId,
              'lmstudio_remote',
              false,
              err instanceof Error ? err.message : String(err),
              nowMs,
            );
            // If fallback_to_edge is disabled, return 502; otherwise fall through to Edge AI
            if (!profile.fallback_to_edge) {
              return errorRes(502, 'remote_ai_unavailable', 'Remote AI endpoint could not complete request.');
            }
          }
        }
      }

      const edgeModel =
        typeof body.model === 'string' && body.model.startsWith('@cf/')
          ? body.model
          : profile.default_model.startsWith('@cf/')
            ? profile.default_model
            : EDGE_AI_PRIMARY_MODEL;

      const edgeResult = await runEdgeAiModel(
        ai,
        edgeModel,
        messages,
        temperature,
        maxTokens,
        { d1, tenantId, nowMs },
      );
      const tokensEst = estimateTokens(edgeResult.content);
      await recordAiSpend({
        d1,
        tenantId,
        user,
        microcents: Math.max(1500, tokensEst * 20),
        action: segs[1] === 'generate' ? 'ai.generate' : 'ai.complete',
        nowMs,
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      return attachQuotaWarningHeader(
        jsonRes({
          content: edgeResult.content,
          model: edgeResult.model,
          provider: 'edge_ai',
          latency_ms: latencyMs,
          tokens_estimate: tokensEst,
        }),
        gov.warningHeader,
      );
    }

    return null;
  }

  // =========================================================================
  // /landings/* routes
  // =========================================================================

  // GET /landings
  if (segs.length === 1 && method === 'GET') {
    const allItems = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
    const items = allItems.filter(
      (r) => !(r.status === 'draft' && isForbiddenByOwnership(user, r.owner_user_id)),
    );
    const sorted = [...items].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return jsonRes({ items: sorted, total: sorted.length });
  }

  // POST /landings/generate
  if (segs.length === 2 && segs[1] === 'generate' && method === 'POST') {
    const body = await readBodyJson(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

    const gov = await enforceAiGovernance({
      d1,
      tenantId,
      user,
      feature: 'ai_generation',
      estimatedMicrocents: 4000,
      nowMs,
      action: 'landings.generate',
    });

    const targetCompany =
      typeof body.target_company === 'string' && body.target_company.trim()
        ? sanitizeCopy(body.target_company).slice(0, 120)
        : 'Enterprise Partner';
    const targetPersona =
      typeof body.target_persona === 'string' && body.target_persona.trim()
        ? sanitizeCopy(body.target_persona).slice(0, 120)
        : 'Executive Buyer';
    const objective =
      typeof body.objective === 'string' && body.objective.trim()
        ? sanitizeCopy(body.objective).slice(0, 600)
        : 'Deliver measurable AI transformation with sovereign data control in six weeks.';
    const tone =
      typeof body.tone === 'string' && body.tone.trim()
        ? sanitizeCopy(body.tone).slice(0, 60)
        : 'Executive Direct';
    const theme: StudioLandingTheme =
      typeof body.theme === 'string' && VALID_THEMES.has(body.theme as StudioLandingTheme)
        ? (body.theme as StudioLandingTheme)
        : 'averse_noir';

    const embeds: StudioLandingEmbeds = {
      video_id: typeof body.video_id === 'string' && body.video_id.trim() ? body.video_id.trim() : null,
      video_title:
        typeof body.video_title === 'string' && body.video_title.trim()
          ? sanitizeCopy(body.video_title).slice(0, 140)
          : null,
      booking_slug:
        typeof body.booking_slug === 'string' && body.booking_slug.trim()
          ? body.booking_slug.trim().toLowerCase()
          : 'founders-discovery',
      envelope_token:
        typeof body.envelope_token === 'string' && body.envelope_token.trim()
          ? body.envelope_token.trim()
          : null,
      envelope_title:
        typeof body.envelope_title === 'string' && body.envelope_title.trim()
          ? sanitizeCopy(body.envelope_title).slice(0, 160)
          : null,
      lead_capture_enabled:
        typeof body.lead_capture_enabled === 'boolean' ? body.lead_capture_enabled : true,
    };

    let blueprint = buildEditorialBlueprint({
      targetCompany,
      targetPersona,
      objective,
      tone,
      theme,
      embeds,
    });

    let generatedByModel =
      typeof body.generated_by_model === 'string' && body.generated_by_model.trim()
        ? body.generated_by_model.trim().slice(0, 120)
        : 'Rain Editorial Core';

    if (body.custom_ai_json && typeof body.custom_ai_json === 'object' && !Array.isArray(body.custom_ai_json)) {
      blueprint = mergeAiJsonIntoBlueprint(body.custom_ai_json as Record<string, unknown>, blueprint);
      if (!body.generated_by_model) {
        generatedByModel = 'LM Studio (Local)';
      }
    } else if (typeof body.custom_ai_json === 'string' && body.custom_ai_json.trim()) {
      const parsed = tryExtractJsonObject(body.custom_ai_json);
      if (parsed) {
        blueprint = mergeAiJsonIntoBlueprint(parsed, blueprint);
        if (!body.generated_by_model) {
          generatedByModel = 'LM Studio (Local)';
        }
      }
    } else {
      const profile = await getOrInitAiProfile(d1, tenantId, nowStr);
      const edgeModel = profile.default_model.startsWith('@cf/')
        ? profile.default_model
        : EDGE_AI_PRIMARY_MODEL;
      const sys = [
        'You are the Rain executive editorial architect inside Elephant.',
        'Generate crisp, authoritative B2B landing page copy in strict JSON only.',
        'Always use Rain as the brand name and Elephant as the platform name. Never use em dashes, en dashes, or hype cliches.',
        'Return a JSON object with keys: title, eyebrow, headline, subheadline, cta_primary_label, metrics (array of 3 {label, value, detail}), sections (array of {id, kind, enabled, title, subtitle, items: [{heading, body, tag?}]}).',
      ].join(' ');
      const prompt = [
        `Target company: ${targetCompany}`,
        `Target persona: ${targetPersona}`,
        `Campaign objective: ${objective}`,
        `Editorial tone: ${tone}`,
        `Theme: ${theme}`,
      ].join('\n');

      const aiRes = await runEdgeAiModel(
        ai,
        edgeModel,
        [
          { role: 'system', content: sys },
          { role: 'user', content: prompt },
        ],
        0.45,
        1500,
        { d1, tenantId, nowMs },
      );
      generatedByModel = aiRes.model;
      const parsed = tryExtractJsonObject(aiRes.content);
      if (parsed) {
        blueprint = mergeAiJsonIntoBlueprint(parsed, blueprint);
      }
    }

    await recordAiSpend({
      d1,
      tenantId,
      user,
      microcents: 4000,
      action: 'landings.generate',
      nowMs,
    });

    const desiredSlug =
      typeof body.slug === 'string' && isValidStudioSlug(body.slug)
        ? body.slug.trim().toLowerCase()
        : slugifyTarget(targetCompany);
    const slug = await allocateUniqueSlug(d1, tenantId, desiredSlug);

    const record: StudioLandingRecord = {
      id: newPrefixedId('land'),
      slug,
      ...blueprint,
      status: 'draft',
      generated_by_model: generatedByModel,
      views_count: 0,
      leads_count: 0,
      owner_user_id: user.id,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: null,
    };

    if (body.save !== false) {
      await putRecord(d1, tenantId, 'studio_landings', record.id, record, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
      await appendAudit(d1, {
        tenantId,
        action: 'studio_landing.generated',
        actorId: user.email,
        entityType: 'studio_landing',
        entityId: record.id,
        payload: {
          slug: record.slug,
          target_company: record.target_company,
          generated_by_model: record.generated_by_model,
        },
        createdAt: nowStr,
      });
    }

    return attachQuotaWarningHeader(jsonRes(record, 201), gov.warningHeader);
  }

  // POST /landings
  if (segs.length === 1 && method === 'POST') {
    const body = await readBodyJson(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

    const rawSlug =
      typeof body.slug === 'string' && body.slug.trim()
        ? body.slug.trim().toLowerCase()
        : slugifyTarget(
            typeof body.target_company === 'string'
              ? body.target_company
              : typeof body.title === 'string'
                ? body.title
                : 'rain-briefing',
          );

    if (!isValidStudioSlug(rawSlug)) {
      return errorRes(
        400,
        'validation_error',
        'Slug must be 3 to 80 lowercase letters, numbers, or hyphens and cannot use restricted tokens.',
      );
    }

    const existingList = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
    if (existingList.some((r) => r.slug.toLowerCase() === rawSlug)) {
      return errorRes(409, 'slug_taken', `A landing page with slug "${rawSlug}" already exists.`);
    }

    const theme: StudioLandingTheme =
      typeof body.theme === 'string' && VALID_THEMES.has(body.theme as StudioLandingTheme)
        ? (body.theme as StudioLandingTheme)
        : 'averse_noir';

    const embedsInput =
      body.embeds && typeof body.embeds === 'object'
        ? (body.embeds as Record<string, unknown>)
        : {};
    const embeds: StudioLandingEmbeds = {
      video_id:
        typeof embedsInput.video_id === 'string' && embedsInput.video_id.trim()
          ? embedsInput.video_id.trim()
          : null,
      video_title:
        typeof embedsInput.video_title === 'string' && embedsInput.video_title.trim()
          ? sanitizeCopy(embedsInput.video_title).slice(0, 140)
          : null,
      booking_slug:
        typeof embedsInput.booking_slug === 'string' && embedsInput.booking_slug.trim()
          ? embedsInput.booking_slug.trim().toLowerCase()
          : 'founders-discovery',
      envelope_token:
        typeof embedsInput.envelope_token === 'string' && embedsInput.envelope_token.trim()
          ? embedsInput.envelope_token.trim()
          : null,
      envelope_title:
        typeof embedsInput.envelope_title === 'string' && embedsInput.envelope_title.trim()
          ? sanitizeCopy(embedsInput.envelope_title).slice(0, 160)
          : null,
      lead_capture_enabled:
        typeof embedsInput.lead_capture_enabled === 'boolean'
          ? embedsInput.lead_capture_enabled
          : true,
    };

    const base = buildEditorialBlueprint({
      targetCompany:
        typeof body.target_company === 'string' ? body.target_company : 'Enterprise Account',
      targetPersona:
        typeof body.target_persona === 'string' ? body.target_persona : 'Executive Stakeholder',
      objective:
        typeof body.subheadline === 'string'
          ? body.subheadline
          : 'Tailored Rain briefing microsite built inside Elephant.',
      tone: 'Executive Direct',
      theme,
      embeds,
    });

    const status: 'draft' | 'published' = body.status === 'published' ? 'published' : 'draft';
    const record: StudioLandingRecord = {
      id: newPrefixedId('land'),
      slug: rawSlug,
      title:
        typeof body.title === 'string' && body.title.trim()
          ? sanitizeCopy(body.title).slice(0, 140)
          : base.title,
      target_company: base.target_company,
      target_persona: base.target_persona,
      status,
      theme,
      eyebrow:
        typeof body.eyebrow === 'string' && body.eyebrow.trim()
          ? sanitizeCopy(body.eyebrow).slice(0, 96)
          : base.eyebrow,
      headline:
        typeof body.headline === 'string' && body.headline.trim()
          ? sanitizeCopy(body.headline).slice(0, 180)
          : base.headline,
      subheadline:
        typeof body.subheadline === 'string' && body.subheadline.trim()
          ? sanitizeCopy(body.subheadline).slice(0, 360)
          : base.subheadline,
      cta_primary_label:
        typeof body.cta_primary_label === 'string' && body.cta_primary_label.trim()
          ? sanitizeCopy(body.cta_primary_label).slice(0, 60)
          : base.cta_primary_label,
      cta_primary_href:
        typeof body.cta_primary_href === 'string' && body.cta_primary_href.trim()
          ? body.cta_primary_href.trim().slice(0, 240)
          : base.cta_primary_href,
      metrics: normalizeMetrics(body.metrics, base.metrics),
      sections: normalizeSections(body.sections, base.sections),
      embeds,
      generated_by_model:
        typeof body.generated_by_model === 'string' && body.generated_by_model.trim()
          ? body.generated_by_model.trim().slice(0, 120)
          : 'Rain Editorial Core',
      views_count: 0,
      leads_count: 0,
      owner_user_id: user.id,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: status === 'published' ? nowStr : null,
    };

    await putRecord(d1, tenantId, 'studio_landings', record.id, record, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    await appendAudit(d1, {
      tenantId,
      action: 'studio_landing.created',
      actorId: user.email,
      entityType: 'studio_landing',
      entityId: record.id,
      payload: { slug: record.slug, status: record.status },
      createdAt: nowStr,
    });

    return jsonRes(record, 201);
  }

  // GET / PATCH / PUT / DELETE /landings/:id
  if (segs.length === 2) {
    const idOrSlug = segs[1]!;
    let existing = await getRecord<StudioLandingRecord>(d1, tenantId, 'studio_landings', idOrSlug);
    if (!existing) {
      const all = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
      existing = all.find((r) => r.slug.toLowerCase() === idOrSlug.toLowerCase()) ?? null;
    }
    if (!existing) {
      return errorRes(404, 'not_found', 'Studio landing page not found.');
    }

    if (method === 'GET') {
      if (existing.status === 'draft' && isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('landing page draft');
      }
      return jsonRes(existing);
    }

    if (method === 'PATCH' || method === 'PUT') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('landing page');
      }
      const body = await readBodyJson(c);
      if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

      let nextSlug = existing.slug;
      if (typeof body.slug === 'string') {
        const cleaned = body.slug.trim().toLowerCase();
        if (!isValidStudioSlug(cleaned)) {
          return errorRes(
            400,
            'validation_error',
            'Slug must be 3 to 80 lowercase letters, numbers, or hyphens and cannot use restricted tokens.',
          );
        }
        if (cleaned !== existing.slug) {
          const all = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
          if (all.some((r) => r.id !== existing.id && r.slug.toLowerCase() === cleaned)) {
            return errorRes(409, 'slug_taken', `Slug "${cleaned}" is already in use.`);
          }
          nextSlug = cleaned;
        }
      }

      const nextStatus: 'draft' | 'published' =
        body.status === 'published'
          ? 'published'
          : body.status === 'draft'
            ? 'draft'
            : existing.status;

      const nextTheme: StudioLandingTheme =
        typeof body.theme === 'string' && VALID_THEMES.has(body.theme as StudioLandingTheme)
          ? (body.theme as StudioLandingTheme)
          : existing.theme;

      let nextEmbeds = existing.embeds;
      if (body.embeds && typeof body.embeds === 'object' && !Array.isArray(body.embeds)) {
        const e = body.embeds as Record<string, unknown>;
        nextEmbeds = {
          video_id:
            e.video_id !== undefined
              ? typeof e.video_id === 'string' && e.video_id.trim()
                ? e.video_id.trim()
                : null
              : existing.embeds.video_id,
          video_title:
            e.video_title !== undefined
              ? typeof e.video_title === 'string' && e.video_title.trim()
                ? sanitizeCopy(e.video_title).slice(0, 140)
                : null
              : existing.embeds.video_title,
          booking_slug:
            e.booking_slug !== undefined
              ? typeof e.booking_slug === 'string' && e.booking_slug.trim()
                ? e.booking_slug.trim().toLowerCase()
                : null
              : existing.embeds.booking_slug,
          envelope_token:
            e.envelope_token !== undefined
              ? typeof e.envelope_token === 'string' && e.envelope_token.trim()
                ? e.envelope_token.trim()
                : null
              : existing.embeds.envelope_token,
          envelope_title:
            e.envelope_title !== undefined
              ? typeof e.envelope_title === 'string' && e.envelope_title.trim()
                ? sanitizeCopy(e.envelope_title).slice(0, 160)
                : null
              : existing.embeds.envelope_title,
          lead_capture_enabled:
            typeof e.lead_capture_enabled === 'boolean'
              ? e.lead_capture_enabled
              : existing.embeds.lead_capture_enabled,
        };
      }

      const updated: StudioLandingRecord = {
        ...existing,
        slug: nextSlug,
        title:
          typeof body.title === 'string' && body.title.trim()
            ? sanitizeCopy(body.title).slice(0, 140)
            : existing.title,
        target_company:
          typeof body.target_company === 'string' && body.target_company.trim()
            ? sanitizeCopy(body.target_company).slice(0, 120)
            : existing.target_company,
        target_persona:
          typeof body.target_persona === 'string' && body.target_persona.trim()
            ? sanitizeCopy(body.target_persona).slice(0, 120)
            : existing.target_persona,
        status: nextStatus,
        theme: nextTheme,
        eyebrow:
          typeof body.eyebrow === 'string'
            ? sanitizeCopy(body.eyebrow).slice(0, 96)
            : existing.eyebrow,
        headline:
          typeof body.headline === 'string' && body.headline.trim()
            ? sanitizeCopy(body.headline).slice(0, 180)
            : existing.headline,
        subheadline:
          typeof body.subheadline === 'string'
            ? sanitizeCopy(body.subheadline).slice(0, 360)
            : existing.subheadline,
        cta_primary_label:
          typeof body.cta_primary_label === 'string' && body.cta_primary_label.trim()
            ? sanitizeCopy(body.cta_primary_label).slice(0, 60)
            : existing.cta_primary_label,
        cta_primary_href:
          typeof body.cta_primary_href === 'string' && body.cta_primary_href.trim()
            ? body.cta_primary_href.trim().slice(0, 240)
            : existing.cta_primary_href,
        metrics:
          body.metrics !== undefined ? normalizeMetrics(body.metrics, existing.metrics) : existing.metrics,
        sections:
          body.sections !== undefined
            ? normalizeSections(body.sections, existing.sections)
            : existing.sections,
        embeds: nextEmbeds,
        generated_by_model:
          typeof body.generated_by_model === 'string' && body.generated_by_model.trim()
            ? body.generated_by_model.trim().slice(0, 120)
            : existing.generated_by_model,
        updated_at: nowStr,
        published_at:
          nextStatus === 'published'
            ? existing.published_at ?? nowStr
            : null,
      };

      await putRecord(d1, tenantId, 'studio_landings', existing.id, updated, {
        isSample: false,
        createdAt: existing.created_at,
        updatedAt: nowStr,
      });

      await appendAudit(d1, {
        tenantId,
        action:
          nextStatus === 'published' && existing.status !== 'published'
            ? 'studio_landing.published'
            : 'studio_landing.updated',
        actorId: user.email,
        entityType: 'studio_landing',
        entityId: existing.id,
        payload: { slug: updated.slug, status: updated.status, theme: updated.theme },
        createdAt: nowStr,
      });

      return jsonRes(updated);
    }

    if (method === 'DELETE') {
      if (isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('landing page');
      }
      await deleteRecord(d1, tenantId, 'studio_landings', existing.id);
      await appendAudit(d1, {
        tenantId,
        action: 'studio_landing.deleted',
        actorId: user.email,
        entityType: 'studio_landing',
        entityId: existing.id,
        payload: { slug: existing.slug },
        createdAt: nowStr,
      });
      return jsonRes({ ok: true, id: existing.id });
    }
  }

  // POST /landings/:id/cro-audit and GET /landings/:id/seo-pack
  if (segs.length === 3) {
    const idOrSlug = segs[1]!;
    const subAction = segs[2]!;
    if (
      (subAction === 'cro-audit' && method === 'POST') ||
      (subAction === 'seo-pack' && method === 'GET')
    ) {
      let existing = await getRecord<StudioLandingRecord>(d1, tenantId, 'studio_landings', idOrSlug);
      if (!existing) {
        const all = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
        existing = all.find((r) => r.slug.toLowerCase() === idOrSlug.toLowerCase()) ?? null;
      }
      if (!existing) {
        return errorRes(404, 'not_found', 'Studio landing page not found.');
      }
      if (existing.status === 'draft' && isForbiddenByOwnership(user, existing.owner_user_id)) {
        return ownerForbiddenResponse('landing page draft');
      }

      const origin = new URL(c.req.url).origin;

      if (subAction === 'cro-audit') {
        const body = await readBodyJson(c);
        const draftInput =
          body?.draft && typeof body.draft === 'object' && !Array.isArray(body.draft)
            ? (body.draft as Record<string, unknown>)
            : null;
        const targetRecord: StudioLandingRecord = draftInput
          ? {
              ...existing,
              title: typeof draftInput.title === 'string' ? draftInput.title : existing.title,
              target_company:
                typeof draftInput.target_company === 'string'
                  ? draftInput.target_company
                  : existing.target_company,
              target_persona:
                typeof draftInput.target_persona === 'string'
                  ? draftInput.target_persona
                  : existing.target_persona,
              eyebrow: typeof draftInput.eyebrow === 'string' ? draftInput.eyebrow : existing.eyebrow,
              headline:
                typeof draftInput.headline === 'string' ? draftInput.headline : existing.headline,
              subheadline:
                typeof draftInput.subheadline === 'string'
                  ? draftInput.subheadline
                  : existing.subheadline,
              cta_primary_label:
                typeof draftInput.cta_primary_label === 'string'
                  ? draftInput.cta_primary_label
                  : existing.cta_primary_label,
              cta_primary_href:
                typeof draftInput.cta_primary_href === 'string'
                  ? draftInput.cta_primary_href
                  : existing.cta_primary_href,
              metrics:
                draftInput.metrics !== undefined
                  ? normalizeMetrics(draftInput.metrics, existing.metrics)
                  : existing.metrics,
              sections:
                draftInput.sections !== undefined
                  ? normalizeSections(draftInput.sections, existing.sections)
                  : existing.sections,
              embeds:
                draftInput.embeds && typeof draftInput.embeds === 'object' && !Array.isArray(draftInput.embeds)
                  ? {
                      ...existing.embeds,
                      ...(draftInput.embeds as Partial<StudioLandingEmbeds>),
                    }
                  : existing.embeds,
            }
          : existing;

        const veRaw =
          body?.value_equation &&
          typeof body.value_equation === 'object' &&
          !Array.isArray(body.value_equation)
            ? (body.value_equation as Record<string, unknown>)
            : null;
        const valueOverride: ValueEquationInput | undefined = veRaw
          ? {
              dream_outcome:
                typeof veRaw.dream_outcome === 'number' && Number.isFinite(veRaw.dream_outcome)
                  ? veRaw.dream_outcome
                  : undefined,
              perceived_likelihood:
                typeof veRaw.perceived_likelihood === 'number' &&
                Number.isFinite(veRaw.perceived_likelihood)
                  ? veRaw.perceived_likelihood
                  : undefined,
              time_delay:
                typeof veRaw.time_delay === 'number' && Number.isFinite(veRaw.time_delay)
                  ? veRaw.time_delay
                  : undefined,
              effort_sacrifice:
                typeof veRaw.effort_sacrifice === 'number' && Number.isFinite(veRaw.effort_sacrifice)
                  ? veRaw.effort_sacrifice
                  : undefined,
            }
          : undefined;

        const audit = auditLandingCro(targetRecord, valueOverride, nowStr);
        return jsonRes({
          ...audit,
          json_ld: buildLandingJsonLd(targetRecord, origin),
          llms_txt: renderLandingLlmsTxt(targetRecord, origin),
        });
      }

      // GET /landings/:id/seo-pack
      const croAudit = auditLandingCro(existing, undefined, nowStr);
      return jsonRes({
        landing_id: existing.id,
        slug: existing.slug,
        json_ld: buildLandingJsonLd(existing, origin),
        llms_txt: renderLandingLlmsTxt(existing, origin),
        cro_audit: croAudit,
      });
    }
  }

  return null;
}

/**
 * Loads a published Studio Landing by slug without mutating `views_count` (used by AI-SEO `/llms.txt` crawlers).
 */
export async function getPublicStudioLandingReadOnlyBySlug(
  d1: D1Database,
  tenantId: string,
  slug: string,
  nowMs: number,
): Promise<StudioLandingRecord | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!isValidStudioSlug(cleanSlug)) return null;

  await seedAiAndLandingsWorkspace(d1, tenantId, nowMs);
  const all = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
  return (
    all.find(
      (item) => item.slug.trim().toLowerCase() === cleanSlug && item.status === 'published',
    ) ?? null
  );
}

/**
 * Loads a published Studio Landing by slug for public viewers and increments `views_count`.
 * Returns `null` if the slug is invalid, forbidden (`montu`), missing, or still a `draft`.
 */
export async function getPublicStudioLandingBySlug(
  d1: D1Database,
  tenantId: string,
  slug: string,
  nowMs: number,
): Promise<StudioLandingRecord | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!isValidStudioSlug(cleanSlug)) return null;

  await seedAiAndLandingsWorkspace(d1, tenantId, nowMs);
  const all = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
  const match = all.find(
    (item) => item.slug.trim().toLowerCase() === cleanSlug && item.status === 'published',
  );
  if (!match) return null;

  const updated: StudioLandingRecord = {
    ...match,
    views_count: (match.views_count || 0) + 1,
  };
  await putRecord(d1, tenantId, 'studio_landings', match.id, updated, {
    isSample: false,
    createdAt: match.created_at,
    updatedAt: match.updated_at,
  });

  return updated;
}

/**
 * Captures a public lead submission from a published Studio Landing into Elephant CRM
 * (`companies`, `contacts`, `deals`, `activities`), increments `leads_count`, and appends an audit event.
 */
export async function submitPublicStudioLandingLead(
  d1: D1Database,
  tenantId: string,
  slug: string,
  body: StudioLandingLeadInput,
  nowMs: number,
): Promise<StudioLandingLeadResult | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!isValidStudioSlug(cleanSlug)) return null;

  await seedAiAndLandingsWorkspace(d1, tenantId, nowMs);
  const allLandings = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
  const landing = allLandings.find(
    (item) => item.slug.trim().toLowerCase() === cleanSlug && item.status === 'published',
  );
  if (!landing) return null;

  const nowStr = nowIso(nowMs);
  const name = sanitizeCopy(body.name).slice(0, 160);
  const email = body.email.trim().toLowerCase().slice(0, 254);
  const companyNameRaw = sanitizeCopy(body.company ?? '').slice(0, 160);
  const roleTitle = sanitizeCopy(body.role ?? '').slice(0, 120) || 'Inbound Executive Lead';
  const note = sanitizeCopy(body.note ?? '').slice(0, 1500);
  const emailDomain = email.split('@')[1]?.trim().toLowerCase() ?? '';
  const corporateDomain =
    emailDomain && !CONSUMER_EMAIL_DOMAINS.has(emailDomain) ? emailDomain : null;

  const [companies, contacts, deals, pipelines] = await Promise.all([
    listRecords<CompanyRecord>(d1, tenantId, 'companies'),
    listRecords<ContactRecord>(d1, tenantId, 'contacts'),
    listRecords<DealRecord>(d1, tenantId, 'deals'),
    listRecords<PipelineRecord>(d1, tenantId, 'pipelines'),
  ]);

  // 1. Upsert Company
  let company =
    (corporateDomain
      ? companies.find(
          (co) => !co.hidden && (co.primary_domain ?? '').trim().toLowerCase() === corporateDomain,
        )
      : undefined) ??
    (companyNameRaw
      ? companies.find(
          (co) => !co.hidden && co.name.trim().toLowerCase() === companyNameRaw.toLowerCase(),
        )
      : undefined);

  if (!company && (companyNameRaw || corporateDomain)) {
    const derivedName =
      companyNameRaw ||
      (corporateDomain
        ? corporateDomain
            .split('.')[0]!
            .replace(/[-_]+/g, ' ')
            .replace(/\b\w/g, (ch) => ch.toUpperCase())
        : landing.target_company);
    const createdCompany: CompanyRecord = {
      id: newPrefixedId('co'),
      tenant_id: tenantId,
      name: derivedName,
      custom_name: null,
      primary_domain: corporateDomain,
      industry: 'Enterprise Technology',
      country_code: 'US',
      employee_band: '201-500',
      fit_score: 82,
      email_sync_enabled: true,
      hidden: false,
      custom_props: { landing_slug: landing.slug },
      created_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'companies', createdCompany.id, createdCompany, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    company = createdCompany;
  }

  const companyId = company?.id ?? null;

  // 2. Upsert Contact
  let contact = contacts.find(
    (ct) => !ct.hidden && ct.primary_email?.trim().toLowerCase() === email,
  );
  if (contact) {
    contact = {
      ...contact,
      company_id: contact.company_id ?? companyId,
      full_name: name || contact.full_name,
      title: body.role?.trim() ? roleTitle : contact.title,
      last_replied_at: nowStr,
      updated_at: nowStr,
      custom_props: {
        ...(contact.custom_props && typeof contact.custom_props === 'object'
          ? (contact.custom_props as Record<string, unknown>)
          : {}),
        last_landing_slug: landing.slug,
      },
    };
    await putRecord(d1, tenantId, 'contacts', contact.id, contact, {
      isSample: false,
      createdAt: contact.created_at,
      updatedAt: nowStr,
    });
  } else {
    const newContact: ContactRecord = {
      id: newPrefixedId('ct'),
      tenant_id: tenantId,
      company_id: companyId,
      full_name: name,
      title: roleTitle,
      primary_email: email,
      email_status: 'verified',
      linkedin_url: null,
      linkedin_slug: null,
      country_code: 'US',
      timezone: 'UTC',
      stage: 'talking',
      fit_score: 84,
      fit_breakdown_json: null,
      last_contacted_at: null,
      last_replied_at: nowStr,
      hidden: false,
      custom_props: {
        lead_source: `studio_landing:${landing.slug}`,
      },
      created_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'contacts', newContact.id, newContact, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    contact = newContact;
  }

  // 3. Upsert active Deal
  let deal = deals.find(
    (d) =>
      d.stage !== 'won' &&
      d.stage !== 'lost' &&
      (d.primary_contact_id === contact.id || (companyId !== null && d.company_id === companyId)),
  );
  if (!deal) {
    const pipelineId = pipelines[0]?.id ?? 'pipe_default';
    const createdDeal: DealRecord = {
      id: newPrefixedId('deal'),
      tenant_id: tenantId,
      pipeline_id: pipelineId,
      company_id: companyId,
      primary_contact_id: contact.id,
      title: `${company?.name ?? name} | ${landing.target_company} Microsite Lead`,
      stage: 'talking',
      amount_minor: 7500000,
      currency: 'USD',
      lane_position: `m${String(deals.length + 1).padStart(3, '0')}`,
      owner_user_id: 'founders@rain-elephant.io',
      revision: 1,
      vision_deal_room_id: null,
      custom_props: {
        landing_slug: landing.slug,
        landing_id: landing.id,
      },
      created_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'deals', createdDeal.id, createdDeal, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
    deal = createdDeal;
  }

  // 4. Record Activity
  const actId = newPrefixedId('act');
  const activity: ActivityRecord = {
    id: actId,
    tenant_id: tenantId,
    company_id: companyId,
    contact_id: contact.id,
    deal_id: deal.id,
    actor_id: email,
    kind: 'inbound_lead',
    channel: 'studio_landing',
    summary: `Lead captured on /p/${landing.slug}: ${name} (${roleTitle})${note ? ` · ${note.slice(0, 140)}` : ''}`,
    metadata_json: {
      landing_id: landing.id,
      landing_slug: landing.slug,
      company: company?.name ?? companyNameRaw ?? null,
      role: roleTitle,
      note: note || null,
    },
    occurred_at: nowStr,
  };
  await putRecord(d1, tenantId, 'activities', actId, activity, {
    isSample: false,
    createdAt: nowStr,
    updatedAt: nowStr,
  });

  // 5. Increment leads_count on landing
  const nextLeadsCount = (landing.leads_count || 0) + 1;
  const updatedLanding: StudioLandingRecord = {
    ...landing,
    leads_count: nextLeadsCount,
    updated_at: nowStr,
  };
  await putRecord(d1, tenantId, 'studio_landings', landing.id, updatedLanding, {
    isSample: false,
    createdAt: landing.created_at,
    updatedAt: nowStr,
  });

  // 6. Audit entry
  await appendAudit(d1, {
    tenantId,
    action: 'studio_landing.lead_captured',
    actorId: email,
    principalKind: 'public',
    entityType: 'studio_landing',
    entityId: landing.id,
    payload: {
      slug: landing.slug,
      contact_id: contact.id,
      company_id: companyId,
      deal_id: deal.id,
    },
    createdAt: nowStr,
  });

  return {
    ok: true,
    message: 'Received. Your inquiry is now synced with the Rain team in Elephant CRM.',
    contact_id: contact.id,
    company_id: companyId,
    deal_id: deal.id,
    leads_count: nextLeadsCount,
  };
}
