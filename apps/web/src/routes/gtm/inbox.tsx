import { canActForSection } from '@vision/core';
import type {
  InboxThreadRecord,
  ReplyIntent,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import {
  CalendarCheck2,
  CalendarPlus,
  CheckCircle2,
  Copy,
  Inbox,
  MailPlus,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  useCreateGtmBooking,
  useGtmInboxMessages,
  useGtmInboxThreads,
  useGtmSchedulingPools,
  useHandleGtmInboxThread,
  useIngestGtmInboxReply,
  useReplyGtmInboxThread,
} from '@/lib/gtm-v2';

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

const INTENT_META: Record<
  ReplyIntent,
  {
    label: string;
    tone: 'success' | 'warning' | 'danger' | 'neutral';
    accentClass?: string;
  }
> = {
  interested: { label: 'Interested', tone: 'success' },
  not_now: { label: 'Not Now', tone: 'warning' },
  objection: { label: 'Objection', tone: 'warning' },
  ooo: { label: 'Out of Office', tone: 'neutral' },
  unsubscribe: { label: 'Unsubscribe', tone: 'danger' },
  referral: {
    label: 'Referral',
    tone: 'neutral',
    accentClass: 'bg-eclaircie-soft text-averse dark:bg-averse-mid dark:text-eclaircie',
  },
  unclear: { label: 'Unclear', tone: 'neutral' },
};

const ALL_INTENTS: readonly ReplyIntent[] = [
  'interested',
  'not_now',
  'objection',
  'ooo',
  'unsubscribe',
  'referral',
  'unclear',
];

function intentBadgeInfo(intent: string): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  accentClass?: string;
} {
  if (intent in INTENT_META) return INTENT_META[intent as ReplyIntent];
  return { label: intent || 'Unclear', tone: 'neutral' };
}

function parseSuggestedSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { skill_id?: unknown }).skill_id === 'string'
      ) {
        return (entry as { skill_id: string }).skill_id;
      }
      return null;
    })
    .filter((v): v is string => v !== null);
}

