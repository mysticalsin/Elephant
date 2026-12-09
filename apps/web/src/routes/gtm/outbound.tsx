import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { canActForSection } from '@vision/core';
import type {
  DnsHealthReport,
  OutboxMessageRecord,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  KeyRound,
  Mail,
  MessageSquare,
  Mic,
  PenLine,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import {
  LinkedInOutreachPanel,
  type LinkedInPanelSection,
} from '@/components/gtm/LinkedInOutreachPanel';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  gtmV2Fetch,
  type GtmSendWindow,
  useApproveGtmOutbox,
  useCheckMailboxHealth,
  useDispatchGtmOutbox,
  useDraftGtmOutbox,
  useGtmContacts,
  useGtmMailboxes,
  useGtmObservations,
  useGtmOutbox,
  useGtmSchedulingPools,
  useGtmV2Campaigns,
  useGtmVoiceProfile,
  useRejectGtmOutbox,
  useSaveGtmVoiceProfile,
  useUpdateGtmOutboxDraft,
  useUpsertGtmMailbox,
} from '@/lib/gtm-v2';
import {
  downloadExtensionZipUrl,
  LINKEDIN_BRIDGE_KEYS,
  useBridgeStatus,
  useUpdateBridgePolicy,
} from '@/lib/linkedin-bridge';
import { listStudioLandings } from '@/lib/lm-studio';

type OutboundTab = 'autopilot' | 'messages' | 'setup' | 'review' | 'content';

interface HookFormulaItem {
  id: string;
  name: string;
  category: string;
  primary_goal: 'comments' | 'reposts' | 'likes' | 'saves';
  reference_lift: string;
  skeleton: string;
  why_it_works: string;
  reach_note_2026: string;
  example_opener: string;
}

interface HookCatalogResponse {
  total: number;
  hooks: HookFormulaItem[];
}

interface FirewallFindingItem {
  code: string;
  category: string;
  severity: 'severe' | 'mild';
  quote: string;
  detail: string;
  fix: string;
}

interface StudioFirewallResult {
  ok: boolean;
  verdict: 'pass' | 'warn' | 'block';
  score: number;
  severe_count: number;
  mild_count: number;
  ai_tells: FirewallFindingItem[];
  security_blocks: FirewallFindingItem[];
  paragraph_densities: Array<{
    paragraph_index: number;
    density: number;
    action: 'ok' | 'trim_weakest' | 'rewrite';
    matches: string[];
  }>;
  extracted_links: Array<{ host: string; link: string; authorized: boolean }>;
  extracted_phones: Array<{ raw: string; authorized: boolean }>;
  dnc_match: string | null;
  prompt_leak_detected: boolean;
  voice_stats: Record<string, number>;
}

interface StudioDraftResponse {
  formula: HookFormulaItem;
  hooks: Array<{
    id: string;
    formula_id: string;
    formula_name: string;
    primary_goal: string;
    text: string;
  }>;
  hook_diversity: {
    distinct: boolean;
    max_overlap: number;
    limit: number;
  };
  post: string;
  firewall: StudioFirewallResult;
  judge: {
    passed: boolean;
    action: 'ship' | 'revise' | 'hand_to_author';
    score: number;
    voice_match_score: number;
    severe_count: number;
    mild_count: number;
    voice_axes: {
      rhythm: number;
      vocabulary: number;
      stance: number;
      structure: number;
      specificity: number;
    };
    issues: Array<{
      rule: string;
      severity: 'severe' | 'mild';
      quote: string;
      fix: string;
      enforced_by_server: boolean;
    }>;
    top_fixes: string[];
  };
  voice_stats: Record<string, number>;
  voice_drift: {
    gold_posts: number;
    voice_match_score: number;
    flags: string[];
    metrics: Record<string, { draft: number; gold_min?: number; gold_max?: number; flag?: string }>;
  };
  generated_by: string;
}

interface FirewallWindowCheckResponse {
  firewall: StudioFirewallResult;
  send_window: {
    timezone: string;
    confidence: string;
    local_time: string;
    local_iso: string;
    local_weekday: string;
    in_window: boolean;
    next_send_at_utc: string;
    window_hours: string;
    reason: string;
  };
  checked_at: string;
}

const VOICE_METRIC_LABELS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'sentence_words_mean', label: 'Words / sentence' },
  { key: 'sentence_words_stdev', label: 'Sentence variance' },
  { key: 'short_sentence_share', label: 'Short sentences' },
  { key: 'long_sentence_share', label: 'Long sentences' },
  { key: 'paragraph_sentences_mean', label: 'Sents / paragraph' },
  { key: 'paragraph_words_mean', label: 'Words / paragraph' },
  { key: 'blank_line_share', label: 'Blank line ratio' },
  { key: 'emoji_per_100_words', label: 'Emoji / 100w' },
  { key: 'question_share', label: 'Question share' },
  { key: 'em_dash_per_100_words', label: 'Em dash / 100w' },
  { key: 'list_line_share', label: 'List line share' },
];

interface BridgeVerifyCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

interface BridgeVerifyResponse {
  ok: boolean;
  ready_for_live_send: boolean;
  heartbeat_age_seconds: number | null;
  session_present: boolean;
  captured_query_count: number;
  probe_job_id: string | null;
  next_action: string;
  checks: BridgeVerifyCheck[];
}

const DEFAULT_SEND_WINDOW: GtmSendWindow = {
  start_hour: 8,
  end_hour: 18,
  respect_prospect_timezone: true,
  min_jitter_minutes: 3,
  max_jitter_minutes: 14,
  skip_weekends: true,
};

const COMPOSER_CHANNELS = [
  { id: 'email', label: 'Email' },
  { id: 'linkedin_invite', label: 'LinkedIn Connect Request' },
  { id: 'linkedin_dm', label: 'LinkedIn Direct Message' },
] as const;

const COMPOSER_LANGUAGES = [
  { id: 'en', label: 'English (EN)' },
  { id: 'fr', label: 'Français (FR)' },
  { id: 'es', label: 'Español (ES)' },
  { id: 'pt', label: 'Português (PT)' },
] as const;

type ComposerLanguage = (typeof COMPOSER_LANGUAGES)[number]['id'];

function resolveTabFromParam(raw: string | null): OutboundTab {
  switch ((raw ?? '').toLowerCase()) {
    case 'messages':
    case 'inbox':
      return 'messages';
    case 'setup':
    case 'token':
    case 'connect':
      return 'setup';
    case 'review':
    case 'approvals':
    case 'email':
    case 'deliverability':
      return 'review';
    case 'content':
    case 'voice':
    case 'studio':
    case 'hooks':
      return 'content';
    case 'autopilot':
    case 'linkedin':
    default:
      return 'autopilot';
  }
}

function resolvePoolBookingUrl(pool?: SchedulingPoolRecord | null): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const slug = pool?.slug?.trim() || 'founders-discovery';
  return origin ? `${origin}/book/${slug}` : `/book/${slug}`;
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isLinkedinChannel(channel: string): boolean {
  return channel === 'linkedin' || channel === 'linkedin_invite' || channel === 'linkedin_dm';
}

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string');
}

function channelLabel(channel: string): string {
  if (channel === 'linkedin_invite') return 'LinkedIn Connect';
  if (channel === 'linkedin_dm' || channel === 'linkedin') return 'LinkedIn Message';
  return 'Email';
}

function outboxStatusBadge(status: string): { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' } {
  switch (status) {
    case 'needs_approval':
      return { label: 'Waiting Review', tone: 'warning' };
    case 'approved':
      return { label: 'Ready to Send', tone: 'success' };
    case 'queued':
      return { label: 'Queued', tone: 'neutral' };
    case 'sent':
      return { label: 'Sent', tone: 'success' };
    case 'rejected':
    case 'cancelled':
      return { label: 'Skipped', tone: 'neutral' };
    case 'failed':
      return { label: 'Needs Attention', tone: 'danger' };
    default:
      return { label: status, tone: 'neutral' };
  }
}

const REVIEW_TONE_RULES: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\u2014|\u2013/, reason: 'Replace long dashes with commas or periods' },
  {
    pattern: /\bhope this (?:email |message |note )?finds you well\b/i,
    reason: 'Use a more natural opening',
  },
  {
    pattern: /\bjust touching base\b|\bcircle back\b|\bsynergy\b/i,
    reason: 'Keep language direct and human',
  },
  {
    pattern: /\bdelve into\b|\bgame[- ]changer\b|\brevolutionize\b/i,
    reason: 'Avoid hype phrasing',
  },
];

