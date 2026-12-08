import { useQuery } from '@tanstack/react-query';
import { hasSection } from '@vision/core';
import type { InboxThreadRecord, OutboxMessageRecord } from '@vision/gtm-contract';
import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { Lockup } from '@/components/brand/Logo';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { gtmV2Fetch, gtmV2Keys } from '@/lib/gtm-v2';
import { canLoadShellGtmMeta, useViewerMeta } from '@/lib/viewer';
import { navFor, type NavItem } from './nav';

function itemMatchesPath(item: NavItem, pathname: string, treatRootAsCommandCenter: boolean): boolean {
  if (item.to === '/') {
    if (treatRootAsCommandCenter && pathname === '/') return false;
    if (pathname === '/') return true;
    return pathname.startsWith('/videos/');
  }
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function groupContainsPath(
  items: readonly NavItem[],
  pathname: string,
  treatRootAsCommandCenter: boolean,
): boolean {
  return items.some((item) => itemMatchesPath(item, pathname, treatRootAsCommandCenter));
}

function NavGroup({
  items,
  onNavigate,
  tone = 'plain',
  badges,
}: {
  items: readonly NavItem[];
  onNavigate?: (() => void) | undefined;
  tone?: 'plain' | 'hero';
  badges?: Readonly<Record<string, number>> | undefined;
}) {
  return (
    <ul className="grid gap-0.5">
      {items.map(({ to, label, icon: Icon, end }) => {
        const count = badges?.[to];
        return (
          <li key={to}>
            <NavLink
              to={to}
              end={end ?? false}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  tone === 'hero'
                    ? 'group flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-white transition-colors duration-150 ease-standard'
                    : 'group flex h-9 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-150 ease-standard',
                  tone === 'hero'
                    ? isActive
                      ? 'bg-white/14 text-white'
                      : 'text-white/80 hover:bg-white/10 hover:text-white'
                    : isActive
                      ? 'bg-averse text-white shadow-xs dark:bg-pousse dark:text-averse'
                      : 'text-foreground hover:bg-accent hover:text-accent-foreground',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className="size-[1.0625rem] shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-words text-left">{label}</span>
                  {typeof count === 'number' && count > 0 ? (
                    <span
                      aria-label={`${count} pending`}
                      className={cn(
                        'inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tabular-nums',
                        tone === 'hero'
                          ? 'bg-pousse text-averse'
                          : isActive
                            ? 'bg-pousse text-averse'
                            : 'bg-bruine text-averse dark:bg-muted dark:text-foreground',
                      )}
                    >
                      {count > 99 ? '99+' : count}
                    </span>
                  ) : isActive ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        tone === 'hero' ? 'bg-pousse' : 'bg-pousse dark:bg-averse',
                      )}
                    />
                  ) : null}
                </>
              )}
            </NavLink>
          </li>
        );
      })}
    </ul>
  );
}

function CollapsibleNavSection({
  title,
  items,
  defaultCollapsed,
  containsActiveRoute,
  onNavigate,
}: {
  title: string;
  items: readonly NavItem[];
  defaultCollapsed: boolean;
  containsActiveRoute: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  const panelId = useId();
  const [userToggled, setUserToggled] = useState<boolean | null>(null);
  const [lastCollapsedDefault, setLastCollapsedDefault] = useState(defaultCollapsed);

  // Sync default expansion mode when runtime metadata finishes loading.
  if (defaultCollapsed !== lastCollapsedDefault) {
    setLastCollapsedDefault(defaultCollapsed);
    setUserToggled(null);
  }

  useEffect(() => {
    if (containsActiveRoute) {
      setUserToggled(true);
    }
  }, [containsActiveRoute]);

  const open = userToggled !== null ? userToggled : !defaultCollapsed || containsActiveRoute;

  return (
    <section aria-label={title} className="grid gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setUserToggled(!open)}
        className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left transition-colors hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
          {title}
        </span>
        <span className="flex items-center gap-1.5 text-ardoise dark:text-muted-foreground">
          {!open ? (
            <span className="font-mono text-[10px] tabular-nums opacity-75">{items.length}</span>
          ) : null}
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-3.5 transition-transform duration-150 ease-standard',
              open && 'rotate-90',
            )}
          />
        </span>
      </button>
      {open ? (
        <div id={panelId} className="pt-0.5">
          <NavGroup items={items} onNavigate={onNavigate} />
        </div>
      ) : null}
    </section>
  );
}

