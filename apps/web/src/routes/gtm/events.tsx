import {
  ArrowUpRight,
  Award,
  BarChart3,
  Building2,
  Calendar,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  FilePenLine,
  FileText,
  Filter,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  UserPlus,
  Users,
  Utensils,
  Wrench,
  Zap,
} from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { DirectionalView, SmoothDisclosure } from '@/components/ui/motion-primitives';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import {
  type DiscoveryTraceStep,
  type EventDinnerGuest,
  type EventDinnerRecord,
  type EventDiscoveryChannel,
  type EventOutreachDraft,
  type EventOutreachPhase,
  type EventProofRoomTheme,
  type EventProspectRecord,
  type EventProspectStatus,
  type EventRecord,
  type EventRoiChannelStat,
  type EventRoiFounderStat,
  type EventSessionRecord,
  type ReverseEngineerResponse,
  type SideEventHit,
  type WebIntelDiscoverToolsResponse,
  type WebIntelSearchResponse,
  useCreateEvent,
  useCreateEventDinner,
  useCreateEventProspect,
  useCreateEventSession,
  useDeleteEvent,
  useDeleteEventDinner,
  useDeleteEventProspect,
  useDeleteEventSession,
  useEventDetail,
  useEventsList,
  useGenerateEventOutreach,
  useGenerateEventProofRoom,
  usePromoteProspectToCrm,
  useReverseEngineerEvent,
  useUpdateEventDinner,
  useUpdateEventProspect,
  useUpdateEventSession,
  useWebIntelDiscoverTools,
  useWebIntelSearch,
  useWebIntelStatus,
} from '@/lib/events-api';
import { computeTravelDirection, type TravelDirection } from '@/lib/motion';

// ---------------------------------------------------------------------------
// Constants & Editorial Configuration (Rain Soul Palette - Zero Purple)
// ---------------------------------------------------------------------------

type EventsTab = 'radar' | 'sequences' | 'sessions' | 'dinners' | 'proof' | 'intel';

const EVENTS_TABS: readonly EventsTab[] = [
  'radar',
  'sequences',
  'sessions',
  'dinners',
  'proof',
  'intel',
];

const RAIN_FOUNDERS = ['Tony Walteur', 'Vincent Maquis', 'Yanez Sondagur'] as const;

const DISCOVERY_CHANNELS: readonly {
  id: EventDiscoveryChannel;
  label: string;
  description: string;
}[] = [
  { id: 'speakers', label: 'Official Speakers', description: 'Keynotes, panels & stage tracks' },
  { id: 'sponsors', label: 'Sponsors & Exhibitors', description: 'Booth lists & partner rosters' },
  { id: 'social', label: 'LinkedIn / Social Signals', description: 'Public "attending" posts' },
  { id: 'side_events', label: 'Luma & Side-Events', description: 'Invite-only dinners & mixers' },
  { id: 'alumni', label: 'Prior Alumni', description: 'Last-year speakers & buyers' },
  { id: 'crm_overlap', label: 'CRM Target Overlap', description: 'Match active Elephant accounts' },
];

type CanonicalSignalTier =
  | 'all'
  | 'confirmed_speaker'
  | 'sponsor'
  | 'publicly_attending'
  | 'side_event_host'
  | 'prior_alumni'
  | 'crm_target_overlap';

const SIGNAL_TIER_FILTERS: readonly { id: CanonicalSignalTier; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'confirmed_speaker', label: 'Confirmed Speaker' },
  { id: 'sponsor', label: 'Sponsor' },
  { id: 'publicly_attending', label: 'Publicly Attending' },
  { id: 'side_event_host', label: 'Side-Event Host' },
  { id: 'prior_alumni', label: 'Prior Alumni' },
  { id: 'crm_target_overlap', label: 'CRM Target Overlap' },
];

const PROSPECT_STATUSES: readonly { value: EventProspectStatus; label: string }[] = [
  { value: 'discovered', label: 'Discovered' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'outreach_queued', label: 'Outreach Queued' },
  { value: 'meeting_booked', label: 'Meeting Booked' },
  { value: 'met_onsite', label: 'Met On-Site' },
  { value: 'pilot_sent', label: 'Pilot Sent' },
  { value: 'won', label: 'Won' },
  { value: 'archived', label: 'Archived' },
];

const SEQUENCE_PHASES: readonly {
  id: EventOutreachPhase;
  label: string;
  timing: string;
  goal: string;
}[] = [
  {
    id: 'pre_event',
    label: 'T-21 Pre-Event',
    timing: '3 weeks out',
    goal: 'Book coffee or 15-min booth briefing before calendars lock',
  },
  {
    id: 'onsite',
    label: 'On-Site Live',
    timing: 'During event',
    goal: 'Live booth collision, stage talk reaction & instant slot link',
  },
  {
    id: 'post_event',
    label: 'T+2 Post-Event',
    timing: '48h follow-up',
    goal: 'Deliver bespoke Rain Proof Room & 14-day pilot proposal',
  },
];

const PROOF_ROOM_THEMES: readonly {
  id: EventProofRoomTheme;
  label: string;
  subtitle: string;
  swatchBg: string;
  swatchAccent: string;
  swatchText: string;
}[] = [
  {
    id: 'averse_noir',
    label: 'Averse Noir',
    subtitle: 'Deep ink canvas with botanical Pousse highlight',
    swatchBg: 'bg-averse',
    swatchAccent: 'bg-pousse',
    swatchText: 'text-white',
  },
  {
    id: 'bruine_editorial',
    label: 'Bruine Editorial',
    subtitle: 'Warm mineral paper with deep slate typography',
    swatchBg: 'bg-bruine',
    swatchAccent: 'bg-averse',
    swatchText: 'text-averse',
  },
  {
    id: 'pousse_daylight',
    label: 'Pousse Daylight',
    subtitle: 'Crisp bright white with fresh emerald energy',
    swatchBg: 'bg-white border border-border',
    swatchAccent: 'bg-emerald-600',
    swatchText: 'text-averse',
  },
  {
    id: 'ardoise_minimal',
    label: 'Ardoise Minimal',
    subtitle: 'Understated architectural slate and warm stone',
    swatchBg: 'bg-stone-100 border border-stone-300',
    swatchAccent: 'bg-teal-700',
    swatchText: 'text-stone-900',
  },
];

const WEB_INTEL_PRESETS: readonly string[] = [
  'Find European FinTech lookalikes raising Series B',
  'Latest VivaTech 2026 enterprise AI announcements',
  'B2B SaaS CRO speaker lineups Europe 2026',
];

const RSVP_STATUSES: readonly { value: EventDinnerGuest['status']; label: string }[] = [
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'invited', label: 'Invited' },
  { value: 'waitlist', label: 'Waitlist' },
  { value: 'declined', label: 'Declined' },
];

// ---------------------------------------------------------------------------
// Formatting & Normalization Helpers (Deterministic, Zero Unsafe Sinks)
// ---------------------------------------------------------------------------

function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatUsdMinor(minor: number | null | undefined, currency = 'USD'): string {
  const safe = typeof minor === 'number' && Number.isFinite(minor) ? minor : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(safe / 100);
  } catch {
    return `$${Math.round(safe / 100).toLocaleString('en-US')}`;
  }
}

function formatUsdAmount(amount: number | null | undefined): string {
  const safe = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return `$${safe.toFixed(2)}`;
}

function formatDateRange(start: string | null | undefined, end: string | null | undefined): string {
  if (!start) return 'Dates TBD';
  const parseDate = (iso: string) => {
    const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
    return Number.isFinite(d.getTime()) ? d : null;
  };
  const s = parseDate(start);
  const e = end ? parseDate(end) : null;
  if (!s) return end ? `${start} - ${end}` : start;
  const fmtMonthDay = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const fmtFull = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  if (!e || start === end) return fmtFull.format(s);
  if (s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth()) {
    return `${fmtMonthDay.format(s)} - ${e.getUTCDate()}, ${e.getUTCFullYear()}`;
  }
  return `${fmtMonthDay.format(s)} - ${fmtFull.format(e)}`;
}

function normalizeSignalTier(raw: string | null | undefined): Exclude<CanonicalSignalTier, 'all'> {
  const key = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (key.includes('speaker') || key === 'keynote' || key === 'panelist') return 'confirmed_speaker';
  if (key.includes('sponsor') || key.includes('exhibitor') || key.includes('booth')) return 'sponsor';
  if (key.includes('side') || key.includes('luma') || key.includes('host') || key.includes('dinner')) {
    return 'side_event_host';
  }
  if (key.includes('alumni') || key.includes('prior') || key.includes('past')) return 'prior_alumni';
  if (key.includes('crm') || key.includes('overlap') || key.includes('account')) {
    return 'crm_target_overlap';
  }
  return 'publicly_attending';
}

function signalTierLabel(raw: string | null | undefined): string {
  const canonical = normalizeSignalTier(raw);
  const match = SIGNAL_TIER_FILTERS.find((item) => item.id === canonical);
  return match?.label ?? 'Publicly Attending';
}

function signalTierDotClass(raw: string | null | undefined): string {
  const canonical = normalizeSignalTier(raw);
  switch (canonical) {
    case 'confirmed_speaker':
      return 'bg-[var(--studio-green)]';
    case 'sponsor':
      return 'bg-[var(--studio-teal)]';
    case 'side_event_host':
      return 'bg-[var(--studio-amber)]';
    case 'crm_target_overlap':
      return 'bg-primary';
    case 'prior_alumni':
      return 'bg-[var(--studio-gray)]';
    default:
      return 'bg-[var(--studio-blue)]';
  }
}

function signalTierBadgeClass(raw: string | null | undefined): string {
  const canonical = normalizeSignalTier(raw);
  switch (canonical) {
    case 'confirmed_speaker':
      return 'border-primary/25 bg-success-soft/70 text-success-text';
    case 'sponsor':
      return 'border-teal-300/60 bg-teal-50/70 text-teal-800 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-200';
    case 'side_event_host':
      return 'border-eclaircie/50 bg-warning-soft/80 text-warning-text';
    case 'crm_target_overlap':
      return 'border-primary/30 bg-pousse-soft/65 text-heading dark:bg-primary/15 dark:text-primary';
    case 'prior_alumni':
      return 'border-border bg-surface-subtle text-muted-foreground';
    default:
      return 'border-border bg-card text-foreground';
  }
}

