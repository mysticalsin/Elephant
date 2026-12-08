import type { ContactRecord } from '@vision/gtm-contract';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  ListChecks,
  Loader2,
  MessageSquare,
  PauseCircle,
  PlayCircle,
  Plug,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  useBridgeExtension,
  useBridgeJobs,
  useBridgeStatus,
  useConversationMessages,
  useLinkedinCandidates,
  useLinkedinConversations,
  useLookupProfile,
  usePairBridge,
  usePromoteCandidateToCrm,
  useRetryBridgeJob,
  useRevokeBridge,
  useSendConversationMessage,
  useStartConversation,
  useUpdateBridgePolicy,
  useWithdrawBridgeJob,
  type LinkedinBridgeJob,
  type LinkedinCandidate,
  type LinkedinConversation,
  type LinkedinMessage,
  type LinkedinRelationship,
} from '@/lib/linkedin-bridge';

function LinkedInIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
      <rect width="4" height="12" x="2" y="9" />
      <circle cx="4" cy="4" r="2" />
    </svg>
  );
}

export interface LinkedInOutreachPanelProps {
  contacts: readonly ContactRecord[];
  bookingUrl: string;
  initialContactId?: string | null;
}

type WorkspaceTab = 'threads' | 'lookup' | 'jobs';
type OutreachMode = 'dm' | 'invite';

const INVITE_MAX_CHARS = 300;
const DM_MAX_CHARS = 8000;
const DEFAULT_ENDPOINT_BASE = 'https://elephant.tony-walteur.workers.dev';

const HUMANIZER_CLICHE_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\u2014|\u2013/, reason: 'Remove long dashes' },
  {
    pattern: /\bhope this (?:email |message |note )?finds you well\b/i,
    reason: 'Avoid generic opener',
  },
  {
    pattern: /\bjust touching base\b|\bcircle back\b|\bsynergy\b/i,
    reason: 'Avoid corporate filler',
  },
  {
    pattern: /\bdelve into\b|\bgame[- ]changer\b|\brevolutionize\b/i,
    reason: 'Avoid AI hype wording',
  },
];

function evaluateLocalHumanizer(
  text: string,
  mode: OutreachMode,
): { passed: boolean; issues: string[] } {
  const issues: string[] = [];
  const trimmed = text.trim();
  if (mode === 'invite' && trimmed.length > INVITE_MAX_CHARS) {
    issues.push(`Invite note exceeds ${INVITE_MAX_CHARS} characters`);
  }
  for (const rule of HUMANIZER_CLICHE_PATTERNS) {
    if (rule.pattern.test(trimmed)) issues.push(rule.reason);
  }
  return { passed: issues.length === 0, issues };
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.round(diffSec / 3600)}h ago`;
  return `${Math.round(diffSec / 86_400)}d ago`;
}

function safeProfileUrl(rawUrl: string | null | undefined, slug?: string | null): string | null {
  if (rawUrl && rawUrl.trim()) {
    try {
      const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    } catch {
      // fall through to slug
    }
  }
  if (slug && /^[A-Za-z0-9%._-]{2,120}$/.test(slug.trim())) {
    return `https://www.linkedin.com/in/${slug.trim()}`;
  }
  return null;
}

function RelationshipBadge({ relationship }: { relationship: LinkedinRelationship }) {
  const styles: Record<LinkedinRelationship, { label: string; className: string }> = {
    connected: { label: '1st Connected', className: 'bg-pousse-soft text-averse' },
    pending: { label: 'Invite Pending', className: 'bg-eclaircie-soft text-averse' },
    none: { label: 'Not Connected', className: 'bg-bruine text-averse dark:bg-muted dark:text-foreground' },
    not_found: { label: 'Not Found', className: 'bg-danger-soft text-danger' },
    unknown: { label: 'Unverified', className: 'bg-bruine text-ardoise dark:bg-muted dark:text-muted-foreground' },
  };
  const cfg = styles[relationship] ?? styles.unknown;
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.06em]',
        cfg.className,
      )}
    >
      {cfg.label}
    </span>
  );
}

function DeliveryStatusPill({
  status,
  isFallback,
}: {
  status: LinkedinMessage['delivery_status'] | LinkedinBridgeJob['status'];
  isFallback?: boolean | undefined;
}) {
  const map: Record<string, { label: string; className: string }> = {
    delivered: { label: 'Delivered', className: 'bg-pousse-soft text-averse' },
    sent: { label: 'Sent', className: 'bg-pousse-soft text-averse' },
    completed: { label: 'Completed', className: 'bg-pousse-soft text-averse' },
    queued: { label: 'Queued', className: 'bg-bruine text-averse dark:bg-muted dark:text-foreground' },
    leased: { label: 'Leased (90s)', className: 'bg-eclaircie-soft text-averse' },
    fallback_queued: { label: 'DM -> Invite Fallback', className: 'bg-eclaircie text-averse' },
    fallback_superseded: { label: 'DM -> Invite Fallback', className: 'bg-eclaircie text-averse' },
    failed: { label: 'Failed', className: 'bg-danger-soft text-danger' },
    withdrawn: { label: 'Withdrawn', className: 'bg-bruine text-ardoise dark:bg-muted dark:text-muted-foreground' },
    cancelled: { label: 'Cancelled', className: 'bg-bruine text-ardoise dark:bg-muted dark:text-muted-foreground' },
  };
  const cfg = map[status] ?? { label: status, className: 'bg-bruine text-averse' };
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span
        className={cn(
          'inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em]',
          cfg.className,
        )}
      >
        {cfg.label}
      </span>
      {isFallback ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-eclaircie px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-averse">
          <ArrowRightLeft className="size-2.5" aria-hidden="true" />
          DM -&gt; Invite Fallback
        </span>
      ) : null}
    </span>
  );
}

// ===========================================================================
// Main Component: LinkedInOutreachPanel
// ===========================================================================

