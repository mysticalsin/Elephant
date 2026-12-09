import {
  Calendar as CalendarIcon,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  ExternalLink,
  Link2,
  Plus,
  Users,
  Video,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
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
import { cn } from '@/lib/cn';
import {
  useCreateMacroBooking,
  useMacroCalendar,
  useMacroTasks,
  useUpdateMacroTask,
  type MacroCalendarEvent,
  type MacroTask,
} from '@/lib/macro-workspace';

type CalView = 'month' | 'week' | 'pools';

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const FALLBACK_POOLS = [
  {
    id: 'pool_founders_discovery',
    name: 'Elephant Founders Discovery',
    slug: 'founders-discovery',
    duration_minutes: 30,
    member_user_ids_json: [
      'tony.walteur@gmail.com',
      'vincent.maquis@gmail.com',
      'yanezsondagur@gmail.com',
    ],
  },
] as const;

function startOfWeekMonday(base: Date): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

function isoDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatTimeRange(startIso: string, endIso: string): string {
  const startStr = formatTimeShort(startIso);
  if (!startStr) return '';
  const endStr = formatTimeShort(endIso);
  return endStr ? `${startStr} - ${endStr}` : startStr;
}

function buildMonthGrid(year: number, month: number): { date: Date; inMonth: boolean }[] {
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);
  const gridStart = startOfWeekMonday(firstOfMonth);
  const lastDayOfWeek = lastOfMonth.getDay();
  const trailingDays = lastDayOfWeek === 0 ? 0 : 7 - lastDayOfWeek;
  const gridEnd = addDays(lastOfMonth, trailingDays);

  const cells: { date: Date; inMonth: boolean }[] = [];
  let cursor = gridStart;
  while (cursor <= gridEnd) {
    cells.push({
      date: cursor,
      inMonth: cursor.getMonth() === month,
    });
    cursor = addDays(cursor, 1);
  }
  return cells;
}

