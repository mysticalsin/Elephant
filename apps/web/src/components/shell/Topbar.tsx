import { hasSection } from '@vision/core';
import { Command, LogOut, Menu, Search, Sparkles } from 'lucide-react';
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

function SearchBox() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const urlQuery = pathname === '/search' ? (params.get('q') ?? '') : '';
  const [query, setQuery] = useState(urlQuery);
  // On the search page the box shows the search being run, whoever changed it.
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
      className="relative hidden min-w-0 max-w-md flex-1 sm:block"
    >
      <Search
        className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={SEARCH_SCOPE}
        aria-label={SEARCH_SCOPE}
        className="h-10 w-full rounded-full border border-input bg-card pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground transition-[border-color] focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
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
          className="flex h-10 items-center gap-2.5 rounded-full py-1 pl-1 pr-1 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pr-3.5"
        >
          <Avatar initials={initialsOf(user.name, user.email)} />
          <span className="sr-only">Account menu for </span>
          <span className="sr-only max-w-36 truncate text-sm font-medium sm:not-sr-only sm:block">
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

function BidEntry() {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  if (!hasSection(user?.sections ?? [], 'bid')) return null;
  const onStudio = pathname === '/bids/studio';
  const here = !onStudio && (pathname === '/bids' || pathname.startsWith('/bids/'));
  return (
    <Link
      to="/bids"
      aria-current={here ? 'page' : undefined}
      className={cn(
        'order-last basis-full rounded-full px-4 py-2 text-center text-sm font-medium sm:order-none sm:basis-auto',
        here ? 'bg-primary text-primary-foreground' : 'bg-accent text-accent-foreground',
      )}
    >
      Bid Pipeline
    </Link>
  );
}

function StudioEntry() {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  if (!hasSection(user?.sections ?? [], 'bid')) return null;
  const here = pathname === '/bids/studio';
  return (
    <Link
      to="/bids/studio"
      aria-current={here ? 'page' : undefined}
      className={cn(
        'order-last min-h-11 basis-full rounded-full px-4 py-2 text-center text-sm font-medium sm:order-none sm:basis-auto sm:whitespace-nowrap',
        here ? 'bg-primary text-primary-foreground' : 'bg-accent text-accent-foreground',
      )}
    >
      Landing page studio
    </Link>
  );
}

export function Topbar() {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const sections = user?.sections ?? [];
  const meta = useViewerMeta(canLoadShellGtmMeta(pathname, user?.sections));
  const gtmRuntime = meta.data?.gtmRuntime;
  const isGtmRuntime = Boolean(gtmRuntime);
  const canAgent = hasSection(sections, 'gtm.agent');
  const showBidInTopbar = !isGtmRuntime && hasSection(sections, 'bid');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <header
        className={cn(
          'sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-border bg-background/90 px-4 py-2 backdrop-blur-md sm:px-6 lg:px-10',
          showBidInTopbar ? 'min-h-16' : 'h-16',
        )}
      >
        {/* A real trigger, so closing the sheet returns focus to this button. */}
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation">
            <Menu aria-hidden="true" />
          </Button>
        </SheetTrigger>
        {showBidInTopbar ? (
          <>
            <BidEntry />
            <StudioEntry />
          </>
        ) : null}
        <SearchBox />
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={paletteOpen}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:border-averse/40 hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Command className="size-3.5 text-ardoise dark:text-muted-foreground" aria-hidden="true" />
          <span>Command</span>
          <kbd className="rounded-md border border-border bg-bruine/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-ardoise dark:bg-muted dark:text-muted-foreground">
            ⌘K
          </kbd>
        </button>
        <Button asChild variant="ghost" size="icon" className="ml-auto sm:hidden">
          <Link to="/search" aria-label="Search">
            <Search aria-hidden="true" />
          </Link>
        </Button>
        <div className="flex items-center gap-1.5 sm:ml-auto">
          {isGtmRuntime && canAgent ? (
            <>
              <span className="hidden items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 font-mono text-[11px] font-medium text-foreground md:inline-flex">
                <span aria-hidden="true" className="size-2 rounded-full bg-pousse" />
                Elephant Core
              </span>
              <Link
                to="/gtm/agent"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-pousse px-4 text-sm font-semibold text-averse transition-colors hover:bg-pousse/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Brief Agent</span>
              </Link>
            </>
          ) : null}
          <NotificationsBell />
          <ThemeToggle />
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
