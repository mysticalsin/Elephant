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
  Clapperboard,
  Command,
  Inbox,
  Kanban,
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

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gtmRuntime?: 'core' | 'embedded' | undefined;
}

type PaletteGroup = 'Quick Actions' | 'Companies' | 'Contacts' | 'Rain Skills';

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  subtitle?: string;
  badge?: string;
  keywords?: string;
  to: string;
  icon: LucideIcon;
}

const GROUP_ORDER: readonly PaletteGroup[] = [
  'Quick Actions',
  'Companies',
  'Contacts',
  'Rain Skills',
];

export function CommandPalette({ open, onOpenChange, gtmRuntime }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { data: user } = useMe();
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

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const quickActions: PaletteItem[] = [];

    if (gtmRuntime && (hasSection(sections, 'gtm.crm') || hasSection(sections, 'gtm.agent'))) {
      quickActions.push({
        id: 'action-command-center',
        group: 'Quick Actions',
        label: 'Elephant Command Center',
        subtitle: 'Selix brief studio, pipeline metrics, and live approval queue',
        keywords: 'home overview dashboard command center',
        to: '/',
        icon: Command,
      });
    }

    if (hasSection(sections, 'gtm.agent')) {
      quickActions.push({
        id: 'action-brief',
        group: 'Quick Actions',
        label: 'Launch Selix GTM Brief',
        subtitle: 'Route Rain skills, score contacts, and queue outreach drafts',
        keywords: 'agent brief selix campaign run',
        to: '/gtm/agent',
        icon: Bot,
      });
    }

    if (hasSection(sections, 'gtm.outreach')) {
      quickActions.push({
        id: 'action-outbound',
        group: 'Quick Actions',
        label: 'Open Approval Queue',
        subtitle: 'Inspect Email & LinkedIn drafts and Humanizer checks',
        keywords: 'outbound approvals drafts email linkedin outbox',
        to: '/gtm/outbound',
        icon: Send,
      });
    }

    if (hasSection(sections, 'gtm.crm')) {
      quickActions.push({
        id: 'action-crm',
        group: 'Quick Actions',
        label: 'Open CRM Pipeline',
        subtitle: 'Manage companies, contacts, and active deal stages',
        keywords: 'crm pipeline deals companies contacts',
        to: '/gtm/crm',
        icon: Kanban,
      });
    }

    if (hasSection(sections, 'gtm.inbox')) {
      quickActions.push({
        id: 'action-inbox',
        group: 'Quick Actions',
        label: 'Open Unified Inbox',
        subtitle: 'Review classified replies, objections, and booking intents',
        keywords: 'inbox replies threads interested objections',
        to: '/gtm/inbox',
        icon: Inbox,
      });
    }

    if (hasSection(sections, 'gtm.connections')) {
      quickActions.push({
        id: 'action-connections',
        group: 'Quick Actions',
        label: 'Connect Calendar, Teams & LinkedIn',
        subtitle: 'Configure mailboxes, scheduling pools, and channel bridges',
        keywords: 'connections calendar teams linkedin booking cal',
        to: '/gtm/connections',
        icon: Plug,
      });
    }

    if (hasSection(sections, 'gtm.skills')) {
      quickActions.push({
        id: 'action-skills',
        group: 'Quick Actions',
        label: 'Browse Rain Skills',
        subtitle: 'Explore signed GTM expertise skills and creator royalties',
        keywords: 'rain skills marketplace reservoir royalties wasm',
        to: '/gtm/skills',
        icon: Sparkles,
      });
    }

    const libraryDestination = hasSection(sections, 'platform.admin')
      ? '/admin/videos'
      : hasSection(sections, 'videos')
        ? '/'
        : hasSection(sections, 'shares')
          ? '/screenings'
          : null;

    if (libraryDestination) {
      quickActions.push({
        id: 'action-library',
        group: 'Quick Actions',
        label: 'Proof & Video Library',
        subtitle: 'Open customer proof videos, screenings, and deal rooms',
        keywords: 'proof videos library screenings recordings',
        to: libraryDestination,
        icon: Clapperboard,
      });
    }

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
        to: '/gtm/crm',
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
        to: '/gtm/crm',
        icon: UserRound,
      };
    });

    const skillItems: PaletteItem[] = [];
    const seenSkills = new Set<string>();
    for (const skill of skillsQuery.data?.cached_skills ?? []) {
      if (skill.kill_switch_revoked || seenSkills.has(skill.skill_id)) continue;
      seenSkills.add(skill.skill_id);
      skillItems.push({
        id: `skill-${skill.skill_id}`,
        group: 'Rain Skills',
        label: skill.skill_id,
        subtitle: `${skill.category} · ${skill.author_name}`,
        badge: `${(skill.royalty_bps / 100).toFixed(1)}%`,
        keywords: `${skill.skill_id} ${skill.category} ${skill.author_name} rain skill`,
        to: '/gtm/skills',
        icon: Sparkles,
      });
    }
    for (const skill of skillsQuery.data?.rain_catalog ?? []) {
      if (seenSkills.has(skill.skill_id)) continue;
      seenSkills.add(skill.skill_id);
      skillItems.push({
        id: `rain-${skill.skill_id}`,
        group: 'Rain Skills',
        label: skill.skill_id,
        subtitle: `${skill.category} · ${skill.author_name}`,
        badge: `${(skill.royalty_bps / 100).toFixed(1)}%`,
        keywords: `${skill.skill_id} ${skill.category} ${skill.author_name} rain skill`,
        to: '/gtm/skills',
        icon: Sparkles,
      });
    }

    return [...quickActions, ...companyItems, ...contactItems, ...skillItems];
  }, [companiesQuery.data, contactsQuery.data, gtmRuntime, sections, skillsQuery.data]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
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
    void navigate(item.to);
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
    (companiesQuery.isLoading || contactsQuery.isLoading || skillsQuery.isLoading);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="max-w-xl gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-pop sm:p-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Jump to an Elephant workspace, company, contact, or Rain skill.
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
            placeholder="Jump to workspace, company, contact, or Rain skill..."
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
          className="max-h-[24rem] overflow-y-auto p-2"
        >
          {grouped.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-ardoise dark:text-muted-foreground">
              No matching workspaces or records.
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
                            'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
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

        <div className="flex items-center justify-between border-t border-border bg-bruine/45 px-4 py-2.5 font-mono text-[11px] text-ardoise dark:bg-muted/40 dark:text-muted-foreground">
          <div className="flex items-center gap-3">
            <span>Up/Down Navigate</span>
            <span>Enter Open</span>
            <span>Esc Close</span>
          </div>
          {isLoadingRecords ? <span>Syncing records...</span> : <span>{filteredItems.length} results</span>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
