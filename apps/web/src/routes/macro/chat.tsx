import {
  ArrowLeft,
  Bot,
  Building2,
  CheckCircle2,
  CheckSquare,
  Columns2,
  CornerDownRight,
  FilePenLine,
  FileText,
  Globe,
  Hash,
  Info,
  Kanban,
  Link2,
  Loader2,
  MessageSquare,
  PanelRight,
  Plus,
  Search,
  Send,
  Sparkles,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  normalizeSplitRoute,
  useWorkspace,
} from '@/components/shell/WorkspaceContext';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  useConvertMessageToTask,
  useCreateMacroChannel,
  useMacroChannelMessages,
  useMacroChannels,
  useMacroMentionSearch,
  usePostMacroMessage,
  useReactMacroMessage,
  type MacroChannelMessage,
  type MacroMention,
  type MacroMentionKind,
} from '@/lib/macro-workspace';

const QUICK_EMOJIS = ['🔥', '✅', '👏', '⚡'] as const;

const ELEPHANT_QUICK_PROMPTS = [
  '@Elephant Summarize open blockers and next closing actions from this channel',
  '@Elephant Draft a concise follow-up email based on the latest thread',
  '@Elephant List tasks we should schedule on the calendar this week',
] as const;

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RN';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function displayFounderFromEmail(email: string): string {
  const local = email.split('@')[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ');
}

function mentionIcon(kind: MacroMentionKind) {
  switch (kind) {
    case 'company':
      return Building2;
    case 'contact':
      return UserRound;
    case 'deal':
      return Kanban;
    case 'channel':
      return Hash;
    case 'doc':
      return FileText;
    case 'task':
      return CheckSquare;
    case 'envelope':
      return FilePenLine;
    case 'landing':
      return Globe;
    case 'agent':
      return Bot;
    default:
      return Link2;
  }
}

function mentionDotTone(kind: MacroMentionKind): string {
  if (kind === 'agent' || kind === 'deal') return 'bg-primary';
  if (kind === 'envelope' || kind === 'landing') return 'bg-[var(--studio-amber)]';
  if (kind === 'company' || kind === 'contact') return 'bg-[var(--studio-blue)]';
  return 'bg-[var(--studio-teal)]';
}

function splitTargetForMessage(msg: MacroChannelMessage): string {
  const first = msg.mentions.find((m) => m.kind !== 'agent');
  if (first) return normalizeSplitRoute(first.href);
  return '/gtm/crm';
}

