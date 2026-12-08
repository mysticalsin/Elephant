import { useQuery } from '@tanstack/react-query';
import { hasSection, type Section } from '@vision/core';
import type { InboxThreadRecord, OutboxMessageRecord } from '@vision/gtm-contract';
import {
  Bot,
  Briefcase,
  Building2,
  Calendar,
  CheckSquare,
  ChevronRight,
  Clapperboard,
  Columns2,
  FilePenLine,
  Files,
  FileText,
  Globe,
  Home,
  Inbox,
  Kanban,
  Library,
  MessageSquare,
  MonitorPlay,
  Plug,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { Lockup } from '@/components/brand/Logo';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { gtmV2Fetch, gtmV2Keys } from '@/lib/gtm-v2';
import { useMacroChannels } from '@/lib/macro-workspace';
import { canLoadShellGtmMeta, useViewerMeta } from '@/lib/viewer';
import { navFor, type NavItem } from './nav';
import { useWorkspace } from './WorkspaceContext';

interface SidebarEntry {
  to: string;
  label: string;
  icon: LucideIcon;
  section: Section;
  altSection?: Section | undefined;
  end?: boolean | undefined;
  splitRoute?: string | undefined;
}

function itemMatchesPath(item: { to: string; end?: boolean | undefined }, pathname: string): boolean {
  if (item.to === '/') return pathname === '/';
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function CompactNavList({
  items,
  onNavigate,
  badges,
}: {
  items: readonly SidebarEntry[];
  onNavigate?: (() => void) | undefined;
  badges?: Readonly<Record<string, number>> | undefined;
}) {
  const { openSplit } = useWorkspace();

  return (
    <ul className="grid gap-0.5">
      {items.map(({ to, label, icon: Icon, end, splitRoute }) => {
        const count = badges?.[to];
        return (
          <li key={to} className="group/row relative flex items-center">
            <NavLink
              to={to}
              end={end ?? false}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-150 ease-standard',
                  isActive
                    ? 'bg-averse text-white shadow-xs dark:bg-pousse dark:text-averse'
                    : 'text-foreground hover:bg-bruine/80 hover:text-heading dark:hover:bg-accent',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cn(
                      'size-3.5 shrink-0',
                      isActive ? 'text-pousse dark:text-averse' : 'text-ardoise dark:text-muted-foreground',
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                  {typeof count === 'number' && count > 0 ? (
                    <span
                      aria-label={`${count} unread`}
                      className={cn(
                        'inline-flex min-w-4 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums',
                        isActive
                          ? 'bg-pousse text-averse dark:bg-averse dark:text-pousse'
                          : 'bg-pousse-soft text-averse dark:bg-muted dark:text-pousse',
                      )}
                    >
                      {count > 99 ? '99+' : count}
                    </span>
                  ) : null}
                </>
              )}
            </NavLink>
            {splitRoute ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openSplit(splitRoute);
                }}
                title={`Open ${label} in split view`}
                aria-label={`Open ${label} in split view`}
                className="pointer-events-none absolute right-1.5 inline-flex size-6 items-center justify-center rounded-md bg-card/90 text-ardoise opacity-0 shadow-xs transition-opacity hover:text-heading group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 dark:bg-averse dark:text-muted-foreground"
              >
                <Columns2 className="size-3" aria-hidden="true" />
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function SidebarSectionGroup({
  title,
  items,
  onNavigate,
  badges,
}: {
  title: string;
  items: readonly SidebarEntry[];
  onNavigate?: (() => void) | undefined;
  badges?: Readonly<Record<string, number>> | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title} className="grid gap-1">
      <p className="px-2.5 pt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
        {title}
      </p>
      <CompactNavList items={items} onNavigate={onNavigate} badges={badges} />
    </section>
  );
}

function CollapsibleSettingsSection({
  title,
  settingsItems,
  adminItems,
  defaultCollapsed,
  containsActiveRoute,
  onNavigate,
}: {
  title: string;
  settingsItems: readonly SidebarEntry[];
  adminItems: readonly NavItem[];
  defaultCollapsed: boolean;
  containsActiveRoute: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  const panelId = useId();
  const [userToggled, setUserToggled] = useState<boolean | null>(null);
  const [lastCollapsedDefault, setLastCollapsedDefault] = useState(defaultCollapsed);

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
  const totalCount = settingsItems.length + adminItems.length;

  const adminEntries: SidebarEntry[] = adminItems.map((item) => ({
    to: item.to,
    label: item.label,
    icon: item.icon,
    section: item.section,
    end: item.end,
  }));

  return (
    <section aria-label={title} className="grid gap-1 border-t border-border/70 pt-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setUserToggled(!open)}
        className="flex h-7 w-full items-center justify-between rounded-lg px-2.5 text-left transition-colors hover:bg-bruine/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:hover:bg-accent"
      >
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
          <Settings2 className="size-3" aria-hidden="true" />
          <span>{title}</span>
        </span>
        <span className="flex items-center gap-1.5 text-ardoise dark:text-muted-foreground">
          {!open ? (
            <span className="font-mono text-[10px] tabular-nums opacity-75">{totalCount}</span>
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
        <div id={panelId} className="grid gap-2.5 pt-0.5">
          {settingsItems.length > 0 ? (
            <CompactNavList items={settingsItems} onNavigate={onNavigate} />
          ) : null}
          {adminEntries.length > 0 ? (
            <div className={cn('grid gap-1', settingsItems.length > 0 && 'border-t border-border/60 pt-2')}>
              {settingsItems.length > 0 ? (
                <p className="px-2.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-ardoise/80 dark:text-muted-foreground">
                  Administration
                </p>
              ) : null}
              <CompactNavList items={adminEntries} onNavigate={onNavigate} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Navigation shared by the collapsible desktop Elephant sidebar and the mobile sheet. */
export function SidebarContent({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  const sections = user?.sections ?? [];
  const meta = useViewerMeta(canLoadShellGtmMeta(pathname, user?.sections));
  const isGtmRuntime = Boolean(meta.data?.gtmRuntime);

  const nav = navFor(sections);
  const canCrm = hasSection(sections, 'gtm.crm');
  const canOutreach = hasSection(sections, 'gtm.outreach');
  const canInbox = hasSection(sections, 'gtm.inbox');
  const canConnections = hasSection(sections, 'gtm.connections');
  const canSkills = hasSection(sections, 'gtm.skills');
  const canAgent = hasSection(sections, 'gtm.agent');
  const hasAnyGtm = canCrm || canOutreach || canInbox || canConnections || canSkills || canAgent;

  const allow = (entry: SidebarEntry) =>
    hasSection(sections, entry.section) ||
    (entry.altSection ? hasSection(sections, entry.altSection) : false);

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

  const channelsQuery = useMacroChannels(isGtmRuntime && canCrm);

  const pendingApprovals = (outboxQuery.data ?? []).filter(
    (msg) => msg.status === 'needs_approval' || msg.status === 'pending_approval',
  ).length;
  const openThreads = (inboxQuery.data ?? []).filter((thread) => thread.status !== 'handled').length;
  const unreadChat = (channelsQuery.data ?? []).reduce((sum, ch) => sum + ch.unread_count, 0);

  const badges: Record<string, number> = {};
  if (isGtmRuntime && pendingApprovals > 0) badges['/gtm/outbound'] = pendingApprovals;
  if (isGtmRuntime && openThreads > 0) badges['/gtm/inbox'] = openThreads;
  if (isGtmRuntime && unreadChat > 0) badges['/chat'] = unreadChat;

  const workspaceItems: SidebarEntry[] = hasAnyGtm
    ? (
        [
          {
            to: '/',
            label: 'Home',
            icon: Home,
            section: 'gtm.crm' as Section,
            altSection: 'gtm.agent' as Section,
            end: true,
          },
          {
            to: '/chat',
            label: 'Messages',
            icon: MessageSquare,
            section: 'gtm.crm' as Section,
            splitRoute: '/chat',
          },
          {
            to: '/gtm/inbox',
            label: 'Inbox',
            icon: Inbox,
            section: 'gtm.inbox' as Section,
            splitRoute: '/gtm/inbox',
          },
          {
            to: '/calendar',
            label: 'Calendar',
            icon: Calendar,
            section: 'gtm.crm' as Section,
            altSection: 'gtm.connections' as Section,
            splitRoute: '/calendar',
          },
          {
            to: '/docs',
            label: 'Docs',
            icon: FileText,
            section: 'gtm.crm' as Section,
            splitRoute: '/docs',
          },
          {
            to: '/tasks',
            label: 'Tasks',
            icon: CheckSquare,
            section: 'gtm.crm' as Section,
            splitRoute: '/tasks',
          },
        ] satisfies SidebarEntry[]
      ).filter(allow)
    : [];

  const growthItems: SidebarEntry[] = hasAnyGtm
    ? (
        [
          {
            to: '/gtm/outbound',
            label: 'LinkedIn & Outreach',
            icon: Send,
            section: 'gtm.outreach' as Section,
            splitRoute: '/gtm/outbound',
          },
          {
            to: '/gtm/crm',
            label: 'Contacts & Deals',
            icon: Kanban,
            section: 'gtm.crm' as Section,
            splitRoute: '/gtm/crm',
          },
          {
            to: '/landings',
            label: 'Landing Pages',
            icon: Globe,
            section: 'gtm.outreach' as Section,
            altSection: 'shares' as Section,
            splitRoute: '/landings',
          },
          {
            to: '/gtm/agent',
            label: 'Elephant AI',
            icon: Bot,
            section: 'gtm.agent' as Section,
            splitRoute: '/gtm/agent',
          },
        ] satisfies SidebarEntry[]
      ).filter(allow)
    : [];

  const closingMediaItems: SidebarEntry[] = hasAnyGtm
    ? (
        [
          {
            to: '/sign',
            label: 'E-Signature',
            icon: FilePenLine,
            section: 'shares' as Section,
            splitRoute: '/sign',
          },
          {
            to: isGtmRuntime ? '/library' : '/',
            label: isGtmRuntime ? 'Videos' : 'Library',
            icon: Clapperboard,
            section: 'videos' as Section,
            end: !isGtmRuntime,
            splitRoute: '/library',
          },
          {
            to: '/screenings',
            label: 'Screenings',
            icon: MonitorPlay,
            section: 'shares' as Section,
          },
          {
            to: '/documents',
            label: 'Documents',
            icon: Files,
            section: 'shares' as Section,
          },
        ] satisfies SidebarEntry[]
      ).filter(allow)
    : (
        [
          { to: '/', label: 'Library', icon: Clapperboard, section: 'videos' as Section, end: true },
          { to: '/customers', label: 'Customers', icon: Building2, section: 'videos' as Section },
          { to: '/anonymised', label: 'Anonymised', icon: ShieldCheck, section: 'videos' as Section },
          { to: '/search', label: 'Search', icon: Search, section: 'videos' as Section },
          { to: '/screenings', label: 'My screenings', icon: MonitorPlay, section: 'shares' as Section },
          { to: '/documents', label: 'Documents', icon: Files, section: 'shares' as Section },
          { to: '/deal-rooms', label: 'Deal rooms', icon: Briefcase, section: 'shares' as Section },
          { to: '/sign', label: 'E-Signature', icon: FilePenLine, section: 'shares' as Section },
          { to: '/knowledge', label: 'Knowledge', icon: Library, section: 'knowledge' as Section },
        ] satisfies SidebarEntry[]
      ).filter(allow);

  const settingsItems: SidebarEntry[] = hasAnyGtm
    ? (
        [
          {
            to: '/gtm/connections',
            label: 'Integrations',
            icon: Plug,
            section: 'gtm.connections' as Section,
            splitRoute: '/gtm/connections',
          },
          {
            to: '/gtm/skills',
            label: 'Rain Playbooks',
            icon: Sparkles,
            section: 'gtm.skills' as Section,
            splitRoute: '/gtm/skills',
          },
          {
            to: '/knowledge',
            label: 'Knowledge',
            icon: Library,
            section: 'knowledge' as Section,
          },
        ] satisfies SidebarEntry[]
      ).filter(allow)
    : [];

  const settingsContainsActive =
    settingsItems.some((item) => itemMatchesPath(item, pathname)) ||
    nav.admin.some((item) => itemMatchesPath(item, pathname));

  const showSettingsGroup = settingsItems.length > 0 || nav.admin.length > 0;
  const settingsTitle = settingsItems.length > 0 ? 'Workspace Settings' : 'Administration';

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto px-3 py-4">
      <div className="flex items-center justify-between px-2">
        <Link
          to="/"
          onClick={onNavigate}
          aria-label="Elephant home"
          className="inline-flex rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Lockup />
        </Link>
        {hasAnyGtm ? (
          <span className="rounded-md bg-pousse-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-averse">
            Rain
          </span>
        ) : null}
      </div>

      <nav aria-label="Primary" className="grid gap-4">
        <SidebarSectionGroup
          title="Workspace"
          items={workspaceItems}
          onNavigate={onNavigate}
          badges={badges}
        />

        <SidebarSectionGroup
          title="Growth & Sales"
          items={growthItems}
          onNavigate={onNavigate}
          badges={badges}
        />

        <SidebarSectionGroup
          title={hasAnyGtm ? 'Closing & Media' : 'Library & Media'}
          items={closingMediaItems}
          onNavigate={onNavigate}
        />

        {showSettingsGroup ? (
          <CollapsibleSettingsSection
            title={settingsTitle}
            settingsItems={settingsItems}
            adminItems={nav.admin}
            defaultCollapsed={hasAnyGtm && isGtmRuntime}
            containsActiveRoute={settingsContainsActive}
            onNavigate={onNavigate}
          />
        ) : null}
      </nav>
    </div>
  );
}

export function Sidebar() {
  const { sidebarOpen, focusMode } = useWorkspace();
  if (!sidebarOpen || focusMode) return null;

  return (
    <aside className="fixed inset-y-0 left-12 z-30 hidden w-64 border-r border-border bg-card lg:block">
      <SidebarContent />
    </aside>
  );
}
