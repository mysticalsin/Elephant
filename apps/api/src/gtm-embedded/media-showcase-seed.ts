import {
  CONSENT_POLICY_VERSION,
  UPLOAD_PART_SIZE,
  UPLOAD_SOURCE_ID,
  UPLOAD_TENANT_ID,
  documentObjectKey,
  emailDomain,
  encryptShareToken,
  knowledgeOriginalKey,
  knowledgeTextKey,
  newShareToken,
  sha256HexBytes,
  stableId,
  type Confidentiality,
  type DataSource,
  type KnowledgeItem,
  type KnowledgeKind,
} from '@vision/core';
import {
  knowledge,
  schema,
  users,
  type Chapter,
  type OcrItem,
  type TranscriptSegment,
} from '@vision/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDeps } from '../deps.js';
import { RAIN_SHOWCASE_HLS_FILES, RAIN_SHOWCASE_POSTERS_BASE64 } from './rain-video-assets.js';
import { ensureSchema, extractD1Client, getMeta, setMeta } from './store.js';

const DEFAULT_TENANT_ID = 'local';
const FOUNDER_EMAIL = 'tony.walteur@gmail.com';
const MEDIA_SHOWCASE_META_KEY = '_media_showcase_v2';
const MEDIA_SHOWCASE_LOCK_KEY = '_media_showcase_lock';
const MEDIA_SHOWCASE_DONE = '1';
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FIXTURE_DURATION_MS = 10_000;
const FIXTURE_WIDTH = 864;
const FIXTURE_HEIGHT = 480;

const enc = new TextEncoder();

/** Logical keys for the four Rain showcase videos (hashed via `stableId` into valid 26-char ULIDs). */
export const SHOWCASE_VIDEO_KEYS = {
  northwindArch: 'vid_rain_northwind_arch',
  qontoPilot: 'vid_rain_qonto_pilot',
  alanProof: 'vid_rain_alan_proof',
  spendeskSecurity: 'vid_rain_spendesk_security',
} as const;

type VideoKey = (typeof SHOWCASE_VIDEO_KEYS)[keyof typeof SHOWCASE_VIDEO_KEYS];

const SHOWCASE_VIDEO_KEY_SET: ReadonlySet<string> = new Set(Object.values(SHOWCASE_VIDEO_KEYS));

/** Resolves a showcase video alias (`vid_rain_*`) to its deterministic 26-char ULID, or null. */
export async function resolveShowcaseVideoId(raw: string): Promise<string | null> {
  return SHOWCASE_VIDEO_KEY_SET.has(raw) ? stableId(raw) : null;
}

interface TaxonomySeedSpec {
  kind: 'service_line' | 'offer' | 'use_case';
  name: string;
  slug: string;
  position: number;
}

const TAXONOMY_SEEDS: readonly TaxonomySeedSpec[] = [
  { kind: 'service_line', name: 'Enterprise AI', slug: 'enterprise-ai', position: 1 },
  { kind: 'service_line', name: 'Revenue Governance', slug: 'revenue-governance', position: 2 },
  { kind: 'offer', name: 'Sovereign Infrastructure', slug: 'sovereign-infrastructure', position: 1 },
  { kind: 'offer', name: 'Commercial Proof Hub', slug: 'commercial-proof-hub', position: 2 },
  { kind: 'use_case', name: 'Security & GDPR', slug: 'security-gdpr', position: 1 },
  { kind: 'use_case', name: 'Executive Briefing', slug: 'executive-briefing', position: 2 },
  { kind: 'use_case', name: 'Multi-Country Rollout', slug: 'multi-country-rollout', position: 3 },
  { kind: 'use_case', name: 'Pilot Proof', slug: 'pilot-proof', position: 4 },
];

interface CustomerSeedSpec {
  key: string;
  name: string;
  aliases: string[];
}

const CUSTOMER_SEEDS: readonly CustomerSeedSpec[] = [
  { key: 'northwind_cloud', name: 'Northwind Cloud', aliases: ['Northwind'] },
  { key: 'qonto', name: 'Qonto', aliases: ['Qonto EMEA'] },
  { key: 'alan', name: 'Alan', aliases: ['Alan Health'] },
  { key: 'spendesk', name: 'Spendesk', aliases: ['Spendesk Finance'] },
];

interface VideoSeedSpec {
  key: VideoKey;
  title: string;
  description: string;
  sourceName: string;
  serviceLineSlug: string;
  offerSlug: string;
  useCaseSlugs: readonly string[];
  customerKey: string;
  daysAgo: number;
  summary: string;
  chapters: readonly Chapter[];
  transcript: readonly TranscriptSegment[];
  ocr: readonly OcrItem[];
}

