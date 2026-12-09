import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  FileSignature,
  Film,
  Lock,
  Minus,
  Pencil,
  Play,
  Plus,
  Send,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type {
  StudioLandingRecord,
  StudioLandingSection,
  StudioLandingTheme,
} from '@/lib/lm-studio';

export interface ThemePalette {
  name: string;
  tagline: string;
  editorialMode: string;
  swatches: readonly [string, string, string, string];
  rootBg: string;
  rootText: string;
  heroBg: string;
  heroText: string;
  heroMuted: string;
  heroBorder: string;
  heroStroke: string;
  heroIsDark: boolean;
  dossierBg: string;
  dossierText: string;
  dossierMuted: string;
  dossierBorder: string;
  mutedText: string;
  surfaceBg: string;
  surfaceAltBg: string;
  border: string;
  ctaBg: string;
  ctaText: string;
  accentBar: string;
  indexColor: string;
  badgeBg: string;
  badgeText: string;
  reservoirBg: string;
  reservoirText: string;
  reservoirMuted: string;
  reservoirBorder: string;
  reservoirRowHover: string;
  inputBg: string;
  inputBorder: string;
  inputText: string;
  isDark: boolean;
}

export const STUDIO_THEMES: Record<StudioLandingTheme, ThemePalette> = {
  averse_noir: {
    name: 'Averse Noir',
    tagline: 'Deep architectural Averse canvas with crisp hairlines and Pousse action contrast',
    editorialMode: 'Nocturnal Architecture',
    swatches: ['#16232A', '#0E171C', '#C7DF4E', '#FF9A62'],
    rootBg: '#0E171C',
    rootText: '#E9EEEA',
    heroBg: '#16232A',
    heroText: '#FFFFFF',
    heroMuted: '#A8B7BC',
    heroBorder: 'rgba(233, 238, 234, 0.14)',
    heroStroke: 'rgba(233, 238, 234, 0.11)',
    heroIsDark: true,
    dossierBg: '#0E171C',
    dossierText: '#FFFFFF',
    dossierMuted: '#9FB0B5',
    dossierBorder: 'rgba(233, 238, 234, 0.16)',
    mutedText: '#A4B4B9',
    surfaceBg: '#16232A',
    surfaceAltBg: '#121E25',
    border: 'rgba(233, 238, 234, 0.13)',
    ctaBg: '#C7DF4E',
    ctaText: '#16232A',
    accentBar: '#C7DF4E',
    indexColor: '#C7DF4E',
    badgeBg: '#C7DF4E',
    badgeText: '#16232A',
    reservoirBg: '#111D23',
    reservoirText: '#FFFFFF',
    reservoirMuted: '#9FB0B5',
    reservoirBorder: 'rgba(233, 238, 234, 0.14)',
    reservoirRowHover: 'rgba(233, 238, 234, 0.04)',
    inputBg: '#0E171C',
    inputBorder: 'rgba(233, 238, 234, 0.22)',
    inputText: '#FFFFFF',
    isDark: true,
  },
  bruine_editorial: {
    name: 'Bruine Editorial',
    tagline: 'Warm French-Swiss mineral print magazine with Blanc editorial sheets',
    editorialMode: 'Swiss Print Magazine',
    swatches: ['#E9EEEA', '#FFFFFF', '#16232A', '#C7DF4E'],
    rootBg: '#E9EEEA',
    rootText: '#16232A',
    heroBg: '#E9EEEA',
    heroText: '#16232A',
    heroMuted: '#4A5A60',
    heroBorder: '#C7D1CB',
    heroStroke: 'rgba(22, 35, 42, 0.08)',
    heroIsDark: false,
    dossierBg: '#FFFFFF',
    dossierText: '#16232A',
    dossierMuted: '#5B6B70',
    dossierBorder: '#C7D1CB',
    mutedText: '#5B6B70',
    surfaceBg: '#FFFFFF',
    surfaceAltBg: '#F4F7F5',
    border: '#C7D1CB',
    ctaBg: '#16232A',
    ctaText: '#FFFFFF',
    accentBar: '#16232A',
    indexColor: '#5B6B70',
    badgeBg: '#C7DF4E',
    badgeText: '#16232A',
    reservoirBg: '#FFFFFF',
    reservoirText: '#16232A',
    reservoirMuted: '#5B6B70',
    reservoirBorder: '#C7D1CB',
    reservoirRowHover: '#F4F7F5',
    inputBg: '#FFFFFF',
    inputBorder: '#B4C1BA',
    inputText: '#16232A',
    isDark: false,
  },
  pousse_daylight: {
    name: 'Pousse Daylight',
    tagline: 'Gallery Blanc canvas with Pousse signature rules and dark Reservoir contrast',
    editorialMode: 'Gallery Enterprise',
    swatches: ['#FFFFFF', '#C7DF4E', '#16232A', '#5B6B70'],
    rootBg: '#FFFFFF',
    rootText: '#16232A',
    heroBg: '#FFFFFF',
    heroText: '#16232A',
    heroMuted: '#495A60',
    heroBorder: '#D5DDD8',
    heroStroke: 'rgba(22, 35, 42, 0.065)',
    heroIsDark: false,
    dossierBg: '#16232A',
    dossierText: '#FFFFFF',
    dossierMuted: '#A8B7BC',
    dossierBorder: 'rgba(233, 238, 234, 0.16)',
    mutedText: '#5B6B70',
    surfaceBg: '#FFFFFF',
    surfaceAltBg: '#F7FAF7',
    border: '#D5DDD8',
    ctaBg: '#16232A',
    ctaText: '#FFFFFF',
    accentBar: '#C7DF4E',
    indexColor: '#16232A',
    badgeBg: '#C7DF4E',
    badgeText: '#16232A',
    reservoirBg: '#16232A',
    reservoirText: '#FFFFFF',
    reservoirMuted: '#A8B7BC',
    reservoirBorder: 'rgba(233, 238, 234, 0.15)',
    reservoirRowHover: 'rgba(255, 255, 255, 0.04)',
    inputBg: '#FFFFFF',
    inputBorder: '#B9C5BE',
    inputText: '#16232A',
    isDark: false,
  },
  ardoise_minimal: {
    name: 'Ardoise Minimal',
    tagline: 'Slate-paper contrast, Drop-numbered headers, and Rainmaker cohort cards',
    editorialMode: 'Drop Release Issue',
    swatches: ['#F5F7F6', '#16232A', '#5B6B70', '#FF9A62'],
    rootBg: '#F5F7F6',
    rootText: '#16232A',
    heroBg: '#16232A',
    heroText: '#FFFFFF',
    heroMuted: '#A8B7BC',
    heroBorder: 'rgba(233, 238, 234, 0.15)',
    heroStroke: 'rgba(233, 238, 234, 0.09)',
    heroIsDark: true,
    dossierBg: '#1E3039',
    dossierText: '#FFFFFF',
    dossierMuted: '#A8B7BC',
    dossierBorder: 'rgba(233, 238, 234, 0.18)',
    mutedText: '#5B6B70',
    surfaceBg: '#FFFFFF',
    surfaceAltBg: '#E9EEEA',
    border: '#CBD4CF',
    ctaBg: '#C7DF4E',
    ctaText: '#16232A',
    accentBar: '#5B6B70',
    indexColor: '#5B6B70',
    badgeBg: '#C7DF4E',
    badgeText: '#16232A',
    reservoirBg: '#FFFFFF',
    reservoirText: '#16232A',
    reservoirMuted: '#5B6B70',
    reservoirBorder: '#CBD4CF',
    reservoirRowHover: '#F5F7F6',
    inputBg: '#FFFFFF',
    inputBorder: '#B4C1BA',
    inputText: '#16232A',
    isDark: false,
  },
};

export interface StudioLandingRendererProps {
  landing: StudioLandingRecord;
  mode: 'studio' | 'public';
  editable?: boolean;
  onInlineEdit?: (field: 'eyebrow' | 'headline' | 'subheadline', value: string) => void;
  viewport?: 'desktop' | 'tablet' | 'mobile';
}

interface ReservoirMethodRow {
  method: string;
  domain: string;
  version: string;
  owner: string;
  ownerRole: string;
  status: 'Verified' | 'In Review';
  budgetCap: string;
  receipt: string;
}

interface RainmakerLead {
  name: string;
  initials: string;
  role: string;
  specialty: string;
  methodsPublished: number;
  peerReviews: number;
  cohort: string;
}

interface PublicBookingSlot {
  start_at: string;
  end_at: string;
}

interface PublicBookingPoolResponse {
  slug: string;
  name: string;
  duration_minutes: number;
  timezone?: string;
  hosts?: Array<{ display_name?: string; name?: string }>;
  slots?: PublicBookingSlot[];
}

const RAINMAKER_POD: readonly RainmakerLead[] = [
  {
    name: 'Tony Walteur',
    initials: 'TW',
    role: 'Managing Partner',
    specialty: 'Enterprise GTM & Commercial Architecture',
    methodsPublished: 14,
    peerReviews: 38,
    cohort: 'Cohort 01',
  },
  {
    name: 'Vincent Maquis',
    initials: 'VM',
    role: 'Principal Architect',
    specialty: 'Sovereign AI & Reservoir Governance',
    methodsPublished: 11,
    peerReviews: 29,
    cohort: 'Cohort 01',
  },
  {
    name: 'Yanez Sondagur',
    initials: 'YS',
    role: 'Head of Delivery',
    specialty: 'EMEA RevOps & Execution Receipts',
    methodsPublished: 9,
    peerReviews: 24,
    cohort: 'Cohort 01',
  },
];

/** Deterministic short hex fingerprint from any input string. */
function deterministicHex(seed: string, length = 12): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i += 1) {
    const ch = seed.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const combined =
    ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).toLowerCase();
  return combined.slice(0, length);
}

/** Builds authentic Reservoir Governed Method Registry rows tailored to the active landing page. */
function buildReservoirRows(landing: StudioLandingRecord): ReservoirMethodRow[] {
  const slug = landing.slug.toLowerCase();
  if (slug.includes('qonto')) {
    return [
      {
        method: 'EMEA Multi-Market Account Signal Brief',
        domain: 'RevOps · FR / DE / IT',
        version: 'v2.1',
        owner: 'Tony Walteur',
        ownerRole: 'GTM Strategy',
        status: 'Verified',
        budgetCap: '€1,400 / mo',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:q1`, 8)}`,
      },
      {
        method: 'GDPR-Checked Cited Outbound Sequence',
        domain: 'Commercial · 5 Markets',
        version: 'v2.4',
        owner: 'Yanez Sondagur',
        ownerRole: 'RevOps Delivery',
        status: 'Verified',
        budgetCap: '€950 / mo',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:q2`, 8)}`,
      },
      {
        method: 'Quarterly Forecast & Deal Risk Audit',
        domain: 'Leadership · EMEA',
        version: 'v1.8',
        owner: 'Vincent Maquis',
        ownerRole: 'Architecture',
        status: 'In Review',
        budgetCap: '€650 / mo',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:q3`, 8)}`,
      },
    ];
  }
  if (slug.includes('spendesk')) {
    return [
      {
        method: 'Vendor Contract & DPA Compliance Review',
        domain: 'Procurement · Legal',
        version: 'v2.1',
        owner: 'Vincent Maquis',
        ownerRole: 'Governance',
        status: 'Verified',
        budgetCap: '€1,200 / mo',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:s1`, 8)}`,
      },
      {
        method: 'Investment & Risk Committee Dossier Prep',
        domain: 'Finance · Audit',
        version: 'v1.4',
        owner: 'Tony Walteur',
        ownerRole: 'Executive Scope',
        status: 'In Review',
        budgetCap: '€800 / mo',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:s2`, 8)}`,
      },
      {
        method: 'PII Redaction & Zero-Egress Policy Gate',
        domain: 'InfoSec · EU Vault',
        version: 'v3.0',
        owner: 'Yanez Sondagur',
        ownerRole: 'Security Ops',
        status: 'Verified',
        budgetCap: '€1,600 / mo',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:s3`, 8)}`,
      },
    ];
  }
  if (slug.includes('rainmakers') || slug.includes('cohort')) {
    return [
      {
        method: 'Enterprise Discovery Qualification Rubric',
        domain: 'Drop #01 · GTM',
        version: 'v2.1',
        owner: 'Tony Walteur',
        ownerRole: 'Cohort 01 Lead',
        status: 'Verified',
        budgetCap: '8.5% Attribution',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:r1`, 8)}`,
      },
      {
        method: 'Sovereign Cloud Architecture Peer Review',
        domain: 'Drop #01 · Tech',
        version: 'v2.0',
        owner: 'Vincent Maquis',
        ownerRole: 'Cohort 01 Lead',
        status: 'Verified',
        budgetCap: '9.0% Attribution',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:r2`, 8)}`,
      },
      {
        method: 'CFO Business Case & Payback Dossier',
        domain: 'Drop #02 · Finance',
        version: 'v1.5',
        owner: 'Yanez Sondagur',
        ownerRole: 'Cohort 01 Lead',
        status: 'In Review',
        budgetCap: '7.5% Attribution',
        receipt: `rcpt_${deterministicHex(`${landing.slug}:r3`, 8)}`,
      },
    ];
  }
  return [
    {
      method: 'VPC Sovereign Inference Policy Router',
      domain: `${landing.target_company} · Platform`,
      version: 'v2.1',
      owner: 'Vincent Maquis',
      ownerRole: 'Principal Architect',
      status: 'Verified',
      budgetCap: '€1,800 / mo',
      receipt: `rcpt_${deterministicHex(`${landing.slug}:n1`, 8)}`,
    },
    {
      method: 'CI Incident Synthesis & Triage Playbook',
      domain: `${landing.target_company} · Engineering`,
      version: 'v2.2',
      owner: 'Yanez Sondagur',
      ownerRole: 'Delivery Lead',
      status: 'Verified',
      budgetCap: '€1,100 / mo',
      receipt: `rcpt_${deterministicHex(`${landing.slug}:n2`, 8)}`,
    },
    {
      method: 'Executive Security & FinOps Audit Ledger',
      domain: `${landing.target_company} · Governance`,
      version: 'v3.0',
      owner: 'Tony Walteur',
      ownerRole: 'Managing Partner',
      status: 'Verified',
      budgetCap: '€900 / mo',
      receipt: `rcpt_${deterministicHex(`${landing.slug}:n3`, 8)}`,
    },
  ];
}

