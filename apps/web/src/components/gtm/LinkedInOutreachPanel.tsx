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
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  downloadExtensionZipUrl,
  useAutopilotCampaigns,
  useAutopilotEnrollments,
  useBridgeExtension,
  useBridgeJobs,
  useBridgeStatus,
  useConversationMessages,
  useCreateAutopilotCampaign,
  useDeleteAutopilotCampaign,
  useDeleteAutopilotEnrollment,
  useEnrollAutopilot,
  useLinkedinCandidates,
  useLinkedinConversations,
  useLookupProfile,
  usePairBridge,
  usePromoteCandidateToCrm,
  useRetryBridgeJob,
  useRevokeBridge,
  useRunAutopilotNow,
  useSendConversationMessage,
  useStartConversation,
  useTestBridgeSync,
  useUpdateAutopilotCampaign,
  useUpdateBridgePolicy,
  useWithdrawBridgeJob,
  type LinkedinAutopilotCampaign,
  type LinkedinAutopilotEnrollment,
  type LinkedinAutopilotStep,
  type LinkedinAutopilotStepKind,
  type LinkedinBridgeJob,
  type LinkedinConversation,
  type LinkedinMessage,
  type LinkedinRelationship,
} from '@/lib/linkedin-bridge';

function LinkedInMark({ className }: { className?: string }) {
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

export type LinkedInPanelSection = 'autopilot' | 'messages' | 'setup';

export interface LinkedInLandingOption {
  slug: string;
  title: string;
}

export interface LinkedInBookingOption {
  slug: string;
  name: string;
}

export interface LinkedInOutreachPanelProps {
  contacts: readonly ContactRecord[];
  bookingUrl: string;
  initialContactId?: string | null;
  section?: LinkedInPanelSection | undefined;
  onNavigateSection?: ((next: LinkedInPanelSection) => void) | undefined;
  landingPages?: readonly LinkedInLandingOption[] | undefined;
  bookingPools?: readonly LinkedInBookingOption[] | undefined;
}

type OutreachMode = 'dm' | 'invite';

const INVITE_MAX_CHARS = 300;
const DM_MAX_CHARS = 8000;

const STEP_KIND_OPTIONS: ReadonlyArray<{
  value: LinkedinAutopilotStepKind;
  label: string;
  shortLabel: string;
}> = [
  { value: 'connect_or_dm', label: 'Connect or Message', shortLabel: 'Connect / Message' },
  { value: 'dm_followup', label: 'Follow-up Message', shortLabel: 'Follow-up' },
  {
    value: 'video_or_landing_touch',
    label: 'Send Video / Landing Page',
    shortLabel: 'Video / Landing Page',
  },
  { value: 'booking_nudge', label: 'Booking Follow-up', shortLabel: 'Booking Link' },
];

const TEMPLATE_VARIABLES: ReadonlyArray<{ token: string; label: string }> = [
  { token: '{{first_name}}', label: 'First name' },
  { token: '{{company}}', label: 'Company' },
  { token: '{{headline}}', label: 'Role' },
  { token: '{{landing_link}}', label: 'Landing page' },
  { token: '{{booking_link}}', label: 'Booking link' },
];

const TONE_CHECK_RULES: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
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

function checkMessageTone(
  text: string,
  mode: OutreachMode,
): { passed: boolean; issues: string[] } {
  const issues: string[] = [];
  const trimmed = text.trim();
  if (mode === 'invite' && trimmed.length > INVITE_MAX_CHARS) {
    issues.push(`Connect request must be ${INVITE_MAX_CHARS} characters or fewer`);
  }
  for (const rule of TONE_CHECK_RULES) {
    if (rule.pattern.test(trimmed)) issues.push(rule.reason);
  }
  return { passed: issues.length === 0, issues };
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Recently';
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 0) {
    const aheadMin = Math.round(Math.abs(diffSec) / 60);
    if (aheadMin < 60) return `in ${Math.max(1, aheadMin)}m`;
    const aheadHours = Math.round(aheadMin / 60);
    if (aheadHours < 48) return `in ${aheadHours}h`;
    return `in ${Math.round(aheadHours / 24)}d`;
  }
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.round(diffSec / 3600)}h ago`;
  return `${Math.round(diffSec / 86_400)}d ago`;
}

function formatSequenceTitle(name: string): string {
  return name.replaceAll('->', '→');
}

function safeProfileUrl(rawUrl: string | null | undefined, slug?: string | null): string | null {
  if (rawUrl && rawUrl.trim()) {
    try {
      const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    } catch {
      // fall through
    }
  }
  if (slug && /^[A-Za-z0-9%._-]{2,120}$/.test(slug.trim())) {
    return `https://www.linkedin.com/in/${slug.trim()}`;
  }
  return null;
}

function friendlyJobLabel(job: LinkedinBridgeJob): string {
  const target = job.recipient_name || job.recipient_public_id || 'LinkedIn';
  switch (job.op) {
    case 'send_dm':
      return `Send message to ${target}`;
    case 'send_invite':
      return job.is_fallback ? `Send connect request to ${target}` : `Connect request to ${target}`;
    case 'read_profile':
      return `Check profile for ${target}`;
    case 'sync_me':
    case 'resolve_identity':
      return 'Verify LinkedIn account';
    case 'sync_conversations':
      return 'Sync LinkedIn inbox';
    case 'sync_messages':
      return `Refresh chat with ${target}`;
    case 'withdraw_invite':
      return `Withdraw invite for ${target}`;
    default:
      return target;
  }
}

