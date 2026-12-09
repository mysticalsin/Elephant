import {
  assessDocumentSafety,
  describeDocumentFile,
  type DocumentFileCategory,
} from '@vision/core';
import {
  File,
  FileArchive,
  FileCode2,
  Files,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Music,
  Package,
  Play,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DocumentSafetyBadge } from '@/components/documents/DocumentFileCard';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { useDocumentList } from '@/lib/documents';
import { formatBytes, formatDate, formatNumber } from '@/lib/format';

type ViewMode = 'grid' | 'list';

const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'tsv', 'ods', 'numbers']);

/** Calm Elephant semantic accents for file extensions with high contrast for white labels. */
function accentForFile(category: DocumentFileCategory, extension: string): string {
  const ext = extension.toLowerCase();
  if (ext === 'pdf') return '#b23c30';
  if (SPREADSHEET_EXTS.has(ext)) return '#25754b';
  switch (category) {
    case 'document':
      return '#2f6cd4';
    case 'image':
      return '#1a7f7a';
    case 'video':
      return '#174e43';
    case 'audio':
      return '#c0612b';
    case 'code':
      return '#8f5e0e';
    case 'archive':
    case 'installer':
    default:
      return '#57544e';
  }
}

function categoryIcon(category: DocumentFileCategory) {
  switch (category) {
    case 'image':
      return ImageIcon;
    case 'video':
      return Film;
    case 'audio':
      return Music;
    case 'archive':
      return FileArchive;
    case 'installer':
      return Package;
    case 'code':
      return FileCode2;
    case 'document':
      return FileText;
    default:
      return File;
  }
}

function DocumentWireframePreview({
  category,
  extension,
  accent,
  count,
}: {
  category: DocumentFileCategory;
  extension: string;
  accent: string;
  count: number;
}) {
  const ext = extension.toLowerCase();
  const Icon = categoryIcon(category);

  if (category === 'image') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-x-4 inset-y-3 overflow-hidden rounded-[4px] border border-border/70 bg-card shadow-[0_1px_3px_rgba(28,25,20,0.08)]"
      >
        <svg viewBox="0 0 120 72" preserveAspectRatio="none" className="size-full">
          <rect width="120" height="72" fill={accent} fillOpacity="0.1" />
          <path d="M0 72 L36 34 L62 54 L84 38 L120 68 L120 72 Z" fill={accent} fillOpacity="0.28" />
          <circle cx="90" cy="20" r="8" fill={accent} fillOpacity="0.32" />
        </svg>
      </div>
    );
  }

  if (category === 'video') {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-x-4 inset-y-3 flex items-center justify-center rounded-[4px] border border-border/60 bg-[#151514] shadow-[0_1px_3px_rgba(28,25,20,0.14)]"
      >
        <span className="grid size-8 place-items-center rounded-full bg-card/95 text-heading shadow-xs">
          <Play className="ml-0.5 size-3.5" fill="currentColor" aria-hidden="true" />
        </span>
      </div>
    );
  }

  if (category === 'archive' || category === 'installer' || category === 'audio') {
    return (
      <div
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-[8px] border border-border bg-card shadow-[0_1px_3px_rgba(28,25,20,0.08)]"
        style={{ color: accent }}
      >
        <Icon className="size-6" aria-hidden="true" />
      </div>
    );
  }

  if (SPREADSHEET_EXTS.has(ext)) {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-x-4 inset-y-3 grid grid-cols-4 gap-1 rounded-[4px] border border-border/70 bg-card p-2.5 shadow-[0_1px_3px_rgba(28,25,20,0.08)]"
      >
        {Array.from({ length: 16 }, (_, idx) => (
          <span
            key={idx}
            className={cn(
              'block rounded-[2px]',
              idx < 4 ? 'h-2 bg-border-strong' : 'h-1.5 bg-muted',
            )}
          />
        ))}
      </div>
    );
  }

  return (
    <>
      {count > 1 ? (
        <div
          aria-hidden="true"
          className="absolute inset-x-5 inset-y-2.5 translate-x-1 -translate-y-0.5 rounded-[4px] border border-border/60 bg-card/70"
        />
      ) : null}
      <div
        aria-hidden="true"
        className="absolute inset-x-4 inset-y-3 flex flex-col gap-1.5 rounded-[4px] border border-border/70 bg-card p-2.5 shadow-[0_1px_3px_rgba(28,25,20,0.08)]"
      >
        <span className="block h-[6px] w-[56%] rounded-[2px] bg-border-strong" />
        <span className="block h-[4px] w-full rounded-[2px] bg-muted" />
        <span className="block h-[4px] w-[86%] rounded-[2px] bg-muted" />
        <span className="block h-[4px] w-[92%] rounded-[2px] bg-muted" />
        <span className="block h-[4px] w-[62%] rounded-[2px] bg-muted" />
      </div>
    </>
  );
}

