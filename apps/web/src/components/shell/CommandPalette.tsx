import { useQuery } from '@tanstack/react-query';
import { hasSection } from '@vision/core';
import type {
  CompanyRecord,
  ContactRecord,
  SkillsCatalogResponse,
} from '@vision/gtm-contract';
import {
  ArrowRight,
  Bot,
  Building2,
  Calendar,
  CalendarRange,
  CheckSquare,
  Clapperboard,
  Columns2,
  Command,
  FilePenLine,
  FileText,
  Globe,
  Hash,
  Inbox,
  Kanban,
  Keyboard,
  Maximize2,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  PanelRight,
  Plug,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { gtmV2Fetch, gtmV2Keys } from '@/lib/gtm-v2';
import { useMacroMentionSearch } from '@/lib/macro-workspace';
import { useTheme, type AccentTheme, type DensityMode } from '@/lib/theme';
import { useWorkspace } from './WorkspaceContext';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gtmRuntime?: 'core' | 'embedded' | undefined;
}

type PaletteGroup =
  | 'AI Assistant'
  | 'Quick Actions'
  | 'Companies'
  | 'Contacts'
  | 'Channels & Deals'
  | 'Docs & Tasks'
  | 'Agreements & Pages'
  | 'Rain Playbooks'
  | 'Display & Theme';

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  subtitle?: string | undefined;
  badge?: string | undefined;
  shortcut?: string | undefined;
  swatch?: string | undefined;
  keywords?: string | undefined;
  to?: string | undefined;
  action?: (() => void) | undefined;
  icon: LucideIcon;
}

const GROUP_ORDER: readonly PaletteGroup[] = [
  'AI Assistant',
  'Quick Actions',
  'Companies',
  'Contacts',
  'Channels & Deals',
  'Docs & Tasks',
  'Agreements & Pages',
  'Rain Playbooks',
  'Display & Theme',
];

const ACCENT_PALETTE_OPTIONS: ReadonlyArray<{
  id: AccentTheme;
  label: string;
  swatch: string;
}> = [
  { id: 'forest', label: 'Rain Forest', swatch: '#174e43' },
  { id: 'graphite', label: 'Graphite', swatch: '#2a2926' },
  { id: 'teal', label: 'Teal', swatch: '#1a7f7a' },
  { id: 'slate', label: 'Slate Blue', swatch: '#2f6cd4' },
];

const DENSITY_PALETTE_OPTIONS: ReadonlyArray<{
  id: DensityMode;
  label: string;
  subtitle: string;
}> = [
  { id: 'comfortable', label: 'Comfortable', subtitle: 'Default warm-stone spacing and row height' },
  { id: 'compact', label: 'Compact', subtitle: 'Tighter rows and gutters for high-density triage' },
];

function isNaturalLanguagePrompt(raw: string): boolean {
  const q = raw.trim();
  if (q.length > 24) return true;
  return /^(?:ask|draft|brief|write|summarize|prep|plan)\s+/i.test(q);
}

