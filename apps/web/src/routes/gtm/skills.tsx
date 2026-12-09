import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CachedSkillRecord,
  RouteSkillsHttpResponse,
  SkillSummary,
  WasmEvalResponse,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  Calculator,
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  FlaskConical,
  Layers,
  Plus,
  MessageSquareText,
  RefreshCw,
  Route,
  Save,
  Search,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { LinkedInSkillsStudio } from '@/components/gtm/LinkedInSkillsStudio';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  gtmV2Fetch,
  useCreateGtmSkillExperiment,
  useGtmRainRoyalties,
  useGtmSkillExperiments,
  useGtmSkillsCatalog,
  useRouteGtmSkills,
  useSyncRainSkills,
  useUploadGtmSkill,
  useWasmEvalSkill,
} from '@/lib/gtm-v2';

const STARTER_SKILL_MD = `---
skill_id: local/exec-trigger-opener
version: 1.0.0
author: Revenue Ops
category: outbound_opener
channels: [email, linkedin]
---

# Executive Trigger Opener

Open with one researched insight and close with a single Booking link question.
`;

const SKILL_CATEGORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'outbound', label: 'Outbound' },
  { id: 'cro_copy', label: 'CRO & Copy' },
  { id: 'offers_pricing', label: 'Offers & Pricing' },
  { id: 'linkedin_content', label: 'LinkedIn Skills (12)' },
  { id: 'sales_workflows', label: 'Sales Workflows' },
  { id: 'ai_seo_growth', label: 'AI-SEO & Growth' },
] as const;

type SkillCategoryFilterId = (typeof SKILL_CATEGORY_FILTERS)[number]['id'];

interface MarketingContextPersona {
  role: string;
  cares_about: string;
  challenge: string;
  promised_value: string;
}

interface MarketingContextObjection {
  objection: string;
  response: string;
}

interface MarketingContextLearning {
  date: string;
  learning: string;
  evidence: string;
  applies_to: string;
  status: 'active' | 'watch' | 'retired';
}

interface ProductMarketingContextRecord {
  tenant_id: string;
  version: number;
  product_overview: {
    one_liner: string;
    description: string;
    category: string;
    business_model: string;
  };
  icp: {
    target_companies: string;
    decision_makers: string;
    primary_use_case: string;
    jobs_to_be_done: string[];
  };
  personas: MarketingContextPersona[];
  pains: {
    core_problem: string;
    alternative_gaps: string[];
    cost_of_inaction: string;
    emotional_tension: string;
  };
  differentiation: {
    key_differentiators: string[];
    mechanism: string;
    competitive_alternatives: string[];
  };
  proof_points: {
    metrics: string[];
    customer_evidence: string[];
    trust_controls: string[];
  };
  objections: MarketingContextObjection[];
  anti_personas: string[];
  brand_voice: {
    attributes: string[];
    tone_notes: string;
    terms_to_use: string[];
    terms_to_avoid: string[];
  };
  verbatim_buyer_language: {
    problem_phrases: string[];
    solution_phrases: string[];
  };
  learnings: MarketingContextLearning[];
  changelog: Array<{
    version: number;
    date: string;
    summary: string;
  }>;
  updated_at: string;
  updated_by: string;
}

interface AbCalculatorResult {
  baseline_rate: number;
  target_rate: number;
  min_detectable_effect_rel: number;
  mde_absolute_delta: number;
  variants: number;
  confidence: number;
  power: number;
  alpha_adjusted: number;
  z_alpha: number;
  z_power: number;
  sample_per_arm: number;
  total_sample: number;
  daily_visitors: number;
  estimated_days: number;
  recommended_min_days: number;
  feasibility: 'feasible' | 'extended_duration' | 'underpowered_traffic';
  peeking_warning: string;
  ice: {
    impact: number;
    confidence: number;
    ease: number;
    score: number;
    priority_tier: 'p1_ship_now' | 'p2_queue_next' | 'p3_backlog';
  };
}

interface InspectedSkill {
  skill_id: string;
  version: string;
  author_name: string;
  category: string;
  kind: string;
  source: string;
  royalty_bps: number;
  sha256: string;
  ed25519_signature?: string;
  kill_switch_revoked?: boolean;
  markdown_body?: string;
  industries: string[];
  personas: string[];
  channels: string[];
  regions: string[];
  languages: string[];
}

function formatMicrocentsUsd(microcents: number): string {
  return `$${(microcents / 100_000_000).toFixed(4)}`;
}

