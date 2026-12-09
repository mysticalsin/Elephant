import {
  Bot,
  Calendar,
  CalendarRange,
  CheckSquare,
  FilePenLine,
  FileText,
  Globe,
  Kanban,
  Keyboard,
  Link2,
  Maximize2,
  MessageSquare,
  X,
} from 'lucide-react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { ReelTray } from '@/components/share/ReelTray';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Toaster } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { useMacroReferences } from '@/lib/macro-workspace';
import { useReel } from '@/lib/reel';
import { CreateLauncher } from './CreateLauncher';
import { Sidebar, SidebarContent } from './Sidebar';
import { SplitPaneView } from './SplitPaneView';
import { Topbar } from './Topbar';
import { useWorkspace, WorkspaceProvider } from './WorkspaceContext';

export function PageSkeleton() {
  return (
    <div role="status" aria-live="polite" className="grid gap-5">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-8 w-56 rounded-[6px]" />
      <Skeleton className="h-4 w-80 max-w-full rounded-[6px]" />
      <Skeleton className="h-56 w-full rounded-[10px]" />
    </div>
  );
}

const SHORTCUTS_LIST = [
  { keys: '⌘K', label: 'Command & Elephant AI' },
  { keys: 'C', label: 'Quick Create' },
  { keys: '\\', label: 'Toggle Split View' },
  { keys: ']', label: 'Toggle Workspace Inspector' },
  { keys: '⌘.', label: 'Toggle Sidebar' },
  { keys: '⇧Esc', label: 'Zen Focus Mode' },
] as const;

const QUICK_SPLIT_DESTINATIONS = [
  { label: 'Event Planning', route: '/gtm/events', icon: CalendarRange },
  { label: 'Messages', route: '/chat', icon: MessageSquare },
  { label: 'Contacts & Deals', route: '/gtm/crm', icon: Kanban },
  { label: 'E-Signature', route: '/sign', icon: FilePenLine },
  { label: 'Landing Pages', route: '/landings', icon: Globe },
  { label: 'Docs', route: '/docs', icon: FileText },
  { label: 'Tasks', route: '/tasks', icon: CheckSquare },
  { label: 'Calendar', route: '/calendar', icon: Calendar },
  { label: 'Elephant AI', route: '/gtm/agent', icon: Bot },
] as const;

