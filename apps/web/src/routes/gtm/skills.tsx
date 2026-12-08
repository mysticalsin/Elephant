import type {
  CachedSkillRecord,
  RouteSkillsHttpResponse,
  SkillSummary,
  WasmEvalResponse,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  FlaskConical,
  RefreshCw,
  Route,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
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
  { id: 'icp_offer', label: 'ICP & Offer' },
  { id: 'prospecting', label: 'Prospecting' },
  { id: 'signals', label: 'Signals' },
  { id: 'account_research', label: 'Account Research' },
  { id: 'email', label: 'Email' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'objections', label: 'Objections' },
  { id: 'vertical', label: 'Vertical' },
  { id: 'methodology', label: 'Methodology' },
] as const;

type SkillCategoryFilterId = (typeof SKILL_CATEGORY_FILTERS)[number]['id'];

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
};

const PLAYBOOK_CATEGORY_LABELS: Record<string, string> = {
  account_research: 'Account Research',
  email_framework: 'Email Framework',
  outbound_opener: 'Email Framework',
  icp_offer: 'ICP & Offer',
  linkedin_etiquette: 'LinkedIn Etiquette',
  objection_handling: 'Objection Handling',
  vertical_playbook: 'Vertical Playbook',
  sales_methodology: 'Sales Methodology',
  prospecting: 'Prospecting',
  signals: 'Buying Signals',
  scoring: 'Lead Scoring',
};

function formatPlaybookTitle(skillId: string): string {
  const withoutVersion = skillId.split('@')[0]?.split('#')[0] ?? skillId;
  const slug = withoutVersion
    .replace(/^rain\.elephant\./i, '')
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
  return channel.charAt(0).toUpperCase() + channel.slice(1);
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
  const hay = `${cat} ${skillId.toLowerCase()}`;
  switch (filterId) {
    case 'icp_offer':
      return cat === 'icp_offer' || /icp|offer|positioning|value_prop/.test(hay);
    case 'prospecting':
      return cat === 'prospecting' || /prospect|sourcing|lead_list/.test(hay);
    case 'signals':
      return cat === 'signals' || cat === 'scoring' || /signal|scoring|trigger|intent|wasm/.test(hay);
    case 'account_research':
      return cat === 'account_research' || /research|account_brief|dossier/.test(hay);
    case 'email':
      return cat === 'email_framework' || cat === 'outbound_opener' || /email|opener|cold_mail/.test(hay);
    case 'linkedin':
      return cat === 'linkedin_etiquette' || /linkedin|social_sell|connect_note/.test(hay);
    case 'objections':
      return cat === 'objection_handling' || /objection|rebuttal|reply|inbox|booking_reply/.test(hay);
    case 'vertical':
      return cat === 'vertical_playbook' || /vertical|fintech|healthcare|cyber/.test(hay);
    case 'methodology':
      return cat === 'sales_methodology' || /method|meddic|meddpicc|bant|sandler|challenger|spin/.test(hay);
    default:
      return true;
  }
}

