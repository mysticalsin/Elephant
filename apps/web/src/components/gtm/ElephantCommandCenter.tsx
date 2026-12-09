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
  ArrowUpRight,
  Bot,
  Briefcase,
  Calendar,
  CalendarRange,
  Check,
  CheckSquare,
  ChevronDown,
  Clapperboard,
  Columns2,
  Copy,
  FilePenLine,
  Globe,
  Inbox,
  Kanban,
  Loader2,
  MessageSquare,
  Plug,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { SalesMarketingCockpit } from '@/components/gtm/SalesMarketingCockpit';
import {
  RainActivityHeatmap,
  RainFunnelChart,
} from '@/components/insights/RainInsightsCharts';
import { useWorkspace } from '@/components/shell/WorkspaceContext';
import {
  DirectionalView,
  ErrorShakeField,
  LuxuryEntrance,
  SmoothDisclosure,
  useDirectionalState,
} from '@/components/ui/motion-primitives';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { initialsOf } from '@/lib/format';
import {
  gtmV2Fetch,
  gtmV2Keys,
  useApproveGtmOutbox,
  useRejectGtmOutbox,
  useRunGtmAgentBrief,
} from '@/lib/gtm-v2';
import {
  useMacroChannels,
  useMacroTasks,
  useUpdateMacroTask,
  type MacroTask,
  type MacroTaskPriority,
} from '@/lib/macro-workspace';

type OutreachLanguage = 'EN' | 'FR' | 'ES' | 'PT';
type PriorityTab = 'approvals' | 'tasks' | 'replies';
const PRIORITY_TABS: readonly PriorityTab[] = ['approvals', 'tasks', 'replies'] as const;

interface BriefPreset {
  label: string;
  brief: string;
  campaignName: string;
  industry: string;
  persona: string;
  region: string;
}

interface ModuleTileSpec {
  label: string;
  subtitle: string;
  to: string;
  splitRoute: string;
  icon: LucideIcon;
}

