import { useQuery } from '@tanstack/react-query';
import { hasSection } from '@vision/core';
import type { InboxThreadRecord, OutboxMessageRecord } from '@vision/gtm-contract';
import {
  ChevronRight,
  Columns2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Settings2,
} from 'lucide-react';
import { Fragment, useEffect, useId, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { Lockup, Logo } from '@/components/brand/Logo';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { gtmV2Fetch, gtmV2Keys } from '@/lib/gtm-v2';
import { useMacroChannels } from '@/lib/macro-workspace';
import { canLoadShellGtmMeta, useViewerMeta } from '@/lib/viewer';
import { unifiedSidebarFor, type SidebarEntry } from './nav';
import { useWorkspace } from './WorkspaceContext';

function itemMatchesPath(item: { to: string; end?: boolean | undefined }, pathname: string): boolean {
  if (item.to === '/') return pathname === '/';
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function ExpandedNavList({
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
        const hasBadge = typeof count === 'number' && count > 0;
        return (
          <li key={to} className="group/row relative flex items-center">
            <NavLink
              to={to}
              end={end ?? false}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-150 ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  isActive
                    ? 'bg-averse text-white shadow-xs dark:bg-pousse dark:font-semibold dark:text-averse'
                    : 'text-foreground hover:bg-bruine/85 hover:text-heading dark:text-foreground/90 dark:hover:bg-accent dark:hover:text-heading',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cn(
                      'size-3.5 shrink-0 transition-colors',
                      isActive
                        ? 'text-pousse dark:text-averse'
                        : 'text-ardoise group-hover/row:text-heading dark:text-muted-foreground dark:group-hover/row:text-heading',
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                  {hasBadge ? (
                    <span
                      aria-label={`${count} unread`}
                      className={cn(
                        'inline-flex min-w-4 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums transition-opacity',
                        splitRoute && 'group-hover/row:opacity-0',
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
                className="pointer-events-none absolute right-1.5 inline-flex size-6 items-center justify-center rounded-md border border-border/80 bg-card/95 text-ardoise opacity-0 shadow-xs transition-opacity hover:border-averse/40 hover:text-heading group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-averse-mid dark:text-foreground/85 dark:hover:text-pousse"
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
      <ExpandedNavList items={items} onNavigate={onNavigate} badges={badges} />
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
  adminItems: readonly SidebarEntry[];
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

  return (
    <section aria-label={title} className="grid gap-1 border-t border-border/70 pt-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setUserToggled(!open)}
        className="flex h-7 w-full items-center justify-between rounded-lg px-2.5 text-left transition-colors hover:bg-bruine/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:hover:bg-accent"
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
            <ExpandedNavList items={settingsItems} onNavigate={onNavigate} />
          ) : null}
          {adminItems.length > 0 ? (
            <div
              className={cn(
                'grid gap-1',
                settingsItems.length > 0 && 'border-t border-border/60 pt-2',
              )}
            >
              {settingsItems.length > 0 ? (
                <p className="px-2.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-ardoise/80 dark:text-muted-foreground">
                  Administration
                </p>
              ) : null}
              <ExpandedNavList items={adminItems} onNavigate={onNavigate} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function CollapsedSidebarView({
  groups,
  badges,
  settingsHref,
  settingsTitle,
  settingsContainsActive,
  showSettingsGroup,
  allowCollapse,
  onNavigate,
  onQuickCreate,
  onQuickSearch,
  onToggleCollapse,
}: {
  groups: readonly (readonly SidebarEntry[])[];
  badges: Readonly<Record<string, number>>;
  settingsHref: string;
  settingsTitle: string;
  settingsContainsActive: boolean;
  showSettingsGroup: boolean;
  allowCollapse: boolean;
  onNavigate?: (() => void) | undefined;
  onQuickCreate: () => void;
  onQuickSearch: () => void;
  onToggleCollapse: () => void;
}) {
  const nonEmptyGroups = groups.filter((group) => group.length > 0);

  return (
    <div className="flex h-full min-h-0 flex-col items-center">
      {/* Compact Elephant Mark */}
      <div className="flex shrink-0 flex-col items-center gap-2 px-2 pb-2.5 pt-3">
        <Link
          to="/"
          onClick={onNavigate}
          title="Elephant"
          aria-label="Elephant home"
          className="inline-flex size-10 items-center justify-center rounded-xl transition-colors hover:bg-bruine/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:hover:bg-accent"
        >
          <Logo decorative className="size-6" />
        </Link>

        {/* Compact Quick Create (+) & Search */}
        <button
          type="button"
          onClick={onQuickCreate}
          title="Quick Create (C)"
          aria-label="Quick Create"
          className="inline-flex size-10 items-center justify-center rounded-xl bg-pousse text-averse shadow-xs transition-transform hover:scale-[1.03] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Plus className="size-4 stroke-[2.5]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onQuickSearch}
          title="Search & Elephant AI (Cmd+K)"
          aria-label="Quick search"
          className="inline-flex size-10 items-center justify-center rounded-xl border border-border/80 bg-bruine/55 text-ardoise transition-colors hover:border-averse/35 hover:bg-bruine hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:bg-muted/60 dark:text-muted-foreground dark:hover:border-pousse/40 dark:hover:bg-accent dark:hover:text-heading"
        >
          <Search className="size-4" aria-hidden="true" />
        </button>
      </div>

      <div className="h-px w-8 shrink-0 bg-border/80" aria-hidden="true" />

      {/* Centered 40x40 Workspace Icons */}
      <nav
        aria-label="Primary"
        className="flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-2.5"
      >
        {nonEmptyGroups.map((group, groupIndex) => (
          <Fragment key={group[0]?.to ?? groupIndex}>
            {groupIndex > 0 ? (
              <div className="my-1 h-px w-6 shrink-0 bg-border/70" aria-hidden="true" />
            ) : null}
            <ul className="flex w-full flex-col items-center gap-1">
              {group.map(({ to, label, icon: Icon, end }) => {
                const count = badges[to];
                const hasBadge = typeof count === 'number' && count > 0;
                return (
                  <li key={to} className="relative flex w-full items-center justify-center">
                    <NavLink
                      to={to}
                      end={end ?? false}
                      onClick={onNavigate}
                      title={hasBadge ? `${label} (${count})` : label}
                      aria-label={label}
                      className={({ isActive }) =>
                        cn(
                          'relative inline-flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 ease-standard focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                          isActive
                            ? 'bg-averse text-pousse shadow-xs dark:bg-pousse dark:text-averse'
                            : 'text-ardoise hover:bg-bruine/85 hover:text-heading dark:text-muted-foreground dark:hover:bg-accent dark:hover:text-heading',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive ? (
                            <span
                              aria-hidden="true"
                              className="absolute -left-3 top-2 h-6 w-1 rounded-r-full bg-averse dark:bg-pousse"
                            />
                          ) : null}
                          <Icon className="size-[18px]" aria-hidden="true" />
                          {hasBadge ? (
                            <span
                              data-unread-dot="true"
                              data-badge-count={count}
                              aria-hidden="true"
                              className="absolute right-1.5 top-1.5 size-2 rounded-full bg-eclaircie ring-2 ring-card"
                            />
                          ) : null}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </Fragment>
        ))}
      </nav>

      {/* Bottom Controls: Settings Gear + Expand Toggle */}
      <div className="flex w-full shrink-0 flex-col items-center gap-1.5 border-t border-border/70 py-2.5">
        {showSettingsGroup ? (
          <Link
            to={settingsHref}
            onClick={onNavigate}
            title={settingsTitle}
            aria-label={settingsTitle}
            className={cn(
              'inline-flex size-10 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              settingsContainsActive
                ? 'bg-averse text-pousse shadow-xs dark:bg-pousse dark:text-averse'
                : 'text-ardoise hover:bg-bruine/85 hover:text-heading dark:text-muted-foreground dark:hover:bg-accent dark:hover:text-heading',
            )}
          >
            <Settings className="size-[18px]" aria-hidden="true" />
          </Link>
        ) : null}

        {allowCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Expand sidebar (Cmd+.)"
            aria-label="Expand sidebar menu"
            className="inline-flex size-10 items-center justify-center rounded-xl text-ardoise transition-colors hover:bg-bruine/85 hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:text-muted-foreground dark:hover:bg-accent dark:hover:text-heading"
          >
            <PanelLeftOpen className="size-[18px]" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Navigation shared by the unified collapsible desktop sidebar (256px / 64px) and the mobile sheet. */
export function SidebarContent({
  onNavigate,
  collapsed = false,
  allowCollapse = false,
}: {
  onNavigate?: (() => void) | undefined;
  collapsed?: boolean | undefined;
  allowCollapse?: boolean | undefined;
}) {
  const { data: user } = useMe();
  const { pathname } = useLocation();
  const { setCreateOpen, setPaletteOpen, toggleSidebar } = useWorkspace();
  const sections = user?.sections ?? [];
  const meta = useViewerMeta(canLoadShellGtmMeta(pathname, user?.sections));
  const isGtmRuntime = Boolean(meta.data?.gtmRuntime);

  const canCrm = hasSection(sections, 'gtm.crm');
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

  const sidebarNav = unifiedSidebarFor(sections, { isGtmRuntime });

  const settingsContainsActive =
    sidebarNav.settings.some((item) => itemMatchesPath(item, pathname)) ||
    sidebarNav.admin.some((item) => itemMatchesPath(item, pathname));

  const showSettingsGroup = sidebarNav.settings.length > 0 || sidebarNav.admin.length > 0;
  const settingsHref =
    sidebarNav.settings[0]?.to ?? sidebarNav.admin[0]?.to ?? '/admin/settings';

  const handleQuickCreate = () => {
    onNavigate?.();
    setCreateOpen(true);
  };

  const handleQuickSearch = () => {
    onNavigate?.();
    setPaletteOpen(true);
  };

  if (collapsed) {
    return (
      <CollapsedSidebarView
        groups={[sidebarNav.workspace, sidebarNav.growth, sidebarNav.closingMedia]}
        badges={badges}
        settingsHref={settingsHref}
        settingsTitle={sidebarNav.settingsTitle}
        settingsContainsActive={settingsContainsActive}
        showSettingsGroup={showSettingsGroup}
        allowCollapse={allowCollapse}
        onNavigate={onNavigate}
        onQuickCreate={handleQuickCreate}
        onQuickSearch={handleQuickSearch}
        onToggleCollapse={toggleSidebar}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Single Brand Header Row */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 pb-2.5 pt-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            to="/"
            onClick={onNavigate}
            aria-label="Elephant home"
            className="inline-flex shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Lockup />
          </Link>
          {sidebarNav.hasAnyGtm ? (
            <span className="rounded-md bg-pousse-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-averse">
              Rain
            </span>
          ) : null}
        </div>
        {allowCollapse ? (
          <button
            type="button"
            onClick={toggleSidebar}
            title="Collapse sidebar (Cmd+.)"
            aria-label="Collapse navigation"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-ardoise/75 opacity-60 transition-all hover:bg-bruine/85 hover:text-heading hover:opacity-100 group-hover/sidebar:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:text-muted-foreground/75 dark:hover:bg-accent dark:hover:text-heading"
          >
            <PanelLeftClose className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Quick Action Row: + Quick Create (C) & Search (Cmd+K) */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-3">
        <button
          type="button"
          onClick={handleQuickCreate}
          title="Quick Create (C)"
          aria-label="Quick Create"
          className="inline-flex h-8 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg bg-pousse px-2.5 text-xs font-semibold text-averse shadow-xs transition-all hover:brightness-95 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Plus className="size-3.5 shrink-0 stroke-[2.5]" aria-hidden="true" />
            <span className="truncate">Quick Create</span>
          </span>
          <kbd className="rounded bg-averse/12 px-1 py-0.5 font-mono text-[10px] font-semibold leading-none text-averse/80">
            C
          </kbd>
        </button>

        <button
          type="button"
          onClick={handleQuickSearch}
          title="Search & Elephant AI (Cmd+K)"
          aria-label="Quick search"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-bruine/55 px-2 text-ardoise transition-colors hover:border-averse/35 hover:bg-bruine hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:bg-muted/60 dark:text-muted-foreground dark:hover:border-pousse/40 dark:hover:bg-accent dark:hover:text-heading"
        >
          <Search className="size-3.5 shrink-0" aria-hidden="true" />
          <kbd className="font-mono text-[10px] font-medium leading-none">⌘K</kbd>
        </button>
      </div>

      {/* Primary Workspace Navigation */}
      <nav
        aria-label="Primary"
        className="flex-1 space-y-4 overflow-y-auto border-t border-border/60 px-3 py-3"
      >
        <SidebarSectionGroup
          title="Workspace"
          items={sidebarNav.workspace}
          onNavigate={onNavigate}
          badges={badges}
        />

        <SidebarSectionGroup
          title="Growth & Sales"
          items={sidebarNav.growth}
          onNavigate={onNavigate}
          badges={badges}
        />

        <SidebarSectionGroup
          title={sidebarNav.closingMediaTitle}
          items={sidebarNav.closingMedia}
          onNavigate={onNavigate}
        />

        {showSettingsGroup ? (
          <CollapsibleSettingsSection
            title={sidebarNav.settingsTitle}
            settingsItems={sidebarNav.settings}
            adminItems={sidebarNav.admin}
            defaultCollapsed={sidebarNav.hasAnyGtm && isGtmRuntime}
            containsActiveRoute={settingsContainsActive}
            onNavigate={onNavigate}
          />
        ) : null}
      </nav>

      {/* Footer Collapse Toggle */}
      {allowCollapse ? (
        <div className="shrink-0 border-t border-border/70 px-3 py-2">
          <button
            type="button"
            onClick={toggleSidebar}
            title="Collapse sidebar (Cmd+.)"
            aria-label="Collapse sidebar menu"
            className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-xs font-medium text-ardoise transition-colors hover:bg-bruine/80 hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:text-muted-foreground dark:hover:bg-accent dark:hover:text-heading"
          >
            <span className="inline-flex items-center gap-2">
              <PanelLeftClose className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Collapse</span>
            </span>
            <kbd className="rounded border border-border/80 bg-bruine/70 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-ardoise dark:bg-muted dark:text-muted-foreground">
              ⌘.
            </kbd>
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Single unified desktop sidebar that smoothly switches between expanded (256px) and compact (64px) icon mode. */
export function Sidebar() {
  const { sidebarOpen, focusMode } = useWorkspace();
  if (focusMode) return null;

  const collapsed = !sidebarOpen;

  return (
    <aside
      aria-label="Workspace navigation"
      data-sidebar-state={collapsed ? 'collapsed' : 'expanded'}
      className={cn(
        'group/sidebar fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-border bg-card transition-[width] duration-200 ease-standard lg:flex',
        collapsed ? 'w-16' : 'w-64',
      )}
    >
      <SidebarContent collapsed={collapsed} allowCollapse />
    </aside>
  );
}
