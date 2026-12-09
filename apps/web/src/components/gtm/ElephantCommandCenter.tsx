import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasSection } from '@vision/core';
import type {
  AgentBriefRequest,
  AgentBriefResponse,
  CompanyRecord,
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
  Bot,
  Calendar,
  CalendarRange,
  Check,
  Clapperboard,
  Columns2,
  Copy,
  ExternalLink,
  FilePenLine,
  Globe,
  Hash,
  Inbox,
  Kanban,
  Loader2,
  MessageSquare,
  Plug,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import {
  RainActivityHeatmap,
  RainFunnelChart,
  RainScoreConstellation,
} from '@/components/insights/RainInsightsCharts';
import { useWorkspace } from '@/components/shell/WorkspaceContext';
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
import { useMacroChannels, useMacroTasks } from '@/lib/macro-workspace';

type OutreachLanguage = 'EN' | 'FR' | 'ES' | 'PT';

interface BriefPreset {
  label: string;
  brief: string;
  campaignName: string;
  industry: string;
  persona: string;
  region: string;
}

interface LaunchCardSpec {
  label: string;
  subtitle: string;
  to: string;
  splitRoute: string;
  icon: LucideIcon;
  tone: 'averse' | 'pousse' | 'eclaircie';
}

const LAUNCH_CARDS: readonly LaunchCardSpec[] = [
  {
    label: 'Team Messages',
    subtitle: 'Channels, inline threads & @Elephant',
    to: '/chat',
    splitRoute: '/chat',
    icon: MessageSquare,
    tone: 'pousse',
  },
  {
    label: 'LinkedIn Autopilot',
    subtitle: 'Safe outreach sequences & approvals',
    to: '/gtm/outbound',
    splitRoute: '/gtm/outbound',
    icon: Send,
    tone: 'averse',
  },
  {
    label: 'Event Planning',
    subtitle: 'Live web attendee radar & VIP dinners',
    to: '/gtm/events',
    splitRoute: '/gtm/events',
    icon: CalendarRange,
    tone: 'pousse',
  },
  {
    label: 'Landing Pages',
    subtitle: 'Custom buyer rooms with proof reels',
    to: '/landings',
    splitRoute: '/landings',
    icon: Globe,
    tone: 'pousse',
  },
  {
    label: 'E-Signature',
    subtitle: 'NDAs, MSAs & native Elephant Sign',
    to: '/sign',
    splitRoute: '/sign',
    icon: FilePenLine,
    tone: 'eclaircie',
  },
  {
    label: 'Videos & Reels',
    subtitle: 'Customer proof & tracked screenings',
    to: '/library',
    splitRoute: '/library',
    icon: Clapperboard,
    tone: 'averse',
  },
  {
    label: 'Elephant AI',
    subtitle: 'Campaign briefs & Rain playbooks',
    to: '/gtm/agent',
    splitRoute: '/gtm/agent',
    icon: Bot,
    tone: 'eclaircie',
  },
];

const BRIEF_PRESETS: readonly BriefPreset[] = [
  {
    label: 'Launch LinkedIn outreach to FinTech CROs',
    brief:
      'Target Series B FinTech CROs in Europe scaling enterprise outbound with verified proof rooms and human-approved Email and LinkedIn outreach.',
    campaignName: 'Europe Series B FinTech CROs',
    industry: 'FinTech',
    persona: 'CRO',
    region: 'Europe',
  },
  {
    label: 'Draft follow-up for warm replies',
    brief:
      'Draft concise, grounded follow-ups for interested enterprise buyers with direct founder booking links and tailored customer proof videos.',
    campaignName: 'Warm Replies Follow-Up',
    industry: 'SaaS',
    persona: 'VP RevOps',
    region: 'EMEA',
  },
  {
    label: 'Prepare Q2 pipeline brief',
    brief:
      'Synthesize active Q2 enterprise opportunities, score top target buyers, and queue cited Email and LinkedIn drafts ready for founder approval.',
    campaignName: 'Q2 Enterprise Pipeline Brief',
    industry: 'Enterprise AI',
    persona: 'Head of Revenue',
    region: 'Global',
  },
];

const LANGUAGES: readonly OutreachLanguage[] = ['EN', 'FR', 'ES', 'PT'];

const SKILL_ACRONYMS: Readonly<Record<string, string>> = {
  ai: 'AI',
  b2b: 'B2B',
  cro: 'CRO',
  crm: 'CRM',
  dm: 'DM',
  emea: 'EMEA',
  fintech: 'FinTech',
  gdpr: 'GDPR',
  gtm: 'GTM',
  icp: 'ICP',
  insurtech: 'InsurTech',
  linkedin: 'LinkedIn',
  meddpicc: 'MEDDPICC',
  revops: 'RevOps',
  saas: 'SaaS',
  wasm: 'WASM',
};

const SKILL_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  account_research: 'Account Research',
  email_framework: 'Email Framework',
  icp_offer: 'ICP & Offer',
  linkedin_etiquette: 'LinkedIn',
  objection_handling: 'Objection Handling',
  vertical_playbook: 'Vertical Playbook',
  sales_methodology: 'Sales Methodology',
  prospecting: 'Prospecting',
  signals: 'Buying Signals',
  outbound: 'Outbound',
  booking: 'Booking',
};