const BRIEF_PRESETS: readonly BriefPreset[] = [
  {
    label: 'FinTech CROs',
    brief:
      'Target Series B FinTech CROs in Europe scaling enterprise outbound with verified proof rooms and human-approved Email and LinkedIn outreach.',
    campaignName: 'Europe Series B FinTech CROs',
    industry: 'FinTech',
    persona: 'CRO',
    region: 'Europe',
  },
  {
    label: 'Event Follow-Up',
    brief:
      'Draft concise post-event follow-ups for VIP executive attendees with tailored customer proof videos and direct founder booking links.',
    campaignName: 'Executive Event Follow-Up',
    industry: 'SaaS',
    persona: 'VP RevOps',
    region: 'EMEA',
  },
  {
    label: 'Q2 Pipeline Brief',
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
  sql: 'SQL',
  wasm: 'WASM',
};

const STAGE_META: Readonly<
  Record<string, { label: string; dot: string; progress: number; bar: string }>
> = {
  new: { label: 'New', dot: 'var(--studio-gray)', progress: 15, bar: 'var(--studio-gray)' },
  talking: {
    label: 'Talking',
    dot: 'var(--studio-amber)',
    progress: 32,
    bar: 'var(--studio-amber)',
  },
  meeting_booked: {
    label: 'Meeting Booked',
    dot: 'var(--studio-orange)',
    progress: 52,
    bar: 'var(--studio-orange)',
  },
  sql: { label: 'SQL', dot: 'var(--studio-blue)', progress: 70, bar: 'var(--studio-blue)' },
  proposal: {
    label: 'Proposal',
    dot: 'var(--studio-teal)',
    progress: 86,
    bar: 'var(--primary)',
  },
  won: { label: 'Won', dot: 'var(--studio-green)', progress: 100, bar: 'var(--studio-green)' },
};

const PRIORITY_RANK: Readonly<Record<MacroTaskPriority, number>> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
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

function formatStageMeta(stage: string): {
  label: string;
  dot: string;
  progress: number;
  bar: string;
} {
  const key = stage.trim().toLowerCase();
  const known = STAGE_META[key];
  if (known) return known;
  const label = key
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => SKILL_ACRONYMS[word] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
  return {
    label: label || 'Active',
    dot: 'var(--studio-blue)',
    progress: 45,
    bar: 'var(--primary)',
  };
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

function formatIntentLabel(intent: string): string {
  return intent
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function intentDotColor(intent: string): string {
  if (intent === 'interested' || intent === 'referral') return 'var(--studio-green)';
  if (intent === 'objection' || intent === 'unsubscribe') return 'var(--studio-red)';
  if (intent === 'ooo' || intent === 'not_now') return 'var(--studio-amber)';
  return 'var(--studio-blue)';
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

function startOfLocalDayMs(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function parseDueDayMs(dueDate: string | null): number | null {
  if (!dueDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dueDate.trim());
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  }
  const parsed = Date.parse(dueDate);
  if (Number.isNaN(parsed)) return null;
  const dt = new Date(parsed);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
}

function diffDaysFromToday(dueDate: string | null, todayStartMs: number): number | null {
  const dueMs = parseDueDayMs(dueDate);
  if (dueMs === null) return null;
  return Math.round((dueMs - todayStartMs) / 86_400_000);
}

function formatDueBadge(
  dueDate: string | null,
  todayStartMs: number,
): { label: string; tone: 'bad' | 'warn' | 'muted' } | null {
  const diff = diffDaysFromToday(dueDate, todayStartMs);
  if (diff === null) return null;
  if (diff < 0) return { label: `${Math.abs(diff)}d late`, tone: 'bad' };
  if (diff === 0) return { label: 'Today', tone: 'warn' };
  if (diff === 1) return { label: 'Tomorrow', tone: 'muted' };
  const dueMs = parseDueDayMs(dueDate);
  if (dueMs === null) return null;
  const label = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(
    new Date(dueMs),
  );
  return { label, tone: 'muted' };
}

function formatCompactRelative(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return 'Recent';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Recent';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(ts));
}

function taskDotColor(task: MacroTask): string {
  if (task.priority === 'urgent') return 'var(--studio-red)';
  if (task.source_ref?.kind === 'deal') return 'var(--studio-teal)';
  if (task.source_ref?.kind === 'chat') return 'var(--studio-blue)';
  if (task.source_ref?.kind === 'envelope') return 'var(--studio-orange)';
  if (task.priority === 'high') return 'var(--studio-amber)';
  return 'var(--studio-blue)';
}

function dealOwnerInitials(
  ownerUserId: string,
  currentUser: { id: string; name: string; email: string } | null | undefined,
): string {
  if (currentUser && ownerUserId === currentUser.id) {
    return initialsOf(currentUser.name, currentUser.email);
  }
  const clean = ownerUserId.trim();
  if (!clean || /^[0-9a-f-]{16,}$/i.test(clean) || clean.startsWith('usr_')) {
    return currentUser ? initialsOf(currentUser.name, currentUser.email) : 'EL';
  }
  const spaced = clean.replace(/[._-]+/g, ' ');
  return initialsOf(spaced, clean);
}

function PriorityBars({ priority }: { priority: MacroTaskPriority }) {
  if (priority === 'urgent') {
    return (
      <span
        title="Urgent priority"
        aria-label="Urgent priority"
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-[var(--studio-red)] text-[10px] font-bold leading-none text-white"
      >
        !
      </span>
    );
  }
  const activeBars = priority === 'high' ? 3 : priority === 'medium' ? 2 : 1;
  return (
    <span
      title={`${priority.charAt(0).toUpperCase()}${priority.slice(1)} priority`}
      aria-label={`${priority} priority`}
      className="inline-flex h-3.5 shrink-0 items-end gap-[2px]"
    >
      {[5, 8, 11].map((heightPx, idx) => (
        <span
          key={heightPx}
          style={{ height: `${heightPx}px` }}
          className={cn(
            'w-[2.5px] rounded-[1px]',
            idx < activeBars ? 'bg-[var(--text-2)]' : 'bg-border-strong',
          )}
        />
      ))}
    </span>
  );
}

export function ElephantCommandCenter() {
  const qc = useQueryClient();
  const { data: user } = useMe();
  const { openSplit, setCreateOpen } = useWorkspace();
  const sections = user?.sections ?? [];
  const mountedAtRef = useRef(Date.now());
  const nowDate = useMemo(() => new Date(mountedAtRef.current), []);
  const todayStartMs = useMemo(() => startOfLocalDayMs(nowDate), [nowDate]);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Home · Elephant';
    return () => {
      if (document.title === 'Home · Elephant') {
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

  // Interactive dashboard states
  const {
    activeKey: priorityTab,
    direction: priorityDirection,
    select: setPriorityTab,
  } = useDirectionalState<PriorityTab>(PRIORITY_TABS, 'approvals');
  const [analyticsExpanded, setAnalyticsExpanded] = useState(true);
  const [completingTaskId, setCompletingTaskId] = useState<string | null>(null);

  // Unified Elephant AI brief composer state
  const [briefText, setBriefText] = useState('');
  const [briefError, setBriefError] = useState<string | null>(null);
  const [briefShakeCount, setBriefShakeCount] = useState(0);
  const briefSectionRef = useRef<HTMLElement | null>(null);
  const briefTextareaRef = useRef<HTMLTextAreaElement | null>(null);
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

  // Collaborative & closing queries
  const channelsQuery = useMacroChannels(canCrm);
  const tasksQuery = useMacroTasks(canCrm);
  const updateTask = useUpdateMacroTask();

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

  // Derived indexes & workspace views
  const contactById = useMemo(() => {
    const map = new Map<string, ContactRecord>();
    for (const contact of contactsQuery.data ?? []) {
      map.set(contact.id, contact);
    }
    return map;
  }, [contactsQuery.data]);

  const companyById = useMemo(() => {
    const map = new Map<string, CompanyRecord>();
    for (const company of companiesQuery.data ?? []) {
      map.set(company.id, company);
    }
    return map;
  }, [companiesQuery.data]);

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
      const ch = draft.channel.trim().toLowerCase();
      if (ch === 'email') email += 1;
      else if (ch === 'linkedin' || ch === 'linkedin_dm' || ch === 'linkedin_invite') {
        linkedin += 1;
      }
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

  const allTasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);

  const openTasks = useMemo(() => {
    return allTasks
      .filter((task) => task.status !== 'done')
      .sort((a, b) => {
        const da = parseDueDayMs(a.due_date);
        const db = parseDueDayMs(b.due_date);
        if (da !== null && db !== null && da !== db) return da - db;
        if (da !== null && db === null) return -1;
        if (da === null && db !== null) return 1;
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      });
  }, [allTasks]);

  const doneTasksCount = useMemo(
    () => allTasks.filter((task) => task.status === 'done').length,
    [allTasks],
  );

  const dueSoonTasksCount = useMemo(() => {
    return openTasks.filter((task) => {
      const diff = diffDaysFromToday(task.due_date, todayStartMs);
      return diff !== null && diff <= 3;
    }).length;
  }, [openTasks, todayStartMs]);

  const deadlineGroups = useMemo(() => {
    const today: MacroTask[] = [];
    const thisWeek: MacroTask[] = [];
    const upcoming: MacroTask[] = [];

    for (const task of openTasks) {
      const diff = diffDaysFromToday(task.due_date, todayStartMs);
      if (diff !== null && diff <= 0) {
        today.push(task);
      } else if (diff !== null && diff <= 7) {
        thisWeek.push(task);
      } else if (diff === null && (task.priority === 'urgent' || task.priority === 'high')) {
        thisWeek.push(task);
      } else {
        upcoming.push(task);
      }
    }

    const byPriority = (a: MacroTask, b: MacroTask) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];

    return [
      { label: 'Today', items: today.sort(byPriority) },
      { label: 'This Week', items: thisWeek.sort(byPriority) },
      { label: 'Upcoming', items: upcoming.sort(byPriority) },
    ];
  }, [openTasks, todayStartMs]);

  const topDeals = useMemo(() => {
    return [...(dealsQuery.data ?? [])]
      .sort((a, b) => b.amount_minor - a.amount_minor)
      .slice(0, 6);
  }, [dealsQuery.data]);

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

  const activeChannels = useMemo(() => channelsQuery.data ?? [], [channelsQuery.data]);
  const companiesCount = companiesQuery.data?.length ?? 0;
  const envelopeCount = safeArrayCount(envelopesQuery.data);
  const landingCount = safeArrayCount(landingsQuery.data);

  const recentFeed = useMemo(() => {
    const entries: Array<{
      id: string;
      actor: string;
      initials: string;
      action: string;
      subject: string;
      href: string;
      occurredAt: string | null;
      sortMs: number;
    }> = [];

    const toMs = (iso: string | null | undefined) => {
      if (!iso) return 0;
      const parsed = Date.parse(iso);
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    for (const ch of activeChannels.slice(0, 3)) {
      if (!ch.latest_message_preview) continue;
      const actor = ch.latest_author || ch.name;
      entries.push({
        id: `feed-ch-${ch.id}`,
        actor,
        initials: initialsOf(actor, ch.slug),
        action: `posted in #${ch.slug}`,
        subject: humanizeActivityText(ch.latest_message_preview),
        href: `/chat?channel=${encodeURIComponent(ch.id)}`,
        occurredAt: ch.latest_message_at || ch.updated_at,
        sortMs: toMs(ch.latest_message_at || ch.updated_at),
      });
    }

    for (const draft of pendingDrafts.slice(0, 3)) {
      const contact = contactById.get(draft.contact_id);
      const recipientLabel = contact?.full_name ?? draft.recipient_canonical;
      const rawTitle = draft.subject
        ? humanizeActivityText(draft.subject)
        : formatDraftFallbackTitle(draft.channel, recipientLabel);
      entries.push({
        id: `feed-out-${draft.id}`,
        actor: recipientLabel,
        initials: initialsOf(recipientLabel, draft.recipient_canonical),
        action: `queued ${formatChannelLabel(draft.channel)} draft`,
        subject: rawTitle,
        href: '/gtm/outbound',
        occurredAt: draft.created_at,
        sortMs: toMs(draft.created_at),
      });
    }

    for (const thread of openThreads.slice(0, 2)) {
      const contact = thread.contact_id ? contactById.get(thread.contact_id) : undefined;
      const actor = contact?.full_name || 'Prospect';
      entries.push({
        id: `feed-in-${thread.id}`,
        actor,
        initials: initialsOf(actor, contact?.primary_email ?? ''),
        action: `replied (${formatIntentLabel(thread.latest_intent)})`,
        subject: thread.subject ? humanizeActivityText(thread.subject) : 'Open buyer thread',
        href: '/gtm/inbox',
        occurredAt: thread.last_message_at,
        sortMs: toMs(thread.last_message_at),
      });
    }

    for (const task of openTasks.slice(0, 2)) {
      const actor = task.assignee_name || 'Workspace';
      entries.push({
        id: `feed-task-${task.id}`,
        actor,
        initials: initialsOf(actor, task.assignee_email),
        action: task.status === 'in_progress' ? 'is working on' : 'assigned task',
        subject: task.title,
        href: '/tasks',
        occurredAt: task.updated_at,
        sortMs: toMs(task.updated_at),
      });
    }

    for (const deal of topDeals.slice(0, 2)) {
      const company = deal.company_id ? companyById.get(deal.company_id) : undefined;
      const actor = company?.name || deal.title;
      entries.push({
        id: `feed-deal-${deal.id}`,
        actor,
        initials: initialsOf(actor, ''),
        action: `in ${formatStageMeta(deal.stage).label}`,
        subject: `${deal.title} (${formatMinorMoney(deal.amount_minor, deal.currency)})`,
        href: '/gtm/crm',
        occurredAt: deal.updated_at,
        sortMs: toMs(deal.updated_at),
      });
    }

    return entries.sort((a, b) => b.sortMs - a.sortMs).slice(0, 6);
  }, [activeChannels, companyById, contactById, openTasks, openThreads, pendingDrafts, topDeals]);

  const errors = [
    pipelinesQuery.error,
    aggregatesQuery.error,
    dealsQuery.error,
    outboxQuery.error,
    inboxQuery.error,
    skillsQuery.error,
    royaltiesQuery.error,
  ];

  const handleSeedBrief = useCallback((brief: string) => {
    setBriefText(brief);
    setActivePreset(null);
    setBriefError(null);
    const section = briefSectionRef.current;
    if (section && typeof section.scrollIntoView === 'function') {
      section.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    window.setTimeout(() => {
      briefTextareaRef.current?.focus();
    }, 60);
    toast.success({
      title: 'Brief loaded in Elephant AI',
      description: 'Review outreach channels and click Run Brief to queue cited drafts.',
    });
  }, []);

  async function handleBriefSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canAgent) return;
    const trimmed = briefText.trim();
    if (trimmed.length < 6) {
      setBriefError('Enter a brief of at least 6 characters or pick a preset above.');
      setBriefShakeCount((count) => count + 1);
      briefTextareaRef.current?.focus();
      return;
    }
    setBriefError(null);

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
      setBriefShakeCount((count) => count + 1);
      toast.error({
        title: 'Could not run Elephant AI brief',
        description:
          err instanceof Error ? err.message : 'Check workspace connectivity and try again.',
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

  async function handleCompleteTask(task: MacroTask) {
    setCompletingTaskId(task.id);
    try {
      await updateTask.mutateAsync({ id: task.id, input: { status: 'done' } });
      toast.success({ title: 'Task completed', description: task.title });
    } catch (err) {
      toast.error({
        title: 'Could not update task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setCompletingTaskId(null);
    }
  }

  const libraryHref = canAdminVideos ? '/library' : '/screenings';
  const bookingPath = '/book/founders-discovery';
  const firstName = user?.name?.trim().split(/\s+/)[0] ?? null;

  const hour = nowDate.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const formattedToday = useMemo(
    () =>
      new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      }).format(nowDate),
    [nowDate],
  );

  const moduleTiles: readonly ModuleTileSpec[] = useMemo(
    () => [
      {
        label: 'Event Planning',
        subtitle: 'Attendee radar & VIP dinners',
        to: '/gtm/events',
        splitRoute: '/gtm/events',
        icon: CalendarRange,
      },
      {
        label: 'Contacts & Deals',
        subtitle: 'Pipeline & org charts',
        to: '/gtm/crm',
        splitRoute: '/gtm/crm',
        icon: Kanban,
      },
      {
        label: 'LinkedIn & Outreach',
        subtitle: 'Sequences & approvals',
        to: '/gtm/outbound',
        splitRoute: '/gtm/outbound',
        icon: Send,
      },
      {
        label: 'Messages',
        subtitle: 'Channels & @Elephant',
        to: '/chat',
        splitRoute: '/chat',
        icon: MessageSquare,
      },
      {
        label: 'Videos & Reels',
        subtitle: 'Customer proof & screenings',
        to: libraryHref,
        splitRoute: '/library',
        icon: Clapperboard,
      },
      {
        label: 'Landing Pages',
        subtitle: 'Custom buyer proof rooms',
        to: '/landings',
        splitRoute: '/landings',
        icon: Globe,
      },
      {
        label: 'E-Signature',
        subtitle: 'Agreements & signing rooms',
        to: '/sign',
        splitRoute: '/sign',
        icon: FilePenLine,
      },
      {
        label: 'Elephant AI',
        subtitle: 'Briefs & Rain playbooks',
        to: '/gtm/agent',
        splitRoute: '/gtm/agent',
        icon: Bot,
      },
    ],
    [libraryHref],
  );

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

  const priorityOpenHref =
    priorityTab === 'approvals'
      ? '/gtm/outbound'
      : priorityTab === 'tasks'
        ? '/tasks'
        : '/gtm/inbox';
  const priorityOpenLabel =
    priorityTab === 'approvals'
      ? 'Open LinkedIn & Outreach'
      : priorityTab === 'tasks'
        ? 'Open Tasks'
        : 'Open Inbox';

  const hasTelemetryData =
    canCrm &&
    ((aggregatesQuery.data?.length ?? 0) > 0 ||
      (companiesQuery.data?.length ?? 0) > 0 ||
      (dealsQuery.data?.length ?? 0) > 0);

  return (
    <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-4 pb-8">
      <GtmCoreStatusBanner errors={errors} />

      {/* 1. Calm Executive Greeting Header */}
      <LuxuryEntrance index={0}>
        <header className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1
              aria-label="Elephant Command Center"
              className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-heading"
            >
              {firstName ? `${greeting}, ${firstName}` : greeting}
            </h1>
            <p className="mt-1 text-[13px] text-muted-foreground">
              <span className="tabular-nums">{formattedToday}</span> · Here is what is moving across
              Elephant today.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StudioTooltip content="Plan field conferences, VIP dinners, and attendee radar">
              <Link
                to="/gtm/events"
                className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.05)] transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <CalendarRange className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Event Planning</span>
              </Link>
            </StudioTooltip>
            <StudioTooltip content="Create a tailored buyer proof room with video and booking">
              <Link
                to="/landings"
                className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.05)] transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>New Proof Page</span>
              </Link>
            </StudioTooltip>
            <StudioTooltip content="Create a task, deal, document, or channel message" shortcut="C">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="studio-press-lg inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Quick Create</span>
              </button>
            </StudioTooltip>
          </div>
        </header>
      </LuxuryEntrance>

      {/* 2. Connected 4-Column Hairline Stat Strip */}
      <section aria-label="Key workspace metrics" className="studio-stats">
        <StudioTooltip content="Open active pipeline board and account opportunities">
          <Link to="/gtm/crm" className="studio-stat studio-press">
            <span className="studio-stat-k">
              <Kanban className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Active Pipeline
            </span>
            <span className="studio-stat-v">
              {formatMinorMoney(pipelineStats.totalMinor, pipelineStats.currency)}
            </span>
            <span className="studio-stat-d">
              {pipelineStats.dealCount} open {pipelineStats.dealCount === 1 ? 'deal' : 'deals'} ·{' '}
              {companiesCount} {companiesCount === 1 ? 'account' : 'accounts'}
            </span>
          </Link>
        </StudioTooltip>

        <StudioTooltip content="Review and approve pending Email and LinkedIn outreach drafts">
          <Link to="/gtm/outbound" className="studio-stat studio-press">
            <span className="studio-stat-k">
              <Send className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Pending Approvals
            </span>
            <span
              className={cn(
                'studio-stat-v',
                pendingDrafts.length > 0 && 'text-[var(--studio-amber)]',
              )}
            >
              {pendingDrafts.length}
            </span>
            <span
              className={cn(
                'studio-stat-d',
                pendingDrafts.length > 0
                  ? 'text-[var(--studio-amber)]'
                  : 'text-[var(--studio-green)]',
              )}
            >
              {pendingDrafts.length > 0
                ? `${pendingChannelBreakdown.email} Email, ${pendingChannelBreakdown.linkedin} LinkedIn`
                : 'Queue clear'}
            </span>
          </Link>
        </StudioTooltip>

        <StudioTooltip content="Open Workspace Tasks and upcoming deadlines">
          <Link to="/tasks" className="studio-stat studio-press">
            <span className="studio-stat-k">
              <CheckSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Open Tasks
            </span>
            <span className="studio-stat-v">{openTasks.length}</span>
            <span className="studio-stat-d">
              {dueSoonTasksCount > 0
                ? `${dueSoonTasksCount} due soon`
                : `${doneTasksCount} completed`}
            </span>
          </Link>
        </StudioTooltip>

        <StudioTooltip content="Triage open buyer replies from Email and LinkedIn">
          <Link to="/gtm/inbox" className="studio-stat studio-press">
            <span className="studio-stat-k">
              <Inbox className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Warm Replies
            </span>
            <span
              className={cn(
                'studio-stat-v',
                interestedRepliesCount > 0
                  ? 'text-[var(--studio-green)]'
                  : openThreads.length > 0
                    ? 'text-[var(--studio-amber)]'
                    : '',
              )}
            >
              {openThreads.length}
            </span>
            <span
              className={cn(
                'studio-stat-d',
                interestedRepliesCount > 0
                  ? 'text-[var(--studio-green)]'
                  : openThreads.length > 0
                    ? 'text-[var(--studio-amber)]'
                    : '',
              )}
            >
              {interestedRepliesCount > 0
                ? `${interestedRepliesCount} interested buyer${interestedRepliesCount === 1 ? '' : 's'}`
                : 'Active buyer inbox'}
            </span>
          </Link>
        </StudioTooltip>
      </section>

      {/* 2B. Flagship Sales & Marketing Executive Initiative Cockpit */}
      <SalesMarketingCockpit
        deals={dealsQuery.data ?? []}
        contacts={contactsQuery.data ?? []}
        companies={companiesQuery.data ?? []}
        pendingDrafts={pendingDrafts}
        openThreads={openThreads}
        activeSkillsCount={activeSkills.length}
        pipelineTotalMinor={pipelineStats.totalMinor}
        pipelineCurrency={pipelineStats.currency}
        canOutreach={canOutreach}
        canShares={canShares}
        canCrm={canCrm}
        canAgent={canAgent}
        onSeedBrief={handleSeedBrief}
      />

      {/* 3. Gr8r Studio 2-Column Structured Grid */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* Left Column */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* Panel 1: My priorities */}
          <section className="studio-panel" aria-labelledby="h-priorities">
            <div className="studio-panel-h flex-wrap">
              <h2 id="h-priorities">My priorities</h2>
              <div className="ml-auto flex items-center gap-1.5">
                <div className="studio-seg" role="tablist" aria-label="Priority queues">
                  {(
                    [
                      {
                        key: 'approvals' as const,
                        label: 'Approvals',
                        count: pendingDrafts.length,
                        tip: 'Human-governed Email and LinkedIn drafts awaiting review',
                      },
                      {
                        key: 'tasks' as const,
                        label: 'Tasks',
                        count: openTasks.length,
                        tip: 'Open Sales and Marketing execution tasks',
                      },
                      {
                        key: 'replies' as const,
                        label: 'Warm Replies',
                        count: openThreads.length,
                        tip: 'Buyer replies needing fast follow-up',
                      },
                    ] as const
                  ).map((item) => (
                    <StudioTooltip key={item.key} content={item.tip}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={priorityTab === item.key}
                        data-active={priorityTab === item.key ? 'true' : 'false'}
                        onClick={() => setPriorityTab(item.key)}
                        className="studio-seg-btn studio-press"
                      >
                        <span>{item.label}</span>
                        <span className="tabular-nums text-muted-foreground">{item.count}</span>
                      </button>
                    </StudioTooltip>
                  ))}
                </div>
                <StudioTooltip content={priorityOpenLabel}>
                  <Link
                    to={priorityOpenHref}
                    aria-label={priorityOpenLabel}
                    className="studio-press inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                  >
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </StudioTooltip>
              </div>
            </div>

            <DirectionalView viewKey={priorityTab} direction={priorityDirection} distancePx={24}>
              {/* Priority Tab: Approvals */}
              {priorityTab === 'approvals' ? (
                pendingDrafts.length === 0 ? (
                  <div className="border-t border-divider px-4 py-8 text-center">
                    <p className="text-[13px] font-medium text-heading">Approval queue is clear</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Use the Elephant AI campaign brief below to generate personalized outreach
                      drafts.
                    </p>
                  </div>
                ) : (
                  <div>
                    {pendingDrafts.slice(0, 6).map((draft) => {
                      const contact = contactById.get(draft.contact_id);
                      const recipientLabel = contact?.full_name ?? draft.recipient_canonical;
                      const humanizerOk = parseHumanizerPassed(draft.gate_report_json);
                      const busy = actingDraftId === draft.id;
                      const summary = draft.subject
                        ? humanizeActivityText(draft.subject)
                        : humanizeActivityText(draft.body_text);

                      return (
                        <div key={draft.id} className="studio-row">
                          <span
                            aria-hidden="true"
                            className="studio-pill-dot"
                            style={{
                              backgroundColor: humanizerOk
                                ? 'var(--studio-green)'
                                : 'var(--studio-amber)',
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <Link
                                to="/gtm/outbound"
                                className="max-w-[140px] shrink-0 truncate text-[13px] font-medium text-heading hover:underline"
                              >
                                {recipientLabel}
                              </Link>
                              <span className="hidden min-w-0 flex-1 truncate text-[12px] text-muted-foreground sm:inline">
                                {summary}
                              </span>
                            </div>
                            <p className="truncate text-[11.5px] text-muted-foreground sm:hidden">
                              {summary}
                            </p>
                          </div>
                          <StudioTooltip
                            content={
                              humanizerOk
                                ? 'Humanizer check passed: ready to approve'
                                : 'Review wording before approving'
                            }
                          >
                            <span className="studio-pill hidden sm:inline-flex">
                              {formatChannelLabel(draft.channel)}
                            </span>
                          </StudioTooltip>
                          <div className="flex shrink-0 items-center gap-1">
                            <StudioTooltip content={`Approve outreach draft for ${recipientLabel}`}>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleApproveDraft(draft)}
                                aria-label={`Approve draft for ${recipientLabel}`}
                                className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] bg-primary px-2 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-45"
                              >
                                <Check className="size-3" aria-hidden="true" />
                                <span>Approve</span>
                              </button>
                            </StudioTooltip>
                            <StudioTooltip content={`Archive draft for ${recipientLabel}`}>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleRejectDraft(draft)}
                                aria-label={`Reject draft for ${recipientLabel}`}
                                className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-heading disabled:opacity-45"
                              >
                                <X className="size-3" aria-hidden="true" />
                              </button>
                            </StudioTooltip>
                          </div>
                        </div>
                      );
                    })}
                    {pendingDrafts.length > 6 ? (
                      <Link
                        to="/gtm/outbound"
                        className="flex items-center gap-1.5 border-t border-divider px-3.5 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                      >
                        <span>View all {pendingDrafts.length} pending approvals</span>
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>
                )
              ) : null}

              {/* Priority Tab: Tasks */}
              {priorityTab === 'tasks' ? (
                openTasks.length === 0 ? (
                  <div className="border-t border-divider px-4 py-8 text-center">
                    <p className="text-[13px] font-medium text-heading">No open tasks</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Press C or click Quick Create to add a task to your workspace.
                    </p>
                  </div>
                ) : (
                  <div>
                    {openTasks.slice(0, 6).map((task) => {
                      const due = formatDueBadge(task.due_date, todayStartMs);
                      const busy = completingTaskId === task.id;
                      return (
                        <div key={task.id} className="studio-row">
                          <StudioTooltip content="Mark task complete">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCompleteTask(task)}
                              aria-label={`Mark "${task.title}" complete`}
                              className="studio-press inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border-strong bg-card text-transparent transition-colors hover:border-primary hover:text-primary disabled:opacity-45"
                            >
                              <Check className="size-2.5" aria-hidden="true" />
                            </button>
                          </StudioTooltip>
                          <Link
                            to="/tasks"
                            className="min-w-0 flex-1 truncate text-[13px] font-medium text-heading hover:underline"
                          >
                            {task.title}
                          </Link>
                          {task.source_ref?.label ? (
                            <span className="hidden items-center gap-1.5 text-[12px] text-muted-foreground sm:inline-flex">
                              <span
                                aria-hidden="true"
                                className="studio-pill-dot"
                                style={{ backgroundColor: taskDotColor(task) }}
                              />
                              <span className="max-w-32 truncate">{task.source_ref.label}</span>
                            </span>
                          ) : null}
                          <PriorityBars priority={task.priority} />
                          {due ? (
                            <span
                              className={cn(
                                'w-14 shrink-0 text-right text-[11.5px] tabular-nums',
                                due.tone === 'bad'
                                  ? 'font-medium text-[var(--studio-red)]'
                                  : due.tone === 'warn'
                                    ? 'font-medium text-[var(--studio-amber)]'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {due.label}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                    {openTasks.length > 6 ? (
                      <Link
                        to="/tasks"
                        className="flex items-center gap-1.5 border-t border-divider px-3.5 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                      >
                        <span>View all {openTasks.length} open tasks</span>
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>
                )
              ) : null}

              {/* Priority Tab: Warm Replies */}
              {priorityTab === 'replies' ? (
                openThreads.length === 0 ? (
                  <div className="border-t border-divider px-4 py-8 text-center">
                    <p className="text-[13px] font-medium text-heading">No unread buyer replies</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Incoming replies from Email and LinkedIn will appear here for triage.
                    </p>
                  </div>
                ) : (
                  <div>
                    {openThreads.slice(0, 6).map((thread) => {
                      const contact = thread.contact_id
                        ? contactById.get(thread.contact_id)
                        : undefined;
                      const title = thread.subject
                        ? humanizeActivityText(thread.subject)
                        : contact?.full_name || 'Buyer reply thread';
                      return (
                        <div key={thread.id} className="studio-row">
                          <span
                            aria-hidden="true"
                            className="studio-pill-dot"
                            style={{ backgroundColor: intentDotColor(thread.latest_intent) }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <Link
                                to="/gtm/inbox"
                                className="truncate text-[13px] font-medium text-heading hover:underline"
                              >
                                {title}
                              </Link>
                              {contact?.full_name && thread.subject ? (
                                <span className="hidden truncate text-[12px] text-muted-foreground sm:inline">
                                  {contact.full_name}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <StudioTooltip content={`Detected buyer intent: ${formatIntentLabel(thread.latest_intent)}`}>
                            <span className="studio-pill">
                              <span
                                aria-hidden="true"
                                className="studio-pill-dot"
                                style={{ backgroundColor: intentDotColor(thread.latest_intent) }}
                              />
                              {formatIntentLabel(thread.latest_intent)}
                            </span>
                          </StudioTooltip>
                          <Link
                            to="/gtm/inbox"
                            className="studio-press inline-flex h-6 shrink-0 items-center rounded-[5px] border border-border bg-card px-2 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle"
                          >
                            Reply
                          </Link>
                        </div>
                      );
                    })}
                    {openThreads.length > 6 ? (
                      <Link
                        to="/gtm/inbox"
                        className="flex items-center gap-1.5 border-t border-divider px-3.5 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                      >
                        <span>View all {openThreads.length} threads</span>
                        <ArrowRight className="size-3" aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>
                )
              ) : null}
            </DirectionalView>
          </section>

          {/* Panel 2: Pipeline & deal progress */}
          <section className="studio-panel" aria-labelledby="h-pipeline-progress">
            <div className="studio-panel-h">
              <h2 id="h-pipeline-progress">Pipeline &amp; deal progress</h2>
              <Link
                to="/gtm/crm"
                className="ml-auto inline-flex h-7 items-center rounded-[6px] px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
              >
                All deals
              </Link>
            </div>

            {topDeals.length === 0 ? (
              <div className="border-t border-divider px-4 py-8 text-center">
                <p className="text-[13px] font-medium text-heading">No active deals in pipeline</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Create a deal in Contacts &amp; Deals or reload the starter workspace below.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="studio-tbl w-full table-fixed">
                  <thead>
                    <tr>
                      <th className="w-[45%] pl-3.5">Deal</th>
                      <th className="w-[18%]">Stage</th>
                      <th className="w-[15%]">Progress</th>
                      <th className="w-[14%] text-right">Value</th>
                      <th className="w-[8%] pr-3.5 text-right">Owner</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topDeals.map((deal) => {
                      const stage = formatStageMeta(deal.stage);
                      const company = deal.company_id ? companyById.get(deal.company_id) : undefined;
                      const ownerInit = dealOwnerInitials(deal.owner_user_id, user);
                      return (
                        <tr key={deal.id}>
                          <td className="pl-3.5">
                            <Link
                              to="/gtm/crm"
                              title={deal.title}
                              className="flex min-w-0 items-center gap-2 text-left"
                            >
                              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-muted-foreground">
                                <Briefcase className="size-3.5" aria-hidden="true" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12.5px] font-medium text-heading hover:underline">
                                  {deal.title}
                                </span>
                                {company?.name ? (
                                  <span className="block truncate text-[11px] text-muted-foreground">
                                    {company.name}
                                  </span>
                                ) : null}
                              </span>
                            </Link>
                          </td>
                          <td>
                            <StudioTooltip content={`Stage: ${stage.label} (${stage.progress}% progress)`}>
                              <span className="studio-pill max-w-full">
                                <span
                                  aria-hidden="true"
                                  className="studio-pill-dot"
                                  style={{ backgroundColor: stage.dot }}
                                />
                                <span className="truncate">{stage.label}</span>
                              </span>
                            </StudioTooltip>
                          </td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <div
                                aria-hidden="true"
                                className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--surface-3)]"
                              >
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${stage.progress}%`,
                                    backgroundColor: stage.bar,
                                  }}
                                />
                              </div>
                              <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                                {stage.progress}%
                              </span>
                            </div>
                          </td>
                          <td className="whitespace-nowrap text-right text-[12.5px] font-medium tabular-nums text-heading">
                            {formatMinorMoney(deal.amount_minor, deal.currency)}
                          </td>
                          <td className="pr-3.5 text-right">
                            <span
                              title={deal.owner_user_id}
                              className="inline-flex size-[22px] items-center justify-center rounded-full border border-border bg-surface-subtle text-[10px] font-semibold text-heading"
                            >
                              {ownerInit}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Panel 3: Elephant AI Campaign Brief Composer */}
          <section
            ref={briefSectionRef}
            className="studio-panel"
            aria-label="Elephant AI Campaign Brief"
          >
            <div className="studio-panel-h border-b border-divider">
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
              <h2>Elephant AI campaign brief</h2>
              <StudioTooltip content="Inspect entitled Rain playbooks and royalty telemetry">
                <Link
                  to="/gtm/skills"
                  className="studio-press ml-auto inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <span>{activeSkills.length} Rain playbooks</span>
                </Link>
              </StudioTooltip>
            </div>

            <div className="studio-panel-b pt-3">
              {/* Preset Chips */}
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">Presets</span>
                {BRIEF_PRESETS.map((preset) => {
                  const selected = activePreset?.label === preset.label;
                  return (
                    <StudioTooltip key={preset.label} content={`Load ${preset.campaignName} brief`}>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePreset(preset);
                          setBriefText(preset.brief);
                          setBriefError(null);
                        }}
                        className={cn(
                          'studio-press inline-flex h-6 items-center rounded-[5px] border px-2 text-[11.5px] font-medium transition-colors',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-surface-subtle text-muted-foreground hover:border-border-strong hover:text-heading',
                        )}
                      >
                        {preset.label}
                      </button>
                    </StudioTooltip>
                  );
                })}
              </div>

              <form onSubmit={(e) => void handleBriefSubmit(e)} className="grid gap-2.5">
                <ErrorShakeField shakeKey={briefShakeCount} invalid={Boolean(briefError)}>
                  <div
                    className={cn(
                      'rounded-[8px] border bg-surface-sunken/70 p-2.5 transition-colors focus-within:bg-card',
                      briefError
                        ? 'border-danger focus-within:border-danger'
                        : 'border-border-strong focus-within:border-primary',
                    )}
                  >
                    <textarea
                      ref={briefTextareaRef}
                      rows={2}
                      value={briefText}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setBriefText(nextValue);
                        if (briefError && nextValue.trim().length >= 6) {
                          setBriefError(null);
                        }
                        if (activePreset && nextValue !== activePreset.brief) {
                          setActivePreset(null);
                        }
                      }}
                      aria-label="Campaign brief for Elephant AI"
                      aria-invalid={Boolean(briefError)}
                      aria-describedby={briefError ? 'brief-composer-error' : undefined}
                      placeholder="Describe your target audience, offer, or event follow-up to score contacts and queue cited drafts..."
                      className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <div
                          role="group"
                          aria-label="Outreach channels"
                          className="flex items-center gap-1"
                        >
                          <button
                            type="button"
                            aria-pressed={channelEmail}
                            onClick={() => setChannelEmail((prev) => !prev)}
                            className={cn(
                              'studio-press inline-flex h-6 items-center rounded-[5px] border px-2 text-[11.5px] font-medium transition-colors',
                              channelEmail
                                ? 'border-border-strong bg-card text-heading shadow-xs'
                                : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
                            )}
                          >
                            Email
                          </button>
                          <button
                            type="button"
                            aria-pressed={channelLinkedin}
                            onClick={() => setChannelLinkedin((prev) => !prev)}
                            className={cn(
                              'studio-press inline-flex h-6 items-center rounded-[5px] border px-2 text-[11.5px] font-medium transition-colors',
                              channelLinkedin
                                ? 'border-border-strong bg-card text-heading shadow-xs'
                                : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
                            )}
                          >
                            LinkedIn
                          </button>
                        </div>

                        <div
                          role="group"
                          aria-label="Outreach language"
                          className="studio-seg"
                        >
                          {LANGUAGES.map((lang) => (
                            <button
                              key={lang}
                              type="button"
                              aria-pressed={language === lang}
                              data-active={language === lang ? 'true' : 'false'}
                              onClick={() => setLanguage(lang)}
                              className="studio-seg-btn studio-press !h-5 !px-1.5 font-mono !text-[10.5px]"
                            >
                              {lang}
                            </button>
                          ))}
                        </div>
                      </div>

                      <StudioTooltip content="Score ICP contacts and queue cited Email and LinkedIn drafts">
                        <button
                          type="submit"
                          disabled={!canAgent || runBrief.isPending}
                          className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-45"
                        >
                          {runBrief.isPending ? (
                            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Sparkles className="size-3" aria-hidden="true" />
                          )}
                          <span>Run Brief</span>
                        </button>
                      </StudioTooltip>
                    </div>
                  </div>
                </ErrorShakeField>

                {briefError ? (
                  <p
                    id="brief-composer-error"
                    role="alert"
                    className="text-[11.5px] font-medium text-danger"
                  >
                    {briefError}
                  </p>
                ) : null}

                {lastBriefResult ? (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle px-3 py-2.5 text-xs"
                  >
                    <div className="grid gap-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-heading">
                        <span className="font-semibold">Brief ready</span>
                        <span className="tabular-nums text-muted-foreground">
                          {lastBriefResult.contact_scores.length} scored
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {lastBriefResult.drafts.length} drafts queued
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {lastBriefResult.routed_skills.length} Rain playbooks
                        </span>
                      </div>
                      {lastBriefResult.routed_skills.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {lastBriefResult.routed_skills.map((skill) => (
                            <StudioTooltip key={skill.skill_id} content={skill.skill_id}>
                              <span className="studio-pill">
                                {formatSkillLabel(skill.skill_id)}
                              </span>
                            </StudioTooltip>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <Link
                      to="/gtm/outbound"
                      className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      <span>Review Drafts</span>
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </Link>
                  </div>
                ) : null}
              </form>
            </div>
          </section>
        </div>

        {/* Right Column */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* Panel 1: Quick Workspace Modules (2x4 hairline directory) */}
          <section className="studio-panel overflow-hidden" aria-labelledby="h-workspace-modules">
            <div className="studio-panel-h">
              <h2 id="h-workspace-modules">Workspace modules</h2>
              <span className="ml-auto text-[11px] text-muted-foreground">Hover to split</span>
            </div>

            <div className="grid grid-cols-1 border-t border-divider sm:grid-cols-2">
              {moduleTiles.map((tile) => {
                const Icon = tile.icon;
                return (
                  <div
                    key={tile.label}
                    className="group relative flex items-center gap-2 border-b border-divider px-3 py-2.5 transition-colors hover:bg-surface-subtle sm:odd:border-r"
                  >
                    <Link to={tile.to} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                      <Icon
                        className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-heading"
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-heading">
                          {tile.label}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {tile.subtitle}
                        </span>
                      </span>
                    </Link>
                    <StudioTooltip content={`Open ${tile.label} in split view`}>
                      <button
                        type="button"
                        onClick={() => openSplit(tile.splitRoute)}
                        aria-label={`Open ${tile.label} in split view`}
                        className="studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground opacity-0 transition-opacity hover:border-border-strong hover:text-heading group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                      </button>
                    </StudioTooltip>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-subtle/50 px-3 py-2 text-[11.5px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-3">
                <StudioTooltip content="Open live public founder discovery booking page">
                  <Link
                    to={bookingPath}
                    className="studio-press inline-flex items-center gap-1 font-medium text-foreground transition-colors hover:text-primary"
                  >
                    <Calendar className="size-3 text-muted-foreground" aria-hidden="true" />
                    <span>Open Booking Page</span>
                  </Link>
                </StudioTooltip>
                <StudioTooltip content="Copy public booking link to clipboard">
                  <button
                    type="button"
                    onClick={() => void handleCopyBookingLink()}
                    className="studio-press inline-flex items-center gap-1 font-medium text-muted-foreground transition-colors hover:text-heading"
                  >
                    <Copy className="size-3" aria-hidden="true" />
                    <span>Copy Booking Link</span>
                  </button>
                </StudioTooltip>
              </div>
              <StudioTooltip content="Manage Email, LinkedIn Bridge, Calendar, and MCP connections">
                <Link
                  to="/gtm/connections"
                  className="studio-press inline-flex items-center gap-1 font-medium text-muted-foreground transition-colors hover:text-heading"
                >
                  <Plug className="size-3" aria-hidden="true" />
                  <span>Integrations</span>
                </Link>
              </StudioTooltip>
            </div>
          </section>

          {/* Panel 2: Upcoming focus & deadlines */}
          <section className="studio-panel" aria-labelledby="h-upcoming-focus">
            <div className="studio-panel-h">
              <h2 id="h-upcoming-focus">Upcoming focus &amp; deadlines</h2>
              <Link
                to="/calendar"
                className="ml-auto inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
              >
                <Calendar className="size-3" aria-hidden="true" />
                <span>Calendar</span>
              </Link>
            </div>

            <div className="studio-panel-b min-w-0 space-y-3 overflow-hidden">
              {deadlineGroups.map((group) => (
                <div key={group.label} className="min-w-0">
                  <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-2)]">
                    <span>{group.label}</span>
                    <span className="font-medium tabular-nums text-muted-foreground">
                      {group.items.length}
                    </span>
                  </div>
                  {group.items.length === 0 ? (
                    <p className="py-1 text-[12px] text-muted-foreground">Nothing due</p>
                  ) : (
                    <div className="flex min-w-0 flex-col gap-0.5">
                      {group.items.slice(0, 4).map((task) => {
                        const assigneeInit = initialsOf(
                          task.assignee_name || user?.name || 'EL',
                          task.assignee_email || user?.email || '',
                        );
                        return (
                          <Link
                            key={task.id}
                            to="/tasks"
                            title={task.title}
                            className="flex h-[30px] min-w-0 items-center gap-2 rounded-[6px] px-1.5 text-[12.5px] transition-colors hover:bg-surface-subtle"
                          >
                            <span
                              aria-hidden="true"
                              className="studio-pill-dot"
                              style={{ backgroundColor: taskDotColor(task) }}
                            />
                            <span className="min-w-0 flex-1 truncate text-foreground">
                              {task.title}
                            </span>
                            <PriorityBars priority={task.priority} />
                            <span
                              title={task.assignee_name || 'Assigned'}
                              className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-surface-subtle text-[9.5px] font-semibold text-heading"
                            >
                              {assigneeInit}
                            </span>
                          </Link>
                        );
                      })}
                      {group.items.length > 4 ? (
                        <Link
                          to="/tasks"
                          className="pl-4 pt-0.5 text-[11.5px] text-muted-foreground hover:text-heading"
                        >
                          +{group.items.length - 4} more
                        </Link>
                      ) : null}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Panel 3: Recent activity */}
          <section className="studio-panel" aria-labelledby="h-recent-activity">
            <div className="studio-panel-h">
              <h2 id="h-recent-activity">Recent activity</h2>
              <Link
                to="/chat"
                className="ml-auto inline-flex h-7 items-center rounded-[6px] px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
              >
                View all
              </Link>
            </div>

            <div className="studio-panel-b">
              {recentFeed.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Workspace activity from messages, drafts, and pipeline updates will appear here.
                </p>
              ) : (
                <div className="studio-feed-lined">
                  {recentFeed.map((entry) => (
                    <Link
                      key={entry.id}
                      to={entry.href}
                      className="studio-feed-item group rounded-[6px] px-1 transition-colors hover:bg-surface-subtle"
                    >
                      <span className="relative z-[1] mt-0.5 inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border border-border bg-card text-[9.5px] font-semibold text-heading">
                        {entry.initials}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[12.5px] leading-snug text-muted-foreground">
                          <span className="font-medium text-heading">{entry.actor}</span>{' '}
                          {entry.action}{' '}
                          <span className="font-medium text-foreground group-hover:underline">
                            {entry.subject}
                          </span>
                        </p>
                      </div>
                      <span className="shrink-0 pt-0.5 text-[11px] tabular-nums text-muted-foreground">
                        {formatCompactRelative(entry.occurredAt, mountedAtRef.current)}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* 4. Collapsible Hairline Analytics Row */}
      {hasTelemetryData ? (
        <section className="studio-panel" aria-labelledby="h-rain-telemetry">
          <div className="studio-panel-h">
            <h2 id="h-rain-telemetry">Pipeline conversion &amp; activity cadence</h2>
            <div className="ml-auto flex items-center gap-1.5">
              <StudioTooltip content="Open full pipeline and CRM board">
                <Link
                  to="/gtm/crm"
                  className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <span>Open CRM</span>
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </Link>
              </StudioTooltip>
              <StudioTooltip
                content={
                  analyticsExpanded
                    ? 'Collapse pipeline conversion and cadence charts'
                    : 'Expand pipeline conversion and cadence charts'
                }
              >
                <button
                  type="button"
                  aria-expanded={analyticsExpanded}
                  aria-controls="rain-telemetry-disclosure"
                  onClick={() => setAnalyticsExpanded((prev) => !prev)}
                  className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-xs font-medium text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-heading"
                >
                  <span>{analyticsExpanded ? 'Hide' : 'Show'}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 transition-transform duration-150',
                      analyticsExpanded && 'rotate-180',
                    )}
                  />
                </button>
              </StudioTooltip>
            </div>
          </div>

          <SmoothDisclosure id="rain-telemetry-disclosure" open={analyticsExpanded}>
            <div className="grid gap-4 border-t border-divider p-3.5 lg:grid-cols-2">
              <RainFunnelChart
                title="Pipeline Stage Conversion"
                subtitle="Live stage distribution and pass-through rates"
                className="rounded-[8px] border-border"
                stages={(() => {
                  const STAGE_ORDER = ['new', 'talking', 'meeting_booked', 'sql', 'proposal', 'won'];
                  const byStage = new Map<string, { count: number; parts: string[] }>();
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
                      label: formatStageMeta(stage).label,
                      count: info.count,
                      valueLabel: info.parts.join(' + '),
                    }));
                })()}
              />

              <RainActivityHeatmap
                title="12-Week Revenue & Outreach Cadence"
                subtitle="Compiled from live deals, outbound drafts, and buyer replies"
                className="rounded-[8px] border-border"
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
                  for (const contact of contactsQuery.data ?? []) {
                    bump(contact.updated_at || contact.created_at);
                  }
                  return [...byDate.entries()].map(([date, count]) => ({
                    date,
                    count,
                    detail: `${count} live GTM event${count === 1 ? '' : 's'}`,
                  }));
                })()}
              />
            </div>
          </SmoothDisclosure>
        </section>
      ) : null}

      {/* Quiet Footer Utility Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <StudioTooltip content="Clear starter sample records for live workspace entry">
            <button
              type="button"
              disabled={clearSampleMutation.isPending}
              onClick={() => clearSampleMutation.mutate()}
              className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle disabled:opacity-45"
            >
              <Trash2 className="size-3 text-muted-foreground" aria-hidden="true" />
              <span>Clear sample data</span>
            </button>
          </StudioTooltip>
          <StudioTooltip content="Restore starter pipeline, channels, playbooks, and drafts">
            <button
              type="button"
              disabled={resetWorkspaceMutation.isPending}
              onClick={() => resetWorkspaceMutation.mutate()}
              className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle disabled:opacity-45"
            >
              <RotateCcw className="size-3 text-muted-foreground" aria-hidden="true" />
              <span>Reload starter workspace</span>
            </button>
          </StudioTooltip>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StudioTooltip content="View entitled Rain playbooks and creator royalties">
            <Link to="/gtm/skills" className="hover:text-heading hover:underline">
              {activeSkills.length} Rain playbooks · {formatRoyaltiesUsd(totalRoyaltyMicrocents)}
            </Link>
          </StudioTooltip>
          <span aria-hidden="true" className="text-border-strong">
            ·
          </span>
          <StudioTooltip content="Published buyer proof pages and E-Signature agreements">
            <span className="tabular-nums">
              {landingCount} pages · {envelopeCount} agreements
            </span>
          </StudioTooltip>
          <span aria-hidden="true" className="text-border-strong">
            ·
          </span>
          <Link
            to={libraryHref}
            className="studio-press inline-flex items-center gap-1 font-medium text-link hover:underline"
          >
            <span>Videos &amp; Proof Library</span>
            <ArrowRight className="size-3" aria-hidden="true" />
          </Link>
        </div>
      </footer>
    </div>
  );
}
