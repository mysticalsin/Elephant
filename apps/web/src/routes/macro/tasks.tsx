import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Columns2,
  GanttChart,
  Kanban,
  Link2,
  List,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  normalizeSplitRoute,
  useWorkspace,
} from '@/components/shell/WorkspaceContext';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { gtmV2Fetch } from '@/lib/gtm-v2';
import {
  useCreateMacroTask,
  useDeleteMacroTask,
  useMacroTasks,
  useUpdateMacroTask,
  type MacroTask,
  type MacroTaskPriority,
  type MacroTaskStatus,
} from '@/lib/macro-workspace';

type ViewMode = 'list' | 'kanban' | 'timeline';
type DueWindowFilter = 'all' | 'due_soon' | 'overdue';

interface TaskSavedViewFilters {
  assignee?: string | null;
  priority?: string | null;
  status?: string | null;
  due_window?: DueWindowFilter | null;
  layout?: ViewMode | null;
}

interface TaskSavedView {
  id: string;
  tenant_id: string;
  kind: 'tasks' | 'inbox' | 'docs';
  name: string;
  shared: boolean;
  owner_user_id: string;
  owner_email: string;
  owner_name: string;
  filters: TaskSavedViewFilters;
  resolved_assignee_email?: string | null;
  created_at: string;
  updated_at: string;
}

const BUILTIN_TASK_VIEWS = [
  {
    id: 'builtin_all',
    label: 'All Tasks',
    assignee: 'all',
    priority: 'all',
    dueWindow: 'all' as DueWindowFilter,
  },
  {
    id: 'builtin_me',
    label: 'Assigned to Me',
    assignee: 'me',
    priority: 'all',
    dueWindow: 'all' as DueWindowFilter,
  },
  {
    id: 'builtin_high',
    label: 'High Priority',
    assignee: 'all',
    priority: 'high_plus',
    dueWindow: 'all' as DueWindowFilter,
  },
  {
    id: 'builtin_due_soon',
    label: 'Due Soon',
    assignee: 'all',
    priority: 'all',
    dueWindow: 'due_soon' as DueWindowFilter,
  },
] as const;

const FOUNDERS = [
  { name: 'Tony Walteur', email: 'tony.walteur@gmail.com' },
  { name: 'Vincent Maquis', email: 'vincent.maquis@gmail.com' },
  { name: 'Yanez Sondagur', email: 'yanezsondagur@gmail.com' },
] as const;

const STATUS_COLUMNS: readonly { id: MacroTaskStatus; label: string }[] = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'done', label: 'Done' },
];

const PRIORITIES: readonly MacroTaskPriority[] = ['urgent', 'high', 'medium', 'low'];

function priorityBadgeClass(priority: MacroTaskPriority): string {
  switch (priority) {
    case 'urgent':
      return 'bg-eclaircie text-averse font-bold';
    case 'high':
      return 'bg-averse text-white dark:bg-pousse dark:text-averse font-semibold';
    case 'medium':
      return 'bg-pousse-soft text-averse font-medium';
    default:
      return 'bg-bruine text-ardoise dark:bg-muted dark:text-muted-foreground';
  }
}

function nextStatus(status: MacroTaskStatus): MacroTaskStatus {
  if (status === 'todo') return 'in_progress';
  if (status === 'in_progress') return 'done';
  return 'todo';
}

