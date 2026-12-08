import {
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
  Kanban,
  Link2,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  UserRound,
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

function mentionChipTone(kind: MacroMentionKind): string {
  if (kind === 'agent' || kind === 'deal') {
    return 'border-pousse/70 bg-pousse-soft/75 text-averse dark:bg-pousse/20 dark:text-pousse';
  }
  if (kind === 'envelope' || kind === 'landing') {
    return 'border-eclaircie/70 bg-eclaircie-soft/75 text-averse dark:bg-eclaircie/20 dark:text-eclaircie';
  }
  return 'border-border bg-bruine/70 text-averse dark:bg-muted dark:text-foreground';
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
    <span
      className={cn(
        'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium',
        mentionChipTone(mention.kind),
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <button
        type="button"
        onClick={() => onInspect({ ...mention, label: displayLabel })}
        className="min-w-0 truncate text-left font-semibold hover:underline"
        title="Inspect backlinks in right drawer"
      >
        @{displayLabel}
      </button>
      {mention.subtitle ? (
        <span className="hidden shrink-0 font-mono text-[10px] opacity-75 @lg:inline">
          {mention.subtitle}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => onSplit(normalizeSplitRoute(mention.href))}
        title={`Open ${displayLabel} in Split View`}
        aria-label={`Open ${displayLabel} in split view`}
        className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded hover:bg-averse/15"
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
      className="shrink-0 text-border dark:text-averse-mid"
    >
      <path
        d={hasMoreBelow ? 'M 14 0 V 40' : 'M 14 0 V 14'}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M 14 10 V 16 Q 14 23 21 23 H 28"
        stroke="currentColor"
        strokeWidth="1.75"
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
  onReact,
  onReply,
  onConvertTask,
  onSplit,
  onInspect,
  convertingId,
}: {
  msg: MacroChannelMessage;
  isReply?: boolean;
  onReact: (messageId: string, emoji: string) => void;
  onReply: (rootId: string) => void;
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
        'group relative flex min-w-0 items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-bruine/45 dark:hover:bg-muted/35',
        isReply && 'py-1.5',
      )}
    >
      {/* Avatar */}
      <div
        className={cn(
          'mt-0.5 inline-flex shrink-0 items-center justify-center rounded-xl font-mono text-[11px] font-bold',
          isReply ? 'size-6 text-[10px]' : 'size-8',
          isAi
            ? 'bg-pousse text-averse ring-2 ring-pousse/40'
            : 'bg-averse text-white dark:bg-averse-mid dark:text-pousse',
        )}
      >
        {isAi ? (
          <Bot className={isReply ? 'size-3.5' : 'size-4'} aria-hidden="true" />
        ) : (
          initialsFromName(authorLabel)
        )}
      </div>

      {/* Message Body */}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-heading">{authorLabel}</span>
          {isAi ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-pousse px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-averse">
              <Sparkles className="size-2.5" aria-hidden="true" />
              Elephant AI
            </span>
          ) : null}
          <span className="font-mono text-[10px] text-ardoise dark:text-muted-foreground">
            {formatShortTime(msg.created_at)}
          </span>
          {msg.converted_task_id ? (
            <Link
              to={`/tasks?task=${encodeURIComponent(msg.converted_task_id)}`}
              className="inline-flex items-center gap-1 rounded-full bg-pousse-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-averse hover:underline"
            >
              <CheckCircle2 className="size-2.5" aria-hidden="true" />
              Task created
            </Link>
          ) : null}
        </div>

        <p className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-foreground">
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
                className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-heading transition-colors hover:border-averse/45"
              >
                <FilePenLine className="size-3 shrink-0 text-eclaircie" aria-hidden="true" />
                <span className="truncate">{att.label}</span>
              </Link>
            ))}
          </div>
        ) : null}

        {/* Reactions */}
        {msg.reactions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {msg.reactions.map((rx) => (
              <button
                key={rx.emoji}
                type="button"
                onClick={() => onReact(msg.id, rx.emoji)}
                title={rx.users.join(', ')}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-xs transition-colors hover:border-averse/50 hover:bg-bruine/60 dark:hover:bg-muted"
              >
                <span>{rx.emoji}</span>
                <span className="font-mono text-[10px] font-semibold text-ardoise tabular-nums dark:text-muted-foreground">
                  {rx.users.length}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Hover Action Toolbar */}
      <div className="pointer-events-none absolute -top-2.5 right-2 flex items-center gap-0.5 rounded-xl border border-border bg-card p-0.5 opacity-0 shadow-card transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        {QUICK_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onReact(msg.id, emoji)}
            aria-label={`React with ${emoji}`}
            className="inline-flex size-6 items-center justify-center rounded-lg text-xs transition-colors hover:bg-bruine dark:hover:bg-muted"
          >
            {emoji}
          </button>
        ))}
        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
        <button
          type="button"
          onClick={() => onReply(replyRootId)}
          title="Reply in thread"
          aria-label="Reply in thread"
          className="inline-flex h-6 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-foreground hover:bg-bruine dark:hover:bg-muted"
        >
          <CornerDownRight className="size-3" aria-hidden="true" />
          <span className="hidden sm:inline">Reply</span>
        </button>
        <button
          type="button"
          disabled={convertingId === msg.id}
          onClick={() => onConvertTask(msg.id)}
          title="Convert message to Task"
          aria-label="Convert to task"
          className="inline-flex h-6 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-foreground hover:bg-pousse-soft hover:text-averse disabled:opacity-50"
        >
          <CheckSquare className="size-3" aria-hidden="true" />
          <span className="hidden md:inline">To Task</span>
        </button>
        <button
          type="button"
          onClick={() => onSplit(splitTargetForMessage(msg))}
          title="Open context beside in Split View"
          aria-label="Split beside"
          className="inline-flex h-6 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-foreground hover:bg-bruine dark:hover:bg-muted"
        >
          <Columns2 className="size-3" aria-hidden="true" />
          <span className="hidden md:inline">Split</span>
        </button>
      </div>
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

  // Thread expansion & inline reply states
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

  const publicChannels = channels.filter((ch) => ch.kind === 'channel');
  const directMessages = channels.filter((ch) => ch.kind === 'dm');

  const selectChannel = (id: string) => {
    setReplyingToId(null);
    setReplyDraft('');
    const next = new URLSearchParams(params);
    next.set('channel', id);
    next.delete('new');
    setParams(next, { replace: true });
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

  const handleSendReply = async (rootId: string) => {
    const text = replyDraft.trim();
    if (!text || postMessage.isPending) return;
    try {
      await postMessage.mutateAsync({
        body: text,
        parent_id: rootId,
      });
      setReplyDraft('');
      setReplyingToId(null);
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
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-xl font-bold tracking-tight text-heading @2xl:text-2xl">
            Messages
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openSplit('/gtm/crm')}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:border-averse/40 hover:bg-bruine/60 dark:hover:bg-accent"
          >
            <Columns2 className="size-3.5 text-ardoise dark:text-pousse" aria-hidden="true" />
            <span className="hidden @lg:inline">Split Contacts &amp; Deals</span>
            <span className="@lg:hidden">Split</span>
          </button>
          <button
            type="button"
            onClick={() => setNewChannelOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-averse px-3.5 text-xs font-semibold text-white transition-colors hover:bg-averse-mid dark:bg-pousse dark:text-averse"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New Channel</span>
          </button>
        </div>
      </div>

      {/* Main Viewport-Locked Messages Surface */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card @2xl:flex-row">
        {/* Compact Horizontal Channel Switcher for Narrow & Split View Containers */}
        <nav
          aria-label="Channel switcher"
          className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-bruine/35 px-3 py-2 @2xl:hidden dark:bg-averse-deep/50"
        >
          {publicChannels.map((ch) => {
            const active = ch.id === activeChannelId;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => selectChannel(ch.id)}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'border border-border bg-card text-foreground hover:bg-bruine/70 dark:hover:bg-muted',
                )}
              >
                <Hash
                  className={cn(
                    'size-3 shrink-0',
                    active ? 'text-pousse dark:text-averse' : 'text-ardoise',
                  )}
                  aria-hidden="true"
                />
                <span>{ch.name.replace(/^#/, '')}</span>
                {ch.unread_count > 0 && !active ? (
                  <span className="rounded-full bg-pousse px-1.5 py-0.25 font-mono text-[9px] font-bold text-averse">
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
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'border border-border bg-card text-foreground hover:bg-bruine/70 dark:hover:bg-muted',
                )}
              >
                {isAiAssistant ? (
                  <Bot
                    className={cn(
                      'size-3 shrink-0',
                      active ? 'text-pousse dark:text-averse' : 'text-eclaircie',
                    )}
                    aria-hidden="true"
                  />
                ) : (
                  <span className="size-1.5 shrink-0 rounded-full bg-pousse" aria-hidden="true" />
                )}
                <span>{displayName}</span>
              </button>
            );
          })}
        </nav>

        {/* Left Channel Sidebar (Wide & Medium Containers) */}
        <aside className="hidden shrink-0 flex-col overflow-y-auto border-r border-border bg-bruine/35 p-3 @2xl:flex @2xl:w-44 @3xl:w-56 dark:bg-averse-deep/50">
          <div className="flex shrink-0 items-center justify-between px-2 pb-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
              Channels
            </span>
            <button
              type="button"
              onClick={() => {
                setNewChannelKind('channel');
                setNewChannelOpen(true);
              }}
              aria-label="Create channel"
              className="inline-flex size-6 items-center justify-center rounded-md text-ardoise hover:bg-card hover:text-heading"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          {channelsQuery.isLoading ? (
            <div className="grid gap-1.5 px-1">
              <Skeleton className="h-8 w-full rounded-lg" />
              <Skeleton className="h-8 w-full rounded-lg" />
              <Skeleton className="h-8 w-full rounded-lg" />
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
                          'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium transition-colors',
                          active
                            ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                            : 'text-foreground hover:bg-card dark:hover:bg-muted',
                        )}
                      >
                        <Hash
                          className={cn(
                            'size-3.5 shrink-0',
                            active ? 'text-pousse dark:text-averse' : 'text-ardoise',
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">{ch.name.replace(/^#/, '')}</span>
                        {ch.unread_count > 0 && !active ? (
                          <span className="rounded-full bg-pousse px-1.5 py-0.5 font-mono text-[9px] font-bold text-averse">
                            {ch.unread_count}
                          </span>
                        ) : ch.thread_count > 0 ? (
                          <span
                            className={cn(
                              'font-mono text-[10px]',
                              active ? 'text-white/70 dark:text-averse/70' : 'text-ardoise/75',
                            )}
                          >
                            {ch.message_count}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="mt-4 flex shrink-0 items-center justify-between px-2 pb-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                  Direct Messages
                </span>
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
                          'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium transition-colors',
                          active
                            ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                            : 'text-foreground hover:bg-card dark:hover:bg-muted',
                        )}
                      >
                        {isAiAssistant ? (
                          <Bot
                            className={cn(
                              'size-3.5 shrink-0',
                              active ? 'text-pousse dark:text-averse' : 'text-eclaircie',
                            )}
                            aria-hidden="true"
                          />
                        ) : (
                          <span
                            className={cn(
                              'size-2 shrink-0 rounded-full',
                              active ? 'bg-pousse dark:bg-averse' : 'bg-pousse',
                            )}
                            aria-hidden="true"
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate">{displayName}</span>
                        {isAiAssistant ? (
                          <span className="rounded bg-pousse/25 px-1 font-mono text-[9px] font-semibold text-averse dark:text-pousse">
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
        </aside>

        {/* Right Timeline + Pinned Composer */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* Channel Header */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-display text-base font-bold text-heading">
                  {activeChannelName}
                </h2>
                <span className="shrink-0 rounded-full bg-bruine px-2 py-0.5 font-mono text-[10px] font-medium text-ardoise dark:bg-muted dark:text-muted-foreground">
                  {activeChannel?.member_emails.length ?? 3} founders
                </span>
              </div>
              {activeChannel?.topic ? (
                <p className="truncate text-xs text-ardoise dark:text-muted-foreground">
                  {activeChannel.topic}
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDraft((prev) => (/@elephant\b/i.test(prev) ? prev : `@Elephant ${prev}`));
                  composerRef.current?.focus();
                }}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-pousse px-3 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90"
              >
                <Sparkles className="size-3" aria-hidden="true" />
                <span>Ask @Elephant</span>
              </button>
            </div>
          </div>

          {/* Threaded Timeline with Curved SVG Spines */}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-4 py-4 @2xl:px-5">
            {messagesQuery.isLoading ? (
              <div className="grid gap-4">
                <Skeleton className="h-20 w-full rounded-2xl" />
                <Skeleton className="h-20 w-full rounded-2xl" />
              </div>
            ) : threads.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <MessageSquare className="size-8 text-ardoise/60" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold text-heading">
                  Start the conversation in {activeChannelName}
                </p>
                <p className="mt-1 max-w-sm text-xs text-ardoise dark:text-muted-foreground">
                  Type @ to reference any company, deal, doc, or agreement, or mention @Elephant for an instant grounded brief.
                </p>
              </div>
            ) : (
              threads.map(({ root, replies }) => {
                const isExpanded = Boolean(expandedThreads[root.id]);
                const visibleReplies = isExpanded ? replies : replies.slice(0, 3);
                const hiddenCount = Math.max(0, replies.length - visibleReplies.length);
                const isReplyingHere = replyingToId === root.id;

                return (
                  <article key={root.id} className="min-w-0 space-y-0.5">
                    <MessageRow
                      msg={root}
                      onReact={(messageId, emoji) => reactMessage.mutate({ messageId, emoji })}
                      onReply={(rootId) => {
                        setReplyingToId(rootId);
                        setReplyDraft('');
                      }}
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
                    {(visibleReplies.length > 0 || isReplyingHere) ? (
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
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedThreads((prev) => ({ ...prev, [root.id]: true }))
                              }
                              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-bruine/65 px-3 text-xs font-medium text-heading transition-colors hover:bg-pousse-soft dark:bg-muted"
                            >
                              <span>
                                Expand {hiddenCount} more {hiddenCount === 1 ? 'reply' : 'replies'}
                              </span>
                            </button>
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
                              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-averse/35 bg-bruine/45 p-1.5 dark:border-pousse/45 dark:bg-muted/50"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={replyDraft}
                                onChange={(e) => setReplyDraft(e.target.value)}
                                placeholder="Reply in thread... (type @Elephant for AI help)"
                                className="h-7 min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground placeholder:text-ardoise focus:outline-none dark:placeholder:text-muted-foreground"
                              />
                              <button
                                type="submit"
                                disabled={!replyDraft.trim() || postMessage.isPending}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-averse px-2.5 text-xs font-semibold text-white hover:bg-averse-mid disabled:cursor-not-allowed disabled:bg-bruine disabled:text-ardoise disabled:opacity-100 dark:bg-pousse dark:text-averse dark:disabled:bg-muted dark:disabled:text-muted-foreground"
                              >
                                <Send className="size-3" aria-hidden="true" />
                                <span>Reply</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplyingToId(null)}
                                aria-label="Cancel reply"
                                className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-ardoise hover:bg-card"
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

          {/* Pinned Bottom Message Composer with Live @Mention Autocomplete */}
          <div className="relative shrink-0 border-t border-border bg-card p-3">
            {/* Floating @Mention Dropdown */}
            {mentionQuery !== null ? (
              <div
                role="listbox"
                aria-label="Mention suggestions"
                className="absolute bottom-full left-3 right-3 z-20 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-border bg-card p-1.5 shadow-pop"
              >
                <div className="flex items-center justify-between px-2.5 py-1">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                    Reference Entity (@{mentionQuery})
                  </span>
                  <span className="font-mono text-[10px] text-ardoise dark:text-muted-foreground">
                    Enter to insert
                  </span>
                </div>
                {mentionSuggestions.length === 0 ? (
                  <p className="px-3 py-3 text-xs text-ardoise dark:text-muted-foreground">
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
                          'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors',
                          active
                            ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                            : 'text-foreground hover:bg-bruine/60 dark:hover:bg-muted',
                        )}
                      >
                        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate font-medium">{itemLabel}</span>
                        {item.subtitle ? (
                          <span
                            className={cn(
                              'truncate text-[11px]',
                              active
                                ? 'text-white/75 dark:text-averse/75'
                                : 'text-ardoise dark:text-muted-foreground',
                            )}
                          >
                            {item.subtitle}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono text-[9px] uppercase',
                            active
                              ? 'bg-white/15 text-pousse dark:bg-averse/15 dark:text-averse'
                              : 'bg-bruine text-averse dark:bg-muted dark:text-foreground',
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
                    className="inline-flex items-center gap-1 rounded-full bg-pousse-soft px-2.5 py-0.5 text-[11px] font-semibold text-averse"
                  >
                    <span>@{m.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMentions((prev) =>
                          prev.filter((item) => !(item.id === m.id && item.kind === m.kind)),
                        )
                      }
                      aria-label={`Remove ${m.label}`}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <form
              onSubmit={(e) => void handleSendMain(e)}
              className="flex items-end gap-2 rounded-xl border border-border bg-bruine/25 p-2 focus-within:border-averse focus-within:bg-card dark:bg-muted/25 dark:focus-within:border-pousse dark:focus-within:bg-card"
            >
              <textarea
                ref={composerRef}
                rows={2}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={`Message ${activeChannelName}... Type @ to link deals, docs, or @Elephant`}
                aria-label="Message composer"
                className="min-h-[2.5rem] min-w-0 flex-1 resize-none bg-transparent px-2 py-1 text-sm text-foreground placeholder:text-ardoise focus:outline-none dark:placeholder:text-muted-foreground"
              />
              <button
                type="submit"
                disabled={!draft.trim() || postMessage.isPending}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-averse px-3.5 text-xs font-semibold text-white transition-colors hover:bg-averse-mid disabled:cursor-not-allowed disabled:border disabled:border-border disabled:bg-bruine disabled:text-ardoise disabled:opacity-100 dark:bg-pousse dark:text-averse dark:disabled:bg-muted dark:disabled:text-muted-foreground"
              >
                {postMessage.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-3.5" aria-hidden="true" />
                )}
                <span>Send</span>
              </button>
            </form>
          </div>
        </section>
      </div>

      {/* Create Channel Modal */}
      <Dialog open={newChannelOpen} onOpenChange={setNewChannelOpen}>
        <DialogContent className="max-w-md rounded-2xl border border-border bg-card p-6">
          <DialogTitle className="font-display text-lg font-bold text-heading">
            Create Channel or Thread
          </DialogTitle>
          <DialogDescription className="text-xs text-ardoise dark:text-muted-foreground">
            Launch a shared Rain founder channel or private direct thread.
          </DialogDescription>
          <form onSubmit={(e) => void handleCreateChannel(e)} className="mt-4 grid gap-3.5">
            <div className="flex gap-2">
              {(['channel', 'dm'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setNewChannelKind(kind)}
                  className={cn(
                    'flex-1 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors',
                    newChannelKind === kind
                      ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                      : 'border-border bg-bruine/45 text-foreground dark:bg-muted/45',
                  )}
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
                placeholder={newChannelKind === 'channel' ? 'q3-enterprise-launch' : 'Founder Sync'}
                className="h-9 rounded-xl border border-border bg-background px-3 text-sm text-foreground focus:border-averse focus:outline-none"
              />
            </label>
            <label className="grid gap-1 text-xs font-medium text-heading">
              <span>Topic</span>
              <input
                type="text"
                value={newChannelTopic}
                onChange={(e) => setNewChannelTopic(e.target.value)}
                placeholder="What decisions happen here?"
                className="h-9 rounded-xl border border-border bg-background px-3 text-sm text-foreground focus:border-averse focus:outline-none"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewChannelOpen(false)}
                className="h-9 rounded-full border border-border px-4 text-xs font-medium text-foreground hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newChannelName.trim() || createChannel.isPending}
                className="h-9 rounded-full bg-pousse px-5 text-xs font-semibold text-averse hover:bg-pousse/90 disabled:opacity-50"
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
