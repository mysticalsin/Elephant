import { useQuery } from '@tanstack/react-query';
import { hasSection } from '@vision/core';
import type { InboxThreadRecord, OutboxMessageRecord } from '@vision/gtm-contract';
import {
  ChevronRight,
  Columns2,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Settings2,
  Star,
} from 'lucide-react';
import { Fragment, useEffect, useId, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { Lockup, Logo } from '@/components/brand/Logo';
import { StudioTooltip } from '@/components/ui/tooltip';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { gtmV2Fetch, gtmV2Keys } from '@/lib/gtm-v2';
import { useMacroChannels } from '@/lib/macro-workspace';
import { prefetchRouteChunk } from '@/lib/route-prefetch';
import { canLoadShellGtmMeta, useViewerMeta } from '@/lib/viewer';
import { unifiedSidebarFor, type SidebarEntry } from './nav';
import { useWorkspace } from './WorkspaceContext';

function itemMatchesPath(item: { to: string; end?: boolean | undefined }, pathname: string): boolean {
  if (item.to === '/') return pathname === '/';
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function PinnedSection({
  items,
  onNavigate,
  badges,
}: {
  items: readonly SidebarEntry[];
  onNavigate?: (() => void) | undefined;
  badges?: Readonly<Record<string, number>> | undefined;
}) {
  const { togglePinRoute } = useWorkspace();

  if (items.length === 0) return null;

  return (
    <section aria-label="Pinned" className="mt-1 grid gap-0.5 border-b border-border pb-2.5">
      <p className="flex h-6 items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        <Star className="size-3 fill-current text-[var(--studio-amber)]" aria-hidden="true" />
        <span>Pinned</span>
      </p>
      <ul className="grid gap-0.5">
        {items.map(({ to, label, icon: Icon, end }) => {
          const count = badges?.[to];
          const hasBadge = typeof count === 'number' && count > 0;
          const isInboxPill = to === '/gtm/inbox';
          return (
            <li key={`pin-${to}`} className="group/pin relative flex items-center">
              <NavLink
                to={to}
                end={end ?? false}
                onClick={onNavigate}
                onPointerEnter={() => prefetchRouteChunk(to)}
                onFocus={() => prefetchRouteChunk(to)}
                className={({ isActive }) =>
                  cn(
                    'studio-press flex h-[var(--side-row)] min-w-0 flex-1 items-center gap-2.5 rounded-[6px] px-2 text-[13px] font-[450] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    isActive
                      ? 'bg-card font-medium text-heading shadow-[0_1px_2px_rgba(28,25,20,0.05),0_0_0_1px_var(--border)] dark:bg-[#2d2d2b] dark:text-heading dark:shadow-none'
                      : 'text-[var(--text-2)] hover:bg-[var(--surface-3)] hover:text-heading',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        'size-[15px] shrink-0 transition-colors',
                        isActive
                          ? 'text-heading'
                          : 'text-muted-foreground group-hover/pin:text-heading',
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                    {hasBadge ? (
                      <span
                        aria-label={`${count} unread`}
                        className={cn(
                          'shrink-0 tabular-nums transition-opacity group-hover/pin:opacity-0',
                          isInboxPill
                            ? 'inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground'
                            : 'text-[11px] font-medium text-muted-foreground',
                        )}
                      >
                        {count > 99 ? '99+' : count}
                      </span>
                    ) : null}
                  </>
                )}
              </NavLink>
              <StudioTooltip content={`Unpin ${label}`} side="right">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    togglePinRoute(to);
                  }}
                  aria-label={`Unpin ${label}`}
                  className="studio-press pointer-events-none absolute right-1 inline-flex size-[22px] items-center justify-center rounded-[5px] border border-border bg-card text-[var(--studio-amber)] opacity-0 shadow-xs hover:border-border-strong hover:text-heading group-hover/pin:pointer-events-auto group-hover/pin:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-[var(--surface-2)]"
                >
                  <Star className="size-3 fill-current" aria-hidden="true" />
                </button>
              </StudioTooltip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ExpandedNavList({
  items,
  onNavigate,
  badges,
  pinnable = false,
}: {
  items: readonly SidebarEntry[];
  onNavigate?: (() => void) | undefined;
  badges?: Readonly<Record<string, number>> | undefined;
  pinnable?: boolean | undefined;
}) {
  const { openSplit, isPinned, togglePinRoute } = useWorkspace();

  return (
    <ul className="grid gap-0.5">
      {items.map(({ to, label, icon: Icon, end, splitRoute }) => {
        const count = badges?.[to];
        const hasBadge = typeof count === 'number' && count > 0;
        const isInboxPill = to === '/gtm/inbox';
        const pinned = pinnable && isPinned(to);
        const hasHoverActions = Boolean(splitRoute) || pinnable;
        return (
          <li key={to} className="group/row relative flex items-center">
            <NavLink
              to={to}
              end={end ?? false}
              onClick={onNavigate}
              onPointerEnter={() => prefetchRouteChunk(to)}
              onFocus={() => prefetchRouteChunk(to)}
              className={({ isActive }) =>
                cn(
                  'studio-press flex h-[var(--side-row)] min-w-0 flex-1 items-center gap-2.5 rounded-[6px] px-2 text-[13px] font-[450] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  isActive
                    ? 'bg-card font-medium text-heading shadow-[0_1px_2px_rgba(28,25,20,0.05),0_0_0_1px_var(--border)] dark:bg-[#2d2d2b] dark:text-heading dark:shadow-none'
                    : 'text-[var(--text-2)] hover:bg-[var(--surface-3)] hover:text-heading',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cn(
                      'size-[15px] shrink-0 transition-colors',
                      isActive
                        ? 'text-heading'
                        : 'text-muted-foreground group-hover/row:text-heading',
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                  {hasBadge ? (
                    <span
                      aria-label={`${count} unread`}
                      className={cn(
                        'shrink-0 tabular-nums transition-opacity',
                        hasHoverActions && 'group-hover/row:opacity-0',
                        isInboxPill
                          ? 'inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground'
                          : 'text-[11px] font-medium text-muted-foreground',
                      )}
                    >
                      {count > 99 ? '99+' : count}
                    </span>
                  ) : null}
                </>
              )}
            </NavLink>
            {hasHoverActions ? (
              <div className="pointer-events-none absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
                {pinnable ? (
                  <StudioTooltip
                    content={pinned ? `Unpin ${label}` : `Pin ${label} to favorites`}
                    side="top"
                  >
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        togglePinRoute(to);
                      }}
                      aria-label={pinned ? `Unpin ${label}` : `Pin ${label}`}
                      aria-pressed={pinned}
                      className={cn(
                        'studio-press inline-flex size-[22px] items-center justify-center rounded-[5px] border border-border bg-card shadow-xs hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-[var(--surface-2)]',
                        pinned
                          ? 'text-[var(--studio-amber)] hover:text-heading'
                          : 'text-muted-foreground hover:text-heading',
                      )}
                    >
                      <Star
                        className={cn('size-3', pinned && 'fill-current')}
                        aria-hidden="true"
                      />
                    </button>
                  </StudioTooltip>
                ) : null}
                {splitRoute ? (
                  <StudioTooltip content={`Open ${label} in split view`} side="top">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        openSplit(splitRoute);
                      }}
                      aria-label={`Open ${label} in split view`}
                      className="studio-press inline-flex size-[22px] items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground shadow-xs hover:border-border-strong hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-[var(--surface-2)]"
                    >
                      <Columns2 className="size-3" aria-hidden="true" />
                    </button>
                  </StudioTooltip>
                ) : null}
              </div>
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
  pinnable = false,
}: {
  title: string;
  items: readonly SidebarEntry[];
  onNavigate?: (() => void) | undefined;
  badges?: Readonly<Record<string, number>> | undefined;
  pinnable?: boolean | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title} className="mt-3.5 grid gap-0.5 first:mt-1">
      <p className="flex h-6 items-center px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        {title}
      </p>
      <ExpandedNavList
        items={items}
        onNavigate={onNavigate}
        badges={badges}
        pinnable={pinnable}
      />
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
    <section aria-label={title} className="mt-3.5 grid gap-1 border-t border-border pt-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setUserToggled(!open)}
        className="studio-press flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left hover:bg-[var(--surface-3)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          <Settings2 className="size-3" aria-hidden="true" />
          <span>{title}</span>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {!open ? (
            <span className="text-[11px] font-medium tabular-nums">{totalCount}</span>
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
        <div id={panelId} className="grid gap-2 pt-0.5">
          {settingsItems.length > 0 ? (
            <ExpandedNavList items={settingsItems} onNavigate={onNavigate} />
          ) : null}
          {adminItems.length > 0 ? (
            <div
              className={cn(
                'grid gap-0.5',
                settingsItems.length > 0 && 'border-t border-border pt-2',
              )}
            >
              {settingsItems.length > 0 ? (
                <p className="flex h-5 items-center px-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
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
  onToggleCollapse: () => void;
}) {
  const nonEmptyGroups = groups.filter((group) => group.length > 0);

  return (
    <div className="flex h-full min-h-0 flex-col items-center bg-surface-side">
      {/* Compact Elephant Mark */}
      <div className="flex h-[var(--topbar-h)] shrink-0 items-center justify-center px-1.5">
        <StudioTooltip content="Elephant Home" side="right">
          <Link
            to="/"
            onClick={onNavigate}
            onPointerEnter={() => prefetchRouteChunk('/')}
            onFocus={() => prefetchRouteChunk('/')}
            aria-label="Elephant home"
            className="studio-press inline-flex size-8 items-center justify-center rounded-[6px] hover:bg-[var(--surface-3)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Logo decorative className="size-5" />
          </Link>
        </StudioTooltip>
      </div>

      <div className="h-px w-6 shrink-0 bg-border" aria-hidden="true" />

      {/* Centered Compact Workspace Rail */}
      <nav
        aria-label="Primary"
        className="flex w-full flex-1 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden px-1.5 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {nonEmptyGroups.map((group, groupIndex) => (
          <Fragment key={group[0]?.to ?? groupIndex}>
            {groupIndex > 0 ? (
              <div className="my-1.5 h-px w-6 shrink-0 bg-border" aria-hidden="true" />
            ) : null}
            <ul className="flex w-full flex-col items-center gap-0.5">
              {group.map(({ to, label, icon: Icon, end }) => {
                const count = badges[to];
                const hasBadge = typeof count === 'number' && count > 0;
                return (
                  <li key={to} className="relative flex w-full items-center justify-center">
                    <StudioTooltip content={hasBadge ? `${label} (${count})` : label} side="right">
                      <NavLink
                        to={to}
                        end={end ?? false}
                        onClick={onNavigate}
                        onPointerEnter={() => prefetchRouteChunk(to)}
                        onFocus={() => prefetchRouteChunk(to)}
                        aria-label={label}
                        className={({ isActive }) =>
                          cn(
                            'studio-press relative inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                            isActive
                              ? 'bg-card text-heading shadow-[0_1px_2px_rgba(28,25,20,0.05),0_0_0_1px_var(--border)] dark:bg-[#2d2d2b] dark:text-heading dark:shadow-none'
                              : 'text-muted-foreground hover:bg-[var(--surface-3)] hover:text-heading',
                          )
                        }
                      >
                        <Icon className="size-[16px]" aria-hidden="true" />
                        {hasBadge ? (
                          <span
                            data-unread-dot="true"
                            data-badge-count={count}
                            aria-hidden="true"
                            className="absolute right-1 top-1 size-1.5 rounded-full bg-primary ring-2 ring-surface-side"
                          />
                        ) : null}
                      </NavLink>
                    </StudioTooltip>
                  </li>
                );
              })}
            </ul>
          </Fragment>
        ))}
      </nav>

      {/* Bottom Controls: Settings Gear + Expand Toggle */}
      <div className="flex w-full shrink-0 flex-col items-center gap-1 border-t border-border py-2">
        {showSettingsGroup ? (
          <StudioTooltip content={settingsTitle} side="right">
            <Link
              to={settingsHref}
              onClick={onNavigate}
              onPointerEnter={() => prefetchRouteChunk(settingsHref)}
              onFocus={() => prefetchRouteChunk(settingsHref)}
              aria-label={settingsTitle}
              className={cn(
                'studio-press inline-flex size-8 items-center justify-center rounded-[6px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                settingsContainsActive
                  ? 'bg-card text-heading shadow-[0_1px_2px_rgba(28,25,20,0.05),0_0_0_1px_var(--border)] dark:bg-[#2d2d2b] dark:text-heading dark:shadow-none'
                  : 'text-muted-foreground hover:bg-[var(--surface-3)] hover:text-heading',
              )}
            >
              <Settings className="size-[16px]" aria-hidden="true" />
            </Link>
          </StudioTooltip>
        ) : null}

        {allowCollapse ? (
          <StudioTooltip content="Expand sidebar" shortcut="⌘." side="right">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar menu"
              className="studio-press inline-flex size-8 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-[var(--surface-3)] hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <PanelLeftOpen className="size-[16px]" aria-hidden="true" />
            </button>
          </StudioTooltip>
        ) : null}
      </div>
    </div>
  );
}

/** Navigation shared by the unified collapsible desktop sidebar (252px / 52px) and the mobile sheet. */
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
  const { toggleSidebar, pinnedRoutes, setPaletteOpen, setShortcutsOpen } = useWorkspace();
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

  const entryByRoute = new Map<string, SidebarEntry>();
  for (const item of [...sidebarNav.primaryAll, ...sidebarNav.settings, ...sidebarNav.admin]) {
    if (!entryByRoute.has(item.to)) {
      entryByRoute.set(item.to, item);
    }
  }
  const pinnedEntries: SidebarEntry[] = pinnedRoutes.flatMap((route) => {
    const match = entryByRoute.get(route);
    return match ? [match] : [];
  });

  const settingsContainsActive =
    sidebarNav.settings.some((item) => itemMatchesPath(item, pathname)) ||
    sidebarNav.admin.some((item) => itemMatchesPath(item, pathname));

  const showSettingsGroup = sidebarNav.settings.length > 0 || sidebarNav.admin.length > 0;
  const settingsHref =
    sidebarNav.settings[0]?.to ?? sidebarNav.admin[0]?.to ?? '/admin/settings';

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
        onToggleCollapse={toggleSidebar}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-side select-none">
      {/* Serene Brand Header Row */}
      <div className="flex min-h-[var(--topbar-h)] shrink-0 items-center justify-between gap-2 px-2.5 py-2">
        <Link
          to="/"
          onClick={onNavigate}
          onPointerEnter={() => prefetchRouteChunk('/')}
          onFocus={() => prefetchRouteChunk('/')}
          aria-label="Elephant home"
          className="studio-press inline-flex min-w-0 items-center gap-2 rounded-[6px] px-1.5 py-1 hover:bg-[var(--surface-3)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Lockup />
          {sidebarNav.hasAnyGtm ? (
            <span className="rounded-[5px] border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              Rain
            </span>
          ) : null}
        </Link>
        {allowCollapse ? (
          <StudioTooltip content="Collapse sidebar" shortcut="⌘." side="right">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Collapse navigation"
              className="studio-press inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-[var(--surface-3)] hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <PanelLeftClose className="size-4" aria-hidden="true" />
            </button>
          </StudioTooltip>
        ) : null}
      </div>

      {/* Primary Workspace Navigation */}
      <nav
        aria-label="Primary"
        className="flex-1 overflow-y-auto overflow-x-hidden px-2 pb-4 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <PinnedSection items={pinnedEntries} onNavigate={onNavigate} badges={badges} />

        <SidebarSectionGroup
          title="Workspace"
          items={sidebarNav.workspace}
          onNavigate={onNavigate}
          badges={badges}
          pinnable
        />

        <SidebarSectionGroup
          title="Growth & Sales"
          items={sidebarNav.growth}
          onNavigate={onNavigate}
          badges={badges}
          pinnable
        />

        <SidebarSectionGroup
          title={sidebarNav.closingMediaTitle}
          items={sidebarNav.closingMedia}
          onNavigate={onNavigate}
          pinnable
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

      {/* Calm Hairline Bottom Utility Footer */}
      <div className="shrink-0 border-t border-border bg-surface-side px-2.5 py-2">
        <div className="grid grid-cols-2 gap-1.5">
          <StudioTooltip content="Command palette" shortcut="⌘K" side="top">
            <button
              type="button"
              onClick={() => {
                onNavigate?.();
                setPaletteOpen(true);
              }}
              aria-label="Open command palette"
              className="studio-press inline-flex h-7 min-w-0 items-center justify-between gap-1.5 rounded-[6px] border border-border bg-card/85 px-2 text-[11.5px] font-medium text-[var(--text-2)] hover:border-border-strong hover:bg-card hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="truncate">Command</span>
              <kbd className="studio-kbd !h-[17px] !min-w-[17px] !px-1 !text-[9.5px]">⌘K</kbd>
            </button>
          </StudioTooltip>
          <StudioTooltip content="Keyboard shortcuts" shortcut="?" side="top">
            <button
              type="button"
              onClick={() => {
                onNavigate?.();
                setShortcutsOpen(true);
              }}
              aria-label="Keyboard shortcuts"
              className="studio-press inline-flex h-7 min-w-0 items-center justify-between gap-1.5 rounded-[6px] border border-border bg-card/85 px-2 text-[11.5px] font-medium text-[var(--text-2)] hover:border-border-strong hover:bg-card hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="truncate">Shortcuts</span>
              <kbd className="studio-kbd !h-[17px] !min-w-[17px] !px-1 !text-[9.5px]">?</kbd>
            </button>
          </StudioTooltip>
        </div>
      </div>
    </div>
  );
}

/** Single unified desktop sidebar that smoothly switches between expanded (252px) and compact (52px) icon mode. */
export function Sidebar() {
  const { sidebarOpen, focusMode } = useWorkspace();
  if (focusMode) return null;

  const collapsed = !sidebarOpen;

  return (
    <aside
      aria-label="Workspace navigation"
      data-sidebar-state={collapsed ? 'collapsed' : 'expanded'}
      className={cn(
        'group/sidebar fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-border bg-surface-side transition-[width] duration-200 ease-standard lg:flex',
        collapsed ? 'w-[52px]' : 'w-[var(--side-w)]',
      )}
    >
      <SidebarContent collapsed={collapsed} allowCollapse />
    </aside>
  );
}
