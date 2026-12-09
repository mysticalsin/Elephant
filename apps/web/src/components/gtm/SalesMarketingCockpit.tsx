import { useQuery } from '@tanstack/react-query';
import type {
  CompanyRecord,
  ContactRecord,
  DealRecord,
  InboxThreadRecord,
  OutboxMessageRecord,
} from '@vision/gtm-contract';
import {
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Columns2,
  Compass,
  FilePenLine,
  Film,
  Globe,
  Layers,
  ListTodo,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { useWorkspace } from '@/components/shell/WorkspaceContext';
import {
  DirectionalView,
  LuxuryEntrance,
  PhysicsDrawer,
  PhysicsScrollRail,
  SmoothDisclosure,
  useDirectionalState,
} from '@/components/ui/motion-primitives';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { gtmV2Fetch } from '@/lib/gtm-v2';
import {
  useCreateMacroTask,
  type MacroTaskPriority,
  type MacroTaskSourceRef,
} from '@/lib/macro-workspace';
import {
  LUXURY_DURATIONS,
  LUXURY_EASE,
  organicStaggerMs,
  prefersReducedMotion,
} from '@/lib/motion';

// ---------------------------------------------------------------------------
// Public Props Contract
// ---------------------------------------------------------------------------

export interface SalesMarketingCockpitProps {
  deals: readonly DealRecord[];
  contacts: readonly ContactRecord[];
  companies: readonly CompanyRecord[];
  pendingDrafts: readonly OutboxMessageRecord[];
  openThreads: readonly InboxThreadRecord[];
  activeSkillsCount: number;
  pipelineTotalMinor: number;
  pipelineCurrency: string;
  canOutreach: boolean;
  canShares: boolean;
  canCrm: boolean;
  canAgent: boolean;
  onSeedBrief: (brief: string) => void;
}

// ---------------------------------------------------------------------------
// Normalized Live Data Contracts (Defensive Parsing for Live + Partial Mocks)
// ---------------------------------------------------------------------------

const COCKPIT_LENSES = ['bridge', 'marketing', 'sales', 'closing'] as const;
type CockpitLens = (typeof COCKPIT_LENSES)[number];

type MarketingFilter = 'all' | 'event' | 'landing' | 'video';

interface CockpitEvent {
  id: string;
  title: string;
  city: string;
  dates: string;
  status: string;
  prospectCount: number;
  bookedMeetings: number;
  meetingsTarget: number;
  pipelineMinor: number;
  currency: string;
  proofRoomSlug: string | null;
  targetPersonas: string[];
  targetIndustries: string[];
}

interface CockpitLanding {
  id: string;
  title: string;
  slug: string;
  targetCompany: string;
  targetPersona: string;
  views: number;
  leads: number;
  status: string;
  hasVideo: boolean;
  hasBooking: boolean;
  hasEnvelope: boolean;
}

interface CockpitEnvelope {
  id: string;
  title: string;
  status: string;
  valueEur: number;
  recipientName: string;
  companyName: string;
  dealId: string | null;
  templateKind: string;
  updatedAt: string | null;
}

interface CockpitVideo {
  id: string;
  title: string;
  section: string;
  durationSec: number | null;
  customers: string[];
  offerName: string;
  ownerName: string;
  isClaudeStudio: boolean;
}

interface MarketingInitiativeItem {
  id: string;
  kind: 'event' | 'landing' | 'video';
  title: string;
  subtitle: string;
  statusLabel: string;
  statusDot: string;
  primaryMetric: string;
  secondaryMetric: string;
  attributionNote: string;
  recommendedPlay: string;
  route: string;
  splitRoute: string;
  briefPrompt: string;
  taskTitle: string;
  taskDescription: string;
  sourceRef: MacroTaskSourceRef | null;
  healthRatio: number;
}

interface RailInitiativeCard {
  id: string;
  kind: 'event' | 'landing' | 'video' | 'deal' | 'envelope' | 'playbook';
  categoryLabel: string;
  dotColor: string;
  title: string;
  subtitle: string;
  primaryMetric: string;
  secondaryMetric: string;
  healthRatio: number;
  attributionRole: string;
  recommendedMove: string;
  route: string;
  splitRoute: string;
  briefPrompt: string;
  taskTitle: string;
  taskDescription: string;
  taskPriority: MacroTaskPriority;
  sourceRef: MacroTaskSourceRef | null;
  telemetry: ReadonlyArray<{ label: string; value: string; detail: string }>;
}

// ---------------------------------------------------------------------------
// Defensive Parsers & Formatters
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return '';
}

function readNumber(obj: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function readStringArray(obj: Record<string, unknown>, key: string): string[] {
  const val = obj[key];
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      const rec = asRecord(item);
      if (rec) return readString(rec, 'name', 'title', 'label');
      return '';
    })
    .filter(Boolean);
}

function extractList(raw: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(raw)) return raw;
  const rec = asRecord(raw);
  if (!rec) return [];
  for (const key of keys) {
    const candidate = rec[key];
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

function formatDateSpan(startRaw: string, endRaw: string, fallback: string): string {
  if (fallback) return fallback;
  const fmt = (iso: string) => {
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return iso;
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(ts));
  };
  if (startRaw && endRaw && startRaw !== endRaw) {
    return `${fmt(startRaw)} - ${fmt(endRaw)}`;
  }
  if (startRaw) return fmt(startRaw);
  return 'Scheduled';
}

function parseEvents(raw: unknown): CockpitEvent[] {
  const list = extractList(raw, 'events', 'items');
  const results: CockpitEvent[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const rec = asRecord(list[i]);
    if (!rec) continue;
    const counts = asRecord(rec.counts);
    const roi = asRecord(rec.roi_summary);
    const id = readString(rec, 'id') || `evt_${i}`;
    const title = readString(rec, 'title', 'name') || 'Field Event';
    const city = readString(rec, 'city');
    const country = readString(rec, 'country');
    const location = city && country ? `${city}, ${country}` : city || country || 'Field';
    const dates = formatDateSpan(
      readString(rec, 'start_date'),
      readString(rec, 'end_date'),
      readString(rec, 'dates'),
    );
    const prospectCount =
      readNumber(rec, 'prospect_count', 'prospects_count') ||
      (counts ? readNumber(counts, 'prospects') : 0);
    const bookedMeetings =
      readNumber(rec, 'booked_meetings', 'meetings_booked') ||
      (counts ? readNumber(counts, 'meetings_booked') : 0) ||
      (roi ? readNumber(roi, 'meetings_booked') : 0);
    const meetingsTarget = readNumber(rec, 'meetings_target') || Math.max(bookedMeetings, 8);
    const pipelineMinor =
      readNumber(rec, 'pipeline_minor') ||
      (roi ? readNumber(roi, 'deals_influenced_minor') : 0);

    results.push({
      id,
      title,
      city: location,
      dates,
      status: readString(rec, 'status') || 'upcoming',
      prospectCount,
      bookedMeetings,
      meetingsTarget,
      pipelineMinor,
      currency: readString(rec, 'currency') || 'EUR',
      proofRoomSlug: readString(rec, 'proof_room_slug') || null,
      targetPersonas: readStringArray(rec, 'target_personas'),
      targetIndustries: readStringArray(rec, 'target_industries'),
    });
  }
  return results;
}

function parseLandings(raw: unknown): CockpitLanding[] {
  const list = extractList(raw, 'landings', 'items');
  const results: CockpitLanding[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const rec = asRecord(list[i]);
    if (!rec) continue;
    const embeds = asRecord(rec.embeds);
    const id = readString(rec, 'id') || `lnd_${i}`;
    const slug = readString(rec, 'slug') || id;
    const title = readString(rec, 'title', 'headline') || slug;
    results.push({
      id,
      title,
      slug,
      targetCompany: readString(rec, 'target_company'),
      targetPersona: readString(rec, 'target_persona'),
      views: readNumber(rec, 'views', 'views_count'),
      leads: readNumber(rec, 'leads', 'conversions', 'leads_count'),
      status: readString(rec, 'status') || 'published',
      hasVideo: Boolean(embeds && readString(embeds, 'video_id')),
      hasBooking: Boolean(embeds && readString(embeds, 'booking_slug')),
      hasEnvelope: Boolean(embeds && readString(embeds, 'envelope_token')),
    });
  }
  return results;
}

function parseEnvelopes(raw: unknown): CockpitEnvelope[] {
  const list = extractList(raw, 'envelopes', 'items');
  const results: CockpitEnvelope[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const rec = asRecord(list[i]);
    if (!rec) continue;
    const id = readString(rec, 'id') || `env_${i}`;
    const title = readString(rec, 'title') || 'Master Agreement';
    const status = (readString(rec, 'status') || 'draft').toLowerCase();
    const directEur = readNumber(rec, 'value_eur', 'deal_value_eur');
    const amountMinor = readNumber(rec, 'amount_minor');
    const valueEur = directEur > 0 ? directEur : amountMinor > 0 ? Math.round(amountMinor / 100) : 0;

    let recipientName = readString(rec, 'recipient_name');
    if (!recipientName && Array.isArray(rec.signers) && rec.signers.length > 0) {
      const firstSigner = asRecord(rec.signers[0]);
      if (firstSigner) {
        recipientName = readString(firstSigner, 'name', 'email');
      }
    }
    const companyName = readString(rec, 'company_name');
    results.push({
      id,
      title,
      status,
      valueEur,
      recipientName: recipientName || companyName || 'Counterparty',
      companyName,
      dealId: readString(rec, 'deal_id') || null,
      templateKind: readString(rec, 'template_kind') || 'agreement',
      updatedAt: readString(rec, 'completed_at', 'sent_at', 'updated_at', 'created_at') || null,
    });
  }
  return results;
}

function parseVideos(raw: unknown): CockpitVideo[] {
  const list = extractList(raw, 'items', 'videos');
  const results: CockpitVideo[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const rec = asRecord(list[i]);
    if (!rec) continue;
    const id = readString(rec, 'id') || `vid_${i}`;
    const title = readString(rec, 'title') || 'Customer Proof Reel';
    const durationMs = readNumber(rec, 'durationMs', 'duration_ms');
    const durationSecDirect = readNumber(rec, 'durationSec', 'duration_sec');
    const durationSec =
      durationMs > 0 ? Math.round(durationMs / 1000) : durationSecDirect > 0 ? durationSecDirect : null;
    const offerRec = asRecord(rec.offer);
    const serviceRec = asRecord(rec.serviceLine);
    const offerName =
      (offerRec ? readString(offerRec, 'name') : '') ||
      (serviceRec ? readString(serviceRec, 'name') : '') ||
      readString(rec, 'offerName');
    const ownerName = readString(rec, 'ownerName', 'owner_name');
    const customers = readStringArray(rec, 'customers');
    const generatedBy = readString(rec, 'generatedBy', 'generated_by');
    const isClaudeStudio =
      /claude|studio|storyboard/i.test(`${title} ${ownerName} ${offerName} ${generatedBy}`) ||
      Boolean(rec.claudeStoryboard);

    results.push({
      id,
      title,
      section: readString(rec, 'section') || 'customers',
      durationSec,
      customers,
      offerName,
      ownerName,
      isClaudeStudio,
    });
  }
  return results;
}

function formatMinorMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: (currency || 'USD').toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amountMinor / 100);
  } catch {
    return `${Math.round(amountMinor / 100)} ${(currency || 'USD').toUpperCase()}`;
  }
}

function formatEur(amountEur: number): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
    }).format(amountEur);
  } catch {
    return `EUR ${Math.round(amountEur)}`;
  }
}

function formatDuration(sec: number | null): string {
  if (!sec || sec <= 0) return 'Proof reel';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatStageLabel(stage: string): string {
  return stage
    .trim()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => (w.toLowerCase() === 'sql' ? 'SQL' : `${w.charAt(0).toUpperCase()}${w.slice(1)}`))
    .join(' ');
}

function envelopeStatusMeta(status: string): { label: string; dot: string } {
  const key = status.toLowerCase();
  if (key === 'signed' || key === 'completed') {
    return { label: 'Sealed', dot: 'var(--studio-green)' };
  }
  if (key === 'viewed') {
    return { label: 'Viewed', dot: 'var(--studio-blue)' };
  }
  if (key === 'sent') {
    return { label: 'In Flight', dot: 'var(--studio-amber)' };
  }
  if (key === 'voided') {
    return { label: 'Voided', dot: 'var(--studio-red)' };
  }
  return { label: 'Draft', dot: 'var(--studio-gray)' };
}

