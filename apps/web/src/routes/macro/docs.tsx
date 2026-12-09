import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AtSign,
  Bold,
  CheckCircle2,
  CheckSquare,
  Columns2,
  Eye,
  FilePlus2,
  FileText,
  Heading2,
  Link2,
  Loader2,
  MessageSquare,
  Pin,
  Play,
  Quote,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Table,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  normalizeSplitRoute,
  useWorkspace,
} from '@/components/shell/WorkspaceContext';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { gtmV2Fetch } from '@/lib/gtm-v2';
import {
  useCreateMacroDoc,
  useDeleteMacroDoc,
  useMacroDocs,
  useMacroMentionSearch,
  useMacroReferences,
  useRunDocPrompt,
  useUpdateMacroDoc,
  type MacroMention,
} from '@/lib/macro-workspace';

interface DocCommentRecord {
  id: string;
  tenant_id: string;
  doc_id: string;
  quote_excerpt: string;
  body: string;
  author_name: string;
  author_email: string;
  resolved: boolean;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

function formatCommentTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.round(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.round(diffHrs / 24);
  return `${diffDays}d ago`;
}

type EditorMode = 'edit' | 'split' | 'preview';

interface SlashCommandSpec {
  id: string;
  label: string;
  hint: string;
  snippet: string;
}

const SLASH_COMMANDS: readonly SlashCommandSpec[] = [
  {
    id: 'heading',
    label: '/heading',
    hint: 'Section heading',
    snippet: '## New Section\n',
  },
  {
    id: 'checklist',
    label: '/checklist',
    hint: 'Actionable checklist items',
    snippet: '- [ ] Confirm buyer champion\n- [ ] Attach Elephant proof video\n- [ ] Stage E-Signature agreement\n',
  },
  {
    id: 'table',
    label: '/table',
    hint: 'Structured 3-column table',
    snippet: '| Milestone | Owner | Target |\n| --- | --- | --- |\n| Discovery Brief | Tony | This week |\n',
  },
  {
    id: 'callout',
    label: '/callout',
    hint: 'Highlighted note block',
    snippet: '> Key Note: Cite a verified public observation before sending outbound.\n',
  },
  {
    id: 'prompt',
    label: '/prompt',
    hint: 'Runnable Elephant AI prompt block',
    snippet: '/prompt Summarize open enterprise deals and list top 3 next closing steps.\n',
  },
];

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-heading">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-bruine px-1.5 py-0.5 font-mono text-[12px] text-averse dark:bg-muted dark:text-pousse"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

/** Pure React safe Markdown preview (zero raw HTML injection). */
function SafeMarkdownPreview({
  markdown,
  onRunPromptLine,
  runningPrompt,
}: {
  markdown: string;
  onRunPromptLine: (promptText: string) => void;
  runningPrompt: boolean;
}) {
  const lines = markdown.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Runnable /prompt block
    if (trimmed.toLowerCase().startsWith('/prompt ')) {
      const instruction = trimmed.slice(8).trim();
      blocks.push(
        <div
          key={`prompt-${i}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pousse/70 bg-pousse-soft/60 px-3.5 py-2.5 dark:bg-pousse/15"
        >
          <div className="min-w-0 flex-1">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-averse dark:text-pousse">
              /prompt runnable AI block
            </span>
            <p className="mt-0.5 text-xs font-medium text-averse dark:text-foreground">
              {instruction}
            </p>
          </div>
          <button
            type="button"
            disabled={runningPrompt}
            onClick={() => onRunPromptLine(instruction)}
            className="inline-flex h-7 items-center gap-1 rounded-full bg-averse px-3 text-[11px] font-semibold text-white hover:bg-averse-mid disabled:opacity-50 dark:bg-pousse dark:text-averse"
          >
            {runningPrompt ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="size-3" aria-hidden="true" />
            )}
            <span>Run</span>
          </button>
        </div>,
      );
      i += 1;
      continue;
    }

    // Table block
    if (trimmed.startsWith('|') && (lines[i + 1]?.trim().startsWith('|') ?? false)) {
      const tableLines: string[] = [];
      while (i < lines.length && (lines[i]?.trim().startsWith('|') ?? false)) {
        tableLines.push(lines[i]!.trim());
        i += 1;
      }
      const parseCells = (row: string) =>
        row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => cell.trim());
      const header = parseCells(tableLines[0] ?? '');
      const bodyRows = tableLines
        .slice(1)
        .filter((row) => !/^\|[\s:-]+\|/.test(row))
        .map(parseCells);

      blocks.push(
        <div key={`tbl-${i}`} className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-bruine/70 font-mono text-[10px] uppercase tracking-wider text-averse dark:bg-muted dark:text-foreground">
              <tr>
                {header.map((h, idx) => (
                  <th key={idx} className="border-b border-border px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bodyRows.map((cells, rIdx) => (
                <tr key={rIdx}>
                  {cells.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-foreground">
                      {renderInlineMarkdown(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="pt-2 font-display text-base font-semibold text-heading">
          {renderInlineMarkdown(trimmed.slice(4))}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${i}`} className="pt-3 font-display text-lg font-bold text-heading">
          {renderInlineMarkdown(trimmed.slice(3))}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${i}`} className="font-display text-2xl font-bold text-heading">
          {renderInlineMarkdown(trimmed.slice(2))}
        </h1>,
      );
      i += 1;
      continue;
    }

    // Callout / blockquote
    if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="rounded-xl border-l-4 border-pousse bg-bruine/55 px-3.5 py-2.5 text-xs leading-relaxed text-foreground dark:bg-muted/50"
        >
          {renderInlineMarkdown(trimmed.slice(2))}
        </blockquote>,
      );
      i += 1;
      continue;
    }

    // Checklist / Bullet list
    if (/^[-*]\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
        listItems.push((lines[i] ?? '').trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="grid gap-1.5 pl-1 text-sm text-foreground">
          {listItems.map((item, idx) => {
            const checked = /^\[x\]\s+/i.test(item);
            const unchecked = /^\[\s\]\s+/.test(item);
            if (checked || unchecked) {
              return (
                <li key={idx} className="flex items-start gap-2">
                  <span
                    className={cn(
                      'mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold',
                      checked
                        ? 'border-pousse bg-pousse text-averse'
                        : 'border-border bg-card text-transparent',
                    )}
                    aria-hidden="true"
                  >
                    ✓
                  </span>
                  <span className={cn(checked && 'line-through opacity-70')}>
                    {renderInlineMarkdown(item.replace(/^\[[x\s]\]\s+/i, ''))}
                  </span>
                </li>
              );
            }
            return (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-pousse" aria-hidden="true" />
                <span>{renderInlineMarkdown(item)}</span>
              </li>
            );
          })}
        </ul>,
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        listItems.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="grid list-decimal gap-1.5 pl-5 text-sm text-foreground">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="text-sm leading-relaxed text-foreground">
        {renderInlineMarkdown(trimmed)}
      </p>,
    );
    i += 1;
  }

  return <div className="space-y-3">{blocks}</div>;
}

export default function MacroDocsPage() {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const { openSplit, inspectEntity } = useWorkspace();

  useEffect(() => {
    if (!pathname.startsWith('/docs')) return;
    const previous = document.title;
    document.title = 'Docs & Playbooks · Elephant';
    return () => {
      document.title = previous;
    };
  }, [pathname]);

  const docsQuery = useMacroDocs();
  const createDoc = useCreateMacroDoc();
  const updateDoc = useUpdateMacroDoc();
  const deleteDoc = useDeleteMacroDoc();
  const runPrompt = useRunDocPrompt();

  const docs = docsQuery.data ?? [];
  const docParam = params.get('doc');
  const activeDoc = useMemo(() => {
    if (docParam) {
      const matched = docs.find((d) => d.id === docParam);
      if (matched) return matched;
    }
    return docs[0] ?? null;
  }, [docParam, docs]);

  const [searchTerm, setSearchTerm] = useState('');
  const [mode, setMode] = useState<EditorMode>('split');
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState('GTM Playbooks');
  const [content, setContent] = useState('');
  const [mentions, setMentions] = useState<MacroMention[]>([]);
  const [dirty, setDirty] = useState(false);

  // Slash commands & @mention popover & /prompt bar
  const [slashOpen, setSlashOpen] = useState(false);
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [mentionFilter, setMentionFilter] = useState('');
  const [customPrompt, setCustomPrompt] = useState('');
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const createdFromParamRef = useRef(false);

  const mentionResults = useMacroMentionSearch(mentionFilter, mentionPickerOpen);
  const referencesQuery = useMacroReferences('doc', activeDoc?.id ?? '', Boolean(activeDoc));

  // Anchored Comments & Discussions state
  const queryClient = useQueryClient();
  const [commentsOpen, setCommentsOpen] = useState(true);
  const [commentFilter, setCommentFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const [commentQuote, setCommentQuote] = useState('');
  const [commentBody, setCommentBody] = useState('');

  const commentsQueryKey = useMemo(
    () => ['workspace-doc-comments', activeDoc?.id ?? ''] as const,
    [activeDoc?.id],
  );

  const commentsQuery = useQuery({
    queryKey: commentsQueryKey,
    queryFn: ({ signal }) =>
      gtmV2Fetch<DocCommentRecord[]>(
        `/macro/docs/${encodeURIComponent(activeDoc!.id)}/comments`,
        { signal },
      ),
    enabled: Boolean(activeDoc?.id),
    staleTime: 10_000,
  });

  const createComment = useMutation({
    mutationFn: (input: { quote_excerpt: string; body: string }) =>
      gtmV2Fetch<DocCommentRecord>(
        `/macro/docs/${encodeURIComponent(activeDoc!.id)}/comments`,
        {
          method: 'POST',
          body: input,
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commentsQueryKey });
    },
  });

  const toggleResolveComment = useMutation({
    mutationFn: (input: { commentId: string; resolved: boolean }) =>
      gtmV2Fetch<DocCommentRecord>(
        `/macro/docs/${encodeURIComponent(activeDoc!.id)}/comments/${encodeURIComponent(input.commentId)}`,
        {
          method: 'PATCH',
          body: { resolved: input.resolved },
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commentsQueryKey });
    },
  });

  const allComments = commentsQuery.data ?? [];
  const openCommentsCount = useMemo(
    () => allComments.filter((c) => !c.resolved).length,
    [allComments],
  );
  const resolvedCommentsCount = allComments.length - openCommentsCount;
  const visibleComments = useMemo(() => {
    if (commentFilter === 'open') return allComments.filter((c) => !c.resolved);
    if (commentFilter === 'resolved') return allComments.filter((c) => c.resolved);
    return allComments;
  }, [allComments, commentFilter]);

  function handleCaptureSelectionQuote() {
    const el = editorRef.current;
    if (!el) return;
    const selected = content.slice(el.selectionStart, el.selectionEnd).trim();
    if (!selected) {
      toast.error({
        title: 'No text selected',
        description: 'Highlight a line or phrase in the editor first to anchor a quote.',
      });
      return;
    }
    setCommentQuote(selected.slice(0, 260));
    setCommentsOpen(true);
  }

  function handleJumpToQuote(excerpt: string) {
    const clean = excerpt.trim();
    if (!clean) return;
    const idx = content.toLowerCase().indexOf(clean.toLowerCase());
    if (idx < 0) {
      toast.success({ title: 'Anchored excerpt', description: `"${clean.slice(0, 90)}"` });
      return;
    }
    if (mode === 'preview') setMode('split');
    queueMicrotask(() => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(idx, idx + clean.length);
    });
  }

  async function handleSubmitComment() {
    if (!activeDoc || !commentBody.trim() || createComment.isPending) return;
    try {
      await createComment.mutateAsync({
        quote_excerpt: commentQuote.trim(),
        body: commentBody.trim(),
      });
      setCommentQuote('');
      setCommentBody('');
      if (commentFilter === 'resolved') setCommentFilter('open');
      toast.success({ title: 'Comment posted' });
    } catch (err) {
      toast.error({
        title: 'Could not post comment',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleToggleCommentResolved(comment: DocCommentRecord) {
    try {
      await toggleResolveComment.mutateAsync({
        commentId: comment.id,
        resolved: !comment.resolved,
      });
      toast.success({
        title: comment.resolved ? 'Discussion reopened' : 'Discussion resolved',
      });
    } catch (err) {
      toast.error({
        title: 'Could not update comment',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  // Sync local editor state when switching documents
  useEffect(() => {
    if (!activeDoc) return;
    setTitle(activeDoc.title);
    setFolder(activeDoc.folder);
    setContent(activeDoc.content_md);
    setMentions(activeDoc.mentions ?? []);
    setDirty(false);
    setCommentQuote('');
    setCommentBody('');
  }, [activeDoc?.id, activeDoc?.updated_at]);

  // Handle `?new=1` from CreateLauncher
  useEffect(() => {
    if (params.get('new') === '1' && !createdFromParamRef.current && !createDoc.isPending) {
      createdFromParamRef.current = true;
      void handleCreateNewDoc();
    }
  }, [params]);

  const filteredDocs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.folder.toLowerCase().includes(q) ||
        doc.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [docs, searchTerm]);

  const selectDoc = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('doc', id);
    next.delete('new');
    setParams(next, { replace: true });
  };

  async function handleCreateNewDoc() {
    try {
      const created = await createDoc.mutateAsync({
        title: 'Untitled Strategy Brief',
        folder: 'Playbooks',
        tags: ['brief', 'playbook'],
        content_md:
          '# Untitled Strategy Brief\n\n## Objective\nWrite your key buyer thesis here.\n\n- [ ] Link target deal via @mention\n- [ ] Run /prompt for live workspace synthesis\n\n/prompt Summarize our active EMEA deals and propose next closing priorities.\n',
      });
      selectDoc(created.id);
      toast.success({ title: 'Created new doc' });
    } catch (err) {
      toast.error({
        title: 'Could not create doc',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSave() {
    if (!activeDoc) return;
    try {
      await updateDoc.mutateAsync({
        id: activeDoc.id,
        input: {
          title: title.trim() || activeDoc.title,
          folder: folder.trim() || activeDoc.folder,
          content_md: content,
          mentions,
        },
      });
      setDirty(false);
      toast.success({ title: 'Document saved' });
    } catch (err) {
      toast.error({
        title: 'Could not save document',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDelete() {
    if (!activeDoc) return;
    try {
      await deleteDoc.mutateAsync(activeDoc.id);
      const remaining = docs.filter((d) => d.id !== activeDoc.id);
      if (remaining[0]) selectDoc(remaining[0].id);
      toast.success({ title: 'Document deleted' });
    } catch (err) {
      toast.error({
        title: 'Could not delete document',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRunPrompt(promptText: string) {
    if (!activeDoc || !promptText.trim()) return;
    try {
      if (dirty) {
        await updateDoc.mutateAsync({
          id: activeDoc.id,
          input: { title, folder, content_md: content, mentions },
        });
      }
      const res = await runPrompt.mutateAsync({
        id: activeDoc.id,
        prompt: promptText.trim(),
        append: true,
      });
      setContent(res.doc.content_md);
      setDirty(false);
      setCustomPrompt('');
      toast.success({
        title: 'Elephant AI block appended',
        description: `Synthesized via ${res.engine === 'edge-ai' ? 'Edge AI' : 'live workspace context'}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not run /prompt block',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const insertSnippet = (snippet: string) => {
    const el = editorRef.current;
    if (!el) {
      setContent((prev) => `${prev}\n${snippet}`);
      setDirty(true);
      setSlashOpen(false);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const before = content.slice(0, start).replace(/\/$/, '');
    const after = content.slice(end);
    const next = `${before}${snippet}${after}`;
    setContent(next);
    setDirty(true);
    setSlashOpen(false);
    queueMicrotask(() => {
      el.focus();
      const pos = before.length + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const addMentionChip = (mention: MacroMention) => {
    setMentions((prev) =>
      prev.some((m) => m.id === mention.id && m.kind === mention.kind) ? prev : [...prev, mention],
    );
    insertSnippet(`@${mention.label} `);
    setMentionPickerOpen(false);
    setMentionFilter('');
  };

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[560px] flex-col gap-3 overflow-hidden @container">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-xl font-bold tracking-tight text-heading @2xl:text-2xl">
            Docs &amp; Playbooks
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openSplit('/tasks')}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Columns2 className="size-3.5 text-ardoise dark:text-pousse" aria-hidden="true" />
            <span>Split Tasks</span>
          </button>
          <button
            type="button"
            disabled={createDoc.isPending}
            onClick={() => void handleCreateNewDoc()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-averse px-3.5 text-xs font-semibold text-white hover:bg-averse-mid disabled:opacity-50 dark:bg-pousse dark:text-averse"
          >
            <FilePlus2 className="size-3.5" aria-hidden="true" />
            <span>New Doc</span>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card @2xl:flex-row">
        {/* Left Document Index (independently scrollable) */}
        <aside className="flex max-h-44 shrink-0 flex-col overflow-hidden border-b border-border bg-bruine/35 p-3 @2xl:max-h-none @2xl:w-56 @3xl:w-64 @2xl:border-b-0 @2xl:border-r dark:bg-averse-deep/50">
          <div className="relative mb-2.5 shrink-0">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ardoise"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter docs..."
              aria-label="Filter docs"
              className="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-2.5 text-xs text-foreground placeholder:text-ardoise focus:border-averse focus:outline-none"
            />
          </div>

          {docsQuery.isLoading ? (
            <div className="grid gap-1.5">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : (
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {filteredDocs.map((doc) => {
                const active = doc.id === activeDoc?.id;
                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      onClick={() => selectDoc(doc.id)}
                      className={cn(
                        'grid w-full min-w-0 gap-0.5 overflow-hidden rounded-xl px-2.5 py-2 text-left transition-colors',
                        active
                          ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                          : 'text-foreground hover:bg-card dark:hover:bg-muted',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <FileText
                          className={cn(
                            'size-3.5 shrink-0',
                            active ? 'text-pousse dark:text-averse' : 'text-ardoise',
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                          {doc.title}
                        </span>
                        {doc.pinned ? (
                          <Pin className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                        ) : null}
                      </div>
                      <div
                        className={cn(
                          'flex min-w-0 items-center justify-between gap-2 font-mono text-[10px]',
                          active
                            ? 'text-white/70 dark:text-averse/75'
                            : 'text-ardoise dark:text-muted-foreground',
                        )}
                      >
                        <span className="min-w-0 truncate">{doc.folder}</span>
                        <span className="shrink-0">{doc.updated_by.split(' ')[0]}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* Right Editor & Preview Stage */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!activeDoc ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <FileText className="size-8 text-ardoise/60" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-heading">Select or create a doc</p>
            </div>
          ) : (
            <>
              {/* Doc Header Bar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setDirty(true);
                    }}
                    aria-label="Document title"
                    className="min-w-0 flex-1 bg-transparent font-display text-lg font-bold text-heading focus:outline-none"
                  />
                  <span className="hidden rounded-full bg-bruine px-2.5 py-0.5 font-mono text-[10px] font-medium text-averse sm:inline dark:bg-muted dark:text-foreground">
                    {folder}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex rounded-lg border border-border bg-bruine/55 p-0.5 dark:bg-muted">
                    {(['edit', 'split', 'preview'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={cn(
                          'rounded-md px-2 py-1 font-mono text-[10px] font-semibold uppercase transition-colors',
                          mode === m
                            ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                            : 'text-ardoise hover:text-heading dark:text-muted-foreground',
                        )}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCommentsOpen((prev) => !prev)}
                    aria-pressed={commentsOpen}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                      commentsOpen
                        ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                        : 'border-border bg-card text-foreground hover:bg-accent',
                    )}
                  >
                    <MessageSquare className="size-3.5" aria-hidden="true" />
                    <span>Comments</span>
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 font-mono text-[10px]',
                        commentsOpen
                          ? 'bg-pousse text-averse dark:bg-averse dark:text-pousse'
                          : 'bg-bruine text-averse dark:bg-muted dark:text-foreground',
                      )}
                    >
                      {openCommentsCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={updateDoc.isPending}
                    onClick={() => void handleSave()}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
                      dirty
                        ? 'bg-pousse text-averse hover:bg-pousse/90'
                        : 'border border-border bg-card text-foreground hover:bg-accent',
                    )}
                  >
                    <Save className="size-3.5" aria-hidden="true" />
                    <span>{dirty ? 'Save changes' : 'Saved'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={deleteDoc.isPending}
                    onClick={() => void handleDelete()}
                    aria-label="Delete document"
                    title="Delete document"
                    className="inline-flex size-8 items-center justify-center rounded-full border border-border text-ardoise hover:border-danger hover:text-danger"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Formatting & Slash / Mention Toolbar */}
              <div className="relative flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-bruine/35 px-4 py-1.5 dark:bg-muted/35">
                <button
                  type="button"
                  onClick={() => insertSnippet('## ')}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-foreground hover:bg-card"
                >
                  <Heading2 className="size-3.5" aria-hidden="true" />
                  <span>Heading</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('**bold text**')}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-foreground hover:bg-card"
                >
                  <Bold className="size-3.5" aria-hidden="true" />
                  <span>Bold</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('- [ ] ')}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-foreground hover:bg-card"
                >
                  <CheckSquare className="size-3.5" aria-hidden="true" />
                  <span>Checklist</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet(SLASH_COMMANDS[2]!.snippet)}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-foreground hover:bg-card"
                >
                  <Table className="size-3.5" aria-hidden="true" />
                  <span>Table</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('> ')}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-foreground hover:bg-card"
                >
                  <Quote className="size-3.5" aria-hidden="true" />
                  <span>Callout</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('/prompt ')}
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-pousse-soft px-2 text-xs font-semibold text-averse hover:bg-pousse"
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>/prompt AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMentionPickerOpen((prev) => !prev)}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground hover:border-averse/40"
                >
                  <AtSign className="size-3.5" aria-hidden="true" />
                  <span>@Mention</span>
                </button>
                <button
                  type="button"
                  onClick={handleCaptureSelectionQuote}
                  title="Anchor selected editor text into a new comment"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground hover:border-averse/40"
                >
                  <MessageSquare className="size-3.5" aria-hidden="true" />
                  <span>Quote Comment</span>
                </button>

                {/* @Mention Popover */}
                {mentionPickerOpen ? (
                  <div className="absolute left-4 top-full z-20 mt-1 w-72 rounded-2xl border border-border bg-card p-2 shadow-pop">
                    <div className="flex items-center gap-1.5 pb-2">
                      <input
                        type="text"
                        autoFocus
                        value={mentionFilter}
                        onChange={(e) => setMentionFilter(e.target.value)}
                        placeholder="Search deals, companies, docs..."
                        className="h-7 flex-1 rounded-lg border border-border bg-background px-2 text-xs focus:border-averse focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setMentionPickerOpen(false)}
                        aria-label="Close mention picker"
                        className="inline-flex size-7 items-center justify-center rounded-lg text-ardoise hover:bg-accent"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto">
                      {(mentionResults.data ?? []).slice(0, 8).map((item) => (
                        <button
                          key={`${item.kind}-${item.id}`}
                          type="button"
                          onClick={() => addMentionChip(item)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-bruine/70 dark:hover:bg-muted"
                        >
                          <span className="truncate font-medium text-heading">
                            {item.kind === 'agent' ? 'Elephant AI' : item.label}
                          </span>
                          <span className="rounded bg-bruine px-1.5 py-0.5 font-mono text-[9px] uppercase text-averse dark:bg-muted dark:text-foreground">
                            {item.kind}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Linked @Mentions Strip */}
              {mentions.length > 0 ? (
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-4 py-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-ardoise dark:text-muted-foreground">
                    Linked:
                  </span>
                  {mentions.map((m) => (
                    <span
                      key={`${m.kind}-${m.id}`}
                      className="inline-flex items-center gap-1 rounded-full bg-pousse-soft px-2.5 py-0.5 text-[11px] font-semibold text-averse"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          inspectEntity({
                            kind: m.kind,
                            id: m.id,
                            label: m.label,
                            href: m.href,
                          })
                        }
                        className="hover:underline"
                      >
                        @{m.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => openSplit(normalizeSplitRoute(m.href))}
                        aria-label={`Open ${m.label} in split view`}
                        title="Open in split view"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              {/* Interactive /prompt AI Runner Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRunPrompt(customPrompt);
                }}
                className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-averse px-4 py-2.5 text-white"
              >
                <Sparkles className="size-4 shrink-0 text-pousse" aria-hidden="true" />
                <input
                  type="text"
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Ask Elephant AI to generate a /prompt block (e.g. Draft Q2 Qonto discovery agenda)..."
                  aria-label="Run AI prompt block"
                  className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder:text-white/55 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!customPrompt.trim() || runPrompt.isPending}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-pousse px-3 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:cursor-not-allowed disabled:bg-white/12 disabled:text-white/55 disabled:opacity-100"
                >
                  {runPrompt.isPending ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="size-3" aria-hidden="true" />
                  )}
                  <span>Generate Block</span>
                </button>
              </form>

              {/* Editor + Live Preview Surface + Collapsible Comments & Discussions Side Rail */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden @3xl:flex-row">
                <div
                  className={cn(
                    'relative grid min-h-0 min-w-0 flex-1 overflow-hidden',
                    mode === 'split' &&
                      'grid-rows-2 divide-y divide-border @2xl:grid-cols-2 @2xl:grid-rows-1 @2xl:divide-x @2xl:divide-y-0',
                  )}
                >
                  {mode !== 'preview' ? (
                    <div className="relative flex min-h-0 flex-col overflow-hidden">
                      <textarea
                        ref={editorRef}
                        value={content}
                        onChange={(e) => {
                          const val = e.target.value;
                          setContent(val);
                          setDirty(true);
                          const cursor = e.target.selectionStart;
                          const prefix = val.slice(0, cursor);
                          setSlashOpen(/(?:^|\n)\/$/.test(prefix));
                        }}
                        aria-label="Markdown document editor"
                        placeholder="Write Markdown... Type / at the start of a line for /heading, /checklist, /table, /callout, or /prompt."
                        className="min-h-0 flex-1 resize-none overflow-y-auto bg-transparent p-4 font-mono text-xs leading-relaxed text-foreground focus:outline-none"
                      />
                      {slashOpen ? (
                        <div className="absolute bottom-4 left-4 z-20 w-64 rounded-2xl border border-border bg-card p-1.5 shadow-pop">
                          <p className="px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-ardoise dark:text-muted-foreground">
                            Slash Commands
                          </p>
                          {SLASH_COMMANDS.map((cmd) => (
                            <button
                              key={cmd.id}
                              type="button"
                              onClick={() => insertSnippet(cmd.snippet)}
                              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-bruine dark:hover:bg-muted"
                            >
                              <span className="font-mono font-semibold text-heading">{cmd.label}</span>
                              <span className="text-[11px] text-ardoise dark:text-muted-foreground">
                                {cmd.hint}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {mode !== 'edit' ? (
                    <div className="min-h-0 overflow-y-auto bg-bruine/20 p-5 dark:bg-averse-deep/25">
                      <div className="mb-3 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-ardoise dark:text-muted-foreground">
                        <Eye className="size-3" aria-hidden="true" />
                        <span>Live Preview</span>
                      </div>
                      <SafeMarkdownPreview
                        markdown={content}
                        onRunPromptLine={(line) => void handleRunPrompt(line)}
                        runningPrompt={runPrompt.isPending}
                      />
                    </div>
                  ) : null}
                </div>

                {/* Collapsible Comments & Discussions Side Rail */}
                {commentsOpen ? (
                  <aside
                    aria-label="Comments and discussions"
                    className="flex max-h-64 shrink-0 flex-col overflow-hidden border-t border-border bg-bruine/30 @3xl:max-h-none @3xl:w-72 @3xl:border-l @3xl:border-t-0 dark:bg-averse-deep/45"
                  >
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <MessageSquare className="size-3.5 text-ardoise dark:text-pousse" aria-hidden="true" />
                        <h2 className="font-display text-xs font-bold text-heading">
                          Comments &amp; Discussions
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCommentsOpen(false)}
                        aria-label="Collapse comments panel"
                        className="inline-flex size-6 items-center justify-center rounded-md text-ardoise hover:bg-card hover:text-heading"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Open / Resolved / All Filter Tabs */}
                    <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1.5">
                      {(
                        [
                          { id: 'open', label: `Open (${openCommentsCount})` },
                          { id: 'resolved', label: `Resolved (${resolvedCommentsCount})` },
                          { id: 'all', label: `All (${allComments.length})` },
                        ] as const
                      ).map((tabItem) => (
                        <button
                          key={tabItem.id}
                          type="button"
                          onClick={() => setCommentFilter(tabItem.id)}
                          className={cn(
                            'rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors',
                            commentFilter === tabItem.id
                              ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                              : 'text-ardoise hover:bg-card hover:text-heading dark:text-muted-foreground',
                          )}
                        >
                          {tabItem.label}
                        </button>
                      ))}
                    </div>

                    {/* Comment Thread List */}
                    <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
                      {commentsQuery.isLoading ? (
                        <div className="grid gap-2">
                          <Skeleton className="h-20 w-full rounded-xl" />
                          <Skeleton className="h-20 w-full rounded-xl" />
                        </div>
                      ) : visibleComments.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-border bg-card/60 px-3 py-5 text-center text-[11px] leading-relaxed text-ardoise dark:text-muted-foreground">
                          {commentFilter === 'resolved'
                            ? 'No resolved discussions on this document yet.'
                            : 'No open discussions yet. Select text in the editor and click Quote Comment or post below.'}
                        </p>
                      ) : (
                        visibleComments.map((comment) => (
                          <article
                            key={comment.id}
                            className={cn(
                              'grid gap-2 rounded-xl border p-2.5 text-xs transition-colors',
                              comment.resolved
                                ? 'border-border/70 bg-card/55 opacity-75'
                                : 'border-border bg-card shadow-xs',
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-heading">
                                  {comment.author_name}
                                </p>
                                <p className="font-mono text-[10px] text-ardoise dark:text-muted-foreground">
                                  {formatCommentTime(comment.created_at)}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={toggleResolveComment.isPending}
                                onClick={() => void handleToggleCommentResolved(comment)}
                                className={cn(
                                  'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 font-mono text-[10px] font-semibold transition-colors',
                                  comment.resolved
                                    ? 'border-border bg-bruine/60 text-ardoise hover:bg-card hover:text-heading dark:bg-muted'
                                    : 'border-pousse/70 bg-pousse-soft/70 text-averse hover:bg-pousse',
                                )}
                              >
                                {comment.resolved ? (
                                  <>
                                    <RotateCcw className="size-2.5" aria-hidden="true" />
                                    <span>Reopen</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="size-2.5" aria-hidden="true" />
                                    <span>Resolve</span>
                                  </>
                                )}
                              </button>
                            </div>

                            {comment.quote_excerpt ? (
                              <button
                                type="button"
                                onClick={() => handleJumpToQuote(comment.quote_excerpt)}
                                title="Click to locate anchored quote in editor"
                                className="rounded-lg border-l-2 border-eclaircie bg-bruine/55 px-2 py-1.5 text-left text-[11px] italic leading-snug text-ardoise transition-colors hover:bg-bruine dark:bg-muted/60 dark:text-muted-foreground"
                              >
                                &ldquo;{comment.quote_excerpt}&rdquo;
                              </button>
                            ) : null}

                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                              {comment.body}
                            </p>

                            {comment.resolved && comment.resolved_by ? (
                              <p className="font-mono text-[9px] text-ardoise dark:text-muted-foreground">
                                Resolved by {comment.resolved_by}
                              </p>
                            ) : null}
                          </article>
                        ))
                      )}
                    </div>

                    {/* New Anchored Comment Composer */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSubmitComment();
                      }}
                      className="grid shrink-0 gap-2 border-t border-border bg-card p-3"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ardoise dark:text-muted-foreground">
                          Add Discussion
                        </span>
                        <button
                          type="button"
                          onClick={handleCaptureSelectionQuote}
                          className="font-mono text-[10px] font-semibold text-averse underline dark:text-pousse"
                        >
                          Use Selection
                        </button>
                      </div>
                      <input
                        type="text"
                        value={commentQuote}
                        onChange={(e) => setCommentQuote(e.target.value)}
                        placeholder="Optional quote excerpt to anchor..."
                        aria-label="Anchored quote excerpt"
                        className="h-7 rounded-lg border border-border bg-bruine/35 px-2 text-[11px] text-foreground placeholder:text-ardoise focus:border-averse focus:bg-card focus:outline-none dark:bg-muted/40"
                      />
                      <textarea
                        rows={2}
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                        placeholder="Write a note, question, or review decision..."
                        aria-label="New comment text"
                        className="resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-ardoise focus:border-averse focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!commentBody.trim() || createComment.isPending}
                        className="inline-flex h-7 items-center justify-center gap-1.5 rounded-full bg-averse px-3 text-xs font-semibold text-white transition-colors hover:bg-averse-mid disabled:opacity-45 dark:bg-pousse dark:text-averse"
                      >
                        {createComment.isPending ? (
                          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <MessageSquare className="size-3" aria-hidden="true" />
                        )}
                        <span>Post Comment</span>
                      </button>
                    </form>
                  </aside>
                ) : null}
              </div>

              {/* Backlinks Footer */}
              <footer className="shrink-0 border-t border-border bg-bruine/35 px-4 py-2.5 dark:bg-muted/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                    <Link2 className="size-3" aria-hidden="true" />
                    <span>
                      Backlinks ({(referencesQuery.data?.references ?? []).length})
                    </span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(referencesQuery.data?.references ?? []).length === 0 ? (
                      <span className="text-xs text-ardoise dark:text-muted-foreground">
                        Mention this doc in Messages or Tasks to build cross-workspace backlinks.
                      </span>
                    ) : (
                      (referencesQuery.data?.references ?? []).map((ref) => (
                        <Link
                          key={`${ref.source_kind}-${ref.source_id}`}
                          to={ref.href}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-heading hover:border-averse/45"
                        >
                          <span className="font-mono text-[9px] uppercase text-ardoise">
                            {ref.source_kind}
                          </span>
                          <span>{ref.title}</span>
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              </footer>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