function linesToArray(raw: string): string[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function arrayToLines(items: readonly string[]): string {
  return items.join('\n');
}

const PLAYBOOK_WORD_MAP: Record<string, string> = {
  icp: 'ICP',
  linkedin: 'LinkedIn',
  fintech: 'FinTech',
  saas: 'SaaS',
  ai: 'AI',
  b2b: 'B2B',
  roi: 'ROI',
  crm: 'CRM',
  gtm: 'GTM',
  emea: 'EMEA',
  abm: 'ABM',
  sdr: 'SDR',
  cro: 'CRO',
  vp: 'VP',
  revops: 'RevOps',
  meddpicc: 'MEDDPICC',
  meddic: 'MEDDIC',
  bant: 'BANT',
  spin: 'SPIN',
  gdpr: 'GDPR',
  wasm: 'Sandbox',
  seo: 'SEO',
  geo: 'GEO',
  jsonld: 'JSON-LD',
  llms: 'LLMs',
  txt: 'txt',
  ab: 'A/B',
  ice: 'ICE',
};

const PLAYBOOK_CATEGORY_LABELS: Record<string, string> = {
  account_research: 'Account Research',
  email_framework: 'Email Framework',
  outbound_opener: 'Email Framework',
  icp_offer: 'ICP & Offer',
  linkedin_etiquette: 'LinkedIn Etiquette',
  linkedin_content: 'LinkedIn Content',
  objection_handling: 'Objection Handling',
  vertical_playbook: 'Vertical Playbook',
  sales_methodology: 'Sales Methodology',
  sales_workflows: 'Sales Workflows',
  prospecting: 'Prospecting',
  signals: 'Buying Signals',
  scoring: 'Lead Scoring',
  cro_landing: 'CRO & Landing Pages',
  copywriting: 'Copywriting & Editing',
  offers_pricing: 'Offers & Pricing',
  ai_seo: 'AI-SEO & Schema',
  growth_experiments: 'Growth & Experiments',
};

function formatPlaybookTitle(skillId: string): string {
  const withoutVersion = skillId.split('@')[0]?.split('#')[0] ?? skillId;
  const slug = withoutVersion
    .replace(/^rain\.(?:elephant|cro|copy|offers|pricing|seo|linkedin|sales|growth)\./i, '')
    .replace(/^(?:rain|local|elephant)\//i, '')
    .replace(/^.*\./, '');
  const words = slug
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower in PLAYBOOK_WORD_MAP) return PLAYBOOK_WORD_MAP[lower]!;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  return words.length > 0 ? words.join(' ') : skillId;
}

function formatPlaybookKind(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  if (normalized === 'declarative_markdown' || normalized === 'markdown') {
    return 'Playbook Guide';
  }
  if (normalized === 'wasm_module' || normalized === 'wasm_executable' || normalized === 'wasm') {
    return 'Scoring Engine';
  }
  return kind
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function formatAuthorShare(bps: number): string {
  const pct = Number((bps / 100).toFixed(2));
  return `${pct}% author share`;
}

function formatPlaybookCategory(category: string): string {
  const key = category.trim().toLowerCase();
  if (key in PLAYBOOK_CATEGORY_LABELS) return PLAYBOOK_CATEGORY_LABELS[key]!;
  return category
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower in PLAYBOOK_WORD_MAP) return PLAYBOOK_WORD_MAP[lower]!;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function formatPlaybookSource(source: string): string {
  const key = source.trim().toLowerCase();
  if (key === 'rain') return 'Rain Verified';
  if (key === 'local' || key === 'workspace') return 'Workspace';
  return source.charAt(0).toUpperCase() + source.slice(1);
}

function formatChannelLabel(channel: string): string {
  const key = channel.trim().toLowerCase();
  if (key === 'linkedin') return 'LinkedIn';
  if (key === 'email') return 'Email';
  if (key === 'landing_page') return 'Landing Page';
  return channel
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function readStringArray(obj: Record<string, unknown>, key: string): string[] {
  const val = obj[key];
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function parseRoutingJson(raw: unknown): {
  industries: string[];
  personas: string[];
  channels: string[];
  regions: string[];
  languages: string[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { industries: [], personas: [], channels: [], regions: [], languages: [] };
  }
  const rec = raw as Record<string, unknown>;
  return {
    industries: readStringArray(rec, 'industries'),
    personas: readStringArray(rec, 'personas'),
    channels: readStringArray(rec, 'channels'),
    regions: readStringArray(rec, 'regions'),
    languages: readStringArray(rec, 'languages'),
  };
}

function matchesCategoryFilter(
  filterId: SkillCategoryFilterId,
  category: string,
  skillId: string,
): boolean {
  if (filterId === 'all') return true;
  const cat = category.toLowerCase();
  const sid = skillId.toLowerCase();
  switch (filterId) {
    case 'outbound':
      return (
        cat === 'prospecting' ||
        cat === 'signals' ||
        cat === 'account_research' ||
        cat === 'email_framework' ||
        cat === 'outbound_opener' ||
        cat === 'vertical_playbook' ||
        /cold-opener|prospect|email-framework|buying-signals|account-research|fintech-vertical|wasm-signal/.test(
          sid,
        )
      );
    case 'cro_copy':
      return (
        cat === 'cro_landing' ||
        cat === 'copywriting' ||
        sid.startsWith('rain.cro.') ||
        sid.startsWith('rain.copy.')
      );
    case 'offers_pricing':
      return (
        cat === 'offers_pricing' ||
        cat === 'icp_offer' ||
        sid.startsWith('rain.offers.') ||
        sid.startsWith('rain.pricing.') ||
        /icp-offer/.test(sid)
      );
    case 'linkedin_content':
      return (
        cat === 'linkedin_content' ||
        cat === 'linkedin_etiquette' ||
        sid.startsWith('rain.linkedin.') ||
        /linkedin/.test(sid)
      );
    case 'sales_workflows':
      return (
        cat === 'sales_workflows' ||
        cat === 'sales_methodology' ||
        cat === 'objection_handling' ||
        sid.startsWith('rain.sales.') ||
        /objection|meddpicc|meddic|bant|proposal/.test(sid)
      );
    case 'ai_seo_growth':
      return (
        cat === 'ai_seo' ||
        cat === 'growth_experiments' ||
        cat === 'scoring' ||
        sid.startsWith('rain.seo.') ||
        sid.startsWith('rain.growth.')
      );
    default:
      return true;
  }
}

export default function GtmSkillsPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('catalog');

  const catalog = useGtmSkillsCatalog({ include_revoked: true });
  const experiments = useGtmSkillExperiments();
  const royalties = useGtmRainRoyalties();

  const syncRain = useSyncRainSkills();
  const uploadSkill = useUploadGtmSkill();
  const wasmEval = useWasmEvalSkill();
  const routeSkills = useRouteGtmSkills();
  const createExperiment = useCreateGtmSkillExperiment();

  // Brand Context lazy query & save mutation
  const brandContextEnabled = activeTab === 'brand-context';
  const brandContextQuery = useQuery({
    queryKey: ['gtm-v2', 'workspace', 'marketing-context'],
    queryFn: ({ signal }) =>
      gtmV2Fetch<ProductMarketingContextRecord>('/workspace/marketing-context', { signal }),
    enabled: brandContextEnabled,
    retry: false,
  });
  const saveBrandContext = useMutation({
    mutationFn: (
      payload: Partial<ProductMarketingContextRecord> & { changelog_note?: string },
    ) =>
      gtmV2Fetch<ProductMarketingContextRecord>('/workspace/marketing-context', {
        method: 'PUT',
        body: payload,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['gtm-v2', 'workspace', 'marketing-context'], updated);
    },
  });

  // Brand Context editor draft fields
  const [ctxDraft, setCtxDraft] = useState<ProductMarketingContextRecord | null>(null);
  const [ctxChangelogNote, setCtxChangelogNote] = useState('');
  const [newLearningText, setNewLearningText] = useState('');
  const [newLearningEvidence, setNewLearningEvidence] = useState('');
  const [newLearningApplies, setNewLearningApplies] = useState('email, landing pages');

  useEffect(() => {
    if (brandContextQuery.data && !ctxDraft) {
      setCtxDraft(brandContextQuery.data);
    }
  }, [brandContextQuery.data, ctxDraft]);

  // Statistical A/B & ICE Calculator state
  const [abBaselinePct, setAbBaselinePct] = useState('4.0');
  const [abMdeRelPct, setAbMdeRelPct] = useState('20');
  const [abDailyVisitors, setAbDailyVisitors] = useState('600');
  const [abVariants, setAbVariants] = useState('2');
  const [abConfidencePct, setAbConfidencePct] = useState('95');
  const [abPowerPct, setAbPowerPct] = useState('80');
  const [iceImpact, setIceImpact] = useState('8');
  const [iceConfidence, setIceConfidence] = useState('7');
  const [iceEase, setIceEase] = useState('8');
  const [abResult, setAbResult] = useState<AbCalculatorResult | null>(null);

  const runAbCalc = useMutation({
    mutationFn: (payload: {
      baseline_rate: number;
      min_detectable_effect_rel: number;
      daily_visitors: number;
      variants: number;
      confidence: number;
      power: number;
      impact: number;
      confidence_ice: number;
      ease: number;
    }) =>
      gtmV2Fetch<AbCalculatorResult>('/skills/ab-calculator', {
        method: 'POST',
        body: payload,
      }),
  });

  // Category filter, search & playbook drawer state
  const [categoryFilter, setCategoryFilter] = useState<SkillCategoryFilterId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectedSkill, setInspectedSkill] = useState<InspectedSkill | null>(null);

  // Upload SKILL.md state
  const [skillMarkdown, setSkillMarkdown] = useState(STARTER_SKILL_MD);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadIndustries, setUploadIndustries] = useState('fintech,saas');
  const [uploadPersonas, setUploadPersonas] = useState('vp_sales,cro');

  // WASM sandbox evaluator state
  const [wasmSkillId, setWasmSkillId] = useState('rain.elephant.wasm-signal-scorer');
  const [wasmVersion, setWasmVersion] = useState('1.0.0');
  const [wasmInputScore, setWasmInputScore] = useState('72');
  const [wasmResult, setWasmResult] = useState<WasmEvalResponse | null>(null);

  // Router tester state
  const [routeIndustry, setRouteIndustry] = useState('fintech');
  const [routePersona, setRoutePersona] = useState('vp_sales');
  const [routeChannel, setRouteChannel] = useState('email');
  const [routeRegion, setRouteRegion] = useState('EMEA');
  const [routeResult, setRouteResult] = useState<RouteSkillsHttpResponse | null>(null);

  // Experiment creation state
  const [expName, setExpName] = useState('');
  const [expSegment, setExpSegment] = useState('emea_fintech_vp');
  const [expControlId, setExpControlId] = useState('rain.elephant.concise-email-framework');
  const [expControlVer, setExpControlVer] = useState('1.0.0');
  const [expTreatId, setExpTreatId] = useState('rain.elephant.linkedin-human-etiquette');
  const [expTreatVer, setExpTreatVer] = useState('1.0.0');
  const [expMinSample, setExpMinSample] = useState('100');

  const cachedSkills = catalog.data?.cached_skills ?? [];
  const rainCatalog = catalog.data?.rain_catalog ?? [];
  const experimentList = experiments.data ?? [];
  const royaltyList = royalties.data ?? [];

  const rainById = useMemo(() => {
    const map = new Map<string, SkillSummary>();
    for (const item of rainCatalog) map.set(item.skill_id, item);
    return map;
  }, [rainCatalog]);

  const cachedById = useMemo(() => {
    const map = new Map<string, CachedSkillRecord>();
    for (const item of cachedSkills) map.set(item.skill_id, item);
    return map;
  }, [cachedSkills]);

  const distinctCategoryCount = useMemo(() => {
    const set = new Set<string>();
    for (const s of cachedSkills) if (s.category) set.add(s.category);
    for (const r of rainCatalog) if (r.category) set.add(r.category);
    return set.size;
  }, [cachedSkills, rainCatalog]);

  const verifiedSignaturesCount = useMemo(
    () => cachedSkills.filter((s) => !s.kill_switch_revoked && Boolean(s.ed25519_signature)).length,
    [cachedSkills],
  );

  const totalRealRoyaltyMicrocents = useMemo(
    () => royaltyList.reduce((acc, row) => acc + row.real_royalty_microcents, 0),
    [royaltyList],
  );

  const totalRealSendEvents = useMemo(
    () => royaltyList.reduce((acc, row) => acc + row.real_send_events, 0),
    [royaltyList],
  );

  const filteredCachedSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cachedSkills.filter((skill) => {
      if (!matchesCategoryFilter(categoryFilter, skill.category, skill.skill_id)) return false;
      if (!q) return true;
      return (
        skill.skill_id.toLowerCase().includes(q) ||
        formatPlaybookTitle(skill.skill_id).toLowerCase().includes(q) ||
        skill.author_name.toLowerCase().includes(q) ||
        formatPlaybookCategory(skill.category).toLowerCase().includes(q)
      );
    });
  }, [cachedSkills, categoryFilter, searchQuery]);

  const filteredRainCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rainCatalog.filter((item) => {
      if (!matchesCategoryFilter(categoryFilter, item.category, item.skill_id)) return false;
      if (!q) return true;
      return (
        item.skill_id.toLowerCase().includes(q) ||
        formatPlaybookTitle(item.skill_id).toLowerCase().includes(q) ||
        item.author_name.toLowerCase().includes(q) ||
        formatPlaybookCategory(item.category).toLowerCase().includes(q)
      );
    });
  }, [rainCatalog, categoryFilter, searchQuery]);

  function openCachedSkillDrawer(skill: CachedSkillRecord) {
    const routing = parseRoutingJson(skill.routing_json);
    const linked = rainById.get(skill.skill_id);
    setInspectedSkill({
      skill_id: skill.skill_id,
      version: skill.version,
      author_name: skill.author_name,
      category: skill.category,
      kind: skill.kind,
      source: skill.source,
      royalty_bps: skill.royalty_bps,
      sha256: skill.sha256,
      ed25519_signature: skill.ed25519_signature,
      kill_switch_revoked: skill.kill_switch_revoked,
      markdown_body: skill.markdown_body,
      industries: routing.industries.length > 0 ? routing.industries : (linked?.industries ?? []),
      personas: routing.personas.length > 0 ? routing.personas : (linked?.personas ?? []),
      channels: routing.channels.length > 0 ? routing.channels : (linked?.channels ?? []),
      regions: routing.regions.length > 0 ? routing.regions : (linked?.regions ?? []),
      languages: routing.languages.length > 0 ? routing.languages : (linked?.languages ?? []),
    });
  }

  function openRainSkillDrawer(item: SkillSummary) {
    const cached = cachedById.get(item.skill_id);
    setInspectedSkill({
      skill_id: item.skill_id,
      version: item.latest_version,
      author_name: item.author_name,
      category: item.category,
      kind: item.kind,
      source: 'rain',
      royalty_bps: item.royalty_bps,
      sha256: item.sha256,
      ...(cached?.ed25519_signature ? { ed25519_signature: cached.ed25519_signature } : {}),
      ...(cached ? { kill_switch_revoked: cached.kill_switch_revoked } : {}),
      ...(cached?.markdown_body ? { markdown_body: cached.markdown_body } : {}),
      industries: item.industries,
      personas: item.personas,
      channels: item.channels,
      regions: item.regions,
      languages: item.languages,
    });
  }

  async function handleSyncRain() {
    try {
      const res = await syncRain.mutateAsync();
      toast.success({
        title: `Synced ${res.synced_count} Rain skill(s)`,
        description: `Verified Ed25519 key ${res.verified_key_id}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Rain sync failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUploadSkill() {
    setUploadError(null);
    if (!skillMarkdown.trim()) return;
    try {
      const created = await uploadSkill.mutateAsync({
        skill_markdown: skillMarkdown,
        industries: uploadIndustries
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        personas: uploadPersonas
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      toast.success({
        title: `Uploaded ${created.skill_id}@${created.version}`,
        description: 'Passed static prompt-injection and security linter.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Skill linter rejected upload.';
      setUploadError(msg);
      toast.error({ title: 'Skill upload blocked by linter', description: msg });
    }
  }

  async function handleWasmEval() {
    try {
      const res = await wasmEval.mutateAsync({
        skill_id: wasmSkillId.trim() || null,
        version: wasmVersion.trim() || null,
        input_score: Number(wasmInputScore) || 0,
      });
      setWasmResult(res);
    } catch (err) {
      toast.error({
        title: 'WASM evaluation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRouteSkills() {
    try {
      const res = await routeSkills.mutateAsync({
        industry: routeIndustry.trim() || null,
        persona: routePersona.trim() || null,
        channel: routeChannel.trim() || null,
        region: routeRegion.trim() || null,
        limit: 5,
      });
      setRouteResult(res);
    } catch (err) {
      toast.error({
        title: 'Skill routing failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateExperiment() {
    if (!expName.trim()) return;
    try {
      await createExperiment.mutateAsync({
        name: expName.trim(),
        segment_key: expSegment.trim() || 'default',
        control_skill_id: expControlId.trim(),
        control_version: expControlVer.trim(),
        treatment_skill_id: expTreatId.trim(),
        treatment_version: expTreatVer.trim(),
        min_sample_per_arm: Math.max(100, Number(expMinSample) || 100),
      });
      setExpName('');
      toast.success({ title: 'Skill A/B experiment created' });
    } catch (err) {
      toast.error({
        title: 'Could not create experiment',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const categoryCounts = useMemo(() => {
    const counts: Record<SkillCategoryFilterId, number> = {
      all: cachedSkills.length,
      outbound: 0,
      cro_copy: 0,
      offers_pricing: 0,
      linkedin_content: 0,
      sales_workflows: 0,
      ai_seo_growth: 0,
    };
    for (const skill of cachedSkills) {
      for (const cat of SKILL_CATEGORY_FILTERS) {
        if (cat.id === 'all') continue;
        if (matchesCategoryFilter(cat.id, skill.category, skill.skill_id)) {
          counts[cat.id] += 1;
        }
      }
    }
    return counts;
  }, [cachedSkills]);

  async function handleSaveBrandContext() {
    if (!ctxDraft || saveBrandContext.isPending) return;
    try {
      const updated = await saveBrandContext.mutateAsync({
        ...ctxDraft,
        changelog_note: ctxChangelogNote.trim() || 'Updated Rain workspace Brand Context',
      });
      setCtxDraft(updated);
      setCtxChangelogNote('');
      toast.success({
        title: `Saved Brand Context (v${updated.version})`,
        description: 'All Rain playbooks, landing pages, and Advisory Council runs now read this version.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not save Brand Context',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function handleAddBrandLearning() {
    if (!ctxDraft || !newLearningText.trim()) return;
    const today = new Date().toISOString().slice(0, 10);
    setCtxDraft({
      ...ctxDraft,
      learnings: [
        {
          date: today,
          learning: newLearningText.trim(),
          evidence: newLearningEvidence.trim() || 'Observed in live campaign cohort',
          applies_to: newLearningApplies.trim() || 'all channels',
          status: 'active',
        },
        ...ctxDraft.learnings,
      ],
    });
    setNewLearningText('');
    setNewLearningEvidence('');
  }

  async function handleComputeAbSample() {
    const basePct = Number(abBaselinePct);
    const liftPct = Number(abMdeRelPct);
    const visitors = Number(abDailyVisitors);
    if (!Number.isFinite(basePct) || basePct <= 0 || basePct >= 100) {
      toast.error({ title: 'Baseline conversion rate must be between 0.1% and 99%' });
      return;
    }
    if (!Number.isFinite(liftPct) || liftPct <= 0) {
      toast.error({ title: 'Minimum detectable lift (%) must be positive' });
      return;
    }
    if (!Number.isFinite(visitors) || visitors < 1) {
      toast.error({ title: 'Daily visitors / contacts must be at least 1' });
      return;
    }
    try {
      const res = await runAbCalc.mutateAsync({
        baseline_rate: basePct / 100,
        min_detectable_effect_rel: liftPct / 100,
        daily_visitors: Math.round(visitors),
        variants: Math.max(2, Math.round(Number(abVariants) || 2)),
        confidence: Math.max(80, Math.min(99.9, Number(abConfidencePct) || 95)) / 100,
        power: Math.max(50, Math.min(99, Number(abPowerPct) || 80)) / 100,
        impact: Math.max(1, Math.min(10, Math.round(Number(iceImpact) || 7))),
        confidence_ice: Math.max(1, Math.min(10, Math.round(Number(iceConfidence) || 7))),
        ease: Math.max(1, Math.min(10, Math.round(Number(iceEase) || 7))),
      });
      setAbResult(res);
    } catch (err) {
      toast.error({
        title: 'A/B calculation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const renderRoyaltyLedgerPanel = () => (
    <section className="studio-panel overflow-hidden">
      <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
        <div>
          <h2 className="inline-flex items-center gap-1.5">
            <Coins className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Rain Royalty Ledger
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Peer-reviewed attribution ledger separating real outbound sends from zero-cost dry runs.
          </p>
        </div>
        <span className="studio-pill">
          <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
          Real sends separated from Dry-run
        </span>
      </div>

      {royaltyList.length === 0 ? (
        <p className="p-5 text-xs text-muted-foreground">No skill royalty events recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="studio-tbl">
            <thead>
              <tr>
                <th>Skill</th>
                <th>Real Send Events</th>
                <th>Real Royalty Accrued</th>
                <th>Dry-run Simulated Events</th>
                <th>Simulated Royalty ($0 billed)</th>
              </tr>
            </thead>
            <tbody>
              {royaltyList.map((row) => (
                <tr key={`${row.skill_id}@${row.skill_version}`}>
                  <td className="font-mono font-medium text-heading">
                    {row.skill_id}@{row.skill_version}
                  </td>
                  <td className="font-mono tabular-nums text-success-text">
                    {row.real_send_events}
                  </td>
                  <td className="font-mono font-semibold tabular-nums text-success-text">
                    {formatMicrocentsUsd(row.real_royalty_microcents)}
                  </td>
                  <td className="font-mono tabular-nums text-muted-foreground">
                    {row.simulated_events}
                  </td>
                  <td className="font-mono tabular-nums text-muted-foreground">
                    {formatMicrocentsUsd(row.simulated_royalty_microcents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Rain Playbooks"
        description="Reusable outreach, CRO, copy, pricing, AI-SEO, and enterprise sales playbooks grounded in your shared Brand Context."
        actions={
          <Button size="sm" loading={syncRain.isPending} onClick={() => void handleSyncRain()}>
            <RefreshCw aria-hidden="true" />
            Sync Rain Playbooks
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={[catalog.error, experiments.error, royalties.error]} />

      {/* Connected 4-Column Hairline Stat Strip */}
      <section aria-label="Rain Playbooks summary" className="studio-stats">
        <article className="studio-stat">
          <p className="studio-stat-k">
            <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Playbooks Installed</span>
          </p>
          <p className="studio-stat-v">{cachedSkills.length}</p>
          <p className="studio-stat-d">
            {rainCatalog.length} verified release(s) in Rain catalog
          </p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Categories</span>
          </p>
          <p className="studio-stat-v">{distinctCategoryCount}</p>
          <p className="studio-stat-d">
            {SKILL_CATEGORY_FILTERS.length - 1} GTM domains · Brand Context grounded
          </p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Verified Signatures</span>
            </p>
            <span className="studio-pill">
              <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
              Ed25519
            </span>
          </div>
          <p className="studio-stat-v">{verifiedSignaturesCount}</p>
          <p className="studio-stat-d">Cryptographically pinned SHA-256 digests</p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Coins className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Attributed Royalties</span>
          </p>
          <p className="studio-stat-v">{formatMicrocentsUsd(totalRealRoyaltyMicrocents)}</p>
          <p className="studio-stat-d">
            {totalRealSendEvents} real send events · $0 dry-run billed
          </p>
        </article>
      </section>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="studio-seg flex h-auto w-full flex-wrap gap-0.5 p-0.5 sm:w-fit">
          <TabsTrigger value="catalog">
            <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
            Catalog ({cachedSkills.length || rainCatalog.length})
          </TabsTrigger>
          <TabsTrigger value="linkedin-studio">
            <MessageSquareText className="mr-1.5 size-3.5" aria-hidden="true" />
            LinkedIn Skills Studio
          </TabsTrigger>
          <TabsTrigger value="brand-context">
            <BookMarked className="mr-1.5 size-3.5" aria-hidden="true" />
            Brand Context
          </TabsTrigger>
          <TabsTrigger value="upload">
            <Upload className="mr-1.5 size-3.5" aria-hidden="true" />
            Add Playbook
          </TabsTrigger>
          <TabsTrigger value="testers">
            <Cpu className="mr-1.5 size-3.5" aria-hidden="true" />
            Test &amp; Preview
          </TabsTrigger>
          <TabsTrigger value="experiments">
            <FlaskConical className="mr-1.5 size-3.5" aria-hidden="true" />
            A/B Significance &amp; Experiments &amp; Royalties
          </TabsTrigger>
          <TabsTrigger value="royalties">
            <Coins className="mr-1.5 size-3.5" aria-hidden="true" />
            Royalty Ledger
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Playbook Catalog */}
        <TabsContent value="catalog" className="space-y-5">
          {/* Search Bar + Category Segmented Strip */}
          <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Filter playbooks by category"
            >
              {SKILL_CATEGORY_FILTERS.map((cat) => {
                const active = categoryFilter === cat.id;
                const count = categoryCounts[cat.id];
                const isLinkedInChip = cat.id === 'linkedin_content';
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryFilter(cat.id)}
                    className={cn(
                      'studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium transition-colors',
                      active
                        ? isLinkedInChip
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border-strong bg-surface-subtle text-heading'
                        : isLinkedInChip
                          ? 'border-primary/35 bg-success-soft/55 text-success-text hover:border-primary/60 hover:bg-success-soft'
                          : 'border-transparent text-muted-foreground hover:bg-surface-subtle/60 hover:text-foreground',
                    )}
                  >
                    {isLinkedInChip ? (
                      <span
                        className={cn(
                          'studio-pill-dot',
                          active ? 'bg-pousse' : 'bg-primary',
                        )}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span>{cat.label}</span>
                    <span
                      className={cn(
                        'font-mono text-[10.5px] tabular-nums',
                        active && isLinkedInChip
                          ? 'text-primary-foreground/85'
                          : 'text-muted-foreground',
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {categoryFilter === 'linkedin_content' ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('linkedin-studio')}
                  className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  <MessageSquareText className="size-3.5" aria-hidden="true" />
                  <span>Open LinkedIn Skills Studio</span>
                </button>
              ) : null}
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search playbooks"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search playbooks, authors..."
                  className="h-8 w-full rounded-[6px] border border-input bg-background pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
                />
              </div>
            </div>
          </div>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-heading">
                Installed Playbooks ({filteredCachedSkills.length})
              </h2>
              <span className="font-mono text-[11px] text-muted-foreground">
                Click any playbook card to inspect instructions and routing rules
              </span>
            </div>
            {filteredCachedSkills.length === 0 ? (
              <EmptyState
                icon={Sparkles}
                title={
                  categoryFilter === 'all' && !searchQuery.trim()
                    ? 'No playbooks installed yet'
                    : 'No installed playbooks match your filters'
                }
                description={
                  categoryFilter === 'all' && !searchQuery.trim()
                    ? 'Click Sync Rain Playbooks or add a custom playbook to get started.'
                    : 'Clear your search query or choose another category above.'
                }
                className="py-8"
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filteredCachedSkills.map((skill, idx) => (
                  <article
                    key={skill.id}
                    onClick={() => openCachedSkillDrawer(skill)}
                    className="flex min-w-0 cursor-pointer flex-col justify-between gap-3 rounded-[10px] border border-border bg-card p-4 transition-colors hover:border-border-strong hover:bg-surface-subtle/35"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          #{String(idx + 1).padStart(2, '0')} · v{skill.version}
                        </span>
                        {skill.kill_switch_revoked ? (
                          <span className="studio-pill border-danger/30 bg-danger-soft text-danger">
                            <span className="studio-pill-dot bg-[var(--studio-red)]" aria-hidden="true" />
                            Revoked
                          </span>
                        ) : (
                          <span className="studio-pill">
                            <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                            Verified
                          </span>
                        )}
                      </div>

                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCachedSkillDrawer(skill);
                          }}
                          className="group block w-full text-left"
                        >
                          <span className="block text-[14px] font-semibold leading-snug text-heading group-hover:underline">
                            {formatPlaybookTitle(skill.skill_id)}
                          </span>
                          <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                            {skill.skill_id}
                          </span>
                        </button>
                        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="text-foreground">by {skill.author_name}</span>
                          <span>·</span>
                          <span>{formatPlaybookCategory(skill.category)}</span>
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <span className="studio-pill">{formatPlaybookKind(skill.kind)}</span>
                        <span className="studio-pill" title={`${skill.royalty_bps} bps`}>
                          {formatAuthorShare(skill.royalty_bps)}
                        </span>
                        <span className="studio-pill">{formatPlaybookSource(skill.source)}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-divider pt-2.5">
                      <p className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
                        sha:{skill.sha256.slice(0, 12)}
                      </p>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-link">
                        <BookOpen className="size-3" aria-hidden="true" />
                        Inspect
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {filteredRainCatalog.length > 0 ? (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold text-heading">
                  Rain Playbook Directory ({filteredRainCatalog.length})
                </h2>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Verified Rain Drops · Attribution &amp; Royalties
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filteredRainCatalog.map((item, idx) => (
                  <article
                    key={`${item.skill_id}@${item.latest_version}`}
                    onClick={() => openRainSkillDrawer(item)}
                    className="flex min-w-0 cursor-pointer flex-col justify-between gap-3 rounded-[10px] border border-border bg-card p-4 transition-colors hover:border-border-strong hover:bg-surface-subtle/35"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="studio-pill font-mono text-[10.5px]">
                          Drop #{String(idx + 1).padStart(2, '0')} · v{item.latest_version}
                        </span>
                        <span
                          title={`${item.royalty_bps} bps`}
                          className="font-mono text-[11px] text-muted-foreground"
                        >
                          {formatAuthorShare(item.royalty_bps)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openRainSkillDrawer(item);
                        }}
                        className="group block w-full text-left"
                      >
                        <span className="block text-[14px] font-semibold leading-snug text-heading group-hover:underline">
                          {formatPlaybookTitle(item.skill_id)}
                        </span>
                        <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                          {item.skill_id}
                        </span>
                      </button>
                      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="text-foreground">{item.author_name}</span>
                        <span>·</span>
                        <span>{formatPlaybookCategory(item.category)}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2.5">
                      <div className="flex flex-wrap gap-1">
                        <span className="studio-pill">{formatPlaybookKind(item.kind)}</span>
                        {item.channels.map((ch) => (
                          <span key={ch} className="studio-pill">
                            {formatChannelLabel(ch)}
                          </span>
                        ))}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-link">
                        <BookOpen className="size-3" aria-hidden="true" />
                        Inspect
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ) : null}
        </TabsContent>

        {/* Tab: 12 LinkedIn Marketing Skills + 20 Viral Hook Formulas Workbench */}
        <TabsContent value="linkedin-studio" className="space-y-4">
          <LinkedInSkillsStudio />
        </TabsContent>

        {/* Tab 2: Add Custom Playbook */}
        <TabsContent value="upload" className="space-y-4">
          <section className="studio-panel">
            <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
              <div>
                <h2>Add Custom Playbook (SKILL.md)</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Every uploaded playbook is checked automatically by Elephant Safety before being
                  added to your workspace library.
                </p>
              </div>
              <span className="studio-pill font-mono text-[10.5px]">
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                Safety Check Enforced
              </span>
            </div>

            <div className="space-y-4 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="skill-industries" className="mb-1.5 text-xs font-medium text-heading">
                    Target Industries (CSV)
                  </Label>
                  <Input
                    id="skill-industries"
                    value={uploadIndustries}
                    onChange={(e) => setUploadIndustries(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="skill-personas" className="mb-1.5 text-xs font-medium text-heading">
                    Target Personas (CSV)
                  </Label>
                  <Input
                    id="skill-personas"
                    value={uploadPersonas}
                    onChange={(e) => setUploadPersonas(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="skill-md-input" className="mb-1.5 text-xs font-medium text-heading">
                  Playbook Markdown (SKILL.md)
                </Label>
                <textarea
                  id="skill-md-input"
                  rows={10}
                  value={skillMarkdown}
                  onChange={(e) => setSkillMarkdown(e.target.value)}
                  className="w-full rounded-[8px] border border-input bg-surface-subtle/50 p-3 font-mono text-xs text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
                />
              </div>

              {uploadError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[8px] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Safety Check Finding</p>
                    <p className="mt-0.5">{uploadError}</p>
                  </div>
                </div>
              ) : null}

              <div className="flex justify-end">
                <Button
                  size="sm"
                  loading={uploadSkill.isPending}
                  onClick={() => void handleUploadSkill()}
                >
                  <Upload aria-hidden="true" />
                  Validate &amp; Save Playbook
                </Button>
              </div>
            </div>
          </section>
        </TabsContent>

        {/* Tab 3: Scoring Sandbox & Playbook Router Preview */}
        <TabsContent value="testers" className="grid gap-4 lg:grid-cols-2">
          <section className="studio-panel">
            <div className="studio-panel-h border-b border-divider">
              <div>
                <h2 className="inline-flex items-center gap-1.5">
                  <Cpu className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Scoring Rule Sandbox
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Test deterministic fit score rules inside an isolated, zero-network execution
                  sandbox.
                </p>
              </div>
            </div>
            <div className="space-y-3.5 p-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="wasm-skill-id" className="mb-1.5 text-xs font-medium text-heading">
                    Playbook ID
                  </Label>
                  <Input
                    id="wasm-skill-id"
                    value={wasmSkillId}
                    onChange={(e) => setWasmSkillId(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="wasm-ver" className="mb-1.5 text-xs font-medium text-heading">
                    Version
                  </Label>
                  <Input
                    id="wasm-ver"
                    value={wasmVersion}
                    onChange={(e) => setWasmVersion(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="wasm-input" className="mb-1.5 text-xs font-medium text-heading">
                    Input Score
                  </Label>
                  <Input
                    id="wasm-input"
                    type="number"
                    value={wasmInputScore}
                    onChange={(e) => setWasmInputScore(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
              </div>
              <Button size="sm" loading={wasmEval.isPending} onClick={() => void handleWasmEval()}>
                Evaluate in Sandbox
              </Button>
              {wasmResult ? (
                <div className="rounded-[8px] border border-success-text/25 bg-success-soft p-3 text-xs text-success-text">
                  <p className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    {wasmResult.skill_id}@{wasmResult.version}
                  </p>
                  <p className="mt-1 font-mono">
                    Input {wasmResult.input_score} -&gt; Output {wasmResult.output_score} (
                    {wasmResult.elapsed_ms} ms)
                  </p>
                </div>
              ) : null}
            </div>
          </section>

          <section className="studio-panel">
            <div className="studio-panel-h border-b border-divider">
              <div>
                <h2 className="inline-flex items-center gap-1.5">
                  <Route className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Playbook Router Preview
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Preview which Rain playbooks Elephant AI picks for any industry, buyer role,
                  channel, and region.
                </p>
              </div>
            </div>
            <div className="space-y-3.5 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  aria-label="Router industry"
                  placeholder="Industry"
                  value={routeIndustry}
                  onChange={(e) => setRouteIndustry(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <Input
                  aria-label="Router persona"
                  placeholder="Persona"
                  value={routePersona}
                  onChange={(e) => setRoutePersona(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <Input
                  aria-label="Router channel"
                  placeholder="Channel"
                  value={routeChannel}
                  onChange={(e) => setRouteChannel(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <Input
                  aria-label="Router region"
                  placeholder="Region"
                  value={routeRegion}
                  onChange={(e) => setRouteRegion(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={routeSkills.isPending}
                onClick={() => void handleRouteSkills()}
              >
                Preview Playbook Routing
              </Button>
              {routeResult ? (
                <div className="space-y-2">
                  {routeResult.ab_arm ? (
                    <span className="studio-pill font-mono text-[11px]">
                      <span className="studio-pill-dot bg-[var(--studio-teal)]" aria-hidden="true" />
                      A/B Arm: {routeResult.ab_arm}
                    </span>
                  ) : null}
                  <ul className="space-y-2">
                    {routeResult.matches.map((match) => (
                      <li
                        key={`${match.skill_id}@${match.version}`}
                        className="rounded-[8px] border border-border bg-surface-subtle/60 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-heading">
                            {match.skill_id}@{match.version}
                          </span>
                          <span className="studio-pill font-mono text-[10.5px]">
                            <span
                              className="studio-pill-dot bg-[var(--studio-green)]"
                              aria-hidden="true"
                            />
                            Score {match.score.toFixed(1)}
                          </span>
                        </div>
                        <p className="mt-1 text-muted-foreground">
                          Reasons: {match.match_reasons.join(' · ') || 'Baseline match'}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </section>
        </TabsContent>

        {/* Tab 4: Shared Brand Context */}
        <TabsContent value="brand-context" className="space-y-5">
          <section aria-label="Workspace Brand Context" className="studio-panel">
            <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
              <div>
                <h2 className="inline-flex items-center gap-1.5">
                  <BookMarked className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Edit Rain Brand Context Once, Ground Every Playbook &amp; Landing Page
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Canonical ICP, buyer personas, pains, differentiation, proof points, objections,
                  brand voice, verbatim buyer language, and tested learnings shared across Elephant
                  AI and the Rain Advisory Council.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {ctxDraft ? (
                  <span className="studio-pill font-mono text-[11px]">
                    v{ctxDraft.version} · Updated {ctxDraft.updated_at.slice(0, 10)}
                  </span>
                ) : null}
                <Button
                  size="sm"
                  loading={saveBrandContext.isPending}
                  disabled={!ctxDraft || saveBrandContext.isPending}
                  onClick={() => void handleSaveBrandContext()}
                >
                  <Save className="size-3.5" aria-hidden="true" />
                  Save Brand Context
                </Button>
              </div>
            </div>

            <div className="p-4">
              {brandContextQuery.isLoading && !ctxDraft ? (
                <p className="text-xs text-muted-foreground">Loading workspace Brand Context...</p>
              ) : !ctxDraft ? (
                <EmptyState
                  icon={BookMarked}
                  title="Brand Context unavailable"
                  description="Unable to load shared Product Marketing Context right now. Refresh to retry."
                  className="py-8"
                />
              ) : (
                <div className="space-y-4">
                  {/* Save Revision Note */}
                  <div className="flex flex-wrap items-center gap-2.5 rounded-[8px] border border-border bg-surface-subtle/60 p-3">
                    <Label htmlFor="brand-ctx-note" className="mb-0 shrink-0 text-xs font-medium text-heading">
                      Revision Changelog Note:
                    </Label>
                    <Input
                      id="brand-ctx-note"
                      placeholder="e.g. Sharpened FinTech CFO objection response and proof metrics"
                      value={ctxChangelogNote}
                      onChange={(e) => setCtxChangelogNote(e.target.value)}
                      className="h-8 min-w-[240px] flex-1 rounded-[6px] px-2.5 text-xs"
                    />
                  </div>

                  {/* Sections 1 & 2: Product Overview + ICP */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        1. Product Overview
                      </h3>
                      <div>
                        <Label htmlFor="ctx-one-liner" className="mb-1 text-xs">One-Liner</Label>
                        <Input
                          id="ctx-one-liner"
                          value={ctxDraft.product_overview.one_liner}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              product_overview: {
                                ...ctxDraft.product_overview,
                                one_liner: e.target.value,
                              },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-category" className="mb-1 text-xs">
                          Product Category Shelf
                        </Label>
                        <Input
                          id="ctx-category"
                          value={ctxDraft.product_overview.category}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              product_overview: {
                                ...ctxDraft.product_overview,
                                category: e.target.value,
                              },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-desc" className="mb-1 text-xs">What It Does</Label>
                        <textarea
                          id="ctx-desc"
                          rows={3}
                          value={ctxDraft.product_overview.description}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              product_overview: {
                                ...ctxDraft.product_overview,
                                description: e.target.value,
                              },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-biz-model" className="mb-1 text-xs">
                          Business Model &amp; Pricing
                        </Label>
                        <Input
                          id="ctx-biz-model"
                          value={ctxDraft.product_overview.business_model}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              product_overview: {
                                ...ctxDraft.product_overview,
                                business_model: e.target.value,
                              },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        2. Ideal Customer Profile (ICP)
                      </h3>
                      <div>
                        <Label htmlFor="ctx-target-cos" className="mb-1 text-xs">Target Companies</Label>
                        <Input
                          id="ctx-target-cos"
                          value={ctxDraft.icp.target_companies}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              icp: { ...ctxDraft.icp, target_companies: e.target.value },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-decision-makers" className="mb-1 text-xs">
                          Decision Makers
                        </Label>
                        <Input
                          id="ctx-decision-makers"
                          value={ctxDraft.icp.decision_makers}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              icp: { ...ctxDraft.icp, decision_makers: e.target.value },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-use-case" className="mb-1 text-xs">Primary Use Case</Label>
                        <Input
                          id="ctx-use-case"
                          value={ctxDraft.icp.primary_use_case}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              icp: { ...ctxDraft.icp, primary_use_case: e.target.value },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-jtbd" className="mb-1 text-xs">
                          Jobs to Be Done (one per line)
                        </Label>
                        <textarea
                          id="ctx-jtbd"
                          rows={3}
                          value={arrayToLines(ctxDraft.icp.jobs_to_be_done)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              icp: { ...ctxDraft.icp, jobs_to_be_done: linesToArray(e.target.value) },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Sections 3 & 4: Pains + Differentiation & Proof */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        3. Problems, Pain Points &amp; Alternatives
                      </h3>
                      <div>
                        <Label htmlFor="ctx-core-pain" className="mb-1 text-xs">Core Buyer Problem</Label>
                        <textarea
                          id="ctx-core-pain"
                          rows={2}
                          value={ctxDraft.pains.core_problem}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              pains: { ...ctxDraft.pains, core_problem: e.target.value },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-alt-gaps" className="mb-1 text-xs">
                          Why Alternatives Fall Short (one per line)
                        </Label>
                        <textarea
                          id="ctx-alt-gaps"
                          rows={3}
                          value={arrayToLines(ctxDraft.pains.alternative_gaps)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              pains: {
                                ...ctxDraft.pains,
                                alternative_gaps: linesToArray(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-cost-inaction" className="mb-1 text-xs">Cost of Inaction</Label>
                        <Input
                          id="ctx-cost-inaction"
                          value={ctxDraft.pains.cost_of_inaction}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              pains: { ...ctxDraft.pains, cost_of_inaction: e.target.value },
                            })
                          }
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        4. Differentiation &amp; Verified Proof Points
                      </h3>
                      <div>
                        <Label htmlFor="ctx-diffs" className="mb-1 text-xs">
                          Key Differentiators (one per line)
                        </Label>
                        <textarea
                          id="ctx-diffs"
                          rows={3}
                          value={arrayToLines(ctxDraft.differentiation.key_differentiators)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              differentiation: {
                                ...ctxDraft.differentiation,
                                key_differentiators: linesToArray(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-proof-metrics" className="mb-1 text-xs">
                          Verified Proof Metrics (one per line)
                        </Label>
                        <textarea
                          id="ctx-proof-metrics"
                          rows={3}
                          value={arrayToLines(ctxDraft.proof_points.metrics)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              proof_points: {
                                ...ctxDraft.proof_points,
                                metrics: linesToArray(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Sections 5 & 6: Brand Voice + Verbatim Buyer Language */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        5. Brand Voice &amp; Vocabulary Rules
                      </h3>
                      <div>
                        <Label htmlFor="ctx-voice-attrs" className="mb-1 text-xs">
                          Voice Attributes (one per line)
                        </Label>
                        <textarea
                          id="ctx-voice-attrs"
                          rows={3}
                          value={arrayToLines(ctxDraft.brand_voice.attributes)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              brand_voice: {
                                ...ctxDraft.brand_voice,
                                attributes: linesToArray(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor="ctx-terms-use" className="mb-1 text-xs">Terms We Own (CSV)</Label>
                          <Input
                            id="ctx-terms-use"
                            value={ctxDraft.brand_voice.terms_to_use.join(', ')}
                            onChange={(e) =>
                              setCtxDraft({
                                ...ctxDraft,
                                brand_voice: {
                                  ...ctxDraft.brand_voice,
                                  terms_to_use: e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                },
                              })
                            }
                            className="h-8 rounded-[6px] px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="ctx-terms-avoid" className="mb-1 text-xs">
                            Banned Phrases (CSV)
                          </Label>
                          <Input
                            id="ctx-terms-avoid"
                            value={ctxDraft.brand_voice.terms_to_avoid.join(', ')}
                            onChange={(e) =>
                              setCtxDraft({
                                ...ctxDraft,
                                brand_voice: {
                                  ...ctxDraft.brand_voice,
                                  terms_to_avoid: e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                },
                              })
                            }
                            className="h-8 rounded-[6px] px-2.5 text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        6. Verbatim Buyer Language &amp; Anti-Personas
                      </h3>
                      <div>
                        <Label htmlFor="ctx-verbatim-prob" className="mb-1 text-xs">
                          How Buyers Describe the Problem (one quote per line)
                        </Label>
                        <textarea
                          id="ctx-verbatim-prob"
                          rows={3}
                          value={arrayToLines(ctxDraft.verbatim_buyer_language.problem_phrases)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              verbatim_buyer_language: {
                                ...ctxDraft.verbatim_buyer_language,
                                problem_phrases: linesToArray(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ctx-anti-personas" className="mb-1 text-xs">
                          Anti-Personas (Not a Fit, one per line)
                        </Label>
                        <textarea
                          id="ctx-anti-personas"
                          rows={2}
                          value={arrayToLines(ctxDraft.anti_personas)}
                          onChange={(e) =>
                            setCtxDraft({
                              ...ctxDraft,
                              anti_personas: linesToArray(e.target.value),
                            })
                          }
                          className="w-full rounded-[6px] border border-input bg-card p-2 text-xs text-foreground"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Sections 7 & 8: Buyer Personas & Objections */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-2.5 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5 text-xs">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        7. Active Buying Committee Personas ({ctxDraft.personas.length})
                      </h3>
                      <div className="space-y-2">
                        {ctxDraft.personas.map((per, idx) => (
                          <div key={`per-${idx}`} className="rounded-[8px] border border-border bg-card p-3">
                            <p className="font-semibold text-heading">{per.role}</p>
                            <p className="mt-0.5 text-muted-foreground">
                              <strong className="text-foreground">Cares about:</strong> {per.cares_about}
                            </p>
                            <p className="mt-0.5 text-muted-foreground">
                              <strong className="text-foreground">Promised value:</strong>{' '}
                              {per.promised_value}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2.5 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5 text-xs">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        8. Top Sales Objections ({ctxDraft.objections.length})
                      </h3>
                      <div className="space-y-2">
                        {ctxDraft.objections.map((obj, idx) => (
                          <div key={`obj-${idx}`} className="rounded-[8px] border border-border bg-card p-3">
                            <p className="font-semibold text-heading">&ldquo;{obj.objection}&rdquo;</p>
                            <p className="mt-0.5 text-muted-foreground">{obj.response}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Sections 9 & 10: Shipped GTM Learnings + Changelog */}
                  <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5 text-xs">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        9. Tested GTM Learnings ({ctxDraft.learnings.length})
                      </h3>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <Input
                          aria-label="New learning statement"
                          placeholder="Tested insight (specific enough to change a draft)"
                          value={newLearningText}
                          onChange={(e) => setNewLearningText(e.target.value)}
                          className="h-8 rounded-[6px] px-2.5 text-xs sm:col-span-2"
                        />
                        <Input
                          aria-label="Learning applies to"
                          placeholder="Applies to channels"
                          value={newLearningApplies}
                          onChange={(e) => setNewLearningApplies(e.target.value)}
                          className="h-8 rounded-[6px] px-2.5 text-xs"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          aria-label="Learning evidence"
                          placeholder="Evidence (e.g. +18% replies across 420 contacts, 3 weeks)"
                          value={newLearningEvidence}
                          onChange={(e) => setNewLearningEvidence(e.target.value)}
                          className="h-8 min-w-[200px] flex-1 rounded-[6px] px-2.5 text-xs"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={!newLearningText.trim()}
                          onClick={handleAddBrandLearning}
                        >
                          <Plus className="size-3.5" aria-hidden="true" />
                          Add Learning
                        </Button>
                      </div>
                      <div className="space-y-2">
                        {ctxDraft.learnings.map((item, idx) => (
                          <div
                            key={`lrn-${idx}`}
                            className="flex items-start justify-between gap-2 rounded-[8px] border border-border bg-card p-3"
                          >
                            <div className="space-y-0.5">
                              <p className="font-semibold text-heading">{item.learning}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {item.date} · {item.evidence} · Applies to: {item.applies_to}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="studio-pill font-mono text-[10px]">
                                <span
                                  className="studio-pill-dot bg-[var(--studio-green)]"
                                  aria-hidden="true"
                                />
                                {item.status}
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-1.5 text-muted-foreground hover:text-danger"
                                aria-label="Remove learning"
                                onClick={() =>
                                  setCtxDraft({
                                    ...ctxDraft,
                                    learnings: ctxDraft.learnings.filter((_, i) => i !== idx),
                                  })
                                }
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2.5 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5 text-xs">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                        10. Version Changelog
                      </h3>
                      <ul className="space-y-2">
                        {ctxDraft.changelog.slice(0, 8).map((entry) => (
                          <li
                            key={`chg-${entry.version}`}
                            className="rounded-[8px] border border-border bg-card p-2.5"
                          >
                            <span className="font-mono text-[11px] font-semibold text-heading">
                              v{entry.version} · {entry.date}
                            </span>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {entry.summary}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </TabsContent>

        {/* Tab 5: A/B Significance, Skill Experiments & Rain Royalty Ledger */}
        <TabsContent value="experiments" className="space-y-5">
          {/* Statistical A/B Sample-Size, Duration & ICE Calculator */}
          <section aria-label="Statistical A/B and ICE Calculator" className="studio-panel">
            <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
              <div>
                <h2 className="inline-flex items-center gap-1.5">
                  <Calculator className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Statistical A/B Sample-Size, Duration &amp; ICE Calculator
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Pre-commit exact two-proportion Z-test sample targets with Bonferroni multi-arm
                  adjustment and prioritize hypotheses via ICE scoring before launch.
                </p>
              </div>
              <span className="studio-pill font-mono text-[10.5px]">Two-Proportion Z-Test</span>
            </div>

            <div className="space-y-4 p-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <div>
                  <Label htmlFor="ab-baseline" className="mb-1.5 text-xs">Baseline Rate (%)</Label>
                  <Input
                    id="ab-baseline"
                    type="number"
                    step="0.1"
                    min={0.1}
                    max={99}
                    value={abBaselinePct}
                    onChange={(e) => setAbBaselinePct(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="ab-mde" className="mb-1.5 text-xs">Relative Lift MDE (%)</Label>
                  <Input
                    id="ab-mde"
                    type="number"
                    step="1"
                    min={1}
                    max={500}
                    value={abMdeRelPct}
                    onChange={(e) => setAbMdeRelPct(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="ab-daily" className="mb-1.5 text-xs">Daily Visitors / Contacts</Label>
                  <Input
                    id="ab-daily"
                    type="number"
                    min={1}
                    value={abDailyVisitors}
                    onChange={(e) => setAbDailyVisitors(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="ab-variants" className="mb-1.5 text-xs">Total Variants</Label>
                  <select
                    id="ab-variants"
                    value={abVariants}
                    onChange={(e) => setAbVariants(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    <option value="2">2 (A/B)</option>
                    <option value="3">3 (A/B/C)</option>
                    <option value="4">4 (A/B/C/D)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="ab-confidence" className="mb-1.5 text-xs">Confidence (%)</Label>
                  <select
                    id="ab-confidence"
                    value={abConfidencePct}
                    onChange={(e) => setAbConfidencePct(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    <option value="90">90%</option>
                    <option value="95">95% (Standard)</option>
                    <option value="99">99% (Strict)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="ab-power" className="mb-1.5 text-xs">Statistical Power (%)</Label>
                  <select
                    id="ab-power"
                    value={abPowerPct}
                    onChange={(e) => setAbPowerPct(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    <option value="80">80% (Standard)</option>
                    <option value="85">85%</option>
                    <option value="90">90%</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 rounded-[8px] border border-border bg-surface-subtle/60 p-3.5 sm:grid-cols-4">
                <div>
                  <Label htmlFor="ice-impact" className="mb-1 text-xs">ICE Impact (1-10)</Label>
                  <Input
                    id="ice-impact"
                    type="number"
                    min={1}
                    max={10}
                    value={iceImpact}
                    onChange={(e) => setIceImpact(e.target.value)}
                    className="h-8 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="ice-confidence" className="mb-1 text-xs">ICE Confidence (1-10)</Label>
                  <Input
                    id="ice-confidence"
                    type="number"
                    min={1}
                    max={10}
                    value={iceConfidence}
                    onChange={(e) => setIceConfidence(e.target.value)}
                    className="h-8 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="ice-ease" className="mb-1 text-xs">ICE Ease (1-10)</Label>
                  <Input
                    id="ice-ease"
                    type="number"
                    min={1}
                    max={10}
                    value={iceEase}
                    onChange={(e) => setIceEase(e.target.value)}
                    className="h-8 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div className="flex items-end justify-end">
                  <Button
                    size="sm"
                    className="h-8 w-full"
                    loading={runAbCalc.isPending}
                    onClick={() => void handleComputeAbSample()}
                  >
                    <Calculator className="size-3.5" aria-hidden="true" />
                    Calculate Sample &amp; ICE
                  </Button>
                </div>
              </div>

              {abResult ? (
                <div className="space-y-3">
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                    <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
                      <p className="font-mono text-[10.5px] uppercase text-muted-foreground">
                        Sample per Arm
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-heading">
                        {abResult.sample_per_arm.toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
                      <p className="font-mono text-[10.5px] uppercase text-muted-foreground">
                        Total Sample ({abResult.variants} arms)
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-heading">
                        {abResult.total_sample.toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
                      <p className="font-mono text-[10.5px] uppercase text-muted-foreground">
                        Estimated Duration
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-heading">
                        {abResult.estimated_days}d
                      </p>
                      <p className="font-mono text-[10.5px] text-muted-foreground">
                        Min cycle: {abResult.recommended_min_days}d
                      </p>
                    </div>
                    <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
                      <p className="font-mono text-[10.5px] uppercase text-muted-foreground">
                        Target Rate (+MDE)
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-heading">
                        {(abResult.target_rate * 100).toFixed(2)}%
                      </p>
                      <p className="font-mono text-[10.5px] text-muted-foreground">
                        +{(abResult.mde_absolute_delta * 100).toFixed(2)} pp delta
                      </p>
                    </div>
                    <div className="rounded-[8px] border border-success-text/25 bg-success-soft/45 p-3">
                      <p className="font-mono text-[10.5px] uppercase text-success-text">
                        ICE Priority Score
                      </p>
                      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-heading">
                        {abResult.ice.score.toFixed(2)} / 10
                      </p>
                      <p className="font-mono text-[10.5px] text-success-text">
                        {abResult.ice.priority_tier.replace(/_/g, ' ')}
                      </p>
                    </div>
                  </div>

                  <div
                    role="status"
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-3 rounded-[8px] border px-3.5 py-2.5 text-xs',
                      abResult.feasibility === 'feasible'
                        ? 'border-success-text/30 bg-success-soft/50 text-success-text'
                        : abResult.feasibility === 'extended_duration'
                          ? 'border-warning-text/30 bg-warning-soft/50 text-warning-text'
                          : 'border-danger/30 bg-danger-soft/50 text-danger',
                    )}
                  >
                    <p className="flex-1">{abResult.peeking_warning}</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setExpMinSample(String(Math.max(100, abResult.sample_per_arm)));
                        toast.success({
                          title: `Applied ${Math.max(100, abResult.sample_per_arm).toLocaleString()} sample/arm to experiment form`,
                        });
                      }}
                    >
                      Apply Sample Size
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          {/* Skill A/B Experiments */}
          <section className="studio-panel">
            <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
              <h2>Skill A/B Experiments</h2>
              <span className="studio-pill font-mono text-[10.5px]">Minimum sample: 100 / arm</span>
            </div>

            <div className="space-y-4 p-4">
              <div className="grid gap-2.5 md:grid-cols-3 lg:grid-cols-7">
                <Input
                  aria-label="Experiment name"
                  placeholder="Experiment name"
                  value={expName}
                  onChange={(e) => setExpName(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs lg:col-span-2"
                />
                <Input
                  aria-label="Segment key"
                  placeholder="Segment key"
                  value={expSegment}
                  onChange={(e) => setExpSegment(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <Input
                  aria-label="Control skill"
                  placeholder="Control skill@ver"
                  value={expControlId}
                  onChange={(e) => setExpControlId(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <Input
                  aria-label="Control version"
                  value={expControlVer}
                  onChange={(e) => setExpControlVer(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <Input
                  aria-label="Treatment skill"
                  value={expTreatId}
                  onChange={(e) => setExpTreatId(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
                <div className="flex gap-1.5">
                  <Input
                    aria-label="Treatment version"
                    value={expTreatVer}
                    onChange={(e) => setExpTreatVer(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                  <Input
                    aria-label="Minimum sample per arm"
                    type="number"
                    min={100}
                    value={expMinSample}
                    onChange={(e) => setExpMinSample(e.target.value)}
                    className="h-9 w-20 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  loading={createExperiment.isPending}
                  onClick={() => void handleCreateExperiment()}
                >
                  Create Experiment
                </Button>
              </div>

              {experimentList.length > 0 ? (
                <div className="grid gap-2.5 md:grid-cols-2">
                  {experimentList.map((exp) => (
                    <div
                      key={exp.id}
                      className="rounded-[8px] border border-border bg-surface-subtle/50 p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-heading">{exp.name}</span>
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className={cn(
                              'studio-pill-dot',
                              exp.status === 'running'
                                ? 'bg-[var(--studio-green)]'
                                : 'bg-[var(--studio-gray)]',
                            )}
                            aria-hidden="true"
                          />
                          {exp.status}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                        Control: {exp.control_skill_id}@{exp.control_version} vs Treatment:{' '}
                        {exp.treatment_skill_id}@{exp.treatment_version}
                      </p>
                      <p className="mt-1 text-muted-foreground">
                        Segment: {exp.segment_key} · min_sample_per_arm = {exp.min_sample_per_arm}
                      </p>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </section>

          {renderRoyaltyLedgerPanel()}
        </TabsContent>

        {/* Tab 6: Dedicated Royalty Ledger view */}
        <TabsContent value="royalties" className="space-y-4">
          {renderRoyaltyLedgerPanel()}
        </TabsContent>
      </Tabs>

      {/* Slide-over Skill Playbook Inspector Drawer */}
      <Sheet
        open={Boolean(inspectedSkill)}
        onOpenChange={(open) => {
          if (!open) setInspectedSkill(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-[min(40rem,calc(100%-1.5rem))] overflow-y-auto p-6"
        >
          {inspectedSkill ? (
            <div className="space-y-5 pr-2">
              <div className="space-y-2 border-b border-divider pb-4 pr-8">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="studio-pill">
                    <span
                      className={cn(
                        'studio-pill-dot',
                        inspectedSkill.kill_switch_revoked
                          ? 'bg-[var(--studio-red)]'
                          : 'bg-[var(--studio-green)]',
                      )}
                      aria-hidden="true"
                    />
                    {inspectedSkill.kill_switch_revoked ? (
                      <>
                        <ShieldOff className="size-3" aria-hidden="true" />
                        Revoked
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="size-3" aria-hidden="true" />
                        Ed25519 Verified
                      </>
                    )}
                  </span>
                  <span className="studio-pill font-mono text-[11px]">
                    v{inspectedSkill.version}
                  </span>
                  <span className="studio-pill">{formatPlaybookKind(inspectedSkill.kind)}</span>
                </div>
                <div>
                  <SheetTitle className="text-[17px] font-semibold text-heading">
                    {formatPlaybookTitle(inspectedSkill.skill_id)}
                  </SheetTitle>
                  <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                    {inspectedSkill.skill_id}
                  </p>
                </div>
                <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-foreground">Author: {inspectedSkill.author_name}</span>
                  <span>·</span>
                  <span>{formatPlaybookCategory(inspectedSkill.category)}</span>
                  <span>·</span>
                  <span title={`${inspectedSkill.royalty_bps} bps`}>
                    {formatAuthorShare(inspectedSkill.royalty_bps)}
                  </span>
                </SheetDescription>
              </div>

              {/* Cryptographic Pinning */}
              <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/60 p-3.5 text-xs">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  Cryptographic Provenance
                </p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Pinned SHA-256</span>
                  <div className="flex items-center gap-1.5">
                    <code className="max-w-[260px] truncate rounded-[6px] border border-border bg-card px-2 py-0.5 font-mono text-[11px]">
                      {inspectedSkill.sha256}
                    </code>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2"
                      onClick={() => {
                        void navigator.clipboard?.writeText(inspectedSkill.sha256);
                        toast.success({ title: 'SHA-256 hash copied' });
                      }}
                    >
                      <Copy className="size-3" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {inspectedSkill.ed25519_signature ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Ed25519 Signature</span>
                    <code className="max-w-[260px] truncate rounded-[6px] border border-border bg-card px-2 py-0.5 font-mono text-[11px]">
                      {inspectedSkill.ed25519_signature}
                    </code>
                  </div>
                ) : null}
              </div>

              {/* Target Routing Metadata */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3 text-xs">
                  <p className="font-mono text-[10px] font-semibold uppercase text-muted-foreground">
                    Target Industries
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedSkill.industries.length > 0 ? (
                      inspectedSkill.industries.map((ind) => (
                        <span key={ind} className="studio-pill font-mono text-[10.5px]">
                          {ind}
                        </span>
                      ))
                    ) : (
                      <span className="text-muted-foreground">All industries</span>
                    )}
                  </div>
                </div>
                <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3 text-xs">
                  <p className="font-mono text-[10px] font-semibold uppercase text-muted-foreground">
                    Target Personas
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedSkill.personas.length > 0 ? (
                      inspectedSkill.personas.map((per) => (
                        <span key={per} className="studio-pill font-mono text-[10.5px]">
                          {per}
                        </span>
                      ))
                    ) : (
                      <span className="text-muted-foreground">All personas</span>
                    )}
                  </div>
                </div>
                <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3 text-xs">
                  <p className="font-mono text-[10px] font-semibold uppercase text-muted-foreground">
                    Target Channels
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedSkill.channels.length > 0 ? (
                      inspectedSkill.channels.map((ch) => (
                        <span key={ch} className="studio-pill font-mono text-[10.5px]">
                          {ch}
                        </span>
                      ))
                    ) : (
                      <span className="text-muted-foreground">Multi-channel</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Full SKILL.md Playbook Body */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    <BookOpen className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    SKILL.md Playbook Source
                  </h3>
                  {inspectedSkill.markdown_body ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard?.writeText(inspectedSkill.markdown_body ?? '');
                        toast.success({ title: 'SKILL.md copied to clipboard' });
                      }}
                    >
                      <Copy className="size-3.5" aria-hidden="true" />
                      Copy SKILL.md
                    </Button>
                  ) : null}
                </div>

                {inspectedSkill.markdown_body ? (
                  <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-[8px] border border-border bg-surface-subtle/60 p-3.5 font-mono text-xs leading-relaxed text-foreground">
                    {inspectedSkill.markdown_body}
                  </pre>
                ) : (
                  <div className="space-y-3 rounded-[8px] border border-dashed border-border bg-surface-subtle/40 p-4 text-xs text-muted-foreground">
                    <p>
                      This signed Rain Marketplace drop has not been cached into your local
                      Reservoir yet. Sync Rain Marketplace to pull its verified SKILL.md payload.
                    </p>
                    <Button
                      size="sm"
                      loading={syncRain.isPending}
                      onClick={() => void handleSyncRain()}
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      Sync Rain Marketplace
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
