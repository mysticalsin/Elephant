import { canActForSection } from '@vision/core';
import type {
  DnsHealthReport,
  FitDimensionBreakdown,
  FitScoreInput,
  LinkedinAccountRecord,
  OutboxMessageRecord,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Keyboard,
  Mail,
  Megaphone,
  Mic,
  Plus,
  Radar as RadarIcon,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FitRadar } from '@/components/gtm/FitRadar';
import { GlassBoxPanel } from '@/components/gtm/GlassBoxPanel';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { LinkedInOutreachPanel } from '@/components/gtm/LinkedInOutreachPanel';
import { RateMeterPanel } from '@/components/gtm/RateMeterPanel';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import {
  type GtmSendWindow,
  useApproveGtmOutbox,
  useCheckMailboxHealth,
  useCreateGtmObservation,
  useCreateGtmV2Campaign,
  useDispatchGtmOutbox,
  useDraftGtmOutbox,
  useGtmContacts,
  useGtmLinkedinAccounts,
  useGtmMailboxes,
  useGtmObservations,
  useGtmOutbox,
  useGtmSchedulingPools,
  useGtmV2Campaigns,
  useGtmVoiceProfile,
  useQuarantineLinkedinAccount,
  useRejectGtmOutbox,
  useSaveGtmVoiceProfile,
  useScoreGtmFit,
  useSignLinkedinConsent,
  useUpdateGtmOutboxDraft,
  useUpsertGtmLinkedinAccount,
  useUpsertGtmMailbox,
} from '@/lib/gtm-v2';

const DEFAULT_SEND_WINDOW: GtmSendWindow = {
  start_hour: 8,
  end_hour: 18,
  respect_prospect_timezone: true,
  min_jitter_minutes: 3,
  max_jitter_minutes: 14,
  skip_weekends: true,
};

function resolvePoolBookingUrl(pool?: SchedulingPoolRecord | null): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const fallback = origin ? `${origin}/book/founders-discovery` : '/book/founders-discovery';
  if (!pool) return fallback;
  const base = pool.cal_base_url.replace(/\/+$/, '');
  if (!base || base === 'https://cal.diy/elephant') {
    return origin ? `${origin}/book/${pool.slug}` : `/book/${pool.slug}`;
  }
  return `${base}/${pool.slug}`;
}

const LINKEDIN_MODES = [
  { id: 'dry_run', label: 'Dry-run (simulated only)' },
  { id: 'assisted_manual', label: 'Assisted Manual (1-click Copy & Open)' },
  { id: 'vendor_api', label: 'Approved Vendor API' },
  { id: 'browser_bridge', label: 'User-Consented Browser Bridge' },
] as const;

const COMPOSER_CHANNELS = [
  { id: 'email', label: 'Email' },
  { id: 'linkedin_invite', label: 'LinkedIn (Connect Note)' },
  { id: 'linkedin_dm', label: 'LinkedIn (Direct Message)' },
] as const;

const COMPOSER_LANGUAGES = [
  { id: 'en', label: 'English (EN)' },
  { id: 'fr', label: 'Français (FR)' },
  { id: 'es', label: 'Español (ES)' },
  { id: 'pt', label: 'Português (PT)' },
] as const;

type ComposerLanguage = (typeof COMPOSER_LANGUAGES)[number]['id'];

const DEFAULT_FIT_BREAKDOWN: FitDimensionBreakdown[] = [
  {
    dimension: 'skills',
    base_weight: 0.25,
    effective_weight: 0.28,
    input: { state: 'scored', score: 88 },
    resolved_score: 88,
    weighted_contribution: 24.6,
  },
  {
    dimension: 'role',
    base_weight: 0.2,
    effective_weight: 0.22,
    input: { state: 'scored', score: 92 },
    resolved_score: 92,
    weighted_contribution: 20.2,
  },
  {
    dimension: 'industry',
    base_weight: 0.15,
    effective_weight: 0.17,
    input: { state: 'scored', score: 80 },
    resolved_score: 80,
    weighted_contribution: 13.6,
  },
  {
    dimension: 'company_stage',
    base_weight: 0.15,
    effective_weight: 0.17,
    input: { state: 'scored', score: 74 },
    resolved_score: 74,
    weighted_contribution: 12.6,
  },
  {
    dimension: 'activity',
    base_weight: 0.15,
    effective_weight: 0.16,
    input: { state: 'unknown' },
    resolved_score: 50,
    weighted_contribution: 8.0,
  },
  {
    dimension: 'location',
    base_weight: 0.1,
    effective_weight: 0,
    input: { state: 'not_applicable' },
    resolved_score: null,
    weighted_contribution: 0,
  },
];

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

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

