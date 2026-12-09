import {
  ArrowLeftRight,
  Bot,
  Calendar,
  CalendarRange,
  CheckSquare,
  Clapperboard,
  FilePenLine,
  FileText,
  Globe,
  Inbox,
  Kanban,
  Maximize2,
  MessageSquare,
  Plug,
  Send,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Component,
  Suspense,
  lazy,
  useMemo,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { normalizeSplitRoute, useWorkspace } from './WorkspaceContext';

interface SplitRouteSpec {
  path: string;
  label: string;
  icon: LucideIcon;
  Component: ComponentType;
}

// Optional sibling-track modules resolved dynamically via Vite glob so TypeScript stays green
// both before and after sibling tracks land.
const OPTIONAL_ROUTE_MODULES = import.meta.glob<{ default: ComponentType }>([
  '../../routes/sign-studio.tsx',
  '../../routes/landings.tsx',
]);

function makeOptionalLazy(globKey: string, title: string, path: string): ComponentType {
  const loader = OPTIONAL_ROUTE_MODULES[globKey];
  if (loader) {
    return lazy(loader);
  }
  return function OptionalWorkspaceFallback() {
    const navigate = useNavigate();
    return (
      <div className="grid gap-3 rounded-[10px] border border-border bg-card p-6 text-center">
        <p className="text-[15px] font-semibold tracking-[-0.01em] text-heading">{title}</p>
        <p className="text-xs text-muted-foreground">
          Open this workspace directly to view or author live records.
        </p>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => void navigate(path)}
            className="inline-flex h-8 items-center rounded-[6px] bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Open {title}
          </button>
        </div>
      </div>
    );
  };
}

const LazyChat = lazy(() => import('@/routes/macro/chat'));
const LazyDocs = lazy(() => import('@/routes/macro/docs'));
const LazyTasks = lazy(() => import('@/routes/macro/tasks'));
const LazyCalendar = lazy(() => import('@/routes/macro/calendar'));
const LazyCrm = lazy(() => import('@/routes/gtm/crm'));
const LazyEvents = lazy(() => import('@/routes/gtm/events'));
const LazyInbox = lazy(() => import('@/routes/gtm/inbox'));
const LazyOutbound = lazy(() => import('@/routes/gtm/outbound'));
const LazyAgent = lazy(() => import('@/routes/gtm/agent'));
const LazyClaudeStudio = lazy(() => import('@/routes/claude-studio'));
const LazySkills = lazy(() => import('@/routes/gtm/skills'));
const LazyConnections = lazy(() => import('@/routes/gtm/connections'));
const LazyLibrary = lazy(() => import('@/routes/library'));
const LazySign = makeOptionalLazy('../../routes/sign-studio.tsx', 'E-Signature', '/sign');
const LazyLandings = makeOptionalLazy('../../routes/landings.tsx', 'Landing Pages', '/landings');

export const SPLIT_ROUTE_SPECS: readonly SplitRouteSpec[] = [
  { path: '/chat', label: 'Messages', icon: MessageSquare, Component: LazyChat },
  { path: '/gtm/crm', label: 'Contacts & Deals', icon: Kanban, Component: LazyCrm },
  { path: '/gtm/events', label: 'Event Planning', icon: CalendarRange, Component: LazyEvents },
  { path: '/sign', label: 'E-Signature', icon: FilePenLine, Component: LazySign },
  { path: '/landings', label: 'Landing Pages', icon: Globe, Component: LazyLandings },
  { path: '/docs', label: 'Docs', icon: FileText, Component: LazyDocs },
  { path: '/tasks', label: 'Tasks', icon: CheckSquare, Component: LazyTasks },
  { path: '/calendar', label: 'Calendar', icon: Calendar, Component: LazyCalendar },
  { path: '/gtm/inbox', label: 'Inbox', icon: Inbox, Component: LazyInbox },
  { path: '/gtm/outbound', label: 'LinkedIn & Outreach', icon: Send, Component: LazyOutbound },
  { path: '/gtm/agent', label: 'Elephant AI', icon: Bot, Component: LazyAgent },
  { path: '/claude', label: 'Claude Studio', icon: Sparkles, Component: LazyClaudeStudio },
  { path: '/gtm/skills', label: 'Rain Playbooks', icon: Sparkles, Component: LazySkills },
  { path: '/gtm/connections', label: 'Integrations', icon: Plug, Component: LazyConnections },
  { path: '/library', label: 'Videos', icon: Clapperboard, Component: LazyLibrary },
];