export function CommandPalette({ open, onOpenChange, gtmRuntime }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { data: user } = useMe();
  const workspace = useWorkspace();
  const { theme, resolved, setTheme, accent, setAccent, density, setDensity } = useTheme();
  const sections = user?.sections ?? [];
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const liveEnabled = open && Boolean(gtmRuntime);
  const canCrm = hasSection(sections, 'gtm.crm');
  const canSkills = hasSection(sections, 'gtm.skills');

  const companiesQuery = useQuery({
    queryKey: gtmV2Keys.companies({ limit: 25 }),
    queryFn: ({ signal }) =>
      gtmV2Fetch<CompanyRecord[]>('/crm/companies?limit=25', { signal }),
    enabled: liveEnabled && canCrm,
    retry: false,
    staleTime: 30_000,
  });

  const contactsQuery = useQuery({
    queryKey: gtmV2Keys.contacts({ limit: 25 }),
    queryFn: ({ signal }) =>
      gtmV2Fetch<ContactRecord[]>('/crm/contacts?limit=25', { signal }),
    enabled: liveEnabled && canCrm,
    retry: false,
    staleTime: 30_000,
  });

  const skillsQuery = useQuery({
    queryKey: gtmV2Keys.skills(),
    queryFn: ({ signal }) => gtmV2Fetch<SkillsCatalogResponse>('/skills', { signal }),
    enabled: liveEnabled && canSkills,
    retry: false,
    staleTime: 30_000,
  });

  const mentionsQuery = useMacroMentionSearch(query, liveEnabled && canCrm);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const aiActions: PaletteItem[] = [];
    const trimmed = query.trim();
    if (trimmed && isNaturalLanguagePrompt(trimmed)) {
      aiActions.push({
        id: 'ai-ask-elephant',
        group: 'AI Assistant',
        label: `Ask Elephant AI: "${trimmed.slice(0, 68)}${trimmed.length > 68 ? '...' : ''}"`,
        subtitle: 'Open Elephant AI with your prompt prefilled and live workspace context',
        badge: 'Elephant AI',
        keywords: trimmed,
        to: `/gtm/agent?prompt=${encodeURIComponent(trimmed)}`,
        icon: Sparkles,
      });
    }

    const quickActions: PaletteItem[] = [];

    if (gtmRuntime && (hasSection(sections, 'gtm.crm') || hasSection(sections, 'gtm.agent'))) {
      quickActions.push({
        id: 'action-home',
        group: 'Quick Actions',
        label: 'Home Cockpit',
        subtitle: 'Founder overview, Elephant AI bar, pipeline metrics, and quick actions',
        shortcut: 'G H',
        keywords: 'home overview dashboard command center cockpit',
        to: '/',
        icon: Command,
      });
    }

    if (hasSection(sections, 'gtm.outreach')) {
      quickActions.push(
        {
          id: 'action-events',
          group: 'Quick Actions',
          label: 'Event Planning',
          subtitle: 'Conferences, side events, attendee radar, and booth runsheets',
          shortcut: 'G E',
          keywords: 'events event planning conference attendee radar side event booth',
          to: '/gtm/events',
          icon: CalendarRange,
        },
        {
          id: 'action-outbound',
          group: 'Quick Actions',
          label: 'Start LinkedIn Autopilot',
          subtitle: 'Review pending drafts, LinkedIn outreach sequences, and tone checks',
          shortcut: 'G O',
          keywords: 'outbound approvals drafts email linkedin outreach autopilot outbox',
          to: '/gtm/outbound',
          icon: Send,
        },
      );
    }

    if (hasSection(sections, 'shares')) {
      quickActions.push(
        {
          id: 'action-sign',
          group: 'Quick Actions',
          label: 'New E-Signature Agreement',
          subtitle: 'Send NDAs, MSAs, and agreements with native Elephant Sign',
          shortcut: 'G S',
          keywords: 'sign contract nda msa envelope agreement esign signature',
          to: '/sign',
          icon: FilePenLine,
        },
        {
          id: 'action-screening',
          group: 'Quick Actions',
          label: 'Send Video Screening',
          subtitle: 'Share tracked customer proof videos with a buyer',
          keywords: 'screening video proof share reel',
          to: '/screenings/new',
          icon: Clapperboard,
        },
      );
    }

    if (hasSection(sections, 'gtm.outreach') || hasSection(sections, 'shares')) {
      quickActions.push({
        id: 'action-landings',
        group: 'Quick Actions',
        label: 'Build AI Landing Page',
        subtitle: 'Publish custom buyer landing pages with videos and booking links',
        shortcut: 'G L',
        keywords: 'landings page microsite buyer room rain',
        to: '/landings',
        icon: Globe,
      });
    }

    if (hasSection(sections, 'gtm.crm')) {
      quickActions.push(
        {
          id: 'action-crm',
          group: 'Quick Actions',
          label: 'Contacts & Deals',
          subtitle: 'Manage accounts, contacts, and active pipeline deals',
          shortcut: 'G C',
          keywords: 'crm pipeline deals companies contacts new deal',
          to: '/gtm/crm',
          icon: Kanban,
        },
        {
          id: 'action-chat',
          group: 'Quick Actions',
          label: 'Messages',
          subtitle: 'Team channels, inline threads, and @Elephant AI',
          shortcut: 'G M',
          keywords: 'chat messages channels deals wins dm new message channel',
          to: '/chat',
          icon: MessageSquare,
        },
        {
          id: 'action-docs',
          group: 'Quick Actions',
          label: 'Docs',
          subtitle: 'Playbooks and briefs with runnable /prompt AI blocks and backlinks',
          shortcut: 'G D',
          keywords: 'docs notes playbooks markdown prompt new doc',
          to: '/docs',
          icon: FileText,
        },
        {
          id: 'action-tasks',
          group: 'Quick Actions',
          label: 'Tasks',
          subtitle: 'List, Kanban board, timeline, and calendar time-blocking',
          shortcut: 'G T',
          keywords: 'tasks kanban board todo timeline new task',
          to: '/tasks',
          icon: CheckSquare,
        },
        {
          id: 'action-calendar',
          group: 'Quick Actions',
          label: 'Calendar & Booking Links',
          subtitle: 'Weekly schedule, time-blocked tasks, and live booking links',
          shortcut: 'G K',
          keywords: 'calendar schedule bookings meetings booking links',
          to: '/calendar',
          icon: Calendar,
        },
      );
    }

    if (hasSection(sections, 'gtm.agent')) {
      quickActions.push({
        id: 'action-agent',
        group: 'Quick Actions',
        label: 'Ask Elephant AI',
        subtitle: 'Route Rain playbooks, score accounts, and queue outreach drafts',
        shortcut: 'G A',
        keywords: 'agent brief ai campaign run assistant',
        to: '/gtm/agent',
        icon: Bot,
      });
    }

    if (gtmRuntime && hasSection(sections, 'gtm.agent')) {
      quickActions.push({
        id: 'action-claude-studio',
        group: 'Quick Actions',
        label: 'Claude Studio & Video Lab',
        subtitle: 'Connect Claude via OAuth 2.1 MCP and generate studio proof videos',
        shortcut: 'G U',
        keywords: 'claude studio video lab mcp oauth connector storyboard generate',
        to: '/claude',
        icon: Sparkles,
      });
    }

    if (hasSection(sections, 'gtm.inbox')) {
      quickActions.push({
        id: 'action-inbox',
        group: 'Quick Actions',
        label: 'Inbox',
        subtitle: 'Review prospect replies, objections, and meeting requests',
        shortcut: 'G I',
        keywords: 'inbox replies threads interested objections',
        to: '/gtm/inbox',
        icon: Inbox,
      });
    }

    if (hasSection(sections, 'gtm.connections')) {
      quickActions.push(
        {
          id: 'action-connections',
          group: 'Quick Actions',
          label: 'Integrations',
          subtitle: 'Connect mailboxes, booking links, and Elephant LinkedIn sync',
          keywords: 'integrations connections calendar teams linkedin booking sync',
          to: '/gtm/connections',
          icon: Plug,
        },
        {
          id: 'action-self-hosted-cli',
          group: 'Quick Actions',
          label: 'Self-Hosted CLI & API Keys',
          subtitle: 'Manage Elephant CLI tokens and self-hosted API access',
          keywords: 'self hosted cli api keys token developer connections',
          to: '/gtm/connections?tab=api',
          icon: Terminal,
        },
      );
    }

    if (hasSection(sections, 'gtm.skills')) {
      quickActions.push({
        id: 'action-skills',
        group: 'Quick Actions',
        label: 'Rain Playbooks',
        subtitle: 'Explore signed GTM playbooks and creator royalties',
        keywords: 'rain playbooks skills marketplace royalties',
        to: '/gtm/skills',
        icon: Sparkles,
      });
    }

    if (hasSection(sections, 'videos') || hasSection(sections, 'shares')) {
      quickActions.push({
        id: 'action-library',
        group: 'Quick Actions',
        label: 'Videos & Proof Library',
        subtitle: 'Open customer proof videos, screenings, and deal rooms',
        shortcut: 'G V',
        keywords: 'proof videos library screenings recordings reels',
        to: gtmRuntime ? '/library' : '/',
        icon: Clapperboard,
      });
    }

    quickActions.push(
      {
        id: 'action-quick-create',
        group: 'Quick Actions',
        label: 'Quick Create',
        subtitle: 'Launch a new outreach sequence, event, deal, doc, or task',
        shortcut: 'C',
        keywords: 'create new launcher deal doc task event',
        action: () => workspace.setCreateOpen(true),
        icon: Plus,
      },
      {
        id: 'action-toggle-split',
        group: 'Quick Actions',
        label: workspace.splitRoute ? 'Close Split View' : 'Toggle Split View',
        subtitle: 'View two Elephant workspaces side by side',
        shortcut: '\\',
        keywords: 'split pane view tile window side by side',
        action: () => workspace.toggleSplit(),
        icon: Columns2,
      },
      {
        id: 'action-toggle-inspector',
        group: 'Quick Actions',
        label: workspace.infoPanelOpen ? 'Close Workspace Inspector' : 'Open Workspace Inspector',
        subtitle: 'Inspect entity backlinks and quick split destinations',
        shortcut: ']',
        keywords: 'inspector panel backlinks context sidebar right',
        action: () => workspace.toggleInfoPanel(),
        icon: PanelRight,
      },
      {
        id: 'action-toggle-focus',
        group: 'Quick Actions',
        label: workspace.focusMode ? 'Exit Focus Mode' : 'Enter Zen Focus Mode',
        subtitle: 'Hide navigation chrome for distraction-free focus',
        shortcut: '⇧Esc',
        keywords: 'focus mode zen hide chrome fullscreen',
        action: () => workspace.toggleFocusMode(),
        icon: Maximize2,
      },
      {
        id: 'action-shortcuts',
        group: 'Quick Actions',
        label: 'Keyboard Shortcuts',
        subtitle: 'View all G+key navigation chords, workspace controls, and triage keys',
        shortcut: '?',
        keywords: 'keyboard shortcuts hotkeys chords help guide keybindings',
        action: () => workspace.setShortcutsOpen(true),
        icon: Keyboard,
      },
    );

    const companyList = companiesQuery.data ?? [];
    const companyNameById = new Map<string, string>();
    for (const company of companyList) {
      companyNameById.set(company.id, company.custom_name || company.name);
    }

    const companyItems: PaletteItem[] = companyList.map((company) => {
      const displayName = company.custom_name || company.name;
      const metaParts = [company.industry, company.primary_domain].filter(Boolean);
      return {
        id: `company-${company.id}`,
        group: 'Companies',
        label: displayName,
        subtitle: metaParts.join(' · ') || company.country_code,
        badge: `Fit ${Math.round(company.fit_score)}`,
        keywords: `${displayName} ${company.industry} ${company.primary_domain ?? ''} company`,
        to: `/gtm/crm?company=${encodeURIComponent(company.id)}`,
        icon: Building2,
      };
    });

    const contactItems: PaletteItem[] = (contactsQuery.data ?? []).map((contact) => {
      const companyName = contact.company_id ? companyNameById.get(contact.company_id) : undefined;
      const subtitleParts = [contact.title, companyName].filter(Boolean);
      return {
        id: `contact-${contact.id}`,
        group: 'Contacts',
        label: contact.full_name,
        subtitle: subtitleParts.join(' at ') || contact.primary_email || contact.stage,
        badge: contact.stage,
        keywords: `${contact.full_name} ${contact.title} ${companyName ?? ''} ${contact.primary_email ?? ''} contact`,
        to: `/gtm/crm?contact=${encodeURIComponent(contact.id)}`,
        icon: UserRound,
      };
    });

    const channelDealItems: PaletteItem[] = [];
    const docTaskItems: PaletteItem[] = [];
    const envelopeLandingItems: PaletteItem[] = [];

    for (const mention of mentionsQuery.data ?? []) {
      if (mention.kind === 'channel') {
        channelDealItems.push({
          id: `mention-ch-${mention.id}`,
          group: 'Channels & Deals',
          label: mention.label,
          subtitle: mention.subtitle,
          badge: 'Channel',
          keywords: `${mention.label} ${mention.subtitle ?? ''} channel messages`,
          to: mention.href,
          icon: Hash,
        });
      } else if (mention.kind === 'deal') {
        channelDealItems.push({
          id: `mention-deal-${mention.id}`,
          group: 'Channels & Deals',
          label: mention.label,
          subtitle: mention.subtitle,
          badge: 'Deal',
          keywords: `${mention.label} ${mention.subtitle ?? ''} deal pipeline`,
          to: mention.href,
          icon: Kanban,
        });
      } else if (mention.kind === 'doc') {
        docTaskItems.push({
          id: `mention-doc-${mention.id}`,
          group: 'Docs & Tasks',
          label: mention.label,
          subtitle: mention.subtitle,
          badge: 'Doc',
          keywords: `${mention.label} ${mention.subtitle ?? ''} doc note`,
          to: mention.href,
          icon: FileText,
        });
      } else if (mention.kind === 'task') {
        docTaskItems.push({
          id: `mention-task-${mention.id}`,
          group: 'Docs & Tasks',
          label: mention.label,
          subtitle: mention.subtitle,
          badge: 'Task',
          keywords: `${mention.label} ${mention.subtitle ?? ''} task`,
          to: mention.href,
          icon: CheckSquare,
        });
      } else if (mention.kind === 'envelope') {
        envelopeLandingItems.push({
          id: `mention-env-${mention.id}`,
          group: 'Agreements & Pages',
          label: mention.label,
          subtitle: mention.subtitle,
          badge: 'E-Sign',
          keywords: `${mention.label} ${mention.subtitle ?? ''} envelope agreement signature`,
          to: mention.href,
          icon: FilePenLine,
        });
      } else if (mention.kind === 'landing') {
        envelopeLandingItems.push({
          id: `mention-land-${mention.id}`,
          group: 'Agreements & Pages',
          label: mention.label,
          subtitle: mention.subtitle,
          badge: 'Page',
          keywords: `${mention.label} ${mention.subtitle ?? ''} landing page`,
          to: mention.href,
          icon: Globe,
        });
      }
    }

    const skillItems: PaletteItem[] = [];
    const seenSkills = new Set<string>();
    for (const skill of skillsQuery.data?.cached_skills ?? []) {
      if (skill.kill_switch_revoked || seenSkills.has(skill.skill_id)) continue;
      seenSkills.add(skill.skill_id);
      skillItems.push({
        id: `skill-${skill.skill_id}`,
        group: 'Rain Playbooks',
        label: skill.skill_id,
        subtitle: `${skill.category} · ${skill.author_name}`,
        badge: `${(skill.royalty_bps / 100).toFixed(1)}%`,
        keywords: `${skill.skill_id} ${skill.category} ${skill.author_name} rain playbook`,
        to: '/gtm/skills',
        icon: Sparkles,
      });
    }
    for (const skill of skillsQuery.data?.rain_catalog ?? []) {
      if (seenSkills.has(skill.skill_id)) continue;
      seenSkills.add(skill.skill_id);
      skillItems.push({
        id: `rain-${skill.skill_id}`,
        group: 'Rain Playbooks',
        label: skill.skill_id,
        subtitle: `${skill.category} · ${skill.author_name}`,
        badge: `${(skill.royalty_bps / 100).toFixed(1)}%`,
        keywords: `${skill.skill_id} ${skill.category} ${skill.author_name} rain playbook`,
        to: '/gtm/skills',
        icon: Sparkles,
      });
    }

    const displayItems: PaletteItem[] = [
      {
        id: 'theme-mode-toggle',
        group: 'Display & Theme',
        label: resolved === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        subtitle: `Currently using ${resolved} appearance (${theme})`,
        badge: resolved === 'dark' ? 'Dark' : 'Light',
        keywords: 'theme appearance light dark mode toggle color scheme',
        action: () => setTheme(resolved === 'dark' ? 'light' : 'dark'),
        icon: resolved === 'dark' ? Sun : Moon,
      },
      {
        id: 'theme-mode-light',
        group: 'Display & Theme',
        label: 'Theme: Light',
        subtitle: 'Warm stone light canvas with pure white hairline cards',
        badge: theme === 'light' ? 'Active' : undefined,
        keywords: 'theme appearance light mode warm stone',
        action: () => setTheme('light'),
        icon: Sun,
      },
      {
        id: 'theme-mode-dark',
        group: 'Display & Theme',
        label: 'Theme: Dark',
        subtitle: 'Warm charcoal dark surface palette',
        badge: theme === 'dark' ? 'Active' : undefined,
        keywords: 'theme appearance dark mode charcoal night',
        action: () => setTheme('dark'),
        icon: Moon,
      },
      {
        id: 'theme-mode-system',
        group: 'Display & Theme',
        label: 'Theme: System',
        subtitle: 'Match operating system appearance automatically',
        badge: theme === 'system' ? 'Active' : undefined,
        keywords: 'theme appearance system auto os preference',
        action: () => setTheme('system'),
        icon: Monitor,
      },
      ...ACCENT_PALETTE_OPTIONS.map((opt) => ({
        id: `theme-accent-${opt.id}`,
        group: 'Display & Theme' as const,
        label: `Accent: ${opt.label}`,
        subtitle: `Apply ${opt.label} primary accent across Elephant`,
        badge: accent === opt.id ? 'Active' : undefined,
        swatch: opt.swatch,
        keywords: `accent color theme ${opt.label.toLowerCase()} ${opt.id}`,
        action: () => setAccent(opt.id),
        icon: Palette,
      })),
      ...DENSITY_PALETTE_OPTIONS.map((opt) => ({
        id: `theme-density-${opt.id}`,
        group: 'Display & Theme' as const,
        label: `Density: ${opt.label}`,
        subtitle: opt.subtitle,
        badge: density === opt.id ? 'Active' : undefined,
        keywords: `density spacing layout ${opt.label.toLowerCase()} rows`,
        action: () => setDensity(opt.id),
        icon: SlidersHorizontal,
      })),
    ];

    return [
      ...aiActions,
      ...quickActions,
      ...companyItems,
      ...contactItems,
      ...channelDealItems,
      ...docTaskItems,
      ...envelopeLandingItems,
      ...skillItems,
      ...displayItems,
    ];
  }, [
    accent,
    companiesQuery.data,
    contactsQuery.data,
    density,
    gtmRuntime,
    mentionsQuery.data,
    query,
    resolved,
    sections,
    setAccent,
    setDensity,
    setTheme,
    skillsQuery.data,
    theme,
    workspace,
  ]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      if (item.group === 'AI Assistant') return true;
      const haystack = `${item.label} ${item.subtitle ?? ''} ${item.keywords ?? ''} ${item.group}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [items, query]);

  const safeActiveIndex =
    filteredItems.length === 0 ? -1 : Math.min(activeIndex, filteredItems.length - 1);

  const grouped = useMemo(() => {
    const map = new Map<PaletteGroup, { item: PaletteItem; index: number }[]>();
    filteredItems.forEach((item, index) => {
      const list = map.get(item.group) ?? [];
      list.push({ item, index });
      map.set(item.group, list);
    });
    return GROUP_ORDER.flatMap((group) => {
      const entries = map.get(group);
      return entries && entries.length > 0 ? [{ group, entries }] : [];
    });
  }, [filteredItems]);

  const selectItem = (item: PaletteItem) => {
    onOpenChange(false);
    if (item.action) {
      item.action();
      return;
    }
    if (item.to) {
      void navigate(item.to);
    }
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (filteredItems.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filteredItems[safeActiveIndex];
      if (target) selectItem(target);
    }
  };

  const isLoadingRecords =
    liveEnabled &&
    (companiesQuery.isLoading ||
      contactsQuery.isLoading ||
      skillsQuery.isLoading ||
      mentionsQuery.isLoading);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="max-w-xl gap-0 overflow-hidden rounded-[12px] border border-border bg-card p-0 shadow-pop sm:p-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Jump to an Elephant workspace, channel, doc, task, company, contact, agreement, adjust theme, or ask Elephant AI.
        </DialogDescription>

        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="elephant-command-list"
            aria-autocomplete="list"
            aria-label="Command palette search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Jump anywhere, switch theme, search @entities, or ask Elephant AI..."
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="studio-kbd">ESC</kbd>
        </div>

        <div
          id="elephant-command-list"
          role="listbox"
          aria-label="Command results"
          className="max-h-[26rem] overflow-y-auto p-1.5"
        >
          {grouped.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">
              No matching workspaces or records. Type a longer prompt to ask Elephant AI.
            </div>
          ) : (
            <div className="grid gap-2">
              {grouped.map(({ group, entries }) => (
                <div key={group} className="grid gap-0.5">
                  <p className="px-2.5 pb-0.5 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    {group}
                  </p>
                  <div className="grid gap-0.5">
                    {entries.map(({ item, index }) => {
                      const Icon = item.icon;
                      const isActive = index === safeActiveIndex;
                      const shortcutParts = item.shortcut ? item.shortcut.split(' ') : [];
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => selectItem(item)}
                          className={cn(
                            'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left transition-colors',
                            isActive
                              ? 'bg-surface-subtle text-heading shadow-[inset_0_0_0_1px_var(--border-strong)]'
                              : 'text-foreground hover:bg-surface-subtle/70',
                          )}
                        >
                          <span
                            className={cn(
                              'inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border transition-colors',
                              isActive
                                ? 'border-border-strong bg-card text-heading'
                                : 'border-border bg-surface-subtle/70 text-muted-foreground',
                            )}
                          >
                            {item.swatch ? (
                              <span
                                className="size-3 rounded-full ring-1 ring-black/10"
                                style={{ backgroundColor: item.swatch }}
                                aria-hidden="true"
                              />
                            ) : (
                              <Icon aria-hidden="true" className="size-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium text-heading">
                              {item.label}
                            </span>
                            {item.subtitle ? (
                              <span className="block truncate text-[11.5px] text-muted-foreground">
                                {item.subtitle}
                              </span>
                            ) : null}
                          </span>
                          {item.badge ? (
                            <span className="shrink-0 rounded-[5px] border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                              {item.badge}
                            </span>
                          ) : null}
                          {shortcutParts.length > 0 ? (
                            <span className="inline-flex shrink-0 items-center gap-1">
                              {shortcutParts.map((part) => (
                                <kbd key={part} className="studio-kbd !h-[18px] !min-w-[18px] !px-1 !text-[10px]">
                                  {part}
                                </kbd>
                              ))}
                            </span>
                          ) : null}
                          <ArrowRight
                            aria-hidden="true"
                            className={cn(
                              'size-3.5 shrink-0 text-muted-foreground transition-opacity',
                              isActive ? 'opacity-100' : 'opacity-0',
                            )}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-surface-subtle/60 px-4 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3 font-mono">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>Esc Close</span>
          </div>
          {isLoadingRecords ? (
            <span className="font-mono">Syncing workspace...</span>
          ) : (
            <span className="font-mono tabular-nums">{filteredItems.length} results</span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