const VIDEO_SEEDS: readonly VideoSeedSpec[] = [
  {
    key: SHOWCASE_VIDEO_KEYS.northwindArch,
    title: 'Rain Enterprise: Sovereign AI Architecture Walkthrough (Northwind Cloud)',
    description:
      'Technical architecture walkthrough prepared for Northwind Cloud covering EU-resident Durable Object storage, zero-retention inference, approval controls, and tamper-evident audit trails.',
    sourceName: 'rain-northwind-sovereign-ai-walkthrough.mp4',
    serviceLineSlug: 'enterprise-ai',
    offerSlug: 'sovereign-infrastructure',
    useCaseSlugs: ['security-gdpr', 'executive-briefing'],
    customerKey: 'northwind_cloud',
    daysAgo: 1,
    summary:
      'End-to-end walkthrough of Rain sovereign deployment architecture for Northwind Cloud. Covers EU-only data residency, isolated tenant SQLite storage, human-in-the-loop outbound approvals, and SHA-256 hash-chained audit logging.',
    chapters: [
      { startMs: 0, title: 'EU Data Residency & Tenant Isolation' },
      { startMs: 2500, title: 'Zero-Retention Model Routing' },
      { startMs: 5500, title: 'Approval Gates & Audit Ledger' },
      { startMs: 8000, title: 'Northwind Cloud 6-Week Pilot Plan' },
    ],
    transcript: [
      {
        startMs: 0,
        endMs: 2500,
        text: 'Welcome to the Rain Enterprise sovereign AI architecture walkthrough prepared for Northwind Cloud engineering and security leadership.',
      },
      {
        startMs: 2500,
        endMs: 5500,
        text: 'Every enterprise workspace runs in an isolated EU-resident store with zero-retention inference so proprietary deal context never trains external foundation models.',
      },
      {
        startMs: 5500,
        endMs: 8000,
        text: 'Every outbound draft, buyer screening link, and signature envelope passes through role-based approval gates recorded in a SHA-256 hash-chained audit ledger.',
      },
      {
        startMs: 8000,
        endMs: 10000,
        text: 'Our six-week Northwind Cloud pilot moves from identity setup and CRM sync in week one to live executive deal rooms by week four.',
      },
    ],
    ocr: [
      { atMs: 500, text: 'Rain Enterprise: Sovereign AI Architecture (Northwind Cloud)', confidence: 0.99 },
      { atMs: 3800, text: 'EU Data Residency & Zero-Retention Inference', confidence: 0.99 },
      { atMs: 7100, text: 'Hash-Chained Audit Ledger & 6-Week Pilot', confidence: 0.99 },
    ],
  },
  {
    key: SHOWCASE_VIDEO_KEYS.qontoPilot,
    title: 'Qonto Pan-European Revenue Governance: 6-Week Pilot Results',
    description:
      'Measured commercial outcomes from Qonto EMEA Revenue Operations across France, Germany, Spain, and Italy using governed proof reels and tracked executive screenings.',
    sourceName: 'qonto-emea-revenue-governance-pilot.mp4',
    serviceLineSlug: 'revenue-governance',
    offerSlug: 'commercial-proof-hub',
    useCaseSlugs: ['pilot-proof', 'multi-country-rollout'],
    customerKey: 'qonto',
    daysAgo: 2,
    summary:
      'Six-week pilot readout with Qonto EMEA Revenue Operations. Highlights a 38% reduction in security and architecture follow-up cycles, 4.2x multi-stakeholder reach via tracked screenings, and zero unapproved sends.',
    chapters: [
      { startMs: 0, title: 'Pilot Baseline Across Four European Markets' },
      { startMs: 2500, title: 'Governed Proof Reels & Tracked Screenings' },
      { startMs: 5500, title: 'Buying Committee Reach & Velocity Lift' },
      { startMs: 8000, title: 'Governance Controls & Phase Two Expansion' },
    ],
    transcript: [
      {
        startMs: 0,
        endMs: 2500,
        text: 'Over six weeks, Qonto pan-European revenue operations unified commercial proof across France, Germany, Spain, and Italy.',
      },
      {
        startMs: 2500,
        endMs: 5500,
        text: 'Account executives assembled rights-cleared video reels and executive briefs in under three minutes instead of rebuilding ad-hoc slide decks.',
      },
      {
        startMs: 5500,
        endMs: 8000,
        text: 'Buying committees engaged across four times as many stakeholders, reducing technical and procurement follow-up cycles by thirty-eight percent.',
      },
      {
        startMs: 8000,
        endMs: 10000,
        text: 'Every shared link remained governed by rights expiry, domain controls, and instant revocation ahead of Qonto phase two expansion.',
      },
    ],
    ocr: [
      { atMs: 500, text: 'Qonto Pan-European Revenue Governance Pilot', confidence: 0.99 },
      { atMs: 3800, text: '-38% Technical Follow-Up Cycle Time', confidence: 0.99 },
      { atMs: 7100, text: '4.2x Buying Committee Reach via Tracked Screenings', confidence: 0.99 },
    ],
  },
  {
    key: SHOWCASE_VIDEO_KEYS.alanProof,
    title: 'Alan Multi-Country Commercial Proof Hub Walkthrough',
    description:
      'How Alan commercial and enablement teams organize localized customer proof reels, controlled executive documents, and searchable institutional knowledge across Europe.',
    sourceName: 'alan-commercial-proof-hub-walkthrough.mp4',
    serviceLineSlug: 'revenue-governance',
    offerSlug: 'commercial-proof-hub',
    useCaseSlugs: ['multi-country-rollout', 'executive-briefing'],
    customerKey: 'alan',
    daysAgo: 4,
    summary:
      'Product walkthrough showing how Alan enterprise revenue teams centralize approved customer stories, localized buyer briefs, and searchable compliance answers across France, Belgium, and Spain.',
    chapters: [
      { startMs: 0, title: 'Multi-Country Commercial Enablement Challenge' },
      { startMs: 2500, title: 'Curated Video Vault & Rights Metadata' },
      { startMs: 5500, title: 'Controlled Buyer Rooms & Q&A Workflows' },
      { startMs: 8000, title: 'Weekly Watch-Time Analytics & Refresh Cadence' },
    ],
    transcript: [
      {
        startMs: 0,
        endMs: 2500,
        text: 'Alan needed a single commercial proof hub serving enterprise teams across France, Belgium, and Spain without exposing restricted customer caveats.',
      },
      {
        startMs: 2500,
        endMs: 5500,
        text: 'Inside Elephant, every customer film carries explicit rights status, audience clearance, and full-text transcript search.',
      },
      {
        startMs: 5500,
        endMs: 8000,
        text: 'Account leaders pair focused walkthrough clips with downloadable briefs and direct buyer Q&A inside tracked screening rooms.',
      },
      {
        startMs: 8000,
        endMs: 10000,
        text: 'Enablement teams review real completion rates weekly to retire stale content and expand the highest-converting proof stories.',
      },
    ],
    ocr: [
      { atMs: 500, text: 'Alan Multi-Country Commercial Proof Hub', confidence: 0.99 },
      { atMs: 3800, text: 'Rights-Cleared Customer Films & Transcript Search', confidence: 0.99 },
      { atMs: 7100, text: 'France, Belgium & Spain Revenue Enablement', confidence: 0.99 },
    ],
  },
  {
    key: SHOWCASE_VIDEO_KEYS.spendeskSecurity,
    title: 'Spendesk Security, GDPR & Approval Controls Deep Dive',
    description:
      'Security, privacy, and compliance walkthrough for CISO, DPO, and procurement teams covering RBAC sections, versioned GDPR consent receipts, sealed links, and erasure automation.',
    sourceName: 'spendesk-security-gdpr-controls-deep-dive.mp4',
    serviceLineSlug: 'enterprise-ai',
    offerSlug: 'sovereign-infrastructure',
    useCaseSlugs: ['security-gdpr', 'pilot-proof'],
    customerKey: 'spendesk',
    daysAgo: 6,
    summary:
      'Security and GDPR deep dive built for Spendesk InfoSec and procurement review. Details section-scoped RBAC, versioned viewer consent receipts, AES-GCM sealed share tokens, dynamic watermarking, and automated right-to-erasure jobs.',
    chapters: [
      { startMs: 0, title: 'Least-Privilege RBAC & Tenant Boundaries' },
      { startMs: 2500, title: 'Versioned GDPR Consent Receipts' },
      { startMs: 5500, title: 'Sealed Tokens, Watermarks & Revocation' },
      { startMs: 8000, title: 'Automated Right-to-Erasure & Audit Evidence' },
    ],
    transcript: [
      {
        startMs: 0,
        endMs: 2500,
        text: 'This security deep dive addresses the core InfoSec, DPO, and procurement checks raised during Spendesk enterprise review.',
      },
      {
        startMs: 2500,
        endMs: 5500,
        text: 'Viewer analytics rely on explicit versioned consent receipts, and any viewer can withdraw analytics tracking with a single click.',
      },
      {
        startMs: 5500,
        endMs: 8000,
        text: 'All screening and document links store only SHA-256 token hashes alongside AES-GCM sealed references, enabling instant revocation and watermarking.',
      },
      {
        startMs: 8000,
        endMs: 10000,
        text: 'Automated GDPR erasure redacts personal viewer records across SQLite and object storage while leaving a verifiable completion audit entry.',
      },
    ],
    ocr: [
      { atMs: 500, text: 'Spendesk Security, GDPR & Approval Controls', confidence: 0.99 },
      { atMs: 3800, text: 'AES-GCM Sealed Links & Dynamic Watermarking', confidence: 0.99 },
      { atMs: 7100, text: 'Automated GDPR Right-to-Erasure Verification', confidence: 0.99 },
    ],
  },
];

interface ScreeningViewerSeed {
  email: string;
  origin: 'invited' | 'forward';
  hoursAgoFirst: number;
  hoursAgoLast: number;
  stats: readonly {
    videoKey: VideoKey;
    opens: number;
    plays: number;
    watchedMs: number;
    maxPositionMs: number;
    completed: boolean;
  }[];
  question?: {
    key: string;
    videoKey: VideoKey;
    body: string;
    status: 'open' | 'answered';
    answer?: string;
  };
}

interface ScreeningSeedSpec {
  key: string;
  title: string;
  message: string;
  videoKeys: readonly VideoKey[];
  recipients: readonly string[];
  daysAgo: number;
  expiryDays: number;
  viewers: readonly ScreeningViewerSeed[];
}

