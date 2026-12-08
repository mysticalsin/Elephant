import {
  Bot,
  CheckSquare,
  Columns2,
  Cpu,
  FilePenLine,
  FileText,
  Globe,
  Hash,
  Kanban,
  MonitorPlay,
  Plus,
  Send,
  type LucideIcon,
} from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { useWorkspace } from './WorkspaceContext';

interface CreateCardSpec {
  keyHint: string;
  label: string;
  description: string;
  icon: LucideIcon;
  to?: string;
  splitRoute?: string;
  action?: 'lm-studio';
  accent?: 'pousse' | 'eclaircie' | 'averse';
}

const CREATE_CARDS: readonly CreateCardSpec[] = [
  {
    keyHint: '1',
    label: 'Start LinkedIn Autopilot',
    description: 'Launch safe outreach sequences and review pending drafts',
    icon: Send,
    to: '/gtm/outbound',
    splitRoute: '/gtm/outbound',
    accent: 'pousse',
  },
  {
    keyHint: '2',
    label: 'New E-Signature Agreement',
    description: 'Send an NDA, MSA, or order form with Elephant Sign',
    icon: FilePenLine,
    to: '/sign?new=1',
    splitRoute: '/sign',
    accent: 'eclaircie',
  },
  {
    keyHint: '3',
    label: 'Build AI Landing Page',
    description: 'Publish a tailored buyer page with videos and booking',
    icon: Globe,
    to: '/landings?new=1',
    splitRoute: '/landings',
    accent: 'pousse',
  },
  {
    keyHint: '4',
    label: 'Send Video Screening',
    description: 'Share tracked customer proof videos with a buyer',
    icon: MonitorPlay,
    to: '/screenings/new',
  },
  {
    keyHint: '5',
    label: 'New Deal',
    description: 'Add a new opportunity to Contacts & Deals',
    icon: Kanban,
    to: '/gtm/crm?new=deal',
    splitRoute: '/gtm/crm',
  },
  {
    keyHint: '6',
    label: 'New Message Channel',
    description: 'Start a team channel or deal conversation thread',
    icon: Hash,
    to: '/chat?new=1',
    splitRoute: '/chat',
  },
  {
    keyHint: '7',
    label: 'New Doc',
    description: 'Write a playbook or brief with runnable /prompt AI blocks',
    icon: FileText,
    to: '/docs?new=1',
    splitRoute: '/docs',
  },
  {
    keyHint: '8',
    label: 'New Task',
    description: 'Add a founder action and time-block it on Calendar',
    icon: CheckSquare,
    to: '/tasks?new=1',
    splitRoute: '/tasks',
  },
  {
    keyHint: '9',
    label: 'Ask Elephant AI',
    description: 'Route Rain playbooks, score accounts, and draft outreach',
    icon: Bot,
    to: '/gtm/agent',
    splitRoute: '/gtm/agent',
    accent: 'pousse',
  },
];

export function CreateLauncher() {
  const { createOpen, setCreateOpen, openSplit, openLmStudio } = useWorkspace();
  const navigate = useNavigate();

  const launchCard = (card: CreateCardSpec, inSplit = false) => {
    setCreateOpen(false);
    if (card.action === 'lm-studio') {
      openLmStudio();
      return;
    }
    if (inSplit && card.splitRoute) {
      openSplit(card.splitRoute);
      return;
    }
    if (card.to) {
      void navigate(card.to);
    }
  };

  useEffect(() => {
    if (!createOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const matched = CREATE_CARDS.find((card) => card.keyHint === event.key);
      if (!matched) return;
      event.preventDefault();
      launchCard(matched, event.shiftKey);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen]);

  return (
    <Dialog open={createOpen} onOpenChange={setCreateOpen}>
      <DialogContent className="max-w-2xl gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-pop sm:p-0">
        <div className="flex items-center justify-between border-b border-border bg-averse px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-pousse text-averse">
              <Plus className="size-4" aria-hidden="true" />
            </span>
            <div>
              <DialogTitle className="font-display text-base font-bold text-white">
                Create in Elephant
              </DialogTitle>
              <DialogDescription className="text-xs text-white/70">
                Press 1 to 9 to start right away, or Shift + number to open side by side.
              </DialogDescription>
            </div>
          </div>
          <kbd className="rounded-md border border-white/20 bg-white/10 px-2 py-0.5 font-mono text-[11px] font-medium text-pousse">
            C
          </kbd>
        </div>

        <div className="grid gap-2.5 p-4 sm:grid-cols-3">
          {CREATE_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="group relative flex flex-col rounded-xl border border-border bg-bruine/35 p-3.5 transition-all hover:border-averse/45 hover:bg-card hover:shadow-xs dark:bg-muted/35 dark:hover:bg-muted/70"
              >
                <button
                  type="button"
                  onClick={() => launchCard(card, false)}
                  className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        'inline-flex size-8 items-center justify-center rounded-lg',
                        card.accent === 'pousse'
                          ? 'bg-pousse text-averse'
                          : card.accent === 'eclaircie'
                            ? 'bg-eclaircie-soft text-averse'
                            : 'bg-averse text-white dark:bg-muted dark:text-pousse',
                      )}
                    >
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-ardoise dark:text-muted-foreground">
                      {card.keyHint}
                    </kbd>
                  </div>
                  <span className="mt-3 text-sm font-semibold text-heading">{card.label}</span>
                  <span className="mt-1 text-xs leading-snug text-ardoise dark:text-muted-foreground">
                    {card.description}
                  </span>
                </button>
                {card.splitRoute ? (
                  <button
                    type="button"
                    onClick={() => launchCard(card, true)}
                    title="Open in right split view"
                    className="mt-2.5 inline-flex items-center gap-1 self-start rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-ardoise transition-colors hover:border-averse/40 hover:text-heading dark:text-muted-foreground"
                  >
                    <Columns2 className="size-3" aria-hidden="true" />
                    <span>Open split</span>
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-bruine/45 px-5 py-2.5 text-[11px] text-ardoise dark:bg-muted/40 dark:text-muted-foreground">
          <div className="flex items-center gap-3 font-mono">
            <span>1-9: Launch</span>
            <span>Shift + 1-9: Split View</span>
            <span>Esc: Close</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateOpen(false);
              openLmStudio();
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-heading transition-colors hover:border-eclaircie hover:bg-eclaircie-soft/45 dark:hover:bg-accent"
          >
            <Cpu className="size-3.5 text-eclaircie" aria-hidden="true" />
            <span>Configure Local GPU (LM Studio)</span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