/** Navigation shared by the desktop sidebar and the mobile sheet. */
export function SidebarContent({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  const sections = user?.sections ?? [];
  const meta = useViewerMeta(canLoadShellGtmMeta(pathname, user?.sections));
  const isGtmRuntime = Boolean(meta.data?.gtmRuntime);

  const nav = navFor(sections);
  const gtm = nav.primary.filter((item) => item.section.startsWith('gtm.'));
  const bids = nav.primary.filter((item) => item.section === 'bid');
  const primary = nav.primary.filter(
    (item) => item.section !== 'bid' && !item.section.startsWith('gtm.'),
  );

  const canOutreach = hasSection(sections, 'gtm.outreach');
  const canInbox = hasSection(sections, 'gtm.inbox');

  const outboxQuery = useQuery({
    queryKey: gtmV2Keys.outbox(),
    queryFn: ({ signal }) => gtmV2Fetch<OutboxMessageRecord[]>('/outreach/outbox', { signal }),
    enabled: isGtmRuntime && canOutreach,
    retry: false,
    staleTime: 30_000,
  });

  const inboxQuery = useQuery({
    queryKey: gtmV2Keys.inboxThreads({ status: 'open' }),
    queryFn: ({ signal }) =>
      gtmV2Fetch<InboxThreadRecord[]>('/inbox/threads?status=open', { signal }),
    enabled: isGtmRuntime && canInbox,
    retry: false,
    staleTime: 30_000,
  });

  const pendingApprovals = (outboxQuery.data ?? []).filter(
    (msg) => msg.status === 'needs_approval' || msg.status === 'pending_approval',
  ).length;
  const openThreads = (inboxQuery.data ?? []).filter((thread) => thread.status !== 'handled').length;

  const gtmBadges: Record<string, number> = {};
  if (isGtmRuntime && pendingApprovals > 0) gtmBadges['/gtm/outbound'] = pendingApprovals;
  if (isGtmRuntime && openThreads > 0) gtmBadges['/gtm/inbox'] = openThreads;

  const collapseSecondary = gtm.length > 0 && isGtmRuntime;
  const hasGtmHero = gtm.length > 0;

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto px-4 py-6">
      <div className="px-2">
        <Link
          to="/"
          onClick={onNavigate}
          aria-label="Elephant home"
          className="inline-flex rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Lockup />
        </Link>
      </div>
      <nav aria-label="Primary" className="grid gap-4">
        {hasGtmHero ? (
          <section
            aria-label="Elephant GTM Engine"
            className="grid gap-1 rounded-2xl border border-averse-mid/60 bg-averse p-2.5 text-white shadow-xs"
          >
            <div className="flex items-center justify-between px-3 pb-0 pt-2">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-pousse">
                Elephant GTM Engine
              </p>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-pousse" />
            </div>
            <p className="px-3 pb-2 text-xs leading-snug text-white/75">
              AI Outbound &amp; Rain Reservoir
            </p>
            <NavGroup items={gtm} onNavigate={onNavigate} tone="hero" badges={gtmBadges} />
          </section>
        ) : null}

        {!hasGtmHero && bids.length > 0 ? (
          <section
            aria-label="Bids"
            className="grid gap-1 rounded-2xl border border-averse-mid/60 bg-averse p-2.5 text-white shadow-xs"
          >
            <div className="flex items-center justify-between px-3 pb-0 pt-2">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-pousse">
                Bids
              </p>
              <span
                aria-hidden="true"
                className="inline-flex items-center rounded-[6px] bg-pousse px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-averse"
              >
                Active
              </span>
            </div>
            <p className="px-3 pb-2 text-sm font-medium leading-snug text-white">
              Open Bid Pipeline
            </p>
            <NavGroup items={bids} onNavigate={onNavigate} tone="hero" />
          </section>
        ) : null}

        {hasGtmHero && bids.length > 0 ? (
          <CollapsibleNavSection
            title="Bids & Proof"
            items={bids}
            defaultCollapsed={collapseSecondary}
            containsActiveRoute={groupContainsPath(bids, pathname, isGtmRuntime)}
            onNavigate={onNavigate}
          />
        ) : null}

        {primary.length > 0 ? (
          hasGtmHero ? (
            <CollapsibleNavSection
              title="Proof & Library"
              items={primary}
              defaultCollapsed={collapseSecondary}
              containsActiveRoute={groupContainsPath(primary, pathname, isGtmRuntime)}
              onNavigate={onNavigate}
            />
          ) : (
            <NavGroup items={primary} onNavigate={onNavigate} />
          )
        ) : null}

        {nav.admin.length > 0 ? (
          hasGtmHero ? (
            <CollapsibleNavSection
              title="Administration"
              items={nav.admin}
              defaultCollapsed={collapseSecondary}
              containsActiveRoute={groupContainsPath(nav.admin, pathname, isGtmRuntime)}
              onNavigate={onNavigate}
            />
          ) : (
            <NavGroup items={nav.admin} onNavigate={onNavigate} />
          )
        ) : null}
      </nav>
    </div>
  );
}

export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-border bg-card lg:block">
      <SidebarContent />
    </aside>
  );
}