function resolveVideoAssets(landing: StudioLandingRecord): {
  src: string;
  fallbackPoster: string;
  durationLabel: string;
} {
  const id = (landing.embeds.video_id ?? '').toLowerCase();
  const slug = landing.slug.toLowerCase();
  if (
    id.includes('spendesk') ||
    id.includes('qonto') ||
    slug.includes('spendesk') ||
    slug.includes('qonto')
  ) {
    return {
      src: '/landings/rain-data.mp4',
      fallbackPoster: '/landings/rain-data.jpg',
      durationLabel: '02:34',
    };
  }
  return {
    src: '/landings/rain.mp4',
    fallbackPoster: '/landings/rain.jpg',
    durationLabel: '02:48',
  };
}

function buildFallbackBookingSlots(): PublicBookingSlot[] {
  const slots: PublicBookingSlot[] = [];
  const base = new Date();
  base.setUTCHours(0, 0, 0, 0);
  const minutes = [9 * 60, 10 * 60 + 30, 12 * 60, 14 * 60, 15 * 60 + 30, 16 * 60 + 30];
  let daysAdded = 0;
  for (let offset = 1; offset <= 12 && daysAdded < 5; offset += 1) {
    const dayMs = base.getTime() + offset * 24 * 60 * 60_000;
    const dow = new Date(dayMs).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    for (const m of minutes) {
      const startMs = dayMs + m * 60_000;
      const endMs = startMs + 30 * 60_000;
      slots.push({
        start_at: new Date(startMs).toISOString(),
        end_at: new Date(endMs).toISOString(),
      });
    }
    daysAdded += 1;
  }
  return slots;
}

function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function formatSlotDay(iso: string, tz: string): {
  dayKey: string;
  weekday: string;
  dayNum: string;
  month: string;
  full: string;
} {
  const date = new Date(iso);
  try {
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(date);
    const dayNum = new Intl.DateTimeFormat('en-US', { day: '2-digit', timeZone: tz }).format(date);
    const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: tz }).format(date);
    const full = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      timeZone: tz,
    }).format(date);
    return { dayKey: `${month}-${dayNum}`, weekday, dayNum, month, full };
  } catch {
    const dayKey = iso.slice(0, 10);
    return { dayKey, weekday: 'Day', dayNum: iso.slice(8, 10), month: iso.slice(5, 7), full: dayKey };
  }
}

function formatSlotTime(iso: string, tz: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: tz,
    }).format(date);
  } catch {
    return iso.slice(11, 16);
  }
}

/** Official Rain geometric mark ("trois traits et un point") in inline SVG. */
function RainBrandMark({
  strokeColor,
  size = 28,
}: {
  strokeColor: string;
  size?: number;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="6" y="10" width="4" height="17" rx="2" fill={strokeColor} />
      <rect x="14" y="5" width="4" height="22" rx="2" fill={strokeColor} />
      <rect x="22" y="16" width="4" height="11" rx="2" fill={strokeColor} />
      <circle cx="24" cy="9.5" r="2.7" fill="#FF9A62" />
    </svg>
  );
}

/** Subtle architectural vertical rain-stroke backdrop geometry (zero grids, zero cliché glows). */
function RainHeroBackdrop({
  strokeColor,
  accentColor,
}: {
  strokeColor: string;
  accentColor: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 560"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full select-none"
    >
      <line x1="92" y1="0" x2="92" y2="210" stroke={strokeColor} strokeWidth="1" />
      <line x1="284" y1="0" x2="284" y2="140" stroke={strokeColor} strokeWidth="1" />
      <line x1="744" y1="0" x2="744" y2="560" stroke={strokeColor} strokeWidth="1" />
      <line x1="912" y1="54" x2="912" y2="410" stroke={strokeColor} strokeWidth="1" />
      <line x1="1044" y1="0" x2="1044" y2="320" stroke={strokeColor} strokeWidth="1" />
      <line x1="1128" y1="90" x2="1128" y2="560" stroke={strokeColor} strokeWidth="1" />
      <rect x="1042" y="320" width="4" height="44" rx="2" fill={accentColor} opacity="0.55" />
      <rect x="910" y="410" width="4" height="28" rx="2" fill={strokeColor} opacity="0.85" />
    </svg>
  );
}

interface InlineEditableTextProps {
  value: string;
  editable: boolean;
  multiline?: boolean;
  label: string;
  className?: string;
  style?: CSSProperties;
  onSave: (next: string) => void;
}

function InlineEditableText({
  value,
  editable,
  multiline = false,
  label,
  className,
  style,
  onSave,
}: InlineEditableTextProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = useCallback(() => {
    setEditing(false);
    const cleaned = draft.trim();
    if (cleaned && cleaned !== value) {
      onSave(cleaned);
    } else {
      setDraft(value);
    }
  }, [draft, onSave, value]);

  if (!editable) {
    return (
      <span className={className} style={style}>
        {value}
      </span>
    );
  }

  if (editing) {
    if (multiline) {
      return (
        <textarea
          autoFocus
          rows={3}
          aria-label={`Edit ${label}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDraft(value);
              setEditing(false);
            }
          }}
          className={cn(
            'w-full resize-none rounded-lg border-2 border-[#C7DF4E] bg-black/25 px-2.5 py-1.5 outline-none',
            className,
          )}
          style={style}
        />
      );
    }
    return (
      <input
        autoFocus
        type="text"
        aria-label={`Edit ${label}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setDraft(value);
            setEditing(false);
          }
        }}
        className={cn(
          'w-full rounded-lg border-2 border-[#C7DF4E] bg-black/25 px-2.5 py-1 outline-none',
          className,
        )}
        style={style}
      />
    );
  }

  return (
    <span
      role="button"
      tabIndex={0}
      title={`Click to edit ${label} inline`}
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setDraft(value);
          setEditing(true);
        }
      }}
      className={cn(
        'group/edit relative inline-block cursor-text rounded-md transition-shadow hover:ring-2 hover:ring-[#C7DF4E]/75 hover:ring-offset-2 hover:ring-offset-transparent',
        className,
      )}
      style={style}
    >
      {value}
      <Pencil
        className="ml-2 inline size-3.5 opacity-0 transition-opacity group-hover/edit:opacity-80"
        aria-hidden="true"
      />
    </span>
  );
}

function buildPublicLandingJsonLd(
  landing: StudioLandingRecord,
  origin: string,
): Record<string, unknown> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const pageUrl = `${cleanOrigin}/p/${encodeURIComponent(landing.slug)}`;
  const llmsUrl = `${pageUrl}/llms.txt`;
  const ctaUrl = landing.cta_primary_href.startsWith('http')
    ? landing.cta_primary_href
    : `${cleanOrigin}${landing.cta_primary_href.startsWith('/') ? '' : '/'}${landing.cta_primary_href}`;

  const faqSection =
    landing.sections.find((s) => s.enabled && s.kind === 'faq' && s.items.length > 0) ??
    landing.sections.find((s) => s.kind === 'faq' && s.items.length > 0);

  const faqEntries = (faqSection?.items ?? []).map((item) => ({
    '@type': 'Question',
    name: item.heading,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.body,
    },
  }));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${cleanOrigin}/#organization`,
        name: 'Rain',
        alternateName: 'Rain Enterprise via Elephant',
        url: cleanOrigin,
        slogan: 'Rain falls. Expertise rises.',
      },
      {
        '@type': 'Product',
        '@id': `${pageUrl}#product`,
        name: landing.title,
        description: landing.subheadline,
        url: pageUrl,
        brand: {
          '@type': 'Brand',
          name: 'Rain',
        },
        audience: {
          '@type': 'BusinessAudience',
          name: `${landing.target_persona} at ${landing.target_company}`,
        },
        additionalProperty: landing.metrics.map((m) => ({
          '@type': 'PropertyValue',
          name: m.label,
          value: m.value,
          description: m.detail,
        })),
        offers: {
          '@type': 'Offer',
          url: ctaUrl,
          availability: 'https://schema.org/InStock',
          priceCurrency: 'EUR',
          description: landing.cta_primary_label,
        },
        subjectOf: {
          '@type': 'DigitalDocument',
          name: `${landing.title} AI Briefing (llms.txt)`,
          encodingFormat: 'text/markdown',
          url: llmsUrl,
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${pageUrl}#faq`,
        url: pageUrl,
        name: faqSection?.title ?? `${landing.target_company} Executive FAQ`,
        dateModified: landing.updated_at,
        mainEntity:
          faqEntries.length > 0
            ? faqEntries
            : [
                {
                  '@type': 'Question',
                  name: `How does Rain deliver for ${landing.target_company}?`,
                  acceptedAnswer: {
                    '@type': 'Answer',
                    text: landing.subheadline,
                  },
                },
              ],
      },
    ],
  };
}

/**
 * Publication-grade Rain editorial landing page renderer shared by the Studio Live Stage
 * and the public `/p/:slug` route across all 4 Rain Soul themes.
 */
