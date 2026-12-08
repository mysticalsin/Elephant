import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasSection } from '@vision/core';
import type {
  AgentBriefRequest,
  AgentBriefResponse,
  ContactRecord,
  DealRecord,
  InboxThreadRecord,
  OutboxMessageRecord,
  PipelineAggregateRecord,
  PipelineRecord,
  RainRoyaltySummary,
  SkillsCatalogResponse,
} from '@vision/gtm-contract';
import {
  ArrowRight,
  Calendar,
  Check,
  Copy,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  gtmV2Fetch,
  gtmV2Keys,
  useApproveGtmOutbox,
  useRejectGtmOutbox,
  useRunGtmAgentBrief,
} from '@/lib/gtm-v2';

type OutreachLanguage = 'EN' | 'FR' | 'ES' | 'PT';

interface BriefPreset {
  label: string;
  brief: string;
  campaignName: string;
  industry: string;
  persona: string;
  region: string;
}

const BRIEF_PRESETS: readonly BriefPreset[] = [
  {
    label: 'Series B FinTech CROs in Europe',
    brief:
      'Target Series B FinTech CROs in Europe scaling enterprise outbound with verified proof rooms and human-approved multi-channel outreach.',
    campaignName: 'Europe Series B FinTech CROs',
    industry: 'FinTech',
    persona: 'CRO',
    region: 'Europe',
  },
  {
    label: 'SaaS VP RevOps scaling outbound',
    brief:
      'Reach SaaS VP RevOps leaders scaling outbound across email and LinkedIn with strict deliverability guardrails and Rain expertise routing.',
    campaignName: 'SaaS VP RevOps Outbound',
    industry: 'SaaS',
    persona: 'VP RevOps',
    region: 'EMEA',
  },
  {
    label: 'Enterprise AI buyers needing booking',
    brief:
      'Engage enterprise AI buyers evaluating sovereign GTM execution, pairing tailored brief summaries with direct round-robin calendar booking.',
    campaignName: 'Enterprise AI Booking Motion',
    industry: 'Enterprise AI',
    persona: 'Head of AI & GTM',
    region: 'Global',
  },
];

const LANGUAGES: readonly OutreachLanguage[] = ['EN', 'FR', 'ES', 'PT'];

function formatMinorMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(0)} ${currency.toUpperCase()}`;
  }
}

function formatRoyaltiesUsd(microcents: number): string {
  const dollars = microcents / 100_000_000;
  if (dollars === 0) return '$0.00';
  if (dollars < 0.01) return `$${dollars.toFixed(4)}`;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

function isPendingApproval(status: string): boolean {
  return status === 'needs_approval' || status === 'pending_approval';
}

function parseCitedSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const [idAndVer] = entry.split('#');
      const [skillId] = (idAndVer ?? entry).split('@');
      if (skillId) out.push(skillId);
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const id =
        typeof obj.skill_id === 'string'
          ? obj.skill_id
          : typeof obj.id === 'string'
            ? obj.id
            : null;
      if (id) out.push(id);
    }
  }
  return out;
}

function parseHumanizerPassed(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return true;
  const obj = raw as Record<string, unknown>;
  const source =
    obj.humanizer && typeof obj.humanizer === 'object'
      ? (obj.humanizer as Record<string, unknown>)
      : obj;
  if (typeof source.passed === 'boolean') return source.passed;
  if (Array.isArray(source.violations)) return source.violations.length === 0;
  return true;
}

function intentToneClass(intent: string): string {
  if (intent === 'interested' || intent === 'referral') {
    return 'bg-pousse-soft text-averse';
  }
  if (intent === 'objection' || intent === 'unsubscribe') {
    return 'bg-eclaircie-soft text-averse';
  }
  return 'bg-bruine text-averse dark:bg-muted dark:text-foreground';
}

function formatIntentLabel(intent: string): string {
  return intent.replaceAll('_', ' ');
}

function deriveCampaignName(briefText: string, preset: BriefPreset | null): string {
  if (preset && briefText.trim() === preset.brief) return preset.campaignName;
  const cleaned = briefText.trim().replace(/\s+/g, ' ');
  if (cleaned.length <= 56) return cleaned;
  return `${cleaned.slice(0, 53).trim()}...`;
}

export function ElephantCommandCenter() {
  const qc = useQueryClient();
  const { data: user } = useMe();
  const sections = user?.sections ?? [];
  const mountedAtRef = useRef(Date.now());

  const canCrm = hasSection(sections, 'gtm.crm');
  const canOutreach = hasSection(sections, 'gtm.outreach');
  const canInbox = hasSection(sections, 'gtm.inbox');
  const canSkills = hasSection(sections, 'gtm.skills');
  const canAgent = hasSection(sections, 'gtm.agent');
  const canAdminVideos = hasSection(sections, 'platform.admin');

  // Selix Natural-Language Brief Studio state
  const [briefText, setBriefText] = useState('');
  const [activePreset, setActivePreset] = useState<BriefPreset | null>(null);
  const [channelEmail, setChannelEmail] = useState(true);
  const [channelLinkedin, setChannelLinkedin] = useState(true);
  const [language, setLanguage] = useState<OutreachLanguage>('EN');
  const [lastBriefResult, setLastBriefResult] = useState<AgentBriefResponse | null>(null);
  const [actingDraftId, setActingDraftId] = useState<string | null>(null);

  // Live workspace queries
  const pipelinesQuery = useQuery({
    queryKey: gtmV2Keys.pipelines(),
    queryFn: ({ signal }) => gtmV2Fetch<PipelineRecord[]>('/crm/pipelines', { signal }),
    enabled: canCrm,
    retry: false,
  });

  const primaryPipelineId = pipelinesQuery.data?.[0]?.id ?? null;

  const aggregatesQuery = useQuery({
    queryKey: gtmV2Keys.pipelineAggregates(primaryPipelineId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<PipelineAggregateRecord[]>(
        `/crm/pipelines/${encodeURIComponent(primaryPipelineId ?? '')}/aggregates`,
        { signal },
      ),
    enabled: canCrm && Boolean(primaryPipelineId),
    retry: false,
  });

  const dealsQuery = useQuery({
    queryKey: gtmV2Keys.pipelineBoard(primaryPipelineId ?? ''),
    queryFn: ({ signal }) =>
      gtmV2Fetch<DealRecord[]>(
        `/crm/pipelines/${encodeURIComponent(primaryPipelineId ?? '')}/board`,
        { signal },
      ),
    enabled: canCrm && Boolean(primaryPipelineId),
    retry: false,
  });

  const contactsQuery = useQuery({
    queryKey: gtmV2Keys.contacts(),
    queryFn: ({ signal }) => gtmV2Fetch<ContactRecord[]>('/crm/contacts', { signal }),
    enabled: canCrm,
    retry: false,
  });

  const outboxQuery = useQuery({
    queryKey: gtmV2Keys.outbox(),
    queryFn: ({ signal }) => gtmV2Fetch<OutboxMessageRecord[]>('/outreach/outbox', { signal }),
    enabled: canOutreach,
    retry: false,
  });

  const inboxQuery = useQuery({
    queryKey: gtmV2Keys.inboxThreads({ status: 'open' }),
    queryFn: ({ signal }) =>
      gtmV2Fetch<InboxThreadRecord[]>('/inbox/threads?status=open', { signal }),
    enabled: canInbox,
    retry: false,
  });

  const skillsQuery = useQuery({
    queryKey: gtmV2Keys.skills(),
    queryFn: ({ signal }) => gtmV2Fetch<SkillsCatalogResponse>('/skills', { signal }),
    enabled: canSkills,
    retry: false,
  });

  const royaltiesQuery = useQuery({
    queryKey: gtmV2Keys.royalties(),
    queryFn: ({ signal }) => gtmV2Fetch<RainRoyaltySummary[]>('/skills/royalties', { signal }),
    enabled: canSkills,
    retry: false,
  });

  // Mutations
  const runBrief = useRunGtmAgentBrief();
  const approveOutbox = useApproveGtmOutbox();
  const rejectOutbox = useRejectGtmOutbox();

  const clearSampleMutation = useMutation({
    mutationFn: () => gtmV2Fetch<unknown>('/workspace/clear-sample', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2'] });
      toast.success({
        title: 'Sample data cleared',
        description: 'Workspace records have been cleared for live entry.',
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not clear sample data',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    },
  });

  const resetWorkspaceMutation = useMutation({
    mutationFn: () => gtmV2Fetch<unknown>('/workspace/reset', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2'] });
      toast.success({
        title: 'Starter workspace reloaded',
        description: 'Seeded pipeline, Rain skills, approvals, and inbox threads are ready.',
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not reload starter workspace',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    },
  });

  // Derived metrics & views
  const contactById = useMemo(() => {
    const map = new Map<string, ContactRecord>();
    for (const contact of contactsQuery.data ?? []) {
      map.set(contact.id, contact);
    }
    return map;
  }, [contactsQuery.data]);

  const pipelineStats = useMemo(() => {
    const aggs = aggregatesQuery.data ?? [];
    if (aggs.length > 0) {
      const totalMinor = aggs.reduce((acc, row) => acc + row.total_amount_minor, 0);
      const dealCount = aggs.reduce((acc, row) => acc + row.deal_count, 0);
      const currency = aggs[0]?.currency ?? 'USD';
      return { totalMinor, dealCount, currency };
    }
    const deals = dealsQuery.data ?? [];
    const totalMinor = deals.reduce((acc, deal) => acc + deal.amount_minor, 0);
    const currency = deals[0]?.currency ?? 'USD';
    return { totalMinor, dealCount: deals.length, currency };
  }, [aggregatesQuery.data, dealsQuery.data]);

  const pendingDrafts = useMemo(
    () => (outboxQuery.data ?? []).filter((draft) => isPendingApproval(draft.status)),
    [outboxQuery.data],
  );

  const pendingChannelBreakdown = useMemo(() => {
    let email = 0;
    let linkedin = 0;
    for (const draft of pendingDrafts) {
      const channel = draft.channel.toLowerCase();
      if (channel.includes('linkedin')) linkedin += 1;
      else if (channel === 'email') email += 1;
    }
    return { email, linkedin };
  }, [pendingDrafts]);

  const openThreads = useMemo(
    () => (inboxQuery.data ?? []).filter((thread) => thread.status !== 'handled'),
    [inboxQuery.data],
  );

  const interestedRepliesCount = useMemo(
    () => openThreads.filter((thread) => thread.latest_intent === 'interested').length,
    [openThreads],
  );

  const activeSkills = useMemo(() => {
    const cached = (skillsQuery.data?.cached_skills ?? []).filter(
      (skill) => !skill.kill_switch_revoked,
    );
    if (cached.length > 0) {
      return cached.map((skill) => ({
        skillId: skill.skill_id,
        category: skill.category,
        author: skill.author_name,
        royaltyBps: skill.royalty_bps,
        version: skill.version,
      }));
    }
    return (skillsQuery.data?.rain_catalog ?? []).map((skill) => ({
      skillId: skill.skill_id,
      category: skill.category,
      author: skill.author_name,
      royaltyBps: skill.royalty_bps,
      version: skill.latest_version,
    }));
  }, [skillsQuery.data]);

  const totalRoyaltyMicrocents = useMemo(
    () =>
      (royaltiesQuery.data ?? []).reduce(
        (sum, item) => sum + item.real_royalty_microcents + item.simulated_royalty_microcents,
        0,
      ),
    [royaltiesQuery.data],
  );

  const errors = [
    pipelinesQuery.error,
    aggregatesQuery.error,
    dealsQuery.error,
    outboxQuery.error,
    inboxQuery.error,
    skillsQuery.error,
    royaltiesQuery.error,
  ];

  async function handleBriefSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = briefText.trim();
    if (!trimmed || !canAgent) return;

    const channels: string[] = [];
    if (channelEmail) channels.push('email');
    if (channelLinkedin) channels.push('linkedin');
    if (channels.length === 0) channels.push('email');

    const payload: AgentBriefRequest = {
      campaign_name: deriveCampaignName(trimmed, activePreset),
      offer_summary: trimmed,
      brief_text: trimmed,
      channels,
      icp: {
        language: language.toLowerCase(),
        industry: activePreset?.industry ?? null,
        persona: activePreset?.persona ?? null,
        region: activePreset?.region ?? null,
      },
    };

    try {
      const result = await runBrief.mutateAsync(payload);
      setLastBriefResult(result);
      toast.success({
        title: 'Brief completed',
        description: `Scored ${result.contact_scores.length} contact(s) and queued ${result.drafts.length} draft(s) for approval.`,
      });
    } catch (err) {
      toast.error({
        title: 'Brief execution failed',
        description: err instanceof Error ? err.message : 'Check GTM Core connectivity and try again.',
      });
    }
  }

  async function handleApproveDraft(draft: OutboxMessageRecord) {
    setActingDraftId(draft.id);
    try {
      const dwell = Math.max(1500, Date.now() - mountedAtRef.current);
      await approveOutbox.mutateAsync({
        id: draft.id,
        input: {
          expected_approval_hash: draft.approval_hash,
          review_dwell_ms: dwell,
          reason: 'Approved in Elephant Command Center',
        },
      });
      toast.success({
        title: 'Draft approved',
        description: `Ready for dispatch to ${draft.recipient_canonical}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Approval blocked',
        description: err instanceof Error ? err.message : 'Try again in Outbound Studio.',
      });
    } finally {
      setActingDraftId(null);
    }
  }

  async function handleRejectDraft(draft: OutboxMessageRecord) {
    setActingDraftId(draft.id);
    try {
      await rejectOutbox.mutateAsync({
        id: draft.id,
        input: { reason: 'Rejected in Elephant Command Center' },
      });
      toast.success({ title: 'Draft rejected' });
    } catch (err) {
      toast.error({
        title: 'Could not reject draft',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setActingDraftId(null);
    }
  }

  const libraryHref = canAdminVideos ? '/admin/videos' : '/screenings';
  const bookingPath = '/book/founders-discovery';

  async function handleCopyBookingLink() {
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${bookingPath}` : bookingPath;
    try {
      await navigator.clipboard.writeText(fullUrl);
      toast.success({
        title: 'Booking link copied',
        description: fullUrl,
      });
    } catch {
      toast.error({
        title: 'Could not copy booking link',
        description: `Open ${bookingPath} directly to test scheduling.`,
      });
    }
  }

  return (
    <div className="grid gap-8">
      <GtmCoreStatusBanner errors={errors} />

      {/* Top Hero: Selix Natural-Language Brief Studio */}
      <section
        aria-label="Selix Natural-Language Brief Studio"
        className="rounded-3xl border border-averse-mid/60 bg-averse p-6 text-white shadow-card sm:p-8"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl space-y-1.5">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-pousse">
              Selix Brief Studio
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Elephant Command Center
            </h1>
            <p className="text-sm leading-relaxed text-white/75">
              Describe your offer and target buyer to route signed Rain skills, score fit across your
              CRM, and queue human-reviewed Email and LinkedIn drafts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyBookingLink()}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse"
            >
              <Copy className="size-3.5 text-pousse" aria-hidden="true" />
              <span>Copy Booking Link</span>
            </button>
            <Link
              to={bookingPath}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-pousse/45 bg-pousse/15 px-3.5 text-xs font-semibold text-pousse transition-colors hover:bg-pousse/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse"
            >
              <Calendar className="size-3.5" aria-hidden="true" />
              <span>Open Booking Page</span>
            </Link>
            <Link
              to="/gtm/agent"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse"
            >
              <span>Open Agent Lenses</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <form onSubmit={(e) => void handleBriefSubmit(e)} className="mt-6 grid gap-4">
          <textarea
            rows={3}
            value={briefText}
            onChange={(event) => {
              setBriefText(event.target.value);
              if (activePreset && event.target.value !== activePreset.brief) {
                setActivePreset(null);
              }
            }}
            aria-label="Describe your offer and target buyer"
            placeholder="Describe your offer and target buyer..."
            className="w-full resize-none rounded-2xl border border-averse-mid bg-averse-deep/80 px-4 py-3.5 text-sm leading-relaxed text-white placeholder:text-white/45 transition-[border-color] focus-visible:border-pousse focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pousse"
          />

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-white/55">
              Presets
            </span>
            {BRIEF_PRESETS.map((preset) => {
              const selected = activePreset?.label === preset.label;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setActivePreset(preset);
                    setBriefText(preset.brief);
                  }}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse',
                    selected
                      ? 'border-pousse bg-pousse text-averse'
                      : 'border-white/15 bg-white/6 text-white/85 hover:border-white/30 hover:bg-white/12',
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-4">
            <div className="flex flex-wrap items-center gap-4">
              <div role="group" aria-label="Outreach channels" className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={channelEmail}
                  onClick={() => setChannelEmail((prev) => !prev)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse',
                    channelEmail
                      ? 'border-pousse/80 bg-pousse/15 text-pousse'
                      : 'border-white/15 text-white/60 hover:text-white/85',
                  )}
                >
                  Email
                </button>
                <button
                  type="button"
                  aria-pressed={channelLinkedin}
                  onClick={() => setChannelLinkedin((prev) => !prev)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse',
                    channelLinkedin
                      ? 'border-pousse/80 bg-pousse/15 text-pousse'
                      : 'border-white/15 text-white/60 hover:text-white/85',
                  )}
                >
                  LinkedIn
                </button>
              </div>

              <div
                role="group"
                aria-label="Outreach language"
                className="flex items-center rounded-full border border-white/15 bg-averse-deep/70 p-0.5"
              >
                {LANGUAGES.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    aria-pressed={language === lang}
                    onClick={() => setLanguage(lang)}
                    className={cn(
                      'rounded-full px-2.5 py-1 font-mono text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pousse',
                      language === lang
                        ? 'bg-pousse text-averse'
                        : 'text-white/70 hover:text-white',
                    )}
                  >
                    {lang}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={!canAgent || !briefText.trim() || runBrief.isPending}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-pousse px-5 text-sm font-semibold text-averse transition-colors hover:bg-pousse/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse disabled:pointer-events-none disabled:opacity-50"
            >
              {runBrief.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : null}
              <span>Run Brief &amp; Queue Drafts</span>
            </button>
          </div>
        </form>

        {lastBriefResult ? (
          <div
            role="status"
            className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-pousse/35 bg-averse-mid/65 px-4 py-3.5 text-sm"
          >
            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-white">
                <span className="text-pousse">Run {lastBriefResult.run.id}</span>
                <span>{lastBriefResult.contact_scores.length} contacts scored</span>
                <span>{lastBriefResult.drafts.length} drafts queued</span>
                <span>{lastBriefResult.routed_skills.length} Rain skills routed</span>
              </div>
              {lastBriefResult.routed_skills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {lastBriefResult.routed_skills.map((skill) => (
                    <span
                      key={skill.skill_id}
                      className="rounded-md border border-white/15 bg-averse-deep/70 px-2 py-0.5 font-mono text-[11px] text-white/85"
                    >
                      {skill.skill_id}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <Link
              to="/gtm/outbound"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90"
            >
              <span>Review Drafts →</span>
            </Link>
          </div>
        ) : null}
      </section>

      {/* 4 Clean Metric Tiles */}
      <section aria-label="Key GTM metrics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/gtm/crm"
          className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-averse/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Active Pipeline
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-heading tabular-nums">
            {formatMinorMoney(pipelineStats.totalMinor, pipelineStats.currency)}
          </p>
          <p className="mt-1.5 text-xs text-ardoise dark:text-muted-foreground">
            {pipelineStats.dealCount} {pipelineStats.dealCount === 1 ? 'active deal' : 'active deals'}
          </p>
        </Link>

        <Link
          to="/gtm/outbound"
          className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-averse/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
              Pending Approvals
            </p>
            {pendingDrafts.length > 0 ? (
              <span className="rounded-full bg-eclaircie-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-averse">
                Review
              </span>
            ) : null}
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-heading tabular-nums">
            {pendingDrafts.length}
          </p>
          <p className="mt-1.5 text-xs text-ardoise dark:text-muted-foreground">
            {pendingDrafts.length > 0
              ? `${pendingChannelBreakdown.email} Email, ${pendingChannelBreakdown.linkedin} LinkedIn`
              : 'Approval queue is clear'}
          </p>
        </Link>

        <Link
          to="/gtm/inbox"
          className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-averse/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Open Replies
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-heading tabular-nums">
            {openThreads.length}
          </p>
          <p className="mt-1.5 text-xs text-ardoise dark:text-muted-foreground">
            {interestedRepliesCount > 0
              ? `${interestedRepliesCount} classified interested`
              : 'Unified inbox monitored'}
          </p>
        </Link>

        <Link
          to="/gtm/skills"
          className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-averse/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Active Rain Skills
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-heading tabular-nums">
            {activeSkills.length}
          </p>
          <p className="mt-1.5 font-mono text-xs text-ardoise tabular-nums dark:text-muted-foreground">
            {formatRoyaltiesUsd(totalRoyaltyMicrocents)} est. royalties
          </p>
        </Link>
      </section>

      {/* Two-Column Operational Workspace */}
      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        {/* Left: Approval Queue */}
        <section
          aria-label="Approval Queue"
          className="rounded-2xl border border-border bg-card p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-heading">Approval Queue</h2>
              <p className="text-xs text-ardoise dark:text-muted-foreground">
                Ready to review before any live dispatch leaves Elephant.
              </p>
            </div>
            <Link
              to="/gtm/outbound"
              className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
            >
              <span>Inspect all</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>

          {pendingDrafts.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-heading">No drafts waiting for approval</p>
              <p className="mt-1 text-xs text-ardoise dark:text-muted-foreground">
                Submit a natural-language brief above to route Rain skills and generate fresh drafts.
              </p>
            </div>
          ) : (
            <ul className="mt-4 grid gap-3">
              {pendingDrafts.slice(0, 4).map((draft) => {
                const contact = contactById.get(draft.contact_id);
                const recipientLabel = contact?.full_name ?? draft.recipient_canonical;
                const citedSkills = parseCitedSkills(draft.skill_pins_json);
                const humanizerOk = parseHumanizerPassed(draft.gate_report_json);
                const busy = actingDraftId === draft.id;

                return (
                  <li
                    key={draft.id}
                    className="grid gap-3 rounded-xl border border-border bg-bruine/40 p-4 dark:bg-muted/35"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-heading">
                          {recipientLabel}
                        </span>
                        {contact?.title ? (
                          <span className="truncate text-xs text-ardoise dark:text-muted-foreground">
                            {contact.title}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase text-foreground">
                          {draft.channel}
                        </span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium',
                            humanizerOk
                              ? 'bg-pousse-soft text-averse'
                              : 'bg-eclaircie-soft text-averse',
                          )}
                        >
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          {humanizerOk ? 'Humanizer pass' : 'Review tone'}
                        </span>
                      </div>
                    </div>

                    <div className="grid gap-1">
                      {draft.subject ? (
                        <p className="text-sm font-medium text-foreground">{draft.subject}</p>
                      ) : null}
                      <p className="line-clamp-2 text-xs leading-relaxed text-ardoise dark:text-muted-foreground">
                        {draft.body_text}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {citedSkills.slice(0, 3).map((skillId) => (
                        <span
                          key={skillId}
                          className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          {skillId}
                        </span>
                      ))}
                      {draft.booking_url ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ardoise dark:text-muted-foreground">
                          <Calendar className="size-3" aria-hidden="true" />
                          Booking link attached
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApproveDraft(draft)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-3.5 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                      >
                        <Check className="size-3.5" aria-hidden="true" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRejectDraft(draft)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                      <Link
                        to="/gtm/outbound"
                        className="ml-auto inline-flex h-8 items-center gap-1 text-xs font-medium text-link hover:underline"
                      >
                        <span>Inspect in Studio</span>
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right: Live Replies & Active Rain Reservoir */}
        <div className="grid content-start gap-6">
          <section
            aria-label="Live Replies"
            className="rounded-2xl border border-border bg-card p-6"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border pb-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-heading">Live Replies</h2>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  Intent-classified threads awaiting response.
                </p>
              </div>
              <Link
                to="/gtm/inbox"
                className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                <span>Unified Inbox</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            {openThreads.length === 0 ? (
              <p className="py-8 text-center text-xs text-ardoise dark:text-muted-foreground">
                No open reply threads right now.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {openThreads.slice(0, 4).map((thread) => {
                  const contact = thread.contact_id
                    ? contactById.get(thread.contact_id)
                    : undefined;
                  return (
                    <li key={thread.id}>
                      <Link
                        to="/gtm/inbox"
                        className="block rounded-xl px-2 py-3 transition-colors hover:bg-bruine/55 dark:hover:bg-muted/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-heading">
                            {thread.subject || contact?.full_name || 'Reply thread'}
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                              intentToneClass(thread.latest_intent),
                            )}
                          >
                            {formatIntentLabel(thread.latest_intent)}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-ardoise dark:text-muted-foreground">
                          {thread.suggested_reply || `${thread.channel} conversation`}
                        </p>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="Active Rain Reservoir"
            className="rounded-2xl border border-border bg-card p-6"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border pb-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-heading">
                  Active Rain Reservoir
                </h2>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  Signed expertise skills routed into outbound briefs.
                </p>
              </div>
              <Link
                to="/gtm/skills"
                className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                <span>Browse Skills</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            {activeSkills.length === 0 ? (
              <p className="py-8 text-center text-xs text-ardoise dark:text-muted-foreground">
                No active Rain skills synced yet.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {activeSkills.slice(0, 4).map((skill) => (
                  <li key={skill.skillId}>
                    <Link
                      to="/gtm/skills"
                      className="flex items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-bruine/55 dark:hover:bg-muted/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-semibold text-heading">
                          {skill.skillId}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-ardoise dark:text-muted-foreground">
                          {skill.category} · {skill.author}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-bruine px-2.5 py-0.5 font-mono text-[11px] font-medium text-averse tabular-nums dark:bg-muted dark:text-foreground">
                        {(skill.royaltyBps / 100).toFixed(1)}%
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Quiet Footer Utility Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-ardoise dark:text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={clearSampleMutation.isPending}
            onClick={() => clearSampleMutation.mutate()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Clear sample data</span>
          </button>
          <button
            type="button"
            disabled={resetWorkspaceMutation.isPending}
            onClick={() => resetWorkspaceMutation.mutate()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reload starter workspace</span>
          </button>
        </div>
        <Link
          to={libraryHref}
          className="inline-flex items-center gap-1 font-medium text-link hover:underline"
        >
          <span>Proof &amp; Video Library</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </footer>
    </div>
  );
}
