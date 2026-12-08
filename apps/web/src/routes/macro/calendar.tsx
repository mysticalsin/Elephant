import {
  Calendar as CalendarIcon,
  CalendarClock,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  ExternalLink,
  List,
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

type CalView = 'week' | 'agenda';
type WeekSpan = 'workweek' | 'fullweek';

const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18] as const;

function startOfWeekMonday(base: Date): Date {
  const d = new Date(base);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

function isoDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function formatTimeRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime())) return '';
  const startStr = s.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const endStr = Number.isNaN(e.getTime())
    ? ''
    : e.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return endStr ? `${startStr} - ${endStr}` : startStr;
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

  const [view, setView] = useState<CalView>('week');
  const [weekSpan, setWeekSpan] = useState<WeekSpan>('workweek');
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
  const unscheduledTasks = useMemo(
    () => (tasksQuery.data ?? []).filter((t) => t.status !== 'done' && !t.scheduled_slot),
    [tasksQuery.data],
  );

  const weekStart = useMemo(() => {
    const monday = startOfWeekMonday(new Date());
    return addDays(monday, weekOffset * 7);
  }, [weekOffset]);

  const visibleDays = useMemo(
    () => Array.from({ length: weekSpan === 'workweek' ? 5 : 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart, weekSpan],
  );

  const todayKey = isoDateKey(new Date());

  const eventsByDayHour = useMemo(() => {
    const map = new Map<string, MacroCalendarEvent[]>();
    for (const ev of events) {
      const start = new Date(ev.start_time);
      if (Number.isNaN(start.getTime())) continue;
      const dayKey = isoDateKey(start);
      const hour = Math.max(8, Math.min(18, start.getHours()));
      const bucket = `${dayKey}-${hour}`;
      const list = map.get(bucket) ?? [];
      list.push(ev);
      map.set(bucket, list);
    }
    return map;
  }, [events]);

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

  const lastVisibleDay = visibleDays[visibleDays.length - 1] ?? weekStart;
  const weekLabel = `${visibleDays[0]!.toLocaleDateString([], { month: 'short', day: 'numeric' })} - ${lastVisibleDay.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const gridColsClass =
    weekSpan === 'workweek'
      ? 'grid-cols-[4rem_repeat(5,minmax(0,1fr))]'
      : 'grid-cols-[4rem_repeat(7,minmax(0,1fr))]';

  return (
    <div className="grid gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
            Elephant Workspace
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-heading">
            Calendar &amp; Booking
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-full border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              aria-label="Previous week"
              className="inline-flex size-7 items-center justify-center rounded-full text-ardoise hover:bg-accent hover:text-heading"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className="px-2.5 text-xs font-semibold text-heading hover:text-link"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              aria-label="Next week"
              className="inline-flex size-7 items-center justify-center rounded-full text-ardoise hover:bg-accent hover:text-heading"
            >
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          <div
            role="group"
            aria-label="Calendar day span"
            className="inline-flex rounded-full border border-border bg-card p-0.5"
          >
            {(
              [
                { id: 'workweek', label: 'Workweek (Mon-Fri)' },
                { id: 'fullweek', label: '7 Days' },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={weekSpan === id}
                onClick={() => {
                  setWeekSpan(id);
                  if (view !== 'week') setView('week');
                }}
                className={cn(
                  'inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold transition-colors',
                  weekSpan === id && view === 'week'
                    ? 'bg-averse text-white dark:bg-pousse dark:text-averse'
                    : 'text-ardoise hover:text-heading dark:text-muted-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-full border border-border bg-card p-0.5">
            {(
              [
                { id: 'week', label: 'Week Grid', icon: CalendarIcon },
                { id: 'agenda', label: 'Agenda', icon: List },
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
            onClick={() => setBookingOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-3.5 text-xs font-semibold text-averse hover:bg-pousse/90"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Quick Booking</span>
          </button>
        </div>
      </div>

      {/* Main Layout: Calendar Stage + Live Booking Pools Sidebar */}
      <div className="grid gap-5 xl:grid-cols-[1fr_19rem]">
        {/* Calendar Surface */}
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="font-display text-sm font-bold text-heading">{weekLabel}</h2>
            <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-wider text-ardoise dark:text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-pousse" aria-hidden="true" />
                Prospect Bookings ({feed?.bookings.length ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-eclaircie" aria-hidden="true" />
                Time-Blocked Tasks ({feed?.scheduled_tasks.length ?? 0})
              </span>
            </div>
          </div>

          {calendarQuery.isLoading ? (
            <div className="p-5">
              <Skeleton className="h-[26rem] w-full rounded-2xl" />
            </div>
          ) : view === 'week' ? (
            <div className="overflow-x-auto">
              <div className={weekSpan === 'workweek' ? 'min-w-[36rem]' : 'min-w-[48rem]'}>
                {/* Day Headers */}
                <div
                  className={cn(
                    'grid border-b border-border bg-bruine/40 dark:bg-muted/35',
                    gridColsClass,
                  )}
                >
                  <div className="px-2 py-2.5 font-mono text-[10px] uppercase text-ardoise">
                    Time
                  </div>
                  {visibleDays.map((day) => {
                    const key = isoDateKey(day);
                    const isToday = key === todayKey;
                    return (
                      <div
                        key={key}
                        className={cn(
                          'border-l border-border px-2 py-2 text-center',
                          isToday && 'bg-pousse-soft/60 dark:bg-pousse/15',
                        )}
                      >
                        <p className="font-mono text-[10px] uppercase text-ardoise dark:text-muted-foreground">
                          {day.toLocaleDateString([], { weekday: 'short' })}
                        </p>
                        <p
                          className={cn(
                            'mt-0.5 inline-flex size-6 items-center justify-center rounded-full font-mono text-xs font-bold',
                            isToday ? 'bg-averse text-pousse' : 'text-heading',
                          )}
                        >
                          {day.getDate()}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {/* Hourly Rows */}
                <div className="divide-y divide-border/70">
                  {HOURS.map((hour) => (
                    <div key={hour} className={cn('grid min-h-[3.75rem]', gridColsClass)}>
                      <div className="px-2 py-1.5 font-mono text-[10px] text-ardoise dark:text-muted-foreground">
                        {formatHourLabel(hour)}
                      </div>
                      {visibleDays.map((day) => {
                        const dayKey = isoDateKey(day);
                        const cellEvents = eventsByDayHour.get(`${dayKey}-${hour}`) ?? [];
                        return (
                          <div
                            key={`${dayKey}-${hour}`}
                            className={cn(
                              'grid min-w-0 content-start gap-1 border-l border-border/70 p-1.5',
                              dayKey === todayKey && 'bg-pousse-soft/20 dark:bg-pousse/5',
                            )}
                          >
                            {cellEvents.map((ev) => {
                              const timeRange = formatTimeRange(ev.start_time, ev.end_time);
                              const hoverTitle = [ev.title, timeRange, ev.owner_label]
                                .filter(Boolean)
                                .join(' · ');
                              return (
                                <button
                                  key={ev.id}
                                  type="button"
                                  onClick={() => openSplit(normalizeSplitRoute(ev.href))}
                                  title={hoverTitle}
                                  className={cn(
                                    'grid w-full min-w-0 gap-1 rounded-lg border px-2 py-1.5 text-left transition-transform hover:scale-[1.01]',
                                    ev.kind === 'booking'
                                      ? 'border-averse bg-averse text-white'
                                      : 'border-eclaircie/70 bg-eclaircie-soft text-averse',
                                  )}
                                >
                                  <span className="flex items-start gap-1.5 text-[11px] font-semibold leading-snug">
                                    {ev.kind === 'booking' ? (
                                      <Video
                                        className="mt-0.5 size-3 shrink-0 text-pousse"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <CheckSquare
                                        className="mt-0.5 size-3 shrink-0"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="line-clamp-2 min-w-0 break-words">
                                      {ev.title}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      'flex items-center justify-between gap-1 font-mono text-[9.5px]',
                                      ev.kind === 'booking' ? 'text-white/75' : 'text-averse/75',
                                    )}
                                  >
                                    <span className="truncate">{ev.owner_label}</span>
                                    {timeRange ? (
                                      <span className="shrink-0 opacity-85">
                                        {timeRange.split(' - ')[0]}
                                      </span>
                                    ) : null}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-border p-4">
              {events.length === 0 ? (
                <p className="py-12 text-center text-xs text-ardoise dark:text-muted-foreground">
                  No bookings or time-blocked tasks scheduled yet.
                </p>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-xl',
                          ev.kind === 'booking'
                            ? 'bg-averse text-pousse'
                            : 'bg-eclaircie-soft text-averse',
                        )}
                      >
                        {ev.kind === 'booking' ? (
                          <Video className="size-4" aria-hidden="true" />
                        ) : (
                          <CalendarClock className="size-4" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-heading">{ev.title}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-ardoise dark:text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3" aria-hidden="true" />
                            {new Date(ev.start_time).toLocaleDateString([], {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                            })}{' '}
                            {formatTimeRange(ev.start_time, ev.end_time)}
                          </span>
                          <span>Host: {ev.owner_label}</span>
                          {ev.attendee_label ? <span>Guest: {ev.attendee_label}</span> : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Link
                        to={ev.href}
                        className="inline-flex h-7 items-center rounded-full border border-border px-3 text-xs font-medium text-foreground hover:bg-accent"
                      >
                        Open
                      </Link>
                      <button
                        type="button"
                        onClick={() => openSplit(normalizeSplitRoute(ev.href))}
                        className="inline-flex h-7 items-center gap-1 rounded-full bg-bruine px-2.5 text-xs font-medium text-averse hover:bg-pousse"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                        <span>Split</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* Right Sidebar: Live /book/:slug Scheduling Pools + Unscheduled Tasks */}
        <aside className="grid content-start gap-4">
          <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                  Elephant Booking
                </p>
                <h2 className="font-display text-base font-bold text-heading">
                  Booking Links
                </h2>
              </div>
              <Users className="size-4 text-ardoise" aria-hidden="true" />
            </div>

            <div className="mt-3 grid gap-3">
              {(pools.length > 0
                ? pools
                : [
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
                  ]
              ).map((pool) => (
                <div
                  key={pool.id}
                  className="grid gap-2.5 rounded-xl border border-border bg-bruine/45 p-3 dark:bg-muted/40"
                >
                  <div>
                    <p className="text-sm font-semibold text-heading">{pool.name}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-ardoise dark:text-muted-foreground">
                      /book/{pool.slug} · {pool.duration_minutes} min round-robin
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyPoolLink(pool.slug)}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      <Copy className="size-3" aria-hidden="true" />
                      <span>Copy Link</span>
                    </button>
                    <Link
                      to={`/book/${pool.slug}`}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-averse px-3 text-xs font-semibold text-white hover:bg-averse-mid dark:bg-pousse dark:text-averse"
                    >
                      <span>Open Booking</span>
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Unscheduled Tasks */}
          <section className="rounded-2xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                  Time-Block Queue
                </p>
                <h2 className="font-display text-base font-bold text-heading">
                  Unscheduled Tasks
                </h2>
              </div>
              <Link to="/tasks" className="text-xs font-medium text-link hover:underline">
                All tasks
              </Link>
            </div>

            {unscheduledTasks.length === 0 ? (
              <p className="py-6 text-center text-xs text-ardoise dark:text-muted-foreground">
                Every active task is scheduled on the calendar.
              </p>
            ) : (
              <ul className="mt-3 grid gap-2">
                {unscheduledTasks.slice(0, 5).map((task) => (
                  <li
                    key={task.id}
                    className="grid gap-1.5 rounded-xl border border-border bg-bruine/35 p-2.5 dark:bg-muted/35"
                  >
                    <p className="text-xs font-semibold leading-snug text-heading">{task.title}</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-ardoise dark:text-muted-foreground">
                        {task.assignee_name.split(' ')[0]} · {task.priority}
                      </span>
                      <button
                        type="button"
                        disabled={updateTask.isPending}
                        onClick={() => void handleQuickScheduleTask(task)}
                        className="inline-flex h-6 items-center gap-1 rounded-full bg-pousse px-2.5 text-[10px] font-semibold text-averse hover:bg-pousse/90 disabled:opacity-50"
                      >
                        <CalendarClock className="size-3" aria-hidden="true" />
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

      {/* Quick Create Booking Modal */}
      <Dialog open={bookingOpen} onOpenChange={setBookingOpen}>
        <DialogContent className="max-w-md rounded-2xl border border-border bg-card p-6">
          <DialogTitle className="font-display text-lg font-bold text-heading">
            Create Prospect Booking
          </DialogTitle>
          <DialogDescription className="text-xs text-ardoise dark:text-muted-foreground">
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
                className="h-9 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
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
                  className="h-9 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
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
                  className="h-9 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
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
                  className="h-9 rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Time</span>
                <input
                  type="time"
                  required
                  value={bkTime}
                  onChange={(e) => setBkTime(e.target.value)}
                  className="h-9 rounded-xl border border-border bg-background px-3 font-mono text-xs text-foreground"
                />
              </label>
            </div>
            {pools.length > 0 ? (
              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Scheduling Pool</span>
                <select
                  value={bkPoolId || pools[0]!.id}
                  onChange={(e) => setBkPoolId(e.target.value)}
                  className="h-9 rounded-xl border border-border bg-background px-3 text-xs text-foreground"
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
                className="h-9 rounded-full border border-border px-4 text-xs font-medium text-foreground hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!bkAttendeeEmail.trim() || createBooking.isPending}
                className="h-9 rounded-full bg-pousse px-5 text-xs font-semibold text-averse transition-colors hover:bg-pousse/90 disabled:cursor-not-allowed disabled:border disabled:border-border disabled:bg-bruine disabled:text-ardoise disabled:opacity-100 dark:disabled:bg-muted dark:disabled:text-muted-foreground"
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