const SCREENING_SEEDS: readonly ScreeningSeedSpec[] = [
  {
    key: 'share_rain_northwind_arch',
    title: 'Northwind Cloud: Executive Architecture Reel',
    message:
      'Prepared for the Northwind Cloud architecture and security committee. Includes our sovereign EU deployment walkthrough and GDPR approval controls deep dive.',
    videoKeys: [SHOWCASE_VIDEO_KEYS.northwindArch, SHOWCASE_VIDEO_KEYS.spendeskSecurity],
    recipients: ['clara.lindqvist@northwind.cloud', 'henrik.solberg@northwind.cloud'],
    daysAgo: 2,
    expiryDays: 90,
    viewers: [
      {
        email: 'clara.lindqvist@northwind.cloud',
        origin: 'invited',
        hoursAgoFirst: 30,
        hoursAgoLast: 4,
        stats: [
          {
            videoKey: SHOWCASE_VIDEO_KEYS.northwindArch,
            opens: 3,
            plays: 2,
            watchedMs: 10_000,
            maxPositionMs: 10_000,
            completed: true,
          },
          {
            videoKey: SHOWCASE_VIDEO_KEYS.spendeskSecurity,
            opens: 2,
            plays: 1,
            watchedMs: 8_500,
            maxPositionMs: 8_500,
            completed: false,
          },
        ],
        question: {
          key: 'nw_residency',
          videoKey: SHOWCASE_VIDEO_KEYS.northwindArch,
          body: 'Can we enforce EU-only storage residency and a 12-month viewer retention window for our Stockholm and Frankfurt entities?',
          status: 'answered',
          answer:
            'Yes. EU-only Durable Object jurisdiction and configurable retention windows (3 to 24 months) are enabled at workspace provisioning with automated purge audits.',
        },
      },
      {
        email: 'henrik.solberg@northwind.cloud',
        origin: 'invited',
        hoursAgoFirst: 18,
        hoursAgoLast: 6,
        stats: [
          {
            videoKey: SHOWCASE_VIDEO_KEYS.northwindArch,
            opens: 2,
            plays: 1,
            watchedMs: 7_500,
            maxPositionMs: 7_500,
            completed: false,
          },
        ],
        question: {
          key: 'nw_siem',
          videoKey: SHOWCASE_VIDEO_KEYS.spendeskSecurity,
          body: 'Does the SHA-256 audit chain support scheduled JSON export into our SIEM during the 6-week pilot?',
          status: 'open',
        },
      },
      {
        email: 'marta.berg@northwind.cloud',
        origin: 'forward',
        hoursAgoFirst: 10,
        hoursAgoLast: 3,
        stats: [
          {
            videoKey: SHOWCASE_VIDEO_KEYS.spendeskSecurity,
            opens: 1,
            plays: 1,
            watchedMs: 9_000,
            maxPositionMs: 9_000,
            completed: false,
          },
        ],
      },
    ],
  },
  {
    key: 'share_rain_qonto_revops',
    title: 'Qonto EMEA RevOps Proof Pack',
    message:
      'Six-week pilot results and multi-country commercial proof hub walkthrough prepared for Qonto EMEA Revenue Operations leadership.',
    videoKeys: [SHOWCASE_VIDEO_KEYS.qontoPilot, SHOWCASE_VIDEO_KEYS.alanProof],
    recipients: ['claire.moreau@qonto.com', 'julien.delacroix@qonto.com'],
    daysAgo: 3,
    expiryDays: 60,
    viewers: [
      {
        email: 'claire.moreau@qonto.com',
        origin: 'invited',
        hoursAgoFirst: 42,
        hoursAgoLast: 8,
        stats: [
          {
            videoKey: SHOWCASE_VIDEO_KEYS.qontoPilot,
            opens: 2,
            plays: 2,
            watchedMs: 10_000,
            maxPositionMs: 10_000,
            completed: true,
          },
          {
            videoKey: SHOWCASE_VIDEO_KEYS.alanProof,
            opens: 1,
            plays: 1,
            watchedMs: 10_000,
            maxPositionMs: 10_000,
            completed: true,
          },
        ],
        question: {
          key: 'qonto_rights',
          videoKey: SHOWCASE_VIDEO_KEYS.alanProof,
          body: 'When legal updates a customer story to internal-only, how fast do active screening links stop playing that clip?',
          status: 'answered',
          answer:
            'Immediately on the next manifest or segment fetch. Rights enforcement is checked live on every playback request without caching revoked rights.',
        },
      },
      {
        email: 'julien.delacroix@qonto.com',
        origin: 'invited',
        hoursAgoFirst: 22,
        hoursAgoLast: 12,
        stats: [
          {
            videoKey: SHOWCASE_VIDEO_KEYS.qontoPilot,
            opens: 1,
            plays: 1,
            watchedMs: 6_200,
            maxPositionMs: 6_200,
            completed: false,
          },
        ],
      },
    ],
  },
  {
    key: 'share_rain_spendesk_security',
    title: 'Spendesk Security & Procurement Screening',
    message:
      'Dedicated InfoSec, GDPR, and approval controls walkthrough for Spendesk security and procurement reviewers.',
    videoKeys: [SHOWCASE_VIDEO_KEYS.spendeskSecurity],
    recipients: ['thomas.mercier@spendesk.com', 'sophie.durand@spendesk.com'],
    daysAgo: 5,
    expiryDays: 45,
    viewers: [
      {
        email: 'thomas.mercier@spendesk.com',
        origin: 'invited',
        hoursAgoFirst: 60,
        hoursAgoLast: 14,
        stats: [
          {
            videoKey: SHOWCASE_VIDEO_KEYS.spendeskSecurity,
            opens: 2,
            plays: 2,
            watchedMs: 10_000,
            maxPositionMs: 10_000,
            completed: true,
          },
        ],
        question: {
          key: 'spendesk_erasure',
          videoKey: SHOWCASE_VIDEO_KEYS.spendeskSecurity,
          body: 'Can our DPO download a signed right-to-erasure completion receipt for annual ISO 27001 evidence?',
          status: 'open',
        },
      },
    ],
  },
];

interface DocumentSeedSpec {
  key: string;
  title: string;
  filename: string;
  message: string;
  daysAgo: number;
  viewerEmails: readonly string[];
  content: string;
}

