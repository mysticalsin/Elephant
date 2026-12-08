import type { InboxThreadRecord, ReplyIntent } from '@vision/gtm-contract';
import {
  CalendarPlus,
  CheckCircle2,
  Copy,
  Inbox,
  MailPlus,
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
import {
  useGtmInboxMessages,
  useGtmInboxThreads,
  useHandleGtmInboxThread,
  useIngestGtmInboxReply,
} from '@/lib/gtm-v2';

const INTENT_META: Record<
  ReplyIntent,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'purple' | 'neutral' }
> = {
  interested: { label: 'Interested', tone: 'success' },
  not_now: { label: 'Not Now', tone: 'warning' },
  objection: { label: 'Objection', tone: 'warning' },
  ooo: { label: 'Out of Office', tone: 'neutral' },
  unsubscribe: { label: 'Unsubscribe', tone: 'danger' },
  referral: { label: 'Referral', tone: 'purple' },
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

function intentBadgeInfo(intent: string) {
  if (intent in INTENT_META) return INTENT_META[intent as ReplyIntent];
  return { label: intent || 'Unclear', tone: 'neutral' as const };
}

function parseSuggestedSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object' && typeof (entry as { skill_id?: unknown }).skill_id === 'string') {
        return (entry as { skill_id: string }).skill_id;
      }
      return null;
    })
    .filter((v): v is string => v !== null);
}

export default function GtmInboxPage() {
  const [intentFilter, setIntentFilter] = useState<string>('');
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<string>('');
  const [bookingUrl, setBookingUrl] = useState('https://cal.diy/mantu/enterprise-discovery');

  // Inbound reply ingestion modal
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestChannel, setIngestChannel] = useState('email');
  const [ingestSender, setIngestSender] = useState('prospect@northwind.io');
  const [ingestSubject, setIngestSubject] = useState('Re: Enterprise video onboarding');
  const [ingestBody, setIngestBody] = useState(
    'Looks interesting — can we find 20 minutes next Tuesday?',
  );
  const [lastSecurityRules, setLastSecurityRules] = useState<
    Array<{ rule_id: string; owasp_llm: string; reason: string }>
  >([]);

  const threads = useGtmInboxThreads(intentFilter ? { intent: intentFilter } : undefined);
  const handleThread = useHandleGtmInboxThread();
  const ingestReply = useIngestGtmInboxReply();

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
        description="Unified Email and LinkedIn reply triage with 7-intent classification, untrusted prompt-injection quarantine, and Rain-routed suggested replies."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setIngestOpen(true)}>
            <MailPlus aria-hidden="true" />
            Ingest Inbound Reply
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={[threads.error, messages.error]} />

      {/* 7-Intent Filter Bar */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by reply intent">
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
                      <Badge tone={badge.tone} className="rounded-[6px]">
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
                      <Badge
                        tone={intentBadgeInfo(selectedThread.latest_intent).tone}
                        className="rounded-[6px]"
                      >
                        {intentBadgeInfo(selectedThread.latest_intent).label}
                      </Badge>
                      <Badge tone="neutral" className="rounded-[6px] font-mono">
                        {selectedThread.channel}
                      </Badge>
                      <Badge
                        tone={selectedThread.status === 'handled' ? 'success' : 'purple'}
                        className="rounded-[6px] font-mono"
                      >
                        {selectedThread.status}
                      </Badge>
                    </div>
                  </div>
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

                {/* Messages */}
                <div className="space-y-3">
                  {messageList.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No individual messages loaded.</p>
                  ) : (
                    messageList.map((msg) => (
                      <article
                        key={msg.id}
                        className={`rounded-2xl border p-4 text-sm ${
                          msg.injection_detected
                            ? 'border-danger/40 bg-danger-soft/40'
                            : 'border-border bg-background/60'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-heading">
                            <span
                              className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                              aria-hidden="true"
                            />
                            {msg.sender_address} ({msg.direction})
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Badge
                              tone={intentBadgeInfo(msg.intent).tone}
                              className="rounded-[6px]"
                            >
                              {intentBadgeInfo(msg.intent).label} ({Math.round(msg.confidence * 100)}
                              %)
                            </Badge>
                            {msg.injection_detected ? (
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
                    ))
                  )}
                </div>

                {/* Rain-Routed Suggested Reply */}
                <div className="space-y-3 rounded-2xl border border-primary/25 bg-accent/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-ardoise dark:text-pousse">
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      Rain-Routed Suggested Reply
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {suggestedSkills.map((sk) => (
                        <Badge key={sk} tone="purple" className="rounded-[6px] font-mono">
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
                    placeholder="Edit or copy the Rain-routed reply..."
                    className="w-full rounded-xl border border-input bg-card p-3 text-sm text-foreground"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <Input
                        aria-label="Cal.diy booking link to insert"
                        value={bookingUrl}
                        onChange={(e) => setBookingUrl(e.target.value)}
                        className="h-9 max-w-xs text-xs"
                      />
                      <Button size="sm" variant="secondary" onClick={handleInsertBookingLink}>
                        <CalendarPlus aria-hidden="true" />
                        Insert Cal.diy Link
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        void navigator.clipboard?.writeText(activeReplyText);
                        toast.success({ title: 'Reply copied to clipboard' });
                      }}
                    >
                      <Copy aria-hidden="true" />
                      Copy Reply
                    </Button>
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
