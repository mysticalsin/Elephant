import {
  Bot,
  CalendarRange,
  CheckSquare,
  Columns2,
  FilePenLine,
  FileText,
  Globe,
  Hash,
  Kanban,
  MonitorPlay,
  Plus,
  Send,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useWorkspace } from './WorkspaceContext';

interface CreateCardSpec {
  keyHint: string;
  label: string;
  description: string;
  icon: LucideIcon;
  to?: string;
  splitRoute?: string;
}

const CREATE_CARDS: readonly CreateCardSpec[] = [
  {
    keyHint: '1',
    label: 'Start LinkedIn Autopilot',
    description: 'Launch safe outreach sequences and review pending drafts',
    icon: Send,
    to: '/gtm/outbound',
    splitRoute: '/gtm/outbound',
  },
  {
    keyHint: '2',
    label: 'New E-Signature Agreement',
    description: 'Send an NDA, MSA, or order form with Elephant Sign',
    icon: FilePenLine,
    to: '/sign?new=1',
    splitRoute: '/sign',
  },
  {
    keyHint: '3',
    label: 'Build AI Landing Page',
    description: 'Publish a tailored buyer page with videos and booking',
    icon: Globe,
    to: '/landings?new=1',
    splitRoute: '/landings',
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
  },
  {
    keyHint: '0',
    label: 'New Event / Attendee Radar',
    description: 'Plan conferences, booth runsheets, and attendee outreach',
    icon: CalendarRange,
    to: '/gtm/events',
    splitRoute: '/gtm/events',
  },
];

export function CreateLauncher() {
  const { createOpen, setCreateOpen, openSplit } = useWorkspace();
  const navigate = useNavigate();

  const launchCard = useCallback(
    (card: CreateCardSpec, inSplit = false) => {
      setCreateOpen(false);
      if (inSplit && card.splitRoute) {
        openSplit(card.splitRoute);
        return;
      }
      if (card.to) {
        void navigate(card.to);
      }
    },
    [navigate, openSplit, setCreateOpen],
  );

  useEffect(() => {
    if (!createOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const matched = CREATE_CARDS.find(
        (card) => card.keyHint === event.key || event.code === `Digit${card.keyHint}`,
      );
      if (!matched) return;
      event.preventDefault();
      launchCard(matched, event.shiftKey);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen, launchCard]);

  return (
    <Dialog open={createOpen} onOpenChange={setCreateOpen}>
      <DialogContent
        hideClose
        className="max-w-2xl gap-0 overflow-hidden rounded-[12px] border border-border bg-card p-0 shadow-pop sm:p-0"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-subtle px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[7px] border border-border bg-card text-heading">
              <Plus className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold tracking-[-0.01em] text-heading">
                Create in Elephant
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Press 1 to 9 or 0 to launch, or Shift + key to open in Split View.
              </DialogDescription>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <kbd className="studio-kbd">C</kbd>
            <DialogClose
              aria-label="Close"
              className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-[var(--surface-3)] hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </DialogClose>
          </div>
        </div>

        <div className="grid max-h-[68dvh] grid-cols-1 gap-px overflow-y-auto bg-border sm:grid-cols-2">
          {CREATE_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="group relative flex flex-col justify-between bg-card p-3.5 transition-colors hover:bg-surface-subtle"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => launchCard(card, false)}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-heading transition-colors group-hover:border-border-strong group-hover:bg-card">
                      <Icon className="size-3.5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold tracking-[-0.01em] text-heading">
                        {card.label}
                      </span>
                      <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                        {card.description}
                      </span>
                    </span>
                  </button>
                  <kbd className="studio-kbd shrink-0">{card.keyHint}</kbd>
                </div>

                {card.splitRoute ? (
                  <div className="mt-2.5 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => launchCard(card, true)}
                      title={`Open ${card.label} in split view (Shift+${card.keyHint})`}
                      className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-card px-2 font-mono text-[10px] font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    >
                      <Columns2 className="size-3" aria-hidden="true" />
                      <span>Open split</span>
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border bg-card px-5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-heading">
              <Sparkles className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[12.5px] font-semibold tracking-[-0.01em] text-heading">
                Claude Studio Video Lab
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                Turn a prompt or buyer brief into a narrated studio proof video
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                openSplit('/claude');
              }}
              title="Open Claude Studio in split view"
              className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-border bg-card px-2 font-mono text-[10.5px] font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <Columns2 className="size-3" aria-hidden="true" />
              <span>Open split</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                void navigate('/claude?tab=video');
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Sparkles className="size-3" aria-hidden="true" />
              <span>Generate Video with Claude</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-subtle/60 px-5 py-2.5 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span className="inline-flex items-center gap-1">
              <kbd className="studio-kbd !h-[18px] !px-1 !text-[10px]">1-9, 0</kbd>
              <span>Launch</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="studio-kbd !h-[18px] !px-1 !text-[10px]">⇧ + Key</kbd>
              <span>Split View</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-mono">
            <kbd className="studio-kbd !h-[18px] !px-1 !text-[10px]">Esc</kbd>
            <span>Close</span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