const DOCUMENT_SEEDS: readonly DocumentSeedSpec[] = [
  {
    key: 'doc_rain_security_gdpr_pack_2026',
    title: 'Rain Enterprise Security & GDPR Architecture Pack (2026)',
    filename: 'rain-security-gdpr-pack-2026.md',
    message:
      'Complete 2026 security posture, EU data residency guarantees, token sealing design, and GDPR compliance architecture prepared for enterprise InfoSec review.',
    daysAgo: 1,
    viewerEmails: ['clara.lindqvist@northwind.cloud', 'thomas.mercier@spendesk.com'],
    content: `# Rain Enterprise Security & GDPR Architecture Pack (2026)

## 1. Executive Summary
Rain operates Elephant as a sovereign commercial operating system engineered for European enterprise teams. Every tenant workspace runs with strict logical isolation, cryptographic link sealing, explicit human-in-the-loop approvals, and auditable GDPR controls.

## 2. EU Data Residency & Tenant Isolation
- **Single-Tenant Storage Boundary**: Relational records, audit ledgers, and binary media chunks are isolated per deployment inside a transactional SQLite-backed store with foreign keys enforced at the engine level.
- **Zero-Retention Inference**: AI synthesis requests never persist prompt data for third-party model training. Optional self-hosted model endpoints remain fully controllable by enterprise IT.
- **Strict Allowlist Authentication**: Private deployments support exact-email allowlists, short-lived signed sessions, and CSRF origin checks on all mutating endpoints.

## 3. Cryptographic Link & Token Security
- **Hash-Only Lookup**: Screening links (/s/:token) and document links (/files/:token) are indexed strictly by SHA-256 digests. Raw share tokens are never stored in plaintext.
- **AES-GCM Sealed Copy**: Creator copy-link functionality uses AES-256-GCM authenticated encryption under a dedicated server key, audited on every access.
- **Short-Lived HLS Playback Grants**: Video manifests and MPEG-TS segments require HMAC-signed grants re-checked against live video rights on every fetch.

## 4. GDPR Consent & Right-to-Erasure
- **Versioned Consent Receipts**: Viewer analytics require an explicit consent receipt linked to policy version \`viewer-analytics-v1\`. Declining or withdrawing analytics stops tracking immediately.
- **Automated Erasure Jobs**: Privacy admins can execute subject erasure by email address, redacting viewer records, sessions, consent logs, and derived artifacts with a verifiable audit trail.

## 5. Contact & Security Disclosures
- Security & Privacy Desk: privacy@rain.app
- Standard DPA & Subprocessor Annex: Available upon signature via Elephant Sign.
`,
  },
  {
    key: 'doc_rain_northwind_pilot_sow',
    title: 'Northwind Cloud 6-Week Pilot Statement of Work',
    filename: 'northwind-cloud-pilot-sow.md',
    message:
      'Draft Statement of Work for the Northwind Cloud 6-Week Sovereign AI & Commercial Proof Hub pilot (EUR 145,000 annual expansion track).',
    daysAgo: 2,
    viewerEmails: ['clara.lindqvist@northwind.cloud', 'henrik.solberg@northwind.cloud'],
    content: `# Northwind Cloud: 6-Week Pilot Statement of Work

**Prepared For**: Northwind Cloud (Stockholm & Frankfurt Commercial Engineering)
**Prepared By**: Rain Enterprise Delivery Team
**Pilot Duration**: 6 Weeks
**Expansion Track**: EUR 145,000 / year Enterprise Sovereign License

## 1. Scope & Pilot Objectives
Deploy a dedicated EU-resident Elephant workspace for Northwind Cloud's enterprise account executives, solutions architects, and security stakeholders to accelerate multi-stakeholder technical evaluations.

## 2. Six-Week Delivery Schedule
- **Week 1 (Provisioning & Security Sign-Off)**: Provision EU-isolated store, configure allowlisted SSO/passcode access, validate DPA clauses, and confirm retention policy (12 months).
- **Week 2 (Proof Library & Knowledge Ingestion)**: Upload 8 core architecture walkthrough films, configure rights clearance metadata, and ingest security questionnaire playbooks into full-text Knowledge search.
- **Week 3 (CRM & Warm Outreach Activation)**: Connect target enterprise accounts, calibrate voice profiles, and enable human-approved outbound drafting with zero-hallucination citation rules.
- **Week 4 (Live Executive Screenings & Deal Rooms)**: Launch tracked buyer screenings and controlled document packs across 10 active Northwind Cloud enterprise opportunities.
- **Week 5 (Telemetry Review & Buyer Q&A)**: Analyze multi-stakeholder completion rates, forwarded committee views, and buyer Q&A resolution times.
- **Week 6 (Executive Readout & Annual Rollout Plan)**: Deliver ROI readout to Northwind Cloud CRO and CISO with phase-two seat rollout milestones.

## 3. Measurable Success Criteria
1. Cut security and architecture follow-up cycles by at least 30% across pilot opportunities.
2. Achieve 3x or higher verified stakeholder engagement per shared executive reel.
3. Maintain 100% approval-gate compliance and zero unreviewed customer disclosures.

## 4. Commercial Terms
Pilot fees credit 100% toward the Year 1 Enterprise Sovereign subscription upon conversion within 30 days of Week 6 readout.
`,
  },
  {
    key: 'doc_rainmakers_cohort_01_guide',
    title: 'Rainmakers Cohort 01 Creator & Attribution Guide',
    filename: 'rainmakers-cohort-01-guide.md',
    message:
      'Official contributor handbook for Rainmakers Cohort 01 covering skill co-creation, peer review rubrics, and transparent real-send royalty attribution.',
    daysAgo: 4,
    viewerEmails: ['claire.moreau@qonto.com'],
    content: `# Rainmakers Cohort 01: Creator & Attribution Guide

## 1. Program Mission
Rainmakers brings together experienced European revenue leaders, solutions architects, and outbound operators to co-create verifiable commercial skills inside Elephant. Every published skill is peer-reviewed, benchmarked on real outcomes, and compensated transparently.

## 2. Co-Creation Standards
- **Evidence-Grounded Templates**: Every skill must anchor messaging claims to verifiable customer observations, published proof reels, or approved knowledge items.
- **Zero-Hype Tone**: Avoid fabricated urgency, synthetic placeholders, or generic spam patterns. Skills must pass deterministic tone and brand-hygiene checks.
- **Versioned Schemas**: Each skill iteration carries an explicit semantic version, structured input schema, and rollback path.

## 3. Two-Stage Peer Review Gate
1. **Practitioner Review**: Two Cohort 01 peers evaluate clarity, ICP precision, objection handling, and signal-grounding quality.
2. **Governance & Security Check**: Rain verifies zero PII leakage, compliance with GDPR outreach rules, and adherence to human-in-the-loop approval requirements.

## 4. Real-Send Fact Attribution & Royalties
- **Real Sends Only**: Royalties accrue exclusively on \`is_real_send_fact = true\` events logged in the tamper-evident telemetry ledger after a human approves and dispatches outreach.
- **No Synthetic Padding**: Draft previews, test runs, and sample workspace records never generate payouts.
- **Transparent Microcent Ledger**: Contributors can audit every attributed send, reply lift, and booked meeting directly inside the Rainmakers Skills Console.

## 5. Payout Cadence
Verified royalties settle monthly in EUR with downloadable statement breakdowns and full cryptographic audit references.
`,
  },
];

interface KnowledgeSeedSpec {
  key: string;
  title: string;
  filename: string;
  kind: KnowledgeKind;
  label: DataSource;
  confidentiality: Confidentiality;
  region: string;
  client: string | null;
  sector: string;
  year: number;
  author: string;
  daysAgo: number;
  content: string;
}