function MentionChip({
  mention,
  onSplit,
  onInspect,
}: {
  mention: MacroMention;
  onSplit: (route: string) => void;
  onInspect: (mention: MacroMention) => void;
}) {
  const Icon = mentionIcon(mention.kind);
  const displayLabel = mention.kind === 'agent' ? 'Elephant AI' : mention.label;
  return (
    <span className="studio-pill max-w-full min-w-0 gap-1.5 border-border bg-surface-subtle/75 text-heading hover:border-border-strong">
      <span className={cn('studio-pill-dot', mentionDotTone(mention.kind))} aria-hidden="true" />
      <Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      <button
        type="button"
        onClick={() => onInspect({ ...mention, label: displayLabel })}
        className="min-w-0 truncate text-left font-medium hover:underline"
        title="Inspect backlinks in right drawer"
      >
        @{displayLabel}
      </button>
      {mention.subtitle ? (
        <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground @lg:inline">
          {mention.subtitle}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => onSplit(normalizeSplitRoute(mention.href))}
        title={`Open ${displayLabel} in Split View`}
        aria-label={`Open ${displayLabel} in split view`}
        className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-card hover:text-heading"
      >
        <Columns2 className="size-2.5" aria-hidden="true" />
      </button>
    </span>
  );
}

/** Curved SVG connector for Elephant inline thread spines. */
function ThreadSpineElbow({ hasMoreBelow }: { hasMoreBelow: boolean }) {
  return (
    <svg
      viewBox="0 0 28 40"
      width={28}
      height={40}
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-border"
    >
      <path
        d={hasMoreBelow ? 'M 14 0 V 40' : 'M 14 0 V 14'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M 14 10 V 16 Q 14 23 21 23 H 28"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function isAiDirectChannel(dm: {
  id: string;
  slug: string;
  name: string;
  created_by: string;
}): boolean {
  return (
    dm.slug === 'elephant-ai' ||
    dm.id === 'dm_elephant' ||
    dm.created_by.endsWith('@elephant.rain') ||
    /\bai\b/i.test(dm.name)
  );
}

function MessageRow({
  msg,
  isReply,
  compact,
  onReact,
  onReply,
  onOpenThreadPane,
  onConvertTask,
  onSplit,
  onInspect,
  convertingId,
}: {
  msg: MacroChannelMessage;
  isReply?: boolean;
  compact?: boolean;
  onReact: (messageId: string, emoji: string) => void;
  onReply: (rootId: string) => void;
  onOpenThreadPane?: (rootId: string) => void;
  onConvertTask: (messageId: string) => void;
  onSplit: (route: string) => void;
  onInspect: (mention: MacroMention) => void;
  convertingId: string | null;
}) {
  const isAi = msg.author_role === 'ai';
  const authorLabel = isAi ? 'Elephant AI' : msg.author_name;
  const replyRootId = msg.parent_id ?? msg.id;

  return (
    <div
      className={cn(
        'group relative flex min-w-0 items-start gap-2.5 rounded-[8px] px-2.5 py-2 transition-colors hover:bg-surface-subtle/70',
        isReply && 'py-1.5',
      )}
    >
      {/* Avatar */}
      <div
        className={cn(
          'mt-0.5 inline-flex shrink-0 items-center justify-center rounded-[6px] border font-mono text-[10.5px] font-semibold',
          isReply || compact ? 'size-6 text-[9.5px]' : 'size-7',
          isAi
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-surface-subtle text-heading',
        )}
      >
        {isAi ? (
          <Bot className={isReply || compact ? 'size-3' : 'size-3.5'} aria-hidden="true" />
        ) : (
          initialsFromName(authorLabel)
        )}
      </div>

      {/* Message Body */}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12.5px] font-semibold text-heading">{authorLabel}</span>
          {isAi ? (
            <span className="studio-pill h-[18px] border-primary/25 bg-success-soft/75 px-1.5 text-[10px] text-success-text">
              <Sparkles className="size-2.5" aria-hidden="true" />
              <span>AI</span>
            </span>
          ) : null}
          <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
            {formatShortTime(msg.created_at)}
          </span>
          {msg.converted_task_id ? (
            <Link
              to={`/tasks?task=${encodeURIComponent(msg.converted_task_id)}`}
              className="studio-pill h-[18px] border-primary/25 bg-success-soft/70 px-1.5 font-mono text-[10px] text-success-text hover:underline"
            >
              <CheckCircle2 className="size-2.5" aria-hidden="true" />
              <span>Task created</span>
            </Link>
          ) : null}
        </div>

        <p className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[13.5px] leading-relaxed text-foreground">
          {msg.body}
        </p>

        {/* Structured @Mentions */}
        {msg.mentions.length > 0 ? (
          <div className="flex min-w-0 flex-wrap gap-1.5 pt-0.5">
            {msg.mentions.map((mention) => (
              <MentionChip
                key={`${mention.kind}-${mention.id}`}
                mention={mention}
                onSplit={onSplit}
                onInspect={onInspect}
              />
            ))}
          </div>
        ) : null}

        {/* Attachments */}
        {msg.attachments.length > 0 ? (
          <div className="flex min-w-0 flex-wrap gap-1.5 pt-0.5">
            {msg.attachments.map((att) => (
              <Link
                key={att.href}
                to={att.href}
                className="studio-pill max-w-full min-w-0 gap-1.5 text-heading hover:border-border-strong"
              >
                <FilePenLine
                  className="size-3 shrink-0 text-[var(--studio-amber)]"
                  aria-hidden="true"
                />
                <span className="truncate">{att.label}</span>
              </Link>
            ))}
          </div>
        ) : null}

        {/* Reactions */}
        {msg.reactions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {msg.reactions.map((rx) => (
              <button
                key={rx.emoji}
                type="button"
                onClick={() => onReact(msg.id, rx.emoji)}
                title={rx.users.join(', ')}
                className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-card px-1.5 text-xs transition-colors hover:border-border-strong hover:bg-surface-subtle"
              >
                <span>{rx.emoji}</span>
                <span className="font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                  {rx.users.length}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Hover Action Toolbar */}
      {!compact ? (
        <div className="pointer-events-none absolute -top-2.5 right-2 flex items-center gap-0.5 rounded-[7px] border border-border bg-card p-0.5 opacity-0 shadow-sm transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact(msg.id, emoji)}
              aria-label={`React with ${emoji}`}
              className="inline-flex size-6 items-center justify-center rounded-[5px] text-xs transition-colors hover:bg-surface-subtle"
            >
              {emoji}
            </button>
          ))}
          <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={() => onReply(replyRootId)}
            title="Reply inline"
            aria-label="Reply in thread"
            className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium text-foreground hover:bg-surface-subtle"
          >
            <CornerDownRight className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="hidden sm:inline">Reply</span>
          </button>
          {onOpenThreadPane ? (
            <button
              type="button"
              onClick={() => onOpenThreadPane(replyRootId)}
              title="Inspect thread in right column"
              aria-label="Open thread pane"
              className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium text-foreground hover:bg-surface-subtle"
            >
              <MessageSquare className="size-3 text-muted-foreground" aria-hidden="true" />
              <span className="hidden lg:inline">Thread</span>
            </button>
          ) : null}
          <button
            type="button"
            disabled={convertingId === msg.id}
            onClick={() => onConvertTask(msg.id)}
            title="Convert message to Task"
            aria-label="Convert to task"
            className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium text-foreground hover:bg-success-soft hover:text-success-text disabled:opacity-50"
          >
            <CheckSquare className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="hidden md:inline">To Task</span>
          </button>
          <button
            type="button"
            onClick={() => onSplit(splitTargetForMessage(msg))}
            title="Open context beside in Split View"
            aria-label="Split beside"
            className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium text-foreground hover:bg-surface-subtle"
          >
            <Columns2 className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="hidden md:inline">Split</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default function MessagesPage() {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const { openSplit, inspectEntity } = useWorkspace();

  useEffect(() => {
    if (!pathname.startsWith('/chat')) return;
    const previous = document.title;
    document.title = 'Messages · Elephant';
    return () => {
      document.title = previous;
    };
  }, [pathname]);

  const channelsQuery = useMacroChannels();
  const createChannel = useCreateMacroChannel();

  const channels = channelsQuery.data ?? [];
  const channelParam = params.get('channel');
  const activeChannelId = useMemo(() => {
    if (channelParam && channels.some((ch) => ch.id === channelParam)) {
      return channelParam;
    }
    const deals = channels.find((ch) => ch.id === 'chan_deals');
    return deals?.id ?? channels[0]?.id ?? 'chan_deals';
  }, [channelParam, channels]);

  const messagesQuery = useMacroChannelMessages(activeChannelId, Boolean(activeChannelId));
  const postMessage = usePostMacroMessage(activeChannelId);
  const reactMessage = useReactMacroMessage(activeChannelId);
  const convertToTask = useConvertMessageToTask(activeChannelId);

  // Sidebar search + 3rd pane (info / focused thread) state
  const [channelSearch, setChannelSearch] = useState('');
  const [rightPaneOpen, setRightPaneOpen] = useState(true);
  const [focusedThreadId, setFocusedThreadId] = useState<string | null>(null);
  const [paneReplyDraft, setPaneReplyDraft] = useState('');

  // Inline thread expansion & reply states
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [convertingId, setConvertingId] = useState<string | null>(null);

  // Main composer + @mention autocomplete
  const [draft, setDraft] = useState('');
  const [selectedMentions, setSelectedMentions] = useState<MacroMention[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // New channel dialog
  const [newChannelOpen, setNewChannelOpen] = useState(params.get('new') === '1');
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');
  const [newChannelKind, setNewChannelKind] = useState<'channel' | 'dm'>('channel');

  useEffect(() => {
    if (params.get('new') === '1') {
      setNewChannelOpen(true);
    }
  }, [params]);

  const mentionSearchQuery = useMacroMentionSearch(
    mentionQuery ?? '',
    mentionQuery !== null,
  );
  const mentionSuggestions = mentionSearchQuery.data ?? [];

  const activeChannel =
    messagesQuery.data?.channel ?? channels.find((ch) => ch.id === activeChannelId) ?? null;
  const activeChannelName =
    activeChannel && activeChannel.kind === 'dm' && isAiDirectChannel(activeChannel)
      ? 'Elephant AI'
      : (activeChannel?.name ?? '#deals');
  const threads = messagesQuery.data?.threads ?? [];

  const focusedThread = useMemo(
    () => (focusedThreadId ? (threads.find((t) => t.root.id === focusedThreadId) ?? null) : null),
    [focusedThreadId, threads],
  );

  // Deduplicated @mentions & attachments referenced in this channel for the right info column
  const channelContextItems = useMemo(() => {
    const mentionMap = new Map<string, MacroMention>();
    const attachmentMap = new Map<string, { label: string; href: string }>();
    for (const thread of threads) {
      for (const m of [thread.root, ...thread.replies]) {
        for (const item of m.mentions) {
          if (item.kind !== 'agent') {
            mentionMap.set(`${item.kind}:${item.id}`, item);
          }
        }
        for (const att of m.attachments) {
          attachmentMap.set(att.href, { label: att.label, href: att.href });
        }
      }
    }
    return {
      mentions: [...mentionMap.values()].slice(0, 8),
      attachments: [...attachmentMap.values()].slice(0, 6),
    };
  }, [threads]);

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) ||
        ch.topic.toLowerCase().includes(q) ||
        (isAiDirectChannel(ch) && 'elephant ai'.includes(q)),
    );
  }, [channels, channelSearch]);

  const publicChannels = filteredChannels.filter((ch) => ch.kind === 'channel');
  const directMessages = filteredChannels.filter((ch) => ch.kind === 'dm');

  const selectChannel = (id: string) => {
    setReplyingToId(null);
    setReplyDraft('');
    setFocusedThreadId(null);
    setPaneReplyDraft('');
    const next = new URLSearchParams(params);
    next.set('channel', id);
    next.delete('new');
    setParams(next, { replace: true });
  };

  const openThreadInRightPane = (rootId: string) => {
    setFocusedThreadId(rootId);
    setRightPaneOpen(true);
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const match = /(?:^|\s)@([a-zA-Z0-9._-]{0,30})$/.exec(value);
    if (match) {
      setMentionQuery(match[1] ?? '');
      setMentionActiveIdx(0);
    } else {
      setMentionQuery(null);
    }
  };

  const insertMention = (mention: MacroMention) => {
    const cleanLabel = mention.kind === 'agent' ? 'Elephant' : mention.label;
    setDraft((prev) => prev.replace(/@[a-zA-Z0-9._-]{0,30}$/, `@${cleanLabel} `));
    setSelectedMentions((prev) =>
      prev.some((m) => m.id === mention.id && m.kind === mention.kind)
        ? prev
        : [...prev, { ...mention, label: cleanLabel }],
    );
    setMentionQuery(null);
    queueMicrotask(() => composerRef.current?.focus());
  };

  const triggerAskElephant = (preset?: string) => {
    if (preset) {
      setDraft(preset);
    } else {
      setDraft((prev) => (/@elephant\b/i.test(prev) ? prev : `@Elephant ${prev}`));
    }
    composerRef.current?.focus();
  };

  const handleSendMain = async (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || postMessage.isPending) return;
    try {
      const res = await postMessage.mutateAsync({
        body: text,
        mentions: selectedMentions,
      });
      setDraft('');
      setSelectedMentions([]);
      setMentionQuery(null);
      if (res.ai_reply) {
        toast.success({
          title: 'Elephant AI replied in thread',
          description: 'Grounded response attached using live workspace context.',
        });
      }
    } catch (err) {
      toast.error({
        title: 'Could not send message',
        description: err instanceof Error ? err.message : 'Check connection and try again.',
      });
    }
  };

  const handleSendReply = async (rootId: string, bodyText?: string, fromPane = false) => {
    const text = (bodyText ?? replyDraft).trim();
    if (!text || postMessage.isPending) return;
    try {
      await postMessage.mutateAsync({
        body: text,
        parent_id: rootId,
      });
      if (fromPane) {
        setPaneReplyDraft('');
      } else {
        setReplyDraft('');
        setReplyingToId(null);
      }
    } catch (err) {
      toast.error({
        title: 'Could not post reply',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionSuggestions.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMentionActiveIdx((prev) => (prev + 1) % mentionSuggestions.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMentionActiveIdx(
          (prev) => (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length,
        );
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const chosen = mentionSuggestions[mentionActiveIdx];
        if (chosen) insertMention(chosen);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionQuery(null);
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleSendMain();
    }
  };

  const handleConvertTask = async (messageId: string) => {
    setConvertingId(messageId);
    try {
      const res = await convertToTask.mutateAsync({ messageId });
      toast.success({
        title: 'Added to Tasks',
        description: `"${res.task.title}" added to Tasks with backlink to this thread.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not convert to task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setConvertingId(null);
    }
  };

  const handleCreateChannel = async (event: FormEvent) => {
    event.preventDefault();
    if (!newChannelName.trim()) return;
    try {
      const created = await createChannel.mutateAsync({
        name: newChannelName.trim(),
        kind: newChannelKind,
        topic: newChannelTopic.trim() || undefined,
      });
      setNewChannelName('');
      setNewChannelTopic('');
      setNewChannelOpen(false);
      selectChannel(created.id);
      toast.success({ title: `Created ${created.name}` });
    } catch (err) {
      toast.error({
        title: 'Could not create channel',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  };

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[540px] flex-col gap-3 overflow-hidden @container">
      {/* Studio Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] text-heading">
            Messages
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openSplit('/gtm/crm')}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-surface-subtle"
          >
            <Columns2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="hidden @lg:inline">Split Contacts &amp; Deals</span>
            <span className="@lg:hidden">Split</span>
          </button>
          <button
            type="button"
            onClick={() => setRightPaneOpen((prev) => !prev)}
            aria-pressed={rightPaneOpen}
            className={cn(
              'hidden h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium transition-colors @3xl:inline-flex',
              rightPaneOpen
                ? 'border-border-strong bg-surface-subtle text-heading'
                : 'border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading',
            )}
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
            <span>{focusedThread ? 'Thread' : 'Details'}</span>
          </button>
          <button
            type="button"
            onClick={() => setNewChannelOpen(true)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New Channel</span>
          </button>
        </div>
      </div>

      {/* Unified Outer .studio-panel 3-Pane Messages Frame */}
      <div className="studio-panel flex min-h-0 flex-1 flex-col overflow-hidden @2xl:flex-row">
        {/* Compact Horizontal Channel Switcher for Narrow & Split View Containers */}
        <nav
          aria-label="Channel switcher"
          className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-surface-side px-3 py-2 @2xl:hidden"
        >
          {publicChannels.map((ch) => {
            const active = ch.id === activeChannelId;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => selectChannel(ch.id)}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-card text-heading shadow-xs ring-1 ring-border'
                    : 'text-muted-foreground hover:bg-card/60 hover:text-heading',
                )}
              >
                <Hash
                  className={cn(
                    'size-3 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground',
                  )}
                  aria-hidden="true"
                />
                <span>{ch.name.replace(/^#/, '')}</span>
                {ch.unread_count > 0 && !active ? (
                  <span className="rounded-[4px] bg-primary px-1.5 py-0.25 font-mono text-[9.5px] font-semibold text-primary-foreground">
                    {ch.unread_count}
                  </span>
                ) : null}
              </button>
            );
          })}
          {directMessages.map((dm) => {
            const active = dm.id === activeChannelId;
            const isAiAssistant = isAiDirectChannel(dm);
            const displayName = isAiAssistant ? 'Elephant AI' : dm.name;
            return (
              <button
                key={dm.id}
                type="button"
                onClick={() => selectChannel(dm.id)}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-card text-heading shadow-xs ring-1 ring-border'
                    : 'text-muted-foreground hover:bg-card/60 hover:text-heading',
                )}
              >
                {isAiAssistant ? (
                  <Bot className="size-3 shrink-0 text-primary" aria-hidden="true" />
                ) : (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-[var(--studio-green)]"
                    aria-hidden="true"
                  />
                )}
                <span>{displayName}</span>
              </button>
            );
          })}
        </nav>

        {/* Pane 1: Warm-Stone Channel Sidebar */}
        <aside className="hidden shrink-0 flex-col overflow-hidden border-r border-border bg-surface-side @2xl:flex @2xl:w-48 @3xl:w-56">
          <div className="shrink-0 border-b border-border p-2.5">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={channelSearch}
                onChange={(e) => setChannelSearch(e.target.value)}
                placeholder="Filter channels..."
                aria-label="Filter channels"
                className="h-7 w-full rounded-[6px] border border-border bg-card pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
            <div className="flex shrink-0 items-center justify-between px-2 pb-1.5">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                Channels
              </span>
              <button
                type="button"
                onClick={() => {
                  setNewChannelKind('channel');
                  setNewChannelOpen(true);
                }}
                aria-label="Create channel"
                className="inline-flex size-5 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-heading"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            {channelsQuery.isLoading ? (
              <div className="grid gap-1.5 px-1">
                <Skeleton className="h-7 w-full rounded-[6px]" />
                <Skeleton className="h-7 w-full rounded-[6px]" />
                <Skeleton className="h-7 w-full rounded-[6px]" />
              </div>
            ) : (
              <>
                <ul className="grid gap-0.5">
                  {publicChannels.map((ch) => {
                    const active = ch.id === activeChannelId;
                    return (
                      <li key={ch.id}>
                        <button
                          type="button"
                          onClick={() => selectChannel(ch.id)}
                          className={cn(
                            'flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12.5px] transition-colors',
                            active
                              ? 'bg-card font-medium text-heading shadow-xs ring-1 ring-border'
                              : 'font-normal text-muted-foreground hover:bg-card/60 hover:text-heading',
                          )}
                        >
                          <Hash
                            className={cn(
                              'size-3.5 shrink-0',
                              active ? 'text-primary' : 'text-muted-foreground/80',
                            )}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {ch.name.replace(/^#/, '')}
                          </span>
                          {ch.unread_count > 0 && !active ? (
                            <span className="rounded-[4px] bg-primary px-1.5 py-0.25 font-mono text-[9.5px] font-semibold tabular-nums text-primary-foreground">
                              {ch.unread_count}
                            </span>
                          ) : ch.thread_count > 0 ? (
                            <span className="font-mono text-[10px] tabular-nums text-muted-foreground/75">
                              {ch.message_count}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="mt-4 flex shrink-0 items-center justify-between px-2 pb-1.5">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    Direct Messages
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNewChannelKind('dm');
                      setNewChannelOpen(true);
                    }}
                    aria-label="Create direct message"
                    className="inline-flex size-5 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-heading"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                  </button>
                </div>

                <ul className="grid gap-0.5">
                  {directMessages.map((dm) => {
                    const active = dm.id === activeChannelId;
                    const isAiAssistant = isAiDirectChannel(dm);
                    const displayName = isAiAssistant ? 'Elephant AI' : dm.name;
                    return (
                      <li key={dm.id}>
                        <button
                          type="button"
                          onClick={() => selectChannel(dm.id)}
                          className={cn(
                            'flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12.5px] transition-colors',
                            active
                              ? 'bg-card font-medium text-heading shadow-xs ring-1 ring-border'
                              : 'font-normal text-muted-foreground hover:bg-card/60 hover:text-heading',
                          )}
                        >
                          {isAiAssistant ? (
                            <Bot
                              className={cn(
                                'size-3.5 shrink-0',
                                active ? 'text-primary' : 'text-primary/80',
                              )}
                              aria-hidden="true"
                            />
                          ) : (
                            <span
                              className="size-1.5 shrink-0 rounded-full bg-[var(--studio-green)]"
                              aria-hidden="true"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate">{displayName}</span>
                          {isAiAssistant ? (
                            <span className="studio-pill h-[17px] border-primary/25 bg-success-soft/75 px-1.5 font-mono text-[9px] text-success-text">
                              AI
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        </aside>

        {/* Pane 2: Crisp White Center Message Stream + Refined Hairline Composer */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card">
          {/* Clean Hairline Channel Header */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-display text-[15px] font-semibold tracking-[-0.01em] text-heading">
                  {activeChannelName}
                </h2>
                <span className="studio-pill font-mono text-[10px] tabular-nums">
                  {activeChannel?.member_emails.length ?? 3} founders
                </span>
              </div>
              {activeChannel?.topic ? (
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {activeChannel.topic}
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => triggerAskElephant()}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-primary/30 bg-success-soft/75 px-2.5 text-xs font-medium text-success-text transition-colors hover:bg-success-soft"
              >
                <Sparkles className="size-3" aria-hidden="true" />
                <span>Ask @Elephant</span>
              </button>
            </div>
          </div>

          {/* Quiet Grouped Message Stream with Curved SVG Thread Spines */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-4 py-4 @2xl:px-5">
            {messagesQuery.isLoading ? (
              <div className="grid gap-3">
                <Skeleton className="h-16 w-full rounded-[8px]" />
                <Skeleton className="h-16 w-full rounded-[8px]" />
                <Skeleton className="h-16 w-full rounded-[8px]" />
              </div>
            ) : threads.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <MessageSquare className="size-7 text-muted-foreground/50" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold text-heading">
                  Start the conversation in {activeChannelName}
                </p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Type @ to reference any company, deal, doc, or agreement, or mention @Elephant for an instant grounded brief.
                </p>
              </div>
            ) : (
              threads.map(({ root, replies }) => {
                const isExpanded = Boolean(expandedThreads[root.id]);
                const visibleReplies = isExpanded ? replies : replies.slice(0, 3);
                const hiddenCount = Math.max(0, replies.length - visibleReplies.length);
                const isReplyingHere = replyingToId === root.id;
                const isThreadFocused = focusedThreadId === root.id && rightPaneOpen;

                return (
                  <article
                    key={root.id}
                    className={cn(
                      'min-w-0 space-y-0.5 rounded-[8px] transition-colors',
                      isThreadFocused && 'bg-primary/[0.03] ring-1 ring-inset ring-primary/20',
                    )}
                  >
                    <MessageRow
                      msg={root}
                      onReact={(messageId, emoji) => reactMessage.mutate({ messageId, emoji })}
                      onReply={(rootId) => {
                        setReplyingToId(rootId);
                        setReplyDraft('');
                      }}
                      onOpenThreadPane={openThreadInRightPane}
                      onConvertTask={(messageId) => void handleConvertTask(messageId)}
                      onSplit={openSplit}
                      onInspect={(mention) =>
                        inspectEntity({
                          kind: mention.kind,
                          id: mention.id,
                          label: mention.label,
                          href: mention.href,
                        })
                      }
                      convertingId={convertingId}
                    />

                    {/* Inline Threaded Replies with Curved SVG Thread Spines */}
                    {visibleReplies.length > 0 || isReplyingHere ? (
                      <div className="ml-2 min-w-0 space-y-0.5 @2xl:ml-4">
                        {visibleReplies.map((reply, index) => {
                          const hasMoreBelow =
                            index < visibleReplies.length - 1 || hiddenCount > 0 || isReplyingHere;
                          return (
                            <div key={reply.id} className="flex min-w-0 items-start">
                              <ThreadSpineElbow hasMoreBelow={hasMoreBelow} />
                              <div className="min-w-0 flex-1">
                                <MessageRow
                                  msg={reply}
                                  isReply
                                  onReact={(messageId, emoji) =>
                                    reactMessage.mutate({ messageId, emoji })
                                  }
                                  onReply={(rootId) => {
                                    setReplyingToId(rootId);
                                    setReplyDraft('');
                                  }}
                                  onOpenThreadPane={openThreadInRightPane}
                                  onConvertTask={(messageId) => void handleConvertTask(messageId)}
                                  onSplit={openSplit}
                                  onInspect={(mention) =>
                                    inspectEntity({
                                      kind: mention.kind,
                                      id: mention.id,
                                      label: mention.label,
                                      href: mention.href,
                                    })
                                  }
                                  convertingId={convertingId}
                                />
                              </div>
                            </div>
                          );
                        })}

                        {hiddenCount > 0 ? (
                          <div className="flex min-w-0 items-center">
                            <ThreadSpineElbow hasMoreBelow={isReplyingHere} />
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedThreads((prev) => ({ ...prev, [root.id]: true }))
                                }
                                className="inline-flex h-6 items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-[11.5px] font-medium text-heading transition-colors hover:border-border-strong hover:bg-accent"
                              >
                                <span>
                                  Expand {hiddenCount} more{' '}
                                  {hiddenCount === 1 ? 'reply' : 'replies'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openThreadInRightPane(root.id)}
                                className="text-[11px] font-medium text-link hover:underline"
                              >
                                Open in thread pane
                              </button>
                            </div>
                          </div>
                        ) : null}

                        {isReplyingHere ? (
                          <div className="flex min-w-0 items-start pt-1">
                            <ThreadSpineElbow hasMoreBelow={false} />
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleSendReply(root.id);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[7px] border border-primary/40 bg-surface-subtle/70 p-1.5 focus-within:border-primary focus-within:bg-card"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={replyDraft}
                                onChange={(e) => setReplyDraft(e.target.value)}
                                placeholder="Reply in thread... (type @Elephant for AI help)"
                                className="h-7 min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={!replyDraft.trim() || postMessage.isPending}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <Send className="size-3" aria-hidden="true" />
                                <span>Reply</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplyingToId(null)}
                                aria-label="Cancel reply"
                                className="inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-card hover:text-heading"
                              >
                                <X className="size-3.5" aria-hidden="true" />
                              </button>
                            </form>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                );
              })
            )}
          </div>

          {/* Pinned Bottom Hairline Message Composer with Live @Mention Autocomplete */}
          <div className="relative shrink-0 border-t border-border bg-card p-3">
            {/* Floating @Mention Dropdown */}
            {mentionQuery !== null ? (
              <div
                role="listbox"
                aria-label="Mention suggestions"
                className="absolute bottom-full left-3 right-3 z-20 mb-2 max-h-60 overflow-y-auto rounded-[8px] border border-border bg-card p-1.5 shadow-pop"
              >
                <div className="flex items-center justify-between px-2.5 py-1">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    Reference Entity (@{mentionQuery})
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    Enter to insert
                  </span>
                </div>
                {mentionSuggestions.length === 0 ? (
                  <p className="px-3 py-3 text-xs text-muted-foreground">
                    No matching companies, deals, docs, or agreements.
                  </p>
                ) : (
                  mentionSuggestions.slice(0, 8).map((item, idx) => {
                    const Icon = mentionIcon(item.kind);
                    const active = idx === mentionActiveIdx;
                    const itemLabel = item.kind === 'agent' ? 'Elephant AI' : item.label;
                    return (
                      <button
                        key={`${item.kind}-${item.id}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setMentionActiveIdx(idx)}
                        onClick={() => insertMention(item)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left text-xs transition-colors',
                          active
                            ? 'bg-primary text-primary-foreground'
                            : 'text-foreground hover:bg-surface-subtle',
                        )}
                      >
                        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate font-medium">{itemLabel}</span>
                        {item.subtitle ? (
                          <span
                            className={cn(
                              'truncate text-[11px]',
                              active ? 'text-primary-foreground/80' : 'text-muted-foreground',
                            )}
                          >
                            {item.subtitle}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            'rounded-[4px] px-1.5 py-0.5 font-mono text-[9px] uppercase',
                            active
                              ? 'bg-white/15 text-primary-foreground'
                              : 'border border-border bg-surface-subtle text-muted-foreground',
                          )}
                        >
                          {item.kind}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : null}

            {/* Selected Mentions Strip */}
            {selectedMentions.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {selectedMentions.map((m) => (
                  <span
                    key={`${m.kind}-${m.id}`}
                    className="studio-pill border-primary/25 bg-success-soft/75 text-success-text"
                  >
                    <span className="font-medium">@{m.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMentions((prev) =>
                          prev.filter((item) => !(item.id === m.id && item.kind === m.kind)),
                        )
                      }
                      aria-label={`Remove ${m.label}`}
                      className="text-current opacity-75 hover:opacity-100"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <form
              onSubmit={(e) => void handleSendMain(e)}
              className="grid gap-1.5 rounded-[8px] border border-border bg-surface-subtle/50 p-2 transition-colors focus-within:border-primary focus-within:bg-card"
            >
              <textarea
                ref={composerRef}
                rows={2}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={`Message ${activeChannelName}... Type @ to link deals, docs, or @Elephant`}
                aria-label="Message composer"
                className="min-h-[2.25rem] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-0.5 text-[13.5px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2 border-t border-divider pt-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => triggerAskElephant()}
                    className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-card px-2 text-[11px] font-medium text-heading transition-colors hover:border-primary/40 hover:bg-success-soft/60 hover:text-success-text"
                  >
                    <Sparkles className="size-3 text-primary" aria-hidden="true" />
                    <span>@Elephant</span>
                  </button>
                  <span className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
                    Enter to send · @ to link entities
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={!draft.trim() || postMessage.isPending}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {postMessage.isPending ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="size-3" aria-hidden="true" />
                  )}
                  <span>Send</span>
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* Pane 3: Calm Hairline Right Info / Thread Column */}
        {rightPaneOpen ? (
          <aside
            aria-label={focusedThread ? 'Thread inspector' : 'Channel details'}
            className="hidden shrink-0 flex-col overflow-hidden border-l border-border bg-surface-side/70 @3xl:flex @3xl:w-72 @4xl:w-80"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-1.5">
                {focusedThread ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setFocusedThreadId(null)}
                      aria-label="Back to channel details"
                      className="inline-flex size-5 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-heading"
                    >
                      <ArrowLeft className="size-3.5" aria-hidden="true" />
                    </button>
                    <h3 className="truncate text-[13px] font-semibold text-heading">Thread</h3>
                    <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {focusedThread.replies.length}{' '}
                      {focusedThread.replies.length === 1 ? 'reply' : 'replies'}
                    </span>
                  </>
                ) : (
                  <>
                    <Info className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <h3 className="truncate text-[13px] font-semibold text-heading">
                      Channel Details
                    </h3>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setRightPaneOpen(false)}
                aria-label="Close right column"
                className="inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-heading"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            {focusedThread ? (
              /* Focused Thread View */
              <>
                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
                  <div className="rounded-[8px] border border-border bg-card p-1">
                    <MessageRow
                      msg={focusedThread.root}
                      compact
                      onReact={(messageId, emoji) => reactMessage.mutate({ messageId, emoji })}
                      onReply={() => undefined}
                      onConvertTask={(messageId) => void handleConvertTask(messageId)}
                      onSplit={openSplit}
                      onInspect={(mention) =>
                        inspectEntity({
                          kind: mention.kind,
                          id: mention.id,
                          label: mention.label,
                          href: mention.href,
                        })
                      }
                      convertingId={convertingId}
                    />
                  </div>

                  <div className="flex items-center gap-2 px-1">
                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      {focusedThread.replies.length}{' '}
                      {focusedThread.replies.length === 1 ? 'reply' : 'replies'}
                    </span>
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  </div>

                  {focusedThread.replies.length === 0 ? (
                    <p className="rounded-[8px] border border-dashed border-border bg-card/60 px-3 py-5 text-center text-xs text-muted-foreground">
                      No replies yet. Add context or ask @Elephant below.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {focusedThread.replies.map((reply) => (
                        <div
                          key={reply.id}
                          className="rounded-[8px] border border-border bg-card p-0.5"
                        >
                          <MessageRow
                            msg={reply}
                            isReply
                            compact
                            onReact={(messageId, emoji) =>
                              reactMessage.mutate({ messageId, emoji })
                            }
                            onReply={() => undefined}
                            onConvertTask={(messageId) => void handleConvertTask(messageId)}
                            onSplit={openSplit}
                            onInspect={(mention) =>
                              inspectEntity({
                                kind: mention.kind,
                                id: mention.id,
                                label: mention.label,
                                href: mention.href,
                              })
                            }
                            convertingId={convertingId}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSendReply(focusedThread.root.id, paneReplyDraft, true);
                  }}
                  className="grid shrink-0 gap-2 border-t border-border bg-card p-3"
                >
                  <textarea
                    rows={2}
                    value={paneReplyDraft}
                    onChange={(e) => setPaneReplyDraft(e.target.value)}
                    placeholder="Reply to thread... (@Elephant supported)"
                    aria-label="Reply in thread pane"
                    className="resize-none rounded-[6px] border border-border bg-surface-subtle/60 px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!paneReplyDraft.trim() || postMessage.isPending}
                    className="inline-flex h-7 items-center justify-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-45"
                  >
                    <Send className="size-3" aria-hidden="true" />
                    <span>Send Reply</span>
                  </button>
                </form>
              </>
            ) : (
              /* Channel Info View */
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
                {/* About */}
                <div className="space-y-1.5">
                  <p className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    About
                  </p>
                  <div className="rounded-[8px] border border-border bg-card p-3">
                    <p className="text-[13px] font-semibold text-heading">{activeChannelName}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {activeChannel?.topic ||
                        'Shared workspace thread with live CRM, docs, and Elephant AI context.'}
                    </p>
                  </div>
                </div>

                {/* Members */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                      <Users className="size-3" aria-hidden="true" />
                      <span>Members</span>
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {(activeChannel?.member_emails ?? []).length}
                    </span>
                  </div>
                  <div className="divide-y divide-divider rounded-[8px] border border-border bg-card">
                    {(activeChannel?.member_emails ?? []).length === 0 ? (
                      <p className="p-2.5 text-xs text-muted-foreground">All workspace founders</p>
                    ) : (
                      (activeChannel?.member_emails ?? []).map((email) => {
                        const label = displayFounderFromEmail(email);
                        return (
                          <div key={email} className="flex items-center gap-2 px-2.5 py-2">
                            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-surface-subtle font-mono text-[9.5px] font-semibold text-heading">
                              {initialsFromName(label)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-heading">{label}</p>
                              <p className="truncate font-mono text-[10px] text-muted-foreground">
                                {email}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Referenced Entities in Channel */}
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    <Link2 className="size-3" aria-hidden="true" />
                    <span>Referenced in Channel</span>
                  </span>
                  {channelContextItems.mentions.length === 0 &&
                  channelContextItems.attachments.length === 0 ? (
                    <p className="rounded-[8px] border border-dashed border-border bg-card/60 p-3 text-xs text-muted-foreground">
                      Entities linked via @mention appear here for quick Split View lookup.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {channelContextItems.mentions.map((mention) => (
                        <MentionChip
                          key={`${mention.kind}-${mention.id}`}
                          mention={mention}
                          onSplit={openSplit}
                          onInspect={(m) =>
                            inspectEntity({
                              kind: m.kind,
                              id: m.id,
                              label: m.label,
                              href: m.href,
                            })
                          }
                        />
                      ))}
                      {channelContextItems.attachments.map((att) => (
                        <Link
                          key={att.href}
                          to={att.href}
                          className="studio-pill max-w-full text-heading hover:border-border-strong"
                        >
                          <FilePenLine
                            className="size-3 shrink-0 text-[var(--studio-amber)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">{att.label}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quick @Elephant Starters */}
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    <Sparkles className="size-3 text-primary" aria-hidden="true" />
                    <span>@Elephant Quick Briefs</span>
                  </span>
                  <div className="grid gap-1.5">
                    {ELEPHANT_QUICK_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => triggerAskElephant(prompt)}
                        className="rounded-[7px] border border-border bg-card px-2.5 py-2 text-left text-[11.5px] leading-snug text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </aside>
        ) : null}
      </div>

      {/* Create Channel Modal */}
      <Dialog open={newChannelOpen} onOpenChange={setNewChannelOpen}>
        <DialogContent className="max-w-md rounded-[10px] border border-border bg-card p-5">
          <DialogTitle className="font-display text-base font-semibold text-heading">
            Create Channel or Thread
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Launch a shared Rain founder channel or private direct thread.
          </DialogDescription>
          <form onSubmit={(e) => void handleCreateChannel(e)} className="mt-4 grid gap-3.5">
            <div className="studio-seg grid grid-cols-2">
              {(['channel', 'dm'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  data-active={newChannelKind === kind ? 'true' : 'false'}
                  onClick={() => setNewChannelKind(kind)}
                  className="studio-seg-btn h-7 justify-center"
                >
                  {kind === 'channel' ? '# Public Channel' : 'Direct Thread'}
                </button>
              ))}
            </div>
            <label className="grid gap-1 text-xs font-medium text-heading">
              <span>Name</span>
              <input
                type="text"
                required
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                placeholder={
                  newChannelKind === 'channel' ? 'q3-enterprise-launch' : 'Founder Sync'
                }
                className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
            <label className="grid gap-1 text-xs font-medium text-heading">
              <span>Topic</span>
              <input
                type="text"
                value={newChannelTopic}
                onChange={(e) => setNewChannelTopic(e.target.value)}
                placeholder="What decisions happen here?"
                className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewChannelOpen(false)}
                className="h-8 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-foreground hover:bg-surface-subtle"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newChannelName.trim() || createChannel.isPending}
                className="h-8 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-45"
              >
                Create
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