function buyingRoleLabel(raw: string | null | undefined): string {
  if (!raw) return 'Buyer';
  const cleaned = raw.trim().replace(/[_-]+/g, ' ');
  return cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w.charAt(0).toUpperCase()}${w.slice(1).toLowerCase()}`)
    .join(' ');
}

function buyingRoleDotClass(raw: string | null | undefined): string {
  const key = (raw ?? '').toLowerCase();
  if (key.includes('economic') || key.includes('decision') || key.includes('exec')) {
    return 'bg-primary';
  }
  if (key.includes('champion')) {
    return 'bg-[var(--studio-green)]';
  }
  if (key.includes('technical') || key.includes('eval')) {
    return 'bg-[var(--studio-teal)]';
  }
  return 'bg-[var(--studio-gray)]';
}

function buyingRoleBadgeClass(raw: string | null | undefined): string {
  const key = (raw ?? '').toLowerCase();
  if (key.includes('economic') || key.includes('decision') || key.includes('exec')) {
    return 'border-primary/30 bg-success-soft/60 text-heading dark:text-primary';
  }
  if (key.includes('champion')) {
    return 'border-primary/25 bg-card text-success-text';
  }
  if (key.includes('technical') || key.includes('eval')) {
    return 'border-border bg-card text-foreground';
  }
  return 'border-border bg-surface-subtle text-muted-foreground';
}

function getProspectFitScore(p: EventProspectRecord): number {
  const raw = typeof p.icp_fit_score === 'number' ? p.icp_fit_score : p.fit_score;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(100, Math.round(raw)));
  }
  return 78;
}

function getProspectCompany(p: EventProspectRecord): string {
  return p.company || p.company_name || '';
}

function getProspectEvidenceQuote(p: EventProspectRecord): string | null {
  return p.evidence_quote || p.evidence_snippet || null;
}

function getProspectEvidenceUrl(p: EventProspectRecord): string | null {
  return safeHttpUrl(p.evidence_url || p.source_url);
}

function getProspectFounder(p: EventProspectRecord): string {
  return p.assigned_owner || p.assigned_founder || p.owner || '';
}

function getSessionDay(s: EventSessionRecord): string | null {
  return s.day_date || s.day || null;
}

function getSessionSpeakers(s: EventSessionRecord): string[] {
  return s.speaker_names ?? s.speakers ?? [];
}

function getSessionOwner(s: EventSessionRecord): string {
  return s.assigned_owner || s.assigned_founder || '';
}

function getDinnerTitle(d: EventDinnerRecord): string {
  return d.title || d.name || 'VIP Executive Dinner';
}

function getDinnerHost(d: EventDinnerRecord): string | null {
  return d.host_owner || d.host_founder || null;
}

function getDinnerCapacity(d: EventDinnerRecord): number {
  const raw = d.max_seats ?? d.capacity ?? 12;
  return Math.max(1, raw);
}

function getGuestStatus(g: EventDinnerGuest): string {
  return g.status || g.rsvp_status || 'invited';
}

function getDraftRecipientName(draft: EventOutreachDraft): string {
  return draft.full_name || draft.prospect_name || 'Attendee';
}

function getDraftCompany(draft: EventOutreachDraft): string {
  return draft.company || draft.company_name || '';
}

function isProspectInCrm(p: EventProspectRecord): boolean {
  return Boolean(p.crm_contact_id || p.crm_company_id);
}

function fitScoreToneClass(score: number): string {
  if (score >= 85) return 'border-primary/30 bg-success-soft text-success-text';
  if (score >= 70) return 'border-border bg-card text-heading';
  if (score >= 55) return 'border-eclaircie/45 bg-warning-soft text-warning-text';
  return 'border-border bg-surface-subtle text-muted-foreground';
}

function statusDotClass(status: string): string {
  switch (status) {
    case 'won':
      return 'bg-[var(--studio-green)]';
    case 'pilot_sent':
      return 'bg-[var(--studio-teal)]';
    case 'met_onsite':
      return 'bg-[var(--studio-green)]';
    case 'meeting_booked':
      return 'bg-primary';
    case 'outreach_queued':
      return 'bg-[var(--studio-amber)]';
    case 'shortlisted':
      return 'bg-[var(--studio-blue)]';
    default:
      return 'bg-[var(--studio-gray)]';
  }
}

function statusPillClass(status: string): string {
  switch (status) {
    case 'won':
    case 'met_onsite':
      return 'border-primary/30 bg-success-soft/75 text-success-text';
    case 'pilot_sent':
    case 'meeting_booked':
      return 'border-primary/25 bg-card text-heading';
    case 'outreach_queued':
      return 'border-eclaircie/50 bg-warning-soft/75 text-warning-text';
    case 'shortlisted':
      return 'border-border-strong bg-card text-heading';
    default:
      return 'border-border bg-surface-subtle text-muted-foreground';
  }
}

function rsvpBadgeClass(status: string): string {
  switch (status) {
    case 'confirmed':
      return 'border-primary/30 bg-success-soft text-success-text';
    case 'invited':
      return 'border-eclaircie/50 bg-warning-soft text-warning-text';
    case 'waitlist':
      return 'border-border bg-surface-subtle text-muted-foreground';
    case 'declined':
      return 'border-danger/30 bg-danger-soft text-danger';
    default:
      return 'border-border bg-surface-subtle text-foreground';
  }
}

function formatModeLabel(mode: string | null | undefined): string {
  switch (mode) {
    case 'live_monid':
      return 'Live Monid';
    case 'cache':
      return '6h Cache';
    case 'crm_enriched_fallback':
      return 'CRM Enriched Fallback';
    case 'fallback':
      return 'Fallback';
    default:
      return mode || 'Ready';
  }
}

function getDraftBody(draft: EventOutreachDraft): string {
  return draft.body || draft.body_text || '';
}

function getDraftFirewallScore(draft: EventOutreachDraft): number {
  if (typeof draft.firewall_score === 'number') return draft.firewall_score;
  if (typeof draft.firewall?.score === 'number') return draft.firewall.score;
  return 100;
}

function getDraftFirewallVerdict(draft: EventOutreachDraft): string {
  const raw = draft.firewall_verdict || draft.firewall?.verdict;
  if (raw) return raw.toUpperCase();
  if (draft.firewall_passed === false || draft.firewall?.ok === false) return 'WARN';
  return 'PASS';
}

function parseCsvList(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Main Page Component
// ---------------------------------------------------------------------------

export default function GtmEventsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as EventsTab | null) ?? 'radar';
  const [activeTab, setActiveTab] = useState<EventsTab>(
    EVENTS_TABS.includes(initialTab) ? initialTab : 'radar',
  );
  const [tabDirection, setTabDirection] = useState<TravelDirection>(1);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(
    searchParams.get('event') || null,
  );

  // Core Queries
  const webIntelStatusQuery = useWebIntelStatus();
  const eventsListQuery = useEventsList();

  const events = useMemo(() => eventsListQuery.data?.items ?? [], [eventsListQuery.data?.items]);
  const portfolioSummary = eventsListQuery.data?.summary;

  // Ensure an active event is always resolved cleanly when events exist
  const effectiveEventId = useMemo(() => {
    if (selectedEventId && events.some((ev) => ev.id === selectedEventId)) {
      return selectedEventId;
    }
    return events[0]?.id ?? null;
  }, [events, selectedEventId]);

  const eventDetailQuery = useEventDetail(effectiveEventId);
  const activeEvent: EventRecord | null =
    eventDetailQuery.data?.event ?? events.find((ev) => ev.id === effectiveEventId) ?? null;

  const prospects = useMemo(
    () => eventDetailQuery.data?.prospects ?? [],
    [eventDetailQuery.data?.prospects],
  );
  const sessions = useMemo(
    () => eventDetailQuery.data?.sessions ?? [],
    [eventDetailQuery.data?.sessions],
  );
  const dinners = useMemo(
    () => eventDetailQuery.data?.dinners ?? [],
    [eventDetailQuery.data?.dinners],
  );
  const roi = eventDetailQuery.data?.roi ?? null;
  const proofRoom = eventDetailQuery.data?.proof_room ?? null;

  // Mutations
  const createEventMutation = useCreateEvent();
  const deleteEventMutation = useDeleteEvent();
  const reverseEngineerMutation = useReverseEngineerEvent(effectiveEventId);
  const createProspectMutation = useCreateEventProspect(effectiveEventId);
  const updateProspectMutation = useUpdateEventProspect(effectiveEventId);
  const deleteProspectMutation = useDeleteEventProspect(effectiveEventId);
  const promoteCrmMutation = usePromoteProspectToCrm(effectiveEventId);
  const generateOutreachMutation = useGenerateEventOutreach(effectiveEventId);
  const generateProofRoomMutation = useGenerateEventProofRoom(effectiveEventId);
  const createSessionMutation = useCreateEventSession(effectiveEventId);
  const updateSessionMutation = useUpdateEventSession(effectiveEventId);
  const deleteSessionMutation = useDeleteEventSession(effectiveEventId);
  const createDinnerMutation = useCreateEventDinner(effectiveEventId);
  const updateDinnerMutation = useUpdateEventDinner(effectiveEventId);
  const deleteDinnerMutation = useDeleteEventDinner(effectiveEventId);
  const webIntelSearchMutation = useWebIntelSearch();
  const webIntelToolsMutation = useWebIntelDiscoverTools();

  // -------------------------------------------------------------------------
  // Modal & Form State
  // -------------------------------------------------------------------------

  // New Event modal
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [evName, setEvName] = useState('');
  const [evCity, setEvCity] = useState('');
  const [evCountry, setEvCountry] = useState('');
  const [evVenue, setEvVenue] = useState('');
  const [evStartDate, setEvStartDate] = useState('');
  const [evEndDate, setEvEndDate] = useState('');
  const [evWebsiteUrl, setEvWebsiteUrl] = useState('');
  const [evLumaUrl, setEvLumaUrl] = useState('');
  const [evBooth, setEvBooth] = useState('');
  const [evMeetingsTarget, setEvMeetingsTarget] = useState('25');
  const [evBudgetUsd, setEvBudgetUsd] = useState('15000');
  const [evPersonas, setEvPersonas] = useState('CRO, VP Sales, Head of RevOps');
  const [evIndustries, setEvIndustries] = useState('FinTech, Enterprise SaaS, AI');
  const [evNotes, setEvNotes] = useState('');

  // Confirm delete event
  const [deleteConfirmEvent, setDeleteConfirmEvent] = useState<EventRecord | null>(null);

  // Reverse-engineering state (per event)
  const [selectedChannels, setSelectedChannels] = useState<EventDiscoveryChannel[]>([
    'speakers',
    'sponsors',
    'social',
    'side_events',
    'alumni',
    'crm_overlap',
  ]);
  const [customAngle, setCustomAngle] = useState('');
  const [fetchPages, setFetchPages] = useState(true);
  const [bypassCache, setBypassCache] = useState(false);
  const [traceExpanded, setTraceExpanded] = useState(true);
  const [lastReverseResultByEvent, setLastReverseResultByEvent] = useState<
    Record<string, ReverseEngineerResponse>
  >({});

  // Radar table filters & inline add attendee drawer
  const [signalFilter, setSignalFilter] = useState<CanonicalSignalTier>('all');
  const [prospectQuery, setProspectQuery] = useState('');
  const [showAddProspect, setShowAddProspect] = useState(false);
  const [newPName, setNewPName] = useState('');
  const [newPTitle, setNewPTitle] = useState('');
  const [newPCompany, setNewPCompany] = useState('');
  const [newPEmail, setNewPEmail] = useState('');
  const [newPLinkedin, setNewPLinkedin] = useState('');
  const [newPRole, setNewPRole] = useState('economic_buyer');
  const [newPSignal, setNewPSignal] = useState('confirmed_speaker');
  const [newPFounder, setNewPFounder] = useState<string>(RAIN_FOUNDERS[0]);
  const [newPQuote, setNewPQuote] = useState('');
  const [promotingId, setPromotingId] = useState<string | null>(null);

  // Sequences tab state
  const [sequencePhase, setSequencePhase] = useState<EventOutreachPhase>('pre_event');
  const [sequenceChannel, setSequenceChannel] = useState<'email' | 'linkedin'>('email');
  const [sequenceLang, setSequenceLang] = useState<'EN' | 'FR' | 'ES' | 'PT'>('EN');
  const [pushToOutbox, setPushToOutbox] = useState(true);
  const [selectedProspectIds, setSelectedProspectIds] = useState<string[]>([]);
  const [generatedDraftsByEvent, setGeneratedDraftsByEvent] = useState<
    Record<string, { drafts: EventOutreachDraft[]; outboxIds: string[]; phase: string; channel: string }>
  >({});

  // Sessions tab state
  const [sessionFilter, setSessionFilter] = useState<'all' | 'must_attend' | 'high' | 'covered'>('all');
  const [showAddSession, setShowAddSession] = useState(false);
  const [sessTitle, setSessTitle] = useState('');
  const [sessStage, setSessStage] = useState('');
  const [sessDay, setSessDay] = useState('');
  const [sessStart, setSessStart] = useState('');
  const [sessEnd, setSessEnd] = useState('');
  const [sessSpeakers, setSessSpeakers] = useState('');
  const [sessCompanies, setSessCompanies] = useState('');
  const [sessPriority, setSessPriority] = useState<'must_attend' | 'high' | 'optional'>('must_attend');
  const [sessFounder, setSessFounder] = useState<string>(RAIN_FOUNDERS[0]);
  const [sessNotes, setSessNotes] = useState('');

  // Dinners tab state
  const [showAddDinner, setShowAddDinner] = useState(false);
  const [dinName, setDinName] = useState('');
  const [dinVenue, setDinVenue] = useState('');
  const [dinAddress, setDinAddress] = useState('');
  const [dinDateTime, setDinDateTime] = useState('');
  const [dinHost, setDinHost] = useState<string>(RAIN_FOUNDERS[0]);
  const [dinCapacity, setDinCapacity] = useState('12');
  const [dinBudgetUsd, setDinBudgetUsd] = useState('2400');
  const [dinNotes, setDinNotes] = useState('');
  const [guestDraftByDinner, setGuestDraftByDinner] = useState<
    Record<string, { name: string; company: string; title: string; rsvp: string }>
  >({});

  // Proof Room tab state
  const [proofTheme, setProofTheme] = useState<EventProofRoomTheme>('averse_noir');
  const [proofHeadline, setProofHeadline] = useState('');
  const [proofBookingSlug, setProofBookingSlug] = useState('founders-discovery');
  const [latestLandingByEvent, setLatestLandingByEvent] = useState<
    Record<string, { id: string; slug: string; title: string; url: string; status: string }>
  >({});

  // Live Web Intel console state
  const [intelQuery, setIntelQuery] = useState(WEB_INTEL_PRESETS[0] ?? '');
  const [intelDomainType, setIntelDomainType] = useState<'web' | 'news'>('web');
  const [intelFetchMarkdown, setIntelFetchMarkdown] = useState(true);
  const [intelBypassCache, setIntelBypassCache] = useState(false);
  const [lastIntelSearch, setLastIntelSearch] = useState<WebIntelSearchResponse | null>(null);
  const [expandedMarkdownUrl, setExpandedMarkdownUrl] = useState<string | null>(null);
  const [toolsQuery, setToolsQuery] = useState('web search company news event speakers');
  const [toolsFreeOnly, setToolsFreeOnly] = useState(true);
  const [lastToolsResult, setLastToolsResult] = useState<WebIntelDiscoverToolsResponse | null>(null);

  // -------------------------------------------------------------------------
  // Derived State
  // -------------------------------------------------------------------------

  const lastReverseResult = effectiveEventId
    ? (lastReverseResultByEvent[effectiveEventId] ?? null)
    : null;

  const latestOutreachBatch = effectiveEventId
    ? (generatedDraftsByEvent[effectiveEventId] ?? null)
    : null;

  const activeProofLanding = useMemo(() => {
    if (effectiveEventId && latestLandingByEvent[effectiveEventId]) {
      const l = latestLandingByEvent[effectiveEventId];
      return {
        id: l.id,
        slug: l.slug,
        url: l.url,
        title: l.title,
        status: l.status,
        views_count: proofRoom?.views_count ?? 0,
        leads_count: proofRoom?.leads_count ?? 0,
      };
    }
    if (proofRoom) return proofRoom;
    if (activeEvent?.proof_room_slug || activeEvent?.proof_room_url) {
      const slug = activeEvent.proof_room_slug ?? activeEvent.slug ?? activeEvent.id;
      return {
        id: activeEvent.proof_room_id ?? slug,
        slug,
        url: activeEvent.proof_room_url ?? `/p/${slug}`,
        title: `${activeEvent.name} Proof Room`,
        status: 'published',
        views_count: 0,
        leads_count: 0,
      };
    }
    return null;
  }, [activeEvent, effectiveEventId, latestLandingByEvent, proofRoom]);

  const discoveredSideEvents = useMemo(() => {
    const merged: SideEventHit[] = [
      ...(lastReverseResult?.side_events_found ?? []),
      ...(activeEvent?.side_events ?? []),
    ];
    const seen = new Set<string>();
    const out: SideEventHit[] = [];
    for (const hit of merged) {
      const key = (hit.url || hit.title).trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(hit);
    }
    return out;
  }, [activeEvent?.side_events, lastReverseResult?.side_events_found]);

  const signalCounts = useMemo(() => {
    const counts: Record<CanonicalSignalTier, number> = {
      all: prospects.length,
      confirmed_speaker: 0,
      sponsor: 0,
      publicly_attending: 0,
      side_event_host: 0,
      prior_alumni: 0,
      crm_target_overlap: 0,
    };
    for (const p of prospects) {
      const tier = normalizeSignalTier(p.signal_tier || p.signal_channel);
      counts[tier] += 1;
    }
    return counts;
  }, [prospects]);

  const filteredProspects = useMemo(() => {
    const needle = prospectQuery.trim().toLowerCase();
    return prospects.filter((p) => {
      if (signalFilter !== 'all') {
        const tier = normalizeSignalTier(p.signal_tier || p.signal_channel);
        if (tier !== signalFilter) return false;
      }
      if (!needle) return true;
      const haystack = [
        p.full_name,
        p.title,
        getProspectCompany(p),
        p.buying_role,
        getProspectEvidenceQuote(p),
        getProspectFounder(p),
        signalTierLabel(p.signal_tier),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [prospectQuery, prospects, signalFilter]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (sessionFilter === 'must_attend') return s.priority === 'must_attend';
      if (sessionFilter === 'high') return s.priority === 'high' || s.priority === 'must_attend';
      if (sessionFilter === 'covered') return s.status === 'covered';
      return true;
    });
  }, [sessionFilter, sessions]);

  // Event-level SLA metrics (preferring server ROI with live prospect fallback)
  const eventSlaStats = useMemo(() => {
    const bookedStatuses = new Set(['meeting_booked', 'met_onsite', 'pilot_sent', 'won']);
    const metStatuses = new Set(['met_onsite', 'pilot_sent', 'won']);
    const pilotStatuses = new Set(['pilot_sent', 'won']);

    const shortlistedCount = prospects.filter((p) => p.status === 'shortlisted').length;
    const queuedCount = prospects.filter((p) => p.status === 'outreach_queued').length;
    const bookedFromProspects = prospects.filter((p) => bookedStatuses.has(p.status)).length;
    const metFromProspects = prospects.filter((p) => metStatuses.has(p.status)).length;
    const pilotsFromProspects = prospects.filter((p) => pilotStatuses.has(p.status)).length;
    const wonFromProspects = prospects.filter((p) => p.status === 'won').length;

    const target = roi?.meetings_target ?? activeEvent?.meetings_target ?? 20;
    const booked = Math.max(roi?.meetings_booked ?? 0, bookedFromProspects);
    const met = Math.max(roi?.meetings_held ?? roi?.met_onsite ?? 0, metFromProspects);
    const pilots = Math.max(roi?.pilots_sent ?? 0, pilotsFromProspects);
    const won = Math.max(roi?.deals_won ?? 0, wonFromProspects);
    const pct =
      typeof roi?.sla_pace_pct === 'number'
        ? Math.min(100, Math.round(roi.sla_pace_pct))
        : target > 0
          ? Math.min(100, Math.round((booked / target) * 100))
          : 0;

    return {
      target,
      booked,
      met,
      pilots,
      won,
      shortlistedCount,
      queuedCount,
      pct,
    };
  }, [activeEvent?.meetings_target, prospects, roi]);

  // Founder Leaderboard (normalized across server ROI & live prospects)
  const founderLeaderboard = useMemo((): Array<{
    founder: string;
    prospects: number;
    meetings_booked: number;
    met_onsite: number;
    pilots_sent: number;
    sessions_covered: number;
  }> => {
    const liveByOwner = new Map<
      string,
      { prospects: number; booked: number; met: number; pilots: number }
    >();
    for (const p of prospects) {
      const owner = getProspectFounder(p) || 'Unassigned';
      const cur = liveByOwner.get(owner) ?? { prospects: 0, booked: 0, met: 0, pilots: 0 };
      cur.prospects += 1;
      if (['meeting_booked', 'met_onsite', 'pilot_sent', 'won'].includes(p.status)) {
        cur.booked += 1;
      }
      if (['met_onsite', 'pilot_sent', 'won'].includes(p.status)) cur.met += 1;
      if (['pilot_sent', 'won'].includes(p.status)) cur.pilots += 1;
      liveByOwner.set(owner, cur);
    }

    const serverRows = roi?.founder_leaderboard ?? roi?.by_founder;
    if (serverRows && serverRows.length > 0) {
      return serverRows.map((row: EventRoiFounderStat) => {
        const name = row.owner || row.founder || 'Unassigned';
        const live = liveByOwner.get(name);
        return {
          founder: name,
          prospects: row.assigned ?? row.prospects ?? live?.prospects ?? 0,
          meetings_booked: row.meetings_booked ?? live?.booked ?? 0,
          met_onsite: row.met_onsite ?? live?.met ?? 0,
          pilots_sent: row.pilots_sent ?? live?.pilots ?? 0,
          sessions_covered: row.sessions_covered ?? 0,
        };
      });
    }

    const owners = new Set<string>([...RAIN_FOUNDERS, ...liveByOwner.keys()]);
    return [...owners]
      .map((founder) => {
        const live = liveByOwner.get(founder);
        return {
          founder,
          prospects: live?.prospects ?? 0,
          meetings_booked: live?.booked ?? 0,
          met_onsite: live?.met ?? 0,
          pilots_sent: live?.pilots ?? 0,
          sessions_covered: sessions.filter(
            (s) => getSessionOwner(s) === founder && s.status === 'covered',
          ).length,
        };
      })
      .sort((a, b) => b.meetings_booked - a.meetings_booked || b.prospects - a.prospects);
  }, [prospects, roi, sessions]);

  // Signal Channel Attribution (preferring live prospects + server ROI channel_breakdown)
  const channelAttribution = useMemo((): EventRoiChannelStat[] => {
    if (roi?.channel_attribution && roi.channel_attribution.length > 0) {
      return roi.channel_attribution;
    }
    if (Array.isArray(roi?.by_signal_tier) && roi.by_signal_tier.length > 0) {
      return roi.by_signal_tier;
    }

    const byTier = new Map<string, EventRoiChannelStat>();
    for (const p of prospects) {
      const key = normalizeSignalTier(p.signal_tier || p.signal_channel);
      const cur = byTier.get(key) ?? {
        channel: key,
        label: signalTierLabel(key),
        prospects: 0,
        meetings: 0,
        pipeline_minor: 0,
      };
      cur.prospects += 1;
      if (['meeting_booked', 'met_onsite', 'pilot_sent', 'won'].includes(p.status)) {
        cur.meetings += 1;
      }
      if (typeof p.deal_value_minor === 'number' && p.deal_value_minor > 0) {
        cur.pipeline_minor += p.deal_value_minor;
      }
      byTier.set(key, cur);
    }

    if (byTier.size > 0) {
      return [...byTier.values()].sort((a, b) => b.prospects - a.prospects);
    }

    if (roi?.channel_breakdown) {
      return Object.entries(roi.channel_breakdown)
        .filter(([, count]) => count > 0)
        .map(([channel, count]) => ({
          channel,
          label: signalTierLabel(channel),
          prospects: count,
          meetings: 0,
          pipeline_minor: 0,
        }))
        .sort((a, b) => b.prospects - a.prospects);
    }
    return [];
  }, [prospects, roi]);

  // Portfolio KPI metrics
  const portfolioKpis = useMemo(() => {
    const totalEvents = portfolioSummary?.total_events ?? events.length;
    const totalProspects =
      portfolioSummary?.total_prospects ??
      events.reduce((acc, ev) => acc + (ev.prospects_count ?? 0), 0);
    const totalTarget =
      portfolioSummary?.total_meetings_target ??
      events.reduce((acc, ev) => acc + (ev.meetings_target ?? 0), 0);
    const totalBooked =
      portfolioSummary?.total_meetings_booked ??
      events.reduce((acc, ev) => acc + (ev.meetings_booked ?? 0), 0);
    const totalPipelineMinor =
      portfolioSummary?.total_pipeline_minor ??
      events.reduce((acc, ev) => acc + (ev.pipeline_minor ?? 0), 0);
    const totalBudgetMinor =
      portfolioSummary?.total_budget_minor ??
      events.reduce((acc, ev) => acc + (ev.budget_minor ?? 0), 0);
    const roiMultiple =
      portfolioSummary?.blended_roi_multiple ??
      (totalBudgetMinor > 0 ? totalPipelineMinor / totalBudgetMinor : 0);
    const slaPct = totalTarget > 0 ? Math.min(100, Math.round((totalBooked / totalTarget) * 100)) : 0;

    return {
      totalEvents,
      totalProspects,
      totalTarget,
      totalBooked,
      totalPipelineMinor,
      totalBudgetMinor,
      roiMultiple,
      slaPct,
    };
  }, [events, portfolioSummary]);

  // Web Intelligence status presentation
  const webIntelPill = useMemo(() => {
    const st = webIntelStatusQuery.data;
    if (webIntelStatusQuery.isLoading) {
      return {
        label: 'Checking Web Intel...',
        dotClass: 'bg-ardoise',
        pillClass: 'border-border bg-bruine/70 text-averse dark:bg-muted dark:text-foreground',
        subtext: 'Connecting to Server-side Web Intel',
      };
    }
    if (!st) {
      return {
        label: 'Web Intel Standby',
        dotClass: 'bg-amber-500',
        pillClass:
          'border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
        subtext: 'Server-side Web Intel status unavailable',
      };
    }
    const isEnabled = st.enabled ?? st.feature_enabled ?? true;
    if (!isEnabled) {
      return {
        label: 'Disabled',
        dotClass: 'bg-ardoise',
        pillClass: 'border-border bg-bruine text-averse dark:bg-muted dark:text-foreground',
        subtext: 'Paused via Security & Ops kill switch',
      };
    }
    if (st.circuit_state === 'open') {
      return {
        label: 'Circuit Open',
        dotClass: 'bg-danger',
        pillClass: 'border-danger/30 bg-danger-soft text-danger',
        subtext: 'Auto-recovering; CRM fallback active',
      };
    }
    const balanceVal =
      typeof st.balance?.value === 'number'
        ? st.balance.value
        : typeof st.wallet?.balance_usd === 'number'
          ? st.wallet.balance_usd
          : null;
    const balancePart = balanceVal !== null ? ` · ${formatUsdAmount(balanceVal)} balance` : '';
    const callsPart =
      typeof st.live_calls_today === 'number' ? ` · ${st.live_calls_today} live calls today` : '';
    return {
      label: st.configured ? 'Live Web Intel Active - Free Tier' : 'Web Intel Fallback Ready',
      dotClass: st.configured ? 'bg-emerald-600' : 'bg-amber-500',
      pillClass: st.configured
        ? 'border-emerald-300/80 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
        : 'border-amber-300/80 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
      subtext: `${st.cache_entries} cached${callsPart}${balancePart}`,
    };
  }, [webIntelStatusQuery.data, webIntelStatusQuery.isLoading]);

  // -------------------------------------------------------------------------
  // Handlers
  // -------------------------------------------------------------------------

  function handleSelectTab(next: string) {
    const tab = (EVENTS_TABS.includes(next as EventsTab) ? next : 'radar') as EventsTab;
    if (tab !== activeTab) {
      setTabDirection(computeTravelDirection(EVENTS_TABS, activeTab, tab));
    }
    setActiveTab(tab);
    const params = new URLSearchParams(searchParams);
    params.set('tab', tab);
    if (effectiveEventId) params.set('event', effectiveEventId);
    setSearchParams(params, { replace: true });
  }

  function handleSelectEvent(id: string) {
    setSelectedEventId(id);
    setSelectedProspectIds([]);
    setSignalFilter('all');
    const params = new URLSearchParams(searchParams);
    params.set('event', id);
    params.set('tab', activeTab);
    setSearchParams(params, { replace: true });
  }

  function toggleDiscoveryChannel(ch: EventDiscoveryChannel) {
    setSelectedChannels((prev) =>
      prev.includes(ch) ? (prev.length > 1 ? prev.filter((item) => item !== ch) : prev) : [...prev, ch],
    );
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success({ title: `${label} copied` });
    } catch {
      toast.error({ title: `Could not copy ${label.toLowerCase()}` });
    }
  }

  async function handleCreateEvent(e: FormEvent) {
    e.preventDefault();
    if (!evName.trim() || !evCity.trim() || !evStartDate || !evEndDate) {
      toast.error({
        title: 'Required fields missing',
        description: 'Enter event name, city, start date, and end date.',
      });
      return;
    }
    const budgetNumber = Number(evBudgetUsd);
    const budgetMinor = Number.isFinite(budgetNumber) && budgetNumber >= 0 ? Math.round(budgetNumber * 100) : 0;
    const targetNumber = Number(evMeetingsTarget);
    const meetingsTarget = Number.isFinite(targetNumber) && targetNumber > 0 ? Math.round(targetNumber) : 20;

    try {
      const res = await createEventMutation.mutateAsync({
        name: evName.trim(),
        city: evCity.trim(),
        country: evCountry.trim() || undefined,
        venue: evVenue.trim() || undefined,
        start_date: evStartDate,
        end_date: evEndDate,
        website_url: evWebsiteUrl.trim() || undefined,
        luma_url: evLumaUrl.trim() || undefined,
        booth_number: evBooth.trim() || undefined,
        meetings_target: meetingsTarget,
        budget_minor: budgetMinor,
        target_personas: parseCsvList(evPersonas),
        target_industries: parseCsvList(evIndustries),
        owners: [...RAIN_FOUNDERS],
        notes: evNotes.trim() || undefined,
      });
      setNewEventOpen(false);
      setEvName('');
      setEvCity('');
      setEvCountry('');
      setEvVenue('');
      setEvWebsiteUrl('');
      setEvLumaUrl('');
      setEvBooth('');
      setEvNotes('');
      handleSelectEvent(res.event.id);
      toast.success({
        title: 'Event workspace created',
        description: `${res.event.name} is ready for live web reverse-engineering.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not create event',
        description: err instanceof Error ? err.message : 'Check input values and try again.',
      });
    }
  }

  async function handleDeleteEventConfirmed() {
    if (!deleteConfirmEvent) return;
    try {
      await deleteEventMutation.mutateAsync(deleteConfirmEvent.id);
      toast.success({ title: `Deleted ${deleteConfirmEvent.name}` });
      if (selectedEventId === deleteConfirmEvent.id) {
        setSelectedEventId(null);
      }
      setDeleteConfirmEvent(null);
    } catch (err) {
      toast.error({
        title: 'Could not delete event',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRunReverseEngineer(channelsOverride?: EventDiscoveryChannel[]) {
    if (!effectiveEventId) return;
    const channels = channelsOverride ?? selectedChannels;
    try {
      const res = await reverseEngineerMutation.mutateAsync({
        channels,
        custom_query: customAngle.trim() || undefined,
        target_roles: activeEvent?.target_personas?.length ? activeEvent.target_personas : undefined,
        fetch_pages: fetchPages,
        bypass_cache: bypassCache,
      });
      setLastReverseResultByEvent((prev) => ({ ...prev, [effectiveEventId]: res }));
      setTraceExpanded(true);
      toast.success({
        title: `Attendee radar updated (${formatModeLabel(res.mode)})`,
        description: `Added ${res.added_count} new buyer(s), refreshed ${res.updated_count}. Cost: ${formatUsdAmount(res.cost_usd)}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Attendee reverse-engineering failed',
        description: err instanceof Error ? err.message : 'Check Web Intel status and retry.',
      });
    }
  }

  async function handleAddProspect(e: FormEvent) {
    e.preventDefault();
    if (!effectiveEventId || !newPName.trim() || !newPCompany.trim()) {
      toast.error({
        title: 'Name and company required',
        description: 'Enter both full name and company to add an attendee.',
      });
      return;
    }
    try {
      await createProspectMutation.mutateAsync({
        full_name: newPName.trim(),
        company: newPCompany.trim(),
        title: newPTitle.trim() || undefined,
        email: newPEmail.trim() || undefined,
        linkedin_url: newPLinkedin.trim() || undefined,
        signal_tier: newPSignal,
        assigned_owner: newPFounder || undefined,
        evidence_quote: newPQuote.trim() || undefined,
        status: 'shortlisted',
      });
      setNewPName('');
      setNewPTitle('');
      setNewPCompany('');
      setNewPEmail('');
      setNewPLinkedin('');
      setNewPQuote('');
      setShowAddProspect(false);
      toast.success({ title: 'Attendee added to radar' });
    } catch (err) {
      toast.error({
        title: 'Could not add attendee',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUpdateProspectStatus(prospect: EventProspectRecord, nextStatus: EventProspectStatus) {
    try {
      await updateProspectMutation.mutateAsync({
        prospectId: prospect.id,
        input: { status: nextStatus },
      });
      toast.success({ title: `${prospect.full_name} marked ${nextStatus.replace(/_/g, ' ')}` });
    } catch (err) {
      toast.error({
        title: 'Status update failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUpdateProspectFounder(prospect: EventProspectRecord, founder: string) {
    try {
      await updateProspectMutation.mutateAsync({
        prospectId: prospect.id,
        input: { assigned_owner: founder },
      });
      toast.success({ title: `Assigned ${prospect.full_name} to ${founder || 'Unassigned'}` });
    } catch (err) {
      toast.error({
        title: 'Assignment failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handlePromoteProspect(prospect: EventProspectRecord) {
    setPromotingId(prospect.id);
    try {
      const res = await promoteCrmMutation.mutateAsync(prospect.id);
      toast.success({
        title: `${prospect.full_name} promoted to Elephant CRM`,
        description: `${res.created_company ? 'Created company' : 'Linked company'} & ${res.created_contact ? 'created contact' : 'linked contact'} with verified event signal.`,
      });
    } catch (err) {
      toast.error({
        title: 'CRM promotion failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setPromotingId(null);
    }
  }

  function handleQuickDraftForProspect(prospect: EventProspectRecord) {
    setSelectedProspectIds([prospect.id]);
    handleSelectTab('sequences');
  }

  async function handleGenerateOutreach() {
    if (!effectiveEventId) return;
    const defaultTargets = prospects
      .filter((p) => p.status === 'shortlisted' || p.status === 'discovered')
      .slice(0, 5)
      .map((p) => p.id);
    const targetIds = selectedProspectIds.length > 0 ? selectedProspectIds : defaultTargets;
    if (targetIds.length === 0) {
      toast.error({
        title: 'No attendees selected',
        description: 'Add or reverse-engineer attendees first to generate tailored drafts.',
      });
      return;
    }

    try {
      const res = await generateOutreachMutation.mutateAsync({
        prospect_ids: targetIds,
        phase: sequencePhase,
        channel: sequenceChannel,
        push_to_outbox: pushToOutbox,
        language: sequenceLang.toLowerCase(),
      });
      setGeneratedDraftsByEvent((prev) => ({
        ...prev,
        [effectiveEventId]: {
          drafts: res.drafts,
          outboxIds: res.outbox_created_ids ?? [],
          phase: res.phase,
          channel: res.channel,
        },
      }));
      toast.success({
        title: `Generated ${res.drafts.length} V3 Firewall draft(s)`,
        description:
          res.outbox_created_ids && res.outbox_created_ids.length > 0
            ? `Pushed ${res.outbox_created_ids.length} draft(s) directly to your Approval Queue.`
            : 'Review and copy drafts below or push them to Approval Queue.',
      });
    } catch (err) {
      toast.error({
        title: 'Outreach generation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleAddSession(e: FormEvent) {
    e.preventDefault();
    if (!effectiveEventId || !sessTitle.trim()) return;
    try {
      await createSessionMutation.mutateAsync({
        title: sessTitle.trim(),
        stage: sessStage.trim() || undefined,
        day_date: sessDay.trim() || undefined,
        start_time: sessStart.trim() || undefined,
        end_time: sessEnd.trim() || undefined,
        speaker_names: parseCsvList(sessSpeakers),
        target_companies: parseCsvList(sessCompanies),
        priority: sessPriority,
        assigned_owner: sessFounder || undefined,
        status: 'planned',
        notes: sessNotes.trim() || undefined,
      });
      setSessTitle('');
      setSessStage('');
      setSessDay('');
      setSessStart('');
      setSessEnd('');
      setSessSpeakers('');
      setSessCompanies('');
      setSessNotes('');
      setShowAddSession(false);
      toast.success({ title: 'Session added to timetable' });
    } catch (err) {
      toast.error({
        title: 'Could not add session',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleToggleSessionCovered(session: EventSessionRecord) {
    const nextStatus = session.status === 'covered' ? 'planned' : 'covered';
    try {
      await updateSessionMutation.mutateAsync({
        sessionId: session.id,
        input: { status: nextStatus },
      });
      toast.success({ title: `Session marked ${nextStatus}` });
    } catch (err) {
      toast.error({
        title: 'Session update failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleAddDinner(e: FormEvent) {
    e.preventDefault();
    if (!effectiveEventId || !dinName.trim() || !dinVenue.trim()) return;
    const cap = Number(dinCapacity);
    try {
      await createDinnerMutation.mutateAsync({
        title: dinName.trim(),
        venue: dinVenue.trim(),
        address: dinAddress.trim() || undefined,
        date_time: dinDateTime.trim() || undefined,
        host_owner: dinHost || undefined,
        max_seats: Number.isFinite(cap) && cap > 0 ? Math.round(cap) : 12,
        guests: [],
        notes: dinNotes.trim() || undefined,
      });
      setDinName('');
      setDinVenue('');
      setDinAddress('');
      setDinDateTime('');
      setDinNotes('');
      setShowAddDinner(false);
      toast.success({ title: 'VIP dinner created' });
    } catch (err) {
      toast.error({
        title: 'Could not create VIP dinner',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleAddGuestToDinner(dinner: EventDinnerRecord) {
    const draft = guestDraftByDinner[dinner.id];
    if (!draft?.name.trim()) return;
    const nextGuest: EventDinnerGuest = {
      id: `gst_${Date.now()}_${(dinner.guests ?? []).length + 1}`,
      name: draft.name.trim(),
      company: draft.company.trim(),
      title: draft.title.trim(),
      status: draft.rsvp || 'invited',
      dietary: 'None',
    };
    const existingGuests: EventDinnerGuest[] = (dinner.guests ?? []).map((g) => ({
      ...g,
      status: getGuestStatus(g),
    }));
    try {
      await updateDinnerMutation.mutateAsync({
        dinnerId: dinner.id,
        input: { guests: [...existingGuests, nextGuest] },
      });
      setGuestDraftByDinner((prev) => ({
        ...prev,
        [dinner.id]: { name: '', company: '', title: '', rsvp: 'invited' },
      }));
      toast.success({ title: `Added ${nextGuest.name} to ${getDinnerTitle(dinner)}` });
    } catch (err) {
      toast.error({
        title: 'Could not add guest',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleUpdateGuestRsvp(
    dinner: EventDinnerRecord,
    guestIndex: number,
    nextStatus: string,
  ) {
    const nextGuests: EventDinnerGuest[] = (dinner.guests ?? []).map((g, idx) =>
      idx === guestIndex
        ? { ...g, status: nextStatus }
        : { ...g, status: getGuestStatus(g) },
    );
    try {
      await updateDinnerMutation.mutateAsync({
        dinnerId: dinner.id,
        input: { guests: nextGuests },
      });
      toast.success({ title: `Updated RSVP to ${nextStatus}` });
    } catch (err) {
      toast.error({
        title: 'RSVP update failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRemoveGuest(dinner: EventDinnerRecord, guestIndex: number) {
    const nextGuests: EventDinnerGuest[] = (dinner.guests ?? [])
      .filter((_, idx) => idx !== guestIndex)
      .map((g) => ({ ...g, status: getGuestStatus(g) }));
    try {
      await updateDinnerMutation.mutateAsync({
        dinnerId: dinner.id,
        input: { guests: nextGuests },
      });
      toast.success({ title: 'Guest removed' });
    } catch (err) {
      toast.error({
        title: 'Could not remove guest',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleGenerateProofRoom() {
    if (!effectiveEventId || !activeEvent) return;
    try {
      const res = await generateProofRoomMutation.mutateAsync({
        theme: proofTheme,
        headline: proofHeadline.trim() || `${activeEvent.name} Executive Brief & Proof Room`,
        booking_slug: proofBookingSlug.trim() || 'founders-discovery',
      });
      setLatestLandingByEvent((prev) => ({ ...prev, [effectiveEventId]: res.landing }));
      toast.success({
        title: 'Event Proof Room published',
        description: `Live at ${res.landing.url}`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not publish Event Proof Room',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRunWebIntelSearch(queryOverride?: string) {
    const q = (queryOverride ?? intelQuery).trim();
    if (!q) return;
    if (queryOverride) setIntelQuery(queryOverride);
    try {
      const res = await webIntelSearchMutation.mutateAsync({
        query: q,
        domain_type: intelDomainType,
        fetch_top_urls: intelFetchMarkdown ? 2 : 0,
        bypass_cache: intelBypassCache,
      });
      setLastIntelSearch(res);
      toast.success({
        title: `Found ${res.results.length} live web result(s)`,
        description: `${formatModeLabel(res.mode)} · ${res.duration_ms}ms · Cost ${formatUsdAmount(res.cost_usd)}`,
      });
    } catch (err) {
      toast.error({
        title: 'Live web search failed',
        description: err instanceof Error ? err.message : 'Check Web Intel status and try again.',
      });
    }
  }

  async function handleDiscoverFreeTools() {
    if (!toolsQuery.trim()) return;
    try {
      const res = await webIntelToolsMutation.mutateAsync({
        query: toolsQuery.trim(),
        free_only: toolsFreeOnly,
        limit: 8,
      });
      setLastToolsResult(res);
    } catch (err) {
      toast.error({
        title: 'Tool discovery failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const errors = [eventsListQuery.error, eventDetailQuery.error, webIntelStatusQuery.error];

  const roiBudgetMinor = roi?.budget_minor ?? activeEvent?.budget_minor ?? 0;
  const roiPipelineMinor =
    roi?.deals_influenced_minor ??
    roi?.pipeline_minor ??
    roi?.influenced_pipeline_minor ??
    activeEvent?.pipeline_minor ??
    0;
  const roiWonMinor = roi?.signed_revenue_minor ?? roi?.won_revenue_minor ?? 0;
  const roiCostPerMeetingMinor =
    roi?.cost_per_meeting_minor ??
    (eventSlaStats.booked > 0 ? Math.round(roiBudgetMinor / eventSlaStats.booked) : 0);
  const roiMultiple =
    roi?.roi_multiple ?? (roiBudgetMinor > 0 ? roiPipelineMinor / roiBudgetMinor : 0);

  return (
    <div className="space-y-5 pb-10">
      {/* Top Command Header */}
      <PageHeader
        title="Event Planning"
        description="Reverse-engineer conference attendees from live web signals, coordinate on-site collisions & VIP dinners, and close deals in bespoke Rain Proof Rooms."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StudioTooltip content={webIntelPill.subtext} side="bottom">
              <button
                type="button"
                onClick={() => handleSelectTab('intel')}
                className={cn(
                  'studio-press inline-flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left hover:opacity-90',
                  webIntelPill.pillClass,
                )}
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', webIntelPill.dotClass)} aria-hidden="true" />
                <span className="text-xs font-medium">{webIntelPill.label}</span>
                <span className="hidden font-mono text-[10.5px] opacity-75 xl:inline">
                  {webIntelPill.subtext}
                </span>
              </button>
            </StudioTooltip>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void eventsListQuery.refetch();
                void eventDetailQuery.refetch();
                void webIntelStatusQuery.refetch();
              }}
              loading={eventsListQuery.isFetching || eventDetailQuery.isFetching}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Refresh
            </Button>

            <Button variant="primary" size="sm" onClick={() => setNewEventOpen(true)}>
              <Plus className="size-4" aria-hidden="true" />
              New Event
            </Button>
          </div>
        }
      />

      <GtmCoreStatusBanner errors={errors} />

      {/* Connected 4-Column Hairline Stat Strip */}
      <section aria-label="Event portfolio metrics" className="studio-stats">
        <article className="studio-stat">
          <p className="studio-stat-k">
            <CalendarRange className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Events &amp; Buyers</span>
          </p>
          <p className="studio-stat-v">
            {portfolioKpis.totalEvents}{' '}
            <span className="text-xs font-normal text-muted-foreground">events</span>
          </p>
          <p className="studio-stat-d">
            <span className="font-medium text-heading tabular-nums">
              {portfolioKpis.totalProspects}
            </span>{' '}
            reverse-engineered target buyers
          </p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <Target className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Meeting SLA Pace</span>
            </p>
            <span
              className={cn(
                'studio-pill font-mono text-[10.5px] tabular-nums',
                portfolioKpis.slaPct >= 75
                  ? 'border-primary/25 bg-success-soft/75 text-success-text'
                  : portfolioKpis.slaPct >= 40
                    ? 'border-eclaircie/50 bg-warning-soft/75 text-warning-text'
                    : '',
              )}
            >
              {portfolioKpis.slaPct}% of goal
            </span>
          </div>
          <p className="studio-stat-v">
            {portfolioKpis.totalBooked}{' '}
            <span className="text-xs font-normal text-muted-foreground">
              / {portfolioKpis.totalTarget} booked
            </span>
          </p>
          <div
            role="progressbar"
            aria-label="Portfolio meeting booking pace"
            aria-valuenow={portfolioKpis.slaPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle"
          >
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${portfolioKpis.slaPct}%` }}
            />
          </div>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <TrendingUp className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Event-Influenced Pipeline</span>
          </p>
          <p className="studio-stat-v">{formatUsdMinor(portfolioKpis.totalPipelineMinor)}</p>
          <p className="studio-stat-d">
            Budget committed:{' '}
            <span className="font-mono font-medium tabular-nums text-heading">
              {formatUsdMinor(portfolioKpis.totalBudgetMinor)}
            </span>
          </p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Award className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Blended Event ROI</span>
          </p>
          <p className="studio-stat-v">{portfolioKpis.roiMultiple.toFixed(1)}x</p>
          <p className="studio-stat-d">Pipeline-to-spend attribution across all events</p>
        </article>
      </section>

      {/* Event Selector Rail */}
      <section aria-label="Event selector" className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Active Conference Portfolio ({events.length})
          </p>
          <button
            type="button"
            onClick={() => setNewEventOpen(true)}
            className="studio-press inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add conference
          </button>
        </div>

        {eventsListQuery.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-24 rounded-[10px]" />
            <Skeleton className="h-24 rounded-[10px]" />
            <Skeleton className="h-24 rounded-[10px]" />
          </div>
        ) : events.length === 0 ? (
          <div className="studio-panel p-6">
            <EmptyState
              icon={CalendarRange}
              title="No conferences planned yet"
              description="Add your next summit or trade show to reverse-engineer speakers, sponsors, Luma side-events, and CRM overlap buyers with Server-side Web Intel."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button variant="primary" size="sm" onClick={() => setNewEventOpen(true)}>
                    <Plus className="size-4" aria-hidden="true" />
                    Create First Event
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => handleSelectTab('intel')}>
                    <Radar className="size-4" aria-hidden="true" />
                    Open Live Web Intel Console
                  </Button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {events.map((ev) => {
              const selected = ev.id === effectiveEventId;
              const booked = ev.meetings_booked ?? 0;
              const target = ev.meetings_target ?? 20;
              return (
                <div
                  key={ev.id}
                  className={cn(
                    'group relative flex min-w-[264px] max-w-[310px] shrink-0 flex-col justify-between gap-2 rounded-[10px] border bg-card p-3.5 text-left transition-colors',
                    selected
                      ? 'border-primary ring-1 ring-primary/25'
                      : 'border-border hover:border-border-strong hover:bg-surface-subtle/50',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectEvent(ev.id)}
                    className="studio-press flex flex-1 flex-col gap-2 text-left"
                  >
                    <div className="flex items-start justify-between gap-2 pr-6">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        {selected ? (
                          <span
                            className="size-2 shrink-0 rounded-full bg-[var(--studio-green)]"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="line-clamp-1 font-display text-[13.5px] font-semibold text-heading">
                          {ev.name}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'studio-pill shrink-0 font-mono text-[10px] uppercase',
                          selected && 'border-primary/25 bg-success-soft/70 text-success-text',
                        )}
                      >
                        {ev.status || 'planning'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3" aria-hidden="true" />
                        {ev.city}
                        {ev.country ? `, ${ev.country}` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="size-3" aria-hidden="true" />
                        {formatDateRange(ev.start_date, ev.end_date)}
                      </span>
                    </div>

                    <div className="mt-0.5 flex items-center justify-between gap-2 border-t border-divider pt-2 font-mono text-[11px] tabular-nums">
                      <span className="font-medium text-primary">
                        {booked}/{target} mtgs
                      </span>
                      <span className="text-muted-foreground">
                        {ev.prospects_count ?? 0} buyers
                      </span>
                    </div>
                  </button>

                  <StudioTooltip content={`Delete ${ev.name}`} side="top">
                    <button
                      type="button"
                      aria-label={`Delete ${ev.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setDeleteConfirmEvent(ev);
                      }}
                      className="studio-press absolute right-2 top-2 inline-flex size-6 items-center justify-center rounded-[6px] text-muted-foreground opacity-0 hover:bg-danger-soft hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </StudioTooltip>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Event 6-Tab Flagship Workspace */}
      <Tabs value={activeTab} onValueChange={handleSelectTab}>
        <TabsList className="studio-seg flex h-auto w-full flex-wrap gap-0.5 p-0.5 sm:w-fit">
          <TabsTrigger value="radar" className="studio-press">
            <Radar className="mr-1.5 size-3.5" aria-hidden="true" />
            Attendee Radar
            {prospects.length > 0 ? (
              <span className="ml-1.5 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.2 font-mono text-[10px] font-medium tabular-nums text-heading">
                {prospects.length}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="sequences" className="studio-press">
            <Send className="mr-1.5 size-3.5" aria-hidden="true" />
            Sequences &amp; SLA
          </TabsTrigger>
          <TabsTrigger value="sessions" className="studio-press">
            <Clock className="mr-1.5 size-3.5" aria-hidden="true" />
            Collisions
            {sessions.length > 0 ? (
              <span className="ml-1.5 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.2 font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                {sessions.length}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="dinners" className="studio-press">
            <Utensils className="mr-1.5 size-3.5" aria-hidden="true" />
            VIP Dinners
            {dinners.length > 0 ? (
              <span className="ml-1.5 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.2 font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
                {dinners.length}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="proof" className="studio-press">
            <Globe className="mr-1.5 size-3.5" aria-hidden="true" />
            Proof Room
          </TabsTrigger>
          <TabsTrigger value="intel" className="studio-press">
            <BarChart3 className="mr-1.5 size-3.5" aria-hidden="true" />
            Web Intel &amp; ROI
          </TabsTrigger>
        </TabsList>

        <DirectionalView viewKey={activeTab} direction={tabDirection} className="mt-4">
        {/* ================================================================= */}
        {/* TAB 1: COMMAND & ATTENDEE RADAR                                   */}
        {/* ================================================================= */}
        {activeTab === 'radar' ? (
        <div role="tabpanel" aria-label="Attendee Radar" className="space-y-4">
          {!activeEvent ? (
            <div className="studio-panel p-8 text-center">
              <p className="text-sm font-medium text-heading">
                Select or create an event above to launch the Attendee Radar.
              </p>
            </div>
          ) : (
            <>
              {/* Active Event Metadata Strip */}
              <section className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  <span className="font-display text-sm font-semibold text-heading">
                    {activeEvent.name}
                  </span>
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <MapPin className="size-3.5 text-primary" aria-hidden="true" />
                    {activeEvent.venue ? `${activeEvent.venue}, ` : ''}
                    {activeEvent.city}
                  </span>
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Calendar className="size-3.5 text-primary" aria-hidden="true" />
                    {formatDateRange(activeEvent.start_date, activeEvent.end_date)}
                  </span>
                  {activeEvent.booth_number ? (
                    <span className="studio-pill border-primary/25 bg-success-soft/75 font-mono text-[11px] text-success-text">
                      Booth {activeEvent.booth_number}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {safeHttpUrl(activeEvent.website_url) ? (
                    <a
                      href={safeHttpUrl(activeEvent.website_url)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-accent"
                    >
                      <Globe className="size-3" aria-hidden="true" />
                      Website
                      <ExternalLink className="size-3 opacity-60" aria-hidden="true" />
                    </a>
                  ) : null}
                  {safeHttpUrl(activeEvent.luma_url) ? (
                    <a
                      href={safeHttpUrl(activeEvent.luma_url)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-accent"
                    >
                      <Compass className="size-3" aria-hidden="true" />
                      Luma Hub
                      <ExternalLink className="size-3 opacity-60" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              </section>

              {/* Autonomous 6-Channel Reverse-Engineering Panel */}
              <section
                aria-label="Autonomous 6-Channel Attendee Reverse-Engineering"
                className="studio-panel border-t-2 border-t-primary p-5"
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="max-w-2xl space-y-1">
                      <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-primary">
                        LIVE WEB INTELLIGENCE (MONID FREE TIER) · 6-CHANNEL RADAR
                      </p>
                      <h2 className="font-display text-lg font-semibold tracking-tight text-heading">
                        Autonomous Attendee Reverse-Engineering
                      </h2>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Triangulate confirmed speakers, sponsors, social attendance announcements,
                        Luma side-event hosts, prior alumni, and Elephant CRM overlap with verbatim
                        evidence quotes.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={reverseEngineerMutation.isPending}
                      onClick={() => void handleRunReverseEngineer()}
                      className="studio-press inline-flex h-9 items-center gap-2 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-primary-hover disabled:opacity-55"
                    >
                      {reverseEngineerMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Radar className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {reverseEngineerMutation.isPending
                          ? 'Scanning 6 Live Channels...'
                          : 'Reverse-Engineer Attendees (Live Web)'}
                      </span>
                    </button>
                  </div>

                  {/* 6 Discovery Channel Toggles */}
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {DISCOVERY_CHANNELS.map((ch) => {
                      const active = selectedChannels.includes(ch.id);
                      return (
                        <StudioTooltip
                          key={ch.id}
                          content={`${active ? 'Included' : 'Excluded'}: ${ch.description}`}
                          side="top"
                        >
                          <button
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleDiscoveryChannel(ch.id)}
                            className={cn(
                              'studio-press flex items-start gap-2.5 rounded-[8px] border p-2.5 text-left',
                              active
                                ? 'border-primary/45 bg-success-soft/45 text-heading dark:bg-primary/10'
                                : 'border-border bg-surface-sunken text-muted-foreground hover:border-border-strong hover:text-foreground',
                            )}
                          >
                            <span
                              className={cn(
                                'mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border text-[10px]',
                                active
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-border-strong bg-card',
                              )}
                            >
                              {active ? <Check className="size-2.5" aria-hidden="true" /> : null}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-medium text-heading">
                                {ch.label}
                              </span>
                              <span className="block text-[11px] text-muted-foreground">
                                {ch.description}
                              </span>
                            </span>
                          </button>
                        </StudioTooltip>
                      );
                    })}
                  </div>

                  {/* Optional Angle & Deep Page Extraction Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3.5">
                    <div className="min-w-[260px] flex-1">
                      <input
                        type="text"
                        value={customAngle}
                        onChange={(e) => setCustomAngle(e.target.value)}
                        aria-label="Optional custom search angle"
                        placeholder="Optional search angle (e.g. Series B FinTech CROs speaking on AI revenue)..."
                        className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      <label className="inline-flex cursor-pointer items-center gap-2">
                        <Switch
                          checked={fetchPages}
                          onCheckedChange={setFetchPages}
                          aria-label="Enable deep Markdown page extraction"
                        />
                        <span>Deep Markdown extraction</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2">
                        <Switch
                          checked={bypassCache}
                          onCheckedChange={setBypassCache}
                          aria-label="Bypass 6 hour web cache"
                        />
                        <span>Bypass 6h cache</span>
                      </label>
                    </div>
                  </div>

                  {/* Collapsible Autonomous Discovery Trace */}
                  {lastReverseResult ? (
                    <div className="rounded-[8px] border border-border bg-surface-sunken p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="studio-pill border-primary/30 bg-success-soft/75 font-mono text-[10.5px] text-success-text">
                            {formatModeLabel(lastReverseResult.mode)}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-heading">
                            +{lastReverseResult.added_count} new · {lastReverseResult.updated_count}{' '}
                            updated · {lastReverseResult.total_prospects} total
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {lastReverseResult.duration_ms}ms · Cost{' '}
                            {formatUsdAmount(lastReverseResult.cost_usd)}
                          </span>
                        </div>

                        <button
                          type="button"
                          aria-expanded={traceExpanded}
                          onClick={() => setTraceExpanded((prev) => !prev)}
                          className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2.5 font-mono text-[11px] text-foreground hover:bg-surface-subtle"
                        >
                          {traceExpanded ? (
                            <>
                              Hide Trace <ChevronUp className="size-3.5" aria-hidden="true" />
                            </>
                          ) : (
                            <>
                              Show Trace ({lastReverseResult.trace.length}){' '}
                              <ChevronDown className="size-3.5" aria-hidden="true" />
                            </>
                          )}
                        </button>
                      </div>

                      {lastReverseResult.trace.length > 0 ? (
                        <SmoothDisclosure open={traceExpanded}>
                          <ul className="mt-3 divide-y divide-divider rounded-[8px] border border-border bg-card">
                            {lastReverseResult.trace.map((step: DiscoveryTraceStep, idx: number) => {
                              const resultsCount = step.results_found ?? step.results_count ?? 0;
                              const peopleCount = step.people_extracted ?? step.prospects_extracted ?? 0;
                              const queryRun =
                                step.query || (step.queries && step.queries.join(' | ')) || '';
                              const note = step.adaptation_note || step.note || step.error;
                              return (
                                <li
                                  key={`${step.channel}-${idx}`}
                                  className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-xs"
                                >
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono text-[11px] font-semibold uppercase text-primary">
                                        {step.label || step.channel}
                                      </span>
                                      <span
                                        className={cn(
                                          'studio-pill font-mono text-[10px] uppercase',
                                          step.status === 'error'
                                            ? 'border-danger/30 bg-danger-soft text-danger'
                                            : 'border-border bg-surface-subtle text-muted-foreground',
                                        )}
                                      >
                                        {step.status}
                                      </span>
                                      {note ? (
                                        <span className="text-[11px] text-muted-foreground">
                                          {note}
                                        </span>
                                      ) : null}
                                    </div>
                                    {queryRun ? (
                                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                                        Query: {queryRun}
                                      </p>
                                    ) : null}
                                  </div>
                                  <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                                    <span>{resultsCount} hits</span>
                                    <span className="font-medium text-primary">
                                      {peopleCount} buyers
                                    </span>
                                    <span>{step.duration_ms ?? 0}ms</span>
                                    <span>{formatUsdAmount(step.cost_usd ?? 0)}</span>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </SmoothDisclosure>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* Attendee Radar Filter Bar & Table */}
              <section aria-label="Attendee Radar Table" className="studio-panel overflow-hidden">
                <div className="space-y-3 border-b border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-semibold text-heading">
                        Attendee Radar ({filteredProspects.length})
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Every reverse-engineered attendee carries a verbatim web signal, ICP fit
                        score, founder owner, and 1-click CRM promotion.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={prospectQuery}
                          onChange={(e) => setProspectQuery(e.target.value)}
                          placeholder="Filter name, company, quote..."
                          className="h-8 w-56 rounded-[6px] border border-border bg-surface-subtle pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                        />
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-expanded={showAddProspect}
                        onClick={() => setShowAddProspect((prev) => !prev)}
                      >
                        <UserPlus className="size-3.5" aria-hidden="true" />
                        Add Attendee
                      </Button>
                    </div>
                  </div>

                  {/* Signal Tier Filter Chips */}
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    role="group"
                    aria-label="Filter by signal tier"
                  >
                    <Filter className="mr-0.5 size-3.5 text-muted-foreground" aria-hidden="true" />
                    {SIGNAL_TIER_FILTERS.map((chip) => {
                      const active = signalFilter === chip.id;
                      const count = signalCounts[chip.id];
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setSignalFilter(chip.id)}
                          className={cn(
                            'studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-surface-subtle text-foreground hover:border-border-strong hover:bg-accent',
                          )}
                        >
                          <span>{chip.label}</span>
                          <span
                            className={cn(
                              'font-mono text-[10.5px] tabular-nums',
                              active ? 'opacity-85' : 'text-muted-foreground',
                            )}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Inline Add Attendee Drawer */}
                  <SmoothDisclosure open={showAddProspect}>
                    <form
                      onSubmit={(e) => void handleAddProspect(e)}
                      className="grid gap-2.5 rounded-[8px] border border-border bg-surface-sunken p-3.5 sm:grid-cols-2 lg:grid-cols-4"
                    >
                      <input
                        type="text"
                        required
                        value={newPName}
                        onChange={(e) => setNewPName(e.target.value)}
                        placeholder="Full name *"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newPTitle}
                        onChange={(e) => setNewPTitle(e.target.value)}
                        placeholder="Title (e.g. Chief Revenue Officer)"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                      <input
                        type="text"
                        required
                        value={newPCompany}
                        onChange={(e) => setNewPCompany(e.target.value)}
                        placeholder="Company *"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                      <input
                        type="email"
                        value={newPEmail}
                        onChange={(e) => setNewPEmail(e.target.value)}
                        placeholder="Work email (optional)"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                      <input
                        type="url"
                        value={newPLinkedin}
                        onChange={(e) => setNewPLinkedin(e.target.value)}
                        placeholder="LinkedIn URL (optional)"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      />
                      <select
                        value={newPRole}
                        onChange={(e) => setNewPRole(e.target.value)}
                        aria-label="Buying role"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      >
                        <option value="economic_buyer">Economic Buyer</option>
                        <option value="champion">Champion</option>
                        <option value="technical_evaluator">Technical Evaluator</option>
                        <option value="executive_sponsor">Executive Sponsor</option>
                        <option value="influencer">Influencer</option>
                      </select>
                      <select
                        value={newPSignal}
                        onChange={(e) => setNewPSignal(e.target.value)}
                        aria-label="Signal tier"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      >
                        <option value="confirmed_speaker">Confirmed Speaker</option>
                        <option value="sponsor_exhibitor">Sponsor</option>
                        <option value="publicly_attending">Publicly Attending</option>
                        <option value="side_event_host">Side-Event Host</option>
                        <option value="prior_alumni">Prior Alumni</option>
                        <option value="crm_target_overlap">CRM Target Overlap</option>
                      </select>
                      <select
                        value={newPFounder}
                        onChange={(e) => setNewPFounder(e.target.value)}
                        aria-label="Assigned founder"
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                      >
                        {RAIN_FOUNDERS.map((founder) => (
                          <option key={founder} value={founder}>
                            {founder}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={newPQuote}
                        onChange={(e) => setNewPQuote(e.target.value)}
                        placeholder="Evidence note or attendance signal..."
                        className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none sm:col-span-2 lg:col-span-3"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowAddProspect(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          size="sm"
                          loading={createProspectMutation.isPending}
                        >
                          Save Attendee
                        </Button>
                      </div>
                    </form>
                  </SmoothDisclosure>
                </div>

                {/* Prospects Table Body */}
                {eventDetailQuery.isLoading ? (
                  <div className="space-y-2.5 p-5">
                    <Skeleton className="h-12 w-full rounded-[6px]" />
                    <Skeleton className="h-12 w-full rounded-[6px]" />
                    <Skeleton className="h-12 w-full rounded-[6px]" />
                  </div>
                ) : filteredProspects.length === 0 ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-medium text-heading">
                      No attendees match the current view
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Click "Reverse-Engineer Attendees (Live Web)" above to pull live speakers,
                      sponsors, social signals, and CRM overlap buyers.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="studio-tbl min-w-[1060px]">
                      <thead>
                        <tr className="bg-surface-subtle">
                          <th scope="col">Attendee &amp; Company</th>
                          <th scope="col">Role &amp; Fit</th>
                          <th scope="col">Signal &amp; Verbatim Evidence</th>
                          <th scope="col">Status</th>
                          <th scope="col">Owner</th>
                          <th scope="col" className="text-right">
                            CRM &amp; Draft
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredProspects.map((prospect) => {
                          const companyLabel = getProspectCompany(prospect);
                          const fit = getProspectFitScore(prospect);
                          const quote = getProspectEvidenceQuote(prospect);
                          const sourceUrl = getProspectEvidenceUrl(prospect);
                          const linkedinUrl = safeHttpUrl(prospect.linkedin_url);
                          const founder = getProspectFounder(prospect);
                          const inCrm = isProspectInCrm(prospect);
                          const isPromoting = promotingId === prospect.id;
                          const signalRaw = prospect.signal_tier || prospect.signal_channel;

                          return (
                            <tr key={prospect.id}>
                              {/* Name + Title + Company */}
                              <td className="py-2.5 align-top">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-medium text-heading">
                                      {prospect.full_name}
                                    </span>
                                    {linkedinUrl ? (
                                      <a
                                        href={linkedinUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title="Open LinkedIn profile"
                                        className="text-muted-foreground hover:text-heading"
                                      >
                                        <ExternalLink className="size-3" aria-hidden="true" />
                                      </a>
                                    ) : null}
                                  </div>
                                  {prospect.title ? (
                                    <p className="text-[11.5px] text-muted-foreground">
                                      {prospect.title}
                                    </p>
                                  ) : null}
                                  {companyLabel ? (
                                    <p className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                                      <Building2
                                        className="size-3 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                      {companyLabel}
                                    </p>
                                  ) : null}
                                </div>
                              </td>

                              {/* Buying Role + ICP Fit */}
                              <td className="py-2.5 align-top">
                                <div className="flex flex-col items-start gap-1.5">
                                  <span
                                    className={cn(
                                      'studio-pill',
                                      buyingRoleBadgeClass(prospect.buying_role),
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        'studio-pill-dot',
                                        buyingRoleDotClass(prospect.buying_role),
                                      )}
                                      aria-hidden="true"
                                    />
                                    <span>{buyingRoleLabel(prospect.buying_role)}</span>
                                  </span>
                                  <span
                                    className={cn(
                                      'studio-pill font-mono text-[10.5px] tabular-nums',
                                      fitScoreToneClass(fit),
                                    )}
                                  >
                                    ICP {fit}/100
                                  </span>
                                </div>
                              </td>

                              {/* Signal Tier + Verbatim Evidence Quote + Source Link */}
                              <td className="max-w-[330px] py-2.5 align-top">
                                <div className="space-y-1">
                                  <span
                                    className={cn('studio-pill', signalTierBadgeClass(signalRaw))}
                                  >
                                    <span
                                      className={cn(
                                        'studio-pill-dot',
                                        signalTierDotClass(signalRaw),
                                      )}
                                      aria-hidden="true"
                                    />
                                    <span>{signalTierLabel(signalRaw)}</span>
                                  </span>
                                  {quote ? (
                                    <p
                                      title={quote}
                                      className="line-clamp-2 text-[11.5px] italic leading-relaxed text-muted-foreground"
                                    >
                                      "{quote}"
                                    </p>
                                  ) : null}
                                  {sourceUrl ? (
                                    <a
                                      href={sourceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium text-link hover:underline"
                                    >
                                      <span>{prospect.source_title || 'Verified Source'}</span>
                                      <ArrowUpRight className="size-3" aria-hidden="true" />
                                    </a>
                                  ) : null}
                                </div>
                              </td>

                              {/* Pipeline Status Dropdown */}
                              <td className="py-2.5 align-top">
                                <label
                                  className={cn(
                                    'studio-pill h-7 cursor-pointer pr-1',
                                    statusPillClass(prospect.status),
                                  )}
                                >
                                  <span
                                    className={cn(
                                      'studio-pill-dot',
                                      statusDotClass(prospect.status),
                                    )}
                                    aria-hidden="true"
                                  />
                                  <select
                                    aria-label={`Status for ${prospect.full_name}`}
                                    value={prospect.status}
                                    onChange={(e) =>
                                      void handleUpdateProspectStatus(
                                        prospect,
                                        e.target.value as EventProspectStatus,
                                      )
                                    }
                                    className="cursor-pointer bg-transparent text-[11.5px] font-medium text-current focus:outline-none"
                                  >
                                    {PROSPECT_STATUSES.map((st) => (
                                      <option
                                        key={st.value}
                                        value={st.value}
                                        className="bg-card text-foreground"
                                      >
                                        {st.label}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              </td>

                              {/* Assigned Founder Dropdown */}
                              <td className="py-2.5 align-top">
                                <select
                                  aria-label={`Assigned founder for ${prospect.full_name}`}
                                  value={founder}
                                  onChange={(e) =>
                                    void handleUpdateProspectFounder(prospect, e.target.value)
                                  }
                                  className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                                >
                                  <option value="">Unassigned</option>
                                  {RAIN_FOUNDERS.map((name) => (
                                    <option key={name} value={name}>
                                      {name}
                                    </option>
                                  ))}
                                </select>
                              </td>

                              {/* Actions: Promote to CRM + Quick Draft + Delete */}
                              <td className="py-2.5 text-right align-top">
                                <div className="flex items-center justify-end gap-1.5">
                                  {inCrm ? (
                                    <Link
                                      to="/gtm/crm"
                                      className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-primary/25 bg-success-soft px-2.5 text-[11.5px] font-medium text-success-text transition-colors hover:brightness-95"
                                    >
                                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                      <span>In CRM</span>
                                    </Link>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isPromoting}
                                      onClick={() => void handlePromoteProspect(prospect)}
                                      className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
                                    >
                                      {isPromoting ? (
                                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Plus className="size-3" aria-hidden="true" />
                                      )}
                                      <span>Promote CRM</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => handleQuickDraftForProspect(prospect)}
                                    title={`Draft outreach for ${prospect.full_name}`}
                                    className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-[11.5px] font-medium text-foreground transition-colors hover:bg-surface-subtle"
                                  >
                                    <Send className="size-3 text-muted-foreground" aria-hidden="true" />
                                    <span>Draft</span>
                                  </button>

                                  <button
                                    type="button"
                                    aria-label={`Remove ${prospect.full_name}`}
                                    onClick={() => void deleteProspectMutation.mutateAsync(prospect.id)}
                                    className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-danger-soft hover:text-danger"
                                  >
                                    <Trash2 className="size-3.5" aria-hidden="true" />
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
            </>
          )}
        </div>
        ) : activeTab === 'sequences' ? (
        /* ================================================================= */
        /* TAB 2: SEQUENCES & MEETING SLA                                    */
        /* ================================================================= */
        <div role="tabpanel" aria-label="Sequences and SLA" className="space-y-4">
          {!activeEvent ? (
            <div className="studio-panel p-8 text-center">
              <p className="text-sm font-medium text-heading">
                Select or create an event to manage sequences and meeting SLAs.
              </p>
            </div>
          ) : (
            <>
              {/* SLA Progress Bar + Founder Coverage Leaderboard */}
              <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
                <section className="studio-panel p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                        Event Meeting Booking SLA
                      </p>
                      <h2 className="mt-1 font-display text-lg font-semibold text-heading">
                        {eventSlaStats.booked} / {eventSlaStats.target} Meetings Booked
                      </h2>
                    </div>
                    <span
                      className={cn(
                        'studio-pill font-mono text-[11px] tabular-nums',
                        eventSlaStats.pct >= 75
                          ? 'border-primary/25 bg-success-soft/75 text-success-text'
                          : eventSlaStats.pct >= 40
                            ? 'border-eclaircie/50 bg-warning-soft/75 text-warning-text'
                            : '',
                      )}
                    >
                      {eventSlaStats.pct}% SLA Pace
                    </span>
                  </div>

                  <div
                    role="progressbar"
                    aria-label="Event meeting SLA progress"
                    aria-valuenow={eventSlaStats.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
                  >
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${eventSlaStats.pct}%` }}
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-2 divide-y divide-border overflow-hidden rounded-[8px] border border-border sm:grid-cols-5 sm:divide-x sm:divide-y-0">
                    {[
                      { label: 'Shortlisted', value: eventSlaStats.shortlistedCount },
                      { label: 'Queued', value: eventSlaStats.queuedCount },
                      { label: 'Booked', value: eventSlaStats.booked },
                      { label: 'Met On-Site', value: eventSlaStats.met },
                      { label: 'Pilots Sent', value: eventSlaStats.pilots },
                    ].map((stat) => (
                      <div key={stat.label} className="bg-surface-sunken/55 p-3 text-center">
                        <p className="font-mono text-base font-semibold tabular-nums text-heading">
                          {stat.value}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{stat.label}</p>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="studio-panel p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                        Founder Coverage
                      </p>
                      <h2 className="mt-1 font-display text-base font-semibold text-heading">
                        Rain Team Leaderboard
                      </h2>
                    </div>
                    <Users className="size-4 text-muted-foreground" aria-hidden="true" />
                  </div>

                  <ul className="mt-4 space-y-3">
                    {founderLeaderboard.map((row) => {
                      const pct =
                        row.prospects > 0
                          ? Math.min(100, Math.round((row.meetings_booked / row.prospects) * 100))
                          : 0;
                      return (
                        <li key={row.founder} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-heading">{row.founder}</span>
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              {row.meetings_booked} booked / {row.prospects} owned ·{' '}
                              {row.met_onsite ?? 0} met
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${Math.max(pct, row.prospects > 0 ? 8 : 0)}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              </div>

              {/* 3-Phase Sequence Studio */}
              <section className="studio-panel p-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
                  <div>
                    <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                      V3 Anti-AI-Tell Firewall Engine
                    </p>
                    <h2 className="mt-1 font-display text-lg font-semibold text-heading">
                      3-Phase Event Sequence Studio
                    </h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Draft hyper-contextual pre-event, on-site, and post-event notes grounded in
                      each attendee's web signal with automatic Elephant booking links.
                    </p>
                  </div>

                  <Link
                    to="/gtm/outbound"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-surface-subtle"
                  >
                    <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
                    Open Approval Queue
                    <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </div>

                {/* Phase Picker */}
                <div className="mt-4 grid gap-2.5 md:grid-cols-3">
                  {SEQUENCE_PHASES.map((phase) => {
                    const selected = sequencePhase === phase.id;
                    return (
                      <button
                        key={phase.id}
                        type="button"
                        onClick={() => setSequencePhase(phase.id)}
                        className={cn(
                          'flex flex-col gap-1.5 rounded-[8px] border p-3.5 text-left transition-colors',
                          selected
                            ? 'border-primary bg-success-soft/35 ring-1 ring-primary/20 dark:bg-primary/10'
                            : 'border-border bg-surface-sunken text-foreground hover:border-border-strong',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-semibold text-heading">
                            {phase.label}
                          </span>
                          <span
                            className={cn(
                              'studio-pill font-mono text-[10px]',
                              selected && 'border-primary/25 bg-success-soft text-success-text',
                            )}
                          >
                            {phase.timing}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {phase.goal}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Channel, Language, Outbox Toggle & Target Attendee Selector */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-sunken p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div role="group" aria-label="Outreach channel" className="studio-seg">
                      {(['email', 'linkedin'] as const).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          data-active={sequenceChannel === ch ? 'true' : 'false'}
                          onClick={() => setSequenceChannel(ch)}
                          className="studio-seg-btn capitalize"
                        >
                          {ch === 'linkedin' ? 'LinkedIn' : 'Email'}
                        </button>
                      ))}
                    </div>

                    <div role="group" aria-label="Draft language" className="studio-seg">
                      {(['EN', 'FR', 'ES', 'PT'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          data-active={sequenceLang === lang ? 'true' : 'false'}
                          onClick={() => setSequenceLang(lang)}
                          className="studio-seg-btn font-mono text-[11px]"
                        >
                          {lang}
                        </button>
                      ))}
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-heading">
                      <Switch
                        checked={pushToOutbox}
                        onCheckedChange={setPushToOutbox}
                        aria-label="Push directly to Approval Queue"
                      />
                      <span>Push directly to Approval Queue</span>
                    </label>
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    loading={generateOutreachMutation.isPending}
                    onClick={() => void handleGenerateOutreach()}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Generate V3 Firewall Outreach
                  </Button>
                </div>

                {/* Multi-Select Target Attendees Chips */}
                <div className="mt-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-heading">
                      Target Attendees ({selectedProspectIds.length > 0 ? `${selectedProspectIds.length} selected` : 'auto top 5 shortlisted'})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedProspectIds(
                            prospects
                              .filter((p) => p.status === 'shortlisted' || p.status === 'discovered')
                              .slice(0, 5)
                              .map((p) => p.id),
                          )
                        }
                        className="text-xs font-medium text-link hover:underline"
                      >
                        Top 5 shortlisted
                      </button>
                      <span className="text-border">·</span>
                      <button
                        type="button"
                        onClick={() => setSelectedProspectIds([])}
                        className="text-xs font-medium text-muted-foreground hover:text-heading"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-[8px] border border-border bg-surface-sunken/70 p-2.5">
                    {prospects.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No attendees discovered yet. Run Attendee Radar first.
                      </p>
                    ) : (
                      prospects.map((p) => {
                        const checked = selectedProspectIds.includes(p.id);
                        const companyLabel = getProspectCompany(p);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              setSelectedProspectIds((prev) =>
                                prev.includes(p.id)
                                  ? prev.filter((id) => id !== p.id)
                                  : [...prev, p.id],
                              )
                            }
                            className={cn(
                              'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11.5px] font-medium transition-colors',
                              checked
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-card text-foreground hover:border-border-strong',
                            )}
                          >
                            <span>{p.full_name}</span>
                            {companyLabel ? (
                              <span className={checked ? 'opacity-85' : 'text-muted-foreground'}>
                                · {companyLabel}
                              </span>
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Generated Drafts Deck */}
                {latestOutreachBatch && latestOutreachBatch.drafts.length > 0 ? (
                  <div className="mt-5 space-y-3 border-t border-border pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-heading">
                        Generated Drafts ({latestOutreachBatch.drafts.length})
                      </h3>
                      {latestOutreachBatch.outboxIds.length > 0 ? (
                        <Link
                          to="/gtm/outbound"
                          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-primary/25 bg-success-soft px-2.5 text-xs font-medium text-success-text hover:brightness-95"
                        >
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          <span>
                            {latestOutreachBatch.outboxIds.length} queued in Approval Queue
                          </span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </Link>
                      ) : null}
                    </div>

                    <div className="grid gap-3 lg:grid-cols-2">
                      {latestOutreachBatch.drafts.map((draft, idx) => {
                        const recipientName = getDraftRecipientName(draft);
                        const recipientCompany = getDraftCompany(draft);
                        const score = getDraftFirewallScore(draft);
                        const verdict = getDraftFirewallVerdict(draft);
                        const body = getDraftBody(draft);
                        const bookingUrl = safeHttpUrl(draft.booking_url);
                        const proofUrl = safeHttpUrl(draft.proof_room_url);

                        return (
                          <article
                            key={`${draft.prospect_id}-${idx}`}
                            className="flex flex-col justify-between gap-3 rounded-[8px] border border-border bg-surface-sunken p-3.5"
                          >
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="text-sm font-medium text-heading">
                                    {recipientName}
                                  </p>
                                  <p className="text-[11px] text-muted-foreground">
                                    {[draft.title, recipientCompany].filter(Boolean).join(' · ')}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="studio-pill font-mono text-[10px] uppercase">
                                    {draft.channel}
                                  </span>
                                  <span
                                    className={cn(
                                      'studio-pill font-mono text-[10px]',
                                      verdict === 'PASS'
                                        ? 'border-primary/25 bg-success-soft text-success-text'
                                        : verdict === 'BLOCK'
                                          ? 'border-danger/30 bg-danger-soft text-danger'
                                          : 'border-eclaircie/50 bg-warning-soft text-warning-text',
                                    )}
                                  >
                                    <ShieldCheck className="size-3" aria-hidden="true" />
                                    {verdict} {score}/100
                                  </span>
                                </div>
                              </div>

                              {draft.subject ? (
                                <p className="rounded-[6px] border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-heading">
                                  Subject: {draft.subject}
                                </p>
                              ) : null}

                              <p className="whitespace-pre-wrap rounded-[6px] border border-border bg-card p-3 text-xs leading-relaxed text-foreground">
                                {body}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {bookingUrl ? (
                                  <a
                                    href={bookingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="studio-pill border-primary/25 bg-success-soft/65 font-mono text-[10.5px] text-success-text hover:brightness-95"
                                  >
                                    <Calendar className="size-3" aria-hidden="true" />
                                    Booking Link
                                  </a>
                                ) : null}
                                {proofUrl ? (
                                  <a
                                    href={proofUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="studio-pill font-mono text-[10.5px] hover:bg-surface-subtle"
                                  >
                                    <Globe className="size-3" aria-hidden="true" />
                                    Proof Room
                                  </a>
                                ) : null}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    void handleCopyText(
                                      draft.subject ? `Subject: ${draft.subject}\n\n${body}` : body,
                                      'Draft',
                                    )
                                  }
                                >
                                  <Copy className="size-3" aria-hidden="true" />
                                  Copy
                                </Button>
                                <Link
                                  to="/gtm/outbound"
                                  className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                                >
                                  Review
                                  <ArrowUpRight className="size-3" aria-hidden="true" />
                                </Link>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </section>
            </>
          )}
        </div>
        ) : activeTab === 'sessions' ? (
        /* ================================================================= */
        /* TAB 3: AGENDA & BOOTH COLLISIONS                                  */
        /* ================================================================= */
        <div role="tabpanel" aria-label="Collisions" className="space-y-4">
          {!activeEvent ? (
            <div className="studio-panel p-8 text-center">
              <p className="text-sm font-medium text-heading">
                Select or create an event to coordinate sessions and booth collisions.
              </p>
            </div>
          ) : (
            <section className="studio-panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
                <div>
                  <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                    Conference Timetable &amp; Speaker Intercepts
                  </p>
                  <h2 className="mt-0.5 font-display text-base font-semibold text-heading">
                    Agenda &amp; Booth Collisions ({filteredSessions.length})
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="studio-seg">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'must_attend', label: 'Must Attend' },
                        { id: 'high', label: 'High+' },
                        { id: 'covered', label: 'Covered' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        data-active={sessionFilter === f.id ? 'true' : 'false'}
                        onClick={() => setSessionFilter(f.id)}
                        className="studio-seg-btn studio-press"
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    aria-expanded={showAddSession}
                    onClick={() => setShowAddSession((prev) => !prev)}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Add Session
                  </Button>
                </div>
              </div>

              <SmoothDisclosure open={showAddSession}>
                <form
                  onSubmit={(e) => void handleAddSession(e)}
                  className="grid gap-2.5 border-b border-border bg-surface-sunken p-4 sm:grid-cols-2 lg:grid-cols-4"
                >
                  <input
                    type="text"
                    required
                    value={sessTitle}
                    onChange={(e) => setSessTitle(e.target.value)}
                    placeholder="Session or keynote title *"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="text"
                    value={sessStage}
                    onChange={(e) => setSessStage(e.target.value)}
                    placeholder="Stage / Room (e.g. Stage One)"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={sessDay}
                    onChange={(e) => setSessDay(e.target.value)}
                    placeholder="Day (e.g. Day 1 - Jun 11)"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={sessStart}
                    onChange={(e) => setSessStart(e.target.value)}
                    placeholder="Start time (e.g. 10:30)"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={sessEnd}
                    onChange={(e) => setSessEnd(e.target.value)}
                    placeholder="End time (e.g. 11:15)"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={sessSpeakers}
                    onChange={(e) => setSessSpeakers(e.target.value)}
                    placeholder="Target speakers (comma-separated)"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={sessCompanies}
                    onChange={(e) => setSessCompanies(e.target.value)}
                    placeholder="Target companies (comma-separated)"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <select
                    value={sessPriority}
                    onChange={(e) =>
                      setSessPriority(e.target.value as 'must_attend' | 'high' | 'optional')
                    }
                    aria-label="Session priority"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  >
                    <option value="must_attend">Must Attend</option>
                    <option value="high">High</option>
                    <option value="optional">Optional</option>
                  </select>
                  <select
                    value={sessFounder}
                    onChange={(e) => setSessFounder(e.target.value)}
                    aria-label="Assigned founder"
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  >
                    {RAIN_FOUNDERS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={sessNotes}
                    onChange={(e) => setSessNotes(e.target.value)}
                    placeholder="Collision plan or post-talk coffee hook..."
                    className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setShowAddSession(false)}>
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={createSessionMutation.isPending}
                    >
                      Save Session
                    </Button>
                  </div>
                </form>
              </SmoothDisclosure>

              {filteredSessions.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-heading">No conference sessions mapped yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Map keynotes and panels where target buyers are speaking to coordinate live
                    post-talk collisions.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-divider">
                  {filteredSessions.map((session) => {
                    const isCovered = session.status === 'covered';
                    const sessionDay = getSessionDay(session);
                    const sessionSpeakers = getSessionSpeakers(session);
                    const sessionOwner = getSessionOwner(session);
                    const priorityDot =
                      session.priority === 'must_attend'
                        ? 'bg-[var(--studio-red)]'
                        : session.priority === 'high'
                          ? 'bg-[var(--studio-amber)]'
                          : 'bg-[var(--studio-gray)]';
                    const bookingLink = safeHttpUrl(session.booking_url) ?? '/book/founders-discovery';

                    return (
                      <article
                        key={session.id}
                        className={cn(
                          'flex flex-col justify-between gap-4 p-4 transition-colors hover:bg-surface-subtle/60 sm:flex-row sm:items-center',
                          isCovered && 'bg-success-soft/25',
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="studio-pill font-mono text-[10px] uppercase">
                              <span
                                className={cn('studio-pill-dot', priorityDot)}
                                aria-hidden="true"
                              />
                              {(session.priority || 'high').replace(/_/g, ' ')}
                            </span>
                            {sessionDay || session.start_time ? (
                              <span className="studio-pill font-mono text-[11px] tabular-nums">
                                <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                                {[
                                  sessionDay,
                                  session.start_time
                                    ? `${session.start_time}${session.end_time ? ` - ${session.end_time}` : ''}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            ) : null}
                            {session.stage || session.room ? (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <MapPin className="size-3" aria-hidden="true" />
                                {session.stage || session.room}
                              </span>
                            ) : null}
                          </div>

                          <h3 className="font-display text-sm font-semibold text-heading">
                            {session.title}
                          </h3>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {sessionSpeakers.map((sp) => (
                              <span
                                key={sp}
                                className="studio-pill border-primary/25 bg-success-soft/60 text-heading"
                              >
                                {sp}
                              </span>
                            ))}
                            {(session.target_companies ?? []).map((co) => (
                              <span key={co} className="studio-pill">
                                {co}
                              </span>
                            ))}
                          </div>

                          {session.notes ? (
                            <p className="text-xs text-muted-foreground">{session.notes}</p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Founder assigned to ${session.title}`}
                              value={sessionOwner}
                              onChange={(e) =>
                                void updateSessionMutation.mutateAsync({
                                  sessionId: session.id,
                                  input: { assigned_owner: e.target.value },
                                })
                              }
                              className="h-7 rounded-[6px] border border-border bg-card px-2 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                            >
                              <option value="">Unassigned</option>
                              {RAIN_FOUNDERS.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              onClick={() => void handleToggleSessionCovered(session)}
                              className={cn(
                                'inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium transition-colors',
                                isCovered
                                  ? 'bg-primary text-primary-foreground'
                                  : 'border border-border-strong bg-card text-foreground hover:bg-surface-subtle',
                              )}
                            >
                              <CheckCircle2 className="size-3.5" aria-hidden="true" />
                              {isCovered ? 'Covered' : 'Planned'}
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Link
                              to={bookingLink}
                              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-primary/30 bg-success-soft px-2.5 text-xs font-medium text-success-text hover:brightness-95"
                            >
                              <Calendar className="size-3" aria-hidden="true" />
                              Open Booking Link
                            </Link>
                            <button
                              type="button"
                              aria-label={`Delete session ${session.title}`}
                              onClick={() => void deleteSessionMutation.mutateAsync(session.id)}
                              className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
        ) : activeTab === 'dinners' ? (
        /* ================================================================= */
        /* TAB 4: VIP DINNERS & SIDE-EVENTS                                  */
        /* ================================================================= */
        <div role="tabpanel" aria-label="VIP Dinners">
          {!activeEvent ? (
            <div className="studio-panel p-8 text-center">
              <p className="text-sm font-medium text-heading">
                Select or create an event to curate VIP dinners and track side-events.
              </p>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
              {/* Left Column: Curated VIP Executive Dinners */}
              <section className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                  <div>
                    <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                      Curated Executive Hospitality
                    </p>
                    <h2 className="font-display text-base font-semibold text-heading">
                      VIP Executive Dinners ({dinners.length})
                    </h2>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    aria-expanded={showAddDinner}
                    onClick={() => setShowAddDinner((prev) => !prev)}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    New VIP Dinner
                  </Button>
                </div>

                <SmoothDisclosure open={showAddDinner}>
                  <form
                    onSubmit={(e) => void handleAddDinner(e)}
                    className="studio-panel grid gap-2.5 p-4 sm:grid-cols-2"
                  >
                    <input
                      type="text"
                      required
                      value={dinName}
                      onChange={(e) => setDinName(e.target.value)}
                      placeholder="Dinner title (e.g. European FinTech CRO Table) *"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs sm:col-span-2"
                    />
                    <input
                      type="text"
                      required
                      value={dinVenue}
                      onChange={(e) => setDinVenue(e.target.value)}
                      placeholder="Restaurant / Private Venue *"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs"
                    />
                    <input
                      type="text"
                      value={dinAddress}
                      onChange={(e) => setDinAddress(e.target.value)}
                      placeholder="District / Address"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs"
                    />
                    <input
                      type="text"
                      value={dinDateTime}
                      onChange={(e) => setDinDateTime(e.target.value)}
                      placeholder="Date & time (e.g. Thu Jun 12, 20:00)"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs"
                    />
                    <select
                      value={dinHost}
                      onChange={(e) => setDinHost(e.target.value)}
                      aria-label="Host founder"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs"
                    >
                      {RAIN_FOUNDERS.map((f) => (
                        <option key={f} value={f}>
                          Host: {f}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={2}
                      value={dinCapacity}
                      onChange={(e) => setDinCapacity(e.target.value)}
                      placeholder="Seat capacity"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      value={dinBudgetUsd}
                      onChange={(e) => setDinBudgetUsd(e.target.value)}
                      placeholder="Budget (USD)"
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs"
                    />
                    <input
                      type="text"
                      value={dinNotes}
                      onChange={(e) => setDinNotes(e.target.value)}
                      placeholder="Curated theme, dress code, or menu notes..."
                      className="h-8 rounded-[6px] border border-input bg-background px-2.5 text-xs sm:col-span-2"
                    />
                    <div className="flex justify-end gap-2 sm:col-span-2">
                      <Button variant="ghost" size="sm" onClick={() => setShowAddDinner(false)}>
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={createDinnerMutation.isPending}
                      >
                        Create Dinner
                      </Button>
                    </div>
                  </form>
                </SmoothDisclosure>

                {dinners.length === 0 ? (
                  <div className="studio-panel p-8 text-center">
                    <Utensils className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
                    <p className="mt-2.5 text-sm font-medium text-heading">
                      No VIP dinners curated yet
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Host an intimate 10 to 14 seat executive dinner with your highest-fit target
                      buyers.
                    </p>
                  </div>
                ) : (
                  dinners.map((dinner) => {
                    const dinnerTitle = getDinnerTitle(dinner);
                    const dinnerHost = getDinnerHost(dinner);
                    const guests = dinner.guests ?? [];
                    const confirmedCount = guests.filter(
                      (g) => getGuestStatus(g) === 'confirmed',
                    ).length;
                    const cap = getDinnerCapacity(dinner);
                    const pct = Math.min(100, Math.round((confirmedCount / cap) * 100));
                    const guestDraft = guestDraftByDinner[dinner.id] ?? {
                      name: '',
                      company: '',
                      title: '',
                      rsvp: 'invited',
                    };

                    return (
                      <article key={dinner.id} className="studio-panel p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <h3 className="font-display text-base font-semibold text-heading">
                              {dinnerTitle}
                            </h3>
                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="size-3.5 text-primary" aria-hidden="true" />
                                {dinner.venue}
                                {dinner.address ? `, ${dinner.address}` : ''}
                              </span>
                              {dinner.date_time ? (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="size-3.5" aria-hidden="true" />
                                  {dinner.date_time}
                                </span>
                              ) : null}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {dinnerHost ? (
                              <span className="studio-pill font-mono text-[10.5px]">
                                Host: {dinnerHost}
                              </span>
                            ) : null}
                            <button
                              type="button"
                              aria-label={`Delete dinner ${dinnerTitle}`}
                              onClick={() => void deleteDinnerMutation.mutateAsync(dinner.id)}
                              className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {/* Seat Capacity Meter */}
                        <div className="mt-3.5 space-y-1.5 rounded-[8px] border border-border bg-surface-sunken p-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-heading">
                              {confirmedCount} / {cap} seats confirmed
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              {guests.length} total guests
                              {dinner.status ? ` · ${dinner.status}` : ''}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-card">
                            <div
                              className="h-full rounded-full bg-primary transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        {/* Guest List */}
                        <ul className="mt-3 divide-y divide-divider">
                          {guests.length === 0 ? (
                            <li className="py-3 text-center text-xs text-muted-foreground">
                              No guests added yet. Invite target executives below.
                            </li>
                          ) : (
                            guests.map((guest, gIdx) => {
                              const guestStatus = getGuestStatus(guest);
                              return (
                                <li
                                  key={guest.id ?? `${guest.name}-${gIdx}`}
                                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="font-medium text-heading">{guest.name}</p>
                                    <p className="text-[11px] text-muted-foreground">
                                      {[guest.title, guest.company].filter(Boolean).join(' · ')}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <select
                                      aria-label={`RSVP status for ${guest.name}`}
                                      value={guestStatus}
                                      onChange={(e) =>
                                        void handleUpdateGuestRsvp(dinner, gIdx, e.target.value)
                                      }
                                      className={cn(
                                        'h-7 rounded-[6px] border px-2 text-[11px] font-medium focus:border-primary focus:outline-none',
                                        rsvpBadgeClass(guestStatus),
                                      )}
                                    >
                                      {RSVP_STATUSES.map((r) => (
                                        <option
                                          key={r.value}
                                          value={r.value}
                                          className="bg-card text-foreground"
                                        >
                                          {r.label}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      aria-label={`Remove ${guest.name}`}
                                      onClick={() => void handleRemoveGuest(dinner, gIdx)}
                                      className="inline-flex size-7 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                                    >
                                      <Trash2 className="size-3" aria-hidden="true" />
                                    </button>
                                  </div>
                                </li>
                              );
                            })
                          )}
                        </ul>

                        {/* Quick Add Guest Inline Row */}
                        <div className="mt-3 grid gap-2 border-t border-divider pt-3 sm:grid-cols-[1.2fr_1fr_auto_auto]">
                          <input
                            type="text"
                            value={guestDraft.name}
                            onChange={(e) =>
                              setGuestDraftByDinner((prev) => ({
                                ...prev,
                                [dinner.id]: { ...guestDraft, name: e.target.value },
                              }))
                            }
                            placeholder="Add guest name..."
                            className="h-7 rounded-[6px] border border-border bg-background px-2.5 text-xs focus:border-primary focus:outline-none"
                          />
                          <input
                            type="text"
                            value={guestDraft.company}
                            onChange={(e) =>
                              setGuestDraftByDinner((prev) => ({
                                ...prev,
                                [dinner.id]: { ...guestDraft, company: e.target.value },
                              }))
                            }
                            placeholder="Company"
                            className="h-7 rounded-[6px] border border-border bg-background px-2.5 text-xs focus:border-primary focus:outline-none"
                          />
                          <select
                            value={guestDraft.rsvp}
                            aria-label="New guest RSVP status"
                            onChange={(e) =>
                              setGuestDraftByDinner((prev) => ({
                                ...prev,
                                [dinner.id]: { ...guestDraft, rsvp: e.target.value },
                              }))
                            }
                            className="h-7 rounded-[6px] border border-border bg-background px-2 text-xs focus:border-primary focus:outline-none"
                          >
                            {RSVP_STATUSES.map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!guestDraft.name.trim() || updateDinnerMutation.isPending}
                            onClick={() => void handleAddGuestToDinner(dinner)}
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            Add
                          </Button>
                        </div>
                      </article>
                    );
                  })
                )}
              </section>

              {/* Right Column: Discovered Luma & Side-Events Radar */}
              <section className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div>
                    <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                      Live Web Signal Radar
                    </p>
                    <h2 className="font-display text-base font-semibold text-heading">
                      Luma &amp; Side-Events ({discoveredSideEvents.length})
                    </h2>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={reverseEngineerMutation.isPending}
                    onClick={() => void handleRunReverseEngineer(['side_events'])}
                  >
                    <Radar className="size-3.5" aria-hidden="true" />
                    Scan Side-Events
                  </Button>
                </div>

                <div className="studio-panel overflow-hidden">
                  {discoveredSideEvents.length === 0 ? (
                    <div className="p-10 text-center">
                      <Compass className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
                      <p className="mt-2.5 text-sm font-medium text-heading">
                        No side-events surfaced yet
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Click "Scan Side-Events" to pull invite-only Luma mixers, founder breakfasts,
                        and VC after-parties from Server-side Web Intel.
                      </p>
                    </div>
                  ) : (
                    <ul className="divide-y divide-divider">
                      {discoveredSideEvents.map((se, idx) => {
                        const url = safeHttpUrl(se.url);
                        return (
                          <li
                            key={`${se.url}-${idx}`}
                            className="p-3.5 transition-colors hover:bg-surface-subtle/60"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-heading">{se.title}</p>
                                {se.host ? (
                                  <p className="mt-0.5 font-mono text-[11px] text-primary">
                                    Hosted by {se.host}
                                  </p>
                                ) : null}
                              </div>
                              {url ? (
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground hover:bg-primary-hover"
                                >
                                  Open
                                  <ExternalLink className="size-3" aria-hidden="true" />
                                </a>
                              ) : null}
                            </div>
                            {se.snippet ? (
                              <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                                {se.snippet}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
        ) : activeTab === 'proof' ? (
        /* ================================================================= */
        /* TAB 5: EVENT PROOF ROOM & CLOSING                                 */
        /* ================================================================= */
        <div role="tabpanel" aria-label="Proof Room" className="space-y-4">
          {!activeEvent ? (
            <div className="studio-panel p-8 text-center">
              <p className="text-sm font-medium text-heading">
                Select or create an event to publish a bespoke Event Proof Room.
              </p>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
              {/* Left: Bespoke Proof Room Builder */}
              <section className="studio-panel space-y-4 p-5">
                <div>
                  <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                    Bespoke Event Microsite Studio
                  </p>
                  <h2 className="mt-1 font-display text-lg font-semibold text-heading">
                    Event Proof Room Publisher
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Publish a dedicated <code className="font-mono">/p/&lt;event-slug&gt;</code>{' '}
                    editorial landing room tailored for booth QR scans, speaker follow-ups, and VIP
                    dinner guests.
                  </p>
                </div>

                {/* Theme Selector (4 Rain Soul Themes) */}
                <div className="space-y-2">
                  <Label>Editorial Theme</Label>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {PROOF_ROOM_THEMES.map((theme) => {
                      const active = proofTheme === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => setProofTheme(theme.id)}
                          className={cn(
                            'flex items-center gap-3 rounded-[8px] border p-3 text-left transition-colors',
                            active
                              ? 'border-primary bg-success-soft/30 ring-1 ring-primary/20 dark:bg-primary/10'
                              : 'border-border bg-card hover:border-border-strong',
                          )}
                        >
                          <div
                            className={cn(
                              'flex size-10 shrink-0 items-end justify-end rounded-[6px] p-1.5',
                              theme.swatchBg,
                            )}
                          >
                            <span className={cn('size-2.5 rounded-full', theme.swatchAccent)} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-heading">{theme.label}</p>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                              {theme.subtitle}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Headline & Booking Slug */}
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Label htmlFor="proof-headline">Custom Proof Room Headline</Label>
                    <Input
                      id="proof-headline"
                      value={proofHeadline}
                      onChange={(e) => setProofHeadline(e.target.value)}
                      placeholder={`${activeEvent.name} Executive Brief & Proof Room`}
                      className="h-9 rounded-[6px] text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="proof-booking-slug">Attached Elephant Booking Slug</Label>
                    <Input
                      id="proof-booking-slug"
                      value={proofBookingSlug}
                      onChange={(e) => setProofBookingSlug(e.target.value)}
                      placeholder="founders-discovery"
                      className="h-9 rounded-[6px] font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3.5">
                  <span className="text-xs text-muted-foreground">
                    Automatically embeds event details, proof stats, and live booking CTA.
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={generateProofRoomMutation.isPending}
                    onClick={() => void handleGenerateProofRoom()}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Launch / Refresh Bespoke Event Proof Room
                  </Button>
                </div>
              </section>

              {/* Right: Live Proof Room Card + Closing Pack Shortcuts */}
              <div className="space-y-4">
                <section className="rounded-[10px] border border-averse-mid bg-averse p-5 text-white">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-pousse">
                      Live Room Telemetry
                    </p>
                    <span
                      className={cn(
                        'rounded-[5px] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                        activeProofLanding
                          ? 'bg-pousse text-averse'
                          : 'bg-white/10 text-white/70',
                      )}
                    >
                      {activeProofLanding ? 'Published' : 'Draft'}
                    </span>
                  </div>

                  {activeProofLanding ? (
                    <div className="mt-4 space-y-4">
                      <div>
                        <h3 className="font-display text-base font-semibold text-white">
                          {activeProofLanding.title || `${activeEvent.name} Proof Room`}
                        </h3>
                        <p className="mt-1 font-mono text-xs text-pousse">
                          {activeProofLanding.url}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 divide-x divide-white/12 overflow-hidden rounded-[8px] border border-white/12 bg-white/5">
                        <div className="p-3.5">
                          <p className="font-mono text-2xl font-semibold tabular-nums text-white">
                            {activeProofLanding.views_count}
                          </p>
                          <p className="mt-0.5 text-[11px] text-white/70">Proof Room Views</p>
                        </div>
                        <div className="p-3.5">
                          <p className="font-mono text-2xl font-semibold tabular-nums text-pousse">
                            {activeProofLanding.leads_count}
                          </p>
                          <p className="mt-0.5 text-[11px] text-white/70">Captured Event Leads</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Link
                          to={activeProofLanding.url}
                          className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-pousse px-3.5 text-xs font-semibold text-averse hover:bg-pousse/90"
                        >
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                          Open Live Proof Room
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              typeof window !== 'undefined' && activeProofLanding.url.startsWith('/')
                                ? `${window.location.origin}${activeProofLanding.url}`
                                : activeProofLanding.url,
                              'Proof Room URL',
                            )
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-white/20 bg-white/8 px-3 text-xs font-medium text-white hover:bg-white/15"
                        >
                          <Copy className="size-3.5" aria-hidden="true" />
                          Copy Share URL
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 space-y-2 py-4">
                      <p className="text-sm font-medium text-white">No Proof Room published yet</p>
                      <p className="text-xs leading-relaxed text-white/70">
                        Choose an editorial theme on the left and click "Launch / Refresh Bespoke
                        Event Proof Room" to mint a live shareable room for booth visitors.
                      </p>
                    </div>
                  )}
                </section>

                {/* Closing Assets Shortcuts */}
                <section className="studio-panel overflow-hidden">
                  <div className="border-b border-border px-4 py-2.5">
                    <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                      Closing Pack Integrations
                    </p>
                  </div>
                  <div className="divide-y divide-divider">
                    <Link
                      to="/library"
                      className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-subtle"
                    >
                      <div className="flex items-center gap-3">
                        <Clapperboard className="size-4 shrink-0 text-primary" aria-hidden="true" />
                        <div>
                          <p className="text-xs font-medium text-heading">Attach Video Reels</p>
                          <p className="text-[11px] text-muted-foreground">
                            Curate tracked customer proof reels for booth demos
                          </p>
                        </div>
                      </div>
                      <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </Link>

                    <Link
                      to="/calendar"
                      className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-subtle"
                    >
                      <div className="flex items-center gap-3">
                        <Calendar className="size-4 shrink-0 text-primary" aria-hidden="true" />
                        <div>
                          <p className="text-xs font-medium text-heading">Elephant Booking</p>
                          <p className="text-[11px] text-muted-foreground">
                            Configure booth coffee windows &amp; round-robin founder slots
                          </p>
                        </div>
                      </div>
                      <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </Link>

                    <Link
                      to="/sign"
                      className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-subtle"
                    >
                      <div className="flex items-center gap-3">
                        <FilePenLine className="size-4 shrink-0 text-primary" aria-hidden="true" />
                        <div>
                          <p className="text-xs font-medium text-heading">
                            Native E-Signature Pilot Pack
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Send SHA-256 sealed NDAs &amp; pilot agreements right from the floor
                          </p>
                        </div>
                      </div>
                      <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </div>
                </section>
              </div>
            </div>
          )}
        </div>
        ) : (
        /* ================================================================= */
        /* TAB 6: LIVE WEB INTEL & EVENT ROI                                 */
        /* ================================================================= */
        <div role="tabpanel" aria-label="Web Intel and ROI" className="space-y-5">
          {/* Live Web Intelligence Console (Powered by Monid Free Tier) */}
          <section className="studio-panel p-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
              <div>
                <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-primary">
                  Server-Side Web Intel · Monid Free Tier
                </p>
                <h2 className="mt-1 font-display text-lg font-semibold text-heading">
                  Live Web Intelligence Console
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Run real-time web and news intelligence searches with automatic 6h caching,
                  clean Markdown extraction, and zero client-side credentials.
                </p>
              </div>

              {webIntelStatusQuery.data ? (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  <span className="studio-pill">
                    Circuit: {webIntelStatusQuery.data.circuit_state}
                  </span>
                  <span className="studio-pill">
                    {webIntelStatusQuery.data.free_tier_endpoints?.length ??
                      webIntelStatusQuery.data.free_tools?.length ??
                      0}{' '}
                    free endpoints
                  </span>
                  <span className="studio-pill">
                    {webIntelStatusQuery.data.cache_entries} cached
                  </span>
                </div>
              ) : null}
            </div>

            {/* Search Bar & Controls */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunWebIntelSearch();
              }}
              className="mt-4 space-y-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[260px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={intelQuery}
                    onChange={(e) => setIntelQuery(e.target.value)}
                    placeholder="Search live web signals, funding rounds, speaker lineups..."
                    className="h-9 w-full rounded-[6px] border border-input bg-surface-subtle pl-9 pr-3 text-sm text-foreground focus:border-primary focus:bg-card focus:outline-none"
                  />
                </div>

                <div role="group" aria-label="Search corpus" className="studio-seg">
                  {(['web', 'news'] as const).map((corpus) => (
                    <button
                      key={corpus}
                      type="button"
                      data-active={intelDomainType === corpus ? 'true' : 'false'}
                      onClick={() => setIntelDomainType(corpus)}
                      className="studio-seg-btn studio-press capitalize"
                    >
                      {corpus}
                    </button>
                  ))}
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={webIntelSearchMutation.isPending}
                >
                  <Zap className="size-3.5" aria-hidden="true" />
                  Run Live Web Search
                </Button>
              </div>

              {/* Presets + Options */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">
                    Presets:
                  </span>
                  {WEB_INTEL_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => void handleRunWebIntelSearch(preset)}
                      className="studio-press rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-border-strong hover:bg-accent"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <Switch
                      checked={intelFetchMarkdown}
                      onCheckedChange={setIntelFetchMarkdown}
                      aria-label="Extract top-page Markdown"
                    />
                    <span>Top-page Markdown</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <Switch
                      checked={intelBypassCache}
                      onCheckedChange={setIntelBypassCache}
                      aria-label="Bypass cache"
                    />
                    <span>Bypass cache</span>
                  </label>
                </div>
              </div>
            </form>

            {/* Live Search Results */}
            {lastIntelSearch ? (
              <div className="mt-4 space-y-3 border-t border-divider pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-surface-sunken px-3.5 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'studio-pill font-mono text-[10.5px]',
                        lastIntelSearch.mode === 'live_monid' &&
                          'border-primary/25 bg-success-soft text-success-text',
                      )}
                    >
                      {formatModeLabel(lastIntelSearch.mode)}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-heading">
                      {lastIntelSearch.results.length} results · {lastIntelSearch.duration_ms}ms ·
                      Cost {formatUsdAmount(lastIntelSearch.cost_usd)}
                    </span>
                    {lastIntelSearch.cached_hits > 0 ? (
                      <span className="font-mono text-muted-foreground">
                        ({lastIntelSearch.cached_hits} cached)
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {lastIntelSearch.queries_executed.slice(0, 3).map((q) => (
                      <span key={q} className="studio-pill font-mono text-[10px]">
                        {q}
                      </span>
                    ))}
                  </div>
                </div>

                {lastIntelSearch.errors.length > 0 ? (
                  <p className="rounded-[8px] border border-eclaircie/50 bg-warning-soft px-3.5 py-2 text-xs text-warning-text">
                    Notices: {lastIntelSearch.errors.join(' | ')}
                  </p>
                ) : null}

                <div className="divide-y divide-divider rounded-[8px] border border-border bg-card">
                  {lastIntelSearch.results.map((item, idx) => {
                    const url = safeHttpUrl(item.url);
                    const fetchedMatch = (lastIntelSearch.fetched_pages ?? []).find(
                      (page) => page.url === item.url || page.final_url === item.url,
                    );
                    const markdownText = item.markdown_excerpt || fetchedMatch?.text || null;
                    const hasMarkdown = Boolean(markdownText);
                    const isExpanded = expandedMarkdownUrl === item.url;
                    return (
                      <article
                        key={`${item.url}-${idx}`}
                        className="p-3.5 transition-colors hover:bg-surface-subtle/50"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                              <span className="font-medium text-primary">
                                {item.site_name || 'web'}
                              </span>
                              {item.date ? <span>· {item.date}</span> : null}
                            </div>
                            {url ? (
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-sm font-medium text-heading hover:underline"
                              >
                                <span>{item.title}</span>
                                <ExternalLink
                                  className="size-3.5 shrink-0 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              </a>
                            ) : (
                              <p className="text-sm font-medium text-heading">{item.title}</p>
                            )}
                          </div>

                          {hasMarkdown ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedMarkdownUrl((prev) =>
                                  prev === item.url ? null : item.url,
                                )
                              }
                            >
                              <FileText className="size-3.5" aria-hidden="true" />
                              {isExpanded ? 'Hide Markdown' : 'Read Markdown'}
                            </Button>
                          ) : null}
                        </div>

                        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                          {item.snippet}
                        </p>

                        {item.matched_queries.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {item.matched_queries.map((mq) => (
                              <span key={mq} className="studio-pill font-mono text-[10px]">
                                {mq}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        {hasMarkdown ? (
                          <SmoothDisclosure open={isExpanded}>
                            <pre className="mt-2.5 max-h-64 overflow-auto whitespace-pre-wrap rounded-[6px] border border-border bg-surface-sunken p-3 font-mono text-[11px] leading-relaxed text-foreground">
                              {markdownText}
                            </pre>
                          </SmoothDisclosure>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Compact Discover Free Data Tools Panel */}
            <div className="mt-5 rounded-[8px] border border-border bg-surface-sunken p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Wrench className="size-4 text-primary" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-heading">
                    Discover Free Data Tools ($0/call)
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={toolsQuery}
                    onChange={(e) => setToolsQuery(e.target.value)}
                    placeholder="Query free data tools..."
                    className="h-7 w-60 rounded-[6px] border border-border bg-card px-2.5 text-xs focus:border-primary focus:outline-none"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-heading">
                    <Switch
                      checked={toolsFreeOnly}
                      onCheckedChange={setToolsFreeOnly}
                      aria-label="Free tools only"
                    />
                    <span>$0 only</span>
                  </label>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={webIntelToolsMutation.isPending}
                    onClick={() => void handleDiscoverFreeTools()}
                  >
                    Discover Tools
                  </Button>
                </div>
              </div>

              {lastToolsResult && lastToolsResult.tools.length > 0 ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {lastToolsResult.tools.map((tool, idx) => (
                    <div
                      key={`${tool.provider}-${tool.endpoint}-${idx}`}
                      className="flex flex-col justify-between gap-2 rounded-[8px] border border-border bg-card p-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-medium text-heading">
                            {tool.provider_name || tool.name || tool.provider}
                          </span>
                          <span className="studio-pill border-primary/25 bg-success-soft/75 font-mono text-[10px] text-success-text">
                            {tool.price_usd === null || tool.price_usd === 0
                              ? '$0/call'
                              : formatUsdAmount(tool.price_usd)}
                          </span>
                        </div>
                        <p className="truncate font-mono text-[10px] text-primary">
                          {tool.endpoint}
                        </p>
                        <p className="line-clamp-2 text-[11px] text-muted-foreground">
                          {tool.description}
                        </p>
                      </div>
                      {tool.limits ? (
                        <p className="font-mono text-[10px] text-muted-foreground">{tool.limits}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </section>

          {/* Event ROI & Attribution Panel */}
          {activeEvent ? (
            <section className="studio-panel space-y-5 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                    Event Financial Attribution · {activeEvent.name}
                  </p>
                  <h2 className="mt-1 font-display text-lg font-semibold text-heading">
                    Event ROI &amp; Signal Channel Attribution
                  </h2>
                </div>
                <span
                  className={cn(
                    'studio-pill font-mono text-xs tabular-nums',
                    roiMultiple >= 5 && 'border-primary/25 bg-success-soft text-success-text',
                  )}
                >
                  {roiMultiple.toFixed(1)}x ROI Multiple
                </span>
              </div>

              {/* Connected 4-Column Financial Attribution Strip */}
              <div className="studio-stats">
                <div className="studio-stat">
                  <p className="studio-stat-k">Event Budget</p>
                  <p className="studio-stat-v">{formatUsdMinor(roiBudgetMinor)}</p>
                </div>
                <div className="studio-stat">
                  <p className="studio-stat-k">Influenced Pipeline</p>
                  <p className="studio-stat-v !text-primary">
                    {formatUsdMinor(roiPipelineMinor)}
                  </p>
                </div>
                <div className="studio-stat">
                  <p className="studio-stat-k">Signed Revenue</p>
                  <p className="studio-stat-v">{formatUsdMinor(roiWonMinor)}</p>
                </div>
                <div className="studio-stat">
                  <p className="studio-stat-k">Cost / Booked Meeting</p>
                  <p className="studio-stat-v">
                    {roiCostPerMeetingMinor > 0 ? formatUsdMinor(roiCostPerMeetingMinor) : '$0'}
                  </p>
                </div>
              </div>

              {/* Signal Channel Attribution Bars & Founder Leaderboard */}
              <div className="grid gap-5 lg:grid-cols-2">
                <div className="space-y-3 rounded-[8px] border border-border bg-surface-sunken/50 p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-heading">
                      Signal Channel Attribution
                    </h3>
                    <Target className="size-4 text-muted-foreground" aria-hidden="true" />
                  </div>

                  {channelAttribution.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      Attribution populates automatically once attendees are discovered.
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {channelAttribution.map((row) => {
                        const maxProspects = Math.max(
                          1,
                          ...channelAttribution.map((item) => item.prospects),
                        );
                        const barWidth = Math.max(
                          6,
                          Math.round((row.prospects / maxProspects) * 100),
                        );
                        return (
                          <li key={row.channel} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-heading">
                                {row.label || signalTierLabel(row.channel)}
                              </span>
                              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                                {row.prospects} buyers · {row.meetings} mtgs
                                {row.pipeline_minor > 0
                                  ? ` · ${formatUsdMinor(row.pipeline_minor)}`
                                  : ''}
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-card">
                              <div
                                className="h-full rounded-full bg-primary transition-all duration-300"
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="overflow-hidden rounded-[8px] border border-border bg-card">
                  <div className="flex items-center justify-between border-b border-border bg-surface-sunken/70 px-4 py-2.5">
                    <h3 className="font-display text-sm font-semibold text-heading">
                      Founder Execution Leaderboard
                    </h3>
                    <MessageSquare className="size-4 text-muted-foreground" aria-hidden="true" />
                  </div>

                  <div className="overflow-x-auto">
                    <table className="studio-tbl">
                      <thead>
                        <tr className="bg-surface-subtle">
                          <th scope="col">Founder</th>
                          <th scope="col" className="text-right">
                            Owned
                          </th>
                          <th scope="col" className="text-right">
                            Booked
                          </th>
                          <th scope="col" className="text-right">
                            Met
                          </th>
                          <th scope="col" className="text-right">
                            Pilots
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {founderLeaderboard.map((row) => (
                          <tr key={row.founder}>
                            <td className="font-medium text-heading">{row.founder}</td>
                            <td className="text-right font-mono tabular-nums text-muted-foreground">
                              {row.prospects}
                            </td>
                            <td className="text-right font-mono font-semibold tabular-nums text-primary">
                              {row.meetings_booked}
                            </td>
                            <td className="text-right font-mono tabular-nums text-heading">
                              {row.met_onsite ?? 0}
                            </td>
                            <td className="text-right font-mono tabular-nums text-heading">
                              {row.pilots_sent ?? 0}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </section>
          ) : null}
        </div>
        )}
        </DirectionalView>
      </Tabs>

      {/* ================================================================= */}
      {/* MODAL: CREATE NEW EVENT                                           */}
      {/* ================================================================= */}
      <Dialog open={newEventOpen} onOpenChange={setNewEventOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create Event Workspace</DialogTitle>
            <DialogDescription>
              Set up a conference command center for live web attendee reverse-engineering, booth
              sessions, VIP dinners, and Rain Proof Room closing.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleCreateEvent(e)} className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="ev-name">Event Name *</Label>
                <Input
                  id="ev-name"
                  required
                  value={evName}
                  onChange={(e) => setEvName(e.target.value)}
                  placeholder="e.g. VivaTech Paris 2026"
                  className="h-10 text-sm"
                />
              </div>

              <div>
                <Label htmlFor="ev-city">City *</Label>
                <Input
                  id="ev-city"
                  required
                  value={evCity}
                  onChange={(e) => setEvCity(e.target.value)}
                  placeholder="Paris"
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="ev-country">Country</Label>
                <Input
                  id="ev-country"
                  value={evCountry}
                  onChange={(e) => setEvCountry(e.target.value)}
                  placeholder="France"
                  className="h-10 text-sm"
                />
              </div>

              <div>
                <Label htmlFor="ev-venue">Venue</Label>
                <Input
                  id="ev-venue"
                  value={evVenue}
                  onChange={(e) => setEvVenue(e.target.value)}
                  placeholder="Paris Expo Porte de Versailles"
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="ev-booth">Booth Number</Label>
                <Input
                  id="ev-booth"
                  value={evBooth}
                  onChange={(e) => setEvBooth(e.target.value)}
                  placeholder="Hall 1 - D42"
                  className="h-10 text-sm"
                />
              </div>

              <div>
                <Label htmlFor="ev-start">Start Date *</Label>
                <Input
                  id="ev-start"
                  type="date"
                  required
                  value={evStartDate}
                  onChange={(e) => setEvStartDate(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="ev-end">End Date *</Label>
                <Input
                  id="ev-end"
                  type="date"
                  required
                  value={evEndDate}
                  onChange={(e) => setEvEndDate(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>

              <div>
                <Label htmlFor="ev-website">Website URL</Label>
                <Input
                  id="ev-website"
                  type="url"
                  value={evWebsiteUrl}
                  onChange={(e) => setEvWebsiteUrl(e.target.value)}
                  placeholder="https://vivatechnology.com"
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="ev-luma">Luma Hub URL</Label>
                <Input
                  id="ev-luma"
                  type="url"
                  value={evLumaUrl}
                  onChange={(e) => setEvLumaUrl(e.target.value)}
                  placeholder="https://lu.ma/vivatech"
                  className="h-10 text-sm"
                />
              </div>

              <div>
                <Label htmlFor="ev-meetings">Meetings Target</Label>
                <Input
                  id="ev-meetings"
                  type="number"
                  min={1}
                  value={evMeetingsTarget}
                  onChange={(e) => setEvMeetingsTarget(e.target.value)}
                  className="h-10 font-mono text-sm"
                />
              </div>
              <div>
                <Label htmlFor="ev-budget">Budget (USD)</Label>
                <Input
                  id="ev-budget"
                  type="number"
                  min={0}
                  value={evBudgetUsd}
                  onChange={(e) => setEvBudgetUsd(e.target.value)}
                  className="h-10 font-mono text-sm"
                />
              </div>

              <div>
                <Label htmlFor="ev-personas">Target Personas</Label>
                <Input
                  id="ev-personas"
                  value={evPersonas}
                  onChange={(e) => setEvPersonas(e.target.value)}
                  placeholder="CRO, VP Sales, Head of RevOps"
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="ev-industries">Target Industries</Label>
                <Input
                  id="ev-industries"
                  value={evIndustries}
                  onChange={(e) => setEvIndustries(e.target.value)}
                  placeholder="FinTech, Enterprise SaaS"
                  className="h-10 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <Label htmlFor="ev-notes">Strategic Objective &amp; Notes</Label>
                <Input
                  id="ev-notes"
                  value={evNotes}
                  onChange={(e) => setEvNotes(e.target.value)}
                  placeholder="Primary goal, VIP dinner anchor, or keynote hook..."
                  className="h-10 text-sm"
                />
              </div>
            </div>

            <DialogFooter>
              <Button variant="secondary" onClick={() => setNewEventOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={createEventMutation.isPending}>
                Create Event Workspace
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ================================================================= */}
      {/* MODAL: CONFIRM DELETE EVENT                                       */}
      {/* ================================================================= */}
      <Dialog
        open={Boolean(deleteConfirmEvent)}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirmEvent(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Event Workspace?</DialogTitle>
            <DialogDescription>
              This removes "{deleteConfirmEvent?.name}" and its event-scoped attendees, sessions,
              and VIP dinners. Records already promoted to Elephant CRM stay safely intact.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleteConfirmEvent(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteEventMutation.isPending}
              onClick={() => void handleDeleteEventConfirmed()}
            >
              Delete Event
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
