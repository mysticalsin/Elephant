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
  Keyboard,
  MailPlus,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  useGtmCompanies,
  useGtmContacts,
  useGtmInboxMessages,
  useGtmInboxThreads,
  useGtmSchedulingPools,
  useHandleGtmInboxThread,
  useIngestGtmInboxReply,
  useReplyGtmInboxThread,
} from '@/lib/gtm-v2';

type InboxOperatorName = 'channel' | 'intent' | 'status' | 'from';

interface ParsedInboxOperator {
  raw: string;
  name: InboxOperatorName;
  value: string;
  exclude: boolean;
}

interface ParsedInboxSearch {
  operators: ParsedInboxOperator[];
  terms: string[];
}

const INBOX_OPERATOR_NAMES: ReadonlySet<string> = new Set([
  'channel',
  'intent',
  'status',
  'from',
]);

const QUICK_INBOX_OPERATORS: readonly { token: string; label: string }[] = [
  { token: 'channel:linkedin', label: 'channel:linkedin' },
  { token: 'channel:email', label: 'channel:email' },
  { token: 'intent:interested', label: 'intent:interested' },
  { token: 'intent:objection', label: 'intent:objection' },
  { token: 'status:open', label: 'status:open' },
  { token: 'from:clara', label: 'from:clara' },
];

