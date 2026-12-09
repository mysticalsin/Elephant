import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Timer,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Lockup } from '@/components/brand/Logo';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';

type VideoProvider = 'google_meet' | 'microsoft_teams' | 'zoom';

interface VideoOption {
  id: VideoProvider;
  label: string;
  detail: string;
}

const VIDEO_OPTIONS: readonly VideoOption[] = [
  {
    id: 'google_meet',
    label: 'Google Meet',
    detail: 'Instant browser room in your invite',
  },
  {
    id: 'microsoft_teams',
    label: 'Microsoft Teams',
    detail: 'Enterprise Teams link attached',
  },
  {
    id: 'zoom',
    label: 'Zoom',
    detail: 'Dedicated Zoom meeting room',
  },
];

const COMMON_TIMEZONES: readonly string[] = [
  'Europe/Paris',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Madrid',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'UTC',
];

interface RawSlot {
  id?: string;
  start_time?: string;
  end_time?: string;
  start_at?: string;
  end_at?: string;
  start?: string;
  end?: string;
  host_user_id?: string | null;
  host_name?: string | null;
  available?: boolean;
}

interface RawHost {
  name?: string;
  email?: string;
  role?: string;
}

interface RawPoolPayload {
  id?: string;
  name?: string;
  slug?: string;
  description?: string | null;
  duration_minutes?: number;
  hosts?: Array<string | RawHost>;
  members?: Array<string | RawHost>;
  member_user_ids_json?: string[];
  slots?: Array<string | RawSlot>;
  pool?: {
    id?: string;
    name?: string;
    slug?: string;
    description?: string | null;
    duration_minutes?: number;
    hosts?: Array<string | RawHost>;
    members?: Array<string | RawHost>;
    member_user_ids_json?: string[];
    slots?: Array<string | RawSlot>;
  };
}

interface NormalizedSlot {
  id: string;
  startTime: string;
  endTime: string;
  hostUserId: string | null;
}

interface NormalizedHost {
  email: string;
  displayName: string;
  initials: string;
  role: string | null;
}

interface NormalizedPool {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  durationMinutes: number;
  hosts: NormalizedHost[];
  slots: NormalizedSlot[];
}

interface RawBookingConfirmation {
  id?: string;
  ics?: string;
  ics_url?: string;
  manage_token?: string;
  calendar_links?: {
    google?: string;
    outlook?: string;
  };
  google_calendar_url?: string;
  outlook_calendar_url?: string;
  video_url?: string;
  meeting_url?: string;
  host_user_id?: string;
  host_name?: string;
  start_time?: string;
  end_time?: string;
  booking?: {
    id?: string;
    title?: string;
    start_time?: string;
    end_time?: string;
    host_user_id?: string;
    host_display_name?: string;
    status?: string;
    video_url?: string;
    meeting_url?: string;
    attendee_name?: string;
    attendee_email?: string;
  };
}

interface ActiveSlotHold {
  holdId: string;
  holdToken: string;
  startAt: string;
  expiresAtMs: number;
}

interface BookingConfirmation {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  status: 'confirmed' | 'cancelled';
  hostLabel: string | null;
  videoUrl: string | null;
  videoProvider: VideoProvider;
  timezone: string;
  attendeeName: string;
  attendeeEmail: string;
  manageToken: string | null;
  icsUrl: string | null;
  ics: string;
  googleCalendarUrl: string | null;
  outlookCalendarUrl: string | null;
}

function formatHoldCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function createGuestHoldToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `hold_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `hold_${Date.now().toString(36)}`;
}

function detectUserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && typeof tz === 'string') return tz;
  } catch {
    // fallback below
  }
  return 'UTC';
}

const KNOWN_HOST_LABELS: Readonly<Record<string, string>> = {
  'tony.walteur': 'Tony Walteur',
  'vincent.maquis': 'Vincent Maquis',
  yanezsondagur: 'Yanez Sondagur',
  'yanez.sondagur': 'Yanez Sondagur',
};

function humanizeEmail(email: string): string {
  const local = (email.split('@')[0] ?? email).trim();
  const canonical = local.toLowerCase();
  if (canonical && KNOWN_HOST_LABELS[canonical]) {
    return KNOWN_HOST_LABELS[canonical]!;
  }
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'EL';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function normalizeHosts(rawList: Array<string | RawHost> | undefined): NormalizedHost[] {
  if (!Array.isArray(rawList)) return [];
  const out: NormalizedHost[] = [];
  for (const entry of rawList) {
    if (typeof entry === 'string' && entry.trim()) {
      const email = entry.trim();
      const displayName = email.includes('@') ? humanizeEmail(email) : email;
      out.push({ email, displayName, initials: initialsOf(displayName), role: null });
    } else if (entry && typeof entry === 'object') {
      const email = typeof entry.email === 'string' ? entry.email.trim() : '';
      const displayName =
        typeof entry.name === 'string' && entry.name.trim()
          ? entry.name.trim()
          : email
            ? humanizeEmail(email)
            : 'Elephant Host';
      out.push({
        email,
        displayName,
        initials: initialsOf(displayName),
        role: typeof entry.role === 'string' && entry.role.trim() ? entry.role.trim() : null,
      });
    }
  }
  return out;
}

function normalizeSlots(
  rawSlots: Array<string | RawSlot> | undefined,
  durationMinutes: number,
): NormalizedSlot[] {
  if (!Array.isArray(rawSlots)) return [];
  const out: NormalizedSlot[] = [];
  for (let i = 0; i < rawSlots.length; i += 1) {
    const item = rawSlots[i];
    if (typeof item === 'string') {
      const startMs = Date.parse(item);
      if (Number.isNaN(startMs)) continue;
      out.push({
        id: `slot_${i}_${startMs}`,
        startTime: item,
        endTime: new Date(startMs + durationMinutes * 60_000).toISOString(),
        hostUserId: null,
      });
    } else if (item && typeof item === 'object') {
      if (item.available === false) continue;
      const startRaw = item.start_time ?? item.start_at ?? item.start;
      if (!startRaw) continue;
      const startMs = Date.parse(startRaw);
      if (Number.isNaN(startMs)) continue;
      const endRaw = item.end_time ?? item.end_at ?? item.end;
      const endMs = endRaw ? Date.parse(endRaw) : startMs + durationMinutes * 60_000;
      out.push({
        id: item.id ?? `slot_${i}_${startMs}`,
        startTime: startRaw,
        endTime:
          endRaw && !Number.isNaN(endMs)
            ? endRaw
            : new Date(startMs + durationMinutes * 60_000).toISOString(),
        hostUserId: item.host_user_id ?? null,
      });
    }
  }
  out.sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  return out;
}

function normalizePoolPayload(raw: RawPoolPayload, fallbackSlug: string): NormalizedPool {
  const poolObj = raw.pool ?? raw;
  const durationMinutes =
    typeof poolObj.duration_minutes === 'number' && poolObj.duration_minutes > 0
      ? poolObj.duration_minutes
      : typeof raw.duration_minutes === 'number' && raw.duration_minutes > 0
        ? raw.duration_minutes
        : 30;
  const rawHosts =
    poolObj.hosts ??
    raw.hosts ??
    poolObj.members ??
    raw.members ??
    poolObj.member_user_ids_json ??
    raw.member_user_ids_json;
  const rawSlots = poolObj.slots ?? raw.slots;
  return {
    id: poolObj.id ?? raw.id ?? fallbackSlug,
    name: poolObj.name ?? raw.name ?? 'Elephant Discovery Call',
    slug: poolObj.slug ?? raw.slug ?? fallbackSlug,
    description: poolObj.description ?? raw.description ?? null,
    durationMinutes,
    hosts: normalizeHosts(rawHosts),
    slots: normalizeSlots(rawSlots, durationMinutes),
  };
}

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function formatDateKey(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function formatDayParts(iso: string, timeZone: string): {
  weekday: string;
  day: string;
  month: string;
  fullLabel: string;
} {
  const date = new Date(iso);
  try {
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date);
    const day = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(date);
    const month = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short' }).format(date);
    const fullLabel = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
    return { weekday, day, month, fullLabel };
  } catch {
    return {
      weekday: date.toUTCString().slice(0, 3),
      day: String(date.getUTCDate()),
      month: date.toUTCString().slice(8, 11),
      fullLabel: date.toUTCString(),
    };
  }
}

function formatTimeLabel(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

function toIcsTimestamp(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function buildFallbackIcs(params: {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  videoUrl: string | null;
  attendeeEmail: string;
}): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Elephant Enterprise//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${params.id}@elephant.enterprise`,
    `DTSTAMP:${toIcsTimestamp(new Date().toISOString())}`,
    `DTSTART:${toIcsTimestamp(params.startTime)}`,
    `DTEND:${toIcsTimestamp(params.endTime)}`,
    `SUMMARY:${params.title.replace(/[\r\n]/g, ' ')}`,
    params.videoUrl ? `LOCATION:${params.videoUrl}` : 'LOCATION:Online Video Meeting',
    `DESCRIPTION:Booked with Elephant Enterprise for ${params.attendeeEmail}.`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.join('\r\n');
}

function providerLabel(id: VideoProvider): string {
  return VIDEO_OPTIONS.find((option) => option.id === id)?.label ?? 'Google Meet';
}

function triggerIcsDownload(icsContent: string, slug: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `${slug.replace(/[^a-z0-9_-]/gi, '-') || 'elephant-meeting'}.ics`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

async function readApiErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as {
      error?: string | { message?: string };
    };
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error;
    if (payload.error && typeof payload.error === 'object' && typeof payload.error.message === 'string') {
      return payload.error.message;
    }
  } catch {
    // keep fallback
  }
  return fallback;
}