function normalizeMatchToken(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokensOverlap(haystack: string, needle: string): boolean {
  const a = normalizeMatchToken(haystack);
  const b = normalizeMatchToken(needle);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const words = b.split(' ').filter((w) => w.length >= 4);
  return words.some((w) => a.includes(w));
}

// ---------------------------------------------------------------------------
// GPU-Only Progress Bar (Rule 6: scaleX + transformOrigin left center, never scale: 0)
// ---------------------------------------------------------------------------

function GpuHealthBar({
  ratio,
  color,
  index = 0,
  className,
}: {
  ratio: number;
  color: string;
  index?: number;
  className?: string;
}) {
  const reduced = prefersReducedMotion();
  const clamped = Math.max(0.05, Math.min(1, Number.isFinite(ratio) ? ratio : 0.05));
  return (
    <div
      aria-hidden="true"
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-3)]', className)}
    >
      <motion.div
        className="h-full w-full rounded-full"
        style={{ transformOrigin: 'left center', backgroundColor: color }}
        initial={reduced ? false : { opacity: 0.45, scaleX: 0.08 }}
        animate={{ opacity: 1, scaleX: clamped }}
        transition={
          reduced
            ? { duration: 0.01 }
            : {
                duration: LUXURY_DURATIONS.enterSlowMs / 1000,
                delay: organicStaggerMs(index) / 1000,
                ease: LUXURY_EASE,
              }
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Executive Sales & Marketing Cockpit Component
// ---------------------------------------------------------------------------

export function SalesMarketingCockpit({
  deals,
  contacts,
  companies,
  pendingDrafts,
  openThreads,
  activeSkillsCount,
  pipelineTotalMinor,
  pipelineCurrency,
  canOutreach,
  canShares,
  canCrm,
  canAgent,
  onSeedBrief,
}: SalesMarketingCockpitProps) {
  const { openSplit } = useWorkspace();
  const createTask = useCreateMacroTask();
  const railScrollerRef = useRef<HTMLDivElement | null>(null);

  const {
    activeKey: activeLens,
    direction: lensDirection,
    select: selectLens,
  } = useDirectionalState<CockpitLens>(COCKPIT_LENSES, 'bridge');

  const [bridgeInsightsOpen, setBridgeInsightsOpen] = useState(false);
  const [marketingFilter, setMarketingFilter] = useState<MarketingFilter>('all');
  const [expandedInitiativeId, setExpandedInitiativeId] = useState<string | null>(null);
  const [selectedRailCard, setSelectedRailCard] = useState<RailInitiativeCard | null>(null);
  const [creatingTaskKey, setCreatingTaskKey] = useState<string | null>(null);
  const [createdTaskKeys, setCreatedTaskKeys] = useState<Readonly<Record<string, boolean>>>({});

  // -------------------------------------------------------------------------
  // Graceful Live Queries (Never Throw Unhandled Errors or Show Error Banners)
  // -------------------------------------------------------------------------

  const eventsQuery = useQuery({
    queryKey: ['home-cockpit', 'events'],
    queryFn: async ({ signal }) => {
      try {
        return await gtmV2Fetch<unknown>('/events', { signal });
      } catch {
        return [];
      }
    },
    enabled: canOutreach || canCrm,
    retry: false,
    staleTime: 30_000,
  });

  const landingsQuery = useQuery({
    queryKey: ['home-cockpit', 'landings'],
    queryFn: async ({ signal }) => {
      try {
        return await gtmV2Fetch<unknown>('/landings', { signal });
      } catch {
        return [];
      }
    },
    enabled: canOutreach || canShares,
    retry: false,
    staleTime: 30_000,
  });

  const envelopesQuery = useQuery({
    queryKey: ['home-cockpit', 'envelopes'],
    queryFn: async ({ signal }) => {
      try {
        return await gtmV2Fetch<unknown>('/sign/envelopes', { signal });
      } catch {
        return [];
      }
    },
    enabled: canShares,
    retry: false,
    staleTime: 30_000,
  });

  const videosQuery = useQuery({
    queryKey: ['home-cockpit', 'library-videos'],
    queryFn: async ({ signal }) => {
      try {
        return await api<unknown>('/api/library?limit=8', { signal });
      } catch {
        return { items: [] };
      }
    },
    enabled: true,
    retry: false,
    staleTime: 30_000,
  });

  const events = useMemo(() => parseEvents(eventsQuery.data), [eventsQuery.data]);
  const landings = useMemo(() => parseLandings(landingsQuery.data), [landingsQuery.data]);
  const envelopes = useMemo(() => parseEnvelopes(envelopesQuery.data), [envelopesQuery.data]);
  const videos = useMemo(() => parseVideos(videosQuery.data), [videosQuery.data]);

  const companyById = useMemo(() => {
    const map = new Map<string, CompanyRecord>();
    for (const company of companies) map.set(company.id, company);
    return map;
  }, [companies]);

  // -------------------------------------------------------------------------
  // Cross-Functional Aggregations
  // -------------------------------------------------------------------------

  const totalEventProspects = useMemo(
    () => events.reduce((acc, evt) => acc + evt.prospectCount, 0),
    [events],
  );
  const totalEventMeetings = useMemo(
    () => events.reduce((acc, evt) => acc + evt.bookedMeetings, 0),
    [events],
  );
  const totalEventPipelineMinor = useMemo(
    () => events.reduce((acc, evt) => acc + evt.pipelineMinor, 0),
    [events],
  );
  const totalLandingViews = useMemo(
    () => landings.reduce((acc, item) => acc + item.views, 0),
    [landings],
  );
  const totalLandingLeads = useMemo(
    () => landings.reduce((acc, item) => acc + item.leads, 0),
    [landings],
  );
  const publishedLandingsCount = useMemo(
    () => landings.filter((l) => l.status.toLowerCase() === 'published').length,
    [landings],
  );
  const claudeVideosCount = useMemo(
    () => videos.filter((v) => v.isClaudeStudio).length,
    [videos],
  );
  const interestedRepliesCount = useMemo(
    () => openThreads.filter((t) => t.latest_intent === 'interested').length,
    [openThreads],
  );

  const closingStats = useMemo(() => {
    let sealedEur = 0;
    let sealedCount = 0;
    let inFlightEur = 0;
    let inFlightCount = 0;
    let draftEur = 0;
    let draftCount = 0;

    for (const env of envelopes) {
      const s = env.status.toLowerCase();
      if (s === 'signed' || s === 'completed') {
        sealedEur += env.valueEur;
        sealedCount += 1;
      } else if (s === 'sent' || s === 'viewed') {
        inFlightEur += env.valueEur;
        inFlightCount += 1;
      } else if (s === 'draft') {
        draftEur += env.valueEur;
        draftCount += 1;
      }
    }

    const activeTotal = sealedCount + inFlightCount + draftCount;
    const completionRatio = activeTotal > 0 ? sealedCount / activeTotal : 0.08;

    return {
      sealedEur,
      sealedCount,
      inFlightEur,
      inFlightCount,
      draftEur,
      draftCount,
      activeTotal,
      completionRatio,
    };
  }, [envelopes]);

  // -------------------------------------------------------------------------
  // Sales Velocity: Top Deals Annotated with Marketing Asset Readiness
  // -------------------------------------------------------------------------

  const annotatedDeals = useMemo(() => {
    const sorted = [...deals].sort((a, b) => b.amount_minor - a.amount_minor).slice(0, 6);
    return sorted.map((deal) => {
      const company = deal.company_id ? companyById.get(deal.company_id) : undefined;
      const companyName = company?.name ?? '';
      const companyIndustry = company?.industry ?? '';
      const searchScope = `${deal.title} ${companyName} ${companyIndustry}`;

      const matchedLanding = landings.find(
        (l) =>
          tokensOverlap(`${l.title} ${l.targetCompany} ${l.slug}`, companyName || deal.title) ||
          (l.targetCompany && companyName && tokensOverlap(l.targetCompany, companyName)),
      );
      const matchedEvent = events.find(
        (e) =>
          tokensOverlap(`${e.title} ${e.targetIndustries.join(' ')}`, searchScope) ||
          e.pipelineMinor > 0,
      );
      const matchedVideo = videos.find(
        (v) =>
          tokensOverlap(`${v.title} ${v.customers.join(' ')} ${v.offerName}`, searchScope) ||
          (v.customers.length > 0 && companyName && tokensOverlap(v.customers.join(' '), companyName)),
      );
      const matchedEnvelope = envelopes.find(
        (env) =>
          env.dealId === deal.id ||
          (companyName && tokensOverlap(`${env.title} ${env.companyName}`, companyName)),
      );

      const readinessCount =
        Number(Boolean(matchedLanding)) +
        Number(Boolean(matchedEvent)) +
        Number(Boolean(matchedVideo)) +
        Number(Boolean(matchedEnvelope));

      const stageLower = deal.stage.toLowerCase();
      const isLateStage =
        stageLower === 'proposal' || stageLower === 'sql' || stageLower === 'won';

      let nextBestAsset: {
        label: string;
        to: string;
        splitRoute: string;
        detail: string;
      };
      if (isLateStage && !matchedEnvelope) {
        nextBestAsset = {
          label: 'Prepare Signing Room',
          to: '/sign',
          splitRoute: '/sign',
          detail: 'Late-stage deal has no active E-Signature agreement yet.',
        };
      } else if (!matchedVideo) {
        nextBestAsset = {
          label: 'Render Deal Proof Video',
          to: '/claude',
          splitRoute: '/claude',
          detail: 'Generate a targeted 60s executive proof reel for buyer champions.',
        };
      } else if (!matchedLanding) {
        nextBestAsset = {
          label: 'Launch Proof Page',
          to: '/landings',
          splitRoute: '/landings',
          detail: 'Assemble a branded buyer proof room with video + booking embed.',
        };
      } else if (!matchedEvent) {
        nextBestAsset = {
          label: 'Add to Event Radar',
          to: '/gtm/events',
          splitRoute: '/gtm/events',
          detail: 'Invite buying committee to upcoming executive dinner or field summit.',
        };
      } else {
        nextBestAsset = {
          label: 'Open Signing Room',
          to: '/sign',
          splitRoute: '/sign',
          detail: 'Full asset stack ready. Move directly into closing execution.',
        };
      }

      return {
        deal,
        companyName: companyName || 'Target Account',
        companyIndustry,
        matchedLanding,
        matchedEvent,
        matchedVideo,
        matchedEnvelope,
        readinessCount,
        readinessRatio: Math.max(0.12, readinessCount / 4),
        nextBestAsset,
        briefPrompt: `Create an executive deal acceleration sequence for ${companyName || deal.title} (${formatMinorMoney(deal.amount_minor, deal.currency)}, stage: ${formatStageLabel(deal.stage)}) referencing ${matchedLanding ? `proof room "${matchedLanding.title}"` : 'a tailored buyer proof room'} and ${matchedVideo ? `proof video "${matchedVideo.title}"` : 'concise customer ROI proof'}.`,
      };
    });
  }, [companyById, deals, envelopes, events, landings, videos]);

  const dealCoveragePct = useMemo(() => {
    if (annotatedDeals.length === 0) return 0;
    const covered = annotatedDeals.filter((d) => d.readinessCount >= 2).length;
    return Math.round((covered / annotatedDeals.length) * 100);
  }, [annotatedDeals]);

  const lateStageDealsWithoutEnvelope = useMemo(() => {
    const linkedDealIds = new Set(envelopes.map((e) => e.dealId).filter(Boolean));
    return deals
      .filter((d) => {
        const s = d.stage.toLowerCase();
        return (s === 'proposal' || s === 'sql' || s === 'meeting_booked') && !linkedDealIds.has(d.id);
      })
      .sort((a, b) => b.amount_minor - a.amount_minor)
      .slice(0, 4);
  }, [deals, envelopes]);

  // -------------------------------------------------------------------------
  // Unified Marketing Initiatives Stream
  // -------------------------------------------------------------------------

  const marketingInitiatives = useMemo<MarketingInitiativeItem[]>(() => {
    const items: MarketingInitiativeItem[] = [];

    for (const evt of events) {
      const targetRatio =
        evt.meetingsTarget > 0 ? Math.min(1, evt.bookedMeetings / evt.meetingsTarget) : 0.25;
      items.push({
        id: `mkt-evt-${evt.id}`,
        kind: 'event',
        title: evt.title,
        subtitle: `${evt.city} · ${evt.dates}`,
        statusLabel: evt.status === 'live' ? 'Live Event' : 'Field Event',
        statusDot: evt.status === 'live' ? 'var(--studio-green)' : 'var(--studio-teal)',
        primaryMetric: `${evt.prospectCount} prospects`,
        secondaryMetric: `${evt.bookedMeetings} booked${evt.pipelineMinor > 0 ? ` · ${formatMinorMoney(evt.pipelineMinor, evt.currency)}` : ''}`,
        attributionNote: `Target personas: ${evt.targetPersonas.length > 0 ? evt.targetPersonas.join(', ') : 'Executive buyers'}. ${evt.proofRoomSlug ? `Linked proof room /p/${evt.proofRoomSlug}.` : 'Attach a custom buyer proof room to lift pre-event booking rates.'}`,
        recommendedPlay:
          evt.bookedMeetings < evt.meetingsTarget
            ? `Queue pre-event outreach for ${Math.max(1, evt.prospectCount - evt.bookedMeetings)} unbooked attendees and pair with a 60s event proof reel.`
            : 'Meeting target reached. Trigger VIP dinner confirmations and post-meeting proof room handoffs.',
        route: '/gtm/events',
        splitRoute: '/gtm/events',
        briefPrompt: `Draft personalized Email and LinkedIn outreach for ${evt.title} (${evt.city}, ${evt.dates}) targeting ${evt.targetPersonas.join(', ') || 'senior revenue leaders'}, attaching our buyer proof room and direct founder discovery booking link.`,
        taskTitle: `Follow up ${evt.title} target attendees`,
        taskDescription: `Coordinate sales handoff for ${evt.prospectCount} prospects and ${evt.bookedMeetings} booked meetings at ${evt.title} (${evt.city}).`,
        sourceRef: null,
        healthRatio: Math.max(0.14, targetRatio),
      });
    }

    for (const page of landings) {
      const convPct = page.views > 0 ? Math.round((page.leads / page.views) * 100) : 0;
      const embedsList = [
        page.hasVideo ? 'Video' : null,
        page.hasBooking ? 'Booking' : null,
        page.hasEnvelope ? 'E-Sign' : null,
      ].filter(Boolean);
      items.push({
        id: `mkt-lnd-${page.id}`,
        kind: 'landing',
        title: page.title,
        subtitle: `/${page.slug}${page.targetCompany ? ` · ${page.targetCompany}` : ''}`,
        statusLabel: page.status.toLowerCase() === 'published' ? 'Live Proof Room' : 'Draft Room',
        statusDot:
          page.status.toLowerCase() === 'published' ? 'var(--studio-blue)' : 'var(--studio-gray)',
        primaryMetric: `${page.views} views`,
        secondaryMetric: `${page.leads} lead${page.leads === 1 ? '' : 's'}${page.views > 0 ? ` (${convPct}%)` : ''}`,
        attributionNote: `Persona: ${page.targetPersona || 'Executive buying committee'}. Active modules: ${embedsList.length > 0 ? embedsList.join(', ') : 'Narrative & proof metrics'}.`,
        recommendedPlay: page.hasVideo
          ? 'Share proof room link inside active LinkedIn & Email approvals for warm target accounts.'
          : 'Render a short customer proof video in Claude Video Studio and embed it to lift buyer dwell time.',
        route: '/landings',
        splitRoute: '/landings',
        briefPrompt: `Launch a targeted outbound brief for ${page.targetCompany || 'enterprise accounts'} (${page.targetPersona || 'CRO / VP RevOps'}) highlighting the custom proof room "${page.title}" (/p/${page.slug}) and booking a 20-minute walkthrough.`,
        taskTitle: `Share proof room: ${page.title}`,
        taskDescription: `Distribute buyer proof page /p/${page.slug} (${page.views} views, ${page.leads} leads) to active deals and sequence owners.`,
        sourceRef: {
          kind: 'landing',
          id: page.id,
          label: page.title,
          href: '/landings',
        },
        healthRatio: Math.max(0.14, page.views > 0 ? Math.min(1, (page.leads + 2) / Math.max(10, page.views * 0.25)) : 0.2),
      });
    }

    for (const vid of videos) {
      items.push({
        id: `mkt-vid-${vid.id}`,
        kind: 'video',
        title: vid.title,
        subtitle: [
          vid.isClaudeStudio ? 'Claude Video Studio' : 'Proof Library',
          vid.offerName || null,
          formatDuration(vid.durationSec),
        ]
          .filter(Boolean)
          .join(' · '),
        statusLabel: vid.isClaudeStudio ? 'Claude Reel' : 'Proof Video',
        statusDot: vid.isClaudeStudio ? 'var(--studio-orange)' : 'var(--studio-green)',
        primaryMetric: formatDuration(vid.durationSec),
        secondaryMetric:
          vid.customers.length > 0
            ? vid.customers.slice(0, 2).join(', ')
            : vid.section === 'anonymised'
              ? 'Anonymised case'
              : 'Published proof',
        attributionNote: `Published customer proof asset${vid.ownerName ? ` curated by ${vid.ownerName}` : ''}. Ready to embed inside Landing Pages, Email drafts, and Event follow-ups.`,
        recommendedPlay:
          'Attach this video inside LinkedIn and Email sequences for prospects matching this industry or objection.',
        route: `/video/${encodeURIComponent(vid.id)}`,
        splitRoute: '/library',
        briefPrompt: `Build a concise customer-proof campaign centering on the video "${vid.title}"${vid.customers.length > 0 ? ` featuring ${vid.customers.slice(0, 2).join(' and ')}` : ''}, pairing a 3-sentence takeaway with a direct discovery booking link.`,
        taskTitle: `Embed video proof: ${vid.title}`,
        taskDescription: `Attach published proof video "${vid.title}" to top pipeline follow-ups and buyer proof rooms.`,
        sourceRef: null,
        healthRatio: vid.isClaudeStudio ? 0.82 : 0.72,
      });
    }

    return items;
  }, [events, landings, videos]);

  const filteredMarketingInitiatives = useMemo(() => {
    if (marketingFilter === 'all') return marketingInitiatives;
    return marketingInitiatives.filter((item) => item.kind === marketingFilter);
  }, [marketingFilter, marketingInitiatives]);

  // -------------------------------------------------------------------------
  // Interactive Physics Initiative Rail Cards (Section B)
  // -------------------------------------------------------------------------

  const railCards = useMemo<RailInitiativeCard[]>(() => {
    const cards: RailInitiativeCard[] = [];

    for (const evt of events.slice(0, 3)) {
      const ratio =
        evt.meetingsTarget > 0 ? Math.min(1, evt.bookedMeetings / evt.meetingsTarget) : 0.35;
      cards.push({
        id: `rail-evt-${evt.id}`,
        kind: 'event',
        categoryLabel: 'Field Event',
        dotColor: 'var(--studio-teal)',
        title: evt.title,
        subtitle: `${evt.city} · ${evt.dates}`,
        primaryMetric: `${evt.bookedMeetings}/${evt.meetingsTarget} mtgs`,
        secondaryMetric: `${evt.prospectCount} prospects tracked`,
        healthRatio: Math.max(0.15, ratio),
        attributionRole:
          'Top-of-funnel executive demand and high-trust onsite meetings bridged directly into CRM pipeline.',
        recommendedMove:
          'Seed a pre-event VIP brief for unbooked speakers and pair with a custom event proof room.',
        route: '/gtm/events',
        splitRoute: '/gtm/events',
        briefPrompt: `Run an executive field campaign for ${evt.title} (${evt.city}, ${evt.dates}) to convert shortlisted speakers and attendees into 1:1 discovery slots.`,
        taskTitle: `Lock VIP meetings for ${evt.title}`,
        taskDescription: `Review ${evt.prospectCount} event prospects and confirm onsite slots for ${evt.title}.`,
        taskPriority: 'high',
        sourceRef: null,
        telemetry: [
          { label: 'Prospects', value: String(evt.prospectCount), detail: 'Attendee radar hits' },
          {
            label: 'Meetings',
            value: `${evt.bookedMeetings}/${evt.meetingsTarget}`,
            detail: 'Booked vs target',
          },
          {
            label: 'Influenced',
            value: formatMinorMoney(evt.pipelineMinor, evt.currency),
            detail: 'Attributed pipeline',
          },
        ],
      });
    }

    for (const page of landings.slice(0, 3)) {
      const convPct = page.views > 0 ? Math.round((page.leads / page.views) * 100) : 0;
      cards.push({
        id: `rail-lnd-${page.id}`,
        kind: 'landing',
        categoryLabel: 'Proof Room',
        dotColor: 'var(--studio-blue)',
        title: page.title,
        subtitle: page.targetCompany || `/${page.slug}`,
        primaryMetric: `${page.views} views`,
        secondaryMetric: `${page.leads} leads · ${convPct}% conv`,
        healthRatio: Math.max(0.18, page.views > 0 ? Math.min(1, (page.leads + 1) / Math.max(5, page.views * 0.2)) : 0.24),
        attributionRole:
          'Mid-funnel buyer proof room uniting tailored narrative, video evidence, and instant discovery booking.',
        recommendedMove:
          'Route warm outbound replies to this proof room and follow up within 24 hours of repeat page views.',
        route: '/landings',
        splitRoute: '/landings',
        briefPrompt: `Create a high-intent outbound follow-up referencing buyer proof room "${page.title}" (/p/${page.slug}) for ${page.targetCompany || 'target executive accounts'}.`,
        taskTitle: `Follow up proof room leads: ${page.title}`,
        taskDescription: `Engage buyers viewing /p/${page.slug} (${page.views} views, ${page.leads} leads).`,
        taskPriority: 'medium',
        sourceRef: { kind: 'landing', id: page.id, label: page.title, href: '/landings' },
        telemetry: [
          { label: 'Views', value: String(page.views), detail: 'Buyer sessions' },
          { label: 'Leads', value: String(page.leads), detail: 'Captured signals' },
          { label: 'Status', value: page.status, detail: `/${page.slug}` },
        ],
      });
    }

    for (const vid of videos.slice(0, 2)) {
      cards.push({
        id: `rail-vid-${vid.id}`,
        kind: 'video',
        categoryLabel: vid.isClaudeStudio ? 'Claude Reel' : 'Video Proof',
        dotColor: 'var(--studio-orange)',
        title: vid.title,
        subtitle: vid.customers[0] || vid.offerName || 'Published proof asset',
        primaryMetric: formatDuration(vid.durationSec),
        secondaryMetric: vid.isClaudeStudio ? 'Claude Studio' : 'Library verified',
        healthRatio: 0.78,
        attributionRole:
          'High-conviction customer video proof that compresses security and technical evaluation cycles.',
        recommendedMove:
          'Insert this reel into mid-stage Email and LinkedIn sequences and embed inside active deal proof rooms.',
        route: `/video/${encodeURIComponent(vid.id)}`,
        splitRoute: '/library',
        briefPrompt: `Craft a crisp outreach sequence centered on customer proof video "${vid.title}" with a 2-sentence ROI highlight and booking link.`,
        taskTitle: `Distribute proof video: ${vid.title}`,
        taskDescription: `Embed "${vid.title}" into active outbound templates and open deal rooms.`,
        taskPriority: 'medium',
        sourceRef: null,
        telemetry: [
          { label: 'Duration', value: formatDuration(vid.durationSec), detail: 'Playback runtime' },
          {
            label: 'Customers',
            value: String(vid.customers.length),
            detail: vid.customers.slice(0, 2).join(', ') || 'General proof',
          },
          {
            label: 'Origin',
            value: vid.isClaudeStudio ? 'Claude Studio' : 'Library',
            detail: vid.section,
          },
        ],
      });
    }

    for (const item of annotatedDeals.slice(0, 3)) {
      cards.push({
        id: `rail-deal-${item.deal.id}`,
        kind: 'deal',
        categoryLabel: formatStageLabel(item.deal.stage),
        dotColor: 'var(--studio-green)',
        title: item.deal.title,
        subtitle: item.companyName,
        primaryMetric: formatMinorMoney(item.deal.amount_minor, item.deal.currency),
        secondaryMetric: `${item.readinessCount}/4 marketing assets`,
        healthRatio: item.readinessRatio,
        attributionRole:
          'Active commercial opportunity bridged with Marketing proof assets, outreach governance, and closing telemetry.',
        recommendedMove: `${item.nextBestAsset.label}: ${item.nextBestAsset.detail}`,
        route: '/gtm/crm',
        splitRoute: '/gtm/crm',
        briefPrompt: item.briefPrompt,
        taskTitle: `Accelerate deal: ${item.deal.title}`,
        taskDescription: `Next best move for ${item.companyName}: ${item.nextBestAsset.label}. ${item.nextBestAsset.detail}`,
        taskPriority: item.readinessCount <= 1 ? 'high' : 'medium',
        sourceRef: {
          kind: 'deal',
          id: item.deal.id,
          label: item.deal.title,
          href: '/gtm/crm',
        },
        telemetry: [
          {
            label: 'Deal Value',
            value: formatMinorMoney(item.deal.amount_minor, item.deal.currency),
            detail: formatStageLabel(item.deal.stage),
          },
          {
            label: 'Asset Stack',
            value: `${item.readinessCount}/4`,
            detail: 'Proof, Event, Video, E-Sign',
          },
          {
            label: 'Next Asset',
            value: item.nextBestAsset.label,
            detail: item.companyName,
          },
        ],
      });
    }

    for (const env of envelopes.slice(0, 2)) {
      const meta = envelopeStatusMeta(env.status);
      cards.push({
        id: `rail-env-${env.id}`,
        kind: 'envelope',
        categoryLabel: `E-Sign · ${meta.label}`,
        dotColor: meta.dot,
        title: env.title,
        subtitle: env.companyName || env.recipientName,
        primaryMetric: env.valueEur > 0 ? formatEur(env.valueEur) : meta.label,
        secondaryMetric: env.recipientName,
        healthRatio:
          env.status === 'signed' ? 1 : env.status === 'viewed' ? 0.76 : env.status === 'sent' ? 0.55 : 0.25,
        attributionRole:
          'Final-mile closing instrument sealing Marketing-sourced and Sales-worked enterprise revenue.',
        recommendedMove:
          env.status === 'signed'
            ? 'Agreement sealed. Trigger onboarding welcome task and capture customer proof quote.'
            : 'Check signer viewing progress in Signing Room and send a concise founder nudge.',
        route: '/sign',
        splitRoute: '/sign',
        briefPrompt: `Draft a crisp executive closing check-in for ${env.recipientName}${env.companyName ? ` at ${env.companyName}` : ''} regarding "${env.title}" with clear next steps to finalize signature.`,
        taskTitle: `Advance agreement: ${env.title}`,
        taskDescription: `Follow up with ${env.recipientName} on ${env.title} (${meta.label}${env.valueEur > 0 ? `, ${formatEur(env.valueEur)}` : ''}).`,
        taskPriority: env.status === 'viewed' || env.status === 'sent' ? 'high' : 'medium',
        sourceRef: {
          kind: 'envelope',
          id: env.id,
          label: env.title,
          href: '/sign',
        },
        telemetry: [
          { label: 'Status', value: meta.label, detail: env.templateKind.toUpperCase() },
          {
            label: 'Contract Value',
            value: env.valueEur > 0 ? formatEur(env.valueEur) : 'Standard',
            detail: env.companyName || 'Active agreement',
          },
          { label: 'Primary Signer', value: env.recipientName, detail: 'Closing counterparty' },
        ],
      });
    }

    // If workspace has zero live records yet (e.g. fresh workspace or minimal mock),
    // render calm native Elephant launch playbooks without fabricating fake revenue numbers.
    if (cards.length === 0) {
      cards.push(
        {
          id: 'rail-playbook-events',
          kind: 'playbook',
          categoryLabel: 'Demand Playbook',
          dotColor: 'var(--studio-teal)',
          title: 'Executive Field Event Radar',
          subtitle: 'Discover speakers, sponsors & VIP dinner lists',
          primaryMetric: `${contacts.length} contacts`,
          secondaryMetric: 'Event Planning',
          healthRatio: 0.32,
          attributionRole:
            'Turns upcoming industry summits into booked founder meetings and measurable pipeline.',
          recommendedMove:
            'Add your next target conference in Event Planning and seed an attendee brief.',
          route: '/gtm/events',
          splitRoute: '/gtm/events',
          briefPrompt:
            'Build an executive pre-event outreach campaign for target CROs and VP RevOps attending upcoming European tech summits, with direct discovery booking links.',
          taskTitle: 'Configure Q2 field event calendar',
          taskDescription:
            'Add priority conferences and target VIP executive accounts in Event Planning.',
          taskPriority: 'medium',
          sourceRef: null,
          telemetry: [
            { label: 'Contacts Ready', value: String(contacts.length), detail: 'CRM directory' },
            { label: 'Approvals', value: String(pendingDrafts.length), detail: 'Pending queue' },
            { label: 'Rain Skills', value: String(activeSkillsCount), detail: 'Active playbooks' },
          ],
        },
        {
          id: 'rail-playbook-proof',
          kind: 'playbook',
          categoryLabel: 'Proof Playbook',
          dotColor: 'var(--studio-blue)',
          title: 'Branded Buyer Proof Rooms',
          subtitle: 'Personalized account pages + video + booking',
          primaryMetric: `${companies.length} accounts`,
          secondaryMetric: 'Landing Studio',
          healthRatio: 0.44,
          attributionRole:
            'Equips Sales with account-specific proof rooms that accelerate multi-stakeholder alignment.',
          recommendedMove:
            'Launch a custom proof page for your highest-priority target account and attach a Claude reel.',
          route: '/landings',
          splitRoute: '/landings',
          briefPrompt:
            'Draft an executive outreach brief pairing a custom buyer proof room with verified security metrics and a 20-minute founder walkthrough.',
          taskTitle: 'Publish flagship buyer proof room',
          taskDescription:
            'Generate a tailored Landing Page with customer proof video and booking embed.',
          taskPriority: 'medium',
          sourceRef: null,
          telemetry: [
            { label: 'Accounts', value: String(companies.length), detail: 'Tracked companies' },
            { label: 'Open Replies', value: String(openThreads.length), detail: 'Warm buyer inbox' },
            { label: 'Playbooks', value: String(activeSkillsCount), detail: 'Rain skills ready' },
          ],
        },
        {
          id: 'rail-playbook-claude',
          kind: 'playbook',
          categoryLabel: 'Video Playbook',
          dotColor: 'var(--studio-orange)',
          title: 'Claude Video Proof Studio',
          subtitle: 'Render crisp customer reels for deal momentum',
          primaryMetric: `${pendingDrafts.length} drafts`,
          secondaryMetric: 'Video Studio',
          healthRatio: 0.56,
          attributionRole:
            'Produces executive-ready proof videos that double reply rates across Email and LinkedIn.',
          recommendedMove:
            'Open Claude Video Studio to generate a 60-second vertical or widescreen proof reel.',
          route: '/claude',
          splitRoute: '/claude',
          briefPrompt:
            'Draft a concise video-first LinkedIn and Email campaign sharing a 60-second customer proof reel with European enterprise revenue leaders.',
          taskTitle: 'Render executive customer proof reel',
          taskDescription:
            'Generate a crisp proof video in Claude Video Studio for outbound and deal rooms.',
          taskPriority: 'medium',
          sourceRef: null,
          telemetry: [
            { label: 'Pending Queue', value: String(pendingDrafts.length), detail: 'Outreach drafts' },
            { label: 'Open Threads', value: String(openThreads.length), detail: 'Active replies' },
            { label: 'Active Deals', value: String(deals.length), detail: 'CRM pipeline' },
          ],
        },
      );
    }

    return cards;
  }, [
    activeSkillsCount,
    annotatedDeals,
    companies.length,
    contacts.length,
    deals.length,
    envelopes,
    events,
    landings,
    openThreads.length,
    pendingDrafts.length,
    videos,
  ]);

  // -------------------------------------------------------------------------
  // Action Handlers
  // -------------------------------------------------------------------------

  const handleCreateSalesTask = useCallback(
    async (opts: {
      key: string;
      title: string;
      description: string;
      priority?: MacroTaskPriority;
      sourceRef?: MacroTaskSourceRef | null;
      tags?: string[];
    }) => {
      setCreatingTaskKey(opts.key);
      try {
        await createTask.mutateAsync({
          title: opts.title,
          description: opts.description,
          priority: opts.priority ?? 'high',
          source_ref: opts.sourceRef ?? null,
          tags: opts.tags ?? ['cockpit', 'sales-marketing'],
        });
        setCreatedTaskKeys((prev) => ({ ...prev, [opts.key]: true }));
        toast.success({
          title: 'Sales task created',
          description: opts.title,
        });
      } catch (err) {
        toast.error({
          title: 'Could not create task',
          description: err instanceof Error ? err.message : 'Try again in a moment.',
        });
      } finally {
        setCreatingTaskKey(null);
      }
    },
    [createTask],
  );

  const handleSeedFromCockpit = useCallback(
    (brief: string, closeDrawer = false) => {
      if (closeDrawer) {
        setSelectedRailCard(null);
      }
      onSeedBrief(brief);
    },
    [onSeedBrief],
  );

  const scrollRailBy = useCallback((direction: 1 | -1) => {
    const el = railScrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * Math.max(260, el.clientWidth * 0.7),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, []);

  const handleRailCardKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, card: RailInitiativeCard) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setSelectedRailCard(card);
      }
    },
    [],
  );

  // -------------------------------------------------------------------------
  // Value Chain Stage Ratios (Deterministic)
  // -------------------------------------------------------------------------

  const demandRatio = Math.min(1, Math.max(0.14, (totalEventProspects + events.length * 4) / 36));
  const proofRatio = Math.min(1, Math.max(0.16, (landings.length + videos.length) / 10));
  const outreachRatio = Math.min(
    1,
    Math.max(0.18, (pendingDrafts.length + openThreads.length * 2 + activeSkillsCount) / 14),
  );
  const pipelineRatio = Math.min(
    1,
    Math.max(
      0.16,
      (deals.length * 2 + closingStats.sealedCount * 3 + closingStats.inFlightCount * 2) / 16,
    ),
  );

  const totalMarketingCount = events.length + landings.length + videos.length;
  const totalClosingCount = envelopes.length + lateStageDealsWithoutEnvelope.length;

  return (
    <LuxuryEntrance index={1}>
      <section
        aria-labelledby="h-sales-marketing-cockpit"
        className="studio-panel overflow-hidden"
      >
        {/* Section A Header: Executive Title + 4-Lens Directional Switcher */}
        <div className="studio-panel-h flex-wrap border-b border-divider">
          <div className="flex min-w-0 items-center gap-2">
            <Compass className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 id="h-sales-marketing-cockpit" className="truncate">
              Sales &amp; Marketing Executive Cockpit
            </h2>
            <StudioTooltip content="Live cross-functional bridge across Events, Proof Assets, Outreach, Pipeline, and E-Signature">
              <span className="studio-pill hidden sm:inline-flex">
                <span
                  aria-hidden="true"
                  className="studio-pill-dot"
                  style={{ backgroundColor: 'var(--studio-green)' }}
                />
                <span className="tabular-nums">
                  {totalMarketingCount} assets · {deals.length} deals
                </span>
              </span>
            </StudioTooltip>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <div
              className="studio-seg"
              role="tablist"
              aria-label="Sales and Marketing executive lenses"
            >
              {(
                [
                  {
                    key: 'bridge' as const,
                    label: 'Revenue Bridge',
                    count: null,
                    tip: 'End-to-end demand, proof assets, outreach, and closing bridge',
                  },
                  {
                    key: 'marketing' as const,
                    label: 'Marketing Initiatives',
                    count: totalMarketingCount,
                    tip: 'Field events, buyer proof rooms, and proof videos with 1-click sales handoff',
                  },
                  {
                    key: 'sales' as const,
                    label: 'Sales Velocity',
                    count: deals.length,
                    tip: 'Active deals annotated with Marketing asset readiness and gap CTAs',
                  },
                  {
                    key: 'closing' as const,
                    label: 'Closing & E-Sign',
                    count: totalClosingCount,
                    tip: 'Live E-Signature agreements bridged with late-stage pipeline deals',
                  },
                ] as const
              ).map((lens) => (
                <StudioTooltip key={lens.key} content={lens.tip}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeLens === lens.key}
                    data-active={activeLens === lens.key ? 'true' : 'false'}
                    onClick={() => selectLens(lens.key)}
                    className="studio-seg-btn studio-press"
                  >
                    <span>{lens.label}</span>
                    {lens.count !== null ? (
                      <span className="tabular-nums text-muted-foreground">{lens.count}</span>
                    ) : null}
                  </button>
                </StudioTooltip>
              ))}
            </div>
          </div>
        </div>

        {/* Directional 4-Lens Stage (Rule 4) */}
        <DirectionalView viewKey={activeLens} direction={lensDirection} distancePx={28}>
          {/* ---------------------------------------------------------------
              LENS 1: REVENUE BRIDGE
             --------------------------------------------------------------- */}
          {activeLens === 'bridge' ? (
            <div className="p-3.5">
              <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-4">
                {/* Stage 1: Demand & Field Events */}
                <div className="relative flex flex-col justify-between gap-2.5 rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                        <span
                          aria-hidden="true"
                          className="studio-pill-dot"
                          style={{ backgroundColor: 'var(--studio-teal)' }}
                        />
                        1. Demand &amp; Field Events
                      </span>
                      <p className="mt-1 text-[19px] font-semibold leading-tight tracking-[-0.02em] text-heading tabular-nums">
                        {totalEventProspects > 0
                          ? `${totalEventProspects} prospects`
                          : `${events.length} events`}
                      </p>
                    </div>
                    <StudioTooltip content="Open Event Planning in split view">
                      <button
                        type="button"
                        onClick={() => openSplit('/gtm/events')}
                        aria-label="Open Event Planning in split view"
                        className="studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                      </button>
                    </StudioTooltip>
                  </div>
                  <p className="text-[11.5px] text-muted-foreground tabular-nums">
                    {events.length} summit{events.length === 1 ? '' : 's'} · {totalEventMeetings}{' '}
                    meetings booked
                  </p>
                  <GpuHealthBar ratio={demandRatio} color="var(--studio-teal)" index={0} />
                  <div className="flex items-center justify-between pt-0.5 text-[11.5px]">
                    <Link
                      to="/gtm/events"
                      className="studio-press inline-flex items-center gap-1 font-medium text-link hover:underline"
                    >
                      <span>Event Radar</span>
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </Link>
                    <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {totalEventPipelineMinor > 0
                        ? formatMinorMoney(totalEventPipelineMinor, pipelineCurrency)
                        : 'Top of funnel'}
                    </span>
                  </div>
                </div>

                {/* Stage 2: Proof Assets */}
                <div className="relative flex flex-col justify-between gap-2.5 rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                        <span
                          aria-hidden="true"
                          className="studio-pill-dot"
                          style={{ backgroundColor: 'var(--studio-blue)' }}
                        />
                        2. Proof Assets
                      </span>
                      <p className="mt-1 text-[19px] font-semibold leading-tight tracking-[-0.02em] text-heading tabular-nums">
                        {landings.length + videos.length} live
                      </p>
                    </div>
                    <StudioTooltip content="Open Landing Pages in split view">
                      <button
                        type="button"
                        onClick={() => openSplit('/landings')}
                        aria-label="Open Landing Pages in split view"
                        className="studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                      </button>
                    </StudioTooltip>
                  </div>
                  <p className="text-[11.5px] text-muted-foreground tabular-nums">
                    {landings.length} proof room{landings.length === 1 ? '' : 's'} · {videos.length}{' '}
                    video{videos.length === 1 ? '' : 's'} ({claudeVideosCount} Claude)
                  </p>
                  <GpuHealthBar ratio={proofRatio} color="var(--studio-blue)" index={1} />
                  <div className="flex items-center justify-between pt-0.5 text-[11.5px]">
                    <Link
                      to="/landings"
                      className="studio-press inline-flex items-center gap-1 font-medium text-link hover:underline"
                    >
                      <span>Proof Rooms</span>
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </Link>
                    <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {totalLandingViews} views · {totalLandingLeads} leads
                    </span>
                  </div>
                </div>

                {/* Stage 3: Governed Outreach & Replies */}
                <div className="relative flex flex-col justify-between gap-2.5 rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                        <span
                          aria-hidden="true"
                          className="studio-pill-dot"
                          style={{ backgroundColor: 'var(--studio-amber)' }}
                        />
                        3. Governed Outreach
                      </span>
                      <p className="mt-1 text-[19px] font-semibold leading-tight tracking-[-0.02em] text-heading tabular-nums">
                        {pendingDrafts.length + openThreads.length} signals
                      </p>
                    </div>
                    <StudioTooltip content="Open LinkedIn & Outreach in split view">
                      <button
                        type="button"
                        onClick={() => openSplit('/gtm/outbound')}
                        aria-label="Open LinkedIn and Outreach in split view"
                        className="studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                      </button>
                    </StudioTooltip>
                  </div>
                  <p className="text-[11.5px] text-muted-foreground tabular-nums">
                    {pendingDrafts.length} pending review · {openThreads.length} open repl
                    {openThreads.length === 1 ? 'y' : 'ies'}
                  </p>
                  <GpuHealthBar ratio={outreachRatio} color="var(--studio-amber)" index={2} />
                  <div className="flex items-center justify-between pt-0.5 text-[11.5px]">
                    <Link
                      to="/gtm/outbound"
                      className="studio-press inline-flex items-center gap-1 font-medium text-link hover:underline"
                    >
                      <span>Outreach Queue</span>
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </Link>
                    <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {activeSkillsCount} Rain skill{activeSkillsCount === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>

                {/* Stage 4: Active Pipeline & E-Signature */}
                <div className="relative flex flex-col justify-between gap-2.5 rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                        <span
                          aria-hidden="true"
                          className="studio-pill-dot"
                          style={{ backgroundColor: 'var(--studio-green)' }}
                        />
                        4. Pipeline &amp; E-Sign
                      </span>
                      <p className="mt-1 text-[19px] font-semibold leading-tight tracking-[-0.02em] text-heading tabular-nums">
                        {formatMinorMoney(pipelineTotalMinor, pipelineCurrency)}
                      </p>
                    </div>
                    <StudioTooltip content="Open E-Signature in split view">
                      <button
                        type="button"
                        onClick={() => openSplit('/sign')}
                        aria-label="Open E-Signature in split view"
                        className="studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                      >
                        <Columns2 className="size-3" aria-hidden="true" />
                      </button>
                    </StudioTooltip>
                  </div>
                  <p className="text-[11.5px] text-muted-foreground tabular-nums">
                    {deals.length} active deal{deals.length === 1 ? '' : 's'} ·{' '}
                    {closingStats.sealedCount} sealed ({formatEur(closingStats.sealedEur)})
                  </p>
                  <GpuHealthBar ratio={pipelineRatio} color="var(--studio-green)" index={3} />
                  <div className="flex items-center justify-between pt-0.5 text-[11.5px]">
                    <Link
                      to="/sign"
                      className="studio-press inline-flex items-center gap-1 font-medium text-link hover:underline"
                    >
                      <span>Signing Room</span>
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </Link>
                    <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {closingStats.inFlightCount} in flight
                    </span>
                  </div>
                </div>
              </div>

              {/* Expandable Attribution Insights (Rule 5: SmoothDisclosure) */}
              <div className="mt-3 rounded-[8px] border border-border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <TrendingUp className="size-3.5 text-primary" aria-hidden="true" />
                    <span className="font-medium text-heading">
                      Marketing-to-Sales Attribution Insights
                    </span>
                    <span className="studio-pill tabular-nums">
                      {dealCoveragePct}% deal asset coverage
                    </span>
                    <span className="studio-pill hidden tabular-nums sm:inline-flex">
                      {publishedLandingsCount} published rooms · {interestedRepliesCount} warm
                      buyers
                    </span>
                  </div>

                  <StudioTooltip
                    content={
                      bridgeInsightsOpen
                        ? 'Collapse attribution insights'
                        : 'Expand attribution insights and handoff plays'
                    }
                  >
                    <button
                      type="button"
                      aria-expanded={bridgeInsightsOpen}
                      aria-controls="cockpit-attribution-disclosure"
                      onClick={() => setBridgeInsightsOpen((prev) => !prev)}
                      className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-surface-subtle px-2 text-[11.5px] font-medium text-foreground hover:border-border-strong"
                    >
                      <span>{bridgeInsightsOpen ? 'Hide insights' : 'Attribution insights'}</span>
                      <ChevronDown
                        aria-hidden="true"
                        className={cn(
                          'size-3 transition-transform duration-150',
                          bridgeInsightsOpen && 'rotate-180',
                        )}
                      />
                    </button>
                  </StudioTooltip>
                </div>

                <SmoothDisclosure
                  id="cockpit-attribution-disclosure"
                  open={bridgeInsightsOpen}
                >
                  <div className="grid gap-2.5 border-t border-divider p-3 md:grid-cols-3">
                    <div className="flex flex-col justify-between gap-2 rounded-[7px] border border-border bg-surface-subtle/55 p-2.5">
                      <div>
                        <p className="text-[11.5px] font-semibold text-heading">
                          Field-to-Pipeline Yield
                        </p>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                          {events.length > 0
                            ? `${totalEventProspects} field prospects converted into ${totalEventMeetings} executive meetings across ${events.length} event${events.length === 1 ? '' : 's'}.`
                            : 'Connect upcoming conferences in Event Planning to route speakers directly into outreach briefs.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canAgent}
                        onClick={() =>
                          handleSeedFromCockpit(
                            'Draft high-trust executive event follow-ups combining field takeaways, a tailored buyer proof room, and direct founder booking slots.',
                          )
                        }
                        className="studio-press inline-flex h-6 w-fit items-center gap-1 rounded-[5px] border border-border-strong bg-card px-2 text-[11px] font-medium text-heading hover:bg-surface-subtle disabled:opacity-45"
                      >
                        <Sparkles className="size-3 text-primary" aria-hidden="true" />
                        <span>Seed Event Brief</span>
                      </button>
                    </div>

                    <div className="flex flex-col justify-between gap-2 rounded-[7px] border border-border bg-surface-subtle/55 p-2.5">
                      <div>
                        <p className="text-[11.5px] font-semibold text-heading">
                          Proof Room &amp; Video Leverage
                        </p>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                          {totalLandingViews > 0
                            ? `${totalLandingViews} buyer sessions and ${totalLandingLeads} captured leads across ${landings.length} proof rooms, backed by ${videos.length} proof videos.`
                            : `${landings.length} proof rooms and ${videos.length} library videos ready to embed inside active LinkedIn and Email sequences.`}
                        </p>
                      </div>
                      <Link
                        to="/claude"
                        className="studio-press inline-flex h-6 w-fit items-center gap-1 rounded-[5px] border border-border-strong bg-card px-2 text-[11px] font-medium text-heading hover:bg-surface-subtle"
                      >
                        <Film className="size-3 text-primary" aria-hidden="true" />
                        <span>Render Video Proof</span>
                      </Link>
                    </div>

                    <div className="flex flex-col justify-between gap-2 rounded-[7px] border border-border bg-surface-subtle/55 p-2.5">
                      <div>
                        <p className="text-[11.5px] font-semibold text-heading">
                          Closing Velocity &amp; Governance
                        </p>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                          {formatEur(closingStats.sealedEur)} sealed and{' '}
                          {formatEur(closingStats.inFlightEur)} in flight across E-Signature, with{' '}
                          {activeSkillsCount} Rain playbooks governing outreach quality.
                        </p>
                      </div>
                      <Link
                        to="/sign"
                        className="studio-press inline-flex h-6 w-fit items-center gap-1 rounded-[5px] border border-border-strong bg-card px-2 text-[11px] font-medium text-heading hover:bg-surface-subtle"
                      >
                        <ShieldCheck className="size-3 text-primary" aria-hidden="true" />
                        <span>Open Signing Room</span>
                      </Link>
                    </div>
                  </div>
                </SmoothDisclosure>
              </div>
            </div>
          ) : null}

          {/* ---------------------------------------------------------------
              LENS 2: MARKETING INITIATIVES
             --------------------------------------------------------------- */}
          {activeLens === 'marketing' ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-subtle/50 px-3.5 py-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { key: 'all', label: 'All', count: marketingInitiatives.length },
                      { key: 'event', label: 'Field Events', count: events.length },
                      { key: 'landing', label: 'Proof Rooms', count: landings.length },
                      { key: 'video', label: 'Proof Videos', count: videos.length },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setMarketingFilter(item.key)}
                      className={cn(
                        'studio-press inline-flex h-6 items-center gap-1.5 rounded-[5px] border px-2 text-[11.5px] font-medium transition-colors',
                        marketingFilter === item.key
                          ? 'border-border-strong bg-card text-heading shadow-xs'
                          : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-heading',
                      )}
                    >
                      <span>{item.label}</span>
                      <span className="tabular-nums text-muted-foreground">{item.count}</span>
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <StudioTooltip content="Render a new executive customer proof video in Claude Video Studio">
                    <Link
                      to="/claude"
                      className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] border border-border-strong bg-card px-2 text-[11.5px] font-medium text-heading hover:bg-surface-subtle"
                    >
                      <Clapperboard className="size-3 text-primary" aria-hidden="true" />
                      <span>Render Video</span>
                    </Link>
                  </StudioTooltip>
                </div>
              </div>

              {filteredMarketingInitiatives.length === 0 ? (
                <div className="border-t border-divider px-4 py-7 text-center">
                  <p className="text-[13px] font-medium text-heading">
                    No active Marketing initiatives in this view yet
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Launch an event radar, buyer proof room, or customer video reel to feed Sales
                    pipeline directly.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <Link
                      to="/gtm/events"
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
                    >
                      <CalendarRange className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>Plan Field Event</span>
                    </Link>
                    <Link
                      to="/landings"
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
                    >
                      <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>Create Proof Room</span>
                    </Link>
                    <Link
                      to="/claude"
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      <Clapperboard className="size-3.5" aria-hidden="true" />
                      <span>Render Video</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <div>
                  {filteredMarketingInitiatives.slice(0, 8).map((item, idx) => {
                    const isOpen = expandedInitiativeId === item.id;
                    const taskBusy = creatingTaskKey === item.id;
                    const taskDone = Boolean(createdTaskKeys[item.id]);

                    return (
                      <div key={item.id} className="border-t border-divider">
                        <div className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-surface-subtle/60">
                          <StudioTooltip content={isOpen ? 'Hide initiative telemetry' : 'Expand attribution details'}>
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              aria-label={`Toggle details for ${item.title}`}
                              onClick={() =>
                                setExpandedInitiativeId((cur) => (cur === item.id ? null : item.id))
                              }
                              className="studio-press inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                            >
                              <ChevronDown
                                aria-hidden="true"
                                className={cn(
                                  'size-3 transition-transform duration-150',
                                  isOpen && 'rotate-180',
                                )}
                              />
                            </button>
                          </StudioTooltip>

                          <span className="studio-pill shrink-0">
                            <span
                              aria-hidden="true"
                              className="studio-pill-dot"
                              style={{ backgroundColor: item.statusDot }}
                            />
                            <span>{item.statusLabel}</span>
                          </span>

                          <div className="min-w-0 flex-1">
                            <Link
                              to={item.route}
                              className="block truncate text-[12.5px] font-medium text-heading hover:underline"
                            >
                              {item.title}
                            </Link>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {item.subtitle}
                            </span>
                          </div>

                          <div className="hidden w-36 shrink-0 sm:block">
                            <div className="flex items-center justify-between text-[11px] tabular-nums">
                              <span className="font-medium text-heading">{item.primaryMetric}</span>
                              <span className="truncate text-muted-foreground">
                                {item.secondaryMetric}
                              </span>
                            </div>
                            <GpuHealthBar
                              ratio={item.healthRatio}
                              color={item.statusDot}
                              index={idx}
                              className="mt-1 h-1"
                            />
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-1">
                            <StudioTooltip content="Prefill Elephant AI campaign brief with this initiative">
                              <button
                                type="button"
                                disabled={!canAgent}
                                onClick={() => handleSeedFromCockpit(item.briefPrompt)}
                                className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] bg-primary px-2 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-45"
                              >
                                <Sparkles className="size-3" aria-hidden="true" />
                                <span>Turn into Brief</span>
                              </button>
                            </StudioTooltip>

                            <StudioTooltip content="Create a live Sales follow-up task in Workspace Tasks">
                              <button
                                type="button"
                                disabled={taskBusy}
                                onClick={() =>
                                  void handleCreateSalesTask({
                                    key: item.id,
                                    title: item.taskTitle,
                                    description: item.taskDescription,
                                    priority: 'high',
                                    sourceRef: item.sourceRef,
                                    tags: ['marketing-handoff', item.kind],
                                  })
                                }
                                className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle disabled:opacity-45"
                              >
                                {taskBusy ? (
                                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                ) : taskDone ? (
                                  <Check className="size-3 text-[var(--studio-green)]" aria-hidden="true" />
                                ) : (
                                  <ListTodo className="size-3 text-muted-foreground" aria-hidden="true" />
                                )}
                                <span>{taskDone ? 'Task Added' : 'Create Sales Task'}</span>
                              </button>
                            </StudioTooltip>

                            <StudioTooltip content={`Open ${item.title} in split view`}>
                              <button
                                type="button"
                                onClick={() => openSplit(item.splitRoute)}
                                aria-label={`Open ${item.title} in split view`}
                                className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                              >
                                <Columns2 className="size-3" aria-hidden="true" />
                              </button>
                            </StudioTooltip>
                          </div>
                        </div>

                        <SmoothDisclosure open={isOpen}>
                          <div className="grid gap-2 border-t border-divider bg-surface-sunken/50 px-4 py-2.5 text-[11.5px] sm:grid-cols-2">
                            <div>
                              <span className="font-semibold text-heading">Attribution Signal</span>
                              <p className="mt-0.5 text-muted-foreground">{item.attributionNote}</p>
                            </div>
                            <div className="flex flex-col justify-between gap-2">
                              <div>
                                <span className="font-semibold text-heading">
                                  Recommended Sales Handoff
                                </span>
                                <p className="mt-0.5 text-muted-foreground">
                                  {item.recommendedPlay}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Link
                                  to="/claude"
                                  className="studio-press inline-flex items-center gap-1 font-medium text-link hover:underline"
                                >
                                  <Clapperboard className="size-3" aria-hidden="true" />
                                  <span>Render Video</span>
                                </Link>
                                <span aria-hidden="true" className="text-border-strong">
                                  ·
                                </span>
                                <Link
                                  to={item.route}
                                  className="studio-press inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-heading hover:underline"
                                >
                                  <span>Open Workspace</span>
                                  <ArrowUpRight className="size-3" aria-hidden="true" />
                                </Link>
                              </div>
                            </div>
                          </div>
                        </SmoothDisclosure>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {/* ---------------------------------------------------------------
              LENS 3: SALES VELOCITY
             --------------------------------------------------------------- */}
          {activeLens === 'sales' ? (
            <div>
              {annotatedDeals.length === 0 ? (
                <div className="px-4 py-7 text-center">
                  <p className="text-[13px] font-medium text-heading">
                    No active deals to map against Marketing assets yet
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Create opportunities in Contacts &amp; Deals or launch an Elephant AI brief to
                    populate pipeline velocity.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <Link
                      to="/gtm/crm"
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
                    >
                      <Briefcase className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>Open Contacts &amp; Deals</span>
                    </Link>
                    <button
                      type="button"
                      disabled={!canAgent}
                      onClick={() =>
                        handleSeedFromCockpit(
                          'Identify top ICP target accounts in Europe, pair them with verified customer proof rooms, and queue approved Email and LinkedIn drafts.',
                        )
                      }
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-45"
                    >
                      <Sparkles className="size-3.5" aria-hidden="true" />
                      <span>Seed Pipeline Brief</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="studio-tbl w-full">
                    <thead>
                      <tr>
                        <th className="pl-3.5">Active Deal</th>
                        <th>Marketing Asset Readiness</th>
                        <th className="w-28">Coverage</th>
                        <th className="text-right">Value</th>
                        <th className="pr-3.5 text-right">Next Best Asset</th>
                      </tr>
                    </thead>
                    <tbody>
                      {annotatedDeals.map((row, idx) => {
                        const taskKey = `deal-fu-${row.deal.id}`;
                        const taskBusy = creatingTaskKey === taskKey;
                        const taskDone = Boolean(createdTaskKeys[taskKey]);
                        const readinessPills = [
                          {
                            label: 'Proof Room',
                            ready: Boolean(row.matchedLanding),
                            dot: 'var(--studio-blue)',
                            tip: row.matchedLanding
                              ? `Matched proof room: ${row.matchedLanding.title}`
                              : 'No account proof room matched yet',
                          },
                          {
                            label: 'Event Signal',
                            ready: Boolean(row.matchedEvent),
                            dot: 'var(--studio-teal)',
                            tip: row.matchedEvent
                              ? `Matched field event: ${row.matchedEvent.title}`
                              : 'No field event overlap detected',
                          },
                          {
                            label: 'Video Reel',
                            ready: Boolean(row.matchedVideo),
                            dot: 'var(--studio-orange)',
                            tip: row.matchedVideo
                              ? `Matched proof video: ${row.matchedVideo.title}`
                              : 'No customer proof reel attached yet',
                          },
                          {
                            label: 'Signing Room',
                            ready: Boolean(row.matchedEnvelope),
                            dot: 'var(--studio-green)',
                            tip: row.matchedEnvelope
                              ? `Matched agreement: ${row.matchedEnvelope.title}`
                              : 'No E-Signature envelope created yet',
                          },
                        ];

                        return (
                          <tr key={row.deal.id}>
                            <td className="py-2 pl-3.5">
                              <Link to="/gtm/crm" className="block min-w-[140px] max-w-[220px]">
                                <span className="block truncate text-[12.5px] font-medium text-heading hover:underline">
                                  {row.deal.title}
                                </span>
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {row.companyName} · {formatStageLabel(row.deal.stage)}
                                </span>
                              </Link>
                            </td>

                            <td className="py-2">
                              <div className="flex flex-wrap items-center gap-1">
                                {readinessPills.map((pill) => (
                                  <StudioTooltip key={pill.label} content={pill.tip}>
                                    <span
                                      className={cn(
                                        'studio-pill',
                                        !pill.ready && 'opacity-55',
                                      )}
                                    >
                                      <span
                                        aria-hidden="true"
                                        className="studio-pill-dot"
                                        style={{
                                          backgroundColor: pill.ready
                                            ? pill.dot
                                            : 'var(--studio-gray)',
                                        }}
                                      />
                                      <span>{pill.label}</span>
                                    </span>
                                  </StudioTooltip>
                                ))}
                              </div>
                            </td>

                            <td className="py-2">
                              <div className="flex items-center gap-1.5">
                                <GpuHealthBar
                                  ratio={row.readinessRatio}
                                  color={
                                    row.readinessCount >= 3
                                      ? 'var(--studio-green)'
                                      : row.readinessCount >= 2
                                        ? 'var(--studio-blue)'
                                        : 'var(--studio-amber)'
                                  }
                                  index={idx}
                                />
                                <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                                  {row.readinessCount}/4
                                </span>
                              </div>
                            </td>

                            <td className="whitespace-nowrap py-2 text-right text-[12.5px] font-medium text-heading tabular-nums">
                              {formatMinorMoney(row.deal.amount_minor, row.deal.currency)}
                            </td>

                            <td className="py-2 pr-3.5 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                <StudioTooltip content={row.nextBestAsset.detail}>
                                  <Link
                                    to={row.nextBestAsset.to}
                                    className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] bg-primary px-2 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover"
                                  >
                                    <span>{row.nextBestAsset.label}</span>
                                    <ArrowRight className="size-3" aria-hidden="true" />
                                  </Link>
                                </StudioTooltip>

                                <StudioTooltip content={`Create a follow-up task for ${row.deal.title}`}>
                                  <button
                                    type="button"
                                    disabled={taskBusy}
                                    onClick={() =>
                                      void handleCreateSalesTask({
                                        key: taskKey,
                                        title: `Follow up ${row.deal.title}: ${row.nextBestAsset.label}`,
                                        description: `${row.companyName}: ${row.nextBestAsset.detail}`,
                                        priority: 'high',
                                        sourceRef: {
                                          kind: 'deal',
                                          id: row.deal.id,
                                          label: row.deal.title,
                                          href: '/gtm/crm',
                                        },
                                        tags: ['sales-velocity', 'asset-gap'],
                                      })
                                    }
                                    className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle disabled:opacity-45"
                                  >
                                    {taskBusy ? (
                                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                    ) : taskDone ? (
                                      <Check
                                        className="size-3 text-[var(--studio-green)]"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <ListTodo
                                        className="size-3 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{taskDone ? 'Queued' : 'Create Follow-Up'}</span>
                                  </button>
                                </StudioTooltip>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {/* ---------------------------------------------------------------
              LENS 4: CLOSING & E-SIGN
             --------------------------------------------------------------- */}
          {activeLens === 'closing' ? (
            <div className="p-3.5">
              {/* Top 3 Closing Summary Hairline Tiles */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className="studio-pill-dot"
                      style={{ backgroundColor: 'var(--studio-green)' }}
                    />
                    Sealed Agreements
                  </span>
                  <p className="mt-1 text-[19px] font-semibold text-heading tabular-nums">
                    {formatEur(closingStats.sealedEur)}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
                    {closingStats.sealedCount} signed envelope
                    {closingStats.sealedCount === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className="studio-pill-dot"
                      style={{ backgroundColor: 'var(--studio-amber)' }}
                    />
                    In-Flight Signature Value
                  </span>
                  <p className="mt-1 text-[19px] font-semibold text-heading tabular-nums">
                    {formatEur(closingStats.inFlightEur)}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
                    {closingStats.inFlightCount} awaiting counterparty sign-off
                  </p>
                </div>

                <div className="rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className="studio-pill-dot"
                      style={{ backgroundColor: 'var(--studio-blue)' }}
                    />
                    Drafts &amp; Late-Stage Deals
                  </span>
                  <p className="mt-1 text-[19px] font-semibold text-heading tabular-nums">
                    {closingStats.draftCount + lateStageDealsWithoutEnvelope.length}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
                    {closingStats.draftCount} draft{closingStats.draftCount === 1 ? '' : 's'} ·{' '}
                    {lateStageDealsWithoutEnvelope.length} deal
                    {lateStageDealsWithoutEnvelope.length === 1 ? '' : 's'} ready for contract
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                  <span className="text-[11.5px] font-medium text-muted-foreground">
                    E-Sign Seal Progress
                  </span>
                  <GpuHealthBar
                    ratio={closingStats.completionRatio}
                    color="var(--studio-green)"
                    index={0}
                    className="max-w-[220px]"
                  />
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {closingStats.activeTotal > 0
                      ? `${Math.round(closingStats.completionRatio * 100)}%`
                      : 'Ready'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <StudioTooltip content="Open E-Signature Studio in split view">
                    <button
                      type="button"
                      onClick={() => openSplit('/sign')}
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
                    >
                      <Columns2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>Split Signing Room</span>
                    </button>
                  </StudioTooltip>
                  <StudioTooltip content="Open full E-Signature workspace">
                    <Link
                      to="/sign"
                      className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      <FilePenLine className="size-3.5" aria-hidden="true" />
                      <span>Open Signing Room</span>
                    </Link>
                  </StudioTooltip>
                </div>
              </div>

              {/* Live Envelopes + Late-Stage Deal Bridge */}
              <div className="mt-3 overflow-hidden rounded-[8px] border border-border bg-card">
                {envelopes.length === 0 && lateStageDealsWithoutEnvelope.length === 0 ? (
                  <div className="px-4 py-6 text-center">
                    <p className="text-[13px] font-medium text-heading">
                      Signing Room is ready for your next closing packet
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Draft an NDA, MSA, or Order Form in E-Signature and tie it directly to active
                      deals.
                    </p>
                  </div>
                ) : (
                  <div>
                    {envelopes.slice(0, 5).map((env) => {
                      const meta = envelopeStatusMeta(env.status);
                      return (
                        <div key={env.id} className="studio-row">
                          <span
                            aria-hidden="true"
                            className="studio-pill-dot"
                            style={{ backgroundColor: meta.dot }}
                          />
                          <div className="min-w-0 flex-1">
                            <Link
                              to="/sign"
                              className="block truncate text-[12.5px] font-medium text-heading hover:underline"
                            >
                              {env.title}
                            </Link>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {env.recipientName}
                              {env.companyName && env.companyName !== env.recipientName
                                ? ` · ${env.companyName}`
                                : ''}
                            </span>
                          </div>
                          <span className="studio-pill">{meta.label}</span>
                          <span className="hidden w-20 text-right text-[12px] font-medium text-heading tabular-nums sm:inline">
                            {env.valueEur > 0 ? formatEur(env.valueEur) : 'Standard'}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <StudioTooltip content="Seed a closing follow-up brief in Elephant AI">
                              <button
                                type="button"
                                disabled={!canAgent}
                                onClick={() =>
                                  handleSeedFromCockpit(
                                    `Draft a calm executive closing note for ${env.recipientName}${env.companyName ? ` (${env.companyName})` : ''} regarding "${env.title}" (${meta.label}) to accelerate signature and confirm kickoff dates.`,
                                  )
                                }
                                className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-card px-2 text-[11px] font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle disabled:opacity-45"
                              >
                                <Sparkles className="size-3 text-primary" aria-hidden="true" />
                                <span>Launch Deal Brief</span>
                              </button>
                            </StudioTooltip>
                          </div>
                        </div>
                      );
                    })}

                    {lateStageDealsWithoutEnvelope.map((deal) => {
                      const company = deal.company_id ? companyById.get(deal.company_id) : undefined;
                      return (
                        <div key={`closing-deal-${deal.id}`} className="studio-row">
                          <span
                            aria-hidden="true"
                            className="studio-pill-dot"
                            style={{ backgroundColor: 'var(--studio-blue)' }}
                          />
                          <div className="min-w-0 flex-1">
                            <Link
                              to="/gtm/crm"
                              className="block truncate text-[12.5px] font-medium text-heading hover:underline"
                            >
                              {deal.title}
                            </Link>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {company?.name || 'Late-stage deal'} · {formatStageLabel(deal.stage)}{' '}
                              · No envelope drafted yet
                            </span>
                          </div>
                          <span className="hidden w-20 text-right text-[12px] font-medium text-heading tabular-nums sm:inline">
                            {formatMinorMoney(deal.amount_minor, deal.currency)}
                          </span>
                          <Link
                            to="/sign"
                            className="studio-press inline-flex h-6 shrink-0 items-center gap-1 rounded-[5px] bg-primary px-2 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover"
                          >
                            <FilePenLine className="size-3" aria-hidden="true" />
                            <span>Prepare Contract</span>
                          </Link>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </DirectionalView>

        {/* =================================================================
            SECTION B: INTERACTIVE PHYSICS INITIATIVE STRIP (Rules 9 & 10)
           ================================================================= */}
        <div className="border-t border-divider bg-surface-subtle/35">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Layers className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <h3 className="truncate text-[12px] font-semibold tracking-[-0.01em] text-heading">
                Cross-Functional Initiative Rail
              </h3>
              <span className="hidden text-[11px] text-muted-foreground sm:inline">
                Drag or flick to scan · Click any card for War-Room Brief
              </span>
            </div>

            <div className="flex items-center gap-1">
              <span className="studio-pill mr-1 tabular-nums">{railCards.length} live</span>
              <StudioTooltip content="Scroll initiatives left">
                <button
                  type="button"
                  aria-label="Scroll initiatives left"
                  onClick={() => scrollRailBy(-1)}
                  className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                >
                  <ChevronLeft className="size-3.5" aria-hidden="true" />
                </button>
              </StudioTooltip>
              <StudioTooltip content="Scroll initiatives right">
                <button
                  type="button"
                  aria-label="Scroll initiatives right"
                  onClick={() => scrollRailBy(1)}
                  className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:text-heading"
                >
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                </button>
              </StudioTooltip>
            </div>
          </div>

          <div data-testid="cockpit-initiative-rail">
            <PhysicsScrollRail
              scrollerRef={railScrollerRef}
              ariaLabel="Cross-functional Sales and Marketing initiatives"
              listClassName="gap-2.5 px-3.5 py-3"
            >
              {railCards.map((card, idx) => (
                <StudioTooltip key={card.id} content="Open Initiative War-Room Brief">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedRailCard(card)}
                    onKeyDown={(e) => handleRailCardKeyDown(e, card)}
                    aria-label={`Open War-Room Brief for ${card.title}`}
                    className="studio-press group flex w-[248px] shrink-0 cursor-pointer flex-col justify-between gap-2 rounded-[8px] border border-border bg-card p-3 text-left transition-colors hover:border-border-strong hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="studio-pill">
                        <span
                          aria-hidden="true"
                          className="studio-pill-dot"
                          style={{ backgroundColor: card.dotColor }}
                        />
                        <span>{card.categoryLabel}</span>
                      </span>
                      <span className="font-mono text-[11px] font-medium text-heading tabular-nums">
                        {card.primaryMetric}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-heading group-hover:text-primary">
                        {card.title}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {card.subtitle}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <GpuHealthBar
                        ratio={card.healthRatio}
                        color={card.dotColor}
                        index={idx}
                        className="h-1"
                      />
                      <div className="flex items-center justify-between text-[10.5px] text-muted-foreground">
                        <span className="truncate">{card.secondaryMetric}</span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-foreground">
                          <span>War-Room</span>
                          <ArrowUpRight className="size-3" aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                  </div>
                </StudioTooltip>
              ))}
            </PhysicsScrollRail>
          </div>
        </div>
      </section>

      {/* ===================================================================
          PHYSICS WAR-ROOM DRAWER (Rules 1, 9 & 10: Velocity Dismiss + Edge Resistance)
         =================================================================== */}
      <PhysicsDrawer
        open={selectedRailCard !== null}
        onClose={() => setSelectedRailCard(null)}
        ariaLabel={
          selectedRailCard
            ? `Initiative War-Room Brief: ${selectedRailCard.title}`
            : 'Initiative War-Room Brief'
        }
      >
        {selectedRailCard ? (
          <div className="flex h-full flex-col">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="studio-pill">
                    <span
                      aria-hidden="true"
                      className="studio-pill-dot"
                      style={{ backgroundColor: selectedRailCard.dotColor }}
                    />
                    <span>{selectedRailCard.categoryLabel}</span>
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Drag right to dismiss
                  </span>
                </div>
                <h2 className="mt-2 text-[17px] font-semibold leading-snug tracking-[-0.02em] text-heading">
                  {selectedRailCard.title}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {selectedRailCard.subtitle}
                </p>
              </div>

              <StudioTooltip content="Close War-Room Brief" shortcut="Esc">
                <button
                  type="button"
                  onClick={() => setSelectedRailCard(null)}
                  aria-label="Close War-Room Brief"
                  className="studio-press inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground hover:border-border-strong hover:bg-surface-subtle hover:text-heading"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </StudioTooltip>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Telemetry Grid */}
              <div className="grid grid-cols-3 gap-2">
                {selectedRailCard.telemetry.map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded-[8px] border border-border bg-surface-sunken/70 p-2.5"
                  >
                    <span className="block text-[10.5px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
                      {metric.label}
                    </span>
                    <span className="mt-1 block truncate text-[15px] font-semibold text-heading tabular-nums">
                      {metric.value}
                    </span>
                    <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground">
                      {metric.detail}
                    </span>
                  </div>
                ))}
              </div>

              {/* Momentum Gauge */}
              <div className="rounded-[8px] border border-border bg-card p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-heading">Initiative Momentum</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {Math.round(selectedRailCard.healthRatio * 100)}% readiness
                  </span>
                </div>
                <GpuHealthBar
                  ratio={selectedRailCard.healthRatio}
                  color={selectedRailCard.dotColor}
                  index={0}
                  className="mt-2"
                />
              </div>

              {/* Attribution Role */}
              <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                  Attribution Role
                </p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-foreground">
                  {selectedRailCard.attributionRole}
                </p>
              </div>

              {/* Recommended Execution Move */}
              <div className="rounded-[8px] border border-border bg-card p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                  Next Best Cross-Functional Move
                </p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-heading">
                  {selectedRailCard.recommendedMove}
                </p>
              </div>

              {/* Brief Preview */}
              <div className="rounded-[8px] border border-border bg-surface-sunken/60 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-heading">
                  <Sparkles className="size-3 text-primary" aria-hidden="true" />
                  <span>Ready-to-Run Elephant AI Campaign Prompt</span>
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
                  {selectedRailCard.briefPrompt}
                </p>
              </div>
            </div>

            {/* Drawer Direct Execution Footer */}
            <div className="border-t border-border bg-surface-subtle/50 px-5 py-3.5">
              <div className="grid gap-2 sm:grid-cols-2">
                <StudioTooltip content="Create a live follow-up task in Workspace Tasks">
                  <button
                    type="button"
                    disabled={creatingTaskKey === `drawer-${selectedRailCard.id}`}
                    onClick={() =>
                      void handleCreateSalesTask({
                        key: `drawer-${selectedRailCard.id}`,
                        title: selectedRailCard.taskTitle,
                        description: selectedRailCard.taskDescription,
                        priority: selectedRailCard.taskPriority,
                        sourceRef: selectedRailCard.sourceRef,
                        tags: ['war-room', selectedRailCard.kind],
                      })
                    }
                    className="studio-press-lg inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-heading hover:bg-surface-subtle disabled:opacity-45"
                  >
                    {creatingTaskKey === `drawer-${selectedRailCard.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : createdTaskKeys[`drawer-${selectedRailCard.id}`] ? (
                      <CheckCircle2
                        className="size-3.5 text-[var(--studio-green)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <ListTodo className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span>
                      {createdTaskKeys[`drawer-${selectedRailCard.id}`]
                        ? 'Follow-Up Task Created'
                        : 'Create Follow-Up Task'}
                    </span>
                  </button>
                </StudioTooltip>

                <StudioTooltip content="Seed the Elephant AI campaign composer and jump straight to it">
                  <button
                    type="button"
                    disabled={!canAgent}
                    onClick={() => handleSeedFromCockpit(selectedRailCard.briefPrompt, true)}
                    className="studio-press-lg inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-primary-hover disabled:opacity-45"
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    <span>Seed AI Campaign Brief</span>
                  </button>
                </StudioTooltip>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                <StudioTooltip content="Open this workspace side-by-side in Split View">
                  <button
                    type="button"
                    onClick={() => {
                      const targetRoute = selectedRailCard.splitRoute;
                      setSelectedRailCard(null);
                      openSplit(targetRoute);
                    }}
                    className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle"
                  >
                    <Columns2 className="size-3 text-muted-foreground" aria-hidden="true" />
                    <span>Open in Split View</span>
                  </button>
                </StudioTooltip>

                <Link
                  to={selectedRailCard.route}
                  onClick={() => setSelectedRailCard(null)}
                  className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-xs font-medium text-link hover:underline"
                >
                  <span>Open full module</span>
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        ) : null}
      </PhysicsDrawer>
    </LuxuryEntrance>
  );
}