class SplitErrorBoundary extends Component<
  { routeKey: string; children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { routeKey: string; children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidUpdate(prevProps: { routeKey: string }) {
    if (prevProps.routeKey !== this.props.routeKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  override componentDidCatch() {
    // Error is safely contained within the split view so the primary pane stays usable.
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-[10px] border border-border bg-card p-6 text-center">
          <p className="text-sm font-semibold text-heading">Could not render split view</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Try switching to another workspace in the pane header above.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

function SplitSkeleton() {
  return (
    <div role="status" aria-live="polite" className="grid gap-4 p-4">
      <span className="sr-only">Loading split view</span>
      <Skeleton className="h-7 w-48 rounded-[6px]" />
      <Skeleton className="h-36 w-full rounded-[10px]" />
      <Skeleton className="h-44 w-full rounded-[10px]" />
    </div>
  );
}

export function SplitPaneView() {
  const { splitRoute, setSplitRoute, closeSplit, activePane, setActivePane } = useWorkspace();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const currentSpec = useMemo(() => {
    if (!splitRoute) return SPLIT_ROUTE_SPECS[0]!;
    return (
      SPLIT_ROUTE_SPECS.find((spec) => spec.path === splitRoute) ?? SPLIT_ROUTE_SPECS[0]!
    );
  }, [splitRoute]);

  if (!splitRoute) return null;

  const ActiveIcon = currentSpec.icon;
  const PaneComponent = currentSpec.Component;
  const isRightActive = activePane === 'right';

  const handleSwap = () => {
    const previousPrimary = normalizeSplitRoute(pathname);
    const nextPrimary = currentSpec.path;
    void navigate(nextPrimary);
    setSplitRoute(previousPrimary === nextPrimary ? '/chat' : previousPrimary);
    setActivePane('left');
  };

  const handleExpandFull = () => {
    const target = currentSpec.path;
    closeSplit();
    void navigate(target);
  };

  return (
    <section
      aria-label={`Split view: ${currentSpec.label}`}
      onMouseDown={() => setActivePane('right')}
      className={cn(
        'flex h-full min-w-0 flex-col bg-background transition-opacity duration-150',
        isRightActive ? 'opacity-100' : 'opacity-90',
      )}
    >
      {/* Calm 46px Hairline Split View Header matching Topbar */}
      <div
        className={cn(
          'flex h-[46px] shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 transition-colors',
          isRightActive ? 'bg-card' : 'bg-surface-subtle/75',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full transition-colors',
              isRightActive ? 'bg-primary' : 'bg-border-strong',
            )}
          />
          <ActiveIcon
            className={cn(
              'size-3.5 shrink-0 transition-colors',
              isRightActive ? 'text-heading' : 'text-muted-foreground',
            )}
            aria-hidden="true"
          />
          <label className="sr-only" htmlFor="elephant-split-route-select">
            Switch split view workspace
          </label>
          <select
            id="elephant-split-route-select"
            value={currentSpec.path}
            onChange={(event) => setSplitRoute(event.target.value)}
            className="h-7 max-w-[13rem] truncate rounded-[6px] border border-transparent bg-transparent pr-5 text-[13px] font-semibold tracking-[-0.01em] text-heading transition-colors hover:border-border hover:bg-surface-subtle focus-visible:border-ring focus-visible:outline-none"
          >
            {SPLIT_ROUTE_SPECS.map((spec) => (
              <option key={spec.path} value={spec.path}>
                {spec.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleSwap}
            title="Swap left and right panes"
            aria-label="Swap left and right panes"
            className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <ArrowLeftRight className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleExpandFull}
            title="Open as full page"
            aria-label="Open split pane as full page"
            className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <Maximize2 className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={closeSplit}
            title="Close split pane (\\)"
            aria-label="Close split pane"
            className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Lazy Workspace Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5">
        <SplitErrorBoundary routeKey={currentSpec.path}>
          <Suspense fallback={<SplitSkeleton />}>
            <PaneComponent />
          </Suspense>
        </SplitErrorBoundary>
      </div>
    </section>
  );
}
