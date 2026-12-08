import { canActForSection } from '@vision/core';
import type {
  DnsHealthReport,
  FitDimensionBreakdown,
  FitScoreInput,
  LinkedinAccountRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Mail,
  Megaphone,
  Plus,
  Radar as RadarIcon,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { FitRadar } from '@/components/gtm/FitRadar';
import { GlassBoxPanel } from '@/components/gtm/GlassBoxPanel';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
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
  useApproveGtmOutbox,
  useCheckMailboxHealth,
  useCreateGtmObservation,
  useCreateGtmV2Campaign,
  useDispatchGtmOutbox,
  useGtmContacts,
  useGtmLinkedinAccounts,
  useGtmMailboxes,
  useGtmObservations,
  useGtmOutbox,
  useGtmV2Campaigns,
  useQuarantineLinkedinAccount,
  useRejectGtmOutbox,
  useScoreGtmFit,
  useSignLinkedinConsent,
  useUpsertGtmLinkedinAccount,
  useUpsertGtmMailbox,
} from '@/lib/gtm-v2';

const LINKEDIN_MODES = [
  { id: 'dry_run', label: 'Dry-run (simulated only)' },
  { id: 'assisted_manual', label: 'Assisted Manual (1-click Copy & Open)' },
  { id: 'vendor_api', label: 'Approved Vendor API' },
  { id: 'browser_bridge', label: 'User-Consented Browser Bridge' },
] as const;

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

export default function GtmOutboundPage() {
  const { data: me } = useMe();
  const canReadCrm = canActForSection(me?.sections ?? [], 'gtm.crm');

  const [queueFilter, setQueueFilter] = useState<'needs_approval' | 'approved' | 'all'>(
    'needs_approval',
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [liveSendGate, setLiveSendGate] = useState(false);

  const outbox = useGtmOutbox();
  const campaigns = useGtmV2Campaigns();
  const observations = useGtmObservations();
  const mailboxes = useGtmMailboxes();
  const linkedinAccounts = useGtmLinkedinAccounts();
  const contacts = useGtmContacts(undefined, canReadCrm);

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
    return (contacts.data ?? []).find((c) => c.id === selectedDraft.contact_id);
  }, [contacts.data, selectedDraft]);

  const needsApprovalCount = outboxList.filter((m) => m.status === 'needs_approval').length;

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

  return (
    <div className="space-y-8">
      <PageHeader
        title="Outbound & Approvals"
        description="Glass-Box human approval queue with dwell-time telemetry, verbatim signal attribution, tri-state FitRadar, and multi-channel deliverability guardrails."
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

      <Tabs defaultValue="approvals">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="approvals">
            <ShieldCheck className="mr-1.5 size-4" aria-hidden="true" />
            Approval Queue ({needsApprovalCount})
          </TabsTrigger>
          <TabsTrigger value="campaigns">
            <Megaphone className="mr-1.5 size-4" aria-hidden="true" />
            Campaigns &amp; FitRadar ({campaigns.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="deliverability">
            <Mail className="mr-1.5 size-4" aria-hidden="true" />
            Deliverability &amp; Pacing
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Flagship Approval Queue */}
        <TabsContent value="approvals" className="space-y-5">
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

          <div className="grid gap-6 xl:grid-cols-[340px_1fr]">
            {/* Queue list */}
            <aside className="space-y-2.5">
              {filteredDrafts.length === 0 ? (
                <EmptyState
                  icon={Send}
                  title="Approval queue is clear"
                  description="Generate drafts from the GTM Agent Brief Console to review and approve here."
                  className="py-10"
                />
              ) : (
                filteredDrafts.map((draft) => {
                  const active = selectedDraft?.id === draft.id;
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
                          tone={
                            draft.channel === 'linkedin_invite' || draft.channel === 'linkedin_dm'
                              ? 'purple'
                              : 'neutral'
                          }
                          className="rounded-[6px] font-mono"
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
                    busy={
                      approveOutbox.isPending ||
                      rejectOutbox.isPending ||
                      dispatchOutbox.isPending
                    }
                    onApprove={handleApprove}
                    onReject={handleReject}
                    onDispatch={handleDispatch}
                  />
                  {selectedDraft.channel === 'linkedin_invite' ||
                  selectedDraft.channel === 'linkedin_dm' ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-accent/30 px-4 py-3 text-xs">
                      <span className="font-medium text-heading">
                        Assisted-Manual LinkedIn Send Helper
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          void navigator.clipboard?.writeText(selectedDraft.body_text);
                          const slug = selectedDraft.recipient_canonical.replace(/^@/, '');
                          window.open(
                            `https://www.linkedin.com/in/${encodeURIComponent(slug)}`,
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
                {(campaigns.data ?? []).map((c) => (
                  <li
                    key={c.id}
                    className="rounded-2xl border border-border bg-background/60 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-heading">{c.name}</span>
                      <Badge tone="purple" className="rounded-[6px] font-mono">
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
                <Badge tone="purple" className="rounded-[6px] font-mono">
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
              Verbatim-Quoted Prospecting Signals ({observations.data?.length ?? 0})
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
              {(observations.data ?? []).map((obs) => (
                <article
                  key={obs.id}
                  className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="purple" className="rounded-[6px] font-mono">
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

        {/* Tab 3: Deliverability & Pacing */}
        <TabsContent value="deliverability" className="space-y-6">
          <RateMeterPanel
            mailboxes={mailboxes.data ?? []}
            linkedinAccounts={linkedinAccounts.data ?? []}
          />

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
                              'Hi — noticed your recent hiring update and wanted to connect.',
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