export default function MacroCalendarPage() {
  const { pathname } = useLocation();
  const { openSplit } = useWorkspace();

  useEffect(() => {
    if (!pathname.startsWith('/calendar')) return;
    const previous = document.title;
    document.title = 'Calendar & Booking · Elephant';
    return () => {
      document.title = previous;
    };
  }, [pathname]);

  const calendarQuery = useMacroCalendar();
  const tasksQuery = useMacroTasks();
  const updateTask = useUpdateMacroTask();
  const createBooking = useCreateMacroBooking();

  const [view, setView] = useState<CalView>('month');
  const [monthOffset, setMonthOffset] = useState(0);
  const [weekOffset, setWeekOffset] = useState(0);

  // Quick Create Booking modal
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bkTitle, setBkTitle] = useState('Rain Founders Discovery Call');
  const [bkAttendeeName, setBkAttendeeName] = useState('');
  const [bkAttendeeEmail, setBkAttendeeEmail] = useState('');
  const [bkDate, setBkDate] = useState(() => isoDateKey(new Date()));
  const [bkTime, setBkTime] = useState('11:00');
  const [bkPoolId, setBkPoolId] = useState('');

  const feed = calendarQuery.data;
  const events = feed?.events ?? [];
  const pools = feed?.pools ?? [];
  const displayPools = pools.length > 0 ? pools : FALLBACK_POOLS;

  const unscheduledTasks = useMemo(
    () => (tasksQuery.data ?? []).filter((t) => t.status !== 'done' && !t.scheduled_slot),
    [tasksQuery.data],
  );

  const today = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);
  const todayKey = isoDateKey(today);

  // Month grid geometry
  const activeMonthDate = useMemo(
    () => new Date(today.getFullYear(), today.getMonth() + monthOffset, 1),
    [today, monthOffset],
  );
  const monthCells = useMemo(
    () => buildMonthGrid(activeMonthDate.getFullYear(), activeMonthDate.getMonth()),
    [activeMonthDate],
  );
  const monthLabel = activeMonthDate.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  // 7-day Week view geometry
  const weekStart = useMemo(() => {
    const monday = startOfWeekMonday(today);
    return addDays(monday, weekOffset * 7);
  }, [today, weekOffset]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, idx) => addDays(weekStart, idx)),
    [weekStart],
  );
  const weekEnd = weekDays[6] ?? weekStart;
  const weekLabel = `${weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} - ${weekEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;

  // Group events chronologically by local ISO date
  const eventsByDate = useMemo(() => {
    const map = new Map<string, MacroCalendarEvent[]>();
    const sorted = [...events].sort((a, b) => a.start_time.localeCompare(b.start_time));
    for (const ev of sorted) {
      const start = new Date(ev.start_time);
      if (Number.isNaN(start.getTime())) continue;
      const key = isoDateKey(start);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => a.start_time.localeCompare(b.start_time)),
    [events],
  );

  const stats = useMemo(() => {
    const scheduledTasksCount = feed?.scheduled_tasks.length ?? 0;
    const confirmedMeetingsCount = feed?.bookings.length ?? 0;
    const activePoolsCount = displayPools.length;
    const totalEvents = events.length;
    const todayEventsCount = (eventsByDate.get(todayKey) ?? []).length;
    return {
      totalEvents,
      todayEventsCount,
      scheduledTasksCount,
      activePoolsCount,
      confirmedMeetingsCount,
    };
  }, [feed, displayPools.length, events.length, eventsByDate, todayKey]);

  function openQuickBookingForDate(dateKey?: string) {
    if (dateKey) setBkDate(dateKey);
    setBookingOpen(true);
  }

  function handleStepPeriod(delta: number) {
    if (view === 'month') {
      setMonthOffset((prev) => prev + delta);
    } else if (view === 'week') {
      setWeekOffset((prev) => prev + delta);
    }
  }

  function handleJumpToday() {
    setMonthOffset(0);
    setWeekOffset(0);
  }

  async function handleCopyPoolLink(slug: string) {
    const url =
      typeof window !== 'undefined'
        ? `${window.location.origin}/book/${slug}`
        : `/book/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success({ title: 'Booking link copied', description: url });
    } catch {
      toast.error({ title: 'Could not copy link', description: `/book/${slug}` });
    }
  }

  async function handleQuickScheduleTask(task: MacroTask) {
    const slotStart = new Date();
    slotStart.setHours(15, 0, 0, 0);
    const slotEnd = new Date(slotStart.getTime() + 45 * 60_000);
    try {
      await updateTask.mutateAsync({
        id: task.id,
        input: {
          scheduled_slot: {
            start_time: slotStart.toISOString(),
            end_time: slotEnd.toISOString(),
            duration_minutes: 45,
          },
          due_date: isoDateKey(slotStart),
        },
      });
      toast.success({
        title: 'Task time-blocked today at 15:00',
        description: task.title,
      });
    } catch (err) {
      toast.error({
        title: 'Could not time-block task',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateBooking(event: FormEvent) {
    event.preventDefault();
    if (!bkAttendeeEmail.trim() || createBooking.isPending) return;
    const startIso = new Date(`${bkDate}T${bkTime}:00`).toISOString();
    const endIso = new Date(Date.parse(startIso) + 30 * 60_000).toISOString();
    try {
      await createBooking.mutateAsync({
        pool_id: bkPoolId || pools[0]?.id || null,
        title: bkTitle.trim() || `Discovery with ${bkAttendeeName || bkAttendeeEmail}`,
        attendee_name: bkAttendeeName.trim() || undefined,
        attendee_email: bkAttendeeEmail.trim(),
        start_time: startIso,
        end_time: endIso,
      });
      setBookingOpen(false);
      setBkAttendeeName('');
      setBkAttendeeEmail('');
      toast.success({ title: 'Booking confirmed on Calendar' });
    } catch (err) {
      toast.error({
        title: 'Could not create booking',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const periodHeading = view === 'month' ? monthLabel : weekLabel;

  return (
    <div className="grid gap-4 pb-8">
      {/* Header & Studio View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] text-heading">
            Calendar &amp; Booking
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {view !== 'pools' ? (
            <div className="inline-flex items-center rounded-[6px] border border-border bg-card p-0.5">
              <button
                type="button"
                onClick={() => handleStepPeriod(-1)}
                aria-label={view === 'month' ? 'Previous month' : 'Previous week'}
                className="inline-flex size-6 items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleJumpToday}
                className="px-2.5 text-xs font-medium text-heading transition-colors hover:text-primary"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handleStepPeriod(1)}
                aria-label={view === 'month' ? 'Next month' : 'Next week'}
                className="inline-flex size-6 items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
              >
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <div className="studio-seg" role="tablist" aria-label="Calendar view mode">
            {(
              [
                { id: 'month', label: 'Month Grid', icon: CalendarIcon },
                { id: 'week', label: 'Week View', icon: CalendarDays },
                { id: 'pools', label: 'Booking Pools & Links', icon: Link2 },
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
            onClick={() => openQuickBookingForDate(todayKey)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] transition-colors hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Quick Booking</span>
          </button>
        </div>
      </div>

      {/* Connected 4-Column Hairline Studio Stats */}
      <section aria-label="Calendar summary" className="studio-stats">
        <button
          type="button"
          onClick={() => setView('month')}
          className={cn(
            'studio-stat',
            view === 'month' && 'bg-surface-subtle/70 ring-1 ring-inset ring-primary/25',
          )}
        >
          <span className="studio-stat-k">
            <CalendarIcon className="size-3.5 text-primary" aria-hidden="true" />
            <span>Scheduled Events</span>
          </span>
          <span className="studio-stat-v">{stats.totalEvents}</span>
          <span className="studio-stat-d">
            {stats.todayEventsCount} on calendar today
          </span>
        </button>

        <button
          type="button"
          onClick={() => setView('week')}
          className={cn(
            'studio-stat',
            view === 'week' && 'bg-surface-subtle/70 ring-1 ring-inset ring-primary/25',
          )}
        >
          <span className="studio-stat-k">
            <CalendarClock className="size-3.5 text-[var(--studio-amber)]" aria-hidden="true" />
            <span>Time-Blocked Tasks</span>
          </span>
          <span className="studio-stat-v">{stats.scheduledTasksCount}</span>
          <span className="studio-stat-d">
            {unscheduledTasks.length} unscheduled in queue
          </span>
        </button>

        <button
          type="button"
          onClick={() => setView('pools')}
          className={cn(
            'studio-stat',
            view === 'pools' && 'bg-surface-subtle/70 ring-1 ring-inset ring-primary/25',
          )}
        >
          <span className="studio-stat-k">
            <Users className="size-3.5 text-[var(--studio-teal)]" aria-hidden="true" />
            <span>Active Booking Pools</span>
          </span>
          <span className="studio-stat-v">{stats.activePoolsCount}</span>
          <span className="studio-stat-d">Public /book round-robin links</span>
        </button>

        <button
          type="button"
          onClick={() => setView('pools')}
          className="studio-stat"
        >
          <span className="studio-stat-k">
            <Video className="size-3.5 text-[var(--studio-green)]" aria-hidden="true" />
            <span>Confirmed Meetings</span>
          </span>
          <span className="studio-stat-v">{stats.confirmedMeetingsCount}</span>
          <span className="studio-stat-d">Prospect discovery &amp; demos</span>
        </button>
      </section>

      {/* Main Content Area */}
      {view === 'pools' ? (
        <div className="grid gap-4">
          {/* Booking Pools & Public Links Studio Grid */}
          <section className="studio-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-sunken px-4 py-2.5">
              <div>
                <h2 className="text-[13px] font-semibold text-heading">
                  Booking Pools &amp; Public Links
                </h2>
                <p className="text-xs text-muted-foreground">
                  Share round-robin scheduling pages with prospects to auto-route founders and cancel pending follow-ups.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openQuickBookingForDate(todayKey)}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
              >
                <Plus className="size-3.5 text-primary" aria-hidden="true" />
                <span>Log Booking</span>
              </button>
            </div>

            <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
              {displayPools.map((pool) => {
                const memberCount = Array.isArray(pool.member_user_ids_json)
                  ? pool.member_user_ids_json.length
                  : 3;
                return (
                  <article
                    key={pool.id}
                    className="grid gap-3 rounded-[8px] border border-border bg-surface-sunken/50 p-3.5 transition-colors hover:border-border-strong"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-[13.5px] font-semibold text-heading">
                          {pool.name}
                        </h3>
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          /book/{pool.slug}
                        </p>
                      </div>
                      <span className="studio-pill shrink-0 font-mono text-[10.5px]">
                        <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                        <span>{pool.duration_minutes}m</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="studio-pill">
                        <Users className="size-3 text-muted-foreground" aria-hidden="true" />
                        <span>{memberCount} founders round-robin</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 border-t border-divider pt-2.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyPoolLink(pool.slug)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle"
                      >
                        <Copy className="size-3 text-muted-foreground" aria-hidden="true" />
                        <span>Copy Link</span>
                      </button>
                      <Link
                        to={`/book/${pool.slug}`}
                        className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                      >
                        <span>Open Booking</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Confirmed Meetings & Time-Blocked Schedule Table */}
          <div className="grid gap-4 xl:grid-cols-[1fr_19rem]">
            <section className="studio-panel overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-surface-sunken px-4 py-2.5">
                <h2 className="text-[13px] font-semibold text-heading">
                  Upcoming Meetings &amp; Time-Blocks
                </h2>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                  {sortedEvents.length} total
                </span>
              </div>

              {calendarQuery.isLoading ? (
                <div className="p-4">
                  <Skeleton className="h-48 w-full rounded-[8px]" />
                </div>
              ) : sortedEvents.length === 0 ? (
                <p className="py-12 text-center text-xs text-muted-foreground">
                  No bookings or time-blocked tasks scheduled yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="studio-tbl min-w-[640px]" aria-label="Scheduled calendar events">
                    <thead>
                      <tr>
                        <th scope="col">Event</th>
                        <th scope="col">Type</th>
                        <th scope="col">Date &amp; Time</th>
                        <th scope="col">Host / Guest</th>
                        <th scope="col" className="text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedEvents.map((ev) => {
                        const start = new Date(ev.start_time);
                        const dayStr = Number.isNaN(start.getTime())
                          ? ''
                          : start.toLocaleDateString('en-US', {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                            });
                        return (
                          <tr key={ev.id}>
                            <td className="max-w-[240px]">
                              <span className="block truncate font-medium text-heading">
                                {ev.title}
                              </span>
                            </td>
                            <td className="whitespace-nowrap">
                              <span
                                className={cn(
                                  'studio-pill',
                                  ev.kind === 'booking'
                                    ? 'border-primary/30 bg-success-soft/70 text-success-text'
                                    : 'border-[var(--studio-amber)]/35 bg-warning-soft/75 text-warning-text',
                                )}
                              >
                                <span
                                  className={cn(
                                    'studio-pill-dot',
                                    ev.kind === 'booking'
                                      ? 'bg-primary'
                                      : 'bg-[var(--studio-amber)]',
                                  )}
                                  aria-hidden="true"
                                />
                                <span>{ev.kind === 'booking' ? 'Meeting' : 'Task Block'}</span>
                              </span>
                            </td>
                            <td className="whitespace-nowrap font-mono text-[11.5px] tabular-nums text-muted-foreground">
                              {dayStr} · {formatTimeRange(ev.start_time, ev.end_time)}
                            </td>
                            <td className="max-w-[180px] text-xs text-muted-foreground">
                              <span className="block truncate text-foreground">{ev.owner_label}</span>
                              {ev.attendee_label ? (
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  Guest: {ev.attendee_label}
                                </span>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <Link
                                  to={ev.href}
                                  className="inline-flex h-6 items-center rounded-[6px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:bg-surface-subtle"
                                >
                                  Open
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => openSplit(normalizeSplitRoute(ev.href))}
                                  className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border-strong bg-surface-subtle px-2 text-[11px] font-medium text-heading hover:bg-accent"
                                >
                                  <Columns2 className="size-3 text-muted-foreground" aria-hidden="true" />
                                  <span>Split</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Unscheduled Tasks Queue */}
            <section className="studio-panel flex flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-surface-sunken px-3.5 py-2.5">
                <h2 className="text-[13px] font-semibold text-heading">Unscheduled Queue</h2>
                <Link to="/tasks" className="text-xs font-medium text-link hover:underline">
                  All tasks
                </Link>
              </div>
              {unscheduledTasks.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                  Every active task is scheduled on the calendar.
                </p>
              ) : (
                <div className="divide-y divide-divider">
                  {unscheduledTasks.slice(0, 6).map((task) => (
                    <div key={task.id} className="grid gap-1.5 px-3.5 py-2.5">
                      <p className="text-xs font-medium leading-snug text-heading">{task.title}</p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {task.assignee_name.split(' ')[0]} · {task.priority}
                        </span>
                        <button
                          type="button"
                          disabled={updateTask.isPending}
                          onClick={() => void handleQuickScheduleTask(task)}
                          className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2 text-[10.5px] font-medium text-heading transition-colors hover:border-primary hover:bg-surface-subtle disabled:opacity-50"
                        >
                          <CalendarClock className="size-3 text-primary" aria-hidden="true" />
                          <span>Block Today</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* Month Grid & 7-Column Week View + Warm-Stone Companion Sidebar */
        <div className="grid gap-4 xl:grid-cols-[1fr_18.5rem]">
          <section className="studio-panel overflow-hidden">
            {/* Calendar Panel Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-sunken px-4 py-2.5">
              <h2 className="font-display text-sm font-semibold tracking-[-0.01em] text-heading">
                {periodHeading}
              </h2>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="studio-pill-dot bg-primary" aria-hidden="true" />
                  Meetings ({stats.confirmedMeetingsCount})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="studio-pill-dot bg-[var(--studio-amber)]" aria-hidden="true" />
                  Task Blocks ({stats.scheduledTasksCount})
                </span>
              </div>
            </div>

            {calendarQuery.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-[28rem] w-full rounded-[8px]" />
              </div>
            ) : view === 'month' ? (
              /* Gr8r Studio 7-Column Hairline Month Grid */
              <div className="overflow-x-auto">
                <div className="min-w-[680px]">
                  <div className="grid grid-cols-7 border-b border-border bg-surface-subtle">
                    {WEEKDAY_LABELS.map((dayName) => (
                      <div
                        key={dayName}
                        className="border-l border-divider px-2.5 py-2 text-center font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground first:border-l-0"
                      >
                        {dayName}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 divide-x divide-divider">
                    {monthCells.map(({ date, inMonth }, idx) => {
                      const key = isoDateKey(date);
                      const isToday = key === todayKey;
                      const dayEvents = eventsByDate.get(key) ?? [];
                      const isFirstRow = idx < 7;
                      const isWeekend = date.getDay() === 0 || date.getDay() === 6;

                      return (
                        <div
                          key={key}
                          className={cn(
                            'group flex min-h-[112px] flex-col gap-1 p-1.5 transition-colors',
                            !isFirstRow && 'border-t border-divider',
                            !inMonth
                              ? 'bg-surface-sunken/75 text-muted-foreground/60'
                              : isToday
                                ? 'bg-primary/[0.03]'
                                : isWeekend
                                  ? 'bg-surface-sunken/35'
                                  : 'bg-card',
                          )}
                        >
                          <div className="flex items-center justify-between gap-1 px-0.5">
                            <span
                              className={cn(
                                'inline-flex size-6 items-center justify-center rounded-full font-mono text-[11.5px] tabular-nums',
                                isToday
                                  ? 'bg-primary font-semibold text-primary-foreground'
                                  : inMonth
                                    ? 'font-medium text-heading'
                                    : 'text-muted-foreground/60',
                              )}
                            >
                              {date.getDate()}
                            </span>
                            <button
                              type="button"
                              onClick={() => openQuickBookingForDate(key)}
                              title={`Book meeting on ${key}`}
                              aria-label={`Add booking on ${key}`}
                              className="inline-flex size-5 items-center justify-center rounded-[5px] text-muted-foreground opacity-0 transition-opacity hover:bg-surface-subtle hover:text-heading group-hover:opacity-100 focus:opacity-100"
                            >
                              <Plus className="size-3" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="grid gap-1">
                            {dayEvents.slice(0, 3).map((ev) => {
                              const startStr = formatTimeShort(ev.start_time);
                              const hoverTitle = [
                                ev.title,
                                formatTimeRange(ev.start_time, ev.end_time),
                                ev.owner_label,
                              ]
                                .filter(Boolean)
                                .join(' · ');
                              return (
                                <button
                                  key={ev.id}
                                  type="button"
                                  onClick={() => openSplit(normalizeSplitRoute(ev.href))}
                                  title={hoverTitle}
                                  className={cn(
                                    'flex w-full min-w-0 items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-left text-[11px] font-medium leading-tight transition-colors',
                                    ev.kind === 'booking'
                                      ? 'border-primary/30 bg-success-soft/75 text-success-text hover:border-primary/60'
                                      : 'border-[var(--studio-amber)]/35 bg-warning-soft/80 text-warning-text hover:border-[var(--studio-amber)]/60',
                                  )}
                                >
                                  <span
                                    className={cn(
                                      'studio-pill-dot shrink-0',
                                      ev.kind === 'booking'
                                        ? 'bg-primary'
                                        : 'bg-[var(--studio-amber)]',
                                    )}
                                    aria-hidden="true"
                                  />
                                  {startStr ? (
                                    <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-80">
                                      {startStr}
                                    </span>
                                  ) : null}
                                  <span className="min-w-0 flex-1 truncate">{ev.title}</span>
                                </button>
                              );
                            })}
                            {dayEvents.length > 3 ? (
                              <button
                                type="button"
                                onClick={() => setView('week')}
                                className="px-1 text-left font-mono text-[10px] font-medium text-muted-foreground hover:text-heading"
                              >
                                +{dayEvents.length - 3} more
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              /* 7-Column Hairline Week View with Task & Meeting Cards */
              <div className="overflow-x-auto">
                <div className="grid min-w-[840px] grid-cols-7 divide-x divide-divider">
                  {weekDays.map((day) => {
                    const key = isoDateKey(day);
                    const isToday = key === todayKey;
                    const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                    const dayEvents = eventsByDate.get(key) ?? [];

                    return (
                      <div
                        key={key}
                        className={cn(
                          'flex min-h-[420px] flex-col',
                          isToday
                            ? 'bg-primary/[0.03]'
                            : isWeekend
                              ? 'bg-surface-sunken/40'
                              : 'bg-card',
                        )}
                      >
                        {/* Day Column Header */}
                        <div className="flex items-center justify-between border-b border-border bg-surface-subtle/80 px-2.5 py-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'font-mono text-[10px] uppercase tracking-wider',
                                isToday
                                  ? 'font-semibold text-primary'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {day.toLocaleDateString('en-US', { weekday: 'short' })}
                            </span>
                            <span
                              className={cn(
                                'inline-flex size-6 items-center justify-center rounded-full font-mono text-xs tabular-nums',
                                isToday
                                  ? 'bg-primary font-semibold text-primary-foreground'
                                  : 'font-semibold text-heading',
                              )}
                            >
                              {day.getDate()}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => openQuickBookingForDate(key)}
                            title={`Book meeting on ${key}`}
                            aria-label={`Add booking on ${key}`}
                            className="inline-flex size-5 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-card hover:text-heading"
                          >
                            <Plus className="size-3" aria-hidden="true" />
                          </button>
                        </div>

                        {/* Day Cards */}
                        <div className="flex flex-1 flex-col gap-2 p-2">
                          {dayEvents.length === 0 ? (
                            <p className="py-8 text-center font-mono text-[10.5px] text-muted-foreground/65">
                              Open day
                            </p>
                          ) : (
                            dayEvents.map((ev) => {
                              const timeRange = formatTimeRange(ev.start_time, ev.end_time);
                              return (
                                <article
                                  key={ev.id}
                                  className={cn(
                                    'grid gap-1.5 rounded-[7px] border p-2 shadow-xs transition-colors',
                                    ev.kind === 'booking'
                                      ? 'border-primary/30 bg-success-soft/55 hover:border-primary/60'
                                      : 'border-[var(--studio-amber)]/35 bg-warning-soft/65 hover:border-[var(--studio-amber)]/60',
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-1 font-mono text-[10px] tabular-nums text-muted-foreground">
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="size-2.5 shrink-0" aria-hidden="true" />
                                      <span>{timeRange || formatTimeShort(ev.start_time)}</span>
                                    </span>
                                    {ev.kind === 'booking' ? (
                                      <Video
                                        className="size-3 shrink-0 text-primary"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <CheckSquare
                                        className="size-3 shrink-0 text-[var(--studio-amber)]"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => openSplit(normalizeSplitRoute(ev.href))}
                                    className="line-clamp-2 text-left text-xs font-semibold leading-snug text-heading hover:text-primary"
                                  >
                                    {ev.title}
                                  </button>

                                  <div className="flex items-center justify-between gap-1 border-t border-divider/80 pt-1.5">
                                    <span className="truncate font-mono text-[10px] text-muted-foreground">
                                      {ev.owner_label}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => openSplit(normalizeSplitRoute(ev.href))}
                                      title="Open in Split View"
                                      aria-label={`Open ${ev.title} in Split View`}
                                      className="inline-flex size-5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-card hover:text-heading"
                                    >
                                      <Columns2 className="size-2.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </article>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Right Hairline Companion Column: Booking Links + Unscheduled Queue */}
          <aside className="grid content-start gap-4">
            <section className="studio-panel overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-surface-sunken px-3.5 py-2.5">
                <div>
                  <h2 className="text-[13px] font-semibold text-heading">Booking Links</h2>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    Live round-robin pages
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setView('pools')}
                  className="text-xs font-medium text-link hover:underline"
                >
                  Manage
                </button>
              </div>

              <div className="divide-y divide-divider">
                {displayPools.map((pool) => (
                  <div key={pool.id} className="grid gap-2 p-3.5">
                    <div>
                      <p className="text-[13px] font-medium text-heading">{pool.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        /book/{pool.slug} · {pool.duration_minutes}m
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyPoolLink(pool.slug)}
                        className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-subtle"
                      >
                        <Copy className="size-3 text-muted-foreground" aria-hidden="true" />
                        <span>Copy Link</span>
                      </button>
                      <Link
                        to={`/book/${pool.slug}`}
                        className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                      >
                        <span>Open</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="studio-panel overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-surface-sunken px-3.5 py-2.5">
                <div>
                  <h2 className="text-[13px] font-semibold text-heading">Unscheduled Tasks</h2>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    Time-block queue
                  </p>
                </div>
                <Link to="/tasks" className="text-xs font-medium text-link hover:underline">
                  All tasks
                </Link>
              </div>

              {unscheduledTasks.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  Every active task is scheduled on the calendar.
                </p>
              ) : (
                <ul className="divide-y divide-divider">
                  {unscheduledTasks.slice(0, 5).map((task) => (
                    <li key={task.id} className="grid gap-1.5 px-3.5 py-2.5">
                      <p className="text-xs font-medium leading-snug text-heading">{task.title}</p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {task.assignee_name.split(' ')[0]} · {task.priority}
                        </span>
                        <button
                          type="button"
                          disabled={updateTask.isPending}
                          onClick={() => void handleQuickScheduleTask(task)}
                          className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2 text-[10.5px] font-medium text-heading transition-colors hover:border-primary hover:bg-surface-subtle disabled:opacity-50"
                        >
                          <CalendarClock className="size-3 text-primary" aria-hidden="true" />
                          <span>Block Today</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}

      {/* Quick Create Booking Modal */}
      <Dialog open={bookingOpen} onOpenChange={setBookingOpen}>
        <DialogContent className="max-w-md rounded-[10px] border border-border bg-card p-5">
          <DialogTitle className="font-display text-base font-semibold text-heading">
            Create Prospect Booking
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Logs a confirmed meeting using round-robin founder assignment and cancels pending sequence follow-ups.
          </DialogDescription>
          <form onSubmit={(e) => void handleCreateBooking(e)} className="mt-4 grid gap-3">
            <label className="grid gap-1 text-xs font-medium text-heading">
              <span>Meeting title</span>
              <input
                type="text"
                required
                value={bkTitle}
                onChange={(e) => setBkTitle(e.target.value)}
                className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Attendee name</span>
                <input
                  type="text"
                  value={bkAttendeeName}
                  onChange={(e) => setBkAttendeeName(e.target.value)}
                  placeholder="Claire Moreau"
                  className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Attendee email</span>
                <input
                  type="email"
                  required
                  value={bkAttendeeEmail}
                  onChange={(e) => setBkAttendeeEmail(e.target.value)}
                  placeholder="claire@qonto.com"
                  className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Date</span>
                <input
                  type="date"
                  required
                  value={bkDate}
                  onChange={(e) => setBkDate(e.target.value)}
                  className="h-9 rounded-[6px] border border-border bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Time</span>
                <input
                  type="time"
                  required
                  value={bkTime}
                  onChange={(e) => setBkTime(e.target.value)}
                  className="h-9 rounded-[6px] border border-border bg-background px-3 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </label>
            </div>
            {pools.length > 0 ? (
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Scheduling Pool</span>
                <select
                  value={bkPoolId || pools[0]!.id}
                  onChange={(e) => setBkPoolId(e.target.value)}
                  className="h-9 rounded-[6px] border border-border bg-background px-3 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  {pools.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (/book/{p.slug})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBookingOpen(false)}
                className="h-8 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-foreground hover:bg-surface-subtle"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!bkAttendeeEmail.trim() || createBooking.isPending}
                className="h-8 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                Confirm Booking
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
