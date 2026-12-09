import { hasSection, sectionLabel, type Section } from '@vision/core';
import {
  Bot,
  Briefcase,
  Building2,
  Calendar,
  CalendarRange,
  ChartColumn,
  CheckSquare,
  Clapperboard,
  FilePenLine,
  FileText,
  Files,
  Film,
  Globe,
  HardDrive,
  Home,
  Inbox,
  Kanban,
  KeyRound,
  Layers,
  LayoutDashboard,
  Library,
  ListChecks,
  Lock,
  MessageSquare,
  MonitorPlay,
  Plug,
  ScrollText,
  Search,
  Send,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** The section a person must hold to see this item. */
  section: Section;
  /** Match the path exactly (the Library home and the admin dashboard). */
  end?: boolean;
  /**
   * More route patterns this item's section gates. Not links.
   * Patterns are relative to the shell (`customers/:id`), and they take this item's section.
   */
  routes?: readonly string[];
}

export const STAFF_NAV: readonly NavItem[] = [
  {
    to: '/',
    label: 'Library',
    icon: Clapperboard,
    section: 'videos',
    end: true,
    routes: ['library', 'videos/:id'],
  },
  {
    to: '/customers',
    label: 'Customers',
    icon: Building2,
    section: 'videos',
    routes: ['customers/:id'],
  },
  { to: '/anonymised', label: 'Anonymised', icon: ShieldCheck, section: 'videos' },
  { to: '/search', label: 'Search', icon: Search, section: 'videos' },
  {
    to: '/screenings',
    label: 'My screenings',
    icon: MonitorPlay,
    section: 'shares',
    routes: ['screenings/new', 'screenings/:id'],
  },
  {
    to: '/documents',
    label: 'Documents',
    icon: Files,
    section: 'shares',
    routes: ['documents/new', 'documents/:id'],
  },
  {
    to: '/deal-rooms',
    label: 'Deal rooms',
    icon: Briefcase,
    section: 'shares',
  },
];

/**
 * Staff routes whose section comes from the nav, so a new link cannot ship without a gate.
 * `/` is not here: the library home sends someone without videos to their first section.
 */
export function staffRouteGates(): readonly { path: string; section: Section }[] {
  return STAFF_NAV.flatMap((item) => {
    const nested = (item.routes ?? []).map((path) => ({ path, section: item.section }));
    if (item.to === '/') return nested;
    return [{ path: item.to.slice(1), section: item.section }, ...nested];
  });
}

const SCREENINGS_TO = '/screenings';

function screeningsSection(): Section {
  const item = STAFF_NAV.find((entry) => entry.to === SCREENINGS_TO);
  if (!item) throw new Error('Staff nav has no screenings item');
  return item.section;
}

/** The same `hasSection` check the nav uses for My screenings. */
export function canOpenScreenings(sections: readonly string[] | null | undefined): boolean {
  return hasSection(sections, screeningsSection());
}

/**
 * A link into the staff screening pages, or null when this person cannot open them.
 * Any other href is returned unchanged. `/admin/screenings` is not one of these paths.
 */
export function screeningsHref(
  sections: readonly string[] | null | undefined,
  href: string | null,
): string | null {
  if (href === null) return null;
  const path = href.split(/[?#]/)[0] ?? href;
  if (path !== SCREENINGS_TO && !path.startsWith(`${SCREENINGS_TO}/`)) return href;
  return canOpenScreenings(sections) ? href : null;
}

export const MACRO_NAV: readonly NavItem[] = [
  { to: '/chat', label: 'Messages', icon: MessageSquare, section: 'gtm.crm' },
  { to: '/calendar', label: 'Calendar', icon: Calendar, section: 'gtm.connections' },
  { to: '/docs', label: 'Docs', icon: FileText, section: 'gtm.crm' },
  { to: '/tasks', label: 'Tasks', icon: CheckSquare, section: 'gtm.crm' },
];

export const STUDIO_NAV: readonly NavItem[] = [
  { to: '/landings', label: 'Landing Pages', icon: Globe, section: 'gtm.outreach' },
  { to: '/sign', label: 'E-Signature', icon: FilePenLine, section: 'shares' },
];

export const GTM_NAV: readonly NavItem[] = [
  { to: '/gtm/crm', label: 'Contacts & Deals', icon: Kanban, section: 'gtm.crm' },
  { to: '/gtm/events', label: 'Event Planning', icon: CalendarRange, section: 'gtm.outreach' },
  {
    to: '/gtm/connections',
    label: 'Integrations',
    icon: Plug,
    section: 'gtm.connections',
  },
  { to: '/gtm/skills', label: 'Rain Playbooks', icon: Sparkles, section: 'gtm.skills' },
  { to: '/gtm/outbound', label: 'LinkedIn & Outreach', icon: Send, section: 'gtm.outreach' },
  { to: '/gtm/inbox', label: 'Inbox', icon: Inbox, section: 'gtm.inbox' },
  { to: '/gtm/agent', label: 'Elephant AI', icon: Bot, section: 'gtm.agent' },
];

export const KNOWLEDGE_NAV: readonly NavItem[] = [
  { to: '/knowledge', label: sectionLabel('knowledge'), icon: Library, section: 'knowledge' },
];

export const ADMIN_NAV: readonly NavItem[] = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, section: 'platform.admin', end: true },
  { to: '/admin/upload', label: 'Upload', icon: Upload, section: 'platform.admin' },
  { to: '/admin/review', label: 'Review queue', icon: ListChecks, section: 'platform.admin' },
  { to: '/admin/videos', label: 'Videos', icon: Film, section: 'platform.admin' },
  { to: '/admin/screenings', label: 'All screenings', icon: Share2, section: 'platform.admin' },
  {
    to: '/admin/documents',
    label: 'Documents & storage',
    icon: HardDrive,
    section: 'platform.admin',
  },
  { to: '/admin/analytics', label: 'Analytics', icon: ChartColumn, section: 'platform.admin' },
  { to: '/admin/users', label: 'Users', icon: Users, section: 'platform.admin' },
  { to: '/admin/settings', label: 'Settings', icon: Settings, section: 'platform.admin' },
  { to: '/admin/platform', label: 'Platform & scale', icon: Layers, section: 'platform.admin' },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText, section: 'platform.admin' },
  { to: '/admin/privacy', label: 'Privacy', icon: Lock, section: 'platform.admin' },
  { to: '/admin/access', label: 'Access', icon: KeyRound, section: 'access.admin' },
];