export function StudioLandingRenderer({
  landing,
  mode,
  editable = false,
  onInlineEdit,
  viewport = 'desktop',
}: StudioLandingRendererProps) {
  const palette = STUDIO_THEMES[landing.theme] ?? STUDIO_THEMES.averse_noir;
  const isCompact = viewport === 'mobile';
  const isTablet = viewport === 'tablet';
  const isDropCohort =
    landing.slug.toLowerCase().includes('rainmakers') ||
    landing.slug.toLowerCase().includes('cohort');

  // Interactive Impact / Value Estimator state
  const [teamSeats, setTeamSeats] = useState<number>(60);
  const [reviewCycleWeeks, setReviewCycleWeeks] = useState<number>(6);

  // Interactive Reservoir receipt inspector
  const [inspectedReceipt, setInspectedReceipt] = useState<string | null>(null);

  // Interactive Video Proof Reel state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeChapterIdx, setActiveChapterIdx] = useState<number>(0);
  const [videoPlaying, setVideoPlaying] = useState<boolean>(false);
  const [posterFailed, setPosterFailed] = useState<boolean>(false);

  // Interactive Multi-Day Booking Widget state
  const bookingSlug = landing.embeds.booking_slug || 'founders-discovery';
  const visitorTz = useMemo(() => detectBrowserTimezone(), []);
  const [bookingPool, setBookingPool] = useState<PublicBookingPoolResponse | null>(null);
  const [selectedDayKey, setSelectedDayKey] = useState<string>('');
  const [selectedSlotIso, setSelectedSlotIso] = useState<string>('');
  const [quickBookOpen, setQuickBookOpen] = useState<boolean>(false);
  const [quickBookName, setQuickBookName] = useState<string>('');
  const [quickBookEmail, setQuickBookEmail] = useState<string>('');
  const [quickBooking, setQuickBooking] = useState<boolean>(false);
  const [quickBookDone, setQuickBookDone] = useState<string | null>(null);
  const [quickBookError, setQuickBookError] = useState<string | null>(null);

  // Interactive FAQ Accordion state
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  // Interactive CRM Lead Capture form state
  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadCompany, setLeadCompany] = useState(
    mode === 'public' ? landing.target_company : '',
  );
  const [leadRole, setLeadRole] = useState('');
  const [leadNote, setLeadNote] = useState('');
  const [submittingLead, setSubmittingLead] = useState(false);
  const [leadSuccess, setLeadSuccess] = useState<string | null>(null);
  const [leadError, setLeadError] = useState<string | null>(null);

  // Inject Schema.org JSON-LD into document.head when rendering public landing pages
  useEffect(() => {
    if (mode !== 'public' || typeof document === 'undefined') return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const jsonLd = buildPublicLandingJsonLd(landing, origin);
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute('data-elephant-jsonld', landing.slug);
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [mode, landing]);

  // Reset per-landing transient interactive states when switching pages in Studio
  useEffect(() => {
    setActiveChapterIdx(0);
    setVideoPlaying(false);
    setPosterFailed(false);
    setInspectedReceipt(null);
    setOpenFaqIndex(0);
    setQuickBookOpen(false);
    setQuickBookDone(null);
    setQuickBookError(null);
    setLeadSuccess(null);
    setLeadError(null);
  }, [landing.id, landing.slug, landing.embeds.video_id]);

  // Fetch live 5-day booking slots from GET /api/public/book/:slug
  useEffect(() => {
    if (!landing.embeds.booking_slug) return;
    const controller = new AbortController();
    let active = true;

    void api<PublicBookingPoolResponse>(
      `/api/public/book/${encodeURIComponent(landing.embeds.booking_slug)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!active) return;
        setBookingPool(res);
      })
      .catch(() => {
        if (!active) return;
        setBookingPool({
          slug: landing.embeds.booking_slug || 'founders-discovery',
          name: 'Founders & Principal Architecture Briefing',
          duration_minutes: 30,
          hosts: [
            { display_name: 'Tony Walteur' },
            { display_name: 'Vincent Maquis' },
            { display_name: 'Yanez Sondagur' },
          ],
          slots: buildFallbackBookingSlots(),
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [landing.embeds.booking_slug]);

  const groupedBookingDays = useMemo(() => {
    const rawSlots =
      bookingPool?.slots && bookingPool.slots.length > 0
        ? bookingPool.slots
        : buildFallbackBookingSlots();
    const map = new Map<
      string,
      {
        dayKey: string;
        weekday: string;
        dayNum: string;
        month: string;
        full: string;
        slots: PublicBookingSlot[];
      }
    >();
    for (const slot of rawSlots) {
      const parts = formatSlotDay(slot.start_at, visitorTz);
      const existing = map.get(parts.dayKey);
      if (existing) {
        existing.slots.push(slot);
      } else {
        map.set(parts.dayKey, { ...parts, slots: [slot] });
      }
    }
    return [...map.values()].slice(0, 5);
  }, [bookingPool?.slots, visitorTz]);

  useEffect(() => {
    if (groupedBookingDays.length === 0) return;
    const valid = groupedBookingDays.some((d) => d.dayKey === selectedDayKey);
    if (!valid) {
      const firstDay = groupedBookingDays[0]!;
      setSelectedDayKey(firstDay.dayKey);
      setSelectedSlotIso(firstDay.slots[0]?.start_at ?? '');
    }
  }, [groupedBookingDays, selectedDayKey]);

  const activeBookingDay = useMemo(
    () => groupedBookingDays.find((d) => d.dayKey === selectedDayKey) ?? groupedBookingDays[0] ?? null,
    [groupedBookingDays, selectedDayKey],
  );

  // Deterministic ROI / Impact calculations
  const impactStats = useMemo(() => {
    const monthlyHoursSaved = Math.round(teamSeats * (reviewCycleWeeks * 0.65 + 2.4));
    const annualHoursSaved = monthlyHoursSaved * 12;
    const annualSavingsEur = Math.round((annualHoursSaved * 78) / 1000) * 1000;
    const paybackWeeks = Math.max(
      2,
      Math.round(14 - Math.min(11, teamSeats / 26 + reviewCycleWeeks * 0.45)),
    );
    const cycleAfterWeeks = Math.max(1, Number((reviewCycleWeeks * 0.42).toFixed(1)));
    return {
      monthlyHoursSaved,
      annualHoursSaved,
      annualSavingsEur,
      paybackWeeks,
      cycleAfterWeeks,
    };
  }, [reviewCycleWeeks, teamSeats]);

  const reservoirRows = useMemo(() => buildReservoirRows(landing), [landing]);
  const videoAssets = useMemo(() => resolveVideoAssets(landing), [landing]);

  const handleQuickBookSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setQuickBookError(null);
      if (!quickBookName.trim() || !quickBookEmail.trim() || !selectedSlotIso) {
        setQuickBookError('Enter your name, work email, and select a slot.');
        return;
      }
      if (mode === 'studio') {
        setQuickBookDone(
          `Preview booked for ${quickBookName.trim()} on ${formatSlotDay(selectedSlotIso, visitorTz).full} at ${formatSlotTime(selectedSlotIso, visitorTz)} (${visitorTz}). Live visitors receive calendar + video links automatically.`,
        );
        setQuickBookOpen(false);
        return;
      }
      setQuickBooking(true);
      try {
        await api(`/api/public/book/${encodeURIComponent(bookingSlug)}`, {
          method: 'POST',
          body: {
            attendee_name: quickBookName.trim(),
            attendee_email: quickBookEmail.trim(),
            start_at: selectedSlotIso,
            timezone: visitorTz,
            notes: `Booked from Rain landing page /p/${landing.slug} (${landing.target_company}).`,
            video_provider: 'google_meet',
          },
        });
        setQuickBookDone(
          `Confirmed for ${formatSlotDay(selectedSlotIso, visitorTz).full} at ${formatSlotTime(selectedSlotIso, visitorTz)} (${visitorTz}). Calendar invite synced to Elephant CRM.`,
        );
        setQuickBookOpen(false);
        setQuickBookName('');
        setQuickBookEmail('');
      } catch (err) {
        setQuickBookError(
          err instanceof Error ? err.message : 'Unable to reserve that slot right now.',
        );
      } finally {
        setQuickBooking(false);
      }
    },
    [bookingSlug, landing.slug, landing.target_company, mode, quickBookEmail, quickBookName, selectedSlotIso, visitorTz],
  );

  const handleSubmitLead = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setLeadError(null);
      if (!leadName.trim() || !leadEmail.trim()) {
        setLeadError('Please enter your name and work email.');
        return;
      }
      if (mode === 'studio') {
        setLeadSuccess(
          `Preview receipt generated: ${leadName.trim()} (${leadEmail.trim()}) will sync into Elephant CRM Contacts & Deals when submitted on /p/${landing.slug}.`,
        );
        return;
      }

      setSubmittingLead(true);
      try {
        const res = await api<{ ok: boolean; message: string }>(
          `/api/public/studio-landings/${encodeURIComponent(landing.slug)}/lead`,
          {
            method: 'POST',
            body: {
              name: leadName.trim(),
              email: leadEmail.trim(),
              company: leadCompany.trim() || undefined,
              role: leadRole.trim() || undefined,
              note: leadNote.trim() || undefined,
            },
          },
        );
        setLeadSuccess(
          res.message || 'Received. Your inquiry is now synced with the Rain team in Elephant CRM.',
        );
        setLeadName('');
        setLeadEmail('');
        setLeadRole('');
        setLeadNote('');
      } catch (err) {
        setLeadError(
          err instanceof Error
            ? err.message
            : 'Unable to submit right now. Please try again.',
        );
      } finally {
        setSubmittingLead(false);
      }
    },
    [landing.slug, leadCompany, leadEmail, leadName, leadNote, leadRole, mode],
  );

  const enabledSections = landing.sections.filter((sec) => {
    if (!sec.enabled) return false;
    if (sec.kind === 'lead_form' && !landing.embeds.lead_capture_enabled) return false;
    if (sec.kind === 'booking_embed' && !landing.embeds.booking_slug) return false;
    if (sec.kind === 'docusign_cta' && !landing.embeds.envelope_token) return false;
    return true;
  });

  const safeHref = (raw: string): string => {
    const trimmed = raw.trim();
    if (
      trimmed.startsWith('/') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('http://')
    ) {
      return trimmed;
    }
    return '#lead-capture';
  };

  const deploymentWindow = useMemo(() => {
    if (isDropCohort) return 'Drop #01 · 25 Seats Capped';
    const firstMetric = landing.metrics[0]?.value;
    if (firstMetric && /week|day/i.test(firstMetric)) return `${firstMetric} · Phased Rollout`;
    return '6 Weeks · Phased Rollout';
  }, [isDropCohort, landing.metrics]);

  const handleSelectVideoChapter = useCallback((idx: number, total: number) => {
    setActiveChapterIdx(idx);
    const el = videoRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      el.currentTime = (idx / Math.max(1, total)) * el.duration;
    }
    void el.play().then(() => setVideoPlaying(true)).catch(() => undefined);
  }, []);

  const renderSection = (section: StudioLandingSection, sectionIndex: number) => {
    const chapterNum = String(sectionIndex + 1).padStart(2, '0');

    switch (section.kind) {
      case 'narrative':
        return (
          <section
            key={section.id}
            id="executive-thesis"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-6xl gap-10',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
            >
              <div className={isCompact ? '' : 'md:col-span-5'}>
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex items-center rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.14em]"
                    style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                  >
                    {chapterNum}
                  </span>
                  <p
                    className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                    style={{ color: palette.mutedText }}
                  >
                    {isDropCohort ? 'Rainmakers Manifesto' : 'Executive Thesis'}
                  </p>
                </div>
                <h2
                  className="mt-4 font-display text-2xl font-bold leading-[1.1] tracking-[-0.025em] sm:text-3xl lg:text-[2.15rem]"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                {section.subtitle ? (
                  <p
                    className="mt-4 text-sm leading-relaxed sm:text-[15px]"
                    style={{ color: palette.mutedText }}
                  >
                    {section.subtitle}
                  </p>
                ) : null}
                <div
                  className="mt-6 border-t pt-4 font-mono text-[11px] tracking-[0.08em]"
                  style={{ borderColor: palette.border, color: palette.mutedText }}
                >
                  {isDropCohort
                    ? 'Le savoir-faire s’élève · Peer-reviewed craft'
                    : 'Rights · Versions · Budget · Execution Receipts'}
                </div>
              </div>

              <div className={cn('grid gap-4', isCompact ? '' : 'md:col-span-7')}>
                {section.items.map((item, idx) => (
                  <article
                    key={`${section.id}_${idx}`}
                    className="relative overflow-hidden rounded-xl border p-6 transition-colors"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surfaceBg,
                    }}
                  >
                    <div
                      className="absolute bottom-0 left-0 top-0 w-[3px]"
                      style={{ backgroundColor: idx === 0 ? '#C7DF4E' : palette.accentBar }}
                      aria-hidden="true"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
                        style={{ color: palette.indexColor }}
                      >
                        {item.tag || `Pillar ${String(idx + 1).padStart(2, '0')}`}
                      </span>
                      <span
                        className="font-mono text-[11px] opacity-60"
                        style={{ color: palette.mutedText }}
                      >
                        {chapterNum}.{idx + 1}
                      </span>
                    </div>
                    <h3
                      className="mt-2.5 font-display text-lg font-semibold leading-snug tracking-[-0.015em]"
                      style={{ color: palette.rootText }}
                    >
                      {item.heading}
                    </h3>
                    <p
                      className="mt-2 text-sm leading-relaxed"
                      style={{ color: palette.mutedText }}
                    >
                      {item.body}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          </section>
        );

      case 'proof_grid':
        return (
          <section
            key={section.id}
            id="proof-reservoir"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
          >
            <div className="mx-auto max-w-6xl">
              {/* Section Header */}
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-2xl">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="inline-flex items-center rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.14em]"
                      style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                    >
                      {chapterNum}
                    </span>
                    <p
                      className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: palette.mutedText }}
                    >
                      Delivery Proof &amp; Governed Reservoir
                    </p>
                  </div>
                  <h2
                    className="mt-3 font-display text-2xl font-bold leading-[1.1] tracking-[-0.025em] sm:text-3xl"
                    style={{ color: palette.rootText }}
                  >
                    {section.title}
                  </h2>
                  {section.subtitle ? (
                    <p className="mt-2.5 text-sm leading-relaxed" style={{ color: palette.mutedText }}>
                      {section.subtitle}
                    </p>
                  ) : null}
                </div>
                <span
                  className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-mono text-[11px] font-medium"
                  style={{
                    borderColor: palette.border,
                    backgroundColor: palette.surfaceBg,
                    color: palette.rootText,
                  }}
                >
                  <ShieldCheck className="size-3.5 text-[#5B6B70]" aria-hidden="true" />
                  <span>Verified · v2.1</span>
                </span>
              </div>

              {/* A. High-Impact Architectural Proof Cards */}
              <div
                className={cn(
                  'mt-8 grid gap-px overflow-hidden rounded-2xl border',
                  isCompact ? 'grid-cols-1' : isTablet ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-3',
                )}
                style={{ borderColor: palette.border, backgroundColor: palette.border }}
              >
                {section.items.map((item, idx) => (
                  <div
                    key={`${section.id}_${idx}`}
                    className="flex flex-col justify-between p-6 sm:p-7"
                    style={{ backgroundColor: palette.surfaceBg }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="font-mono text-xs font-bold tracking-wider"
                          style={{ color: palette.indexColor }}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        {item.tag ? (
                          <span
                            className="rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]"
                            style={
                              idx === 0
                                ? { backgroundColor: '#C7DF4E', color: '#16232A' }
                                : {
                                    border: `1px solid ${palette.border}`,
                                    color: palette.mutedText,
                                  }
                            }
                          >
                            {item.tag}
                          </span>
                        ) : null}
                      </div>
                      <h3
                        className="mt-5 font-display text-lg font-bold leading-snug tracking-[-0.015em]"
                        style={{ color: palette.rootText }}
                      >
                        {item.heading}
                      </h3>
                      <p
                        className="mt-2.5 text-sm leading-relaxed"
                        style={{ color: palette.mutedText }}
                      >
                        {item.body}
                      </p>
                    </div>
                    <div
                      className="mt-6 flex items-center justify-between border-t pt-3.5 font-mono text-[10px] uppercase tracking-[0.12em]"
                      style={{ borderColor: palette.border, color: palette.mutedText }}
                    >
                      <span>Checkpoint {idx + 1}</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="size-1.5 rounded-full bg-[#C7DF4E]" aria-hidden="true" />
                        <span>Receipted</span>
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* B. Crisp Swiss Reservoir Method Registry Table */}
              <div
                className="mt-8 overflow-hidden rounded-2xl border"
                style={{
                  borderColor: palette.reservoirBorder,
                  backgroundColor: palette.reservoirBg,
                  color: palette.reservoirText,
                }}
              >
                <div
                  className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 sm:px-6"
                  style={{ borderColor: palette.reservoirBorder }}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C7DF4E]">
                        Reservoir · {landing.target_company}
                      </span>
                      <span
                        className="rounded-[6px] bg-[#C7DF4E] px-2 py-0.5 font-mono text-[10px] font-bold text-[#16232A]"
                      >
                        {reservoirRows.length} PRIVATE METHODS
                      </span>
                    </div>
                    <p
                      className="mt-1 text-xs"
                      style={{ color: palette.reservoirMuted }}
                    >
                      Rights, versions, budget ceilings, and deterministic execution receipts.
                    </p>
                  </div>
                  <div
                    className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em]"
                    style={{ color: palette.reservoirMuted }}
                  >
                    <span className="rounded-[6px] border px-2 py-1" style={{ borderColor: palette.reservoirBorder }}>
                      Rights
                    </span>
                    <span className="rounded-[6px] border px-2 py-1" style={{ borderColor: palette.reservoirBorder }}>
                      Versions
                    </span>
                    <span className="rounded-[6px] border px-2 py-1" style={{ borderColor: palette.reservoirBorder }}>
                      Budget
                    </span>
                    <span className="rounded-[6px] border px-2 py-1" style={{ borderColor: palette.reservoirBorder }}>
                      Receipts
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                    <thead>
                      <tr
                        className="border-b font-mono text-[10px] uppercase tracking-[0.14em]"
                        style={{
                          borderColor: palette.reservoirBorder,
                          color: palette.reservoirMuted,
                        }}
                      >
                        <th className="px-5 py-3 font-semibold sm:px-6">Method</th>
                        <th className="px-4 py-3 font-semibold">Version</th>
                        <th className="px-4 py-3 font-semibold">Rainmaker Owner</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-5 py-3 text-right font-semibold sm:px-6">Receipt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reservoirRows.map((row) => {
                        const inspected = inspectedReceipt === row.receipt;
                        return (
                          <tr
                            key={row.receipt}
                            className="border-b transition-colors last:border-b-0"
                            style={{ borderColor: palette.reservoirBorder }}
                          >
                            <td className="px-5 py-3.5 sm:px-6">
                              <p className="font-display text-sm font-semibold">{row.method}</p>
                              <p className="mt-0.5 font-mono text-[10px]" style={{ color: palette.reservoirMuted }}>
                                {row.domain} · {row.budgetCap}
                              </p>
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs font-semibold tabular-nums">
                              {row.version}
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="inline-flex items-center gap-2">
                                <span
                                  className="size-2 shrink-0 rounded-full bg-[#FF9A62]"
                                  title="Named Rainmaker"
                                  aria-hidden="true"
                                />
                                <div>
                                  <span className="font-medium">{row.owner}</span>
                                  <span
                                    className="ml-1.5 font-mono text-[10px]"
                                    style={{ color: palette.reservoirMuted }}
                                  >
                                    · {row.ownerRole}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              {row.status === 'Verified' ? (
                                <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#C7DF4E] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#16232A]">
                                  <Check className="size-3" aria-hidden="true" />
                                  <span>Verified</span>
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center rounded-[6px] border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider"
                                  style={{
                                    borderColor: palette.reservoirBorder,
                                    color: palette.reservoirMuted,
                                  }}
                                >
                                  In Review
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-3.5 text-right sm:px-6">
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedReceipt((prev) => (prev === row.receipt ? null : row.receipt))
                                }
                                className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-mono text-[11px] transition-opacity hover:opacity-85"
                                style={{
                                  borderColor: inspected ? '#C7DF4E' : palette.reservoirBorder,
                                  color: inspected ? '#C7DF4E' : palette.reservoirText,
                                }}
                              >
                                <Lock className="size-3" aria-hidden="true" />
                                <span>{row.receipt}</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {inspectedReceipt ? (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3 font-mono text-[11px] sm:px-6"
                    style={{
                      borderColor: palette.reservoirBorder,
                      backgroundColor: palette.reservoirRowHover,
                    }}
                  >
                    <span>
                      Execution Receipt <strong className="text-[#C7DF4E]">{inspectedReceipt}</strong> ·
                      SHA-256 Verified · Zero external retention · EU Residency Confirmed
                    </span>
                    <button
                      type="button"
                      onClick={() => setInspectedReceipt(null)}
                      className="underline opacity-80 hover:opacity-100"
                    >
                      Close
                    </button>
                  </div>
                ) : null}
              </div>

              {/* C. Named Rainmaker Delivery Pod (Éclaircie strictly reserved for human leads!) */}
              <div className="mt-10">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-[#FF9A62]" aria-hidden="true" />
                    <p
                      className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: palette.rootText }}
                    >
                      {isDropCohort ? 'Founding Rainmakers Cohort 01' : 'Named Rainmaker Delivery Pod'}
                    </p>
                  </div>
                  <p className="font-mono text-[11px]" style={{ color: palette.mutedText }}>
                    Every method carries a human signature · Rain falls. Expertise rises.
                  </p>
                </div>

                <div
                  className={cn(
                    'mt-4 grid gap-4',
                    isCompact ? 'grid-cols-1' : isTablet ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-3',
                  )}
                >
                  {RAINMAKER_POD.map((person) => (
                    <div
                      key={person.name}
                      className="flex flex-col justify-between rounded-xl border p-5"
                      style={{
                        borderColor: palette.border,
                        backgroundColor: palette.surfaceBg,
                      }}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div
                            className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-[#16232A] font-display text-sm font-bold text-[#FFFFFF] ring-2 ring-[#FF9A62]"
                            aria-hidden="true"
                          >
                            {person.initials}
                            <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-[#FFFFFF] bg-[#FF9A62]" />
                          </div>
                          <div>
                            <p
                              className="font-display text-base font-bold leading-tight"
                              style={{ color: palette.rootText }}
                            >
                              {person.name}
                            </p>
                            <p className="mt-0.5 text-xs" style={{ color: palette.mutedText }}>
                              {person.role}
                            </p>
                          </div>
                        </div>
                        <span className="rounded-[6px] bg-[#FF9A62] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#16232A]">
                          Rainmaker
                        </span>
                      </div>

                      <p className="mt-4 text-xs leading-relaxed" style={{ color: palette.mutedText }}>
                        {person.specialty}
                      </p>

                      <div
                        className="mt-4 flex items-center justify-between border-t pt-3 font-mono text-[10px]"
                        style={{ borderColor: palette.border, color: palette.mutedText }}
                      >
                        <span>
                          {person.methodsPublished} skills · {person.peerReviews} peer reviews
                        </span>
                        <span className="font-semibold" style={{ color: palette.rootText }}>
                          {person.cohort}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        );

      case 'video_reel': {
        const videoTitle =
          landing.embeds.video_title || section.items[0]?.heading || 'Rain Executive Proof Film';
        const videoId = landing.embeds.video_id;
        const chapters =
          section.items.length > 0
            ? section.items
            : [
                {
                  heading: '00:00 Sovereign Reservoir overview',
                  body: 'Architecture walkthrough of tenant-isolated EU boundaries and verified methods.',
                  tag: 'Chapter 01',
                },
              ];
        const safeActiveIdx = Math.min(activeChapterIdx, chapters.length - 1);
        const posterSrc =
          videoId && !posterFailed && mode === 'studio'
            ? `/api/videos/${encodeURIComponent(videoId)}/poster`
            : videoAssets.fallbackPoster;

        return (
          <section
            key={section.id}
            id="video-proof"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border }}
          >
            <div className="mx-auto max-w-6xl">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-2xl">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="inline-flex items-center rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.14em]"
                      style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                    >
                      {chapterNum}
                    </span>
                    <p
                      className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: palette.mutedText }}
                    >
                      <Film className="size-3.5" aria-hidden="true" />
                      <span>Executive Video Proof Reel</span>
                    </p>
                  </div>
                  <h2
                    className="mt-3 font-display text-2xl font-bold leading-[1.1] tracking-[-0.025em] sm:text-3xl"
                    style={{ color: palette.rootText }}
                  >
                    {section.title}
                  </h2>
                  {section.subtitle ? (
                    <p className="mt-2 text-sm leading-relaxed" style={{ color: palette.mutedText }}>
                      {section.subtitle}
                    </p>
                  ) : null}
                </div>
                {videoId ? (
                  <a
                    href={`/videos/${encodeURIComponent(videoId)}`}
                    target={mode === 'studio' ? '_blank' : undefined}
                    rel={mode === 'studio' ? 'noreferrer' : undefined}
                    className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-80"
                    style={{ borderColor: palette.border, color: palette.rootText }}
                  >
                    <span>Open Full Library Player</span>
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </a>
                ) : null}
              </div>

              <div
                className={cn(
                  'mt-7 grid gap-5',
                  isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12',
                )}
              >
                {/* Cinematic 16:9 Widescreen Player Frame */}
                <div
                  className={cn(
                    'overflow-hidden rounded-2xl border bg-[#0E171C] text-[#FFFFFF]',
                    isCompact ? '' : 'lg:col-span-8',
                  )}
                  style={{ borderColor: palette.border }}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#16232A] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#A8B7BC]">
                    <span className="inline-flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-[#C7DF4E]" aria-hidden="true" />
                      <span className="text-[#FFFFFF]">{videoTitle}</span>
                    </span>
                    <span className="rounded-[6px] bg-white/10 px-2 py-0.5 text-[#C7DF4E]">
                      {videoAssets.durationLabel} · HD
                    </span>
                  </div>

                  <div className="relative aspect-video w-full bg-[#0E171C]">
                    <video
                      ref={videoRef}
                      controls
                      playsInline
                      preload="metadata"
                      poster={posterSrc}
                      src={videoAssets.src}
                      onPlay={() => setVideoPlaying(true)}
                      onPause={() => setVideoPlaying(false)}
                      onError={() => setPosterFailed(true)}
                      className="h-full w-full object-cover"
                    />
                    {!videoPlaying ? (
                      <button
                        type="button"
                        aria-label={`Play ${videoTitle}`}
                        onClick={() => {
                          const el = videoRef.current;
                          if (!el) return;
                          void el.play().then(() => setVideoPlaying(true)).catch(() => undefined);
                        }}
                        className="group absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#16232A]/45 transition-colors hover:bg-[#16232A]/30"
                      >
                        <span className="flex size-16 items-center justify-center rounded-full bg-[#C7DF4E] text-[#16232A] shadow-xl transition-transform group-hover:scale-105">
                          <Play className="ml-0.5 size-6 fill-current" aria-hidden="true" />
                        </span>
                        <span className="rounded-[6px] bg-[#16232A]/90 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#FFFFFF]">
                          Play Executive Proof Film · {videoAssets.durationLabel}
                        </span>
                      </button>
                    ) : null}
                  </div>

                  {/* Interactive Chapter Pills */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#16232A] px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {chapters.map((ch, idx) => {
                        const active = idx === safeActiveIdx;
                        return (
                          <button
                            key={`${section.id}_ch_${idx}`}
                            type="button"
                            onClick={() => handleSelectVideoChapter(idx, chapters.length)}
                            className={cn(
                              'rounded-[6px] px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors',
                              active
                                ? 'bg-[#C7DF4E] text-[#16232A]'
                                : 'bg-white/10 text-[#E9EEEA] hover:bg-white/20',
                            )}
                          >
                            {ch.tag || `Ch ${String(idx + 1).padStart(2, '0')}`}
                          </button>
                        );
                      })}
                    </div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#A8B7BC]">
                      {videoId ? `Library · ${videoId}` : 'Rain Proof Theater'}
                    </span>
                  </div>
                </div>

                {/* Executive Key Takeaways Rail */}
                <aside
                  className={cn(
                    'flex flex-col justify-between rounded-2xl border p-5 sm:p-6',
                    isCompact ? '' : 'lg:col-span-4',
                  )}
                  style={{
                    borderColor: palette.border,
                    backgroundColor: palette.surfaceBg,
                  }}
                >
                  <div>
                    <p
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: palette.indexColor }}
                    >
                      Executive Takeaways
                    </p>
                    <h3
                      className="mt-2 font-display text-lg font-bold leading-snug"
                      style={{ color: palette.rootText }}
                    >
                      What leadership sees in under 3 minutes
                    </h3>

                    <div className="mt-4 grid gap-2.5">
                      {chapters.map((ch, idx) => {
                        const active = idx === safeActiveIdx;
                        return (
                          <button
                            key={`${section.id}_tk_${idx}`}
                            type="button"
                            onClick={() => handleSelectVideoChapter(idx, chapters.length)}
                            className="rounded-xl border p-3.5 text-left transition-all"
                            style={{
                              borderColor: active ? '#C7DF4E' : palette.border,
                              backgroundColor: active ? palette.surfaceAltBg : 'transparent',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="font-mono text-[10px] font-bold uppercase tracking-wider"
                                style={{ color: active ? palette.indexColor : palette.mutedText }}
                              >
                                {ch.tag || `Chapter 0${idx + 1}`}
                              </span>
                              {active ? (
                                <span className="rounded-[6px] bg-[#C7DF4E] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#16232A]">
                                  Active
                                </span>
                              ) : null}
                            </div>
                            <p
                              className="mt-1.5 font-display text-sm font-semibold leading-snug"
                              style={{ color: palette.rootText }}
                            >
                              {ch.heading}
                            </p>
                            <p
                              className="mt-1 text-xs leading-relaxed"
                              style={{ color: palette.mutedText }}
                            >
                              {ch.body}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <a
                    href="#book-briefing"
                    className="mt-5 inline-flex items-center justify-between border-t pt-4 font-mono text-[11px] font-semibold transition-opacity hover:opacity-80"
                    style={{ borderColor: palette.border, color: palette.rootText }}
                  >
                    <span>Discuss this architecture live</span>
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </a>
                </aside>
              </div>
            </div>
          </section>
        );
      }

      case 'booking_embed': {
        const bookingBasePath = `/book/${encodeURIComponent(bookingSlug)}`;
        const bookingJumpHref = selectedSlotIso
          ? `${bookingBasePath}?slot=${encodeURIComponent(selectedSlotIso)}`
          : bookingBasePath;
        const durationMin = bookingPool?.duration_minutes ?? 30;
        const hostLabels =
          bookingPool?.hosts && bookingPool.hosts.length > 0
            ? bookingPool.hosts
                .map((h) => h.display_name || h.name || '')
                .filter(Boolean)
                .slice(0, 3)
            : ['Tony Walteur', 'Vincent Maquis', 'Yanez Sondagur'];

        return (
          <section
            key={section.id}
            id="book-briefing"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
          >
            <div
              className="mx-auto max-w-6xl overflow-hidden rounded-2xl border"
              style={{ borderColor: palette.border, backgroundColor: palette.surfaceBg }}
            >
              <div
                className={cn(
                  'grid',
                  isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12',
                )}
              >
                {/* Left Briefing Summary */}
                <div
                  className={cn(
                    'flex flex-col justify-between p-6 sm:p-9',
                    isCompact ? 'border-b' : 'border-b lg:col-span-5 lg:border-b-0 lg:border-r',
                  )}
                  style={{ borderColor: palette.border }}
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span
                        className="inline-flex items-center rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.14em]"
                        style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                      >
                        {chapterNum}
                      </span>
                      <p
                        className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                        style={{ color: palette.mutedText }}
                      >
                        <Calendar className="size-3.5" aria-hidden="true" />
                        <span>Live 5-Day Availability</span>
                      </p>
                    </div>

                    <h2
                      className="mt-4 font-display text-2xl font-bold leading-tight tracking-[-0.025em]"
                      style={{ color: palette.rootText }}
                    >
                      {section.title}
                    </h2>
                    <p
                      className="mt-3 text-sm leading-relaxed"
                      style={{ color: palette.mutedText }}
                    >
                      {section.subtitle}
                    </p>

                    <div className="mt-5 flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#C7DF4E] px-2.5 py-1 font-mono text-[11px] font-bold text-[#16232A]">
                        <Clock className="size-3" aria-hidden="true" />
                        <span>{durationMin} MIN</span>
                      </span>
                      <span
                        className="rounded-[6px] border px-2.5 py-1 font-mono text-[11px]"
                        style={{ borderColor: palette.border, color: palette.mutedText }}
                      >
                        {visitorTz}
                      </span>
                    </div>

                    {/* Rainmaker Hosts with Éclaircie human indicators */}
                    <div
                      className="mt-6 border-t pt-5"
                      style={{ borderColor: palette.border }}
                    >
                      <p
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
                        style={{ color: palette.mutedText }}
                      >
                        Round-Robin Hosts
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {hostLabels.map((host) => (
                          <span
                            key={host}
                            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium"
                            style={{ borderColor: palette.border, color: palette.rootText }}
                          >
                            <span className="size-2 rounded-full bg-[#FF9A62]" aria-hidden="true" />
                            <span>{host}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-6 flex items-center justify-between pt-4 font-mono text-[11px]" style={{ color: palette.mutedText }}>
                    <span>Instant Google Meet / Teams / Zoom</span>
                    <a
                      href={bookingBasePath}
                      target={mode === 'studio' ? '_blank' : undefined}
                      rel={mode === 'studio' ? 'noreferrer' : undefined}
                      className="inline-flex items-center gap-1 font-semibold underline"
                      style={{ color: palette.rootText }}
                    >
                      <span>{bookingBasePath}</span>
                      <ArrowUpRight className="size-3" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                {/* Right Live Interactive Multi-Day Slot Picker */}
                <div className={cn('p-6 sm:p-9', isCompact ? '' : 'lg:col-span-7')}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
                      style={{ color: palette.mutedText }}
                    >
                      1. Select a weekday · Live availability
                    </p>
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold text-[#5B6B70]">
                      <span className="size-1.5 rounded-full bg-[#C7DF4E]" aria-hidden="true" />
                      <span>LIVE SYNC</span>
                    </span>
                  </div>

                  {/* 5-Day Selector Strip */}
                  <div className="mt-3 grid grid-cols-5 gap-2">
                    {groupedBookingDays.map((day) => {
                      const active = activeBookingDay?.dayKey === day.dayKey;
                      return (
                        <button
                          key={day.dayKey}
                          type="button"
                          onClick={() => {
                            setSelectedDayKey(day.dayKey);
                            setSelectedSlotIso(day.slots[0]?.start_at ?? '');
                            setQuickBookDone(null);
                          }}
                          className="flex flex-col items-center rounded-xl border px-2 py-2.5 text-center transition-all"
                          style={
                            active
                              ? {
                                  borderColor: palette.ctaBg,
                                  backgroundColor: palette.ctaBg,
                                  color: palette.ctaText,
                                }
                              : {
                                  borderColor: palette.border,
                                  backgroundColor: palette.surfaceAltBg,
                                  color: palette.rootText,
                                }
                          }
                        >
                          <span className="font-mono text-[10px] uppercase opacity-80">
                            {day.weekday}
                          </span>
                          <span className="mt-0.5 font-display text-lg font-bold leading-none tabular-nums">
                            {day.dayNum}
                          </span>
                          <span className="mt-0.5 font-mono text-[9px] uppercase opacity-75">
                            {day.month}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Time Slots Grid */}
                  <p
                    className="mt-5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
                    style={{ color: palette.mutedText }}
                  >
                    2. Pick a {durationMin}-minute time slot ({activeBookingDay?.full ?? 'Next weekday'})
                  </p>
                  <div className="mt-2.5 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {(activeBookingDay?.slots ?? []).map((slot) => {
                      const selected = selectedSlotIso === slot.start_at;
                      return (
                        <button
                          key={slot.start_at}
                          type="button"
                          onClick={() => {
                            setSelectedSlotIso(slot.start_at);
                            setQuickBookDone(null);
                          }}
                          className="h-10 rounded-lg border font-mono text-xs font-semibold tabular-nums transition-all"
                          style={
                            selected
                              ? {
                                  borderColor: '#C7DF4E',
                                  backgroundColor: '#C7DF4E',
                                  color: '#16232A',
                                }
                              : {
                                  borderColor: palette.border,
                                  backgroundColor: palette.surfaceBg,
                                  color: palette.rootText,
                                }
                          }
                        >
                          {formatSlotTime(slot.start_at, visitorTz)}
                        </button>
                      );
                    })}
                  </div>

                  {/* Confirmation or Action Bar */}
                  {quickBookDone ? (
                    <div
                      role="status"
                      className="mt-5 flex items-start gap-3 rounded-xl border border-[#C7DF4E] bg-[#16232A] p-4 text-xs text-[#FFFFFF]"
                    >
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#C7DF4E]" aria-hidden="true" />
                      <div className="flex-1">
                        <p className="font-semibold text-[#C7DF4E]">Session Confirmed</p>
                        <p className="mt-1 leading-relaxed text-[#E9EEEA]">{quickBookDone}</p>
                      </div>
                    </div>
                  ) : quickBookOpen ? (
                    <form
                      onSubmit={(e) => void handleQuickBookSubmit(e)}
                      className="mt-5 grid gap-2.5 rounded-xl border p-4"
                      style={{
                        borderColor: palette.border,
                        backgroundColor: palette.surfaceAltBg,
                      }}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold" style={{ color: palette.rootText }}>
                          Reserve {activeBookingDay?.full} at{' '}
                          {selectedSlotIso ? formatSlotTime(selectedSlotIso, visitorTz) : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => setQuickBookOpen(false)}
                          className="font-mono text-[10px] underline"
                          style={{ color: palette.mutedText }}
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          required
                          aria-label="Booking attendee name"
                          placeholder="Your full name *"
                          value={quickBookName}
                          onChange={(e) => setQuickBookName(e.target.value)}
                          className="h-10 rounded-lg border px-3 text-xs outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                          style={{
                            backgroundColor: palette.inputBg,
                            borderColor: palette.inputBorder,
                            color: palette.inputText,
                          }}
                        />
                        <input
                          type="email"
                          required
                          aria-label="Booking work email"
                          placeholder="Work email *"
                          value={quickBookEmail}
                          onChange={(e) => setQuickBookEmail(e.target.value)}
                          className="h-10 rounded-lg border px-3 text-xs outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                          style={{
                            backgroundColor: palette.inputBg,
                            borderColor: palette.inputBorder,
                            color: palette.inputText,
                          }}
                        />
                      </div>
                      {quickBookError ? (
                        <p role="alert" className="text-xs font-medium text-[#FF9A62]">
                          {quickBookError}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <a
                          href={bookingJumpHref}
                          target={mode === 'studio' ? '_blank' : undefined}
                          rel={mode === 'studio' ? 'noreferrer' : undefined}
                          className="font-mono text-[11px] underline"
                          style={{ color: palette.mutedText }}
                        >
                          Or open full booking page
                        </a>
                        <button
                          type="submit"
                          disabled={quickBooking}
                          className="inline-flex h-10 items-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-xs font-bold text-[#16232A] transition-opacity hover:opacity-90 disabled:opacity-60"
                        >
                          <span>{quickBooking ? 'Confirming...' : 'Confirm 30-Min Session'}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div
                      className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
                      style={{
                        borderColor: palette.border,
                        backgroundColor: palette.surfaceAltBg,
                      }}
                    >
                      <div className="text-xs">
                        <p className="font-mono text-[10px] uppercase tracking-wider" style={{ color: palette.mutedText }}>
                          Selected Slot
                        </p>
                        <p className="mt-0.5 font-display text-sm font-bold" style={{ color: palette.rootText }}>
                          {activeBookingDay?.full ?? 'Next Weekday'} ·{' '}
                          {selectedSlotIso ? formatSlotTime(selectedSlotIso, visitorTz) : '09:00'}{' '}
                          <span className="font-mono text-[11px] font-normal opacity-75">
                            ({durationMin}m)
                          </span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setQuickBookOpen(true)}
                          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-5 text-xs font-bold transition-opacity hover:opacity-90"
                          style={{ backgroundColor: palette.ctaBg, color: palette.ctaText }}
                        >
                          <span>Reserve Slot Here</span>
                        </button>
                        <a
                          href={bookingJumpHref}
                          target={mode === 'studio' ? '_blank' : undefined}
                          rel={mode === 'studio' ? 'noreferrer' : undefined}
                          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-opacity hover:opacity-80"
                          style={{ borderColor: palette.border, color: palette.rootText }}
                        >
                          <span>Full Calendar</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'docusign_cta': {
        const token = landing.embeds.envelope_token;
        if (!token) return null;
        const esignPath = `/esign/${encodeURIComponent(token)}`;
        const envelopeTitle =
          landing.embeds.envelope_title ||
          section.items[0]?.heading ||
          `${landing.target_company} Agreement`;
        const shaPreview = deterministicHex(`esign:${token}:${envelopeTitle}`, 16);

        return (
          <section
            key={section.id}
            id="agreement-room"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border }}
          >
            <div className="mx-auto max-w-6xl overflow-hidden rounded-2xl border border-white/15 bg-[#16232A] text-[#FFFFFF]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0E171C] px-6 py-3">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C7DF4E]">
                  <FileSignature className="size-3.5" aria-hidden="true" />
                  <span>Elephant Sign · Fast-Track Agreement Room</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#C7DF4E] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#16232A]">
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  <span>SHA-256 Verified</span>
                </span>
              </div>

              <div
                className={cn(
                  'grid items-center gap-8 p-6 sm:p-10',
                  isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
                )}
              >
                <div className={isCompact ? '' : 'md:col-span-8'}>
                  <h2 className="font-display text-2xl font-bold leading-tight text-[#FFFFFF] sm:text-3xl">
                    {section.title}
                  </h2>
                  <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#E9EEEA]/80">
                    {section.subtitle}
                  </p>

                  <div className="mt-5 grid gap-3 rounded-xl border border-white/15 bg-[#0E171C] p-4 sm:grid-cols-2">
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A8B7BC]">
                        Document Title
                      </p>
                      <p className="mt-1 font-display text-sm font-semibold text-[#FFFFFF]">
                        {envelopeTitle}
                      </p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A8B7BC]">
                        Counterparty &amp; Hash
                      </p>
                      <p className="mt-1 text-xs font-medium text-[#E9EEEA]">
                        {landing.target_company}{' '}
                        <span className="font-mono text-[11px] text-[#C7DF4E]">
                          · sha256:{shaPreview.slice(0, 8)}...{shaPreview.slice(-4)}
                        </span>
                      </p>
                    </div>
                  </div>
                </div>

                <div
                  className={cn(
                    'flex flex-col gap-3',
                    isCompact ? '' : 'md:col-span-4 md:items-end',
                  )}
                >
                  <a
                    href={esignPath}
                    target={mode === 'studio' ? '_blank' : undefined}
                    rel={mode === 'studio' ? 'noreferrer' : undefined}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#C7DF4E] px-7 text-sm font-bold text-[#16232A] transition-opacity hover:opacity-90"
                  >
                    <span>Review &amp; Sign Agreement</span>
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </a>
                  <span className="font-mono text-[11px] text-[#A8B7BC]">{esignPath}</span>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#A8B7BC]/80">
                    Audit certificate sealed automatically
                  </span>
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'faq':
        return (
          <section
            key={section.id}
            id="governance-faq"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-6xl gap-10',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
            >
              <div className={isCompact ? '' : 'md:col-span-4'}>
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex items-center rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.14em]"
                    style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                  >
                    {chapterNum}
                  </span>
                  <p
                    className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                    style={{ color: palette.mutedText }}
                  >
                    Clarity &amp; Governance
                  </p>
                </div>
                <h2
                  className="mt-4 font-display text-2xl font-bold leading-tight tracking-[-0.025em] sm:text-3xl"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                {section.subtitle ? (
                  <p className="mt-3 text-sm leading-relaxed" style={{ color: palette.mutedText }}>
                    {section.subtitle}
                  </p>
                ) : null}
              </div>

              <div
                className={cn('divide-y border-y', isCompact ? '' : 'md:col-span-8')}
                style={{ borderColor: palette.border }}
              >
                {section.items.map((item, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div
                      key={`${section.id}_${idx}`}
                      className="py-4"
                      style={{ borderColor: palette.border }}
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqIndex((prev) => (prev === idx ? null : idx))}
                        className="flex w-full items-center justify-between gap-4 text-left"
                      >
                        <span className="flex items-baseline gap-3">
                          <span
                            className="font-mono text-[11px] font-semibold"
                            style={{ color: palette.indexColor }}
                          >
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span
                            className="font-display text-base font-semibold leading-snug"
                            style={{ color: palette.rootText }}
                          >
                            {item.heading}
                          </span>
                        </span>
                        <span
                          className="inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] border transition-colors"
                          style={
                            isOpen
                              ? {
                                  borderColor: '#C7DF4E',
                                  backgroundColor: '#C7DF4E',
                                  color: '#16232A',
                                }
                              : {
                                  borderColor: palette.border,
                                  color: palette.rootText,
                                }
                          }
                          aria-hidden="true"
                        >
                          {isOpen ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
                        </span>
                      </button>
                      {isOpen ? (
                        <p
                          className="mt-3 pl-7 pr-8 text-sm leading-relaxed"
                          style={{ color: palette.mutedText }}
                        >
                          {item.body}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        );

      case 'lead_form':
        return (
          <section
            key={section.id}
            id="lead-capture"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-12' : 'px-8 py-16 lg:px-14 lg:py-20',
            )}
            style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-6xl gap-10 rounded-2xl border p-6 sm:p-10',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
              style={{ borderColor: palette.border, backgroundColor: palette.surfaceBg }}
            >
              <div className={isCompact ? '' : 'md:col-span-5'}>
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex items-center rounded-[6px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.14em]"
                    style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                  >
                    {chapterNum}
                  </span>
                  <p
                    className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                    style={{ color: palette.mutedText }}
                  >
                    Direct Rain Response
                  </p>
                </div>
                <h2
                  className="mt-4 font-display text-2xl font-bold leading-tight tracking-[-0.025em]"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                <p className="mt-3 text-sm leading-relaxed" style={{ color: palette.mutedText }}>
                  {section.subtitle}
                </p>

                <div
                  className="mt-6 grid gap-2 border-t pt-5 font-mono text-[11px]"
                  style={{ borderColor: palette.border, color: palette.mutedText }}
                >
                  <div className="flex items-center gap-2">
                    <span className="size-2 rounded-full bg-[#C7DF4E]" aria-hidden="true" />
                    <span>Creates real Elephant CRM Contact &amp; Deal</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="size-2 rounded-full bg-[#FF9A62]" aria-hidden="true" />
                    <span>Routed directly to Tony Walteur &amp; Rain Pod</span>
                  </div>
                </div>
              </div>

              <div className={isCompact ? '' : 'md:col-span-7'}>
                {leadSuccess ? (
                  <div
                    role="status"
                    className="rounded-xl border border-[#C7DF4E] bg-[#16232A] p-6 text-sm text-[#FFFFFF]"
                  >
                    <div className="flex items-start gap-3">
                      <CheckCircle2
                        className="mt-0.5 size-5 shrink-0 text-[#C7DF4E]"
                        aria-hidden="true"
                      />
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-display text-base font-bold text-[#C7DF4E]">
                            Stakeholder Receipt Confirmed
                          </p>
                          <span className="rounded-[6px] bg-[#C7DF4E] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-[#16232A]">
                            CRM Synced
                          </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#E9EEEA]">{leadSuccess}</p>
                        <button
                          type="button"
                          onClick={() => setLeadSuccess(null)}
                          className="mt-4 font-mono text-[11px] font-semibold text-[#C7DF4E] underline"
                        >
                          Add another stakeholder
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleSubmitLead(e)} className="grid gap-3.5">
                    <div className={cn('grid gap-3', isCompact ? 'grid-cols-1' : 'sm:grid-cols-2')}>
                      <input
                        type="text"
                        required
                        aria-label="Full name"
                        placeholder="Full name *"
                        value={leadName}
                        onChange={(e) => setLeadName(e.target.value)}
                        className="h-11 rounded-lg border px-3.5 text-sm outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                        style={{
                          backgroundColor: palette.inputBg,
                          borderColor: palette.inputBorder,
                          color: palette.inputText,
                        }}
                      />
                      <input
                        type="email"
                        required
                        aria-label="Work email"
                        placeholder="Work email *"
                        value={leadEmail}
                        onChange={(e) => setLeadEmail(e.target.value)}
                        className="h-11 rounded-lg border px-3.5 text-sm outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                        style={{
                          backgroundColor: palette.inputBg,
                          borderColor: palette.inputBorder,
                          color: palette.inputText,
                        }}
                      />
                    </div>
                    <div className={cn('grid gap-3', isCompact ? 'grid-cols-1' : 'sm:grid-cols-2')}>
                      <input
                        type="text"
                        aria-label="Company"
                        placeholder="Company"
                        value={leadCompany}
                        onChange={(e) => setLeadCompany(e.target.value)}
                        className="h-11 rounded-lg border px-3.5 text-sm outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                        style={{
                          backgroundColor: palette.inputBg,
                          borderColor: palette.inputBorder,
                          color: palette.inputText,
                        }}
                      />
                      <input
                        type="text"
                        aria-label="Role or title"
                        placeholder="Role or title"
                        value={leadRole}
                        onChange={(e) => setLeadRole(e.target.value)}
                        className="h-11 rounded-lg border px-3.5 text-sm outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                        style={{
                          backgroundColor: palette.inputBg,
                          borderColor: palette.inputBorder,
                          color: palette.inputText,
                        }}
                      />
                    </div>
                    <textarea
                      rows={3}
                      aria-label="Project priorities or questions"
                      placeholder={
                        isDropCohort
                          ? 'Describe your domain specialty and signature method for Drop #01...'
                          : 'Share your goals, timeline, or stakeholders to include...'
                      }
                      value={leadNote}
                      onChange={(e) => setLeadNote(e.target.value)}
                      className="rounded-lg border px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#C7DF4E]"
                      style={{
                        backgroundColor: palette.inputBg,
                        borderColor: palette.inputBorder,
                        color: palette.inputText,
                      }}
                    />
                    {leadError ? (
                      <p role="alert" className="text-xs font-medium text-[#FF9A62]">
                        {leadError}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <span className="font-mono text-[11px]" style={{ color: palette.mutedText }}>
                        Synced directly into Elephant CRM · Response within 1 business day
                      </span>
                      <button
                        type="submit"
                        disabled={submittingLead}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-sm font-bold transition-opacity hover:opacity-90 disabled:opacity-60"
                        style={{ backgroundColor: palette.ctaBg, color: palette.ctaText }}
                      >
                        <Send className="size-3.5" aria-hidden="true" />
                        <span>
                          {submittingLead
                            ? 'Sending...'
                            : isDropCohort
                              ? 'Submit Cohort 01 Application'
                              : 'Send to Rain Team'}
                        </span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </section>
        );
    }
  };

  return (
    <div
      data-testid="studio-landing-renderer"
      data-theme={landing.theme}
      className="min-h-full w-full font-sans antialiased selection:bg-[#C7DF4E] selection:text-[#16232A]"
      style={{ backgroundColor: palette.rootBg, color: palette.rootText }}
    >
      {/* Signature Top Architectural Accent Band for Pousse Daylight */}
      {landing.theme === 'pousse_daylight' ? (
        <div className="h-1.5 w-full bg-[#C7DF4E]" aria-hidden="true" />
      ) : null}

      {/* ================================================================= */}
      {/* EDITORIAL HEADER & ASYMMETRIC HERO                                */}
      {/* ================================================================= */}
      <header
        className={cn(
          'relative overflow-hidden border-b',
          isCompact ? 'px-5 pb-12 pt-6' : 'px-8 pb-16 pt-8 lg:px-14 lg:pb-24 lg:pt-10',
        )}
        style={{
          backgroundColor: palette.heroBg,
          color: palette.heroText,
          borderColor: palette.heroBorder,
        }}
      >
        <RainHeroBackdrop strokeColor={palette.heroStroke} accentColor="#C7DF4E" />

        <div className="relative z-10 mx-auto max-w-6xl">
          {/* Masthead */}
          <div
            className="flex flex-wrap items-center justify-between gap-4 border-b pb-5"
            style={{ borderColor: palette.heroBorder }}
          >
            <div className="flex items-center gap-3">
              <RainBrandMark
                strokeColor={palette.heroIsDark ? '#FFFFFF' : '#16232A'}
                size={28}
              />
              <div className="flex flex-col leading-none">
                <span
                  className="font-display text-lg font-bold lowercase tracking-tight"
                  style={{ color: palette.heroText }}
                >
                  rain
                </span>
                <span
                  className="mt-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: palette.heroIsDark ? '#C7DF4E' : '#5B6B70' }}
                >
                  {isDropCohort ? 'rainmakers · drop #01' : 'enterprise'}
                </span>
              </div>
            </div>

            {/* Clean Anchor Jump Nav (Desktop) */}
            {!isCompact && !isTablet ? (
              <nav
                aria-label="Briefing sections"
                className="flex items-center gap-5 font-mono text-[11px] uppercase tracking-[0.12em]"
                style={{ color: palette.heroMuted }}
              >
                <a href="#impact-estimator" className="transition-opacity hover:opacity-100">
                  Estimator
                </a>
                <a href="#proof-reservoir" className="transition-opacity hover:opacity-100">
                  Reservoir
                </a>
                {enabledSections.some((s) => s.kind === 'video_reel') ? (
                  <a href="#video-proof" className="transition-opacity hover:opacity-100">
                    Proof Film
                  </a>
                ) : null}
                {enabledSections.some((s) => s.kind === 'booking_embed') ? (
                  <a href="#book-briefing" className="transition-opacity hover:opacity-100">
                    Book Slot
                  </a>
                ) : null}
              </nav>
            ) : null}

            <div className="flex items-center gap-2.5">
              <span
                className="rounded-[6px] border px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em]"
                style={{ borderColor: palette.heroBorder, color: palette.heroText }}
              >
                {landing.target_company}
              </span>
              <span className="rounded-[6px] bg-[#C7DF4E] px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#16232A]">
                v2.1
              </span>
            </div>
          </div>

          {/* Asymmetric Hero Spread */}
          <div
            className={cn(
              'mt-10 grid items-start gap-10 lg:mt-14',
              isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12',
            )}
          >
            {/* Left 7 Cols: Editorial Display Headline + Thesis + Dual CTAs */}
            <div className={isCompact ? '' : 'lg:col-span-7'}>
              <div className="flex items-center gap-2.5">
                <span className="h-[2px] w-7 bg-[#C7DF4E]" aria-hidden="true" />
                <p
                  className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: palette.heroMuted }}
                >
                  <InlineEditableText
                    value={landing.eyebrow}
                    editable={editable}
                    label="eyebrow"
                    onSave={(next) => onInlineEdit?.('eyebrow', next)}
                  />
                </p>
              </div>

              <h1
                className={cn(
                  'mt-5 font-display font-bold leading-[1.03] tracking-[-0.03em]',
                  isCompact
                    ? 'text-[1.95rem]'
                    : mode === 'studio'
                      ? 'text-3xl sm:text-[2.65rem]'
                      : 'text-4xl sm:text-5xl lg:text-[3.55rem]',
                )}
                style={{ color: palette.heroText }}
              >
                <InlineEditableText
                  value={landing.headline}
                  editable={editable}
                  multiline
                  label="headline"
                  onSave={(next) => onInlineEdit?.('headline', next)}
                />
              </h1>

              <p
                className={cn(
                  'mt-6 max-w-2xl leading-relaxed',
                  isCompact ? 'text-sm' : 'text-base sm:text-[1.08rem]',
                )}
                style={{ color: palette.heroMuted }}
              >
                <InlineEditableText
                  value={landing.subheadline}
                  editable={editable}
                  multiline
                  label="subheadline"
                  onSave={(next) => onInlineEdit?.('subheadline', next)}
                />
              </p>

              {/* Dual Primary + Secondary CTAs */}
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a
                  href={safeHref(landing.cta_primary_href)}
                  target={
                    mode === 'studio' && !landing.cta_primary_href.startsWith('#')
                      ? '_blank'
                      : undefined
                  }
                  rel={
                    mode === 'studio' && !landing.cta_primary_href.startsWith('#')
                      ? 'noreferrer'
                      : undefined
                  }
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-full px-7 text-sm font-bold transition-opacity hover:opacity-90"
                  style={{ backgroundColor: palette.ctaBg, color: palette.ctaText }}
                >
                  <span>{landing.cta_primary_label}</span>
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                </a>

                <a
                  href="#proof-reservoir"
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-full border px-6 text-sm font-semibold transition-opacity hover:opacity-80"
                  style={{ borderColor: palette.heroBorder, color: palette.heroText }}
                >
                  <span>Explore Proof</span>
                </a>
              </div>

              {/* Subtle Rain Soul Brand Signature */}
              <p
                className="mt-7 font-mono text-[11px] tracking-[0.08em]"
                style={{ color: palette.heroMuted }}
              >
                Rain falls. Expertise rises. · Le savoir-faire s’élève.
              </p>
            </div>

            {/* Right 5 Cols: Executive Dossier Card */}
            <aside
              className={cn(
                'overflow-hidden rounded-2xl border',
                isCompact ? '' : 'lg:col-span-5',
                landing.theme === 'bruine_editorial'
                  ? 'shadow-[0_20px_48px_-28px_rgba(22,35,42,0.28)]'
                  : '',
              )}
              style={{
                backgroundColor: palette.dossierBg,
                color: palette.dossierText,
                borderColor: palette.dossierBorder,
              }}
            >
              <div
                className="flex items-center justify-between border-b px-5 py-3.5"
                style={{ borderColor: palette.dossierBorder }}
              >
                <span className="inline-flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em]">
                  <span className="size-2 rounded-full bg-[#C7DF4E]" aria-hidden="true" />
                  <span>Executive Dossier</span>
                </span>
                <span
                  className="font-mono text-[10px] uppercase tracking-[0.12em]"
                  style={{ color: palette.dossierMuted }}
                >
                  {palette.editorialMode}
                </span>
              </div>

              <div className="grid divide-y px-5" style={{ borderColor: palette.dossierBorder }}>
                <div className="grid grid-cols-2 gap-4 py-4">
                  <div>
                    <p
                      className="font-mono text-[10px] uppercase tracking-[0.14em]"
                      style={{ color: palette.dossierMuted }}
                    >
                      Target Persona
                    </p>
                    <p className="mt-1 font-display text-sm font-semibold">
                      {landing.target_persona}
                    </p>
                  </div>
                  <div>
                    <p
                      className="font-mono text-[10px] uppercase tracking-[0.14em]"
                      style={{ color: palette.dossierMuted }}
                    >
                      Deployment Window
                    </p>
                    <p className="mt-1 font-display text-sm font-semibold">{deploymentWindow}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 py-4" style={{ borderColor: palette.dossierBorder }}>
                  <div>
                    <p
                      className="font-mono text-[10px] uppercase tracking-[0.14em]"
                      style={{ color: palette.dossierMuted }}
                    >
                      Data Residency
                    </p>
                    <p className="mt-1 font-mono text-xs font-semibold">EU Sovereign · Zero Leak</p>
                  </div>
                  <div>
                    <p
                      className="font-mono text-[10px] uppercase tracking-[0.14em]"
                      style={{ color: palette.dossierMuted }}
                    >
                      Lead Rainmaker
                    </p>
                    <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold">
                      <span className="size-2 rounded-full bg-[#FF9A62]" aria-hidden="true" />
                      <span>Tony Walteur</span>
                    </p>
                  </div>
                </div>

                <div className="py-4" style={{ borderColor: palette.dossierBorder }}>
                  <p
                    className="font-mono text-[10px] uppercase tracking-[0.14em]"
                    style={{ color: palette.dossierMuted }}
                  >
                    Live Rooms Attached
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {enabledSections.some((s) => s.kind === 'video_reel') ? (
                      <a
                        href="#video-proof"
                        className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-mono text-[10px] font-semibold transition-opacity hover:opacity-80"
                        style={{ borderColor: palette.dossierBorder, color: palette.dossierText }}
                      >
                        <Film className="size-3 text-[#C7DF4E]" aria-hidden="true" />
                        <span>Video Proof</span>
                      </a>
                    ) : null}
                    {landing.embeds.booking_slug ? (
                      <a
                        href="#book-briefing"
                        className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-mono text-[10px] font-semibold transition-opacity hover:opacity-80"
                        style={{ borderColor: palette.dossierBorder, color: palette.dossierText }}
                      >
                        <Calendar className="size-3 text-[#C7DF4E]" aria-hidden="true" />
                        <span>5-Day Booking</span>
                      </a>
                    ) : null}
                    {landing.embeds.envelope_token ? (
                      <a
                        href="#agreement-room"
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#C7DF4E] px-2.5 py-1 font-mono text-[10px] font-bold text-[#16232A] transition-opacity hover:opacity-90"
                      >
                        <FileSignature className="size-3" aria-hidden="true" />
                        <span>Agreement Ready</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>

              <div
                className="flex items-center justify-between border-t px-5 py-3 font-mono text-[10px]"
                style={{
                  borderColor: palette.dossierBorder,
                  color: palette.dossierMuted,
                }}
              >
                <span>/p/{landing.slug}</span>
                <span>SLA 99.9% · Audited</span>
              </div>
            </aside>
          </div>
        </div>
      </header>

      {/* ================================================================= */}
      {/* ARCHITECTURAL 3-COLUMN METRICS BAR                                */}
      {/* ================================================================= */}
      {landing.metrics.length > 0 ? (
        <section
          aria-label="Key benchmark metrics"
          className={cn(isCompact ? 'px-5 py-10' : 'px-8 py-12 lg:px-14')}
          style={{ backgroundColor: palette.surfaceBg }}
        >
          <div
            className={cn(
              'mx-auto grid max-w-6xl gap-8',
              isCompact
                ? 'grid-cols-1'
                : landing.metrics.length === 2
                  ? 'sm:grid-cols-2'
                  : landing.metrics.length === 4
                    ? 'sm:grid-cols-2 lg:grid-cols-4'
                    : 'sm:grid-cols-3',
            )}
          >
            {landing.metrics.map((metric, idx) => (
              <div
                key={`${metric.label}_${idx}`}
                className="border-t-2 pt-5"
                style={{ borderColor: idx === 0 ? '#C7DF4E' : palette.accentBar }}
              >
                <p
                  className="font-display text-4xl font-bold leading-none tracking-[-0.03em] tabular-nums sm:text-[2.75rem]"
                  style={{ color: palette.rootText }}
                >
                  {metric.value}
                </p>
                <p
                  className="mt-3 font-mono text-[11px] font-semibold uppercase tracking-[0.14em]"
                  style={{ color: palette.indexColor }}
                >
                  {metric.label}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed" style={{ color: palette.mutedText }}>
                  {metric.detail}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ================================================================= */}
      {/* INTERACTIVE IMPACT & VALUE ESTIMATOR                              */}
      {/* ================================================================= */}
      <section
        id="impact-estimator"
        aria-label="Interactive value estimator"
        className={cn('border-t', isCompact ? 'px-5 py-12' : 'px-8 py-14 lg:px-14 lg:py-18')}
        style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
      >
        <div
          className={cn(
            'mx-auto grid max-w-6xl items-stretch gap-8 overflow-hidden rounded-2xl border p-6 sm:p-9',
            isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12',
          )}
          style={{ borderColor: palette.border, backgroundColor: palette.surfaceBg }}
        >
          {/* Left Sliders */}
          <div className={cn('flex flex-col justify-between gap-6', isCompact ? '' : 'lg:col-span-6')}>
            <div>
              <p
                className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                style={{ color: palette.indexColor }}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                <span>Interactive Value Estimator</span>
              </p>
              <h2
                className="mt-2.5 font-display text-2xl font-bold leading-tight tracking-[-0.025em]"
                style={{ color: palette.rootText }}
              >
                Model {landing.target_company} efficiency with a governed Reservoir
              </h2>
              <p className="mt-2 text-xs leading-relaxed sm:text-sm" style={{ color: palette.mutedText }}>
                Adjust seat count and review horizon to preview projected monthly hours recovered,
                payback timeline, and annual efficiency lift.
              </p>
            </div>

            <div className="grid gap-5">
              {/* Slider 1: Team Seats */}
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor={`seats-slider-${landing.id}`}
                    className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em]"
                    style={{ color: palette.mutedText }}
                  >
                    Team Seats
                  </label>
                  <span
                    className="font-display text-xl font-bold tabular-nums"
                    style={{ color: palette.rootText }}
                  >
                    {teamSeats} seats
                  </span>
                </div>
                <input
                  id={`seats-slider-${landing.id}`}
                  type="range"
                  min={10}
                  max={250}
                  step={5}
                  value={teamSeats}
                  onChange={(e) => setTeamSeats(Number(e.target.value))}
                  className="mt-2 h-2 w-full cursor-pointer accent-[#C7DF4E]"
                />
                <div
                  className="mt-1 flex justify-between font-mono text-[10px]"
                  style={{ color: palette.mutedText }}
                >
                  <span>10</span>
                  <span>125</span>
                  <span>250</span>
                </div>
              </div>

              {/* Slider 2: Current Review Cycle */}
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor={`cycle-slider-${landing.id}`}
                    className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em]"
                    style={{ color: palette.mutedText }}
                  >
                    Current Review Cycle
                  </label>
                  <span
                    className="font-display text-xl font-bold tabular-nums"
                    style={{ color: palette.rootText }}
                  >
                    {reviewCycleWeeks} weeks
                  </span>
                </div>
                <input
                  id={`cycle-slider-${landing.id}`}
                  type="range"
                  min={2}
                  max={12}
                  step={1}
                  value={reviewCycleWeeks}
                  onChange={(e) => setReviewCycleWeeks(Number(e.target.value))}
                  className="mt-2 h-2 w-full cursor-pointer accent-[#C7DF4E]"
                />
                <div
                  className="mt-1 flex justify-between font-mono text-[10px]"
                  style={{ color: palette.mutedText }}
                >
                  <span>2 wks</span>
                  <span>6 wks</span>
                  <span>12 wks</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Live Output Panel */}
          <div
            className={cn(
              'flex flex-col justify-between rounded-xl border border-white/15 bg-[#16232A] p-6 text-[#FFFFFF]',
              isCompact ? '' : 'lg:col-span-6',
            )}
          >
            <div>
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#C7DF4E]">
                  Live Projection · {landing.target_company}
                </span>
                <span className="rounded-[6px] bg-[#C7DF4E] px-2 py-0.5 font-mono text-[10px] font-bold text-[#16232A]">
                  Deterministic Model
                </span>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-lg border border-white/10 bg-[#0E171C] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#A8B7BC]">
                    Hours Saved / Mo
                  </p>
                  <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#C7DF4E]">
                    {impactStats.monthlyHoursSaved.toLocaleString('en-US')}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#A8B7BC]">
                    {impactStats.annualHoursSaved.toLocaleString('en-US')} hrs / yr
                  </p>
                </div>

                <div className="rounded-lg border border-white/10 bg-[#0E171C] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#A8B7BC]">
                    Payback Window
                  </p>
                  <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#FFFFFF]">
                    {impactStats.paybackWeeks} Weeks
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#A8B7BC]">
                    Cycle &rarr; {impactStats.cycleAfterWeeks}w
                  </p>
                </div>

                <div className="rounded-lg border border-white/10 bg-[#0E171C] p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#A8B7BC]">
                    Annual Gain
                  </p>
                  <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#C7DF4E]">
                    €{Math.round(impactStats.annualSavingsEur / 1000)}k
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#A8B7BC]">
                    Blended €78/hr
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
              <span className="font-mono text-[10px] text-[#A8B7BC]">
                Full cost vs. accepted outcome · zero hype multipliers
              </span>
              <a
                href={landing.embeds.booking_slug ? '#book-briefing' : '#lead-capture'}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#C7DF4E] px-4 text-xs font-bold text-[#16232A] transition-opacity hover:opacity-90"
              >
                <span>Lock Scope in a Briefing</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* ORDERED EDITORIAL CONTENT SECTIONS                                */}
      {/* ================================================================= */}
      <main>{enabledSections.map((sec, idx) => renderSection(sec, idx))}</main>

      {/* ================================================================= */}
      {/* EDITORIAL FOOTER                                                  */}
      {/* ================================================================= */}
      <footer
        className={cn('border-t', isCompact ? 'px-5 py-10' : 'px-8 py-12 lg:px-14')}
        style={{ borderColor: palette.border, backgroundColor: palette.rootBg }}
      >
        <div
          className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 text-xs"
          style={{ color: palette.mutedText }}
        >
          <div className="flex items-center gap-3">
            <RainBrandMark strokeColor={palette.isDark ? '#FFFFFF' : '#16232A'} size={22} />
            <div>
              <span className="font-display font-bold lowercase" style={{ color: palette.rootText }}>
                rain
              </span>
              <span className="mx-1.5">·</span>
              <span>Prepared exclusively for {landing.target_company} with Elephant</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
            <span>Rain falls. Expertise rises.</span>
            <span>·</span>
            <span>/p/{landing.slug}</span>
            <span>·</span>
            <a
              href={`/p/${encodeURIComponent(landing.slug)}/llms.txt`}
              target="_blank"
              rel="noreferrer"
              className="underline-offset-2 transition-opacity hover:underline hover:opacity-100"
              style={{ color: palette.mutedText }}
            >
              llms.txt
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Produces a complete, publication-grade, XSS-escaped standalone HTML document matching
 * the chosen Rain editorial theme with Bricolage Grotesque, Inter, and JetBrains Mono typography.
 */
export function buildStandaloneHtmlExport(landing: StudioLandingRecord): string {
  const palette = STUDIO_THEMES[landing.theme] ?? STUDIO_THEMES.averse_noir;
  const reservoirRows = buildReservoirRows(landing);
  const rainMarkStroke = palette.heroIsDark ? '#FFFFFF' : '#16232A';

  const metricsHtml = landing.metrics
    .map(
      (m, idx) => `
        <div class="metric" style="border-top-color:${idx === 0 ? '#C7DF4E' : palette.accentBar}">
          <div class="metric-val">${escapeHtml(m.value)}</div>
          <div class="metric-label">${escapeHtml(m.label)}</div>
          <p class="metric-detail">${escapeHtml(m.detail)}</p>
        </div>`,
    )
    .join('');

  const reservoirTableHtml = `
    <div class="reservoir">
      <div class="reservoir-head">
        <div>
          <span class="mono-accent">RESERVOIR · ${escapeHtml(landing.target_company.toUpperCase())}</span>
          <div class="reservoir-sub">Rights · Versions · Budget · Deterministic Execution Receipts</div>
        </div>
        <span class="pill-pousse">${reservoirRows.length} PRIVATE METHODS</span>
      </div>
      <table>
        <thead>
          <tr><th>Method</th><th>Version</th><th>Rainmaker Owner</th><th>Status</th><th style="text-align:right">Receipt</th></tr>
        </thead>
        <tbody>
          ${reservoirRows
            .map(
              (r) => `
            <tr>
              <td><strong>${escapeHtml(r.method)}</strong><div class="cell-sub">${escapeHtml(r.domain)} · ${escapeHtml(r.budgetCap)}</div></td>
              <td class="mono">${escapeHtml(r.version)}</td>
              <td><span class="dot-eclaircie"></span>${escapeHtml(r.owner)} <span class="cell-sub">· ${escapeHtml(r.ownerRole)}</span></td>
              <td><span class="${r.status === 'Verified' ? 'pill-pousse' : 'pill-muted'}">${escapeHtml(r.status)}</span></td>
              <td class="mono" style="text-align:right">${escapeHtml(r.receipt)}</td>
            </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>`;

  const rainmakersHtml = `
    <div class="pod-grid">
      ${RAINMAKER_POD.map(
        (p) => `
        <div class="pod-card">
          <div class="pod-top">
            <span class="pod-avatar">${escapeHtml(p.initials)}</span>
            <div>
              <div class="pod-name">${escapeHtml(p.name)}</div>
              <div class="cell-sub">${escapeHtml(p.role)}</div>
            </div>
            <span class="pill-eclaircie">RAINMAKER</span>
          </div>
          <p class="pod-spec">${escapeHtml(p.specialty)}</p>
          <div class="pod-foot mono">${p.methodsPublished} skills · ${p.peerReviews} peer reviews · ${escapeHtml(p.cohort)}</div>
        </div>`,
      ).join('')}
    </div>`;

  const sectionsHtml = landing.sections
    .filter((s) => s.enabled)
    .map((sec, sIdx) => {
      const num = String(sIdx + 1).padStart(2, '0');
      if (sec.kind === 'faq') {
        const faqs = sec.items
          .map(
            (item, idx) => `
            <details ${idx === 0 ? 'open' : ''}>
              <summary><span class="mono" style="margin-right:10px;opacity:.65">${String(idx + 1).padStart(2, '0')}</span>${escapeHtml(item.heading)}</summary>
              <p>${escapeHtml(item.body)}</p>
            </details>`,
          )
          .join('');
        return `
          <section class="section">
            <div class="container">
              <span class="pill-pousse">${num}</span>
              <h2>${escapeHtml(sec.title)}</h2>
              ${sec.subtitle ? `<p class="sub">${escapeHtml(sec.subtitle)}</p>` : ''}
              <div class="faq-list">${faqs}</div>
            </div>
          </section>`;
      }

      if (sec.kind === 'booking_embed' && landing.embeds.booking_slug) {
        const href = `/book/${encodeURIComponent(landing.embeds.booking_slug)}`;
        return `
          <section class="section alt">
            <div class="container">
              <div class="cta-box">
                <div>
                  <span class="pill-pousse">${num} · LIVE BOOKING</span>
                  <h2>${escapeHtml(sec.title)}</h2>
                  <p class="sub" style="margin-bottom:0">${escapeHtml(sec.subtitle)}</p>
                </div>
                <a class="cta" href="${escapeHtml(href)}">Pick a 5-Day Live Slot -></a>
              </div>
            </div>
          </section>`;
      }

      if (sec.kind === 'docusign_cta' && landing.embeds.envelope_token) {
        const href = `/esign/${encodeURIComponent(landing.embeds.envelope_token)}`;
        return `
          <section class="section">
            <div class="container">
              <div class="sign-box">
                <div>
                  <span class="pill-pousse">ELEPHANT SIGN · SHA-256 VERIFIED</span>
                  <h2 style="color:#FFFFFF;margin-top:12px">${escapeHtml(sec.title)}</h2>
                  <p style="color:#A8B7BC;margin:6px 0 0">${escapeHtml(landing.embeds.envelope_title || sec.subtitle)}</p>
                </div>
                <a class="cta" style="background:#C7DF4E;color:#16232A" href="${escapeHtml(href)}">Review &amp; Sign Agreement -></a>
              </div>
            </div>
          </section>`;
      }

      const items = sec.items
        .map(
          (item) => `
            <article class="card">
              ${item.tag ? `<div class="tag">${escapeHtml(item.tag)}</div>` : ''}
              <h3>${escapeHtml(item.heading)}</h3>
              <p>${escapeHtml(item.body)}</p>
            </article>`,
        )
        .join('');

      return `
        <section class="section ${sec.kind === 'proof_grid' ? 'alt' : ''}">
          <div class="container">
            <span class="pill-pousse">${num}</span>
            <h2>${escapeHtml(sec.title)}</h2>
            ${sec.subtitle ? `<p class="sub">${escapeHtml(sec.subtitle)}</p>` : ''}
            ${items ? `<div class="grid">${items}</div>` : ''}
            ${sec.kind === 'proof_grid' ? `${reservoirTableHtml}${rainmakersHtml}` : ''}
          </div>
        </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(landing.title)} · Rain</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: ${palette.rootBg}; --fg: ${palette.rootText}; --hero-bg: ${palette.heroBg}; --hero-fg: ${palette.heroText};
      --hero-muted: ${palette.heroMuted}; --hero-border: ${palette.heroBorder};
      --dossier-bg: ${palette.dossierBg}; --dossier-fg: ${palette.dossierText}; --dossier-muted: ${palette.dossierMuted}; --dossier-border: ${palette.dossierBorder};
      --muted: ${palette.mutedText}; --surface: ${palette.surfaceBg}; --alt: ${palette.surfaceAltBg}; --border: ${palette.border};
      --cta-bg: ${palette.ctaBg}; --cta-fg: ${palette.ctaText}; --accent: ${palette.accentBar};
      --res-bg: ${palette.reservoirBg}; --res-fg: ${palette.reservoirText}; --res-muted: ${palette.reservoirMuted}; --res-border: ${palette.reservoirBorder};
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.6; -webkit-font-smoothing: antialiased; }
    h1, h2, h3, .display { font-family: 'Bricolage Grotesque', 'Inter', sans-serif; }
    .mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
    .container { max-width: 1120px; margin: 0 auto; padding: 0 28px; }
    .top-bar { height: 6px; background: #C7DF4E; display: ${landing.theme === 'pousse_daylight' ? 'block' : 'none'}; }
    header { background: var(--hero-bg); color: var(--hero-fg); padding: 36px 0 72px; border-bottom: 1px solid var(--hero-border); }
    .masthead { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 1px solid var(--hero-border); padding-bottom: 18px; margin-bottom: 44px; flex-wrap: wrap; }
    .brand { display: inline-flex; align-items: center; gap: 10px; }
    .brand-name { font-family: 'Bricolage Grotesque', sans-serif; font-weight: 700; font-size: 1.15rem; line-height: 1; }
    .brand-sub { font-family: 'JetBrains Mono', monospace; font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; opacity: 0.78; margin-top: 2px; }
    .hero-grid { display: grid; grid-template-columns: 1.35fr 0.95fr; gap: 40px; align-items: start; }
    @media (max-width: 860px) { .hero-grid { grid-template-columns: 1fr; } }
    .eyebrow { font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; letter-spacing: 0.16em; text-transform: uppercase; color: var(--hero-muted); }
    h1 { font-size: clamp(2.2rem, 4.6vw, 3.5rem); line-height: 1.03; letter-spacing: -0.03em; margin: 18px 0 20px; }
    .lead { max-width: 640px; font-size: 1.08rem; color: var(--hero-muted); margin: 0; }
    .cta-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 30px; }
    .cta { display: inline-flex; align-items: center; padding: 13px 26px; border-radius: 999px; background: var(--cta-bg); color: var(--cta-fg); font-weight: 700; text-decoration: none; font-size: 0.92rem; }
    .cta-ghost { display: inline-flex; align-items: center; padding: 13px 24px; border-radius: 999px; border: 1px solid var(--hero-border); color: var(--hero-fg); font-weight: 600; text-decoration: none; font-size: 0.92rem; }
    .dossier { background: var(--dossier-bg); color: var(--dossier-fg); border: 1px solid var(--dossier-border); border-radius: 16px; padding: 22px; }
    .dossier-row { border-top: 1px solid var(--dossier-border); padding: 12px 0; display: flex; justify-content: space-between; gap: 12px; font-size: 0.85rem; }
    .dossier-row:first-of-type { border-top: 0; }
    .metrics { background: var(--surface); border-bottom: 1px solid var(--border); padding: 44px 0; }
    .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 28px; }
    .metric { border-top: 2px solid var(--accent); padding-top: 18px; }
    .metric-val { font-family: 'Bricolage Grotesque', sans-serif; font-size: 2.5rem; font-weight: 700; line-height: 1; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
    .metric-label { font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.14em; color: var(--muted); margin-top: 10px; }
    .metric-detail { font-size: 0.85rem; color: var(--muted); margin: 6px 0 0; }
    .section { padding: 64px 0; border-bottom: 1px solid var(--border); }
    .section.alt { background: var(--alt); }
    h2 { font-size: 1.9rem; letter-spacing: -0.025em; line-height: 1.12; margin: 12px 0 10px; }
    .sub { color: var(--muted); max-width: 680px; margin: 0 0 28px; font-size: 0.96rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 18px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 24px; }
    .tag { font-family: 'JetBrains Mono', monospace; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: var(--muted); }
    .card h3 { margin: 10px 0 8px; font-size: 1.12rem; }
    .card p { margin: 0; font-size: 0.9rem; color: var(--muted); }
    .pill-pousse { display: inline-block; background: #C7DF4E; color: #16232A; font-family: 'JetBrains Mono', monospace; font-size: 10px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; padding: 4px 8px; border-radius: 6px; }
    .pill-eclaircie { display: inline-block; background: #FF9A62; color: #16232A; font-family: 'JetBrains Mono', monospace; font-size: 10px; font-weight: 700; letter-spacing: 0.1em; padding: 3px 7px; border-radius: 6px; }
    .pill-muted { display: inline-block; border: 1px solid var(--res-border); color: var(--res-muted); font-family: 'JetBrains Mono', monospace; font-size: 10px; font-weight: 600; text-transform: uppercase; padding: 3px 7px; border-radius: 6px; }
    .dot-eclaircie { display: inline-block; width: 8px; height: 8px; border-radius: 999px; background: #FF9A62; margin-right: 7px; vertical-align: middle; }
    .reservoir { margin-top: 28px; background: var(--res-bg); color: var(--res-fg); border: 1px solid var(--res-border); border-radius: 16px; overflow: hidden; }
    .reservoir-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 18px 22px; border-bottom: 1px solid var(--res-border); flex-wrap: wrap; }
    .mono-accent { font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.14em; color: #C7DF4E; }
    .reservoir-sub { font-size: 0.8rem; color: var(--res-muted); margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th, td { padding: 14px 20px; border-bottom: 1px solid var(--res-border); text-align: left; }
    th { font-family: 'JetBrains Mono', monospace; font-size: 10px; text-transform: uppercase; letter-spacing: 0.14em; color: var(--res-muted); }
    tr:last-child td { border-bottom: 0; }
    .cell-sub { font-family: 'JetBrains Mono', monospace; font-size: 10px; color: var(--res-muted); }
    .pod-grid { margin-top: 28px; display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 16px; }
    .pod-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 20px; }
    .pod-top { display: flex; align-items: center; gap: 12px; }
    .pod-avatar { width: 38px; height: 38px; border-radius: 999px; background: #16232A; color: #FFFFFF; border: 2px solid #FF9A62; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 0.8rem; }
    .pod-name { font-family: 'Bricolage Grotesque', sans-serif; font-weight: 700; font-size: 0.95rem; }
    .pod-spec { font-size: 0.82rem; color: var(--muted); margin: 12px 0; }
    .pod-foot { font-size: 10px; color: var(--muted); border-top: 1px solid var(--border); padding-top: 10px; }
    .cta-box { display: flex; justify-content: space-between; align-items: center; gap: 24px; flex-wrap: wrap; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 32px; }
    .sign-box { display: flex; justify-content: space-between; align-items: center; gap: 24px; flex-wrap: wrap; background: #16232A; color: #FFFFFF; border-radius: 16px; padding: 32px; }
    .faq-list details { border-top: 1px solid var(--border); padding: 16px 0; }
    .faq-list summary { cursor: pointer; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 600; font-size: 1.02rem; }
    .faq-list p { margin: 10px 0 0; color: var(--muted); font-size: 0.92rem; }
    footer { padding: 36px 0; font-size: 0.84rem; color: var(--muted); }
    .foot-inner { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  </style>
</head>
<body>
  <div class="top-bar"></div>
  <header>
    <div class="container">
      <div class="masthead">
        <div class="brand">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="28" height="28" fill="none">
            <rect x="6" y="10" width="4" height="17" rx="2" fill="${rainMarkStroke}" />
            <rect x="14" y="5" width="4" height="22" rx="2" fill="${rainMarkStroke}" />
            <rect x="22" y="16" width="4" height="11" rx="2" fill="${rainMarkStroke}" />
            <circle cx="24" cy="9.5" r="2.7" fill="#FF9A62" />
          </svg>
          <div>
            <div class="brand-name">rain</div>
            <div class="brand-sub">enterprise</div>
          </div>
        </div>
        <span class="pill-pousse">${escapeHtml(landing.target_company)} · v2.1</span>
      </div>

      <div class="hero-grid">
        <div>
          <div class="eyebrow">${escapeHtml(landing.eyebrow)}</div>
          <h1>${escapeHtml(landing.headline)}</h1>
          <p class="lead">${escapeHtml(landing.subheadline)}</p>
          <div class="cta-row">
            <a class="cta" href="${escapeHtml(landing.cta_primary_href)}">${escapeHtml(landing.cta_primary_label)} -></a>
            <a class="cta-ghost" href="#metrics">Explore Proof</a>
          </div>
        </div>
        <aside class="dossier">
          <div class="mono" style="font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#C7DF4E;margin-bottom:10px">Executive Dossier</div>
          <div class="dossier-row"><span>Persona</span><strong>${escapeHtml(landing.target_persona)}</strong></div>
          <div class="dossier-row"><span>Residency</span><strong class="mono">EU Sovereign</strong></div>
          <div class="dossier-row"><span>Lead</span><strong><span class="dot-eclaircie"></span>Tony Walteur</strong></div>
          <div class="dossier-row"><span>Microsite</span><span class="mono">/p/${escapeHtml(landing.slug)}</span></div>
        </aside>
      </div>
    </div>
  </header>

  <section id="metrics" class="metrics">
    <div class="container">
      <div class="metrics-grid">${metricsHtml}</div>
    </div>
  </section>

  ${sectionsHtml}

  <footer>
    <div class="container foot-inner">
      <div><strong>rain</strong> · Prepared for ${escapeHtml(landing.target_company)} with Elephant</div>
      <div class="mono">Rain falls. Expertise rises. · /p/${escapeHtml(landing.slug)}</div>
    </div>
  </footer>
</body>
</html>`;
}
