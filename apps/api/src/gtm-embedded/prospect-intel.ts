import type {
  ActivityRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  ObservationRecord,
} from '@vision/gtm-contract';
import type { WorkersAiRunner } from '../deps.js';

// ============================================================================
// Types
// ============================================================================

export type SeniorityLevel = 'C-Suite' | 'VP' | 'Director' | 'Manager' | 'IC';

export type DepartmentName =
  | 'Executive'
  | 'Engineering'
  | 'Revenue'
  | 'Finance'
  | 'Security'
  | 'Legal'
  | 'Product'
  | 'Operations'
  | 'Marketing';

export type BuyingRole =
  | 'Economic Buyer'
  | 'Champion'
  | 'Technical Evaluator'
  | 'Blocker'
  | 'End User';

export interface BuyingRoleClassification {
  seniority: SeniorityLevel;
  department: DepartmentName;
  buying_role: BuyingRole;
  seniority_rank: number;
  executive_subrank: number;
}

export type StackGroup =
  | 'payments'
  | 'crm'
  | 'analytics'
  | 'ads'
  | 'booking'
  | 'ats'
  | 'testing'
  | 'support'
  | 'infra'
  | 'cms'
  | 'ecommerce'
  | 'ai';

export interface DetectedStackItem {
  tool: string;
  group: StackGroup;
  evidence: 'script' | 'header' | 'link' | 'crm_inferred';
}

export type AtsProvider = 'greenhouse' | 'lever' | 'lever_eu' | 'ashby' | 'workable';

export interface DetectedAtsBoard {
  provider: AtsProvider;
  label: string;
  token: string;
  board_url: string;
  feed_url: string;
  found_on: string;
}

export interface AtsPostingSummary {
  title: string;
  department: string;
  function_group: string;
  location: string;
  posted: string;
  url: string;
  is_gtm_relevant: boolean;
}

export interface AtsHiringSignals {
  board: DetectedAtsBoard | null;
  total_open_roles: number;
  new_last_30_days: number;
  gtm_relevant_count: number;
  by_function: Record<string, number>;
  top_locations: Record<string, number>;
  tools_mentioned_in_jobs: string[];
  sample_roles: AtsPostingSummary[];
  source: 'live_feed' | 'html_link_only' | 'crm_fallback' | 'none';
}

export interface AiCrawlerPolicy {
  policy: 'open' | 'selective' | 'restricted' | 'unknown';
  blocked_bots: string[];
  allowed_bots: string[];
  sitemaps_listed: number;
  robots_reachable: boolean;
}

export interface PricingSignals {
  pricing_visible: boolean;
  pricing_url: string | null;
  detected_prices: string[];
  detected_tiers: string[];
  has_free_trial: boolean;
  has_enterprise_cta: boolean;
  billing_model: 'self_serve' | 'hybrid' | 'sales_led' | 'unknown';
}

export interface CompanyReconResult {
  domain: string | null;
  target_url: string | null;
  recon_mode: 'live' | 'partial' | 'crm_fallback';
  pulled_at: string;
  hero: {
    title: string;
    description: string;
    h1: string;
  };
  company_type: 'SaaS' | 'FinTech' | 'Enterprise' | 'E-commerce' | 'Services' | 'Startup';
  detected_stack: DetectedStackItem[];
  linked_tools: DetectedStackItem[];
  schema_types: string[];
  pricing: PricingSignals;
  ai_crawler_policy: AiCrawlerPolicy;
  ats: AtsHiringSignals;
  pages_fetched: string[];
  fetch_notes: string[];
}

export interface BantDimensionScore {
  score: number;
  max: 25;
  evidence: string[];
}

export interface BantScorecard {
  total: number;
  budget: BantDimensionScore;
  authority: BantDimensionScore;
  need: BantDimensionScore;
  timeline: BantDimensionScore;
}

export interface MeddicCompleteness {
  metrics: number;
  economic_buyer: number;
  decision_criteria: number;
  decision_process: number;
  identify_pain: number;
  champion: number;
  overall: number;
}

export interface MeddicGapRecommendation {
  dimension: keyof Omit<MeddicCompleteness, 'overall'>;
  label: string;
  completeness: number;
  recommendation: string;
}

export interface CompositeDimension {
  key:
    | 'company_fit'
    | 'contact_access'
    | 'opportunity_bant'
    | 'competitive_edge'
    | 'outreach_readiness';
  label: string;
  score: number;
  weight: number;
  weighted_contribution: number;
  summary: string;
}

export type ProspectGrade = 'A+' | 'A' | 'B' | 'C' | 'D';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface ProspectAuditResult {
  company_id: string;
  company_name: string;
  composite_score: number;
  grade: ProspectGrade;
  grade_label: string;
  confidence: ConfidenceLevel;
  dimensions: CompositeDimension[];
  bant: BantScorecard;
  meddic: MeddicCompleteness;
  weakest_meddic_gap: MeddicGapRecommendation;
  recommended_action: string;
  action_horizons: {
    immediate_24_48h: string[];
    short_term_1_2w: string[];
    long_term_1_3m: string[];
  };
  buying_signals: string[];
  risk_flags: string[];
}

export interface ObjectionEntry {
  id: string;
  objection: string;
  category: string;
  frequency: 'Very Common' | 'Common' | 'Occasional';
  acknowledge: string;
  bridge: string;
  close: string;
}

export interface MeetingPrepAttendee {
  contact_id: string;
  full_name: string;
  title: string;
  email: string | null;
  seniority: SeniorityLevel;
  department: DepartmentName;
  buying_role: BuyingRole;
  focus_area: string;
  likely_concern: string;
  communication_style: string;
}

export interface MeetingPrepDiscoveryQuestion {
  category: 'Situation' | 'Problem' | 'Implication' | 'Need-Payoff' | 'Decision Process';
  question: string;
  intent: string;
}

export interface DealMeetingPrep {
  generated_at: string;
  model_used: string;
  deal_id: string;
  deal_title: string;
  deal_stage: string;
  deal_value_formatted: string;
  cheat_sheet: {
    company: string;
    primary_contact: string;
    top_pain: string;
    our_edge: string;
    goal: string;
    must_ask: string;
    landmine: string;
    next_step: string;
  };
  section_1_company_snapshot: {
    name: string;
    domain: string | null;
    industry: string;
    country_code: string;
    employee_band: string;
    fit_score: number;
    prospect_grade: ProspectGrade;
    detected_stack: string[];
    hiring_summary: string;
    executive_summary: string;
  };
  section_2_buying_committee: {
    attendees: MeetingPrepAttendee[];
    coverage_score: number;
    missing_roles: string[];
  };
  section_3_bant_meddic_gaps: {
    bant_total: number;
    meddic_overall: number;
    weakest_gap: MeddicGapRecommendation;
    gaps_to_validate: string[];
  };
  section_4_business_situation: {
    current_state: string;
    pain_points: string[];
    business_impact: string;
    trigger_events: string[];
  };
  section_5_talking_points: Array<{
    step: string;
    title: string;
    script: string;
  }>;
  section_6_discovery_questions: MeetingPrepDiscoveryQuestion[];
  section_7_top_objections: ObjectionEntry[];
  section_8_competitive_landmines: Array<{
    landmine: string;
    trap_to_avoid: string;
    reframe: string;
  }>;
  section_9_success_metrics: string[];
  section_10_next_steps: {
    strong_interest: string;
    moderate_interest: string;
    needs_more_info: string;
    not_a_fit: string;
  };
  all_objections_matrix: ObjectionEntry[];
}

// ============================================================================
// Constants: Stack Fingerprints (50+ MarTech / CRM / Analytics / ATS / Cloud / AI)
// ============================================================================

interface StackSignature {
  tool: string;
  group: StackGroup;
  patterns: readonly RegExp[];
  headerPatterns?: readonly { header: string; pattern: RegExp }[];
}