export default function DocumentsPage() {
  const list = useDocumentList();
  const [view, setView] = useState<ViewMode>('grid');
  const items = list.data?.items ?? [];

  const sharedLinks = items.length;
  const activeLinks = items.filter((item) => item.status === 'active').length;
  const totalFiles = items.reduce((sum, item) => sum + (item.fileCount ?? item.files?.length ?? 1), 0);
  const totalVolume = items.reduce((sum, item) => sum + (item.totalSize ?? item.size), 0);
  const publicCount = items.filter((item) => item.accessMode === 'public').length;
  const gatedCount = sharedLinks - publicCount;

  return (
    <>
      <PageHeader
        title="Documents"
        description="Share one or more files (up to 3 GB each) with a single controlled link."
        actions={
          <Button asChild>
            <Link to="/documents/new">
              <Plus aria-hidden="true" />
              New document
            </Link>
          </Button>
        }
      />

      <section aria-label="Documents summary" className="studio-stats mb-5">
        <div className="studio-stat">
          <span className="studio-stat-k">
            <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Shared links
          </span>
          <span className="studio-stat-v">
            {list.isPending ? '...' : formatNumber(sharedLinks)}
          </span>
          <span className="studio-stat-d tabular-nums">{formatNumber(activeLinks)} active</span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <Files className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Total files
          </span>
          <span className="studio-stat-v">
            {list.isPending ? '...' : formatNumber(totalFiles)}
          </span>
          <span className="studio-stat-d tabular-nums">
            {sharedLinks > 0
              ? `${(totalFiles / sharedLinks).toFixed(1)} avg per link`
              : 'Ready for uploads'}
          </span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <HardDrive className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Total volume
          </span>
          <span className="studio-stat-v">
            {list.isPending ? '...' : formatBytes(totalVolume)}
          </span>
          <span className="studio-stat-d">Up to 3 GB per file</span>
        </div>

        <div className="studio-stat">
          <span className="studio-stat-k">
            <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Public vs gated
          </span>
          <span className="studio-stat-v">
            {list.isPending ? '...' : `${formatNumber(publicCount)} / ${formatNumber(gatedCount)}`}
          </span>
          <span className="studio-stat-d">Public links / email gated</span>
        </div>
      </section>

      {list.isPending ? (
        <div role="status" className="grid gap-3">
          <span className="sr-only">Loading documents</span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                aria-hidden="true"
                className="overflow-hidden rounded-[10px] border border-border bg-card"
              >
                <Skeleton className="aspect-[16/10] w-full rounded-none border-b border-border" />
                <div className="grid gap-2 p-3">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3.5 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {list.error.message}
        </p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Files}
          title="No documents yet"
          description="Upload one or more files (documents, installers, archives, images, or media) and share one link."
          action={
            <Button asChild>
              <Link to="/documents/new">New document</Link>
            </Button>
          }
        />
      ) : (
        <section aria-label="Shared documents">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-heading">
                Shared files
              </h2>
              <span className="inline-flex h-5 items-center rounded-[5px] border border-border bg-surface-subtle px-1.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                {formatNumber(items.length)}
              </span>
            </div>

            <div role="group" aria-label="View mode" className="studio-seg">
              <button
                type="button"
                aria-pressed={view === 'grid'}
                data-active={view === 'grid' ? 'true' : 'false'}
                onClick={() => setView('grid')}
                className="studio-seg-btn focus-visible:outline-2 focus-visible:outline-ring"
              >
                <LayoutGrid className="size-3.5" aria-hidden="true" />
                <span>Grid</span>
              </button>
              <button
                type="button"
                aria-pressed={view === 'list'}
                data-active={view === 'list' ? 'true' : 'false'}
                onClick={() => setView('list')}
                className="studio-seg-btn focus-visible:outline-2 focus-visible:outline-ring"
              >
                <List className="size-3.5" aria-hidden="true" />
                <span>List</span>
              </button>
            </div>
          </div>

          {view === 'grid' ? (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {items.map((item) => {
                const count = item.fileCount ?? item.files?.length ?? 1;
                const totalSize = item.totalSize ?? item.size;
                const fileType =
                  item.fileType ?? describeDocumentFile(item.filename, item.contentType);
                const safety = item.safety ?? assessDocumentSafety(item.filename, item.contentType);
                const ext = (fileType.extension || 'FILE').slice(0, 5).toUpperCase();
                const accent = accentForFile(fileType.category, fileType.extension);
                const filePreview =
                  count > 1 && item.files && item.files.length > 0
                    ? item.files
                        .slice(0, 2)
                        .map((f) => f.filename)
                        .join(', ') + (item.files.length > 2 ? ` +${item.files.length - 2}` : '')
                    : item.filename;

                return (
                  <li key={item.id} className="flex min-w-0">
                    <Link
                      to={`/documents/${item.id}`}
                      className="group flex w-full flex-col overflow-hidden rounded-[10px] border border-border bg-card text-foreground no-underline transition-[border-color,box-shadow] duration-150 ease-standard hover:border-border-strong hover:shadow-[0_4px_12px_-6px_rgba(28,25,20,0.12)]"
                    >
                      <div className="relative grid aspect-[16/10] place-items-center overflow-hidden border-b border-border bg-surface-sunken">
                        <DocumentWireframePreview
                          category={fileType.category}
                          extension={fileType.extension}
                          accent={accent}
                          count={count}
                        />
                        {count > 1 ? (
                          <span className="absolute left-2 top-2 inline-flex h-5 items-center rounded-[4px] border border-border bg-card/95 px-1.5 font-mono text-[10.5px] font-medium text-heading tabular-nums shadow-xs">
                            {count} files
                          </span>
                        ) : null}
                        <span
                          style={{ backgroundColor: accent }}
                          className="absolute bottom-2 right-2 rounded-[4px] px-1.5 py-0.5 font-mono text-[10.5px] font-medium uppercase tracking-wide text-white"
                        >
                          {ext}
                        </span>
                      </div>

                      <div className="flex flex-1 flex-col gap-2 p-3">
                        <div className="grid gap-0.5">
                          <span
                            className="truncate text-[13.5px] leading-snug font-medium text-heading"
                            title={item.title}
                          >
                            {item.title}
                          </span>
                          <span
                            className="truncate text-xs text-muted-foreground"
                            title={filePreview}
                          >
                            {filePreview}
                          </span>
                        </div>

                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                          <span>
                            {count} {count === 1 ? 'file' : 'files'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-foreground">
                            {formatBytes(totalSize)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDate(item.createdAt)}</span>
                        </span>

                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2">
                          <DocumentSafetyBadge
                            safety={safety}
                            className="px-2 py-0.5 text-[11px]"
                          />
                          <span className="studio-pill">
                            <span
                              className={cn(
                                'studio-pill-dot',
                                item.status !== 'active'
                                  ? 'bg-[var(--studio-red)]'
                                  : item.accessMode === 'public'
                                    ? 'bg-[var(--studio-green)]'
                                    : 'bg-[var(--studio-amber)]',
                              )}
                              aria-hidden="true"
                            />
                            {item.accessMode === 'public' ? 'Public' : 'Email gated'}
                            {item.status === 'active' ? '' : ` · ${item.status}`}
                          </span>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="studio-panel overflow-hidden">
              <div className="hidden grid-cols-[minmax(0,1fr)_96px_132px_144px_104px] items-center gap-3 bg-surface-subtle/60 px-4 py-2 text-[11.5px] font-medium text-muted-foreground sm:grid">
                <span>Document</span>
                <span className="text-right">Size</span>
                <span>Safety</span>
                <span>Access</span>
                <span className="text-right">Created</span>
              </div>
              <ul>
                {items.map((item) => {
                  const count = item.fileCount ?? item.files?.length ?? 1;
                  const totalSize = item.totalSize ?? item.size;
                  const fileType =
                    item.fileType ?? describeDocumentFile(item.filename, item.contentType);
                  const safety =
                    item.safety ?? assessDocumentSafety(item.filename, item.contentType);
                  const ext = (fileType.extension || 'FILE').slice(0, 5).toUpperCase();
                  const accent = accentForFile(fileType.category, fileType.extension);
                  const Icon = categoryIcon(fileType.category);
                  const filePreview =
                    count > 1 && item.files && item.files.length > 0
                      ? item.files
                          .slice(0, 2)
                          .map((f) => f.filename)
                          .join(', ') + (item.files.length > 2 ? ` +${item.files.length - 2}` : '')
                      : item.filename;

                  return (
                    <li key={item.id}>
                      <Link
                        to={`/documents/${item.id}`}
                        className="grid grid-cols-1 gap-2 border-t border-divider px-4 py-2.5 text-foreground no-underline transition-colors hover:bg-surface-subtle sm:grid-cols-[minmax(0,1fr)_96px_132px_144px_104px] sm:items-center sm:gap-3"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <span
                            className="grid size-7 shrink-0 place-items-center rounded-[6px] border border-border bg-surface-subtle"
                            style={{ color: accent }}
                          >
                            <Icon className="size-3.5" aria-hidden="true" />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-[13.5px] font-medium text-heading">
                              {item.title}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                              <span className="rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0 font-mono text-[10.5px] font-medium uppercase text-foreground">
                                {count > 1 ? `${count} files` : ext}
                              </span>
                              <span className="truncate">{filePreview}</span>
                            </span>
                          </span>
                        </span>

                        <span className="font-mono text-xs font-medium text-foreground tabular-nums sm:text-right">
                          {formatBytes(totalSize)}
                        </span>

                        <span>
                          <DocumentSafetyBadge
                            safety={safety}
                            className="w-fit px-2 py-0.5 text-[11px]"
                          />
                        </span>

                        <span>
                          <span className="studio-pill">
                            <span
                              className={cn(
                                'studio-pill-dot',
                                item.status !== 'active'
                                  ? 'bg-[var(--studio-red)]'
                                  : item.accessMode === 'public'
                                    ? 'bg-[var(--studio-green)]'
                                    : 'bg-[var(--studio-amber)]',
                              )}
                              aria-hidden="true"
                            />
                            {item.accessMode === 'public' ? 'Public' : 'Email gated'}
                            {item.status === 'active' ? '' : ` · ${item.status}`}
                          </span>
                        </span>

                        <span className="font-mono text-xs text-muted-foreground tabular-nums sm:text-right">
                          {formatDate(item.createdAt)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}
    </>
  );
}
