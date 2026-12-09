import {
  CircleHelp,
  Columns2,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Search,
  Star,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SheetTrigger } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { useMe, useSignOut } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { initialsOf } from '@/lib/format';
import { assignedRoleLabel } from '@/lib/roles';
import { SEARCH_SCOPE } from '@/lib/search-scope';
import { canLoadShellGtmMeta, useViewerMeta } from '@/lib/viewer';
import { CommandPalette } from './CommandPalette';
import { NotificationsBell } from './NotificationsBell';
import { ThemeToggle } from './ThemeToggle';
import { useWorkspace } from './WorkspaceContext';

const PINNABLE_PREFIXES: readonly string[] = [
  '/chat',
  '/gtm/inbox',
  '/calendar',
  '/docs',
  '/tasks',
  '/gtm/outbound',
  '/gtm/crm',
  '/gtm/events',
  '/landings',
  '/gtm/agent',
  '/claude',
  '/sign',
  '/library',
  '/screenings',
  '/documents',
  '/gtm/connections',
  '/gtm/skills',
  '/knowledge',
  '/gtm/ops',
  '/customers',
  '/deal-rooms',
  '/anonymised',
];

function pinnableRouteForPath(pathname: string): string | null {
  if (pathname === '/') return '/';
  for (const prefix of PINNABLE_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return prefix;
    }
  }
  return null;
}

function breadcrumbForPath(pathname: string): string {
  if (pathname === '/') return 'Home';
  if (pathname.startsWith('/chat')) return 'Messages';
  if (pathname.startsWith('/docs')) return 'Docs';
  if (pathname.startsWith('/tasks')) return 'Tasks';
  if (pathname.startsWith('/calendar')) return 'Calendar';
  if (pathname.startsWith('/sign')) return 'E-Signature';
  if (pathname.startsWith('/landings')) return 'Landing Pages';
  if (pathname.startsWith('/library') || pathname.startsWith('/videos')) return 'Videos';
  if (pathname.startsWith('/gtm/crm')) return 'Contacts & Deals';
  if (pathname.startsWith('/gtm/events')) return 'Event Planning';
  if (pathname.startsWith('/gtm/outbound')) return 'LinkedIn & Outreach';
  if (pathname.startsWith('/gtm/inbox')) return 'Inbox';
  if (pathname.startsWith('/gtm/connections')) return 'Integrations';
  if (pathname.startsWith('/gtm/skills')) return 'Rain Playbooks';
  if (pathname.startsWith('/gtm/agent')) return 'Elephant AI';
  if (pathname.startsWith('/claude')) return 'Claude Studio';
  if (pathname.startsWith('/gtm/ops')) return 'Security & Ops';
  if (pathname.startsWith('/screenings')) return 'Screenings';
  if (pathname.startsWith('/documents')) return 'Documents';
  if (pathname.startsWith('/knowledge')) return 'Knowledge';
  if (pathname.startsWith('/admin')) return 'Administration';
  if (pathname.startsWith('/customers')) return 'Customers';
  if (pathname.startsWith('/search')) return 'Search';
  return 'Workspace';
}

