import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContactRecord } from '@vision/gtm-contract';
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plug,
  Puzzle,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { gtmV2Fetch } from '@/lib/gtm-v2';
import { useBridgeExtension } from '@/lib/linkedin-bridge';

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

type OutreachMode = 'invite' | 'dm';

interface BridgeStatusResponse {
  connected?: boolean;
  paired?: boolean;
  mode?: string;
  display_name?: string | null;
  account_label?: string | null;
  session_present?: boolean;
  queued_count?: number;
  pending_count?: number;
  sent_last_24h?: number;
  daily_send_cap?: number;
  extension_version?: string | null;
  last_seen_at?: string | null;
  last_error?: string | null;
}

interface PairTokenResponse {
  token?: string;
  pair_token?: string;
  pairing_token?: string;
  expires_at?: string | null;
  ttl_seconds?: number | null;
}

interface QueueBridgeResponse {
  id?: string;
  outbox_id?: string;
  status?: string;
  channel?: string;
  humanizer_passed?: boolean;
  humanizer?: { passed?: boolean; violations?: string[] };
  gate_report_json?: { humanizer?: { passed?: boolean; violations?: string[] } };
  message?: string;
}

const INVITE_MAX_CHARS = 300;
const DM_MAX_CHARS = 8000;

const HUMANIZER_CLICHE_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\u2014/, reason: 'Contains an em dash' },
  { pattern: /\bhope this (?:email |message |note )?finds you well\b/i, reason: 'Avoid generic opener' },
  { pattern: /\bjust touching base\b|\bcircle back\b|\bsynergy\b/i, reason: 'Avoid corporate filler' },
  { pattern: /\bdelve into\b|\bgame[- ]changer\b|\brevolutionize\b/i, reason: 'Avoid AI hype wording' },
];

function evaluateLocalHumanizer(text: string, mode: OutreachMode): {
  passed: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  const trimmed = text.trim();
  if (mode === 'invite' && trimmed.length > INVITE_MAX_CHARS) {
    issues.push(`Connection invite exceeds ${INVITE_MAX_CHARS} characters`);
  }
  for (const rule of HUMANIZER_CLICHE_PATTERNS) {
    if (rule.pattern.test(trimmed)) issues.push(rule.reason);
  }
  return { passed: issues.length === 0, issues };
}