const KNOWLEDGE_SEEDS: readonly KnowledgeSeedSpec[] = [
  {
    key: 'kb_rain_enterprise_arch',
    title: 'Rain Enterprise Architecture & Sovereign Data Residency',
    filename: 'rain-enterprise-architecture-sovereign-residency.md',
    kind: 'company_fact',
    label: 'sales_knowledge',
    confidentiality: 'external',
    region: 'EU',
    client: null,
    sector: 'Enterprise AI',
    year: 2026,
    author: 'Tony Walteur',
    daysAgo: 1,
    content: `# Rain Enterprise Architecture & Sovereign Data Residency

## Core Deployment Topology
Rain runs Elephant as a unified edge application backed by a transactional SQLite Durable Object store with foreign keys enabled. Relational records, search indexes, and media storage stay co-located inside the customer's sovereign boundary with zero cross-tenant table sharing.

## Data Residency & Model Privacy
- Primary storage and execution are pin-able to EU jurisdiction to satisfy European enterprise sovereignty mandates.
- AI inference calls operate under zero-data-retention policies, and customers may optionally route synthesis to a self-hosted OpenAI-compatible inference gateway.
- Every sensitive mutation records an immutable audit event with actor ID, timestamp, target entity, and cryptographic hash chaining.

## High-Availability Media & Document Delivery
Video proof reels stream over adaptive HLS with short-lived HMAC-signed playback grants validated on every manifest and segment fetch. Controlled documents perform magic-byte inspection and strict nosniff enforcement before allowing inline previews.
`,
  },
  {
    key: 'kb_rainmakers_program',
    title: 'Rainmakers Program: Co-Creation, Peer Review & Royalties',
    filename: 'rainmakers-program-co-creation-royalties.md',
    kind: 'company_fact',
    label: 'internal_processes',
    confidentiality: 'external',
    region: 'EU',
    client: null,
    sector: 'Creator Ecosystem',
    year: 2026,
    author: 'Tony Walteur',
    daysAgo: 2,
    content: `# Rainmakers Program: Co-Creation, Peer Review & Royalties

## Overview
Rainmakers is Rain's practitioner guild for building and governing repeatable B2B GTM skills. Instead of opaque prompt libraries, every Rainmakers skill is authored with explicit evidence rules, peer-reviewed before promotion, and measured on live conversion telemetry.

## Lifecycle of a Rainmakers Skill
1. **Drafting & Calibration**: A contributor defines ICP triggers, signal grounding rules, and outreach templates tailored to a verified enterprise persona.
2. **Peer Review**: Two domain peers test the skill against historical account observations and verify zero hallucinated claims.
3. **Controlled Rollout**: Approved skills enter A/B evaluation alongside baseline templates with explicit human approval required before any external dispatch.

## Royalty Attribution Guardrails
Royalty credits are calculated in microcents strictly on verified real sends (\`is_real_send_fact = true\`) linked to an outbox dispatch ID. Sample data, dry runs, and unapproved drafts are permanently excluded from attribution.
`,
  },
  {
    key: 'kb_enterprise_procurement_gdpr',
    title: 'Enterprise Procurement & GDPR Security Review Playbook',
    filename: 'enterprise-procurement-gdpr-security-playbook.md',
    kind: 'proposal',
    label: 'sales_knowledge',
    confidentiality: 'external',
    region: 'EU',
    client: null,
    sector: 'Security & Compliance',
    year: 2026,
    author: 'Tony Walteur',
    daysAgo: 3,
    content: `# Enterprise Procurement & GDPR Security Review Playbook

## Frequent CISO & DPO Questions

### How are buyer screening and document links protected?
Raw share tokens are generated with 256 bits of Web Crypto entropy and hashed with SHA-256 before database lookup. Tokens used for staff copy-link flows are sealed with AES-256-GCM under a dedicated server key. Links support instant revocation, expiry dates, domain locks, and dynamic watermarking.

### How does Elephant enforce GDPR viewer consent?
Viewer analytics are gated behind versioned consent receipts (\`viewer-analytics-v1\`). When a viewer declines or later withdraws analytics consent, event ingestion stops immediately and personal viewer activity is excluded from reporting counts.

### How do we execute a GDPR Right-to-Erasure request?
Workspace privacy admins run a single erasure job keyed by normalized email address. The job atomically redacts viewer identities, invalidates active viewer sessions, purges derived artifacts, and logs a content-free completion audit entry for ISO 27001 and SOC 2 evidence.

### What approvals prevent accidental customer disclosure?
Every video carries an explicit \`video_rights\` clearance record (cleared, illustrative, unreviewed, or revoked) plus audience scope (external, named_client, or internal). Changing a film to internal or revoked blocks playback immediately on existing links.
`,
  },
  {
    key: 'kb_elephant_linkedin_outreach',
    title: 'Elephant LinkedIn Sync & Warm Outreach Best Practices',
    filename: 'elephant-linkedin-sync-warm-outreach-playbook.md',
    kind: 'other',
    label: 'sales_knowledge',
    confidentiality: 'external',
    region: 'EMEA',
    client: null,
    sector: 'Revenue Operations',
    year: 2026,
    author: 'Tony Walteur',
    daysAgo: 5,
    content: `# Elephant LinkedIn Sync & Warm Outreach Best Practices

## Signal-First Warm Outreach
High-converting enterprise outreach starts from verifiable buyer signals rather than cold volume blasts. In Elephant, every LinkedIn conversation sync and CRM observation grounds the next draft in real account context.

## Recommended Operating Cadence
1. **Sync Active Threads**: Use the Elephant LinkedIn Bridge extension to sync recent prospect messages and replies directly into the unified inbox with full thread history.
2. **Pair With Personalized Proof**: Attach a relevant published video screening or tailored Rain landing page instead of a generic PDF brochure.
3. **Human Approval Before Dispatch**: Review every generated note in the Approval Queue, checking persona fit, tone calibration, and exact factual citations.
4. **Respect Daily Pace & Suppression Lists**: Keep outreach volume disciplined, honor instant opt-outs via global suppression rules, and pause sequences automatically the moment a prospect replies or books a meeting.

## Executive Reply Etiquette
Keep first touches under 75 words, anchor to one concrete operational outcome, and offer a single friction-free next step such as a 2-minute walkthrough reel or a direct 15-minute booking slot.
`,
  },
];

async function resolveOwnerUserId(
  deps: AppDeps,
  requestingUserId?: string | null,
): Promise<string | null> {
  const [founder, requester] = await Promise.all([
    users.findByEmail(deps.db, FOUNDER_EMAIL),
    requestingUserId ? users.findById(deps.db, requestingUserId) : Promise.resolve(null),
  ]);
  if (requester && requester.email.toLowerCase() === FOUNDER_EMAIL) return requester.id;
  if (founder) return founder.id;
  if (requester) return requester.id;

  const d1 = extractD1Client(deps.db);
  const fallback = await d1
    .prepare(
      "SELECT id FROM users WHERE disabled_at IS NULL ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, created_at ASC LIMIT 1",
    )
    .first<{ id: string }>();
  return fallback?.id ?? null;
}

async function waitForMediaShowcaseCompletion(d1: D1Database, tenantId: string): Promise<void> {
  // Poll strictly within the current request context so no Promise ever crosses requests.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const rows = await d1
      .prepare('SELECT key, value FROM _gtm_edge_meta WHERE tenant_id = ? AND key IN (?, ?)')
      .bind(tenantId, MEDIA_SHOWCASE_META_KEY, MEDIA_SHOWCASE_LOCK_KEY)
      .all<{ key: string; value: string }>()
      .then((res) => res.results)
      .catch(() => null);
    if (!rows) continue;
    const done = rows.find((r) => r.key === MEDIA_SHOWCASE_META_KEY)?.value;
    if (done === MEDIA_SHOWCASE_DONE) return;
    const lock = rows.find((r) => r.key === MEDIA_SHOWCASE_LOCK_KEY)?.value;
    if (lock === undefined) return;
  }
}

type BatchStmt = Parameters<AppDeps['db']['batch']>[0][number];

async function runBatch(db: AppDeps['db'], stmts: BatchStmt[]): Promise<void> {
  const [first, ...rest] = stmts;
  if (!first) return;
  await db.batch([first, ...rest]);
}

async function ensureTaxonomyTerms(deps: AppDeps, now: number): Promise<Map<string, string>> {
  const stmts: BatchStmt[] = [];
  for (const term of TAXONOMY_SEEDS) {
    const id = await stableId(`rain:taxonomy:${term.kind}:${term.slug}`);
    stmts.push(
      deps.db
        .insert(schema.taxonomyTerms)
        .values({
          id,
          kind: term.kind,
          name: term.name,
          slug: term.slug,
          position: term.position,
          active: true,
          createdAt: now - 14 * DAY_MS,
        })
        .onConflictDoNothing(),
    );
  }
  await runBatch(deps.db, stmts);

  const stored = await deps.db
    .select({
      id: schema.taxonomyTerms.id,
      kind: schema.taxonomyTerms.kind,
      slug: schema.taxonomyTerms.slug,
    })
    .from(schema.taxonomyTerms)
    .where(inArray(schema.taxonomyTerms.slug, TAXONOMY_SEEDS.map((t) => t.slug)));

  const map = new Map<string, string>();
  for (const row of stored) {
    map.set(`${row.kind}:${row.slug}`, row.id);
  }
  return map;
}

