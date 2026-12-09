import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Bookmark,
  BookmarkPlus,
  Boxes,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Columns2,
  ExternalLink,
  FileText,
  GanttChart,
  Inbox,
  Kanban,
  Link2,
  List,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  PlaneCyclesPanel,
  PlaneIntakePanel,
  PlaneModulesPanel,
  TaskBulkActionBar,
  TaskRelationsAndPlaneSection,
} from '@/components/macro/PlaneDeliveryPanels';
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
import { DirectionalView, PhysicsDrawer } from '@/components/ui/motion-primitives';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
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
import { computeTravelDirection, type TravelDirection } from '@/lib/motion';
import {
  taskPointsFor,
  useWorkspaceCycles,
  useWorkspaceIntake,
  useWorkspaceModules,
  type PlaneMacroTask,
} from '@/lib/plane-and-workflows';

type ViewMode = 'list' | 'kanban' | 'table' | 'timeline' | 'cycles' | 'modules' | 'intake';
const TASK_VIEW_MODES: readonly ViewMode[] = [
  'list',
  'kanban',
  'table',
  'timeline',
  'cycles',
  'modules',
  'intake',
];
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

const GANTT_WINDOW_DAYS = 14;
const GANTT_DAYS_BACK = 3;

function addDaysLocal(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

function toIsoDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffCalendarDays(target: Date, origin: Date): number {
  const utcTarget = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  const utcOrigin = Date.UTC(origin.getFullYear(), origin.getMonth(), origin.getDate());
  return Math.round((utcTarget - utcOrigin) / 86_400_000);
}

function formatShortTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ganttBarClass(task: MacroTask, isOverdue: boolean): string {
  if (task.status === 'done') {
    return 'border-[var(--studio-green)]/45 bg-success-soft text-success-text hover:border-[var(--studio-green)]';
  }
  if (isOverdue) {
    return 'border-danger/45 bg-danger-soft text-danger hover:border-danger';
  }
  if (task.scheduled_slot) {
    return 'border-primary bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover';
  }
  if (task.status === 'in_progress') {
    return 'border-[var(--studio-amber)]/50 bg-warning-soft text-warning-text hover:border-[var(--studio-amber)]';
  }
  if (task.priority === 'urgent' || task.priority === 'high') {
    return 'border-[var(--studio-orange)]/45 bg-eclaircie-soft/75 text-heading hover:border-[var(--studio-orange)] dark:bg-warning-soft/55 dark:text-warning-text';
  }
  return 'border-border-strong bg-surface-subtle text-heading hover:border-primary/60';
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

  // Plane Delivery queries (resilient to partial mocks via safeOptionalGet)
  const cyclesQuery = useWorkspaceCycles();
  const modulesQuery = useWorkspaceModules();
  const intakeQuery = useWorkspaceIntake();
  const cycles = cyclesQuery.data?.cycles ?? [];
  const modules = modulesQuery.data?.modules ?? [];
  const pendingIntakeCount = intakeQuery.data?.counts?.pending ?? 0;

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
  const [viewDirection, setViewDirection] = useState<TravelDirection>(1);

  function selectView(next: ViewMode) {
    if (next === view) return;
    setViewDirection(computeTravelDirection(TASK_VIEW_MODES, view, next));
    setView(next);
  }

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

  // Gr8r Studio Multi-Select & Collapsible Kanban state
  const [selectedBulkIds, setSelectedBulkIds] = useState<string[]>([]);
  const [collapsedColumns, setCollapsedColumns] = useState<Record<MacroTaskStatus, boolean>>({
    todo: false,
    in_progress: false,
    done: false,
  });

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

  // Slide-Over Task Detail Drawer state
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [drawerTitle, setDrawerTitle] = useState('');
  const [drawerDescription, setDrawerDescription] = useState('');

  // Horizontal Gantt window navigation offset (days relative to default -3..+10 window)
  const [ganttOffsetDays, setGanttOffsetDays] = useState(0);

  const tasks = tasksQuery.data ?? [];
  const planeTasks = tasks as PlaneMacroTask[];
  const customSavedViews = savedViewsQuery.data ?? [];
  const viewerEmail = (me?.email ?? FOUNDERS[0].email).toLowerCase();

  const cycleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cycles) map.set(c.id, c.name);
    return map;
  }, [cycles]);

  const selectedBulkSet = useMemo(() => new Set(selectedBulkIds), [selectedBulkIds]);

  const selectedBulkTasks = useMemo(
    () => planeTasks.filter((t) => selectedBulkSet.has(t.id)),
    [planeTasks, selectedBulkSet],
  );

  useEffect(() => {
    setSelectedBulkIds((prev) => {
      if (prev.length === 0) return prev;
      const validIds = new Set(tasks.map((t) => t.id));
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [tasks]);

  function toggleBulkSelectTask(taskId: string) {
    setSelectedBulkIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId],
    );
  }

  function toggleCollapseColumn(colId: MacroTaskStatus) {
    setCollapsedColumns((prev) => ({ ...prev, [colId]: !prev[colId] }));
  }

  const selectedTask = useMemo(
    () => (selectedTaskId ? (tasks.find((t) => t.id === selectedTaskId) ?? null) : null),
    [selectedTaskId, tasks],
  );

  useEffect(() => {
    if (!selectedTask) return;
    setDrawerTitle(selectedTask.title);
    setDrawerDescription(selectedTask.description ?? '');
  }, [selectedTask?.id, selectedTask?.title, selectedTask?.description]);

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
      sv.filters.layout &&
      TASK_VIEW_MODES.includes(sv.filters.layout)
    ) {
      selectView(sv.filters.layout);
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

  const ganttWindow = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startDate = addDaysLocal(today, -GANTT_DAYS_BACK + ganttOffsetDays);
    const days = Array.from({ length: GANTT_WINDOW_DAYS }, (_, idx) => {
      const date = addDaysLocal(startDate, idx);
      const iso = toIsoDateKey(date);
      const dayOfWeek = date.getDay();
      return {
        date,
        iso,
        isToday: diffCalendarDays(date, today) === 0,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        weekdayShort: date.toLocaleDateString('en-US', { weekday: 'short' }),
        dayNumber: date.getDate(),
        monthShort: date.toLocaleDateString('en-US', { month: 'short' }),
      };
    });
    const todayIdx = diffCalendarDays(today, startDate);
    const firstDay = days[0]!;
    const lastDay = days[days.length - 1]!;
    const rangeLabel = `${firstDay.monthShort} ${firstDay.dayNumber} - ${lastDay.monthShort} ${lastDay.dayNumber}, ${lastDay.date.getFullYear()}`;
    return { today, startDate, days, todayIdx, rangeLabel };
  }, [ganttOffsetDays]);

  const { ganttScheduledTasks, ganttUnscheduledTasks } = useMemo(() => {
    const scheduled: { task: MacroTask; anchorIso: string; anchorDate: Date }[] = [];
    const unscheduled: MacroTask[] = [];
    for (const task of filteredTasks) {
      const anchorIso = task.scheduled_slot?.start_time.slice(0, 10) ?? task.due_date;
      const anchorDate = anchorIso ? parseLocalIsoDate(anchorIso) : null;
      if (anchorIso && anchorDate) {
        scheduled.push({ task, anchorIso, anchorDate });
      } else {
        unscheduled.push(task);
      }
    }
    scheduled.sort((a, b) => {
      const byDate = a.anchorIso.localeCompare(b.anchorIso);
      if (byDate !== 0) return byDate;
      return PRIORITY_RANK[a.task.priority] - PRIORITY_RANK[b.task.priority];
    });
    return { ganttScheduledTasks: scheduled, ganttUnscheduledTasks: unscheduled };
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

  async function handleChangeAssignee(task: MacroTask, email: string) {
    const founder = FOUNDERS.find((f) => f.email === email);
    const nextName = founder?.name ?? email.split('@')[0] ?? task.assignee_name;
    try {
      await updateTask.mutateAsync({
        id: task.id,
        input: { assignee_email: email, assignee_name: nextName },
      });
    } catch (err) {
      toast.error({
        title: 'Could not update assignee',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleChangeDueDate(task: MacroTask, dueDate: string | null) {
    try {
      await updateTask.mutateAsync({
        id: task.id,
        input: { due_date: dueDate },
      });
    } catch (err) {
      toast.error({
        title: 'Could not update due date',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSaveDrawerTitle() {
    if (!selectedTask) return;
    const trimmed = drawerTitle.trim();
    if (!trimmed) {
      setDrawerTitle(selectedTask.title);
      return;
    }
    if (trimmed === selectedTask.title) return;
    try {
      await updateTask.mutateAsync({
        id: selectedTask.id,
        input: { title: trimmed },
      });
    } catch (err) {
      setDrawerTitle(selectedTask.title);
      toast.error({
        title: 'Could not rename task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSaveDrawerDescription() {
    if (!selectedTask) return;
    const current = selectedTask.description ?? '';
    if (drawerDescription === current) return;
    try {
      await updateTask.mutateAsync({
        id: selectedTask.id,
        input: { description: drawerDescription },
      });
      toast.success({ title: 'Task notes saved' });
    } catch (err) {
      toast.error({
        title: 'Could not save notes',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDeleteTask(task: MacroTask) {
    try {
      await deleteTask.mutateAsync(task.id);
      if (selectedTaskId === task.id) {
        setSelectedTaskId(null);
      }
      toast.success({ title: 'Task deleted', description: task.title });
    } catch (err) {
      toast.error({
        title: 'Could not delete task',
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
    const planeTask = task as PlaneMacroTask;
    const slotLabel = formatSlotLabel(task);
    const dueBadge = formatDueDateBadge(task.due_date, task.status);
    const isBulkSelected = selectedBulkSet.has(task.id);
    const highlighted =
      highlightedTaskId === task.id || selectedTaskId === task.id || isBulkSelected;
    const colIdx = STATUS_COLUMNS.findIndex((c) => c.id === task.status);
    const prio = priorityMeta(task.priority);
    const pts = taskPointsFor(planeTask);
    const cycleLabel = planeTask.cycle_id ? cycleById.get(planeTask.cycle_id) : null;

    return (
      <article
        key={task.id}
        onClick={() => setSelectedTaskId(task.id)}
        className={cn(
          'grid cursor-pointer gap-2 rounded-[8px] border bg-card p-3 shadow-card transition-colors',
          highlighted
            ? 'border-primary ring-2 ring-primary/25'
            : 'border-border hover:border-border-strong',
        )}
      >
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={isBulkSelected}
            aria-label={`Select task ${task.title}`}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggleBulkSelectTask(task.id)}
            className="mt-1 size-3.5 shrink-0 cursor-pointer accent-primary"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleMoveStatus(task, nextStatus(task.status));
            }}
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
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedTaskId(task.id);
              }}
              className={cn(
                'block w-full text-left text-[13px] font-medium leading-snug text-heading transition-colors hover:text-primary',
                task.status === 'done' && 'line-through opacity-60',
              )}
            >
              {task.title}
            </button>
            {!compact && task.description ? (
              <p className="line-clamp-2 text-xs text-muted-foreground">{task.description}</p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleDeleteTask(task);
            }}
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
          {pts > 0 ? (
            <span className="studio-pill font-mono text-[10.5px] tabular-nums">{pts} pts</span>
          ) : null}
          {cycleLabel ? (
            <span className="studio-pill max-w-[130px] font-mono text-[10px]">
              <RefreshCw className="size-2.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">{cycleLabel}</span>
            </span>
          ) : null}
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
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2"
        >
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
    const isBulkSelected = selectedBulkSet.has(task.id);
    const highlighted =
      highlightedTaskId === task.id || selectedTaskId === task.id || isBulkSelected;
    const colIdx = STATUS_COLUMNS.findIndex((c) => c.id === task.status);
    const prio = priorityMeta(task.priority);
    const st = statusMeta(task.status);

    return (
      <div
        key={task.id}
        onClick={() => setSelectedTaskId(task.id)}
        className={cn(
          'studio-row group min-h-[var(--row-h)] cursor-pointer flex-wrap justify-between gap-x-3 gap-y-2 border-t border-divider px-3.5 py-2 first:border-t-0 sm:flex-nowrap',
          highlighted && 'bg-primary/5 ring-1 ring-inset ring-primary/30',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <input
            type="checkbox"
            checked={isBulkSelected}
            aria-label={`Select task ${task.title}`}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggleBulkSelectTask(task.id)}
            className="size-3.5 shrink-0 cursor-pointer accent-primary"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleMoveStatus(task, nextStatus(task.status));
            }}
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
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedTaskId(task.id);
                }}
                className={cn(
                  'max-w-full truncate text-left text-[13px] font-medium text-heading transition-colors hover:text-primary',
                  task.status === 'done' && 'line-through opacity-60',
                )}
              >
                {task.title}
              </button>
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

        <div
          onClick={(e) => e.stopPropagation()}
          className="flex shrink-0 flex-wrap items-center gap-2"
        >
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
              onClick={() => void handleDeleteTask(task)}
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

  const isPlaneDedicatedView = view === 'cycles' || view === 'modules' || view === 'intake';
  const allVisibleTableSelected =
    sortedTableTasks.length > 0 && sortedTableTasks.every((t) => selectedBulkSet.has(t.id));

  function toggleSelectAllTable() {
    if (allVisibleTableSelected) {
      const visibleIds = new Set(sortedTableTasks.map((t) => t.id));
      setSelectedBulkIds((prev) => prev.filter((id) => !visibleIds.has(id)));
    } else {
      const merged = new Set([...selectedBulkIds, ...sortedTableTasks.map((t) => t.id)]);
      setSelectedBulkIds([...merged]);
    }
  }

  return (
    <div className="grid gap-4 pb-20">
      {/* Header & 7-Tab Directional View Switcher */}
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
          <div className="studio-seg flex-wrap" role="tablist" aria-label="Task view mode">
            {(
              [
                { id: 'list', label: 'List', icon: List },
                { id: 'kanban', label: 'Board', icon: Kanban },
                { id: 'table', label: 'Table', icon: Table2 },
                { id: 'timeline', label: 'Timeline', icon: GanttChart },
                { id: 'cycles', label: 'Cycles', icon: RefreshCw },
                { id: 'modules', label: 'Modules', icon: Boxes },
                { id: 'intake', label: 'Intake', icon: Inbox },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                data-active={view === id ? 'true' : 'false'}
                onClick={() => selectView(id)}
                className="studio-seg-btn studio-press"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{label}</span>
                {id === 'intake' && pendingIntakeCount > 0 ? (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-eclaircie/25 px-1 font-mono text-[9.5px] font-semibold tabular-nums text-warning-text">
                    {pendingIntakeCount}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <StudioTooltip content="Open Calendar alongside Tasks" side="bottom">
            <button
              type="button"
              onClick={() => openSplit('/calendar')}
              className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground shadow-xs hover:bg-surface-subtle"
            >
              <Columns2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Split Calendar</span>
            </button>
          </StudioTooltip>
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

      {!isPlaneDedicatedView ? (
        <>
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
                    'studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium',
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
                    className="studio-press inline-flex h-full items-center gap-1.5 px-2.5 text-xs font-medium"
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
                        'studio-press inline-flex h-full items-center justify-center pr-2 pl-0.5 opacity-70 hover:opacity-100',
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
              className="studio-press ml-auto inline-flex h-7 items-center gap-1 rounded-[6px] border border-dashed border-border-strong bg-card px-2.5 text-xs font-medium text-foreground hover:border-primary hover:bg-surface-subtle"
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
                className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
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
        </>
      ) : null}

      {/* Main Tasks & Plane Delivery Views */}
      {tasksQuery.isLoading ? (
        <div className="grid gap-3 md:grid-cols-3">
          <Skeleton className="h-64 w-full rounded-[10px]" />
          <Skeleton className="h-64 w-full rounded-[10px]" />
          <Skeleton className="h-64 w-full rounded-[10px]" />
        </div>
      ) : (
        <DirectionalView viewKey={view} direction={viewDirection}>
          {view === 'cycles' ? (
            <PlaneCyclesPanel
              tasks={planeTasks}
              onSelectTask={(id) => setSelectedTaskId(id)}
            />
          ) : view === 'modules' ? (
            <PlaneModulesPanel
              tasks={planeTasks}
              onSelectTask={(id) => setSelectedTaskId(id)}
            />
          ) : view === 'intake' ? (
            <PlaneIntakePanel
              tasks={planeTasks}
              onOpenTask={(id) => {
                setSelectedTaskId(id);
                selectView('list');
              }}
            />
          ) : view === 'kanban' ? (
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
              {STATUS_COLUMNS.map((col) => {
                const colTasks = filteredTasks.filter((t) => t.status === col.id);
                const st = statusMeta(col.id);
                const collapsed = collapsedColumns[col.id];

                if (collapsed) {
                  return (
                    <section
                      key={col.id}
                      aria-label={`${col.label} (collapsed)`}
                      className="shrink-0 lg:w-11"
                    >
                      <StudioTooltip content={`Expand ${col.label} (${colTasks.length})`} side="top">
                        <button
                          type="button"
                          onClick={() => toggleCollapseColumn(col.id)}
                          aria-label={`Expand ${col.label} column`}
                          className="studio-press flex w-full items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-sunken px-3 py-2.5 text-heading transition-colors hover:border-border-strong hover:bg-surface-subtle lg:min-h-[320px] lg:flex-col lg:justify-start lg:px-0 lg:py-3.5"
                        >
                          <PanelLeftOpen
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="flex items-center gap-2 lg:mt-2 lg:rotate-180 lg:[writing-mode:vertical-rl]">
                            <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                            <span className="text-[12.5px] font-semibold tracking-tight">
                              {col.label}
                            </span>
                            <span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                              {colTasks.length}
                            </span>
                          </span>
                        </button>
                      </StudioTooltip>
                    </section>
                  );
                }

                return (
                  <section
                    key={col.id}
                    aria-label={col.label}
                    className="flex min-w-0 flex-1 flex-col gap-2 rounded-[10px] border border-divider bg-surface-sunken p-2.5"
                  >
                    <div className="flex items-center justify-between px-1.5 py-1">
                      <div className="flex items-center gap-2">
                        <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                        <h2 className="text-[13px] font-semibold text-heading">{col.label}</h2>
                        <span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                          {colTasks.length}
                        </span>
                      </div>
                      <StudioTooltip content={`Collapse ${col.label} column`} side="top">
                        <button
                          type="button"
                          onClick={() => toggleCollapseColumn(col.id)}
                          aria-label={`Collapse ${col.label} column`}
                          className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-heading"
                        >
                          <PanelLeftClose className="size-3.5" aria-hidden="true" />
                        </button>
                      </StudioTooltip>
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
                        <th scope="col" className="sticky top-0 left-0 z-20 w-9 bg-surface-subtle pr-0">
                          <input
                            type="checkbox"
                            checked={allVisibleTableSelected}
                            onChange={toggleSelectAllTable}
                            aria-label="Select all visible tasks"
                            className="size-3.5 cursor-pointer accent-primary"
                          />
                        </th>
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
                        const isBulkSelected = selectedBulkSet.has(task.id);
                        const highlighted =
                          highlightedTaskId === task.id ||
                          selectedTaskId === task.id ||
                          isBulkSelected;

                        return (
                          <tr
                            key={task.id}
                            onClick={() => setSelectedTaskId(task.id)}
                            className={cn('group cursor-pointer', highlighted && 'bg-primary/5')}
                          >
                            <td
                              onClick={(e) => e.stopPropagation()}
                              className="w-9 bg-card pr-0 transition-colors group-hover:bg-surface-subtle"
                            >
                              <input
                                type="checkbox"
                                checked={isBulkSelected}
                                onChange={() => toggleBulkSelectTask(task.id)}
                                aria-label={`Select task ${task.title}`}
                                className="size-3.5 cursor-pointer accent-primary"
                              />
                            </td>
                            <td className="sticky left-0 z-[1] max-w-[240px] border-r border-divider bg-card transition-colors group-hover:bg-surface-subtle">
                              <div className="flex items-center gap-2 py-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleMoveStatus(task, nextStatus(task.status));
                                  }}
                                  title="Cycle task status"
                                  aria-label={`Change status for ${task.title}`}
                                  className={cn(
                                    'studio-press inline-flex size-4 shrink-0 items-center justify-center rounded-full border',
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
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedTaskId(task.id);
                                    }}
                                    title={task.title}
                                    className={cn(
                                      'block max-w-full truncate text-left text-[13px] font-medium text-heading transition-colors hover:text-primary',
                                      task.status === 'done' && 'line-through opacity-60',
                                    )}
                                  >
                                    {task.title}
                                  </button>
                                  {slotLabel ? (
                                    <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-success-text">
                                      <CalendarClock className="size-2.5" aria-hidden="true" />
                                      {slotLabel}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </td>

                            <td onClick={(e) => e.stopPropagation()} className="whitespace-nowrap">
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

                            <td onClick={(e) => e.stopPropagation()} className="whitespace-nowrap">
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

                            <td onClick={(e) => e.stopPropagation()} className="max-w-[155px]">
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

                            <td
                              onClick={(e) => e.stopPropagation()}
                              className="whitespace-nowrap text-right"
                            >
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTimeBlockTask(task);
                                    setSlotDate(task.due_date || todayDateInput());
                                  }}
                                  title={slotLabel ? 'Reschedule calendar time-block' : 'Time-block on calendar'}
                                  className="studio-press inline-flex h-6 items-center gap-1 rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle"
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
                                    className="studio-press rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-surface-subtle hover:text-heading"
                                  >
                                    Clear
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTask(task)}
                                  aria-label={`Delete ${task.title}`}
                                  className="studio-press inline-flex size-6 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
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
          ) : filteredTasks.length === 0 ? (
            <div className="studio-panel border-dashed p-10 text-center text-xs text-muted-foreground">
              No matching tasks found. Clear filters or search to view all tasks.
            </div>
          ) : (
            <div className="grid gap-3">
              {/* Real 14-Day Horizontal Gantt Timeline */}
              <section aria-label="Horizontal Gantt Timeline" className="studio-panel overflow-hidden">
                {/* Gantt Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-sunken px-3.5 py-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-heading">
                      <GanttChart className="size-3.5 text-primary" aria-hidden="true" />
                      <span>14-Day Gantt Schedule</span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {ganttWindow.rangeLabel}
                    </span>
                    <span className="studio-pill font-mono text-[10.5px] tabular-nums">
                      {ganttScheduledTasks.length} dated
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="hidden items-center gap-2.5 font-mono text-[10px] text-muted-foreground sm:flex">
                      <span className="inline-flex items-center gap-1">
                        <span className="studio-pill-dot bg-primary" aria-hidden="true" />
                        Time-blocked
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="studio-pill-dot bg-[var(--studio-amber)]" aria-hidden="true" />
                        In Progress
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                        Done
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="studio-pill-dot bg-[var(--studio-red)]" aria-hidden="true" />
                        Overdue
                      </span>
                    </div>

                    <div className="inline-flex items-center rounded-[6px] border border-border bg-card p-0.5">
                      <StudioTooltip content="Shift timeline back 7 days" side="top">
                        <button
                          type="button"
                          onClick={() => setGanttOffsetDays((d) => d - 7)}
                          aria-label="Shift timeline back 7 days"
                          className="studio-press inline-flex size-6 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-surface-subtle hover:text-heading"
                        >
                          <ChevronLeft className="size-3.5" aria-hidden="true" />
                        </button>
                      </StudioTooltip>
                      <button
                        type="button"
                        onClick={() => setGanttOffsetDays(0)}
                        className={cn(
                          'studio-press px-2 text-[11.5px] font-medium',
                          ganttOffsetDays === 0
                            ? 'text-primary'
                            : 'text-muted-foreground hover:text-heading',
                        )}
                      >
                        Today
                      </button>
                      <StudioTooltip content="Shift timeline forward 7 days" side="top">
                        <button
                          type="button"
                          onClick={() => setGanttOffsetDays((d) => d + 7)}
                          aria-label="Shift timeline forward 7 days"
                          className="studio-press inline-flex size-6 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-surface-subtle hover:text-heading"
                        >
                          <ChevronRight className="size-3.5" aria-hidden="true" />
                        </button>
                      </StudioTooltip>
                    </div>
                  </div>
                </div>

            {ganttScheduledTasks.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-muted-foreground">
                No dated or time-blocked tasks yet. Assign a due date or schedule any task from the unscheduled tray below.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <div className="min-w-[1024px]">
                  {/* Sticky Task Column + 14 Day Column Headers */}
                  <div className="flex border-b border-border bg-surface-subtle">
                    <div className="sticky left-0 z-20 flex w-[240px] shrink-0 items-center justify-between border-r border-border bg-surface-subtle px-3.5 py-2">
                      <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                        Task
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">Owner</span>
                    </div>
                    <div className="relative grid flex-1 grid-cols-14">
                      {ganttWindow.days.map((day) => (
                        <div
                          key={day.iso}
                          className={cn(
                            'flex flex-col items-center justify-center border-l border-divider py-1.5 first:border-l-0',
                            day.isToday
                              ? 'bg-primary/[0.06]'
                              : day.isWeekend
                                ? 'bg-surface-sunken/80'
                                : '',
                          )}
                        >
                          <span
                            className={cn(
                              'font-mono text-[9.5px] uppercase tracking-wider',
                              day.isToday
                                ? 'font-semibold text-primary'
                                : 'text-muted-foreground',
                            )}
                          >
                            {day.isToday ? 'Today' : day.weekdayShort}
                          </span>
                          <span
                            className={cn(
                              'mt-0.5 inline-flex size-5 items-center justify-center rounded-full font-mono text-[11px] tabular-nums',
                              day.isToday
                                ? 'bg-primary font-semibold text-primary-foreground'
                                : 'font-medium text-heading',
                            )}
                          >
                            {day.dayNumber}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Gantt Task Rows with Today Vertical Indicator Line */}
                  <div className="relative divide-y divide-divider">
                    {ganttScheduledTasks.map(({ task, anchorDate }) => {
                      const st = statusMeta(task.status);
                      const highlighted =
                        highlightedTaskId === task.id || selectedTaskId === task.id;
                      const endIdx = diffCalendarDays(anchorDate, ganttWindow.startDate);
                      const isOverdue =
                        task.status !== 'done' &&
                        diffCalendarDays(anchorDate, ganttWindow.today) < 0;

                      let startIdx = endIdx;
                      if (!task.scheduled_slot) {
                        if (
                          task.status === 'in_progress' &&
                          ganttWindow.todayIdx >= 0 &&
                          endIdx >= ganttWindow.todayIdx
                        ) {
                          startIdx = Math.max(
                            endIdx - 3,
                            Math.min(ganttWindow.todayIdx, endIdx),
                          );
                        } else {
                          startIdx = endIdx - 1;
                        }
                      }

                      const isBeforeWindow = endIdx < 0;
                      const isAfterWindow = startIdx >= GANTT_WINDOW_DAYS;
                      const visStart = Math.max(0, startIdx);
                      const visEnd = Math.min(GANTT_WINDOW_DAYS - 1, endIdx);
                      const leftPct = (visStart / GANTT_WINDOW_DAYS) * 100;
                      const widthPct = ((visEnd - visStart + 1) / GANTT_WINDOW_DAYS) * 100;
                      const clippedLeft = startIdx < 0;
                      const clippedRight = endIdx >= GANTT_WINDOW_DAYS;
                      const slotTimeLabel = task.scheduled_slot
                        ? new Date(task.scheduled_slot.start_time).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : null;
                      const shortAnchor = anchorDate.toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      });

                      return (
                        <div
                          key={task.id}
                          className={cn(
                            'group flex min-h-[44px] items-stretch transition-colors hover:bg-surface-subtle/60',
                            highlighted && 'bg-primary/[0.04]',
                          )}
                        >
                          {/* Sticky Left Task Label Column (240px) */}
                          <div
                            onClick={() => setSelectedTaskId(task.id)}
                            className={cn(
                              'sticky left-0 z-10 flex w-[240px] shrink-0 cursor-pointer items-center gap-2 border-r border-border bg-card px-3 py-1.5 transition-colors group-hover:bg-surface-subtle',
                              highlighted && 'bg-primary/[0.04]',
                            )}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleMoveStatus(task, nextStatus(task.status));
                              }}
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
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTaskId(task.id);
                              }}
                              title={task.title}
                              className={cn(
                                'min-w-0 flex-1 truncate text-left text-[12.5px] font-medium text-heading transition-colors hover:text-primary',
                                task.status === 'done' && 'line-through opacity-60',
                              )}
                            >
                              {task.title}
                            </button>
                            <span
                              title={task.assignee_name}
                              className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-surface-subtle font-mono text-[9px] font-semibold text-heading"
                            >
                              {initialsFor(task.assignee_name)}
                            </span>
                          </div>

                          {/* 14-Day Grid Track */}
                          <div className="relative flex-1">
                            {/* Crisp vertical day grid lines */}
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 grid grid-cols-14"
                            >
                              {ganttWindow.days.map((day) => (
                                <div
                                  key={day.iso}
                                  className={cn(
                                    'border-l border-divider first:border-l-0',
                                    day.isToday
                                      ? 'bg-primary/[0.04]'
                                      : day.isWeekend
                                        ? 'bg-surface-sunken/55'
                                        : '',
                                  )}
                                />
                              ))}
                            </div>

                            {/* Highlighted Today vertical indicator line */}
                            {ganttWindow.todayIdx >= 0 &&
                            ganttWindow.todayIdx < GANTT_WINDOW_DAYS ? (
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-y-0 z-[2] w-[1.5px]"
                                style={{
                                  left: `${((ganttWindow.todayIdx + 0.5) / GANTT_WINDOW_DAYS) * 100}%`,
                                  backgroundColor: 'var(--primary)',
                                  opacity: 0.55,
                                }}
                              />
                            ) : null}

                            {/* Colored Horizontal Bar or Off-Window Jump Pill */}
                            <div className="relative z-[3] flex h-full items-center">
                              {isBeforeWindow ? (
                                <div className="ml-2 flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTaskId(task.id)}
                                    className={cn(
                                      'inline-flex h-7 items-center gap-1.5 rounded-[5px] border px-2 text-[11px] font-medium transition-colors',
                                      ganttBarClass(task, isOverdue),
                                    )}
                                  >
                                    <ChevronLeft className="size-3 shrink-0" aria-hidden="true" />
                                    <span className="font-mono text-[10.5px] tabular-nums">
                                      {shortAnchor}
                                    </span>
                                    <span className="max-w-[140px] truncate">{task.title}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setGanttOffsetDays(
                                        diffCalendarDays(anchorDate, ganttWindow.today) +
                                          GANTT_DAYS_BACK -
                                          4,
                                      )
                                    }
                                    title={`Center timeline on ${shortAnchor}`}
                                    className="rounded-[5px] border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:border-border-strong hover:text-heading"
                                  >
                                    Jump
                                  </button>
                                </div>
                              ) : isAfterWindow ? (
                                <div className="ml-auto mr-2 flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setGanttOffsetDays(
                                        diffCalendarDays(anchorDate, ganttWindow.today) +
                                          GANTT_DAYS_BACK -
                                          8,
                                      )
                                    }
                                    title={`Center timeline on ${shortAnchor}`}
                                    className="rounded-[5px] border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:border-border-strong hover:text-heading"
                                  >
                                    Jump
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTaskId(task.id)}
                                    className={cn(
                                      'inline-flex h-7 items-center gap-1.5 rounded-[5px] border px-2 text-[11px] font-medium transition-colors',
                                      ganttBarClass(task, isOverdue),
                                    )}
                                  >
                                    <span className="max-w-[140px] truncate">{task.title}</span>
                                    <span className="font-mono text-[10.5px] tabular-nums">
                                      {shortAnchor}
                                    </span>
                                    <ChevronRight className="size-3 shrink-0" aria-hidden="true" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setSelectedTaskId(task.id)}
                                  title={`${task.title} (${st.label}${slotTimeLabel ? ` · ${slotTimeLabel}` : ` · ${shortAnchor}`})`}
                                  style={{
                                    left: `calc(${leftPct}% + 3px)`,
                                    width: `calc(${widthPct}% - 6px)`,
                                  }}
                                  className={cn(
                                    'absolute flex h-7 items-center gap-1.5 overflow-hidden border px-2 text-left text-[11px] font-medium transition-colors',
                                    clippedLeft ? 'rounded-l-none' : 'rounded-l-[5px]',
                                    clippedRight ? 'rounded-r-none' : 'rounded-r-[5px]',
                                    ganttBarClass(task, isOverdue),
                                  )}
                                >
                                  {task.scheduled_slot ? (
                                    <CalendarClock
                                      className="size-3 shrink-0 opacity-90"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <span
                                      className={cn(
                                        'studio-pill-dot shrink-0',
                                        isOverdue ? 'bg-[var(--studio-red)]' : st.dotClass,
                                      )}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="min-w-0 flex-1 truncate">
                                    {slotTimeLabel ? `${slotTimeLabel} · ` : ''}
                                    {task.title}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Unscheduled Tray Neatly Tucked Below */}
          <section aria-label="Unscheduled tasks tray" className="studio-panel overflow-hidden">
            <div className="flex h-9 items-center justify-between border-b border-border bg-surface-sunken px-3.5">
              <div className="flex items-center gap-2">
                <span className="studio-pill-dot bg-[var(--studio-gray)]" aria-hidden="true" />
                <h2 className="text-[12.5px] font-semibold text-heading">Unscheduled Tray</h2>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {ganttUnscheduledTasks.length}
                </span>
              </div>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                Set a due date or time-block to place on Gantt
              </span>
            </div>
            {ganttUnscheduledTasks.length === 0 ? (
              <p className="px-3.5 py-4 text-xs text-muted-foreground">
                Every visible task is dated on the timeline above.
              </p>
            ) : (
              <div>{ganttUnscheduledTasks.map((task) => renderHairlineTaskRow(task))}</div>
            )}
          </section>
        </div>
      )}
        </DirectionalView>
      )}

      {/* Gr8r Studio Physics Slide-Over Task Detail Drawer (Rules 9 & 10: velocity dismiss + rubber-band resistance) */}
      <PhysicsDrawer
        open={Boolean(selectedTask)}
        onClose={() => {
          if (!timeBlockTask && !saveViewOpen) {
            setSelectedTaskId(null);
          }
        }}
        ariaLabel={selectedTask ? `Task details: ${selectedTask.title}` : 'Task details'}
        {...(drawerExpanded ? { className: 'w-[min(820px,calc(100vw-24px))]' } : {})}
      >
        {selectedTask ? (
          <>
            {/* Drawer Header */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-side px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="studio-pill">
                  <span
                    className={cn('studio-pill-dot', statusMeta(selectedTask.status).dotClass)}
                    aria-hidden="true"
                  />
                  <span>{statusMeta(selectedTask.status).label}</span>
                </span>
                <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                  {selectedTask.id.slice(0, 12)}
                </span>
                {updateTask.isPending ? (
                  <span className="font-mono text-[10px] text-primary">Saving...</span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <StudioTooltip
                  content={drawerExpanded ? 'Compact side drawer' : 'Expand drawer width'}
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={() => setDrawerExpanded((prev) => !prev)}
                    aria-label={drawerExpanded ? 'Dock as side drawer' : 'Expand to center modal'}
                    className="studio-press inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                  >
                    {drawerExpanded ? (
                      <Minimize2 className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Maximize2 className="size-3.5" aria-hidden="true" />
                    )}
                  </button>
                </StudioTooltip>
                <StudioTooltip content="Close drawer" shortcut="Esc" side="bottom">
                  <button
                    type="button"
                    onClick={() => setSelectedTaskId(null)}
                    aria-label="Close task detail drawer"
                    className="studio-press inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </StudioTooltip>
              </div>
            </div>

            {/* Drawer Body */}
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
              {/* Inline Editable Title */}
              <div className="space-y-1.5">
                <label htmlFor="task-drawer-title" className="sr-only">
                  Task title
                </label>
                <input
                  id="task-drawer-title"
                  type="text"
                  value={drawerTitle}
                  onChange={(e) => setDrawerTitle(e.target.value)}
                  onBlur={() => void handleSaveDrawerTitle()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="Task title"
                  className={cn(
                    'w-full rounded-[6px] border border-transparent bg-transparent px-1.5 py-1 font-display text-[19px] font-semibold leading-snug tracking-[-0.02em] text-heading transition-colors hover:border-border focus:border-primary focus:bg-surface-subtle/60 focus:outline-none',
                    selectedTask.status === 'done' && 'line-through opacity-70',
                  )}
                />

                {/* Quick Status Progression Bar */}
                <div className="pt-1">
                  <div
                    role="group"
                    aria-label="Quick status progression"
                    className="grid grid-cols-3 gap-1 rounded-[8px] border border-border bg-surface-subtle p-1"
                  >
                    {STATUS_COLUMNS.map((col, idx) => {
                      const active = selectedTask.status === col.id;
                      const currentIdx = STATUS_COLUMNS.findIndex(
                        (c) => c.id === selectedTask.status,
                      );
                      const passed = idx < currentIdx;
                      const meta = statusMeta(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => void handleMoveStatus(selectedTask, col.id)}
                          aria-pressed={active}
                          className={cn(
                            'studio-press flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-2 text-xs font-medium',
                            active
                              ? 'bg-card text-heading shadow-xs ring-1 ring-border'
                              : passed
                                ? 'text-heading/80 hover:bg-card/60'
                                : 'text-muted-foreground hover:bg-card/60 hover:text-heading',
                          )}
                        >
                          {passed || (active && col.id === 'done') ? (
                            <Check
                              className="size-3 text-[var(--studio-green)]"
                              aria-hidden="true"
                            />
                          ) : (
                            <span
                              className={cn('studio-pill-dot', meta.dotClass)}
                              aria-hidden="true"
                            />
                          )}
                          <span>{col.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Clean 2-Column Property Grid */}
              <div className="rounded-[8px] border border-border bg-surface-sunken/70">
                <div className="grid grid-cols-1 divide-y divide-divider sm:grid-cols-2 sm:divide-y-0">
                  {/* Status Selector */}
                  <div className="grid gap-1 border-b border-divider p-3 sm:border-r">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                      Status
                    </span>
                    <select
                      aria-label="Task status"
                      value={selectedTask.status}
                      onChange={(e) =>
                        void handleMoveStatus(selectedTask, e.target.value as MacroTaskStatus)
                      }
                      className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-heading focus:border-primary focus:outline-none"
                    >
                      {STATUS_COLUMNS.map((col) => (
                        <option key={col.id} value={col.id}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Priority Selector */}
                  <div className="grid gap-1 border-b border-divider p-3">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                      Priority
                    </span>
                    <select
                      aria-label="Task priority"
                      value={selectedTask.priority}
                      onChange={(e) =>
                        void handleChangePriority(
                          selectedTask,
                          e.target.value as MacroTaskPriority,
                        )
                      }
                      className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-heading focus:border-primary focus:outline-none"
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {priorityMeta(p).label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Assignee Founder Selector */}
                  <div className="grid gap-1 border-b border-divider p-3 sm:border-r">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                      Assignee
                    </span>
                    <select
                      aria-label="Task assignee"
                      value={selectedTask.assignee_email}
                      onChange={(e) => void handleChangeAssignee(selectedTask, e.target.value)}
                      className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-heading focus:border-primary focus:outline-none"
                    >
                      {!FOUNDERS.some((f) => f.email === selectedTask.assignee_email) ? (
                        <option value={selectedTask.assignee_email}>
                          {selectedTask.assignee_name}
                        </option>
                      ) : null}
                      {FOUNDERS.map((f) => (
                        <option key={f.email} value={f.email}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Due Date Picker */}
                  <div className="grid gap-1 border-b border-divider p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                        Due Date
                      </span>
                      {selectedTask.due_date ? (
                        <button
                          type="button"
                          onClick={() => void handleChangeDueDate(selectedTask, null)}
                          className="studio-press font-mono text-[10px] text-muted-foreground hover:text-heading"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                    <div className="relative flex items-center">
                      <Calendar
                        className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <input
                        type="date"
                        aria-label="Task due date"
                        value={selectedTask.due_date ?? ''}
                        onChange={(e) =>
                          void handleChangeDueDate(selectedTask, e.target.value || null)
                        }
                        className="h-8 w-full rounded-[6px] border border-border bg-card pl-8 pr-2.5 font-mono text-xs text-heading focus:border-primary focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Calendar Time-Block Summary + Quick Schedule */}
                  <div className="grid gap-1.5 border-b border-divider p-3 sm:border-b-0 sm:border-r">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                      Calendar Time-Block
                    </span>
                    {formatSlotLabel(selectedTask) ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="studio-pill border-primary/25 bg-success-soft/70 text-success-text">
                          <CalendarClock className="size-3" aria-hidden="true" />
                          <span className="font-mono text-[10.5px] tabular-nums">
                            {formatSlotLabel(selectedTask)}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setTimeBlockTask(selectedTask);
                            setSlotDate(selectedTask.due_date || todayDateInput());
                          }}
                          className="studio-press inline-flex h-6 items-center rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-surface-subtle"
                        >
                          Reschedule
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleClearTimeBlock(selectedTask)}
                          className="studio-press text-[11px] font-medium text-muted-foreground hover:text-heading"
                        >
                          Clear
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">Not scheduled</span>
                        <button
                          type="button"
                          onClick={() => {
                            setTimeBlockTask(selectedTask);
                            setSlotDate(selectedTask.due_date || todayDateInput());
                          }}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-[11.5px] font-medium text-heading hover:bg-surface-subtle"
                        >
                          <CalendarClock className="size-3 text-primary" aria-hidden="true" />
                          <span>Schedule</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Linked Entity Pill + Split View Launch */}
                  <div className="grid gap-1.5 p-3">
                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                      Linked Entity
                    </span>
                    {selectedTask.source_ref ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          to={selectedTask.source_ref.href}
                          className="studio-pill max-w-[180px] hover:border-border-strong"
                        >
                          <Link2
                            className="size-3 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="truncate text-heading">
                            {selectedTask.source_ref.label}
                          </span>
                          <ExternalLink
                            className="size-2.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            openSplit(normalizeSplitRoute(selectedTask.source_ref!.href));
                            setSelectedTaskId(null);
                          }}
                          className="studio-press inline-flex h-6 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2 text-[11px] font-medium text-heading hover:bg-surface-subtle"
                        >
                          <Columns2 className="size-3 text-primary" aria-hidden="true" />
                          <span>Split View</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">No linked source</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Plane Delivery Extensions: Cycle, Module, Story Points, Sub-tasks & Blocker Relations */}
              <TaskRelationsAndPlaneSection
                task={selectedTask as PlaneMacroTask}
                allTasks={planeTasks}
                cycles={cycles}
                modules={modules}
                onSelectTask={(id) => setSelectedTaskId(id)}
              />

              {/* Tags if present */}
              {selectedTask.tags.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Tag className="size-3 text-muted-foreground" aria-hidden="true" />
                  {selectedTask.tags.map((tag) => (
                    <span key={tag} className="studio-pill font-mono text-[10.5px]">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}

              {/* Notes & Description */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="task-drawer-notes"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading"
                  >
                    <FileText className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <span>Notes &amp; Description</span>
                  </label>
                  {drawerDescription !== (selectedTask.description ?? '') ? (
                    <button
                      type="button"
                      disabled={updateTask.isPending}
                      onClick={() => void handleSaveDrawerDescription()}
                      className="studio-press inline-flex h-6 items-center rounded-[6px] bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                    >
                      Save notes
                    </button>
                  ) : null}
                </div>
                <textarea
                  id="task-drawer-notes"
                  rows={6}
                  value={drawerDescription}
                  onChange={(e) => setDrawerDescription(e.target.value)}
                  onBlur={() => void handleSaveDrawerDescription()}
                  placeholder="Add context, call notes, acceptance criteria, or follow-up steps..."
                  className="w-full resize-y rounded-[8px] border border-border bg-surface-subtle/60 p-3 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </div>

              {/* Additional Entity Mentions if present */}
              {selectedTask.mentions.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                    Referenced Entities
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedTask.mentions.map((mention) => (
                      <div key={`${mention.kind}-${mention.id}`} className="studio-pill">
                        <Link to={mention.href} className="font-medium text-heading hover:underline">
                          @{mention.label}
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            openSplit(normalizeSplitRoute(mention.href));
                            setSelectedTaskId(null);
                          }}
                          aria-label={`Open ${mention.label} in Split View`}
                          className="studio-press ml-0.5 text-muted-foreground hover:text-heading"
                        >
                          <Columns2 className="size-2.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Drawer Footer */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-surface-side px-4 py-2.5">
              <div className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                Updated {formatShortTimestamp(selectedTask.updated_at)}
              </div>
              <button
                type="button"
                disabled={deleteTask.isPending}
                onClick={() => void handleDeleteTask(selectedTask)}
                className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-danger/35 bg-danger-soft/60 px-2.5 text-xs font-medium text-danger hover:bg-danger-soft disabled:opacity-50"
              >
                <Trash2 className="size-3" aria-hidden="true" />
                <span>Delete task</span>
              </button>
            </div>
          </>
        ) : null}
      </PhysicsDrawer>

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

      {/* Gr8r Studio Floating Multi-Select Bulk Action Bar + 1-Click Undo */}
      <TaskBulkActionBar
        selectedTasks={selectedBulkTasks}
        cycles={cycles}
        onClearSelection={() => setSelectedBulkIds([])}
      />
    </div>
  );
}