function SearchBox({
  isGtm,
  paletteOpen,
  onOpenPalette,
}: {
  isGtm: boolean;
  paletteOpen: boolean;
  onOpenPalette: () => void;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const urlQuery = pathname === '/search' ? (params.get('q') ?? '') : '';
  const [query, setQuery] = useState(urlQuery);
  const searchLabel = isGtm ? 'Search or jump to...' : SEARCH_SCOPE;

  useEffect(() => setQuery(urlQuery), [urlQuery]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    void navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  return (
    <form
      role="search"
      onSubmit={onSubmit}
      className="relative hidden w-56 items-center md:flex lg:w-64"
    >
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={searchLabel}
        aria-label={searchLabel}
        className="h-[30px] w-full rounded-[6px] border border-border-strong bg-surface-subtle/70 pl-8 pr-11 text-xs text-foreground placeholder:text-muted-foreground transition-[border-color,background-color] duration-150 hover:border-primary/40 focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
      />
      <StudioTooltip content="Search, jump, or ask Elephant AI" shortcut="⌘K" side="bottom">
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Open command palette"
          aria-haspopup="dialog"
          aria-expanded={paletteOpen}
          className="studio-press absolute right-1.5 inline-flex h-5 items-center rounded-[4px] border border-border bg-card px-1.5 font-mono text-[10px] font-medium leading-none text-muted-foreground hover:border-border-strong hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        >
          ⌘K
        </button>
      </StudioTooltip>
    </form>
  );
}

function AccountMenu() {
  const { data: user } = useMe();
  const signOut = useSignOut();
  const navigate = useNavigate();
  if (!user) return null;

  const onSignOut = () =>
    signOut.mutate(undefined, {
      onSuccess: () => void navigate('/sign-in', { replace: true }),
      onError: () =>
        toast.error({
          title: 'Could not sign out',
          description: 'Check your connection and try again.',
        }),
    });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="studio-press inline-flex size-[30px] shrink-0 items-center justify-center rounded-full hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Avatar
            size="sm"
            className="size-7 border border-border bg-surface-subtle text-[11px] font-semibold text-heading"
            initials={initialsOf(user.name, user.email)}
          />
          <span className="sr-only">Account menu for {user.name}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel className="grid gap-0.5">
          <span className="truncate text-sm font-medium text-foreground">{user.name}</span>
          <span className="truncate font-normal">{user.email}</span>
          <span className="font-normal">{assignedRoleLabel(user.roles)}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut aria-hidden="true" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Topbar() {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  const workspace = useWorkspace();
  const [localPaletteOpen, setLocalPaletteOpen] = useState(false);

  const meta = useViewerMeta(canLoadShellGtmMeta(pathname, user?.sections));
  const gtmRuntime = meta.data?.gtmRuntime;

  const paletteOpen = workspace.paletteOpen || localPaletteOpen;
  const setPaletteOpen = (next: boolean) => {
    workspace.setPaletteOpen(next);
    setLocalPaletteOpen(next);
  };

  const breadcrumb = breadcrumbForPath(pathname);
  const pinnableRoute = pinnableRouteForPath(pathname);
  const currentPagePinned = pinnableRoute ? workspace.isPinned(pinnableRoute) : false;
  const sidebarCollapsed = !workspace.sidebarOpen;

  return (
    <>
      <header className="sticky top-0 z-20 flex h-[46px] shrink-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-4 backdrop-blur-sm sm:px-6">
        {/* Left: Mobile Drawer, Sidebar Toggle, Breadcrumb, Pin Toggle, Chord HUD */}
        <div className="flex min-w-0 items-center gap-2">
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="size-7 lg:hidden" aria-label="Open navigation">
              <Menu className="size-4" aria-hidden="true" />
            </Button>
          </SheetTrigger>
          <StudioTooltip
            content={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            shortcut="⌘."
            side="bottom"
          >
            <button
              type="button"
              onClick={workspace.toggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
              className="studio-press hidden size-7 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-surface-subtle hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:inline-flex"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="size-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="size-4" aria-hidden="true" />
              )}
            </button>
          </StudioTooltip>
          <span className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-heading">
            {breadcrumb}
          </span>
          {pinnableRoute ? (
            <StudioTooltip
              content={
                currentPagePinned
                  ? `Unpin ${breadcrumb} from favorites`
                  : `Pin ${breadcrumb} to favorites`
              }
              side="bottom"
            >
              <button
                type="button"
                onClick={() => workspace.togglePinRoute(pinnableRoute)}
                aria-label={
                  currentPagePinned
                    ? `Unpin ${breadcrumb} from favorites`
                    : `Pin ${breadcrumb} to favorites`
                }
                aria-pressed={currentPagePinned}
                className={cn(
                  'studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  currentPagePinned
                    ? 'text-[var(--studio-amber)]'
                    : 'text-muted-foreground/70 hover:text-heading',
                )}
              >
                <Star
                  className={cn('size-3.5', currentPagePinned && 'fill-current')}
                  aria-hidden="true"
                />
              </button>
            </StudioTooltip>
          ) : null}
          {workspace.pendingChord === 'g' ? (
            <div
              role="status"
              aria-live="polite"
              className="hidden items-center gap-1.5 rounded-[6px] border border-border-strong bg-surface-subtle px-2 py-0.5 text-[11px] text-[var(--text-2)] shadow-xs sm:inline-flex"
            >
              <kbd className="studio-kbd !h-4 !min-w-4 !px-1 !text-[10px]">G</kbd>
              <span className="font-mono text-[10px] text-muted-foreground">...</span>
              <span className="hidden truncate text-[11px] text-muted-foreground lg:inline">
                Go to: H Home · T Tasks · E Events · C CRM · M Messages
              </span>
            </div>
          ) : null}
        </div>

        {/* Right: Search/Command, Notifications, Split, Inspector, Shortcuts, Display, + New, Avatar */}
        <div className="flex shrink-0 items-center gap-1.5">
          <SearchBox
            isGtm={Boolean(gtmRuntime)}
            paletteOpen={paletteOpen}
            onOpenPalette={() => setPaletteOpen(true)}
          />

          <Button asChild variant="ghost" size="icon" className="size-[30px] md:hidden">
            <Link to="/search" aria-label="Search">
              <Search className="size-4" aria-hidden="true" />
            </Link>
          </Button>

          <NotificationsBell />

          <StudioTooltip content="Toggle split view" shortcut="\" side="bottom">
            <button
              type="button"
              onClick={() => workspace.toggleSplit()}
              aria-label="Toggle split view"
              aria-pressed={Boolean(workspace.splitRoute)}
              className={cn(
                'studio-press hidden size-[30px] items-center justify-center rounded-[6px] border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex',
                workspace.splitRoute
                  ? 'border-border-strong bg-surface-subtle text-heading'
                  : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-heading',
              )}
            >
              <Columns2 className="size-4" aria-hidden="true" />
            </button>
          </StudioTooltip>

          <StudioTooltip content="Toggle workspace inspector" shortcut="]" side="bottom">
            <button
              type="button"
              onClick={workspace.toggleInfoPanel}
              aria-label="Toggle workspace inspector"
              aria-pressed={workspace.infoPanelOpen}
              className={cn(
                'studio-press hidden size-[30px] items-center justify-center rounded-[6px] border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex',
                workspace.infoPanelOpen
                  ? 'border-border-strong bg-surface-subtle text-heading'
                  : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-heading',
              )}
            >
              <PanelRight className="size-4" aria-hidden="true" />
            </button>
          </StudioTooltip>

          <StudioTooltip content="Keyboard shortcuts" shortcut="?" side="bottom">
            <button
              type="button"
              onClick={() => workspace.setShortcutsOpen(!workspace.shortcutsOpen)}
              aria-label="Keyboard shortcuts"
              aria-haspopup="dialog"
              aria-expanded={workspace.shortcutsOpen}
              className={cn(
                'studio-press hidden size-[30px] items-center justify-center rounded-[6px] border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:inline-flex',
                workspace.shortcutsOpen
                  ? 'border-border-strong bg-surface-subtle text-heading'
                  : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-heading',
              )}
            >
              <CircleHelp className="size-4" aria-hidden="true" />
            </button>
          </StudioTooltip>

          <ThemeToggle />

          <StudioTooltip content="Quick Create" shortcut="C" side="bottom">
            <button
              type="button"
              onClick={() => workspace.setCreateOpen(true)}
              aria-label="Quick Create"
              className="studio-press inline-flex h-[30px] shrink-0 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>New</span>
            </button>
          </StudioTooltip>

          <AccountMenu />
        </div>
      </header>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        gtmRuntime={gtmRuntime}
      />
    </>
  );
}