async function ensureCustomers(
  deps: AppDeps,
  ownerUserId: string,
  now: number,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const stmts: BatchStmt[] = [];
  for (const customer of CUSTOMER_SEEDS) {
    const id = await stableId(`rain:customer:${customer.key}`);
    map.set(customer.key, id);
    stmts.push(
      deps.db
        .insert(schema.customers)
        .values({
          id,
          name: customer.name,
          aliases: customer.aliases,
          createdAt: now - 14 * DAY_MS,
          createdBy: ownerUserId,
        })
        .onConflictDoNothing(),
    );
  }
  await runBatch(deps.db, stmts);
  return map;
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function seedShowcaseVideos(
  deps: AppDeps,
  ownerUserId: string,
  taxonomyMap: ReadonlyMap<string, string>,
  customerMap: ReadonlyMap<string, string>,
  now: number,
): Promise<Map<VideoKey, { videoId: string; versionId: string }>> {
  const videoMap = new Map<VideoKey, { videoId: string; versionId: string }>();

  const prepared = await Promise.all(
    VIDEO_SEEDS.map(async (spec) => {
      const videoId = await stableId(spec.key);
      const versionId = await stableId(`ver:${spec.key}:v1`);
      const outputPrefix = `videos/${videoId}/versions/${versionId}/`;
      const hlsPrefix = `${outputPrefix}hls/`;
      const posterKey = `${outputPrefix}poster.jpg`;
      const sourceKey = `${outputPrefix}source.mp4`;
      const createdAt = now - spec.daysAgo * DAY_MS;

      // Always write bespoke Rain Enterprise poster + Rain HLS segments on v2 seed/upgrade
      // so legacy ACME Logistics fixture media is cleanly replaced.
      const posterBase64 = RAIN_SHOWCASE_POSTERS_BASE64[spec.key];
      const writes: Promise<void>[] = [];
      if (posterBase64) {
        writes.push(
          deps.storage.put(posterKey, decodeBase64Bytes(posterBase64), {
            contentType: 'image/jpeg',
          }),
        );
      }
      for (const file of RAIN_SHOWCASE_HLS_FILES) {
        writes.push(
          deps.storage.put(outputPrefix + file.path, decodeBase64Bytes(file.base64), {
            contentType: file.contentType,
          }),
        );
      }
      await Promise.all(writes);

      const summaryChunkId = await stableId(`chunk:${spec.key}:summary`);
      const transcriptChunkIds = await Promise.all(
        spec.transcript.map((_, idx) => stableId(`chunk:${spec.key}:t${idx}`)),
      );

      return {
        spec,
        videoId,
        versionId,
        hlsPrefix,
        posterKey,
        sourceKey,
        createdAt,
        summaryChunkId,
        transcriptChunkIds,
      };
    }),
  );

  // Respect circular FK between videos and video_versions with PRAGMA foreign_keys = ON:
  // 1) insert videos with null version refs, 2) insert video_versions, 3) update videos + children.
  const videoInserts: BatchStmt[] = [];
  const versionInserts: BatchStmt[] = [];
  const childStmts: BatchStmt[] = [];

  for (const item of prepared) {
    const { spec, videoId, versionId, hlsPrefix, posterKey, sourceKey, createdAt } = item;
    videoMap.set(spec.key, { videoId, versionId });

    const serviceLineId = taxonomyMap.get(`service_line:${spec.serviceLineSlug}`) ?? null;
    const offerId = taxonomyMap.get(`offer:${spec.offerSlug}`) ?? null;

    videoInserts.push(
      deps.db
        .insert(schema.videos)
        .values({
          id: videoId,
          title: spec.title,
          description: spec.description,
          status: 'published',
          section: 'customers',
          serviceLineId,
          offerId,
          language: 'en',
          ownerUserId,
          currentVersionId: null,
          publishedVersionId: null,
          createdAt,
          updatedAt: createdAt,
          publishedAt: createdAt,
          archivedAt: null,
          createdBy: ownerUserId,
          synthetic: false,
        })
        .onConflictDoNothing(),
    );

    versionInserts.push(
      deps.db
        .insert(schema.videoVersions)
        .values({
          id: versionId,
          videoId,
          number: 1,
          status: 'ready',
          sourceKey,
          sourceSize: 1_843_200,
          sourceName: spec.sourceName,
          durationMs: FIXTURE_DURATION_MS,
          width: FIXTURE_WIDTH,
          height: FIXTURE_HEIGHT,
          hlsPrefix,
          posterKey,
          workflowId: null,
          error: null,
          createdAt,
          createdBy: ownerUserId,
        })
        .onConflictDoNothing(),
    );

    childStmts.push(
      deps.db
        .update(schema.videos)
        .set({
          currentVersionId: versionId,
          publishedVersionId: versionId,
        })
        .where(and(eq(schema.videos.id, videoId), isNull(schema.videos.publishedVersionId))),
      deps.db
        .insert(schema.videoAnalysis)
        .values({
          versionId,
          transcript: [...spec.transcript],
          ocr: [...spec.ocr],
          summary: spec.summary,
          chapters: [...spec.chapters],
          suggestions: {
            title: spec.title,
            description: spec.description,
            language: 'en',
          },
          languageDetected: 'en',
          models: { transcription: 'rain-showcase', summary: 'rain-showcase' },
          createdAt,
        })
        .onConflictDoNothing(),
      deps.db
        .insert(schema.videoRights)
        .values({
          videoId,
          status: 'cleared',
          audience: 'external',
          channels: ['link', 'email', 'meeting'],
          evidenceSource: 'Rain Customer Reference Clearance 2026',
          evidenceDate: createdAt,
          caveats: null,
          approvedVersionId: versionId,
          reviewDueAt: null,
          expiresAt: null,
          ownerRole: 'Founder',
          updatedAt: createdAt,
          updatedBy: ownerUserId,
        })
        .onConflictDoNothing(),
      deps.db
        .insert(schema.searchChunks)
        .values({
          id: item.summaryChunkId,
          videoId,
          versionId,
          kind: 'summary',
          startMs: 0,
          endMs: FIXTURE_DURATION_MS,
          text: `${spec.title}. ${spec.summary}`,
        })
        .onConflictDoNothing(),
    );

    const customerId = customerMap.get(spec.customerKey);
    if (customerId) {
      childStmts.push(
        deps.db
          .insert(schema.videoCustomers)
          .values({ videoId, customerId })
          .onConflictDoNothing(),
      );
    }

    for (const useCaseSlug of spec.useCaseSlugs) {
      const termId = taxonomyMap.get(`use_case:${useCaseSlug}`);
      if (termId) {
        childStmts.push(
          deps.db
            .insert(schema.videoUseCases)
            .values({ videoId, termId })
            .onConflictDoNothing(),
        );
      }
    }

    for (let idx = 0; idx < spec.transcript.length; idx += 1) {
      const seg = spec.transcript[idx]!;
      childStmts.push(
        deps.db
          .insert(schema.searchChunks)
          .values({
            id: item.transcriptChunkIds[idx]!,
            videoId,
            versionId,
            kind: 'transcript',
            startMs: seg.startMs,
            endMs: seg.endMs,
            text: seg.text,
          })
          .onConflictDoNothing(),
      );
    }
  }

  await runBatch(deps.db, videoInserts);
  await runBatch(deps.db, versionInserts);
  await runBatch(deps.db, childStmts);

  return videoMap;
}

async function seedShowcaseScreenings(
  deps: AppDeps,
  ownerUserId: string,
  videoMap: ReadonlyMap<VideoKey, { videoId: string; versionId: string }>,
  now: number,
): Promise<void> {
  const shareIds = await Promise.all(SCREENING_SEEDS.map((s) => stableId(s.key)));
  const existingRows = await deps.db
    .select({ id: schema.shares.id })
    .from(schema.shares)
    .where(inArray(schema.shares.id, shareIds));
  const existingSet = new Set(existingRows.map((r) => r.id));

  const shareStmts: BatchStmt[] = [];
  const level1Stmts: BatchStmt[] = [];
  const level2Stmts: BatchStmt[] = [];

  for (let i = 0; i < SCREENING_SEEDS.length; i += 1) {
    const spec = SCREENING_SEEDS[i]!;
    const shareId = shareIds[i]!;
    const createdAt = now - spec.daysAgo * DAY_MS;
    const expiresAt = now + spec.expiryDays * DAY_MS;

    if (!existingSet.has(shareId)) {
      const { token, tokenHash } = await newShareToken();
      const tokenEnc = await encryptShareToken(deps.config.secrets.shareLinkKey, token);
      shareStmts.push(
        deps.db
          .insert(schema.shares)
          .values({
            id: shareId,
            tokenHash,
            tokenEnc,
            createdBy: ownerUserId,
            title: spec.title,
            message: spec.message,
            expiresAt,
            revokedAt: null,
            watermark: true,
            namedAckAt: createdAt,
            flaggedAt: null,
            domainLock: null,
            accessMode: 'public',
            createdAt,
          })
          .onConflictDoNothing(),
      );
    }

    for (let pos = 0; pos < spec.videoKeys.length; pos += 1) {
      const videoEntry = videoMap.get(spec.videoKeys[pos]!);
      if (!videoEntry) continue;
      level1Stmts.push(
        deps.db
          .insert(schema.shareItems)
          .values({
            shareId,
            videoId: videoEntry.videoId,
            position: pos,
          })
          .onConflictDoNothing(),
      );
    }

    for (const email of spec.recipients) {
      level1Stmts.push(
        deps.db
          .insert(schema.shareRecipients)
          .values({
            shareId,
            email,
            invitedAt: createdAt,
          })
          .onConflictDoNothing(),
      );
    }

    for (const viewerSpec of spec.viewers) {
      const viewerId = await stableId(`viewer:${spec.key}:${viewerSpec.email}`);
      const consentId = await stableId(`consent:${spec.key}:${viewerSpec.email}`);
      const firstAt = now - viewerSpec.hoursAgoFirst * HOUR_MS;
      const lastAt = now - viewerSpec.hoursAgoLast * HOUR_MS;

      level1Stmts.push(
        deps.db
          .insert(schema.viewers)
          .values({
            id: viewerId,
            shareId,
            email: viewerSpec.email,
            domain: emailDomain(viewerSpec.email),
            origin: viewerSpec.origin,
            firstVerifiedAt: firstAt,
            lastSeenAt: lastAt,
          })
          .onConflictDoNothing(),
      );

      level2Stmts.push(
        deps.db
          .insert(schema.viewerConsents)
          .values({
            id: consentId,
            viewerId,
            analytics: true,
            policyVersion: CONSENT_POLICY_VERSION,
            decidedAt: firstAt,
          })
          .onConflictDoNothing(),
      );

      for (const stat of viewerSpec.stats) {
        const videoEntry = videoMap.get(stat.videoKey);
        if (!videoEntry) continue;
        const [openEventId, playEventId] = await Promise.all([
          stableId(`vevt:${spec.key}:${viewerSpec.email}:${stat.videoKey}:open`),
          stableId(`vevt:${spec.key}:${viewerSpec.email}:${stat.videoKey}:play`),
        ]);

        level2Stmts.push(
          deps.db
            .insert(schema.viewStats)
            .values({
              shareId,
              viewerId,
              videoId: videoEntry.videoId,
              opens: stat.opens,
              plays: stat.plays,
              watchedMs: stat.watchedMs,
              maxPositionMs: stat.maxPositionMs,
              completed: stat.completed,
              lastAt,
            })
            .onConflictDoNothing(),
          deps.db
            .insert(schema.viewEvents)
            .values({
              id: openEventId,
              shareId,
              viewerId,
              videoId: videoEntry.videoId,
              type: 'open',
              positionMs: 0,
              watchedMs: 0,
              createdAt: firstAt,
            })
            .onConflictDoNothing(),
          deps.db
            .insert(schema.viewEvents)
            .values({
              id: playEventId,
              shareId,
              viewerId,
              videoId: videoEntry.videoId,
              type: stat.completed ? 'complete' : 'progress',
              positionMs: stat.maxPositionMs,
              watchedMs: stat.watchedMs,
              createdAt: lastAt,
            })
            .onConflictDoNothing(),
        );
      }

      if (viewerSpec.question) {
        const q = viewerSpec.question;
        const qVideo = videoMap.get(q.videoKey);
        const questionId = await stableId(`squest:${spec.key}:${q.key}`);
        const askedAt = Math.min(lastAt, now - 2 * HOUR_MS);
        const answeredAt = q.status === 'answered' ? askedAt + 30 * 60_000 : null;
        level2Stmts.push(
          deps.db
            .insert(schema.shareQuestions)
            .values({
              id: questionId,
              shareId,
              viewerId,
              videoId: qVideo?.videoId ?? null,
              body: q.body,
              status: q.status,
              answer: q.answer ?? null,
              answeredBy: q.status === 'answered' ? ownerUserId : null,
              answeredAt,
              resolvedAt: null,
              createdAt: askedAt,
            })
            .onConflictDoNothing(),
        );
      }
    }
  }

  await runBatch(deps.db, shareStmts);
  await runBatch(deps.db, level1Stmts);
  await runBatch(deps.db, level2Stmts);
}

async function seedShowcaseDocuments(
  deps: AppDeps,
  ownerUserId: string,
  now: number,
): Promise<void> {
  const prepared = await Promise.all(
    DOCUMENT_SEEDS.map(async (spec) => {
      const [docId, shareId] = await Promise.all([
        stableId(spec.key),
        stableId(`docshare:${spec.key}`),
      ]);
      const r2Key = documentObjectKey(docId, spec.filename);
      const bytes = enc.encode(spec.content);
      const existingObj = await deps.storage.head(r2Key);
      if (!existingObj) {
        await deps.storage.put(r2Key, bytes, { contentType: 'text/markdown' });
      }
      return { spec, docId, shareId, r2Key, bytes };
    }),
  );

  const existingShares = await deps.db
    .select({ id: schema.documentShares.id, documentId: schema.documentShares.documentId })
    .from(schema.documentShares)
    .where(inArray(schema.documentShares.documentId, prepared.map((p) => p.docId)));
  const existingShareByDoc = new Map(existingShares.map((s) => [s.documentId, s.id]));

  const docStmts: BatchStmt[] = [];
  const shareStmts: BatchStmt[] = [];
  const childStmts: BatchStmt[] = [];

  for (const item of prepared) {
    const { spec, docId, shareId, r2Key, bytes } = item;
    const createdAt = now - spec.daysAgo * DAY_MS;
    const expiresAt = now + 90 * DAY_MS;

    docStmts.push(
      deps.db
        .insert(schema.documents)
        .values({
          id: docId,
          createdBy: ownerUserId,
          title: spec.title,
          filename: spec.filename,
          contentType: 'text/markdown',
          sizeBytes: bytes.byteLength,
          r2Key,
          r2UploadId: null,
          partSize: UPLOAD_PART_SIZE,
          parts: [],
          status: 'ready',
          accessMode: 'public',
          expiresAt,
          message: spec.message,
          claimedAt: null,
          createdAt,
          completedAt: createdAt,
          deletedAt: null,
        })
        .onConflictDoNothing(),
    );

    const existingShareId = existingShareByDoc.get(docId);
    const effectiveShareId = existingShareId ?? shareId;
    if (!existingShareId) {
      const { token, tokenHash } = await newShareToken();
      const tokenEnc = await encryptShareToken(deps.config.secrets.shareLinkKey, token);
      shareStmts.push(
        deps.db
          .insert(schema.documentShares)
          .values({
            id: shareId,
            documentId: docId,
            createdBy: ownerUserId,
            tokenHash,
            tokenEnc,
            accessMode: 'public',
            title: spec.title,
            expiresAt,
            revokedAt: null,
            message: spec.message,
            createdAt,
          })
          .onConflictDoNothing(),
      );
    }

    childStmts.push(
      deps.db
        .insert(schema.documentShareItems)
        .values({
          shareId: effectiveShareId,
          documentId: docId,
          position: 0,
        })
        .onConflictDoNothing(),
    );

    for (let i = 0; i < spec.viewerEmails.length; i += 1) {
      const email = spec.viewerEmails[i]!;
      const docViewerId = await stableId(`docviewer:${spec.key}:${email}`);
      const seenAt = now - (i + 1) * 5 * HOUR_MS;
      childStmts.push(
        deps.db
          .insert(schema.documentViewers)
          .values({
            id: docViewerId,
            shareId: effectiveShareId,
            email,
            domain: emailDomain(email),
            firstVerifiedAt: seenAt - HOUR_MS,
            lastSeenAt: seenAt,
          })
          .onConflictDoNothing(),
      );
    }
  }

  await runBatch(deps.db, docStmts);
  await runBatch(deps.db, shareStmts);
  await runBatch(deps.db, childStmts);
}

async function seedShowcaseKnowledge(
  deps: AppDeps,
  ownerUserId: string,
  now: number,
): Promise<void> {
  const prepared = await Promise.all(
    KNOWLEDGE_SEEDS.map(async (spec) => {
      const [itemId, versionId] = await Promise.all([
        stableId(spec.key),
        stableId(`kbver:${spec.key}:v1`),
      ]);
      const bytes = enc.encode(spec.content);
      const contentSha256 = await sha256HexBytes(bytes);

      const origKey = knowledgeOriginalKey(itemId);
      const txtKey = knowledgeTextKey(itemId);
      const [hasOrig, hasTxt] = await Promise.all([
        deps.storage.head(origKey),
        deps.storage.head(txtKey),
      ]);
      if (!hasOrig) {
        await deps.storage.put(origKey, bytes, { contentType: 'text/markdown' });
      }
      if (!hasTxt) {
        await deps.storage.put(txtKey, spec.content, {
          contentType: 'text/plain; charset=utf-8',
        });
      }
      return { spec, itemId, versionId, bytes, contentSha256 };
    }),
  );

  const existingMap = await knowledge.findKnowledgeByIds(
    deps.db,
    UPLOAD_TENANT_ID,
    prepared.map((p) => p.itemId),
    null,
  );

  for (const entry of prepared) {
    if (existingMap.has(entry.itemId)) continue;
    const { spec, itemId, versionId, bytes, contentSha256 } = entry;
    const createdAt = now - spec.daysAgo * DAY_MS;

    const item: KnowledgeItem = {
      provenance: {
        adapter: 'upload',
        tenantId: UPLOAD_TENANT_ID,
        sourceId: UPLOAD_SOURCE_ID,
        locator: {
          adapter: 'upload',
          filename: spec.filename,
          mediaType: 'text/markdown',
          byteSize: bytes.byteLength,
        },
        title: spec.title,
        webUrl: null,
        author: spec.author,
        sourceModifiedAt: createdAt,
        retrievedAt: createdAt,
        retrievedBy: ownerUserId,
        contentSha256,
        rights: {
          status: 'cleared',
          audience: 'external',
          channels: ['link', 'email', 'meeting'],
          expiresAt: null,
          reviewDueAt: null,
        },
        confidentiality: spec.confidentiality,
        region: spec.region,
      },
      text: spec.content,
      kind: spec.kind,
      label: spec.label,
      client: spec.client,
      sector: spec.sector,
      year: spec.year,
    };

    await knowledge.insertKnowledgeItem(
      deps.db,
      {
        id: itemId,
        versionId,
        item,
        byteSize: bytes.byteLength,
        mediaType: 'text/markdown',
        actorId: ownerUserId,
        at: createdAt,
      },
      {
        actorType: 'system',
        actorId: null,
        action: 'knowledge.showcase_seed',
        targetType: 'knowledge_item',
        targetId: itemId,
        metadata: { kind: spec.kind, label: spec.label, bytes: bytes.byteLength },
        at: createdAt,
      },
    );
  }
}

async function runMediaShowcaseSeed(deps: AppDeps, ownerUserId: string): Promise<void> {
  const now = deps.clock.now();
  const taxonomyMap = await ensureTaxonomyTerms(deps, now);
  const customerMap = await ensureCustomers(deps, ownerUserId, now);
  const videoMap = await seedShowcaseVideos(deps, ownerUserId, taxonomyMap, customerMap, now);
  await seedShowcaseScreenings(deps, ownerUserId, videoMap, now);
  await seedShowcaseDocuments(deps, ownerUserId, now);
  await seedShowcaseKnowledge(deps, ownerUserId, now);
}

/**
 * Idempotently seeds playable showcase Videos, active Tracked Screenings, downloadable Documents,
 * and searchable Knowledge Base articles when the embedded GTM edge runtime is active.
 *
 * Uses SQLite `_gtm_edge_meta` marker (`_media_showcase_v1`) with an atomic `INSERT OR IGNORE`
 * lock (`_media_showcase_lock`) strictly inside the current request context (no module-level
 * cross-request Promise cache). No-op unless `deps.gtmV2Proxy?.embedded === true`.
 */
export async function ensureMediaShowcaseSeeded(
  deps: AppDeps,
  requestingUserId?: string | null,
): Promise<void> {
  if (deps.gtmV2Proxy?.embedded !== true) return;

  const d1 = extractD1Client(deps.db);
  const tenantId = deps.gtmV2Proxy.tenantId?.trim() || DEFAULT_TENANT_ID;

  let schemaEnsured = false;
  let marker: string | null;
  try {
    marker = await getMeta(d1, tenantId, MEDIA_SHOWCASE_META_KEY);
  } catch {
    await ensureSchema(d1);
    schemaEnsured = true;
    marker = await getMeta(d1, tenantId, MEDIA_SHOWCASE_META_KEY);
  }

  if (marker === MEDIA_SHOWCASE_DONE) return;

  const ownerUserId = await resolveOwnerUserId(deps, requestingUserId);
  if (!ownerUserId) return;

  if (!schemaEnsured) {
    await ensureSchema(d1);
  }
  const recheck = schemaEnsured ? marker : await getMeta(d1, tenantId, MEDIA_SHOWCASE_META_KEY);
  if (recheck === MEDIA_SHOWCASE_DONE) return;

  const nowMs = deps.clock.now();
  const existingLock = await getMeta(d1, tenantId, MEDIA_SHOWCASE_LOCK_KEY);
  if (existingLock !== null) {
    const parsedLockTs = Number(existingLock);
    if (!Number.isFinite(parsedLockTs) || parsedLockTs < 1_000_000_000_000 || parsedLockTs < nowMs - 20_000) {
      await d1
        .prepare('DELETE FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ? AND value = ?')
        .bind(tenantId, MEDIA_SHOWCASE_LOCK_KEY, existingLock)
        .run();
    }
  }

  const lockRes = await d1
    .prepare('INSERT OR IGNORE INTO _gtm_edge_meta (tenant_id, key, value) VALUES (?, ?, ?)')
    .bind(tenantId, MEDIA_SHOWCASE_LOCK_KEY, String(nowMs))
    .run();

  if ((lockRes.meta.changes ?? 0) === 0) {
    await waitForMediaShowcaseCompletion(d1, tenantId);
    return;
  }

  try {
    await runMediaShowcaseSeed(deps, ownerUserId);
    await setMeta(d1, tenantId, MEDIA_SHOWCASE_META_KEY, MEDIA_SHOWCASE_DONE);
  } finally {
    await d1
      .prepare('DELETE FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ?')
      .bind(tenantId, MEDIA_SHOWCASE_LOCK_KEY)
      .run()
      .catch(() => undefined);
  }
}
