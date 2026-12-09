import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArrowRight,
  Boxes,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  ExternalLink,
  Flag,
  FolderKanban,
  GitBranch,
  Inbox,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TrendingDown,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ErrorShakeField, SmoothDisclosure } from '@/components/ui/motion-primitives';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import {
  type MacroTaskPriority,
  type MacroTaskStatus,
} from '@/lib/macro-workspace';
import { LUXURY_EASE, LUXURY_ENTER_SCALE, prefersReducedMotion } from '@/lib/motion';
import {
  computeCycleBreakdown,
  deriveCycleStatus,
  PLANE_STATE_GROUPS,
  STORY_POINT_OPTIONS,
  taskPointsFor,
  taskStateGroupFor,
  useAddTaskRelation,
  useBulkUpdateTasks,
  useCreateIntakeItem,
  useCreatePlaneSubtask,
  useCreateWorkspaceCycle,
  useCreateWorkspaceModule,
  useCycleBurndown,
  useDecideIntakeItem,
  usePatchPlaneTask,
  useRemoveTaskRelation,
  useRolloverCycle,
  useTaskRelations,
  useUpdateWorkspaceModule,
  useWorkspaceCycles,
  useWorkspaceIntake,
  useWorkspaceModules,
  type CycleBurndownPoint,
  type DerivedCycleStatus,
  type IntakeItemRecord,
  type IntakeStatus,
  type PlaneMacroTask,
  type TaskRelationKind,
  type TaskStateGroup,
  type WorkspaceCycleSummary,
  type WorkspaceModuleStatus,
  type WorkspaceModuleSummary,
} from '@/lib/plane-and-workflows';

const FOUNDERS = [
  { name: 'Tony Walteur', email: 'tony.walteur@gmail.com' },
  { name: 'Vincent Maquis', email: 'vincent.maquis@gmail.com' },
  { name: 'Yanez Sondagur', email: 'yanezsondagur@gmail.com' },
] as const;

const MODULE_STATUSES: readonly {
  id: WorkspaceModuleStatus;
  label: string;
  dotClass: string;
  pillClass: string;
}[] = [
  {
    id: 'backlog',
    label: 'Backlog',
    dotClass: 'bg-[var(--studio-gray)]',
    pillClass: 'border-border bg-surface-subtle text-muted-foreground',
  },
  {
    id: 'planned',
    label: 'Planned',
    dotClass: 'bg-[var(--studio-blue)]',
    pillClass: 'border-border bg-card text-foreground',
  },
  {
    id: 'in_progress',
    label: 'In Progress',
    dotClass: 'bg-[var(--studio-amber)]',
    pillClass: 'border-eclaircie/50 bg-warning-soft/75 text-warning-text',
  },
  {
    id: 'paused',
    label: 'Paused',
    dotClass: 'bg-[var(--studio-orange)]',
    pillClass: 'border-border-strong bg-surface-sunken text-muted-foreground',
  },
  {
    id: 'completed',
    label: 'Completed',
    dotClass: 'bg-[var(--studio-green)]',
    pillClass: 'border-primary/25 bg-success-soft text-success-text',
  },
];