function EnrollmentStatusPill({
  status,
  step,
}: {
  status: LinkedinAutopilotEnrollment['status'];
  step: number;
}) {
  const styles: Record<LinkedinAutopilotEnrollment['status'], { label: string; dot: string }> = {
    queued: { label: `Ready for Step ${step}`, dot: 'var(--studio-amber)' },
    in_progress: { label: `Sending Step ${step}`, dot: 'var(--studio-orange)' },
    waiting_delay: { label: `Waiting Step ${step}`, dot: 'var(--studio-blue)' },
    replied: { label: 'Replied', dot: 'var(--studio-green)' },
    completed: { label: 'Completed', dot: 'var(--studio-teal)' },
    paused: { label: 'Paused', dot: 'var(--studio-gray)' },
    failed: { label: 'Needs Attention', dot: 'var(--studio-red)' },
  };
  const cfg = styles[status] ?? styles.queued;
  return (
    <span className="studio-pill text-[11px]">
      <span className="studio-pill-dot" style={{ background: cfg.dot }} aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

function RelationshipPill({ relationship }: { relationship: LinkedinRelationship }) {
  const styles: Record<LinkedinRelationship, { label: string; dot: string }> = {
    connected: { label: '1st Connection', dot: 'var(--studio-green)' },
    pending: { label: 'Invite Pending', dot: 'var(--studio-amber)' },
    none: { label: 'Not Connected', dot: 'var(--studio-gray)' },
    not_found: { label: 'Not Found', dot: 'var(--studio-red)' },
    unknown: { label: 'New Prospect', dot: 'var(--studio-blue)' },
  };
  const cfg = styles[relationship] ?? styles.unknown;
  return (
    <span className="studio-pill text-[10.5px]">
      <span className="studio-pill-dot" style={{ background: cfg.dot }} aria-hidden="true" />
      {cfg.label}
    </span>
  );
}

function DeliveryPill({
  status,
  isFallback,
}: {
  status: LinkedinMessage['delivery_status'] | LinkedinBridgeJob['status'];
  isFallback?: boolean | undefined;
}) {
  const map: Record<string, { label: string; dot: string }> = {
    delivered: { label: 'Delivered', dot: 'var(--studio-green)' },
    sent: { label: 'Sent', dot: 'var(--studio-green)' },
    completed: { label: 'Done', dot: 'var(--studio-green)' },
    queued: { label: 'Queued', dot: 'var(--studio-blue)' },
    leased: { label: 'Sending now', dot: 'var(--studio-amber)' },
    fallback_queued: { label: 'Auto-converted to Invite', dot: 'var(--studio-orange)' },
    fallback_superseded: { label: 'Auto-converted to Invite', dot: 'var(--studio-orange)' },
    failed: { label: 'Needs Retry', dot: 'var(--studio-red)' },
    withdrawn: { label: 'Cancelled', dot: 'var(--studio-gray)' },
    cancelled: { label: 'Cancelled', dot: 'var(--studio-gray)' },
  };
  const cfg = map[status] ?? { label: status, dot: 'var(--studio-gray)' };
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="studio-pill text-[10.5px]">
        <span className="studio-pill-dot" style={{ background: cfg.dot }} aria-hidden="true" />
        {cfg.label}
      </span>
      {isFallback ? (
        <span className="studio-pill text-[10.5px]">
          <ArrowRightLeft className="size-2.5 text-muted-foreground" aria-hidden="true" />
          Connect Request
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
  section,
  onNavigateSection,
  landingPages,
  bookingPools,
}: LinkedInOutreachPanelProps) {
  const controlled = section !== undefined;
  const [localSection, setLocalSection] = useState<LinkedInPanelSection>('autopilot');
  const activeSection = controlled ? section : localSection;

  function goToSection(next: LinkedInPanelSection) {
    if (onNavigateSection) onNavigateSection(next);
    if (!controlled) setLocalSection(next);
  }

  const bridge = useBridgeExtension(true);

  const statusQuery = useBridgeStatus();
  const autopilotQuery = useAutopilotCampaigns();

  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const campaigns = autopilotQuery.data?.campaigns ?? [];
  const activeCampaign: LinkedinAutopilotCampaign | null = useMemo(() => {
    if (selectedCampaignId) {
      const found = campaigns.find((c) => c.id === selectedCampaignId);
      if (found) return found;
    }
    return campaigns[0] ?? null;
  }, [campaigns, selectedCampaignId]);

  const enrollmentsQuery = useAutopilotEnrollments(activeCampaign?.id ?? null);
  const enrollments = enrollmentsQuery.data?.enrollments ?? [];

  const [threadSearch, setThreadSearch] = useState('');
  const conversationsQuery = useLinkedinConversations(threadSearch);
  const candidatesQuery = useLinkedinCandidates('');
  const jobsQuery = useBridgeJobs('all');

  // Mutations
  const pairMutation = usePairBridge();
  const revokeMutation = useRevokeBridge();
  const policyMutation = useUpdateBridgePolicy();
  const testSyncMutation = useTestBridgeSync();
  const createCampaignMutation = useCreateAutopilotCampaign();
  const updateCampaignMutation = useUpdateAutopilotCampaign();
  const deleteCampaignMutation = useDeleteAutopilotCampaign();
  const enrollMutation = useEnrollAutopilot();
  const deleteEnrollmentMutation = useDeleteAutopilotEnrollment();
  const runNowMutation = useRunAutopilotNow();
  const startConvMutation = useStartConversation();
  const sendMsgMutation = useSendConversationMessage();
  const lookupMutation = useLookupProfile();
  const promoteMutation = usePromoteCandidateToCrm();
  const retryJobMutation = useRetryBridgeJob();
  const withdrawJobMutation = useWithdrawBridgeJob();

  // Normalized landing & booking options
  const availableLandings: LinkedInLandingOption[] = useMemo(() => {
    if (landingPages && landingPages.length > 0) return [...landingPages];
    return [{ slug: 'rain-northwind-cloud', title: 'Rain Personalized Brief' }];
  }, [landingPages]);

  const availableBookings: LinkedInBookingOption[] = useMemo(() => {
    if (bookingPools && bookingPools.length > 0) return [...bookingPools];
    return [{ slug: 'founders-discovery', name: 'Founders Discovery (15 min)' }];
  }, [bookingPools]);

  const originBase = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://elephant.tony-walteur.workers.dev';
  }, []);

  // =========================================================================
  // Section 1 State: Automatic Reach-Out
  // =========================================================================
  const [stepsDraft, setStepsDraft] = useState<LinkedinAutopilotStep[]>([]);
  const [stepsDirty, setStepsDirty] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newSeqName, setNewSeqName] = useState('');
  const [newSeqPersona, setNewSeqPersona] = useState('Founders & VPs at European B2B SaaS');
  const [newSeqMode, setNewSeqMode] = useState<'autopilot' | 'review_first'>('autopilot');
  const [newSeqDailyCap, setNewSeqDailyCap] = useState('15');

  const [addProspectMode, setAddProspectMode] = useState<'crm' | 'urls'>('crm');
  const [crmPickerSearch, setCrmPickerSearch] = useState('');
  const [pastedUrls, setPastedUrls] = useState('');
  const [expandedEnrollmentId, setExpandedEnrollmentId] = useState<string | null>(null);

  useEffect(() => {
    if (activeCampaign) {
      setStepsDraft(activeCampaign.steps);
      setStepsDirty(false);
    }
  }, [activeCampaign?.id, activeCampaign?.updated_at]);

  // =========================================================================
  // Section 2 State: LinkedIn Messages
  // =========================================================================
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [composerMode, setComposerMode] = useState<OutreachMode>('dm');
  const [composerText, setComposerText] = useState('');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatUrl, setNewChatUrl] = useState('');
  const [savedProfilesOpen, setSavedProfilesOpen] = useState(false);
  const [profileLookupUrl, setProfileLookupUrl] = useState('');

  const conversations = conversationsQuery.data?.conversations ?? [];
  const activeConversation: LinkedinConversation | null = useMemo(() => {
    if (selectedConversationId) {
      const found = conversations.find((c) => c.id === selectedConversationId);
      if (found) return found;
    }
    return conversations[0] ?? null;
  }, [conversations, selectedConversationId]);

  const messagesQuery = useConversationMessages(activeConversation?.id ?? null);
  const messages = messagesQuery.data?.messages ?? [];
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeSection === 'messages' && messagesContainerRef.current) {
      messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
    }
  }, [messages.length, activeConversation?.id, activeSection]);

  // Open conversation for initialContactId if passed from CRM
  const handledInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialContactId || handledInitialRef.current === initialContactId) return;
    handledInitialRef.current = initialContactId;
    const match = conversations.find((c) => c.contact_id === initialContactId);
    if (match) {
      setSelectedConversationId(match.id);
    }
  }, [initialContactId, conversations]);

  // =========================================================================
  // Section 3 State: Setup & Connect Token
  // =========================================================================
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [autoPairing, setAutoPairing] = useState(false);
  const [autoPairSuccess, setAutoPairSuccess] = useState(false);
  const [activityLogOpen, setActivityLogOpen] = useState(false);

  // Daily pacing state
  const status = statusQuery.data;
  const [dailyInviteCap, setDailyInviteCap] = useState(20);
  const [dailyDmCap, setDailyDmCap] = useState(40);
  const [minGapSec, setMinGapSec] = useState(90);
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false);
  const [quietStartUtc, setQuietStartUtc] = useState(21);
  const [quietEndUtc, setQuietEndUtc] = useState(7);

  useEffect(() => {
    if (!status?.policy) return;
    setDailyInviteCap(status.policy.daily_invite_limit);
    setDailyDmCap(status.policy.daily_dm_limit);
    setMinGapSec(status.policy.min_gap_seconds);
    setQuietHoursEnabled(status.policy.quiet_hours_enabled);
    setQuietStartUtc(status.policy.quiet_hours_start_utc);
    setQuietEndUtc(status.policy.quiet_hours_end_utc);
  }, [status?.policy?.updated_at]);

  const isConnected = status?.connection_health === 'connected';
  const isPaused = status?.policy?.paused === true;
  const isPaired = status?.paired === true;

  // =========================================================================
  // Handlers: Automatic Reach-Out
  // =========================================================================

  async function handleCreateSequence() {
    const cleanName = newSeqName.trim();
    if (!cleanName) {
      toast.error({ title: 'Give your sequence a name first' });
      return;
    }
    try {
      const res = await createCampaignMutation.mutateAsync({
        name: cleanName,
        target_persona: newSeqPersona.trim() || 'Founders & GTM Leaders',
        mode: newSeqMode,
        status: 'active',
        daily_new_prospects_cap: Math.max(1, Math.min(100, Number(newSeqDailyCap) || 15)),
        fallback_dm_to_invite: true,
        stop_on_reply: true,
      });
      setSelectedCampaignId(res.campaign.id);
      setNewSeqName('');
      setNewModalOpen(false);
      toast.success({
        title: 'Sequence created',
        description: 'Add prospects below and click Run Due Steps Now to launch.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not create sequence',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleToggleCampaignStatus(camp: LinkedinAutopilotCampaign, active: boolean) {
    try {
      await updateCampaignMutation.mutateAsync({
        campaignId: camp.id,
        patch: { status: active ? 'active' : 'paused' },
      });
      const displayName = formatSequenceTitle(camp.name);
      toast.success({
        title: active ? 'Autopilot turned ON' : 'Sequence paused',
        description: active
          ? `${displayName} will automatically advance due steps when Chrome syncs.`
          : `${displayName} is paused. No new messages will go out.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not update sequence',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handlePatchActiveCampaign(patch: Partial<LinkedinAutopilotCampaign>) {
    if (!activeCampaign) return;
    try {
      await updateCampaignMutation.mutateAsync({
        campaignId: activeCampaign.id,
        patch,
      });
      toast.success({ title: 'Sequence settings saved' });
    } catch (err) {
      toast.error({
        title: 'Could not save settings',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSaveSteps() {
    if (!activeCampaign) return;
    try {
      await updateCampaignMutation.mutateAsync({
        campaignId: activeCampaign.id,
        patch: { steps: stepsDraft },
      });
      setStepsDirty(false);
      toast.success({
        title: 'Sequence steps saved',
        description: `${stepsDraft.length} step(s) updated.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not save steps',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleDeleteCampaign(camp: LinkedinAutopilotCampaign) {
    try {
      await deleteCampaignMutation.mutateAsync(camp.id);
      if (selectedCampaignId === camp.id) setSelectedCampaignId(null);
      toast.success({ title: `Deleted "${formatSequenceTitle(camp.name)}"` });
    } catch (err) {
      toast.error({
        title: 'Could not delete sequence',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  function updateStep(index: number, patch: Partial<LinkedinAutopilotStep>) {
    setStepsDraft((prev) =>
      prev.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    );
    setStepsDirty(true);
  }

  function appendVariableToStep(index: number, token: string) {
    setStepsDraft((prev) =>
      prev.map((step, i) => {
        if (i !== index) return step;
        const spacer = step.template.endsWith(' ') || step.template.length === 0 ? '' : ' ';
        return { ...step, template: `${step.template}${spacer}${token}` };
      }),
    );
    setStepsDirty(true);
  }

  function addStep() {
    setStepsDraft((prev) => [
      ...prev,
      {
        step_number: prev.length + 1,
        kind: 'dm_followup',
        delay_days: 3,
        template:
          'Hi {{first_name}}, quick follow-up in case my earlier note got buried. Happy to share how {{company}} can streamline outreach and bookings: {{booking_link}}',
        attach_booking_slug: 'founders-discovery',
        attach_landing_slug: null,
        attach_video_title: null,
        auto_personalize: true,
      },
    ]);
    setStepsDirty(true);
  }

  function removeStep(index: number) {
    setStepsDraft((prev) =>
      prev
        .filter((_, i) => i !== index)
        .map((step, i) => ({ ...step, step_number: i + 1 })),
    );
    setStepsDirty(true);
  }

  async function handleEnrollContact(contactId: string, name: string) {
    if (!activeCampaign) return;
    try {
      const res = await enrollMutation.mutateAsync({
        campaignId: activeCampaign.id,
        input: { contact_ids: [contactId] },
      });
      if (res.enrolled.length > 0) {
        toast.success({
          title: `Added ${name} to sequence`,
          description: 'Ready for Step 1. Click Run Due Steps Now or let Autopilot pick it up.',
        });
      } else {
        toast({ title: `${name} is already in this sequence` });
      }
    } catch (err) {
      toast.error({
        title: 'Could not add prospect',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleEnrollPastedUrls() {
    if (!activeCampaign || !pastedUrls.trim()) return;
    try {
      const res = await enrollMutation.mutateAsync({
        campaignId: activeCampaign.id,
        input: { linkedin_urls: pastedUrls },
      });
      if (res.enrolled.length === 0) {
        toast({
          title:
            res.skipped_duplicates > 0
              ? 'Those LinkedIn profiles are already enrolled'
              : 'Paste valid linkedin.com/in/... profile links',
        });
        return;
      }
      setPastedUrls('');
      toast.success({
        title: `Added ${res.enrolled.length} prospect(s)`,
        description:
          res.skipped_duplicates > 0
            ? `${res.skipped_duplicates} duplicate(s) skipped.`
            : 'Ready for Step 1.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not enroll LinkedIn URLs',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleRunDueStepsNow() {
    if (!activeCampaign) return;
    try {
      const res = await runNowMutation.mutateAsync(activeCampaign.id);
      bridge.nudge();
      if (res.dispatched > 0) {
        toast.success({
          title:
            activeCampaign.mode === 'autopilot'
              ? `Queued ${res.dispatched} live LinkedIn step(s)`
              : `Prepared ${res.dispatched} draft(s) in Review Queue`,
          description:
            activeCampaign.mode === 'autopilot'
              ? 'Your Chrome extension will send them automatically at safe human pacing.'
              : 'Open Review Queue & Email to approve before sending.',
        });
      } else if (res.replied_stopped > 0) {
        toast({
          title: `Stopped ${res.replied_stopped} prospect(s) who replied`,
          description: 'Replies automatically pause follow-ups.',
        });
      } else if (res.paused_or_blocked > 0) {
        toast.error({
          title: 'Paused by your daily pacing limits',
          description: 'Resume LinkedIn sending or adjust daily limits in Setup & Connect Token.',
        });
      } else {
        toast({
          title: 'All prospects are up to date',
          description: 'Add a new prospect above to queue Step 1 right away.',
        });
      }
    } catch (err) {
      toast.error({
        title: 'Could not run sequence steps',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleOpenProspectChat(enr: LinkedinAutopilotEnrollment) {
    try {
      const res = await startConvMutation.mutateAsync({
        contact_id: enr.contact_id ?? undefined,
        candidate_id: enr.candidate_id ?? undefined,
        participant_name: enr.full_name,
        profile_url: enr.linkedin_url,
        headline: enr.headline || undefined,
        company: enr.company || undefined,
      });
      setSelectedConversationId(res.conversation.id);
      goToSection('messages');
    } catch (err) {
      toast.error({
        title: 'Could not open LinkedIn chat',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  // =========================================================================
  // Handlers: LinkedIn Messages
  // =========================================================================

  const toneCheck = useMemo(
    () => checkMessageTone(composerText, composerMode),
    [composerText, composerMode],
  );

  async function handleSendMessage() {
    if (!activeConversation) return;
    const trimmed = composerText.trim();
    if (!trimmed) return;
    if (!toneCheck.passed) {
      toast.error({ title: 'Quick polish needed', description: toneCheck.issues.join('. ') });
      return;
    }
    try {
      await sendMsgMutation.mutateAsync({
        conversationId: activeConversation.id,
        body_text: trimmed,
        mode: composerMode,
      });
      setComposerText('');
      bridge.nudge();
      toast.success({
        title: composerMode === 'invite' ? 'Connect request queued' : 'LinkedIn message queued',
        description: 'Elephant LinkedIn Sync will deliver it through your Chrome session.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not queue message',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleStartChatWithContact(contact: ContactRecord) {
    try {
      const res = await startConvMutation.mutateAsync({
        contact_id: contact.id,
        participant_name: contact.full_name,
        profile_url: contact.linkedin_url ?? contact.linkedin_slug ?? undefined,
        headline: contact.title ?? undefined,
      });
      setSelectedConversationId(res.conversation.id);
      setNewChatOpen(false);
      toast.success({ title: `Opened chat with ${contact.full_name}` });
    } catch (err) {
      toast.error({
        title: 'Could not start conversation',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleStartChatWithUrl() {
    const clean = newChatUrl.trim();
    if (!clean) return;
    try {
      const res = await startConvMutation.mutateAsync({ profile_url: clean });
      setSelectedConversationId(res.conversation.id);
      setNewChatUrl('');
      setNewChatOpen(false);
      toast.success({ title: `Opened chat with ${res.conversation.participant_name}` });
    } catch (err) {
      toast.error({
        title: 'Enter a valid LinkedIn profile URL',
        description: err instanceof Error ? err.message : 'Example: https://linkedin.com/in/name',
      });
    }
  }

  function insertTextIntoComposer(snippet: string) {
    setComposerText((prev) => {
      const sep = prev.trim().length > 0 ? '\n\n' : '';
      return `${prev.trimEnd()}${sep}${snippet}`;
    });
  }

  async function handleLookupProfile() {
    const clean = profileLookupUrl.trim();
    if (!clean) return;
    try {
      const res = await lookupMutation.mutateAsync({ profile_url: clean });
      setProfileLookupUrl('');
      bridge.nudge();
      toast.success({
        title: `Saved ${res.candidate.full_name}`,
        description: 'Queued a live check via your Chrome extension.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not look up LinkedIn profile',
        description: err instanceof Error ? err.message : 'Please paste a linkedin.com/in/... URL.',
      });
    }
  }

  // =========================================================================
  // Handlers: Setup & Connect Token
  // =========================================================================

  async function handleGenerateToken() {
    try {
      const res = await pairMutation.mutateAsync({ rotate: true });
      setMintedToken(res.token);
      setTokenCopied(false);
      setAutoPairSuccess(false);
      toast.success({
        title: 'Connect Token created',
        description: bridge.detected
          ? 'Click Auto-Pair Now to connect Chrome in one click.'
          : 'Copy this token into the Elephant LinkedIn Sync extension popup.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not generate Connect Token',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleCopyToken() {
    if (!mintedToken) return;
    try {
      await navigator.clipboard?.writeText(mintedToken);
      setTokenCopied(true);
      toast.success({ title: 'Connect Token copied to clipboard' });
    } catch {
      toast.error({ title: 'Could not access clipboard. Select and copy manually.' });
    }
  }

  async function handleAutoPair() {
    if (!mintedToken) return;
    setAutoPairing(true);
    try {
      const result = await bridge.pair(mintedToken);
      if (result.ok) {
        setAutoPairSuccess(true);
        bridge.nudge();
        toast.success({
          title: 'Chrome extension connected',
          description: 'Elephant LinkedIn Sync is now paired and syncing.',
        });
      } else {
        toast.error({
          title: 'Auto-pair did not complete',
          description: result.error || 'Copy the token and paste it in the extension popup.',
        });
      }
    } finally {
      setAutoPairing(false);
    }
  }

  async function handleRevokeToken() {
    try {
      await revokeMutation.mutateAsync({});
      setMintedToken(null);
      setAutoPairSuccess(false);
      toast.success({
        title: 'Connect Token revoked',
        description: 'Chrome can no longer access this workspace until you generate a new token.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not revoke token',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSyncLinkedInNow() {
    try {
      await testSyncMutation.mutateAsync();
      bridge.nudge();
      toast.success({
        title: 'LinkedIn sync started',
        description: bridge.detected
          ? 'Your Chrome extension is syncing your profile and inbox now.'
          : 'Sync queued. Make sure the Chrome extension is installed and paired.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not start sync',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  async function handleSavePacing() {
    try {
      await policyMutation.mutateAsync({
        daily_invite_limit: dailyInviteCap,
        daily_dm_limit: dailyDmCap,
        min_gap_seconds: minGapSec,
        quiet_hours_enabled: quietHoursEnabled,
        quiet_hours_start_utc: quietStartUtc,
        quiet_hours_end_utc: quietEndUtc,
      });
      toast.success({
        title: 'Daily pacing saved',
        description: `Up to ${dailyInviteCap} invites and ${dailyDmCap} messages per day.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not save pacing',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  }

  // Filter CRM contacts for Quick Add bar
  const enrolledContactIds = useMemo(
    () => new Set(enrollments.map((e) => e.contact_id).filter(Boolean)),
    [enrollments],
  );
  const filteredContacts = useMemo(() => {
    const q = crmPickerSearch.trim().toLowerCase();
    return contacts
      .filter((ct) => !ct.hidden)
      .filter(
        (ct) =>
          !q ||
          ct.full_name.toLowerCase().includes(q) ||
          (ct.title ?? '').toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [contacts, crmPickerSearch]);

  const candidates = candidatesQuery.data?.candidates ?? [];
  const jobs = jobsQuery.data?.jobs ?? [];
  const invitesToday = status?.usage?.invites_today ?? 0;
  const inviteLimit = status?.usage?.daily_invite_limit ?? 20;
  const dmsToday = status?.usage?.dms_today ?? 0;
  const dmLimit = status?.usage?.daily_dm_limit ?? 40;
  const invitePct = Math.min(100, Math.round((invitesToday / Math.max(1, inviteLimit)) * 100));
  const dmPct = Math.min(100, Math.round((dmsToday / Math.max(1, dmLimit)) * 100));

  return (
    <div className="space-y-4">
      {/* Standalone section switcher & safety meter bar when not hosted inside outbound.tsx tabs */}
      {!controlled ? (
        <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="studio-seg" role="group" aria-label="LinkedIn workspace sections">
            {(
              [
                ['autopilot', 'Automatic Reach-Out'],
                ['messages', 'LinkedIn Messages'],
                ['setup', 'Setup & Connect Token'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                data-active={activeSection === key ? 'true' : 'false'}
                onClick={() => goToSection(key)}
                className="studio-seg-btn"
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="studio-pill">
              <span
                className="studio-pill-dot"
                style={{
                  background: isConnected ? 'var(--studio-green)' : 'var(--studio-amber)',
                }}
                aria-hidden="true"
              />
              {isConnected ? 'Connected' : '2-Min Setup Needed'}
            </span>

            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] tabular-nums text-foreground">
                  {invitesToday}/{inviteLimit} invites
                </span>
                <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-subtle">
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
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] tabular-nums text-foreground">
                  {dmsToday}/{dmLimit} messages
                </span>
                <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-subtle">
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
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 1: AUTOMATIC REACH-OUT (AUTOPILOT SEQUENCES)                */}
      {/* =================================================================== */}
      {activeSection === 'autopilot' ? (
        <div className="space-y-4">
          {/* Gentle Setup Nudge when not yet connected */}
          {!isConnected && !statusQuery.isLoading ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[8px] border border-warning-text/25 bg-warning-soft/55 px-4 py-2.5 text-xs text-heading">
              <div className="flex min-w-0 items-center gap-2">
                <Puzzle className="size-4 shrink-0 text-warning-text" aria-hidden="true" />
                <span className={controlled ? 'truncate sm:whitespace-normal' : undefined}>
                  <strong>Connect your Chrome extension to send live on LinkedIn.</strong> Build
                  sequences and enroll prospects now, then connect in 2 minutes.
                </span>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {!controlled ? (
                  <a
                    href={downloadExtensionZipUrl()}
                    download="elephant-linkedin-sync-extension.zip"
                    className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.05)] transition-colors hover:bg-surface-subtle"
                  >
                    <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    Download Extension (.zip)
                  </a>
                ) : null}
                <Button size="sm" variant="secondary" onClick={() => goToSection('setup')}>
                  Open 3-Step Setup →
                </Button>
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 xl:grid-cols-[316px_minmax(0,1fr)]">
            {/* Left Column: Sequence Cards */}
            <aside className="studio-panel flex flex-col overflow-hidden bg-surface-side/50">
              <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-3.5 py-3">
                <div>
                  <h2 className="text-[13.5px] font-semibold text-heading">Your Sequences</h2>
                  <p className="text-[11px] text-muted-foreground">
                    Toggle Autopilot ON to reach out automatically
                  </p>
                </div>
                <Button size="sm" variant="primary" onClick={() => setNewModalOpen(true)}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  New Sequence
                </Button>
              </div>

              <div className="space-y-2 p-2.5">
                {autopilotQuery.isLoading ? (
                  <div className="rounded-[8px] border border-border bg-card p-6 text-center text-xs text-muted-foreground">
                    Loading sequences...
                  </div>
                ) : campaigns.length === 0 ? (
                  <div className="space-y-3 rounded-[8px] border border-dashed border-border bg-card p-6 text-center">
                    <p className="text-sm font-semibold text-heading">No sequences yet</p>
                    <p className="text-xs text-muted-foreground">
                      Create your first Automatic Reach-Out sequence in seconds.
                    </p>
                    <Button size="sm" variant="primary" onClick={() => setNewModalOpen(true)}>
                      <Plus className="size-3.5" aria-hidden="true" />
                      New Sequence
                    </Button>
                  </div>
                ) : (
                  campaigns.map((camp) => {
                    const selected = activeCampaign?.id === camp.id;
                    const isActive = camp.status === 'active';
                    const displayTitle = formatSequenceTitle(camp.name);
                    return (
                      <div
                        key={camp.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedCampaignId(camp.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedCampaignId(camp.id);
                          }
                        }}
                        className={cn(
                          'cursor-pointer space-y-2.5 rounded-[8px] border p-3.5 transition-colors',
                          selected
                            ? 'border-primary bg-card shadow-[0_1px_2px_rgba(28,25,20,0.05)] ring-1 ring-primary/15'
                            : 'border-border bg-card/70 hover:border-border-strong hover:bg-card',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-heading">
                              {displayTitle}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span className="studio-pill text-[10.5px]">
                                <span
                                  className="studio-pill-dot"
                                  style={{
                                    background:
                                      camp.mode === 'autopilot'
                                        ? 'var(--studio-green)'
                                        : 'var(--studio-blue)',
                                  }}
                                  aria-hidden="true"
                                />
                                {camp.mode === 'autopilot' ? 'Autopilot' : 'Review First'}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                {camp.steps.length} steps
                              </span>
                            </div>
                          </div>
                          <div
                            className="flex shrink-0 flex-col items-end gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Switch
                              aria-label={`Toggle ${displayTitle} autopilot`}
                              checked={isActive}
                              onCheckedChange={(checked) =>
                                void handleToggleCampaignStatus(camp, checked)
                              }
                            />
                            <span className="font-mono text-[10px] font-medium text-muted-foreground">
                              {isActive ? 'ON' : 'Paused'}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 divide-x divide-border rounded-[6px] border border-border bg-surface-subtle/50 py-1.5 text-center">
                          <div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-heading">
                              {camp.stats.enrolled}
                            </div>
                            <div className="text-[10px] text-muted-foreground">Enrolled</div>
                          </div>
                          <div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-heading">
                              {camp.stats.sent}
                            </div>
                            <div className="text-[10px] text-muted-foreground">Sent</div>
                          </div>
                          <div>
                            <div className="font-mono text-xs font-semibold tabular-nums text-heading">
                              {camp.stats.replied}
                            </div>
                            <div className="text-[10px] text-muted-foreground">Replied</div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Right Column: Selected Sequence Workspace */}
            {activeCampaign ? (
              <div className="space-y-4">
                {/* Campaign Header + Primary Actions */}
                <section className="studio-panel space-y-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="studio-pill">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background:
                                activeCampaign.status === 'active'
                                  ? 'var(--studio-green)'
                                  : 'var(--studio-gray)',
                            }}
                            aria-hidden="true"
                          />
                          {activeCampaign.status === 'active' ? 'Autopilot Active' : 'Paused'}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {activeCampaign.stats.enrolled} prospects · {activeCampaign.stats.sent}{' '}
                          sent · {activeCampaign.stats.replied} replied
                        </span>
                      </div>
                      <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-heading">
                        {formatSequenceTitle(activeCampaign.name)}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Audience: {activeCampaign.target_persona}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="studio-seg" role="group" aria-label="Sequence sending mode">
                        <button
                          type="button"
                          data-active={activeCampaign.mode === 'autopilot' ? 'true' : 'false'}
                          onClick={() => void handlePatchActiveCampaign({ mode: 'autopilot' })}
                          className="studio-seg-btn"
                        >
                          Autopilot
                        </button>
                        <button
                          type="button"
                          data-active={activeCampaign.mode === 'review_first' ? 'true' : 'false'}
                          onClick={() => void handlePatchActiveCampaign({ mode: 'review_first' })}
                          className="studio-seg-btn"
                        >
                          Review First
                        </button>
                      </div>

                      <Button
                        size="sm"
                        variant="primary"
                        loading={runNowMutation.isPending}
                        onClick={() => void handleRunDueStepsNow()}
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        Run Due Steps Now
                      </Button>

                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Delete sequence"
                        onClick={() => void handleDeleteCampaign(activeCampaign)}
                        className="text-muted-foreground hover:text-danger"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  {/* Sequence Safeguard Toggles */}
                  <div className="grid gap-3 border-t border-border pt-3.5 sm:grid-cols-3">
                    <label className="flex items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle/45 px-3 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-heading">Auto-fallback to Connect</p>
                        <p className="text-[11px] text-muted-foreground">
                          Send invite if not 1st-degree
                        </p>
                      </div>
                      <Switch
                        aria-label="Auto-fallback to Connect Request"
                        checked={activeCampaign.fallback_dm_to_invite}
                        onCheckedChange={(checked) =>
                          void handlePatchActiveCampaign({ fallback_dm_to_invite: checked })
                        }
                      />
                    </label>

                    <label className="flex items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle/45 px-3 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-heading">Stop automatically on reply</p>
                        <p className="text-[11px] text-muted-foreground">
                          Pause follow-ups when they answer
                        </p>
                      </div>
                      <Switch
                        aria-label="Stop automatically on reply"
                        checked={activeCampaign.stop_on_reply}
                        onCheckedChange={(checked) =>
                          void handlePatchActiveCampaign({ stop_on_reply: checked })
                        }
                      />
                    </label>

                    <div className="flex items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle/45 px-3 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-heading">Daily new prospects</p>
                        <p className="text-[11px] text-muted-foreground">Safe daily ramp</p>
                      </div>
                      <Input
                        aria-label="Daily new prospects cap"
                        type="number"
                        min={1}
                        max={100}
                        value={activeCampaign.daily_new_prospects_cap}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(100, Number(e.target.value) || 1));
                          void handlePatchActiveCampaign({ daily_new_prospects_cap: val });
                        }}
                        className="h-8 w-16 rounded-[6px] text-center font-mono text-xs"
                      />
                    </div>
                  </div>
                </section>

                {/* Visual Timeline of Steps */}
                <section className="studio-panel space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-[13.5px] font-semibold text-heading">Sequence Steps</h4>
                      <p className="text-xs text-muted-foreground">
                        Customize each message, delay, and attached landing page or booking link.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="secondary" onClick={addStep}>
                        <Plus className="size-3.5" aria-hidden="true" />
                        Add Step
                      </Button>
                      <Button
                        size="sm"
                        variant={stepsDirty ? 'primary' : 'secondary'}
                        loading={updateCampaignMutation.isPending}
                        disabled={!stepsDirty}
                        onClick={() => void handleSaveSteps()}
                      >
                        <Check className="size-3.5" aria-hidden="true" />
                        {stepsDirty ? 'Save Steps' : 'Saved'}
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {stepsDraft.map((step, idx) => (
                      <div key={`step-${idx}`} className="relative space-y-2.5">
                        {idx > 0 ? (
                          <div className="flex items-center gap-2 pl-4">
                            <div className="h-4 w-px bg-border-strong" aria-hidden="true" />
                            <div className="inline-flex items-center gap-2 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-foreground">
                              <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                              <span>Wait</span>
                              <input
                                aria-label={`Wait days before step ${idx + 1}`}
                                type="number"
                                min={0}
                                max={30}
                                value={step.delay_days}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    delay_days: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                                  })
                                }
                                className="w-10 rounded-[4px] border border-border-strong bg-card px-1 py-0.5 text-center font-mono text-[11px]"
                              />
                              <span>day(s) with no reply</span>
                            </div>
                          </div>
                        ) : null}

                        <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/35 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex size-6 items-center justify-center rounded-[6px] bg-primary font-mono text-xs font-semibold text-primary-foreground">
                                {idx + 1}
                              </span>
                              <select
                                aria-label={`Step ${idx + 1} action`}
                                value={step.kind}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    kind: e.target.value as LinkedinAutopilotStepKind,
                                  })
                                }
                                className="h-8 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground"
                              >
                                {STEP_KIND_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="flex items-center gap-3">
                              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                                <span>Auto-personalize with Elephant AI</span>
                                <Switch
                                  aria-label={`Auto-personalize step ${idx + 1}`}
                                  checked={step.auto_personalize}
                                  onCheckedChange={(checked) =>
                                    updateStep(idx, { auto_personalize: checked })
                                  }
                                />
                              </label>
                              {stepsDraft.length > 1 ? (
                                <button
                                  type="button"
                                  aria-label={`Remove step ${idx + 1}`}
                                  onClick={() => removeStep(idx)}
                                  className="rounded-[6px] p-1 text-muted-foreground hover:bg-danger-soft hover:text-danger"
                                >
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <textarea
                            aria-label={`Step ${idx + 1} message template`}
                            rows={3}
                            value={step.template}
                            onChange={(e) => updateStep(idx, { template: e.target.value })}
                            className="w-full rounded-[6px] border border-border-strong bg-card p-3 text-xs leading-relaxed text-foreground focus:border-primary focus:outline-none"
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-muted-foreground">Insert:</span>
                              {TEMPLATE_VARIABLES.map((v) => (
                                <button
                                  key={v.token}
                                  type="button"
                                  onClick={() => appendVariableToStep(idx, v.token)}
                                  className="studio-pill font-mono text-[10px] hover:border-border-strong hover:text-heading"
                                >
                                  {v.token}
                                </button>
                              ))}
                            </div>
                            <span
                              className={cn(
                                'font-mono text-[10.5px] tabular-nums',
                                step.kind === 'connect_or_dm' && step.template.length > 300
                                  ? 'font-semibold text-warning-text'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {step.template.length} chars
                              {step.kind === 'connect_or_dm'
                                ? ' (auto-trimmed to 300 if invite)'
                                : ''}
                            </span>
                          </div>

                          <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                            <div className="flex items-center gap-2 rounded-[6px] border border-border bg-card px-2.5 py-1.5 text-xs">
                              <FileText
                                className="size-3.5 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                              <select
                                aria-label={`Attach landing page for step ${idx + 1}`}
                                value={step.attach_landing_slug ?? ''}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    attach_landing_slug: e.target.value || null,
                                  })
                                }
                                className="w-full bg-transparent text-xs text-foreground focus:outline-none"
                              >
                                <option value="">No landing page attached</option>
                                {availableLandings.map((lp) => (
                                  <option key={lp.slug} value={lp.slug}>
                                    Landing: {lp.title} (/p/{lp.slug})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="flex items-center gap-2 rounded-[6px] border border-border bg-card px-2.5 py-1.5 text-xs">
                              <Calendar
                                className="size-3.5 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                              <select
                                aria-label={`Attach booking link for step ${idx + 1}`}
                                value={step.attach_booking_slug ?? ''}
                                onChange={(e) =>
                                  updateStep(idx, {
                                    attach_booking_slug: e.target.value || null,
                                  })
                                }
                                className="w-full bg-transparent text-xs text-foreground focus:outline-none"
                              >
                                <option value="">No booking link attached</option>
                                {availableBookings.map((pool) => (
                                  <option key={pool.slug} value={pool.slug}>
                                    Booking: {pool.name} (/book/{pool.slug})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Add Prospects Quick Bar */}
                <section className="studio-panel space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-[13.5px] font-semibold text-heading">
                        Add Prospects to Sequence
                      </h4>
                      <p className="text-xs text-muted-foreground">
                        Pick contacts from Elephant CRM in 1 click or paste LinkedIn profile links.
                      </p>
                    </div>
                    <div className="studio-seg" role="group" aria-label="Add prospect method">
                      <button
                        type="button"
                        data-active={addProspectMode === 'crm' ? 'true' : 'false'}
                        onClick={() => setAddProspectMode('crm')}
                        className="studio-seg-btn"
                      >
                        Pick from CRM
                      </button>
                      <button
                        type="button"
                        data-active={addProspectMode === 'urls' ? 'true' : 'false'}
                        onClick={() => setAddProspectMode('urls')}
                        className="studio-seg-btn"
                      >
                        Paste LinkedIn URLs
                      </button>
                    </div>
                  </div>

                  {addProspectMode === 'crm' ? (
                    <div className="space-y-3">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          aria-label="Search CRM contacts to add"
                          placeholder="Search CRM contacts by name or role..."
                          value={crmPickerSearch}
                          onChange={(e) => setCrmPickerSearch(e.target.value)}
                          className="h-8 rounded-[6px] pl-8 text-xs"
                        />
                      </div>

                      {filteredContacts.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No matching CRM contacts. Switch to Paste LinkedIn URLs to add anyone
                          directly.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {filteredContacts.map((ct) => {
                            const already = enrolledContactIds.has(ct.id);
                            return (
                              <button
                                key={ct.id}
                                type="button"
                                disabled={already || enrollMutation.isPending}
                                onClick={() => void handleEnrollContact(ct.id, ct.full_name)}
                                className={cn(
                                  'inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium transition-colors',
                                  already
                                    ? 'border-success-text/25 bg-success-soft/60 text-success-text opacity-85'
                                    : 'border-border bg-card text-foreground hover:border-border-strong hover:bg-surface-subtle',
                                )}
                              >
                                {already ? (
                                  <Check className="size-3" aria-hidden="true" />
                                ) : (
                                  <UserPlus className="size-3 text-muted-foreground" aria-hidden="true" />
                                )}
                                <span>{ct.full_name}</span>
                                {ct.title ? (
                                  <span className="max-w-[140px] truncate text-[10.5px] text-muted-foreground">
                                    · {ct.title}
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <textarea
                        aria-label="Paste LinkedIn profile URLs"
                        rows={3}
                        placeholder={
                          'https://www.linkedin.com/in/jane-doe\nhttps://www.linkedin.com/in/alex-martin-cto'
                        }
                        value={pastedUrls}
                        onChange={(e) => setPastedUrls(e.target.value)}
                        className="w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 font-mono text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">
                          Paste one LinkedIn URL per line. Elephant parses names automatically.
                        </span>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={enrollMutation.isPending}
                          disabled={!pastedUrls.trim()}
                          onClick={() => void handleEnrollPastedUrls()}
                        >
                          <UserPlus className="size-3.5" aria-hidden="true" />
                          Add Prospects
                        </Button>
                      </div>
                    </div>
                  )}
                </section>

                {/* Prospect Progress Table */}
                <section className="studio-panel overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
                    <div>
                      <h4 className="text-[13.5px] font-semibold text-heading">
                        Prospect Progress ({enrollments.length})
                      </h4>
                      <p className="text-xs text-muted-foreground">
                        Live step-by-step progress. Replies automatically stop follow-ups.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={runNowMutation.isPending}
                      onClick={() => void handleRunDueStepsNow()}
                    >
                      <Play className="size-3.5" aria-hidden="true" />
                      Run Due Steps Now
                    </Button>
                  </div>

                  {enrollments.length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">
                      No prospects enrolled yet. Pick contacts from CRM or paste LinkedIn URLs
                      above.
                    </div>
                  ) : (
                    <div className="divide-y divide-divider">
                      {enrollments.map((enr) => {
                        const expanded = expandedEnrollmentId === enr.id;
                        const profileHref = safeProfileUrl(enr.linkedin_url);
                        return (
                          <div key={enr.id} className="space-y-2 px-5 py-3.5 transition-colors hover:bg-surface-subtle/35">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[13px] font-semibold text-heading">
                                    {enr.full_name}
                                  </span>
                                  <EnrollmentStatusPill
                                    status={enr.status}
                                    step={enr.current_step}
                                  />
                                  {profileHref ? (
                                    <a
                                      href={profileHref}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-heading hover:underline"
                                    >
                                      LinkedIn
                                      <ExternalLink className="size-3" aria-hidden="true" />
                                    </a>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                  {[enr.headline, enr.company].filter(Boolean).join(' · ') ||
                                    enr.linkedin_url}
                                </p>
                                {enr.last_message_preview ? (
                                  <p className="mt-1 line-clamp-1 text-xs text-foreground/85">
                                    &ldquo;{enr.last_message_preview}&rdquo;
                                  </p>
                                ) : null}
                              </div>

                              <div className="flex items-center gap-2">
                                {enr.next_run_at &&
                                enr.status !== 'replied' &&
                                enr.status !== 'completed' ? (
                                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                                    Next {formatRelativeTime(enr.next_run_at)}
                                  </span>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void handleOpenProspectChat(enr)}
                                >
                                  <MessageSquare className="size-3.5" aria-hidden="true" />
                                  Chat
                                </Button>
                                {enr.history.length > 0 ? (
                                  <button
                                    type="button"
                                    aria-label="Toggle history"
                                    onClick={() =>
                                      setExpandedEnrollmentId(expanded ? null : enr.id)
                                    }
                                    className="rounded-[6px] p-1.5 text-muted-foreground hover:bg-surface-subtle hover:text-foreground"
                                  >
                                    {expanded ? (
                                      <ChevronUp className="size-4" aria-hidden="true" />
                                    ) : (
                                      <ChevronDown className="size-4" aria-hidden="true" />
                                    )}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  aria-label={`Remove ${enr.full_name}`}
                                  onClick={() =>
                                    void deleteEnrollmentMutation
                                      .mutateAsync({
                                        campaignId: activeCampaign.id,
                                        enrollmentId: enr.id,
                                      })
                                      .then(() => toast.success({ title: `Removed ${enr.full_name}` }))
                                  }
                                  className="rounded-[6px] p-1.5 text-muted-foreground hover:bg-danger-soft hover:text-danger"
                                >
                                  <Trash2 className="size-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>

                            {expanded && enr.history.length > 0 ? (
                              <div className="ml-2 space-y-1.5 border-l-2 border-primary/40 pl-3 pt-1">
                                {enr.history.map((item, hIdx) => (
                                  <div
                                    key={`${enr.id}-hist-${hIdx}`}
                                    className="flex flex-wrap items-baseline justify-between gap-2 text-xs"
                                  >
                                    <span className="text-foreground">
                                      <strong>Step {item.step}</strong> (
                                      {item.action.replace(/_/g, ' ')}): {item.preview}
                                    </span>
                                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                      {formatRelativeTime(item.at)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 2: LINKEDIN MESSAGES (UNIFIED 2-PANE HAIRLINE INBOX)        */}
      {/* =================================================================== */}
      {activeSection === 'messages' ? (
        <div className="space-y-4">
          <section className="studio-panel overflow-hidden">
            <div className="grid lg:h-[calc(100dvh-19rem)] lg:min-h-[540px] lg:grid-cols-[336px_minmax(0,1fr)]">
              {/* Warm-Stone Left Pane: Thread List */}
              <aside className="flex max-h-[440px] min-h-0 flex-col border-b border-border bg-surface-side/50 lg:h-full lg:max-h-none lg:border-b-0 lg:border-r">
                <div className="shrink-0 space-y-2.5 border-b border-border bg-card px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-heading">
                      <LinkedInMark className="size-4 text-primary" />
                      LinkedIn Inbox
                    </h2>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setNewChatOpen((prev) => !prev)}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      New Chat
                    </Button>
                  </div>

                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      aria-label="Search LinkedIn conversations"
                      placeholder="Search people or messages..."
                      value={threadSearch}
                      onChange={(e) => setThreadSearch(e.target.value)}
                      className="h-8 rounded-[6px] pl-8 text-xs"
                    />
                  </div>

                  {newChatOpen ? (
                    <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/50 p-3 text-xs">
                      <p className="font-semibold text-heading">Start a LinkedIn chat</p>
                      <div className="flex gap-1.5">
                        <Input
                          aria-label="LinkedIn profile URL"
                          placeholder="https://linkedin.com/in/..."
                          value={newChatUrl}
                          onChange={(e) => setNewChatUrl(e.target.value)}
                          className="h-8 rounded-[6px] text-xs"
                        />
                        <Button
                          size="sm"
                          variant="primary"
                          loading={startConvMutation.isPending}
                          onClick={() => void handleStartChatWithUrl()}
                        >
                          Open
                        </Button>
                      </div>
                      {contacts.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {contacts.slice(0, 5).map((ct) => (
                            <button
                              key={ct.id}
                              type="button"
                              onClick={() => void handleStartChatWithContact(ct)}
                              className="studio-pill text-[11px] hover:border-border-strong hover:text-heading"
                            >
                              {ct.full_name}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="min-h-0 flex-1 divide-y divide-divider overflow-y-auto">
                  {conversations.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">
                      No LinkedIn conversations yet. Start a chat above or sync your inbox.
                    </div>
                  ) : (
                    conversations.map((conv) => {
                      const selected = activeConversation?.id === conv.id;
                      return (
                        <button
                          key={conv.id}
                          type="button"
                          onClick={() => setSelectedConversationId(conv.id)}
                          className={cn(
                            'w-full space-y-1.5 px-3.5 py-3 text-left transition-colors',
                            selected
                              ? 'border-l-2 border-l-primary bg-card shadow-[0_1px_2px_rgba(28,25,20,0.04)]'
                              : 'border-l-2 border-l-transparent hover:bg-card/65',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              {conv.unread ? (
                                <span
                                  className="studio-pill-dot"
                                  style={{ background: 'var(--primary)' }}
                                  aria-label="Unread"
                                />
                              ) : null}
                              <span className="truncate text-[13px] font-semibold text-heading">
                                {conv.participant_name}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                              {formatRelativeTime(conv.last_activity_at)}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {[conv.participant_headline, conv.participant_company]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <RelationshipPill relationship={conv.relationship} />
                            {conv.fallback_triggered ? (
                              <span className="studio-pill text-[10px]">
                                <ArrowRightLeft
                                  className="size-2.5 text-muted-foreground"
                                  aria-hidden="true"
                                />
                                Connect Fallback
                              </span>
                            ) : null}
                          </div>
                          {conv.last_message_preview ? (
                            <p className="line-clamp-2 text-xs text-foreground/80">
                              {conv.last_message_preview}
                            </p>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* Right Pane: Conversation Thread & Pinned Composer */}
              <div className="flex h-[540px] min-h-0 flex-col bg-card lg:h-full">
                {activeConversation ? (
                  <>
                    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[15px] font-semibold text-heading">
                            {activeConversation.participant_name}
                          </h3>
                          <RelationshipPill relationship={activeConversation.relationship} />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {[
                            activeConversation.participant_headline,
                            activeConversation.participant_company,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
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
                          rel="noreferrer"
                          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle"
                        >
                          View on LinkedIn
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      ) : null}
                    </header>

                    {activeConversation.fallback_triggered ? (
                      <div className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-[8px] border border-warning-text/25 bg-warning-soft/55 px-3.5 py-2 text-xs text-heading">
                        <ArrowRightLeft
                          className="mt-0.5 size-4 shrink-0 text-warning-text"
                          aria-hidden="true"
                        />
                        <span>
                          <strong>Automatic Connect Request Fallback:</strong> Because this person
                          was not yet a 1st-degree connection, Elephant automatically converted your
                          message into a concise personalized connection request.
                        </span>
                      </div>
                    ) : null}

                    <div
                      ref={messagesContainerRef}
                      className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
                    >
                      {messages.length === 0 ? (
                        <div className="rounded-[8px] border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                          No messages yet. Write a warm note below or insert your Elephant Booking
                          link.
                        </div>
                      ) : (
                        messages.map((msg) => {
                          const outbound = msg.direction === 'outbound';
                          return (
                            <div
                              key={msg.id}
                              className={cn(
                                'flex flex-col gap-1',
                                outbound ? 'items-end' : 'items-start',
                              )}
                            >
                              <div
                                className={cn(
                                  'max-w-[82%] rounded-[8px] px-3.5 py-2.5 text-xs leading-relaxed',
                                  outbound
                                    ? 'bg-primary text-primary-foreground'
                                    : 'border border-border bg-surface-subtle/60 text-foreground',
                                )}
                              >
                                <p className="whitespace-pre-wrap">{msg.body}</p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                                <span>{outbound ? 'You' : msg.sender_name}</span>
                                <span>·</span>
                                <span className="font-mono tabular-nums">
                                  {formatRelativeTime(msg.sent_at)}
                                </span>
                                {outbound ? (
                                  <DeliveryPill
                                    status={msg.delivery_status}
                                    isFallback={msg.kind === 'invite_fallback'}
                                  />
                                ) : null}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Pinned Composer */}
                    <div className="shrink-0 space-y-2.5 border-t border-border bg-surface-subtle/35 px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="studio-seg" role="group" aria-label="LinkedIn composer mode">
                          <button
                            type="button"
                            data-active={composerMode === 'dm' ? 'true' : 'false'}
                            onClick={() => setComposerMode('dm')}
                            className="studio-seg-btn"
                          >
                            Direct Message
                          </button>
                          <button
                            type="button"
                            data-active={composerMode === 'invite' ? 'true' : 'false'}
                            onClick={() => setComposerMode('invite')}
                            className="studio-seg-btn"
                          >
                            Connect Request (300 chars)
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              insertTextIntoComposer(
                                `Feel free to grab a quick slot here: ${bookingUrl}`,
                              )
                            }
                          >
                            <Calendar className="size-3.5" aria-hidden="true" />
                            Insert Booking Link
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const lp = availableLandings[0];
                              if (!lp) return;
                              insertTextIntoComposer(
                                `Put together a quick tailored brief here: ${originBase}/p/${lp.slug}`,
                              );
                            }}
                          >
                            <FileText className="size-3.5" aria-hidden="true" />
                            Insert Landing Page
                          </Button>
                        </div>
                      </div>

                      <textarea
                        aria-label="LinkedIn message composer"
                        rows={3}
                        placeholder={
                          composerMode === 'invite'
                            ? 'Write a short, friendly connection note (max 300 characters)...'
                            : `Write a message to ${activeConversation.participant_name}...`
                        }
                        value={composerText}
                        onChange={(e) => setComposerText(e.target.value)}
                        maxLength={composerMode === 'invite' ? INVITE_MAX_CHARS + 50 : DM_MAX_CHARS}
                        className="w-full rounded-[8px] border border-border-strong bg-card p-2.5 text-xs leading-relaxed text-foreground focus:border-primary focus:outline-none"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px]">
                          {!toneCheck.passed ? (
                            <span className="inline-flex items-center gap-1 font-medium text-warning-text">
                              <AlertTriangle className="size-3.5" aria-hidden="true" />
                              {toneCheck.issues[0]}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">
                              {composerText.length}
                              {composerMode === 'invite' ? ` / ${INVITE_MAX_CHARS}` : ''} characters
                              · Auto-converts to Connect Request if not connected
                            </span>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={sendMsgMutation.isPending}
                          disabled={!composerText.trim() || !toneCheck.passed}
                          onClick={() => void handleSendMessage()}
                        >
                          <Send className="size-3.5" aria-hidden="true" />
                          {composerMode === 'invite' ? 'Send Connect Request' : 'Send Message'}
                        </Button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
                    <MessageSquare className="size-7 text-muted-foreground" aria-hidden="true" />
                    <p className="mt-3 text-sm font-semibold text-heading">
                      Select a LinkedIn conversation
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                      Choose a thread on the left or start a new chat with any CRM contact or
                      LinkedIn URL.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Collapsible Saved LinkedIn Profiles & Quick Lookup */}
          <section className="studio-panel overflow-hidden">
            <button
              type="button"
              onClick={() => setSavedProfilesOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-subtle/40"
            >
              <div className="flex items-center gap-2.5">
                <Users className="size-4 text-primary" aria-hidden="true" />
                <div>
                  <p className="text-[13.5px] font-semibold text-heading">
                    Saved LinkedIn Profiles ({candidates.length})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Profiles saved from Chrome or looked up by URL, ready to add to CRM or Sequences
                  </p>
                </div>
              </div>
              {savedProfilesOpen ? (
                <ChevronUp className="size-4 text-muted-foreground" aria-hidden="true" />
              ) : (
                <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
              )}
            </button>

            {savedProfilesOpen ? (
              <div className="space-y-4 border-t border-border p-4">
                <div className="flex flex-wrap gap-2">
                  <Input
                    aria-label="Look up a LinkedIn profile URL"
                    placeholder="Paste a LinkedIn URL (https://linkedin.com/in/...) to look up and save"
                    value={profileLookupUrl}
                    onChange={(e) => setProfileLookupUrl(e.target.value)}
                    className="h-8 flex-1 rounded-[6px] text-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={lookupMutation.isPending}
                    disabled={!profileLookupUrl.trim()}
                    onClick={() => void handleLookupProfile()}
                  >
                    <Search className="size-3.5" aria-hidden="true" />
                    Look Up Profile
                  </Button>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {candidates.map((cand) => (
                    <div
                      key={cand.id}
                      className="flex items-start justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-heading">{cand.full_name}</p>
                        <p className="mt-0.5 text-muted-foreground">
                          {[cand.headline, cand.company_name].filter(Boolean).join(' · ')}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <RelationshipPill relationship={cand.relationship} />
                          {cand.crm_contact_id ? (
                            <span className="studio-pill text-[10.5px]">
                              <UserCheck className="size-3 text-success-text" aria-hidden="true" />
                              In Elephant CRM
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col gap-1.5">
                        {!cand.crm_contact_id ? (
                          <Button
                            size="sm"
                            variant="primary"
                            loading={promoteMutation.isPending}
                            onClick={() =>
                              void promoteMutation
                                .mutateAsync({ candidateId: cand.id })
                                .then(() =>
                                  toast.success({
                                    title: `Added ${cand.full_name} to Elephant CRM`,
                                  }),
                                )
                            }
                          >
                            Add to CRM
                          </Button>
                        ) : null}
                        {activeCampaign ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void enrollMutation
                                .mutateAsync({
                                  campaignId: activeCampaign.id,
                                  input: { candidate_ids: [cand.id] },
                                })
                                .then(() =>
                                  toast.success({
                                    title: `Enrolled ${cand.full_name} in ${formatSequenceTitle(activeCampaign.name)}`,
                                  }),
                                )
                            }
                          >
                            Add to Sequence
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* SECTION 3: SETUP & CONNECT TOKEN (SERENE 3-STEP HAIRLINE WIZARD)    */}
      {/* =================================================================== */}
      {activeSection === 'setup' ? (
        <div className="space-y-4">
          {/* 3-Step Visual Wizard */}
          <div className="grid gap-4 lg:grid-cols-3">
            {/* STEP 1: Download & Install Chrome Extension */}
            <section className="studio-panel flex flex-col justify-between space-y-4 p-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-primary font-mono text-[11px] text-primary-foreground">
                      1
                    </span>
                    Install Extension
                  </span>
                  {bridge.detected ? (
                    <span className="studio-pill">
                      <span
                        className="studio-pill-dot"
                        style={{ background: 'var(--studio-green)' }}
                        aria-hidden="true"
                      />
                      Detected (v{bridge.status?.version || '1.2.0'})
                    </span>
                  ) : (
                    <span className="studio-pill">30-sec setup</span>
                  )}
                </div>

                <h3 className="text-[14.5px] font-semibold text-heading">
                  Download Elephant LinkedIn Sync
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Runs directly inside your own Chrome browser so your LinkedIn cookies stay 100%
                  private on your device.
                </p>

                <ol className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/50 p-3.5 text-xs text-foreground">
                  <li className="flex gap-2">
                    <span className="font-mono font-semibold text-primary">1.</span>
                    <span>Click Download below and unzip the downloaded file.</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-mono font-semibold text-primary">2.</span>
                    <span>
                      Open{' '}
                      <code className="rounded-[4px] border border-border bg-card px-1.5 py-0.5 font-mono text-[11px]">
                        chrome://extensions
                      </code>{' '}
                      and turn <strong>Developer mode</strong> ON.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-mono font-semibold text-primary">3.</span>
                    <span>
                      Click <strong>Load unpacked</strong> and select the{' '}
                      <code className="rounded-[4px] border border-border bg-card px-1.5 py-0.5 font-mono text-[11px]">
                        elephant-linkedin-sync
                      </code>{' '}
                      folder.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="font-mono font-semibold text-primary">4.</span>
                    <span>Stay signed in on linkedin.com in Chrome.</span>
                  </li>
                </ol>
              </div>

              <a
                href={downloadExtensionZipUrl()}
                download="elephant-linkedin-sync-extension.zip"
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover"
              >
                <Download className="size-3.5" aria-hidden="true" />
                Download Chrome Extension (.zip)
              </a>
            </section>

            {/* STEP 2: Generate & Connect Your Private Token */}
            <section className="studio-panel flex flex-col justify-between space-y-4 p-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-primary font-mono text-[11px] text-primary-foreground">
                      2
                    </span>
                    Connect Token
                  </span>
                  <span className="studio-pill">
                    <span
                      className="studio-pill-dot"
                      style={{
                        background: isPaired ? 'var(--studio-green)' : 'var(--studio-amber)',
                      }}
                      aria-hidden="true"
                    />
                    {isPaired ? 'Token Active' : 'Not connected'}
                  </span>
                </div>

                <h3 className="text-[14.5px] font-semibold text-heading">
                  Generate Your Private Connect Token
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Links your browser extension securely to Elephant. Shown once and stored only as a
                  one-way hash. You can revoke it anytime.
                </p>

                {mintedToken ? (
                  <div className="space-y-2.5 rounded-[8px] border border-primary/35 bg-surface-subtle p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-primary">
                        Your new Connect Token (shown once)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyToken()}
                        className="studio-pill hover:border-border-strong hover:text-heading"
                      >
                        {tokenCopied ? (
                          <Check className="size-3 text-success-text" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3" aria-hidden="true" />
                        )}
                        {tokenCopied ? 'Copied' : 'Copy Token'}
                      </button>
                    </div>
                    <input
                      aria-label="Generated Connect Token"
                      readOnly
                      value={mintedToken}
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full rounded-[6px] border border-border-strong bg-card px-2.5 py-2 font-mono text-xs text-heading focus:border-primary focus:outline-none"
                    />
                    {bridge.detected ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={autoPairing}
                        onClick={() => void handleAutoPair()}
                        className="w-full"
                      >
                        {autoPairing ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Zap className="size-3.5" aria-hidden="true" />
                        )}
                        {autoPairSuccess ? 'Paired with Chrome Extension' : 'Auto-Pair Now'}
                      </Button>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">
                        Open the Elephant icon in Chrome, expand Connection Settings, paste this
                        token, and click Save &amp; Connect.
                      </p>
                    )}
                  </div>
                ) : status?.active_token ? (
                  <div className="space-y-1.5 rounded-[8px] border border-border bg-surface-subtle/50 p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-heading">Active Connect Token</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {status.active_token.token_prefix}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Created {formatRelativeTime(status.active_token.created_at)} · Last seen{' '}
                      {formatRelativeTime(status.active_token.last_seen_at)}
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  loading={pairMutation.isPending}
                  onClick={() => void handleGenerateToken()}
                  className="flex-1"
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  {isPaired ? 'Generate New Token' : 'Generate Connect Token'}
                </Button>
                {isPaired ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={revokeMutation.isPending}
                    onClick={() => void handleRevokeToken()}
                  >
                    Revoke
                  </Button>
                ) : null}
              </div>
            </section>

            {/* STEP 3: Sync LinkedIn Now */}
            <section className="studio-panel flex flex-col justify-between space-y-4 p-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-primary font-mono text-[11px] text-primary-foreground">
                      3
                    </span>
                    Verify &amp; Sync
                  </span>
                  <span className="studio-pill">
                    <span
                      className="studio-pill-dot"
                      style={{
                        background: isConnected ? 'var(--studio-green)' : 'var(--studio-gray)',
                      }}
                      aria-hidden="true"
                    />
                    {isConnected ? 'Live' : 'Waiting for Sync'}
                  </span>
                </div>

                <h3 className="text-[14.5px] font-semibold text-heading">
                  Sync Your LinkedIn Account
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Pulls your connected LinkedIn identity and recent inbox threads so Automatic
                  Reach-Out can detect replies and run safely.
                </p>

                <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/50 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">LinkedIn Profile</span>
                    <span className="font-semibold text-heading">
                      {status?.account?.account_name || 'Not synced yet'}
                    </span>
                  </div>
                  {status?.account?.headline ? (
                    <p className="truncate text-[11px] text-muted-foreground">
                      {status.account.headline}
                    </p>
                  ) : null}
                  <div className="flex items-center justify-between border-t border-border pt-2">
                    <span className="text-muted-foreground">Last Inbox Sync</span>
                    <span className="font-mono text-[11px] tabular-nums text-foreground">
                      {formatRelativeTime(status?.account?.last_inbox_sync_at)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Today&apos;s Activity</span>
                    <span className="font-mono text-[11px] tabular-nums text-foreground">
                      {invitesToday}/{inviteLimit} invites · {dmsToday}/{dmLimit} messages
                    </span>
                  </div>
                </div>
              </div>

              <Button
                size="sm"
                variant="primary"
                loading={testSyncMutation.isPending}
                onClick={() => void handleSyncLinkedInNow()}
                className="w-full"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Sync LinkedIn Now
              </Button>
            </section>
          </div>

          {/* Daily Pacing & Account Safety Controls + Live Safety Meter */}
          <section className="studio-panel space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Sliders className="size-4 text-primary" aria-hidden="true" />
                <div>
                  <h3 className="text-[14px] font-semibold text-heading">
                    Daily Pacing &amp; Account Safety
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Keep your LinkedIn account healthy with natural daily limits and quiet hours.
                  </p>
                </div>
              </div>
              <div className="inline-flex h-7 items-center gap-2.5 rounded-[6px] border border-border bg-surface-subtle/60 px-3 text-xs">
                <span className="font-medium text-heading">
                  {isPaused ? 'Sending Paused' : 'Sending Active'}
                </span>
                <Switch
                  aria-label="Pause or resume all LinkedIn sending"
                  checked={!isPaused}
                  onCheckedChange={(active) =>
                    void policyMutation
                      .mutateAsync({ paused: !active })
                      .then(() =>
                        toast.success({
                          title: active ? 'LinkedIn sending resumed' : 'LinkedIn sending paused',
                        }),
                      )
                  }
                />
              </div>
            </div>

            {/* Crisp Safety Meter Bar */}
            <div className="grid gap-3 rounded-[8px] border border-border bg-surface-subtle/40 p-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-heading">Today&apos;s Invite Safety Meter</span>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {invitesToday}/{inviteLimit} ({invitePct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-border">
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
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-heading">Today&apos;s Message Safety Meter</span>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {dmsToday}/{dmLimit} ({dmPct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-border">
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

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/35 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <Label htmlFor="pacing-invites" className="font-semibold text-heading">
                    Daily Connect Requests
                  </Label>
                  <span className="font-mono font-semibold tabular-nums text-primary">
                    {dailyInviteCap} / day
                  </span>
                </div>
                <input
                  id="pacing-invites"
                  type="range"
                  min={5}
                  max={50}
                  value={dailyInviteCap}
                  onChange={(e) => setDailyInviteCap(Number(e.target.value))}
                  className="w-full accent-primary"
                />
                <p className="text-[11px] text-muted-foreground">Recommended: 15 to 25 per day</p>
              </div>

              <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/35 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <Label htmlFor="pacing-dms" className="font-semibold text-heading">
                    Daily Direct Messages
                  </Label>
                  <span className="font-mono font-semibold tabular-nums text-primary">
                    {dailyDmCap} / day
                  </span>
                </div>
                <input
                  id="pacing-dms"
                  type="range"
                  min={5}
                  max={100}
                  value={dailyDmCap}
                  onChange={(e) => setDailyDmCap(Number(e.target.value))}
                  className="w-full accent-primary"
                />
                <p className="text-[11px] text-muted-foreground">Recommended: 30 to 50 per day</p>
              </div>

              <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/35 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <Label htmlFor="pacing-gap" className="font-semibold text-heading">
                    Pause Between Actions
                  </Label>
                  <span className="font-mono font-semibold tabular-nums text-primary">
                    {minGapSec}s
                  </span>
                </div>
                <input
                  id="pacing-gap"
                  type="range"
                  min={30}
                  max={300}
                  step={15}
                  value={minGapSec}
                  onChange={(e) => setMinGapSec(Number(e.target.value))}
                  className="w-full accent-primary"
                />
                <p className="text-[11px] text-muted-foreground">
                  Spaces out sends naturally in Chrome
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <Switch
                  aria-label="Enable quiet hours"
                  checked={quietHoursEnabled}
                  onCheckedChange={setQuietHoursEnabled}
                />
                <span className="font-semibold text-heading">Quiet hours (UTC)</span>
                {quietHoursEnabled ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      aria-label="Quiet hours start UTC"
                      type="number"
                      min={0}
                      max={23}
                      value={quietStartUtc}
                      onChange={(e) =>
                        setQuietStartUtc(Math.max(0, Math.min(23, Number(e.target.value) || 0)))
                      }
                      className="h-8 w-16 rounded-[6px] text-center font-mono text-xs"
                    />
                    <span className="text-muted-foreground">to</span>
                    <Input
                      aria-label="Quiet hours end UTC"
                      type="number"
                      min={0}
                      max={23}
                      value={quietEndUtc}
                      onChange={(e) =>
                        setQuietEndUtc(Math.max(0, Math.min(23, Number(e.target.value) || 0)))
                      }
                      className="h-8 w-16 rounded-[6px] text-center font-mono text-xs"
                    />
                  </div>
                ) : (
                  <span className="text-muted-foreground">Send anytime during your day</span>
                )}
              </div>

              <Button
                size="sm"
                variant="primary"
                loading={policyMutation.isPending}
                onClick={() => void handleSavePacing()}
              >
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                Save Pacing
              </Button>
            </div>
          </section>

          {/* Collapsible Recent Sync Activity */}
          <section className="studio-panel overflow-hidden">
            <button
              type="button"
              onClick={() => setActivityLogOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-subtle/40"
            >
              <div className="flex items-center gap-2.5">
                <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
                <div>
                  <p className="text-[13.5px] font-semibold text-heading">
                    Recent LinkedIn Activity ({jobs.length})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Live delivery queue and history handled by Elephant LinkedIn Sync
                  </p>
                </div>
              </div>
              {activityLogOpen ? (
                <ChevronUp className="size-4 text-muted-foreground" aria-hidden="true" />
              ) : (
                <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
              )}
            </button>

            {activityLogOpen ? (
              <div className="divide-y divide-divider border-t border-border">
                {jobs.length === 0 ? (
                  <p className="p-5 text-center text-xs text-muted-foreground">
                    No LinkedIn actions queued yet.
                  </p>
                ) : (
                  jobs.slice(0, 20).map((job) => (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs transition-colors hover:bg-surface-subtle/35"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-heading">
                            {friendlyJobLabel(job)}
                          </span>
                          <DeliveryPill status={job.status} isFallback={job.is_fallback} />
                        </div>
                        {job.error_detail ? (
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {job.error_detail}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                          {formatRelativeTime(job.updated_at)}
                        </span>
                        {job.status === 'failed' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={retryJobMutation.isPending}
                            onClick={() =>
                              void retryJobMutation
                                .mutateAsync(job.id)
                                .then(() => toast.success({ title: 'Re-queued action' }))
                            }
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            Retry
                          </Button>
                        ) : null}
                        {job.status === 'queued' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={withdrawJobMutation.isPending}
                            onClick={() =>
                              void withdrawJobMutation
                                .mutateAsync(job.id)
                                .then(() => toast.success({ title: 'Cancelled queued action' }))
                            }
                          >
                            <XCircle className="size-3.5" aria-hidden="true" />
                            Cancel
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* MODAL: + NEW SEQUENCE                                               */}
      {/* =================================================================== */}
      <Dialog open={newModalOpen} onOpenChange={setNewModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Automatic Reach-Out Sequence</DialogTitle>
            <DialogDescription>
              Starts with a ready-to-edit 3-step sequence (Connect or Message, Video / Landing Page,
              and Booking Follow-up).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-seq-name" className="text-xs">
                Sequence Name
              </Label>
              <Input
                id="new-seq-name"
                placeholder="e.g. Series A SaaS Founders: Connect → Walkthrough → Call"
                value={newSeqName}
                onChange={(e) => setNewSeqName(e.target.value)}
                className="h-9 rounded-[6px]"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="new-seq-persona" className="text-xs">
                Target Audience
              </Label>
              <Input
                id="new-seq-persona"
                placeholder="Founders, CTOs & VPs Sales"
                value={newSeqPersona}
                onChange={(e) => setNewSeqPersona(e.target.value)}
                className="h-9 rounded-[6px]"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Sending Mode</Label>
                <div className="studio-seg grid w-full grid-cols-2" role="group" aria-label="New sequence sending mode">
                  <button
                    type="button"
                    data-active={newSeqMode === 'autopilot' ? 'true' : 'false'}
                    onClick={() => setNewSeqMode('autopilot')}
                    className="studio-seg-btn justify-center"
                  >
                    Autopilot
                  </button>
                  <button
                    type="button"
                    data-active={newSeqMode === 'review_first' ? 'true' : 'false'}
                    onClick={() => setNewSeqMode('review_first')}
                    className="studio-seg-btn justify-center"
                  >
                    Review First
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-seq-cap" className="text-xs">
                  Daily New Prospects
                </Label>
                <Input
                  id="new-seq-cap"
                  type="number"
                  min={1}
                  max={100}
                  value={newSeqDailyCap}
                  onChange={(e) => setNewSeqDailyCap(e.target.value)}
                  className="h-9 rounded-[6px]"
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setNewModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createCampaignMutation.isPending}
              onClick={() => void handleCreateSequence()}
            >
              <Plus className="size-4" aria-hidden="true" />
              Create Sequence
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