export function LinkedInOutreachPanel({
  contacts,
  bookingUrl,
  initialContactId,
}: LinkedInOutreachPanelProps) {
  const bridge = useBridgeExtension(true);

  const statusQuery = useBridgeStatus();
  const [threadSearch, setThreadSearch] = useState('');
  const [candidateSearch, setCandidateSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState<string>('all');

  const conversationsQuery = useLinkedinConversations(threadSearch);
  const candidatesQuery = useLinkedinCandidates(candidateSearch);
  const jobsQuery = useBridgeJobs(jobStatusFilter);

  const pairMutation = usePairBridge();
  const revokeMutation = useRevokeBridge();
  const policyMutation = useUpdateBridgePolicy();
  const startConvMutation = useStartConversation();
  const sendMsgMutation = useSendConversationMessage();
  const lookupMutation = useLookupProfile();
  const promoteMutation = usePromoteCandidateToCrm();
  const retryJobMutation = useRetryBridgeJob();
  const withdrawJobMutation = useWithdrawBridgeJob();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('threads');
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [composerMode, setComposerMode] = useState<OutreachMode>('dm');
  const [composerText, setComposerText] = useState('');
  const [optimisticBubble, setOptimisticBubble] = useState<{
    conversationId: string;
    body: string;
    mode: OutreachMode;
  } | null>(null);

  // Pairing onboarding state
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(true);
  const [onboardingToggledByUser, setOnboardingToggledByUser] = useState(false);
  const [freshToken, setFreshToken] = useState<{
    token: string;
    prefix: string;
    endpointBase: string;
    createdAt: string;
  } | null>(null);

  // Profile lookup input
  const [lookupInput, setLookupInput] = useState('');
  const [lastLookupBanner, setLastLookupBanner] = useState<{
    name: string;
    instantMatch: boolean;
    profileUrl: string;
  } | null>(null);

  // CRM contact quick-open picker
  const [showContactPicker, setShowContactPicker] = useState(false);

  // Editable Policy draft state
  const [policyDraft, setPolicyDraft] = useState<{
    daily_invite_limit: number;
    daily_dm_limit: number;
    weekly_invite_limit: number;
    min_gap_seconds: number;
    quiet_hours_enabled: boolean;
  }>({
    daily_invite_limit: 20,
    daily_dm_limit: 40,
    weekly_invite_limit: 80,
    min_gap_seconds: 60,
    quiet_hours_enabled: false,
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const initialContactHandledRef = useRef<string | null>(null);

  const serverStatus = statusQuery.data ?? null;
  const serverPolicy = serverStatus?.policy ?? null;

  // Keep policy sliders synced with server
  useEffect(() => {
    if (!serverPolicy) return;
    setPolicyDraft({
      daily_invite_limit: serverPolicy.daily_invite_limit,
      daily_dm_limit: serverPolicy.daily_dm_limit,
      weekly_invite_limit: serverPolicy.weekly_invite_limit,
      min_gap_seconds: serverPolicy.min_gap_seconds,
      quiet_hours_enabled: serverPolicy.quiet_hours_enabled,
    });
  }, [serverPolicy]);

  // Auto-collapse pairing card once paired (unless user opened it or a fresh token is displayed)
  const isPaired = Boolean(serverStatus?.paired || (bridge.detected && bridge.status?.paired));
  useEffect(() => {
    if (!onboardingToggledByUser && !freshToken && serverStatus) {
      setOnboardingOpen(!serverStatus.paired);
    }
  }, [onboardingToggledByUser, freshToken, serverStatus]);

  const conversations = useMemo(
    () => conversationsQuery.data?.conversations ?? [],
    [conversationsQuery.data],
  );

  // Auto-select first conversation when loaded
  useEffect(() => {
    if (!selectedConversationId && conversations.length > 0) {
      setSelectedConversationId(conversations[0]!.id);
    }
  }, [conversations, selectedConversationId]);

  // If `initialContactId` is passed from Outbound Studio, open/start its LinkedIn thread
  useEffect(() => {
    if (!initialContactId || initialContactHandledRef.current === initialContactId) return;
    const match = contacts.find((c) => c.id === initialContactId);
    if (!match) return;
    initialContactHandledRef.current = initialContactId;
    const existing = conversations.find((conv) => conv.contact_id === match.id);
    if (existing) {
      setSelectedConversationId(existing.id);
      return;
    }
    startConvMutation.mutate(
      {
        contact_id: match.id,
        participant_name: match.full_name,
        headline: match.title || undefined,
        profile_url: match.linkedin_url || match.linkedin_slug || undefined,
      },
      {
        onSuccess: (res) => {
          setSelectedConversationId(res.conversation.id);
        },
      },
    );
  }, [initialContactId, contacts, conversations, startConvMutation]);

  const messagesQuery = useConversationMessages(selectedConversationId);
  const activeConversation: LinkedinConversation | null =
    messagesQuery.data?.conversation ??
    conversations.find((c) => c.id === selectedConversationId) ??
    null;
  const activeMessages = messagesQuery.data?.messages ?? [];
  const activeThreadJobs = messagesQuery.data?.jobs ?? [];

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [composerText]);

  // Derived connection health
  const connectionHealth: 'connected' | 'waiting' | 'disconnected' = useMemo(() => {
    if (serverStatus?.connection_health === 'connected') return 'connected';
    if (bridge.detected && bridge.status?.paired && bridge.status?.sessionPresent) {
      return 'connected';
    }
    if (serverStatus?.connection_health === 'waiting' || isPaired) return 'waiting';
    return 'disconnected';
  }, [serverStatus, bridge.detected, bridge.status, isPaired]);

  const invitesToday = serverStatus?.usage.invites_today ?? 0;
  const dailyInviteLimit = serverStatus?.usage.daily_invite_limit ?? 20;
  const dmsToday = serverStatus?.usage.dms_today ?? 0;
  const dailyDmLimit = serverStatus?.usage.daily_dm_limit ?? 40;
  const inviteRatio = dailyInviteLimit > 0 ? Math.min(1, invitesToday / dailyInviteLimit) : 0;
  const dmRatio = dailyDmLimit > 0 ? Math.min(1, dmsToday / dailyDmLimit) : 0;
  const isPaused = serverPolicy?.paused === true;
  const endpointBase = serverStatus?.endpoint_base ?? DEFAULT_ENDPOINT_BASE;

  const maxChars = composerMode === 'invite' ? INVITE_MAX_CHARS : DM_MAX_CHARS;
  const charCount = composerText.length;
  const overLimit = charCount > maxChars;
  const localHumanizer = useMemo(
    () => evaluateLocalHumanizer(composerText, composerMode),
    [composerText, composerMode],
  );
  const canSend = Boolean(
    activeConversation &&
      composerText.trim().length > 0 &&
      !overLimit &&
      !isPaused &&
      !sendMsgMutation.isPending,
  );

  // Handlers
  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success({ title: `${label} copied`, description: 'Ready to paste.' });
    } catch {
      toast.error({
        title: 'Clipboard unavailable',
        description: `Select and copy the ${label.toLowerCase()} manually.`,
      });
    }
  }

  function handleGenerateToken() {
    pairMutation.mutate(
      { rotate: true },
      {
        onSuccess: async (res) => {
          setFreshToken({
            token: res.token,
            prefix: res.token_prefix,
            endpointBase: res.endpoint_base,
            createdAt: res.created_at,
          });
          setOnboardingOpen(true);

          if (bridge.detected) {
            const auto = await bridge.pair(res.token);
            if (auto.ok) {
              toast.success({
                title: 'Aria elbr_ token paired automatically',
                description: 'Extension received the token and started heartbeat sync.',
              });
              void statusQuery.refetch();
              return;
            }
          }
          toast.success({
            title: 'Aria elbr_ token generated',
            description: 'Copy this token once and paste it into the Chrome extension popup.',
          });
        },
        onError: (err) => {
          toast.error({
            title: 'Could not generate bridge token',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        },
      },
    );
  }

  function handleRevokeTokens() {
    revokeMutation.mutate(
      {},
      {
        onSuccess: (res) => {
          setFreshToken(null);
          setOnboardingOpen(true);
          toast.success({
            title: 'Bridge tokens revoked',
            description: `${res.revoked_count} active token(s) invalidated immediately.`,
          });
        },
        onError: (err) => {
          toast.error({
            title: 'Could not revoke bridge token',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        },
      },
    );
  }

  function handleTogglePause() {
    const nextPaused = !isPaused;
    policyMutation.mutate(
      {
        paused: nextPaused,
        paused_reason: nextPaused ? 'Paused manually via emergency kill-switch.' : null,
      },
      {
        onSuccess: () => {
          toast.success({
            title: nextPaused ? 'Emergency pause engaged' : 'LinkedIn bridge resumed',
            description: nextPaused
              ? 'All extension deliveries are halted until you resume.'
              : 'Extension polling and outbound pacing resumed.',
          });
        },
        onError: (err) => {
          toast.error({
            title: 'Could not update kill-switch',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        },
      },
    );
  }

  function handleSavePolicy(event: SyntheticEvent) {
    event.preventDefault();
    policyMutation.mutate(policyDraft, {
      onSuccess: () => {
        toast.success({
          title: 'Safety guardrails saved',
          description: `Caps set to ${policyDraft.daily_invite_limit} invites/day and ${policyDraft.daily_dm_limit} DMs/day.`,
        });
      },
      onError: (err) => {
        toast.error({
          title: 'Could not save policy',
          description: err instanceof Error ? err.message : 'Please try again.',
        });
      },
    });
  }

  function handleSendMessage(event?: SyntheticEvent) {
    event?.preventDefault();
    if (!canSend || !activeConversation) return;
    const text = composerText.trim();
    const convId = activeConversation.id;
    setOptimisticBubble({ conversationId: convId, body: text, mode: composerMode });
    setComposerText('');

    sendMsgMutation.mutate(
      { conversationId: convId, body_text: text, mode: composerMode },
      {
        onSuccess: () => {
          setOptimisticBubble(null);
          if (bridge.detected) bridge.nudge();
          toast.success({
            title:
              composerMode === 'invite'
                ? 'Connection invite queued for extension'
                : 'Direct message queued for extension',
            description: `Queued for ${activeConversation.participant_name} with automatic DM-to-Invite fallback.`,
          });
          textareaRef.current?.focus();
        },
        onError: (err) => {
          setOptimisticBubble(null);
          setComposerText(text);
          toast.error({
            title: 'Message blocked or failed to queue',
            description: err instanceof Error ? err.message : 'Check policy limits and tone.',
          });
        },
      },
    );
  }

  function handleInsertBookingLink() {
    const cleanUrl = bookingUrl.trim();
    if (!cleanUrl) return;
    setComposerText((prev) => {
      if (prev.includes(cleanUrl)) return prev;
      const trimmed = prev.trimEnd();
      if (!trimmed) return `Happy to share a direct booking link if useful: ${cleanUrl}`;
      return `${trimmed}\n\nBook a quick slot here: ${cleanUrl}`;
    });
    textareaRef.current?.focus();
  }

  async function handleCopyAndOpenProfile() {
    const text = composerText.trim();
    if (text && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // clipboard unavailable
      }
    }
    const url = safeProfileUrl(
      activeConversation?.participant_profile_url,
      activeConversation?.participant_public_id,
    );
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
      toast.success({
        title: text ? 'Copied and opened LinkedIn profile' : 'Opened LinkedIn profile',
        description: activeConversation
          ? `Paste directly in ${activeConversation.participant_name}'s window.`
          : 'Profile opened in a new tab.',
      });
    } else {
      toast.success({
        title: 'Message copied to clipboard',
        description: 'Open LinkedIn to send manually.',
      });
    }
  }

  function handleLookupSubmit(event: SyntheticEvent) {
    event.preventDefault();
    const cleaned = lookupInput.trim();
    if (!cleaned) return;
    lookupMutation.mutate(
      { profile_url: cleaned },
      {
        onSuccess: (res) => {
          setLookupInput('');
          setLastLookupBanner({
            name: res.candidate.full_name,
            instantMatch: res.instant_match,
            profileUrl: res.candidate.profile_url,
          });
          if (bridge.detected) bridge.nudge();
          toast.success({
            title: res.instant_match ? 'Instant profile match found' : 'Voyager profile lookup queued',
            description: `${res.candidate.full_name} added to Candidates and queued for live refresh.`,
          });
        },
        onError: (err) => {
          toast.error({
            title: 'Profile lookup failed',
            description:
              err instanceof Error
                ? err.message
                : 'Enter a valid LinkedIn URL like linkedin.com/in/username.',
          });
        },
      },
    );
  }

  function handlePromoteCandidate(candidate: LinkedinCandidate) {
    promoteMutation.mutate(
      { candidateId: candidate.id },
      {
        onSuccess: (res) => {
          toast.success({
            title: res.already_existed ? 'Already linked in Elephant CRM' : 'Added to Elephant CRM',
            description: `${res.contact.full_name}${res.company ? ` (${res.company.name})` : ''} is ready for sequences.`,
          });
        },
        onError: (err) => {
          toast.error({
            title: 'Could not promote candidate',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        },
      },
    );
  }

  function handleOpenThreadForCandidate(candidate: LinkedinCandidate) {
    startConvMutation.mutate(
      { candidate_id: candidate.id },
      {
        onSuccess: (res) => {
          setSelectedConversationId(res.conversation.id);
          setActiveTab('threads');
        },
        onError: (err) => {
          toast.error({
            title: 'Could not open thread',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        },
      },
    );
  }

  function handleOpenThreadForContact(contact: ContactRecord) {
    startConvMutation.mutate(
      {
        contact_id: contact.id,
        participant_name: contact.full_name,
        headline: contact.title || undefined,
        profile_url: contact.linkedin_url || contact.linkedin_slug || undefined,
      },
      {
        onSuccess: (res) => {
          setSelectedConversationId(res.conversation.id);
          setShowContactPicker(false);
          setActiveTab('threads');
        },
        onError: (err) => {
          toast.error({
            title: 'Could not start thread',
            description: err instanceof Error ? err.message : 'Please try again.',
          });
        },
      },
    );
  }

  function handleRetryJob(jobId: string) {
    retryJobMutation.mutate(jobId, {
      onSuccess: () => {
        if (bridge.detected) bridge.nudge();
        toast.success({ title: 'Job requeued', description: 'Extension will claim it on next poll.' });
      },
      onError: (err) => {
        toast.error({
          title: 'Retry failed',
          description: err instanceof Error ? err.message : 'Please try again.',
        });
      },
    });
  }

  function handleWithdrawJob(jobId: string) {
    withdrawJobMutation.mutate(jobId, {
      onSuccess: (res) => {
        if (bridge.detected) bridge.nudge();
        toast.success({
          title: res.withdraw_job ? 'Invite withdrawal queued' : 'Job withdrawn',
          description: res.withdraw_job
            ? 'The extension will withdraw this invitation on its next cycle.'
            : 'Removed from the outbound delivery queue.',
        });
      },
      onError: (err) => {
        toast.error({
          title: 'Withdraw failed',
          description: err instanceof Error ? err.message : 'Please try again.',
        });
      },
    });
  }

  const candidates = candidatesQuery.data?.candidates ?? [];
  const jobs = jobsQuery.data?.jobs ?? [];
  const jobSummary = jobsQuery.data?.summary ?? null;
  const unreadTotal = conversationsQuery.data?.unread_count ?? serverStatus?.unread_conversations ?? 0;

  return (
    <section
      aria-label="Aria LinkedIn Outreach Bridge"
      className="overflow-hidden rounded-2xl border border-border bg-card shadow-card"
    >
      {/* 1. Connection Bar (Averse Dark Strip) */}
      <div className="border-b border-averse-mid/60 bg-averse px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-pousse/35 bg-averse-mid text-pousse">
              <LinkedInIcon className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold tracking-tight text-white">
                  Aria LinkedIn Bridge
                </h3>
                <span
                  aria-live="polite"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em]',
                    connectionHealth === 'connected'
                      ? 'bg-pousse text-averse'
                      : connectionHealth === 'waiting'
                        ? 'bg-eclaircie-soft text-averse'
                        : 'bg-white/15 text-white',
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      connectionHealth === 'connected'
                        ? 'animate-pulse bg-averse'
                        : connectionHealth === 'waiting'
                          ? 'bg-averse'
                          : 'bg-white/70',
                    )}
                    aria-hidden="true"
                  />
                  {connectionHealth === 'connected'
                    ? 'Connected'
                    : connectionHealth === 'waiting'
                      ? 'Waiting for extension'
                      : 'Not paired'}
                </span>
                {isPaused ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-eclaircie px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-averse">
                    <ShieldAlert className="size-3" aria-hidden="true" />
                    Kill-Switch Active
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-white/75">
                {connectionHealth === 'connected'
                  ? `${serverStatus?.account.account_name ?? bridge.status?.accountName ?? 'Personal LinkedIn session'} · Heartbeat ${formatRelativeTime(serverStatus?.active_token?.last_seen_at)} · Token ${serverStatus?.active_token?.token_prefix ?? 'elbr_...'}`
                  : connectionHealth === 'waiting'
                    ? `Token ${serverStatus?.active_token?.token_prefix ?? 'elbr_...'} active · Waiting for Chrome extension poll`
                    : 'Generate a long-lived elbr_ Bearer token to connect your Chrome extension without sharing LinkedIn cookies.'}
              </p>
            </div>
          </div>

          {/* Safety Meter & Controls */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[210px] rounded-xl border border-white/10 bg-averse-deep/70 px-3 py-2">
              <div className="flex items-center justify-between gap-3 font-mono text-[10.5px] text-white/80">
                <span>
                  Invites{' '}
                  <strong className="text-white tabular-nums">
                    {invitesToday}/{dailyInviteLimit}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  DMs{' '}
                  <strong className="text-white tabular-nums">
                    {dmsToday}/{dailyDmLimit}
                  </strong>
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <div
                  className="h-1.5 overflow-hidden rounded-full bg-white/15"
                  role="progressbar"
                  aria-label="Daily LinkedIn invites usage"
                  aria-valuenow={Math.round(inviteRatio * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full origin-left rounded-full bg-eclaircie transition-transform duration-300"
                    style={{ transform: `scaleX(${inviteRatio})` }}
                  />
                </div>
                <div
                  className="h-1.5 overflow-hidden rounded-full bg-white/15"
                  role="progressbar"
                  aria-label="Daily LinkedIn DMs usage"
                  aria-valuenow={Math.round(dmRatio * 100)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full origin-left rounded-full bg-pousse transition-transform duration-300"
                    style={{ transform: `scaleX(${dmRatio})` }}
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={policyMutation.isPending}
              onClick={handleTogglePause}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse disabled:opacity-55',
                isPaused
                  ? 'bg-pousse text-averse hover:bg-pousse/90'
                  : 'bg-eclaircie text-averse hover:bg-eclaircie/90',
              )}
            >
              {isPaused ? (
                <>
                  <PlayCircle className="size-3.5" aria-hidden="true" />
                  <span>Resume Bridge</span>
                </>
              ) : (
                <>
                  <PauseCircle className="size-3.5" aria-hidden="true" />
                  <span>Emergency Pause</span>
                </>
              )}
            </button>

            {isPaired ? (
              <button
                type="button"
                onClick={() => {
                  bridge.nudge();
                  void statusQuery.refetch();
                  void conversationsQuery.refetch();
                  void jobsQuery.refetch();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/15"
              >
                <RefreshCw
                  className={cn('size-3.5', statusQuery.isFetching && 'animate-spin')}
                  aria-hidden="true"
                />
                <span>Sync</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => {
                setOnboardingToggledByUser(true);
                setOnboardingOpen((v) => !v);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/15"
            >
              <KeyRound className="size-3.5 text-pousse" aria-hidden="true" />
              <span>{onboardingOpen ? 'Hide Setup' : 'Token & Setup'}</span>
              {onboardingOpen ? (
                <ChevronUp className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* 2. Collapsible 3-Step Pairing Onboarding Card */}
        {onboardingOpen ? (
          <div className="mt-4 rounded-xl border border-white/15 bg-averse-deep/90 p-4 text-xs text-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-pousse">
                  3-Step Chrome Extension Pairing
                </p>
                <p className="mt-0.5 text-xs text-white/75">
                  Long-lived <code className="font-mono text-white">elbr_</code> Bearer tokens are
                  hashed with SHA-256 on the server and revocable in one click.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pairMutation.isPending}
                  onClick={handleGenerateToken}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-3.5 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:opacity-55"
                >
                  {pairMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plug className="size-3.5" aria-hidden="true" />
                  )}
                  <span>Generate Aria elbr_ Token</span>
                </button>
                {isPaired ? (
                  <button
                    type="button"
                    disabled={revokeMutation.isPending}
                    onClick={handleRevokeTokens}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-eclaircie/50 bg-eclaircie/15 px-3 text-xs font-semibold text-eclaircie transition-colors hover:bg-eclaircie/25 disabled:opacity-55"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Revoke Active Token</span>
                  </button>
                ) : null}
              </div>
            </div>

            {freshToken ? (
              <div className="mt-3 grid gap-3 rounded-xl border border-pousse/40 bg-averse p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-pousse">
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    Shown once: Copy your Aria elbr_ Bearer token now
                  </span>
                  <span className="font-mono text-[10.5px] text-white/65">
                    Prefix: {freshToken.prefix}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label
                      htmlFor="aria-elbr-token"
                      className="font-mono text-[10px] uppercase tracking-[0.1em] text-white/65"
                    >
                      Aria Bearer Token
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="aria-elbr-token"
                        readOnly
                        value={freshToken.token}
                        onFocus={(e) => e.currentTarget.select()}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-white/15 bg-averse-deep px-2.5 font-mono text-xs text-white focus-visible:outline-2 focus-visible:outline-pousse"
                      />
                      <button
                        type="button"
                        onClick={() => void copyText(freshToken.token, 'elbr_ token')}
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-pousse px-3 text-xs font-semibold text-averse hover:bg-pousse/90"
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        <span>Copy</span>
                      </button>
                    </div>
                  </div>
                  <div className="grid gap-1">
                    <label
                      htmlFor="aria-endpoint-url"
                      className="font-mono text-[10px] uppercase tracking-[0.1em] text-white/65"
                    >
                      Endpoint URL
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="aria-endpoint-url"
                        readOnly
                        value={freshToken.endpointBase || endpointBase}
                        onFocus={(e) => e.currentTarget.select()}
                        className="h-9 min-w-0 flex-1 rounded-lg border border-white/15 bg-averse-deep px-2.5 font-mono text-xs text-white focus-visible:outline-2 focus-visible:outline-pousse"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(freshToken.endpointBase || endpointBase, 'Endpoint URL')
                        }
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/15"
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        <span>Copy</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <ol className="mt-3 grid gap-3 sm:grid-cols-3">
              <li className="flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-2.5">
                <Puzzle className="mt-0.5 size-4 shrink-0 text-pousse" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-white">1. Load Chrome Extension</p>
                  <p className="mt-0.5 text-white/75">
                    Open <code className="font-mono text-white">chrome://extensions</code>, enable
                    Developer mode, click <strong>Load unpacked</strong>, and select{' '}
                    <code className="font-mono text-white">extensions/elephant-linkedin-bridge</code>.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-2.5">
                <KeyRound className="mt-0.5 size-4 shrink-0 text-pousse" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-white">2. Generate Aria elbr_ Token</p>
                  <p className="mt-0.5 text-white/75">
                    Click <strong>Generate Aria elbr_ Token</strong> above and copy both the token
                    and Endpoint URL (<code className="font-mono text-white">{endpointBase}</code>).
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-2.5">
                <UserCheck className="mt-0.5 size-4 shrink-0 text-pousse" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-white">3. Paste &amp; Watch Heartbeat</p>
                  <p className="mt-0.5 text-white/75">
                    Paste into the extension popup under <strong>Bridge Settings</strong> while
                    signed in on <code className="font-mono text-white">linkedin.com</code>. Status
                    lights up green automatically.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        ) : null}
      </div>

      {/* 3. Tab Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bruine/45 px-5 py-2.5 dark:bg-muted/35">
        <div role="tablist" aria-label="LinkedIn bridge workspace tabs" className="flex flex-wrap gap-1.5">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'threads'}
            onClick={() => setActiveTab('threads')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
              activeTab === 'threads'
                ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                : 'text-ardoise hover:bg-card hover:text-foreground dark:text-muted-foreground',
            )}
          >
            <MessageSquare className="size-3.5" aria-hidden="true" />
            <span>Threads</span>
            {unreadTotal > 0 ? (
              <span className="rounded-full bg-pousse px-1.5 py-0.2 font-mono text-[10px] font-bold text-averse">
                {unreadTotal}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'lookup'}
            onClick={() => setActiveTab('lookup')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
              activeTab === 'lookup'
                ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                : 'text-ardoise hover:bg-card hover:text-foreground dark:text-muted-foreground',
            )}
          >
            <UserPlus className="size-3.5" aria-hidden="true" />
            <span>Profile Lookup &amp; Clipper</span>
            <span className="rounded-full bg-bruine px-1.5 font-mono text-[10px] text-averse dark:bg-muted dark:text-foreground">
              {candidates.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'jobs'}
            onClick={() => setActiveTab('jobs')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
              activeTab === 'jobs'
                ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                : 'text-ardoise hover:bg-card hover:text-foreground dark:text-muted-foreground',
            )}
          >
            <ListChecks className="size-3.5" aria-hidden="true" />
            <span>Job Queue &amp; Policy</span>
            {(jobSummary?.queued ?? 0) + (jobSummary?.leased ?? 0) > 0 ? (
              <span className="rounded-full bg-eclaircie px-1.5 font-mono text-[10px] font-bold text-averse">
                {(jobSummary?.queued ?? 0) + (jobSummary?.leased ?? 0)}
              </span>
            ) : null}
          </button>
        </div>

        <span className="font-mono text-[11px] text-ardoise dark:text-muted-foreground">
          Bridge API: <code className="text-foreground">/bridge/linkedin/*</code>
        </span>
      </div>

      {/* =================================================================== */}
      {/* TAB 1: THREADS (ThreadView)                                         */}
      {/* =================================================================== */}
      {activeTab === 'threads' ? (
        <div className="grid lg:grid-cols-[310px_1fr]">
          {/* Left: Synced Conversation List */}
          <div className="border-b border-border p-4 lg:border-r lg:border-b-0">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-ardoise"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder="Search LinkedIn threads..."
                  aria-label="Search LinkedIn threads"
                  className="h-8 w-full rounded-lg border border-border bg-bruine/40 pr-2.5 pl-8 text-xs text-foreground placeholder:text-ardoise focus-visible:outline-2 focus-visible:outline-ring dark:bg-muted/40"
                />
              </div>
              {contacts.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowContactPicker((v) => !v)}
                  title="Start thread with CRM contact"
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent"
                >
                  <Users className="size-3.5" aria-hidden="true" />
                  <span>CRM</span>
                </button>
              ) : null}
            </div>

            {showContactPicker ? (
              <div className="mt-2.5 rounded-xl border border-border bg-bruine/45 p-2.5 dark:bg-muted/45">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-ardoise">
                    Open CRM Contact Thread
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowContactPicker(false)}
                    className="text-xs text-ardoise hover:text-foreground"
                  >
                    Close
                  </button>
                </div>
                <div className="grid max-h-40 gap-1 overflow-y-auto">
                  {contacts.map((ct) => (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => handleOpenThreadForContact(ct)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-left text-xs hover:border-averse"
                    >
                      <span className="truncate font-medium text-heading">{ct.full_name}</span>
                      <span className="shrink-0 font-mono text-[10px] text-ardoise">
                        {ct.linkedin_slug || 'Open'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div
              role="listbox"
              aria-label="Synced LinkedIn conversations"
              className="mt-3 grid max-h-[520px] gap-2 overflow-y-auto pr-0.5"
            >
              {conversationsQuery.isLoading ? (
                <div className="flex items-center justify-center py-10 text-xs text-ardoise">
                  <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
                  Loading synced threads...
                </div>
              ) : conversations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-bruine/35 p-4 text-xs text-ardoise">
                  No LinkedIn conversations synced yet. Pair the extension or open a CRM contact
                  thread above.
                </div>
              ) : (
                conversations.map((conv) => {
                  const selected = conv.id === activeConversation?.id;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => setSelectedConversationId(conv.id)}
                      className={cn(
                        'grid gap-1.5 rounded-xl border p-3 text-left transition-colors',
                        selected
                          ? 'border-averse bg-averse text-white dark:border-pousse'
                          : 'border-border bg-bruine/35 text-foreground hover:border-averse/45 hover:bg-bruine/70 dark:bg-muted/30',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold">
                          {conv.unread ? (
                            <span
                              className="size-2 shrink-0 rounded-full bg-pousse"
                              aria-label="Unread reply"
                            />
                          ) : null}
                          <span className="truncate">{conv.participant_name}</span>
                        </span>
                        <span
                          className={cn(
                            'shrink-0 font-mono text-[10px]',
                            selected ? 'text-white/70' : 'text-ardoise dark:text-muted-foreground',
                          )}
                        >
                          {formatRelativeTime(conv.last_activity_at)}
                        </span>
                      </div>

                      {conv.participant_headline ? (
                        <span
                          className={cn(
                            'truncate text-xs',
                            selected ? 'text-white/80' : 'text-ardoise dark:text-muted-foreground',
                          )}
                        >
                          {conv.participant_headline}
                        </span>
                      ) : null}

                      {conv.last_message_preview ? (
                        <p
                          className={cn(
                            'line-clamp-2 text-xs leading-snug',
                            selected ? 'text-white/85' : 'text-foreground/80',
                          )}
                        >
                          {conv.last_message_direction === 'outbound' ? 'You: ' : ''}
                          {conv.last_message_preview}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <RelationshipBadge relationship={conv.relationship} />
                        {conv.fallback_triggered ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-eclaircie px-2 py-0.5 font-mono text-[9.5px] font-bold uppercase text-averse">
                            <ArrowRightLeft className="size-2.5" aria-hidden="true" />
                            DM -&gt; Invite Fallback
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Live ThreadView & Optimistic Composer */}
          <div className="flex min-h-[540px] flex-col justify-between p-4">
            {!activeConversation ? (
              <div className="grid flex-1 place-items-center text-center text-xs text-ardoise">
                Select a LinkedIn thread on the left to read messages and reply.
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display text-base font-bold text-heading">
                        {activeConversation.participant_name}
                      </h4>
                      <RelationshipBadge relationship={activeConversation.relationship} />
                    </div>
                    <p className="mt-0.5 text-xs text-ardoise dark:text-muted-foreground">
                      {[
                        activeConversation.participant_headline,
                        activeConversation.participant_company &&
                        !activeConversation.participant_headline?.includes(
                          activeConversation.participant_company,
                        )
                          ? activeConversation.participant_company
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Synced LinkedIn thread'}
                    </p>
                  </div>
                  {safeProfileUrl(
                    activeConversation.participant_profile_url,
                    activeConversation.participant_public_id,
                  ) ? (
                    <a
                      href={
                        safeProfileUrl(
                          activeConversation.participant_profile_url,
                          activeConversation.participant_public_id,
                        )!
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      <span>View on LinkedIn</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>

                {/* Automatic DM -> Invite Fallback Banner */}
                {activeConversation.fallback_triggered && activeConversation.fallback_note ? (
                  <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-eclaircie bg-eclaircie-soft px-3.5 py-2.5 text-xs text-averse">
                    <ArrowRightLeft className="mt-0.5 size-4 shrink-0 text-averse" aria-hidden="true" />
                    <div>
                      <span className="font-semibold">Automatic DM -&gt; Invite Fallback: </span>
                      <span>{activeConversation.fallback_note}</span>
                    </div>
                  </div>
                ) : null}

                {/* Messages Feed */}
                <div className="my-3 grid max-h-[300px] content-start gap-3 overflow-y-auto pr-1">
                  {activeMessages.length === 0 && !optimisticBubble ? (
                    <p className="py-8 text-center text-xs text-ardoise">
                      No messages in this thread yet. Write your first message or invite note below.
                    </p>
                  ) : (
                    activeMessages.map((msg) => {
                      const outbound = msg.direction === 'outbound';
                      const linkedJob = msg.job_id
                        ? activeThreadJobs.find((j) => j.id === msg.job_id) ?? null
                        : null;
                      const isFallbackBubble = msg.kind === 'invite_fallback';
                      return (
                        <div
                          key={msg.id}
                          className={cn('flex flex-col gap-1', outbound ? 'items-end' : 'items-start')}
                        >
                          <div
                            className={cn(
                              'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
                              isFallbackBubble
                                ? 'border-2 border-eclaircie bg-averse text-white'
                                : outbound
                                  ? 'bg-averse text-white'
                                  : 'border border-border bg-bruine/65 text-foreground dark:bg-muted/60',
                            )}
                          >
                            {isFallbackBubble ? (
                              <div className="mb-1 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-eclaircie">
                                <ArrowRightLeft className="size-3" aria-hidden="true" />
                                <span>Automatic DM -&gt; Invite Fallback ({msg.body.length}/300)</span>
                              </div>
                            ) : null}
                            <p className="whitespace-pre-wrap">{msg.body}</p>
                            {msg.error_detail ? (
                              <p className="mt-1.5 rounded-lg bg-white/10 px-2 py-1 text-[11px] text-eclaircie-soft">
                                {msg.error_detail}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 px-1 text-[11px] text-ardoise dark:text-muted-foreground">
                            <span>
                              {msg.sender_name} · {formatRelativeTime(msg.sent_at)}
                            </span>
                            {outbound ? (
                              <DeliveryStatusPill
                                status={msg.delivery_status}
                                isFallback={isFallbackBubble}
                              />
                            ) : null}
                            {linkedJob &&
                            (linkedJob.status === 'failed' || linkedJob.status === 'cancelled') ? (
                              <button
                                type="button"
                                onClick={() => handleRetryJob(linkedJob.id)}
                                className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[10.5px] font-semibold text-foreground hover:bg-accent"
                              >
                                <RotateCcw className="size-2.5" aria-hidden="true" />
                                Retry
                              </button>
                            ) : null}
                            {linkedJob &&
                            (linkedJob.status === 'queued' ||
                              linkedJob.status === 'leased' ||
                              (linkedJob.op === 'send_invite' &&
                                linkedJob.status === 'completed')) ? (
                              <button
                                type="button"
                                onClick={() => handleWithdrawJob(linkedJob.id)}
                                className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[10.5px] font-semibold text-foreground hover:bg-accent"
                              >
                                <XCircle className="size-2.5" aria-hidden="true" />
                                Withdraw
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })
                  )}

                  {optimisticBubble && optimisticBubble.conversationId === activeConversation.id ? (
                    <div className="flex flex-col items-end gap-1 opacity-80">
                      <div className="max-w-[85%] rounded-2xl bg-averse px-3.5 py-2.5 text-sm text-white">
                        <p className="whitespace-pre-wrap">{optimisticBubble.body}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] text-ardoise">
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                        Queueing {optimisticBubble.mode === 'invite' ? 'invite' : 'message'}...
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Composer */}
                <form onSubmit={handleSendMessage} className="grid gap-2.5 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="group"
                      aria-label="Send mode"
                      className="inline-flex rounded-full border border-border bg-bruine/60 p-0.5 dark:bg-muted/50"
                    >
                      <button
                        type="button"
                        aria-pressed={composerMode === 'dm'}
                        onClick={() => setComposerMode('dm')}
                        className={cn(
                          'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                          composerMode === 'dm'
                            ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                            : 'text-ardoise hover:text-foreground',
                        )}
                      >
                        Direct Message
                      </button>
                      <button
                        type="button"
                        aria-pressed={composerMode === 'invite'}
                        onClick={() => setComposerMode('invite')}
                        className={cn(
                          'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                          composerMode === 'invite'
                            ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                            : 'text-ardoise hover:text-foreground',
                        )}
                      >
                        Connection Invite (300 chars)
                      </button>
                    </div>

                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10.5px] font-semibold',
                        localHumanizer.passed
                          ? 'bg-pousse-soft text-averse'
                          : 'bg-eclaircie-soft text-averse',
                      )}
                    >
                      {localHumanizer.passed ? (
                        <ShieldCheck className="size-3.5" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="size-3.5" aria-hidden="true" />
                      )}
                      {localHumanizer.passed
                        ? 'Humanizer pass'
                        : localHumanizer.issues[0] ?? 'Review wording'}
                    </span>
                  </div>

                  <div className="rounded-xl border border-border bg-bruine/35 p-2.5 focus-within:border-averse dark:bg-muted/30 dark:focus-within:border-pousse">
                    <textarea
                      ref={textareaRef}
                      rows={3}
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                          handleSendMessage(e);
                        }
                      }}
                      placeholder={
                        composerMode === 'invite'
                          ? `Write a concise invite note for ${activeConversation.participant_name} (max 300 chars)...`
                          : `Reply to ${activeConversation.participant_name} (auto-falls back to a 300-char invite if not connected)...`
                      }
                      aria-label="LinkedIn message composer"
                      className="max-h-[200px] min-h-[76px] w-full resize-none bg-transparent text-sm leading-relaxed text-foreground outline-none placeholder:text-ardoise/75"
                    />
                    <div className="mt-1.5 flex items-center justify-between border-t border-border/70 pt-1.5 text-[11px]">
                      <span className="text-ardoise dark:text-muted-foreground">
                        Enter to queue · Shift+Enter for new line
                      </span>
                      <span
                        className={cn(
                          'font-mono font-medium tabular-nums',
                          overLimit
                            ? 'rounded-full bg-eclaircie-soft px-2 py-0.5 text-averse'
                            : 'text-ardoise dark:text-muted-foreground',
                        )}
                      >
                        {charCount} / {maxChars}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!bookingUrl.trim()}
                      onClick={handleInsertBookingLink}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                    >
                      <Calendar className="size-3.5 text-ardoise dark:text-pousse" aria-hidden="true" />
                      <span>Insert Booking Link</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyAndOpenProfile()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Copy &amp; Open Profile</span>
                    </button>
                    <button
                      type="submit"
                      disabled={!canSend}
                      className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:pointer-events-none disabled:opacity-50"
                    >
                      {sendMsgMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {composerMode === 'invite' ? 'Queue Invite' : 'Send via Bridge'}
                      </span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 2: PROFILE LOOKUP & CLIPPER (ProfileLookup)                     */}
      {/* =================================================================== */}
      {activeTab === 'lookup' ? (
        <div className="grid gap-5 p-5">
          {/* Lookup Bar */}
          <form
            onSubmit={handleLookupSubmit}
            className="grid gap-3 rounded-2xl border border-border bg-bruine/40 p-4 dark:bg-muted/35"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display text-sm font-bold text-heading">
                  Live LinkedIn Profile Lookup
                </h4>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  Paste any LinkedIn profile URL or <code className="font-mono">/in/username</code>{' '}
                  handle to check CRM instantly and queue a live Voyager profile refresh.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="https://www.linkedin.com/in/clara-lindqvist-platform or /in/username"
                aria-label="LinkedIn profile URL or handle"
                className="h-9 min-w-[240px] flex-1 rounded-xl border border-border bg-card px-3 text-xs text-foreground placeholder:text-ardoise focus-visible:outline-2 focus-visible:outline-ring"
              />
              <button
                type="submit"
                disabled={!lookupInput.trim() || lookupMutation.isPending}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse hover:bg-pousse/90 disabled:opacity-50"
              >
                {lookupMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="size-3.5" aria-hidden="true" />
                )}
                <span>Resolve &amp; Queue Voyager Refresh</span>
              </button>
            </div>

            {lastLookupBanner ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pousse/60 bg-pousse-soft px-3 py-2 text-xs text-averse"
              >
                <span>
                  <strong>{lastLookupBanner.name}</strong>{' '}
                  {lastLookupBanner.instantMatch
                    ? 'matched existing workspace records and queued a live Voyager refresh.'
                    : 'queued for live Voyager profile read via Chrome extension.'}
                </span>
                <a
                  href={lastLookupBanner.profileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  Open LinkedIn
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </div>
            ) : null}
          </form>

          {/* Clipped Candidates Pool */}
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display text-sm font-bold text-heading">
                  Clipped LinkedIn Candidates ({candidates.length})
                </h4>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  Profiles clipped from Chrome or looked up via Voyager. Promote to CRM in one click.
                </p>
              </div>
              <div className="relative w-60">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-ardoise"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={candidateSearch}
                  onChange={(e) => setCandidateSearch(e.target.value)}
                  placeholder="Filter candidates..."
                  aria-label="Filter clipped candidates"
                  className="h-8 w-full rounded-lg border border-border bg-bruine/40 pr-2.5 pl-8 text-xs text-foreground placeholder:text-ardoise"
                />
              </div>
            </div>

            {candidates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-bruine/35 p-6 text-center text-xs text-ardoise">
                No clipped candidates yet. Look up a LinkedIn URL above or click Clip Current
                LinkedIn Profile in the Chrome extension popup.
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {candidates.map((cand) => {
                  const inCrm = Boolean(cand.crm_contact_id || cand.crm_linked);
                  return (
                    <article
                      key={cand.id}
                      className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-bruine/25 p-4 dark:bg-muted/25"
                    >
                      <div className="grid gap-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h5 className="truncate font-display text-sm font-bold text-heading">
                              {cand.full_name}
                            </h5>
                            <p className="truncate text-xs text-ardoise dark:text-muted-foreground">
                              {cand.headline || 'LinkedIn Member'}
                            </p>
                          </div>
                          <RelationshipBadge relationship={cand.relationship} />
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ardoise dark:text-muted-foreground">
                          {cand.company_name ? (
                            <span className="rounded-md border border-border bg-card px-2 py-0.5 font-medium text-foreground">
                              {cand.company_name}
                            </span>
                          ) : null}
                          <span className="rounded-md bg-bruine px-2 py-0.5 font-mono text-[10px] text-averse dark:bg-muted dark:text-foreground">
                            {cand.source === 'extension_clip' ? 'Extension Clip' : 'Voyager Lookup'}
                          </span>
                        </div>

                        {cand.summary_lines.length > 0 ? (
                          <ul className="mt-1 grid gap-1 text-xs text-foreground/80">
                            {cand.summary_lines.slice(0, 2).map((line, idx) => (
                              <li key={idx} className="line-clamp-2">
                                · {line}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
                        {inCrm ? (
                          <span className="inline-flex h-8 items-center gap-1 rounded-full bg-pousse-soft px-3 text-xs font-semibold text-averse">
                            <Check className="size-3.5" aria-hidden="true" />
                            In Elephant CRM
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={promoteMutation.isPending}
                            onClick={() => handlePromoteCandidate(cand)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-3 text-xs font-semibold text-averse hover:bg-pousse/90 disabled:opacity-50"
                          >
                            <UserPlus className="size-3.5" aria-hidden="true" />
                            <span>Add to CRM &amp; Sequence</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenThreadForCandidate(cand)}
                          className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
                        >
                          <MessageSquare className="size-3" aria-hidden="true" />
                          <span>Message</span>
                        </button>
                        <a
                          href={cand.profile_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${cand.full_name} on LinkedIn`}
                          className="ml-auto inline-flex size-8 items-center justify-center rounded-full border border-border bg-card text-ardoise hover:text-foreground"
                        >
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 3: JOB QUEUE & POLICY                                           */}
      {/* =================================================================== */}
      {activeTab === 'jobs' ? (
        <div className="grid gap-5 p-5 lg:grid-cols-[340px_1fr]">
          {/* Left: Policy Guardrails & Safety Sliders */}
          <form
            onSubmit={handleSavePolicy}
            className="grid content-start gap-4 rounded-2xl border border-border bg-bruine/35 p-4 dark:bg-muted/30"
          >
            <div className="flex items-center gap-2 border-b border-border pb-3">
              <Sliders className="size-4 text-averse dark:text-pousse" aria-hidden="true" />
              <div>
                <h4 className="font-display text-sm font-bold text-heading">
                  Daily Safety Caps &amp; Guardrails
                </h4>
                <p className="text-[11px] text-ardoise dark:text-muted-foreground">
                  Enforced server-side before any extension job is leased.
                </p>
              </div>
            </div>

            <label className="grid gap-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-heading">Daily Invite Limit</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {policyDraft.daily_invite_limit} / day
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={60}
                value={policyDraft.daily_invite_limit}
                onChange={(e) =>
                  setPolicyDraft((prev) => ({
                    ...prev,
                    daily_invite_limit: Number(e.target.value),
                  }))
                }
                className="accent-averse dark:accent-pousse"
              />
            </label>

            <label className="grid gap-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-heading">Daily Direct Message Limit</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {policyDraft.daily_dm_limit} / day
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={120}
                value={policyDraft.daily_dm_limit}
                onChange={(e) =>
                  setPolicyDraft((prev) => ({
                    ...prev,
                    daily_dm_limit: Number(e.target.value),
                  }))
                }
                className="accent-averse dark:accent-pousse"
              />
            </label>

            <label className="grid gap-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-heading">Weekly Invite Limit</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {policyDraft.weekly_invite_limit} / 7d
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={150}
                value={policyDraft.weekly_invite_limit}
                onChange={(e) =>
                  setPolicyDraft((prev) => ({
                    ...prev,
                    weekly_invite_limit: Number(e.target.value),
                  }))
                }
                className="accent-averse dark:accent-pousse"
              />
            </label>

            <label className="grid gap-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-heading">Minimum Pacing Gap</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {policyDraft.min_gap_seconds}s
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={300}
                step={15}
                value={policyDraft.min_gap_seconds}
                onChange={(e) =>
                  setPolicyDraft((prev) => ({
                    ...prev,
                    min_gap_seconds: Number(e.target.value),
                  }))
                }
                className="accent-averse dark:accent-pousse"
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs">
              <div>
                <p className="font-semibold text-heading">Quiet Hours (20:00 to 08:00 UTC)</p>
                <p className="text-[11px] text-ardoise dark:text-muted-foreground">
                  Holds outbound jobs until daytime window opens.
                </p>
              </div>
              <input
                type="checkbox"
                checked={policyDraft.quiet_hours_enabled}
                onChange={(e) =>
                  setPolicyDraft((prev) => ({
                    ...prev,
                    quiet_hours_enabled: e.target.checked,
                  }))
                }
                className="size-4 accent-averse dark:accent-pousse"
              />
            </label>

            <button
              type="submit"
              disabled={policyMutation.isPending}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse hover:bg-pousse/90 disabled:opacity-55"
            >
              {policyMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="size-3.5" aria-hidden="true" />
              )}
              <span>Save Policy Guardrails</span>
            </button>
          </form>

          {/* Right: Live Extension Job Queue */}
          <div className="grid content-start gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display text-sm font-bold text-heading">
                  Live Extension Job Queue (CAS 90s Leases)
                </h4>
                <p className="text-xs text-ardoise dark:text-muted-foreground">
                  At-most-once delivery with automatic lease recovery after 90 seconds.
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {(['all', 'queued', 'leased', 'completed', 'failed'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setJobStatusFilter(st)}
                    className={cn(
                      'rounded-full px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase transition-colors',
                      jobStatusFilter === st
                        ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                        : 'bg-bruine/60 text-ardoise hover:text-foreground dark:bg-muted/50',
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {jobs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-bruine/35 p-6 text-center text-xs text-ardoise">
                No jobs match this filter. Queue a message or profile lookup to inspect live CAS
                leasing.
              </div>
            ) : (
              <div className="grid max-h-[460px] gap-2 overflow-y-auto pr-0.5">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="grid gap-2 rounded-xl border border-border bg-card p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-averse px-2 py-0.5 font-mono text-[10.5px] font-semibold text-pousse">
                          {job.op}
                        </span>
                        <span className="font-semibold text-heading">
                          {job.recipient_name || job.recipient_public_id || job.id}
                        </span>
                        <DeliveryStatusPill status={job.status} isFallback={job.is_fallback} />
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-ardoise dark:text-muted-foreground">
                        <Clock className="size-3" aria-hidden="true" />
                        {formatRelativeTime(job.updated_at)}
                      </span>
                    </div>

                    {job.body_text ? (
                      <p className="line-clamp-2 text-xs text-foreground/85">{job.body_text}</p>
                    ) : null}

                    {job.error_detail ? (
                      <p className="rounded-lg bg-eclaircie-soft px-2.5 py-1.5 text-[11px] text-averse">
                        {job.error_detail}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                      <span className="font-mono text-[10.5px] text-ardoise dark:text-muted-foreground">
                        Attempts {job.attempts}/{job.max_attempts}
                        {job.leased_until ? ` · Lease until ${formatRelativeTime(job.leased_until)}` : ''}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {job.status === 'failed' || job.status === 'cancelled' ? (
                          <button
                            type="button"
                            disabled={retryJobMutation.isPending}
                            onClick={() => handleRetryJob(job.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-full bg-pousse px-2.5 text-[11px] font-semibold text-averse hover:bg-pousse/90"
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            <span>Retry</span>
                          </button>
                        ) : null}
                        {job.status === 'queued' ||
                        job.status === 'leased' ||
                        (job.op === 'send_invite' && job.status === 'completed') ? (
                          <button
                            type="button"
                            disabled={withdrawJobMutation.isPending}
                            onClick={() => handleWithdrawJob(job.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11px] font-semibold text-foreground hover:bg-accent"
                          >
                            <XCircle className="size-3" aria-hidden="true" />
                            <span>Withdraw</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