const RELATION_KINDS: readonly {
  id: TaskRelationKind;
  label: string;
  dotClass: string;
  pillClass: string;
}[] = [
  {
    id: 'blocked_by',
    label: 'Blocked by',
    dotClass: 'bg-[var(--studio-red)]',
    pillClass: 'border-danger/35 bg-danger-soft/65 text-danger',
  },
  {
    id: 'blocking',
    label: 'Blocking',
    dotClass: 'bg-[var(--studio-orange)]',
    pillClass: 'border-eclaircie/50 bg-warning-soft/75 text-warning-text',
  },
  {
    id: 'relates_to',
    label: 'Relates to',
    dotClass: 'bg-[var(--studio-teal)]',
    pillClass: 'border-border bg-card text-foreground',
  },
  {
    id: 'duplicate',
    label: 'Duplicate of',
    dotClass: 'bg-[var(--studio-gray)]',
    pillClass: 'border-border bg-surface-subtle text-muted-foreground',
  },
];

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${(parts[0] ?? '')[0] ?? ''}${(parts[parts.length - 1] ?? '')[0] ?? ''}`.toUpperCase();
}

function isSafeHttpUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function cycleStatusMeta(status: DerivedCycleStatus): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  if (status === 'current') {
    return {
      label: 'Current',
      dotClass: 'bg-[var(--studio-green)]',
      pillClass: 'border-primary/30 bg-success-soft text-success-text',
    };
  }
  if (status === 'upcoming') {
    return {
      label: 'Upcoming',
      dotClass: 'bg-[var(--studio-blue)]',
      pillClass: 'border-border-strong bg-surface-subtle text-heading',
    };
  }
  return {
    label: 'Completed',
    dotClass: 'bg-[var(--studio-gray)]',
    pillClass: 'border-border bg-surface-sunken text-muted-foreground',
  };
}

function moduleStatusMeta(status: WorkspaceModuleStatus) {
  return MODULE_STATUSES.find((s) => s.id === status) ?? MODULE_STATUSES[0]!;
}

// ============================================================================
// SVG Plane Burndown Chart (Ideal Dashed vs Actual Remaining Curve)
// ============================================================================

interface CycleBurndownChartProps {
  cycle: WorkspaceCycleSummary;
  fallbackTotalTasks: number;
  fallbackTotalPoints: number;
}

function CycleBurndownChart({
  cycle,
  fallbackTotalTasks,
  fallbackTotalPoints,
}: CycleBurndownChartProps) {
  const burndownQuery = useCycleBurndown(cycle.id);
  const [metric, setMetric] = useState<'tasks' | 'points'>('tasks');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const series: CycleBurndownPoint[] = useMemo(() => {
    const fromEndpoint = burndownQuery.data?.series ?? [];
    if (fromEndpoint.length >= 2) return fromEndpoint;
    const fromCycle = cycle.burndown ?? [];
    if (fromCycle.length >= 2) return fromCycle;
    // Graceful baseline when a new sprint has not yet logged daily points
    const totalT = burndownQuery.data?.total_tasks || fallbackTotalTasks;
    const totalP = burndownQuery.data?.total_points || fallbackTotalPoints;
    const start = cycle.start_date || todayIso();
    const end = cycle.end_date || addDaysIso(14);
    return [
      {
        date: start,
        ideal_tasks: totalT,
        remaining_tasks: totalT,
        ideal_points: totalP,
        remaining_points: totalP,
      },
      {
        date: end,
        ideal_tasks: 0,
        remaining_tasks: null,
        ideal_points: 0,
        remaining_points: null,
      },
    ];
  }, [
    burndownQuery.data,
    cycle.burndown,
    cycle.start_date,
    cycle.end_date,
    fallbackTotalTasks,
    fallbackTotalPoints,
  ]);

  const isLiveSeries =
    (burndownQuery.data?.series?.length ?? 0) >= 2 || (cycle.burndown?.length ?? 0) >= 2;

  const chart = useMemo(() => {
    const width = 640;
    const height = 216;
    const padL = 40;
    const padR = 18;
    const padT = 18;
    const padB = 30;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const getIdeal = (p: CycleBurndownPoint) =>
      metric === 'tasks' ? p.ideal_tasks : p.ideal_points;
    const getActual = (p: CycleBurndownPoint) =>
      metric === 'tasks' ? p.remaining_tasks : p.remaining_points;

    let maxVal = 1;
    for (const pt of series) {
      maxVal = Math.max(maxVal, getIdeal(pt), getActual(pt) ?? 0);
    }
    const yCeil = Math.max(1, Math.ceil(maxVal * 1.1));
    const denom = Math.max(1, series.length - 1);

    const xAt = (idx: number) => padL + (idx / denom) * innerW;
    const yAt = (val: number) => padT + innerH - (Math.max(0, val) / yCeil) * innerH;

    const idealPoints = series.map((pt, idx) => ({
      idx,
      date: pt.date,
      x: xAt(idx),
      y: yAt(getIdeal(pt)),
      ideal: getIdeal(pt),
      actual: getActual(pt),
    }));

    const actualPoints = idealPoints
      .filter((pt) => pt.actual !== null)
      .map((pt) => ({
        ...pt,
        yActual: yAt(pt.actual ?? 0),
      }));

    const idealPath = idealPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');

    const actualPath = actualPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.yActual.toFixed(1)}`)
      .join(' ');

    const areaPath =
      actualPoints.length >= 2
        ? `${actualPath} L ${actualPoints[actualPoints.length - 1]!.x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${actualPoints[0]!.x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
        : '';

    const yTicks = [0, Math.round(yCeil / 2), yCeil];

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerH,
      yCeil,
      idealPoints,
      actualPoints,
      idealPath,
      actualPath,
      areaPath,
      yTicks,
      yAt,
    };
  }, [series, metric]);

  const activePoint =
    hoveredIdx !== null
      ? chart.idealPoints[hoveredIdx] ?? null
      : chart.actualPoints[chart.actualPoints.length - 1] ?? chart.idealPoints[0] ?? null;

  const paceDelta =
    activePoint && activePoint.actual !== null
      ? Number((activePoint.actual - activePoint.ideal).toFixed(1))
      : null;

  return (
    <div className="rounded-[8px] border border-border bg-surface-sunken/70 p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
            <TrendingDown className="size-3.5 text-primary" aria-hidden="true" />
            <span>Sprint Burndown</span>
          </span>
          <span className="inline-flex items-center gap-3 font-mono text-[10.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-[1.5px] w-4 border-t border-dashed border-muted-foreground"
                aria-hidden="true"
              />
              Ideal
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[2px] w-4 rounded-full bg-primary" aria-hidden="true" />
              Actual Remaining
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {activePoint ? (
            <span className="studio-pill font-mono text-[10.5px] tabular-nums">
              <span>{formatShortDate(activePoint.date)}</span>
              <span className="text-muted-foreground">·</span>
              <span>Ideal {activePoint.ideal.toFixed(1)}</span>
              {activePoint.actual !== null ? (
                <>
                  <span className="text-muted-foreground">·</span>
                  <span className="font-semibold text-heading">
                    Rem {activePoint.actual}
                  </span>
                </>
              ) : null}
              {paceDelta !== null ? (
                <span
                  className={cn(
                    'ml-0.5 font-semibold',
                    paceDelta <= 0 ? 'text-[var(--studio-green)]' : 'text-[var(--studio-amber)]',
                  )}
                >
                  ({paceDelta <= 0 ? `${paceDelta}` : `+${paceDelta}`})
                </span>
              ) : null}
            </span>
          ) : null}

          <div className="studio-seg" role="group" aria-label="Burndown metric">
            <button
              type="button"
              data-active={metric === 'tasks' ? 'true' : 'false'}
              onClick={() => setMetric('tasks')}
              className="studio-seg-btn studio-press"
            >
              Tasks
            </button>
            <button
              type="button"
              data-active={metric === 'points' ? 'true' : 'false'}
              onClick={() => setMetric('points')}
              className="studio-seg-btn studio-press"
            >
              Story Points
            </button>
          </div>
        </div>
      </div>

      <div className="relative w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          role="img"
          aria-label={`Burndown chart for ${cycle.name} by ${metric === 'tasks' ? 'tasks' : 'story points'}`}
          className="h-auto min-w-[420px] w-full select-none"
        >
          <defs>
            <linearGradient id={`burndown-fill-${cycle.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.20" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal hairline gridlines + Y labels */}
          {chart.yTicks.map((tick) => {
            const y = chart.yAt(tick);
            return (
              <g key={tick}>
                <line
                  x1={chart.padL}
                  x2={chart.width - chart.padR}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                  strokeWidth="1"
                />
                <text
                  x={chart.padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Area under actual remaining curve */}
          {chart.areaPath ? (
            <path d={chart.areaPath} fill={`url(#burndown-fill-${cycle.id})`} />
          ) : null}

          {/* Ideal dashed burndown reference line */}
          {chart.idealPath ? (
            <path
              d={chart.idealPath}
              fill="none"
              stroke="var(--text-4)"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
          ) : null}

          {/* Actual remaining curve */}
          {chart.actualPath ? (
            <path
              d={chart.actualPath}
              fill="none"
              stroke="var(--primary)"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {/* Interactive nodes for each actual data point */}
          {chart.actualPoints.map((pt) => {
            const isActive = hoveredIdx === pt.idx;
            return (
              <g
                key={pt.date}
                onMouseEnter={() => setHoveredIdx(pt.idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={pt.x}
                  cy={pt.yActual}
                  r={isActive ? 5 : 3.25}
                  fill="var(--card)"
                  stroke="var(--primary)"
                  strokeWidth={isActive ? 2.5 : 2}
                >
                  <title>
                    {`${formatShortDate(pt.date)}: ${pt.actual ?? 0} remaining (ideal ${pt.ideal.toFixed(1)})`}
                  </title>
                </circle>
              </g>
            );
          })}

          {/* X-axis start, midpoint, end labels */}
          {chart.idealPoints.length > 0 ? (
            <>
              <text
                x={chart.padL}
                y={chart.height - 8}
                textAnchor="start"
                fill="var(--text-3)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {formatShortDate(chart.idealPoints[0]!.date)}
              </text>
              {chart.idealPoints.length >= 3 ? (
                <text
                  x={chart.padL + (chart.width - chart.padL - chart.padR) / 2}
                  y={chart.height - 8}
                  textAnchor="middle"
                  fill="var(--text-3)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {formatShortDate(
                    chart.idealPoints[Math.floor(chart.idealPoints.length / 2)]!.date,
                  )}
                </text>
              ) : null}
              <text
                x={chart.width - chart.padR}
                y={chart.height - 8}
                textAnchor="end"
                fill="var(--text-3)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {formatShortDate(chart.idealPoints[chart.idealPoints.length - 1]!.date)}
              </text>
            </>
          ) : null}
        </svg>
      </div>

      {!isLiveSeries ? (
        <p className="mt-1.5 font-mono text-[10.5px] text-muted-foreground">
          Baseline guideline active. Daily remaining points update automatically as sprint tasks move.
        </p>
      ) : null}
    </div>
  );
}

// ============================================================================
// 1. Plane Cycles (Sprints) Panel
// ============================================================================

export interface PlaneCyclesPanelProps {
  tasks: readonly PlaneMacroTask[];
  onSelectTask: (taskId: string) => void;
}

export function PlaneCyclesPanel({ tasks, onSelectTask }: PlaneCyclesPanelProps) {
  const cyclesQuery = useWorkspaceCycles();
  const createCycle = useCreateWorkspaceCycle();
  const rolloverCycle = useRolloverCycle();

  const cycles = cyclesQuery.data?.cycles ?? [];

  const [selectedCycleId, setSelectedCycleId] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState<TaskStateGroup | null>(null);

  // New Cycle inline creator
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState(todayIso());
  const [endDate, setEndDate] = useState(addDaysIso(14));
  const [ownerEmail, setOwnerEmail] = useState<string>(FOUNDERS[0].email);
  const [nameShakeKey, setNameShakeKey] = useState(0);
  const [nameInvalid, setNameInvalid] = useState(false);

  // Rollover confirmation disclosure
  const [rolloverOpen, setRolloverOpen] = useState(false);
  const [targetCycleId, setTargetCycleId] = useState<string>('');
  const [nextCycleName, setNextCycleName] = useState('');

  const activeCycle = useMemo(() => {
    if (cycles.length === 0) return null;
    if (selectedCycleId) {
      const found = cycles.find((c) => c.id === selectedCycleId);
      if (found) return found;
    }
    const current = cycles.find((c) => deriveCycleStatus(c) === 'current');
    return current ?? cycles[0] ?? null;
  }, [cycles, selectedCycleId]);

  useEffect(() => {
    setGroupFilter(null);
    setRolloverOpen(false);
  }, [activeCycle?.id]);

  const upcomingTargets = useMemo(
    () =>
      cycles.filter(
        (c) => c.id !== activeCycle?.id && deriveCycleStatus(c) !== 'completed',
      ),
    [cycles, activeCycle?.id],
  );

  const breakdown = useMemo(
    () => (activeCycle ? computeCycleBreakdown(activeCycle, tasks) : null),
    [activeCycle, tasks],
  );

  const visibleCycleTasks = useMemo(() => {
    if (!breakdown) return [];
    if (!groupFilter) return breakdown.cycleTasks;
    return breakdown.cycleTasks.filter((t) => taskStateGroupFor(t) === groupFilter);
  }, [breakdown, groupFilter]);

  async function handleCreateCycle(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameInvalid(true);
      setNameShakeKey((k) => k + 1);
      return;
    }
    if (endDate < startDate) {
      toast.error({ title: 'End date must be on or after start date' });
      return;
    }
    setNameInvalid(false);
    try {
      const res = await createCycle.mutateAsync({
        name: trimmed,
        ...(description.trim() ? { description: description.trim() } : {}),
        start_date: startDate,
        end_date: endDate,
        owner_email: ownerEmail,
      });
      setSelectedCycleId(res.cycle.id);
      setName('');
      setDescription('');
      setCreateOpen(false);
      toast.success({
        title: `Cycle "${res.cycle.name}" created`,
        description: `${formatShortDate(res.cycle.start_date)} to ${formatShortDate(res.cycle.end_date)}`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not create cycle',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRollover(event: FormEvent) {
    event.preventDefault();
    if (!activeCycle) return;
    try {
      const res = await rolloverCycle.mutateAsync({
        cycleId: activeCycle.id,
        target_cycle_id: targetCycleId || null,
        ...(targetCycleId ? {} : { next_cycle_name: nextCycleName.trim() || `${activeCycle.name} (Next)` }),
      });
      setRolloverOpen(false);
      setNextCycleName('');
      if (res.target_cycle) {
        setSelectedCycleId(res.target_cycle.id);
      }
      const rolledCount = res.rolled_over_count ?? res.moved_count ?? 0;
      toast.success({
        title: `Completed "${res.closed_cycle.name}"`,
        description:
          rolledCount > 0
            ? `Snapshot frozen. Rolled over ${rolledCount} incomplete task(s) to ${res.target_cycle?.name ?? 'next sprint'}.`
            : 'Immutable completion snapshot frozen with zero open spillover.',
      });
    } catch (err) {
      toast.error({
        title: 'Rollover failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="grid gap-4">
      {/* Header Toolbar */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Sprint Velocity &amp; Burndown
          </p>
          <h2 className="text-[15px] font-semibold text-heading">
            Cycles ({cycles.length})
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cycles.length > 0 ? (
            <div className="studio-seg max-w-full overflow-x-auto" role="tablist" aria-label="Select sprint cycle">
              {cycles.map((c) => {
                const st = deriveCycleStatus(c);
                const meta = cycleStatusMeta(st);
                const active = activeCycle?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => setSelectedCycleId(c.id)}
                    className="studio-seg-btn studio-press"
                  >
                    <span className={cn('studio-pill-dot', meta.dotClass)} aria-hidden="true" />
                    <span className="max-w-[140px] truncate">{c.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setCreateOpen((prev) => !prev)}
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New Cycle</span>
          </button>
        </div>
      </div>

      {/* Inline New Cycle Form */}
      <SmoothDisclosure open={createOpen}>
        <form
          onSubmit={(e) => void handleCreateCycle(e)}
          className="studio-panel grid gap-3 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-heading">Create Sprint Cycle</h3>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="studio-press text-xs text-muted-foreground hover:text-heading"
            >
              Close
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <label htmlFor="new-cycle-name" className="mb-1 block text-[11.5px] font-medium text-heading">
                Cycle name
              </label>
              <ErrorShakeField shakeKey={nameShakeKey} invalid={nameInvalid}>
                <input
                  id="new-cycle-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameInvalid && e.target.value.trim()) setNameInvalid(false);
                  }}
                  placeholder="e.g. Sprint 14: Enterprise Q2 Push"
                  className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </ErrorShakeField>
            </div>
            <div>
              <label htmlFor="new-cycle-start" className="mb-1 block text-[11.5px] font-medium text-heading">
                Start date
              </label>
              <input
                id="new-cycle-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-cycle-end" className="mb-1 block text-[11.5px] font-medium text-heading">
                End date
              </label>
              <input
                id="new-cycle-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_200px_auto] md:items-end">
            <div>
              <label htmlFor="new-cycle-desc" className="mb-1 block text-[11.5px] font-medium text-heading">
                Sprint goal / focus
              </label>
              <input
                id="new-cycle-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ship Plane sprint delivery, close 3 EMEA pilot deals..."
                className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-cycle-owner" className="mb-1 block text-[11.5px] font-medium text-heading">
                Cycle owner
              </label>
              <select
                id="new-cycle-owner"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                {FOUNDERS.map((f) => (
                  <option key={f.email} value={f.email}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={createCycle.isPending}
              className="studio-press inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{createCycle.isPending ? 'Creating...' : 'Create Cycle'}</span>
            </button>
          </div>
        </form>
      </SmoothDisclosure>

      {/* Active Sprint Card */}
      {!activeCycle || !breakdown ? (
        <div className="studio-panel border-dashed p-10 text-center">
          <RefreshCw className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-heading">No sprint cycles yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Create your first 2-week cycle to track state-group progress, story points, burndown, and rollover snapshots.
          </p>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="studio-press mt-4 inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Create First Cycle</span>
          </button>
        </div>
      ) : (
        <section className="studio-panel grid gap-4 p-4" aria-label={`Active cycle ${activeCycle.name}`}>
          {/* Top metadata row */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-divider pb-3.5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'studio-pill',
                    cycleStatusMeta(deriveCycleStatus(activeCycle)).pillClass,
                  )}
                >
                  <span
                    className={cn(
                      'studio-pill-dot',
                      cycleStatusMeta(deriveCycleStatus(activeCycle)).dotClass,
                    )}
                    aria-hidden="true"
                  />
                  <span>{cycleStatusMeta(deriveCycleStatus(activeCycle)).label}</span>
                </span>
                <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-heading">
                  {activeCycle.name}
                </h3>
                <span className="studio-pill font-mono text-[10.5px] tabular-nums">
                  <Calendar className="size-3 text-muted-foreground" aria-hidden="true" />
                  {formatShortDate(activeCycle.start_date)} to {formatShortDate(activeCycle.end_date)}
                </span>
              </div>
              {activeCycle.description ? (
                <p className="text-xs text-muted-foreground">{activeCycle.description}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1 font-mono text-[11px] tabular-nums">
                <span className="font-semibold text-heading">{breakdown.progressPct}%</span>
                <span className="text-muted-foreground">·</span>
                <span>
                  {breakdown.completedTasks}/{breakdown.totalTasks} tasks
                </span>
                <span className="text-muted-foreground">·</span>
                <span>
                  {breakdown.completedPoints}/{breakdown.totalPoints} pts
                </span>
              </div>

              {deriveCycleStatus(activeCycle) !== 'completed' ? (
                <StudioTooltip content="Freeze immutable cycle snapshot and carry open work to next sprint">
                  <button
                    type="button"
                    onClick={() => setRolloverOpen((prev) => !prev)}
                    className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-heading hover:bg-surface-subtle"
                  >
                    <Archive className="size-3.5 text-primary" aria-hidden="true" />
                    <span>Complete &amp; Rollover Incomplete Tasks</span>
                  </button>
                </StudioTooltip>
              ) : (
                <span className="studio-pill font-mono text-[10.5px]">
                  <CheckCircle2 className="size-3 text-[var(--studio-green)]" aria-hidden="true" />
                  Snapshot Frozen
                </span>
              )}
            </div>
          </div>

          {/* Rollover Disclosure Panel */}
          <SmoothDisclosure open={rolloverOpen}>
            <form
              onSubmit={(e) => void handleRollover(e)}
              className="grid gap-3 rounded-[8px] border border-border-strong bg-surface-sunken p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-heading">
                    Complete &amp; Rollover Incomplete Tasks
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                    Freezes an immutable completion snapshot of &ldquo;{activeCycle.name}&rdquo; and moves all unfinished tasks to your next sprint.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRolloverOpen(false)}
                  className="studio-press text-muted-foreground hover:text-heading"
                  aria-label="Close rollover options"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="rollover-target" className="mb-1 block text-[11px] font-medium text-heading">
                    Destination cycle
                  </label>
                  <select
                    id="rollover-target"
                    value={targetCycleId}
                    onChange={(e) => setTargetCycleId(e.target.value)}
                    className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="">Create new next sprint automatically</option>
                    {upcomingTargets.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({formatShortDate(c.start_date)} to {formatShortDate(c.end_date)})
                      </option>
                    ))}
                  </select>
                </div>
                {!targetCycleId ? (
                  <div>
                    <label htmlFor="rollover-next-name" className="mb-1 block text-[11px] font-medium text-heading">
                      Next sprint name
                    </label>
                    <input
                      id="rollover-next-name"
                      type="text"
                      value={nextCycleName}
                      onChange={(e) => setNextCycleName(e.target.value)}
                      placeholder={`${activeCycle.name} (Next)`}
                      className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                    />
                  </div>
                ) : null}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRolloverOpen(false)}
                  className="studio-press h-7 rounded-[6px] border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-surface-subtle"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rolloverCycle.isPending}
                  className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                >
                  <ArrowRight className="size-3" aria-hidden="true" />
                  <span>{rolloverCycle.isPending ? 'Rolling over...' : 'Confirm Complete & Rollover'}</span>
                </button>
              </div>
            </form>
          </SmoothDisclosure>

          {/* Clickable 6-State-Group Progress Bar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-mono uppercase tracking-wider text-muted-foreground">
                6-State-Group Progress (click any segment to filter)
              </span>
              {groupFilter ? (
                <button
                  type="button"
                  onClick={() => setGroupFilter(null)}
                  className="studio-press font-mono text-[10.5px] text-primary hover:underline"
                >
                  Clear filter ({groupFilter})
                </button>
              ) : null}
            </div>

            <div
              role="group"
              aria-label="Cycle 6-state-group progress bar"
              className="flex h-3 w-full overflow-hidden rounded-full border border-border bg-surface-sunken"
            >
              {PLANE_STATE_GROUPS.map((grp) => {
                const count = breakdown.groups[grp.id];
                if (count <= 0 || breakdown.totalTasks <= 0) return null;
                const widthPct = (count / breakdown.totalTasks) * 100;
                const isSelected = groupFilter === grp.id;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => setGroupFilter((prev) => (prev === grp.id ? null : grp.id))}
                    title={`${grp.label}: ${count} task(s)`}
                    aria-label={`Filter sprint tasks by ${grp.label} (${count})`}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: grp.barColor,
                    }}
                    className={cn(
                      'h-full transition-opacity',
                      groupFilter && !isSelected ? 'opacity-35 hover:opacity-75' : 'opacity-100',
                    )}
                  />
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {PLANE_STATE_GROUPS.map((grp) => {
                const count = breakdown.groups[grp.id];
                const isSelected = groupFilter === grp.id;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setGroupFilter((prev) => (prev === grp.id ? null : grp.id))}
                    className={cn(
                      'studio-pill studio-press cursor-pointer transition-colors',
                      isSelected && 'border-primary bg-surface-subtle text-heading ring-1 ring-primary/30',
                    )}
                  >
                    <span className={cn('studio-pill-dot', grp.dotClass)} aria-hidden="true" />
                    <span>{grp.label}</span>
                    <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Real SVG Burndown Chart */}
          <CycleBurndownChart
            cycle={activeCycle}
            fallbackTotalTasks={breakdown.totalTasks}
            fallbackTotalPoints={breakdown.totalPoints}
          />

          {/* Sprint Tasks Breakdown List */}
          <div className="rounded-[8px] border border-border overflow-hidden">
            <div className="flex items-center justify-between border-b border-border bg-surface-sunken px-3.5 py-2">
              <span className="text-xs font-semibold text-heading">
                Cycle Tasks ({visibleCycleTasks.length})
              </span>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {groupFilter ? `Filtered: ${groupFilter}` : 'All state groups'}
              </span>
            </div>
            {visibleCycleTasks.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                {groupFilter
                  ? `No tasks currently in "${groupFilter}".`
                  : 'No tasks assigned to this cycle yet. Assign tasks via the Task Drawer or Bulk Action Bar.'}
              </p>
            ) : (
              <div>
                {visibleCycleTasks.map((task) => {
                  const pts = taskPointsFor(task);
                  const sg = taskStateGroupFor(task);
                  const sgMeta = PLANE_STATE_GROUPS.find((g) => g.id === sg);
                  return (
                    <div
                      key={task.id}
                      onClick={() => onSelectTask(task.id)}
                      className="studio-row cursor-pointer justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={cn('studio-pill-dot', sgMeta?.dotClass ?? 'bg-[var(--studio-gray)]')}
                          aria-hidden="true"
                        />
                        <span
                          className={cn(
                            'truncate text-[13px] font-medium text-heading',
                            task.status === 'done' && 'line-through opacity-60',
                          )}
                        >
                          {task.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {pts > 0 ? (
                          <span className="studio-pill font-mono text-[10.5px] tabular-nums">
                            {pts} pts
                          </span>
                        ) : null}
                        <span className="studio-pill">{sgMeta?.label ?? sg}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {task.assignee_name.split(' ')[0]}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

// ============================================================================
// 2. Plane Modules (Initiatives) Panel
// ============================================================================

export interface PlaneModulesPanelProps {
  tasks: readonly PlaneMacroTask[];
  onSelectTask: (taskId: string) => void;
}

export function PlaneModulesPanel({ tasks, onSelectTask }: PlaneModulesPanelProps) {
  const modulesQuery = useWorkspaceModules();
  const createModule = useCreateWorkspaceModule();
  const updateModule = useUpdateWorkspaceModule();

  const modules = modulesQuery.data?.modules ?? [];

  const [statusFilter, setStatusFilter] = useState<'all' | WorkspaceModuleStatus>('all');
  const [expandedModuleId, setExpandedModuleId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // New module form
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<WorkspaceModuleStatus>('planned');
  const [leadEmail, setLeadEmail] = useState<string>(FOUNDERS[0].email);
  const [startDate, setStartDate] = useState(todayIso());
  const [targetDate, setTargetDate] = useState(addDaysIso(30));
  const [externalLink, setExternalLink] = useState('');
  const [nameShakeKey, setNameShakeKey] = useState(0);
  const [nameInvalid, setNameInvalid] = useState(false);

  const filteredModules = useMemo(() => {
    if (statusFilter === 'all') return modules;
    return modules.filter((m) => m.status === statusFilter);
  }, [modules, statusFilter]);

  async function handleCreateModule(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameInvalid(true);
      setNameShakeKey((k) => k + 1);
      return;
    }
    setNameInvalid(false);
    const founder = FOUNDERS.find((f) => f.email === leadEmail) ?? FOUNDERS[0];
    try {
      const res = await createModule.mutateAsync({
        name: trimmed,
        ...(description.trim() ? { description: description.trim() } : {}),
        status,
        lead_name: founder.name,
        lead_email: founder.email,
        ...(startDate ? { start_date: startDate } : {}),
        ...(targetDate ? { target_date: targetDate } : {}),
        ...(externalLink.trim() ? { external_link: externalLink.trim() } : {}),
      });
      setName('');
      setDescription('');
      setExternalLink('');
      setCreateOpen(false);
      toast.success({ title: `Module "${res.module.name}" created` });
    } catch (err) {
      toast.error({
        title: 'Could not create module',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleStatusChange(mod: WorkspaceModuleSummary, next: WorkspaceModuleStatus) {
    try {
      await updateModule.mutateAsync({ id: mod.id, patch: { status: next } });
      toast.success({ title: `${mod.name} marked ${moduleStatusMeta(next).label}` });
    } catch (err) {
      toast.error({
        title: 'Could not update module status',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="grid gap-4">
      <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Strategic Initiatives &amp; Workstreams
          </p>
          <h2 className="text-[15px] font-semibold text-heading">
            Modules ({filteredModules.length})
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="studio-seg flex-wrap" role="group" aria-label="Filter modules by status">
            <button
              type="button"
              data-active={statusFilter === 'all' ? 'true' : 'false'}
              onClick={() => setStatusFilter('all')}
              className="studio-seg-btn studio-press"
            >
              All
            </button>
            {MODULE_STATUSES.map((st) => (
              <button
                key={st.id}
                type="button"
                data-active={statusFilter === st.id ? 'true' : 'false'}
                onClick={() => setStatusFilter(st.id)}
                className="studio-seg-btn studio-press"
              >
                <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                <span>{st.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen((prev) => !prev)}
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New Module</span>
          </button>
        </div>
      </div>

      {/* Inline New Module Creator */}
      <SmoothDisclosure open={createOpen}>
        <form onSubmit={(e) => void handleCreateModule(e)} className="studio-panel grid gap-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-heading">Create Initiative Module</h3>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="studio-press text-xs text-muted-foreground hover:text-heading"
            >
              Close
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <label htmlFor="new-module-name" className="mb-1 block text-[11.5px] font-medium text-heading">
                Module name
              </label>
              <ErrorShakeField shakeKey={nameShakeKey} invalid={nameInvalid}>
                <input
                  id="new-module-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameInvalid && e.target.value.trim()) setNameInvalid(false);
                  }}
                  placeholder="e.g. EMEA Outbound Engine Q2"
                  className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </ErrorShakeField>
            </div>
            <div>
              <label htmlFor="new-module-status" className="mb-1 block text-[11.5px] font-medium text-heading">
                Status
              </label>
              <select
                id="new-module-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as WorkspaceModuleStatus)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                {MODULE_STATUSES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="new-module-lead" className="mb-1 block text-[11.5px] font-medium text-heading">
                Initiative lead
              </label>
              <select
                id="new-module-lead"
                value={leadEmail}
                onChange={(e) => setLeadEmail(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                {FOUNDERS.map((f) => (
                  <option key={f.email} value={f.email}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <label htmlFor="new-module-desc" className="mb-1 block text-[11.5px] font-medium text-heading">
                Description
              </label>
              <input
                id="new-module-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Key milestones, launch deliverables, and revenue impact..."
                className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-module-start" className="mb-1 block text-[11.5px] font-medium text-heading">
                Start date
              </label>
              <input
                id="new-module-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-module-target" className="mb-1 block text-[11.5px] font-medium text-heading">
                Target date
              </label>
              <input
                id="new-module-target"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[220px] flex-1">
              <label htmlFor="new-module-link" className="mb-1 block text-[11.5px] font-medium text-heading">
                External spec / brief URL (optional)
              </label>
              <input
                id="new-module-link"
                type="url"
                value={externalLink}
                onChange={(e) => setExternalLink(e.target.value)}
                placeholder="https://..."
                className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 font-mono text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={createModule.isPending}
              className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{createModule.isPending ? 'Creating...' : 'Create Module'}</span>
            </button>
          </div>
        </form>
      </SmoothDisclosure>

      {filteredModules.length === 0 ? (
        <div className="studio-panel border-dashed p-10 text-center">
          <Boxes className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-heading">No initiative modules found</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Group cross-sprint tasks into measurable modules with a single owner and target launch date.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredModules.map((mod) => {
            const modTasks = tasks.filter((t) => t.module_id === mod.id);
            const totalTasks = Math.max(mod.total_tasks ?? 0, modTasks.length);
            const completedTasks =
              typeof mod.completed_tasks === 'number'
                ? mod.completed_tasks
                : modTasks.filter((t) => t.status === 'done').length;
            const progressPct =
              typeof mod.progress_pct === 'number'
                ? Math.max(0, Math.min(100, Math.round(mod.progress_pct)))
                : totalTasks > 0
                  ? Math.round((completedTasks / totalTasks) * 100)
                  : 0;
            const st = moduleStatusMeta(mod.status);
            const expanded = expandedModuleId === mod.id;
            const leadDisplay = mod.lead_name || mod.lead_email || 'Unassigned';

            return (
              <article
                key={mod.id}
                className="studio-panel flex flex-col justify-between gap-3 p-4 transition-colors hover:border-border-strong"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-[14px] font-semibold text-heading">{mod.name}</h3>
                      {mod.description ? (
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {mod.description}
                        </p>
                      ) : null}
                    </div>
                    {isSafeHttpUrl(mod.external_link) ? (
                      <a
                        href={mod.external_link}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open external brief for ${mod.name}`}
                        className="studio-press inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface-subtle text-muted-foreground hover:text-heading"
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>

                  {/* Inline Status Selector + Lead + Target Date */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className={cn('studio-pill cursor-pointer pr-1', st.pillClass)}>
                      <span className={cn('studio-pill-dot', st.dotClass)} aria-hidden="true" />
                      <select
                        aria-label={`Status for module ${mod.name}`}
                        value={mod.status}
                        onChange={(e) =>
                          void handleStatusChange(mod, e.target.value as WorkspaceModuleStatus)
                        }
                        className="cursor-pointer bg-transparent text-[11px] font-medium text-current focus:outline-none"
                      >
                        {MODULE_STATUSES.map((opt) => (
                          <option key={opt.id} value={opt.id} className="bg-card text-foreground">
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <span className="studio-pill">
                      <span className="inline-flex size-3.5 items-center justify-center rounded-full bg-surface-subtle font-mono text-[8.5px] font-semibold text-heading">
                        {initialsFor(leadDisplay)}
                      </span>
                      <span className="max-w-[100px] truncate">{leadDisplay.split(' ')[0]}</span>
                    </span>

                    {mod.target_date ? (
                      <span className="studio-pill font-mono text-[10.5px] tabular-nums">
                        <Calendar className="size-3 text-muted-foreground" aria-hidden="true" />
                        Target {formatShortDate(mod.target_date)}
                      </span>
                    ) : null}
                  </div>

                  {/* Progress Meter */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                      <span className="font-semibold text-heading">{progressPct}% complete</span>
                      <span className="text-muted-foreground">
                        {completedTasks}/{totalTasks} tasks
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-divider pt-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedModuleId(expanded ? null : mod.id)}
                    className="studio-press flex w-full items-center justify-between text-xs font-medium text-muted-foreground hover:text-heading"
                  >
                    <span>
                      {modTasks.length > 0
                        ? `Inspect ${modTasks.length} linked task(s)`
                        : 'No linked tasks in view'}
                    </span>
                    {expanded ? (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    )}
                  </button>

                  <SmoothDisclosure open={expanded}>
                    <div className="mt-2 space-y-1 border-t border-divider pt-2">
                      {modTasks.length === 0 ? (
                        <p className="text-[11.5px] text-muted-foreground">
                          Assign tasks to this module inside the Task Drawer.
                        </p>
                      ) : (
                        modTasks.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => onSelectTask(t.id)}
                            className="studio-press flex w-full items-center justify-between rounded-[6px] px-2 py-1 text-left text-xs hover:bg-surface-subtle"
                          >
                            <span
                              className={cn(
                                'truncate text-heading',
                                t.status === 'done' && 'line-through opacity-60',
                              )}
                            >
                              {t.title}
                            </span>
                            <span className="ml-2 shrink-0 font-mono text-[10px] text-muted-foreground">
                              {t.status}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </SmoothDisclosure>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 3. Plane Intake & Triage Queue Panel
// ============================================================================

export interface PlaneIntakePanelProps {
  tasks: readonly PlaneMacroTask[];
  onOpenTask?: (taskId: string) => void;
}

type IntakeBucket = 'pending' | 'snoozed' | 'accepted' | 'duplicate' | 'rejected';

const INTAKE_TABS: readonly { id: IntakeBucket; label: string; dotClass: string }[] = [
  { id: 'pending', label: 'Pending', dotClass: 'bg-[var(--studio-amber)]' },
  { id: 'snoozed', label: 'Snoozed', dotClass: 'bg-[var(--studio-blue)]' },
  { id: 'accepted', label: 'Accepted', dotClass: 'bg-[var(--studio-green)]' },
  { id: 'duplicate', label: 'Duplicate', dotClass: 'bg-[var(--studio-gray)]' },
  { id: 'rejected', label: 'Declined', dotClass: 'bg-[var(--studio-red)]' },
];

export function PlaneIntakePanel({ tasks, onOpenTask }: PlaneIntakePanelProps) {
  const intakeQuery = useWorkspaceIntake();
  const cyclesQuery = useWorkspaceCycles();
  const modulesQuery = useWorkspaceModules();
  const createIntake = useCreateIntakeItem();
  const decideIntake = useDecideIntakeItem();

  const items = intakeQuery.data?.items ?? [];
  const counts = intakeQuery.data?.counts ?? {
    pending: 0,
    snoozed: 0,
    accepted: 0,
    rejected: 0,
    duplicate: 0,
  };
  const cycles = cyclesQuery.data?.cycles ?? [];
  const modules = modulesQuery.data?.modules ?? [];

  const [activeBucket, setActiveBucket] = useState<IntakeBucket>('pending');
  const [defaultCycleId, setDefaultCycleId] = useState<string>('');
  const [defaultModuleId, setDefaultModuleId] = useState<string>('');
  const [duplicateOpenId, setDuplicateOpenId] = useState<string | null>(null);
  const [duplicateTargetTaskId, setDuplicateTargetTaskId] = useState<string>('');

  // Submit request form
  const [submitOpen, setSubmitOpen] = useState(false);
  const [reqTitle, setReqTitle] = useState('');
  const [reqDesc, setReqDesc] = useState('');
  const [reqSource, setReqSource] = useState('proof_room');
  const [reqEmail, setReqEmail] = useState('');
  const [reqCompany, setReqCompany] = useState('');
  const [reqPriority, setReqPriority] = useState<MacroTaskPriority>('high');
  const [titleShakeKey, setTitleShakeKey] = useState(0);
  const [titleInvalid, setTitleInvalid] = useState(false);

  // Auto-select current cycle for 1-click Accept -> Sprint
  const resolvedCycleId = useMemo(() => {
    if (defaultCycleId) return defaultCycleId;
    const current = cycles.find((c) => deriveCycleStatus(c) === 'current');
    return current?.id ?? cycles[0]?.id ?? '';
  }, [defaultCycleId, cycles]);

  const visibleItems = useMemo(
    () =>
      items.filter((item) => {
        const normalized: IntakeStatus =
          item.status === 'declined' ? 'rejected' : item.status;
        return normalized === activeBucket;
      }),
    [items, activeBucket],
  );

  async function handleSubmitRequest(event: FormEvent) {
    event.preventDefault();
    const trimmed = reqTitle.trim();
    if (!trimmed) {
      setTitleInvalid(true);
      setTitleShakeKey((k) => k + 1);
      return;
    }
    setTitleInvalid(false);
    try {
      const res = await createIntake.mutateAsync({
        title: trimmed,
        ...(reqDesc.trim() ? { description: reqDesc.trim() } : {}),
        source: reqSource,
        ...(reqEmail.trim() ? { source_email: reqEmail.trim() } : {}),
        ...(reqCompany.trim() ? { company_name: reqCompany.trim() } : {}),
        priority: reqPriority,
      });
      setReqTitle('');
      setReqDesc('');
      setReqEmail('');
      setReqCompany('');
      setSubmitOpen(false);
      setActiveBucket('pending');
      toast.success({ title: `Request "${res.item.title}" added to Intake queue` });
    } catch (err) {
      toast.error({
        title: 'Could not submit intake request',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDecision(
    item: IntakeItemRecord,
    decision: 'accept' | 'reject' | 'snooze' | 'duplicate' | 'reopen',
  ) {
    try {
      const res = await decideIntake.mutateAsync({
        id: item.id,
        decision,
        ...(decision === 'snooze' ? { snooze_days: 3 } : {}),
        ...(decision === 'duplicate' && duplicateTargetTaskId
          ? { duplicate_to_id: duplicateTargetTaskId }
          : {}),
        ...(decision === 'accept'
          ? {
              cycle_id: resolvedCycleId || null,
              module_id: defaultModuleId || null,
            }
          : {}),
      });
      setDuplicateOpenId(null);
      setDuplicateTargetTaskId('');

      if (decision === 'accept') {
        toast.success({
          title: 'Accepted into Sprint',
          description: res.created_task
            ? `Created task "${res.created_task.title}"`
            : `Promoted "${item.title}" to active workspace tasks.`,
        });
      } else if (decision === 'snooze') {
        toast.success({ title: `Snoozed "${item.title}" for 3 days` });
      } else if (decision === 'duplicate') {
        toast.success({ title: `Marked "${item.title}" as duplicate` });
      } else if (decision === 'reject') {
        toast.success({ title: `Declined "${item.title}"` });
      } else {
        toast.success({ title: `Reopened "${item.title}" into Pending` });
      }
    } catch (err) {
      toast.error({
        title: 'Triage action failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="grid gap-4">
      <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Plane Triage Inbox
          </p>
          <h2 className="text-[15px] font-semibold text-heading">
            Intake &amp; Triage Queue ({counts.pending} pending)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="studio-seg flex-wrap" role="tablist" aria-label="Filter intake status">
            {INTAKE_TABS.map((tab) => {
              const count = counts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeBucket === tab.id}
                  data-active={activeBucket === tab.id ? 'true' : 'false'}
                  onClick={() => setActiveBucket(tab.id)}
                  className="studio-seg-btn studio-press"
                >
                  <span className={cn('studio-pill-dot', tab.dotClass)} aria-hidden="true" />
                  <span>{tab.label}</span>
                  <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setSubmitOpen((prev) => !prev)}
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Submit Request</span>
          </button>
        </div>
      </div>

      {/* Routing Destination Bar for 1-click Accept -> Sprint */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 text-xs">
        <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
          Accept -&gt; Sprint Destination
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Default accept target sprint"
            value={resolvedCycleId}
            onChange={(e) => setDefaultCycleId(e.target.value)}
            className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="">No sprint (backlog)</option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                Sprint: {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Default accept target module"
            value={defaultModuleId}
            onChange={(e) => setDefaultModuleId(e.target.value)}
            className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="">No module</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                Module: {m.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Submit Request Form */}
      <SmoothDisclosure open={submitOpen}>
        <form onSubmit={(e) => void handleSubmitRequest(e)} className="studio-panel grid gap-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-heading">Submit Intake Request</h3>
            <button
              type="button"
              onClick={() => setSubmitOpen(false)}
              className="studio-press text-xs text-muted-foreground hover:text-heading"
            >
              Close
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label htmlFor="intake-req-title" className="mb-1 block text-[11.5px] font-medium text-heading">
                Request title
              </label>
              <ErrorShakeField shakeKey={titleShakeKey} invalid={titleInvalid}>
                <input
                  id="intake-req-title"
                  type="text"
                  value={reqTitle}
                  onChange={(e) => {
                    setReqTitle(e.target.value);
                    if (titleInvalid && e.target.value.trim()) setTitleInvalid(false);
                  }}
                  placeholder="e.g. Security questionnaire export for Qonto renewal"
                  className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </ErrorShakeField>
            </div>
            <div>
              <label htmlFor="intake-req-priority" className="mb-1 block text-[11.5px] font-medium text-heading">
                Priority
              </label>
              <select
                id="intake-req-priority"
                value={reqPriority}
                onChange={(e) => setReqPriority(e.target.value as MacroTaskPriority)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label htmlFor="intake-req-source" className="mb-1 block text-[11.5px] font-medium text-heading">
                Source channel
              </label>
              <select
                id="intake-req-source"
                value={reqSource}
                onChange={(e) => setReqSource(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                <option value="proof_room">Proof Room</option>
                <option value="event_vip">VIP Event</option>
                <option value="email">Inbound Email</option>
                <option value="linkedin">LinkedIn DM</option>
                <option value="internal">Internal Ask</option>
                <option value="webhook">Webhook</option>
              </select>
            </div>
            <div>
              <label htmlFor="intake-req-company" className="mb-1 block text-[11.5px] font-medium text-heading">
                Account / Company
              </label>
              <input
                id="intake-req-company"
                type="text"
                value={reqCompany}
                onChange={(e) => setReqCompany(e.target.value)}
                placeholder="e.g. Northwind Freight"
                className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="intake-req-email" className="mb-1 block text-[11.5px] font-medium text-heading">
                Requester email
              </label>
              <input
                id="intake-req-email"
                type="email"
                value={reqEmail}
                onChange={(e) => setReqEmail(e.target.value)}
                placeholder="buyer@company.com"
                className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="intake-req-desc" className="mb-1 block text-[11.5px] font-medium text-heading">
              Context &amp; acceptance criteria
            </label>
            <textarea
              id="intake-req-desc"
              rows={2}
              value={reqDesc}
              onChange={(e) => setReqDesc(e.target.value)}
              placeholder="Include SLA expectations, buyer context, or reproduction steps..."
              className="w-full rounded-[6px] border border-border bg-surface-subtle p-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={createIntake.isPending}
              className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              <Inbox className="size-3.5" aria-hidden="true" />
              <span>{createIntake.isPending ? 'Submitting...' : 'Submit to Triage'}</span>
            </button>
          </div>
        </form>
      </SmoothDisclosure>

      {/* Intake Items List */}
      {visibleItems.length === 0 ? (
        <div className="studio-panel border-dashed p-10 text-center">
          <Inbox className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-heading">
            No {activeBucket === 'rejected' ? 'declined' : activeBucket} intake requests
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Triage incoming buyer requests, bugs, and internal asks before they enter your active sprint.
          </p>
        </div>
      ) : (
        <div className="grid gap-2.5">
          {visibleItems.map((item) => {
            const dupOpen = duplicateOpenId === item.id;
            return (
              <article
                key={item.id}
                className="studio-panel grid gap-3 p-4 transition-colors hover:border-border-strong"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.priority ? (
                        <span className="studio-pill font-mono text-[10.5px] uppercase">
                          <Flag className="size-2.5 text-muted-foreground" aria-hidden="true" />
                          {item.priority}
                        </span>
                      ) : null}
                      {item.source ? (
                        <span className="studio-pill font-mono text-[10.5px]">
                          {item.source.replace(/_/g, ' ')}
                        </span>
                      ) : null}
                      {item.company_name ? (
                        <span className="studio-pill text-heading">{item.company_name}</span>
                      ) : null}
                      {item.source_email ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {item.source_email}
                        </span>
                      ) : null}
                      {item.snoozed_until ? (
                        <span className="studio-pill font-mono text-[10.5px]">
                          Snoozed until {formatShortDate(item.snoozed_until)}
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-[14px] font-semibold text-heading">{item.title}</h3>
                    {item.description ? (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {item.description}
                      </p>
                    ) : null}
                  </div>

                  {/* 1-click Triage Actions */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.status === 'pending' || item.status === 'snoozed' ? (
                      <>
                        <button
                          type="button"
                          disabled={decideIntake.isPending}
                          onClick={() => void handleDecision(item, 'accept')}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                        >
                          <Check className="size-3" aria-hidden="true" />
                          <span>Accept -&gt; Sprint</span>
                        </button>
                        <button
                          type="button"
                          disabled={decideIntake.isPending}
                          onClick={() => void handleDecision(item, 'snooze')}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-surface-subtle disabled:opacity-50"
                        >
                          <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                          <span>Snooze +3d</span>
                        </button>
                        <button
                          type="button"
                          disabled={decideIntake.isPending}
                          onClick={() => setDuplicateOpenId(dupOpen ? null : item.id)}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-surface-subtle disabled:opacity-50"
                        >
                          <Copy className="size-3 text-muted-foreground" aria-hidden="true" />
                          <span>Mark Duplicate</span>
                        </button>
                        <button
                          type="button"
                          disabled={decideIntake.isPending}
                          onClick={() => void handleDecision(item, 'reject')}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-danger/35 bg-danger-soft/50 px-2.5 text-xs font-medium text-danger hover:bg-danger-soft disabled:opacity-50"
                        >
                          <X className="size-3" aria-hidden="true" />
                          <span>Decline</span>
                        </button>
                      </>
                    ) : (
                      <>
                        {item.created_task_id && onOpenTask ? (
                          <button
                            type="button"
                            onClick={() => onOpenTask(item.created_task_id!)}
                            className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-primary/35 bg-success-soft/60 px-2.5 text-xs font-medium text-success-text hover:bg-success-soft"
                          >
                            <ArrowRight className="size-3" aria-hidden="true" />
                            <span>Open Task</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={decideIntake.isPending}
                          onClick={() => void handleDecision(item, 'reopen')}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-surface-subtle disabled:opacity-50"
                        >
                          <RotateCcw className="size-3 text-muted-foreground" aria-hidden="true" />
                          <span>Reopen</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Duplicate Target Picker */}
                <SmoothDisclosure open={dupOpen}>
                  <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-border bg-surface-sunken p-2.5">
                    <span className="text-xs font-medium text-heading">Duplicate of task:</span>
                    <select
                      aria-label={`Select duplicate target for ${item.title}`}
                      value={duplicateTargetTaskId}
                      onChange={(e) => setDuplicateTargetTaskId(e.target.value)}
                      className="h-7 min-w-[200px] flex-1 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
                    >
                      <option value="">General duplicate (no specific task)</option>
                      {tasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({t.status})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={decideIntake.isPending}
                      onClick={() => void handleDecision(item, 'duplicate')}
                      className="studio-press h-7 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      Confirm Duplicate
                    </button>
                  </div>
                </SmoothDisclosure>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. Gr8r Studio Floating Multi-Select Bulk Action Bar + 1-Click Undo
// ============================================================================

export interface BulkUndoSnapshot {
  id: string;
  label: string;
  previousByTask: ReadonlyArray<{
    id: string;
    status: MacroTaskStatus;
    priority: MacroTaskPriority;
    cycle_id: string | null;
  }>;
}

export interface TaskBulkActionBarProps {
  selectedTasks: readonly PlaneMacroTask[];
  cycles: readonly WorkspaceCycleSummary[];
  onClearSelection: () => void;
}

export function TaskBulkActionBar({
  selectedTasks,
  cycles,
  onClearSelection,
}: TaskBulkActionBarProps) {
  const reduced = prefersReducedMotion();
  const bulkUpdate = useBulkUpdateTasks();
  const patchPlaneTask = usePatchPlaneTask();

  const [undoSnapshot, setUndoSnapshot] = useState<BulkUndoSnapshot | null>(null);
  const [undoPending, setUndoPending] = useState(false);

  useEffect(() => {
    if (!undoSnapshot) return;
    const timer = window.setTimeout(() => {
      setUndoSnapshot(null);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [undoSnapshot]);

  const selectedIds = useMemo(() => selectedTasks.map((t) => t.id), [selectedTasks]);

  async function runBulkPatch(
    label: string,
    patch: {
      status?: MacroTaskStatus;
      priority?: MacroTaskPriority;
      cycle_id?: string | null;
    },
  ) {
    if (selectedIds.length === 0) return;
    const snapshot: BulkUndoSnapshot = {
      id: `${Date.now()}`,
      label,
      previousByTask: selectedTasks.map((t) => ({
        id: t.id,
        status: t.status,
        priority: t.priority,
        cycle_id: t.cycle_id ?? null,
      })),
    };
    try {
      const res = await bulkUpdate.mutateAsync({
        task_ids: selectedIds,
        patch,
      });
      setUndoSnapshot(snapshot);
      onClearSelection();
      toast.success({
        title: `Updated ${res.updated_count || selectedIds.length} task(s)`,
        description: `${label}. Use the floating Undo button below to revert.`,
      });
    } catch (err) {
      toast.error({
        title: 'Bulk update failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    try {
      const res = await bulkUpdate.mutateAsync({
        task_ids: selectedIds,
        delete: true,
      });
      setUndoSnapshot(null);
      onClearSelection();
      toast.success({
        title: `Deleted ${res.deleted_count || selectedIds.length} task(s)`,
      });
    } catch (err) {
      toast.error({
        title: 'Bulk delete failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUndo() {
    if (!undoSnapshot || undoPending) return;
    setUndoPending(true);
    try {
      await Promise.all(
        undoSnapshot.previousByTask.map((prev) =>
          patchPlaneTask.mutateAsync({
            id: prev.id,
            input: {
              status: prev.status,
              priority: prev.priority,
              cycle_id: prev.cycle_id,
            },
          }),
        ),
      );
      toast.success({
        title: `Reverted ${undoSnapshot.previousByTask.length} task(s)`,
        description: 'Restored prior status, priority, and sprint assignment.',
      });
      setUndoSnapshot(null);
    } catch (err) {
      toast.error({
        title: 'Could not undo bulk action',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setUndoPending(false);
    }
  }

  return (
    <AnimatePresence>
      {selectedIds.length > 0 ? (
        <motion.div
          key="bulk-bar"
          role="region"
          aria-label="Bulk task actions"
          initial={reduced ? false : { opacity: 0, scale: LUXURY_ENTER_SCALE, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: LUXURY_ENTER_SCALE, y: 12 }}
          transition={{ duration: reduced ? 0.01 : 0.28, ease: LUXURY_EASE }}
          className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-[10px] border border-averse-mid bg-averse px-3 py-2 text-xs text-white shadow-pop dark:border-border-strong dark:bg-[#eceae5] dark:text-[#151514]"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tabular-nums">
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-pousse text-[10.5px] font-bold text-averse">
              {selectedIds.length}
            </span>
            <span>selected</span>
          </span>

          <span className="h-4 w-px bg-white/20 dark:bg-black/15" aria-hidden="true" />

          <select
            aria-label="Bulk set status"
            defaultValue=""
            disabled={bulkUpdate.isPending}
            onChange={(e) => {
              const val = e.target.value as MacroTaskStatus | '';
              if (!val) return;
              e.target.value = '';
              void runBulkPatch(`Set status to ${val.replace(/_/g, ' ')}`, { status: val });
            }}
            className="h-7 rounded-[6px] border border-white/20 bg-white/10 px-2 text-xs font-medium text-white focus:outline-none dark:border-black/20 dark:bg-black/5 dark:text-[#151514]"
          >
            <option value="" className="bg-card text-foreground">
              Set Status
            </option>
            <option value="todo" className="bg-card text-foreground">
              To Do
            </option>
            <option value="in_progress" className="bg-card text-foreground">
              In Progress
            </option>
            <option value="done" className="bg-card text-foreground">
              Done
            </option>
          </select>

          <select
            aria-label="Bulk set priority"
            defaultValue=""
            disabled={bulkUpdate.isPending}
            onChange={(e) => {
              const val = e.target.value as MacroTaskPriority | '';
              if (!val) return;
              e.target.value = '';
              void runBulkPatch(`Set priority to ${val}`, { priority: val });
            }}
            className="h-7 rounded-[6px] border border-white/20 bg-white/10 px-2 text-xs font-medium text-white focus:outline-none dark:border-black/20 dark:bg-black/5 dark:text-[#151514]"
          >
            <option value="" className="bg-card text-foreground">
              Set Priority
            </option>
            <option value="urgent" className="bg-card text-foreground">
              Urgent
            </option>
            <option value="high" className="bg-card text-foreground">
              High
            </option>
            <option value="medium" className="bg-card text-foreground">
              Medium
            </option>
            <option value="low" className="bg-card text-foreground">
              Low
            </option>
          </select>

          <select
            aria-label="Bulk assign cycle"
            defaultValue=""
            disabled={bulkUpdate.isPending}
            onChange={(e) => {
              const val = e.target.value;
              if (!val) return;
              e.target.value = '';
              if (val === '__clear__') {
                void runBulkPatch('Removed from sprint cycle', { cycle_id: null });
              } else {
                const cycleName = cycles.find((c) => c.id === val)?.name ?? 'sprint';
                void runBulkPatch(`Assigned to ${cycleName}`, { cycle_id: val });
              }
            }}
            className="h-7 rounded-[6px] border border-white/20 bg-white/10 px-2 text-xs font-medium text-white focus:outline-none dark:border-black/20 dark:bg-black/5 dark:text-[#151514]"
          >
            <option value="" className="bg-card text-foreground">
              Assign Cycle
            </option>
            {cycles.map((c) => (
              <option key={c.id} value={c.id} className="bg-card text-foreground">
                {c.name}
              </option>
            ))}
            <option value="__clear__" className="bg-card text-foreground">
              Remove from cycle
            </option>
          </select>

          <button
            type="button"
            disabled={bulkUpdate.isPending}
            onClick={() => void handleBulkDelete()}
            className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-eclaircie/50 bg-eclaircie/20 px-2.5 text-xs font-medium text-white hover:bg-eclaircie/35 dark:border-danger/40 dark:bg-danger-soft dark:text-danger"
          >
            <Trash2 className="size-3" aria-hidden="true" />
            <span>Delete</span>
          </button>

          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear task selection"
            className="studio-press inline-flex size-7 items-center justify-center rounded-[6px] text-white/75 hover:bg-white/10 hover:text-white dark:text-black/60 dark:hover:bg-black/10 dark:hover:text-black"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </motion.div>
      ) : undoSnapshot ? (
        <motion.div
          key="bulk-undo-toast"
          role="status"
          aria-live="polite"
          initial={reduced ? false : { opacity: 0, scale: LUXURY_ENTER_SCALE, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: LUXURY_ENTER_SCALE, y: 10 }}
          transition={{ duration: reduced ? 0.01 : 0.28, ease: LUXURY_EASE }}
          className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-[10px] border border-averse-mid bg-averse px-3.5 py-2 text-xs text-white shadow-pop dark:border-border-strong dark:bg-[#eceae5] dark:text-[#151514]"
        >
          <span>
            {undoSnapshot.label} ({undoSnapshot.previousByTask.length} task
            {undoSnapshot.previousByTask.length === 1 ? '' : 's'})
          </span>
          <button
            type="button"
            disabled={undoPending}
            onClick={() => void handleUndo()}
            className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] bg-pousse px-2.5 text-[11.5px] font-semibold text-averse hover:brightness-95 disabled:opacity-50"
          >
            <Undo2 className="size-3" aria-hidden="true" />
            <span>{undoPending ? 'Undoing...' : 'Undo'}</span>
          </button>
          <button
            type="button"
            onClick={() => setUndoSnapshot(null)}
            aria-label="Dismiss undo bar"
            className="studio-press inline-flex size-5 items-center justify-center rounded text-white/70 hover:text-white dark:text-black/60 dark:hover:text-black"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

// ============================================================================
// 5. Task Drawer Plane Extensions (Cycle, Module, Story Points, Sub-tasks, Relations)
// ============================================================================

export interface TaskRelationsAndPlaneSectionProps {
  task: PlaneMacroTask;
  allTasks: readonly PlaneMacroTask[];
  cycles: readonly WorkspaceCycleSummary[];
  modules: readonly WorkspaceModuleSummary[];
  onSelectTask: (taskId: string) => void;
}

export function TaskRelationsAndPlaneSection({
  task,
  allTasks,
  cycles,
  modules,
  onSelectTask,
}: TaskRelationsAndPlaneSectionProps) {
  const relationsQuery = useTaskRelations(task.id);
  const patchTask = usePatchPlaneTask();
  const createSubtask = useCreatePlaneSubtask();
  const addRelation = useAddTaskRelation();
  const removeRelation = useRemoveTaskRelation();

  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [relationKind, setRelationKind] = useState<TaskRelationKind>('blocked_by');
  const [relationTargetId, setRelationTargetId] = useState('');

  const relations = relationsQuery.data?.relations ?? [];
  const subtasks = useMemo(() => {
    const fromApi = relationsQuery.data?.subtasks ?? [];
    if (fromApi.length > 0) return fromApi;
    return allTasks.filter((t) => t.parent_task_id === task.id || t.parent_id === task.id);
  }, [relationsQuery.data?.subtasks, allTasks, task.id]);

  const linkableTasks = useMemo(
    () => allTasks.filter((t) => t.id !== task.id),
    [allTasks, task.id],
  );

  const currentPoints = taskPointsFor(task);

  async function handlePatch(input: {
    cycle_id?: string | null;
    module_id?: string | null;
    estimate_points?: number | null;
  }) {
    try {
      await patchTask.mutateAsync({ id: task.id, input });
    } catch (err) {
      toast.error({
        title: 'Could not update sprint metadata',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleAddSubtask(event: FormEvent) {
    event.preventDefault();
    const trimmed = subtaskTitle.trim();
    if (!trimmed) return;
    try {
      await createSubtask.mutateAsync({
        title: trimmed,
        parent_task_id: task.id,
        assignee_email: task.assignee_email,
        assignee_name: task.assignee_name,
        priority: task.priority,
        cycle_id: task.cycle_id ?? null,
        module_id: task.module_id ?? null,
      });
      setSubtaskTitle('');
      toast.success({ title: 'Sub-task added' });
    } catch (err) {
      toast.error({
        title: 'Could not add sub-task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleToggleSubtask(sub: PlaneMacroTask) {
    const next: MacroTaskStatus = sub.status === 'done' ? 'todo' : 'done';
    try {
      await patchTask.mutateAsync({ id: sub.id, input: { status: next } });
    } catch (err) {
      toast.error({
        title: 'Could not update sub-task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleAddRelation(event: FormEvent) {
    event.preventDefault();
    if (!relationTargetId) return;
    try {
      await addRelation.mutateAsync({
        taskId: task.id,
        related_task_id: relationTargetId,
        kind: relationKind,
      });
      setRelationTargetId('');
      toast.success({ title: 'Dependency relation linked' });
    } catch (err) {
      toast.error({
        title: 'Could not add relation',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRemoveRelation(relationId: string) {
    try {
      await removeRelation.mutateAsync({ taskId: task.id, relationId });
      toast.success({ title: 'Relation removed' });
    } catch (err) {
      toast.error({
        title: 'Could not remove relation',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="space-y-4">
      {/* Cycle, Module, & Story Point Estimates */}
      <div className="rounded-[8px] border border-border bg-surface-sunken/70">
        <div className="grid grid-cols-1 divide-y divide-divider sm:grid-cols-2 sm:divide-y-0">
          <div className="grid gap-1 border-b border-divider p-3 sm:border-r">
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              Sprint Cycle
            </span>
            <select
              aria-label="Task sprint cycle"
              value={task.cycle_id ?? ''}
              onChange={(e) => void handlePatch({ cycle_id: e.target.value || null })}
              className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-heading focus:border-primary focus:outline-none"
            >
              <option value="">No sprint</option>
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-1 border-b border-divider p-3">
            <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              Initiative Module
            </span>
            <select
              aria-label="Task initiative module"
              value={task.module_id ?? ''}
              onChange={(e) => void handlePatch({ module_id: e.target.value || null })}
              className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-heading focus:border-primary focus:outline-none"
            >
              <option value="">No module</option>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 p-3">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Story Points Estimate
          </span>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Story points">
            {STORY_POINT_OPTIONS.map((pt) => {
              const active = currentPoints === pt;
              return (
                <button
                  key={pt}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handlePatch({ estimate_points: active ? null : pt })}
                  className={cn(
                    'studio-press inline-flex h-6 min-w-7 items-center justify-center rounded-[5px] border font-mono text-[11px] font-medium tabular-nums',
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:border-border-strong hover:bg-surface-subtle',
                  )}
                >
                  {pt}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Sub-tasks */}
      <div className="space-y-2 rounded-[8px] border border-border bg-card p-3.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
            <FolderKanban className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Sub-tasks ({subtasks.length})</span>
          </span>
          {subtasks.length > 0 ? (
            <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
              {subtasks.filter((s) => s.status === 'done').length}/{subtasks.length} done
            </span>
          ) : null}
        </div>

        {subtasks.length > 0 ? (
          <div className="divide-y divide-divider rounded-[6px] border border-divider">
            {subtasks.map((sub) => (
              <div
                key={sub.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs hover:bg-surface-subtle"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleSubtask(sub)}
                    aria-label={`Toggle sub-task ${sub.title}`}
                    className={cn(
                      'inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                      sub.status === 'done'
                        ? 'border-[var(--studio-green)] bg-[var(--studio-green)] text-white'
                        : 'border-border-strong text-transparent hover:border-primary',
                    )}
                  >
                    {sub.status === 'done' ? (
                      <Check className="size-2.5" aria-hidden="true" />
                    ) : (
                      <Circle className="size-2.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTask(sub.id)}
                    className={cn(
                      'truncate text-left font-medium text-heading hover:text-primary',
                      sub.status === 'done' && 'line-through opacity-60',
                    )}
                  >
                    {sub.title}
                  </button>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {sub.priority}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleAddSubtask(e)} className="flex items-center gap-1.5">
          <input
            type="text"
            value={subtaskTitle}
            onChange={(e) => setSubtaskTitle(e.target.value)}
            placeholder="Add a sub-task..."
            aria-label="New sub-task title"
            className="h-7 flex-1 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
          />
          <button
            type="submit"
            disabled={!subtaskTitle.trim() || createSubtask.isPending}
            className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-[11.5px] font-medium text-heading hover:bg-surface-subtle disabled:opacity-45"
          >
            <Plus className="size-3" aria-hidden="true" />
            <span>Add</span>
          </button>
        </form>
      </div>

      {/* Blocker & Dependency Relations */}
      <div className="space-y-2.5 rounded-[8px] border border-border bg-card p-3.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
            <GitBranch className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Blocker &amp; Dependency Relations ({relations.length})</span>
          </span>
        </div>

        {relations.length > 0 ? (
          <div className="space-y-1.5">
            {relations.map((rel) => {
              const targetId = rel.related_task_id ?? rel.target_task_id ?? '';
              const relKind = rel.kind ?? rel.relation_type ?? 'relates_to';
              const kindMeta =
                RELATION_KINDS.find((k) => k.id === relKind) ?? RELATION_KINDS[2]!;
              const linked =
                rel.related_task ?? allTasks.find((t) => t.id === targetId);
              const label = rel.related_title ?? rel.target_title ?? linked?.title ?? targetId;
              return (
                <div
                  key={rel.id}
                  className="flex items-center justify-between gap-2 rounded-[6px] border border-divider bg-surface-subtle/60 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={cn('studio-pill', kindMeta.pillClass)}>
                      <span className={cn('studio-pill-dot', kindMeta.dotClass)} aria-hidden="true" />
                      <span>{kindMeta.label}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => targetId && onSelectTask(targetId)}
                      className="truncate text-left font-medium text-heading hover:text-primary hover:underline"
                    >
                      {label}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={removeRelation.isPending}
                    onClick={() => void handleRemoveRelation(rel.id)}
                    aria-label={`Remove relation to ${label}`}
                    className="studio-press inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-danger-soft hover:text-danger"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[11.5px] text-muted-foreground">
            No blocker or dependency links yet.
          </p>
        )}

        <form
          onSubmit={(e) => void handleAddRelation(e)}
          className="flex flex-wrap items-center gap-1.5"
        >
          <select
            aria-label="Relation kind"
            value={relationKind}
            onChange={(e) => setRelationKind(e.target.value as TaskRelationKind)}
            className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          >
            {RELATION_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Related task"
            value={relationTargetId}
            onChange={(e) => setRelationTargetId(e.target.value)}
            className="h-7 min-w-[160px] flex-1 rounded-[6px] border border-border bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
          >
            <option value="">Select task to link...</option>
            {linkableTasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.status})
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!relationTargetId || addRelation.isPending}
            className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-[11.5px] font-medium text-heading hover:bg-surface-subtle disabled:opacity-45"
          >
            <Link2 className="size-3" aria-hidden="true" />
            <span>Link</span>
          </button>
        </form>
      </div>
    </div>
  );
}