function formatChannelLabel(channel: string): string {
  const key = channel.trim().toLowerCase();
  if (key === 'linkedin_dm' || key === 'linkedin') return 'LinkedIn';
  if (key === 'linkedin_invite') return 'LinkedIn Invite';
  if (key === 'email') return 'Email';
  return key
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => SKILL_ACRONYMS[word] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function formatSkillLabel(skillId: string): string {
  const cleanId = skillId.split('@')[0]?.split('#')[0] ?? skillId;
  const segments = cleanId.split('.').filter(Boolean);
  const slug =
    segments[0] === 'rain' && segments[1] === 'elephant' && segments.length > 2
      ? segments.slice(2).join('-')
      : segments[0] === 'rain' && segments.length > 1
        ? segments.slice(1).join('-')
        : cleanId;

  return slug
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      return SKILL_ACRONYMS[lower] ?? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
}

function formatSkillCategory(category: string): string {
  const key = category.trim().toLowerCase();
  if (SKILL_CATEGORY_LABELS[key]) return SKILL_CATEGORY_LABELS[key]!;
  return key
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => SKILL_ACRONYMS[word] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function formatDraftFallbackTitle(channel: string, recipient: string): string {
  const key = channel.trim().toLowerCase();
  if (key === 'linkedin_invite') return `LinkedIn invite for ${recipient}`;
  if (key === 'linkedin_dm' || key === 'linkedin') return `LinkedIn draft for ${recipient}`;
  if (key === 'email') return `Email draft for ${recipient}`;
  return `${formatChannelLabel(channel)} draft for ${recipient}`;
}

function humanizeActivityText(text: string): string {
  return text
    .replace(/\blinkedin_invite\s+draft\s+for\b/gi, 'LinkedIn invite for')
    .replace(/\blinkedin_invite\b/gi, 'LinkedIn invite')
    .replace(/\blinkedin_dm\s+draft\s+for\b/gi, 'LinkedIn draft for')
    .replace(/\blinkedin_dm\b/gi, 'LinkedIn');
}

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

function safeArrayCount(raw: unknown): number {
  if (Array.isArray(raw)) return raw.length;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items.length;
    if (Array.isArray(obj.envelopes)) return obj.envelopes.length;
    if (Array.isArray(obj.landings)) return obj.landings.length;
  }
  return 0;
}

export function ElephantCommandCenter() {
  const qc = useQueryClient();
  const { data: user } = useMe();
  const { openSplit } = useWorkspace();
  const sections = user?.sections ?? [];
  const mountedAtRef = useRef(Date.now());

  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Command Center · Elephant';
    return () => {
      if (document.title === 'Command Center · Elephant') {
        document.title = prevTitle || 'Elephant';
      }
    };
  }, []);

  const canCrm = hasSection(sections, 'gtm.crm');
  const canOutreach = hasSection(sections, 'gtm.outreach');
  const canInbox = hasSection(sections, 'gtm.inbox');
  const canSkills = hasSection(sections, 'gtm.skills');
  const canAgent = hasSection(sections, 'gtm.agent');
  const canShares = hasSection(sections, 'shares');
  const canAdminVideos = hasSection(sections, 'platform.admin');

  // Unified Elephant AI prompt state
  const [briefText, setBriefText] = useState('');
  const [activePreset, setActivePreset] = useState<BriefPreset | null>(null);
  const [channelEmail, setChannelEmail] = useState(true);
  const [channelLinkedin, setChannelLinkedin] = useState(true);
  const [language, setLanguage] = useState<OutreachLanguage>('EN');
  const [lastBriefResult, setLastBriefResult] = useState<AgentBriefResponse | null>(null);
  const [actingDraftId, setActingDraftId] = useState<string | null>(null);

  // Core workspace queries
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

  const companiesQuery = useQuery({
    queryKey: gtmV2Keys.companies(),
    queryFn: ({ signal }) => gtmV2Fetch<CompanyRecord[]>('/crm/companies', { signal }),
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

  // Collaborative & closing queries (non-blocking)
  const channelsQuery = useMacroChannels(canCrm);
  const tasksQuery = useMacroTasks(canCrm);

  const envelopesQuery = useQuery({
    queryKey: ['home-cockpit', 'envelopes'],
    queryFn: async ({ signal }) => {
      try {
        return await gtmV2Fetch<unknown>('/sign/envelopes', { signal });
      } catch {
        return [];
      }
    },
    enabled: canShares,
    retry: false,
    staleTime: 30_000,
  });

  const landingsQuery = useQuery({
    queryKey: ['home-cockpit', 'landings'],
    queryFn: async ({ signal }) => {
      try {
        return await gtmV2Fetch<unknown>('/landings', { signal });
      } catch {
        return [];
      }
    },
    enabled: canOutreach || canShares,
    retry: false,
    staleTime: 30_000,
  });

  // Mutations
  const runBrief = useRunGtmAgentBrief();
  const approveOutbox = useApproveGtmOutbox();
  const rejectOutbox = useRejectGtmOutbox();

  const clearSampleMutation = useMutation({
    mutationFn: () => gtmV2Fetch<unknown>('/workspace/clear-sample', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gtm-v2'] });
      void qc.invalidateQueries({ queryKey: ['macro-workspace'] });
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
      void qc.invalidateQueries({ queryKey: ['macro-workspace'] });
      toast.success({
        title: 'Starter workspace reloaded',
        description: 'Pipeline, Rain playbooks, channels, drafts, and inbox threads are ready.',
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

  const activeChannels = channelsQuery.data ?? [];
  const openTaskCount = (tasksQuery.data ?? []).filter((t) => t.status !== 'done').length;
  const envelopeCount = safeArrayCount(envelopesQuery.data);
  const landingCount = safeArrayCount(landingsQuery.data);

  const recentFeed = useMemo(() => {
    const entries: Array<{
      id: string;
      kind: 'Messages' | 'Outreach' | 'Inbox';
      title: string;
      detail: string;
      href: string;
    }> = [];

    for (const ch of activeChannels.slice(0, 3)) {
      if (!ch.latest_message_preview) continue;
      entries.push({
        id: `feed-ch-${ch.id}`,
        kind: 'Messages',
        title: `${ch.name}${ch.latest_author ? ` · ${ch.latest_author}` : ''}`,
        detail: humanizeActivityText(ch.latest_message_preview),
        href: `/chat?channel=${encodeURIComponent(ch.id)}`,
      });
    }

    for (const draft of pendingDrafts.slice(0, 2)) {
      const contact = contactById.get(draft.contact_id);
      const recipientLabel = contact?.full_name ?? draft.recipient_canonical;
      const rawTitle = draft.subject
        ? humanizeActivityText(draft.subject)
        : formatDraftFallbackTitle(draft.channel, recipientLabel);
      entries.push({
        id: `feed-out-${draft.id}`,
        kind: 'Outreach',
        title: rawTitle,
        detail: humanizeActivityText(draft.body_text.slice(0, 110)),
        href: '/gtm/outbound',
      });
    }

    for (const thread of openThreads.slice(0, 2)) {
      entries.push({
        id: `feed-in-${thread.id}`,
        kind: 'Inbox',
        title: thread.subject ? humanizeActivityText(thread.subject) : 'Open prospect thread',
        detail: humanizeActivityText(
          thread.suggested_reply || `${formatIntentLabel(thread.latest_intent)} reply awaiting response`,
        ),
        href: '/gtm/inbox',
      });
    }

    return entries.slice(0, 5);
  }, [activeChannels, contactById, openThreads, pendingDrafts]);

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
        title: 'Elephant AI brief ready',
        description: `Scored ${result.contact_scores.length} contact(s) and queued ${result.drafts.length} draft(s) for review.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not run Elephant AI brief',
        description: err instanceof Error ? err.message : 'Check workspace connectivity and try again.',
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
        description: `Ready to send to ${draft.recipient_canonical}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Approval blocked',
        description: err instanceof Error ? err.message : 'Review in LinkedIn & Outreach.',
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
      toast.success({ title: 'Draft archived' });
    } catch (err) {
      toast.error({
        title: 'Could not reject draft',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setActingDraftId(null);
    }
  }

  const libraryHref = canAdminVideos ? '/library' : '/screenings';
  const bookingPath = '/book/founders-discovery';
  const firstName = user?.name?.trim().split(/\s+/)[0] ?? null;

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
        description: `Open ${bookingPath} directly to share scheduling.`,
      });
    }
  }

  return (
    <div className="grid gap-7">
      <GtmCoreStatusBanner errors={errors} />

      {/* Top Hero Card: Calm Founder Cockpit & Unified Elephant AI Bar */}
      <section
        aria-label="Elephant AI Prompt Studio"
        className="relative overflow-hidden rounded-3xl border border-averse-mid/60 bg-averse p-6 text-white shadow-card sm:p-8"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-pousse/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 left-1/3 size-64 rounded-full bg-eclaircie/10 blur-3xl"
        />

        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-pousse">
                ELEPHANT · RAIN WORKSPACE
              </p>
              {firstName ? (
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/85">
                  Welcome back, {firstName}
                </span>
              ) : null}
            </div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Elephant Command Center
            </h1>
            <p className="text-sm leading-relaxed text-white/75 sm:text-[15px]">
              Run LinkedIn outreach, manage deals, build landing pages, share videos, and close
              agreements from one calm workspace.
            </p>
          </div>

          <div className="hidden items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-3 py-1.5 font-mono text-[11px] text-white/75 lg:inline-flex">
            <span>⌘K Search</span>
            <span className="opacity-40">·</span>
            <span>C Create</span>
            <span className="opacity-40">·</span>
            <span>\ Split</span>
          </div>
        </div>

        {/* Unified Elephant AI Prompt Bar */}
        <form onSubmit={(e) => void handleBriefSubmit(e)} className="relative mt-6 grid gap-3.5">
          <div className="rounded-2xl border border-white/15 bg-averse-deep/85 p-3 transition-colors focus-within:border-pousse/80">
            <textarea
              rows={2}
              value={briefText}
              onChange={(event) => {
                setBriefText(event.target.value);
                if (activePreset && event.target.value !== activePreset.brief) {
                  setActivePreset(null);
                }
              }}
              aria-label="Ask Elephant AI anything"
              placeholder="Ask Elephant AI to launch LinkedIn outreach, draft warm follow-ups, or prepare a pipeline brief..."
              className="w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-relaxed text-white placeholder:text-white/45 focus:outline-none"
            />

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div role="group" aria-label="Outreach channels" className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={channelEmail}
                    onClick={() => setChannelEmail((prev) => !prev)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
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
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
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
                  className="flex items-center rounded-full border border-white/15 bg-averse/80 p-0.5"
                >
                  {LANGUAGES.map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      aria-pressed={language === lang}
                      onClick={() => setLanguage(lang)}
                      className={cn(
                        'rounded-full px-2.5 py-1 font-mono text-[11px] font-medium transition-colors',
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
                className="inline-flex h-9 items-center justify-center gap-2 rounded-full border border-transparent bg-pousse px-5 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:pointer-events-none disabled:border-white/15 disabled:bg-white/12 disabled:text-white/55 disabled:opacity-100"
              >
                {runBrief.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="size-3.5" aria-hidden="true" />
                )}
                <span>Run with Elephant AI</span>
              </button>
            </div>
          </div>

          {/* 1-Click Founder Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-white/55">
              Try a preset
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
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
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
        </form>

        {/* Quick Action Bar */}
        <div className="relative mt-5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
          <Link
            to="/gtm/outbound"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-pousse/45 bg-pousse/15 px-3.5 text-xs font-semibold text-pousse transition-colors hover:bg-pousse/25"
          >
            <Send className="size-3.5" aria-hidden="true" />
            <span>Start LinkedIn Autopilot</span>
          </Link>
          <Link
            to="/gtm/events"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/14"
          >
            <CalendarRange className="size-3.5 text-pousse" aria-hidden="true" />
            <span>Plan Event</span>
          </Link>
          <Link
            to="/landings"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/14"
          >
            <Globe className="size-3.5 text-pousse" aria-hidden="true" />
            <span>Build Landing Page</span>
          </Link>
          <Link
            to="/sign"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/14"
          >
            <FilePenLine className="size-3.5 text-eclaircie" aria-hidden="true" />
            <span>Send Agreement</span>
          </Link>
          <button
            type="button"
            onClick={() => void handleCopyBookingLink()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/14"
          >
            <Copy className="size-3.5 text-pousse" aria-hidden="true" />
            <span>Copy Booking Link</span>
          </button>
        </div>

        {lastBriefResult ? (
          <div
            role="status"
            className="relative mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-pousse/35 bg-averse-mid/65 px-4 py-3 text-sm"
          >
            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-white">
                <span className="text-pousse">Run {lastBriefResult.run.id}</span>
                <span>{lastBriefResult.contact_scores.length} contacts scored</span>
                <span>{lastBriefResult.drafts.length} drafts queued</span>
                <span>{lastBriefResult.routed_skills.length} Rain playbooks routed</span>
              </div>
              {lastBriefResult.routed_skills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {lastBriefResult.routed_skills.map((skill) => (
                    <span
                      key={skill.skill_id}
                      title={skill.skill_id}
                      className="rounded-md border border-white/15 bg-averse-deep/70 px-2 py-0.5 text-[11px] font-medium text-white/90"
                    >
                      {formatSkillLabel(skill.skill_id)}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <Link
              to="/gtm/outbound"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90"
            >
              <span>Review Drafts →</span>
            </Link>
          </div>
        ) : null}
      </section>

      {/* 4 Clean, Spacious Executive Metric Cards */}
      <section aria-label="Key workspace metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          to="/gtm/crm"
          className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs transition-all hover:border-averse/45 hover:shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
              Active Pipeline
            </p>
            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-bruine text-averse dark:bg-muted dark:text-pousse">
              <Kanban className="size-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-bold tracking-tight text-heading tabular-nums">
            {formatMinorMoney(pipelineStats.totalMinor, pipelineStats.currency)}
          </p>
          <p className="mt-1.5 flex items-center justify-between text-xs text-ardoise dark:text-muted-foreground">
            <span>
              {pipelineStats.dealCount} {pipelineStats.dealCount === 1 ? 'open deal' : 'open deals'}
            </span>
            <ArrowRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
          </p>
        </Link>

        <Link
          to="/gtm/outbound"
          className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs transition-all hover:border-averse/45 hover:shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
              LinkedIn &amp; Outreach
            </p>
            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-pousse-soft text-averse dark:bg-pousse/20 dark:text-pousse">
              <Send className="size-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <p className="font-mono text-2xl font-bold tracking-tight text-heading tabular-nums">
              {pendingDrafts.length}
            </p>
            <span className="text-xs font-medium text-ardoise dark:text-muted-foreground">
              awaiting review
            </span>
          </div>
          <p className="mt-1.5 flex items-center justify-between text-xs text-ardoise dark:text-muted-foreground">
            <span>
              {pendingDrafts.length > 0
                ? `${pendingChannelBreakdown.email} Email, ${pendingChannelBreakdown.linkedin} LinkedIn`
                : 'Autopilot ready'}
            </span>
            <ArrowRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
          </p>
        </Link>

        <Link
          to="/gtm/inbox"
          className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs transition-all hover:border-averse/45 hover:shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
              Unread Replies
            </p>
            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-eclaircie-soft text-averse dark:bg-eclaircie/20 dark:text-eclaircie">
              <Inbox className="size-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <p className="font-mono text-2xl font-bold tracking-tight text-heading tabular-nums">
              {openThreads.length}
            </p>
            <span className="text-xs font-medium text-ardoise dark:text-muted-foreground">
              {openThreads.length === 1 ? 'open thread' : 'open threads'}
            </span>
          </div>
          <p className="mt-1.5 flex items-center justify-between text-xs text-ardoise dark:text-muted-foreground">
            <span>
              {interestedRepliesCount > 0
                ? `${interestedRepliesCount} interested`
                : 'Inbox monitored'}
            </span>
            <ArrowRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
          </p>
        </Link>

        <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs transition-all hover:border-averse/45 hover:shadow-card">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
              Closing &amp; Pages
            </p>
            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-bruine text-averse dark:bg-muted dark:text-pousse">
              <FilePenLine className="size-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 font-mono text-2xl font-bold tracking-tight text-heading tabular-nums">
            {landingCount} <span className="text-sm font-medium text-ardoise dark:text-muted-foreground">pages</span>
            <span className="mx-1.5 text-border">·</span>
            {envelopeCount} <span className="text-sm font-medium text-ardoise dark:text-muted-foreground">docs</span>
          </p>
          <div className="mt-1.5 flex items-center gap-3 text-xs font-medium">
            <Link to="/landings" className="text-link hover:underline">
              Landing Pages
            </Link>
            <span className="text-border">·</span>
            <Link to="/sign" className="text-link hover:underline">
              E-Signature
            </Link>
          </div>
        </div>
      </section>

      {/* Live Setup & Connections Strip */}
      <section aria-label="Workspace setup and connections" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          to="/gtm/outbound?tab=setup"
          className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 transition-colors hover:border-averse/45 hover:bg-bruine/25 dark:hover:bg-muted/40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-averse text-pousse">
              <Send className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-heading">LinkedIn Sync</p>
              <p className="truncate text-[11px] text-ardoise dark:text-muted-foreground">
                Pair browser &amp; pacing limits
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-ardoise" aria-hidden="true" />
        </Link>

        <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-pousse-soft text-averse">
              <Calendar className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-heading">Booking Link</p>
              <p className="truncate font-mono text-[10px] text-ardoise dark:text-muted-foreground">
                {bookingPath}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCopyBookingLink()}
              title="Copy booking link"
              aria-label="Copy booking URL"
              className="inline-flex size-7 items-center justify-center rounded-lg border border-border bg-bruine/55 text-averse transition-colors hover:border-averse/40 hover:bg-pousse dark:bg-muted dark:text-foreground dark:hover:text-averse"
            >
              <Copy className="size-3.5" aria-hidden="true" />
            </button>
            <Link
              to={bookingPath}
              title="Open Booking Page"
              aria-label="Open Booking Page"
              className="inline-flex size-7 items-center justify-center rounded-lg bg-averse text-pousse transition-colors hover:bg-averse-mid"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <Link
          to="/sign"
          className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 transition-colors hover:border-averse/45 hover:bg-bruine/25 dark:hover:bg-muted/40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-eclaircie-soft text-averse">
              <FilePenLine className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-heading">Elephant Sign</p>
              <p className="truncate text-[11px] text-ardoise dark:text-muted-foreground">
                Agreements &amp; SHA-256 signing rooms
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-ardoise" aria-hidden="true" />
        </Link>

        <Link
          to="/gtm/connections"
          className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 transition-colors hover:border-averse/45 hover:bg-bruine/25 dark:hover:bg-muted/40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-bruine text-averse dark:bg-muted dark:text-pousse">
              <Plug className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-heading">Integrations</p>
              <p className="truncate text-[11px] text-ardoise dark:text-muted-foreground">
                Mailboxes, calendar &amp; sync
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-ardoise" aria-hidden="true" />
        </Link>
      </section>

      {/* Quick Launch & Split-View Cards (3x2 spacious grid) */}
      <section aria-label="Quick workspace launchers" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Quick Launch &amp; Split View
          </h2>
          <span className="text-xs text-ardoise dark:text-muted-foreground">
            Click to open, or use the split icon to work side by side
          </span>
        </div>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {LAUNCH_CARDS.map((card) => {
            const Icon = card.icon;
            const iconBox =
              card.tone === 'pousse'
                ? 'bg-pousse text-averse'
                : card.tone === 'eclaircie'
                  ? 'bg-eclaircie-soft text-averse'
                  : 'bg-averse text-white dark:bg-muted dark:text-pousse';

            return (
              <div
                key={card.label}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs transition-all hover:border-averse/45 hover:shadow-card"
              >
                <Link to={card.to} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-xl', iconBox)}>
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-heading">
                      {card.label}
                    </span>
                    <span className="block truncate text-xs text-ardoise dark:text-muted-foreground">
                      {card.subtitle}
                    </span>
                  </span>
                </Link>

                <button
                  type="button"
                  onClick={() => openSplit(card.splitRoute)}
                  title={`Open ${card.label} in split view`}
                  aria-label={`Open ${card.label} in split view`}
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-border bg-bruine/55 text-ardoise transition-colors hover:border-pousse hover:bg-pousse hover:text-averse dark:bg-muted"
                >
                  <Columns2 className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Clean 2-Column Action Feed */}
      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        {/* Left: Ready to Send + Recent Activity */}
        <div className="grid content-start gap-6">
          <section
            aria-label="Approval Queue"
            className="rounded-2xl border border-border bg-card p-5 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
              <div>
                <h2 className="font-display text-lg font-semibold text-heading">Ready to Send</h2>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  Review and approve drafts before anything leaves Elephant.
                </p>
              </div>
              <Link
                to="/gtm/outbound"
                className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                <span>Open Outreach</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            {pendingDrafts.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm font-medium text-heading">All caught up</p>
                <p className="mt-1 text-xs text-ardoise dark:text-muted-foreground">
                  Ask Elephant AI above to generate fresh personalized Email and LinkedIn drafts.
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
                          <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                            {formatChannelLabel(draft.channel)}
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
                            {humanizerOk ? 'Tone verified' : 'Review tone'}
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
                            title={skillId}
                            className="rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground"
                          >
                            {formatSkillLabel(skillId)}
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
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-3.5 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:opacity-50"
                        >
                          <Check className="size-3.5" aria-hidden="true" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRejectDraft(draft)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                        >
                          <X className="size-3.5" aria-hidden="true" />
                          <span>Reject</span>
                        </button>
                        <Link
                          to="/gtm/outbound"
                          className="ml-auto inline-flex h-8 items-center gap-1 text-xs font-medium text-link hover:underline"
                        >
                          <span>Edit draft</span>
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Recent Activity Pulse */}
          {recentFeed.length > 0 ? (
            <section
              aria-label="Recent Workspace Activity"
              className="rounded-2xl border border-border bg-card p-5 shadow-xs"
            >
              <div className="flex items-center justify-between gap-3 border-b border-border pb-3.5">
                <div>
                  <h2 className="font-display text-lg font-semibold text-heading">
                    Recent Activity
                  </h2>
                  <p className="text-xs text-ardoise dark:text-muted-foreground">
                    Live updates across Messages, Outreach, and Inbox ({openTaskCount} open tasks).
                  </p>
                </div>
                <Link
                  to="/chat"
                  className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
                >
                  <span>Open Messages</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
              <ul className="mt-3 divide-y divide-border">
                {recentFeed.map((entry) => (
                  <li key={entry.id}>
                    <Link
                      to={entry.href}
                      className="flex items-start gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-bruine/55 dark:hover:bg-muted/50"
                    >
                      <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-bruine text-averse dark:bg-muted dark:text-pousse">
                        <Hash className="size-3" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-heading">
                            {entry.title}
                          </span>
                          <span className="rounded-full bg-bruine px-2 py-0.5 font-mono text-[9px] font-semibold uppercase text-averse dark:bg-muted dark:text-foreground">
                            {entry.kind}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-xs text-ardoise dark:text-muted-foreground">
                          {entry.detail}
                        </p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        {/* Right: Warm Replies & Active Rain Playbooks */}
        <div className="grid content-start gap-6">
          <section
            aria-label="Live Replies"
            className="rounded-2xl border border-border bg-card p-5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border pb-3.5">
              <div>
                <h2 className="font-display text-lg font-semibold text-heading">Warm Replies</h2>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  Live prospect conversations ready for a response.
                </p>
              </div>
              <Link
                to="/gtm/inbox"
                className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                <span>Open Inbox</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            {openThreads.length === 0 ? (
              <p className="py-8 text-center text-xs text-ardoise dark:text-muted-foreground">
                No unread reply threads right now.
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
                          {thread.suggested_reply || `${formatChannelLabel(thread.channel)} conversation`}
                        </p>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="Active Rain Playbooks"
            className="rounded-2xl border border-border bg-card p-5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border pb-3.5">
              <div>
                <h2 className="font-display text-lg font-semibold text-heading">
                  Active Rain Playbooks
                </h2>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  {activeSkills.length} active · {formatRoyaltiesUsd(totalRoyaltyMicrocents)} est. royalties
                </p>
              </div>
              <Link
                to="/gtm/skills"
                className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
              >
                <span>Browse Playbooks</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            {activeSkills.length === 0 ? (
              <p className="py-8 text-center text-xs text-ardoise dark:text-muted-foreground">
                No Rain playbooks synced yet.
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
                        <p className="truncate text-sm font-semibold text-heading">
                          {formatSkillLabel(skill.skillId)}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-ardoise/85 dark:text-muted-foreground">
                          {skill.skillId}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-ardoise dark:text-muted-foreground">
                          {formatSkillCategory(skill.category)} · {skill.author}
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

      {/* Rain Intelligence Pure-SVG Visuals */}
      {canCrm &&
      ((aggregatesQuery.data?.length ?? 0) > 0 || (companiesQuery.data?.length ?? 0) > 0) ? (
        <section aria-label="Rain Intelligence Telemetry" className="grid gap-6">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-heading">
                Rain Revenue Telemetry
              </h2>
              <p className="text-xs text-ardoise dark:text-muted-foreground">
                Live pipeline stage conversion, ICP account constellation, and 12-week GTM cadence.
              </p>
            </div>
            <Link
              to="/gtm/crm"
              className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
            >
              <span>Inspect Org Charts &amp; Pipeline</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <RainFunnelChart
              title="Pipeline Stage Conversion"
              subtitle="Live stage distribution and pass-through rates"
              stages={(() => {
                const STAGE_ORDER = ['new', 'talking', 'meeting_booked', 'sql', 'proposal', 'won'];
                const byStage = new Map<
                  string,
                  { count: number; parts: string[] }
                >();
                for (const row of aggregatesQuery.data ?? []) {
                  const key = row.stage.trim().toLowerCase();
                  const cur = byStage.get(key) ?? { count: 0, parts: [] };
                  cur.count += row.deal_count;
                  cur.parts.push(formatMinorMoney(row.total_amount_minor, row.currency));
                  byStage.set(key, cur);
                }
                return [...byStage.entries()]
                  .sort(([a], [b]) => {
                    const ia = STAGE_ORDER.indexOf(a);
                    const ib = STAGE_ORDER.indexOf(b);
                    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
                  })
                  .map(([stage, info]) => ({
                    key: stage,
                    label: stage
                      .split(/[_\s-]+/)
                      .filter(Boolean)
                      .map((w) =>
                        w === 'sql' ? 'SQL' : `${w.charAt(0).toUpperCase()}${w.slice(1)}`,
                      )
                      .join(' '),
                    count: info.count,
                    valueLabel: info.parts.join(' + '),
                  }));
              })()}
            />

            <RainScoreConstellation
              title="Account Fit Constellation"
              subtitle="Higher-scoring ICP accounts orbit closer to the Rain core"
              centerLabel="Rain ICP"
              accounts={(companiesQuery.data ?? []).slice(0, 18).map((co) => ({
                id: co.id,
                name: co.name,
                score: typeof co.fit_score === 'number' ? co.fit_score : 72,
                sector: co.industry || 'Enterprise',
                detail: co.primary_domain || undefined,
              }))}
            />
          </div>

          <RainActivityHeatmap
            title="12-Week Revenue & Outreach Cadence"
            subtitle="Compiled from live deals, outbound drafts, and buyer replies"
            days={(() => {
              const byDate = new Map<string, number>();
              const bump = (iso: string | null | undefined) => {
                if (!iso || iso.length < 10) return;
                const key = iso.slice(0, 10);
                byDate.set(key, (byDate.get(key) ?? 0) + 1);
              };
              for (const deal of dealsQuery.data ?? []) bump(deal.updated_at || deal.created_at);
              for (const draft of outboxQuery.data ?? []) bump(draft.created_at);
              for (const thread of inboxQuery.data ?? []) bump(thread.last_message_at);
              for (const contact of contactsQuery.data ?? []) bump(contact.updated_at || contact.created_at);
              return [...byDate.entries()].map(([date, count]) => ({
                date,
                count,
                detail: `${count} live GTM event${count === 1 ? '' : 's'}`,
              }));
            })()}
          />
        </section>
      ) : null}

      {/* Quiet Footer Utility Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-ardoise dark:text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={clearSampleMutation.isPending}
            onClick={() => clearSampleMutation.mutate()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Clear sample data</span>
          </button>
          <button
            type="button"
            disabled={resetWorkspaceMutation.isPending}
            onClick={() => resetWorkspaceMutation.mutate()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reload starter workspace</span>
          </button>
        </div>
        <Link
          to={libraryHref}
          className="inline-flex items-center gap-1 font-medium text-link hover:underline"
        >
          <span>Videos &amp; Proof Library</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </footer>
    </div>
  );
}