function safeLinkedInProfileUrl(contact: ContactRecord | null): string | null {
  if (!contact) return null;
  const raw = contact.linkedin_url?.trim();
  if (raw) {
    try {
      const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {
      // fall through to slug
    }
  }
  const slug = contact.linkedin_slug?.trim();
  if (slug && /^[A-Za-z0-9%_-]{2,120}$/.test(slug)) {
    return `https://www.linkedin.com/in/${slug}`;
  }
  return null;
}

function extractPairToken(res: PairTokenResponse): string | null {
  const raw = res.token ?? res.pair_token ?? res.pairing_token;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
}

function parseServerHumanizer(res: QueueBridgeResponse): { passed: boolean; violations: string[] } {
  const nested = res.humanizer ?? res.gate_report_json?.humanizer;
  if (nested) {
    const violations = Array.isArray(nested.violations) ? nested.violations : [];
    const passed = typeof nested.passed === 'boolean' ? nested.passed : violations.length === 0;
    return { passed, violations };
  }
  if (typeof res.humanizer_passed === 'boolean') {
    return { passed: res.humanizer_passed, violations: [] };
  }
  return { passed: true, violations: [] };
}

function pickInitialContact(
  contacts: readonly ContactRecord[],
  initialContactId?: string | null,
): string {
  if (initialContactId && contacts.some((c) => c.id === initialContactId)) {
    return initialContactId;
  }
  const withLinkedIn = contacts.find((c) => Boolean(c.linkedin_url || c.linkedin_slug));
  return withLinkedIn?.id ?? contacts[0]?.id ?? '';
}

export function LinkedInOutreachPanel({
  contacts,
  bookingUrl,
  initialContactId,
}: LinkedInOutreachPanelProps) {
  const qc = useQueryClient();
  const bridge = useBridgeExtension(true);

  const [selectedContactId, setSelectedContactId] = useState<string>(() =>
    pickInitialContact(contacts, initialContactId),
  );
  const [mode, setMode] = useState<OutreachMode>('dm');
  const [messageText, setMessageText] = useState('');
  const [manualToken, setManualToken] = useState<{ token: string; expiresAt: string | null } | null>(
    null,
  );
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [lastQueued, setLastQueued] = useState<{
    id: string;
    contactName: string;
    mode: OutreachMode;
    humanizerPassed: boolean;
    violations: string[];
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (initialContactId && contacts.some((c) => c.id === initialContactId)) {
      setSelectedContactId(initialContactId);
    } else if (!selectedContactId || !contacts.some((c) => c.id === selectedContactId)) {
      setSelectedContactId(pickInitialContact(contacts, initialContactId));
    }
  }, [contacts, initialContactId, selectedContactId]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [messageText]);

  const statusQuery = useQuery({
    queryKey: ['gtm-v2', 'linkedin-bridge-status'],
    queryFn: ({ signal }) =>
      gtmV2Fetch<BridgeStatusResponse>('/outreach/linkedin-bridge/status', { signal }),
    retry: false,
  });

  const pairMutation = useMutation({
    mutationFn: () =>
      gtmV2Fetch<PairTokenResponse>('/outreach/linkedin-bridge/pair-token', {
        method: 'POST',
        body: {},
      }),
    onSuccess: async (res) => {
      const token = extractPairToken(res);
      if (!token) {
        toast.error({
          title: 'Could not generate pairing token',
          description: 'No pairing token was returned by Elephant Core.',
        });
        return;
      }

      if (bridge.detected) {
        const result = await bridge.pair(token);
        if (result.ok) {
          setManualToken(null);
          setShowSetupGuide(false);
          void qc.invalidateQueries({ queryKey: ['gtm-v2', 'linkedin-bridge-status'] });
          toast.success({
            title: 'Elephant LinkedIn Bridge paired',
            description: 'Your browser extension is now connected for live sync.',
          });
          return;
        }
        toast.error({
          title: 'Automatic pairing did not finish',
          description: result.error ?? 'Paste the pairing token in the extension popup instead.',
        });
      }

      setManualToken({ token, expiresAt: res.expires_at ?? null });
      setShowSetupGuide(true);
      toast.success({
        title: 'Pairing token ready (15 min)',
        description: 'Copy the token below and paste it into the Elephant LinkedIn Bridge popup.',
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not mint pairing token',
        description: err instanceof Error ? err.message : 'Check GTM Core connectivity.',
      });
    },
  });

  const queueMutation = useMutation({
    mutationFn: async (payload: {
      contact: ContactRecord;
      mode: OutreachMode;
      text: string;
    }) => {
      const channel = payload.mode === 'invite' ? 'linkedin_invite' : 'linkedin_dm';
      const trimmedBooking = bookingUrl.trim();
      const includesBooking = trimmedBooking.length > 0 && payload.text.includes(trimmedBooking);
      return gtmV2Fetch<QueueBridgeResponse>('/outreach/linkedin-bridge/queue', {
        method: 'POST',
        body: {
          contact_id: payload.contact.id,
          channel,
          mode: payload.mode,
          message: payload.text,
          body_text: payload.text,
          recipient_linkedin_url: safeLinkedInProfileUrl(payload.contact),
          recipient_slug: payload.contact.linkedin_slug ?? null,
          booking_url: includesBooking ? trimmedBooking : null,
        },
      });
    },
    onSuccess: (res, vars) => {
      const verdict = parseServerHumanizer(res);
      setLastQueued({
        id: res.id ?? res.outbox_id ?? 'queued',
        contactName: vars.contact.full_name,
        mode: vars.mode,
        humanizerPassed: verdict.passed,
        violations: verdict.violations,
      });
      setMessageText('');
      if (bridge.detected) bridge.nudge();
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'linkedin-bridge-status'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outbox'] });
      toast.success({
        title:
          vars.mode === 'invite'
            ? 'LinkedIn invitation queued'
            : 'LinkedIn direct message queued',
        description: `Queued for ${vars.contact.full_name} via Elephant Bridge.`,
      });
      textareaRef.current?.focus();
    },
    onError: (err) => {
      toast.error({
        title: 'Could not queue LinkedIn message',
        description: err instanceof Error ? err.message : 'Try again or use Copy & Open Profile.',
      });
    },
  });

  const selectedContact = useMemo(
    () => contacts.find((c) => c.id === selectedContactId) ?? null,
    [contacts, selectedContactId],
  );

  const profileUrl = useMemo(() => safeLinkedInProfileUrl(selectedContact), [selectedContact]);

  const serverStatus = statusQuery.data ?? null;
  const isExtensionConnected = Boolean(
    (bridge.detected && bridge.status?.paired) ||
      serverStatus?.connected ||
      serverStatus?.paired,
  );
  const dailyCap = serverStatus?.daily_send_cap ?? 25;
  const sent24h = serverStatus?.sent_last_24h ?? 0;
  const sentRatio = dailyCap > 0 ? Math.min(1, sent24h / dailyCap) : 0;

  const maxChars = mode === 'invite' ? INVITE_MAX_CHARS : DM_MAX_CHARS;
  const charCount = messageText.length;
  const overLimit = charCount > maxChars;
  const localHumanizer = useMemo(
    () => evaluateLocalHumanizer(messageText, mode),
    [messageText, mode],
  );
  const canQueue = Boolean(
    selectedContact && messageText.trim().length > 0 && !overLimit && !queueMutation.isPending,
  );

  function handleInsertBookingLink() {
    const cleanUrl = bookingUrl.trim();
    if (!cleanUrl) return;
    setMessageText((prev) => {
      if (prev.includes(cleanUrl)) return prev;
      const trimmed = prev.trimEnd();
      if (!trimmed) {
        return `Happy to share a direct booking link if useful: ${cleanUrl}`;
      }
      return `${trimmed}\n\nBook a quick slot here: ${cleanUrl}`;
    });
    textareaRef.current?.focus();
  }

  async function handleCopyAndOpenProfile() {
    const text = messageText.trim();
    if (text && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // clipboard permission unavailable in some embedded contexts
      }
    }
    if (profileUrl) {
      window.open(profileUrl, '_blank', 'noopener,noreferrer');
      toast.success({
        title: text ? 'Copied & opened LinkedIn profile' : 'Opened LinkedIn profile',
        description: selectedContact
          ? `Paste directly into ${selectedContact.full_name}'s LinkedIn window.`
          : 'LinkedIn profile opened in a new tab.',
      });
    } else {
      toast.success({
        title: 'Message copied to clipboard',
        description: 'Add a LinkedIn profile URL on this contact to open it in one click.',
      });
    }
  }

  async function handleCopyToken() {
    if (!manualToken?.token) return;
    try {
      await navigator.clipboard.writeText(manualToken.token);
      toast.success({
        title: 'Pairing token copied',
        description: 'Paste it in the Elephant LinkedIn Bridge popup under Bridge Settings.',
      });
    } catch {
      toast.error({
        title: 'Clipboard unavailable',
        description: 'Select and copy the pairing token manually.',
      });
    }
  }

  function handleQueueSubmit(event?: SyntheticEvent) {
    event?.preventDefault();
    if (!canQueue || !selectedContact) return;
    queueMutation.mutate({
      contact: selectedContact,
      mode,
      text: messageText.trim(),
    });
  }

  return (
    <section
      aria-label="LinkedIn Outreach and Bridge"
      className="overflow-hidden rounded-2xl border border-border bg-card shadow-card"
    >
      {/* Live Extension Status Bar (Averse dark header strip) */}
      <div className="border-b border-averse-mid/60 bg-averse px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-pousse/35 bg-averse-mid text-pousse">
              <LinkedInIcon className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold tracking-tight text-white">
                  Elephant LinkedIn Bridge
                </h3>
                <span
                  aria-live="polite"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em]',
                    isExtensionConnected
                      ? 'bg-pousse text-averse'
                      : 'bg-eclaircie-soft text-averse',
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      isExtensionConnected ? 'bg-averse' : 'bg-averse/75',
                    )}
                    aria-hidden="true"
                  />
                  {isExtensionConnected ? 'Extension Connected' : 'Assisted Manual Ready'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-white/75">
                {isExtensionConnected
                  ? `${bridge.status?.accountName ?? serverStatus?.display_name ?? 'Personal LinkedIn session'} active · ${serverStatus?.queued_count ?? 0} queued`
                  : bridge.detected
                    ? `Chrome extension v${bridge.status?.version || '1.0.0'} detected in this browser. Click Pair Extension for one-click sync.`
                    : 'Pair the Chrome bridge for direct queueing, or use 1-click Copy & Open LinkedIn Profile.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="w-36">
              <div className="flex items-baseline justify-between font-mono text-[10.5px] text-white/75">
                <span>24h cap</span>
                <span className="font-semibold text-white tabular-nums">
                  {sent24h}/{dailyCap}
                </span>
              </div>
              <div
                className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15"
                role="progressbar"
                aria-valuenow={Math.round(sentRatio * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="LinkedIn messages sent in the last 24 hours"
              >
                <div
                  className="h-full origin-left rounded-full bg-pousse transition-transform duration-300"
                  style={{ transform: `scaleX(${sentRatio})` }}
                />
              </div>
            </div>

            {isExtensionConnected ? (
              <button
                type="button"
                onClick={() => {
                  bridge.nudge();
                  void statusQuery.refetch();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse"
              >
                <RefreshCw
                  className={cn('size-3.5', statusQuery.isFetching && 'animate-spin')}
                  aria-hidden="true"
                />
                <span>Sync Now</span>
              </button>
            ) : null}

            <button
              type="button"
              disabled={pairMutation.isPending}
              onClick={() => pairMutation.mutate()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-3.5 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse disabled:opacity-55"
            >
              {pairMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plug className="size-3.5" aria-hidden="true" />
              )}
              <span>Pair Extension</span>
            </button>
          </div>
        </div>

        {/* Manual pairing token + Chrome Unpacked setup instructions */}
        {manualToken || showSetupGuide ? (
          <div className="mt-4 rounded-xl border border-white/15 bg-averse-deep/85 p-4 text-xs text-white">
            {manualToken ? (
              <div className="grid gap-2">
                <div className="flex items-center gap-2 font-semibold text-pousse">
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  <span>Pairing token (valid for 15 minutes)</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    readOnly
                    value={manualToken.token}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="LinkedIn Bridge pairing token"
                    className="h-9 min-w-[220px] flex-1 rounded-lg border border-white/15 bg-averse px-3 font-mono text-xs text-white focus-visible:outline-2 focus-visible:outline-pousse"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyToken()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-pousse px-3 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90"
                  >
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span>Copy Pairing Token</span>
                  </button>
                </div>
              </div>
            ) : null}

            <ol className="mt-3 grid gap-2 border-t border-white/10 pt-3 text-white/80 sm:grid-cols-3">
              <li className="flex items-start gap-2">
                <Puzzle className="mt-0.5 size-3.5 shrink-0 text-pousse" aria-hidden="true" />
                <span>
                  1. Open <code className="font-mono text-white">chrome://extensions</code>, turn on
                  Developer mode, click <strong>Load unpacked</strong>, and select{' '}
                  <code className="font-mono text-white">extensions/elephant-linkedin-bridge</code>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <UserCheck className="mt-0.5 size-3.5 shrink-0 text-pousse" aria-hidden="true" />
                <span>
                  2. Stay signed in to <code className="font-mono text-white">linkedin.com</code> in
                  the same Chrome profile.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <KeyRound className="mt-0.5 size-3.5 shrink-0 text-pousse" aria-hidden="true" />
                <span>
                  3. Paste the pairing token in the extension popup under Bridge Settings and click
                  Save, or reload this tab for one-click pairing.
                </span>
              </li>
            </ol>
          </div>
        ) : null}
      </div>

      {/* Main Two-Column Outreach Workspace */}
      <div className="grid gap-5 p-5 lg:grid-cols-[290px_1fr]">
        {/* Left: Contact Picker */}
        <div className="grid content-start gap-2.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
              Select Prospect
            </span>
            <span className="font-mono text-[11px] text-ardoise tabular-nums dark:text-muted-foreground">
              {contacts.length} loaded
            </span>
          </div>

          {contacts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-bruine/45 p-4 text-xs text-ardoise dark:bg-muted/35 dark:text-muted-foreground">
              No CRM contacts available yet. Add contacts in CRM or run a Selix brief to start
              LinkedIn outreach.
            </div>
          ) : (
            <div
              role="listbox"
              aria-label="LinkedIn prospects"
              className="grid max-h-[340px] gap-2 overflow-y-auto pr-1"
            >
              {contacts.map((contact) => {
                const selected = contact.id === selectedContactId;
                const handle =
                  contact.linkedin_slug ||
                  (contact.linkedin_url
                    ? contact.linkedin_url.replace(/^https?:\/\/(www\.)?linkedin\.com\//i, '')
                    : 'No LinkedIn URL');
                return (
                  <button
                    key={contact.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => setSelectedContactId(contact.id)}
                    className={cn(
                      'grid gap-1 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                      selected
                        ? 'border-averse bg-averse text-white dark:border-pousse'
                        : 'border-border bg-bruine/40 text-foreground hover:border-averse/45 hover:bg-bruine/75 dark:bg-muted/35 dark:hover:bg-muted/60',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{contact.full_name}</span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                          selected
                            ? 'bg-pousse text-averse'
                            : 'bg-pousse-soft text-averse',
                        )}
                      >
                        Fit {contact.fit_score}
                      </span>
                    </div>
                    {contact.title ? (
                      <span
                        className={cn(
                          'truncate text-xs',
                          selected ? 'text-white/80' : 'text-ardoise dark:text-muted-foreground',
                        )}
                      >
                        {contact.title}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        'truncate font-mono text-[10.5px]',
                        selected ? 'text-pousse' : 'text-ardoise dark:text-muted-foreground',
                      )}
                    >
                      {handle}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Mode Toggle & Auto-Growing Composer */}
        <div className="grid content-start gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="LinkedIn message mode"
              className="inline-flex rounded-full border border-border bg-bruine/60 p-1 dark:bg-muted/50"
            >
              <button
                type="button"
                aria-pressed={mode === 'invite'}
                onClick={() => setMode('invite')}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                  mode === 'invite'
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'text-ardoise hover:text-foreground dark:text-muted-foreground',
                )}
              >
                Connection Invite (300 chars)
              </button>
              <button
                type="button"
                aria-pressed={mode === 'dm'}
                onClick={() => setMode('dm')}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                  mode === 'dm'
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'text-ardoise hover:text-foreground dark:text-muted-foreground',
                )}
              >
                Direct Message
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                  : localHumanizer.issues[0] ?? 'Review tone'}
              </span>
            </div>
          </div>

          <form onSubmit={handleQueueSubmit} className="grid gap-3">
            <div className="rounded-2xl border border-border bg-bruine/35 p-3 transition-[border-color] focus-within:border-averse dark:bg-muted/30 dark:focus-within:border-pousse">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2 text-xs">
                <span className="font-medium text-heading">
                  {selectedContact ? `To: ${selectedContact.full_name}` : 'Choose a contact'}
                </span>
                {profileUrl ? (
                  <a
                    href={profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-link hover:underline"
                  >
                    <span className="max-w-[240px] truncate">{profileUrl}</span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                  </a>
                ) : null}
              </div>

              <textarea
                ref={textareaRef}
                rows={4}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    handleQueueSubmit(e);
                  }
                }}
                aria-label={
                  mode === 'invite'
                    ? 'LinkedIn connection invite note'
                    : 'LinkedIn direct message'
                }
                placeholder={
                  mode === 'invite'
                    ? 'Write a concise, personal connection invite (max 300 characters)...'
                    : 'Write a direct message grounded in a verified observation...'
                }
                className="max-h-[220px] min-h-[108px] w-full resize-none bg-transparent text-sm leading-relaxed text-foreground outline-none placeholder:text-ardoise/75 dark:placeholder:text-muted-foreground/75"
              />

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2 text-[11px]">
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
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              >
                <Calendar className="size-3.5 text-ardoise dark:text-pousse" aria-hidden="true" />
                <span>Insert Booking Link</span>
              </button>

              <button
                type="button"
                disabled={!selectedContact}
                onClick={() => void handleCopyAndOpenProfile()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              >
                <Copy className="size-3.5" aria-hidden="true" />
                <span>Copy &amp; Open LinkedIn Profile</span>
              </button>

              <button
                type="submit"
                disabled={!canQueue}
                className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
              >
                {queueMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-3.5" aria-hidden="true" />
                )}
                <span>Queue via Elephant Bridge</span>
              </button>
            </div>
          </form>

          {lastQueued ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-pousse-soft/65 px-4 py-3 text-xs text-averse"
            >
              <div className="flex items-center gap-2 font-medium">
                <Check className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  Queued {lastQueued.mode === 'invite' ? 'connection invite' : 'direct message'} for{' '}
                  <strong>{lastQueued.contactName}</strong>
                </span>
              </div>
              <span className="font-mono text-[10.5px] uppercase">
                {lastQueued.humanizerPassed ? 'Humanizer verified' : 'Tone review flagged'}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