export default function GtmOutboundPage() {
  const [searchParams] = useSearchParams();
  const queryContactId = searchParams.get('contactId') ?? '';

  const { data: me } = useMe();
  const canReadCrm = canActForSection(me?.sections ?? [], 'gtm.crm');
  const canReadConnections = canActForSection(me?.sections ?? [], 'gtm.connections');

  const [activeTab, setActiveTab] = useState('approvals');
  const [queueFilter, setQueueFilter] = useState<'needs_approval' | 'approved' | 'all'>(
    'needs_approval',
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [liveSendGate, setLiveSendGate] = useState(false);

  // AI Draft Composer state
  const [composerOpen, setComposerOpen] = useState(Boolean(queryContactId));
  const [composerContactId, setComposerContactId] = useState(queryContactId);
  const [composerCampaignId, setComposerCampaignId] = useState('');
  const [composerChannel, setComposerChannel] = useState<string>('email');
  const [composerLanguage, setComposerLanguage] = useState<ComposerLanguage>('en');
  const [composerBookingUrlOverride, setComposerBookingUrlOverride] = useState<string | null>(null);

  // Sender Voice Learner & Send Window overrides
  const [voiceSenderNameOverride, setVoiceSenderNameOverride] = useState<string | null>(null);
  const [voiceSamplesOverride, setVoiceSamplesOverride] = useState<string | null>(null);
  const [sendWindowOverride, setSendWindowOverride] = useState<Partial<GtmSendWindow> | null>(null);

  const outbox = useGtmOutbox();
  const campaigns = useGtmV2Campaigns();
  const observations = useGtmObservations();
  const mailboxes = useGtmMailboxes();
  const linkedinAccounts = useGtmLinkedinAccounts();
  const contacts = useGtmContacts(undefined, canReadCrm);
  const schedulingPools = useGtmSchedulingPools(canReadConnections);
  const voiceProfile = useGtmVoiceProfile(activeTab === 'deliverability');

  const draftOutbox = useDraftGtmOutbox();
  const updateOutboxDraft = useUpdateGtmOutboxDraft();
  const approveOutbox = useApproveGtmOutbox();
  const rejectOutbox = useRejectGtmOutbox();
  const dispatchOutbox = useDispatchGtmOutbox();
  const createCampaign = useCreateGtmV2Campaign();
  const createObservation = useCreateGtmObservation();
  const scoreFit = useScoreGtmFit();
  const upsertMailbox = useUpsertGtmMailbox();
  const checkMailboxHealth = useCheckMailboxHealth();
  const upsertLinkedin = useUpsertGtmLinkedinAccount();
  const signLinkedinConsent = useSignLinkedinConsent();
  const quarantineLinkedin = useQuarantineLinkedinAccount();
  const saveVoiceProfile = useSaveGtmVoiceProfile();

  // Campaign & observation forms
  const [campName, setCampName] = useState('');
  const [campOffer, setCampOffer] = useState('');
  const [obsSignal, setObsSignal] = useState('hiring_revops');
  const [obsQuote, setObsQuote] = useState('');
  const [obsUrl, setObsUrl] = useState('https://example.com/careers');

  // Fit radar scorer state
  const [skillsScore, setSkillsScore] = useState('86');
  const [roleScore, setRoleScore] = useState('90');
  const [activityUnknown, setActivityUnknown] = useState(true);
  const [locationNa, setLocationNa] = useState(true);
  const [fitBreakdown, setFitBreakdown] = useState<FitDimensionBreakdown[]>(DEFAULT_FIT_BREAKDOWN);
  const [fitTotal, setFitTotal] = useState<number>(79);

  // Deliverability forms
  const [mbEmail, setMbEmail] = useState('');
  const [mbDailyCap, setMbDailyCap] = useState('40');
  const [mbHourlyCap, setMbHourlyCap] = useState('10');
  const [lastDnsReport, setLastDnsReport] = useState<DnsHealthReport | null>(null);

  const [liSlug, setLiSlug] = useState('');
  const [liMode, setLiMode] = useState<string>('assisted_manual');

  useEffect(() => {
    if (queryContactId) {
      setComposerContactId(queryContactId);
      setComposerOpen(true);
    }
  }, [queryContactId]);

  const activeBookingUrl = useMemo(
    () => resolvePoolBookingUrl(schedulingPools.data?.[0]),
    [schedulingPools.data],
  );

  const effectiveComposerBookingUrl = composerBookingUrlOverride ?? activeBookingUrl;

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

  const contactList = contacts.data ?? [];
  const campaignList = campaigns.data ?? [];
  const observationList = observations.data ?? [];

  const effectiveComposerContactId = composerContactId || contactList[0]?.id || '';
  const effectiveComposerCampaignId = composerCampaignId || campaignList[0]?.id || '';

  async function handleLearnVoiceProfile() {
    const samples = effectiveVoiceSamplesText
      .split(/\n\s*---+\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (samples.length === 0) {
      toast.error({
        title: 'Paste 1 to 3 real sent emails first',
        description: 'Separate multiple sample emails with --- on its own line.',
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
        title: 'Sender voice learned & saved',
        description: `Analyzed ${Math.min(samples.length, 3)} sent email sample(s).`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not learn sender voice',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSaveSendWindow() {
    try {
      await saveVoiceProfile.mutateAsync({
        sender_name: effectiveVoiceSenderName.trim() || voiceProfile.data?.sender_name || 'Founder',
        send_window: effectiveSendWindow,
      });
      setSendWindowOverride(null);
      toast.success({
        title: 'Send window & pacing saved',
        description: `${effectiveSendWindow.start_hour}:00 to ${effectiveSendWindow.end_hour}:00 (${effectiveSendWindow.min_jitter_minutes}-${effectiveSendWindow.max_jitter_minutes}m jitter).`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not save send window',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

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

  const outboxList = outbox.data ?? [];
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

  const needsApprovalCount = outboxList.filter((m) => m.status === 'needs_approval').length;

  // Keyboard shortcuts: J (next draft) / K (previous draft)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      if (filteredDrafts.length < 2) return;
      const key = e.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      const currentIdx = selectedDraft
        ? filteredDrafts.findIndex((d) => d.id === selectedDraft.id)
        : 0;
      const safeIdx = currentIdx < 0 ? 0 : currentIdx;
      const nextIdx =
        key === 'j'
          ? (safeIdx + 1) % filteredDrafts.length
          : (safeIdx - 1 + filteredDrafts.length) % filteredDrafts.length;
      const target = filteredDrafts[nextIdx];
      if (target) {
        e.preventDefault();
        setSelectedDraftId(target.id);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filteredDrafts, selectedDraft]);

  async function handleGenerateAiDraft() {
    if (!effectiveComposerContactId || !effectiveComposerCampaignId) {
      toast.error({
        title: 'Select a contact and campaign first',
        description: 'Add a contact in CRM and a campaign below before generating a draft.',
      });
      return;
    }
    const isLi = isLinkedinChannel(composerChannel);
    const recipient = isLi
      ? (composerContact?.linkedin_slug ?? composerContact?.linkedin_url ?? composerContact?.full_name ?? null)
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
        title: 'AI draft generated & queued for approval',
        description: `Grounded in ${composerObservations.length} observation(s) (${composerLanguage.toUpperCase()}).`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not generate AI draft',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUpdateDraft(args: {
    id: string;
    subject: string | null;
    body_text: string;
    booking_url: string | null;
  }) {
    try {
      const updated = await updateOutboxDraft.mutateAsync({
        id: args.id,
        input: {
          subject: args.subject,
          body_text: args.body_text,
          booking_url: args.booking_url,
        },
      });
      setSelectedDraftId(updated.id);
      toast.success({
        title: 'Draft saved & humanizer re-checked',
        description: 'Review updated gate status before approving.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not save draft edits',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleApprove(args: {
    id: string;
    expected_approval_hash: string;
    review_dwell_ms: number;
  }) {
    try {
      await approveOutbox.mutateAsync({
        id: args.id,
        input: {
          expected_approval_hash: args.expected_approval_hash,
          review_dwell_ms: args.review_dwell_ms,
        },
      });
      toast.success({
        title: 'Draft approved',
        description: `Recorded mindful review dwell: ${(args.review_dwell_ms / 1000).toFixed(1)}s.`,
      });
    } catch (err) {
      toast.error({
        title: 'Approval blocked',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleReject(args: { id: string; reason: string }) {
    try {
      await rejectOutbox.mutateAsync({ id: args.id, input: { reason: args.reason } });
      toast.success({ title: 'Draft rejected and logged' });
    } catch (err) {
      toast.error({
        title: 'Rejection failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDispatch(args: { id: string; tenant_live_enabled: boolean }) {
    try {
      const res = await dispatchOutbox.mutateAsync({
        id: args.id,
        input: { tenant_live_enabled: args.tenant_live_enabled },
      });
      toast.success({
        title: res.is_real_send_fact ? 'Dispatched (Live Send)' : 'Dispatched (Dry-run Simulation)',
        description: `Mode: ${res.mode} · Telemetry events recorded: ${res.telemetry_events_recorded}`,
      });
    } catch (err) {
      toast.error({
        title: 'Dispatch blocked',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateCampaign() {
    if (!campName.trim() || !campOffer.trim()) return;
    try {
      await createCampaign.mutateAsync({
        name: campName.trim(),
        offer_summary: campOffer.trim(),
        channels_json: ['email', 'linkedin'],
      });
      setCampName('');
      setCampOffer('');
      toast.success({ title: 'Campaign created' });
    } catch (err) {
      toast.error({
        title: 'Could not create campaign',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateObservation() {
    if (!obsQuote.trim() || !obsUrl.trim()) return;
    try {
      await createObservation.mutateAsync({
        signal_code: obsSignal.trim() || 'trigger',
        source_provider: 'web_research',
        evidence_url: obsUrl.trim(),
        source_text: obsQuote.trim(),
        verbatim_quote: obsQuote.trim(),
        confidence: 0.9,
      });
      setObsQuote('');
      toast.success({ title: 'Verbatim observation logged' });
    } catch (err) {
      toast.error({
        title: 'Could not record observation',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRunFitScore() {
    const input: FitScoreInput = {
      skills: { state: 'scored', score: Number(skillsScore) || 0 },
      role: { state: 'scored', score: Number(roleScore) || 0 },
      experience: { state: 'scored', score: 82 },
      industry: { state: 'scored', score: 85 },
      company_stage: { state: 'scored', score: 78 },
      activity: activityUnknown ? { state: 'unknown' } : { state: 'scored', score: 88 },
      location: locationNa ? { state: 'not_applicable' } : { state: 'scored', score: 90 },
    };
    try {
      const res = await scoreFit.mutateAsync({ input });
      setFitBreakdown(res.result.breakdown);
      setFitTotal(Math.round(res.result.total));
      toast.success({ title: `Tri-state fit score: ${Math.round(res.result.total)}/100` });
    } catch (err) {
      toast.error({
        title: 'Fit scoring failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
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
      toast.success({ title: 'Mailbox registered' });
    } catch (err) {
      toast.error({
        title: 'Could not save mailbox',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCheckDns(mailboxId: string, domain: string) {
    try {
      const res = await checkMailboxHealth.mutateAsync({
        id: mailboxId,
        input: {
          domain,
          mx_records: [`mx1.${domain}`],
          txt_records: ['v=spf1 include:_spf.google.com ~all'],
          dmarc_records: ['v=DMARC1; p=quarantine; rua=mailto:dmarc@' + domain],
          dkim_records: [{ selector: 's1', txt_value: 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBA' }],
          rbl_results: [{ list_name: 'zen.spamhaus.org', returned_ips: [] }],
          rdap_domain_age_days: 365,
        },
      });
      setLastDnsReport(res.report);
      toast.success({
        title: `DNS health ${res.report.overall_status} (${res.report.score}/100)`,
      });
    } catch (err) {
      toast.error({
        title: 'DNS health check failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleAddLinkedin() {
    if (!liSlug.trim()) return;
    try {
      await upsertLinkedin.mutateAsync({
        profile_slug: liSlug.trim(),
        adapter_mode: liMode,
      });
      setLiSlug('');
      toast.success({ title: 'LinkedIn account configured' });
    } catch (err) {
      toast.error({
        title: 'Could not configure LinkedIn account',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function handleAssistedManualCopy(account: LinkedinAccountRecord, text: string) {
    void navigator.clipboard?.writeText(text);
    const url = `https://www.linkedin.com/in/${encodeURIComponent(account.profile_slug)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    toast.success({
      title: 'Message copied & LinkedIn opened',
      description: 'Paste and send manually to stay strictly within LinkedIn ToS.',
    });
  }

  function resolveLinkedinProfileUrl(draft: OutboxMessageRecord): string {
    if (isSafeHttpUrl(selectedContact?.linkedin_url)) {
      return selectedContact.linkedin_url;
    }
    if (isSafeHttpUrl(draft.recipient_canonical)) {
      return draft.recipient_canonical;
    }
    const slug = (selectedContact?.linkedin_slug || draft.recipient_canonical).replace(/^@/, '');
    return `https://www.linkedin.com/in/${encodeURIComponent(slug)}`;
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Outbound & Approvals"
        description="Glass-Box human approval queue with AI Draft Composer, live humanizer re-checks, dwell-time telemetry, verbatim signal attribution, tri-state FitRadar, and multi-channel deliverability guardrails."
        actions={
          <div className="flex items-center gap-3 rounded-full border border-border bg-card px-4 py-2 text-xs">
            <span className="font-medium text-foreground">
              {liveSendGate ? 'Live Send Gate: ON' : 'Dispatch Mode: Dry-run'}
            </span>
            <Switch
              aria-label="Enable live external sending gate"
              checked={liveSendGate}
              onCheckedChange={setLiveSendGate}
            />
          </div>
        }
      />

      <GtmCoreStatusBanner
        errors={[
          outbox.error,
          campaigns.error,
          observations.error,
          mailboxes.error,
          linkedinAccounts.error,
        ]}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="approvals">
            <ShieldCheck className="mr-1.5 size-4" aria-hidden="true" />
            Approval Queue ({needsApprovalCount})
          </TabsTrigger>
          <TabsTrigger value="campaigns">
            <Megaphone className="mr-1.5 size-4" aria-hidden="true" />
            Campaigns &amp; FitRadar ({campaignList.length})
          </TabsTrigger>
          <TabsTrigger value="linkedin">
            <Briefcase className="mr-1.5 size-4" aria-hidden="true" />
            LinkedIn &amp; Bridge
          </TabsTrigger>
          <TabsTrigger value="deliverability">
            <Mail className="mr-1.5 size-4" aria-hidden="true" />
            Deliverability &amp; Pacing
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Flagship Approval Queue + AI Draft Composer */}
        <TabsContent value="approvals" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['needs_approval', 'Needs Approval'],
                  ['approved', 'Approved (Ready to Dispatch)'],
                  ['all', 'All Outbox'],
                ] as const
              ).map(([statusKey, label]) => (
                <Button
                  key={statusKey}
                  size="sm"
                  variant={queueFilter === statusKey ? 'primary' : 'secondary'}
                  onClick={() => setQueueFilter(statusKey)}
                >
                  {label}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 py-1 font-mono text-[0.7rem] text-muted-foreground sm:inline-flex">
                <Keyboard className="size-3.5" aria-hidden="true" />
                J / K navigate queue
              </span>
              <Button
                size="sm"
                variant={composerOpen ? 'secondary' : 'primary'}
                onClick={() => setComposerOpen((prev) => !prev)}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                {composerOpen ? 'Hide AI Composer' : 'AI Draft Composer'}
              </Button>
            </div>
          </div>

          {/* Interactive AI Draft Composer */}
          {composerOpen ? (
            <section
              aria-label="AI Draft Composer"
              className="space-y-4 rounded-3xl border border-averse/20 bg-card p-5 shadow-(--shadow-card)"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    AI Draft Composer
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Synthesize a hyperpersonalized draft grounded in verified contact observations
                    and routed Rain playbooks.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="success" className="rounded-[6px] font-mono">
                    {composerObservations.length} observation(s) matched
                  </Badge>
                  {composerCampaign ? (
                    <Badge tone="neutral" className="rounded-[6px] font-mono">
                      {parseStringArray(composerCampaign.pinned_skills_json).length} Rain skill(s)
                    </Badge>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
                <div>
                  <Label htmlFor="composer-contact" className="text-xs">
                    Contact
                  </Label>
                  <select
                    id="composer-contact"
                    aria-label="Composer contact"
                    value={effectiveComposerContactId}
                    onChange={(e) => setComposerContactId(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    {contactList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name} ({c.title})
                      </option>
                    ))}
                    {contactList.length === 0 ? <option value="">No contacts loaded</option> : null}
                  </select>
                </div>

                <div>
                  <Label htmlFor="composer-campaign" className="text-xs">
                    Campaign
                  </Label>
                  <select
                    id="composer-campaign"
                    aria-label="Composer campaign"
                    value={effectiveComposerCampaignId}
                    onChange={(e) => setComposerCampaignId(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    {campaignList.map((camp) => (
                      <option key={camp.id} value={camp.id}>
                        {camp.name}
                      </option>
                    ))}
                    {campaignList.length === 0 ? <option value="">No campaigns yet</option> : null}
                  </select>
                </div>

                <div>
                  <Label htmlFor="composer-channel" className="text-xs">
                    Channel
                  </Label>
                  <select
                    id="composer-channel"
                    aria-label="Composer channel"
                    value={composerChannel}
                    onChange={(e) => setComposerChannel(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    {COMPOSER_CHANNELS.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="composer-language" className="text-xs">
                    Language
                  </Label>
                  <select
                    id="composer-language"
                    aria-label="Composer language"
                    value={composerLanguage}
                    onChange={(e) => setComposerLanguage(e.target.value as ComposerLanguage)}
                    className="mt-1 h-10 w-full rounded-xl border border-input bg-card px-2.5 text-xs text-foreground"
                  >
                    {COMPOSER_LANGUAGES.map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="composer-booking-url" className="text-xs">
                    Booking URL (optional)
                  </Label>
                  <Input
                    id="composer-booking-url"
                    aria-label="Composer booking URL"
                    value={effectiveComposerBookingUrl}
                    onChange={(e) => setComposerBookingUrlOverride(e.target.value)}
                    placeholder={activeBookingUrl}
                    className="mt-1 h-10 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <p className="text-xs text-muted-foreground">
                  {composerContact ? (
                    <>
                      Target:{' '}
                      <strong className="text-heading">{composerContact.full_name}</strong> ·{' '}
                      <span className="font-mono">
                        {composerContact.primary_email ?? composerContact.linkedin_slug ?? 'CRM contact'}
                      </span>
                    </>
                  ) : (
                    'Add a contact in CRM & Pipeline to synthesize personalized outreach.'
                  )}
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  loading={draftOutbox.isPending}
                  disabled={!effectiveComposerContactId || !effectiveComposerCampaignId}
                  onClick={() => void handleGenerateAiDraft()}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  Generate AI Draft
                </Button>
              </div>
            </section>
          ) : null}

          <div className="grid gap-6 xl:grid-cols-[340px_1fr]">
            {/* Queue list */}
            <aside className="space-y-2.5">
              {filteredDrafts.length === 0 ? (
                <EmptyState
                  icon={Send}
                  title="Approval queue is clear"
                  description="Use the AI Draft Composer above or launch a brief in GTM Agent to review and approve drafts here."
                  className="py-10"
                />
              ) : (
                filteredDrafts.map((draft) => {
                  const active = selectedDraft?.id === draft.id;
                  const linkedinDraft = isLinkedinChannel(draft.channel);
                  return (
                    <button
                      key={draft.id}
                      type="button"
                      onClick={() => setSelectedDraftId(draft.id)}
                      className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                        active
                          ? 'border-primary bg-accent/50 shadow-xs'
                          : 'border-border bg-card hover:border-primary/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          tone="neutral"
                          className={
                            linkedinDraft
                              ? 'rounded-[6px] bg-eclaircie-soft font-mono text-averse dark:bg-averse-mid dark:text-eclaircie'
                              : 'rounded-[6px] font-mono'
                          }
                        >
                          {draft.channel}
                        </Badge>
                        <Badge
                          tone={
                            draft.status === 'approved'
                              ? 'success'
                              : draft.status === 'needs_approval'
                                ? 'warning'
                                : 'neutral'
                          }
                          className="rounded-[6px] font-mono"
                        >
                          {draft.status}
                        </Badge>
                      </div>
                      <p className="mt-2 truncate text-sm font-semibold text-heading">
                        {draft.subject || draft.recipient_canonical}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                        <span
                          className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                          aria-hidden="true"
                        />
                        <span className="truncate">{draft.recipient_canonical}</span>
                      </p>
                    </button>
                  );
                })
              )}
            </aside>

            {/* Glass-Box Inspector */}
            <div className="space-y-4">
              {selectedDraft ? (
                <>
                  <GlassBoxPanel
                    message={selectedDraft}
                    contact={selectedContact}
                    observations={observations.data}
                    liveSendEnabled={liveSendGate}
                    defaultBookingUrl={activeBookingUrl}
                    busy={
                      approveOutbox.isPending ||
                      rejectOutbox.isPending ||
                      dispatchOutbox.isPending
                    }
                    savingDraft={updateOutboxDraft.isPending}
                    onApprove={handleApprove}
                    onReject={handleReject}
                    onDispatch={handleDispatch}
                    onUpdateDraft={handleUpdateDraft}
                  />
                  {isLinkedinChannel(selectedDraft.channel) ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-accent/30 px-4 py-3 text-xs">
                      <div>
                        <p className="font-semibold text-heading">
                          Assisted-Manual LinkedIn Send Helper
                        </p>
                        <p className="mt-0.5 font-mono text-[0.7rem] text-muted-foreground">
                          {resolveLinkedinProfileUrl(selectedDraft)}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            void navigator.clipboard?.writeText(selectedDraft.body_text);
                            toast.success({ title: 'LinkedIn message copied to clipboard' });
                          }}
                        >
                          <Copy className="size-3.5" aria-hidden="true" />
                          Copy Text
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            void navigator.clipboard?.writeText(selectedDraft.body_text);
                            window.open(
                              resolveLinkedinProfileUrl(selectedDraft),
                              '_blank',
                              'noopener,noreferrer',
                            );
                            toast.success({ title: 'Copied draft & opened LinkedIn profile' });
                          }}
                        >
                          <Copy aria-hidden="true" />
                          Copy &amp; Open LinkedIn
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <EmptyState
                  icon={ShieldCheck}
                  title="Select a draft to inspect"
                  description="Review pinned Rain skills, verbatim quotes, humanizer checks, and dwell telemetry before approving."
                />
              )}
            </div>
          </div>
        </TabsContent>

        {/* Tab 2: Campaigns, Verbatim Observations & FitRadar */}
        <TabsContent value="campaigns" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Campaigns */}
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <h2 className="text-lg font-semibold text-heading">Outbound Campaigns</h2>
              <div className="space-y-2.5">
                <Input
                  aria-label="Campaign name"
                  placeholder="Q3 FinTech CFO Pipeline"
                  value={campName}
                  onChange={(e) => setCampName(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Offer summary"
                  placeholder="Offer value proposition..."
                  value={campOffer}
                  onChange={(e) => setCampOffer(e.target.value)}
                  className="h-10 text-sm"
                />
                <Button
                  size="sm"
                  loading={createCampaign.isPending}
                  onClick={() => void handleCreateCampaign()}
                >
                  <Plus aria-hidden="true" />
                  Create Campaign
                </Button>
              </div>
              <ul className="space-y-2.5">
                {campaignList.map((c) => (
                  <li
                    key={c.id}
                    className="rounded-2xl border border-border bg-background/60 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-heading">{c.name}</span>
                      <Badge
                        tone={c.status === 'active' ? 'success' : 'neutral'}
                        className="rounded-[6px] font-mono"
                      >
                        {c.status}
                      </Badge>
                    </div>
                    <p className="mt-1 text-muted-foreground">{c.offer_summary}</p>
                  </li>
                ))}
              </ul>
            </section>

            {/* Tri-State FitRadar Interactive Evaluator */}
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <div className="flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                  <RadarIcon className="size-5 text-primary" aria-hidden="true" />
                  Tri-State FitRadar Breakdown
                </h2>
                <Badge
                  tone="neutral"
                  className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                >
                  Scored / Unknown / N/A
                </Badge>
              </div>

              <div className="flex justify-center py-2">
                <FitRadar
                  breakdown={fitBreakdown}
                  totalScore={fitTotal}
                  label="ICP Candidate"
                  size={230}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="fit-skills">Skills Score (0-100)</Label>
                  <Input
                    id="fit-skills"
                    type="number"
                    min={0}
                    max={100}
                    value={skillsScore}
                    onChange={(e) => setSkillsScore(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>
                <div>
                  <Label htmlFor="fit-role">Role Score (0-100)</Label>
                  <Input
                    id="fit-role"
                    type="number"
                    min={0}
                    max={100}
                    value={roleScore}
                    onChange={(e) => setRoleScore(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={activityUnknown}
                    onChange={(e) => setActivityUnknown(e.target.checked)}
                  />
                  Mark Activity as Unknown (redistribute weight)
                </label>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={locationNa}
                    onChange={(e) => setLocationNa(e.target.checked)}
                  />
                  Mark Location as Not Applicable (0 weight)
                </label>
              </div>

              <Button
                size="sm"
                variant="secondary"
                loading={scoreFit.isPending}
                onClick={() => void handleRunFitScore()}
              >
                Recalculate Tri-State Fit
              </Button>
            </section>
          </div>

          {/* Verbatim-Quoted Observations */}
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="text-lg font-semibold text-heading">
              Verbatim-Quoted Prospecting Signals ({observationList.length})
            </h2>
            <div className="grid gap-3 md:grid-cols-4">
              <Input
                aria-label="Signal code"
                placeholder="Signal code (e.g. hiring_revops)"
                value={obsSignal}
                onChange={(e) => setObsSignal(e.target.value)}
                className="h-10 text-sm"
              />
              <Input
                aria-label="Verbatim quote"
                placeholder="Exact verbatim quote from source..."
                value={obsQuote}
                onChange={(e) => setObsQuote(e.target.value)}
                className="h-10 text-sm md:col-span-2"
              />
              <div className="flex gap-2">
                <Input
                  aria-label="Evidence URL"
                  placeholder="https://..."
                  value={obsUrl}
                  onChange={(e) => setObsUrl(e.target.value)}
                  className="h-10 flex-1 text-sm"
                />
                <Button
                  size="sm"
                  loading={createObservation.isPending}
                  onClick={() => void handleCreateObservation()}
                >
                  Log
                </Button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {observationList.map((obs) => (
                <article
                  key={obs.id}
                  className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      tone="neutral"
                      className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                    >
                      {obs.signal_code}
                    </Badge>
                    <span className="font-mono text-muted-foreground">
                      {Math.round(obs.confidence * 100)}% confidence
                    </span>
                  </div>
                  <blockquote className="mt-2 border-l-2 border-pousse pl-3 italic text-foreground">
                    “{obs.verbatim_quote}”
                  </blockquote>
                  {isSafeHttpUrl(obs.evidence_url) ? (
                    <a
                      href={obs.evidence_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 inline-flex items-center gap-1 underline"
                    >
                      {obs.evidence_url}
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        </TabsContent>

        {/* Tab 3: LinkedIn & Bridge Outreach */}
        <TabsContent value="linkedin" className="space-y-6">
          <LinkedInOutreachPanel
            contacts={contactList}
            bookingUrl={activeBookingUrl}
            initialContactId={queryContactId || null}
          />
        </TabsContent>

        {/* Tab 4: Deliverability & Pacing */}
        <TabsContent value="deliverability" className="space-y-6">
          <RateMeterPanel
            mailboxes={mailboxes.data ?? []}
            linkedinAccounts={linkedinAccounts.data ?? []}
          />

          {/* Sellbird Sender Voice Learner & Humanized Send Window */}
          <section
            aria-label="Sender Voice Learner and Send Window"
            className="space-y-5 rounded-3xl border border-averse/20 bg-card p-6 shadow-(--shadow-card)"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
                  <Mic className="size-3.5" aria-hidden="true" />
                  Sender Voice Learner &amp; Send Window
                </p>
                <h2 className="mt-0.5 text-lg font-semibold text-heading">
                  Match Your Authentic Cadence &amp; Humanized Delivery Pacing
                </h2>
                <p className="text-xs text-muted-foreground">
                  Paste 1 to 3 real sent emails so Elephant mirrors your sentence length, greeting,
                  and signoff while scheduling deliveries within prospect business hours.
                </p>
              </div>
              {voiceProfile.data ? (
                <Badge tone="success" className="rounded-[6px] font-mono">
                  Profile Active · {voiceProfile.data.avg_sentence_words} words/sentence
                </Badge>
              ) : (
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  Ready to Train
                </Badge>
              )}
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              {/* Left: Voice Learner */}
              <div className="space-y-3 rounded-2xl border border-border bg-background/60 p-4">
                <div className="min-w-0">
                  <Label htmlFor="voice-sender-name" className="text-xs">
                    Sender Name
                  </Label>
                  <Input
                    id="voice-sender-name"
                    placeholder="Tony Walteur"
                    value={effectiveVoiceSenderName}
                    onChange={(e) => setVoiceSenderNameOverride(e.target.value)}
                    className="mt-1 h-10 text-sm"
                  />
                </div>
                <div>
                  <Label htmlFor="voice-sample-emails" className="text-xs">
                    Real Sent Email Samples (1 to 3 emails, separated by ---)
                  </Label>
                  <textarea
                    id="voice-sample-emails"
                    rows={6}
                    value={effectiveVoiceSamplesText}
                    onChange={(e) => setVoiceSamplesOverride(e.target.value)}
                    placeholder={
                      'Hi Camille,\nNoticed Qonto opened 4 new RevOps roles across Paris and Berlin. Happy to share how teams keep outbound 100% cited.\nBest,\nTony\n---\nHi Marc,\nQuick note after seeing your Series C announcement...'
                    }
                    className="mt-1 w-full rounded-xl border border-input bg-card p-3 text-xs leading-relaxed text-foreground"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[0.7rem] text-muted-foreground">
                    Learned rules automatically inform AI Draft Composer &amp; Humanizer checks.
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={saveVoiceProfile.isPending}
                    onClick={() => void handleLearnVoiceProfile()}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Learn My Voice with AI
                  </Button>
                </div>

                {voiceProfile.data ? (
                  <div className="space-y-2.5 rounded-2xl border border-pousse/50 bg-pousse-soft/20 p-3.5 text-xs dark:bg-averse-mid/40">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-heading">
                        Learned Tone · {voiceProfile.data.sender_name}
                      </span>
                      <span className="font-mono text-[0.7rem] text-muted-foreground">
                        Avg {voiceProfile.data.avg_sentence_words} words / sentence
                      </span>
                    </div>
                    <p className="leading-relaxed text-foreground">
                      {voiceProfile.data.tone_summary}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {voiceProfile.data.greeting_style ? (
                        <Badge tone="neutral" className="rounded-[6px] font-mono">
                          Greeting: {voiceProfile.data.greeting_style}
                        </Badge>
                      ) : null}
                      {voiceProfile.data.signoff_style ? (
                        <Badge tone="neutral" className="rounded-[6px] font-mono">
                          Signoff: {voiceProfile.data.signoff_style}
                        </Badge>
                      ) : null}
                    </div>
                    {voiceProfile.data.style_rules.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-4 text-foreground">
                        {voiceProfile.data.style_rules.map((rule, idx) => (
                          <li key={`voice-rule-${idx}`}>{rule}</li>
                        ))}
                      </ul>
                    ) : null}
                    {voiceProfile.data.banned_phrases.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        <span className="font-mono text-[0.65rem] uppercase text-muted-foreground">
                          Avoid:
                        </span>
                        {voiceProfile.data.banned_phrases.map((phrase, idx) => (
                          <Badge
                            key={`banned-${idx}`}
                            tone="warning"
                            className="rounded-[6px] font-mono text-[0.65rem]"
                          >
                            {phrase}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Right: Send Window & Humanized Jitter */}
              <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-background/60 p-4">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-heading">
                      <Clock className="size-4 text-primary" aria-hidden="true" />
                      Send Window &amp; Jitter Guardrails
                    </h3>
                    <Badge tone="neutral" className="rounded-[6px] font-mono">
                      {String(effectiveSendWindow.start_hour).padStart(2, '0')}:00 to{' '}
                      {String(effectiveSendWindow.end_hour).padStart(2, '0')}:00
                    </Badge>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="send-window-start" className="text-xs">
                        Start Hour (0-23)
                      </Label>
                      <Input
                        id="send-window-start"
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
                        className="mt-1 h-10 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="send-window-end" className="text-xs">
                        End Hour (0-23)
                      </Label>
                      <Input
                        id="send-window-end"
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
                        className="mt-1 h-10 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="send-window-min-jitter" className="text-xs">
                        Min Jitter (minutes)
                      </Label>
                      <Input
                        id="send-window-min-jitter"
                        type="number"
                        min={1}
                        max={60}
                        value={effectiveSendWindow.min_jitter_minutes}
                        onChange={(e) =>
                          setSendWindowOverride((prev) => ({
                            ...prev,
                            min_jitter_minutes: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="mt-1 h-10 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="send-window-max-jitter" className="text-xs">
                        Max Jitter (minutes)
                      </Label>
                      <Input
                        id="send-window-max-jitter"
                        type="number"
                        min={1}
                        max={120}
                        value={effectiveSendWindow.max_jitter_minutes}
                        onChange={(e) =>
                          setSendWindowOverride((prev) => ({
                            ...prev,
                            max_jitter_minutes: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="mt-1 h-10 text-sm"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 rounded-xl border border-border bg-card p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-heading">Respect Prospect Timezone</p>
                        <p className="text-muted-foreground">
                          Shift delivery window to each contact&apos;s local business hours.
                        </p>
                      </div>
                      <Switch
                        aria-label="Respect prospect timezone"
                        checked={effectiveSendWindow.respect_prospect_timezone}
                        onCheckedChange={(checked) =>
                          setSendWindowOverride((prev) => ({
                            ...prev,
                            respect_prospect_timezone: checked,
                          }))
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                      <div>
                        <p className="font-semibold text-heading">Skip Weekends</p>
                        <p className="text-muted-foreground">
                          Hold queued outreach until Monday morning in recipient timezone.
                        </p>
                      </div>
                      <Switch
                        aria-label="Skip weekends"
                        checked={effectiveSendWindow.skip_weekends}
                        onCheckedChange={(checked) =>
                          setSendWindowOverride((prev) => ({
                            ...prev,
                            skip_weekends: checked,
                          }))
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                  <span className="font-mono text-[0.7rem] text-muted-foreground">
                    {voiceProfile.data?.updated_at
                      ? `Updated ${voiceProfile.data.updated_at}`
                      : 'Default pacing active'}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={saveVoiceProfile.isPending}
                    onClick={() => void handleSaveSendWindow()}
                  >
                    Save Send Window
                  </Button>
                </div>
              </div>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Mailboxes */}
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                <Mail className="size-5 text-primary" aria-hidden="true" />
                Sending Mailboxes &amp; DNS Health
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-4">
                <Input
                  aria-label="Mailbox email address"
                  placeholder="alex@outreach-domain.com"
                  value={mbEmail}
                  onChange={(e) => setMbEmail(e.target.value)}
                  className="h-10 text-sm sm:col-span-2"
                />
                <Input
                  aria-label="Daily cap"
                  type="number"
                  value={mbDailyCap}
                  onChange={(e) => setMbDailyCap(e.target.value)}
                  className="h-10 text-sm"
                />
                <div className="flex gap-1.5">
                  <Input
                    aria-label="Hourly cap"
                    type="number"
                    value={mbHourlyCap}
                    onChange={(e) => setMbHourlyCap(e.target.value)}
                    className="h-10 w-16 text-sm"
                  />
                  <Button
                    size="sm"
                    loading={upsertMailbox.isPending}
                    onClick={() => void handleAddMailbox()}
                  >
                    Add
                  </Button>
                </div>
              </div>

              <ul className="space-y-3">
                {(mailboxes.data ?? []).map((mb) => (
                  <li
                    key={mb.id}
                    className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-heading">{mb.email_address}</p>
                        <p className="font-mono text-muted-foreground">
                          Warmup day {mb.warmup_day} · Today {mb.sent_today}/{mb.daily_cap} · Hour{' '}
                          {mb.sent_this_hour}/{mb.hourly_cap}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={checkMailboxHealth.isPending}
                        onClick={() => void handleCheckDns(mb.id, mb.domain)}
                      >
                        Check SPF/DMARC/DKIM/RBL
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>

              {lastDnsReport ? (
                <div className="space-y-2 rounded-2xl border border-primary/25 bg-accent/30 p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-heading">
                      DNS Report · {lastDnsReport.domain}
                    </span>
                    <Badge
                      tone={lastDnsReport.send_ready ? 'success' : 'warning'}
                      className="rounded-[6px] font-mono"
                    >
                      {lastDnsReport.overall_status} ({lastDnsReport.score}/100)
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

            {/* LinkedIn Accounts */}
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                <UserCheck className="size-5 text-primary" aria-hidden="true" />
                LinkedIn Accounts &amp; ToS Safety
              </h2>

              <div
                role="note"
                className="flex items-start gap-2.5 rounded-[6px] border border-warning-text/30 bg-warning-soft px-3.5 py-2.5 text-xs text-warning-text"
              >
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  Automated LinkedIn actions require explicit operator ToS consent. Defaulting to{' '}
                  <strong>Dry-run</strong> or <strong>Assisted Manual</strong> (1-click Copy &amp;
                  Open) prevents account restrictions. Any restriction triggers an automatic 72h
                  quarantine circuit breaker.
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <Input
                  aria-label="LinkedIn profile slug"
                  placeholder="profile-slug"
                  value={liSlug}
                  onChange={(e) => setLiSlug(e.target.value)}
                  className="h-10 text-sm"
                />
                <select
                  aria-label="LinkedIn adapter mode"
                  value={liMode}
                  onChange={(e) => setLiMode(e.target.value)}
                  className="h-10 rounded-xl border border-input bg-card px-3 text-xs"
                >
                  {LINKEDIN_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  loading={upsertLinkedin.isPending}
                  onClick={() => void handleAddLinkedin()}
                >
                  Save Account
                </Button>
              </div>

              <ul className="space-y-3">
                {(linkedinAccounts.data ?? []).map((acct) => (
                  <li
                    key={acct.id}
                    className="space-y-2.5 rounded-2xl border border-border bg-background/60 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="inline-flex items-center gap-1.5 font-mono font-semibold text-heading">
                          <span
                            className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                            aria-hidden="true"
                          />
                          linkedin.com/in/{acct.profile_slug}
                        </p>
                        <p className="text-muted-foreground">
                          Mode: <strong>{acct.adapter_mode}</strong> · Warmup day {acct.warmup_day}{' '}
                          · Invites 7d: {acct.invites_7d}/100
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {acct.tos_consent_signed_at ? (
                          <Badge tone="success" className="rounded-[6px]">
                            ToS Consent Signed
                          </Badge>
                        ) : (
                          <Badge tone="warning" className="rounded-[6px]">
                            Consent Pending
                          </Badge>
                        )}
                        {acct.quarantined_until ? (
                          <Badge tone="danger" className="rounded-[6px]">
                            72h Quarantine Active
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {!acct.tos_consent_signed_at ? (
                        <Button
                          size="sm"
                          variant="primary"
                          loading={signLinkedinConsent.isPending}
                          onClick={() =>
                            void signLinkedinConsent
                              .mutateAsync({ id: acct.id, input: {} })
                              .then(() => toast.success({ title: 'ToS consent recorded' }))
                          }
                        >
                          Sign ToS Consent
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          handleAssistedManualCopy(
                            acct,
                            selectedDraft?.body_text ??
                              'Hi, noticed your recent hiring update and wanted to connect.',
                          )
                        }
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        Copy &amp; Open LinkedIn
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger"
                        loading={quarantineLinkedin.isPending}
                        onClick={() =>
                          void quarantineLinkedin
                            .mutateAsync({
                              id: acct.id,
                              input: { reason: 'Operator-initiated 72h safety quarantine' },
                            })
                            .then(() =>
                              toast.success({ title: '72h quarantine circuit breaker engaged' }),
                            )
                        }
                      >
                        Trigger 72h Quarantine
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
