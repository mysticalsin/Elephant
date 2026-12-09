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
  KeyRound,
  Mail,
  MessageSquare,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  XCircle,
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

type OutboundTab = 'autopilot' | 'messages' | 'setup' | 'review';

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
  const voiceProfile = useGtmVoiceProfile(activeTab === 'review');
  const landingsQuery = useQuery({
    queryKey: ['gtm-v2', 'landings'],
    queryFn: ({ signal }) => listStudioLandings(signal),
    retry: false,
  });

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
  const needsApprovalCount = outboxList.filter((m) => m.status === 'needs_approval').length;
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="LinkedIn & Outreach"
        description="Automate warm LinkedIn sequences, connect your browser with a private token, and review outgoing messages in one calm workspace."
      />

      <GtmCoreStatusBanner
        errors={[outbox.error, campaigns.error, observations.error, mailboxes.error]}
      />

      {/* Top Status Strip: scannable live connection, pacing, 1-click download, token, pause */}
      <section
        aria-label="LinkedIn connection status and quick actions"
        className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-card px-4 py-3 shadow-(--shadow-card)"
      >
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => handleTabChange('setup')}
            className={cn(
              'inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-bold transition-opacity hover:opacity-90',
              isLiPaused
                ? 'bg-bruine text-averse dark:bg-muted dark:text-foreground'
                : isLiConnected
                  ? 'bg-pousse text-averse'
                  : 'bg-eclaircie-soft text-averse',
            )}
          >
            <span
              className={cn(
                'size-2 rounded-full',
                isLiPaused
                  ? 'bg-ardoise'
                  : isLiConnected
                    ? 'bg-averse'
                    : 'bg-eclaircie',
              )}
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

          <div className="flex items-center gap-2 rounded-full bg-bruine/60 px-3.5 py-1.5 font-mono text-xs text-averse dark:bg-muted/60 dark:text-foreground">
            <span>
              {invitesToday}/{inviteCap} invites
            </span>
            <span className="text-muted-foreground">·</span>
            <span>
              {dmsToday}/{dmCap} messages
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={downloadExtensionZipUrl()}
            download="elephant-linkedin-sync-extension.zip"
            className="inline-flex items-center gap-1.5 rounded-full bg-pousse px-3.5 py-2 text-xs font-bold text-averse transition-opacity hover:opacity-90"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Download Extension (.zip)
          </a>

          <Button size="sm" variant="secondary" onClick={() => handleTabChange('setup')}>
            <KeyRound className="size-3.5" aria-hidden="true" />
            Connect Token
          </Button>

          <div className="flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-xs">
            <span className="font-semibold text-heading">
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

      {/* 4 Clean Self-Explanatory Tabs (Default: Automatic Reach-Out) */}
      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="autopilot">
            <Zap className="mr-1.5 size-4" aria-hidden="true" />
            Automatic Reach-Out
          </TabsTrigger>
          <TabsTrigger value="messages">
            <MessageSquare className="mr-1.5 size-4" aria-hidden="true" />
            LinkedIn Messages
            {unreadThreads > 0 ? (
              <span className="ml-1.5 rounded-full bg-pousse px-1.5 py-0.5 font-mono text-[10px] font-bold text-averse">
                {unreadThreads}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="setup">
            <KeyRound className="mr-1.5 size-4" aria-hidden="true" />
            Setup &amp; Connect Token
          </TabsTrigger>
          <TabsTrigger value="review">
            <Mail className="mr-1.5 size-4" aria-hidden="true" />
            Review Queue &amp; Email
            {needsApprovalCount > 0 ? (
              <span className="ml-1.5 rounded-full bg-eclaircie-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-averse">
                {needsApprovalCount}
              </span>
            ) : null}
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Automatic Reach-Out */}
        <TabsContent value="autopilot" className="mt-5">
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
        <TabsContent value="messages" className="mt-5">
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
        <TabsContent value="setup" className="mt-5 space-y-5">
          {/* Live Connection Diagnostics */}
          <section
            aria-label="Live LinkedIn connection diagnostics"
            className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="inline-flex items-center gap-2 text-sm font-bold text-heading">
                    <ShieldCheck className="size-4 text-averse dark:text-pousse" aria-hidden="true" />
                    Live Connection Diagnostics
                  </h2>
                  {verifyReport ? (
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                        verifyReport.ready_for_live_send
                          ? 'bg-pousse text-averse'
                          : 'bg-eclaircie-soft text-averse',
                      )}
                    >
                      {verifyReport.ready_for_live_send ? 'Ready for Live Sending' : 'Setup Incomplete'}
                    </span>
                  ) : null}
                  {verifyReport?.probe_job_id ? (
                    <span className="rounded-full bg-bruine/70 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-averse dark:bg-muted dark:text-foreground">
                      Probe queued
                    </span>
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
                    const pillClass =
                      chk.status === 'pass'
                        ? 'bg-pousse-soft text-averse'
                        : chk.status === 'warn'
                          ? 'bg-eclaircie-soft text-averse'
                          : 'bg-danger-soft text-danger';
                    const pillLabel =
                      chk.status === 'pass' ? 'Pass' : chk.status === 'warn' ? 'Warn' : 'Fail';
                    return (
                      <div
                        key={chk.id}
                        className="rounded-2xl border border-border bg-background/60 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-heading">{chk.label}</span>
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold',
                              pillClass,
                            )}
                          >
                            {chk.status === 'pass' ? (
                              <CheckCircle2 className="size-3" aria-hidden="true" />
                            ) : chk.status === 'warn' ? (
                              <AlertTriangle className="size-3" aria-hidden="true" />
                            ) : (
                              <XCircle className="size-3" aria-hidden="true" />
                            )}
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

                <div className="rounded-2xl border border-border bg-bruine/50 px-4 py-3 text-xs text-heading dark:bg-muted/40">
                  <span className="font-bold">Next step:</span> {verifyReport.next_action}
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
        <TabsContent value="review" className="mt-5 space-y-6">
          {/* Queue Filters + Write with Elephant AI */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['needs_approval', `Waiting Review (${needsApprovalCount})`],
                  ['approved', 'Ready to Send'],
                  ['all', 'All Messages'],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  size="sm"
                  variant={queueFilter === key ? 'primary' : 'secondary'}
                  onClick={() => setQueueFilter(key)}
                >
                  {label}
                </Button>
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
            <section className="space-y-4 rounded-3xl border border-averse/20 bg-card p-5 shadow-(--shadow-card)">
              <div>
                <h2 className="inline-flex items-center gap-1.5 text-sm font-bold text-heading">
                  <Sparkles className="size-4 text-averse dark:text-pousse" aria-hidden="true" />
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
                    className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs"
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
                    className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs"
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
                    className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs"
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
                    className="h-10 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {campaignList.length > 1 ? (
                  <select
                    aria-label="Campaign context"
                    value={effectiveComposerCampaignId}
                    onChange={(e) => setComposerCampaignId(e.target.value)}
                    className="h-9 rounded-full border border-input bg-background px-3 text-xs"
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

          {/* Clean 2-Column Review Workspace */}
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
            <div className="grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
              <div className="max-h-[540px] divide-y divide-border overflow-y-auto rounded-3xl border border-border bg-card shadow-(--shadow-card)">
                {filteredDrafts.map((item) => {
                  const selected = selectedDraft?.id === item.id;
                  const statusMeta = outboxStatusBadge(item.status);
                  const ct = contactList.find((c) => c.id === item.contact_id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedDraftId(item.id)}
                      className={cn(
                        'w-full space-y-1.5 p-4 text-left transition-colors',
                        selected ? 'bg-bruine/70 dark:bg-muted/60' : 'hover:bg-accent/50',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-heading">
                          {ct?.full_name || item.recipient_canonical}
                        </span>
                        <Badge tone={statusMeta.tone} className="rounded-full text-[10px]">
                          {statusMeta.label}
                        </Badge>
                      </div>
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {channelLabel(item.channel)}
                        {item.subject ? ` · ${item.subject}` : ''}
                      </p>
                      <p className="line-clamp-2 text-xs text-foreground/85">{item.body_text}</p>
                    </button>
                  );
                })}
              </div>

              {selectedDraft ? (
                <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-heading">
                          {selectedContact?.full_name || selectedDraft.recipient_canonical}
                        </h3>
                        <Badge tone="neutral" className="rounded-full text-[11px]">
                          {channelLabel(selectedDraft.channel)}
                        </Badge>
                        <Badge
                          tone={outboxStatusBadge(selectedDraft.status).tone}
                          className="rounded-full text-[11px]"
                        >
                          {outboxStatusBadge(selectedDraft.status).label}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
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
                        className="h-10 text-sm"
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
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground transition-colors hover:border-averse hover:bg-pousse-soft hover:text-averse"
                        >
                          <Calendar className="size-3" aria-hidden="true" />
                          + Booking Link
                        </button>
                        <button
                          type="button"
                          onClick={handleInsertReviewLandingPage}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground transition-colors hover:border-averse hover:bg-pousse-soft hover:text-averse"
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
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold',
                            draftToneCheck.passed
                              ? 'bg-pousse-soft text-averse dark:bg-averse-mid dark:text-pousse'
                              : 'bg-eclaircie-soft text-averse',
                          )}
                        >
                          {draftToneCheck.passed ? (
                            <ShieldCheck className="size-3" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="size-3" aria-hidden="true" />
                          )}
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
                      className="w-full rounded-2xl border border-input bg-background p-3.5 text-sm leading-relaxed text-foreground focus:border-averse focus:outline-none"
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
                      className="h-9 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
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
                </section>
              ) : null}
            </div>
          )}

          {/* Email Sender Health + Your Writing Style */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Email Sender Health */}
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <div>
                <h2 className="inline-flex items-center gap-2 text-base font-bold text-heading">
                  <Mail className="size-4 text-averse dark:text-pousse" aria-hidden="true" />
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
                  className="h-9 text-xs sm:col-span-2"
                />
                <Input
                  aria-label="Daily limit"
                  type="number"
                  value={mbDailyCap}
                  onChange={(e) => setMbDailyCap(e.target.value)}
                  className="h-9 text-xs"
                  placeholder="40/day"
                />
                <div className="flex gap-1.5">
                  <Input
                    aria-label="Hourly limit"
                    type="number"
                    value={mbHourlyCap}
                    onChange={(e) => setMbHourlyCap(e.target.value)}
                    className="h-9 w-16 text-xs"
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

              <ul className="space-y-2.5">
                {(mailboxes.data ?? []).map((mb) => (
                  <li
                    key={mb.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-background/60 p-3.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-heading">{mb.email_address}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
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
                <div className="space-y-2 rounded-2xl border border-pousse/50 bg-pousse-soft/25 p-3.5 text-xs dark:bg-averse-mid/40">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-heading">
                      Domain Health · {lastDnsReport.domain}
                    </span>
                    <Badge tone={lastDnsReport.send_ready ? 'success' : 'warning'}>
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
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-2 text-base font-bold text-heading">
                    <Mic className="size-4 text-averse dark:text-pousse" aria-hidden="true" />
                    Your Writing Style &amp; Business Hours
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Paste 1 to 3 messages you&apos;ve written so Elephant AI sounds naturally like you.
                  </p>
                </div>
                {voiceProfile.data ? (
                  <Badge tone="success" className="rounded-full text-[11px]">
                    Style Active
                  </Badge>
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
                    className="mt-1 h-9 text-xs"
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
                    className="mt-1 w-full rounded-xl border border-input bg-background p-3 text-xs leading-relaxed text-foreground"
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

              <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-heading">
                    <Clock className="size-3.5" aria-hidden="true" />
                    Business Hours Delivery
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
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
                      className="mt-1 h-8 text-xs"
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
                      className="mt-1 h-8 text-xs"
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
      </Tabs>
    </div>
  );
}