/** Primary and admin items the holder of `sections` may see. */
export function navFor(sections: readonly string[]): { primary: NavItem[]; admin: NavItem[] } {
  const allow = (item: NavItem) => hasSection(sections, item.section);
  return {
    primary: [...STAFF_NAV, ...MACRO_NAV, ...STUDIO_NAV, ...GTM_NAV, ...KNOWLEDGE_NAV].filter(allow),
    admin: ADMIN_NAV.filter(allow),
  };
}

/** Where someone without the library should land. Null when they belong on the library, or have no section. */
export function firstPlace(sections: readonly string[]): string | null {
  const nav = navFor(sections);
  if (nav.primary.some((item) => item.to === '/')) return null;
  return nav.primary[0]?.to ?? nav.admin[0]?.to ?? null;
}

export interface SidebarEntry {
  to: string;
  label: string;
  icon: LucideIcon;
  section: Section;
  altSection?: Section | undefined;
  end?: boolean | undefined;
  splitRoute?: string | undefined;
  adminOnly?: boolean | undefined;
}

export interface UnifiedSidebarNav {
  hasAnyGtm: boolean;
  workspace: SidebarEntry[];
  growth: SidebarEntry[];
  closingMedia: SidebarEntry[];
  closingMediaTitle: string;
  settings: SidebarEntry[];
  admin: SidebarEntry[];
  settingsTitle: string;
  primaryAll: SidebarEntry[];
}

/**
 * Single source of truth for the unified collapsible sidebar (expanded 256px and compact 64px).
 * Guarantees zero duplicate route paths across daily groups while respecting section gates.
 */
export function unifiedSidebarFor(
  sections: readonly string[],
  options?: { isGtmRuntime?: boolean | undefined },
): UnifiedSidebarNav {
  const isGtmRuntime = Boolean(options?.isGtmRuntime);
  const nav = navFor(sections);

  const hasAnyGtm =
    hasSection(sections, 'gtm.crm') ||
    hasSection(sections, 'gtm.outreach') ||
    hasSection(sections, 'gtm.inbox') ||
    hasSection(sections, 'gtm.connections') ||
    hasSection(sections, 'gtm.skills') ||
    hasSection(sections, 'gtm.agent');

  const allow = (entry: SidebarEntry) => {
    if (entry.adminOnly && !hasSection(sections, 'platform.admin')) return false;
    return (
      hasSection(sections, entry.section) ||
      (entry.altSection ? hasSection(sections, entry.altSection) : false)
    );
  };

  const workspace: SidebarEntry[] = hasAnyGtm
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

  const growth: SidebarEntry[] = hasAnyGtm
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
            to: '/gtm/events',
            label: 'Event Planning',
            icon: CalendarRange,
            section: 'gtm.outreach' as Section,
            splitRoute: '/gtm/events',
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
          {
            to: '/claude',
            label: 'Claude Studio',
            icon: Sparkles,
            section: 'gtm.agent' as Section,
            splitRoute: '/claude',
          },
        ] satisfies SidebarEntry[]
      ).filter(allow)
    : [];

  const hasHome = workspace.some((item) => item.to === '/');

  const closingMedia: SidebarEntry[] = hasAnyGtm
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
            to: isGtmRuntime || hasHome ? '/library' : '/',
            label: isGtmRuntime ? 'Videos' : 'Library',
            icon: Clapperboard,
            section: 'videos' as Section,
            end: !isGtmRuntime && !hasHome,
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

  const settings: SidebarEntry[] = hasAnyGtm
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
          {
            to: '/gtm/ops',
            label: 'Security & Ops',
            icon: ShieldAlert,
            section: 'platform.admin' as Section,
            adminOnly: true,
          },
        ] satisfies SidebarEntry[]
      ).filter(allow)
    : [];

  const admin: SidebarEntry[] = nav.admin.map((item) => ({
    to: item.to,
    label: item.label,
    icon: item.icon,
    section: item.section,
    end: item.end,
  }));

  const seenPaths = new Set<string>();
  const primaryAll = [...workspace, ...growth, ...closingMedia].filter((item) => {
    if (seenPaths.has(item.to)) return false;
    seenPaths.add(item.to);
    return true;
  });

  return {
    hasAnyGtm,
    workspace,
    growth,
    closingMedia,
    closingMediaTitle: hasAnyGtm ? 'Closing & Media' : 'Library & Media',
    settings,
    admin,
    settingsTitle: settings.length > 0 ? 'Workspace Settings' : 'Administration',
    primaryAll,
  };
}
