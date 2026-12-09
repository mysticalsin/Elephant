import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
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
  Table2,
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

type ViewMode = 'list' | 'kanban' | 'table' | 'timeline';
type DueWindowFilter = 'all' | 'due_soon' | 'overdue';
type StatusFilter = 'all' | 'open' | 'in_progress' | 'done';
type TableSortField = 'title' | 'status' | 'priority' | 'assignee' | 'due_date';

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

const PRIORITY_RANK: Record<MacroTaskPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const STATUS_RANK: Record<MacroTaskStatus, number> = {
  in_progress: 0,
  todo: 1,
  done: 2,
};

function statusMeta(status: MacroTaskStatus): { label: string; dotClass: string } {
  switch (status) {
    case 'done':
      return { label: 'Done', dotClass: 'bg-[var(--studio-green)]' };
    case 'in_progress':
      return { label: 'In Progress', dotClass: 'bg-[var(--studio-amber)]' };
    default:
      return { label: 'To Do', dotClass: 'bg-[var(--studio-gray)]' };
  }
}

function priorityMeta(priority: MacroTaskPriority): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (priority) {
    case 'urgent':
      return {
        label: 'Urgent',
        dotClass: 'bg-[var(--studio-red)]',
        pillClass: 'border-danger/35 bg-danger-soft/70 text-danger',
      };
    case 'high':
      return {
        label: 'High',
        dotClass: 'bg-[var(--studio-orange)]',
        pillClass: 'border-eclaircie/50 bg-warning-soft/75 text-warning-text',
      };
    case 'medium':
      return {
        label: 'Medium',
        dotClass: 'bg-[var(--studio-teal)]',
        pillClass: 'border-border bg-card text-foreground',
      };
    default:
      return {
        label: 'Low',
        dotClass: 'bg-[var(--studio-gray)]',
        pillClass: 'border-border bg-surface-subtle text-muted-foreground',
      };
  }
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${(parts[0] ?? '')[0] ?? ''}${(parts[parts.length - 1] ?? '')[0] ?? ''}`.toUpperCase();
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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dueWindowFilter, setDueWindowFilter] = useState<DueWindowFilter>('all');
  const [activeViewId, setActiveViewId] = useState<string>('builtin_all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [tableSort, setTableSort] = useState<{
    field: TableSortField;
    dir: 'asc' | 'desc';
  } | null>(null);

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
    setStatusFilter('all');
    setDueWindowFilter(builtin.dueWindow);
  }

  function applyCustomSavedView(sv: TaskSavedView) {
    setActiveViewId(sv.id);
    const nextAssignee = sv.filters.assignee ?? 'all';
    setAssigneeFilter(nextAssignee);
    setPriorityFilter(sv.filters.priority ?? 'all');
    const savedStatus = sv.filters.status;
    if (
      savedStatus === 'open' ||
      savedStatus === 'in_progress' ||
      savedStatus === 'done' ||
      savedStatus === 'all'
    ) {
      setStatusFilter(savedStatus);
    } else {
      setStatusFilter('all');
    }
    setDueWindowFilter(sv.filters.due_window ?? 'all');
    if (
      sv.filters.layout === 'list' ||
      sv.filters.layout === 'kanban' ||
      sv.filters.layout === 'table' ||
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
          status: statusFilter,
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

  const workspaceStats = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let todo = 0;
    let inProgress = 0;
    let done = 0;
    let overdue = 0;
    let openMine = 0;
    let timeBlocked = 0;

    for (const t of tasks) {
      if (t.status === 'todo') todo += 1;
      else if (t.status === 'in_progress') inProgress += 1;
      else done += 1;

      if (t.status !== 'done') {
        if (t.assignee_email.toLowerCase() === viewerEmail) openMine += 1;
        if (t.due_date) {
          const due = parseLocalIsoDate(t.due_date);
          if (due) {
            const diffDays = Math.round((due.getTime() - today.getTime()) / 86_400_000);
            if (diffDays < 0) overdue += 1;
          }
        }
      }
      if (t.scheduled_slot) timeBlocked += 1;
    }

    const open = todo + inProgress;
    const total = tasks.length;
    const completionPct = total > 0 ? Math.round((done / total) * 100) : 0;

    return { todo, inProgress, done, open, overdue, openMine, timeBlocked, total, completionPct };
  }, [tasks, viewerEmail]);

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

      if (statusFilter === 'open') {
        if (task.status === 'done') return false;
      } else if (statusFilter === 'in_progress') {
        if (task.status !== 'in_progress') return false;
      } else if (statusFilter === 'done') {
        if (task.status !== 'done') return false;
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
  }, [tasks, assigneeFilter, viewerEmail, priorityFilter, statusFilter, dueWindowFilter, searchQuery]);

  const sortedTableTasks = useMemo(() => {
    if (!tableSort) return filteredTasks;
    const { field, dir } = tableSort;
    const mult = dir === 'asc' ? 1 : -1;
    return [...filteredTasks].sort((a, b) => {
      switch (field) {
        case 'title':
          return a.title.localeCompare(b.title) * mult;
        case 'status':
          return (STATUS_RANK[a.status] - STATUS_RANK[b.status]) * mult;
        case 'priority':
          return (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) * mult;
        case 'assignee':
          return a.assignee_name.localeCompare(b.assignee_name) * mult;
        case 'due_date': {
          const da = a.due_date ?? '9999-12-31';
          const db = b.due_date ?? '9999-12-31';
          return da.localeCompare(db) * mult;
        }
      }
    });
  }, [filteredTasks, tableSort]);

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

  function toggleTableSort(field: TableSortField) {
    setTableSort((prev) => {
      if (!prev || prev.field !== field) return { field, dir: 'asc' };
      if (prev.dir === 'asc') return { field, dir: 'desc' };
      return null;
    });
  }

  function handleStatTileClick(kind: 'open' | 'in_progress' | 'done' | 'overdue') {
    setActiveViewId('custom');
    if (kind === 'overdue') {
      const nextOverdue = dueWindowFilter === 'overdue' ? 'all' : 'overdue';
      setDueWindowFilter(nextOverdue);
      setStatusFilter('all');
      return;
    }
    setDueWindowFilter('all');
    setStatusFilter((prev) => (prev === kind ? 'all' : kind));
  }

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

  async function handleChangePriority(task: MacroTask, priority: MacroTaskPriority) {
    try {
      await updateTask.mutateAsync({ id: task.id, input: { priority } });
    } catch (err) {
      toast.error({
        title: 'Could not update priority',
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
    const prio = priorityMeta(task.priority);

    return (
      <article
        key={task.id}
        className={cn(
          'grid gap-2 rounded-[8px] border bg-card p-3 shadow-card transition-colors',
          highlighted
            ? 'border-primary ring-2 ring-primary/25'
            : 'border-border hover:border-border-strong',
        )}
      >
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={() => void handleMoveStatus(task, nextStatus(task.status))}
            title="Cycle task status"
            aria-label={`Change status for ${task.title}`}
            className={cn(
              'mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
              task.status === 'done'
                ? 'border-[var(--studio-green)] bg-[var(--studio-green)] text-white'
                : task.status === 'in_progress'
                  ? 'border-[var(--studio-amber)] bg-warning-soft text-[var(--studio-amber)]'
                  : 'border-border-strong text-transparent hover:border-primary',
            )}
          >
            {task.status === 'done' ? (
              <Check className="size-2.5" aria-hidden="true" />
            ) : task.status === 'in_progress' ? (
              <Clock className="size-2.5" aria-hidden="true" />
            ) : (
              <Circle className="size-2.5" aria-hidden="true" />
            )}
          </button>

          <div className="min-w-0 flex-1 space-y-1">
            <p
              className={cn(
                'text-[13px] font-medium leading-snug text-heading',
                task.status === 'done' && 'line-through opacity-60',
              )}
            >
              {task.title}
            </p>
            {!compact && task.description ? (
              <p className="line-clamp-2 text-xs text-muted-foreground">{task.description}</p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => deleteTask.mutate(task.id)}
            aria-label={`Delete ${task.title}`}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground opacity-60 transition-opacity hover:bg-danger-soft hover:text-danger hover:opacity-100"
          >
            <Trash2 className="size-3" aria-hidden="true" />
          </button>
        </div>

        {/* Hairline Metadata Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn('studio-pill', prio.pillClass)}>
            <span className={cn('studio-pill-dot', prio.dotClass)} aria-hidden="true" />
            <span>{prio.label}</span>
          </span>
          <span className="studio-pill">
            <span className="inline-flex size-3.5 items-center justify-center rounded-full bg-surface-subtle font-mono text-[8.5px] font-semibold text-heading">
              {initialsFor(task.assignee_name)}
            </span>
            <span>{task.assignee_name.split(' ')[0]}</span>
          </span>
          {dueBadge ? (
            <span
              title={task.due_date ?? undefined}
              className={cn(
                'font-mono text-[11px] tabular-nums',
                dueBadge.isOverdue
                  ? 'studio-pill border-danger/35 bg-danger-soft/60 text-danger'
                  : dueBadge.isToday
                    ? 'studio-pill border-eclaircie/50 bg-warning-soft/75 text-warning-text'
                    : 'text-muted-foreground',
              )}
            >
              {dueBadge.label}
            </span>
          ) : null}
          {slotLabel ? (
            <span className="studio-pill border-primary/25 bg-success-soft/60 text-success-text">
              <CalendarClock className="size-3" aria-hidden="true" />
              <span className="font-mono text-[10.5px] tabular-nums">{slotLabel}</span>
            </span>
          ) : null}
        </div>

        {/* Origin Source Link & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {task.source_ref ? (
              <div className="studio-pill max-w-[190px]">
                <Link2 className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <Link to={task.source_ref.href} className="truncate hover:underline">
                  {task.source_ref.label}
                </Link>
                <button
                  type="button"
                  onClick={() => openSplit(normalizeSplitRoute(task.source_ref!.href))}
                  title="Open source in Split View"
                  aria-label={`Open ${task.source_ref.label} in Split View`}
                  className="ml-0.5 shrink-0 text-muted-foreground hover:text-heading"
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
                className="inline-flex size-6 items-center justify-center rounded-[6px] border border-border text-muted-foreground hover:bg-surface-subtle hover:text-heading"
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
                className="inline-flex size-6 items-center justify-center rounded-[6px] border border-border text-muted-foreground hover:bg-surface-subtle hover:text-heading"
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
              className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle"
            >
              <CalendarClock className="size-3 text-muted-foreground" aria-hidden="true" />
              <span>{slotLabel ? 'Reschedule' : 'Time-block'}</span>
            </button>
            {slotLabel ? (
              <button
                type="button"
                onClick={() => void handleClearTimeBlock(task)}
                className="rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:bg-surface-subtle hover:text-heading"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>
      </article>
    );
  }

  function renderHairlineTaskRow(task: MacroTask) {
    const slotLabel = formatSlotLabel(task);
    const dueBadge = formatDueDateBadge(task.due_date, task.status);
    const highlighted = highlightedTaskId === task.id;
    const colIdx = STATUS_COLUMNS.findIndex((c) => c.id === task.status);
    const prio = priorityMeta(task.priority);
    const st = statusMeta(task.status);

    return (
      <div
        key={task.id}
        className={cn(
          'studio-row group min-h-[var(--row-h)] flex-wrap justify-between gap-x-3 gap-y-2 border-t border-divider px-3.5 py-2 first:border-t-0 sm:flex-nowrap',
          highlighted && 'bg-primary/5 ring-1 ring-inset ring-primary/30',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleMoveStatus(task, nextStatus(task.status))}
            title="Cycle task status"
            aria-label={`Change status for ${task.title}`}
            className={cn(
              'inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
              task.status === 'done'
                ? 'border-[var(--studio-green)] bg-[var(--studio-green)] text-white'
                : task.status === 'in_progress'
                  ? 'border-[var(--studio-amber)] bg-warning-soft text-[var(--studio-amber)]'
                  : 'border-border-strong text-transparent hover:border-primary',
            )}
          >
            {task.status === 'done' ? (
              <Check className="size-2.5" aria-hidden="true" />
            ) : task.status === 'in_progress' ? (
              <Clock className="size-2.5" aria-hidden="true" />
            ) : (
              <Circle className="size-2.5" aria-hidden="true" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p
                className={cn(
                  'truncate text-[13px] font-medium text-heading',
                  task.status === 'done' && 'line-through opacity-60',
                )}
              >
                {task.title}
              </p>
              {slotLabel ? (
                <span className="studio-pill border-primary/25 bg-success-soft/60 text-success-text">
                  <CalendarClock className="size-3" aria-hidden="true" />
                  <span className="font-mono text-[10.5px] tabular-nums">{slotLabel}</span>
                </span>
              ) : null}
            </div>
            {task.description ? (
              <p className="truncate text-[11.5px] text-muted-foreground">{task.description}</p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {task.source_ref ? (
            <div className="studio-pill max-w-[160px]">
              <Link2 className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Link to={task.source_ref.href} className="truncate hover:underline">
                {task.source_ref.label}
              </Link>
              <button
                type="button"
                onClick={() => openSplit(normalizeSplitRoute(task.source_ref!.href))}
                title="Open source in Split View"
                aria-label={`Open ${task.source_ref.label} in Split View`}
                className="ml-0.5 shrink-0 text-muted-foreground hover:text-heading"
              >
                <Columns2 className="size-2.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <span className="studio-pill">
            <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
            <span>{st.label}</span>
          </span>

          <span className={cn('studio-pill', prio.pillClass)}>
            <span className={cn('studio-pill-dot', prio.dotClass)} aria-hidden="true" />
            <span>{prio.label}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="inline-flex size-5 items-center justify-center rounded-full border border-border bg-surface-subtle font-mono text-[9.5px] font-semibold text-heading">
              {initialsFor(task.assignee_name)}
            </span>
            <span className="hidden md:inline">{task.assignee_name.split(' ')[0]}</span>
          </span>

          <span
            title={task.due_date ?? undefined}
            className={cn(
              'min-w-[78px] text-right font-mono text-[11.5px] tabular-nums',
              dueBadge?.isOverdue
                ? 'font-medium text-[var(--studio-red)]'
                : dueBadge?.isToday
                  ? 'font-medium text-[var(--studio-amber)]'
                  : 'text-muted-foreground',
            )}
          >
            {dueBadge ? dueBadge.label : '-'}
          </span>

          <div className="flex items-center gap-1">
            {colIdx > 0 ? (
              <button
                type="button"
                onClick={() => void handleMoveStatus(task, STATUS_COLUMNS[colIdx - 1]!.id)}
                title={`Move to ${STATUS_COLUMNS[colIdx - 1]!.label}`}
                aria-label={`Move ${task.title} back`}
                className="inline-flex size-6 items-center justify-center rounded-[6px] border border-border text-muted-foreground hover:bg-card hover:text-heading"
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
                className="inline-flex size-6 items-center justify-center rounded-[6px] border border-border text-muted-foreground hover:bg-card hover:text-heading"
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
              title={slotLabel ? 'Reschedule calendar time-block' : 'Time-block on calendar'}
              className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle"
            >
              <CalendarClock className="size-3 text-muted-foreground" aria-hidden="true" />
              <span className="hidden xl:inline">{slotLabel ? 'Reschedule' : 'Schedule'}</span>
            </button>
            {slotLabel ? (
              <button
                type="button"
                onClick={() => void handleClearTimeBlock(task)}
                className="rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:bg-card hover:text-heading"
              >
                Clear
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => deleteTask.mutate(task.id)}
              aria-label={`Delete ${task.title}`}
              className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted-foreground opacity-70 transition-opacity hover:bg-danger-soft hover:text-danger hover:opacity-100"
            >
              <Trash2 className="size-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  function renderSortableHeader(field: TableSortField, label: string, sticky = false) {
    const active = tableSort?.field === field;
    return (
      <th
        scope="col"
        className={cn(
          'sticky top-0 z-10 bg-surface-subtle',
          sticky && 'left-0 z-20 border-r border-divider',
        )}
      >
        <button
          type="button"
          onClick={() => toggleTableSort(field)}
          className={cn(
            'inline-flex items-center gap-1 text-left font-medium transition-colors hover:text-heading',
            active && 'text-heading',
          )}
        >
          <span>{label}</span>
          <ArrowUpDown
            className={cn('size-3', active ? 'text-primary' : 'opacity-45')}
            aria-hidden="true"
          />
        </button>
      </th>
    );
  }

  const hasActiveFilters =
    statusFilter !== 'all' ||
    assigneeFilter !== 'all' ||
    priorityFilter !== 'all' ||
    dueWindowFilter !== 'all' ||
    searchQuery.trim().length > 0;

  return (
    <div className="grid gap-4 pb-8">
      {/* Header & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] text-heading">
            Tasks
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="studio-seg" role="tablist" aria-label="Task view mode">
            {(
              [
                { id: 'list', label: 'List', icon: List },
                { id: 'kanban', label: 'Board', icon: Kanban },
                { id: 'table', label: 'Table', icon: Table2 },
                { id: 'timeline', label: 'Timeline', icon: GanttChart },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                data-active={view === id ? 'true' : 'false'}
                onClick={() => setView(id)}
                className="studio-seg-btn"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => openSplit('/calendar')}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-surface-subtle"
          >
            <Columns2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Split Calendar</span>
          </button>
        </div>
      </div>

      {/* Connected 4-Column Hairline Stat Strip (Clickable to filter) */}
      <section aria-label="Task status summary" className="studio-stats">
        <button
          type="button"
          aria-pressed={statusFilter === 'open'}
          onClick={() => handleStatTileClick('open')}
          className={cn(
            'studio-stat',
            statusFilter === 'open' && 'bg-surface-subtle ring-1 ring-inset ring-primary/35',
          )}
        >
          <span className="studio-stat-k">
            <Circle className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Open tasks</span>
          </span>
          <span className="studio-stat-v">{workspaceStats.open}</span>
          <span className="studio-stat-d">
            {workspaceStats.openMine} assigned to you · {workspaceStats.todo} to do
          </span>
        </button>

        <button
          type="button"
          aria-pressed={statusFilter === 'in_progress'}
          onClick={() => handleStatTileClick('in_progress')}
          className={cn(
            'studio-stat',
            statusFilter === 'in_progress' && 'bg-surface-subtle ring-1 ring-inset ring-primary/35',
          )}
        >
          <span className="studio-stat-k">
            <Clock className="size-3.5 text-[var(--studio-amber)]" aria-hidden="true" />
            <span>In progress</span>
          </span>
          <span className="studio-stat-v">{workspaceStats.inProgress}</span>
          <span className="studio-stat-d">{workspaceStats.timeBlocked} time-blocked</span>
        </button>

        <button
          type="button"
          aria-pressed={statusFilter === 'done'}
          onClick={() => handleStatTileClick('done')}
          className={cn(
            'studio-stat',
            statusFilter === 'done' && 'bg-surface-subtle ring-1 ring-inset ring-primary/35',
          )}
        >
          <span className="studio-stat-k">
            <CheckCircle2 className="size-3.5 text-[var(--studio-green)]" aria-hidden="true" />
            <span>Completed</span>
          </span>
          <span className="studio-stat-v">{workspaceStats.done}</span>
          <span className="studio-stat-d text-[var(--studio-green)]">
            {workspaceStats.completionPct}% of {workspaceStats.total} total
          </span>
        </button>

        <button
          type="button"
          aria-pressed={dueWindowFilter === 'overdue'}
          onClick={() => handleStatTileClick('overdue')}
          className={cn(
            'studio-stat',
            dueWindowFilter === 'overdue' && 'bg-surface-subtle ring-1 ring-inset ring-danger/35',
          )}
        >
          <span className="studio-stat-k">
            <AlertCircle
              className={cn(
                'size-3.5',
                workspaceStats.overdue > 0 ? 'text-[var(--studio-red)]' : 'text-muted-foreground',
              )}
              aria-hidden="true"
            />
            <span>Overdue</span>
          </span>
          <span
            className={cn(
              'studio-stat-v',
              workspaceStats.overdue > 0 && '!text-[var(--studio-red)]',
            )}
          >
            {workspaceStats.overdue}
          </span>
          <span
            className={cn(
              'studio-stat-d',
              workspaceStats.overdue > 0 && '!text-[var(--studio-red)]',
            )}
          >
            {workspaceStats.overdue > 0 ? 'Need attention' : 'All deadlines on track'}
          </span>
        </button>
      </section>

      {/* Saved Views Strip */}
      <div
        aria-label="Saved task views"
        className="studio-panel flex flex-wrap items-center gap-1.5 px-3 py-2"
      >
        <span className="mr-1 inline-flex items-center gap-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
          <Bookmark className="size-3" aria-hidden="true" />
          <span>Views</span>
        </span>

        {BUILTIN_TASK_VIEWS.map((builtin) => {
          const active = activeViewId === builtin.id && statusFilter === 'all';
          return (
            <button
              key={builtin.id}
              type="button"
              onClick={() => applyBuiltinView(builtin)}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium transition-colors',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-border bg-surface-subtle text-foreground hover:border-border-strong hover:bg-accent',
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
                'inline-flex h-7 items-center overflow-hidden rounded-[6px] border transition-colors',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-surface-subtle text-foreground hover:border-border-strong',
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
                className="inline-flex h-full items-center gap-1.5 px-2.5 text-xs font-medium"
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
                    active ? 'text-current' : 'text-muted-foreground hover:text-danger',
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
          className="ml-auto inline-flex h-7 items-center gap-1 rounded-[6px] border border-dashed border-border-strong bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary hover:bg-surface-subtle"
        >
          <BookmarkPlus className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span>Save View</span>
        </button>
      </div>

      {/* Inline Add Bar & Hairline Filter Toolbar */}
      <div className="studio-panel grid gap-3 p-3.5">
        <form onSubmit={(e) => void handleCreateTask(e)} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Add a founder action (e.g. Send Qonto mutual NDA via Elephant Sign)..."
            aria-label="New task title"
            className="h-8 min-w-[14rem] flex-1 rounded-[6px] border border-border bg-surface-subtle px-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
          />
          <select
            value={newAssigneeEmail}
            onChange={(e) => setNewAssigneeEmail(e.target.value)}
            aria-label="Task assignee"
            className="h-8 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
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
            className="h-8 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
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
            className="h-8 rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newTitle.trim() || createTask.isPending}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add Task</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              Owner
            </span>
            <div className="studio-seg">
              <button
                type="button"
                data-active={assigneeFilter === 'all' ? 'true' : 'false'}
                onClick={() => {
                  setAssigneeFilter('all');
                  setActiveViewId('custom');
                }}
                className="studio-seg-btn"
              >
                All
              </button>
              <button
                type="button"
                data-active={assigneeFilter === 'me' ? 'true' : 'false'}
                title={`Matches whoever opens this view (${viewerEmail})`}
                onClick={() => {
                  setAssigneeFilter('me');
                  setActiveViewId('builtin_me');
                }}
                className="studio-seg-btn"
              >
                Me
              </button>
              {FOUNDERS.map((f) => (
                <button
                  key={f.email}
                  type="button"
                  data-active={assigneeFilter === f.email ? 'true' : 'false'}
                  onClick={() => {
                    setAssigneeFilter(f.email);
                    setActiveViewId('custom');
                  }}
                  className="studio-seg-btn"
                >
                  {f.name.split(' ')[0]}
                </button>
              ))}
            </div>

            <select
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setActiveViewId('custom');
              }}
              aria-label="Filter by priority"
              className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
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
              className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
            >
              <option value="all">Any due date</option>
              <option value="due_soon">Due soon (3d)</option>
              <option value="overdue">Overdue only</option>
            </select>

            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 size-3 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tasks..."
                aria-label="Search tasks"
                className="h-7 w-44 rounded-[6px] border border-border bg-surface-subtle pl-7 pr-6 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none sm:w-52"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear task search"
                  className="absolute right-1.5 inline-flex size-4 items-center justify-center rounded-[4px] text-muted-foreground hover:text-heading"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono text-[11px] tabular-nums">
              Showing {filteredTasks.length} of {tasks.length}
            </span>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  applyBuiltinView(BUILTIN_TASK_VIEWS[0]);
                  setSearchQuery('');
                }}
                className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-surface-subtle"
              >
                <X className="size-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Main Tasks Views */}
      {tasksQuery.isLoading ? (
        <div className="grid gap-3 md:grid-cols-3">
          <Skeleton className="h-64 w-full rounded-[10px]" />
          <Skeleton className="h-64 w-full rounded-[10px]" />
          <Skeleton className="h-64 w-full rounded-[10px]" />
        </div>
      ) : view === 'kanban' ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {STATUS_COLUMNS.map((col) => {
            const colTasks = filteredTasks.filter((t) => t.status === col.id);
            const st = statusMeta(col.id);
            return (
              <section
                key={col.id}
                aria-label={col.label}
                className="flex flex-col gap-2 rounded-[10px] border border-divider bg-surface-sunken p-2.5"
              >
                <div className="flex items-center justify-between px-1.5 py-1">
                  <div className="flex items-center gap-2">
                    <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                    <h2 className="text-[13px] font-semibold text-heading">{col.label}</h2>
                    <span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                      {colTasks.length}
                    </span>
                  </div>
                </div>
                <div className="grid gap-2">
                  {colTasks.length === 0 ? (
                    <p className="rounded-[8px] border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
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
      ) : view === 'table' ? (
        sortedTableTasks.length === 0 ? (
          <div className="studio-panel border-dashed p-10 text-center text-xs text-muted-foreground">
            No matching tasks found. Clear filters or search to view all tasks.
          </div>
        ) : (
          <div className="studio-panel overflow-hidden">
            <div className="max-h-[68vh] overflow-auto">
              <table className="studio-tbl w-full min-w-[820px]" aria-label="Tasks table">
                <thead>
                  <tr>
                    {renderSortableHeader('title', 'Task', true)}
                    {renderSortableHeader('status', 'Status')}
                    {renderSortableHeader('priority', 'Priority')}
                    {renderSortableHeader('assignee', 'Assignee')}
                    {renderSortableHeader('due_date', 'Due Date')}
                    <th scope="col" className="sticky top-0 z-10 bg-surface-subtle">
                      Linked Entity
                    </th>
                    <th scope="col" className="sticky top-0 z-10 bg-surface-subtle text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedTableTasks.map((task) => {
                    const st = statusMeta(task.status);
                    const prio = priorityMeta(task.priority);
                    const dueBadge = formatDueDateBadge(task.due_date, task.status);
                    const slotLabel = formatSlotLabel(task);
                    const highlighted = highlightedTaskId === task.id;

                    return (
                      <tr
                        key={task.id}
                        className={cn('group', highlighted && 'bg-primary/5')}
                      >
                        <td className="sticky left-0 z-[1] max-w-[240px] border-r border-divider bg-card transition-colors group-hover:bg-surface-subtle">
                          <div className="flex items-center gap-2 py-1.5">
                            <button
                              type="button"
                              onClick={() => void handleMoveStatus(task, nextStatus(task.status))}
                              title="Cycle task status"
                              aria-label={`Change status for ${task.title}`}
                              className={cn(
                                'inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                                task.status === 'done'
                                  ? 'border-[var(--studio-green)] bg-[var(--studio-green)] text-white'
                                  : task.status === 'in_progress'
                                    ? 'border-[var(--studio-amber)] bg-warning-soft text-[var(--studio-amber)]'
                                    : 'border-border-strong text-transparent hover:border-primary',
                              )}
                            >
                              {task.status === 'done' ? (
                                <Check className="size-2.5" aria-hidden="true" />
                              ) : task.status === 'in_progress' ? (
                                <Clock className="size-2.5" aria-hidden="true" />
                              ) : (
                                <Circle className="size-2.5" aria-hidden="true" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p
                                title={task.title}
                                className={cn(
                                  'truncate text-[13px] font-medium text-heading',
                                  task.status === 'done' && 'line-through opacity-60',
                                )}
                              >
                                {task.title}
                              </p>
                              {slotLabel ? (
                                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-success-text">
                                  <CalendarClock className="size-2.5" aria-hidden="true" />
                                  {slotLabel}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </td>

                        <td className="whitespace-nowrap">
                          <label className="studio-pill cursor-pointer pr-1">
                            <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                            <select
                              aria-label={`Status for ${task.title}`}
                              value={task.status}
                              onChange={(e) =>
                                void handleMoveStatus(task, e.target.value as MacroTaskStatus)
                              }
                              className="cursor-pointer bg-transparent text-[11.5px] font-medium text-foreground focus:outline-none"
                            >
                              {STATUS_COLUMNS.map((col) => (
                                <option
                                  key={col.id}
                                  value={col.id}
                                  className="bg-card text-foreground"
                                >
                                  {col.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </td>

                        <td className="whitespace-nowrap">
                          <label className={cn('studio-pill cursor-pointer pr-1', prio.pillClass)}>
                            <span
                              className={cn('studio-pill-dot', prio.dotClass)}
                              aria-hidden="true"
                            />
                            <select
                              aria-label={`Priority for ${task.title}`}
                              value={task.priority}
                              onChange={(e) =>
                                void handleChangePriority(task, e.target.value as MacroTaskPriority)
                              }
                              className="cursor-pointer bg-transparent text-[11.5px] font-medium text-current focus:outline-none"
                            >
                              {PRIORITIES.map((p) => (
                                <option key={p} value={p} className="bg-card text-foreground">
                                  {priorityMeta(p).label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </td>

                        <td className="whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-surface-subtle font-mono text-[9.5px] font-semibold text-heading">
                              {initialsFor(task.assignee_name)}
                            </span>
                            <span className="max-w-[100px] truncate text-xs text-foreground">
                              {task.assignee_name}
                            </span>
                          </div>
                        </td>

                        <td className="whitespace-nowrap font-mono text-[11.5px] tabular-nums">
                          <span
                            title={task.due_date ?? undefined}
                            className={cn(
                              dueBadge?.isOverdue
                                ? 'font-medium text-[var(--studio-red)]'
                                : dueBadge?.isToday
                                  ? 'font-medium text-[var(--studio-amber)]'
                                  : 'text-muted-foreground',
                            )}
                          >
                            {dueBadge ? dueBadge.label : '-'}
                          </span>
                        </td>

                        <td className="max-w-[155px]">
                          {task.source_ref ? (
                            <div className="studio-pill max-w-full">
                              <Link2
                                className="size-3 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                              <Link
                                to={task.source_ref.href}
                                className="truncate hover:underline"
                              >
                                {task.source_ref.label}
                              </Link>
                              <button
                                type="button"
                                onClick={() =>
                                  openSplit(normalizeSplitRoute(task.source_ref!.href))
                                }
                                title="Open source in Split View"
                                aria-label={`Open ${task.source_ref.label} in Split View`}
                                className="ml-0.5 shrink-0 text-muted-foreground hover:text-heading"
                              >
                                <Columns2 className="size-2.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </td>

                        <td className="whitespace-nowrap text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setTimeBlockTask(task);
                                setSlotDate(task.due_date || todayDateInput());
                              }}
                              title={slotLabel ? 'Reschedule calendar time-block' : 'Time-block on calendar'}
                              className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-subtle"
                            >
                              <CalendarClock
                                className="size-3 text-muted-foreground"
                                aria-hidden="true"
                              />
                              <span>{slotLabel ? 'Move' : 'Block'}</span>
                            </button>
                            {slotLabel ? (
                              <button
                                type="button"
                                onClick={() => void handleClearTimeBlock(task)}
                                className="rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-surface-subtle hover:text-heading"
                              >
                                Clear
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => deleteTask.mutate(task.id)}
                              aria-label={`Delete ${task.title}`}
                              className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="size-3" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : view === 'list' ? (
        filteredTasks.length === 0 ? (
          <div className="studio-panel border-dashed p-10 text-center text-xs text-muted-foreground">
            No matching tasks found. Clear filters or search to view all tasks.
          </div>
        ) : (
          <div className="grid gap-3">
            {STATUS_COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.id);
              if (colTasks.length === 0) return null;
              const st = statusMeta(col.id);
              return (
                <section key={col.id} className="studio-panel overflow-hidden">
                  <div className="flex h-9 items-center gap-2 border-b border-border bg-surface-sunken px-3.5">
                    <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                    <h2 className="text-[12.5px] font-semibold text-heading">{col.label}</h2>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {colTasks.length}
                    </span>
                  </div>
                  <div>{colTasks.map((task) => renderHairlineTaskRow(task))}</div>
                </section>
              );
            })}
          </div>
        )
      ) : timelineGroups.length === 0 ? (
        <div className="studio-panel border-dashed p-10 text-center text-xs text-muted-foreground">
          No matching tasks found. Clear filters or search to view all tasks.
        </div>
      ) : (
        <div className="grid gap-3">
          {timelineGroups.map(([dateKey, groupTasks]) => (
            <section key={dateKey} className="studio-panel overflow-hidden">
              <div className="flex h-9 items-center justify-between border-b border-border bg-surface-sunken px-3.5">
                <h2 className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.08em] text-heading">
                  {formatTimelineHeading(dateKey)}
                </h2>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {groupTasks.length} {groupTasks.length === 1 ? 'task' : 'tasks'}
                </span>
              </div>
              <div>{groupTasks.map((task) => renderHairlineTaskRow(task))}</div>
            </section>
          ))}
        </div>
      )}

      {/* Time-block on Calendar Dialog */}
      <Dialog open={Boolean(timeBlockTask)} onOpenChange={(open) => !open && setTimeBlockTask(null)}>
        <DialogContent className="max-w-md rounded-[10px] border border-border bg-card p-5">
          <DialogTitle className="font-display text-base font-semibold text-heading">
            Time-block on Calendar
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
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
                className="h-9 rounded-[6px] border border-border bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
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
                  className="h-9 rounded-[6px] border border-border bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Duration</span>
                <select
                  value={slotDuration}
                  onChange={(e) => setSlotDuration(Number(e.target.value))}
                  className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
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
                className="h-8 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-foreground hover:bg-surface-subtle"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updateTask.isPending}
                className="h-8 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                Save Time-Block
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Save Current View Dialog */}
      <Dialog open={saveViewOpen} onOpenChange={setSaveViewOpen}>
        <DialogContent className="max-w-md rounded-[10px] border border-border bg-card p-5">
          <DialogTitle className="font-display text-base font-semibold text-heading">
            Save Current View
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Store your active owner, priority, status, due window, and layout ({view}) as a reusable view.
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
                className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>

            <div className="grid gap-1.5 rounded-[8px] border border-border bg-surface-sunken p-3 text-xs">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Captured Filters
              </p>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-heading">
                <span className="studio-pill">
                  Owner: {saveViewRelativeMe ? 'Me (viewer-relative)' : assigneeFilter}
                </span>
                <span className="studio-pill">
                  Status: {statusFilter}
                </span>
                <span className="studio-pill">
                  Priority: {priorityFilter === 'high_plus' ? 'High & Urgent' : priorityFilter}
                </span>
                <span className="studio-pill">Due: {dueWindowFilter}</span>
                <span className="studio-pill">Layout: {view}</span>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={saveViewRelativeMe}
                onChange={(e) => setSaveViewRelativeMe(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                <strong className="block font-medium text-heading">
                  Use viewer-relative &ldquo;Me&rdquo; assignee
                </strong>
                <span className="text-[11px] text-muted-foreground">
                  Matches whoever opens this saved view instead of fixing one person.
                </span>
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={saveViewShared}
                onChange={(e) => setSaveViewShared(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span>
                <strong className="block font-medium text-heading">Share with team</strong>
                <span className="text-[11px] text-muted-foreground">
                  Teammates can open this filter definition; only you can delete it.
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSaveViewOpen(false)}
                className="h-8 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-foreground hover:bg-surface-subtle"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!saveViewName.trim() || createSavedView.isPending}
                className="h-8 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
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
