import {
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  FileSignature,
  Film,
  Pencil,
  Send,
} from 'lucide-react';
import { useCallback, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type {
  StudioLandingRecord,
  StudioLandingSection,
  StudioLandingTheme,
} from '@/lib/lm-studio';

interface ThemePalette {
  name: string;
  tagline: string;
  rootBg: string;
  rootText: string;
  heroBg: string;
  heroText: string;
  mutedText: string;
  surfaceBg: string;
  surfaceAltBg: string;
  border: string;
  ctaBg: string;
  ctaText: string;
  accentBar: string;
  indexColor: string;
  inputBg: string;
  inputBorder: string;
  inputText: string;
  isDark: boolean;
}

export const STUDIO_THEMES: Record<StudioLandingTheme, ThemePalette> = {
  averse_noir: {
    name: 'Averse Noir',
    tagline: 'Deep charcoal editorial with Pousse action contrast',
    rootBg: '#0E171C',
    rootText: '#E9EEEA',
    heroBg: '#16232A',
    heroText: '#FFFFFF',
    mutedText: '#A8B7BC',
    surfaceBg: '#16232A',
    surfaceAltBg: '#1D2D36',
    border: 'rgba(233, 238, 234, 0.14)',
    ctaBg: '#C7DF4E',
    ctaText: '#16232A',
    accentBar: '#C7DF4E',
    indexColor: '#FF9A62',
    inputBg: '#0E171C',
    inputBorder: 'rgba(233, 238, 234, 0.22)',
    inputText: '#FFFFFF',
    isDark: true,
  },
  bruine_editorial: {
    name: 'Bruine Editorial',
    tagline: 'Warm mineral paper with crisp Blanc sheets',
    rootBg: '#E9EEEA',
    rootText: '#16232A',
    heroBg: '#FFFFFF',
    heroText: '#16232A',
    mutedText: '#5B6B70',
    surfaceBg: '#FFFFFF',
    surfaceAltBg: '#F4F7F5',
    border: '#CCD5D0',
    ctaBg: '#16232A',
    ctaText: '#FFFFFF',
    accentBar: '#16232A',
    indexColor: '#5B6B70',
    inputBg: '#FFFFFF',
    inputBorder: '#B9C5BE',
    inputText: '#16232A',
    isDark: false,
  },
  pousse_daylight: {
    name: 'Pousse Daylight',
    tagline: 'Bright Blanc canvas with bold Pousse architectural bands',
    rootBg: '#FFFFFF',
    rootText: '#16232A',
    heroBg: '#C7DF4E',
    heroText: '#16232A',
    mutedText: '#3A4B52',
    surfaceBg: '#F7FAF7',
    surfaceAltBg: '#E9EEEA',
    border: '#D5DDD8',
    ctaBg: '#16232A',
    ctaText: '#FFFFFF',
    accentBar: '#FF9A62',
    indexColor: '#16232A',
    inputBg: '#FFFFFF',
    inputBorder: '#B9C5BE',
    inputText: '#16232A',
    isDark: false,
  },
  ardoise_minimal: {
    name: 'Ardoise Minimal',
    tagline: 'Restrained Swiss slate typography with sharp rules',
    rootBg: '#F4F6F5',
    rootText: '#16232A',
    heroBg: '#243843',
    heroText: '#FFFFFF',
    mutedText: '#5B6B70',
    surfaceBg: '#FFFFFF',
    surfaceAltBg: '#E9EEEA',
    border: '#C8D1CC',
    ctaBg: '#FF9A62',
    ctaText: '#16232A',
    accentBar: '#FF9A62',
    indexColor: '#5B6B70',
    inputBg: '#FFFFFF',
    inputBorder: '#B3C0BA',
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

interface InlineEditableTextProps {
  value: string;
  editable: boolean;
  multiline?: boolean;
  label: string;
  className?: string;
  style?: React.CSSProperties;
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
            'w-full resize-none rounded-lg border-2 border-[#C7DF4E] bg-black/20 px-2.5 py-1.5 outline-none',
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
          'w-full rounded-lg border-2 border-[#C7DF4E] bg-black/20 px-2.5 py-1 outline-none',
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

/**
 * Museum-grade Rain editorial landing page renderer shared by the Studio Live Interactive Stage
 * and the public `/p/:slug` route.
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
          `Preview confirmed: ${leadName.trim()} (${leadEmail.trim()}) will sync into Elephant CRM when submitted on /p/${landing.slug}.`,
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
          res.message || 'Received. Your inquiry is now synced with the Rain team.',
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

  const renderSection = (section: StudioLandingSection) => {
    switch (section.kind) {
      case 'narrative':
        return (
          <section
            key={section.id}
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-5xl gap-8',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
            >
              <div className={isCompact ? '' : 'md:col-span-5'}>
                <p
                  className="font-mono text-[11px] uppercase tracking-[0.16em]"
                  style={{ color: palette.indexColor }}
                >
                  Executive Thesis
                </p>
                <h2
                  className="mt-2 font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                {section.subtitle ? (
                  <p
                    className="mt-3 text-sm leading-relaxed"
                    style={{ color: palette.mutedText }}
                  >
                    {section.subtitle}
                  </p>
                ) : null}
              </div>
              <div className={cn('grid gap-6', isCompact ? '' : 'md:col-span-7')}>
                {section.items.map((item, idx) => (
                  <article
                    key={`${section.id}_${idx}`}
                    className="border-l-2 pl-5"
                    style={{ borderColor: palette.accentBar }}
                  >
                    {item.tag ? (
                      <span
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em]"
                        style={{ color: palette.indexColor }}
                      >
                        {item.tag}
                      </span>
                    ) : null}
                    <h3
                      className="mt-1 font-display text-lg font-semibold leading-snug"
                      style={{ color: palette.rootText }}
                    >
                      {item.heading}
                    </h3>
                    <p
                      className="mt-1.5 text-sm leading-relaxed"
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
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
          >
            <div className="mx-auto max-w-5xl">
              <div className="max-w-2xl">
                <p
                  className="font-mono text-[11px] uppercase tracking-[0.16em]"
                  style={{ color: palette.indexColor }}
                >
                  Delivery Plan &amp; Proof
                </p>
                <h2
                  className="mt-2 font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl"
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

              <div
                className={cn(
                  'mt-8 grid gap-px overflow-hidden rounded-xl border',
                  isCompact ? 'grid-cols-1' : isTablet ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-3',
                )}
                style={{ borderColor: palette.border, backgroundColor: palette.border }}
              >
                {section.items.map((item, idx) => (
                  <div
                    key={`${section.id}_${idx}`}
                    className="flex flex-col justify-between p-6"
                    style={{ backgroundColor: palette.surfaceBg }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="font-mono text-xs font-semibold"
                          style={{ color: palette.indexColor }}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        {item.tag ? (
                          <span
                            className="font-mono text-[10px] uppercase tracking-[0.12em]"
                            style={{ color: palette.mutedText }}
                          >
                            {item.tag}
                          </span>
                        ) : null}
                      </div>
                      <h3
                        className="mt-4 font-display text-lg font-semibold leading-snug"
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
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        );

      case 'video_reel': {
        const videoTitle =
          landing.embeds.video_title || section.items[0]?.heading || 'Rain Executive Briefing Film';
        const videoId = landing.embeds.video_id;
        return (
          <section
            key={section.id}
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border }}
          >
            <div className="mx-auto max-w-5xl">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-2xl">
                  <p
                    className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.16em]"
                    style={{ color: palette.indexColor }}
                  >
                    <Film className="size-3.5" aria-hidden="true" />
                    <span>Vision Video Theater</span>
                  </p>
                  <h2
                    className="mt-2 font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl"
                    style={{ color: palette.rootText }}
                  >
                    {section.title}
                  </h2>
                  {section.subtitle ? (
                    <p className="mt-2 text-sm" style={{ color: palette.mutedText }}>
                      {section.subtitle}
                    </p>
                  ) : null}
                </div>
                {videoId ? (
                  <a
                    href={`/videos/${encodeURIComponent(videoId)}`}
                    target={mode === 'studio' ? '_blank' : undefined}
                    rel={mode === 'studio' ? 'noreferrer' : undefined}
                    className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-85"
                    style={{ borderColor: palette.border, color: palette.rootText }}
                  >
                    <span>Open Full Vision Player</span>
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </a>
                ) : null}
              </div>

              <div
                className="mt-6 overflow-hidden rounded-2xl border bg-[#0E171C]"
                style={{ borderColor: palette.border }}
              >
                <div className="relative aspect-video w-full bg-[#16232A]">
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    poster={videoId ? `/api/videos/${encodeURIComponent(videoId)}/poster` : '/landings/rain.jpg'}
                    src="/landings/rain.mp4"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#16232A] px-5 py-3.5 text-[#E9EEEA]">
                  <div>
                    <p className="font-display text-sm font-semibold text-[#FFFFFF]">{videoTitle}</p>
                    <p className="text-xs text-[#A8B7BC]">
                      {section.items[0]?.body ||
                        'Prepared by Rain through the Elephant Vision Library.'}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#C7DF4E]">
                    {videoId ? `Library ID · ${videoId.slice(0, 8)}` : 'Briefing Reel'}
                  </span>
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'booking_embed': {
        const bookingSlug = landing.embeds.booking_slug || 'founders-discovery';
        const bookingPath = `/book/${encodeURIComponent(bookingSlug)}`;
        return (
          <section
            key={section.id}
            id="book-briefing"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-5xl items-center gap-8 rounded-2xl border p-7 sm:p-10',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
              style={{ borderColor: palette.border, backgroundColor: palette.surfaceBg }}
            >
              <div className={isCompact ? '' : 'md:col-span-7'}>
                <p
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.16em]"
                  style={{ color: palette.indexColor }}
                >
                  <Calendar className="size-3.5" aria-hidden="true" />
                  <span>Live Scheduling Pool · {bookingSlug}</span>
                </p>
                <h2
                  className="mt-2 font-display text-2xl font-bold leading-tight tracking-tight"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed" style={{ color: palette.mutedText }}>
                  {section.subtitle}
                </p>
                {section.items[0] ? (
                  <p className="mt-3 text-xs font-medium" style={{ color: palette.rootText }}>
                    {section.items[0].heading}: {section.items[0].body}
                  </p>
                ) : null}
              </div>

              <div
                className={cn(
                  'flex flex-col gap-3 rounded-xl border p-5',
                  isCompact ? '' : 'md:col-span-5',
                )}
                style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
              >
                <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider">
                  <span style={{ color: palette.mutedText }}>Direct Availability</span>
                  <span className="rounded bg-[#C7DF4E] px-2 py-0.5 font-bold text-[#16232A]">
                    30 MIN
                  </span>
                </div>
                <p className="text-xs leading-relaxed" style={{ color: palette.mutedText }}>
                  Instant calendar confirmation with automatic video conference link and CRM sync.
                </p>
                <a
                  href={bookingPath}
                  target={mode === 'studio' ? '_blank' : undefined}
                  rel={mode === 'studio' ? 'noreferrer' : undefined}
                  className="mt-1 inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition-opacity hover:opacity-90"
                  style={{ backgroundColor: palette.ctaBg, color: palette.ctaText }}
                >
                  <span>Pick a Live Time Slot</span>
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                </a>
                <span className="text-center font-mono text-[11px]" style={{ color: palette.mutedText }}>
                  {bookingPath}
                </span>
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
        return (
          <section
            key={section.id}
            id="agreement-room"
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border }}
          >
            <div className="mx-auto max-w-5xl rounded-2xl bg-[#16232A] p-7 text-[#FFFFFF] sm:p-10">
              <div
                className={cn(
                  'grid items-center gap-6',
                  isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
                )}
              >
                <div className={isCompact ? '' : 'md:col-span-8'}>
                  <p className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-[#FF9A62]">
                    <FileSignature className="size-3.5" aria-hidden="true" />
                    <span>Self-Serve Agreement Room</span>
                  </p>
                  <h2 className="mt-2 font-display text-2xl font-bold leading-tight text-[#FFFFFF]">
                    {section.title}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#E9EEEA]/80">
                    {section.subtitle}
                  </p>
                  <div className="mt-4 inline-flex flex-wrap items-center gap-2 rounded-lg border border-white/15 bg-[#0E171C] px-3.5 py-2 text-xs">
                    <span className="font-semibold text-[#C7DF4E]">{envelopeTitle}</span>
                    <span className="font-mono text-[11px] text-[#A8B7BC]">
                      SHA-256 Audited E-Sign
                    </span>
                  </div>
                </div>
                <div className={cn('flex flex-col gap-2', isCompact ? '' : 'md:col-span-4 md:items-end')}>
                  <a
                    href={esignPath}
                    target={mode === 'studio' ? '_blank' : undefined}
                    rel={mode === 'studio' ? 'noreferrer' : undefined}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#C7DF4E] px-6 text-sm font-bold text-[#16232A] transition-opacity hover:opacity-90"
                  >
                    <span>Review &amp; Sign Now</span>
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </a>
                  <span className="font-mono text-[11px] text-[#A8B7BC]">{esignPath}</span>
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
            className={cn(
              'border-t',
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-5xl gap-8',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
            >
              <div className={isCompact ? '' : 'md:col-span-4'}>
                <p
                  className="font-mono text-[11px] uppercase tracking-[0.16em]"
                  style={{ color: palette.indexColor }}
                >
                  Clarity &amp; Governance
                </p>
                <h2
                  className="mt-2 font-display text-2xl font-bold leading-tight"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                {section.subtitle ? (
                  <p className="mt-2 text-sm" style={{ color: palette.mutedText }}>
                    {section.subtitle}
                  </p>
                ) : null}
              </div>
              <div className={cn('divide-y', isCompact ? '' : 'md:col-span-8')} style={{ borderColor: palette.border }}>
                {section.items.map((item, idx) => (
                  <details
                    key={`${section.id}_${idx}`}
                    open={idx === 0}
                    className="group py-4 first:pt-0"
                    style={{ borderColor: palette.border }}
                  >
                    <summary
                      className="flex list-none items-center justify-between gap-4 font-display text-base font-semibold"
                      style={{ color: palette.rootText }}
                    >
                      <span>{item.heading}</span>
                      <ChevronDown
                        className="size-4 shrink-0 transition-transform group-open:rotate-180"
                        style={{ color: palette.mutedText }}
                        aria-hidden="true"
                      />
                    </summary>
                    <p
                      className="mt-2.5 pr-6 text-sm leading-relaxed"
                      style={{ color: palette.mutedText }}
                    >
                      {item.body}
                    </p>
                  </details>
                ))}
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
              isCompact ? 'px-5 py-10' : 'px-8 py-14 lg:px-14 lg:py-18',
            )}
            style={{ borderColor: palette.border, backgroundColor: palette.surfaceAltBg }}
          >
            <div
              className={cn(
                'mx-auto grid max-w-5xl gap-8',
                isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-12',
              )}
            >
              <div className={isCompact ? '' : 'md:col-span-5'}>
                <p
                  className="font-mono text-[11px] uppercase tracking-[0.16em]"
                  style={{ color: palette.indexColor }}
                >
                  Direct Rain Response
                </p>
                <h2
                  className="mt-2 font-display text-2xl font-bold leading-tight"
                  style={{ color: palette.rootText }}
                >
                  {section.title}
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed" style={{ color: palette.mutedText }}>
                  {section.subtitle}
                </p>
              </div>

              <div className={isCompact ? '' : 'md:col-span-7'}>
                {leadSuccess ? (
                  <div
                    role="status"
                    className="flex items-start gap-3 rounded-xl border border-[#C7DF4E] bg-[#16232A] p-5 text-sm text-[#FFFFFF]"
                  >
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[#C7DF4E]" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-[#C7DF4E]">Inquiry Confirmed</p>
                      <p className="mt-1 text-xs leading-relaxed text-[#E9EEEA]">{leadSuccess}</p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleSubmitLead(e)} className="grid gap-3">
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
                      placeholder="Share your goals, timeline, or stakeholders to include..."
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
                        Synced directly into Elephant CRM
                      </span>
                      <button
                        type="submit"
                        disabled={submittingLead}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                        style={{ backgroundColor: palette.ctaBg, color: palette.ctaText }}
                      >
                        <Send className="size-3.5" aria-hidden="true" />
                        <span>{submittingLead ? 'Sending...' : 'Send to Rain Team'}</span>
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
      className="min-h-full w-full font-sans antialiased"
      style={{ backgroundColor: palette.rootBg, color: palette.rootText }}
    >
      {/* Editorial Header & Asymmetric Hero */}
      <header
        className={cn(isCompact ? 'px-5 pb-10 pt-6' : 'px-8 pb-16 pt-8 lg:px-14 lg:pb-20')}
        style={{ backgroundColor: palette.heroBg, color: palette.heroText }}
      >
        <div className="mx-auto max-w-5xl">
          {/* Masthead */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-5" style={{ borderColor: palette.border }}>
            <div className="flex items-center gap-3">
              <img
                src="/brand/elephant-mark.svg"
                alt="Rain by Elephant"
                className="size-7 rounded-md bg-[#16232A] p-1"
              />
              <div className="flex items-baseline gap-2">
                <span className="font-display text-base font-bold tracking-tight" style={{ color: palette.heroText }}>
                  Rain
                </span>
                <span className="font-mono text-[11px] uppercase tracking-[0.14em] opacity-70">
                  by Elephant
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4 font-mono text-[11px] uppercase tracking-[0.12em] opacity-80">
              <span>Prepared for {landing.target_company}</span>
            </div>
          </div>

          {/* Asymmetric Hero Spread */}
          <div
            className={cn(
              'mt-10 grid items-end gap-8',
              isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12',
            )}
          >
            <div className={isCompact ? '' : 'lg:col-span-8'}>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] opacity-80">
                <InlineEditableText
                  value={landing.eyebrow}
                  editable={editable}
                  label="eyebrow"
                  onSave={(next) => onInlineEdit?.('eyebrow', next)}
                />
              </p>
              <h1
                className={cn(
                  'mt-4 font-display font-bold leading-[1.06] tracking-[-0.03em]',
                  isCompact
                    ? 'text-2xl sm:text-3xl'
                    : mode === 'studio'
                      ? 'text-3xl sm:text-4xl'
                      : 'text-4xl sm:text-5xl lg:text-[3.4rem]',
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
                  'mt-5 max-w-2xl leading-relaxed opacity-85',
                  isCompact ? 'text-sm' : 'text-base sm:text-lg',
                )}
              >
                <InlineEditableText
                  value={landing.subheadline}
                  editable={editable}
                  multiline
                  label="subheadline"
                  onSave={(next) => onInlineEdit?.('subheadline', next)}
                />
              </p>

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
                {landing.embeds.lead_capture_enabled ? (
                  <a
                    href="#lead-capture"
                    className="inline-flex h-12 items-center justify-center rounded-full border px-6 text-sm font-semibold transition-opacity hover:opacity-80"
                    style={{ borderColor: palette.border, color: palette.heroText }}
                  >
                    Share Stakeholder Notes
                  </a>
                ) : null}
              </div>
            </div>

            {/* Right Editorial Metadata Column */}
            <aside
              className={cn(
                'grid gap-3 border-t pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0',
                isCompact ? '' : 'lg:col-span-4',
              )}
              style={{ borderColor: palette.border }}
            >
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] opacity-65">
                  Target Persona
                </p>
                <p className="mt-1 font-display text-sm font-semibold">{landing.target_persona}</p>
              </div>
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] opacity-65">
                  Microsite Address
                </p>
                <p className="mt-1 font-mono text-xs opacity-90">/p/{landing.slug}</p>
              </div>
              {landing.embeds.envelope_token ? (
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] opacity-65">
                    Attached Agreement
                  </p>
                  <p className="mt-1 text-xs font-medium opacity-90">
                    {landing.embeds.envelope_title || 'Self-Serve E-Sign Ready'}
                  </p>
                </div>
              ) : null}
            </aside>
          </div>
        </div>
      </header>

      {/* High-Contrast Proof Metrics Band */}
      {landing.metrics.length > 0 ? (
        <section
          className={cn('border-t', isCompact ? 'px-5 py-8' : 'px-8 py-10 lg:px-14')}
          style={{ borderColor: palette.border, backgroundColor: palette.surfaceBg }}
        >
          <div
            className={cn(
              'mx-auto grid max-w-5xl gap-6',
              isCompact
                ? 'grid-cols-1'
                : landing.metrics.length === 2
                  ? 'sm:grid-cols-2'
                  : 'sm:grid-cols-3',
            )}
          >
            {landing.metrics.map((metric, idx) => (
              <div
                key={`${metric.label}_${idx}`}
                className="border-t-2 pt-4"
                style={{ borderColor: idx === 0 ? palette.accentBar : palette.border }}
              >
                <p
                  className="font-display text-3xl font-bold tracking-tight sm:text-4xl"
                  style={{ color: palette.rootText }}
                >
                  {metric.value}
                </p>
                <p
                  className="mt-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em]"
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

      {/* Ordered Content Sections */}
      <main>{enabledSections.map((sec) => renderSection(sec))}</main>

      {/* Editorial Footer */}
      <footer
        className={cn('border-t', isCompact ? 'px-5 py-8' : 'px-8 py-10 lg:px-14')}
        style={{ borderColor: palette.border }}
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 text-xs" style={{ color: palette.mutedText }}>
          <div className="flex items-center gap-2">
            <span className="font-display font-bold" style={{ color: palette.rootText }}>
              Rain
            </span>
            <span>·</span>
            <span>Prepared exclusively for {landing.target_company} with Elephant</span>
          </div>
          <span className="font-mono text-[11px]">/p/{landing.slug}</span>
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
 * Produces a clean, self-contained, XSS-escaped standalone HTML document matching the active Rain theme.
 */
export function buildStandaloneHtmlExport(landing: StudioLandingRecord): string {
  const palette = STUDIO_THEMES[landing.theme] ?? STUDIO_THEMES.averse_noir;
  const metricsHtml = landing.metrics
    .map(
      (m) => `
        <div class="metric">
          <div class="metric-val">${escapeHtml(m.value)}</div>
          <div class="metric-label">${escapeHtml(m.label)}</div>
          <p class="metric-detail">${escapeHtml(m.detail)}</p>
        </div>`,
    )
    .join('');

  const sectionsHtml = landing.sections
    .filter((s) => s.enabled)
    .map((sec) => {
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
        <section class="section">
          <div class="container">
            <h2>${escapeHtml(sec.title)}</h2>
            ${sec.subtitle ? `<p class="sub">${escapeHtml(sec.subtitle)}</p>` : ''}
            ${items ? `<div class="grid">${items}</div>` : ''}
          </div>
        </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(landing.title)}</title>
  <style>
    :root { --bg: ${palette.rootBg}; --fg: ${palette.rootText}; --hero-bg: ${palette.heroBg}; --hero-fg: ${palette.heroText}; --muted: ${palette.mutedText}; --surface: ${palette.surfaceBg}; --border: ${palette.border}; --cta-bg: ${palette.ctaBg}; --cta-fg: ${palette.ctaText}; --accent: ${palette.accentBar}; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.6; }
    .container { max-width: 1040px; margin: 0 auto; padding: 0 28px; }
    header { background: var(--hero-bg); color: var(--hero-fg); padding: 48px 0 64px; border-bottom: 1px solid var(--border); }
    .eyebrow { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; opacity: 0.8; }
    h1 { font-size: clamp(2.1rem, 4.5vw, 3.4rem); line-height: 1.06; letter-spacing: -0.03em; margin: 16px 0 20px; }
    .lead { max-width: 680px; font-size: 1.1rem; opacity: 0.88; }
    .cta { display: inline-block; margin-top: 28px; padding: 14px 28px; border-radius: 999px; background: var(--cta-bg); color: var(--cta-fg); font-weight: 700; text-decoration: none; font-size: 0.95rem; }
    .metrics { background: var(--surface); border-bottom: 1px solid var(--border); padding: 36px 0; }
    .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 24px; }
    .metric { border-top: 2px solid var(--accent); padding-top: 16px; }
    .metric-val { font-size: 2rem; font-weight: 700; }
    .metric-label { font-family: ui-monospace, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.14em; color: var(--muted); margin-top: 6px; }
    .metric-detail { font-size: 0.88rem; color: var(--muted); margin: 6px 0 0; }
    .section { padding: 56px 0; border-bottom: 1px solid var(--border); }
    h2 { font-size: 1.75rem; letter-spacing: -0.02em; margin: 0 0 10px; }
    .sub { color: var(--muted); max-width: 660px; margin: 0 0 28px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 22px; }
    .tag { font-family: ui-monospace, monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; color: var(--muted); }
    .card h3 { margin: 8px 0; font-size: 1.1rem; }
    .card p { margin: 0; font-size: 0.92rem; color: var(--muted); }
    footer { padding: 32px 0; font-size: 0.85rem; color: var(--muted); }
  </style>
</head>
<body>
  <header>
    <div class="container">
      <div class="eyebrow">${escapeHtml(landing.eyebrow)}</div>
      <h1>${escapeHtml(landing.headline)}</h1>
      <p class="lead">${escapeHtml(landing.subheadline)}</p>
      <a class="cta" href="${escapeHtml(landing.cta_primary_href)}">${escapeHtml(landing.cta_primary_label)}</a>
    </div>
  </header>
  <section class="metrics">
    <div class="container">
      <div class="metrics-grid">${metricsHtml}</div>
    </div>
  </section>
  ${sectionsHtml}
  <footer>
    <div class="container">Rain by Elephant · Prepared for ${escapeHtml(landing.target_company)}</div>
  </footer>
</body>
</html>`;
}
