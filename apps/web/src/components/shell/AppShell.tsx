import {
  Bot,
  Calendar,
  CheckSquare,
  Clapperboard,
  Cpu,
  FilePenLine,
  FileText,
  Globe,
  Home,
  Inbox,
  Kanban,
  Keyboard,
  Link2,
  Maximize2,
  MessageSquare,
  Plus,
  Search,
  Send,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy as reactLazy, useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Logo } from '@/components/brand/Logo';
import { ReelTray } from '@/components/share/ReelTray';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Toaster } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { macroKeys, useMacroReferences, type MacroChannelSummary } from '@/lib/macro-workspace';
import { useReel } from '@/lib/reel';
import { CreateLauncher } from './CreateLauncher';
import { Sidebar, SidebarContent } from './Sidebar';
import { SplitPaneView } from './SplitPaneView';
import { Topbar } from './Topbar';
import { useWorkspace, WorkspaceProvider } from './WorkspaceContext';

const LazyLmStudioModal = reactLazy(() =>
  import('@/components/ai/LmStudioModal').then((mod) => ({ default: mod.LmStudioModal })),
);

export function PageSkeleton() {
  return (
    <div role="status" aria-live="polite" className="grid gap-6">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-5 w-96 max-w-full" />
      <Skeleton className="h-64 w-full rounded-3xl" />
    </div>
  );
}

interface RailIconSpec {
  to: string;
  label: string;
  icon: LucideIcon;
  section?: string;
  altSection?: string;
  end?: boolean;
  dot?: boolean;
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
  { label: 'Messages', route: '/chat', icon: MessageSquare },
  { label: 'Contacts & Deals', route: '/gtm/crm', icon: Kanban },
  { label: 'E-Signature', route: '/sign', icon: FilePenLine },
  { label: 'Landing Pages', route: '/landings', icon: Globe },
  { label: 'Docs', route: '/docs', icon: FileText },
  { label: 'Tasks', route: '/tasks', icon: CheckSquare },
  { label: 'Calendar', route: '/calendar', icon: Calendar },
  { label: 'Elephant AI', route: '/gtm/agent', icon: Bot },
] as const;