async function fetchPublicBookingPool(
  slug: string,
  holdToken?: string | null,
  signal?: AbortSignal,
): Promise<NormalizedPool> {
  const qs = holdToken ? `?hold_token=${encodeURIComponent(holdToken)}` : '';
  const response = await fetch(`/api/public/book/${encodeURIComponent(slug)}${qs}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: signal ?? null,
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, 'This booking page could not be found.'));
  }
  const raw = (await response.json()) as RawPoolPayload;
  return normalizePoolPayload(raw, slug);
}

export default function PublicBookingPage() {
  const { slug = 'founders-discovery' } = useParams<{ slug: string }>();
  const detectedTz = useMemo(() => detectUserTimeZone(), []);
  const timezoneChoices = useMemo(() => {
    const list = [detectedTz, ...COMMON_TIMEZONES];
    return Array.from(new Set(list));
  }, [detectedTz]);

  const clientHoldTokenRef = useRef<string>(createGuestHoldToken());
  const [timezone, setTimezone] = useState<string>(detectedTz);
  const [videoProvider, setVideoProvider] = useState<VideoProvider>('google_meet');
  const [selectedDateKey, setSelectedDateKey] = useState<string>('');
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');
  const [attendeeName, setAttendeeName] = useState('');
  const [attendeeEmail, setAttendeeEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmation, setConfirmation] = useState<BookingConfirmation | null>(null);

  // Temporary 5-minute slot hold state
  const [activeHold, setActiveHold] = useState<ActiveSlotHold | null>(null);
  const [holdRemainingSec, setHoldRemainingSec] = useState<number>(0);
  const [holdPending, setHoldPending] = useState<boolean>(false);

  // Self-serve Reschedule & Cancel state
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleDateKey, setRescheduleDateKey] = useState('');
  const [rescheduleSlotId, setRescheduleSlotId] = useState('');
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const poolQuery = useQuery({
    queryKey: ['public-booking-pool', slug],
    queryFn: ({ signal }) => fetchPublicBookingPool(slug, clientHoldTokenRef.current, signal),
    retry: false,
  });

  const pool = poolQuery.data ?? null;

  useEffect(() => {
    const previousTitle = document.title;
    document.title = pool?.name ? `${pool.name} · Elephant` : 'Book a Meeting · Elephant';
    return () => {
      document.title = previousTitle;
    };
  }, [pool?.name]);

  // Live 1-second countdown for active temporary slot hold
  useEffect(() => {
    if (!activeHold) {
      setHoldRemainingSec(0);
      return;
    }
    const syncRemaining = () => {
      const remaining = Math.max(0, Math.ceil((activeHold.expiresAtMs - Date.now()) / 1000));
      setHoldRemainingSec(remaining);
      if (remaining <= 0) {
        setActiveHold(null);
      }
    };
    syncRemaining();
    const timer = window.setInterval(syncRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [activeHold]);

  const acquireHoldForSlot = useCallback(
    async (slot: NormalizedSlot) => {
      setHoldPending(true);
      try {
        const response = await fetch(`/api/public/book/${encodeURIComponent(slug)}/hold`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Vision-Request': '1',
          },
          body: JSON.stringify({
            start_at: slot.startTime,
            holder_token: clientHoldTokenRef.current,
          }),
        });
        if (response.status === 409) {
          const msg = await readApiErrorMessage(
            response,
            'This slot was just reserved. Refreshing open times.',
          );
          setActiveHold(null);
          toast.error({ title: 'Slot no longer open', description: msg });
          void poolQuery.refetch();
          return;
        }
        if (!response.ok) {
          return;
        }
        const data = (await response.json()) as {
          hold_id?: string;
          hold_token?: string;
          start_at?: string;
          expires_at?: string;
          expires_in_seconds?: number;
        };
        const token = data.hold_token ?? clientHoldTokenRef.current;
        clientHoldTokenRef.current = token;
        const expiresAtMs =
          data.expires_at && Number.isFinite(Date.parse(data.expires_at))
            ? Date.parse(data.expires_at)
            : Date.now() + (data.expires_in_seconds ?? 300) * 1000;
        setActiveHold({
          holdId: data.hold_id ?? `hld_${Date.now()}`,
          holdToken: token,
          startAt: data.start_at ?? slot.startTime,
          expiresAtMs,
        });
        setHoldRemainingSec(Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000)));
      } catch {
        // Non-fatal: user can still submit directly if hold endpoint is unreachable.
      } finally {
        setHoldPending(false);
      }
    },
    [slug, poolQuery],
  );

  const groupedDates = useMemo(() => {
    const groups = new Map<
      string,
      {
        dateKey: string;
        weekday: string;
        day: string;
        month: string;
        fullLabel: string;
        slots: NormalizedSlot[];
      }
    >();
    for (const slot of pool?.slots ?? []) {
      const dateKey = formatDateKey(slot.startTime, timezone);
      const existing = groups.get(dateKey);
      if (existing) {
        existing.slots.push(slot);
      } else {
        const parts = formatDayParts(slot.startTime, timezone);
        groups.set(dateKey, {
          dateKey,
          ...parts,
          slots: [slot],
        });
      }
    }
    return Array.from(groups.values());
  }, [pool?.slots, timezone]);

  useEffect(() => {
    if (groupedDates.length === 0) {
      setSelectedDateKey('');
      setSelectedSlotId('');
      return;
    }
    const stillValid = groupedDates.some((g) => g.dateKey === selectedDateKey);
    if (!stillValid) {
      setSelectedDateKey(groupedDates[0]!.dateKey);
      setSelectedSlotId(groupedDates[0]!.slots[0]?.id ?? '');
    }
  }, [groupedDates, selectedDateKey]);

  const activeDay = useMemo(
    () => groupedDates.find((g) => g.dateKey === selectedDateKey) ?? groupedDates[0] ?? null,
    [groupedDates, selectedDateKey],
  );

  const selectedSlot = useMemo(
    () => (pool?.slots ?? []).find((s) => s.id === selectedSlotId) ?? null,
    [pool?.slots, selectedSlotId],
  );

  const rescheduleDay = useMemo(
    () => groupedDates.find((g) => g.dateKey === rescheduleDateKey) ?? groupedDates[0] ?? null,
    [groupedDates, rescheduleDateKey],
  );

  const selectedRescheduleSlot = useMemo(
    () => (pool?.slots ?? []).find((s) => s.id === rescheduleSlotId) ?? null,
    [pool?.slots, rescheduleSlotId],
  );

  function handleSelectSlot(slot: NormalizedSlot) {
    setSelectedSlotId(slot.id);
    void acquireHoldForSlot(slot);
  }

  function applyConfirmationPayload(
    res: RawBookingConfirmation,
    fallbackSlot: { startTime: string; endTime: string; hostUserId?: string | null },
    prev?: BookingConfirmation | null,
  ): BookingConfirmation {
    const bookingId = res.booking?.id ?? res.id ?? prev?.id ?? `bk_${Date.now()}`;
    const startTime = res.booking?.start_time ?? res.start_time ?? fallbackSlot.startTime;
    const endTime = res.booking?.end_time ?? res.end_time ?? fallbackSlot.endTime;
    const title = res.booking?.title ?? prev?.title ?? pool?.name ?? 'Elephant Discovery Call';
    const videoUrl =
      safeExternalUrl(
        res.booking?.video_url ?? res.booking?.meeting_url ?? res.video_url ?? res.meeting_url,
      ) ?? prev?.videoUrl ?? null;
    const rawHost =
      res.host_name ??
      res.booking?.host_display_name ??
      res.booking?.host_user_id ??
      res.host_user_id ??
      fallbackSlot.hostUserId ??
      prev?.hostLabel ??
      null;
    const hostLabel = rawHost
      ? rawHost.includes('@')
        ? `${humanizeEmail(rawHost)} (${rawHost})`
        : rawHost
      : null;
    const finalAttendeeName = prev?.attendeeName ?? attendeeName.trim();
    const finalAttendeeEmail = prev?.attendeeEmail ?? attendeeEmail.trim();
    const ics =
      typeof res.ics === 'string' && res.ics.trim().length > 0
        ? res.ics
        : buildFallbackIcs({
            id: bookingId,
            title,
            startTime,
            endTime,
            videoUrl,
            attendeeEmail: finalAttendeeEmail,
          });
    const googleUrl = safeExternalUrl(res.calendar_links?.google ?? res.google_calendar_url);
    const outlookUrl = safeExternalUrl(res.calendar_links?.outlook ?? res.outlook_calendar_url);
    const icsUrl =
      typeof res.ics_url === 'string' && res.ics_url.startsWith('/api/public/book/')
        ? res.ics_url
        : prev?.icsUrl ?? null;
    const manageToken =
      typeof res.manage_token === 'string' && res.manage_token.trim().length > 0
        ? res.manage_token.trim()
        : prev?.manageToken ?? null;

    return {
      id: bookingId,
      title,
      startTime,
      endTime,
      status: res.booking?.status === 'cancelled' ? 'cancelled' : 'confirmed',
      hostLabel,
      videoUrl,
      videoProvider: prev?.videoProvider ?? videoProvider,
      timezone,
      attendeeName: finalAttendeeName,
      attendeeEmail: finalAttendeeEmail,
      manageToken,
      icsUrl,
      ics,
      googleCalendarUrl: googleUrl,
      outlookCalendarUrl: outlookUrl,
    };
  }

  const confirmMutation = useMutation({
    mutationFn: async (slot: NormalizedSlot) => {
      const holdTokenForSlot =
        activeHold && activeHold.startAt === slot.startTime ? activeHold.holdToken : undefined;
      const response = await fetch(`/api/public/book/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Vision-Request': '1',
        },
        body: JSON.stringify({
          attendee_name: attendeeName.trim(),
          attendee_email: attendeeEmail.trim(),
          notes: notes.trim() || undefined,
          start_time: slot.startTime,
          end_time: slot.endTime,
          start_at: slot.startTime,
          end_at: slot.endTime,
          timezone,
          video_provider: videoProvider,
          conferencing: videoProvider,
          hold_token: holdTokenForSlot,
        }),
      });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(
            response,
            'Could not confirm this slot. Choose another time and try again.',
          ),
        );
      }
      return (await response.json()) as RawBookingConfirmation;
    },
    onSuccess: (res, slot) => {
      setActiveHold(null);
      setConfirmation(applyConfirmationPayload(res, slot));
      setRescheduleOpen(false);
      setCancelConfirmOpen(false);
      void poolQuery.refetch();
      toast.success({
        title: 'Booking confirmed',
        description: 'Your calendar invite and video room link are ready.',
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Booking could not be confirmed',
        description: err instanceof Error ? err.message : 'Please try another time slot.',
      });
    },
  });

  const rescheduleMutation = useMutation({
    mutationFn: async (slot: NormalizedSlot) => {
      if (!confirmation?.manageToken) {
        throw new Error('Missing booking manage token for rescheduling.');
      }
      const response = await fetch(
        `/api/public/book/${encodeURIComponent(slug)}/bookings/${encodeURIComponent(confirmation.id)}/reschedule`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Vision-Request': '1',
          },
          body: JSON.stringify({
            manage_token: confirmation.manageToken,
            new_start_at: slot.startTime,
            timezone,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, 'Could not reschedule this booking right now.'),
        );
      }
      return (await response.json()) as RawBookingConfirmation;
    },
    onSuccess: (res, slot) => {
      setConfirmation((prev) => applyConfirmationPayload(res, slot, prev));
      setRescheduleOpen(false);
      setRescheduleSlotId('');
      void poolQuery.refetch();
      toast.success({
        title: 'Booking rescheduled',
        description: 'Your updated calendar invite and links are ready.',
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Reschedule failed',
        description: err instanceof Error ? err.message : 'Please choose another slot.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      if (!confirmation?.manageToken) {
        throw new Error('Missing booking manage token for cancellation.');
      }
      const response = await fetch(
        `/api/public/book/${encodeURIComponent(slug)}/bookings/${encodeURIComponent(confirmation.id)}/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Vision-Request': '1',
          },
          body: JSON.stringify({
            manage_token: confirmation.manageToken,
            reason: cancelReason.trim() || undefined,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, 'Could not cancel this booking right now.'),
        );
      }
      return (await response.json()) as { ok?: boolean; status?: string };
    },
    onSuccess: () => {
      setConfirmation((prev) => (prev ? { ...prev, status: 'cancelled' } : prev));
      setCancelConfirmOpen(false);
      setRescheduleOpen(false);
      setCancelReason('');
      void poolQuery.refetch();
      toast.success({
        title: 'Booking cancelled',
        description: 'This time slot has been released back to the calendar.',
      });
    },
    onError: (err) => {
      toast.error({
        title: 'Cancellation failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!selectedSlot || !attendeeName.trim() || !attendeeEmail.trim()) return;
    confirmMutation.mutate(selectedSlot);
  }

  async function handleCopyMeetingUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success({ title: 'Meeting link copied' });
    } catch {
      toast.error({ title: 'Could not copy link' });
    }
  }

  function handleOpenReschedule() {
    setCancelConfirmOpen(false);
    setRescheduleOpen((prev) => {
      const next = !prev;
      if (next) {
        void poolQuery.refetch();
        if (groupedDates.length > 0) {
          setRescheduleDateKey(groupedDates[0]!.dateKey);
          setRescheduleSlotId(groupedDates[0]!.slots[0]?.id ?? '');
        }
      }
      return next;
    });
  }

  const canSubmit = Boolean(
    selectedSlot && attendeeName.trim() && attendeeEmail.trim() && !confirmMutation.isPending,
  );
  const currentSlotHeld = Boolean(
    selectedSlot && activeHold && activeHold.startAt === selectedSlot.startTime && holdRemainingSec > 0,
  );

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6 lg:py-12">
      <div className="mx-auto max-w-5xl">
        {poolQuery.isLoading ? (
          <div
            role="status"
            className="grid overflow-hidden rounded-3xl border border-border bg-card shadow-card lg:grid-cols-[360px_1fr]"
          >
            <div className="grid content-between gap-6 bg-averse p-7 text-white">
              <div className="space-y-4">
                <Lockup tone="white" />
                <div className="h-7 w-48 animate-pulse rounded-lg bg-white/15" />
                <div className="h-4 w-32 animate-pulse rounded-md bg-white/10" />
              </div>
              <p className="font-mono text-xs text-pousse">Loading live availability...</p>
            </div>
            <div className="flex min-h-[420px] items-center justify-center p-8">
              <div className="flex items-center gap-2.5 text-sm text-ardoise dark:text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Preparing scheduling slots...</span>
              </div>
            </div>
          </div>
        ) : poolQuery.isError || !pool ? (
          <div className="mx-auto max-w-lg rounded-3xl border border-border bg-card p-8 text-center shadow-card">
            <div className="mb-5 flex justify-center">
              <Lockup />
            </div>
            <div className="mx-auto mb-3 inline-flex size-11 items-center justify-center rounded-full bg-eclaircie-soft text-averse">
              <AlertCircle className="size-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-bold text-heading">
              Booking link unavailable
            </h1>
            <p className="mt-2 text-sm text-ardoise dark:text-muted-foreground">
              {poolQuery.error instanceof Error
                ? poolQuery.error.message
                : 'This scheduling page could not be found or has no active availability.'}
            </p>
            <div className="mt-6">
              <Link
                to="/"
                className="inline-flex h-10 items-center justify-center rounded-full bg-averse px-5 text-sm font-semibold text-white transition-colors hover:bg-averse-mid"
              >
                Return to Elephant
              </Link>
            </div>
          </div>
        ) : (
          <main className="grid overflow-hidden rounded-3xl border border-border bg-card shadow-card lg:grid-cols-[370px_1fr]">
            {/* Left Panel: Averse Dark Brand & Conferencing Context */}
            <aside className="flex flex-col justify-between gap-8 bg-averse p-7 text-white sm:p-8">
              <div className="space-y-6">
                <Lockup tone="white" />

                <div className="space-y-2.5">
                  <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-pousse">
                    Direct Scheduling
                  </p>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                    {pool.name}
                  </h1>
                  {pool.description ? (
                    <p className="text-sm leading-relaxed text-white/75">{pool.description}</p>
                  ) : (
                    <p className="text-sm leading-relaxed text-white/75">
                      Pick a slot that fits your calendar. Elephant assigns the next available host
                      and prepares your calendar invite immediately.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-pousse px-3 py-1 font-mono text-xs font-semibold text-averse">
                    <Clock className="size-3.5" aria-hidden="true" />
                    {pool.durationMinutes} min
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 py-1 font-mono text-xs text-white/85">
                    <Globe className="size-3.5 text-pousse" aria-hidden="true" />
                    {timezone}
                  </span>
                </div>

                {/* Video Conferencing Choice */}
                <fieldset className="space-y-2.5">
                  <legend className="flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-white/65">
                    <Video className="size-3.5 text-pousse" aria-hidden="true" />
                    <span>Video Conferencing</span>
                  </legend>
                  <div className="grid gap-2">
                    {VIDEO_OPTIONS.map((option) => {
                      const active = videoProvider === option.id;
                      return (
                        <label
                          key={option.id}
                          className={cn(
                            'flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors',
                            active
                              ? 'border-pousse bg-averse-mid text-white'
                              : 'border-white/12 bg-averse-deep/55 text-white/80 hover:border-white/25',
                            confirmation && 'pointer-events-none opacity-80',
                          )}
                        >
                          <span className="flex items-center gap-2.5">
                            <input
                              type="radio"
                              name="video-provider"
                              value={option.id}
                              checked={active}
                              disabled={Boolean(confirmation)}
                              onChange={() => setVideoProvider(option.id)}
                              className="sr-only"
                            />
                            <span
                              className={cn(
                                'grid size-4 shrink-0 place-items-center rounded-full border',
                                active
                                  ? 'border-pousse bg-pousse text-averse'
                                  : 'border-white/35',
                              )}
                              aria-hidden="true"
                            >
                              {active ? <Check className="size-2.5 stroke-[3]" /> : null}
                            </span>
                            <span className="grid">
                              <span className="text-sm font-semibold">{option.label}</span>
                              <span className="text-[11px] text-white/65">{option.detail}</span>
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Hosts List */}
                {pool.hosts.length > 0 ? (
                  <div className="space-y-2.5">
                    <p className="flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-white/65">
                      <Users className="size-3.5 text-pousse" aria-hidden="true" />
                      <span>Round-Robin Hosts</span>
                    </p>
                    <ul className="grid gap-2">
                      {pool.hosts.map((host) => (
                        <li
                          key={host.email || host.displayName}
                          className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-averse-deep/45 px-3 py-2"
                        >
                          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-pousse/20 font-mono text-[11px] font-semibold text-pousse">
                            {host.initials}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-white">
                              {host.displayName}
                            </p>
                            {host.role || host.email ? (
                              <p className="truncate font-mono text-[10.5px] text-white/60">
                                {host.role ?? host.email}
                              </p>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              {/* Rain Privacy Note */}
              <div className="rounded-2xl border border-white/10 bg-averse-deep/75 p-4 text-xs leading-relaxed text-white/75">
                <div className="mb-1 flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-pousse">
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  <span>Rain Privacy Guardrail</span>
                </div>
                <p>
                  Your contact details are used solely to confirm this session and deliver your
                  calendar invite. Zero ad trackers, zero third-party data resale.
                </p>
              </div>
            </aside>

            {/* Right Panel: Blanc Interactive Slot Picker OR Confirmation View */}
            <section className="bg-card p-7 sm:p-8">
              {confirmation ? (
                <div className="grid gap-6" aria-live="polite">
                  {confirmation.status === 'cancelled' ? (
                    <div className="flex items-start gap-3.5 rounded-2xl border border-border bg-bruine/70 p-5 text-heading dark:bg-muted/50">
                      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-averse text-white">
                        <XCircle className="size-5" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                          Cancelled
                        </p>
                        <h2 className="font-display text-2xl font-bold tracking-tight text-heading">
                          Booking cancelled
                        </h2>
                        <p className="mt-1 text-sm text-ardoise dark:text-muted-foreground">
                          Your {pool.durationMinutes}-minute session for{' '}
                          <strong>{confirmation.attendeeName}</strong> has been released. You can
                          pick a new slot anytime.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3.5 rounded-2xl bg-pousse p-5 text-averse">
                      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-averse text-pousse">
                        <Check className="size-5 stroke-[2.5]" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-averse/75">
                          Confirmed
                        </p>
                        <h2 className="font-display text-2xl font-bold tracking-tight text-averse">
                          Booking confirmed
                        </h2>
                        <p className="mt-1 text-sm text-averse/85">
                          We reserved your {pool.durationMinutes}-minute session for{' '}
                          <strong>{confirmation.attendeeName}</strong> ({confirmation.attendeeEmail}).
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-3 rounded-2xl border border-border bg-bruine/45 p-5 text-sm dark:bg-muted/35">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
                        Session
                      </span>
                      <span className="font-semibold text-heading">{confirmation.title}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
                        Date &amp; Time
                      </span>
                      <span className="font-mono text-xs font-semibold text-heading tabular-nums">
                        {formatDayParts(confirmation.startTime, confirmation.timezone).fullLabel} ·{' '}
                        {formatTimeLabel(confirmation.startTime, confirmation.timezone)} -{' '}
                        {formatTimeLabel(confirmation.endTime, confirmation.timezone)} (
                        {confirmation.timezone})
                      </span>
                    </div>
                    {confirmation.hostLabel ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
                          Assigned Host
                        </span>
                        <span className="text-xs font-medium text-heading">
                          {confirmation.hostLabel}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ardoise dark:text-muted-foreground">
                        Video Room ({providerLabel(confirmation.videoProvider)})
                      </span>
                      {confirmation.videoUrl ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={confirmation.videoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-link hover:underline"
                          >
                            <span>{confirmation.videoUrl}</span>
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleCopyMeetingUrl(confirmation.videoUrl!)}
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium text-foreground hover:bg-accent"
                          >
                            <Copy className="size-3" aria-hidden="true" />
                            <span>Copy</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-ardoise dark:text-muted-foreground">
                          Included in your calendar invite
                        </span>
                      )}
                    </div>
                  </div>

                  {confirmation.status === 'confirmed' ? (
                    <>
                      {/* Calendar Download & Direct Add Actions */}
                      <div className="grid gap-3">
                        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                          Add to your calendar
                        </p>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => triggerIcsDownload(confirmation.ics, pool.slug)}
                            className="inline-flex h-10 items-center gap-2 rounded-full bg-averse px-5 text-sm font-semibold text-white transition-colors hover:bg-averse-mid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:bg-pousse dark:text-averse"
                          >
                            <Download className="size-4" aria-hidden="true" />
                            <span>Download .ics Invite</span>
                          </button>

                          {confirmation.googleCalendarUrl ? (
                            <a
                              href={confirmation.googleCalendarUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                            >
                              <CalendarPlus className="size-4 text-ardoise dark:text-pousse" aria-hidden="true" />
                              <span>Add to Google Calendar</span>
                            </a>
                          ) : null}

                          {confirmation.outlookCalendarUrl ? (
                            <a
                              href={confirmation.outlookCalendarUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                            >
                              <Calendar className="size-4 text-ardoise dark:text-pousse" aria-hidden="true" />
                              <span>Add to Outlook / Teams</span>
                            </a>
                          ) : null}
                        </div>
                      </div>

                      {/* Guest Self-Serve Reschedule & Cancel Actions (HMAC Manage Token) */}
                      {confirmation.manageToken ? (
                        <div className="grid gap-3 border-t border-border pt-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                              Manage this booking
                            </p>
                            <span className="font-mono text-[10px] text-ardoise dark:text-muted-foreground">
                              Signed guest session · 2h reschedule notice
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              onClick={handleOpenReschedule}
                              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-bruine/55 px-4 text-xs font-semibold text-heading transition-colors hover:border-averse hover:bg-bruine dark:bg-muted/60"
                            >
                              <RefreshCw className="size-3.5" aria-hidden="true" />
                              <span>{rescheduleOpen ? 'Close Reschedule' : 'Reschedule Booking'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setRescheduleOpen(false);
                                setCancelConfirmOpen((prev) => !prev);
                              }}
                              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-ardoise transition-colors hover:border-danger hover:text-danger dark:text-muted-foreground"
                            >
                              <XCircle className="size-3.5" aria-hidden="true" />
                              <span>Cancel Booking</span>
                            </button>
                          </div>

                          {rescheduleOpen ? (
                            <div className="grid gap-3 rounded-2xl border border-border bg-bruine/35 p-4 dark:bg-muted/30">
                              <p className="text-xs font-semibold text-heading">
                                Choose a new time ({timezone})
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {groupedDates.map((group) => {
                                  const active = rescheduleDay?.dateKey === group.dateKey;
                                  return (
                                    <button
                                      key={group.dateKey}
                                      type="button"
                                      onClick={() => {
                                        setRescheduleDateKey(group.dateKey);
                                        setRescheduleSlotId(group.slots[0]?.id ?? '');
                                      }}
                                      className={cn(
                                        'rounded-full border px-3 py-1 font-mono text-[11px] font-semibold transition-colors',
                                        active
                                          ? 'border-averse bg-averse text-white dark:border-pousse dark:bg-pousse dark:text-averse'
                                          : 'border-border bg-card text-foreground hover:border-averse/45',
                                      )}
                                    >
                                      {group.weekday} {group.day} {group.month}
                                    </button>
                                  );
                                })}
                              </div>
                              {rescheduleDay ? (
                                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                                  {rescheduleDay.slots.map((slot) => {
                                    const active = selectedRescheduleSlot?.id === slot.id;
                                    return (
                                      <button
                                        key={slot.id}
                                        type="button"
                                        onClick={() => setRescheduleSlotId(slot.id)}
                                        className={cn(
                                          'inline-flex h-8 items-center justify-center rounded-lg border font-mono text-[11px] font-semibold tabular-nums transition-colors',
                                          active
                                            ? 'border-averse bg-averse text-pousse dark:border-pousse dark:bg-pousse dark:text-averse'
                                            : 'border-border bg-card text-heading hover:border-averse/50',
                                        )}
                                      >
                                        {formatTimeLabel(slot.startTime, timezone)}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : null}
                              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setRescheduleOpen(false)}
                                  className="h-8 rounded-full px-3 text-xs font-medium text-ardoise hover:text-heading dark:text-muted-foreground"
                                >
                                  Keep original time
                                </button>
                                <button
                                  type="button"
                                  disabled={!selectedRescheduleSlot || rescheduleMutation.isPending}
                                  onClick={() => {
                                    if (selectedRescheduleSlot) {
                                      rescheduleMutation.mutate(selectedRescheduleSlot);
                                    }
                                  }}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-pousse px-4 text-xs font-semibold text-averse transition-opacity hover:opacity-90 disabled:opacity-50"
                                >
                                  {rescheduleMutation.isPending ? (
                                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Check className="size-3.5" aria-hidden="true" />
                                  )}
                                  <span>Confirm New Time</span>
                                </button>
                              </div>
                            </div>
                          ) : null}

                          {cancelConfirmOpen ? (
                            <div className="grid gap-3 rounded-2xl border border-danger/30 bg-danger-soft/35 p-4">
                              <p className="text-xs font-semibold text-heading">
                                Release this reserved time slot?
                              </p>
                              <input
                                type="text"
                                value={cancelReason}
                                onChange={(e) => setCancelReason(e.target.value)}
                                placeholder="Optional note for your host (e.g. conflict came up)"
                                className="h-9 rounded-xl border border-border bg-card px-3 text-xs text-foreground placeholder:text-ardoise/70"
                              />
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setCancelConfirmOpen(false)}
                                  className="h-8 rounded-full px-3 text-xs font-medium text-ardoise hover:text-heading"
                                >
                                  Keep booking
                                </button>
                                <button
                                  type="button"
                                  disabled={cancelMutation.isPending}
                                  onClick={() => cancelMutation.mutate()}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-averse px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                                >
                                  {cancelMutation.isPending ? (
                                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <XCircle className="size-3.5" aria-hidden="true" />
                                  )}
                                  <span>Confirm Cancellation</span>
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : null}

                  <div className="border-t border-border pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmation(null);
                        setRescheduleOpen(false);
                        setCancelConfirmOpen(false);
                        void poolQuery.refetch();
                      }}
                      className="text-xs font-medium text-link hover:underline"
                    >
                      Book another time slot
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-6">
                  {/* Top Header & Timezone Dropdown */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                    <div>
                      <h2 className="font-display text-xl font-bold text-heading">
                        Select a date &amp; time
                      </h2>
                      <p className="text-xs text-ardoise dark:text-muted-foreground">
                        All times update instantly to your chosen timezone.
                      </p>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-ardoise dark:text-muted-foreground">
                      <Globe className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="sr-only">Timezone</span>
                      <select
                        aria-label="Timezone"
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                        className="h-9 rounded-full border border-border bg-bruine/55 px-3 font-mono text-xs text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-muted"
                      >
                        {timezoneChoices.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {groupedDates.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-border bg-bruine/40 p-8 text-center">
                      <p className="text-sm font-semibold text-heading">
                        No open slots are listed right now
                      </p>
                      <p className="mt-1 text-xs text-ardoise dark:text-muted-foreground">
                        Reply directly to your Elephant contact to coordinate a custom time.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Date Selector */}
                      <div className="grid gap-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                            1. Choose a day
                          </span>
                          <span className="font-mono text-[10px] font-medium text-ardoise dark:text-muted-foreground">
                            {groupedDates.length}{' '}
                            {groupedDates.length === 1 ? 'business day' : 'business days'} open
                          </span>
                        </div>
                        <div
                          role="group"
                          aria-label="Available dates"
                          className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5"
                        >
                          {groupedDates.map((group) => {
                            const active = activeDay?.dateKey === group.dateKey;
                            return (
                              <button
                                key={group.dateKey}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  setSelectedDateKey(group.dateKey);
                                  const firstDaySlot = group.slots[0];
                                  if (firstDaySlot) {
                                    handleSelectSlot(firstDaySlot);
                                  } else {
                                    setSelectedSlotId('');
                                  }
                                }}
                                className={cn(
                                  'flex flex-col items-center justify-center rounded-2xl border px-2.5 py-2.5 text-center transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                                  active
                                    ? 'border-averse bg-averse text-white shadow-sm dark:border-pousse dark:bg-pousse dark:text-averse'
                                    : 'border-border bg-bruine/45 text-foreground hover:border-averse/45 hover:bg-bruine/80 dark:bg-muted/40 dark:hover:bg-muted/70',
                                )}
                              >
                                <span
                                  className={cn(
                                    'font-mono text-[10px] font-semibold uppercase tracking-[0.12em]',
                                    active
                                      ? 'text-pousse dark:text-averse/80'
                                      : 'text-ardoise dark:text-muted-foreground',
                                  )}
                                >
                                  {group.weekday}
                                </span>
                                <span className="mt-0.5 whitespace-nowrap font-display text-base font-bold tabular-nums">
                                  {group.day} {group.month}
                                </span>
                                <span
                                  className={cn(
                                    'mt-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums',
                                    active
                                      ? 'bg-white/12 text-white/90 dark:bg-averse/15 dark:text-averse'
                                      : 'bg-card/80 text-ardoise dark:bg-background/60 dark:text-muted-foreground',
                                  )}
                                >
                                  {group.slots.length}{' '}
                                  {group.slots.length === 1 ? 'slot' : 'slots'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Time-Slot Pills + 5-Minute Hold Pill */}
                      {activeDay ? (
                        <div className="grid gap-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                              2. Pick a time ({activeDay.fullLabel})
                            </span>
                            {currentSlotHeld ? (
                              <span
                                role="status"
                                className="inline-flex items-center gap-1.5 rounded-full bg-pousse px-3 py-1 font-mono text-[11px] font-semibold text-averse tabular-nums"
                              >
                                <Timer className="size-3.5" aria-hidden="true" />
                                <span>Slot held for {formatHoldCountdown(holdRemainingSec)}</span>
                              </span>
                            ) : holdPending ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-bruine px-3 py-1 font-mono text-[11px] font-medium text-ardoise">
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                <span>Holding slot...</span>
                              </span>
                            ) : null}
                          </div>
                          <div
                            role="group"
                            aria-label="Available time slots"
                            className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                          >
                            {activeDay.slots.map((slot) => {
                              const active = selectedSlot?.id === slot.id;
                              const label = formatTimeLabel(slot.startTime, timezone);
                              return (
                                <button
                                  key={slot.id}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => handleSelectSlot(slot)}
                                  className={cn(
                                    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                                    active
                                      ? 'border-averse bg-averse text-pousse dark:border-pousse dark:bg-pousse dark:text-averse'
                                      : 'border-border bg-card text-heading hover:border-averse/55 hover:bg-bruine/55 dark:hover:bg-muted',
                                  )}
                                >
                                  {active ? <Check className="size-3.5" aria-hidden="true" /> : null}
                                  <span>{label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {/* Attendee Details Form */}
                      <form
                        onSubmit={handleSubmit}
                        className="grid gap-4 border-t border-border pt-5"
                      >
                        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-ardoise dark:text-muted-foreground">
                          3. Your details
                        </span>

                        <div className="grid gap-4 sm:grid-cols-2">
                          <div className="grid gap-1.5">
                            <label
                              htmlFor="book-name"
                              className="text-xs font-semibold text-heading"
                            >
                              Full name
                            </label>
                            <input
                              id="book-name"
                              type="text"
                              required
                              autoComplete="name"
                              value={attendeeName}
                              onChange={(e) => setAttendeeName(e.target.value)}
                              placeholder="Claire Moreau"
                              className="h-10 rounded-xl border border-border bg-bruine/35 px-3.5 text-sm text-foreground placeholder:text-ardoise/70 focus-visible:border-averse focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-muted/35"
                            />
                          </div>

                          <div className="grid gap-1.5">
                            <label
                              htmlFor="book-email"
                              className="text-xs font-semibold text-heading"
                            >
                              Work email
                            </label>
                            <input
                              id="book-email"
                              type="email"
                              required
                              autoComplete="email"
                              value={attendeeEmail}
                              onChange={(e) => setAttendeeEmail(e.target.value)}
                              placeholder="claire@payflow.eu"
                              className="h-10 rounded-xl border border-border bg-bruine/35 px-3.5 text-sm text-foreground placeholder:text-ardoise/70 focus-visible:border-averse focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-muted/35"
                            />
                          </div>
                        </div>

                        <div className="grid gap-1.5">
                          <label
                            htmlFor="book-notes"
                            className="text-xs font-semibold text-heading"
                          >
                            Notes (optional)
                          </label>
                          <textarea
                            id="book-notes"
                            rows={2}
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="Share any context, teammates joining, or topics to focus on..."
                            className="resize-none rounded-xl border border-border bg-bruine/35 px-3.5 py-2.5 text-sm text-foreground placeholder:text-ardoise/70 focus-visible:border-averse focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring dark:bg-muted/35"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <p className="text-xs text-ardoise dark:text-muted-foreground">
                            {selectedSlot
                              ? `Selected: ${formatDayParts(selectedSlot.startTime, timezone).weekday} ${formatDayParts(selectedSlot.startTime, timezone).day} ${formatDayParts(selectedSlot.startTime, timezone).month} at ${formatTimeLabel(selectedSlot.startTime, timezone)} (${providerLabel(videoProvider)})`
                              : 'Select an available time slot above.'}
                          </p>
                          <button
                            type="submit"
                            disabled={!canSubmit}
                            className={cn(
                              'inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                              canSubmit
                                ? 'bg-pousse text-averse shadow-sm hover:bg-pousse/90'
                                : 'cursor-not-allowed border border-border bg-bruine text-ardoise dark:bg-muted dark:text-muted-foreground',
                            )}
                          >
                            {confirmMutation.isPending ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <Calendar className="size-4" aria-hidden="true" />
                            )}
                            <span>Confirm Booking</span>
                          </button>
                        </div>
                      </form>
                    </>
                  )}
                </div>
              )}
            </section>
          </main>
        )}
      </div>
    </div>
  );
}
