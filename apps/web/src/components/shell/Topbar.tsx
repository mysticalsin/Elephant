import {
  Columns2,
  Command,
  Cpu,
  LogOut,
  Menu,
  PanelLeft,
  PanelRight,
  Plug,
  Search,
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

function breadcrumbForPath(pathname: string): string {
  if (pathname === '/') return 'Home';
  if (pathname.startsWith('/chat')) return 'Messages';
  if (pathname.startsWith('/docs')) return 'Docs';
  if (pathname.startsWith('/tasks')) return 'Tasks';
  if (pathname.startsWith('/calendar')) return 'Calendar';
  if (pathname.startsWith('/sign')) return 'E-Signature';
  if (pathname.startsWith('/landings')) return 'Landing Pages';
  if (pathname.startsWith('/library')) return 'Videos';
  if (pathname.startsWith('/gtm/crm')) return 'Contacts & Deals';
  if (pathname.startsWith('/gtm/outbound')) return 'LinkedIn & Outreach';
  if (pathname.startsWith('/gtm/inbox')) return 'Inbox';
  if (pathname.startsWith('/gtm/connections')) return 'Integrations';
  if (pathname.startsWith('/gtm/skills')) return 'Rain Playbooks';
  if (pathname.startsWith('/gtm/agent')) return 'Elephant AI';
  if (pathname.startsWith('/screenings')) return 'Screenings';
  if (pathname.startsWith('/documents')) return 'Documents';
  if (pathname.startsWith('/knowledge')) return 'Knowledge';
  if (pathname.startsWith('/admin')) return 'Administration';
  if (pathname.startsWith('/customers')) return 'Customers';
  if (pathname.startsWith('/search')) return 'Search';
  return 'Workspace';
}

function SearchBox({ isGtm }: { isGtm: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const urlQuery = pathname === '/search' ? (params.get('q') ?? '') : '';
  const [query, setQuery] = useState(urlQuery);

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
      className="relative hidden min-w-0 max-w-xs flex-1 md:block"
    >
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ardoise dark:text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={isGtm ? 'Search deals, messages, videos...' : SEARCH_SCOPE}
        aria-label={SEARCH_SCOPE}
        className="h-8 w-full rounded-full border border-border bg-bruine/55 pl-8 pr-3 text-xs text-foreground placeholder:text-ardoise transition-[border-color,background-color] focus-visible:border-averse focus-visible:bg-card focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-muted/60 dark:placeholder:text-muted-foreground"
      />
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
          className="flex h-8 items-center gap-2 rounded-full py-0.5 pl-0.5 pr-1 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pr-2.5"
        >
          <Avatar initials={initialsOf(user.name, user.email)} />
          <span className="sr-only">Account menu for </span>
          <span className="sr-only max-w-28 truncate text-xs font-medium sm:not-sr-only sm:block">
            {user.name}
          </span>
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
  const canConnections = Boolean(gtmRuntime && user?.sections?.includes('gtm.connections'));

  const paletteOpen = workspace.paletteOpen || localPaletteOpen;
  const setPaletteOpen = (next: boolean) => {
    workspace.setPaletteOpen(next);
    setLocalPaletteOpen(next);
  };

  const breadcrumb = breadcrumbForPath(pathname);

  return (
    <>
      <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card/95 px-3 backdrop-blur-md sm:px-4">
        {/* Left: Mobile Drawer, Sidebar Toggle, Workspace Breadcrumb */}
        <div className="flex min-w-0 items-center gap-1.5">
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8 lg:hidden" aria-label="Open navigation">
              <Menu className="size-4" aria-hidden="true" />
            </Button>
          </SheetTrigger>
          <button
            type="button"
            onClick={workspace.toggleSidebar}
            title="Toggle sidebar (Cmd+.)"
            aria-label="Toggle sidebar"
            aria-pressed={workspace.sidebarOpen}
            className={cn(
              'hidden size-8 items-center justify-center rounded-lg text-ardoise transition-colors hover:bg-accent hover:text-heading lg:inline-flex dark:text-muted-foreground',
              workspace.sidebarOpen && 'text-heading',
            )}
          >
            <PanelLeft className="size-4" aria-hidden="true" />
          </button>
          <div className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-bruine/60 px-2.5 py-1 text-xs font-medium text-heading dark:bg-muted/70">
            <span className="size-1.5 shrink-0 rounded-full bg-pousse" aria-hidden="true" />
            <span className="truncate">{breadcrumb}</span>
          </div>
        </div>

        {/* Center: SearchBox + Universal Command Pill */}
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
          <SearchBox isGtm={Boolean(gtmRuntime)} />
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title="Search, jump, or ask Elephant AI (Cmd+K)"
            aria-haspopup="dialog"
            aria-expanded={paletteOpen}
            className="inline-flex h-8 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:border-averse/40 hover:bg-bruine/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:hover:bg-accent"
          >
            <Command className="size-3.5 text-ardoise dark:text-muted-foreground" aria-hidden="true" />
            <span>Command</span>
            <kbd className="rounded border border-border bg-bruine/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-ardoise dark:bg-muted dark:text-muted-foreground">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right: Split View, Local AI, Integrations, Inspector, Notifications, Theme, Account */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => workspace.toggleSplit()}
            title="Toggle split view (\)"
            aria-label="Toggle split view"
            aria-pressed={Boolean(workspace.splitRoute)}
            className={cn(
              'hidden h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors sm:inline-flex',
              workspace.splitRoute
                ? 'border-pousse bg-pousse text-averse'
                : 'border-border bg-card text-foreground hover:bg-accent',
            )}
          >
            <Columns2 className="size-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Split</span>
            <kbd
              className={cn(
                'rounded px-1 font-mono text-[10px]',
                workspace.splitRoute
                  ? 'bg-averse/15 text-averse'
                  : 'bg-bruine text-ardoise dark:bg-muted dark:text-muted-foreground',
              )}
            >
              \
            </kbd>
          </button>

          <button
            type="button"
            onClick={workspace.openLmStudio}
            title="Local AI (LM Studio)"
            aria-label="Local AI (LM Studio)"
            className="hidden h-8 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-eclaircie hover:bg-eclaircie-soft/45 sm:inline-flex dark:hover:bg-accent"
          >
            <Cpu className="size-3.5 text-eclaircie" aria-hidden="true" />
            <span className="hidden xl:inline">Local AI</span>
          </button>

          {canConnections ? (
            <Link
              to="/gtm/connections"
              title="Integrations"
              aria-label="Integrations"
              className={cn(
                'hidden size-8 items-center justify-center rounded-lg border transition-colors sm:inline-flex',
                pathname.startsWith('/gtm/connections')
                  ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                  : 'border-transparent text-ardoise hover:bg-accent hover:text-heading dark:text-muted-foreground',
              )}
            >
              <Plug className="size-4" aria-hidden="true" />
            </Link>
          ) : null}

          <button
            type="button"
            onClick={workspace.toggleInfoPanel}
            title="Toggle workspace inspector (])"
            aria-label="Toggle workspace inspector"
            aria-pressed={workspace.infoPanelOpen}
            className={cn(
              'hidden size-8 items-center justify-center rounded-lg border transition-colors sm:inline-flex',
              workspace.infoPanelOpen
                ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                : 'border-transparent text-ardoise hover:bg-accent hover:text-heading dark:text-muted-foreground',
            )}
          >
            <PanelRight className="size-4" aria-hidden="true" />
          </button>

          <Button asChild variant="ghost" size="icon" className="size-8 md:hidden">
            <Link to="/search" aria-label="Search">
              <Search className="size-4" aria-hidden="true" />
            </Link>
          </Button>
          <NotificationsBell />
          <ThemeToggle />
          {user ? (
            <span
              className="mx-0.5 hidden h-5 w-px bg-border sm:inline-block"
              aria-hidden="true"
            />
          ) : null}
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