export const STACK_SIGNATURES: readonly StackSignature[] = [
  // Payments & Billing
  { tool: 'Stripe', group: 'payments', patterns: [/js\.stripe\.com/i, /checkout\.stripe\.com/i, /stripe\.com\/v3/i] },
  { tool: 'Adyen', group: 'payments', patterns: [/checkoutshopper-[a-z]+\.adyen\.com/i, /adyen\.com\/checkoutshopper/i] },
  { tool: 'Paddle', group: 'payments', patterns: [/cdn\.paddle\.com/i] },
  { tool: 'Chargebee', group: 'payments', patterns: [/js\.chargebee\.com/i] },
  { tool: 'Shop Pay', group: 'payments', patterns: [/shop\.app\/pay/i] },
  { tool: 'Klarna', group: 'payments', patterns: [/x\.klarnacdn\.net/i, /klarna\.com\/js/i] },
  { tool: 'Affirm', group: 'payments', patterns: [/cdn1\.affirm\.com/i, /affirm\.com\/js/i] },

  // CRM, Lifecycle & Support
  { tool: 'HubSpot', group: 'crm', patterns: [/js\.hs-scripts\.com/i, /js\.hsforms\.net/i, /js\.hs-analytics\.net/i] },
  { tool: 'Salesforce', group: 'crm', patterns: [/service\.force\.com/i, /salesforce\.com\/embeddedservice/i, /salesforceliveagent\.com/i] },
  { tool: 'Pardot', group: 'crm', patterns: [/pi\.pardot\.com/i] },
  { tool: 'Marketo', group: 'crm', patterns: [/munchkin\.marketo\.net/i] },
  { tool: 'Customer.io', group: 'crm', patterns: [/assets\.customer\.io/i] },
  { tool: 'Klaviyo', group: 'crm', patterns: [/static\.klaviyo\.com/i, /klaviyo\.com\/onsite/i] },
  { tool: 'Braze', group: 'crm', patterns: [/js\.appboycdn\.com/i, /sdk\.iad-\d+\.braze\.com/i] },
  { tool: 'Intercom', group: 'support', patterns: [/widget\.intercom\.io/i, /js\.intercomcdn\.com/i] },
  { tool: 'Zendesk', group: 'support', patterns: [/static\.zdassets\.com/i, /ekr\.zdassets\.com/i] },
  { tool: 'Crisp', group: 'support', patterns: [/client\.crisp\.chat/i] },
  { tool: 'Drift', group: 'support', patterns: [/js\.driftt\.com/i] },
  { tool: 'Front', group: 'support', patterns: [/chat-assets\.frontapp\.com/i] },
  { tool: 'Gorgias', group: 'support', patterns: [/config\.gorgias\.chat/i] },

  // Booking & Revenue Routing
  { tool: 'Calendly', group: 'booking', patterns: [/assets\.calendly\.com/i, /calendly\.com\/assets/i] },
  { tool: 'Chili Piper', group: 'booking', patterns: [/js\.chilipiper\.com/i, /chilipiper\.com\/marketing\.js/i] },
  { tool: 'Cal.com', group: 'booking', patterns: [/app\.cal\.com\/embed/i] },
  { tool: 'Qualified', group: 'booking', patterns: [/js\.qualified\.com/i] },

  // Analytics & Product Telemetry
  { tool: 'Segment', group: 'analytics', patterns: [/cdn\.segment\.com\/analytics\.js/i, /cdn\.segment\.io\/analytics\.js/i] },
  { tool: 'PostHog', group: 'analytics', patterns: [/i\.posthog\.com/i, /app\.posthog\.com/i, /posthog\.init\(/i] },
  { tool: 'Google Analytics', group: 'analytics', patterns: [/googletagmanager\.com\/gtag\/js\?id=G-/i, /google-analytics\.com\/analytics\.js/i] },
  { tool: 'Google Tag Manager', group: 'analytics', patterns: [/googletagmanager\.com\/gtm\.js/i, /['"]GTM-[A-Z0-9]{4,}/] },
  { tool: 'Mixpanel', group: 'analytics', patterns: [/cdn\.mxpnl\.com/i, /mixpanel\.init\(/i] },
  { tool: 'Amplitude', group: 'analytics', patterns: [/cdn\.amplitude\.com/i] },
  { tool: 'Hotjar', group: 'analytics', patterns: [/static\.hotjar\.com/i] },
  { tool: 'Microsoft Clarity', group: 'analytics', patterns: [/clarity\.ms\/tag/i] },
  { tool: 'Plausible', group: 'analytics', patterns: [/plausible\.io\/js/i] },
  { tool: 'FullStory', group: 'analytics', patterns: [/edge\.fullstory\.com/i, /fullstory\.com\/s\/fs\.js/i] },
  { tool: 'Heap', group: 'analytics', patterns: [/cdn\.heapanalytics\.com/i] },

  // Ads & Intent
  { tool: 'LinkedIn Insight Tag', group: 'ads', patterns: [/snap\.licdn\.com\/li\.lms-analytics/i, /_linkedin_partner_id/i] },
  { tool: 'Meta Pixel', group: 'ads', patterns: [/connect\.facebook\.net\/[^"']*fbevents\.js/i, /\bfbq\(\s*['"]init/i] },
  { tool: 'Google Ads', group: 'ads', patterns: [/googleadservices\.com\/pagead\/conversion/i, /['"]AW-\d{6,}/] },
  { tool: 'Microsoft Ads (UET)', group: 'ads', patterns: [/bat\.bing\.com\/bat\.js/i] },
  { tool: 'X Ads', group: 'ads', patterns: [/static\.ads-twitter\.com\/uwt\.js/i, /\btwq\(\s*['"]/i] },
  { tool: 'TikTok Pixel', group: 'ads', patterns: [/analytics\.tiktok\.com\/i18n\/pixel/i, /\bttq\.load\(/i] },
  { tool: 'Reddit Ads', group: 'ads', patterns: [/redditstatic\.com\/ads\/pixel\.js/i, /\brdt\(\s*['"]init/i] },
  { tool: '6sense', group: 'ads', patterns: [/j\.6sc\.co/i] },
  { tool: 'Clearbit', group: 'ads', patterns: [/tag\.clearbitscripts\.com/i] },

  // Experimentation & Flags
  { tool: 'Optimizely', group: 'testing', patterns: [/cdn\.optimizely\.com/i] },
  { tool: 'LaunchDarkly', group: 'testing', patterns: [/app\.launchdarkly\.com/i, /clientsdk\.launchdarkly\.com/i] },
  { tool: 'Statsig', group: 'testing', patterns: [/events\.statsigapi\.net/i, /statsig\.com/i] },
  { tool: 'GrowthBook', group: 'testing', patterns: [/cdn\.growthbook\.io/i] },
  { tool: 'VWO', group: 'testing', patterns: [/dev\.visualwebsiteoptimizer\.com/i] },
  { tool: 'AB Tasty', group: 'testing', patterns: [/try\.abtasty\.com/i] },

  // ATS & Recruiting
  { tool: 'Greenhouse', group: 'ats', patterns: [/(?:job-)?boards(?:\.eu)?\.greenhouse\.io/i, /boards-api\.greenhouse\.io/i] },
  { tool: 'Lever', group: 'ats', patterns: [/jobs\.(?:eu\.)?lever\.co/i, /api\.(?:eu\.)?lever\.co/i] },
  { tool: 'Ashby', group: 'ats', patterns: [/jobs\.ashbyhq\.com/i, /api\.ashbyhq\.com/i] },
  { tool: 'Workable', group: 'ats', patterns: [/apply\.workable\.com/i, /[a-z0-9-]+\.workable\.com/i] },
  { tool: 'Workday', group: 'ats', patterns: [/myworkdayjobs\.com/i] },
  { tool: 'Welcome to the Jungle', group: 'ats', patterns: [/welcometothejungle\.com/i] },

  // Infrastructure, Observability & Frameworks
  { tool: 'Datadog', group: 'infra', patterns: [/datadoghq-browser-agent\.com/i, /browser-intake-datadoghq/i] },
  { tool: 'Sentry', group: 'infra', patterns: [/browser\.sentry-cdn\.com/i, /ingest\.sentry\.io/i, /sentry\.io\/api/i] },
  {
    tool: 'Cloudflare',
    group: 'infra',
    patterns: [/static\.cloudflareinsights\.com/i, /challenges\.cloudflare\.com/i],
    headerPatterns: [
      { header: 'server', pattern: /cloudflare/i },
      { header: 'cf-ray', pattern: /.+/ },
    ],
  },
  {
    tool: 'Vercel',
    group: 'infra',
    patterns: [/vercel\.live/i, /\/_vercel\/insights/i],
    headerPatterns: [
      { header: 'x-vercel-id', pattern: /.+/ },
      { header: 'server', pattern: /vercel/i },
    ],
  },
  {
    tool: 'Next.js',
    group: 'cms',
    patterns: [/\/_next\/static\//i, /__NEXT_DATA__/],
    headerPatterns: [{ header: 'x-powered-by', pattern: /next\.js/i }],
  },
  { tool: 'Webflow', group: 'cms', patterns: [/assets(?:-global)?\.website-files\.com/i, /data-wf-site=/i] },
  { tool: 'Framer', group: 'cms', patterns: [/framerusercontent\.com/i] },
  { tool: 'Contentful', group: 'cms', patterns: [/images\.ctfassets\.net/i, /cdn\.contentful\.com/i] },
  { tool: 'Sanity', group: 'cms', patterns: [/cdn\.sanity\.io/i] },
  { tool: 'WordPress', group: 'cms', patterns: [/\/wp-content\/(?:themes|plugins)\//i] },
  { tool: 'Shopify', group: 'ecommerce', patterns: [/cdn\.shopify\.com/i, /Shopify\.theme/i] },
  { tool: 'WooCommerce', group: 'ecommerce', patterns: [/\/plugins\/woocommerce\//i] },

  // AI & Copilots
  { tool: 'Ada AI', group: 'ai', patterns: [/static\.ada\.support/i] },
  { tool: 'Kapa AI', group: 'ai', patterns: [/widget\.kapa\.ai/i] },
  { tool: 'OpenAI Widget', group: 'ai', patterns: [/cdn\.openai\.com/i] },
];

const AI_CRAWLER_BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ClaudeBot',
  'Anthropic-ai',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
  'Bytespider',
  'Applebot-Extended',
] as const;

const ATS_LABELS: Record<AtsProvider, string> = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  lever_eu: 'Lever EU',
  ashby: 'Ashby',
  workable: 'Workable',
};

const ATS_NOT_TOKENS = new Set([
  'embed',
  'api',
  'j',
  'v0',
  'v1',
  'jobs',
  'job',
  'job_board',
  'posting-api',
  'www',
  'apply',
  'app',
  'help',
  'resources',
  'careers',
  'static',
  'assets',
  'cdn',
  'widget',
  'accounts',
  'blog',
  'login',
  'signin',
]);

const ATS_ASSET_RE = /\.(js|mjs|css|json|png|jpe?g|svg|gif|ico|webp|woff2?|map)$/i;
const ATS_MANY_BOARDS = 3;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_ATS_FEED_BYTES = 1_500_000;
const FETCH_TIMEOUT_MS = 4000;
const RECON_UA = 'Mozilla/5.0 (compatible; ElephantIntelBot/1.0; +https://elephant.rain)';

const ATS_BOARD_PATTERNS: readonly { provider: AtsProvider; regex: RegExp }[] = [
  {
    provider: 'greenhouse',
    regex:
      /(?:job-)?boards(?:\.eu)?\.greenhouse\.io\\?\/embed\\?\/job_(?:board|app)(?:\\?\/js)?\?(?:[^"'\s<>]*?&(?:amp;)?)?for=([A-Za-z0-9_-]+)/gi,
  },
  {
    provider: 'greenhouse',
    regex: /boards-api\.greenhouse\.io\\?\/v1\\?\/boards\\?\/([A-Za-z0-9_-]+)/gi,
  },
  {
    provider: 'greenhouse',
    regex: /(?<![\w.@-])(?:job-)?boards(?:\.eu)?\.greenhouse\.io\\?\/([A-Za-z0-9_-]+)/gi,
  },
  {
    provider: 'lever',
    regex: /(?<![\w.@-])jobs\.lever\.co\\?\/([A-Za-z0-9][A-Za-z0-9_.%-]*)/gi,
  },
  {
    provider: 'lever',
    regex: /(?<![\w.@-])api\.lever\.co\\?\/v0\\?\/postings\\?\/([A-Za-z0-9][A-Za-z0-9_.%-]*)/gi,
  },
  {
    provider: 'lever_eu',
    regex: /(?<![\w.@-])jobs\.eu\.lever\.co\\?\/([A-Za-z0-9][A-Za-z0-9_.%-]*)/gi,
  },
  {
    provider: 'lever_eu',
    regex: /(?<![\w.@-])api\.eu\.lever\.co\\?\/v0\\?\/postings\\?\/([A-Za-z0-9][A-Za-z0-9_.%-]*)/gi,
  },
  {
    provider: 'ashby',
    regex: /(?<![\w.@-])jobs\.ashbyhq\.com\\?\/([A-Za-z0-9][A-Za-z0-9_.%-]*)/gi,
  },
  {
    provider: 'ashby',
    regex:
      /api\.ashbyhq\.com\\?\/posting-api\\?\/job-board\\?\/([A-Za-z0-9][A-Za-z0-9_.%-]*)/gi,
  },
  {
    provider: 'workable',
    regex: /apply\.workable\.com\\?\/api\\?\/v1\\?\/widget\\?\/accounts\\?\/([A-Za-z0-9_-]+)/gi,
  },
  {
    provider: 'workable',
    regex: /(?<![\w.@-])apply\.workable\.com\\?\/([A-Za-z0-9_-]+)/gi,
  },
  {
    provider: 'workable',
    regex: /(?<![\w.@-])([a-z0-9][a-z0-9-]*)\.workable\.com(?![\w-])/gi,
  },
];

const JOB_FUNCTIONS: readonly [string, RegExp][] = [
  [
    'sales',
    /sales|account executive|\bae\b|\bsdr\b|\bbdr\b|business development|account manager|partnerships|alliances|revenue operations|revops|commercial/i,
  ],
  [
    'marketing',
    /marketing|marketer|growth|campaign|\bseo\b|content|copywrit|brand|demand gen|lifecycle|community|communications|\bpr\b|devrel/i,
  ],
  [
    'customer',
    /support|customer success|professional services|customer experience|implementation|onboarding|solutions engineer/i,
  ],
  ['product', /product manager|product lead|head of product|product owner|\bpm\b/i],
  ['design', /design|ux|ui/i],
  ['data', /\bdata\b|analytics|machine learning|\bml\b|research scientist/i],
  ['engineering', /engineer|developer|\bsre\b|infrastructure|security|devops|architect/i],
  [
    'operations',
    /recruit|talent|people|\bhr\b|finance|accountant|controller|deal desk|strategy|legal|counsel|compliance|procurement|operations/i,
  ],
];

const GTM_HIRING_RE =
  /revops|revenue operations|enterprise ae|account executive|\bsdr\b|\bbdr\b|sales development|vp sales|head of sales|commercial operations|demand gen|growth marketing|solutions engineer|sales ops|cro|chief revenue/i;

const JOB_TOOL_NAMES = [
  'HubSpot',
  'Salesforce',
  'Marketo',
  'Pardot',
  'Braze',
  'Customer.io',
  'Klaviyo',
  'Segment',
  'Amplitude',
  'Mixpanel',
  'PostHog',
  'Looker',
  'Snowflake',
  'BigQuery',
  'Stripe',
  'Intercom',
  'Zendesk',
  'Gainsight',
  'Webflow',
  'Shopify',
  'Datadog',
  'Sentry',
  'Workday',
  'NetSuite',
] as const;

// ============================================================================
// SSRF Safety & Domain Hygiene
// ============================================================================

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return false;
    nums.push(n);
  }
  const a = nums[0] ?? 0;
  const b = nums[1] ?? 0;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && (nums[2] ?? 0) === 0) return true;
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Strict SSRF guard: returns true ONLY for public DNS hostnames suitable for outbound HTTP(S) recon.
 * Rejects loopback, RFC1918 private networks, link-local / cloud metadata IPs, IPv6 literals,
 * obfuscated integer/hex/octal IPs, internal TLDs, and non-HTTP(S) schemes.
 */
export function isPublicHostname(rawHostOrUrl: string): boolean {
  const trimmed = rawHostOrUrl.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) return false;

  let hostname: string;
  if (trimmed.includes('://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      if (parsed.username || parsed.password) return false;
      if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return false;
      hostname = parsed.hostname.toLowerCase();
    } catch {
      return false;
    }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    // Reject non-http(s) schemes like javascript:, file:, data:, gopher:
    return false;
  } else {
    hostname = trimmed.replace(/\/.*$/, '').replace(/:\d+$/, '');
  }

  hostname = hostname.replace(/\.+$/, '');
  if (!hostname || hostname.length > 253) return false;

  // Reject IPv6 literals (bracketed or raw colons)
  if (hostname.includes(':') || hostname.startsWith('[') || hostname.endsWith(']')) {
    return false;
  }

  // Reject bare IPv4 literals (private or public) and integer/hex/octal IP obfuscations
  if (isPrivateOrReservedIpv4(hostname)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return false;
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(hostname)) return false;

  // Reject local/internal hostnames and TLDs
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home') ||
    hostname.endsWith('.corp') ||
    hostname.endsWith('.intranet') ||
    hostname.endsWith('.arpa') ||
    hostname.endsWith('.localdomain') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'instance-data'
  ) {
    return false;
  }

  // Must be a valid multi-label DNS name with an alphabetic TLD
  const labels = hostname.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1] ?? '';
  if (!/^[a-z]{2,24}$/.test(tld)) return false;

  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) return false;
  }

  return true;
}

export function normalizePublicDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!isPublicHostname(host)) return null;
    return host;
  } catch {
    return null;
  }
}

// ============================================================================
// HTML & Feed Parsing Helpers
// ============================================================================

function decodeEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function stripTags(input: string): string {
  return decodeEntities(input.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function scriptSurface(html: string): string {
  const scripts: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>[\s\S]*?<\/script>/gi)) {
    const attrs = match[1] ?? '';
    if (/\btype=["']?(?:application\/(?:ld\+)?json|text\/(?:template|html|x-template))/i.test(attrs)) {
      continue;
    }
    scripts.push(match[0]);
  }
  const urls: string[] = [];
  for (const match of html.matchAll(
    /<(?!a\b)[a-z][\w-]*\b[^>]*?\b(?:src|href|data-src|action)=["']([^"']+)["']/gi,
  )) {
    if (match[1]) urls.push(match[1]);
  }
  return `${scripts.join('\n')}\n${urls.join('\n')}`;
}

function linkSurface(html: string): string {
  const links: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*?\bhref=["']([^"']+)["']/gi)) {
    if (match[1]) links.push(match[1]);
  }
  return links.join('\n');
}

export function detectStackFromHtml(
  html: string,
  headers?: Headers | Record<string, string>,
): { installed: DetectedStackItem[]; linked: DetectedStackItem[] } {
  const surface = scriptSurface(html);
  const links = linkSurface(html);
  const installedMap = new Map<string, DetectedStackItem>();
  const linkedMap = new Map<string, DetectedStackItem>();

  const readHeader = (name: string): string => {
    if (!headers) return '';
    if (headers instanceof Headers) return headers.get(name) ?? '';
    return headers[name.toLowerCase()] ?? headers[name] ?? '';
  };

  for (const sig of STACK_SIGNATURES) {
    const matchedScript = sig.patterns.some((p) => p.test(surface));
    const matchedHeader =
      sig.headerPatterns?.some((hp) => {
        const val = readHeader(hp.header);
        return Boolean(val && hp.pattern.test(val));
      }) ?? false;

    if (matchedScript || matchedHeader) {
      installedMap.set(sig.tool, {
        tool: sig.tool,
        group: sig.group,
        evidence: matchedScript ? 'script' : 'header',
      });
    } else if (sig.patterns.some((p) => p.test(links))) {
      linkedMap.set(sig.tool, {
        tool: sig.tool,
        group: sig.group,
        evidence: 'link',
      });
    }
  }

  return {
    installed: [...installedMap.values()],
    linked: [...linkedMap.values()],
  };
}

export function extractHeroFromHtml(html: string): {
  title: string;
  description: string;
  h1: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatchA = html.match(
    /<meta[^>]+name=["']description["'][^>]*content=(["'])([\s\S]*?)\1/i,
  );
  const descMatchB = html.match(
    /<meta[^>]+content=(["'])([\s\S]*?)\1[^>]*name=["']description["']/i,
  );
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);

  return {
    title: stripTags(titleMatch?.[1] ?? '').slice(0, 180),
    description: decodeEntities(descMatchA?.[2] ?? descMatchB?.[2] ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320),
    h1: stripTags(h1Match?.[1] ?? '').slice(0, 180),
  };
}

export function extractSchemaTypes(html: string): string[] {
  const types = new Set<string>();
  for (const block of html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    const body = block[1] ?? '';
    for (const t of body.matchAll(/"@type"\s*:\s*(\[[^\]]*\]|"[^"]+")/g)) {
      const raw = t[1] ?? '';
      for (const v of raw.matchAll(/"([^"]+)"/g)) {
        if (v[1]) types.add(v[1]);
      }
    }
  }
  return [...types].slice(0, 20);
}

export function extractPricingSignals(
  combinedHtml: string,
  pricingUrl: string | null,
): PricingSignals {
  const text = stripTags(
    combinedHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' '),
  );
  const priceMatches = [
    ...new Set(
      (
        text.match(
          /[$€£]\s?\d[\d,.]*(?:\s?\/\s?(?:mo|month|yr|year|user|seat|employee|account))?/gi,
        ) ?? []
      )
        .map((p) => p.replace(/\s+/g, ' ').trim())
        .filter((p) => p.length <= 28),
    ),
  ].slice(0, 12);

  const tierKeywords: readonly [string, RegExp][] = [
    ['Free', /\bfree plan\b|\bfree tier\b|\bstart free\b/i],
    ['Starter', /\bstarter\b|\bbasic\b|\bessential\b/i],
    ['Growth', /\bgrowth\b|\bpro\b|\bplus\b|\bteam\b/i],
    ['Business', /\bbusiness\b|\bscale\b|\bsmart\b/i],
    ['Enterprise', /\benterprise\b|\bcustom pricing\b|\bcontact sales\b/i],
  ];
  const detectedTiers = tierKeywords
    .filter(([, re]) => re.test(text))
    .map(([label]) => label);

  const hasFreeTrial = /start (?:your )?free trial|try (?:it )?for free|sign up free/i.test(text);
  const hasEnterpriseCta = /book a demo|request a demo|contact sales|talk to sales/i.test(text);
  const pricingVisible = priceMatches.length > 0 || Boolean(pricingUrl && detectedTiers.length >= 2);

  let billingModel: PricingSignals['billing_model'] = 'unknown';
  if (hasFreeTrial && hasEnterpriseCta) billingModel = 'hybrid';
  else if (priceMatches.length > 0 && hasFreeTrial) billingModel = 'self_serve';
  else if (hasEnterpriseCta || detectedTiers.includes('Enterprise')) billingModel = 'sales_led';
  else if (priceMatches.length > 0) billingModel = 'self_serve';

  return {
    pricing_visible: pricingVisible,
    pricing_url: pricingUrl,
    detected_prices: priceMatches,
    detected_tiers: detectedTiers,
    has_free_trial: hasFreeTrial,
    has_enterprise_cta: hasEnterpriseCta,
    billing_model: billingModel,
  };
}

export function parseAiCrawlerPolicy(robotsTxt: string | null): AiCrawlerPolicy {
  if (!robotsTxt) {
    return {
      policy: 'unknown',
      blocked_bots: [],
      allowed_bots: [],
      sitemaps_listed: 0,
      robots_reachable: false,
    };
  }

  const lines = robotsTxt.split(/\r?\n/);
  const sitemapsListed = lines.filter((line) => /^sitemap:/i.test(line.trim())).length;

  const rulesByAgent = new Map<string, { disallowAll: boolean; allowAny: boolean }>();
  let currentAgents: string[] = [];
  let seenRuleInGroup = false;

  for (const rawLine of lines) {
    const clean = rawLine.replace(/#.*$/, '').trim();
    if (!clean) {
      currentAgents = [];
      seenRuleInGroup = false;
      continue;
    }
    const uaMatch = clean.match(/^user-agent:\s*(.+)$/i);
    if (uaMatch?.[1]) {
      const agent = uaMatch[1].trim().toLowerCase();
      if (seenRuleInGroup) {
        currentAgents = [];
        seenRuleInGroup = false;
      }
      currentAgents.push(agent);
      if (!rulesByAgent.has(agent)) {
        rulesByAgent.set(agent, { disallowAll: false, allowAny: false });
      }
      continue;
    }
    const disallowMatch = clean.match(/^disallow:\s*(.*)$/i);
    if (disallowMatch) {
      seenRuleInGroup = true;
      const target = (disallowMatch[1] ?? '').trim();
      for (const agent of currentAgents) {
        const entry = rulesByAgent.get(agent);
        if (entry && target === '/') entry.disallowAll = true;
      }
      continue;
    }
    const allowMatch = clean.match(/^allow:\s*(.*)$/i);
    if (allowMatch) {
      seenRuleInGroup = true;
      const target = (allowMatch[1] ?? '').trim();
      for (const agent of currentAgents) {
        const entry = rulesByAgent.get(agent);
        if (entry && target.length > 0) entry.allowAny = true;
      }
    }
  }

  const wildcard = rulesByAgent.get('*');
  const blocked: string[] = [];
  const allowed: string[] = [];

  for (const bot of AI_CRAWLER_BOTS) {
    const lower = bot.toLowerCase();
    const specific = rulesByAgent.get(lower);
    if (specific) {
      if (specific.disallowAll && !specific.allowAny) blocked.push(bot);
      else allowed.push(bot);
    } else if (wildcard?.disallowAll && !wildcard.allowAny) {
      blocked.push(bot);
    } else {
      allowed.push(bot);
    }
  }

  let policy: AiCrawlerPolicy['policy'] = 'open';
  if (blocked.length >= AI_CRAWLER_BOTS.length - 1) policy = 'restricted';
  else if (blocked.length > 0) policy = 'selective';

  return {
    policy,
    blocked_bots: blocked,
    allowed_bots: allowed,
    sitemaps_listed: sitemapsListed,
    robots_reachable: true,
  };
}

// ============================================================================
// ATS Board Detection & Public Feed Parser
// ============================================================================

function alnumLower(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildBoardUrls(provider: AtsProvider, token: string): { boardUrl: string; feedUrl: string } {
  const encoded = encodeURIComponent(token);
  switch (provider) {
    case 'greenhouse':
      return {
        boardUrl: `https://boards.greenhouse.io/${encoded}`,
        feedUrl: `https://boards-api.greenhouse.io/v1/boards/${encoded}/departments`,
      };
    case 'lever':
      return {
        boardUrl: `https://jobs.lever.co/${encoded}`,
        feedUrl: `https://api.lever.co/v0/postings/${encoded}?mode=json`,
      };
    case 'lever_eu':
      return {
        boardUrl: `https://jobs.eu.lever.co/${encoded}`,
        feedUrl: `https://api.eu.lever.co/v0/postings/${encoded}?mode=json`,
      };
    case 'ashby':
      return {
        boardUrl: `https://jobs.ashbyhq.com/${encoded}`,
        feedUrl: `https://api.ashbyhq.com/posting-api/job-board/${encoded}`,
      };
    case 'workable':
      return {
        boardUrl: `https://apply.workable.com/${encoded}/`,
        feedUrl: `https://apply.workable.com/api/v1/widget/accounts/${encoded}`,
      };
  }
}

export function detectAtsBoard(
  html: string,
  domain: string,
  foundOn: string,
): DetectedAtsBoard | null {
  if (!html) return null;
  const counts = new Map<string, { provider: AtsProvider; token: string; count: number; first: number }>();

  for (const { provider, regex } of ATS_BOARD_PATTERNS) {
    regex.lastIndex = 0;
    for (const match of html.matchAll(regex)) {
      const rawToken = match[1] ?? '';
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawToken);
      } catch {
        decoded = rawToken;
      }
      const token = decoded.replace(/^\.+|\.+$/g, '').trim();
      if (!token || ATS_NOT_TOKENS.has(token.toLowerCase()) || ATS_ASSET_RE.test(token)) {
        continue;
      }
      const key = `${provider}:${token.toLowerCase()}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, {
          provider,
          token,
          count: 1,
          first: match.index ?? 0,
        });
      }
    }
  }

  if (counts.size === 0) return null;

  const domainRoot = alnumLower((domain.split('.')[0] ?? '').trim());
  const namedLikeCompany = (token: string): boolean => {
    const cleanToken = alnumLower(token);
    return (
      domainRoot.length >= 3 &&
      cleanToken.length >= 3 &&
      (domainRoot.includes(cleanToken) || cleanToken.includes(domainRoot))
    );
  };

  const candidates = [...counts.values()].sort((a, b) => {
    const aNamed = namedLikeCompany(a.token) ? 1 : 0;
    const bNamed = namedLikeCompany(b.token) ? 1 : 0;
    if (bNamed !== aNamed) return bNamed - aNamed;
    if (b.count !== a.count) return b.count - a.count;
    return a.first - b.first;
  });

  const best = candidates[0];
  if (!best) return null;
  if (!namedLikeCompany(best.token) && candidates.length >= ATS_MANY_BOARDS) {
    return null;
  }

  const urls = buildBoardUrls(best.provider, best.token);
  return {
    provider: best.provider,
    label: ATS_LABELS[best.provider],
    token: best.token,
    board_url: urls.boardUrl,
    feed_url: urls.feedUrl,
    found_on: foundOn,
  };
}

function cleanStr(val: unknown): string {
  return typeof val === 'string' ? val.replace(/\s+/g, ' ').trim() : '';
}

function parseIsoDay(val: unknown): string {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    try {
      return new Date(val).toISOString().slice(0, 10);
    } catch {
      return '';
    }
  }
  const s = cleanStr(val);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function classifyJobFunction(title: string, department: string): string {
  for (const source of [title, department]) {
    if (!source) continue;
    for (const [fn, re] of JOB_FUNCTIONS) {
      if (re.test(source)) return fn;
    }
  }
  return 'other';
}

function parseAtsFeedPayload(provider: AtsProvider, payload: unknown): AtsPostingSummary[] {
  const out: AtsPostingSummary[] = [];
  const pushPosting = (
    title: string,
    department: string,
    location: string,
    posted: string,
    url: string,
  ) => {
    if (!title) return;
    const fn = classifyJobFunction(title, department);
    out.push({
      title,
      department,
      function_group: fn,
      location,
      posted,
      url,
      is_gtm_relevant: GTM_HIRING_RE.test(`${title} ${department}`),
    });
  };

  if (provider === 'greenhouse' && payload && typeof payload === 'object') {
    const seen = new Set<string>();
    const departments = (payload as { departments?: unknown }).departments;
    if (Array.isArray(departments)) {
      for (const dept of departments) {
        if (!dept || typeof dept !== 'object') continue;
        const deptNameRaw = cleanStr((dept as { name?: unknown }).name);
        const deptName = deptNameRaw.toLowerCase() === 'no department' ? '' : deptNameRaw;
        const jobs = (dept as { jobs?: unknown }).jobs;
        if (!Array.isArray(jobs)) continue;
        for (const job of jobs) {
          if (!job || typeof job !== 'object') continue;
          const j = job as Record<string, unknown>;
          const title = cleanStr(j.title);
          if (!title) continue;
          const key = String(j.id ?? j.absolute_url ?? title);
          if (seen.has(key)) continue;
          seen.add(key);
          const locObj = j.location && typeof j.location === 'object' ? (j.location as Record<string, unknown>) : null;
          pushPosting(
            title,
            deptName,
            cleanStr(locObj?.name),
            parseIsoDay(j.first_published) || parseIsoDay(j.updated_at),
            cleanStr(j.absolute_url),
          );
        }
      }
    }
    return out;
  }

  if ((provider === 'lever' || provider === 'lever_eu') && Array.isArray(payload)) {
    for (const item of payload) {
      if (!item || typeof item !== 'object') continue;
      const j = item as Record<string, unknown>;
      const cats =
        j.categories && typeof j.categories === 'object'
          ? (j.categories as Record<string, unknown>)
          : {};
      pushPosting(
        cleanStr(j.text),
        cleanStr(cats.department) || cleanStr(cats.team),
        cleanStr(cats.location),
        parseIsoDay(j.createdAt),
        cleanStr(j.hostedUrl),
      );
    }
    return out;
  }

  if (provider === 'ashby' && payload && typeof payload === 'object') {
    const jobs = (payload as { jobs?: unknown }).jobs;
    if (Array.isArray(jobs)) {
      for (const item of jobs) {
        if (!item || typeof item !== 'object') continue;
        const j = item as Record<string, unknown>;
        if (j.isListed === false) continue;
        pushPosting(
          cleanStr(j.title),
          cleanStr(j.department) || cleanStr(j.team),
          cleanStr(j.location),
          parseIsoDay(j.publishedAt),
          cleanStr(j.jobUrl),
        );
      }
    }
    return out;
  }

  if (provider === 'workable' && payload && typeof payload === 'object') {
    const jobs = (payload as { jobs?: unknown }).jobs;
    if (Array.isArray(jobs)) {
      for (const item of jobs) {
        if (!item || typeof item !== 'object') continue;
        const j = item as Record<string, unknown>;
        const placeParts = [cleanStr(j.city), cleanStr(j.state), cleanStr(j.country)].filter(Boolean);
        const location = placeParts.length > 0 ? placeParts.join(', ') : j.telecommuting ? 'Remote' : '';
        pushPosting(
          cleanStr(j.title),
          cleanStr(j.department),
          location,
          parseIsoDay(j.published_on) || parseIsoDay(j.created_at),
          cleanStr(j.url) || cleanStr(j.shortlink),
        );
      }
    }
  }

  return out;
}

// ============================================================================
// Safe Bounded Fetch Helpers (4s Timeout, Size-Capped, Zero Throw)
// ============================================================================

async function safeFetchText(
  url: string,
  maxBytes: number,
  acceptHeader: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; status: number; text: string; headers: Headers; error?: string }> {
  if (!isPublicHostname(url)) {
    return {
      ok: false,
      status: 0,
      text: '',
      headers: new Headers(),
      error: 'Blocked by SSRF host policy',
    };
  }
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': RECON_UA,
        Accept: acceptHeader,
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.url && !isPublicHostname(res.url)) {
      return {
        ok: false,
        status: 0,
        text: '',
        headers: new Headers(),
        error: 'Blocked redirect to non-public host',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        text: '',
        headers: res.headers,
        error: `HTTP ${res.status}`,
      };
    }
    const contentLength = Number(res.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return {
        ok: false,
        status: res.status,
        text: '',
        headers: res.headers,
        error: 'Response exceeded size cap',
      };
    }

    const reader = res.body?.getReader();
    if (!reader) {
      const full = await res.text();
      return { ok: true, status: res.status, text: full.slice(0, maxBytes), headers: res.headers };
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = Math.max(0, maxBytes - total);
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancel errors
        }
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
    const merged = new Uint8Array(chunks.reduce((acc, part) => acc + part.byteLength, 0));
    let offset = 0;
    for (const part of chunks) {
      merged.set(part, offset);
      offset += part.byteLength;
    }
    const text = new TextDecoder('utf-8').decode(merged);
    return { ok: true, status: res.status, text, headers: res.headers };
  } catch (err) {
    const message = err instanceof Error ? err.name : 'FetchError';
    return {
      ok: false,
      status: 0,
      text: '',
      headers: new Headers(),
      error: message,
    };
  }
}

function inferCompanyType(
  company: CompanyRecord,
  html: string,
  tools: readonly DetectedStackItem[],
): CompanyReconResult['company_type'] {
  const ind = company.industry.toLowerCase();
  if (/fintech|insurtech|bank|pay|finance|spend|credit/i.test(ind)) return 'FinTech';
  if (/ecommerce|e-commerce|retail|commerce/i.test(ind)) return 'E-commerce';
  if (/agency|consult|services|advisory/i.test(ind)) return 'Services';
  const toolNames = new Set(tools.map((t) => t.tool));
  if (toolNames.has('Shopify') || toolNames.has('WooCommerce')) return 'E-commerce';
  if (/1001-5000|5000\+|1000\+/i.test(company.employee_band)) return 'Enterprise';
  if (
    toolNames.has('Segment') ||
    toolNames.has('PostHog') ||
    toolNames.has('Intercom') ||
    /start (?:your )?free trial|book a demo|api docs/i.test(html)
  ) {
    return 'SaaS';
  }
  if (/1-10|11-50/i.test(company.employee_band)) return 'Startup';
  return 'SaaS';
}

function inferCrmFallbackStack(company: CompanyRecord, observations: readonly ObservationRecord[]): DetectedStackItem[] {
  const combinedText = [
    company.name,
    company.industry,
    JSON.stringify(company.custom_props ?? {}),
    ...observations.map((o) => `${o.signal_code} ${o.verbatim_quote} ${o.evidence_url}`),
  ].join(' ');

  const found: DetectedStackItem[] = [];
  const add = (tool: string, group: StackGroup) => {
    if (!found.some((item) => item.tool === tool)) {
      found.push({ tool, group, evidence: 'crm_inferred' });
    }
  };

  for (const name of JOB_TOOL_NAMES) {
    if (new RegExp(`\\b${name.replace('.', '\\.')}\\b`, 'i').test(combinedText)) {
      const sig = STACK_SIGNATURES.find((s) => s.tool === name);
      add(name, sig?.group ?? 'crm');
    }
  }

  // Grounded domain-context defaults when offline so B2B FinTech/SaaS records still show useful analysis notes
  if (found.length === 0 && /fintech|insurtech|saas|software/i.test(company.industry)) {
    add('Cloudflare', 'infra');
    add('HubSpot', 'crm');
  }
  return found;
}

export async function runLiveCompanyRecon(opts: {
  company: CompanyRecord;
  domainOverride?: string | null | undefined;
  observations?: readonly ObservationRecord[];
  nowStr: string;
  fetchImpl?: typeof fetch;
}): Promise<CompanyReconResult> {
  const { company, nowStr } = opts;
  const observations = opts.observations ?? [];
  const fetchImpl: typeof fetch =
    opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  const rawDomain = opts.domainOverride?.trim() || company.primary_domain?.trim() || '';
  const safeDomain = normalizePublicDomain(rawDomain);
  const fetchNotes: string[] = [];

  if (!safeDomain) {
    if (rawDomain) {
      fetchNotes.push(`Rejected unsafe or non-public domain "${rawDomain}" via SSRF hostname policy.`);
    } else {
      fetchNotes.push('No public company domain configured on CRM record. Using structured CRM fallback.');
    }
    const fallbackStack = inferCrmFallbackStack(company, observations);
    const hiringObs = observations.filter((o) =>
      /hiring|careers|revops|sales|recruit/i.test(`${o.signal_code} ${o.verbatim_quote}`),
    );
    return {
      domain: null,
      target_url: null,
      recon_mode: 'crm_fallback',
      pulled_at: nowStr,
      hero: {
        title: `${company.name} (${company.industry})`,
        description:
          observations[0]?.verbatim_quote ??
          `${company.name} operates in ${company.industry} (${company.country_code}, ${company.employee_band} employees).`,
        h1: company.name,
      },
      company_type: inferCompanyType(company, '', fallbackStack),
      detected_stack: fallbackStack,
      linked_tools: [],
      schema_types: [],
      pricing: {
        pricing_visible: false,
        pricing_url: null,
        detected_prices: [],
        detected_tiers: ['Enterprise'],
        has_free_trial: false,
        has_enterprise_cta: true,
        billing_model: 'sales_led',
      },
      ai_crawler_policy: parseAiCrawlerPolicy(null),
      ats: {
        board: null,
        total_open_roles: hiringObs.length,
        new_last_30_days: hiringObs.length,
        gtm_relevant_count: hiringObs.length,
        by_function: hiringObs.length > 0 ? { sales: hiringObs.length } : {},
        top_locations: {},
        tools_mentioned_in_jobs: [],
        sample_roles: hiringObs.slice(0, 5).map((o) => ({
          title: o.signal_code.replace(/_/g, ' '),
          department: 'Revenue Operations',
          function_group: 'sales',
          location: company.country_code,
          posted: o.observed_at.slice(0, 10),
          url: o.evidence_url,
          is_gtm_relevant: true,
        })),
        source: hiringObs.length > 0 ? 'crm_fallback' : 'none',
      },
      pages_fetched: [],
      fetch_notes: fetchNotes,
    };
  }

  const baseUrl = `https://${safeDomain}`;
  const homeUrl = `${baseUrl}/`;
  const robotsUrl = `${baseUrl}/robots.txt`;
  const pricingUrl = `${baseUrl}/pricing`;
  const careersUrl = `${baseUrl}/careers`;

  // Fetch homepage, robots.txt, pricing, and careers concurrently (each strictly 4s timeout)
  const [homeRes, robotsRes, pricingRes, careersRes] = await Promise.all([
    safeFetchText(homeUrl, MAX_HTML_BYTES, 'text/html,application/xhtml+xml,*/*;q=0.8', fetchImpl),
    safeFetchText(robotsUrl, 64 * 1024, 'text/plain,*/*;q=0.8', fetchImpl),
    safeFetchText(pricingUrl, MAX_HTML_BYTES, 'text/html,application/xhtml+xml,*/*;q=0.8', fetchImpl),
    safeFetchText(careersUrl, MAX_HTML_BYTES, 'text/html,application/xhtml+xml,*/*;q=0.8', fetchImpl),
  ]);

  const pagesFetched: string[] = [];
  if (homeRes.ok) pagesFetched.push(homeUrl);
  else fetchNotes.push(`Homepage unavailable (${homeRes.error ?? 'blocked'}).`);

  if (robotsRes.ok) pagesFetched.push(robotsUrl);
  if (pricingRes.ok) pagesFetched.push(pricingUrl);
  if (careersRes.ok) pagesFetched.push(careersUrl);

  const combinedHtml = [homeRes.text, pricingRes.text, careersRes.text].filter(Boolean).join('\n');

  if (!homeRes.ok && !pricingRes.ok && !careersRes.ok) {
    fetchNotes.push('Live site unreachable or bot-challenged. Falling back cleanly to structured CRM intelligence.');
    const fallbackStack = inferCrmFallbackStack(company, observations);
    const hiringObs = observations.filter((o) =>
      /hiring|careers|revops|sales|recruit/i.test(`${o.signal_code} ${o.verbatim_quote}`),
    );
    return {
      domain: safeDomain,
      target_url: homeUrl,
      recon_mode: 'crm_fallback',
      pulled_at: nowStr,
      hero: {
        title: `${company.name} (${company.industry})`,
        description:
          observations[0]?.verbatim_quote ??
          `${company.name} operates in ${company.industry} (${company.country_code}, ${company.employee_band}).`,
        h1: company.name,
      },
      company_type: inferCompanyType(company, '', fallbackStack),
      detected_stack: fallbackStack,
      linked_tools: [],
      schema_types: [],
      pricing: {
        pricing_visible: false,
        pricing_url: null,
        detected_prices: [],
        detected_tiers: ['Enterprise'],
        has_free_trial: false,
        has_enterprise_cta: true,
        billing_model: 'sales_led',
      },
      ai_crawler_policy: parseAiCrawlerPolicy(robotsRes.ok ? robotsRes.text : null),
      ats: {
        board: null,
        total_open_roles: hiringObs.length,
        new_last_30_days: hiringObs.length,
        gtm_relevant_count: hiringObs.length,
        by_function: hiringObs.length > 0 ? { sales: hiringObs.length } : {},
        top_locations: {},
        tools_mentioned_in_jobs: [],
        sample_roles: hiringObs.slice(0, 5).map((o) => ({
          title: o.signal_code.replace(/_/g, ' '),
          department: 'Revenue Operations',
          function_group: 'sales',
          location: company.country_code,
          posted: o.observed_at.slice(0, 10),
          url: o.evidence_url,
          is_gtm_relevant: true,
        })),
        source: hiringObs.length > 0 ? 'crm_fallback' : 'none',
      },
      pages_fetched: pagesFetched,
      fetch_notes: fetchNotes,
    };
  }

  const stackDetection = detectStackFromHtml(combinedHtml, homeRes.ok ? homeRes.headers : undefined);
  const hero = homeRes.ok
    ? extractHeroFromHtml(homeRes.text)
    : {
        title: company.name,
        description: observations[0]?.verbatim_quote ?? `${company.name} (${company.industry})`,
        h1: company.name,
      };
  const schemaTypes = extractSchemaTypes(combinedHtml);
  const pricing = extractPricingSignals(
    pricingRes.ok ? pricingRes.text : combinedHtml,
    pricingRes.ok ? pricingUrl : null,
  );
  const aiCrawlerPolicy = parseAiCrawlerPolicy(robotsRes.ok ? robotsRes.text : null);

  // Detect public ATS board from careers page first, then homepage
  const board =
    (careersRes.ok ? detectAtsBoard(careersRes.text, safeDomain, careersUrl) : null) ??
    (homeRes.ok ? detectAtsBoard(homeRes.text, safeDomain, homeUrl) : null);

  let atsSignals: AtsHiringSignals = {
    board,
    total_open_roles: 0,
    new_last_30_days: 0,
    gtm_relevant_count: 0,
    by_function: {},
    top_locations: {},
    tools_mentioned_in_jobs: [],
    sample_roles: [],
    source: board ? 'html_link_only' : 'none',
  };

  if (board) {
    // Ensure the ATS tool itself is represented in detected_stack
    if (!stackDetection.installed.some((item) => item.tool === board.label)) {
      stackDetection.installed.push({
        tool: board.label,
        group: 'ats',
        evidence: 'link',
      });
    }
    const feedRes = await safeFetchText(
      board.feed_url,
      MAX_ATS_FEED_BYTES,
      'application/json',
      fetchImpl,
    );
    if (feedRes.ok && feedRes.text) {
      try {
        const parsed = JSON.parse(feedRes.text) as unknown;
        const postings = parseAtsFeedPayload(board.provider, parsed);
        const byFunction: Record<string, number> = {};
        const locations: Record<string, number> = {};
        const cutoff = new Date(Date.parse(nowStr) - 30 * 86_400_000).toISOString().slice(0, 10);
        let newLast30 = 0;
        let gtmRelevant = 0;

        for (const p of postings) {
          byFunction[p.function_group] = (byFunction[p.function_group] ?? 0) + 1;
          if (p.location) locations[p.location] = (locations[p.location] ?? 0) + 1;
          if (p.posted && p.posted >= cutoff) newLast30 += 1;
          if (p.is_gtm_relevant) gtmRelevant += 1;
        }

        const toolsMentioned = JOB_TOOL_NAMES.filter((tool) =>
          new RegExp(`\\b${tool.replace('.', '\\.')}\\b`, 'i').test(feedRes.text.slice(0, 200_000)),
        );

        const sortedRoles = [...postings].sort((a, b) => {
          if (a.is_gtm_relevant !== b.is_gtm_relevant) return a.is_gtm_relevant ? -1 : 1;
          return b.posted.localeCompare(a.posted);
        });

        atsSignals = {
          board,
          total_open_roles: postings.length,
          new_last_30_days: newLast30,
          gtm_relevant_count: gtmRelevant,
          by_function: Object.fromEntries(
            Object.entries(byFunction).sort((a, b) => b[1] - a[1]),
          ),
          top_locations: Object.fromEntries(
            Object.entries(locations)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 8),
          ),
          tools_mentioned_in_jobs: [...toolsMentioned],
          sample_roles: sortedRoles.slice(0, 10),
          source: 'live_feed',
        };
      } catch {
        fetchNotes.push(`Detected ${board.label} board (${board.token}), but feed JSON could not be parsed.`);
      }
    } else {
      fetchNotes.push(`Detected ${board.label} board (${board.token}), public feed unavailable (${feedRes.error ?? 'blocked'}).`);
    }
  } else {
    // Supplement hiring signals from CRM observations if no public ATS board link was found
    const hiringObs = observations.filter((o) =>
      /hiring|careers|revops|sales|recruit/i.test(`${o.signal_code} ${o.verbatim_quote}`),
    );
    if (hiringObs.length > 0) {
      atsSignals = {
        board: null,
        total_open_roles: hiringObs.length,
        new_last_30_days: hiringObs.length,
        gtm_relevant_count: hiringObs.length,
        by_function: { sales: hiringObs.length },
        top_locations: {},
        tools_mentioned_in_jobs: [],
        sample_roles: hiringObs.slice(0, 5).map((o) => ({
          title: o.signal_code.replace(/_/g, ' '),
          department: 'Revenue Operations',
          function_group: 'sales',
          location: company.country_code,
          posted: o.observed_at.slice(0, 10),
          url: o.evidence_url,
          is_gtm_relevant: true,
        })),
        source: 'crm_fallback',
      };
    }
  }

  return {
    domain: safeDomain,
    target_url: homeUrl,
    recon_mode: homeRes.ok ? 'live' : 'partial',
    pulled_at: nowStr,
    hero,
    company_type: inferCompanyType(company, combinedHtml, stackDetection.installed),
    detected_stack: stackDetection.installed,
    linked_tools: stackDetection.linked,
    schema_types: schemaTypes,
    pricing,
    ai_crawler_policy: aiCrawlerPolicy,
    ats: atsSignals,
    pages_fetched: pagesFetched,
    fetch_notes: fetchNotes,
  };
}

// ============================================================================
// Deterministic Buying-Committee Role Classifier
// ============================================================================

const SENIORITY_RULES: readonly [SeniorityLevel, number, RegExp][] = [
  [
    'C-Suite',
    0,
    /\b(?:ceo|cto|cfo|coo|cmo|cpo|cro|ciso|cio|cdo|chief|founder|co-founder|cofounder|president|managing director|general manager|partner|owner)\b/i,
  ],
  ['VP', 1, /\b(?:svp|evp|vp|vice president|head of|avp)\b/i],
  ['Director', 2, /\b(?:senior director|group director|executive director|director)\b/i],
  ['Manager', 3, /\b(?:senior manager|manager|team lead|lead|supervisor|principal|staff)\b/i],
  [
    'IC',
    4,
    /\b(?:engineer|developer|analyst|specialist|coordinator|designer|associate|consultant|architect|representative|executive|ae|sdr|bdr)\b/i,
  ],
];

const DEPARTMENT_RULES: readonly [DepartmentName, RegExp][] = [
  [
    'Security',
    /\b(?:ciso|security|infosec|cyber|trust & safety|appsec|secops|soc|information security|data protection|dpo)\b/i,
  ],
  [
    'Legal',
    /\b(?:legal|counsel|compliance|regulatory|privacy|risk|procurement|purchasing|vendor management|governance)\b/i,
  ],
  [
    'Finance',
    /\b(?:cfo|finance|financial|accounting|controller|treasurer|fp&a|audit|investor relations)\b/i,
  ],
  [
    'Revenue',
    /\b(?:cro|chief revenue|revenue|revops|sales|business development|account executive|enterprise sales|commercial|partnerships|alliances|bdr|sdr|gtm|go-to-market)\b/i,
  ],
  [
    'Engineering',
    /\b(?:cto|chief technology|chief technical|engineering|developer|software|devops|infrastructure|platform|architect|technical|frontend|backend|sre|it\b|information technology|systems|data)\b/i,
  ],
  ['Product', /\b(?:cpo|product|ux|ui|design)\b/i],
  [
    'Marketing',
    /\b(?:cmo|marketing|growth|brand|content|communications|demand gen|public relations|\bpr\b|field marketing)\b/i,
  ],
  [
    'Operations',
    /\b(?:coo|operations|ops|supply chain|logistics|chief of staff|strategy|people|human resources|\bhr\b|talent|customer success|support)\b/i,
  ],
  ['Executive', /\b(?:ceo|founder|co-founder|cofounder|president|managing director|general manager|owner)\b/i],
];

const BLOCKER_RE =
  /\b(?:ciso|security|infosec|legal|counsel|compliance|privacy|dpo|procurement|purchasing|risk|audit|vendor management)\b/i;

const ECONOMIC_BUYER_RE =
  /\b(?:ceo|cfo|coo|cro|chief executive|chief financial|chief operating|chief revenue|president|founder|co-founder|cofounder|managing director|general manager|partner|owner)\b/i;

const TECH_EVALUATOR_RE =
  /\b(?:cto|cio|chief technology|chief technical|chief information|architect|engineering|infrastructure|platform|devops|sre|solutions engineer|sales engineer|technical|principal|systems|information technology|\bit\b|data science|data engineering)\b/i;

const CHAMPION_RE =
  /\b(?:svp|evp|vp|vice president|head of|director|revops|revenue operations|commercial operations|sales operations|growth)\b/i;

export function classifyBuyingRole(rawTitle: string | null | undefined): BuyingRoleClassification {
  const title = (rawTitle ?? '').trim();

  let seniority: SeniorityLevel = 'IC';
  let seniorityRank = 4;
  for (const [level, rank, re] of SENIORITY_RULES) {
    if (re.test(title)) {
      seniority = level;
      seniorityRank = rank;
      break;
    }
  }

  let department: DepartmentName = 'Operations';
  for (const [dept, re] of DEPARTMENT_RULES) {
    if (re.test(title)) {
      department = dept;
      break;
    }
  }

  let buyingRole: BuyingRole;
  if (BLOCKER_RE.test(title)) {
    buyingRole = 'Blocker';
  } else if (ECONOMIC_BUYER_RE.test(title)) {
    buyingRole = 'Economic Buyer';
  } else if (TECH_EVALUATOR_RE.test(title)) {
    buyingRole = 'Technical Evaluator';
  } else if (CHAMPION_RE.test(title) || seniority === 'VP' || seniority === 'Director') {
    buyingRole = 'Champion';
  } else if (seniority === 'C-Suite') {
    buyingRole = 'Economic Buyer';
  } else if (seniority === 'Manager') {
    buyingRole = 'Technical Evaluator';
  } else {
    buyingRole = 'End User';
  }

  const isTopExec = /\b(?:ceo|chief executive|founder|co-founder|cofounder|president|managing director)\b/i.test(
    title,
  );
  const executiveSubrank = seniority === 'C-Suite' ? (isTopExec ? 0 : 1) : 2;

  return {
    seniority,
    department,
    buying_role: buyingRole,
    seniority_rank: seniorityRank,
    executive_subrank: executiveSubrank,
  };
}

// ============================================================================
// Deterministic BANT (4x25) + MEDDIC (%) + 5-Dimension Composite Scorer
// ============================================================================

function estimateHeadcountFromBand(band: string | null | undefined): number {
  const s = (band ?? '').trim();
  if (!s) return 0;
  const nums = [...s.matchAll(/\d+/g)].map((m) => Number(m[0]));
  if (nums.length === 0) return 0;
  if (nums.length === 1) return nums[0] ?? 0;
  return Math.round(((nums[0] ?? 0) + (nums[1] ?? 0)) / 2);
}

function clamp100(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function computeProspectGrade(score: number): { grade: ProspectGrade; label: string } {
  if (score >= 90) return { grade: 'A+', label: 'Hot Lead' };
  if (score >= 75) return { grade: 'A', label: 'Strong Prospect' };
  if (score >= 60) return { grade: 'B', label: 'Qualified Lead' };
  if (score >= 40) return { grade: 'C', label: 'Lukewarm' };
  return { grade: 'D', label: 'Poor Fit' };
}

export function scoreProspectAudit(opts: {
  company: CompanyRecord;
  contacts: readonly ContactRecord[];
  deals: readonly DealRecord[];
  observations: readonly ObservationRecord[];
  recon: CompanyReconResult;
  orgChartMapped?: boolean;
}): ProspectAuditResult {
  const { company, contacts, deals, observations, recon } = opts;
  const activeContacts = contacts.filter((c) => !c.hidden);
  const classifications = activeContacts.map((c) => {
    const customRole =
      c.custom_props &&
      typeof c.custom_props === 'object' &&
      typeof (c.custom_props as Record<string, unknown>).buying_role === 'string'
        ? ((c.custom_props as Record<string, unknown>).buying_role as BuyingRole)
        : null;
    const base = classifyBuyingRole(c.title);
    return {
      contact: c,
      ...base,
      buying_role: customRole ?? base.buying_role,
    };
  });

  const empCount = estimateHeadcountFromBand(company.employee_band);
  const activeDealMinor = deals.reduce((sum, d) => sum + (d.stage !== 'lost' ? d.amount_minor : 0), 0);
  const hasFundingObs = observations.some((o) =>
    /funding|series|expansion|raise|backed/i.test(`${o.signal_code} ${o.verbatim_quote}`),
  );
  const estimatedFundingUsd = hasFundingObs ? 25_000_000 : empCount >= 500 ? 50_000_000 : empCount >= 100 ? 10_000_000 : 0;

  // --- BANT: Budget (0-25) ---
  let budgetScore = 0;
  const budgetEvidence: string[] = [];
  if (estimatedFundingUsd >= 50_000_000) {
    budgetScore += 10;
    budgetEvidence.push('Enterprise scale headcount/capital profile (500+ org)');
  } else if (estimatedFundingUsd >= 10_000_000) {
    budgetScore += 8;
    budgetEvidence.push('Growth-stage expansion funding or mid-market budget signals');
  } else if (activeDealMinor >= 5_000_000) {
    budgetScore += 6;
    budgetEvidence.push(`Active pipeline opportunity sized at $${Math.round(activeDealMinor / 100).toLocaleString('en-US')}`);
  } else if (activeDealMinor > 0) {
    budgetScore += 4;
    budgetEvidence.push(`Active deal in pipeline ($${Math.round(activeDealMinor / 100).toLocaleString('en-US')})`);
  }

  if (empCount >= 500) {
    budgetScore += 5;
    budgetEvidence.push(`Headcount band ${company.employee_band}`);
  } else if (empCount >= 100) {
    budgetScore += 4;
    budgetEvidence.push(`Headcount band ${company.employee_band}`);
  } else if (empCount >= 50) {
    budgetScore += 3;
    budgetEvidence.push(`Headcount band ${company.employee_band}`);
  } else if (empCount > 0) {
    budgetScore += 2;
  }

  if (recon.pricing.pricing_visible) {
    budgetScore += 3;
    budgetEvidence.push(`Public pricing tiers detected (${recon.pricing.detected_tiers.join(', ') || 'live pricing'})`);
  }

  const paidTechCount = recon.detected_stack.filter((s) =>
    ['crm', 'payments', 'analytics', 'ads', 'booking', 'ats', 'testing', 'support'].includes(s.group),
  ).length;
  if (paidTechCount > 0) {
    budgetScore += Math.min(paidTechCount * 2, 7);
    budgetEvidence.push(
      `${paidTechCount} commercial stack tools detected (${recon.detected_stack
        .slice(0, 4)
        .map((s) => s.tool)
        .join(', ')})`,
    );
  }
  budgetScore = Math.min(25, budgetScore);

  // --- BANT: Authority (0-25) ---
  let authorityScore = 0;
  const authorityEvidence: string[] = [];
  const decisionMakers = classifications.filter(
    (c) => c.seniority === 'C-Suite' || c.seniority === 'VP' || c.seniority === 'Director',
  );
  const cSuite = classifications.filter((c) => c.seniority === 'C-Suite');
  const orgMapped = opts.orgChartMapped ?? activeContacts.length >= 2;

  if (decisionMakers.length >= 5) authorityScore += 10;
  else if (decisionMakers.length >= 3) authorityScore += 8;
  else if (decisionMakers.length >= 1) authorityScore += 5;

  if (decisionMakers.length > 0) {
    authorityEvidence.push(
      `${decisionMakers.length} senior stakeholder(s) mapped (${decisionMakers
        .slice(0, 3)
        .map((d) => `${d.contact.full_name} - ${d.contact.title}`)
        .join('; ')})`,
    );
  } else {
    authorityEvidence.push('No Director+ stakeholders mapped yet');
  }

  if (cSuite.length > 0) {
    authorityScore += 8;
    authorityEvidence.push(`C-Suite identified: ${cSuite.map((c) => c.contact.full_name).join(', ')}`);
  }
  if (orgMapped && activeContacts.length >= 2) {
    authorityScore += 7;
    authorityEvidence.push(`Reporting hierarchy mapped across ${activeContacts.length} contacts`);
  } else if (decisionMakers.length > 1) {
    authorityScore += 3;
  }
  authorityScore = Math.min(25, authorityScore);

  // --- BANT: Need (0-25) ---
  let needScore = 0;
  const needEvidence: string[] = [];
  const painObsCount = observations.length;
  if (painObsCount >= 5) needScore += 8;
  else if (painObsCount >= 3) needScore += 6;
  else if (painObsCount >= 1) needScore += 4;
  if (painObsCount > 0) {
    needEvidence.push(`${painObsCount} verified public research observation(s) logged`);
  }

  const hiringRelevant =
    recon.ats.gtm_relevant_count > 0 ||
    observations.some((o) => /hiring|revops|sales|outbound/i.test(`${o.signal_code} ${o.verbatim_quote}`));
  if (hiringRelevant) {
    needScore += 6;
    needEvidence.push(
      recon.ats.total_open_roles > 0
        ? `Active hiring detected (${recon.ats.total_open_roles} open roles, ${recon.ats.gtm_relevant_count} GTM/RevOps)`
        : 'Verified RevOps / commercial expansion hiring signal in CRM',
    );
  }

  const complianceOrMigrationSignal = observations.some((o) =>
    /compliance|gdpr|dora|audit|migration|governance|security/i.test(
      `${o.signal_code} ${o.verbatim_quote}`,
    ),
  );
  if (complianceOrMigrationSignal) {
    needScore += 6;
    needEvidence.push('Compliance, audit trail, or commercial platform governance need detected');
  }

  const stackGapSignal =
    recon.detected_stack.some((s) => s.group === 'crm' || s.group === 'ads') ||
    /fintech|insurtech|saas/i.test(company.industry);
  if (stackGapSignal) {
    needScore += 5;
    needEvidence.push('Regulated B2B growth motion matches verified outbound & approval governance');
  }
  needScore = Math.min(25, needScore);

  // --- BANT: Timeline (0-25) ---
  let timelineScore = 0;
  const timelineEvidence: string[] = [];
  if (hiringRelevant) {
    timelineScore += 7;
    timelineEvidence.push('Active hiring creates near-term onboarding and ramp window');
  }
  if (hasFundingObs) {
    timelineScore += 7;
    timelineEvidence.push('Recent expansion or funding milestone drives quarterly pipeline targets');
  }
  const advancedDeal = deals.find((d) =>
    ['meeting_booked', 'sql', 'proposal'].includes(d.stage.toLowerCase()),
  );
  const talkingDeal = deals.find((d) => d.stage.toLowerCase() === 'talking');
  if (advancedDeal) {
    timelineScore += 6;
    timelineEvidence.push(`Active deal "${advancedDeal.title}" already in ${advancedDeal.stage} stage`);
  } else if (talkingDeal) {
    timelineScore += 4;
    timelineEvidence.push(`Active deal "${talkingDeal.title}" in active conversation`);
  }
  const repliedContacts = activeContacts.filter((c) => Boolean(c.last_replied_at));
  if (repliedContacts.length >= 2) {
    timelineScore += 5;
    timelineEvidence.push(`${repliedContacts.length} stakeholders have actively replied`);
  } else if (repliedContacts.length === 1) {
    timelineScore += 3;
    timelineEvidence.push(`${repliedContacts[0]?.full_name ?? 'Stakeholder'} has replied recently`);
  } else if (recon.ats.new_last_30_days >= 3) {
    timelineScore += 4;
    timelineEvidence.push(`${recon.ats.new_last_30_days} roles posted in the last 30 days`);
  }
  timelineScore = Math.min(25, timelineScore);

  const bantTotal = budgetScore + authorityScore + needScore + timelineScore;

  // --- MEDDIC Completeness (0-100% per element) ---
  const pct = (checks: boolean[]): number =>
    Math.round((checks.filter(Boolean).length / checks.length) * 100);

  const metricsPct = pct([
    empCount > 0,
    activeDealMinor > 0 || hasFundingObs,
    observations.length > 0,
  ]);
  const economicBuyerPct = pct([
    classifications.some((c) => c.buying_role === 'Economic Buyer'),
    cSuite.length > 0,
    decisionMakers.some((d) => d.contact.email_status === 'verified'),
  ]);
  const decisionCriteriaPct = pct([
    recon.detected_stack.length > 0,
    complianceOrMigrationSignal || recon.pricing.pricing_visible,
    observations.length >= 1,
  ]);
  const decisionProcessPct = pct([
    orgMapped && activeContacts.length >= 2,
    classifications.some((c) => c.buying_role === 'Blocker' || c.buying_role === 'Technical Evaluator'),
    Boolean(advancedDeal),
  ]);
  const identifyPainPct = pct([
    observations.length >= 1,
    hiringRelevant,
    complianceOrMigrationSignal || recon.ats.total_open_roles > 0,
  ]);
  const championPct = pct([
    classifications.some((c) => c.buying_role === 'Champion'),
    repliedContacts.length > 0,
    activeContacts.some((c) => c.stage === 'meeting_booked' || c.stage === 'sql' || c.stage === 'proposal'),
  ]);

  const meddicOverall = Math.round(
    (metricsPct +
      economicBuyerPct +
      decisionCriteriaPct +
      decisionProcessPct +
      identifyPainPct +
      championPct) /
      6,
  );

  const meddic: MeddicCompleteness = {
    metrics: metricsPct,
    economic_buyer: economicBuyerPct,
    decision_criteria: decisionCriteriaPct,
    decision_process: decisionProcessPct,
    identify_pain: identifyPainPct,
    champion: championPct,
    overall: meddicOverall,
  };

  const meddicMeta: Array<{
    dimension: keyof Omit<MeddicCompleteness, 'overall'>;
    label: string;
    score: number;
    recommendation: string;
  }> = [
    {
      dimension: 'economic_buyer',
      label: 'Economic Buyer',
      score: economicBuyerPct,
      recommendation: `Map and engage a C-Suite budget owner (CRO, CFO, or CEO) at ${company.name} before proposal stage.`,
    },
    {
      dimension: 'decision_process',
      label: 'Decision Process',
      score: decisionProcessPct,
      recommendation: `Document procurement, InfoSec/GDPR review gates, and multi-thread a Technical Evaluator or Security stakeholder at ${company.name}.`,
    },
    {
      dimension: 'champion',
      label: 'Champion',
      score: championPct,
      recommendation: `Convert a VP/Head-level operational sponsor at ${company.name} into an internal Champion with an executive ROI brief.`,
    },
    {
      dimension: 'decision_criteria',
      label: 'Decision Criteria',
      score: decisionCriteriaPct,
      recommendation: `Confirm technical integration criteria against ${company.name}'s existing stack (${recon.detected_stack.slice(0, 3).map((s) => s.tool).join(', ') || 'CRM & compliance stack'}).`,
    },
    {
      dimension: 'identify_pain',
      label: 'Identify Pain',
      score: identifyPainPct,
      recommendation: `Capture 2+ verbatim public signals or discovery quotes quantifying ${company.name}'s current outbound or approval bottleneck.`,
    },
    {
      dimension: 'metrics',
      label: 'Metrics',
      score: metricsPct,
      recommendation: `Quantify baseline pipeline conversion, security sign-off cycle time, and annual ROI target with ${company.name}.`,
    },
  ];

  const sortedGaps = [...meddicMeta].sort((a, b) => a.score - b.score);
  const weakest = sortedGaps[0]!;
  const weakestGap: MeddicGapRecommendation = {
    dimension: weakest.dimension,
    label: weakest.label,
    completeness: weakest.score,
    recommendation: weakest.recommendation,
  };

  // --- 5-Dimension Composite Prospect Score ---
  // 1. Company Fit (0-100, weight 0.25)
  const icpIndustryMatch = /fintech|insurtech|saas|software|payments|banking|enterprise/i.test(
    company.industry,
  );
  const companyFitScore = clamp100(
    (icpIndustryMatch ? 28 : 16) +
      (empCount >= 200 ? 22 : empCount >= 50 ? 18 : 10) +
      Math.min(20, recon.detected_stack.length * 4 + (recon.recon_mode === 'live' ? 6 : 2)) +
      (hiringRelevant || hasFundingObs ? 18 : 8) +
      Math.round((company.fit_score / 100) * 12),
  );

  // 2. Contact Access (0-100, weight 0.20)
  const verifiedEmails = activeContacts.filter((c) => c.email_status === 'verified').length;
  const linkedinProfiles = activeContacts.filter((c) => Boolean(c.linkedin_url)).length;
  const contactAccessScore = clamp100(
    Math.min(35, decisionMakers.length * 14 + activeContacts.length * 5) +
      Math.min(25, verifiedEmails * 12) +
      Math.min(20, linkedinProfiles * 10) +
      (cSuite.length > 0 ? 15 : 0) +
      (repliedContacts.length > 0 ? 10 : 0),
  );

  // 3. Opportunity BANT (0-100, weight 0.20)
  const opportunityBantScore = bantTotal;

  // 4. Competitive Edge (0-100, weight 0.15)
  const knownVendorCount = recon.detected_stack.filter((s) =>
    ['crm', 'support', 'booking', 'analytics'].includes(s.group),
  ).length;
  const competitiveEdgeScore = clamp100(
    35 +
      Math.min(25, knownVendorCount * 8) +
      (complianceOrMigrationSignal ? 22 : 10) +
      (recon.ai_crawler_policy.policy === 'restricted' ? 8 : 4) +
      (icpIndustryMatch ? 10 : 4),
  );

  // 5. Outreach Readiness (0-100, weight 0.20)
  const outreachReadinessScore = clamp100(
    Math.min(30, observations.length * 12) +
      (hiringRelevant ? 20 : 6) +
      (verifiedEmails > 0 && linkedinProfiles > 0 ? 25 : verifiedEmails > 0 ? 18 : 5) +
      (recon.recon_mode === 'live' ? 15 : 8) +
      (activeContacts.length > 0 ? 10 : 0),
  );

  const compositeScore = clamp100(
    companyFitScore * 0.25 +
      contactAccessScore * 0.2 +
      opportunityBantScore * 0.2 +
      competitiveEdgeScore * 0.15 +
      outreachReadinessScore * 0.2,
  );

  const { grade, label: gradeLabel } = computeProspectGrade(compositeScore);

  const signalRichness = [
    recon.recon_mode === 'live',
    recon.detected_stack.length >= 2,
    activeContacts.length >= 1,
    verifiedEmails >= 1,
    observations.length >= 1,
    deals.length >= 1 || recon.ats.total_open_roles > 0,
  ].filter(Boolean).length;

  const confidence: ConfidenceLevel =
    signalRichness >= 5 ? 'high' : signalRichness >= 3 ? 'medium' : 'low';

  const dimensions: CompositeDimension[] = [
    {
      key: 'company_fit',
      label: 'Company Fit',
      score: companyFitScore,
      weight: 0.25,
      weighted_contribution: Math.round(companyFitScore * 0.25 * 10) / 10,
      summary: `${company.industry}, ${company.employee_band} team, ${recon.detected_stack.length} stack tools detected`,
    },
    {
      key: 'contact_access',
      label: 'Contact Access',
      score: contactAccessScore,
      weight: 0.2,
      weighted_contribution: Math.round(contactAccessScore * 0.2 * 10) / 10,
      summary: `${activeContacts.length} contact(s), ${decisionMakers.length} Director+, ${verifiedEmails} verified email(s)`,
    },
    {
      key: 'opportunity_bant',
      label: 'Opportunity (BANT)',
      score: opportunityBantScore,
      weight: 0.2,
      weighted_contribution: Math.round(opportunityBantScore * 0.2 * 10) / 10,
      summary: `B:${budgetScore} A:${authorityScore} N:${needScore} T:${timelineScore} (${bantTotal}/100)`,
    },
    {
      key: 'competitive_edge',
      label: 'Competitive Edge',
      score: competitiveEdgeScore,
      weight: 0.15,
      weighted_contribution: Math.round(competitiveEdgeScore * 0.15 * 10) / 10,
      summary:
        knownVendorCount > 0
          ? `${knownVendorCount} incumbent GTM tool(s) mapped with clear compliance differentiation`
          : 'Greenfield compliance & verified outbound positioning',
    },
    {
      key: 'outreach_readiness',
      label: 'Outreach Readiness',
      score: outreachReadinessScore,
      weight: 0.2,
      weighted_contribution: Math.round(outreachReadinessScore * 0.2 * 10) / 10,
      summary: `${observations.length} verified citation(s) ready for personalized multi-channel touches`,
    },
  ];

  const primaryContact = decisionMakers[0]?.contact ?? activeContacts[0] ?? null;
  const recommendedAction =
    grade === 'A+' || grade === 'A'
      ? `Prioritize multi-threaded outreach at ${company.name}. Close ${weakestGap.label} gap (${weakestGap.completeness}%) while scheduling executive discovery.`
      : grade === 'B'
        ? `Run targeted account play on ${company.name}. Strengthen ${weakestGap.label} (${weakestGap.completeness}%) and confirm decision timeline.`
        : grade === 'C'
          ? `Deepen account research on ${company.name} before heavy outreach. Fill ${weakestGap.label} (${weakestGap.completeness}%) and verify a Champion.`
          : `Place ${company.name} in low-touch trigger monitoring until hiring or expansion intent strengthens.`;

  const buyingSignals: string[] = [];
  if (recon.ats.total_open_roles > 0) {
    buyingSignals.push(
      `Public ${recon.ats.board?.label ?? 'ATS'} board lists ${recon.ats.total_open_roles} open role(s) (${recon.ats.gtm_relevant_count} GTM/RevOps).`,
    );
  }
  if (recon.detected_stack.length > 0) {
    buyingSignals.push(
      `Detected modern commercial stack: ${recon.detected_stack
        .slice(0, 6)
        .map((s) => s.tool)
        .join(', ')}.`,
    );
  }
  for (const obs of observations.slice(0, 3)) {
    buyingSignals.push(`${obs.signal_code.replace(/_/g, ' ')}: "${obs.verbatim_quote.slice(0, 140)}"`);
  }
  if (advancedDeal) {
    buyingSignals.push(
      `Active deal "${advancedDeal.title}" progressing in ${advancedDeal.stage} stage.`,
    );
  }

  const riskFlags: string[] = [];
  if (!classifications.some((c) => c.buying_role === 'Economic Buyer')) {
    riskFlags.push('Single-threaded risk: no Economic Buyer (C-Suite budget holder) mapped in CRM.');
  }
  if (!classifications.some((c) => c.buying_role === 'Technical Evaluator')) {
    riskFlags.push('No Technical Evaluator mapped to validate security and CRM integration.');
  }
  if (!classifications.some((c) => c.buying_role === 'Blocker')) {
    riskFlags.push('Security / Legal / Procurement gatekeeper not yet identified.');
  }
  if (recon.recon_mode === 'crm_fallback') {
    riskFlags.push('Live site fetch was blocked or unavailable; confirm public stack manually before technical call.');
  }
  if (activeContacts.length < 2) {
    riskFlags.push('Account has fewer than 2 active contacts; expand buying committee before proposal.');
  }

  return {
    company_id: company.id,
    company_name: company.name,
    composite_score: compositeScore,
    grade,
    grade_label: gradeLabel,
    confidence,
    dimensions,
    bant: {
      total: bantTotal,
      budget: { score: budgetScore, max: 25, evidence: budgetEvidence },
      authority: { score: authorityScore, max: 25, evidence: authorityEvidence },
      need: { score: needScore, max: 25, evidence: needEvidence },
      timeline: { score: timelineScore, max: 25, evidence: timelineEvidence },
    },
    meddic,
    weakest_meddic_gap: weakestGap,
    recommended_action: recommendedAction,
    action_horizons: {
      immediate_24_48h: [
        primaryContact
          ? `Send a verified research-backed note to ${primaryContact.full_name} (${primaryContact.title}) citing ${observations[0]?.signal_code.replace(/_/g, ' ') ?? 'live stack recon'}.`
          : `Identify and add a VP Revenue Operations or CRO contact for ${company.name} in Elephant CRM.`,
        weakestGap.recommendation,
        `Export the ${company.name} Org Workbook (.xlsx) and align internal deal team on buying-committee gaps.`,
      ],
      short_term_1_2w: [
        `Multi-thread across at least 3 roles (Economic Buyer, Champion, and Technical Evaluator) at ${company.name}.`,
        `Prepare a tailored ROI & GDPR/approval-governance walkthrough anchored to ${company.industry} compliance criteria.`,
        `Run Executive Meeting Prep prior to discovery or proposal review and rehearse top 5 objections.`,
      ],
      long_term_1_3m: [
        `Track ATS hiring velocity and stack changes on ${recon.domain ?? company.name} for quarterly expansion triggers.`,
        `Build an executive business case with mutual close plan and Elephant Sign order form milestones.`,
      ],
    },
    buying_signals: buyingSignals,
    risk_flags: riskFlags,
  };
}

// ============================================================================
// 10-Section Executive Meeting Prep & 15-Objection Matrix Generator
// ============================================================================

function formatMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amountMinor / 100);
  } catch {
    return `${Math.round(amountMinor / 100)} ${currency.toUpperCase()}`;
  }
}

export function buildFifteenObjectionMatrix(ctx: {
  companyName: string;
  industry: string;
  incumbentTools: string[];
  dealValueFormatted: string;
  missingRoles: string[];
}): ObjectionEntry[] {
  const incumbent = ctx.incumbentTools[0] ?? 'your current CRM/outbound stack';
  const secondTool = ctx.incumbentTools[1] ?? 'point sequencing tools';
  const missingRole = ctx.missingRoles[0] ?? 'Security & Finance stakeholders';

  return [
    {
      id: 'obj_price',
      objection: 'It is too expensive for our current quarter budget.',
      category: 'Price',
      frequency: 'Very Common',
      acknowledge: `I appreciate you being direct about budget pacing at ${ctx.companyName}.`,
      bridge: `Teams in ${ctx.industry} usually compare ${ctx.dealValueFormatted} against the cost of stalled enterprise reviews and unverified outbound rework. Elephant consolidates research citations, human approval hashes, and booking handoffs into one governed workflow that pays back within one closed enterprise deal.`,
      close: `Would it help to phase the rollout with a 30-day pilot team and pre-agreed ROI exit criteria before expanding seat count?`,
    },
    {
      id: 'obj_incumbent',
      objection: `We are already using ${incumbent} for this workflow.`,
      category: 'Competition',
      frequency: 'Very Common',
      acknowledge: `${incumbent} is a solid core system, and we never ask ${ctx.companyName} to rip out what already works.`,
      bridge: `Where teams hit friction alongside ${incumbent} and ${secondTool} is proving research provenance, enforcing human-in-the-loop SHA-256 send approvals, and mapping buying-committee gaps across EU/UK compliance rules. Elephant sits cleanly alongside your existing stack.`,
      close: `Could we spend 15 minutes mapping the exact handoff gaps around ${incumbent} so you can benchmark the lift side by side?`,
    },
    {
      id: 'obj_timing',
      objection: 'Now is not the right time; revisit us next quarter.',
      category: 'Timing',
      frequency: 'Very Common',
      acknowledge: `Timing matters, especially when your team is balancing active ${ctx.industry} targets.`,
      bridge: `Most enterprise teams need 3 to 4 weeks for InfoSec, GDPR, and RevOps alignment anyway. Starting lightweight technical validation now means ${ctx.companyName} launches on Day 1 of next quarter instead of slipping another 60 days.`,
      close: `If we handle security pre-review asynchronously this month, could we pencil in a 20-minute scoping check before quarter close?`,
    },
    {
      id: 'obj_authority',
      objection: 'I need to align internally with leadership and procurement first.',
      category: 'Authority',
      frequency: 'Very Common',
      acknowledge: `A commercial governance decision at ${ctx.companyName} should absolutely involve the full buying committee.`,
      bridge: `We noticed ${missingRole} is not yet in the loop. I can prepare a one-page executive summary covering ROI, GDPR erasure tombstones, and deployment effort tailored specifically for their questions.`,
      close: `Who else should review that one-pager, and can we schedule a crisp 20-minute joint briefing with them next week?`,
    },
    {
      id: 'obj_send_info',
      objection: 'Just send me a deck or some information by email.',
      category: 'Brush-off',
      frequency: 'Very Common',
      acknowledge: `Happy to send a concise brief you can share internally.`,
      bridge: `Rather than sending a generic brochure, I want to tailor it directly to ${ctx.companyName}'s ${ctx.industry} workflow and current stack so it actually saves your team time.`,
      close: `What is the single most important metric you want that brief to address, and can we hold 10 minutes on Thursday to react to it together?`,
    },
    {
      id: 'obj_past_experience',
      objection: 'We tried an AI sales tool before and it damaged brand trust.',
      category: 'Past Experience',
      frequency: 'Common',
      acknowledge: `That frustration makes complete sense. Automated spam blasts are the fastest way to burn executive credibility in ${ctx.industry}.`,
      bridge: `That exact failure mode is why Elephant is built around strict anti-hallucination verbatim citations, humanizer lint gates, and cryptographic approval hashes. Zero messages ever go out without explicit human sign-off.`,
      close: `Would reviewing our approval ledger and human-only send guardrails in a live walkthrough address the root cause of what went wrong before?`,
    },
    {
      id: 'obj_build_inhouse',
      objection: 'Our engineering team can build this workflow in-house.',
      category: 'Build vs. Buy',
      frequency: 'Common',
      acknowledge: `${ctx.companyName} clearly has strong engineering talent, and building internal glue scripts is always an option.`,
      bridge: `The hidden cost is rarely the initial prototype. It is maintaining deliverability guardrails, GDPR suppression tombstones, org-chart intelligence, Rain playbook routing, and audit chains every month instead of shipping core ${ctx.industry} product features.`,
      close: `Would a transparent build-versus-buy TCO comparison help your VP Engineering and RevOps weigh engineering opportunity cost?`,
    },
    {
      id: 'obj_contract_lockin',
      objection: 'We are locked into an annual vendor contract right now.',
      category: 'Timing / Lock-in',
      frequency: 'Common',
      acknowledge: `Nobody wants to pay twice for overlapping licenses.`,
      bridge: `We regularly structure parallel ramp credits or deferred billing start dates so ${ctx.companyName} can validate workflows cleanly 60 days ahead of renewal without double spend.`,
      close: `When does your current agreement renew, and should we align a structured evaluation window 90 days prior?`,
    },
    {
      id: 'obj_differentiation',
      objection: 'How is Elephant actually different from standard sales engagement platforms?',
      category: 'Differentiation',
      frequency: 'Common',
      acknowledge: `Fair question. On the surface, many GTM tools promise faster outreach.`,
      bridge: `Three architectural differences stand out for regulated ${ctx.industry} teams: verified source-linked account observations, tamper-evident SHA-256 approval and audit chains, and deterministic buying-committee + BANT/MEDDIC intelligence in one workspace.`,
      close: `Which of those three capabilities would move the needle fastest for your team this quarter?`,
    },
    {
      id: 'obj_bandwidth',
      objection: 'We do not have the RevOps bandwidth to implement a new platform.',
      category: 'Resources',
      frequency: 'Common',
      acknowledge: `Implementation drag is a real risk when RevOps is already stretched thin.`,
      bridge: `Elephant deploys with zero-code workspace onboarding, Rain pre-built vertical playbooks, and automated account recon. Most teams go live in under 5 business days with fewer than 3 hours of internal RevOps effort.`,
      close: `If I walk you through our 5-day onboarding checklist, can we confirm whether it fits inside your team's current sprint capacity?`,
    },
    {
      id: 'obj_roi_proof',
      objection: 'How do we know this will actually produce qualified pipeline?',
      category: 'Risk / Trust',
      frequency: 'Common',
      acknowledge: `You should hold every commercial investment to measurable pipeline proof.`,
      bridge: `We baseline reply quality, multi-threading coverage, and security review turnaround on Day 1, and track every verified send and booking inside Elephant's audit telemetry so impact is verifiable rather than anecdotal.`,
      close: `If we define 3 concrete 30-day pilot KPIs together today, would that give ${ctx.companyName} the confidence to test it?`,
    },
    {
      id: 'obj_vendor_trust',
      objection: 'We need enterprise-grade security, GDPR, and compliance assurances.',
      category: 'Trust / Compliance',
      frequency: 'Common',
      acknowledge: `Security and GDPR compliance are non-negotiable for ${ctx.industry} companies.`,
      bridge: `Elephant enforces tenant-isolated D1 storage, hash-chained immutable audit logs, one-click GDPR erasure with suppression tombstones, SSRF-hardened recon, and zero unscoped automated sends.`,
      close: `Can I share our security architecture brief with your InfoSec or Legal lead this week so we clear vendor risk early?`,
    },
    {
      id: 'obj_status_quo',
      objection: 'Our current process is working well enough right now.',
      category: 'Status Quo',
      frequency: 'Common',
      acknowledge: `If your current commercial engine is hitting plan cleanly, you should protect what works.`,
      bridge: `Out of curiosity, as ${ctx.companyName} scales multi-country enterprise deals, where does rep prep time or single-threaded deal slippage hurt most? Even a 15% lift in multi-threading coverage compounds fast at enterprise ACVs.`,
      close: `Would a 15-minute benchmark on your top 5 target accounts be useful, with zero obligation to change anything else?`,
    },
    {
      id: 'obj_demo_first',
      objection: 'Can we skip discovery and just see a product demo first?',
      category: 'Process',
      frequency: 'Common',
      acknowledge: `Absolutely, seeing the live workflow makes everything concrete right away.`,
      bridge: `To avoid a generic click-through, if you share the top 2 friction points at ${ctx.companyName}, I will tailor a 15-minute live walkthrough around your actual buying committee and compliance flow.`,
      close: `Does Tuesday or Thursday work better, and who from RevOps or Sales leadership should join?`,
    },
    {
      id: 'obj_stall',
      objection: 'Let me think about it and get back to you.',
      category: 'Stall',
      frequency: 'Very Common',
      acknowledge: `Of course, taking space to weigh a commercial change makes total sense.`,
      bridge: `Usually when teams pause here, it comes down to either proving ROI to finance, clearing security review, or confirming internal bandwidth. Knowing which one is top of mind helps me send the right proof.`,
      close: `Which of those feels like the biggest open question, and can we hold a 10-minute check-in next Wednesday so momentum does not drop?`,
    },
  ];
}

function attendeeFocusAndStyle(role: BuyingRole, department: DepartmentName): {
  focus: string;
  concern: string;
  style: string;
} {
  switch (role) {
    case 'Economic Buyer':
      return {
        focus: 'Pipeline velocity, CAC payback, predictable enterprise expansion, and brand protection.',
        concern: 'Unproven ROI, long payback window, or commercial disruption during quarter close.',
        style: 'Executive, metric-driven, concise bottom-line framing.',
      };
    case 'Champion':
      return {
        focus: `Operational efficiency in ${department}, rep productivity, and repeatable multi-threaded execution.`,
        concern: 'Heavy RevOps onboarding lift or low rep adoption.',
        style: 'Pragmatic, workflow-oriented, proof through live product examples.',
      };
    case 'Technical Evaluator':
      return {
        focus: 'Architecture cleanliness, CRM/data hygiene, API reliability, and deterministic scoring.',
        concern: 'Black-box AI hallucinations, brittle integrations, or security surface area.',
        style: 'Detail-oriented, technical transparency, clear architecture docs.',
      };
    case 'Blocker':
      return {
        focus: 'GDPR compliance, data residency, immutable audit logs, approval controls, and vendor risk.',
        concern: 'Unsupervised automated sends, PII leakage, or missing erasure guarantees.',
        style: 'Evidence-first, policy-aligned, zero hand-waving.',
      };
    default:
      return {
        focus: 'Day-to-day ease of use, research time saved per account, and cleaner call preparation.',
        concern: 'Extra manual CRM data entry or noisy alerts.',
        style: 'Hands-on, workflow-focused, concrete time-saving demonstrations.',
      };
  }
}

export async function generateDealMeetingPrep(opts: {
  deal: DealRecord;
  company: CompanyRecord | null;
  contacts: readonly ContactRecord[];
  observations: readonly ObservationRecord[];
  activities: readonly ActivityRecord[];
  recon: CompanyReconResult | null;
  audit: ProspectAuditResult | null;
  buyingCommitteeCoverageScore: number;
  missingCommitteeRoles: string[];
  nowStr: string;
  workersAi?: WorkersAiRunner | undefined;
}): Promise<DealMeetingPrep> {
  const {
    deal,
    company,
    contacts,
    observations,
    activities,
    recon,
    audit,
    buyingCommitteeCoverageScore,
    missingCommitteeRoles,
    nowStr,
    workersAi,
  } = opts;

  const companyName = company?.name ?? deal.title.split(' ')[0] ?? 'Target Account';
  const industry = company?.industry ?? 'B2B Technology';
  const domain = company?.primary_domain ?? recon?.domain ?? null;
  const countryCode = company?.country_code ?? 'US';
  const employeeBand = company?.employee_band ?? 'Unknown';
  const fitScore = company?.fit_score ?? audit?.composite_score ?? 75;
  const dealValueFormatted = formatMoney(deal.amount_minor, deal.currency);
  const stackNames = (recon?.detected_stack ?? []).map((s) => s.tool);

  const activeContacts = contacts.filter((c) => !c.hidden);
  const attendees: MeetingPrepAttendee[] = activeContacts.map((ct) => {
    const classified = classifyBuyingRole(ct.title);
    const customRole =
      ct.custom_props &&
      typeof ct.custom_props === 'object' &&
      typeof (ct.custom_props as Record<string, unknown>).buying_role === 'string'
        ? ((ct.custom_props as Record<string, unknown>).buying_role as BuyingRole)
        : null;
    const role = customRole ?? classified.buying_role;
    const guidance = attendeeFocusAndStyle(role, classified.department);
    return {
      contact_id: ct.id,
      full_name: ct.full_name,
      title: ct.title,
      email: ct.primary_email ?? null,
      seniority: classified.seniority,
      department: classified.department,
      buying_role: role,
      focus_area: guidance.focus,
      likely_concern: guidance.concern,
      communication_style: guidance.style,
    };
  });

  const primaryAttendee =
    attendees.find((a) => a.contact_id === deal.primary_contact_id) ?? attendees[0] ?? null;

  const painPoints = [
    ...observations.slice(0, 3).map((o) => `${o.signal_code.replace(/_/g, ' ')}: ${o.verbatim_quote}`),
  ];
  if (painPoints.length === 0) {
    painPoints.push(
      `Scaling multi-threaded enterprise pipeline in ${industry} without sacrificing compliance or research accuracy.`,
      `Maintaining human-approved outbound governance and auditable buying-committee visibility.`,
    );
  }

  const triggerEvents: string[] = [];
  if (recon && recon.ats.total_open_roles > 0) {
    triggerEvents.push(
      `Active hiring on ${recon.ats.board?.label ?? 'careers'}: ${recon.ats.total_open_roles} open roles (${recon.ats.gtm_relevant_count} GTM/RevOps).`,
    );
  }
  for (const obs of observations.slice(0, 3)) {
    triggerEvents.push(`Verified observation (${obs.observed_at.slice(0, 10)}): ${obs.signal_code.replace(/_/g, ' ')}`);
  }
  if (activities.length > 0) {
    const latest = activities[0];
    if (latest) {
      triggerEvents.push(`Recent CRM touch (${latest.kind}): ${latest.summary.slice(0, 120)}`);
    }
  }
  if (triggerEvents.length === 0) {
    triggerEvents.push(`Active opportunity "${deal.title}" currently in ${deal.stage} stage.`);
  }

  const allObjections = buildFifteenObjectionMatrix({
    companyName,
    industry,
    incumbentTools: stackNames,
    dealValueFormatted,
    missingRoles: missingCommitteeRoles,
  });

  // Pick top 5 most deal-relevant objections
  const preferredIds = [
    stackNames.length > 0 ? 'obj_incumbent' : 'obj_differentiation',
    'obj_vendor_trust',
    'obj_price',
    missingCommitteeRoles.length > 0 ? 'obj_authority' : 'obj_bandwidth',
    deal.stage === 'proposal' || deal.stage === 'sql' ? 'obj_timing' : 'obj_past_experience',
  ];
  const topObjections: ObjectionEntry[] = [];
  for (const id of preferredIds) {
    const match = allObjections.find((o) => o.id === id);
    if (match && !topObjections.some((t) => t.id === match.id)) {
      topObjections.push(match);
    }
  }
  for (const obj of allObjections) {
    if (topObjections.length >= 5) break;
    if (!topObjections.some((t) => t.id === obj.id)) topObjections.push(obj);
  }

  const weakestGap: MeddicGapRecommendation = audit?.weakest_meddic_gap ?? {
    dimension: 'decision_process',
    label: 'Decision Process',
    completeness: 33,
    recommendation: `Validate procurement, GDPR/InfoSec sign-off criteria, and executive sponsor involvement at ${companyName}.`,
  };

  const gapsToValidate: string[] = [];
  if (audit) {
    const entries: Array<[string, number]> = [
      ['Metrics', audit.meddic.metrics],
      ['Economic Buyer', audit.meddic.economic_buyer],
      ['Decision Criteria', audit.meddic.decision_criteria],
      ['Decision Process', audit.meddic.decision_process],
      ['Identify Pain', audit.meddic.identify_pain],
      ['Champion', audit.meddic.champion],
    ];
    for (const [label, score] of entries) {
      if (score < 70) {
        gapsToValidate.push(`${label} (${score}% complete): confirm owner and concrete evidence on this call.`);
      }
    }
  }
  if (gapsToValidate.length === 0) {
    gapsToValidate.push(
      'Confirm final sign-off sequence, target go-live date, and mutual success criteria.',
    );
  }

  const talkingPoints = [
    {
      step: '01',
      title: 'Grounded Opener',
      script: `Thank you for making time. We tracked ${companyName}'s recent ${observations[0]?.signal_code.replace(/_/g, ' ') ?? `${industry} expansion`}${recon?.ats.total_open_roles ? ` alongside ${recon.ats.total_open_roles} open roles` : ''}, and wanted to align on how your team governs enterprise pipeline quality.`,
    },
    {
      step: '02',
      title: 'Situation Validation',
      script: `From our public stack review${stackNames.length > 0 ? ` (${stackNames.slice(0, 4).join(', ')})` : ''}, it looks like ${companyName} runs a high-trust ${industry} motion. Where do research verification and multi-threading slow down your reps most today?`,
    },
    {
      step: '03',
      title: 'Pain Amplification',
      script: `When enterprise deals depend on a single contact or manual compliance checks, deals often stall in ${deal.stage === 'proposal' ? 'legal and procurement' : 'late-stage discovery'}. How many weeks are currently added to your sales cycle by review friction?`,
    },
    {
      step: '04',
      title: 'Elephant Value Bridge',
      script: `Elephant unifies live account recon, deterministic buying-committee mapping, verbatim source citations, and cryptographic human send approvals so ${industry} teams scale outbound without brand or GDPR risk.`,
    },
    {
      step: '05',
      title: 'Mutual Next Step',
      script: `If this aligns with your ${deal.stage} priorities, our logical next move is closing the ${weakestGap.label} gap and locking a 30-day technical validation with ${missingCommitteeRoles[0] ?? 'your broader revenue team'}.`,
    },
  ];

  const discoveryQuestions: MeetingPrepDiscoveryQuestion[] = [
    {
      category: 'Situation',
      question: `How does ${companyName} currently map buying committees and verify account research before reps launch executive outreach?`,
      intent: 'Baseline current workflow and manual prep hours.',
    },
    {
      category: 'Situation',
      question: `Which tools in your current stack${stackNames.length > 0 ? ` (such as ${stackNames.slice(0, 2).join(' and ')})` : ''} are core systems of record vs. areas where gaps still exist?`,
      intent: 'Confirm integration surface and incumbent stickiness.',
    },
    {
      category: 'Problem',
      question: `Where do deals above ${dealValueFormatted} most often stall today: initial executive access, technical validation, or compliance sign-off?`,
      intent: 'Pinpoint primary revenue bottleneck.',
    },
    {
      category: 'Problem',
      question: `How do you enforce brand accuracy and GDPR/audit traceability when reps use AI-assisted drafting across regions?`,
      intent: 'Surface governance and hallucination pain.',
    },
    {
      category: 'Implication',
      question: `If multi-threading coverage and research governance stay manual over the next two quarters, what is the revenue impact on your ${industry} targets?`,
      intent: 'Quantify cost of inaction for Economic Buyer.',
    },
    {
      category: 'Need-Payoff',
      question: `If your team had verified citations, live org-chart coverage alerts, and one-click approval hashes in one workspace, what metric would improve first?`,
      intent: 'Co-author ROI success criteria.',
    },
    {
      category: 'Decision Process',
      question: `Beyond today's group, who owns final budget sign-off and InfoSec/legal review for a ${dealValueFormatted} commercial platform?`,
      intent: `Close ${weakestGap.label} and map missing committee roles.`,
    },
    {
      category: 'Decision Process',
      question: `Working backwards from your target go-live date, what milestones need to happen between today and signature?`,
      intent: 'Establish mutual close plan and concrete timeline.',
    },
  ];

  const landmines = [
    {
      landmine:
        stackNames.length > 0
          ? `Incumbent loyalty to ${stackNames[0]} or existing CRM automations.`
          : 'Perception that this requires a heavy CRM rip-and-replace.',
      trap_to_avoid: 'Never disparage their existing stack or promise unrealistic zero-effort migrations.',
      reframe:
        'Position Elephant as an intelligence, approval-governance, and buying-committee layer that strengthens their existing systems.',
    },
    {
      landmine: `Late-stage InfoSec, GDPR, or Procurement blocker in ${industry}.`,
      trap_to_avoid: 'Waiting until verbal agreement to share security architecture and GDPR erasure documentation.',
      reframe:
        'Proactively invite Security/Legal early with Elephant audit-chain, tenant isolation, and one-click erasure proof.',
    },
    {
      landmine:
        missingCommitteeRoles.length > 0
          ? `Single-threading risk: missing ${missingCommitteeRoles.join(', ')}.`
          : 'Champion priority shift during quarter-end crunch.',
      trap_to_avoid: 'Relying on verbal enthusiasm from one contact without written Economic Buyer alignment.',
      reframe:
        'Co-create a shareable executive brief and ask directly for a 15-minute alignment call with the budget holder.',
    },
  ];

  const successMetrics = [
    `Validate top 2 operational pain points at ${companyName} and attach a concrete business metric.`,
    `Confirm ${weakestGap.label} owner and uncover all InfoSec / Legal / Procurement gates.`,
    `Verify buying-committee coverage (currently ${buyingCommitteeCoverageScore}%) and get an introduction to ${missingCommitteeRoles[0] ?? 'executive sponsor'}.`,
    `Agree on a dated next milestone (technical walkthrough, pilot scope, or mutual close plan) before ending the call.`,
  ];

  let executiveSummary = `${companyName} (${industry}, ${employeeBand}, ${countryCode}) carries a ${audit?.grade ?? 'A'} prospect grade (${fitScore}/100 fit) with active deal "${deal.title}" valued at ${dealValueFormatted} in ${deal.stage} stage. Buying-committee coverage sits at ${buyingCommitteeCoverageScore}% with ${attendees.length} mapped contact(s); primary priority for this call is closing the ${weakestGap.label} gap.`;
  let modelUsed = 'deterministic-elephant-prep-v1';

  // Optional Workers AI polish with strict 5s timeout & deterministic fallback
  if (workersAi) {
    let aiTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        aiTimer = setTimeout(() => reject(new Error('meeting_prep_ai_timeout')), 5000);
      });
      const aiRes = (await Promise.race([
        workersAi.run('@cf/meta/llama-3.1-8b-instruct-fast', {
          messages: [
            {
              role: 'system',
              content:
                'Write a crisp 2-sentence executive meeting prep summary for a B2B sales leader. No em dashes, no filler, strictly factual from the provided context.',
            },
            {
              role: 'user',
              content: `Company: ${companyName} (${industry}, ${employeeBand}). Deal: ${deal.title} (${dealValueFormatted}, stage: ${deal.stage}). Coverage: ${buyingCommitteeCoverageScore}%. Weakest MEDDIC gap: ${weakestGap.label} (${weakestGap.completeness}%). Detected stack: ${stackNames.slice(0, 5).join(', ') || 'none'}.`,
            },
          ],
          max_tokens: 140,
        }),
        timeoutPromise,
      ])) as { response?: unknown } | null;

      if (aiRes && typeof aiRes.response === 'string' && aiRes.response.trim().length > 30) {
        executiveSummary = aiRes.response.replace(/\u2014/g, ' - ').replace(/\s+/g, ' ').trim();
        modelUsed = '@cf/meta/llama-3.1-8b-instruct-fast';
      }
    } catch {
      // Deterministic summary already prepared above
    } finally {
      if (aiTimer !== undefined) clearTimeout(aiTimer);
    }
  }

  return {
    generated_at: nowStr,
    model_used: modelUsed,
    deal_id: deal.id,
    deal_title: deal.title,
    deal_stage: deal.stage,
    deal_value_formatted: dealValueFormatted,
    cheat_sheet: {
      company: `${companyName} | ${industry} | ${employeeBand}`,
      primary_contact: primaryAttendee
        ? `${primaryAttendee.full_name} (${primaryAttendee.title}, ${primaryAttendee.buying_role})`
        : 'Unassigned (map primary sponsor on call)',
      top_pain: painPoints[0] ?? 'Enterprise outbound governance and multi-threading speed',
      our_edge: 'Verified source-cited research + SHA-256 human approvals + deterministic buying-committee intel',
      goal: `Advance "${deal.title}" past ${deal.stage} and close ${weakestGap.label} gap`,
      must_ask: discoveryQuestions[6]?.question ?? discoveryQuestions[0]!.question,
      landmine: landmines[0]!.landmine,
      next_step: `Lock dated validation session with ${missingCommitteeRoles[0] ?? 'full buying committee'}`,
    },
    section_1_company_snapshot: {
      name: companyName,
      domain,
      industry,
      country_code: countryCode,
      employee_band: employeeBand,
      fit_score: fitScore,
      prospect_grade: audit?.grade ?? (fitScore >= 85 ? 'A' : 'B'),
      detected_stack: stackNames,
      hiring_summary:
        recon && recon.ats.total_open_roles > 0
          ? `${recon.ats.total_open_roles} open roles via ${recon.ats.board?.label ?? 'public ATS'} (${recon.ats.gtm_relevant_count} GTM/RevOps)`
          : 'No live ATS feed attached; monitor careers page for GTM expansion roles',
      executive_summary: executiveSummary,
    },
    section_2_buying_committee: {
      attendees,
      coverage_score: buyingCommitteeCoverageScore,
      missing_roles: missingCommitteeRoles,
    },
    section_3_bant_meddic_gaps: {
      bant_total: audit?.bant.total ?? 68,
      meddic_overall: audit?.meddic.overall ?? 56,
      weakest_gap: weakestGap,
      gaps_to_validate: gapsToValidate,
    },
    section_4_business_situation: {
      current_state: `${companyName} operates in ${industry} (${employeeBand} team, ${countryCode})${stackNames.length > 0 ? ` running ${stackNames.slice(0, 5).join(', ')}` : ''}. Deal "${deal.title}" (${dealValueFormatted}) is currently at the ${deal.stage} stage with ${activities.length} logged timeline touch(es).`,
      pain_points: painPoints,
      business_impact: `Each month of single-threaded deal slippage or manual compliance review delays ${dealValueFormatted} in expansion impact and consumes senior RevOps/AE cycles.`,
      trigger_events: triggerEvents,
    },
    section_5_talking_points: talkingPoints,
    section_6_discovery_questions: discoveryQuestions,
    section_7_top_objections: topObjections,
    section_8_competitive_landmines: landmines,
    section_9_success_metrics: successMetrics,
    section_10_next_steps: {
      strong_interest: `Schedule a 30-minute technical & InfoSec walkthrough with ${missingCommitteeRoles[0] ?? 'broader stakeholders'} within 5 business days and issue a mutual close plan.`,
      moderate_interest: `Send the tailored ${companyName} ROI & compliance one-pager within 24 hours and confirm a 15-minute review slot next week.`,
      needs_more_info: `Deliver requested stack integration or GDPR audit-chain documentation within 24 hours with a calendar hold to confirm answers.`,
      not_a_fit: `Close cleanly, document disqualification rationale in Elephant CRM, and set a 90-day hiring/trigger watch.`,
    },
    all_objections_matrix: allObjections,
  };
}