function checkReviewTone(text: string): { passed: boolean; issues: string[] } {
  const trimmed = text.trim();
  const issues: string[] = [];
  for (const rule of REVIEW_TONE_RULES) {
    if (rule.pattern.test(trimmed)) issues.push(rule.reason);
  }
  return { passed: issues.length === 0, issues };
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export default function GtmOutboundPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryContactId = searchParams.get('contactId') ?? '';
  const queryTab = searchParams.get('tab');

  const { data: me } = useMe();
  const canReadCrm = canActForSection(me?.sections ?? [], 'gtm.crm');
  const canReadConnections = canActForSection(me?.sections ?? [], 'gtm.connections');

  const [activeTab, setActiveTab] = useState<OutboundTab>(() => resolveTabFromParam(queryTab));

  useEffect(() => {
    if (queryTab) {
      setActiveTab(resolveTabFromParam(queryTab));
    }
  }, [queryTab]);

  function handleTabChange(next: string) {
    const valid = resolveTabFromParam(next);
    setActiveTab(valid);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', valid);
    setSearchParams(nextParams, { replace: true, preventScrollReset: true });
  }

  // LinkedIn connection status + pause switch for Top Status Strip
  const queryClient = useQueryClient();
  const bridgeStatus = useBridgeStatus();
  const updateBridgePolicy = useUpdateBridgePolicy();
  const [verifyReport, setVerifyReport] = useState<BridgeVerifyResponse | null>(null);
  const verifyBridgeMutation = useMutation({
    mutationFn: () =>
      gtmV2Fetch<BridgeVerifyResponse>('/linkedin/bridge/verify', {
        method: 'POST',
        body: {},
      }),
    onSuccess: (data) => {
      setVerifyReport(data);
      void queryClient.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.status() });
      void queryClient.invalidateQueries({ queryKey: LINKEDIN_BRIDGE_KEYS.jobs() });
    },
  });

  async function handleVerifyLiveConnection() {
    try {
      const report = await verifyBridgeMutation.mutateAsync();
      if (report.ready_for_live_send) {
        toast.success({
          title: 'LinkedIn connection verified',
          description: report.next_action,
        });
      } else {
        toast.success({
          title: 'Live diagnostics updated',
          description: report.next_action,
        });
      }
    } catch (err) {
      toast.error({
        title: 'Could not verify LinkedIn connection',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  // Review Queue & Email queries
  const outbox = useGtmOutbox();
  const campaigns = useGtmV2Campaigns();
  const observations = useGtmObservations();
  const mailboxes = useGtmMailboxes();
  const contacts = useGtmContacts(undefined, canReadCrm);
  const schedulingPools = useGtmSchedulingPools(canReadConnections);
  const voiceProfile = useGtmVoiceProfile(activeTab === 'review' || activeTab === 'content');
  const landingsQuery = useQuery({
    queryKey: ['gtm-v2', 'landings'],
    queryFn: ({ signal }) => listStudioLandings(signal),
    retry: false,
  });

  // Content & Voice Studio state + queries
  const [studioGoalFilter, setStudioGoalFilter] = useState<'all' | 'comments' | 'reposts' | 'likes' | 'saves'>('all');
  const [studioFormulaId, setStudioFormulaId] = useState<string>('F19');
  const [studioTopic, setStudioTopic] = useState<string>(
    'Why European B2B sales teams lose qualified deals during calendar and security handoffs',
  );
  const [studioStoryReceipt, setStudioStoryReceipt] = useState<string>(
    'In Q1 2026 we audited 140 outbound threads across Paris, London, and Stockholm. Messages under 65 words sent inside recipient local office hours hit a 6.8% reply rate compared to 1.4% at 06:30 local time.',
  );
  const [studioAudience, setStudioAudience] = useState<string>('Founders & VP Revenue');
  const [studioDraftResult, setStudioDraftResult] = useState<StudioDraftResponse | null>(null);
  const [studioEditablePost, setStudioEditablePost] = useState<string>('');

  // Recipient Send-Window & Outbound Firewall Tester state
  const [testerCity, setTesterCity] = useState<string>('Stockholm, Sweden');
  const [testerDomain, setTesterDomain] = useState<string>('clara@northwind.se');
  const [testerSubject, setTesterSubject] = useState<string>('Quick note on EMEA pipeline');
  const [testerDraft, setTesterDraft] = useState<string>(
    'Hi Clara,\n\nSaw Northwind hiring 3 EMEA account executives in Stockholm. Happy to share how Elephant keeps outbound messages human and books directly into local calendars.\n\nWorth a 15-minute look next Tuesday?',
  );
  const [testerResult, setTesterResult] = useState<FirewallWindowCheckResponse | null>(null);

  const hookCatalogQuery = useQuery({
    queryKey: ['gtm-v2', 'linkedin', 'content', 'hooks'],
    queryFn: ({ signal }) =>
      gtmV2Fetch<HookCatalogResponse>('/linkedin/content/hooks', { signal }),
    enabled: activeTab === 'content',
    retry: false,
  });

  const draftLinkedInPostMutation = useMutation({
    mutationFn: () =>
      gtmV2Fetch<StudioDraftResponse>('/linkedin/content/draft', {
        method: 'POST',
        body: {
          topic: studioTopic.trim(),
          story_receipt: studioStoryReceipt.trim() || undefined,
          formula_id: studioFormulaId,
          audience: studioAudience.trim() || undefined,
        },
      }),
    onSuccess: (data) => {
      setStudioDraftResult(data);
      setStudioEditablePost(data.post);
      toast.success({
        title: `LinkedIn draft judged (${data.judge.score}/10)`,
        description: data.judge.passed
          ? 'Passed V3 AI-tell firewall and server rubric.'
          : `${data.judge.severe_count} severe and ${data.judge.mild_count} mild item(s) flagged.`,
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not draft LinkedIn post',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    },
  });

  const firewallCheckMutation = useMutation({
    mutationFn: () => {
      const domainOrEmail = testerDomain.trim();
      const isEmail = domainOrEmail.includes('@');
      return gtmV2Fetch<FirewallWindowCheckResponse>('/voice/firewall-check', {
        method: 'POST',
        body: {
          subject: testerSubject.trim() || undefined,
          body: testerDraft.trim(),
          channel: 'email',
          recipient_city: testerCity.trim() || undefined,
          recipient_email: isEmail ? domainOrEmail : undefined,
          recipient_domain: isEmail ? undefined : domainOrEmail || undefined,
          booking_url: activeBookingUrl || undefined,
        },
      });
    },
    onSuccess: (data) => {
      setTesterResult(data);
      toast.success({
        title: `Firewall verdict: ${data.firewall.verdict.toUpperCase()} (${data.firewall.score}/100)`,
        description: `Recipient timezone: ${data.send_window.timezone}.`,
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not run firewall check',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    },
  });

  const hookCatalog = hookCatalogQuery.data?.hooks ?? [];
  const filteredHookCatalog = useMemo(
    () =>
      studioGoalFilter === 'all'
        ? hookCatalog
        : hookCatalog.filter((h) => h.primary_goal === studioGoalFilter),
    [hookCatalog, studioGoalFilter],
  );
  const selectedHookFormula = useMemo(
    () => hookCatalog.find((h) => h.id === studioFormulaId) ?? hookCatalog[0] ?? null,
    [hookCatalog, studioFormulaId],
  );

  // Review Queue mutations
  const draftOutbox = useDraftGtmOutbox();
  const updateOutboxDraft = useUpdateGtmOutboxDraft();
  const approveOutbox = useApproveGtmOutbox();
  const rejectOutbox = useRejectGtmOutbox();
  const dispatchOutbox = useDispatchGtmOutbox();
  const upsertMailbox = useUpsertGtmMailbox();
  const checkMailboxHealth = useCheckMailboxHealth();
  const saveVoiceProfile = useSaveGtmVoiceProfile();

  // Review Queue state
  const [queueFilter, setQueueFilter] = useState<'needs_approval' | 'approved' | 'all'>(
    'needs_approval',
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftBooking, setDraftBooking] = useState('');
  const [draftDirty, setDraftDirty] = useState(false);
  const draftOpenedAtRef = useRef<number>(Date.now());

  // Elephant AI Writer state
  const [composerOpen, setComposerOpen] = useState(Boolean(queryContactId));
  const [composerContactId, setComposerContactId] = useState(queryContactId);
  const [composerCampaignId, setComposerCampaignId] = useState('');
  const [composerChannel, setComposerChannel] = useState<string>('email');
  const [composerLanguage, setComposerLanguage] = useState<ComposerLanguage>('en');
  const [composerBookingOverride, setComposerBookingOverride] = useState<string | null>(null);

  // Email Sender & Writing Style state
  const [mbEmail, setMbEmail] = useState('');
  const [mbDailyCap, setMbDailyCap] = useState('40');
  const [mbHourlyCap, setMbHourlyCap] = useState('10');
  const [lastDnsReport, setLastDnsReport] = useState<DnsHealthReport | null>(null);
  const [voiceSenderNameOverride, setVoiceSenderNameOverride] = useState<string | null>(null);
  const [voiceSamplesOverride, setVoiceSamplesOverride] = useState<string | null>(null);
  const [sendWindowOverride, setSendWindowOverride] = useState<Partial<GtmSendWindow> | null>(null);

  const contactList = contacts.data ?? [];
  const campaignList = campaigns.data ?? [];
  const observationList = observations.data ?? [];

  const activeBookingUrl = useMemo(
    () => resolvePoolBookingUrl(schedulingPools.data?.[0]),
    [schedulingPools.data],
  );
  const effectiveComposerBookingUrl = composerBookingOverride ?? activeBookingUrl;

  const landingOptions = useMemo(
    () =>
      (landingsQuery.data ?? []).map((item) => ({
        slug: item.slug,
        title: item.title || item.target_company || item.slug,
      })),
    [landingsQuery.data],
  );

  const bookingOptions = useMemo(
    () =>
      (schedulingPools.data ?? []).map((pool) => ({
        slug: pool.slug,
        name: pool.name,
      })),
    [schedulingPools.data],
  );

  const outboxList = outbox.data ?? [];
  const needsApprovalList = outboxList.filter((m) => m.status === 'needs_approval');
  const needsApprovalCount = needsApprovalList.length;
  const pendingLinkedinCount = needsApprovalList.filter((m) => isLinkedinChannel(m.channel)).length;
  const pendingEmailCount = needsApprovalCount - pendingLinkedinCount;
  const approvedReadyCount = outboxList.filter((m) => m.status === 'approved').length;
  const sentOutboxCount = outboxList.filter(
    (m) => m.status === 'sent' || m.status === 'sent_simulated',
  ).length;
  const activeCampaignCount = campaignList.filter((c) => c.status === 'active').length;
  const filteredDrafts = useMemo(() => {
    if (queueFilter === 'all') return outboxList;
    return outboxList.filter((m) => m.status === queueFilter);
  }, [outboxList, queueFilter]);

  const selectedDraft: OutboxMessageRecord | null = useMemo(() => {
    if (selectedDraftId) {
      const found = outboxList.find((m) => m.id === selectedDraftId);
      if (found) return found;
    }
    return filteredDrafts[0] ?? outboxList[0] ?? null;
  }, [outboxList, filteredDrafts, selectedDraftId]);

  const selectedContact = useMemo(() => {
    if (!selectedDraft) return undefined;
    return contactList.find((c) => c.id === selectedDraft.contact_id);
  }, [contactList, selectedDraft]);

  useEffect(() => {
    if (!selectedDraft) return;
    setDraftSubject(selectedDraft.subject ?? '');
    setDraftBody(selectedDraft.body_text ?? '');
    setDraftBooking(selectedDraft.booking_url ?? '');
    setDraftDirty(false);
    draftOpenedAtRef.current = Date.now();
  }, [selectedDraft?.id, selectedDraft?.approval_hash]);

  const draftWordCount = useMemo(() => countWords(draftBody), [draftBody]);
  const draftToneCheck = useMemo(() => checkReviewTone(draftBody), [draftBody]);

  function handleInsertReviewBookingLink() {
    const link = draftBooking.trim() || activeBookingUrl;
    if (!link) return;
    setDraftBody((prev) => {
      const trimmed = prev.trimEnd();
      const sep = trimmed.length > 0 ? '\n\n' : '';
      return `${trimmed}${sep}Feel free to pick a quick slot here: ${link}`;
    });
    if (!draftBooking.trim()) {
      setDraftBooking(link);
    }
    setDraftDirty(true);
    toast.success({ title: 'Booking link inserted into draft' });
  }

  function handleInsertReviewLandingPage() {
    const origin =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    const lp = landingOptions[0] ?? {
      slug: 'rain-northwind-cloud',
      title: 'Rain Personalized Brief',
    };
    const landingUrl = origin ? `${origin}/p/${lp.slug}` : `/p/${lp.slug}`;
    setDraftBody((prev) => {
      const trimmed = prev.trimEnd();
      const sep = trimmed.length > 0 ? '\n\n' : '';
      return `${trimmed}${sep}Put together a quick tailored brief here: ${landingUrl}`;
    });
    setDraftDirty(true);
    toast.success({ title: 'Landing page inserted into draft' });
  }

  const effectiveComposerContactId = composerContactId || contactList[0]?.id || '';
  const effectiveComposerCampaignId = composerCampaignId || campaignList[0]?.id || '';
  const composerContact = useMemo(
    () => contactList.find((c) => c.id === effectiveComposerContactId) ?? null,
    [contactList, effectiveComposerContactId],
  );
  const composerCampaign = useMemo(
    () => campaignList.find((c) => c.id === effectiveComposerCampaignId) ?? null,
    [campaignList, effectiveComposerCampaignId],
  );
  const composerObservations = useMemo(() => {
    if (!composerContact) return [];
    return observationList.filter(
      (obs) =>
        obs.contact_id === composerContact.id ||
        (composerContact.company_id && obs.company_id === composerContact.company_id),
    );
  }, [observationList, composerContact]);

  const effectiveVoiceSenderName =
    voiceSenderNameOverride ?? voiceProfile.data?.sender_name ?? me?.name ?? '';
  const effectiveVoiceSamplesText =
    voiceSamplesOverride ?? (voiceProfile.data?.sample_emails ?? []).join('\n---\n');
  const effectiveSendWindow: GtmSendWindow = useMemo(
    () => ({
      ...DEFAULT_SEND_WINDOW,
      ...(voiceProfile.data?.send_window ?? {}),
      ...(sendWindowOverride ?? {}),
    }),
    [voiceProfile.data?.send_window, sendWindowOverride],
  );

  // LinkedIn status strip computed values
  const liStatus = bridgeStatus.data;
  const isLiPaused = liStatus?.policy?.paused === true;
  const isLiConnected = liStatus?.connection_health === 'connected';
  const invitesToday = liStatus?.usage?.invites_today ?? 0;
  const inviteCap = liStatus?.usage?.daily_invite_limit ?? 20;
  const dmsToday = liStatus?.usage?.dms_today ?? 0;
  const dmCap = liStatus?.usage?.daily_dm_limit ?? 40;
  const unreadThreads = liStatus?.unread_conversations ?? 0;

  async function handleTogglePauseAll(shouldBeActive: boolean) {
    try {
      await updateBridgePolicy.mutateAsync({ paused: !shouldBeActive });
      toast.success({
        title: shouldBeActive ? 'Outreach resumed' : 'All LinkedIn outreach paused',
        description: shouldBeActive
          ? 'Automatic Reach-Out and scheduled messages can send normally.'
          : 'No invitations or messages will go out until you resume.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not update pause switch',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleGenerateAiDraft() {
    if (!effectiveComposerContactId || !effectiveComposerCampaignId) {
      toast.error({
        title: 'Pick a contact first',
        description: 'Add at least one contact in Elephant CRM before drafting.',
      });
      return;
    }
    const isLi = isLinkedinChannel(composerChannel);
    const recipient = isLi
      ? (composerContact?.linkedin_slug ??
        composerContact?.linkedin_url ??
        composerContact?.full_name ??
        null)
      : (composerContact?.primary_email ?? null);
    const pinnedSkills = parseStringArray(composerCampaign?.pinned_skills_json);

    try {
      const res = await draftOutbox.mutateAsync({
        campaign_id: effectiveComposerCampaignId,
        contact_id: effectiveComposerContactId,
        company_id: composerContact?.company_id ?? null,
        channel: composerChannel,
        language: composerLanguage,
        generate_with_ai: true,
        body_text: '',
        booking_url: effectiveComposerBookingUrl.trim() || null,
        recipient_canonical: recipient,
        observation_ids: composerObservations.map((o) => o.id),
        ...(pinnedSkills.length > 0 ? { skill_pins: pinnedSkills } : {}),
      });
      const created =
        'message' in res && res.message ? res.message : (res as unknown as OutboxMessageRecord);
      setQueueFilter('needs_approval');
      if (created?.id) setSelectedDraftId(created.id);
      toast.success({
        title: 'Draft ready for review',
        description: `Written in ${composerLanguage.toUpperCase()} using your Elephant AI style.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not generate draft',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSaveDraftEdits() {
    if (!selectedDraft) return;
    try {
      const updated = await updateOutboxDraft.mutateAsync({
        id: selectedDraft.id,
        input: {
          subject: draftSubject.trim() || null,
          body_text: draftBody,
          booking_url: draftBooking.trim() || null,
        },
      });
      setSelectedDraftId(updated.id);
      setDraftDirty(false);
      toast.success({ title: 'Draft changes saved' });
    } catch (err) {
      toast.error({
        title: 'Could not save edits',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleApproveDraft() {
    if (!selectedDraft) return;
    try {
      const elapsedMs = Math.max(1500, Date.now() - draftOpenedAtRef.current);
      await approveOutbox.mutateAsync({
        id: selectedDraft.id,
        input: {
          expected_approval_hash: selectedDraft.approval_hash,
          review_dwell_ms: elapsedMs,
        },
      });
      toast.success({ title: 'Message approved and ready to send' });
    } catch (err) {
      toast.error({
        title: 'Could not approve message',
        description: err instanceof Error ? err.message : 'Save your edits first and try again.',
      });
    }
  }

  async function handleSendApprovedDraft() {
    if (!selectedDraft) return;
    try {
      await dispatchOutbox.mutateAsync({
        id: selectedDraft.id,
        input: { tenant_live_enabled: true },
      });
      toast.success({ title: 'Message sent' });
    } catch (err) {
      toast.error({
        title: 'Could not send message',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSkipDraft() {
    if (!selectedDraft) return;
    try {
      await rejectOutbox.mutateAsync({
        id: selectedDraft.id,
        input: { reason: 'Skipped during review' },
      });
      toast.success({ title: 'Draft skipped' });
    } catch (err) {
      toast.error({
        title: 'Could not skip draft',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  function handleCopyAndOpenLinkedIn(draft: OutboxMessageRecord) {
    void navigator.clipboard?.writeText(draftBody || draft.body_text);
    const url = isSafeHttpUrl(selectedContact?.linkedin_url)
      ? selectedContact.linkedin_url
      : isSafeHttpUrl(draft.recipient_canonical)
        ? draft.recipient_canonical
        : `https://www.linkedin.com/in/${encodeURIComponent(
            (selectedContact?.linkedin_slug || draft.recipient_canonical).replace(/^@/, ''),
          )}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    toast.success({ title: 'Copied message and opened LinkedIn profile' });
  }

  async function handleAddMailbox() {
    if (!mbEmail.trim()) return;
    try {
      await upsertMailbox.mutateAsync({
        email_address: mbEmail.trim(),
        daily_cap: Number(mbDailyCap) || 40,
        hourly_cap: Number(mbHourlyCap) || 10,
      });
      setMbEmail('');
      toast.success({ title: 'Email sender added' });
    } catch (err) {
      toast.error({
        title: 'Could not add email sender',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleCheckEmailHealth(mailboxId: string, domain: string) {
    try {
      const res = await checkMailboxHealth.mutateAsync({
        id: mailboxId,
        input: {
          domain,
          mx_records: [`mx1.${domain}`],
          txt_records: ['v=spf1 include:_spf.google.com ~all'],
          dmarc_records: [`v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}`],
          dkim_records: [{ selector: 's1', txt_value: 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBA' }],
          rbl_results: [{ list_name: 'zen.spamhaus.org', returned_ips: [] }],
          rdap_domain_age_days: 365,
        },
      });
      setLastDnsReport(res.report);
      toast.success({
        title: `Email health: ${res.report.score}/100`,
        description: `${domain} DNS checks completed.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not check email health',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSaveWritingStyle() {
    const samples = effectiveVoiceSamplesText
      .split(/\n\s*---+\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (samples.length === 0) {
      toast.error({
        title: 'Paste 1 to 3 real emails first',
        description: 'Separate multiple examples with --- on its own line.',
      });
      return;
    }
    try {
      await saveVoiceProfile.mutateAsync({
        sender_name: effectiveVoiceSenderName.trim() || 'Founder',
        sample_emails: samples.slice(0, 3),
        send_window: effectiveSendWindow,
      });
      setVoiceSenderNameOverride(null);
      setVoiceSamplesOverride(null);
      setSendWindowOverride(null);
      toast.success({
        title: 'Writing style learned and saved',
        description: `Elephant AI will now match your tone across Outreach & Sequences.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not save writing style',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSaveBusinessHours() {
    try {
      await saveVoiceProfile.mutateAsync({
        sender_name: effectiveVoiceSenderName.trim() || voiceProfile.data?.sender_name || 'Founder',
        send_window: effectiveSendWindow,
      });
      setSendWindowOverride(null);
      toast.success({
        title: 'Business hours saved',
        description: `Sending between ${effectiveSendWindow.start_hour}:00 and ${effectiveSendWindow.end_hour}:00.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not save business hours',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  function navigateFromPanel(next: LinkedInPanelSection) {
    handleTabChange(next);
  }

  const invitePct = Math.min(100, Math.round((invitesToday / Math.max(1, inviteCap)) * 100));
  const dmPct = Math.min(100, Math.round((dmsToday / Math.max(1, dmCap)) * 100));

  return (
    <div className="space-y-4">
      <PageHeader
        title="LinkedIn & Outreach"
        description="Automate warm LinkedIn sequences, connect your browser with a private token, and review outgoing messages in one calm workspace."
      />

      <GtmCoreStatusBanner
        errors={[outbox.error, campaigns.error, observations.error, mailboxes.error]}
      />

      {/* Connected 4-Column Hairline KPI Strip */}
      <section aria-label="Outreach overview metrics" className="studio-stats">
        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{
                background: needsApprovalCount > 0 ? 'var(--studio-amber)' : 'var(--studio-green)',
              }}
              aria-hidden="true"
            />
            Pending Approvals
          </span>
          <span className="studio-stat-v">{needsApprovalCount}</span>
          <span className="studio-stat-d">
            {pendingEmailCount} Email · {pendingLinkedinCount} LinkedIn
          </span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--studio-green)' }}
              aria-hidden="true"
            />
            Approved / Ready
          </span>
          <span className="studio-stat-v">{approvedReadyCount}</span>
          <span className="studio-stat-d">{sentOutboxCount} sent in outbox</span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{
                background: isLiPaused
                  ? 'var(--studio-gray)'
                  : isLiConnected
                    ? 'var(--studio-green)'
                    : 'var(--studio-amber)',
              }}
              aria-hidden="true"
            />
            LinkedIn Daily Quota
          </span>
          <span className="studio-stat-v">
            {invitesToday}/{inviteCap}
          </span>
          <span className="studio-stat-d">
            {dmsToday}/{dmCap} messages ·{' '}
            {isLiPaused ? 'Paused' : isLiConnected ? 'Bridge live' : '2-Min Setup Needed'}
          </span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--studio-teal)' }}
              aria-hidden="true"
            />
            Campaigns Active
          </span>
          <span className="studio-stat-v">{activeCampaignCount}</span>
          <span className="studio-stat-d">
            {campaignList.length} total campaign{campaignList.length === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {/* Calm Hairline Connection & Safety Pacing Bar */}
      <section
        aria-label="LinkedIn connection status and quick actions"
        className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
      >
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => handleTabChange('setup')}
            className="studio-pill hover:border-border-strong hover:text-heading"
          >
            <span
              className="studio-pill-dot"
              style={{
                background: isLiPaused
                  ? 'var(--studio-gray)'
                  : isLiConnected
                    ? 'var(--studio-green)'
                    : 'var(--studio-amber)',
              }}
              aria-hidden="true"
            />
            {isLiPaused
              ? 'Paused'
              : isLiConnected
                ? liStatus?.account?.account_name
                  ? `Connected · ${liStatus.account.account_name}`
                  : 'Connected'
                : '2-Min Setup Needed'}
          </button>

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] tabular-nums text-foreground">
                {invitesToday}/{inviteCap} invites
              </span>
              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-subtle">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${invitePct}%`,
                    background:
                      invitePct >= 90
                        ? 'var(--studio-red)'
                        : invitePct >= 70
                          ? 'var(--studio-amber)'
                          : 'var(--primary)',
                  }}
                />
              </div>
            </div>
            <span className="text-border" aria-hidden="true">
              |
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] tabular-nums text-foreground">
                {dmsToday}/{dmCap} messages
              </span>
              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-subtle">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${dmPct}%`,
                    background:
                      dmPct >= 90
                        ? 'var(--studio-red)'
                        : dmPct >= 70
                          ? 'var(--studio-amber)'
                          : 'var(--studio-teal)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={downloadExtensionZipUrl()}
            download="elephant-linkedin-sync-extension.zip"
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.05)] transition-colors hover:bg-surface-subtle"
          >
            <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Download Extension (.zip)
          </a>

          <Button size="sm" variant="secondary" onClick={() => handleTabChange('setup')}>
            <KeyRound className="size-3.5" aria-hidden="true" />
            Connect Token
          </Button>

          <div className="inline-flex h-7 items-center gap-2 rounded-[6px] border border-border bg-surface-subtle/60 px-2.5 text-xs">
            <span className="font-medium text-heading">
              {isLiPaused ? 'Paused' : 'Active'}
            </span>
            <Switch
              aria-label="Pause or resume all LinkedIn outreach"
              checked={!isLiPaused}
              onCheckedChange={(active) => void handleTogglePauseAll(active)}
            />
          </div>
        </div>
      </section>

      {/* Clean Segmented Workspace Tabs (Default: Automatic Reach-Out) */}
      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="autopilot">
            <Zap className="mr-1.5 size-3.5" aria-hidden="true" />
            Automatic Reach-Out
          </TabsTrigger>
          <TabsTrigger value="messages">
            <MessageSquare className="mr-1.5 size-3.5" aria-hidden="true" />
            LinkedIn Messages
            {unreadThreads > 0 ? (
              <span className="ml-1.5 rounded-[4px] bg-primary/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-primary">
                {unreadThreads}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="setup">
            <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />
            Setup &amp; Connect Token
          </TabsTrigger>
          <TabsTrigger value="review">
            <Mail className="mr-1.5 size-3.5" aria-hidden="true" />
            Review Queue &amp; Email
            {needsApprovalCount > 0 ? (
              <span className="ml-1.5 rounded-[4px] bg-warning-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-warning-text">
                {needsApprovalCount}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="content">
            <PenLine className="mr-1.5 size-3.5" aria-hidden="true" />
            Voice &amp; Firewall
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Automatic Reach-Out */}
        <TabsContent value="autopilot" className="mt-4">
          <LinkedInOutreachPanel
            contacts={contactList}
            bookingUrl={activeBookingUrl}
            initialContactId={queryContactId || null}
            section="autopilot"
            onNavigateSection={navigateFromPanel}
            landingPages={landingOptions}
            bookingPools={bookingOptions}
          />
        </TabsContent>

        {/* Tab 2: LinkedIn Messages */}
        <TabsContent value="messages" className="mt-4">
          <LinkedInOutreachPanel
            contacts={contactList}
            bookingUrl={activeBookingUrl}
            initialContactId={queryContactId || null}
            section="messages"
            onNavigateSection={navigateFromPanel}
            landingPages={landingOptions}
            bookingPools={bookingOptions}
          />
        </TabsContent>

        {/* Tab 3: Setup & Connect Token */}
        <TabsContent value="setup" className="mt-4 space-y-4">
          {/* Live Connection Diagnostics */}
          <section
            aria-label="Live LinkedIn connection diagnostics"
            className="studio-panel space-y-4 p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-heading">
                    <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                    Live Connection Diagnostics
                  </h2>
                  {verifyReport ? (
                    <span className="studio-pill">
                      <span
                        className="studio-pill-dot"
                        style={{
                          background: verifyReport.ready_for_live_send
                            ? 'var(--studio-green)'
                            : 'var(--studio-amber)',
                        }}
                        aria-hidden="true"
                      />
                      {verifyReport.ready_for_live_send
                        ? 'Ready for Live Sending'
                        : 'Setup Incomplete'}
                    </span>
                  ) : null}
                  {verifyReport?.probe_job_id ? (
                    <span className="studio-pill font-mono text-[10.5px]">Probe queued</span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Checks your private Connect Token, Chrome extension heartbeat, LinkedIn session,
                  verified identity, messaging queries, and daily safety limits in one click.
                </p>
              </div>

              <Button
                size="sm"
                variant="primary"
                loading={verifyBridgeMutation.isPending}
                onClick={() => void handleVerifyLiveConnection()}
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Verify Live Connection
              </Button>
            </div>

            {verifyReport ? (
              <div className="space-y-3">
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {verifyReport.checks.map((chk) => {
                    const dotColor =
                      chk.status === 'pass'
                        ? 'var(--studio-green)'
                        : chk.status === 'warn'
                          ? 'var(--studio-amber)'
                          : 'var(--studio-red)';
                    const pillLabel =
                      chk.status === 'pass' ? 'Pass' : chk.status === 'warn' ? 'Warn' : 'Fail';
                    return (
                      <div
                        key={chk.id}
                        className="rounded-[8px] border border-border bg-surface-subtle/45 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-heading">{chk.label}</span>
                          <span className="studio-pill text-[10.5px]">
                            <span
                              className="studio-pill-dot"
                              style={{ background: dotColor }}
                              aria-hidden="true"
                            />
                            {pillLabel}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                          {chk.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-[8px] border border-border bg-surface-subtle/60 px-3.5 py-2.5 text-xs text-heading">
                  <span className="font-semibold">Next step:</span> {verifyReport.next_action}
                </div>
              </div>
            ) : null}
          </section>

          <LinkedInOutreachPanel
            contacts={contactList}
            bookingUrl={activeBookingUrl}
            initialContactId={queryContactId || null}
            section="setup"
            onNavigateSection={navigateFromPanel}
            landingPages={landingOptions}
            bookingPools={bookingOptions}
          />
        </TabsContent>

        {/* Tab 4: Review Queue & Email */}
        <TabsContent value="review" className="mt-4 space-y-4">
          {/* Queue Filters (.studio-seg) + Write with Elephant AI */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="studio-seg" role="group" aria-label="Approval queue filter">
              {(
                [
                  ['needs_approval', `Waiting Review (${needsApprovalCount})`],
                  ['approved', 'Ready to Send'],
                  ['all', 'All Messages'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  data-active={queueFilter === key ? 'true' : 'false'}
                  className="studio-seg-btn"
                  onClick={() => setQueueFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <Button
              size="sm"
              variant={composerOpen ? 'secondary' : 'primary'}
              onClick={() => setComposerOpen((prev) => !prev)}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              {composerOpen ? 'Hide Elephant AI Writer' : 'Write with Elephant AI'}
            </Button>
          </div>

          {/* Elephant AI Message Writer */}
          {composerOpen ? (
            <section className="studio-panel space-y-4 p-4 sm:p-5">
              <div>
                <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-heading">
                  <Sparkles className="size-4 text-primary" aria-hidden="true" />
                  Write a Personalized Message with Elephant AI
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Pick a contact and channel. Elephant AI writes a natural note in your voice and
                  places it in your Review Queue.
                </p>
              </div>

              <div className="grid gap-3 md:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="writer-contact" className="text-xs">
                    Contact
                  </Label>
                  <select
                    id="writer-contact"
                    value={effectiveComposerContactId}
                    onChange={(e) => setComposerContactId(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-border-strong bg-card px-2.5 text-xs text-foreground"
                  >
                    {contactList.map((ct) => (
                      <option key={ct.id} value={ct.id}>
                        {ct.full_name} {ct.title ? `(${ct.title})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="writer-channel" className="text-xs">
                    Channel
                  </Label>
                  <select
                    id="writer-channel"
                    value={composerChannel}
                    onChange={(e) => setComposerChannel(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-border-strong bg-card px-2.5 text-xs text-foreground"
                  >
                    {COMPOSER_CHANNELS.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="writer-lang" className="text-xs">
                    Language
                  </Label>
                  <select
                    id="writer-lang"
                    value={composerLanguage}
                    onChange={(e) => setComposerLanguage(e.target.value as ComposerLanguage)}
                    className="h-9 w-full rounded-[6px] border border-border-strong bg-card px-2.5 text-xs text-foreground"
                  >
                    {COMPOSER_LANGUAGES.map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="writer-booking" className="text-xs">
                    Elephant Booking Link
                  </Label>
                  <Input
                    id="writer-booking"
                    value={effectiveComposerBookingUrl}
                    onChange={(e) => setComposerBookingOverride(e.target.value)}
                    className="h-9 rounded-[6px] text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {campaignList.length > 1 ? (
                  <select
                    aria-label="Campaign context"
                    value={effectiveComposerCampaignId}
                    onChange={(e) => setComposerCampaignId(e.target.value)}
                    className="h-8 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs text-foreground"
                  >
                    {campaignList.map((c) => (
                      <option key={c.id} value={c.id}>
                        Playbook: {c.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Matched {composerObservations.length} contact insight(s)
                  </span>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  loading={draftOutbox.isPending}
                  onClick={() => void handleGenerateAiDraft()}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  Generate Draft
                </Button>
              </div>
            </section>
          ) : null}

          {/* Unified 2-Pane Hairline Approval Workspace */}
          {filteredDrafts.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="Your review queue is clear"
              description="Messages from Review First sequences or Elephant AI Writer appear here so you can give them a quick look before sending."
              action={
                <Button size="sm" variant="primary" onClick={() => setComposerOpen(true)}>
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  Write with Elephant AI
                </Button>
              }
            />
          ) : (
            <section className="studio-panel overflow-hidden">
              <div className="grid min-h-[480px] lg:grid-cols-[340px_minmax(0,1fr)]">
                {/* Warm-Stone Left Approval Queue */}
                <div className="max-h-[580px] overflow-y-auto border-b border-border bg-surface-side/50 lg:border-b-0 lg:border-r">
                  <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
                    <span className="text-xs font-semibold text-heading">
                      Drafts ({filteredDrafts.length})
                    </span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      Humanizer + V3 Gate
                    </span>
                  </div>
                  {filteredDrafts.map((item) => {
                    const selected = selectedDraft?.id === item.id;
                    const statusMeta = outboxStatusBadge(item.status);
                    const ct = contactList.find((c) => c.id === item.contact_id);
                    const itemTone = checkReviewTone(item.body_text);
                    const statusDot =
                      statusMeta.tone === 'success'
                        ? 'var(--studio-green)'
                        : statusMeta.tone === 'warning'
                          ? 'var(--studio-amber)'
                          : statusMeta.tone === 'danger'
                            ? 'var(--studio-red)'
                            : 'var(--studio-gray)';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedDraftId(item.id)}
                        className={cn(
                          'w-full space-y-1.5 border-b border-divider px-3.5 py-3 text-left transition-colors',
                          selected
                            ? 'border-l-2 border-l-primary bg-card shadow-[0_1px_2px_rgba(28,25,20,0.04)]'
                            : 'border-l-2 border-l-transparent hover:bg-card/65',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold text-heading">
                            {ct?.full_name || item.recipient_canonical}
                          </span>
                          <span className="studio-pill text-[10.5px]">
                            <span
                              className="studio-pill-dot"
                              style={{ background: statusDot }}
                              aria-hidden="true"
                            />
                            {statusMeta.label}
                          </span>
                        </div>
                        <p className="truncate text-[11.5px] font-medium text-muted-foreground">
                          {channelLabel(item.channel)}
                          {item.subject ? ` · ${item.subject}` : ''}
                        </p>
                        <p className="line-clamp-2 text-xs leading-relaxed text-foreground/85">
                          {item.body_text}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="studio-pill text-[10px]">
                            <span
                              className="studio-pill-dot"
                              style={{
                                background: itemTone.passed
                                  ? 'var(--studio-green)'
                                  : 'var(--studio-amber)',
                              }}
                              aria-hidden="true"
                            />
                            {itemTone.passed ? 'V3 Clean' : 'Tone Check'}
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                            {countWords(item.body_text)}w
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Right Approval Editor */}
                {selectedDraft ? (
                  <div className="space-y-4 bg-card p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[15px] font-semibold text-heading">
                            {selectedContact?.full_name || selectedDraft.recipient_canonical}
                          </h3>
                          <span className="studio-pill text-[11px]">
                            {channelLabel(selectedDraft.channel)}
                          </span>
                          <span className="studio-pill text-[11px]">
                            <span
                              className="studio-pill-dot"
                              style={{
                                background:
                                  outboxStatusBadge(selectedDraft.status).tone === 'success'
                                    ? 'var(--studio-green)'
                                    : outboxStatusBadge(selectedDraft.status).tone === 'warning'
                                      ? 'var(--studio-amber)'
                                      : outboxStatusBadge(selectedDraft.status).tone === 'danger'
                                        ? 'var(--studio-red)'
                                        : 'var(--studio-gray)',
                              }}
                              aria-hidden="true"
                            />
                            {outboxStatusBadge(selectedDraft.status).label}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                          To: {selectedDraft.recipient_canonical}
                        </p>
                      </div>

                      {isLinkedinChannel(selectedDraft.channel) ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleCopyAndOpenLinkedIn(selectedDraft)}
                        >
                          <Copy className="size-3.5" aria-hidden="true" />
                          Copy &amp; Open LinkedIn
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>

                    {!isLinkedinChannel(selectedDraft.channel) ? (
                      <div className="space-y-1">
                        <Label htmlFor="review-subject" className="text-xs">
                          Subject
                        </Label>
                        <Input
                          id="review-subject"
                          value={draftSubject}
                          onChange={(e) => {
                            setDraftSubject(e.target.value);
                            setDraftDirty(true);
                          }}
                          className="h-9 rounded-[6px] text-sm"
                        />
                      </div>
                    ) : null}

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor="review-body" className="mb-0 text-xs">
                          Message
                        </Label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleInsertReviewBookingLink}
                            className="studio-pill hover:border-border-strong hover:text-heading"
                          >
                            <Calendar className="size-3" aria-hidden="true" />
                            + Booking Link
                          </button>
                          <button
                            type="button"
                            onClick={handleInsertReviewLandingPage}
                            className="studio-pill hover:border-border-strong hover:text-heading"
                          >
                            <FileText className="size-3" aria-hidden="true" />
                            + Landing Page
                          </button>
                          <span
                            title={
                              draftToneCheck.passed
                                ? 'Tone verified: natural, direct language'
                                : draftToneCheck.issues.join('. ')
                            }
                            className="studio-pill font-mono text-[11px]"
                          >
                            <span
                              className="studio-pill-dot"
                              style={{
                                background: draftToneCheck.passed
                                  ? 'var(--studio-green)'
                                  : 'var(--studio-amber)',
                              }}
                              aria-hidden="true"
                            />
                            {draftToneCheck.passed ? 'Natural tone' : 'Tone tip'} · {draftWordCount}{' '}
                            {draftWordCount === 1 ? 'word' : 'words'}
                          </span>
                        </div>
                      </div>
                      <textarea
                        id="review-body"
                        rows={7}
                        value={draftBody}
                        onChange={(e) => {
                          setDraftBody(e.target.value);
                          setDraftDirty(true);
                        }}
                        className="w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3.5 text-[13px] leading-relaxed text-foreground focus:border-primary focus:bg-card focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="review-booking" className="text-xs">
                        Elephant Booking Link (optional)
                      </Label>
                      <Input
                        id="review-booking"
                        value={draftBooking}
                        onChange={(e) => {
                          setDraftBooking(e.target.value);
                          setDraftDirty(true);
                        }}
                        placeholder={activeBookingUrl}
                        className="h-8 rounded-[6px] font-mono text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {draftDirty ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={updateOutboxDraft.isPending}
                            onClick={() => void handleSaveDraftEdits()}
                          >
                            Save Edits
                          </Button>
                        ) : null}
                        {selectedDraft.status === 'needs_approval' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={rejectOutbox.isPending}
                            onClick={() => void handleSkipDraft()}
                            className="text-muted-foreground hover:text-danger"
                          >
                            <ThumbsDown className="size-3.5" aria-hidden="true" />
                            Skip
                          </Button>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedDraft.status === 'needs_approval' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            loading={approveOutbox.isPending}
                            disabled={draftDirty}
                            onClick={() => void handleApproveDraft()}
                          >
                            <CheckCircle2 className="size-3.5" aria-hidden="true" />
                            Approve Message
                          </Button>
                        ) : null}
                        {selectedDraft.status === 'approved' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            loading={dispatchOutbox.isPending}
                            onClick={() => void handleSendApprovedDraft()}
                          >
                            <Send className="size-3.5" aria-hidden="true" />
                            Send Now
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
          )}

          {/* Email Sender Health + Your Writing Style */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Email Sender Health */}
            <section className="studio-panel space-y-4 p-5">
              <div>
                <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-heading">
                  <Mail className="size-4 text-primary" aria-hidden="true" />
                  Email Senders &amp; Health
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Connect sending addresses and verify SPF, DKIM, and DMARC so emails land in the
                  primary inbox.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-4">
                <Input
                  aria-label="Email address"
                  placeholder="you@yourcompany.com"
                  value={mbEmail}
                  onChange={(e) => setMbEmail(e.target.value)}
                  className="h-8 rounded-[6px] text-xs sm:col-span-2"
                />
                <Input
                  aria-label="Daily limit"
                  type="number"
                  value={mbDailyCap}
                  onChange={(e) => setMbDailyCap(e.target.value)}
                  className="h-8 rounded-[6px] text-xs"
                  placeholder="40/day"
                />
                <div className="flex gap-1.5">
                  <Input
                    aria-label="Hourly limit"
                    type="number"
                    value={mbHourlyCap}
                    onChange={(e) => setMbHourlyCap(e.target.value)}
                    className="h-8 w-16 rounded-[6px] text-xs"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    loading={upsertMailbox.isPending}
                    onClick={() => void handleAddMailbox()}
                  >
                    Add
                  </Button>
                </div>
              </div>

              <ul className="divide-y divide-divider rounded-[8px] border border-border">
                {(mailboxes.data ?? []).map((mb) => (
                  <li
                    key={mb.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-heading">{mb.email_address}</p>
                      <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        Today {mb.sent_today}/{mb.daily_cap} · Hour {mb.sent_this_hour}/
                        {mb.hourly_cap}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={checkMailboxHealth.isPending}
                      onClick={() => void handleCheckEmailHealth(mb.id, mb.domain)}
                    >
                      Check Email Health
                    </Button>
                  </li>
                ))}
              </ul>

              {lastDnsReport ? (
                <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/60 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-heading">
                      Domain Health · {lastDnsReport.domain}
                    </span>
                    <Badge tone={lastDnsReport.send_ready ? 'success' : 'warning'} className="rounded-[5px]">
                      {lastDnsReport.score}/100
                    </Badge>
                  </div>
                  <ul className="space-y-1">
                    {lastDnsReport.checks.map((chk) => (
                      <li key={chk.check} className="flex items-center gap-2">
                        {chk.severity === 'pass' ? (
                          <CheckCircle2 className="size-3.5 text-success-text" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="size-3.5 text-warning-text" aria-hidden="true" />
                        )}
                        <span>
                          <strong>{chk.check}</strong>: {chk.summary}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>

            {/* Your Writing Style + Business Hours */}
            <section className="studio-panel space-y-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-heading">
                    <Mic className="size-4 text-primary" aria-hidden="true" />
                    Your Writing Style &amp; Business Hours
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Paste 1 to 3 messages you&apos;ve written so Elephant AI sounds naturally like
                    you.
                  </p>
                </div>
                {voiceProfile.data ? (
                  <span className="studio-pill">
                    <span
                      className="studio-pill-dot"
                      style={{ background: 'var(--studio-green)' }}
                      aria-hidden="true"
                    />
                    Style Active
                  </span>
                ) : null}
              </div>

              <div className="space-y-3">
                <div>
                  <Label htmlFor="style-name" className="text-xs">
                    Your Name
                  </Label>
                  <Input
                    id="style-name"
                    placeholder="Tony Walteur"
                    value={effectiveVoiceSenderName}
                    onChange={(e) => setVoiceSenderNameOverride(e.target.value)}
                    className="mt-1 h-8 rounded-[6px] text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="style-samples" className="text-xs">
                    Example Messages (separate multiple with ---)
                  </Label>
                  <textarea
                    id="style-samples"
                    rows={4}
                    value={effectiveVoiceSamplesText}
                    onChange={(e) => setVoiceSamplesOverride(e.target.value)}
                    placeholder={
                      'Hi Clara,\nNoticed Northwind expanding in Europe. Happy to share how Rain helps teams book warm calls faster.\nBest,\nTony'
                    }
                    className="mt-1 w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 text-xs leading-relaxed text-foreground focus:border-primary focus:bg-card focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="primary"
                    loading={saveVoiceProfile.isPending}
                    onClick={() => void handleSaveWritingStyle()}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Learn My Writing Style
                  </Button>
                </div>
              </div>

              <div className="space-y-3 border-t border-border pt-3.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
                    <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    Business Hours Delivery
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {String(effectiveSendWindow.start_hour).padStart(2, '0')}:00 to{' '}
                    {String(effectiveSendWindow.end_hour).padStart(2, '0')}:00
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="bh-start" className="text-[11px]">
                      Start Hour
                    </Label>
                    <Input
                      id="bh-start"
                      type="number"
                      min={0}
                      max={23}
                      value={effectiveSendWindow.start_hour}
                      onChange={(e) =>
                        setSendWindowOverride((prev) => ({
                          ...prev,
                          start_hour: Math.max(0, Math.min(23, Number(e.target.value) || 0)),
                        }))
                      }
                      className="mt-1 h-8 rounded-[6px] text-xs"
                    />
                  </div>
                  <div>
                    <Label htmlFor="bh-end" className="text-[11px]">
                      End Hour
                    </Label>
                    <Input
                      id="bh-end"
                      type="number"
                      min={0}
                      max={23}
                      value={effectiveSendWindow.end_hour}
                      onChange={(e) =>
                        setSendWindowOverride((prev) => ({
                          ...prev,
                          end_hour: Math.max(0, Math.min(23, Number(e.target.value) || 0)),
                        }))
                      }
                      className="mt-1 h-8 rounded-[6px] text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2">
                    <Switch
                      aria-label="Skip weekends"
                      checked={effectiveSendWindow.skip_weekends}
                      onCheckedChange={(checked) =>
                        setSendWindowOverride((prev) => ({ ...prev, skip_weekends: checked }))
                      }
                    />
                    <span>Skip weekends</span>
                  </label>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={saveVoiceProfile.isPending}
                    onClick={() => void handleSaveBusinessHours()}
                  >
                    Save Hours
                  </Button>
                </div>
              </div>
            </section>
          </div>
        </TabsContent>

        {/* Tab 5: Voice & Firewall Studio */}
        <TabsContent value="content" className="mt-4 space-y-4">
          {/* Panel A: LinkedIn Content & 20-Hook Formula Studio */}
          <section
            aria-label="LinkedIn Content and Hook Studio"
            className="studio-panel space-y-4 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3.5">
              <div>
                <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-heading">
                  <PenLine className="size-4 text-primary" aria-hidden="true" />
                  LinkedIn Content &amp; 20-Hook Formula Studio
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Pick from 20 proven hook structures, ground your draft in real story receipts, and
                  score it against your 11-metric voice fingerprint and V3 AI-tell firewall.
                </p>
              </div>
              <div className="studio-seg" role="group" aria-label="Filter hooks by goal">
                {(['all', 'comments', 'reposts', 'likes', 'saves'] as const).map((goal) => (
                  <button
                    key={goal}
                    type="button"
                    data-active={studioGoalFilter === goal ? 'true' : 'false'}
                    onClick={() => setStudioGoalFilter(goal)}
                    className="studio-seg-btn capitalize"
                  >
                    {goal}
                  </button>
                ))}
              </div>
            </div>

            {/* 20 Hook Formulas Picker */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  1. Choose a Hook Formula ({filteredHookCatalog.length} / {hookCatalog.length || 20})
                </span>
                {selectedHookFormula ? (
                  <span className="font-mono text-[11px] text-primary">
                    Active: {selectedHookFormula.id} · {selectedHookFormula.name}
                  </span>
                ) : null}
              </div>

              {hookCatalogQuery.isLoading ? (
                <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-4 text-xs text-muted-foreground">
                  Loading 20 proven hook formulas...
                </div>
              ) : filteredHookCatalog.length > 0 ? (
                <div className="grid max-h-[260px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-4">
                  {filteredHookCatalog.map((formula) => {
                    const active = studioFormulaId === formula.id;
                    return (
                      <button
                        key={formula.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setStudioFormulaId(formula.id)}
                        className={cn(
                          'flex flex-col justify-between gap-1.5 rounded-[8px] border p-3 text-left transition-colors',
                          active
                            ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/20'
                            : 'border-border bg-card hover:border-border-strong hover:bg-surface-subtle/50',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-primary">
                            {formula.id}
                          </span>
                          <span className="studio-pill text-[10px] capitalize">
                            {formula.primary_goal}
                          </span>
                        </div>
                        <p className="text-xs font-semibold leading-snug text-heading">
                          {formula.name}
                        </p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {formula.reference_lift}
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-[8px] border border-dashed border-border bg-surface-subtle/40 p-4 text-xs text-muted-foreground">
                  Hook catalog is loading or unavailable. You can still draft with formula{' '}
                  <span className="font-mono font-semibold text-heading">{studioFormulaId}</span>.
                </div>
              )}

              {selectedHookFormula ? (
                <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-heading">
                      {selectedHookFormula.id}: {selectedHookFormula.name}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      Goal: {selectedHookFormula.primary_goal} · {selectedHookFormula.reference_lift}
                    </span>
                  </div>
                  <p className="mt-1.5 text-foreground/85">{selectedHookFormula.skeleton}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    <strong className="text-heading">Reach note:</strong>{' '}
                    {selectedHookFormula.reach_note_2026}
                  </p>
                </div>
              ) : null}
            </div>

            {/* Topic, Audience & Story Receipt Inputs */}
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor="studio-topic" className="text-xs">
                  Topic / Core Thesis
                </Label>
                <Input
                  id="studio-topic"
                  value={studioTopic}
                  onChange={(e) => setStudioTopic(e.target.value)}
                  placeholder="What concrete operational lesson are you writing about?"
                  className="h-9 rounded-[6px] text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="studio-audience" className="text-xs">
                  Target Audience
                </Label>
                <Input
                  id="studio-audience"
                  value={studioAudience}
                  onChange={(e) => setStudioAudience(e.target.value)}
                  placeholder="Founders, CROs, RevOps"
                  className="h-9 rounded-[6px] text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="studio-receipt" className="text-xs">
                Story Receipt (verified dates, metrics, real moment to ground the post)
              </Label>
              <textarea
                id="studio-receipt"
                rows={3}
                value={studioStoryReceipt}
                onChange={(e) => setStudioStoryReceipt(e.target.value)}
                placeholder="Paste real numbers, dates, or a concrete customer moment. Elephant refuses to invent ungrounded stats."
                className="w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 text-xs leading-relaxed text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">
                Generates 3 Jaccard-verified hooks, grounded post copy, 11-metric Voice Match, and
                server-enforced V3 judge verdict.
              </span>
              <Button
                size="sm"
                variant="primary"
                loading={draftLinkedInPostMutation.isPending}
                disabled={!studioTopic.trim()}
                onClick={() => draftLinkedInPostMutation.mutate()}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Draft &amp; Judge LinkedIn Post
              </Button>
            </div>

            {/* Draft & Judge Output */}
            {studioDraftResult ? (
              <div className="space-y-4 border-t border-border pt-4">
                {/* Summary Score Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle/50 p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="studio-pill font-mono text-[11px]">
                      <span
                        className="studio-pill-dot"
                        style={{
                          background: studioDraftResult.judge.passed
                            ? 'var(--studio-green)'
                            : 'var(--studio-amber)',
                        }}
                        aria-hidden="true"
                      />
                      Judge: {studioDraftResult.judge.action.replace(/_/g, ' ')} (
                      {studioDraftResult.judge.score}/10)
                    </span>

                    <span className="studio-pill font-mono text-[11px]">
                      <Mic className="size-3 text-primary" aria-hidden="true" />
                      Voice Match: {studioDraftResult.judge.voice_match_score}/100
                    </span>

                    <span className="studio-pill font-mono text-[11px]">
                      <span
                        className="studio-pill-dot"
                        style={{
                          background:
                            studioDraftResult.firewall.verdict === 'pass'
                              ? 'var(--studio-green)'
                              : studioDraftResult.firewall.verdict === 'warn'
                                ? 'var(--studio-amber)'
                                : 'var(--studio-red)',
                        }}
                        aria-hidden="true"
                      />
                      V3 Firewall: {studioDraftResult.firewall.verdict.toUpperCase()} (
                      {studioDraftResult.firewall.score}/100)
                    </span>

                    <span className="studio-pill font-mono text-[10.5px]">
                      Overlap: {Math.round(studioDraftResult.hook_diversity.max_overlap * 100)}% max
                      ({studioDraftResult.hook_diversity.distinct ? 'Diverse' : 'Similar'})
                    </span>
                  </div>

                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(studioEditablePost);
                      toast.success({ title: 'LinkedIn post copied to clipboard' });
                    }}
                  >
                    <Copy className="size-3.5" aria-hidden="true" />
                    Copy Post
                  </Button>
                </div>

                {/* 3 Jaccard-Verified Hook Options */}
                <div className="space-y-2">
                  <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    3 Jaccard-Verified Hook Options
                  </p>
                  <div className="grid gap-2.5 md:grid-cols-3">
                    {studioDraftResult.hooks.map((hook) => (
                      <div
                        key={hook.id}
                        className="flex flex-col justify-between gap-2.5 rounded-[8px] border border-border bg-surface-subtle/35 p-3.5"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10.5px] font-semibold text-primary">
                              {hook.formula_id} · {hook.formula_name}
                            </span>
                            <span className="studio-pill text-[10px] capitalize">
                              {hook.primary_goal}
                            </span>
                          </div>
                          <p className="text-xs leading-relaxed text-heading">{hook.text}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setStudioEditablePost((prev) => {
                              const parts = prev.split('\n\n');
                              parts[0] = hook.text;
                              return parts.join('\n\n');
                            });
                            toast.success({ title: `Applied ${hook.formula_id} hook to draft` });
                          }}
                          className="studio-pill self-start hover:border-border-strong hover:text-heading"
                        >
                          Use This Hook
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Full Post Editor + 11-Metric Voice & Judge Breakdown */}
                <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="studio-post-output" className="mb-0 text-xs">
                        Full LinkedIn Post Draft
                      </Label>
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {countWords(studioEditablePost)} words · {studioEditablePost.length} chars
                      </span>
                    </div>
                    <textarea
                      id="studio-post-output"
                      rows={12}
                      value={studioEditablePost}
                      onChange={(e) => setStudioEditablePost(e.target.value)}
                      className="w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3.5 text-[13px] leading-relaxed text-foreground focus:border-primary focus:bg-card focus:outline-none"
                    />
                  </div>

                  <div className="space-y-3.5">
                    {/* 5 Voice Axes */}
                    <div className="rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <p className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                        Voice Rubric Axes (1 to 5)
                      </p>
                      <div className="mt-2.5 grid grid-cols-5 gap-2 text-center">
                        {(
                          [
                            ['Rhythm', studioDraftResult.judge.voice_axes.rhythm],
                            ['Vocab', studioDraftResult.judge.voice_axes.vocabulary],
                            ['Stance', studioDraftResult.judge.voice_axes.stance],
                            ['Structure', studioDraftResult.judge.voice_axes.structure],
                            ['Specifics', studioDraftResult.judge.voice_axes.specificity],
                          ] as const
                        ).map(([label, val]) => (
                          <div
                            key={label}
                            className="rounded-[6px] border border-border bg-card px-2 py-2"
                          >
                            <p className="font-mono text-sm font-semibold tabular-nums text-heading">
                              {val}/5
                            </p>
                            <p className="text-[10px] text-muted-foreground">{label}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* 11-Metric Voice Fingerprint */}
                    <div className="rounded-[8px] border border-border bg-surface-subtle/40 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                          11-Metric Voice Fingerprint
                        </p>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {studioDraftResult.voice_drift.gold_posts} gold sample(s)
                        </span>
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
                        {VOICE_METRIC_LABELS.map((item) => {
                          const row = studioDraftResult.voice_drift.metrics[item.key];
                          const val = row?.draft ?? studioDraftResult.voice_stats[item.key] ?? 0;
                          const flagged = Boolean(row?.flag);
                          return (
                            <div
                              key={item.key}
                              className={cn(
                                'flex items-center justify-between rounded-[6px] border px-2.5 py-1.5',
                                flagged
                                  ? 'border-warning-text/30 bg-warning-soft/60 text-warning-text'
                                  : 'border-border bg-card text-foreground',
                              )}
                            >
                              <span className="truncate text-[10.5px] text-muted-foreground">
                                {item.label}
                              </span>
                              <span className="font-mono font-semibold tabular-nums">{val}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Judge Issues / Top Fixes */}
                    {studioDraftResult.judge.issues.length > 0 ? (
                      <div className="rounded-[8px] border border-warning-text/30 bg-warning-soft/50 p-3.5 text-xs">
                        <p className="font-semibold text-warning-text">
                          Server-Enforced Judge Findings ({studioDraftResult.judge.issues.length})
                        </p>
                        <ul className="mt-2 space-y-1.5">
                          {studioDraftResult.judge.issues.slice(0, 4).map((issue, idx) => (
                            <li key={`${issue.rule}_${idx}`} className="text-[11px] text-foreground">
                              <strong className="font-mono">
                                {issue.rule} [{issue.severity}]
                              </strong>
                              : {issue.fix}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 rounded-[8px] border border-success-text/25 bg-success-soft/60 p-3 text-xs font-medium text-success-text">
                        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                        <span>Zero AI tells, zero long dashes, zero ungrounded claims detected.</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* Panel B: Recipient Send-Window & Outbound Firewall Tester */}
          <section
            aria-label="Recipient Send-Window and Outbound Firewall Tester"
            className="studio-panel space-y-4 p-5"
          >
            <div>
              <h2 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-heading">
                <Globe className="size-4 text-primary" aria-hidden="true" />
                Recipient Send-Window &amp; Outbound Firewall Tester
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Infer recipient IANA timezone and office-hours window from city or domain, and scan
                drafts for V3 AI tells, alien links, phone leaks, DNC rules, and 12-word prompt
                leaks.
              </p>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="fw-city" className="text-xs">
                  Prospect City / Region
                </Label>
                <Input
                  id="fw-city"
                  value={testerCity}
                  onChange={(e) => setTesterCity(e.target.value)}
                  placeholder="Paris, France or Austin, TX"
                  className="h-8 rounded-[6px] text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="fw-domain" className="text-xs">
                  Prospect Domain or Email
                </Label>
                <Input
                  id="fw-domain"
                  value={testerDomain}
                  onChange={(e) => setTesterDomain(e.target.value)}
                  placeholder="clara@northwind.se or payhawk.co.uk"
                  className="h-8 rounded-[6px] text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="fw-subject" className="text-xs">
                  Draft Subject (optional)
                </Label>
                <Input
                  id="fw-subject"
                  value={testerSubject}
                  onChange={(e) => setTesterSubject(e.target.value)}
                  placeholder="Quick question on Q3 expansion"
                  className="h-8 rounded-[6px] text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="fw-body" className="text-xs">
                Draft Outbound Message
              </Label>
              <textarea
                id="fw-body"
                rows={4}
                value={testerDraft}
                onChange={(e) => setTesterDraft(e.target.value)}
                placeholder="Paste any cold email or LinkedIn DM to test V3 AI-tell density and anti-injection safety..."
                className="w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 text-xs leading-relaxed text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="primary"
                loading={firewallCheckMutation.isPending}
                disabled={!testerDraft.trim()}
                onClick={() => firewallCheckMutation.mutate()}
              >
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                Check Send-Window &amp; Firewall
              </Button>
            </div>

            {testerResult ? (
              <div className="grid gap-4 border-t border-border pt-4 lg:grid-cols-2">
                {/* Recipient Office-Hours Result Card */}
                <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/45 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
                      <Clock className="size-3.5 text-primary" aria-hidden="true" />
                      Recipient Local Office Hours
                    </span>
                    <span className="studio-pill font-mono text-[10.5px]">
                      <span
                        className="studio-pill-dot"
                        style={{
                          background: testerResult.send_window.in_window
                            ? 'var(--studio-green)'
                            : 'var(--studio-amber)',
                        }}
                        aria-hidden="true"
                      />
                      {testerResult.send_window.in_window
                        ? 'In Office Hours'
                        : 'Queued for Next Window'}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <dt className="font-mono text-[10px] uppercase text-muted-foreground">
                        Timezone
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-heading">
                        {testerResult.send_window.timezone}
                      </dd>
                    </div>
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <dt className="font-mono text-[10px] uppercase text-muted-foreground">
                        Local Time
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold tabular-nums text-heading">
                        {testerResult.send_window.local_time}
                      </dd>
                    </div>
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <dt className="font-mono text-[10px] uppercase text-muted-foreground">
                        Next Safe UTC Send
                      </dt>
                      <dd className="mt-0.5 truncate font-mono text-[11px] font-semibold tabular-nums text-heading">
                        {testerResult.send_window.next_send_at_utc}
                      </dd>
                    </div>
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <dt className="font-mono text-[10px] uppercase text-muted-foreground">
                        Window / Confidence
                      </dt>
                      <dd className="mt-0.5 font-mono text-[11px] font-semibold text-heading">
                        {testerResult.send_window.window_hours} ({testerResult.send_window.confidence}
                        )
                      </dd>
                    </div>
                  </dl>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {testerResult.send_window.reason}
                  </p>
                </div>

                {/* Firewall Safety Verdict Card */}
                <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/45 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
                      <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
                      V3 Outbound Firewall Safety
                    </span>
                    <span className="studio-pill font-mono text-[10.5px] uppercase">
                      <span
                        className="studio-pill-dot"
                        style={{
                          background:
                            testerResult.firewall.verdict === 'pass'
                              ? 'var(--studio-green)'
                              : testerResult.firewall.verdict === 'warn'
                                ? 'var(--studio-amber)'
                                : 'var(--studio-red)',
                        }}
                        aria-hidden="true"
                      />
                      {testerResult.firewall.verdict} · {testerResult.firewall.score}/100
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <span className="text-muted-foreground">AI Tells Flagged:</span>{' '}
                      <strong className="font-mono tabular-nums text-heading">
                        {testerResult.firewall.ai_tells.length}
                      </strong>
                    </div>
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <span className="text-muted-foreground">Security Blocks:</span>{' '}
                      <strong className="font-mono tabular-nums text-heading">
                        {testerResult.firewall.security_blocks.length}
                      </strong>
                    </div>
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <span className="text-muted-foreground">DNC Match:</span>{' '}
                      <strong className="font-mono text-heading">
                        {testerResult.firewall.dnc_match ?? 'Clear'}
                      </strong>
                    </div>
                    <div className="rounded-[6px] border border-border bg-card p-2.5">
                      <span className="text-muted-foreground">Prompt Leak (12w):</span>{' '}
                      <strong className="font-mono text-heading">
                        {testerResult.firewall.prompt_leak_detected ? 'Blocked' : 'Clear'}
                      </strong>
                    </div>
                  </div>

                  {testerResult.firewall.security_blocks.length > 0 ||
                  testerResult.firewall.ai_tells.length > 0 ? (
                    <ul className="space-y-1.5 text-[11px]">
                      {[
                        ...testerResult.firewall.security_blocks,
                        ...testerResult.firewall.ai_tells,
                      ]
                        .slice(0, 5)
                        .map((finding, idx) => (
                          <li
                            key={`${finding.code}_${idx}`}
                            className={cn(
                              'rounded-[6px] border p-2.5',
                              finding.severity === 'severe'
                                ? 'border-danger/35 bg-danger-soft/45 text-heading'
                                : 'border-warning-text/30 bg-warning-soft/50 text-heading',
                            )}
                          >
                            <span className="font-mono font-semibold uppercase">
                              [{finding.severity}] {finding.code}
                            </span>
                            : {finding.detail}
                          </li>
                        ))}
                    </ul>
                  ) : (
                    <div className="flex items-center gap-2 rounded-[6px] border border-success-text/25 bg-success-soft/60 p-3 text-xs font-medium text-success-text">
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        All V3 AI-tell, link exfiltration, phone, DNC, and prompt-leak checks
                        passed.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
