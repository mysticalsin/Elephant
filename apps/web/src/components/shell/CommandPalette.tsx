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
  CheckSquare,
  Clapperboard,
  Columns2,
  Command,
  Cpu,
  FilePenLine,
  FileText,
  Globe,
  Hash,
  Inbox,
  Kanban,
  Maximize2,
  MessageSquare,
  Plug,
  Search,
  Send,
  Sparkles,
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
  | 'Rain Playbooks';

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  subtitle?: string | undefined;
  badge?: string | undefined;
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
      aiActions.push({
        id: 'ai-open-lm-studio',
        group: 'AI Assistant',
        label: 'Configure Local GPU (LM Studio)',
        subtitle: 'Run local GPU or Edge AI directly inside Elephant',
        badge: 'Local AI',
        keywords: trimmed,
        action: () => workspace.openLmStudio(),
        icon: Cpu,
      });
    }

    const quickActions: PaletteItem[] = [];

    if (gtmRuntime && (hasSection(sections, 'gtm.crm') || hasSection(sections, 'gtm.agent'))) {
      quickActions.push({
        id: 'action-home',
        group: 'Quick Actions',
        label: 'Home Cockpit',
        subtitle: 'Founder overview, Elephant AI bar, pipeline metrics, and quick actions',
        keywords: 'home overview dashboard command center cockpit',
        to: '/',
        icon: Command,
      });
    }

    if (hasSection(sections, 'gtm.outreach')) {
      quickActions.push({
        id: 'action-outbound',
        group: 'Quick Actions',
        label: 'Start LinkedIn Autopilot',
        subtitle: 'Review pending drafts, LinkedIn outreach sequences, and tone checks',
        keywords: 'outbound approvals drafts email linkedin outreach autopilot outbox',
        to: '/gtm/outbound',
        icon: Send,
      });
    }

    if (hasSection(sections, 'shares')) {
      quickActions.push(
        {
          id: 'action-sign',
          group: 'Quick Actions',
          label: 'New E-Signature Agreement',
          subtitle: 'Send NDAs, MSAs, and agreements with native Elephant Sign',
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
          keywords: 'crm pipeline deals companies contacts new deal',
          to: '/gtm/crm',
          icon: Kanban,
        },
        {
          id: 'action-chat',
          group: 'Quick Actions',
          label: 'Messages',
          subtitle: 'Team channels, inline threads, and @Elephant AI',
          keywords: 'chat messages channels deals wins dm new message channel',
          to: '/chat',
          icon: MessageSquare,
        },
        {
          id: 'action-docs',
          group: 'Quick Actions',
          label: 'Docs',
          subtitle: 'Playbooks and briefs with runnable /prompt AI blocks and backlinks',
          keywords: 'docs notes playbooks markdown prompt new doc',
          to: '/docs',
          icon: FileText,
        },
        {
          id: 'action-tasks',
          group: 'Quick Actions',
          label: 'Tasks',
          subtitle: 'List, Kanban board, timeline, and calendar time-blocking',
          keywords: 'tasks kanban board todo timeline new task',
          to: '/tasks',
          icon: CheckSquare,
        },
        {
          id: 'action-calendar',
          group: 'Quick Actions',
          label: 'Calendar & Booking Links',
          subtitle: 'Weekly schedule, time-blocked tasks, and live booking links',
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
        keywords: 'agent brief ai campaign run assistant',
        to: '/gtm/agent',
        icon: Bot,
      });
    }

    if (hasSection(sections, 'gtm.inbox')) {
      quickActions.push({
        id: 'action-inbox',
        group: 'Quick Actions',
        label: 'Inbox',
        subtitle: 'Review prospect replies, objections, and meeting requests',
        keywords: 'inbox replies threads interested objections',
        to: '/gtm/inbox',
        icon: Inbox,
      });
    }

    if (hasSection(sections, 'gtm.connections')) {
      quickActions.push({
        id: 'action-connections',
        group: 'Quick Actions',
        label: 'Integrations',
        subtitle: 'Connect mailboxes, booking links, and Elephant LinkedIn sync',
        keywords: 'integrations connections calendar teams linkedin booking sync',
        to: '/gtm/connections',
        icon: Plug,
      });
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
        keywords: 'proof videos library screenings recordings reels',
        to: gtmRuntime ? '/library' : '/',
        icon: Clapperboard,
      });
    }

    quickActions.push(
      {
        id: 'action-lm-studio',
        group: 'Quick Actions',
        label: 'Configure Local GPU (LM Studio)',
        subtitle: 'Local GPU inference with automatic Edge AI fallback',
        keywords: 'lm studio local gpu ai model generator',
        action: () => workspace.openLmStudio(),
        icon: Cpu,
      },
      {
        id: 'action-toggle-split',
        group: 'Quick Actions',
        label: workspace.splitRoute ? 'Close Split View' : 'Toggle Split View',
        subtitle: 'View two Elephant workspaces side by side (Shortcut: \\)',
        keywords: 'split pane view tile window side by side',
        badge: '\\',
        action: () => workspace.toggleSplit(),
        icon: Columns2,
      },
      {
        id: 'action-toggle-focus',
        group: 'Quick Actions',
        label: workspace.focusMode ? 'Exit Focus Mode' : 'Enter Zen Focus Mode',
        subtitle: 'Hide rail, sidebar, and inspector (Shortcut: Shift+Esc)',
        keywords: 'focus mode zen hide chrome fullscreen',
        badge: 'Shift+Esc',
        action: () => workspace.toggleFocusMode(),
        icon: Maximize2,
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

    return [
      ...aiActions,
      ...quickActions,
      ...companyItems,
      ...contactItems,
      ...channelDealItems,
      ...docTaskItems,
      ...envelopeLandingItems,
      ...skillItems,
    ];
  }, [
    companiesQuery.data,
    contactsQuery.data,
    gtmRuntime,
    mentionsQuery.data,
    query,
    sections,
    skillsQuery.data,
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
        className="max-w-xl gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-pop sm:p-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Jump to an Elephant workspace, channel, doc, task, company, contact, agreement, or ask Elephant AI.
        </DialogDescription>

        <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
          <Search className="size-4 shrink-0 text-ardoise dark:text-muted-foreground" aria-hidden="true" />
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
            placeholder="Jump anywhere, search @entities, or ask Elephant AI..."
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-ardoise focus:outline-none dark:placeholder:text-muted-foreground"
          />
          <kbd className="rounded-md border border-border bg-bruine/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-ardoise dark:bg-muted dark:text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div
          id="elephant-command-list"
          role="listbox"
          aria-label="Command results"
          className="max-h-[26rem] overflow-y-auto p-2"
        >
          {grouped.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-ardoise dark:text-muted-foreground">
              No matching workspaces or records. Type a longer prompt to ask Elephant AI.
            </div>
          ) : (
            <div className="grid gap-3">
              {grouped.map(({ group, entries }) => (
                <div key={group} className="grid gap-1">
                  <p className="px-3 pt-1 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                    {group}
                  </p>
                  <div className="grid gap-0.5">
                    {entries.map(({ item, index }) => {
                      const Icon = item.icon;
                      const isActive = index === safeActiveIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => selectItem(item)}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors',
                            isActive
                              ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                              : 'text-foreground hover:bg-bruine/70 dark:hover:bg-muted',
                          )}
                        >
                          <Icon
                            aria-hidden="true"
                            className={cn(
                              'size-4 shrink-0',
                              isActive
                                ? 'text-pousse dark:text-averse'
                                : 'text-ardoise dark:text-muted-foreground',
                            )}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {item.label}
                            </span>
                            {item.subtitle ? (
                              <span
                                className={cn(
                                  'block truncate text-xs',
                                  isActive
                                    ? 'text-white/75 dark:text-averse/80'
                                    : 'text-ardoise dark:text-muted-foreground',
                                )}
                              >
                                {item.subtitle}
                              </span>
                            ) : null}
                          </span>
                          {item.badge ? (
                            <span
                              className={cn(
                                'shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium',
                                isActive
                                  ? 'bg-white/15 text-pousse dark:bg-averse/15 dark:text-averse'
                                  : 'bg-bruine text-averse dark:bg-muted dark:text-foreground',
                              )}
                            >
                              {item.badge}
                            </span>
                          ) : null}
                          <ArrowRight
                            aria-hidden="true"
                            className={cn(
                              'size-3.5 shrink-0 transition-opacity',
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

        <div className="flex items-center justify-between border-t border-border bg-bruine/45 px-4 py-2 font-mono text-[11px] text-ardoise dark:bg-muted/40 dark:text-muted-foreground">
          <div className="flex items-center gap-3">
            <span>Up/Down Navigate</span>
            <span>Enter Open</span>
            <span>Esc Close</span>
          </div>
          {isLoadingRecords ? <span>Syncing workspace...</span> : <span>{filteredItems.length} results</span>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
