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
  Folder,
  Heading2,
  Link2,
  Loader2,
  MessageSquare,
  Pin,
  Play,
  Plus,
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

interface DocTemplateSpec {
  id: string;
  label: string;
  title: string;
  folder: string;
  tags: string[];
  content_md: string;
}

const DOC_TEMPLATES: readonly DocTemplateSpec[] = [
  {
    id: 'strategy_brief',
    label: 'Strategy Brief',
    title: 'Untitled Strategy Brief',
    folder: 'Playbooks',
    tags: ['brief', 'playbook'],
    content_md:
      '# Untitled Strategy Brief\n\n## Objective\nWrite your key buyer thesis here.\n\n- [ ] Link target deal via @mention\n- [ ] Run /prompt for live workspace synthesis\n\n/prompt Summarize our active EMEA deals and propose next closing priorities.\n',
  },
  {
    id: 'discovery_notes',
    label: 'Discovery Notes',
    title: 'Enterprise Discovery Call Notes',
    folder: 'Discovery',
    tags: ['discovery', 'call-notes'],
    content_md:
      '# Enterprise Discovery Call Notes\n\n## Verified Buyer Context\n> Note: Capture concrete operational pain and timeline before proposing next steps.\n\n## Key Findings\n- Current workflow bottleneck:\n- Champion & economic buyer:\n- Target launch window:\n\n## Follow-Up Actions\n- [ ] Share Elephant proof video\n- [ ] Confirm technical review date\n\n/prompt Draft a crisp founder follow-up email summarizing these discovery notes.\n',
  },
  {
    id: 'mutual_plan',
    label: 'Mutual Action Plan',
    title: 'Mutual Action Plan',
    folder: 'Closing',
    tags: ['closing', 'map'],
    content_md:
      '# Mutual Action Plan\n\n| Milestone | Owner | Target Date |\n| --- | --- | --- |\n| Security & Legal Review | Buyer + Tony | Week 1 |\n| Pilot Workspace Launch | Vincent | Week 2 |\n| Executive Sign-Off | Champion | Week 3 |\n\n## Open Risks\n- [ ] Confirm mutual NDA via Elephant Sign\n\n/prompt Identify any open blockers across active enterprise deals and suggest mitigation steps.\n',
  },
];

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
    snippet:
      '- [ ] Confirm buyer champion\n- [ ] Attach Elephant proof video\n- [ ] Stage E-Signature agreement\n',
  },
  {
    id: 'table',
    label: '/table',
    hint: 'Structured 3-column table',
    snippet:
      '| Milestone | Owner | Target |\n| --- | --- | --- |\n| Discovery Brief | Tony | This week |\n',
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
          className="rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[12px] text-heading"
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

    // Runnable /prompt AI execution callout block
    if (trimmed.toLowerCase().startsWith('/prompt ')) {
      const instruction = trimmed.slice(8).trim();
      blocks.push(
        <div
          key={`prompt-${i}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle px-3.5 py-2.5"
        >
          <div className="min-w-0 flex-1">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-primary">
              <Sparkles className="size-3" aria-hidden="true" />
              <span>/prompt runnable AI block</span>
            </span>
            <p className="mt-0.5 text-xs font-medium text-heading">{instruction}</p>
          </div>
          <button
            type="button"
            disabled={runningPrompt}
            onClick={() => onRunPromptLine(instruction)}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-45"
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
        <div key={`tbl-${i}`} className="overflow-x-auto rounded-[8px] border border-border bg-card">
          <table className="studio-tbl">
            <thead className="bg-surface-subtle">
              <tr>
                {header.map((h, idx) => (
                  <th key={idx}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((cells, rIdx) => (
                <tr key={rIdx}>
                  {cells.map((cell, cIdx) => (
                    <td key={cIdx} className="text-foreground">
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
        <h3 key={`h3-${i}`} className="pt-2 font-display text-[15px] font-semibold text-heading">
          {renderInlineMarkdown(trimmed.slice(4))}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2
          key={`h2-${i}`}
          className="border-b border-divider pb-1 pt-3 font-display text-[17px] font-semibold text-heading"
        >
          {renderInlineMarkdown(trimmed.slice(3))}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h1
          key={`h1-${i}`}
          className="font-display text-[22px] font-semibold tracking-[-0.02em] text-heading"
        >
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
          className="rounded-[8px] border border-border border-l-2 border-l-primary bg-surface-subtle/75 px-3.5 py-2.5 text-xs leading-relaxed text-foreground"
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
        <ul key={`ul-${i}`} className="grid gap-1.5 pl-1 text-[13.5px] text-foreground">
          {listItems.map((item, idx) => {
            const checked = /^\[x\]\s+/i.test(item);
            const unchecked = /^\[\s\]\s+/.test(item);
            if (checked || unchecked) {
              return (
                <li key={idx} className="flex items-start gap-2">
                  <span
                    className={cn(
                      'mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border text-[10px] font-semibold',
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border-strong bg-card text-transparent',
                    )}
                    aria-hidden="true"
                  >
                    ✓
                  </span>
                  <span className={cn(checked && 'line-through opacity-60')}>
                    {renderInlineMarkdown(item.replace(/^\[[x\s]\]\s+/i, ''))}
                  </span>
                </li>
              );
            }
            return (
              <li key={idx} className="flex items-start gap-2">
                <span
                  className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/75"
                  aria-hidden="true"
                />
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
        <ol key={`ol-${i}`} className="grid list-decimal gap-1.5 pl-5 text-[13.5px] text-foreground">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="text-[13.5px] leading-relaxed text-foreground">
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

  const wordCount = useMemo(() => {
    const trimmed = content.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [content]);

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

  // Cmd/Ctrl + S quick save inside docs editor
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        if (!activeDoc) return;
        event.preventDefault();
        if (dirty && !updateDoc.isPending) {
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDoc, dirty, title, folder, content, mentions, updateDoc.isPending]);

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

  async function handleCreateNewDoc(template: DocTemplateSpec = DOC_TEMPLATES[0]!) {
    try {
      const created = await createDoc.mutateAsync({
        title: template.title,
        folder: template.folder,
        tags: [...template.tags],
        content_md: template.content_md,
      });
      selectDoc(created.id);
      toast.success({ title: `Created ${template.label}` });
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
      {/* Studio Page Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] text-heading">
            Docs &amp; Playbooks
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openSplit('/tasks')}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-surface-subtle"
          >
            <Columns2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Split Tasks</span>
          </button>
          <button
            type="button"
            disabled={createDoc.isPending}
            onClick={() => void handleCreateNewDoc()}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover disabled:opacity-45"
          >
            <FilePlus2 className="size-3.5" aria-hidden="true" />
            <span>New Doc</span>
          </button>
        </div>
      </div>

      {/* Serene Notion / Gr8r Studio Split Frame */}
      <div className="studio-panel flex min-h-0 flex-1 flex-col overflow-hidden @2xl:flex-row">
        {/* Warm-Stone Document Outline Sidebar */}
        <aside className="flex max-h-48 shrink-0 flex-col overflow-hidden border-b border-border bg-surface-side @2xl:max-h-none @2xl:w-56 @3xl:w-64 @2xl:border-b-0 @2xl:border-r">
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border p-2.5">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search docs..."
                aria-label="Filter docs"
                className="h-7 w-full rounded-[6px] border border-border bg-card pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={createDoc.isPending}
              onClick={() => void handleCreateNewDoc()}
              title="Create new doc"
              aria-label="Create new doc"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground transition-colors hover:border-border-strong hover:text-heading disabled:opacity-45"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          {docsQuery.isLoading ? (
            <div className="grid gap-1.5 p-2.5">
              <Skeleton className="h-11 w-full rounded-[6px]" />
              <Skeleton className="h-11 w-full rounded-[6px]" />
              <Skeleton className="h-11 w-full rounded-[6px]" />
            </div>
          ) : (
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
              {filteredDocs.map((doc) => {
                const active = doc.id === activeDoc?.id;
                return (
                  <li key={doc.id}>
                    <button
                      type="button"
                      onClick={() => selectDoc(doc.id)}
                      className={cn(
                        'grid w-full min-w-0 gap-0.5 overflow-hidden rounded-[6px] px-2.5 py-2 text-left transition-colors',
                        active
                          ? 'bg-card text-heading shadow-xs ring-1 ring-border'
                          : 'text-muted-foreground hover:bg-card/60 hover:text-heading',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <FileText
                          className={cn(
                            'size-3.5 shrink-0',
                            active ? 'text-primary' : 'text-muted-foreground/80',
                          )}
                          aria-hidden="true"
                        />
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate text-[12.5px]',
                            active ? 'font-semibold text-heading' : 'font-medium',
                          )}
                        >
                          {doc.title}
                        </span>
                        {doc.pinned ? (
                          <Pin className="size-3 shrink-0 text-primary/75" aria-hidden="true" />
                        ) : null}
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2 pl-5 font-mono text-[10px] text-muted-foreground">
                        <span className="min-w-0 truncate">{doc.folder}</span>
                        <span className="shrink-0">{doc.updated_by.split(' ')[0]}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Quick Templates Footer */}
          <div className="hidden shrink-0 border-t border-border p-2.5 @2xl:block">
            <p className="px-1 pb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
              Templates
            </p>
            <div className="grid gap-1">
              {DOC_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  disabled={createDoc.isPending}
                  onClick={() => void handleCreateNewDoc(tpl)}
                  className="flex items-center justify-between gap-2 rounded-[6px] border border-transparent px-2 py-1 text-left text-[11.5px] font-medium text-muted-foreground transition-colors hover:border-border hover:bg-card hover:text-heading disabled:opacity-45"
                >
                  <span className="truncate">{tpl.label}</span>
                  <Plus className="size-3 shrink-0 opacity-65" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Crisp White Writing Canvas + Preview + Comments Rail */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card">
          {!activeDoc ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <FileText className="size-7 text-muted-foreground/50" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-heading">Select or create a doc</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Pick a playbook from the outline or start fresh from a template.
              </p>
            </div>
          ) : (
            <>
              {/* Clean Hairline Doc Header Bar */}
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
                    className="min-w-0 flex-1 rounded-[5px] bg-transparent px-1 py-0.5 font-display text-[17px] font-semibold tracking-[-0.02em] text-heading transition-colors hover:bg-surface-subtle/60 focus:bg-surface-subtle/80 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="studio-seg" role="tablist" aria-label="Editor view mode">
                    {(['edit', 'split', 'preview'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="tab"
                        aria-selected={mode === m}
                        data-active={mode === m ? 'true' : 'false'}
                        onClick={() => setMode(m)}
                        className="studio-seg-btn capitalize"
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
                      'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium transition-colors',
                      commentsOpen
                        ? 'border-border-strong bg-surface-subtle text-heading'
                        : 'border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading',
                    )}
                  >
                    <MessageSquare className="size-3.5" aria-hidden="true" />
                    <span>Comments</span>
                    <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {openCommentsCount}
                    </span>
                  </button>

                  {/* Subtle Save Indicator + Action */}
                  <button
                    type="button"
                    disabled={updateDoc.isPending}
                    onClick={() => void handleSave()}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
                      dirty
                        ? 'bg-primary text-primary-foreground hover:bg-primary-hover'
                        : 'border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading',
                    )}
                  >
                    {updateDoc.isPending ? (
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    ) : dirty ? (
                      <Save className="size-3" aria-hidden="true" />
                    ) : (
                      <span
                        className="studio-pill-dot bg-[var(--studio-green)]"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {updateDoc.isPending ? 'Saving...' : dirty ? 'Save changes' : 'Saved'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={deleteDoc.isPending}
                    onClick={() => void handleDelete()}
                    aria-label="Delete document"
                    title="Delete document"
                    className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border text-muted-foreground transition-colors hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Quiet Metadata & Linked Entities Strip */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-divider bg-surface-sunken/55 px-4 py-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <label className="studio-pill gap-1.5 pr-1.5">
                    <Folder className="size-3 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      value={folder}
                      onChange={(e) => {
                        setFolder(e.target.value);
                        setDirty(true);
                      }}
                      aria-label="Document folder"
                      className="w-24 bg-transparent text-[11px] font-medium text-heading focus:outline-none"
                    />
                  </label>
                  <span className="font-mono text-[10.5px] text-muted-foreground">
                    Updated by {activeDoc.updated_by}
                  </span>
                  <span className="text-border" aria-hidden="true">
                    /
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                    {wordCount} {wordCount === 1 ? 'word' : 'words'}
                  </span>
                </div>

                {mentions.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      Linked
                    </span>
                    {mentions.map((m) => (
                      <span
                        key={`${m.kind}-${m.id}`}
                        className="studio-pill border-primary/25 bg-success-soft/65 text-success-text"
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
                          className="font-medium hover:underline"
                        >
                          @{m.label}
                        </button>
                        <button
                          type="button"
                          onClick={() => openSplit(normalizeSplitRoute(m.href))}
                          aria-label={`Open ${m.label} in split view`}
                          title="Open in split view"
                          className="text-current opacity-75 hover:opacity-100"
                        >
                          <Columns2 className="size-2.5" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Clean Hairline Formatting & Slash / Mention Toolbar */}
              <div className="relative flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-card px-4 py-1.5">
                <button
                  type="button"
                  onClick={() => insertSnippet('## ')}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <Heading2 className="size-3.5" aria-hidden="true" />
                  <span>Heading</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('**bold text**')}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <Bold className="size-3.5" aria-hidden="true" />
                  <span>Bold</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('- [ ] ')}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <CheckSquare className="size-3.5" aria-hidden="true" />
                  <span>Checklist</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet(SLASH_COMMANDS[2]!.snippet)}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <Table className="size-3.5" aria-hidden="true" />
                  <span>Table</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertSnippet('> ')}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                >
                  <Quote className="size-3.5" aria-hidden="true" />
                  <span>Callout</span>
                </button>
                <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => insertSnippet('/prompt ')}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-primary/30 bg-success-soft/75 px-2 text-xs font-medium text-success-text transition-colors hover:bg-success-soft"
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>/prompt AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMentionPickerOpen((prev) => !prev)}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle"
                >
                  <AtSign className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>@Mention</span>
                </button>
                <button
                  type="button"
                  onClick={handleCaptureSelectionQuote}
                  title="Anchor selected editor text into a new comment"
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle"
                >
                  <MessageSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Quote Comment</span>
                </button>

                {/* @Mention Popover */}
                {mentionPickerOpen ? (
                  <div className="absolute left-4 top-full z-20 mt-1 w-72 rounded-[8px] border border-border bg-card p-2 shadow-pop">
                    <div className="flex items-center gap-1.5 pb-2">
                      <input
                        type="text"
                        autoFocus
                        value={mentionFilter}
                        onChange={(e) => setMentionFilter(e.target.value)}
                        placeholder="Search deals, companies, docs..."
                        className="h-7 flex-1 rounded-[6px] border border-border bg-background px-2 text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setMentionPickerOpen(false)}
                        aria-label="Close mention picker"
                        className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-surface-subtle hover:text-heading"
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
                          className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-xs transition-colors hover:bg-surface-subtle"
                        >
                          <span className="truncate font-medium text-heading">
                            {item.kind === 'agent' ? 'Elephant AI' : item.label}
                          </span>
                          <span className="rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted-foreground">
                            {item.kind}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Clean Hairline /prompt AI Execution Bar */}
              <div className="shrink-0 border-b border-border bg-surface-subtle/60 px-4 py-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRunPrompt(customPrompt);
                  }}
                  className="flex flex-wrap items-center gap-2 rounded-[8px] border border-border bg-card px-3 py-1.5 focus-within:border-primary"
                >
                  <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <input
                    type="text"
                    value={customPrompt}
                    onChange={(e) => setCustomPrompt(e.target.value)}
                    placeholder="Ask Elephant AI to generate a /prompt block (e.g. Draft Q2 Qonto discovery agenda)..."
                    aria-label="Run AI prompt block"
                    className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!customPrompt.trim() || runPrompt.isPending}
                    className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {runPrompt.isPending ? (
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="size-3" aria-hidden="true" />
                    )}
                    <span>Generate Block</span>
                  </button>
                </form>
              </div>

              {/* Editor + Live Preview Canvas + Collapsible Comments Rail */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden @3xl:flex-row">
                <div
                  className={cn(
                    'relative grid min-h-0 min-w-0 flex-1 overflow-hidden',
                    mode === 'split' &&
                      'grid-rows-2 divide-y divide-border @2xl:grid-cols-2 @2xl:grid-rows-1 @2xl:divide-x @2xl:divide-y-0',
                  )}
                >
                  {mode !== 'preview' ? (
                    <div className="relative flex min-h-0 flex-col overflow-hidden bg-card">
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
                        className="min-h-0 flex-1 resize-none overflow-y-auto bg-transparent p-5 font-mono text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
                      />
                      {slashOpen ? (
                        <div className="absolute bottom-4 left-4 z-20 w-64 rounded-[8px] border border-border bg-card p-1.5 shadow-pop">
                          <p className="px-2.5 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                            Slash Commands
                          </p>
                          {SLASH_COMMANDS.map((cmd) => (
                            <button
                              key={cmd.id}
                              type="button"
                              onClick={() => insertSnippet(cmd.snippet)}
                              className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-surface-subtle"
                            >
                              <span className="font-mono font-semibold text-heading">
                                {cmd.label}
                              </span>
                              <span className="text-[11px] text-muted-foreground">{cmd.hint}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {mode !== 'edit' ? (
                    <div className="min-h-0 overflow-y-auto bg-surface-sunken/35 p-5">
                      <div className="mb-3 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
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

                {/* Collapsible Hairline Comments & Discussions Side Rail */}
                {commentsOpen ? (
                  <aside
                    aria-label="Comments and discussions"
                    className="flex max-h-64 shrink-0 flex-col overflow-hidden border-t border-border bg-surface-side/70 @3xl:max-h-none @3xl:w-72 @3xl:border-l @3xl:border-t-0"
                  >
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <MessageSquare
                          className="size-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <h2 className="text-[12.5px] font-semibold text-heading">
                          Comments &amp; Discussions
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCommentsOpen(false)}
                        aria-label="Collapse comments panel"
                        className="inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-heading"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Open / Resolved / All Segmented Filter */}
                    <div className="shrink-0 border-b border-border px-3 py-1.5">
                      <div className="studio-seg grid grid-cols-3">
                        {(
                          [
                            { id: 'open', label: `Open (${openCommentsCount})` },
                            { id: 'resolved', label: `Done (${resolvedCommentsCount})` },
                            { id: 'all', label: `All (${allComments.length})` },
                          ] as const
                        ).map((tabItem) => (
                          <button
                            key={tabItem.id}
                            type="button"
                            data-active={commentFilter === tabItem.id ? 'true' : 'false'}
                            onClick={() => setCommentFilter(tabItem.id)}
                            className="studio-seg-btn justify-center px-1 text-[11px]"
                          >
                            {tabItem.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Comment Thread List */}
                    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                      {commentsQuery.isLoading ? (
                        <div className="grid gap-2">
                          <Skeleton className="h-20 w-full rounded-[8px]" />
                          <Skeleton className="h-20 w-full rounded-[8px]" />
                        </div>
                      ) : visibleComments.length === 0 ? (
                        <p className="rounded-[8px] border border-dashed border-border bg-card/60 px-3 py-5 text-center text-[11.5px] leading-relaxed text-muted-foreground">
                          {commentFilter === 'resolved'
                            ? 'No resolved discussions on this document yet.'
                            : 'No open discussions yet. Select text in the editor and click Quote Comment or post below.'}
                        </p>
                      ) : (
                        visibleComments.map((comment) => (
                          <article
                            key={comment.id}
                            className={cn(
                              'grid gap-2 rounded-[8px] border p-2.5 text-xs transition-colors',
                              comment.resolved
                                ? 'border-border/70 bg-card/60 opacity-75'
                                : 'border-border bg-card shadow-xs',
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-heading">
                                  {comment.author_name}
                                </p>
                                <p className="font-mono text-[10px] text-muted-foreground">
                                  {formatCommentTime(comment.created_at)}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={toggleResolveComment.isPending}
                                onClick={() => void handleToggleCommentResolved(comment)}
                                className={cn(
                                  'inline-flex h-6 shrink-0 items-center gap-1 rounded-[5px] border px-2 font-mono text-[10px] font-medium transition-colors',
                                  comment.resolved
                                    ? 'border-border bg-surface-subtle text-muted-foreground hover:bg-card hover:text-heading'
                                    : 'border-primary/30 bg-success-soft/75 text-success-text hover:bg-success-soft',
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
                                className="rounded-[6px] border border-divider border-l-2 border-l-primary bg-surface-subtle/75 px-2 py-1.5 text-left text-[11px] italic leading-snug text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                              >
                                &ldquo;{comment.quote_excerpt}&rdquo;
                              </button>
                            ) : null}

                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                              {comment.body}
                            </p>

                            {comment.resolved && comment.resolved_by ? (
                              <p className="font-mono text-[9.5px] text-muted-foreground">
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
                        <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                          Add Discussion
                        </span>
                        <button
                          type="button"
                          onClick={handleCaptureSelectionQuote}
                          className="font-mono text-[10px] font-medium text-link hover:underline"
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
                        className="h-7 rounded-[6px] border border-border bg-surface-subtle/60 px-2 text-[11px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                      />
                      <textarea
                        rows={2}
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                        placeholder="Write a note, question, or review decision..."
                        aria-label="New comment text"
                        className="resize-none rounded-[6px] border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!commentBody.trim() || createComment.isPending}
                        className="inline-flex h-7 items-center justify-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-45"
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

              {/* Quiet Hairline Backlinks Footer */}
              <footer className="shrink-0 border-t border-border bg-surface-sunken/60 px-4 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    <Link2 className="size-3" aria-hidden="true" />
                    <span>
                      Backlinks ({(referencesQuery.data?.references ?? []).length})
                    </span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(referencesQuery.data?.references ?? []).length === 0 ? (
                      <span className="text-xs text-muted-foreground">
                        Mention this doc in Messages or Tasks to build cross-workspace backlinks.
                      </span>
                    ) : (
                      (referencesQuery.data?.references ?? []).map((ref) => (
                        <Link
                          key={`${ref.source_kind}-${ref.source_id}`}
                          to={ref.href}
                          className="studio-pill text-heading hover:border-border-strong"
                        >
                          <span className="font-mono text-[9.5px] uppercase text-muted-foreground">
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