export default function GtmSkillsPage() {
  const catalog = useGtmSkillsCatalog({ include_revoked: true });
  const experiments = useGtmSkillExperiments();
  const royalties = useGtmRainRoyalties();

  const syncRain = useSyncRainSkills();
  const uploadSkill = useUploadGtmSkill();
  const wasmEval = useWasmEvalSkill();
  const routeSkills = useRouteGtmSkills();
  const createExperiment = useCreateGtmSkillExperiment();

  // Category filter & playbook drawer state
  const [categoryFilter, setCategoryFilter] = useState<SkillCategoryFilterId>('all');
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

  const filteredCachedSkills = useMemo(
    () =>
      cachedSkills.filter((skill) =>
        matchesCategoryFilter(categoryFilter, skill.category, skill.skill_id),
      ),
    [cachedSkills, categoryFilter],
  );

  const filteredRainCatalog = useMemo(
    () =>
      rainCatalog.filter((item) =>
        matchesCategoryFilter(categoryFilter, item.category, item.skill_id),
      ),
    [rainCatalog, categoryFilter],
  );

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

  return (
    <div className="space-y-8">
      <PageHeader
        title="Rain Playbooks"
        description="Reusable outreach playbooks and scoring rules that guide Elephant AI across Email and LinkedIn."
        actions={
          <Button size="sm" loading={syncRain.isPending} onClick={() => void handleSyncRain()}>
            <RefreshCw aria-hidden="true" />
            Sync Rain Playbooks
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={[catalog.error, experiments.error, royalties.error]} />

      {/* Rain Playbook Library status strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-averse-mid/40 bg-averse px-5 py-3.5 text-xs text-white shadow-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="inline-flex items-center gap-2 font-mono uppercase tracking-[0.14em] text-pousse">
            <span className="size-1.5 rounded-full bg-pousse" aria-hidden="true" />
            Active Library · {cachedSkills.length} playbook(s)
          </span>
          <span className="font-mono text-bruine/85">
            Rain Catalog · {rainCatalog.length} verified release(s)
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-bruine/85">
            <span className="size-1.5 rounded-full bg-eclaircie" aria-hidden="true" />
            Rainmakers · Peer-reviewed &amp; attributed
          </span>
        </div>
        <span className="inline-flex items-center rounded-[6px] bg-pousse px-2.5 py-1 font-mono text-[11px] font-semibold text-averse">
          Verified &amp; Signed
        </span>
      </div>

      <Tabs defaultValue="catalog">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="catalog">
            <Sparkles className="mr-1.5 size-4" aria-hidden="true" />
            Playbooks ({cachedSkills.length + rainCatalog.length})
          </TabsTrigger>
          <TabsTrigger value="upload">
            <Upload className="mr-1.5 size-4" aria-hidden="true" />
            Add Playbook
          </TabsTrigger>
          <TabsTrigger value="testers">
            <Cpu className="mr-1.5 size-4" aria-hidden="true" />
            Test &amp; Preview
          </TabsTrigger>
          <TabsTrigger value="experiments">
            <FlaskConical className="mr-1.5 size-4" aria-hidden="true" />
            Experiments &amp; Royalties
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Playbook Catalog */}
        <TabsContent value="catalog" className="space-y-6">
          {/* Category Filter Pills */}
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter playbooks by category"
          >
            {SKILL_CATEGORY_FILTERS.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <Button
                  key={cat.id}
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  onClick={() => setCategoryFilter(cat.id)}
                >
                  {cat.label}
                </Button>
              );
            })}
          </div>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">
                Installed Playbooks ({filteredCachedSkills.length})
              </h2>
              <span className="font-mono text-xs text-ardoise dark:text-muted-foreground">
                Click any playbook card to read its instructions and routing rules
              </span>
            </div>
            {filteredCachedSkills.length === 0 ? (
              <EmptyState
                icon={Sparkles}
                title={
                  categoryFilter === 'all'
                    ? 'No playbooks installed yet'
                    : 'No installed playbooks match this category'
                }
                description={
                  categoryFilter === 'all'
                    ? 'Click Sync Rain Playbooks or add a custom playbook to get started.'
                    : 'Select All or another category filter above.'
                }
                className="py-8"
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filteredCachedSkills.map((skill, idx) => (
                  <article
                    key={skill.id}
                    onClick={() => openCachedSkillDrawer(skill)}
                    className="min-w-0 cursor-pointer space-y-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card) transition-all hover:border-averse/40 hover:shadow-md dark:hover:border-pousse/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[0.7rem] text-muted-foreground">
                        Playbook #{String(idx + 1).padStart(2, '0')} · v{skill.version}
                      </span>
                      {skill.kill_switch_revoked ? (
                        <Badge tone="danger" className="shrink-0 rounded-[6px]">
                          <ShieldOff aria-hidden="true" />
                          Revoked
                        </Badge>
                      ) : (
                        <Badge tone="success" className="shrink-0 rounded-[6px]">
                          <ShieldCheck aria-hidden="true" />
                          Verified
                        </Badge>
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
                        <span className="block text-[15px] font-bold leading-snug text-heading group-hover:underline">
                          {formatPlaybookTitle(skill.skill_id)}
                        </span>
                        <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                          {skill.skill_id}
                        </span>
                      </button>
                      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1 text-foreground">
                          <span
                            className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                            aria-hidden="true"
                          />
                          by {skill.author_name}
                        </span>
                        <span>·</span>
                        <span>{formatPlaybookCategory(skill.category)}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <Badge
                        tone="neutral"
                        className="rounded-[6px] bg-accent font-medium text-accent-foreground"
                      >
                        {formatPlaybookKind(skill.kind)}
                      </Badge>
                      <Badge
                        tone="neutral"
                        title={`${skill.royalty_bps} bps`}
                        className="rounded-[6px]"
                      >
                        {formatAuthorShare(skill.royalty_bps)}
                      </Badge>
                      <Badge tone="neutral" className="rounded-[6px]">
                        {formatPlaybookSource(skill.source)}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <p className="min-w-0 truncate font-mono text-[0.7rem] text-muted-foreground">
                        sha:{skill.sha256.slice(0, 12)}
                      </p>
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[0.7rem] font-medium text-heading">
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
                <h2 className="text-lg font-semibold text-heading">
                  Rain Playbook Directory ({filteredRainCatalog.length})
                </h2>
                <span className="font-mono text-xs text-ardoise dark:text-muted-foreground">
                  Verified Rain Drops · Attribution &amp; Royalties
                </span>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filteredRainCatalog.map((item, idx) => (
                  <article
                    key={`${item.skill_id}@${item.latest_version}`}
                    onClick={() => openRainSkillDrawer(item)}
                    className="min-w-0 cursor-pointer space-y-2.5 rounded-3xl border border-border bg-card/80 p-5 transition-all hover:border-averse/40 hover:bg-card dark:hover:border-pousse/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge
                        tone="neutral"
                        className="shrink-0 rounded-[6px] bg-pousse-soft font-mono text-averse dark:bg-averse-mid dark:text-pousse"
                      >
                        Drop #{String(idx + 1).padStart(2, '0')} · v{item.latest_version}
                      </Badge>
                      <span
                        title={`${item.royalty_bps} bps`}
                        className="text-xs font-medium text-muted-foreground"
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
                      <span className="block text-[15px] font-bold leading-snug text-heading group-hover:underline">
                        {formatPlaybookTitle(item.skill_id)}
                      </span>
                      <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
                        {item.skill_id}
                      </span>
                    </button>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <span
                          className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                          aria-hidden="true"
                        />
                        {item.author_name}
                      </span>
                      <span>·</span>
                      <span>{formatPlaybookCategory(item.category)}</span>
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap gap-1">
                        <Badge
                          tone="neutral"
                          className="rounded-[6px] bg-accent font-medium text-accent-foreground"
                        >
                          {formatPlaybookKind(item.kind)}
                        </Badge>
                        {item.channels.map((ch) => (
                          <Badge key={ch} tone="neutral" className="rounded-[6px]">
                            {formatChannelLabel(ch)}
                          </Badge>
                        ))}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[0.7rem] font-medium text-heading">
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

        {/* Tab 2: Add Custom Playbook */}
        <TabsContent value="upload" className="space-y-4">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-heading">Add Custom Playbook (SKILL.md)</h2>
                <p className="text-xs text-muted-foreground">
                  Every uploaded playbook is checked automatically by Elephant Safety before being
                  added to your workspace library.
                </p>
              </div>
              <Badge
                tone="neutral"
                className="rounded-[6px] bg-accent font-mono text-accent-foreground"
              >
                Safety Check Enforced
              </Badge>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="skill-industries">Target Industries (CSV)</Label>
                <Input
                  id="skill-industries"
                  value={uploadIndustries}
                  onChange={(e) => setUploadIndustries(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="skill-personas">Target Personas (CSV)</Label>
                <Input
                  id="skill-personas"
                  value={uploadPersonas}
                  onChange={(e) => setUploadPersonas(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="skill-md-input">Playbook Markdown (SKILL.md)</Label>
              <textarea
                id="skill-md-input"
                rows={10}
                value={skillMarkdown}
                onChange={(e) => setSkillMarkdown(e.target.value)}
                className="w-full rounded-2xl border border-input bg-background p-4 font-mono text-xs text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
              />
            </div>

            {uploadError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger"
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
          </section>
        </TabsContent>

        {/* Tab 3: Scoring Sandbox & Playbook Router Preview */}
        <TabsContent value="testers" className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
              <Cpu className="size-5 text-primary" aria-hidden="true" />
              Scoring Rule Sandbox
            </h2>
            <p className="text-xs text-muted-foreground">
              Test deterministic fit score rules inside an isolated, zero-network execution sandbox.
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="wasm-skill-id">Playbook ID</Label>
                <Input
                  id="wasm-skill-id"
                  value={wasmSkillId}
                  onChange={(e) => setWasmSkillId(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="wasm-ver">Version</Label>
                <Input
                  id="wasm-ver"
                  value={wasmVersion}
                  onChange={(e) => setWasmVersion(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="wasm-input">Input Score</Label>
                <Input
                  id="wasm-input"
                  type="number"
                  value={wasmInputScore}
                  onChange={(e) => setWasmInputScore(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <Button size="sm" loading={wasmEval.isPending} onClick={() => void handleWasmEval()}>
              Evaluate in Sandbox
            </Button>
            {wasmResult ? (
              <div className="rounded-2xl border border-success-text/30 bg-success-soft p-4 text-xs text-success-text">
                <p className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {wasmResult.skill_id}@{wasmResult.version}
                </p>
                <p className="mt-1 font-mono">
                  Input {wasmResult.input_score} -&gt; Output {wasmResult.output_score} (
                  {wasmResult.elapsed_ms} ms)
                </p>
              </div>
            ) : null}
          </section>

          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
              <Route className="size-5 text-primary" aria-hidden="true" />
              Playbook Router Preview
            </h2>
            <p className="text-xs text-muted-foreground">
              Preview which Rain playbooks Elephant AI picks for any industry, buyer role, channel,
              and region.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                aria-label="Router industry"
                placeholder="Industry"
                value={routeIndustry}
                onChange={(e) => setRouteIndustry(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Router persona"
                placeholder="Persona"
                value={routePersona}
                onChange={(e) => setRoutePersona(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Router channel"
                placeholder="Channel"
                value={routeChannel}
                onChange={(e) => setRouteChannel(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Router region"
                placeholder="Region"
                value={routeRegion}
                onChange={(e) => setRouteRegion(e.target.value)}
                className="h-10 text-sm"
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
                  <Badge
                    tone="neutral"
                    className="rounded-[6px] bg-pousse-soft font-mono text-averse dark:bg-averse-mid dark:text-pousse"
                  >
                    A/B Arm: {routeResult.ab_arm}
                  </Badge>
                ) : null}
                <ul className="space-y-2">
                  {routeResult.matches.map((match) => (
                    <li
                      key={`${match.skill_id}@${match.version}`}
                      className="rounded-2xl border border-border bg-background/60 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-heading">
                          {match.skill_id}@{match.version}
                        </span>
                        <Badge tone="success" className="rounded-[6px] font-mono">
                          Score {match.score.toFixed(1)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        Reasons: {match.match_reasons.join(' · ') || 'Baseline match'}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        </TabsContent>

        {/* Tab 4: Skill A/B Experiments & Rain Royalty Ledger */}
        <TabsContent value="experiments" className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">Skill A/B Experiments</h2>
              <Badge
                tone="neutral"
                className="rounded-[6px] bg-accent font-mono text-accent-foreground"
              >
                Minimum sample: 100 / arm
              </Badge>
            </div>
            <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-7">
              <Input
                aria-label="Experiment name"
                placeholder="Experiment name"
                value={expName}
                onChange={(e) => setExpName(e.target.value)}
                className="h-10 text-sm lg:col-span-2"
              />
              <Input
                aria-label="Segment key"
                placeholder="Segment key"
                value={expSegment}
                onChange={(e) => setExpSegment(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Control skill"
                placeholder="Control skill@ver"
                value={expControlId}
                onChange={(e) => setExpControlId(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Control version"
                value={expControlVer}
                onChange={(e) => setExpControlVer(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Treatment skill"
                value={expTreatId}
                onChange={(e) => setExpTreatId(e.target.value)}
                className="h-10 text-sm"
              />
              <div className="flex gap-1.5">
                <Input
                  aria-label="Treatment version"
                  value={expTreatVer}
                  onChange={(e) => setExpTreatVer(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Minimum sample per arm"
                  type="number"
                  min={100}
                  value={expMinSample}
                  onChange={(e) => setExpMinSample(e.target.value)}
                  className="h-10 w-20 text-sm"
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
              <div className="grid gap-3 md:grid-cols-2">
                {experimentList.map((exp) => (
                  <div
                    key={exp.id}
                    className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-heading">{exp.name}</span>
                      <Badge
                        tone={exp.status === 'running' ? 'success' : 'neutral'}
                        className="rounded-[6px] font-mono"
                      >
                        {exp.status}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-muted-foreground">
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
          </section>

          <section className="space-y-3 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                <Coins className="size-5 text-primary" aria-hidden="true" />
                Rain Royalty Ledger
              </h2>
              <Badge tone="success" className="rounded-[6px]">
                Real sends separated from Dry-run
              </Badge>
            </div>

            {royaltyList.length === 0 ? (
              <p className="text-sm text-muted-foreground">No skill royalty events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Skill</th>
                      <th className="px-4 py-2.5 font-semibold">Real Send Events</th>
                      <th className="px-4 py-2.5 font-semibold">Real Royalty Accrued</th>
                      <th className="px-4 py-2.5 font-semibold">Dry-run Simulated Events</th>
                      <th className="px-4 py-2.5 font-semibold">Simulated Royalty ($0 billed)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {royaltyList.map((row) => (
                      <tr key={`${row.skill_id}@${row.skill_version}`}>
                        <td className="px-4 py-2.5 font-mono font-semibold text-heading">
                          {row.skill_id}@{row.skill_version}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-success-text">
                          {row.real_send_events}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-success-text">
                          {formatMicrocentsUsd(row.real_royalty_microcents)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-muted-foreground">
                          {row.simulated_events}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-muted-foreground">
                          {formatMicrocentsUsd(row.simulated_royalty_microcents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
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
            <div className="space-y-6 pr-2">
              <div className="space-y-2 border-b border-border pb-4 pr-8">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={inspectedSkill.kill_switch_revoked ? 'danger' : 'success'}
                    className="rounded-[6px]"
                  >
                    {inspectedSkill.kill_switch_revoked ? (
                      <>
                        <ShieldOff aria-hidden="true" />
                        Revoked
                      </>
                    ) : (
                      <>
                        <ShieldCheck aria-hidden="true" />
                        Ed25519 Verified
                      </>
                    )}
                  </Badge>
                  <Badge
                    tone="neutral"
                    className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                  >
                    v{inspectedSkill.version}
                  </Badge>
                  <Badge tone="neutral" className="rounded-[6px] font-medium">
                    {formatPlaybookKind(inspectedSkill.kind)}
                  </Badge>
                </div>
                <div>
                  <SheetTitle className="text-lg font-bold text-heading">
                    {formatPlaybookTitle(inspectedSkill.skill_id)}
                  </SheetTitle>
                  <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                    {inspectedSkill.skill_id}
                  </p>
                </div>
                <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-foreground">
                    <span
                      className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                      aria-hidden="true"
                    />
                    Author: {inspectedSkill.author_name}
                  </span>
                  <span>·</span>
                  <span>{formatPlaybookCategory(inspectedSkill.category)}</span>
                  <span>·</span>
                  <span title={`${inspectedSkill.royalty_bps} bps`}>
                    {formatAuthorShare(inspectedSkill.royalty_bps)}
                  </span>
                </SheetDescription>
              </div>

              {/* Cryptographic Pinning */}
              <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
                <p className="font-mono text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Cryptographic Provenance
                </p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Pinned SHA-256</span>
                  <div className="flex items-center gap-1.5">
                    <code className="max-w-[260px] truncate rounded-[6px] bg-muted px-2 py-0.5 font-mono text-[0.7rem]">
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
                    <code className="max-w-[260px] truncate rounded-[6px] bg-muted px-2 py-0.5 font-mono text-[0.7rem]">
                      {inspectedSkill.ed25519_signature}
                    </code>
                  </div>
                ) : null}
              </div>

              {/* Target Routing Metadata */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                  <p className="font-mono text-[0.65rem] font-semibold uppercase text-muted-foreground">
                    Target Industries
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedSkill.industries.length > 0 ? (
                      inspectedSkill.industries.map((ind) => (
                        <Badge key={ind} tone="neutral" className="rounded-[6px] font-mono">
                          {ind}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-muted-foreground">All industries</span>
                    )}
                  </div>
                </div>
                <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                  <p className="font-mono text-[0.65rem] font-semibold uppercase text-muted-foreground">
                    Target Personas
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedSkill.personas.length > 0 ? (
                      inspectedSkill.personas.map((per) => (
                        <Badge key={per} tone="neutral" className="rounded-[6px] font-mono">
                          {per}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-muted-foreground">All personas</span>
                    )}
                  </div>
                </div>
                <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                  <p className="font-mono text-[0.65rem] font-semibold uppercase text-muted-foreground">
                    Target Channels
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedSkill.channels.length > 0 ? (
                      inspectedSkill.channels.map((ch) => (
                        <Badge
                          key={ch}
                          tone="neutral"
                          className="rounded-[6px] bg-pousse-soft font-mono text-averse dark:bg-averse-mid dark:text-pousse"
                        >
                          {ch}
                        </Badge>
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
                  <h3 className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <BookOpen className="size-3.5 text-primary" aria-hidden="true" />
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
                  <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-2xl border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
                    {inspectedSkill.markdown_body}
                  </pre>
                ) : (
                  <div className="space-y-3 rounded-2xl border border-dashed border-border bg-background/60 p-4 text-xs text-muted-foreground">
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