function formatSlotLabel(task: MacroTask): string | null {
  if (!task.scheduled_slot) return null;
  const start = new Date(task.scheduled_slot.start_time);
  if (Number.isNaN(start.getTime())) return null;
  const day = start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const time = start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${day} ${time} (${task.scheduled_slot.duration_minutes}m)`;
}

function todayDateInput(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseLocalIsoDate(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const parsed = new Date(year, month, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDueDateBadge(
  isoDate: string | null | undefined,
  status: MacroTaskStatus,
): { label: string; isOverdue: boolean; isToday: boolean } | null {
  if (!isoDate) return null;
  const due = parseLocalIsoDate(isoDate);
  if (!due) return { label: `Due ${isoDate}`, isOverdue: false, isToday: false };

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  const shortDate = due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  if (diffDays === 0) {
    return { label: 'Due Today', isOverdue: false, isToday: true };
  }
  if (diffDays === 1) {
    return { label: 'Due Tomorrow', isOverdue: false, isToday: false };
  }
  if (diffDays < 0 && status !== 'done') {
    return { label: `Overdue · ${shortDate}`, isOverdue: true, isToday: false };
  }
  const formatted =
    due.getFullYear() !== today.getFullYear()
      ? due.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      : shortDate;
  return { label: `Due ${formatted}`, isOverdue: false, isToday: false };
}

function formatTimelineHeading(dateKey: string): string {
  if (dateKey === 'Unscheduled') return 'Unscheduled';
  const parsed = parseLocalIsoDate(dateKey);
  if (!parsed) return dateKey;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((parsed.getTime() - today.getTime()) / 86_400_000);
  const label = parsed.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  if (diffDays === 0) return `Today · ${label}`;
  if (diffDays === 1) return `Tomorrow · ${label}`;
  return label;
}

export default function MacroTasksPage() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const { openSplit } = useWorkspace();

  useEffect(() => {
    if (!pathname.startsWith('/tasks')) return;
    const previous = document.title;
    document.title = 'Tasks · Elephant';
    return () => {
      document.title = previous;
    };
  }, [pathname]);

  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const tasksQuery = useMacroTasks();
  const createTask = useCreateMacroTask();
  const updateTask = useUpdateMacroTask();
  const deleteTask = useDeleteMacroTask();

  const savedViewsQueryKey = ['workspace-saved-views', 'tasks'] as const;
  const savedViewsQuery = useQuery({
    queryKey: savedViewsQueryKey,
    queryFn: ({ signal }) =>
      gtmV2Fetch<TaskSavedView[]>('/macro/saved-views?kind=tasks', { signal }),
    staleTime: 15_000,
  });

  const createSavedView = useMutation({
    mutationFn: (input: {
      name: string;
      kind: 'tasks';
      shared: boolean;
      filters: TaskSavedViewFilters;
    }) =>
      gtmV2Fetch<TaskSavedView>('/macro/saved-views', {
        method: 'POST',
        body: input,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: savedViewsQueryKey });
    },
  });

  const deleteSavedView = useMutation({
    mutationFn: (id: string) =>
      gtmV2Fetch<{ deleted: boolean; id: string }>(`/macro/saved-views/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: savedViewsQueryKey });
    },
  });

  const highlightedTaskId = params.get('task');
  const [view, setView] = useState<ViewMode>('kanban');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [dueWindowFilter, setDueWindowFilter] = useState<DueWindowFilter>('all');
  const [activeViewId, setActiveViewId] = useState<string>('builtin_all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Save Current View dialog state
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [saveViewName, setSaveViewName] = useState('');
  const [saveViewShared, setSaveViewShared] = useState(false);
  const [saveViewRelativeMe, setSaveViewRelativeMe] = useState(false);

  // Inline create form state
  const [newTitle, setNewTitle] = useState('');
  const [newAssigneeEmail, setNewAssigneeEmail] = useState<string>(FOUNDERS[0].email);
  const [newPriority, setNewPriority] = useState<MacroTaskPriority>('high');
  const [newDueDate, setNewDueDate] = useState<string>(todayDateInput());

  // Time-block modal state
  const [timeBlockTask, setTimeBlockTask] = useState<MacroTask | null>(null);
  const [slotDate, setSlotDate] = useState<string>(todayDateInput());
  const [slotTime, setSlotTime] = useState<string>('14:00');
  const [slotDuration, setSlotDuration] = useState<number>(45);

  const tasks = tasksQuery.data ?? [];
  const customSavedViews = savedViewsQuery.data ?? [];
  const viewerEmail = (me?.email ?? FOUNDERS[0].email).toLowerCase();

  function applyBuiltinView(builtin: (typeof BUILTIN_TASK_VIEWS)[number]) {
    setActiveViewId(builtin.id);
    setAssigneeFilter(builtin.assignee);
    setPriorityFilter(builtin.priority);
    setDueWindowFilter(builtin.dueWindow);
  }

  function applyCustomSavedView(sv: TaskSavedView) {
    setActiveViewId(sv.id);
    const nextAssignee = sv.filters.assignee ?? 'all';
    setAssigneeFilter(nextAssignee);
    setPriorityFilter(sv.filters.priority ?? 'all');
    setDueWindowFilter(sv.filters.due_window ?? 'all');
    if (
      sv.filters.layout === 'list' ||
      sv.filters.layout === 'kanban' ||
      sv.filters.layout === 'timeline'
    ) {
      setView(sv.filters.layout);
    }
  }

  function openSaveViewDialog() {
    setSaveViewName('');
    setSaveViewShared(false);
    setSaveViewRelativeMe(
      assigneeFilter === 'me' || assigneeFilter.toLowerCase() === viewerEmail,
    );
    setSaveViewOpen(true);
  }

  async function handleSaveCurrentView(event: FormEvent) {
    event.preventDefault();
    const trimmed = saveViewName.trim();
    if (!trimmed || createSavedView.isPending) return;
    try {
      const storedAssignee = saveViewRelativeMe ? 'me' : assigneeFilter;
      const created = await createSavedView.mutateAsync({
        name: trimmed,
        kind: 'tasks',
        shared: saveViewShared,
        filters: {
          assignee: storedAssignee,
          priority: priorityFilter,
          due_window: dueWindowFilter,
          layout: view,
        },
      });
      setActiveViewId(created.id);
      setSaveViewOpen(false);
      toast.success({
        title: 'Saved view created',
        description: created.shared
          ? `"${created.name}" is now shared with your workspace team.`
          : `"${created.name}" saved to your personal views.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not save view',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDeleteCustomView(sv: TaskSavedView) {
    try {
      await deleteSavedView.mutateAsync(sv.id);
      if (activeViewId === sv.id) {
        applyBuiltinView(BUILTIN_TASK_VIEWS[0]);
      }
      toast.success({ title: `Deleted "${sv.name}"` });
    } catch (err) {
      toast.error({
        title: 'Could not delete saved view',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const filteredTasks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return tasks.filter((task) => {
      if (assigneeFilter === 'me') {
        if (task.assignee_email.toLowerCase() !== viewerEmail) return false;
      } else if (assigneeFilter !== 'all') {
        if (task.assignee_email.toLowerCase() !== assigneeFilter.toLowerCase()) return false;
      }

      if (priorityFilter === 'high_plus') {
        if (task.priority !== 'urgent' && task.priority !== 'high') return false;
      } else if (priorityFilter !== 'all' && task.priority !== priorityFilter) {
        return false;
      }

      if (dueWindowFilter !== 'all') {
        if (task.status === 'done' || !task.due_date) return false;
        const due = parseLocalIsoDate(task.due_date);
        if (!due) return false;
        const diffDays = Math.round((due.getTime() - today.getTime()) / 86_400_000);
        if (dueWindowFilter === 'overdue' && diffDays >= 0) return false;
        if (dueWindowFilter === 'due_soon' && diffDays > 3) return false;
      }

      if (query) {
        const haystack = [
          task.title,
          task.description ?? '',
          task.assignee_name,
          task.source_ref?.label ?? '',
          task.priority,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [tasks, assigneeFilter, viewerEmail, priorityFilter, dueWindowFilter, searchQuery]);

  const counts = useMemo(() => {
    let todo = 0;
    let inProgress = 0;
    let done = 0;
    let timeBlocked = 0;
    for (const t of filteredTasks) {
      if (t.status === 'todo') todo += 1;
      else if (t.status === 'in_progress') inProgress += 1;
      else done += 1;
      if (t.scheduled_slot) timeBlocked += 1;
    }
    return { todo, inProgress, done, timeBlocked };
  }, [filteredTasks]);

  const timelineGroups = useMemo(() => {
    const groups = new Map<string, MacroTask[]>();
    for (const task of filteredTasks) {
      const key =
        task.scheduled_slot?.start_time.slice(0, 10) ?? task.due_date ?? 'Unscheduled';
      const list = groups.get(key) ?? [];
      list.push(task);
      groups.set(key, list);
    }
    return [...groups.entries()].sort(([a], [b]) => {
      if (a === 'Unscheduled') return 1;
      if (b === 'Unscheduled') return -1;
      return a.localeCompare(b);
    });
  }, [filteredTasks]);

  async function handleCreateTask(event: FormEvent) {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title || createTask.isPending) return;
    const founder = FOUNDERS.find((f) => f.email === newAssigneeEmail) ?? FOUNDERS[0];
    try {
      await createTask.mutateAsync({
        title,
        priority: newPriority,
        assignee_email: founder.email,
        assignee_name: founder.name,
        due_date: newDueDate || null,
      });
      setNewTitle('');
      toast.success({ title: 'Task added', description: `Assigned to ${founder.name}.` });
    } catch (err) {
      toast.error({
        title: 'Could not create task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleMoveStatus(task: MacroTask, status: MacroTaskStatus) {
    try {
      await updateTask.mutateAsync({ id: task.id, input: { status } });
    } catch (err) {
      toast.error({
        title: 'Could not update status',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSaveTimeBlock(event: FormEvent) {
    event.preventDefault();
    if (!timeBlockTask) return;
    const startIso = new Date(`${slotDate}T${slotTime}:00`).toISOString();
    const endIso = new Date(Date.parse(startIso) + slotDuration * 60_000).toISOString();
    try {
      await updateTask.mutateAsync({
        id: timeBlockTask.id,
        input: {
          scheduled_slot: {
            start_time: startIso,
            end_time: endIso,
            duration_minutes: slotDuration,
          },
          due_date: slotDate,
        },
      });
      toast.success({
        title: 'Time-blocked on Calendar',
        description: `"${timeBlockTask.title}" scheduled on ${slotDate} at ${slotTime}.`,
      });
      setTimeBlockTask(null);
    } catch (err) {
      toast.error({
        title: 'Could not schedule task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleClearTimeBlock(task: MacroTask) {
    try {
      await updateTask.mutateAsync({
        id: task.id,
        input: { scheduled_slot: null },
      });
      toast.success({ title: 'Removed calendar time-block' });
    } catch {
      toast.error({ title: 'Could not clear time-block' });
    }
  }

  function renderTaskCard(task: MacroTask, compact = false) {
    const slotLabel = formatSlotLabel(task);
    const dueBadge = formatDueDateBadge(task.due_date, task.status);
    const highlighted = highlightedTaskId === task.id;
    const colIdx = STATUS_COLUMNS.findIndex((c) => c.id === task.status);

    return (
      <article
        key={task.id}
        className={cn(
          'grid gap-2.5 rounded-xl border bg-card p-3.5 transition-all',
          highlighted
            ? 'border-pousse ring-2 ring-pousse/50'
            : 'border-border hover:border-averse/40',
        )}
      >
        <div className="flex items-start gap-2.5">
          <button
            type="button"
            onClick={() => void handleMoveStatus(task, nextStatus(task.status))}
            title="Cycle task status"
            aria-label={`Change status for ${task.title}`}
            className={cn(
              'mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors',
              task.status === 'done'
                ? 'border-pousse bg-pousse text-averse'
                : task.status === 'in_progress'
                  ? 'border-eclaircie bg-eclaircie-soft text-averse'
                  : 'border-border text-transparent hover:border-averse',
            )}
          >
            {task.status === 'done' ? (
              <Check className="size-3" aria-hidden="true" />
            ) : task.status === 'in_progress' ? (
              <Clock className="size-3" aria-hidden="true" />
            ) : (
              <Circle className="size-3" aria-hidden="true" />
            )}
          </button>

          <div className="min-w-0 flex-1 space-y-1">
            <p
              className={cn(
                'text-sm font-semibold leading-snug text-heading',
                task.status === 'done' && 'line-through opacity-65',
              )}
            >
              {task.title}
            </p>
            {!compact && task.description ? (
              <p className="line-clamp-2 text-xs text-ardoise dark:text-muted-foreground">
                {task.description}
              </p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => deleteTask.mutate(task.id)}
            aria-label={`Delete ${task.title}`}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ardoise opacity-60 transition-opacity hover:bg-danger-soft hover:text-danger hover:opacity-100"
          >
            <Trash2 className="size-3" aria-hidden="true" />
          </button>
        </div>

        {/* Metadata Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              'rounded-full px-2 py-0.5 font-mono text-[10px] uppercase',
              priorityBadgeClass(task.priority),
            )}
          >
            {task.priority}
          </span>
          <span className="rounded-full bg-bruine px-2 py-0.5 text-[11px] font-medium text-averse dark:bg-muted dark:text-foreground">
            {task.assignee_name}
          </span>
          {dueBadge ? (
            <span
              title={task.due_date ?? undefined}
              className={cn(
                'font-mono text-[10px]',
                dueBadge.isOverdue
                  ? 'rounded-full border border-eclaircie/50 bg-warning-soft px-2 py-0.5 font-semibold text-warning-text'
                  : dueBadge.isToday
                    ? 'rounded-full bg-pousse-soft/80 px-2 py-0.5 font-semibold text-averse dark:bg-pousse/20 dark:text-pousse'
                    : 'text-ardoise dark:text-muted-foreground',
              )}
            >
              {dueBadge.label}
            </span>
          ) : null}
          {slotLabel ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-eclaircie-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-averse">
              <CalendarClock className="size-3" aria-hidden="true" />
              <span>{slotLabel}</span>
            </span>
          ) : null}
        </div>

        {/* Origin Source Link & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {task.source_ref ? (
              <div className="inline-flex items-center gap-1 rounded-full border border-border bg-bruine/55 px-2 py-0.5 text-[11px] font-medium text-heading dark:bg-muted">
                <Link2 className="size-3 text-ardoise" aria-hidden="true" />
                <Link to={task.source_ref.href} className="hover:underline">
                  {task.source_ref.label}
                </Link>
                  <button
                    type="button"
                    onClick={() => openSplit(normalizeSplitRoute(task.source_ref!.href))}
                    title="Open source in Split View"
                    className="ml-0.5 text-ardoise hover:text-heading"
                  >
                    <Columns2 className="size-2.5" aria-hidden="true" />
                  </button>
                </div>
              ) : null}
            </div>

            <div className="flex items-center gap-1">
              {colIdx > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleMoveStatus(task, STATUS_COLUMNS[colIdx - 1]!.id)}
                  title={`Move to ${STATUS_COLUMNS[colIdx - 1]!.label}`}
                  aria-label={`Move ${task.title} back`}
                  className="inline-flex size-6 items-center justify-center rounded-md border border-border text-ardoise hover:bg-accent hover:text-heading"
                >
                  <ArrowLeft className="size-3" aria-hidden="true" />
                </button>
              ) : null}
              {colIdx < STATUS_COLUMNS.length - 1 ? (
                <button
                  type="button"
                  onClick={() => void handleMoveStatus(task, STATUS_COLUMNS[colIdx + 1]!.id)}
                  title={`Move to ${STATUS_COLUMNS[colIdx + 1]!.label}`}
                  aria-label={`Advance ${task.title}`}
                  className="inline-flex size-6 items-center justify-center rounded-md border border-border text-ardoise hover:bg-accent hover:text-heading"
                >
                  <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setTimeBlockTask(task);
                  setSlotDate(task.due_date || todayDateInput());
                }}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-bruine/60 px-2.5 text-[11px] font-semibold text-averse transition-colors hover:border-pousse hover:bg-pousse dark:bg-muted dark:text-foreground dark:hover:text-averse"
              >
                <CalendarClock className="size-3" aria-hidden="true" />
                <span>{slotLabel ? 'Reschedule' : 'Time-block'}</span>
              </button>
              {slotLabel ? (
                <button
                  type="button"
                  onClick={() => void handleClearTimeBlock(task)}
                  className="text-[10px] font-medium text-ardoise hover:underline"
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>
      </article>
    );
  }

  return (
    <div className="grid gap-5">
      {/* Header & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-heading">Tasks</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-border bg-card p-0.5">
            {(
              [
                { id: 'list', label: 'List', icon: List },
                { id: 'kanban', label: 'Kanban', icon: Kanban },
                { id: 'timeline', label: 'Timeline', icon: GanttChart },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                  view === id
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'text-ardoise hover:text-heading dark:text-muted-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => openSplit('/calendar')}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Columns2 className="size-3.5 text-ardoise dark:text-pousse" aria-hidden="true" />
            <span>Split Calendar</span>
          </button>
        </div>
      </div>

      {/* Saved Views Strip */}
      <div
        aria-label="Saved task views"
        className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-border bg-bruine/40 px-3.5 py-2.5 dark:bg-averse-deep/50"
      >
        <span className="mr-1 inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
          <Bookmark className="size-3" aria-hidden="true" />
          <span>Views</span>
        </span>

        {BUILTIN_TASK_VIEWS.map((builtin) => {
          const active = activeViewId === builtin.id;
          return (
            <button
              key={builtin.id}
              type="button"
              onClick={() => applyBuiltinView(builtin)}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                active
                  ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                  : 'border border-border bg-card text-foreground hover:border-averse/40',
              )}
            >
              <span>{builtin.label}</span>
            </button>
          );
        })}

        {customSavedViews.map((sv) => {
          const active = activeViewId === sv.id;
          const canDelete =
            sv.owner_email.toLowerCase() === viewerEmail || me?.role === 'admin';
          return (
            <div
              key={sv.id}
              className={cn(
                'inline-flex h-7 items-center overflow-hidden rounded-full border transition-colors',
                active
                  ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                  : 'border-border bg-card text-foreground hover:border-averse/40',
              )}
            >
              <button
                type="button"
                onClick={() => applyCustomSavedView(sv)}
                title={
                  sv.filters.assignee === 'me'
                    ? `Matches whoever opens this view (${sv.resolved_assignee_email ?? viewerEmail})`
                    : `Saved by ${sv.owner_name}`
                }
                className="inline-flex h-full items-center gap-1.5 px-3 text-xs font-semibold"
              >
                {sv.shared ? (
                  <Users className="size-3 shrink-0 opacity-80" aria-hidden="true" />
                ) : null}
                <span className="max-w-[140px] truncate">{sv.name}</span>
              </button>
              {canDelete ? (
                <button
                  type="button"
                  disabled={deleteSavedView.isPending}
                  onClick={() => void handleDeleteCustomView(sv)}
                  aria-label={`Delete saved view ${sv.name}`}
                  title="Delete saved view"
                  className={cn(
                    'inline-flex h-full items-center justify-center pr-2 pl-0.5 opacity-70 transition-opacity hover:opacity-100',
                    active ? 'text-current' : 'text-ardoise hover:text-danger',
                  )}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          );
        })}

        <button
          type="button"
          onClick={openSaveViewDialog}
          className="ml-auto inline-flex h-7 items-center gap-1 rounded-full border border-dashed border-averse/45 bg-pousse-soft/75 px-3 text-xs font-semibold text-averse transition-colors hover:bg-pousse dark:border-pousse/50 dark:bg-pousse/20 dark:text-pousse dark:hover:bg-pousse dark:hover:text-averse"
        >
          <BookmarkPlus className="size-3.5" aria-hidden="true" />
          <span>+ Save Current View</span>
        </button>
      </div>

      {/* Summary & Filters + Inline Add Bar */}
      <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-card">
        <form onSubmit={(e) => void handleCreateTask(e)} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Add a founder action (e.g. Send Qonto mutual NDA via Elephant Sign)..."
            aria-label="New task title"
            className="h-9 min-w-[14rem] flex-1 rounded-xl border border-border bg-bruine/40 px-3 text-sm text-foreground placeholder:text-ardoise focus:border-averse focus:bg-card focus:outline-none dark:bg-muted/40"
          />
          <select
            value={newAssigneeEmail}
            onChange={(e) => setNewAssigneeEmail(e.target.value)}
            aria-label="Task assignee"
            className="h-9 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground"
          >
            {FOUNDERS.map((f) => (
              <option key={f.email} value={f.email}>
                {f.name}
              </option>
            ))}
          </select>
          <select
            value={newPriority}
            onChange={(e) => setNewPriority(e.target.value as MacroTaskPriority)}
            aria-label="Task priority"
            className="h-9 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground"
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                Priority: {p}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={newDueDate}
            onChange={(e) => setNewDueDate(e.target.value)}
            aria-label="Due date"
            className="h-9 rounded-xl border border-border bg-card px-2.5 font-mono text-xs text-foreground"
          />
          <button
            type="submit"
            disabled={!newTitle.trim() || createTask.isPending}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-pousse px-4 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:cursor-not-allowed disabled:border disabled:border-border disabled:bg-bruine disabled:text-ardoise disabled:opacity-100 dark:disabled:bg-muted dark:disabled:text-muted-foreground"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add Task</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-ardoise dark:text-muted-foreground">
              Owner:
            </span>
            <button
              type="button"
              onClick={() => {
                setAssigneeFilter('all');
                setActiveViewId('custom');
              }}
              className={cn(
                'rounded-full px-2.5 py-1 text-xs font-medium',
                assigneeFilter === 'all'
                  ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                  : 'bg-bruine/60 text-foreground hover:bg-bruine dark:bg-muted',
              )}
            >
              All
            </button>
            <button
              type="button"
              title={`Matches whoever opens this view (${viewerEmail})`}
              onClick={() => {
                setAssigneeFilter('me');
                setActiveViewId('builtin_me');
              }}
              className={cn(
                'rounded-full px-2.5 py-1 text-xs font-medium',
                assigneeFilter === 'me'
                  ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                  : 'bg-bruine/60 text-foreground hover:bg-bruine dark:bg-muted',
              )}
            >
              Me
            </button>
            {FOUNDERS.map((f) => (
              <button
                key={f.email}
                type="button"
                onClick={() => {
                  setAssigneeFilter(f.email);
                  setActiveViewId('custom');
                }}
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-medium',
                  assigneeFilter === f.email
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'bg-bruine/60 text-foreground hover:bg-bruine dark:bg-muted',
                )}
              >
                {f.name.split(' ')[0]}
              </button>
            ))}
            <select
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setActiveViewId('custom');
              }}
              aria-label="Filter by priority"
              className="ml-1 h-7 rounded-full border border-border bg-card px-2.5 text-xs text-foreground"
            >
              <option value="all">All priorities</option>
              <option value="high_plus">High &amp; Urgent</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              value={dueWindowFilter}
              onChange={(e) => {
                setDueWindowFilter(e.target.value as DueWindowFilter);
                setActiveViewId('custom');
              }}
              aria-label="Filter by due window"
              className="h-7 rounded-full border border-border bg-card px-2.5 text-xs text-foreground"
            >
              <option value="all">Any due date</option>
              <option value="due_soon">Due soon (3d)</option>
              <option value="overdue">Overdue only</option>
            </select>
            <div className="relative ml-1 flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3 text-ardoise dark:text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tasks..."
                aria-label="Search tasks"
                className="h-7 w-44 rounded-full border border-border bg-bruine/40 pl-7 pr-6 text-xs text-foreground placeholder:text-ardoise focus:border-averse focus:bg-card focus:outline-none sm:w-52 dark:bg-muted/40 dark:placeholder:text-muted-foreground"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear task search"
                  className="absolute right-1.5 inline-flex size-4 items-center justify-center rounded-full text-ardoise hover:text-heading"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-3 font-mono text-[11px] text-ardoise dark:text-muted-foreground">
            <span>{counts.todo} To Do</span>
            <span>{counts.inProgress} In Progress</span>
            <span>{counts.done} Done</span>
            <span className="font-semibold text-heading">{counts.timeBlocked} Time-blocked</span>
          </div>
        </div>
      </div>

      {/* Main Tasks Views */}
      {tasksQuery.isLoading ? (
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-64 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : view === 'kanban' ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {STATUS_COLUMNS.map((col) => {
            const colTasks = filteredTasks.filter((t) => t.status === col.id);
            return (
              <section
                key={col.id}
                aria-label={col.label}
                className="flex flex-col gap-3 rounded-2xl border border-border bg-bruine/40 p-3.5 dark:bg-averse-deep/50"
              >
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'size-2 rounded-full',
                        col.id === 'done'
                          ? 'bg-pousse'
                          : col.id === 'in_progress'
                            ? 'bg-eclaircie'
                            : 'bg-ardoise',
                      )}
                      aria-hidden="true"
                    />
                    <h2 className="font-display text-sm font-bold text-heading">{col.label}</h2>
                  </div>
                  <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-ardoise">
                    {colTasks.length}
                  </span>
                </div>
                <div className="grid gap-2.5">
                  {colTasks.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-ardoise dark:text-muted-foreground">
                      No tasks in {col.label}
                    </p>
                  ) : (
                    colTasks.map((task) => renderTaskCard(task, true))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : view === 'list' ? (
        filteredTasks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-xs text-ardoise dark:text-muted-foreground">
            No matching tasks found. Clear filters or search to view all tasks.
          </div>
        ) : (
          <div className="grid gap-5">
            {STATUS_COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.id);
              if (colTasks.length === 0) return null;
              return (
                <section key={col.id} className="grid gap-2.5">
                  <div className="flex items-center gap-2 px-1">
                    <CheckCircle2 className="size-4 text-ardoise" aria-hidden="true" />
                    <h2 className="font-display text-sm font-bold text-heading">{col.label}</h2>
                    <span className="font-mono text-xs text-ardoise">({colTasks.length})</span>
                  </div>
                  <div className="grid gap-2">
                    {colTasks.map((task) => renderTaskCard(task, false))}
                  </div>
                </section>
              );
            })}
          </div>
        )
      ) : timelineGroups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-xs text-ardoise dark:text-muted-foreground">
          No matching tasks found. Clear filters or search to view all tasks.
        </div>
      ) : (
        <div className="grid gap-4">
          {timelineGroups.map(([dateKey, groupTasks]) => (
            <section
              key={dateKey}
              className="rounded-2xl border border-border bg-card p-4 shadow-xs"
            >
              <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
                <h2 className="font-mono text-xs font-bold uppercase tracking-[0.12em] text-heading">
                  {formatTimelineHeading(dateKey)}
                </h2>
                <span className="font-mono text-[11px] text-ardoise dark:text-muted-foreground">
                  {groupTasks.length} {groupTasks.length === 1 ? 'task' : 'tasks'}
                </span>
              </div>
              <div className="grid gap-2.5 md:grid-cols-2">
                {groupTasks.map((task) => renderTaskCard(task, false))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Time-block on Calendar Dialog */}
      <Dialog open={Boolean(timeBlockTask)} onOpenChange={(open) => !open && setTimeBlockTask(null)}>
        <DialogContent className="max-w-md rounded-2xl border border-border bg-card p-6">
          <DialogTitle className="font-display text-lg font-bold text-heading">
            Time-block on Calendar
          </DialogTitle>
          <DialogDescription className="text-xs text-ardoise dark:text-muted-foreground">
            Reserve a focus block for &ldquo;{timeBlockTask?.title}&rdquo; directly on the shared Elephant Calendar.
          </DialogDescription>
          <form onSubmit={(e) => void handleSaveTimeBlock(e)} className="mt-4 grid gap-3.5">
            <label className="grid gap-1 text-xs font-medium text-heading">
              <span>Date</span>
              <input
                type="date"
                required
                value={slotDate}
                onChange={(e) => setSlotDate(e.target.value)}
                className="h-9 rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Start time</span>
                <input
                  type="time"
                  required
                  value={slotTime}
                  onChange={(e) => setSlotTime(e.target.value)}
                  className="h-9 rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Duration</span>
                <select
                  value={slotDuration}
                  onChange={(e) => setSlotDuration(Number(e.target.value))}
                  className="h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
                >
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                  <option value={60}>60 minutes</option>
                  <option value={90}>90 minutes</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTimeBlockTask(null)}
                className="h-9 rounded-full border border-border px-4 text-xs font-medium text-foreground hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updateTask.isPending}
                className="h-9 rounded-full bg-pousse px-5 text-xs font-semibold text-averse hover:bg-pousse/90 disabled:opacity-50"
              >
                Save Time-Block
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Save Current View Dialog */}
      <Dialog open={saveViewOpen} onOpenChange={setSaveViewOpen}>
        <DialogContent className="max-w-md rounded-2xl border border-border bg-card p-6">
          <DialogTitle className="font-display text-lg font-bold text-heading">
            Save Current View
          </DialogTitle>
          <DialogDescription className="text-xs text-ardoise dark:text-muted-foreground">
            Store your active owner, priority, due window, and layout ({view}) as a reusable view.
            Opening a saved view always queries live tasks.
          </DialogDescription>
          <form onSubmit={(e) => void handleSaveCurrentView(e)} className="mt-4 grid gap-3.5">
            <label className="grid gap-1 text-xs font-medium text-heading">
              <span>View name</span>
              <input
                type="text"
                required
                autoFocus
                maxLength={80}
                value={saveViewName}
                onChange={(e) => setSaveViewName(e.target.value)}
                placeholder="e.g. Q2 Closing Sprints"
                className="h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground focus:border-averse focus:outline-none"
              />
            </label>

            <div className="grid gap-1.5 rounded-xl border border-border bg-bruine/40 p-3 text-xs dark:bg-muted/40">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ardoise dark:text-muted-foreground">
                Captured Filters
              </p>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-heading">
                <span className="rounded-full bg-card px-2 py-0.5">
                  Owner: {saveViewRelativeMe ? 'Me (viewer-relative)' : assigneeFilter}
                </span>
                <span className="rounded-full bg-card px-2 py-0.5">
                  Priority: {priorityFilter === 'high_plus' ? 'High & Urgent' : priorityFilter}
                </span>
                <span className="rounded-full bg-card px-2 py-0.5">
                  Due: {dueWindowFilter}
                </span>
                <span className="rounded-full bg-card px-2 py-0.5">Layout: {view}</span>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={saveViewRelativeMe}
                onChange={(e) => setSaveViewRelativeMe(e.target.checked)}
                className="mt-0.5 size-4 accent-averse"
              />
              <span>
                <strong className="block font-semibold text-heading">
                  Use viewer-relative &ldquo;Me&rdquo; assignee
                </strong>
                <span className="text-[11px] text-ardoise dark:text-muted-foreground">
                  Matches whoever opens this saved view instead of fixing one person.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={saveViewShared}
                onChange={(e) => setSaveViewShared(e.target.checked)}
                className="mt-0.5 size-4 accent-averse"
              />
              <span>
                <strong className="block font-semibold text-heading">Share with team</strong>
                <span className="text-[11px] text-ardoise dark:text-muted-foreground">
                  Teammates can open this filter definition; only you can delete it.
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSaveViewOpen(false)}
                className="h-9 rounded-full border border-border px-4 text-xs font-medium text-foreground hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!saveViewName.trim() || createSavedView.isPending}
                className="h-9 rounded-full bg-pousse px-5 text-xs font-semibold text-averse hover:bg-pousse/90 disabled:opacity-50"
              >
                {createSavedView.isPending ? 'Saving...' : 'Save View'}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