function defaultTomorrowSlot(durationMinutes = 30): { startIso: string; endIso: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(14, 0, 0, 0);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

function inferNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? 'Prospect';
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export default function GtmInboxPage() {
  const { data: me } = useMe();
  const canReadConnections = canActForSection(me?.sections ?? [], 'gtm.connections');

  const [intentFilter, setIntentFilter] = useState<string>('');
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<string>('');
  const [bookingUrlOverride, setBookingUrlOverride] = useState<string | null>(null);

  // Inbound reply ingestion modal
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestChannel, setIngestChannel] = useState('email');
  const [ingestSender, setIngestSender] = useState('prospect@northwind.io');
  const [ingestSubject, setIngestSubject] = useState('Re: Elephant AI Outbound + Rain Skills');
  const [ingestBody, setIngestBody] = useState(
    'Looks interesting. Can we find 20 minutes next Tuesday?',
  );
  const [lastSecurityRules, setLastSecurityRules] = useState<
    Array<{ rule_id: string; owasp_llm: string; reason: string }>
  >([]);

  // Quick booking modal state
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookTitle, setBookTitle] = useState('');
  const [bookAttendeeEmail, setBookAttendeeEmail] = useState('');
  const [bookAttendeeName, setBookAttendeeName] = useState('');
  const [bookPoolId, setBookPoolId] = useState('');
  const [bookStartAt, setBookStartAt] = useState('');
  const [bookEndAt, setBookEndAt] = useState('');
  const [bookVideoProvider, setBookVideoProvider] = useState('google_meet');

  const threads = useGtmInboxThreads(intentFilter ? { intent: intentFilter } : undefined);
  const schedulingPools = useGtmSchedulingPools(canReadConnections);
  const handleThread = useHandleGtmInboxThread();
  const ingestReply = useIngestGtmInboxReply();
  const replyThread = useReplyGtmInboxThread();
  const createBooking = useCreateGtmBooking();

  const poolList = schedulingPools.data ?? [];
  const defaultBookingUrl = useMemo(() => resolvePoolBookingUrl(poolList[0]), [poolList]);

  const bookingUrl = bookingUrlOverride ?? defaultBookingUrl;

  const threadList = threads.data ?? [];
  const selectedThread: InboxThreadRecord | null = useMemo(() => {
    if (selectedThreadId) {
      const found = threadList.find((t) => t.id === selectedThreadId);
      if (found) return found;
    }
    return threadList[0] ?? null;
  }, [threadList, selectedThreadId]);

  const messages = useGtmInboxMessages(selectedThread?.id ?? null);
  const messageList = messages.data ?? [];

  const activeReplyText = replyDraft || selectedThread?.suggested_reply || '';
  const suggestedSkills = useMemo(
    () => parseSuggestedSkills(selectedThread?.suggested_skills_json),
    [selectedThread?.suggested_skills_json],
  );
  const hasInjectionQuarantine =
    Boolean(selectedThread?.prompt_injection_flagged) ||
    messageList.some((m) => m.injection_detected);

  function handleInsertBookingLink() {
    const base = activeReplyText.trim();
    const insertion = `Here is a direct scheduling link if easier: ${bookingUrl}`;
    setReplyDraft(base ? `${base}\n\n${insertion}` : insertion);
    toast.success({ title: 'Cal.diy booking link inserted' });
  }

  async function handleSendReply() {
    if (!selectedThread || !activeReplyText.trim()) return;
    try {
      const attachedBooking = activeReplyText.includes(bookingUrl) ? bookingUrl : null;
      await replyThread.mutateAsync({
        id: selectedThread.id,
        input: {
          body_text: activeReplyText.trim(),
          booking_url: attachedBooking,
        },
      });
      setReplyDraft('');
      toast.success({
        title: 'Reply sent & thread marked handled',
        description: attachedBooking
          ? 'Attached Cal.diy booking link and logged to timeline.'
          : 'Outbound reply appended to conversation timeline.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not send reply',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function openBookMeetingModal() {
    if (!selectedThread) return;
    const inbound = messageList.find((m) => m.direction === 'inbound') ?? messageList[0];
    const attendeeEmail = inbound?.sender_address ?? 'prospect@company.com';
    const firstPool = poolList[0];
    const slot = defaultTomorrowSlot(firstPool?.duration_minutes ?? 30);
    setBookPoolId(firstPool?.id ?? '');
    setBookAttendeeEmail(attendeeEmail);
    setBookAttendeeName(inferNameFromEmail(attendeeEmail));
    setBookTitle(
      selectedThread.subject
        ? `Discovery: ${selectedThread.subject.replace(/^Re:\s*/i, '')}`
        : 'Elephant GTM Discovery Call',
    );
    setBookStartAt(slot.startIso);
    setBookEndAt(slot.endIso);
    setBookModalOpen(true);
  }

  async function handleConfirmBooking() {
    if (!bookAttendeeEmail.trim() || !bookStartAt.trim() || !bookEndAt.trim()) return;
    const selectedPool = poolList.find((p) => p.id === bookPoolId) ?? poolList[0];
    const meetingUrl = selectedPool ? resolvePoolBookingUrl(selectedPool) : bookingUrl;
    try {
      await createBooking.mutateAsync({
        pool_id: selectedPool?.id ?? null,
        contact_id: selectedThread?.contact_id ?? null,
        company_id: selectedThread?.company_id ?? null,
        attendee_email: bookAttendeeEmail.trim(),
        attendee_name: bookAttendeeName.trim() || inferNameFromEmail(bookAttendeeEmail.trim()),
        title: bookTitle.trim() || 'Elephant GTM Discovery Call',
        start_at: bookStartAt.trim(),
        end_at: bookEndAt.trim(),
        video_provider: bookVideoProvider,
        meeting_url: meetingUrl,
      });
      setBookModalOpen(false);
      toast.success({
        title: 'Meeting booked on Cal.diy pool',
        description: `Recorded booking for ${bookAttendeeEmail.trim()} and synced to CRM.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not book meeting',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleMarkHandled(threadId: string) {
    try {
      await handleThread.mutateAsync(threadId);
      toast.success({ title: 'Thread marked as handled' });
    } catch (err) {
      toast.error({
        title: 'Could not mark thread handled',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleIngestReply() {
    if (!ingestSender.trim() || !ingestBody.trim()) return;
    try {
      const res = await ingestReply.mutateAsync({
        channel: ingestChannel,
        sender_address: ingestSender.trim(),
        subject: ingestSubject.trim(),
        body_text: ingestBody.trim(),
      });
      setSelectedThreadId(res.ingest.thread.id);
      setReplyDraft(res.ingest.thread.suggested_reply);
      setLastSecurityRules(
        res.security_findings.map((f) => ({
          rule_id: f.rule_id,
          owasp_llm: f.owasp_llm,
          reason: f.reason,
        })),
      );
      setIngestOpen(false);
      toast.success({
        title: `Classified as ${res.classification.intent}`,
        description: res.classification.injection_detected
          ? 'Prompt-injection quarantined automatically.'
          : `Confidence ${Math.round(res.classification.confidence * 100)}%.`,
      });
    } catch (err) {
      toast.error({
        title: 'Inbound reply ingestion failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Unified Inbox"
        description="Unified Email and LinkedIn reply triage with 7-intent classification, untrusted prompt-injection quarantine, direct reply dispatch, Cal.diy meeting booking, and Rain-routed replies."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setIngestOpen(true)}>
            <MailPlus aria-hidden="true" />
            Ingest Inbound Reply
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={[threads.error, messages.error]} />

      {/* 7-Intent Filter Bar */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Filter by reply intent"
      >
        <Button
          size="sm"
          variant={intentFilter === '' ? 'primary' : 'secondary'}
          onClick={() => setIntentFilter('')}
        >
          All Intents ({threadList.length})
        </Button>
        {ALL_INTENTS.map((intent) => (
          <Button
            key={intent}
            size="sm"
            variant={intentFilter === intent ? 'primary' : 'secondary'}
            onClick={() => setIntentFilter(intent)}
          >
            {INTENT_META[intent].label}
          </Button>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[340px_1fr]">
        {/* Thread List */}
        <aside className="space-y-2.5">
          {threadList.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title="No inbox threads yet"
              description="Inbound Email and LinkedIn replies appear here with automatic intent badges and security quarantine."
              className="py-10"
            />
          ) : (
            threadList.map((thread) => {
              const active = selectedThread?.id === thread.id;
              const badge = intentBadgeInfo(thread.latest_intent);
              return (
                <button
                  key={thread.id}
                  type="button"
                  onClick={() => {
                    setSelectedThreadId(thread.id);
                    setReplyDraft(thread.suggested_reply);
                  }}
                  className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-primary bg-accent/50 shadow-xs'
                      : 'border-border bg-card hover:border-primary/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <Badge
                        tone={badge.tone}
                        className={cn('rounded-[6px]', badge.accentClass)}
                      >
                        {badge.label}
                      </Badge>
                      <Badge tone="neutral" className="rounded-[6px] font-mono">
                        {thread.channel}
                      </Badge>
                    </div>
                    {thread.prompt_injection_flagged ? (
                      <Badge tone="danger" className="rounded-[6px]">
                        <ShieldAlert aria-hidden="true" />
                        Quarantined
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-2 truncate text-sm font-semibold text-heading">
                    {thread.subject || '(No subject)'}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Status: {thread.status} · {thread.last_message_at}
                  </p>
                </button>
              );
            })
          )}
        </aside>

        {/* Thread Inspector + Rain Suggested Reply */}
        <div className="space-y-5">
          {selectedThread ? (
            <>
              {hasInjectionQuarantine ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-2xl border border-danger/40 bg-danger-soft p-5 text-xs text-danger"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-2 text-sm font-semibold">
                      <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
                      Prompt-Injection Quarantine Active
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="danger" className="rounded-[6px] font-mono">
                        OWASP LLM01: Prompt Injection
                      </Badge>
                      <Badge tone="danger" className="rounded-[6px] font-mono">
                        Rule: BEACON-INJ-001
                      </Badge>
                    </div>
                  </div>
                  <p className="leading-relaxed">
                    Untrusted prospect text in this thread matched prompt-injection heuristics and
                    is strictly isolated from GTM agent instructions, skill routing, and automatic
                    egress. Review manually before replying.
                  </p>
                  {lastSecurityRules.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5">
                      {lastSecurityRules.map((rule, idx) => (
                        <li key={`${rule.rule_id}-${idx}`}>
                          <span className="font-mono font-semibold">{rule.rule_id}</span> (
                          {rule.owasp_llm}): {rule.reason}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-heading">
                      {selectedThread.subject || 'Reply Thread'}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {(() => {
                        const info = intentBadgeInfo(selectedThread.latest_intent);
                        return (
                          <Badge
                            tone={info.tone}
                            className={cn('rounded-[6px]', info.accentClass)}
                          >
                            {info.label}
                          </Badge>
                        );
                      })()}
                      <Badge tone="neutral" className="rounded-[6px] font-mono">
                        {selectedThread.channel}
                      </Badge>
                      <Badge
                        tone={selectedThread.status === 'handled' ? 'success' : 'neutral'}
                        className={cn(
                          'rounded-[6px] font-mono',
                          selectedThread.status !== 'handled' &&
                            'bg-accent text-accent-foreground',
                        )}
                      >
                        {selectedThread.status}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={openBookMeetingModal}>
                      <CalendarCheck2 aria-hidden="true" />
                      Book Meeting
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={selectedThread.status === 'handled'}
                      loading={handleThread.isPending}
                      onClick={() => void handleMarkHandled(selectedThread.id)}
                    >
                      <CheckCircle2 aria-hidden="true" />
                      Mark Handled
                    </Button>
                  </div>
                </div>

                {/* Messages */}
                <div className="space-y-3">
                  {messageList.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No individual messages loaded.</p>
                  ) : (
                    messageList.map((msg) => {
                      const msgIntent = intentBadgeInfo(msg.intent);
                      const isInbound = msg.direction === 'inbound';
                      const isOutbound = msg.direction === 'outbound';
                      return (
                        <article
                          key={msg.id}
                          className={cn(
                            'rounded-2xl border p-4 text-sm',
                            isInbound && msg.injection_detected
                              ? 'border-danger/40 bg-danger-soft/40'
                              : isOutbound
                                ? 'border-pousse/60 bg-pousse-soft/20 dark:bg-averse-mid/40'
                                : 'border-border bg-background/60',
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-heading">
                              <span
                                className={cn(
                                  'inline-block size-1.5 shrink-0 rounded-full',
                                  isOutbound ? 'bg-pousse' : 'bg-eclaircie',
                                )}
                                aria-hidden="true"
                              />
                              {msg.sender_address} ({msg.direction})
                            </span>
                            <div className="flex items-center gap-1.5">
                              {isInbound ? (
                                <Badge
                                  tone={msgIntent.tone}
                                  className={cn('rounded-[6px]', msgIntent.accentClass)}
                                >
                                  {msgIntent.label} ({Math.round(msg.confidence * 100)}%)
                                </Badge>
                              ) : (
                                <Badge
                                  tone="neutral"
                                  className="rounded-[6px] bg-pousse-soft font-mono text-averse dark:bg-averse-mid dark:text-pousse"
                                >
                                  Outbound
                                </Badge>
                              )}
                              {isInbound && msg.injection_detected ? (
                                <Badge tone="danger" className="rounded-[6px]">
                                  Untrusted Input Isolated
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap leading-relaxed text-foreground">
                            {msg.body_text}
                          </p>
                        </article>
                      );
                    })
                  )}
                </div>

                {/* Rain-Routed Suggested Reply + Live Send Composer */}
                <div className="space-y-3 rounded-2xl border border-primary/25 bg-accent/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-ardoise dark:text-pousse">
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      Rain-Routed Suggested Reply
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {suggestedSkills.map((sk) => (
                        <Badge
                          key={sk}
                          tone="neutral"
                          className="rounded-[6px] border border-averse/15 bg-pousse-soft font-mono text-averse dark:border-pousse/30 dark:bg-averse-mid dark:text-pousse"
                        >
                          {sk}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <textarea
                    aria-label="Suggested reply editor"
                    rows={4}
                    value={activeReplyText}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder="Edit, send, or copy the Rain-routed reply..."
                    className="w-full rounded-xl border border-input bg-card p-3 text-sm text-foreground"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <Input
                        aria-label="Cal.diy booking link to insert"
                        value={bookingUrl}
                        onChange={(e) => setBookingUrlOverride(e.target.value)}
                        className="h-9 max-w-xs font-mono text-xs"
                      />
                      <Button size="sm" variant="secondary" onClick={handleInsertBookingLink}>
                        <CalendarPlus aria-hidden="true" />
                        Insert Cal.diy Link
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          void navigator.clipboard?.writeText(activeReplyText);
                          toast.success({ title: 'Reply copied to clipboard' });
                        }}
                      >
                        <Copy aria-hidden="true" />
                        Copy Reply
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={replyThread.isPending}
                        disabled={!activeReplyText.trim() || replyThread.isPending}
                        onClick={() => void handleSendReply()}
                      >
                        <Send aria-hidden="true" />
                        Send Reply
                      </Button>
                    </div>
                  </div>
                </div>
              </section>
            </>
          ) : (
            <EmptyState
              icon={Inbox}
              title="Select a conversation"
              description="Inspect intent tags, prompt-injection quarantine alerts, and Rain-routed reply suggestions."
            />
          )}
        </div>
      </div>

      {/* Quick Cal.diy Booking Dialog */}
      <Dialog open={bookModalOpen} onOpenChange={setBookModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Book Meeting on Cal.diy Pool</DialogTitle>
            <DialogDescription>
              Record a confirmed discovery meeting linked to this thread and automatically synced to
              your CRM and scheduling pool.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <Label htmlFor="inbox-book-title">Meeting Title</Label>
              <Input
                id="inbox-book-title"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                className="h-10 text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inbox-book-email">Attendee Email</Label>
                <Input
                  id="inbox-book-email"
                  value={bookAttendeeEmail}
                  onChange={(e) => setBookAttendeeEmail(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="inbox-book-name">Attendee Name</Label>
                <Input
                  id="inbox-book-name"
                  value={bookAttendeeName}
                  onChange={(e) => setBookAttendeeName(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inbox-book-pool">Scheduling Pool</Label>
                <select
                  id="inbox-book-pool"
                  value={bookPoolId}
                  onChange={(e) => setBookPoolId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-input bg-card px-3 text-xs"
                >
                  {poolList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.duration_minutes}m)
                    </option>
                  ))}
                  {poolList.length === 0 ? <option value="">Default Elephant Pool</option> : null}
                </select>
              </div>
              <div>
                <Label htmlFor="inbox-book-video">Video Provider</Label>
                <select
                  id="inbox-book-video"
                  value={bookVideoProvider}
                  onChange={(e) => setBookVideoProvider(e.target.value)}
                  className="h-10 w-full rounded-xl border border-input bg-card px-3 text-xs"
                >
                  <option value="google_meet">Google Meet</option>
                  <option value="zoom">Zoom</option>
                  <option value="microsoft_teams">Microsoft Teams</option>
                  <option value="cal_video">Cal Video</option>
                </select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inbox-book-start">Start (ISO UTC)</Label>
                <Input
                  id="inbox-book-start"
                  value={bookStartAt}
                  onChange={(e) => setBookStartAt(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>
              <div>
                <Label htmlFor="inbox-book-end">End (ISO UTC)</Label>
                <Input
                  id="inbox-book-end"
                  value={bookEndAt}
                  onChange={(e) => setBookEndAt(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              size="sm"
              loading={createBooking.isPending}
              disabled={!bookAttendeeEmail.trim()}
              onClick={() => void handleConfirmBooking()}
            >
              <CalendarCheck2 aria-hidden="true" />
              Confirm Booking
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Inbound Reply Ingestion Dialog */}
      <Dialog open={ingestOpen} onOpenChange={setIngestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ingest Inbound Reply</DialogTitle>
            <DialogDescription>
              Run real-time 7-intent classification, prompt-injection scanning, and automatic
              unsubscribe suppression.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="ingest-channel">Channel</Label>
                <select
                  id="ingest-channel"
                  value={ingestChannel}
                  onChange={(e) => setIngestChannel(e.target.value)}
                  className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm"
                >
                  <option value="email">Email</option>
                  <option value="linkedin">LinkedIn</option>
                </select>
              </div>
              <div>
                <Label htmlFor="ingest-sender">Sender</Label>
                <Input
                  id="ingest-sender"
                  value={ingestSender}
                  onChange={(e) => setIngestSender(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="ingest-subject">Subject</Label>
              <Input
                id="ingest-subject"
                value={ingestSubject}
                onChange={(e) => setIngestSubject(e.target.value)}
                className="h-10 text-sm"
              />
            </div>
            <div>
              <Label htmlFor="ingest-body">Reply Text</Label>
              <textarea
                id="ingest-body"
                rows={4}
                value={ingestBody}
                onChange={(e) => setIngestBody(e.target.value)}
                className="w-full rounded-xl border border-input bg-background p-3 text-sm"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              size="sm"
              loading={ingestReply.isPending}
              onClick={() => void handleIngestReply()}
            >
              Classify &amp; Ingest Reply
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