function OuterIconRail() {
  const { data: user } = useMe();
  const queryClient = useQueryClient();
  const { setCreateOpen, setPaletteOpen, openLmStudio, focusMode } = useWorkspace();
  const sections = user?.sections ?? [];
  const hasGtmCrm = sections.includes('gtm.crm');
  const cachedChannels = queryClient.getQueryData<MacroChannelSummary[]>(macroKeys.channels());
  const hasUnreadChat = (cachedChannels ?? []).some((ch) => ch.unread_count > 0);

  if (focusMode) return null;

  const canSee = (item: RailIconSpec) => {
    if (!item.section) return true;
    if (sections.includes(item.section)) return true;
    if (item.altSection && sections.includes(item.altSection)) return true;
    return false;
  };

  const primaryIcons: RailIconSpec[] = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/chat', label: 'Messages', icon: MessageSquare, section: 'gtm.crm', dot: hasUnreadChat },
    { to: '/gtm/inbox', label: 'Inbox', icon: Inbox, section: 'gtm.inbox' },
    { to: '/gtm/crm', label: 'Contacts & Deals', icon: Kanban, section: 'gtm.crm' },
    { to: '/gtm/outbound', label: 'LinkedIn & Outreach', icon: Send, section: 'gtm.outreach' },
    { to: '/landings', label: 'Landing Pages', icon: Globe, section: 'gtm.outreach', altSection: 'shares' },
    { to: '/sign', label: 'E-Signature', icon: FilePenLine, section: 'shares' },
    {
      to: hasGtmCrm ? '/library' : '/',
      label: 'Videos',
      icon: Clapperboard,
      section: 'videos',
      end: !hasGtmCrm,
    },
    { to: '/calendar', label: 'Calendar', icon: Calendar, section: 'gtm.crm', altSection: 'gtm.connections' },
    { to: '/docs', label: 'Docs', icon: FileText, section: 'gtm.crm' },
    { to: '/tasks', label: 'Tasks', icon: CheckSquare, section: 'gtm.crm' },
    { to: '/gtm/agent', label: 'Elephant AI', icon: Bot, section: 'gtm.agent' },
  ].filter(canSee);

  // Deduplicate if `/` appears twice for non-GTM users
  const seenPaths = new Set<string>();
  const uniquePrimary = primaryIcons.filter((item) => {
    if (seenPaths.has(item.to)) return false;
    seenPaths.add(item.to);
    return true;
  });

  const settingsHref = sections.includes('gtm.connections')
    ? '/gtm/connections'
    : sections.includes('platform.admin')
      ? '/admin/settings'
      : '/search';

  return (
    <aside
      aria-label="Workspace icon rail"
      className="fixed inset-y-0 left-0 z-40 hidden w-12 flex-col items-center border-r border-averse-mid/70 bg-averse py-2.5 text-white lg:flex"
    >
      {/* Top Elephant Mark */}
      <Link
        to="/"
        title="Elephant OS"
        aria-label="Elephant OS Home"
        className="inline-flex size-8 items-center justify-center rounded-xl transition-colors hover:bg-white/10"
      >
        <Logo tone="white" decorative className="size-6" />
      </Link>

      {/* Instant Create (C) & Search (Cmd+K) */}
      <div className="mt-2.5 grid gap-1.5">
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          title="Quick Create (C)"
          aria-label="Quick Create"
          className="inline-flex size-8 items-center justify-center rounded-lg bg-pousse text-averse transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pousse"
        >
          <Plus className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          title="Search & Elephant AI (Cmd+K)"
          aria-label="Open command search"
          className="inline-flex size-8 items-center justify-center rounded-lg bg-white/8 text-white/80 transition-colors hover:bg-white/16 hover:text-white"
        >
          <Search className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="my-2.5 h-px w-6 bg-white/15" aria-hidden="true" />

      {/* Scrollable Workspace Rail Icons */}
      <nav aria-label="Quick switcher" className="flex flex-1 flex-col items-center gap-1 overflow-y-auto py-0.5">
        {uniquePrimary.map(({ to, label, icon: Icon, end, dot }) => (
          <NavLink
            key={to}
            to={to}
            end={end ?? false}
            title={label}
            aria-label={`Rail: ${label}`}
            className={({ isActive }) =>
              cn(
                'relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                isActive
                  ? 'bg-white/16 text-pousse'
                  : 'text-white/70 hover:bg-white/10 hover:text-white',
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute -left-2 top-1.5 h-5 w-1 rounded-r-full bg-pousse"
                  />
                ) : null}
                <Icon className="size-4" aria-hidden="true" />
                {dot ? (
                  <span
                    aria-hidden="true"
                    className="absolute right-1 top-1 size-1.5 rounded-full bg-eclaircie"
                  />
                ) : null}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      {/* Bottom Controls: Local AI (LM Studio) + Integrations / Settings */}
      <div className="mt-2 grid gap-1.5 border-t border-white/15 pt-2.5">
        <button
          type="button"
          onClick={openLmStudio}
          title="Local AI (LM Studio)"
          aria-label="Rail: Local AI (LM Studio)"
          className="inline-flex size-8 items-center justify-center rounded-lg bg-eclaircie/18 text-eclaircie transition-colors hover:bg-eclaircie hover:text-averse"
        >
          <Cpu className="size-4" aria-hidden="true" />
        </button>
        <Link
          to={settingsHref}
          title="Integrations / Settings"
          aria-label="Rail: Integrations / Settings"
          className="inline-flex size-8 items-center justify-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Settings className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </aside>
  );
}

function FloatingInspectorPanel() {
  const {
    infoPanelOpen,
    setInfoPanelOpen,
    focusMode,
    openSplit,
    splitRoute,
    inspectorTarget,
    setInspectorTarget,
    openLmStudio,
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
      className="fixed bottom-3 right-3 top-14 z-30 flex w-80 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-pop"
    >
      <div className="flex items-center justify-between border-b border-border bg-averse px-4 py-3 text-white">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-pousse">
            Elephant Workspace Inspector
          </p>
          <p className="truncate text-xs font-semibold text-white">
            {inspectorTarget ? inspectorTarget.label : `Context: ${pathname}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setInfoPanelOpen(false)}
          aria-label="Close inspector"
          className="inline-flex size-7 items-center justify-center rounded-lg text-white/75 hover:bg-white/10 hover:text-white"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Split View Launcher */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
              Split View (\)
            </h2>
            {splitRoute ? (
              <span className="rounded-full bg-pousse-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-averse">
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
                    'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors',
                    active
                      ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                      : 'border-border bg-bruine/40 text-foreground hover:border-averse/40 hover:bg-card dark:bg-muted/40',
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Bidirectional Entity Backlinks */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
              <Link2 className="size-3" aria-hidden="true" />
              <span>Entity Backlinks</span>
            </h2>
            {inspectorTarget ? (
              <button
                type="button"
                onClick={() => setInspectorTarget(null)}
                className="font-mono text-[10px] text-link hover:underline"
              >
                Reset
              </button>
            ) : null}
          </div>
          <p className="text-[11px] text-ardoise dark:text-muted-foreground">
            References for{' '}
            <span className="font-semibold text-heading">
              {inspectorTarget ? inspectorTarget.label : 'Spendesk EMEA RevOps'}
            </span>{' '}
            across Messages, Docs, and Tasks:
          </p>
          {refsQuery.isLoading ? (
            <div className="grid gap-2">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : (refsQuery.data?.references ?? []).length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-ardoise dark:text-muted-foreground">
              Click any @mention chip in Messages or Docs to inspect its cross-workspace references.
            </p>
          ) : (
            <ul className="grid gap-1.5">
              {(refsQuery.data?.references ?? []).slice(0, 5).map((ref) => (
                <li key={`${ref.source_kind}-${ref.source_id}`}>
                  <Link
                    to={ref.href}
                    className="block rounded-xl border border-border bg-bruine/40 p-2.5 transition-colors hover:border-averse/40 hover:bg-card dark:bg-muted/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-heading">{ref.title}</span>
                      <span className="shrink-0 rounded bg-pousse-soft px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-averse">
                        {ref.source_kind}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-ardoise dark:text-muted-foreground">
                      {ref.snippet}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Local AI Trigger */}
        <section className="rounded-xl border border-border bg-bruine/50 p-3 dark:bg-muted/45">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-heading">Local AI Engine</p>
              <p className="text-[11px] text-ardoise dark:text-muted-foreground">
                Local GPU (LM Studio) or Edge AI
              </p>
            </div>
            <button
              type="button"
              onClick={openLmStudio}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-averse px-3 text-[11px] font-semibold text-white hover:bg-averse-mid dark:bg-pousse dark:text-averse"
            >
              <Cpu className="size-3" aria-hidden="true" />
              <span>Launch</span>
            </button>
          </div>
        </section>

        {/* Keyboard Cheatsheet */}
        <section className="space-y-2">
          <h2 className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            <Keyboard className="size-3" aria-hidden="true" />
            <span>Keyboard Shortcuts</span>
          </h2>
          <ul className="grid gap-1">
            {SHORTCUTS_LIST.map((item) => (
              <li
                key={item.keys}
                className="flex items-center justify-between rounded-lg px-2 py-1 text-xs"
              >
                <span className="text-ardoise dark:text-muted-foreground">{item.label}</span>
                <kbd className="rounded border border-border bg-bruine px-1.5 py-0.5 font-mono text-[10px] font-semibold text-averse dark:bg-muted dark:text-foreground">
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

  // Auto-collapse the 256px secondary sidebar when Split View opens (+256px for split panes)
  // and restore the user's prior sidebar open/closed preference when Split View closes.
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

  const [lmStudioOpen, setLmStudioOpen] = useState(false);

  useEffect(() => {
    const onOpenLm = () => setLmStudioOpen(true);
    window.addEventListener('elephant:open-lm-studio', onOpenLm);
    return () => window.removeEventListener('elephant:open-lm-studio', onOpenLm);
  }, []);

  const stagePaddingClass = focusMode
    ? 'lg:pl-0'
    : sidebarOpen
      ? 'lg:pl-[19rem]'
      : 'lg:pl-12';

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main"
        className="fixed left-4 top-4 z-[60] -translate-y-24 rounded-full bg-primary px-5 py-3 text-sm font-medium text-primary-foreground shadow-pop transition-transform focus:translate-y-0"
      >
        Skip to content
      </a>

      <OuterIconRail />
      <Sidebar />

      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent
          side="left"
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

        <div className={cn('flex min-h-dvh flex-col transition-[padding] duration-150', stagePaddingClass)}>
          {!focusMode ? <Topbar /> : null}

          {isSplit ? (
            <div
              ref={stageRef}
              className={cn(
                'flex min-h-0 flex-1 flex-col lg:h-[calc(100dvh-3rem)] lg:flex-row lg:overflow-hidden',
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
                    'mx-auto w-full max-w-[78rem] px-4 py-6 outline-none sm:px-6',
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
                  'hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-border transition-colors hover:bg-pousse lg:flex',
                  draggingSplit && 'bg-pousse',
                )}
              >
                <span className="h-8 w-0.5 rounded-full bg-ardoise/45" aria-hidden="true" />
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
                'mx-auto w-full max-w-[92rem] flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-7',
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
      {lmStudioOpen ? (
        <Suspense fallback={null}>
          <LazyLmStudioModal open={lmStudioOpen} onOpenChange={setLmStudioOpen} />
        </Suspense>
      ) : null}

      {focusMode ? (
        <button
          type="button"
          onClick={() => setFocusMode(false)}
          className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-2 rounded-full border border-averse-mid bg-averse px-4 py-2 text-xs font-semibold text-white shadow-pop transition-transform hover:scale-105"
        >
          <Maximize2 className="size-3.5 text-pousse" aria-hidden="true" />
          <span>Exit Focus Mode</span>
          <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-pousse">
            ⇧Esc
          </kbd>
        </button>
      ) : null}

      <Toaster />
      <ReelTray />
    </div>
  );
}

/** Elephant OS staff layout: 48px icon rail, collapsible 256px sidebar, split-view stage, floating inspector, and universal keyboard controls. */
export function AppShell() {
  return (
    <WorkspaceProvider>
      <AppShellInner />
    </WorkspaceProvider>
  );
}