function FloatingInspectorPanel() {
  const {
    infoPanelOpen,
    setInfoPanelOpen,
    focusMode,
    openSplit,
    splitRoute,
    inspectorTarget,
    setInspectorTarget,
  } = useWorkspace();
  const { pathname } = useLocation();
  const { data: user } = useMe();
  const canCrm = Boolean(user?.sections?.includes('gtm.crm'));

  const targetKind = inspectorTarget?.kind ?? 'deal';
  const targetId = inspectorTarget?.id ?? 'deal_sample_spendesk';
  const refsQuery = useMacroReferences(targetKind, targetId, infoPanelOpen && canCrm);

  if (!infoPanelOpen || focusMode) return null;

  return (
    <aside
      aria-label="Elephant Workspace Inspector"
      className="fixed bottom-3 right-3 top-[54px] z-30 flex w-80 flex-col overflow-hidden rounded-[10px] border border-border bg-card shadow-pop"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-subtle px-4 py-3">
        <div className="min-w-0">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
            Elephant Workspace Inspector
          </p>
          <p className="mt-0.5 truncate text-[13px] font-semibold text-heading">
            {inspectorTarget ? inspectorTarget.label : `Context: ${pathname}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setInfoPanelOpen(false)}
          aria-label="Close inspector"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-[var(--surface-3)] hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Split View Launcher */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              Split View (\)
            </h2>
            {splitRoute ? (
              <span className="studio-pill">
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                Active
              </span>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_SPLIT_DESTINATIONS.map(({ label, route, icon: Icon }) => {
              const active = splitRoute === route;
              return (
                <button
                  key={route}
                  type="button"
                  onClick={() => openSplit(route)}
                  className={cn(
                    'flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:border-border-strong hover:bg-surface-subtle',
                  )}
                >
                  <Icon
                    className={cn('size-3.5 shrink-0', !active && 'text-muted-foreground')}
                    aria-hidden="true"
                  />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Bidirectional Entity Backlinks */}
        <section className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              <Link2 className="size-3" aria-hidden="true" />
              <span>Entity Backlinks</span>
            </h2>
            {inspectorTarget ? (
              <button
                type="button"
                onClick={() => setInspectorTarget(null)}
                className="text-[11px] font-medium text-link hover:underline"
              >
                Reset
              </button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            References for{' '}
            <span className="font-medium text-heading">
              {inspectorTarget ? inspectorTarget.label : 'Spendesk EMEA RevOps'}
            </span>{' '}
            across Messages, Docs, and Tasks:
          </p>
          {refsQuery.isLoading ? (
            <div className="grid gap-2">
              <Skeleton className="h-12 w-full rounded-[8px]" />
              <Skeleton className="h-12 w-full rounded-[8px]" />
            </div>
          ) : (refsQuery.data?.references ?? []).length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
              Click any @mention chip in Messages or Docs to inspect its cross-workspace references.
            </p>
          ) : (
            <ul className="grid gap-1.5">
              {(refsQuery.data?.references ?? []).slice(0, 5).map((ref) => (
                <li key={`${ref.source_kind}-${ref.source_id}`}>
                  <Link
                    to={ref.href}
                    className="block rounded-[8px] border border-border bg-card p-2.5 transition-colors hover:border-border-strong hover:bg-surface-subtle"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-heading">{ref.title}</span>
                      <span className="shrink-0 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                        {ref.source_kind}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">
                      {ref.snippet}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Keyboard Cheatsheet */}
        <section className="space-y-2 border-t border-border pt-4">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
            <Keyboard className="size-3" aria-hidden="true" />
            <span>Keyboard Shortcuts</span>
          </h2>
          <ul className="grid gap-1">
            {SHORTCUTS_LIST.map((item) => (
              <li
                key={item.keys}
                className="flex items-center justify-between rounded-[6px] px-1.5 py-1 text-xs"
              >
                <span className="text-muted-foreground">{item.label}</span>
                <kbd className="rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-heading">
                  {item.keys}
                </kbd>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </aside>
  );
}

function AppShellInner() {
  const [navOpen, setNavOpen] = useState(false);
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const leftByLink = useRef(false);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const {
    sidebarOpen,
    setSidebarOpen,
    splitRoute,
    splitRatio,
    setSplitRatio,
    activePane,
    setActivePane,
    focusMode,
    setFocusMode,
  } = useWorkspace();

  const isSplit = Boolean(splitRoute);
  const sidebarOpenRef = useRef(sidebarOpen);
  const prevSplitOpenRef = useRef(false);
  const sidebarBeforeSplitRef = useRef<boolean | null>(null);

  // Auto-collapse the unified sidebar from 252px to 52px compact icon mode when Split View opens
  // and restore the user's prior sidebar preference when Split View closes.
  useEffect(() => {
    if (isSplit && !prevSplitOpenRef.current) {
      prevSplitOpenRef.current = true;
      sidebarBeforeSplitRef.current = sidebarOpenRef.current;
      if (sidebarOpenRef.current) {
        setSidebarOpen(false);
      }
    } else if (!isSplit && prevSplitOpenRef.current) {
      prevSplitOpenRef.current = false;
      const priorSidebarOpen = sidebarBeforeSplitRef.current;
      sidebarBeforeSplitRef.current = null;
      if (priorSidebarOpen !== null) {
        setSidebarOpen(priorSidebarOpen);
      }
    }
  }, [isSplit, setSidebarOpen]);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
  }, [sidebarOpen]);

  // Room for the floating reel tray so it never covers the end of a page.
  const reelCount = useReel().count;

  // After client-side navigation, move focus to the content so keyboard and screen reader users start there.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [pathname]);

  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDraggingSplit(true);

      const onMove = (moveEvent: PointerEvent) => {
        const container = stageRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0) return;
        const nextRatio = (moveEvent.clientX - rect.left) / rect.width;
        setSplitRatio(nextRatio);
      };

      const onUp = () => {
        setDraggingSplit(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setSplitRatio],
  );

  const sidebarCollapsed = !sidebarOpen;
  const stagePaddingClass = focusMode
    ? 'lg:pl-0'
    : sidebarCollapsed
      ? 'lg:pl-[52px]'
      : 'lg:pl-[var(--side-w)]';

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main"
        className="fixed left-4 top-4 z-[60] -translate-y-24 rounded-[6px] bg-primary px-4 py-2 text-xs font-medium text-primary-foreground shadow-pop transition-transform focus:translate-y-0"
      >
        Skip to content
      </a>

      <Sidebar />

      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent
          side="left"
          className="bg-surface-side p-0"
          onCloseAutoFocus={(event) => {
            if (!leftByLink.current) return;
            leftByLink.current = false;
            event.preventDefault();
            main.current?.focus({ preventScroll: true });
          }}
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">Move between Elephant sections.</SheetDescription>
          <SidebarContent
            onNavigate={() => {
              leftByLink.current = true;
              setNavOpen(false);
            }}
          />
        </SheetContent>

        <div
          data-shell-stage=""
          className={cn(
            'flex min-h-dvh flex-col transition-[padding] duration-200 ease-standard',
            stagePaddingClass,
          )}
        >
          {!focusMode ? <Topbar /> : null}

          {isSplit ? (
            <div
              ref={stageRef}
              className={cn(
                'flex min-h-0 flex-1 flex-col lg:h-[calc(100dvh-var(--topbar-h))] lg:flex-row lg:overflow-hidden',
                focusMode && 'lg:h-dvh',
                draggingSplit && 'select-none',
              )}
            >
              {/* Left Primary Pane */}
              <div
                onMouseDown={() => setActivePane('left')}
                style={{ flexBasis: `${splitRatio * 100}%` }}
                className={cn(
                  'min-h-0 min-w-0 flex-1 overflow-y-auto transition-opacity duration-150 lg:grow-0 lg:shrink',
                  activePane === 'left' ? 'opacity-100' : 'opacity-90',
                )}
              >
                <main
                  id="main"
                  ref={main}
                  tabIndex={-1}
                  className={cn(
                    'mx-auto w-full max-w-[78rem] px-[var(--gutter)] py-5 outline-none',
                    reelCount > 0 && 'pb-28',
                  )}
                >
                  <Suspense fallback={<PageSkeleton />}>
                    <Outlet />
                  </Suspense>
                </main>
              </div>

              {/* Draggable Tiling Splitter */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split panes"
                title="Drag to resize panes, double-click to reset 50/50"
                onPointerDown={startResize}
                onDoubleClick={() => setSplitRatio(0.5)}
                className={cn(
                  'hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-border transition-colors hover:bg-primary/50 lg:flex',
                  draggingSplit && 'bg-primary',
                )}
              >
                <span className="h-8 w-0.5 rounded-full bg-muted-foreground/40" aria-hidden="true" />
              </div>

              {/* Right Split Pane */}
              <div
                style={{ flexBasis: `${(1 - splitRatio) * 100}%` }}
                className="min-h-[50dvh] min-w-0 flex-1 border-t border-border lg:min-h-0 lg:grow-0 lg:shrink lg:border-t-0"
              >
                <SplitPaneView />
              </div>
            </div>
          ) : (
            <main
              id="main"
              ref={main}
              tabIndex={-1}
              className={cn(
                'mx-auto w-full max-w-[90rem] flex-1 px-[var(--gutter)] py-5 outline-none',
                reelCount > 0 && 'pb-28 lg:pb-32',
              )}
            >
              <Suspense fallback={<PageSkeleton />}>
                <Outlet />
              </Suspense>
            </main>
          )}
        </div>
      </Sheet>

      <FloatingInspectorPanel />
      <CreateLauncher />

      {focusMode ? (
        <button
          type="button"
          onClick={() => setFocusMode(false)}
          className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-2 rounded-[8px] border border-border-strong bg-card px-3.5 py-2 text-xs font-medium text-heading shadow-pop transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Maximize2 className="size-3.5 text-primary" aria-hidden="true" />
          <span>Exit Focus Mode</span>
          <kbd className="rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ⇧Esc
          </kbd>
        </button>
      ) : null}

      <Toaster />
      <ReelTray />
    </div>
  );
}

/** Elephant staff layout: single collapsible unified sidebar (252px expanded / 52px compact), split-view stage, floating inspector, and universal keyboard controls. */
export function AppShell() {
  return (
    <WorkspaceProvider>
      <AppShellInner />
    </WorkspaceProvider>
  );
}
