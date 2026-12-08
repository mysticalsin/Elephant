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
  appendAudit,
  deleteRecord,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
} from './store.js';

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
      eyebrow: 'RAIN EXECUTIVE BRIEFING · NORTHWIND CLOUD',
      headline: 'Sovereign AI delivery in 6 weeks, built inside your infrastructure.',
      subheadline:
        'A dedicated Rain architecture and engineering pod deploying private model routing, audited data boundaries, and production developer workflows without leaking intellectual property.',
      cta_primary_label: 'Book Architecture Briefing',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Time to Production',
          value: '6 Weeks',
          detail: 'From security sign-off to live developer rollout across core cloud services.',
        },
        {
          label: 'Data Residency',
          value: '100%',
          detail: 'Zero external model training retention with tenant-isolated inference routing.',
        },
        {
          label: 'Engineering Velocity',
          value: '3.4x',
          detail: 'Measured reduction in platform ticket turnaround across pilot squads.',
        },
      ],
      sections: [
        {
          id: 'sec_nw_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'Why Northwind Cloud partners with Rain',
          subtitle: 'Built for regulated infrastructure teams that cannot trade speed for control.',
          items: [
            {
              heading: 'Sovereign inference gateway from day one',
              body: 'Route sensitive repository context to private GPUs while automatically failing over to governed edge inference when traffic spikes.',
              tag: 'Architecture',
            },
            {
              heading: 'Co-delivered with your staff engineers',
              body: 'Rain embeds principal engineers alongside Northwind platform leads so ownership transfers cleanly at week six with full runbooks.',
              tag: 'Enablement',
            },
            {
              heading: 'Cryptographic auditability on every run',
              body: 'Every prompt, model decision, and automated action writes to a tamper-evident ledger built for enterprise security reviews.',
              tag: 'Governance',
            },
          ],
        },
        {
          id: 'sec_nw_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Six-week delivery milestones',
          subtitle: 'Concrete production checkpoints reviewed fortnightly with platform leadership.',
          items: [
            {
              heading: 'Weeks 1 to 2: Security & Model Topology',
              body: 'Establish VPC boundaries, zero-egress policy checks, and benchmark local versus hosted open-weight models against Northwind tasks.',
              tag: 'Phase 01',
            },
            {
              heading: 'Weeks 3 to 4: Pilot Workflow Integration',
              body: 'Ship CI triage, incident synthesis, and internal SDK assistants directly into engineering workflows with live latency telemetry.',
              tag: 'Phase 02',
            },
            {
              heading: 'Weeks 5 to 6: Fleet Rollout & Handoff',
              body: 'Graduate to 120 engineers with cost governance dashboards, model evaluation harnesses, and internal champion certification.',
              tag: 'Phase 03',
            },
          ],
        },
        {
          id: 'sec_nw_video',
          kind: 'video_reel',
          enabled: true,
          title: 'Architecture walkthrough reel',
          subtitle: 'See the Rain sovereign AI gateway running end-to-end in under three minutes.',
          items: [
            {
              heading: 'Live model routing & policy guardrails',
              body: 'Walkthrough of private inference failover, token telemetry, and enterprise access controls.',
              tag: 'Vision Film',
            },
          ],
        },
        {
          id: 'sec_nw_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Schedule your technical scoping session',
          subtitle: 'Meet directly with Rain principal architects to map Northwind deployment constraints.',
          items: [
            {
              heading: '30-minute Founders & Principal Architecture Call',
              body: 'Review target workloads, GPU topology, and week-one readiness checklist.',
              tag: 'Live Calendar',
            },
          ],
        },
        {
          id: 'sec_nw_docusign',
          kind: 'docusign_cta',
          enabled: true,
          title: 'Ready to kick off Phase 1',
          subtitle: 'Review and countersign the fixed-scope order form directly online.',
          items: [
            {
              heading: 'Northwind Cloud Phase 1 Sovereign AI Order Form',
              body: 'Includes mutual confidentiality terms, 6-week milestone schedule, and full IP ownership transfer.',
              tag: 'Self-Serve E-Sign',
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
        video_id: null,
        video_title: 'Rain Sovereign AI Architecture Reel',
        booking_slug: 'founders-discovery',
        envelope_token: 'rain_northwind_order_demo_2026',
        envelope_title: 'Northwind Cloud Phase 1 Sovereign AI Order Form',
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 148,
      leads_count: 11,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
    {
      id: 'land_rain_veridian_ops',
      slug: 'rain-veridian-ops',
      title: 'Rain x Veridian Logistics: Autonomous Supply-Chain Intelligence',
      target_company: 'Veridian Logistics',
      target_persona: 'Chief Operations Officer',
      status: 'published',
      theme: 'bruine_editorial',
      eyebrow: 'RAIN OPERATIONS DOSSIER · VERIDIAN LOGISTICS',
      headline: 'Autonomous supply-chain intelligence across 18 European hubs.',
      subheadline:
        'Unify depot telemetry, predictive dispatch routing, and exception triage into one real-time operational layer built specifically for Veridian Logistics.',
      cta_primary_label: 'Book Executive Walkthrough',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Depot Turnaround',
          value: '-28%',
          detail: 'Measured reduction in cross-dock dwell variance across European distribution centers.',
        },
        {
          label: 'Unified Sites',
          value: '18 Hubs',
          detail: 'Single live telemetry schema bridging legacy WMS feeds and carrier telematics.',
        },
        {
          label: 'Dispatch Reliability',
          value: '99.95%',
          detail: 'Continuous SLA monitoring with automated route recovery recommendations.',
        },
      ],
      sections: [
        {
          id: 'sec_vo_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'From fragmented depot signals to calm operational precision',
          subtitle: 'Designed with Veridian regional planners rather than bolted on after the fact.',
          items: [
            {
              heading: 'Predictive congestion detection before docks back up',
              body: 'Fuse inbound carrier ETAs with warehouse labor rosters four hours ahead of shift transitions so supervisors rebalance lanes early.',
              tag: 'Telemetry',
            },
            {
              heading: 'Human-in-the-loop dispatch recommendations',
              body: 'Planners approve ranked rerouting actions with one click while the system captures operational rationale for continuous improvement.',
              tag: 'Control',
            },
            {
              heading: 'Zero rip-and-replace on existing ERP systems',
              body: 'Read-first adapters ingest live events from SAP, Manhattan, and regional freight APIs within the first ten days.',
              tag: 'Integration',
            },
          ],
        },
        {
          id: 'sec_vo_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Proven outcomes across industrial freight networks',
          subtitle: 'Verified operational benchmarks delivered by Rain industrial engineering pods.',
          items: [
            {
              heading: 'Pilot depot live in 4 weeks',
              body: 'Start with Veridian flagship hub, validate KPI lift against historical baselines, then replicate across all 18 depots.',
              tag: 'Rollout',
            },
            {
              heading: '45 planners enabled on day one',
              body: 'Role-specific operator views in English, French, and German with concise alert prioritization.',
              tag: 'Adoption',
            },
            {
              heading: 'EU data residency guaranteed',
              body: 'All telemetry pipelines and inference workloads execute inside European jurisdictions with strict role isolation.',
              tag: 'Compliance',
            },
          ],
        },
        {
          id: 'sec_vo_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Review the Veridian pilot blueprint',
          subtitle: 'Reserve 30 minutes with Rain industrial AI leads to inspect the 12-week rollout plan.',
          items: [
            {
              heading: 'Executive Operations Briefing',
              body: 'Live walkthrough of depot telemetry views, ERP connector readiness, and KPI measurement.',
              tag: 'Scheduling',
            },
          ],
        },
        {
          id: 'sec_vo_faq',
          kind: 'faq',
          enabled: true,
          title: 'Frequently asked operational questions',
          subtitle: 'Straight answers for Veridian operations, IT security, and regional site leads.',
          items: [
            {
              heading: 'How quickly can the first pilot depot go live?',
              body: 'Connector ingestion and shadow-mode forecasting run in week two, with live planner decision support active by week four.',
            },
            {
              heading: 'Does this require replacing our current WMS?',
              body: 'No. Rain deploys an event-driven intelligence layer alongside your existing WMS and TMS platforms without disrupting daily freight movement.',
            },
            {
              heading: 'How are regional data residency rules enforced?',
              body: 'Every data stream stays inside EU infrastructure with deterministic audit logging and role-based access scoped per hub.',
            },
          ],
        },
        {
          id: 'sec_vo_lead',
          kind: 'lead_form',
          enabled: true,
          title: 'Share your hub priorities',
          subtitle: 'Tell us which regional depots you want prioritized in the pilot scope.',
          items: [],
        },
      ],
      embeds: {
        video_id: null,
        video_title: null,
        booking_slug: 'founders-discovery',
        envelope_token: null,
        envelope_title: null,
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 94,
      leads_count: 7,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
    {
      id: 'land_rain_founders_briefing',
      slug: 'rain-founders-briefing',
      title: 'Rain Executive Microsite: From Signal to Signed Revenue',
      target_company: 'Enterprise Revenue Leaders',
      target_persona: 'Chief Revenue Officer',
      status: 'published',
      theme: 'pousse_daylight',
      eyebrow: 'RAIN BY ELEPHANT · EXECUTIVE MICROSITE',
      headline: 'From verified buyer signal to signed revenue in one operating system.',
      subheadline:
        'Replace disconnected CRM tabs, stale slide decks, and unmanaged AI tools with a sovereign commercial cockpit uniting executive microsites, live booking, and self-serve signing.',
      cta_primary_label: 'Book Founder Briefing',
      cta_primary_href: '/book/founders-discovery',
      metrics: [
        {
          label: 'Deal Cycle Compression',
          value: '42 Days',
          detail: 'Average days saved between executive discovery and countersigned commercial agreement.',
        },
        {
          label: 'Executive Reply Rate',
          value: '4.1x',
          detail: 'Higher decision-maker engagement when outreach links to bespoke account microsites.',
        },
        {
          label: 'AI Privacy Posture',
          value: 'Zero Leak',
          detail: 'Run local GPU inference through LM Studio or governed edge models with full auditability.',
        },
      ],
      sections: [
        {
          id: 'sec_fb_narrative',
          kind: 'narrative',
          enabled: true,
          title: 'One commercial rhythm for founders and enterprise teams',
          subtitle: 'Every buyer touchpoint stays coherent from first observation to final signature.',
          items: [
            {
              heading: 'Account microsites assembled in minutes',
              body: 'Turn live CRM context, customer proof films, and commercial terms into a tailored executive briefing page ready to share.',
              tag: 'Studio',
            },
            {
              heading: 'Sovereign local AI with zero token anxiety',
              body: 'Connect your local LM Studio workstation for private, zero-cost generation with automatic failover to governed edge inference.',
              tag: 'Sovereign AI',
            },
            {
              heading: 'Frictionless scheduling and contract closing',
              body: 'Buyers watch the proof film, book a discovery slot, and sign the mutual NDA or order form on the exact same page.',
              tag: 'Conversion',
            },
          ],
        },
        {
          id: 'sec_fb_proof',
          kind: 'proof_grid',
          enabled: true,
          title: 'Built for high-trust B2B buying committees',
          subtitle: 'Everything a champion needs to align finance, legal, and technical leadership.',
          items: [
            {
              heading: 'Live Vision Video Theater',
              body: 'Embed chaptered customer case films directly inside the account briefing with clean executive framing.',
              tag: 'Proof',
            },
            {
              heading: 'Native Round-Robin Booking',
              body: 'Connect buyers straight to founders or solution architects with instant calendar invites and CRM stage sync.',
              tag: 'Velocity',
            },
            {
              heading: 'Built-in E-Signature Room',
              body: 'Attach ready-to-sign NDAs, pilot scopes, and order forms so champions never wait on email threads.',
              tag: 'Closing',
            },
          ],
        },
        {
          id: 'sec_fb_video',
          kind: 'video_reel',
          enabled: true,
          title: 'Watch the Rain executive overview',
          subtitle: 'A concise tour of how revenue teams compress enterprise sales cycles with Elephant.',
          items: [
            {
              heading: 'Signal to signature walkthrough',
              body: 'See live landing composition, sovereign LM Studio inference, and CRM lead sync.',
              tag: 'Overview Film',
            },
          ],
        },
        {
          id: 'sec_fb_booking',
          kind: 'booking_embed',
          enabled: true,
          title: 'Meet the Rain leadership team',
          subtitle: 'Pick a live slot to see Elephant configured around your top strategic accounts.',
          items: [
            {
              heading: 'Founders Discovery Session',
              body: 'Tailored live walkthrough with custom microsite generation for one of your active deals.',
              tag: 'Direct Slot',
            },
          ],
        },
        {
          id: 'sec_fb_docusign',
          kind: 'docusign_cta',
          enabled: true,
          title: 'Start with a mutual pilot agreement',
          subtitle: 'Inspect our standard commercial terms and sign directly in browser.',
          items: [
            {
              heading: 'Rain Executive Pilot Mutual NDA & Scope',
              body: 'Clear 30-day pilot deliverables, zero lock-in, and complete tenant data sovereignty.',
              tag: 'E-Sign Ready',
            },
          ],
        },
        {
          id: 'sec_fb_faq',
          kind: 'faq',
          enabled: true,
          title: 'Executive briefing FAQ',
          subtitle: 'Common questions from CROs, CIOs, and legal counsel.',
          items: [
            {
              heading: 'Can we run AI generation strictly on our own hardware?',
              body: 'Yes. Elephant connects directly from the browser to your local LM Studio server with zero cloud data egress, plus optional governed edge failover.',
            },
            {
              heading: 'Where do leads submitted on a landing page go?',
              body: 'Every submission automatically creates or updates the company, contact, deal, and activity timeline inside Elephant CRM.',
            },
          ],
        },
        {
          id: 'sec_fb_lead',
          kind: 'lead_form',
          enabled: true,
          title: 'Request a custom microsite for your next strategic deal',
          subtitle: 'Tell us the target account and our team will prepare a live briefing.',
          items: [],
        },
      ],
      embeds: {
        video_id: null,
        video_title: 'Rain Executive Operating System Briefing',
        booking_slug: 'founders-discovery',
        envelope_token: 'rain_northwind_order_demo_2026',
        envelope_title: 'Rain Executive Pilot Mutual NDA & Scope',
        lead_capture_enabled: true,
      },
      generated_by_model: 'Rain Editorial Core',
      views_count: 236,
      leads_count: 19,
      created_at: nowStr,
      updated_at: nowStr,
      published_at: nowStr,
    },
  ];
}

/**
 * Idempotently seeds the default AI profile (`ai_profiles`) and 3 flagship Rain
 * standalone landing pages (`studio_landings`) when empty.
 */
export async function seedAiAndLandingsWorkspace(
  d1: D1Database,
  tenantId: string,
  nowMs: number,
): Promise<void> {
  const nowStr = nowIso(nowMs);
  const existingProfiles = await listRecords<AiProfileRecord>(d1, tenantId, 'ai_profiles');
  if (existingProfiles.length === 0) {
    const profile = defaultAiProfile(nowStr);
    await putRecord(d1, tenantId, 'ai_profiles', profile.id, profile, {
      isSample: false,
      createdAt: nowStr,
      updatedAt: nowStr,
    });
  }

  const existingLandings = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
  if (existingLandings.length === 0) {
    const seeded = buildSeededLandings(nowStr);
    for (const landing of seeded) {
      await putRecord(d1, tenantId, 'studio_landings', landing.id, landing, {
        isSample: false,
        createdAt: nowStr,
        updatedAt: nowStr,
      });
    }
  }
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
): Promise<{ content: string; model: string }> {
  const selectedModel =
    model && model.startsWith('@cf/') ? model : EDGE_AI_PRIMARY_MODEL;

  if (ai && typeof (ai as { run?: unknown }).run === 'function') {
    const runner = ai as {
      run: (modelName: string, input: Record<string, unknown>) => Promise<unknown>;
    };
    const candidates =
      selectedModel === EDGE_AI_COMPACT_MODEL
        ? [selectedModel]
        : [selectedModel, EDGE_AI_COMPACT_MODEL];
    for (const candidateModel of candidates) {
      try {
        const raw = await runner.run(candidateModel, {
          messages,
          temperature,
          max_tokens: maxTokens,
        });
        const text = sanitizeCopy(extractWorkersAiText(raw));
        if (text) {
          return { content: text, model: candidateModel };
        }
      } catch {
        // Try compact edge model or fall through cleanly to deterministic Rain synthesis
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
      subtitle: `Built for ${persona} with a ${tone.toLowerCase()} focus on execution certainty.`,
      items: [
        {
          heading: 'Clear commercial & technical scope from day one',
          body: `${objective} Rain translates this directly into a phased six-week delivery cadence with transparent KPI gates.`,
          tag: 'Focus',
        },
        {
          heading: 'Sovereign architecture with zero data leakage',
          body: 'Combine private local GPU models via LM Studio with governed edge inference so proprietary business context remains strictly under your control.',
          tag: 'Sovereignty',
        },
        {
          heading: 'Co-owned handoff to your internal leads',
          body: `Rain principal specialists work directly alongside ${company} stakeholders so capability compounds long after initial rollout.`,
          tag: 'Enablement',
        },
      ],
    },
    {
      id: 'sec_proof_grid',
      kind: 'proof_grid',
      enabled: true,
      title: 'Execution milestones & measurable proof',
      subtitle: 'Structured deliverables aligned to executive steering checkpoints.',
      items: [
        {
          heading: 'Weeks 1 to 2: Alignment & Security Baseline',
          body: `Map ${company} source systems, confirm data residency boundaries, and validate target workflow benchmarks.`,
          tag: 'Phase 01',
        },
        {
          heading: 'Weeks 3 to 4: Live Production Pilot',
          body: `Deploy the first production workflow for ${persona} teams with real telemetry and human-in-the-loop controls.`,
          tag: 'Phase 02',
        },
        {
          heading: 'Weeks 5 to 6: Scale & Governance Transfer',
          body: 'Expand to full operational adoption with audit dashboards, cost caps, and internal champion documentation.',
          tag: 'Phase 03',
        },
      ],
    },
    {
      id: 'sec_video_reel',
      kind: 'video_reel',
      enabled: Boolean(input.embeds.video_id || input.embeds.video_title),
      title: 'Briefing film & live walkthrough',
      subtitle: `Curated visual proof prepared for ${company}.`,
      items: [
        {
          heading: input.embeds.video_title || 'Rain Delivery Architecture Walkthrough',
          body: 'Concise visual walkthrough highlighting live workflows, security posture, and deployment outcomes.',
          tag: 'Vision Reel',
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
          body: 'Direct live calendar availability with instant invite confirmation and video link.',
          tag: 'Live Scheduling',
        },
      ],
    },
    {
      id: 'sec_docusign_cta',
      kind: 'docusign_cta',
      enabled: Boolean(input.embeds.envelope_token),
      title: 'Self-serve agreement room',
      subtitle: 'Review commercial scope and countersign directly online with cryptographic audit trail.',
      items: [
        {
          heading: input.embeds.envelope_title || `${company} Pilot Scope & Mutual NDA`,
          body: 'Fixed-scope deliverables, clear milestone acceptance criteria, and full IP ownership.',
          tag: 'E-Sign Ready',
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
          body: 'Tenant-isolated storage, zero external model training retention, and optional local GPU execution ensure complete data sovereignty.',
        },
      ],
    },
    {
      id: 'sec_lead_form',
      kind: 'lead_form',
      enabled: input.embeds.lead_capture_enabled,
      title: `Continue the conversation with Rain`,
      subtitle: `Share priorities or invite colleagues from ${company} to receive the tailored briefing package.`,
      items: [],
    },
  ];

  return {
    title: `Rain x ${company}: Executive Briefing`,
    target_company: company,
    target_persona: persona,
    theme: input.theme,
    eyebrow: `RAIN EXECUTIVE BRIEFING · ${company.toUpperCase()}`,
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
        label: 'Data Sovereignty',
        value: '100%',
        detail: 'Zero external AI training leakage with verifiable audit trails.',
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
              const latencyMs = Math.max(1, Date.now() - startedAt);
              return jsonRes({
                content,
                model: remoteModel,
                provider: 'lmstudio_remote',
                latency_ms: latencyMs,
                tokens_estimate: estimateTokens(content),
              });
            }
          }
        } catch {
          // If fallback_to_edge is disabled, return 502; otherwise fall through to Edge AI
          if (!profile.fallback_to_edge) {
            return errorRes(502, 'remote_ai_unavailable', 'Remote AI endpoint could not complete request.');
          }
        }
      }

      const edgeModel =
        typeof body.model === 'string' && body.model.startsWith('@cf/')
          ? body.model
          : profile.default_model.startsWith('@cf/')
            ? profile.default_model
            : EDGE_AI_PRIMARY_MODEL;

      const edgeResult = await runEdgeAiModel(ai, edgeModel, messages, temperature, maxTokens);
      const latencyMs = Math.max(1, Date.now() - startedAt);
      return jsonRes({
        content: edgeResult.content,
        model: edgeResult.model,
        provider: 'edge_ai',
        latency_ms: latencyMs,
        tokens_estimate: estimateTokens(edgeResult.content),
      });
    }

    return null;
  }

  // =========================================================================
  // /landings/* routes
  // =========================================================================

  // GET /landings
  if (segs.length === 1 && method === 'GET') {
    const items = await listRecords<StudioLandingRecord>(d1, tenantId, 'studio_landings');
    const sorted = [...items].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return jsonRes({ items: sorted, total: sorted.length });
  }

  // POST /landings/generate
  if (segs.length === 2 && segs[1] === 'generate' && method === 'POST') {
    const body = await readBodyJson(c);
    if (!body) return errorRes(400, 'invalid_json', 'Request body must be valid JSON.');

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
      );
      generatedByModel = aiRes.model;
      const parsed = tryExtractJsonObject(aiRes.content);
      if (parsed) {
        blueprint = mergeAiJsonIntoBlueprint(parsed, blueprint);
      }
    }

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

    return jsonRes(record, 201);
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

  // GET / PATCH / DELETE /landings/:id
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
      return jsonRes(existing);
    }

    if (method === 'PATCH') {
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

  return null;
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
