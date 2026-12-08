import {
  ArrowLeftRight,
  Bot,
  Calendar,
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
      <div className="grid gap-3 rounded-2xl border border-border bg-card p-6 text-center">
        <p className="font-display text-base font-semibold text-heading">{title}</p>
        <p className="text-xs text-ardoise dark:text-muted-foreground">
          Open this workspace directly to view or author live records.
        </p>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => void navigate(path)}
            className="inline-flex h-8 items-center rounded-full bg-averse px-4 text-xs font-semibold text-white hover:bg-averse-mid dark:bg-pousse dark:text-averse"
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
const LazyInbox = lazy(() => import('@/routes/gtm/inbox'));
const LazyOutbound = lazy(() => import('@/routes/gtm/outbound'));
const LazyAgent = lazy(() => import('@/routes/gtm/agent'));
const LazySkills = lazy(() => import('@/routes/gtm/skills'));
const LazyConnections = lazy(() => import('@/routes/gtm/connections'));
const LazyLibrary = lazy(() => import('@/routes/library'));
const LazySign = makeOptionalLazy('../../routes/sign-studio.tsx', 'DocuSign Studio', '/sign');
const LazyLandings = makeOptionalLazy('../../routes/landings.tsx', 'Landing Studio', '/landings');

export const SPLIT_ROUTE_SPECS: readonly SplitRouteSpec[] = [
  { path: '/chat', label: 'Team Chat', icon: MessageSquare, Component: LazyChat },
  { path: '/gtm/crm', label: 'CRM & Pipeline', icon: Kanban, Component: LazyCrm },
  { path: '/sign', label: 'DocuSign Studio', icon: FilePenLine, Component: LazySign },
  { path: '/landings', label: 'Landing Studio', icon: Globe, Component: LazyLandings },
  { path: '/docs', label: 'Docs & Notes', icon: FileText, Component: LazyDocs },
  { path: '/tasks', label: 'Tasks', icon: CheckSquare, Component: LazyTasks },
  { path: '/calendar', label: 'Calendar & Booking', icon: Calendar, Component: LazyCalendar },
  { path: '/gtm/inbox', label: 'Unified Inbox', icon: Inbox, Component: LazyInbox },
  { path: '/gtm/outbound', label: 'LinkedIn & Outbound', icon: Send, Component: LazyOutbound },
  { path: '/gtm/agent', label: 'Selix AI', icon: Bot, Component: LazyAgent },
  { path: '/gtm/skills', label: 'Rain Skills', icon: Sparkles, Component: LazySkills },
  { path: '/gtm/connections', label: 'Connections & Aria', icon: Plug, Component: LazyConnections },
  { path: '/library', label: 'Video Library', icon: Clapperboard, Component: LazyLibrary },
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
    // Error is safely contained within the split pane so the primary pane stays usable.
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-border bg-card p-6 text-center">
          <p className="text-sm font-semibold text-heading">Could not render split pane view</p>
          <p className="mt-1 text-xs text-ardoise dark:text-muted-foreground">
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
      <span className="sr-only">Loading split pane</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-36 w-full rounded-2xl" />
      <Skeleton className="h-44 w-full rounded-2xl" />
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
      aria-label={`Split pane: ${currentSpec.label}`}
      onMouseDown={() => setActivePane('right')}
      className={cn(
        'flex h-full min-w-0 flex-col bg-background transition-opacity duration-150',
        isRightActive ? 'opacity-100' : 'opacity-90',
      )}
    >
      {/* Slim 40px Macro Tiling Pane Header */}
      <div
        className={cn(
          'flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3',
          isRightActive
            ? 'border-averse/25 bg-card dark:border-pousse/35'
            : 'border-border bg-bruine/45 dark:bg-card/70',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full transition-colors',
              isRightActive ? 'bg-pousse' : 'bg-ardoise/40',
            )}
          />
          <ActiveIcon className="size-3.5 shrink-0 text-ardoise dark:text-pousse" aria-hidden="true" />
          <label className="sr-only" htmlFor="macro-split-route-select">
            Switch split pane workspace
          </label>
          <select
            id="macro-split-route-select"
            value={currentSpec.path}
            onChange={(event) => setSplitRoute(event.target.value)}
            className="h-7 max-w-[12rem] truncate rounded-md border border-transparent bg-transparent pr-5 text-xs font-semibold text-heading transition-colors hover:border-border hover:bg-accent focus-visible:border-ring focus-visible:outline-none"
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
            className="inline-flex size-7 items-center justify-center rounded-md text-ardoise transition-colors hover:bg-accent hover:text-heading dark:text-muted-foreground"
          >
            <ArrowLeftRight className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleExpandFull}
            title="Open as full page"
            aria-label="Open split pane as full page"
            className="inline-flex size-7 items-center justify-center rounded-md text-ardoise transition-colors hover:bg-accent hover:text-heading dark:text-muted-foreground"
          >
            <Maximize2 className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={closeSplit}
            title="Close split pane (\\)"
            aria-label="Close split pane"
            className="inline-flex size-7 items-center justify-center rounded-md text-ardoise transition-colors hover:bg-accent hover:text-heading dark:text-muted-foreground"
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