/** Quote-aware search tokenizer supporting name:value and -name:value operators. */
function tokenizeInboxQuery(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  for (const ch of input) {
    if (/\s/.test(ch) && !inQuotes) {
      if (current.trim()) tokens.push(current.trim());
      current = '';
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function parseInboxSearchQuery(query: string): ParsedInboxSearch {
  const tokens = tokenizeInboxQuery(query);
  const operators: ParsedInboxOperator[] = [];
  const terms: string[] = [];

  for (const token of tokens) {
    const exclude = token.startsWith('-') && token.length > 2;
    const body = exclude ? token.slice(1) : token;
    const match = /^([a-zA-Z_]+):(.+)$/.exec(body);
    if (match) {
      const name = match[1]!.toLowerCase();
      const rawVal = match[2]!.replace(/^"|"$/g, '').trim().toLowerCase();
      if (INBOX_OPERATOR_NAMES.has(name) && rawVal) {
        operators.push({
          raw: token,
          name: name as InboxOperatorName,
          value: rawVal,
          exclude,
        });
        continue;
      }
    }
    const cleanTerm = token.replace(/^"|"$/g, '').trim().toLowerCase();
    if (cleanTerm) terms.push(cleanTerm);
  }

  return { operators, terms };
}

function removeOperatorToken(query: string, rawToken: string): string {
  const tokens = tokenizeInboxQuery(query);
  const idx = tokens.findIndex((t) => t.toLowerCase() === rawToken.toLowerCase());
  if (idx < 0) return query;
  const next = [...tokens.slice(0, idx), ...tokens.slice(idx + 1)];
  return next.join(' ');
}

function toggleOperatorToken(query: string, token: string): string {
  const tokens = tokenizeInboxQuery(query);
  const existsIdx = tokens.findIndex((t) => t.toLowerCase() === token.toLowerCase());
  if (existsIdx >= 0) {
    return [...tokens.slice(0, existsIdx), ...tokens.slice(existsIdx + 1)].join(' ');
  }
  const opPrefix = `${token.split(':')[0]!.toLowerCase()}:`;
  const withoutSameKind = tokens.filter((t) => !t.toLowerCase().startsWith(opPrefix));
  return [...withoutSameKind, token].join(' ');
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

function resolvePoolBookingUrl(pool?: SchedulingPoolRecord | null): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const fallback = origin ? `${origin}/book/founders-discovery` : '/book/founders-discovery';
  if (!pool) return fallback;
  const base = pool.cal_base_url.replace(/\/+$/, '');
  if (!base || base.endsWith('/elephant')) {
    return origin ? `${origin}/book/${pool.slug}` : `/book/${pool.slug}`;
  }
  return `${base}/${pool.slug}`;
}

const INTENT_META: Record<
  ReplyIntent,
  {
    label: string;
    tone: 'success' | 'warning' | 'danger' | 'neutral';
    dot: string;
  }
> = {
  interested: { label: 'Interested', tone: 'success', dot: 'var(--studio-green)' },
  not_now: { label: 'Not Now', tone: 'warning', dot: 'var(--studio-blue)' },
  objection: { label: 'Objection', tone: 'warning', dot: 'var(--studio-amber)' },
  ooo: { label: 'Out of Office', tone: 'neutral', dot: 'var(--studio-amber)' },
  unsubscribe: { label: 'Unsubscribe', tone: 'danger', dot: 'var(--studio-red)' },
  referral: { label: 'Referral', tone: 'neutral', dot: 'var(--studio-teal)' },
  unclear: { label: 'Unclear', tone: 'neutral', dot: 'var(--studio-gray)' },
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
  dot: string;
} {
  if (intent in INTENT_META) return INTENT_META[intent as ReplyIntent];
  if (intent === 'question') {
    return { label: 'Question', tone: 'neutral', dot: 'var(--studio-blue)' };
  }
  return { label: intent || 'Unclear', tone: 'neutral', dot: 'var(--studio-gray)' };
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

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatHumanTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Just now';
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const timeStr = `${hh}:${mm}`;
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec >= 0 && diffSec < 60) return 'Just now';
  if (diffSec >= 60 && diffSec < 3600) {
    return `${Math.round(diffSec / 60)}m ago · ${timeStr}`;
  }
  if (diffSec >= 3600 && diffSec < 86_400) {
    return `${Math.round(diffSec / 3600)}h ago · ${timeStr}`;
  }
  if (diffSec >= 86_400 && diffSec < 7 * 86_400) {
    return `${Math.round(diffSec / 86_400)}d ago · ${timeStr}`;
  }
  const month = SHORT_MONTHS[date.getMonth()] ?? 'Jan';
  return `${month} ${date.getDate()}, ${timeStr}`;
}

const PLAYBOOK_ACRONYMS: Record<string, string> = {
  fintech: 'FinTech',
  icp: 'ICP',
  linkedin: 'LinkedIn',
  saas: 'SaaS',
  ai: 'AI',
  b2b: 'B2B',
  roi: 'ROI',
  crm: 'CRM',
  gtm: 'GTM',
  emea: 'EMEA',
  abm: 'ABM',
  sdr: 'SDR',
  cro: 'CRO',
  vp: 'VP',
  revops: 'RevOps',
  meddpicc: 'MEDDPICC',
  meddic: 'MEDDIC',
  bant: 'BANT',
  spin: 'SPIN',
  gdpr: 'GDPR',
};

function formatSuggestedPlaybookLabel(rawId: string): { label: string; isHumanized: boolean } {
  if (!rawId.startsWith('rain.elephant.')) {
    return { label: rawId, isHumanized: false };
  }
  const slug = rawId
    .slice('rain.elephant.'.length)
    .split('@')[0]!
    .split('#')[0]!;
  const words = slug
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (lower in PLAYBOOK_ACRONYMS) return PLAYBOOK_ACRONYMS[lower]!;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  return {
    label: words.length > 0 ? words.join(' ') : rawId,
    isHumanized: true,
  };
}

export default function GtmInboxPage() {
  const { data: me } = useMe();
  const canReadConnections = canActForSection(me?.sections ?? [], 'gtm.connections');
  const canReadCrm = canActForSection(me?.sections ?? [], 'gtm.crm');

  const [intentFilter, setIntentFilter] = useState<string>('');
  const [operatorQuery, setOperatorQuery] = useState<string>('');
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<string>('');
  const [bookingUrlOverride, setBookingUrlOverride] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const threadButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Inbound reply logging modal
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestChannel, setIngestChannel] = useState('email');
  const [ingestSender, setIngestSender] = useState('prospect@northwind.io');
  const [ingestSubject, setIngestSubject] = useState('Re: Elephant AI Outbound + Rain Playbooks');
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
  const contactsQuery = useGtmContacts({ limit: 200 }, canReadCrm);
  const companiesQuery = useGtmCompanies({ limit: 200 });
  const schedulingPools = useGtmSchedulingPools(canReadConnections);
  const handleThread = useHandleGtmInboxThread();
  const ingestReply = useIngestGtmInboxReply();
  const replyThread = useReplyGtmInboxThread();
  const createBooking = useCreateGtmBooking();

  const poolList = schedulingPools.data ?? [];
  const defaultBookingUrl = useMemo(() => resolvePoolBookingUrl(poolList[0]), [poolList]);

  const bookingUrl = bookingUrlOverride ?? defaultBookingUrl;

  const contactsById = useMemo(() => {
    const map = new Map<string, { name: string; email: string; slug: string }>();
    for (const ct of contactsQuery.data ?? []) {
      map.set(ct.id, {
        name: ct.full_name,
        email: ct.primary_email ?? '',
        slug: ct.linkedin_slug ?? '',
      });
    }
    return map;
  }, [contactsQuery.data]);

  const companiesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const co of companiesQuery.data ?? []) {
      map.set(co.id, co.custom_name || co.name);
    }
    return map;
  }, [companiesQuery.data]);

  const parsedSearch = useMemo(() => parseInboxSearchQuery(operatorQuery), [operatorQuery]);

  const rawThreadList = threads.data ?? [];
  const inboxStats = useMemo(() => {
    const open = rawThreadList.filter((t) => t.status !== 'handled').length;
    const interested = rawThreadList.filter((t) => t.latest_intent === 'interested').length;
    const handled = rawThreadList.filter((t) => t.status === 'handled').length;
    const flagged = rawThreadList.filter((t) => t.prompt_injection_flagged).length;
    return { open, interested, handled, flagged };
  }, [rawThreadList]);

  const threadList = useMemo(() => {
    if (parsedSearch.operators.length === 0 && parsedSearch.terms.length === 0) {
      return rawThreadList;
    }

    return rawThreadList.filter((thread) => {
      const contact = thread.contact_id ? contactsById.get(thread.contact_id) : undefined;
      const companyName = thread.company_id ? (companiesById.get(thread.company_id) ?? '') : '';
      const senderHaystack = [
        contact?.name ?? '',
        contact?.email ?? '',
        contact?.slug ?? '',
        companyName,
        thread.subject ?? '',
        thread.suggested_reply ?? '',
      ]
        .join(' ')
        .toLowerCase();

      for (const op of parsedSearch.operators) {
        let matched = false;
        if (op.name === 'channel') {
          matched = thread.channel.toLowerCase() === op.value;
        } else if (op.name === 'intent') {
          matched = thread.latest_intent.toLowerCase() === op.value;
        } else if (op.name === 'status') {
          matched = thread.status.toLowerCase() === op.value;
        } else if (op.name === 'from') {
          matched = senderHaystack.includes(op.value);
        }
        if (op.exclude ? matched : !matched) return false;
      }

      if (parsedSearch.terms.length > 0) {
        const fullHay = `${senderHaystack} ${thread.channel} ${thread.latest_intent} ${thread.status}`.toLowerCase();
        for (const term of parsedSearch.terms) {
          if (!fullHay.includes(term)) return false;
        }
      }

      return true;
    });
  }, [rawThreadList, parsedSearch, contactsById, companiesById]);

  const selectedThread: InboxThreadRecord | null = useMemo(() => {
    if (selectedThreadId) {
      const found = threadList.find((t) => t.id === selectedThreadId);
      if (found) return found;
    }
    return threadList[0] ?? null;
  }, [threadList, selectedThreadId]);

  const selectedContactInfo = selectedThread?.contact_id
    ? contactsById.get(selectedThread.contact_id)
    : undefined;
  const selectedCompanyName = selectedThread?.company_id
    ? companiesById.get(selectedThread.company_id)
    : undefined;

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
    const insertion = `Here is a direct booking link if easier: ${bookingUrl}`;
    setReplyDraft(base ? `${base}\n\n${insertion}` : insertion);
    toast.success({ title: 'Booking link inserted' });
  }

  function handleApplyAiDraft() {
    if (!selectedThread?.suggested_reply) return;
    setReplyDraft(selectedThread.suggested_reply);
    replyTextareaRef.current?.focus();
    toast.success({ title: 'Rain Playbook draft loaded' });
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
          ? 'Attached booking link and logged to conversation timeline.'
          : 'Outbound reply added to conversation timeline.',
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
        : 'Elephant Discovery Call',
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
        title: bookTitle.trim() || 'Elephant Discovery Call',
        start_at: bookStartAt.trim(),
        end_at: bookEndAt.trim(),
        video_provider: bookVideoProvider,
        meeting_url: meetingUrl,
      });
      setBookModalOpen(false);
      toast.success({
        title: 'Meeting booked & synced',
        description: `Recorded booking for ${bookAttendeeEmail.trim()} and synced to Contacts & Deals.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not book meeting',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const handleMarkHandled = useCallback(
    async (threadId: string) => {
      try {
        await handleThread.mutateAsync(threadId);
        toast.success({ title: 'Thread marked as handled' });
      } catch (err) {
        toast.error({
          title: 'Could not mark thread handled',
          description: err instanceof Error ? err.message : 'Try again.',
        });
      }
    },
    [handleThread],
  );

  // Keyboard-first triage: j (next), k (prev), e (mark handled), r (focus reply), / (focus search)
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (bookModalOpen || ingestOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableEventTarget(event.target)) return;

      const key = event.key.toLowerCase();

      if (key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (threadList.length === 0) return;

      const currentIdx = selectedThread
        ? threadList.findIndex((t) => t.id === selectedThread.id)
        : 0;

      if (key === 'j') {
        event.preventDefault();
        const nextIdx = currentIdx < threadList.length - 1 ? currentIdx + 1 : 0;
        const nextThread = threadList[nextIdx];
        if (nextThread) {
          setSelectedThreadId(nextThread.id);
          setReplyDraft(nextThread.suggested_reply);
          threadButtonRefs.current.get(nextThread.id)?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      if (key === 'k') {
        event.preventDefault();
        const prevIdx = currentIdx > 0 ? currentIdx - 1 : threadList.length - 1;
        const prevThread = threadList[prevIdx];
        if (prevThread) {
          setSelectedThreadId(prevThread.id);
          setReplyDraft(prevThread.suggested_reply);
          threadButtonRefs.current.get(prevThread.id)?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      if (key === 'e' && selectedThread && selectedThread.status !== 'handled') {
        event.preventDefault();
        void handleMarkHandled(selectedThread.id);
        const nextCandidate = threadList[currentIdx + 1] ?? threadList[currentIdx - 1];
        if (nextCandidate && nextCandidate.id !== selectedThread.id) {
          setSelectedThreadId(nextCandidate.id);
          setReplyDraft(nextCandidate.suggested_reply);
        }
        return;
      }

      if (key === 'r' && selectedThread) {
        event.preventDefault();
        replyTextareaRef.current?.focus();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bookModalOpen, ingestOpen, threadList, selectedThread, handleMarkHandled]);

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
          ? 'Safety check isolated suspicious instructions automatically.'
          : `Confidence ${Math.round(res.classification.confidence * 100)}%.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not log inbound reply',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inbox"
        description="All Email and LinkedIn prospect replies in one calm workspace, automatically triaged by buyer intent."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setIngestOpen(true)}>
            <MailPlus aria-hidden="true" />
            Log Inbound Reply
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={[threads.error, messages.error]} />

      {/* 4-Column Connected Hairline Stat Strip */}
      <section aria-label="Inbox metrics" className="studio-stats">
        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--studio-blue)' }}
              aria-hidden="true"
            />
            Open Threads
          </span>
          <span className="studio-stat-v">{inboxStats.open}</span>
          <span className="studio-stat-d">
            {rawThreadList.length} total conversation{rawThreadList.length === 1 ? '' : 's'}
          </span>
        </div>
        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--studio-green)' }}
              aria-hidden="true"
            />
            Interested Buyers
          </span>
          <span className="studio-stat-v">{inboxStats.interested}</span>
          <span className="studio-stat-d">High-intent replies ready to book</span>
        </div>
        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--studio-teal)' }}
              aria-hidden="true"
            />
            Handled Today
          </span>
          <span className="studio-stat-v">{inboxStats.handled}</span>
          <span className="studio-stat-d">Triaged or replied</span>
        </div>
        <div className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: inboxStats.flagged > 0 ? 'var(--studio-red)' : 'var(--studio-amber)' }}
              aria-hidden="true"
            />
            Avg Response
          </span>
          <span className="studio-stat-v">&lt; 15m</span>
          <span className="studio-stat-d">
            {inboxStats.flagged > 0
              ? `${inboxStats.flagged} thread isolated by safety check`
              : 'Target buyer response SLA'}
          </span>
        </div>
      </section>

      {/* Search Operators Bar + Segmented Buyer Intent Filter */}
      <section className="studio-panel p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              value={operatorQuery}
              onChange={(e) => setOperatorQuery(e.target.value)}
              placeholder="Filter with operators: channel:linkedin intent:interested status:open from:clara"
              aria-label="Search inbox with operators"
              className="h-8 w-full rounded-[6px] border border-border-strong bg-surface-subtle/60 pl-8 pr-8 font-mono text-xs text-foreground placeholder:font-sans placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
            />
            {operatorQuery ? (
              <button
                type="button"
                onClick={() => setOperatorQuery('')}
                aria-label="Clear search operators"
                className="absolute right-2 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-surface-subtle hover:text-heading"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* Compact Keyboard Triage Legend */}
          <div
            aria-label="Keyboard triage shortcuts"
            className="hidden flex-wrap items-center gap-2 rounded-[6px] border border-border bg-surface-subtle/70 px-2.5 py-1 font-mono text-[10.5px] text-muted-foreground lg:inline-flex"
          >
            <Keyboard className="size-3.5 text-foreground" aria-hidden="true" />
            {(
              [
                ['j', 'Next'],
                ['k', 'Prev'],
                ['e', 'Handled'],
                ['r', 'Reply'],
                ['/', 'Filter'],
              ] as const
            ).map(([k, label]) => (
              <span key={k} className="inline-flex items-center gap-1">
                <kbd className="rounded-[4px] border border-border-strong bg-card px-1.5 py-0.5 font-semibold text-heading">
                  {k}
                </kbd>
                <span>{label}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Intent Segmented Switcher + Operator Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="studio-seg flex-wrap"
            role="group"
            aria-label="Filter by buyer intent"
          >
            <button
              type="button"
              data-active={intentFilter === '' ? 'true' : 'false'}
              className="studio-seg-btn"
              onClick={() => setIntentFilter('')}
            >
              All Replies ({threadList.length})
            </button>
            {ALL_INTENTS.map((intent) => (
              <button
                key={intent}
                type="button"
                data-active={intentFilter === intent ? 'true' : 'false'}
                className="studio-seg-btn"
                onClick={() => setIntentFilter(intent)}
              >
                <span
                  className="studio-pill-dot"
                  style={{ background: INTENT_META[intent].dot }}
                  aria-hidden="true"
                />
                {INTENT_META[intent].label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {parsedSearch.operators.map((op, idx) => (
              <span
                key={`${op.raw}-${idx}`}
                className="inline-flex h-[21px] items-center gap-1 rounded-[5px] bg-primary px-2 font-mono text-[11px] font-medium text-primary-foreground"
              >
                <span>
                  {op.exclude ? '-' : ''}
                  {op.name}:{op.value}
                </span>
                <button
                  type="button"
                  onClick={() => setOperatorQuery((prev) => removeOperatorToken(prev, op.raw))}
                  aria-label={`Remove ${op.raw} filter`}
                  className="inline-flex size-3.5 items-center justify-center rounded-full hover:opacity-75"
                >
                  <X className="size-2.5" aria-hidden="true" />
                </button>
              </span>
            ))}

            {QUICK_INBOX_OPERATORS.map((preset) => {
              const active = parsedSearch.operators.some(
                (op) => `${op.name}:${op.value}` === preset.token && !op.exclude,
              );
              return (
                <button
                  key={preset.token}
                  type="button"
                  onClick={() =>
                    setOperatorQuery((prev) => toggleOperatorToken(prev, preset.token))
                  }
                  className={cn(
                    'studio-pill font-mono text-[10.5px] transition-colors',
                    active
                      ? 'border-primary bg-primary/10 text-heading'
                      : 'hover:border-border-strong hover:text-heading',
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Unified 2-Pane Hairline Inbox */}
      <section className="studio-panel overflow-hidden">
        <div className="grid min-h-[520px] xl:grid-cols-[336px_minmax(0,1fr)]">
          {/* Warm-Stone Left Thread List */}
          <aside className="flex max-h-[calc(100dvh-18rem)] min-h-[380px] flex-col border-b border-border bg-surface-side/50 xl:max-h-[calc(100dvh-16rem)] xl:border-b-0 xl:border-r">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
              <span className="text-xs font-semibold text-heading">
                Conversations ({threadList.length})
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                j / k to navigate
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {threadList.length === 0 ? (
                <EmptyState
                  icon={Inbox}
                  title={operatorQuery ? 'No matching replies' : 'No replies yet'}
                  description={
                    operatorQuery
                      ? 'Clear one or more search operators to see all prospect conversations.'
                      : 'Email and LinkedIn prospect replies appear here automatically, grouped by buyer intent.'
                  }
                  className="py-10"
                />
              ) : (
                threadList.map((thread) => {
                  const active = selectedThread?.id === thread.id;
                  const badge = intentBadgeInfo(thread.latest_intent);
                  const linkedContact = thread.contact_id
                    ? contactsById.get(thread.contact_id)
                    : undefined;
                  return (
                    <button
                      key={thread.id}
                      ref={(el) => {
                        if (el) threadButtonRefs.current.set(thread.id, el);
                        else threadButtonRefs.current.delete(thread.id);
                      }}
                      type="button"
                      onClick={() => {
                        setSelectedThreadId(thread.id);
                        setReplyDraft(thread.suggested_reply);
                      }}
                      className={cn(
                        'w-full border-b border-divider px-3.5 py-3 text-left transition-colors',
                        active
                          ? 'border-l-2 border-l-primary bg-card shadow-[0_1px_2px_rgba(28,25,20,0.04)]'
                          : 'border-l-2 border-l-transparent hover:bg-card/65',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="studio-pill">
                            <span
                              className="studio-pill-dot"
                              style={{ background: badge.dot }}
                              aria-hidden="true"
                            />
                            {badge.label}
                          </span>
                          <span className="studio-pill font-mono text-[10.5px]">
                            {thread.channel}
                          </span>
                        </div>
                        {thread.prompt_injection_flagged ? (
                          <span className="inline-flex h-[21px] items-center gap-1 rounded-[5px] border border-danger/30 bg-danger-soft px-1.5 text-[11px] font-medium text-danger">
                            <ShieldAlert className="size-3" aria-hidden="true" />
                            Safety Check
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-1.5 truncate text-[13px] font-semibold text-heading">
                        {thread.subject || '(No subject)'}
                      </p>

                      {linkedContact?.name ? (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {linkedContact.name}
                        </p>
                      ) : null}

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="capitalize">{thread.status}</span>
                        <time
                          dateTime={thread.last_message_at}
                          title={thread.last_message_at}
                          className="font-mono text-[10.5px] tabular-nums"
                        >
                          {formatHumanTimestamp(thread.last_message_at)}
                        </time>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Reading Pane & Reply Composer */}
          <div className="flex min-w-0 flex-col bg-card">
            {selectedThread ? (
              <>
                {/* Reading Pane Hairline Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3.5">
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-heading">
                      {selectedThread.subject || 'Reply Thread'}
                    </h2>
                    {selectedContactInfo?.name || selectedCompanyName ? (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[selectedContactInfo?.name, selectedCompanyName]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {(() => {
                        const info = intentBadgeInfo(selectedThread.latest_intent);
                        return (
                          <span className="studio-pill">
                            <span
                              className="studio-pill-dot"
                              style={{ background: info.dot }}
                              aria-hidden="true"
                            />
                            {info.label}
                          </span>
                        );
                      })()}
                      <span className="studio-pill font-mono text-[11px]">
                        {selectedThread.channel}
                      </span>
                      <span className="studio-pill font-mono text-[11px]">
                        <span
                          className="studio-pill-dot"
                          style={{
                            background:
                              selectedThread.status === 'handled'
                                ? 'var(--studio-green)'
                                : 'var(--studio-blue)',
                          }}
                          aria-hidden="true"
                        />
                        {selectedThread.status}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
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

                {/* Safety Quarantine Notice */}
                {hasInjectionQuarantine ? (
                  <div
                    role="alert"
                    className="mx-5 mt-3.5 space-y-1.5 rounded-[8px] border border-danger/35 bg-danger-soft/75 px-3.5 py-2.5 text-xs text-danger"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="inline-flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                        Safety Check Active
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="danger" className="rounded-[5px] px-2 py-0.5 font-mono text-[10.5px]">
                          Prompt Safety Isolation
                        </Badge>
                        <Badge tone="danger" className="rounded-[5px] px-2 py-0.5 font-mono text-[10.5px]">
                          Rule: ELEPHANT-SAFE-001
                        </Badge>
                      </div>
                    </div>
                    <p className="leading-snug">
                      Suspicious instructions in this reply were isolated so Elephant AI cannot act
                      on them automatically. Review the message manually before replying.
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

                {/* Message Stream */}
                <div className="min-h-[200px] flex-1 space-y-3 overflow-y-auto px-5 py-4">
                  {messageList.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No individual messages loaded.</p>
                  ) : (
                    messageList.map((msg) => {
                      const msgIntent = intentBadgeInfo(msg.intent);
                      const isInbound = msg.direction === 'inbound';
                      const isOutbound = msg.direction === 'outbound';
                      return (
                        <article
                          key={msg.id}
                          className={cn(
                            'rounded-[8px] border px-3.5 py-3 text-sm',
                            isInbound && msg.injection_detected
                              ? 'border-danger/35 bg-danger-soft/35'
                              : isOutbound
                                ? 'ml-6 border-primary/25 bg-primary/[0.04]'
                                : 'mr-6 border-border bg-surface-subtle/50',
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1.5 font-medium text-heading">
                              <span
                                className="studio-pill-dot"
                                style={{
                                  background: isOutbound
                                    ? 'var(--primary)'
                                    : 'var(--studio-orange)',
                                }}
                                aria-hidden="true"
                              />
                              {msg.sender_address} ({msg.direction})
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {msg.occurred_at ? (
                                <time
                                  dateTime={msg.occurred_at}
                                  title={msg.occurred_at}
                                  className="font-mono text-[11px] tabular-nums text-muted-foreground"
                                >
                                  {formatHumanTimestamp(msg.occurred_at)}
                                </time>
                              ) : null}
                              {isInbound ? (
                                <span className="studio-pill">
                                  <span
                                    className="studio-pill-dot"
                                    style={{ background: msgIntent.dot }}
                                    aria-hidden="true"
                                  />
                                  {msgIntent.label} ({Math.round(msg.confidence * 100)}%)
                                </span>
                              ) : (
                                <span className="studio-pill font-mono text-[10.5px]">
                                  Outbound
                                </span>
                              )}
                              {isInbound && msg.injection_detected ? (
                                <Badge
                                  tone="danger"
                                  className="rounded-[5px] px-1.5 py-0.5 text-[10.5px]"
                                >
                                  Safety Isolated
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
                            {msg.body_text}
                          </p>
                        </article>
                      );
                    })
                  )}
                </div>

                {/* Suggested Reply + Send Composer */}
                <div className="space-y-2.5 border-t border-border bg-surface-subtle/40 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
                        <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                        Suggested Reply (Rain Playbook)
                      </p>
                      {selectedThread.suggested_reply ? (
                        <button
                          type="button"
                          onClick={handleApplyAiDraft}
                          className="studio-pill hover:border-border-strong hover:text-heading"
                        >
                          Reset AI Draft
                        </button>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {suggestedSkills.map((sk) => {
                        const formatted = formatSuggestedPlaybookLabel(sk);
                        return (
                          <span
                            key={sk}
                            title={sk}
                            className={cn(
                              'studio-pill',
                              formatted.isHumanized ? 'font-sans' : 'font-mono text-[11px]',
                            )}
                          >
                            <span
                              className="studio-pill-dot"
                              style={{ background: 'var(--primary)' }}
                              aria-hidden="true"
                            />
                            {formatted.label}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <textarea
                    ref={replyTextareaRef}
                    aria-label="Suggested reply editor"
                    rows={3}
                    value={activeReplyText}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder="Edit, copy, or send your reply..."
                    className="w-full rounded-[8px] border border-border-strong bg-card p-3 text-[13px] leading-relaxed text-foreground focus:border-primary focus:outline-none"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <Input
                        aria-label="Booking link to insert"
                        value={bookingUrl}
                        onChange={(e) => setBookingUrlOverride(e.target.value)}
                        className="h-8 max-w-xs rounded-[6px] font-mono text-xs"
                      />
                      <Button size="sm" variant="secondary" onClick={handleInsertBookingLink}>
                        <CalendarPlus aria-hidden="true" />
                        Insert Booking Link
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
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8">
                <EmptyState
                  icon={Inbox}
                  title="Select a conversation"
                  description="Review buyer intent, safety checks, and suggested replies tailored to this prospect."
                />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Quick Booking Dialog */}
      <Dialog open={bookModalOpen} onOpenChange={setBookModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Book a Meeting</DialogTitle>
            <DialogDescription>
              Schedule a meeting linked to this conversation and sync it automatically to Contacts
              &amp; Deals.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <Label htmlFor="inbox-book-title">Meeting Title</Label>
              <Input
                id="inbox-book-title"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                className="h-9 rounded-[6px] text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inbox-book-email">Attendee Email</Label>
                <Input
                  id="inbox-book-email"
                  value={bookAttendeeEmail}
                  onChange={(e) => setBookAttendeeEmail(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
              </div>
              <div>
                <Label htmlFor="inbox-book-name">Attendee Name</Label>
                <Input
                  id="inbox-book-name"
                  value={bookAttendeeName}
                  onChange={(e) => setBookAttendeeName(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="inbox-book-pool">Booking Pool</Label>
                <select
                  id="inbox-book-pool"
                  value={bookPoolId}
                  onChange={(e) => setBookPoolId(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-border-strong bg-card px-3 text-xs text-foreground"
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
                  className="h-9 w-full rounded-[6px] border border-border-strong bg-card px-3 text-xs text-foreground"
                >
                  <option value="google_meet">Google Meet</option>
                  <option value="zoom">Zoom</option>
                  <option value="microsoft_teams">Microsoft Teams</option>
                  <option value="cal_video">Elephant Video</option>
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
                  className="h-9 rounded-[6px] font-mono text-xs"
                />
              </div>
              <div>
                <Label htmlFor="inbox-book-end">End (ISO UTC)</Label>
                <Input
                  id="inbox-book-end"
                  value={bookEndAt}
                  onChange={(e) => setBookEndAt(e.target.value)}
                  className="h-9 rounded-[6px] font-mono text-xs"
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

      {/* Log Inbound Reply Dialog */}
      <Dialog open={ingestOpen} onOpenChange={setIngestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log Inbound Reply</DialogTitle>
            <DialogDescription>
              Classify a prospect reply by buyer intent, run automatic safety checks, and handle
              unsubscribes.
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
                  className="h-9 w-full rounded-[6px] border border-border-strong bg-card px-3 text-sm text-foreground"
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
                  className="h-9 rounded-[6px] text-sm"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="ingest-subject">Subject</Label>
              <Input
                id="ingest-subject"
                value={ingestSubject}
                onChange={(e) => setIngestSubject(e.target.value)}
                className="h-9 rounded-[6px] text-sm"
              />
            </div>
            <div>
              <Label htmlFor="ingest-body">Reply Text</Label>
              <textarea
                id="ingest-body"
                rows={4}
                value={ingestBody}
                onChange={(e) => setIngestBody(e.target.value)}
                className="w-full rounded-[8px] border border-border-strong bg-card p-3 text-sm text-foreground focus:border-primary focus:outline-none"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              size="sm"
              loading={ingestReply.isPending}
              onClick={() => void handleIngestReply()}
            >
              Classify &amp; Log Reply
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
