import type { SchedulingPoolRecord } from '@vision/gtm-contract';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileSignature,
  Film,
  Gauge,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Monitor,
  Palette,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { gtmV2Fetch } from '@/lib/gtm-v2';
import type { VideoCard } from '@/lib/library';
import {
  createStudioLanding,
  deleteStudioLanding,
  generateStudioLanding,
  listStudioLandings,
  updateStudioLanding,
  type StudioLandingMetric,
  type StudioLandingRecord,
  type StudioLandingSection,
  type StudioLandingSectionItem,
  type StudioLandingTheme,
} from '@/lib/lm-studio';
import {
  STUDIO_THEMES,
  StudioLandingRenderer,
  buildStandaloneHtmlExport,
} from './StudioLandingRenderer';

type WorkspaceMode = 'gallery' | 'builder' | 'cro' | 'brand';
type BuilderSubTab = 'generate' | 'sections' | 'embeds';
type GalleryFilter = 'all' | 'published' | 'draft';
type StageViewport = 'desktop' | 'tablet' | 'mobile';

interface CroDimensionItem {
  id: string;
  label: string;
  score: number;
  weight: number;
  verdict: 'strong' | 'good' | 'needs_work';
  summary: string;
  signals: string[];
}

interface SevenSweepItem {
  id: string;
  label: string;
  score: number;
  passed: boolean;
  note: string;
}

interface AiTellItem {
  kind: string;
  label: string;
  count: number;
  matches: string[];
  suggestion: string;
}

interface ValueEquationData {
  dream_outcome: number;
  perceived_likelihood: number;
  time_delay: number;
  effort_sacrifice: number;
  ratio: number;
  normalized_score: number;
  binding_constraint: 'dream_outcome' | 'perceived_likelihood' | 'time_delay' | 'effort_sacrifice';
  summary: string;
}

interface CroActionSuggestion {
  title: string;
  dimension: string;
  impact: 'high' | 'medium';
  effort: 'quick' | 'medium';
  detail: string;
}

interface LandingCroAuditResponse {
  landing_id: string;
  slug: string;
  overall_score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  dimensions: CroDimensionItem[];
  seven_sweeps: SevenSweepItem[];
  ai_tells: {
    clean: boolean;
    total_count: number;
    penalty: number;
    findings: AiTellItem[];
  };
  value_equation: ValueEquationData;
  quick_wins: CroActionSuggestion[];
  high_impact_fixes: CroActionSuggestion[];
  json_ld?: Record<string, unknown>;
  llms_txt?: string;
  audited_at: string;
}

interface SignEnvelopeOption {
  token: string;
  title: string;
  status?: string;
}

interface VideoSelectOption {
  id: string;
  title: string;
  badge?: string;
}

interface PromptPreset {
  id: string;
  label: string;
  targetCompany: string;
  targetPersona: string;
  objective: string;
  tone: string;
  theme: StudioLandingTheme;
  videoId: string | null;
  videoTitle: string | null;
  bookingSlug: string | null;
  envelopeToken: string | null;
  envelopeTitle: string | null;
}

const PROMPT_PRESETS: readonly PromptPreset[] = [
  {
    id: 'executive-sovereign-ai',
    label: 'Sovereign AI Briefing',
    targetCompany: 'Meridian Cloud',
    targetPersona: 'VP of Platform Engineering',
    objective:
      'Deploy a private Rain Reservoir inside EU cloud boundaries in 6 weeks with versioned engineering methods, hard budget caps, and cryptographic execution receipts.',
    tone: 'Executive Direct',
    theme: 'averse_noir',
    videoId: 'vid_rain_northwind_arch',
    videoTitle: 'Northwind Cloud Sovereign AI Architecture Walkthrough',
    bookingSlug: 'founders-discovery',
    envelopeToken: 'rain_northwind_order_demo_2026',
    envelopeTitle: 'Meridian Phase 1 Sovereign AI Order Form',
  },
  {
    id: 'emea-revops-dossier',
    label: 'EMEA RevOps Dossier',
    targetCompany: 'Aurelia FinTech',
    targetPersona: 'VP of Revenue Operations',
    objective:
      'Unify multi-country account research, GDPR-checked outbound playbooks, and executive deal reviews across France, Germany, Italy, Spain, and Austria.',
    tone: 'Consultative Partner',
    theme: 'bruine_editorial',
    videoId: 'vid_rain_qonto_pilot',
    videoTitle: 'Qonto Pan-European RevOps Governance Pilot Film',
    bookingSlug: 'founders-discovery',
    envelopeToken: 'rain_veridian_nda_signed_2026',
    envelopeTitle: 'Aurelia Pan-European RevOps Mutual NDA',
  },
  {
    id: 'reservoir-compliance-room',
    label: 'Reservoir & DPA Room',
    targetCompany: 'Helios Finance',
    targetPersona: 'CISO & VP of Procurement',
    objective:
      'Retain internal finance and procurement expertise inside a governed Reservoir with role-scoped rights, frozen v2.1 methods, and 14-day DPA clearance.',
    tone: 'Technical Architectural',
    theme: 'pousse_daylight',
    videoId: 'vid_rain_spendesk_security',
    videoTitle: 'Spendesk Reservoir Security, Rights & Audit Walkthrough',
    bookingSlug: 'founders-discovery',
    envelopeToken: 'rain_spendesk_dpa_sent_2026',
    envelopeTitle: 'Helios Enterprise Data Processing Addendum (DPA)',
  },
  {
    id: 'rainmakers-drop-launch',
    label: 'Rainmakers Drop #01',
    targetCompany: 'Rainmakers Cohort 02',
    targetPersona: 'Principal Operators & Creators',
    objective:
      'Recruit 25 peer-reviewed enterprise practitioners to publish signed Rain Drops with transparent 7.5% to 9.0% Ce qui pousse creator attribution.',
    tone: 'Founder Narrative',
    theme: 'ardoise_minimal',
    videoId: 'vid_rain_alan_proof',
    videoTitle: 'Rainmakers Drop #01: Inside Alan & Founding Practitioner Proof',
    bookingSlug: 'founders-discovery',
    envelopeToken: null,
    envelopeTitle: null,
  },
];

const TONE_OPTIONS = [
  'Executive Direct',
  'Technical Architectural',
  'Consultative Partner',
  'Founder Narrative',
] as const;

const THEME_KEYS: readonly StudioLandingTheme[] = [
  'averse_noir',
  'bruine_editorial',
  'pousse_daylight',
  'ardoise_minimal',
];

const SHOWCASE_VIDEO_OPTIONS: readonly VideoSelectOption[] = [
  {
    id: 'vid_rain_northwind_arch',
    title: 'Northwind Cloud Sovereign AI Architecture Walkthrough',
    badge: 'Showcase',
  },
  {
    id: 'vid_rain_qonto_pilot',
    title: 'Qonto Pan-European RevOps Governance Pilot Film',
    badge: 'Showcase',
  },
  {
    id: 'vid_rain_spendesk_security',
    title: 'Spendesk Reservoir Security, Rights & Audit Walkthrough',
    badge: 'Showcase',
  },
  {
    id: 'vid_rain_alan_proof',
    title: 'Rainmakers Drop #01: Inside Alan & Founding Practitioner Proof',
    badge: 'Showcase',
  },
];

const FALLBACK_ENVELOPES: readonly SignEnvelopeOption[] = [
  {
    token: 'rain_northwind_order_demo_2026',
    title: 'Rain x Northwind Cloud Enterprise Order Form',
    status: 'sent',
  },
  {
    token: 'rain_veridian_nda_signed_2026',
    title: 'Rain x Qonto Pan-European RevOps Mutual NDA',
    status: 'signed',
  },
  {
    token: 'rain_spendesk_dpa_sent_2026',
    title: 'Rain Enterprise x Spendesk Data Processing Addendum (DPA)',
    status: 'sent',
  },
];

function extractSignEnvelopes(raw: unknown): SignEnvelopeOption[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { envelopes?: unknown[] }).envelopes)
      ? (raw as { envelopes: unknown[] }).envelopes
      : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown[] }).items)
        ? (raw as { items: unknown[] }).items
        : [];

  const byToken = new Map<string, SignEnvelopeOption>();

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const signers = Array.isArray(obj.signers) ? obj.signers : [];
    const firstSigner =
      signers[0] && typeof signers[0] === 'object'
        ? (signers[0] as Record<string, unknown>)
        : null;
    const token =
      typeof obj.signing_token === 'string'
        ? obj.signing_token
        : typeof obj.token === 'string'
          ? obj.token
          : typeof obj.public_token === 'string'
            ? obj.public_token
            : typeof firstSigner?.token === 'string'
              ? firstSigner.token
              : '';
    const title =
      typeof obj.title === 'string'
        ? obj.title
        : typeof obj.subject === 'string'
          ? obj.subject
          : 'Agreement';
    if (token.trim()) {
      byToken.set(token.trim(), {
        token: token.trim(),
        title: title.trim(),
        ...(typeof obj.status === 'string' ? { status: obj.status } : {}),
      });
    }
  }

  for (const fallback of FALLBACK_ENVELOPES) {
    if (!byToken.has(fallback.token)) {
      byToken.set(fallback.token, fallback);
    }
  }

  return [...byToken.values()];
}

const SECTION_KIND_LABELS: Record<StudioLandingSection['kind'], string> = {
  narrative: 'Narrative',
  proof_grid: 'Reservoir & Proof',
  video_reel: 'Video Proof Reel',
  booking_embed: 'Live 5-Day Booking',
  docusign_cta: 'Elephant Sign',
  lead_form: 'CRM Lead Capture',
  faq: 'FAQ Accordion',
};

/**
 * Designer-grade Rain Editorial Landing Page Studio.
 * Split-pane visual builder with 1-Click Showcase Gallery, Elephant AI Cloud generation,
 * 4 Rain Soul theme swatch cards, inline section & item editing, live Video Library embeds,
 * 5-day Booking Pools, Elephant Sign rooms, and publication-grade standalone HTML export.
 */
export function AmazingLandingStudio() {
  const [landings, setLandings] = useState<StudioLandingRecord[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [draft, setDraft] = useState<StudioLandingRecord | null>(null);
  const [dirty, setDirty] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('new') === '1'
      ? 'builder'
      : 'gallery',
  );
  const [builderTab, setBuilderTab] = useState<BuilderSubTab>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('new') === '1'
      ? 'generate'
      : 'sections',
  );
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>('all');
  const [viewport, setViewport] = useState<StageViewport>('desktop');
  const [fullscreen, setFullscreen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);

  // Connected platform catalogs for Embeds & Proof
  const [videos, setVideos] = useState<VideoCard[]>([]);
  const [pools, setPools] = useState<SchedulingPoolRecord[]>([]);
  const [envelopes, setEnvelopes] = useState<SignEnvelopeOption[]>([...FALLBACK_ENVELOPES]);

  // AI Generator state
  const [genCompany, setGenCompany] = useState('Northwind Cloud');
  const [genPersona, setGenPersona] = useState('VP of Platform Engineering');
  const [genObjective, setGenObjective] = useState(
    'Deliver sovereign AI workflows inside enterprise EU cloud boundaries in 6 weeks with a private Reservoir and cryptographic execution receipts.',
  );
  const [genTone, setGenTone] = useState<string>(TONE_OPTIONS[0]);
  const [genTheme, setGenTheme] = useState<StudioLandingTheme>('averse_noir');
  const [generating, setGenerating] = useState(false);

  // CRO & AI-SEO Audit state
  const [croAudit, setCroAudit] = useState<LandingCroAuditResponse | null>(null);
  const [croLoading, setCroLoading] = useState(false);
  const [croError, setCroError] = useState<string | null>(null);
  const [copiedLlms, setCopiedLlms] = useState(false);
  const [copiedJsonLd, setCopiedJsonLd] = useState(false);
  const [seoPreviewKind, setSeoPreviewKind] = useState<'none' | 'llms' | 'jsonld'>('none');

  // Interactive Value Equation estimator sliders (1-10)
  const [veDream, setVeDream] = useState<number>(8);
  const [veLikelihood, setVeLikelihood] = useState<number>(8);
  const [veTimeDelay, setVeTimeDelay] = useState<number>(3);
  const [veEffort, setVeEffort] = useState<number>(3);
  const [veTouched, setVeTouched] = useState<boolean>(false);

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    setErrorMessage(null);
    setTimeout(() => {
      setStatusMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Load saved studio landings + connected Video Library, Booking Pages, and Elephant Sign catalogs
  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const items = await listStudioLandings();
      setLandings(items);
      if (items.length > 0) {
        setActiveId((prev) => {
          const exists = items.some((i) => i.id === prev);
          if (exists) return prev;
          const flagship = items.find((i) => i.slug === 'rain-northwind-cloud');
          return flagship?.id ?? items[0]!.id;
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load Studio Landing pages.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();

    void api<{ items: VideoCard[] }>('/api/library?limit=30')
      .then((res) => {
        if (Array.isArray(res?.items)) setVideos(res.items);
      })
      .catch(() => {
        // Gracefully fall back to curated Rain showcase films when library is empty or restricted.
      });

    void gtmV2Fetch<SchedulingPoolRecord[]>('/scheduling/pools')
      .then((res) => {
        if (Array.isArray(res)) setPools(res);
      })
      .catch(() => undefined);

    void gtmV2Fetch<unknown>('/sign/envelopes')
      .then((res) => {
        setEnvelopes(extractSignEnvelopes(res));
      })
      .catch(() => {
        setEnvelopes([...FALLBACK_ENVELOPES]);
      });
  }, [loadWorkspace]);

  // Sync draft when activeId or landings list changes
  useEffect(() => {
    const selected = landings.find((l) => l.id === activeId) ?? landings[0] ?? null;
    if (selected) {
      setDraft(selected);
      setDirty(false);
      setExpandedSectionId(null);
      setVeTouched(false);
    }
  }, [activeId, landings]);

  const runCroAudit = useCallback(
    async (target: StudioLandingRecord, syncSliders: boolean) => {
      setCroLoading(true);
      setCroError(null);
      try {
        const res = await gtmV2Fetch<LandingCroAuditResponse>(
          `/landings/${encodeURIComponent(target.id)}/cro-audit`,
          {
            method: 'POST',
            body: {
              draft: target,
              ...(veTouched
                ? {
                    value_equation: {
                      dream_outcome: veDream,
                      perceived_likelihood: veLikelihood,
                      time_delay: veTimeDelay,
                      effort_sacrifice: veEffort,
                    },
                  }
                : {}),
            },
          },
        );
        setCroAudit(res);
        if (syncSliders && !veTouched) {
          setVeDream(res.value_equation.dream_outcome);
          setVeLikelihood(res.value_equation.perceived_likelihood);
          setVeTimeDelay(res.value_equation.time_delay);
          setVeEffort(res.value_equation.effort_sacrifice);
        }
      } catch (err) {
        setCroError(err instanceof Error ? err.message : 'Unable to run CRO audit right now.');
      } finally {
        setCroLoading(false);
      }
    },
    [veDream, veEffort, veLikelihood, veTimeDelay, veTouched],
  );

  // Auto-run CRO & AI-SEO audit when opening the CRO & AI-SEO Audit mode or editing the active draft
  useEffect(() => {
    if (workspaceMode !== 'cro' || !draft) return;
    const timer = setTimeout(() => {
      void runCroAudit(draft, !veTouched);
    }, 220);
    return () => clearTimeout(timer);
  }, [workspaceMode, draft, runCroAudit, veTouched]);

  const liveValueEquation = useMemo(() => {
    const ratio = Number(((veDream * veLikelihood) / (veTimeDelay * veEffort)).toFixed(2));
    const score = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          ((Math.log10(ratio + 0.15) - Math.log10(0.16)) /
            (Math.log10(30.15) - Math.log10(0.16))) *
            100,
        ),
      ),
    );
    const levers = [
      { key: 'Dream Outcome', strength: veDream },
      { key: 'Perceived Likelihood', strength: veLikelihood },
      { key: 'Time Delay', strength: 11 - veTimeDelay },
      { key: 'Effort & Friction', strength: 11 - veEffort },
    ];
    levers.sort((a, b) => a.strength - b.strength);
    return {
      ratio,
      score,
      bindingLabel: levers[0]?.key ?? 'Perceived Likelihood',
    };
  }, [veDream, veEffort, veLikelihood, veTimeDelay]);

  const handleCopyLlmsTxt = useCallback(async () => {
    if (!draft) return;
    try {
      let content = croAudit?.llms_txt;
      if (!content) {
        const pack = await gtmV2Fetch<{ llms_txt: string; json_ld: Record<string, unknown> }>(
          `/landings/${encodeURIComponent(draft.id)}/seo-pack`,
        );
        content = pack.llms_txt;
      }
      await navigator.clipboard.writeText(content);
      setCopiedLlms(true);
      flashStatus(`Copied /p/${draft.slug}/llms.txt dossier`);
      setTimeout(() => setCopiedLlms(false), 1800);
    } catch {
      setErrorMessage('Could not copy /llms.txt to clipboard.');
    }
  }, [croAudit?.llms_txt, draft, flashStatus]);

  const handleCopyJsonLd = useCallback(async () => {
    if (!draft) return;
    try {
      let jsonLd = croAudit?.json_ld;
      if (!jsonLd) {
        const pack = await gtmV2Fetch<{ llms_txt: string; json_ld: Record<string, unknown> }>(
          `/landings/${encodeURIComponent(draft.id)}/seo-pack`,
        );
        jsonLd = pack.json_ld;
      }
      await navigator.clipboard.writeText(JSON.stringify(jsonLd, null, 2));
      setCopiedJsonLd(true);
      flashStatus('Copied Schema.org JSON-LD');
      setTimeout(() => setCopiedJsonLd(false), 1800);
    } catch {
      setErrorMessage('Could not copy JSON-LD to clipboard.');
    }
  }, [croAudit?.json_ld, draft, flashStatus]);

  const patchDraft = useCallback((updater: (prev: StudioLandingRecord) => StudioLandingRecord) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setDirty(true);
  }, []);

  const handleSaveDraft = useCallback(async () => {
    if (!draft) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const updated = await updateStudioLanding(draft.id, {
        slug: draft.slug,
        title: draft.title,
        target_company: draft.target_company,
        target_persona: draft.target_persona,
        theme: draft.theme,
        eyebrow: draft.eyebrow,
        headline: draft.headline,
        subheadline: draft.subheadline,
        cta_primary_label: draft.cta_primary_label,
        cta_primary_href: draft.cta_primary_href,
        metrics: draft.metrics,
        sections: draft.sections,
        embeds: draft.embeds,
        status: draft.status,
      });
      setLandings((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setDraft(updated);
      setDirty(false);
      flashStatus('Changes saved.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }, [draft, flashStatus]);

  const handleTogglePublish = useCallback(async () => {
    if (!draft) return;
    const nextStatus: 'draft' | 'published' = draft.status === 'published' ? 'draft' : 'published';
    setPublishing(true);
    setErrorMessage(null);
    try {
      const updated = await updateStudioLanding(draft.id, {
        slug: draft.slug,
        title: draft.title,
        target_company: draft.target_company,
        target_persona: draft.target_persona,
        theme: draft.theme,
        eyebrow: draft.eyebrow,
        headline: draft.headline,
        subheadline: draft.subheadline,
        cta_primary_label: draft.cta_primary_label,
        cta_primary_href: draft.cta_primary_href,
        metrics: draft.metrics,
        sections: draft.sections,
        embeds: draft.embeds,
        status: nextStatus,
      });
      setLandings((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setDraft(updated);
      setDirty(false);
      flashStatus(
        nextStatus === 'published'
          ? `Published live at /p/${updated.slug}`
          : 'Reverted to draft.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update publish state.');
    } finally {
      setPublishing(false);
    }
  }, [draft, flashStatus]);

  const handleCreateBlank = useCallback(async () => {
    setErrorMessage(null);
    const suffix = String(landings.length + 1);
    try {
      const created = await createStudioLanding({
        slug: `rain-executive-page-${suffix}`,
        title: `Rain Executive Microsite ${suffix}`,
        target_company: 'New Enterprise Account',
        target_persona: 'Executive Sponsor',
        theme: 'bruine_editorial',
        status: 'draft',
      });
      setLandings((prev) => [created, ...prev]);
      setActiveId(created.id);
      setWorkspaceMode('builder');
      setBuilderTab('sections');
      flashStatus(`Created draft /p/${created.slug}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create new page.');
    }
  }, [flashStatus, landings.length]);

  const handleDeleteCurrent = useCallback(async () => {
    if (!draft) return;
    setErrorMessage(null);
    try {
      await deleteStudioLanding(draft.id);
      const remaining = landings.filter((l) => l.id !== draft.id);
      setLandings(remaining);
      setActiveId(remaining[0]?.id ?? '');
      if (remaining.length === 0) setDraft(null);
      flashStatus('Landing page deleted.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not delete landing page.');
    }
  }, [draft, flashStatus, landings]);

  const handleCopyLiveLink = useCallback(
    async (overrideSlug?: string) => {
      const targetSlug = overrideSlug ?? draft?.slug;
      if (!targetSlug) return;
      const url = `${window.location.origin}/p/${targetSlug}`;
      try {
        await navigator.clipboard.writeText(url);
        if (!overrideSlug) {
          setCopiedLink(true);
          setTimeout(() => setCopiedLink(false), 1800);
        } else {
          flashStatus(`Copied link /p/${targetSlug}`);
        }
      } catch {
        setCopiedLink(false);
      }
    },
    [draft, flashStatus],
  );

  const handleExportHtml = useCallback(() => {
    if (!draft) return;
    const html = buildStandaloneHtmlExport(draft);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${draft.slug}.html`;
    anchor.click();
    URL.revokeObjectURL(url);
    flashStatus(`Exported standalone ${draft.slug}.html`);
  }, [draft, flashStatus]);

  const handleApplyPreset = useCallback((preset: PromptPreset) => {
    setGenCompany(preset.targetCompany);
    setGenPersona(preset.targetPersona);
    setGenObjective(preset.objective);
    setGenTone(preset.tone);
    setGenTheme(preset.theme);
  }, []);

  const handleGenerateWithAi = useCallback(async () => {
    if (!genCompany.trim() || !genObjective.trim()) {
      setErrorMessage('Enter a target company and campaign objective first.');
      return;
    }

    setGenerating(true);
    setErrorMessage(null);

    const activeEmbeds = draft?.embeds ?? {
      video_id: 'vid_rain_northwind_arch',
      video_title: 'Northwind Cloud Sovereign AI Architecture Walkthrough',
      booking_slug: 'founders-discovery',
      envelope_token: null,
      envelope_title: null,
      lead_capture_enabled: true,
    };

    try {
      const generated = await generateStudioLanding({
        target_company: genCompany.trim(),
        target_persona: genPersona.trim() || 'Executive Leader',
        objective: genObjective.trim(),
        tone: genTone,
        theme: genTheme,
        video_id: activeEmbeds.video_id,
        video_title: activeEmbeds.video_title,
        booking_slug: activeEmbeds.booking_slug || 'founders-discovery',
        envelope_token: activeEmbeds.envelope_token,
        envelope_title: activeEmbeds.envelope_title,
        lead_capture_enabled: activeEmbeds.lead_capture_enabled,
      });

      setLandings((prev) => [generated, ...prev]);
      setActiveId(generated.id);
      setDraft(generated);
      setDirty(false);
      setWorkspaceMode('builder');
      setBuilderTab('sections');
      flashStatus(`Generated "${generated.title}" via Elephant AI`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to generate landing page right now.',
      );
    } finally {
      setGenerating(false);
    }
  }, [draft, flashStatus, genCompany, genObjective, genPersona, genTheme, genTone]);

  const handleMoveSection = useCallback(
    (index: number, direction: -1 | 1) => {
      patchDraft((prev) => {
        const nextIdx = index + direction;
        if (nextIdx < 0 || nextIdx >= prev.sections.length) return prev;
        const copy = [...prev.sections];
        const current = copy[index]!;
        copy[index] = copy[nextIdx]!;
        copy[nextIdx] = current;
        return { ...prev, sections: copy };
      });
    },
    [patchDraft],
  );

  const handleToggleSection = useCallback(
    (sectionId: string) => {
      patchDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s) =>
          s.id === sectionId ? { ...s, enabled: !s.enabled } : s,
        ),
      }));
    },
    [patchDraft],
  );

  const handleUpdateSectionField = useCallback(
    (sectionId: string, field: 'title' | 'subtitle', value: string) => {
      patchDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s) => (s.id === sectionId ? { ...s, [field]: value } : s)),
      }));
    },
    [patchDraft],
  );

  const handleUpdateSectionItem = useCallback(
    (sectionId: string, itemIdx: number, patch: Partial<StudioLandingSectionItem>) => {
      patchDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s) => {
          if (s.id !== sectionId) return s;
          return {
            ...s,
            items: s.items.map((item, idx) => (idx === itemIdx ? { ...item, ...patch } : item)),
          };
        }),
      }));
    },
    [patchDraft],
  );

  const handleAddSectionItem = useCallback(
    (sectionId: string) => {
      patchDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s) => {
          if (s.id !== sectionId) return s;
          const newItem: StudioLandingSectionItem = {
            ...(s.kind === 'faq' ? {} : { tag: `Item 0${s.items.length + 1}` }),
            heading: s.kind === 'faq' ? 'New executive question?' : 'New proof point',
            body: 'Concise, verifiable detail tailored for this stakeholder group.',
          };
          return {
            ...s,
            items: [...s.items, newItem].slice(0, 6),
          };
        }),
      }));
    },
    [patchDraft],
  );

  const handleRemoveSectionItem = useCallback(
    (sectionId: string, itemIdx: number) => {
      patchDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s) => {
          if (s.id !== sectionId) return s;
          return {
            ...s,
            items: s.items.filter((_, idx) => idx !== itemIdx),
          };
        }),
      }));
    },
    [patchDraft],
  );

  const handleUpdateMetric = useCallback(
    (index: number, patch: Partial<StudioLandingMetric>) => {
      patchDraft((prev) => ({
        ...prev,
        metrics: prev.metrics.map((m, i) => (i === index ? { ...m, ...patch } : m)),
      }));
    },
    [patchDraft],
  );

  const handleAddMetric = useCallback(() => {
    patchDraft((prev) => ({
      ...prev,
      metrics: [
        ...prev.metrics,
        { label: 'New Metric', value: '99%', detail: 'Verified benchmark outcome.' },
      ].slice(0, 4),
    }));
  }, [patchDraft]);

  const handleRemoveMetric = useCallback(
    (index: number) => {
      patchDraft((prev) => ({
        ...prev,
        metrics: prev.metrics.filter((_, i) => i !== index),
      }));
    },
    [patchDraft],
  );

  const handleInlineEdit = useCallback(
    (field: 'eyebrow' | 'headline' | 'subheadline', value: string) => {
      patchDraft((prev) => ({ ...prev, [field]: value }));
    },
    [patchDraft],
  );

  const videoOptions = useMemo<VideoSelectOption[]>(() => {
    const map = new Map<string, VideoSelectOption>();
    for (const v of videos) {
      map.set(v.id, { id: v.id, title: v.title, badge: 'Library' });
    }
    for (const fallback of SHOWCASE_VIDEO_OPTIONS) {
      if (!map.has(fallback.id)) {
        map.set(fallback.id, fallback);
      }
    }
    return [...map.values()];
  }, [videos]);

  const poolOptions = useMemo(() => {
    const map = new Map<string, string>();
    map.set('founders-discovery', 'Founders Discovery (founders-discovery)');
    for (const p of pools) {
      map.set(p.slug, `${p.name} (${p.slug})`);
    }
    return [...map.entries()];
  }, [pools]);

  const publishedCount = useMemo(
    () => landings.filter((l) => l.status === 'published').length,
    [landings],
  );
  const totalViews = useMemo(
    () => landings.reduce((sum, l) => sum + (l.views_count || 0), 0),
    [landings],
  );
  const totalLeads = useMemo(
    () => landings.reduce((sum, l) => sum + (l.leads_count || 0), 0),
    [landings],
  );
  const filteredGallery = useMemo(
    () =>
      landings.filter((l) =>
        galleryFilter === 'all' ? true : l.status === galleryFilter,
      ),
    [galleryFilter, landings],
  );

  const stageWidthClass =
    viewport === 'mobile'
      ? 'max-w-[390px]'
      : viewport === 'tablet'
        ? 'max-w-[768px]'
        : 'max-w-[1440px]';

  if (loading && !draft) {
    return (
      <div className="studio-panel flex min-h-[55vh] items-center justify-center p-10 text-sm text-muted-foreground">
        Loading Rain Landing Page Studio...
      </div>
    );
  }

  if (loadError && !draft) {
    return (
      <div className="studio-panel grid gap-4 p-8 text-heading">
        <h2 className="text-lg font-semibold">Could not load Landing Page Studio</h2>
        <p className="text-sm text-muted-foreground">{loadError}</p>
        <div>
          <Button size="sm" onClick={() => void loadWorkspace()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="amazing-landing-studio"
      className={cn(
        'flex flex-col gap-4 text-foreground',
        fullscreen &&
          'fixed inset-3 z-40 gap-0 overflow-hidden rounded-[10px] border border-border-strong bg-background',
      )}
    >
      {/* ================================================================= */}
      {/* CALM STUDIO HEADER + CONNECTED 4-COLUMN KPI STATS                 */}
      {/* ================================================================= */}
      {!fullscreen ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-heading">
                Landing Page Studio
              </h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                Rain buyer proof rooms with embedded video reels, 5-day booking pools, Elephant
                Sign rooms, and AI-SEO dossiers.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div data-testid="active-model-chip" className="studio-pill">
                <span
                  className="studio-pill-dot"
                  style={{ background: 'var(--studio-green)' }}
                  aria-hidden="true"
                />
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                <span className="whitespace-nowrap">Elephant AI · Ready</span>
              </div>

              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void handleCreateBlank()}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                New Page
              </Button>

              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setWorkspaceMode('builder');
                  setBuilderTab('generate');
                }}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Generate with AI
              </Button>
            </div>
          </div>

          <div className="studio-stats" aria-label="Landing studio metrics">
            <div className="studio-stat">
              <span className="studio-stat-k">Published Rooms</span>
              <span className="studio-stat-v">{publishedCount}</span>
              <span className="studio-stat-d">
                of {landings.length} total buyer proof rooms
              </span>
            </div>
            <div className="studio-stat">
              <span className="studio-stat-k">Total Views</span>
              <span className="studio-stat-v">{totalViews.toLocaleString()}</span>
              <span className="studio-stat-d">Verified room visits</span>
            </div>
            <div className="studio-stat">
              <span className="studio-stat-k">Captured Leads</span>
              <span className="studio-stat-v">{totalLeads.toLocaleString()}</span>
              <span className="studio-stat-d">Synced to Companies &amp; Deals</span>
            </div>
            <div className="studio-stat">
              <span className="studio-stat-k">Active CRO Score</span>
              <span className="studio-stat-v">
                {croAudit
                  ? `${croAudit.overall_score}/100`
                  : draft
                    ? `${draft.sections.filter((s) => s.enabled).length} blocks`
                    : 'Ready'}
              </span>
              <span className="studio-stat-d">
                {croAudit
                  ? `Grade ${croAudit.grade} · ${draft?.target_company ?? 'Active room'}`
                  : draft
                    ? `${draft.target_company} · ${STUDIO_THEMES[draft.theme]?.name ?? draft.theme}`
                    : 'Select a room to audit'}
              </span>
            </div>
          </div>

          {/* ================================================================= */}
          {/* WORKSPACE MODE SEGMENTED SWITCHER + ACTIVE PAGE QUICK CONTROLS    */}
          {/* ================================================================= */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="tablist"
              aria-label="Landing Studio Workspace Modes"
              className="studio-seg"
            >
              {(
                [
                  { id: 'gallery', label: 'Pages Gallery', icon: LayoutGrid },
                  { id: 'builder', label: 'AI Builder', icon: Sparkles },
                  { id: 'cro', label: 'CRO & AI-SEO Audit', icon: Gauge },
                  { id: 'brand', label: 'Brand System', icon: Palette },
                ] as const
              ).map((mode) => {
                const Icon = mode.icon;
                const active = workspaceMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => setWorkspaceMode(mode.id)}
                    className="studio-seg-btn inline-flex items-center gap-1.5"
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>

            {draft ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Select saved landing page"
                  value={activeId}
                  onChange={(e) => setActiveId(e.target.value)}
                  className="h-8 min-w-0 max-w-[230px] rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading focus-visible:border-primary focus-visible:outline-none sm:max-w-[270px]"
                >
                  {landings.map((item) => {
                    const themeName = STUDIO_THEMES[item.theme]?.name ?? item.theme;
                    return (
                      <option key={item.id} value={item.id}>
                        {item.status === 'published' ? '[LIVE] ' : '[DRAFT] '}
                        {item.title} ({themeName})
                      </option>
                    );
                  })}
                </select>

                <button
                  type="button"
                  onClick={() => void handleCopyLiveLink()}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading transition-colors hover:bg-surface-subtle"
                >
                  {copiedLink ? (
                    <>
                      <Check className="size-3.5 text-primary" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className="hidden sm:inline">Copy Link</span>
                    </>
                  )}
                </button>

                <a
                  href={`/p/${encodeURIComponent(draft.slug)}`}
                  target="_blank"
                  rel="noreferrer"
                  title={`/p/${draft.slug}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading transition-colors hover:bg-surface-subtle"
                >
                  <span>Open Live</span>
                  <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                </a>

                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => void handleTogglePublish()}
                  title={
                    draft.status === 'published'
                      ? 'Published live. Click to revert to draft.'
                      : 'Publish this page live'
                  }
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] px-3 text-xs font-medium transition-colors disabled:opacity-60',
                    draft.status === 'published'
                      ? 'border border-success-text/30 bg-success-soft text-success-text hover:bg-success-soft/80'
                      : 'bg-primary text-primary-foreground hover:bg-primary/90',
                  )}
                >
                  {draft.status === 'published' && !publishing ? (
                    <span
                      className="studio-pill-dot"
                      style={{ background: 'var(--studio-green)' }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span>
                    {publishing
                      ? 'Updating...'
                      : draft.status === 'published'
                        ? 'Published'
                        : 'Publish Live'}
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {/* Feedback Banner */}
      {statusMessage || errorMessage ? (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className={cn(
            'flex items-center justify-between rounded-[8px] border px-3.5 py-2 text-xs font-medium',
            errorMessage
              ? 'border-danger/35 bg-danger-soft text-danger'
              : 'border-success-text/30 bg-success-soft text-success-text',
          )}
        >
          <span>{errorMessage ?? statusMessage}</span>
          <button
            type="button"
            onClick={() => {
              setStatusMessage(null);
              setErrorMessage(null);
            }}
            className="font-mono text-[11px] underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* MODE 1: PAGES GALLERY (16:10 HAIRLINE PROOF ROOM CARDS)           */}
      {/* ================================================================= */}
      {!fullscreen && workspaceMode === 'gallery' ? (
        <section aria-label="Rain Showcase Gallery" className="studio-panel overflow-hidden">
          <div className="studio-panel-h">
            <div>
              <h2 className="text-[13.5px] font-semibold text-heading">
                Rain Buyer Proof Rooms ({filteredGallery.length})
              </h2>
              <p className="text-[11.5px] text-muted-foreground">
                Select any buyer proof room to edit sections, embeds, CRO score, or brand system.
              </p>
            </div>
            <div className="studio-seg" role="group" aria-label="Filter gallery by status">
              {(
                [
                  { id: 'all', label: `All (${landings.length})` },
                  { id: 'published', label: `Live (${publishedCount})` },
                  { id: 'draft', label: `Drafts (${landings.length - publishedCount})` },
                ] as const
              ).map((flt) => (
                <button
                  key={flt.id}
                  type="button"
                  data-active={galleryFilter === flt.id ? 'true' : 'false'}
                  onClick={() => setGalleryFilter(flt.id)}
                  className="studio-seg-btn"
                >
                  {flt.label}
                </button>
              ))}
            </div>
          </div>

          {filteredGallery.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
              <p className="text-sm font-semibold text-heading">No proof rooms in this view</p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Create a blank Rain proof room or compose one tailored to an enterprise buyer with
                Elephant AI.
              </p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => void handleCreateBlank()}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Create Blank Page
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setWorkspaceMode('builder');
                    setBuilderTab('generate');
                  }}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  Generate with AI
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredGallery.map((item) => {
                const t = STUDIO_THEMES[item.theme] ?? STUDIO_THEMES.averse_noir;
                const isSelected = item.id === activeId;
                return (
                  <article
                    key={item.id}
                    className={cn(
                      'group flex flex-col overflow-hidden rounded-[10px] border bg-card transition-colors',
                      isSelected
                        ? 'border-primary ring-1 ring-primary/20'
                        : 'border-border hover:border-border-strong',
                    )}
                  >
                    {/* 16:10 Hairline Architectural Preview */}
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(item.id);
                        setWorkspaceMode('builder');
                        setBuilderTab('sections');
                      }}
                      className="relative flex aspect-[16/10] w-full flex-col justify-between overflow-hidden p-4 text-left"
                      style={{ backgroundColor: t.heroBg }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.06em]"
                          style={{
                            borderColor: t.dossierBorder,
                            backgroundColor: t.dossierBg,
                            color: t.heroText,
                          }}
                        >
                          <span
                            className="size-1.5 rounded-full"
                            style={{ backgroundColor: t.ctaBg }}
                            aria-hidden="true"
                          />
                          {t.name}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 font-mono text-[9.5px] font-semibold uppercase"
                          style={
                            item.status === 'published'
                              ? { backgroundColor: t.ctaBg, color: t.ctaText }
                              : {
                                  backgroundColor: t.dossierBg,
                                  color: t.heroMuted,
                                  border: `1px solid ${t.dossierBorder}`,
                                }
                          }
                        >
                          {item.status === 'published' ? 'Live' : 'Draft'}
                        </span>
                      </div>

                      <div className="my-auto space-y-1.5 py-2">
                        <p
                          className="truncate font-mono text-[9.5px] uppercase tracking-[0.12em]"
                          style={{ color: t.heroMuted }}
                        >
                          {item.eyebrow || `${item.target_company} · ${item.target_persona}`}
                        </p>
                        <p
                          className="line-clamp-2 text-[14px] font-semibold leading-snug tracking-[-0.015em]"
                          style={{ color: t.heroText }}
                        >
                          {item.headline || item.title}
                        </p>
                      </div>

                      <div className="grid grid-cols-3 items-end gap-2">
                        {(item.metrics.length > 0
                          ? item.metrics.slice(0, 2)
                          : [
                              { value: '6 Weeks', label: 'Rollout' },
                              { value: 'EU Cloud', label: 'Sovereign' },
                            ]
                        ).map((m, idx) => (
                          <div
                            key={`${item.id}_pm_${idx}`}
                            className="rounded-[5px] border px-2 py-1"
                            style={{
                              backgroundColor: t.dossierBg,
                              borderColor: t.dossierBorder,
                            }}
                          >
                            <p
                              className="truncate font-mono text-[10.5px] font-semibold tabular-nums"
                              style={{ color: t.heroText }}
                            >
                              {m.value}
                            </p>
                            <p
                              className="truncate text-[8.5px]"
                              style={{ color: t.heroMuted }}
                            >
                              {m.label}
                            </p>
                          </div>
                        ))}
                        <div className="flex justify-end">
                          <span
                            className="inline-flex h-6 items-center rounded-[5px] px-2.5 text-[10px] font-semibold"
                            style={{ backgroundColor: t.ctaBg, color: t.ctaText }}
                          >
                            Preview
                          </span>
                        </div>
                      </div>
                    </button>

                    {/* Card Metadata & Hairline Controls */}
                    <div className="flex flex-1 flex-col justify-between gap-3 border-t border-divider bg-card p-3.5">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-semibold text-heading">
                              {item.target_company}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">{item.title}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5 pt-0.5" aria-hidden="true">
                            {t.swatches.slice(0, 3).map((hex, sIdx) => (
                              <span
                                key={`${item.id}_sw_${sIdx}`}
                                className="size-2.5 rounded-full border border-border-strong"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </div>
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
                          <span className="truncate">/p/{item.slug}</span>
                          <span className="inline-flex shrink-0 items-center gap-2 tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Eye className="size-3" aria-hidden="true" />
                              {item.views_count}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Users className="size-3" aria-hidden="true" />
                              {item.leads_count}
                            </span>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 border-t border-divider pt-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveId(item.id);
                              setWorkspaceMode('builder');
                              setBuilderTab('sections');
                            }}
                            className="inline-flex h-7 items-center rounded-[6px] border border-border-strong bg-card px-2.5 text-[11.5px] font-medium text-heading transition-colors hover:bg-surface-subtle"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveId(item.id);
                              setWorkspaceMode('cro');
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-surface-subtle/50 px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-heading"
                          >
                            <Gauge className="size-3" aria-hidden="true" />
                            CRO
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Copy link for ${item.title}`}
                            onClick={() => void handleCopyLiveLink(item.slug)}
                            className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                          >
                            <Copy className="size-3.5" aria-hidden="true" />
                          </button>
                          <a
                            href={`/p/${encodeURIComponent(item.slug)}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${item.title} live`}
                            className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-heading"
                          >
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        /* ================================================================= */
        /* MODES 2, 3, 4: SPLIT-PANE HAIRLINE STUDIO WORKBENCH               */
        /* ================================================================= */
        <div
          className={cn(
            'studio-panel grid min-h-[calc(100dvh-16rem)] min-w-0 flex-1 grid-cols-1 overflow-hidden',
            !fullscreen &&
              'lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)]',
            fullscreen && 'min-h-0 rounded-none border-0',
          )}
        >
          {/* LEFT CONTROL INSPECTOR */}
          {!fullscreen ? (
            <aside className="flex min-h-0 min-w-0 flex-col border-b border-divider bg-surface-side/45 lg:border-b-0 lg:border-r">
              {/* Sub-header for Builder / CRO / Brand modes */}
              {workspaceMode === 'builder' ? (
                <div className="border-b border-divider bg-card px-3 py-2">
                  <div
                    role="tablist"
                    aria-label="Builder inspector panels"
                    className="studio-seg grid w-full grid-cols-3"
                  >
                    {(
                      [
                        { id: 'generate', label: 'AI Generate', icon: Sparkles },
                        { id: 'sections', label: 'Sections', icon: LayoutGrid },
                        { id: 'embeds', label: 'Embeds', icon: Layers },
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = builderTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-active={active ? 'true' : 'false'}
                          onClick={() => setBuilderTab(item.id)}
                          className="studio-seg-btn inline-flex items-center justify-center gap-1"
                        >
                          <Icon className="size-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="studio-panel-h bg-card py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-heading">
                    {workspaceMode === 'cro' ? (
                      <>
                        <Gauge className="size-3.5 text-primary" aria-hidden="true" />
                        CRO &amp; AI-SEO Audit
                      </>
                    ) : (
                      <>
                        <Palette className="size-3.5 text-primary" aria-hidden="true" />
                        Rain Brand System
                      </>
                    )}
                  </span>
                  {draft ? (
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      {STUDIO_THEMES[draft.theme]?.name ?? draft.theme}
                    </span>
                  ) : null}
                </div>
              )}

              {/* Scrollable Inspector Body */}
              <div className="flex-1 overflow-y-auto p-4">
                {/* --------------------------------------------------------- */}
                {/* BUILDER -> AI GENERATE                                    */}
                {/* --------------------------------------------------------- */}
                {workspaceMode === 'builder' && builderTab === 'generate' ? (
                  <div className="grid gap-4">
                    <div>
                      <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        1-Click Rain Enterprise Presets
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-1.5">
                        {PROMPT_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleApplyPreset(preset)}
                            className="rounded-[8px] border border-border bg-card px-2.5 py-2 text-left text-xs transition-colors hover:border-border-strong hover:bg-surface-subtle/50"
                          >
                            <span className="block font-semibold text-heading">{preset.label}</span>
                            <span className="mt-0.5 block font-mono text-[9.5px] text-muted-foreground">
                              {STUDIO_THEMES[preset.theme].name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-1">
                      <label
                        htmlFor="gen-company"
                        className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground"
                      >
                        Target Account
                      </label>
                      <Input
                        id="gen-company"
                        value={genCompany}
                        onChange={(e) => setGenCompany(e.target.value)}
                        placeholder="e.g. Northwind Cloud"
                        className="h-9 text-xs"
                      />
                    </div>

                    <div className="grid gap-1">
                      <label
                        htmlFor="gen-persona"
                        className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground"
                      >
                        Buyer Persona
                      </label>
                      <Input
                        id="gen-persona"
                        value={genPersona}
                        onChange={(e) => setGenPersona(e.target.value)}
                        placeholder="e.g. VP of Platform Engineering"
                        className="h-9 text-xs"
                      />
                    </div>

                    <div className="grid gap-1">
                      <label
                        htmlFor="gen-objective"
                        className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground"
                      >
                        Campaign Objective
                      </label>
                      <textarea
                        id="gen-objective"
                        rows={4}
                        value={genObjective}
                        onChange={(e) => setGenObjective(e.target.value)}
                        className="w-full rounded-[8px] border border-border-strong bg-card px-3 py-2 text-xs leading-relaxed text-foreground focus-visible:border-primary focus-visible:outline-none"
                        placeholder="Describe the offer, measurable proof, and next step..."
                      />
                    </div>

                    <div className="grid gap-1">
                      <label
                        htmlFor="gen-tone"
                        className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground"
                      >
                        Editorial Tone
                      </label>
                      <select
                        id="gen-tone"
                        value={genTone}
                        onChange={(e) => setGenTone(e.target.value)}
                        className="h-9 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs text-foreground focus-visible:border-primary focus-visible:outline-none"
                      >
                        {TONE_OPTIONS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid gap-1.5">
                      <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Initial Rain Theme
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {THEME_KEYS.map((key) => {
                          const t = STUDIO_THEMES[key];
                          const active = genTheme === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setGenTheme(key)}
                              className={cn(
                                'flex items-center gap-2 rounded-[8px] border px-2.5 py-2 text-left text-xs transition-colors',
                                active
                                  ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/15'
                                  : 'border-border bg-card text-heading hover:border-border-strong',
                              )}
                            >
                              <span className="flex shrink-0 -space-x-1" aria-hidden="true">
                                <span
                                  className="size-3.5 rounded-full border border-border-strong"
                                  style={{ backgroundColor: t.swatches[0] }}
                                />
                                <span
                                  className="size-3.5 rounded-full border border-border-strong"
                                  style={{ backgroundColor: t.swatches[2] }}
                                />
                              </span>
                              <span className="truncate font-semibold text-heading">{t.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <Button
                      type="button"
                      disabled={generating}
                      loading={generating}
                      onClick={() => void handleGenerateWithAi()}
                      className="h-10 w-full"
                    >
                      <Sparkles className="size-4" aria-hidden="true" />
                      <span>
                        {generating ? 'Composing Landing Page...' : 'Generate Page with AI'}
                      </span>
                    </Button>

                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Powered by Elephant Cloud AI. Generates complete Rain Enterprise copy,
                      metrics, Reservoir proof, 3-chapter video reels, live 5-day booking, and
                      executive FAQs.
                    </p>
                  </div>
                ) : null}

                {/* --------------------------------------------------------- */}
                {/* BUILDER -> SECTIONS & COPY                                */}
                {/* --------------------------------------------------------- */}
                {workspaceMode === 'builder' && builderTab === 'sections' && draft ? (
                  <div className="grid gap-5">
                    {/* Quick Hero Copy */}
                    <div className="grid gap-3 rounded-[8px] border border-border bg-card p-3.5">
                      <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Hero Narrative
                      </span>
                      <div className="grid gap-1">
                        <label
                          htmlFor="builder-eyebrow"
                          className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground"
                        >
                          Eyebrow Caption
                        </label>
                        <Input
                          id="builder-eyebrow"
                          value={draft.eyebrow}
                          onChange={(e) =>
                            patchDraft((prev) => ({ ...prev, eyebrow: e.target.value }))
                          }
                          className="h-8 font-mono text-xs"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label
                          htmlFor="builder-headline"
                          className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground"
                        >
                          Headline (or edit inline on stage)
                        </label>
                        <textarea
                          id="builder-headline"
                          rows={2}
                          value={draft.headline}
                          onChange={(e) =>
                            patchDraft((prev) => ({ ...prev, headline: e.target.value }))
                          }
                          className="w-full rounded-[6px] border border-border-strong bg-surface-subtle/30 px-2.5 py-1.5 text-xs text-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label
                          htmlFor="builder-subheadline"
                          className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted-foreground"
                        >
                          Subheadline
                        </label>
                        <textarea
                          id="builder-subheadline"
                          rows={2}
                          value={draft.subheadline}
                          onChange={(e) =>
                            patchDraft((prev) => ({ ...prev, subheadline: e.target.value }))
                          }
                          className="w-full rounded-[6px] border border-border-strong bg-surface-subtle/30 px-2.5 py-1.5 text-xs text-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                        />
                      </div>
                    </div>

                    {/* Section Order, Visibility & Inline Item Editor */}
                    <div className="grid gap-2">
                      <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Sections Order &amp; Inline Editor ({draft.sections.length})
                      </span>
                      <div className="grid gap-2">
                        {draft.sections.map((sec: StudioLandingSection, idx: number) => {
                          const isExpanded = expandedSectionId === sec.id;
                          return (
                            <div
                              key={sec.id}
                              className="overflow-hidden rounded-[8px] border border-border bg-card"
                            >
                              <div className="flex items-center gap-2 px-2.5 py-2">
                                <input
                                  type="checkbox"
                                  aria-label={`Show ${sec.title}`}
                                  checked={sec.enabled}
                                  onChange={() => handleToggleSection(sec.id)}
                                  className="size-3.5 accent-primary"
                                />
                                <div className="min-w-0 flex-1">
                                  <input
                                    type="text"
                                    aria-label={`Section title for ${sec.kind}`}
                                    value={sec.title}
                                    onChange={(e) =>
                                      handleUpdateSectionField(sec.id, 'title', e.target.value)
                                    }
                                    className="w-full truncate bg-transparent text-xs font-semibold text-heading outline-none"
                                  />
                                  <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-muted-foreground">
                                    {SECTION_KIND_LABELS[sec.kind] ?? sec.kind.replace('_', ' ')}
                                    {sec.items.length > 0 ? ` · ${sec.items.length} items` : ''}
                                  </span>
                                </div>
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    aria-label={`Edit items for ${sec.title}`}
                                    onClick={() =>
                                      setExpandedSectionId((prev) =>
                                        prev === sec.id ? null : sec.id,
                                      )
                                    }
                                    className="inline-flex size-7 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-surface-subtle hover:text-heading"
                                  >
                                    {isExpanded ? (
                                      <ChevronUp className="size-3.5" aria-hidden="true" />
                                    ) : (
                                      <ChevronDown className="size-3.5" aria-hidden="true" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    aria-label={`Move ${sec.title} up`}
                                    onClick={() => handleMoveSection(idx, -1)}
                                    className="inline-flex size-7 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-surface-subtle hover:text-heading disabled:opacity-30"
                                  >
                                    <ArrowUp className="size-3.5" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === draft.sections.length - 1}
                                    aria-label={`Move ${sec.title} down`}
                                    onClick={() => handleMoveSection(idx, 1)}
                                    className="inline-flex size-7 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-surface-subtle hover:text-heading disabled:opacity-30"
                                  >
                                    <ArrowDown className="size-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>

                              {isExpanded ? (
                                <div className="grid gap-2.5 border-t border-divider bg-surface-subtle/35 p-2.5">
                                  <div className="grid gap-1">
                                    <span className="font-mono text-[9.5px] font-medium uppercase tracking-[0.05em] text-muted-foreground">
                                      Section Subtitle
                                    </span>
                                    <Input
                                      aria-label={`Subtitle for ${sec.title}`}
                                      value={sec.subtitle}
                                      onChange={(e) =>
                                        handleUpdateSectionField(sec.id, 'subtitle', e.target.value)
                                      }
                                      placeholder="Section subtitle..."
                                      className="h-8 text-xs"
                                    />
                                  </div>

                                  {sec.kind !== 'lead_form' ? (
                                    <div className="grid gap-2">
                                      <div className="flex items-center justify-between">
                                        <span className="font-mono text-[9.5px] font-medium uppercase tracking-[0.05em] text-muted-foreground">
                                          Items ({sec.items.length})
                                        </span>
                                        {sec.items.length < 6 ? (
                                          <button
                                            type="button"
                                            onClick={() => handleAddSectionItem(sec.id)}
                                            className="font-mono text-[10.5px] font-medium text-primary hover:underline"
                                          >
                                            + Add item
                                          </button>
                                        ) : null}
                                      </div>
                                      {sec.items.map((item, itemIdx) => (
                                        <div
                                          key={`${sec.id}_edit_${itemIdx}`}
                                          className="grid gap-1.5 rounded-[6px] border border-border bg-card p-2"
                                        >
                                          <div className="flex items-center gap-1.5">
                                            {sec.kind !== 'faq' ? (
                                              <Input
                                                aria-label={`Item ${itemIdx + 1} tag`}
                                                value={item.tag ?? ''}
                                                onChange={(e) =>
                                                  handleUpdateSectionItem(sec.id, itemIdx, {
                                                    tag: e.target.value,
                                                  })
                                                }
                                                placeholder="Tag"
                                                className="h-7 w-24 shrink-0 font-mono text-[10px]"
                                              />
                                            ) : null}
                                            <Input
                                              aria-label={`Item ${itemIdx + 1} heading`}
                                              value={item.heading}
                                              onChange={(e) =>
                                                handleUpdateSectionItem(sec.id, itemIdx, {
                                                  heading: e.target.value,
                                                })
                                              }
                                              placeholder="Heading"
                                              className="h-7 flex-1 text-xs font-medium"
                                            />
                                            <button
                                              type="button"
                                              aria-label={`Remove item ${itemIdx + 1}`}
                                              onClick={() => handleRemoveSectionItem(sec.id, itemIdx)}
                                              className="inline-flex size-7 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                                            >
                                              <Trash2 className="size-3" aria-hidden="true" />
                                            </button>
                                          </div>
                                          <textarea
                                            rows={2}
                                            aria-label={`Item ${itemIdx + 1} body`}
                                            value={item.body}
                                            onChange={(e) =>
                                              handleUpdateSectionItem(sec.id, itemIdx, {
                                                body: e.target.value,
                                              })
                                            }
                                            className="w-full rounded-[5px] border border-border-strong bg-surface-subtle/30 px-2 py-1 text-[11px] leading-relaxed text-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                                          />
                                        </div>
                                      ))}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* --------------------------------------------------------- */}
                {/* BUILDER -> EMBEDS & PROOF                                 */}
                {/* --------------------------------------------------------- */}
                {workspaceMode === 'builder' && builderTab === 'embeds' && draft ? (
                  <div className="grid gap-3.5">
                    {/* Video Library Embed */}
                    <div className="grid gap-2 rounded-[8px] border border-border bg-card p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Film className="size-4 text-primary" aria-hidden="true" />
                          <span className="text-xs font-semibold text-heading">
                            Embedded Proof Video
                          </span>
                        </div>
                        <span className="studio-pill font-mono text-[10px]">
                          {videoOptions.length} Ready
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Pick any published Video Library film or Rain showcase reel to embed in the
                        widescreen 16:9 proof theater.
                      </p>
                      <select
                        aria-label="Choose Video Library video"
                        value={draft.embeds.video_id ?? ''}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          const found = videoOptions.find((v) => v.id === val);
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: {
                              ...prev.embeds,
                              video_id: val,
                              video_title:
                                found?.title ??
                                prev.embeds.video_title ??
                                'Rain Executive Proof Film',
                            },
                            sections: prev.sections.map((s) =>
                              s.kind === 'video_reel' ? { ...s, enabled: true } : s,
                            ),
                          }));
                        }}
                        className="h-9 rounded-[6px] border border-border-strong bg-surface-subtle/30 px-2.5 text-xs text-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                      >
                        <option value="">Rain Built-In Executive Film (/landings/rain.mp4)</option>
                        {videoOptions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.badge ? `[${v.badge}] ` : ''}
                            {v.title}
                          </option>
                        ))}
                      </select>
                      <Input
                        aria-label="Video showcase title"
                        value={draft.embeds.video_title ?? ''}
                        onChange={(e) =>
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: { ...prev.embeds, video_title: e.target.value || null },
                          }))
                        }
                        placeholder="Video showcase headline"
                        className="h-9 text-xs"
                      />
                    </div>

                    {/* Booking Page Embed */}
                    <div className="grid gap-2 rounded-[8px] border border-border bg-card p-3.5">
                      <div className="flex items-center gap-2">
                        <Calendar className="size-4 text-primary" aria-hidden="true" />
                        <span className="text-xs font-semibold text-heading">
                          Live 5-Day Booking Pool
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Connect any Elephant booking pool to render live 5-day weekday slots
                        directly inside the landing page and at /book/:slug.
                      </p>
                      <select
                        aria-label="Choose booking page pool"
                        value={draft.embeds.booking_slug ?? ''}
                        onChange={(e) => {
                          const slug = e.target.value || null;
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: { ...prev.embeds, booking_slug: slug },
                            cta_primary_href: slug ? `/book/${slug}` : prev.cta_primary_href,
                            sections: prev.sections.map((s) =>
                              s.kind === 'booking_embed' ? { ...s, enabled: Boolean(slug) } : s,
                            ),
                          }));
                        }}
                        className="h-9 rounded-[6px] border border-border-strong bg-surface-subtle/30 px-2.5 text-xs text-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                      >
                        <option value="">Disabled (no booking section)</option>
                        {poolOptions.map(([slug, label]) => (
                          <option key={slug} value={slug}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Elephant Sign Room */}
                    <div className="grid gap-2 rounded-[8px] border border-border bg-card p-3.5">
                      <div className="flex items-center gap-2">
                        <FileSignature className="size-4 text-primary" aria-hidden="true" />
                        <span className="text-xs font-semibold text-heading">
                          Elephant Sign Room
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Attach a verified agreement so buyers inspect SHA-256 integrity and sign
                        directly at /esign/:token.
                      </p>
                      <select
                        aria-label="Choose Elephant Sign agreement"
                        value={draft.embeds.envelope_token ?? ''}
                        onChange={(e) => {
                          const token = e.target.value || null;
                          const env = envelopes.find((item) => item.token === token);
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: {
                              ...prev.embeds,
                              envelope_token: token,
                              envelope_title: env?.title ?? prev.embeds.envelope_title,
                            },
                            sections: prev.sections.map((s) =>
                              s.kind === 'docusign_cta' ? { ...s, enabled: Boolean(token) } : s,
                            ),
                          }));
                        }}
                        className="h-9 rounded-[6px] border border-border-strong bg-surface-subtle/30 px-2.5 text-xs text-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                      >
                        <option value="">Disabled (no e-sign room)</option>
                        {envelopes.map((env) => (
                          <option key={env.token} value={env.token}>
                            {env.title}
                          </option>
                        ))}
                      </select>
                      <Input
                        aria-label="Custom envelope token"
                        value={draft.embeds.envelope_token ?? ''}
                        onChange={(e) =>
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: {
                              ...prev.embeds,
                              envelope_token: e.target.value.trim() || null,
                            },
                          }))
                        }
                        placeholder="Envelope token (e.g. rain_northwind_order_demo_2026)"
                        className="h-9 font-mono text-xs"
                      />
                      <Input
                        aria-label="Envelope display title"
                        value={draft.embeds.envelope_title ?? ''}
                        onChange={(e) =>
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: { ...prev.embeds, envelope_title: e.target.value || null },
                          }))
                        }
                        placeholder="Agreement display title"
                        className="h-9 text-xs"
                      />
                    </div>

                    {/* CRM Lead Capture Toggle */}
                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] border border-border bg-card p-3.5">
                      <div className="grid gap-0.5">
                        <span className="text-xs font-semibold text-heading">
                          CRM Lead Capture Form
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          Sync inbound inquiries into Companies, Contacts &amp; Deals
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={draft.embeds.lead_capture_enabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          patchDraft((prev) => ({
                            ...prev,
                            embeds: { ...prev.embeds, lead_capture_enabled: checked },
                            sections: prev.sections.map((s) =>
                              s.kind === 'lead_form' ? { ...s, enabled: checked } : s,
                            ),
                          }));
                        }}
                        className="size-4 accent-primary"
                      />
                    </label>
                  </div>
                ) : null}

                {/* --------------------------------------------------------- */}
                {/* MODE 3: CRO & AI-SEO AUDIT                                */}
                {/* --------------------------------------------------------- */}
                {workspaceMode === 'cro' && draft ? (
                  <div className="grid gap-4" data-testid="cro-seo-inspector">
                    {/* Serene Hairline CRO Score Gauge Card */}
                    <div className="rounded-[8px] border border-border bg-card p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                            7-Dimension CRO Audit
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            /p/{draft.slug}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={croLoading}
                          onClick={() => void runCroAudit(draft, false)}
                          className="h-7 px-2.5 text-[11px]"
                        >
                          <RefreshCw
                            className={cn('size-3', croLoading && 'animate-spin')}
                            aria-hidden="true"
                          />
                          <span>{croLoading ? 'Auditing...' : 'Refresh'}</span>
                        </Button>
                      </div>

                      {croError ? (
                        <p className="mt-3 rounded-[6px] border border-danger/30 bg-danger-soft px-2.5 py-2 text-xs text-danger">
                          {croError}
                        </p>
                      ) : null}

                      {croAudit ? (
                        <div className="mt-3.5 flex items-center gap-4">
                          {/* Pure SVG Circular CRO Gauge */}
                          {(() => {
                            const score = croAudit.overall_score;
                            const r = 34;
                            const circ = 2 * Math.PI * r;
                            const dashOffset =
                              circ * (1 - Math.max(0, Math.min(100, score)) / 100);
                            const strokeVar =
                              score >= 80
                                ? 'var(--studio-green)'
                                : score >= 62
                                  ? 'var(--studio-amber)'
                                  : 'var(--studio-red)';
                            return (
                              <svg
                                viewBox="0 0 88 88"
                                className="size-20 shrink-0"
                                role="img"
                                aria-label={`CRO score ${score} out of 100`}
                              >
                                <circle
                                  cx="44"
                                  cy="44"
                                  r={r}
                                  fill="none"
                                  stroke="var(--divider)"
                                  strokeWidth="6.5"
                                />
                                <circle
                                  cx="44"
                                  cy="44"
                                  r={r}
                                  fill="none"
                                  stroke={strokeVar}
                                  strokeWidth="6.5"
                                  strokeLinecap="round"
                                  strokeDasharray={circ}
                                  strokeDashoffset={dashOffset}
                                  transform="rotate(-90 44 44)"
                                />
                                <text
                                  x="44"
                                  y="43"
                                  textAnchor="middle"
                                  fill="var(--heading)"
                                  fontSize="20"
                                  fontWeight="600"
                                  fontFamily="ui-monospace, monospace"
                                >
                                  {score}
                                </text>
                                <text
                                  x="44"
                                  y="57"
                                  textAnchor="middle"
                                  fill="var(--muted-foreground)"
                                  fontSize="9"
                                  fontWeight="600"
                                  fontFamily="ui-monospace, monospace"
                                >
                                  GRADE {croAudit.grade}
                                </text>
                              </svg>
                            );
                          })()}

                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="studio-pill font-mono text-[10.5px]">
                                <span
                                  className="studio-pill-dot"
                                  style={{ background: 'var(--primary)' }}
                                  aria-hidden="true"
                                />
                                Value {liveValueEquation.ratio}x
                              </span>
                              <span className="studio-pill font-mono text-[10.5px]">
                                <span
                                  className="studio-pill-dot"
                                  style={{
                                    background: croAudit.ai_tells.clean
                                      ? 'var(--studio-green)'
                                      : 'var(--studio-amber)',
                                  }}
                                  aria-hidden="true"
                                />
                                {croAudit.ai_tells.clean
                                  ? '0 AI Tells'
                                  : `${croAudit.ai_tells.total_count} AI Tells`}
                              </span>
                            </div>
                            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                              {croAudit.overall_score >= 84
                                ? 'Publication-ready conversion hierarchy and structured proof.'
                                : 'Apply the prioritized quick wins below to lift executive conversion.'}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 py-4 text-center font-mono text-xs text-muted-foreground">
                          Running 7-dimension CRO audit...
                        </div>
                      )}
                    </div>

                    {/* 7 Dimension Bars */}
                    {croAudit ? (
                      <div className="grid gap-2.5 rounded-[8px] border border-border bg-card p-3.5">
                        <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                          7 CRO Dimensions
                        </p>
                        <div className="grid gap-2.5">
                          {croAudit.dimensions.map((dim) => {
                            const barColor =
                              dim.score >= 82
                                ? 'var(--studio-green)'
                                : dim.score >= 64
                                  ? 'var(--studio-amber)'
                                  : 'var(--studio-red)';
                            return (
                              <div key={dim.id} className="grid gap-1">
                                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                                  <span className="truncate font-medium text-heading">
                                    {dim.label}
                                  </span>
                                  <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-heading">
                                    {dim.score}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-divider">
                                  <div
                                    className="h-full rounded-full transition-all duration-300"
                                    style={{
                                      width: `${Math.max(4, Math.min(100, dim.score))}%`,
                                      backgroundColor: barColor,
                                    }}
                                  />
                                </div>
                                <p className="text-[10.5px] leading-snug text-muted-foreground">
                                  {dim.summary}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* Seven Sweeps + Structural AI-Tell Scan */}
                    {croAudit ? (
                      <div className="grid gap-3 rounded-[8px] border border-border bg-card p-3.5">
                        <div>
                          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                            Seven Sweeps Copy Pass
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {croAudit.seven_sweeps.map((sw) => (
                              <span
                                key={sw.id}
                                title={sw.note}
                                className="studio-pill font-mono text-[10px]"
                              >
                                <span
                                  className="studio-pill-dot"
                                  style={{
                                    background: sw.passed
                                      ? 'var(--studio-green)'
                                      : 'var(--studio-amber)',
                                  }}
                                  aria-hidden="true"
                                />
                                <span>{sw.label}</span>
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="border-t border-divider pt-3">
                          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                            Structural AI-Tell Scan
                          </p>
                          {croAudit.ai_tells.clean ? (
                            <div className="mt-2 flex items-center gap-2 rounded-[6px] border border-success-text/25 bg-success-soft px-2.5 py-2 text-[11px] font-medium text-success-text">
                              <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                              <span>Clean editorial copy. Zero structural AI tells detected.</span>
                            </div>
                          ) : (
                            <div className="mt-2 grid gap-1.5">
                              <div className="flex flex-wrap gap-1.5">
                                {croAudit.ai_tells.findings.map((finding) => (
                                  <span
                                    key={finding.kind}
                                    title={finding.suggestion}
                                    className="studio-pill font-mono text-[10px] text-warning-text"
                                  >
                                    <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                                    <span>
                                      {finding.label} ({finding.count})
                                    </span>
                                  </span>
                                ))}
                              </div>
                              {croAudit.ai_tells.findings.slice(0, 2).map((finding) => (
                                <p
                                  key={`${finding.kind}-tip`}
                                  className="text-[10.5px] leading-snug text-muted-foreground"
                                >
                                  <strong className="text-heading">{finding.label}:</strong>{' '}
                                  {finding.suggestion}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : null}

                    {/* Interactive Value Equation Sliders */}
                    <div className="grid gap-3 rounded-[8px] border border-border bg-card p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                            Value Equation Estimator
                          </p>
                          <p className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                            ({veDream} x {veLikelihood}) / ({veTimeDelay} x {veEffort}) ={' '}
                            <strong className="text-heading">{liveValueEquation.ratio}x</strong>
                          </p>
                        </div>
                        <span className="studio-pill font-mono text-xs font-semibold tabular-nums">
                          {liveValueEquation.score}/100
                        </span>
                      </div>

                      <div className="grid gap-2.5">
                        {(
                          [
                            {
                              id: 've-dream',
                              label: 'Dream Outcome (higher is better)',
                              val: veDream,
                              set: setVeDream,
                            },
                            {
                              id: 've-likelihood',
                              label: 'Perceived Likelihood (higher is better)',
                              val: veLikelihood,
                              set: setVeLikelihood,
                            },
                            {
                              id: 've-time',
                              label: 'Time Delay (lower is better)',
                              val: veTimeDelay,
                              set: setVeTimeDelay,
                            },
                            {
                              id: 've-effort',
                              label: 'Effort & Friction (lower is better)',
                              val: veEffort,
                              set: setVeEffort,
                            },
                          ] as const
                        ).map((slider) => (
                          <div key={slider.id} className="grid gap-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <label htmlFor={slider.id} className="font-medium text-heading">
                                {slider.label}
                              </label>
                              <span className="font-mono text-[11px] font-semibold tabular-nums text-heading">
                                {slider.val}/10
                              </span>
                            </div>
                            <input
                              id={slider.id}
                              type="range"
                              min={1}
                              max={10}
                              step={1}
                              value={slider.val}
                              onChange={(e) => {
                                slider.set(Number(e.target.value));
                                setVeTouched(true);
                              }}
                              className="h-1.5 w-full cursor-pointer accent-primary"
                            />
                          </div>
                        ))}
                      </div>

                      <p className="rounded-[6px] border border-border bg-surface-subtle/40 px-2.5 py-1.5 text-[10.5px] leading-snug text-muted-foreground">
                        <strong className="text-heading">Binding Lever:</strong>{' '}
                        {liveValueEquation.bindingLabel}
                      </p>
                    </div>

                    {/* Prioritized Quick Wins & High-Impact Fixes */}
                    {croAudit ? (
                      <div className="grid gap-2.5 rounded-[8px] border border-border bg-card p-3.5">
                        <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                          Prioritized Quick Wins ({croAudit.quick_wins.length})
                        </p>
                        <div className="grid gap-2">
                          {croAudit.quick_wins.map((win, idx) => (
                            <div
                              key={`qw_${idx}`}
                              className="rounded-[6px] border border-border bg-surface-subtle/35 p-2.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs font-semibold text-heading">{win.title}</p>
                                <span className="studio-pill shrink-0 font-mono text-[9.5px] uppercase">
                                  {win.effort}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                                {win.detail}
                              </p>
                            </div>
                          ))}
                        </div>

                        {croAudit.high_impact_fixes.length > 0 ? (
                          <div className="border-t border-divider pt-2.5">
                            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                              High-Impact Fixes ({croAudit.high_impact_fixes.length})
                            </p>
                            <div className="mt-2 grid gap-2">
                              {croAudit.high_impact_fixes.slice(0, 3).map((fix, idx) => (
                                <div
                                  key={`hif_${idx}`}
                                  className="rounded-[6px] border border-border bg-surface-subtle/35 p-2.5"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <p className="text-xs font-semibold text-heading">
                                      {fix.title}
                                    </p>
                                    <span className="studio-pill shrink-0 font-mono text-[9.5px] uppercase text-warning-text">
                                      {fix.impact}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                                    {fix.detail}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* AI-SEO Pack: /llms.txt + JSON-LD */}
                    <div className="grid gap-2.5 rounded-[8px] border border-border bg-card p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                          AI-SEO &amp; Structured Data
                        </p>
                        <a
                          href={`/p/${encodeURIComponent(draft.slug)}/llms.txt`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium text-primary hover:underline"
                        >
                          <span>Open /llms.txt</span>
                          <ExternalLink className="size-2.5" aria-hidden="true" />
                        </a>
                      </div>

                      <div className="grid grid-cols-1 gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void handleCopyLlmsTxt()}
                          className="w-full"
                        >
                          {copiedLlms ? (
                            <>
                              <Check className="size-3.5" aria-hidden="true" />
                              <span>Copied /p/{draft.slug}/llms.txt</span>
                            </>
                          ) : (
                            <>
                              <FileCode2 className="size-3.5" aria-hidden="true" />
                              <span className="truncate">Copy /p/{draft.slug}/llms.txt</span>
                            </>
                          )}
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleCopyJsonLd()}
                          className="w-full"
                        >
                          {copiedJsonLd ? (
                            <>
                              <Check className="size-3.5" aria-hidden="true" />
                              <span>Copied JSON-LD Schema</span>
                            </>
                          ) : (
                            <>
                              <Code2 className="size-3.5" aria-hidden="true" />
                              <span>Copy JSON-LD (Org + Product + FAQ)</span>
                            </>
                          )}
                        </Button>
                      </div>

                      <div className="flex items-center gap-2 pt-0.5 font-mono text-[10.5px]">
                        <button
                          type="button"
                          onClick={() =>
                            setSeoPreviewKind((k) => (k === 'llms' ? 'none' : 'llms'))
                          }
                          className="text-muted-foreground underline hover:text-heading"
                        >
                          {seoPreviewKind === 'llms' ? 'Hide' : 'Preview'} llms.txt
                        </button>
                        <span className="text-border-strong">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSeoPreviewKind((k) => (k === 'jsonld' ? 'none' : 'jsonld'))
                          }
                          className="text-muted-foreground underline hover:text-heading"
                        >
                          {seoPreviewKind === 'jsonld' ? 'Hide' : 'Preview'} JSON-LD
                        </button>
                      </div>

                      {seoPreviewKind !== 'none' && croAudit ? (
                        <pre className="max-h-48 overflow-auto rounded-[6px] border border-border bg-surface-side/70 p-2.5 font-mono text-[10.5px] leading-relaxed text-foreground">
                          {seoPreviewKind === 'llms'
                            ? (croAudit.llms_txt ?? '')
                            : JSON.stringify(croAudit.json_ld ?? {}, null, 2)}
                        </pre>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {/* --------------------------------------------------------- */}
                {/* MODE 4: BRAND SYSTEM (THEMES, IDENTITY, PROOF METRICS)    */}
                {/* --------------------------------------------------------- */}
                {workspaceMode === 'brand' && draft ? (
                  <div className="grid gap-5">
                    {/* 4 Visual Theme Swatch Cards */}
                    <div className="grid gap-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                          Rain Soul Editorial Theme
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {STUDIO_THEMES[draft.theme]?.editorialMode}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {THEME_KEYS.map((themeKey) => {
                          const t = STUDIO_THEMES[themeKey];
                          const selected = draft.theme === themeKey;
                          return (
                            <button
                              key={themeKey}
                              type="button"
                              onClick={() =>
                                patchDraft((prev) => ({ ...prev, theme: themeKey }))
                              }
                              className={cn(
                                'group overflow-hidden rounded-[8px] border text-left transition-colors',
                                selected
                                  ? 'border-primary ring-1 ring-primary/25'
                                  : 'border-border hover:border-border-strong',
                              )}
                            >
                              {/* Miniature Architectural Theme Preview */}
                              <div
                                className="relative flex h-16 flex-col justify-between overflow-hidden p-2.5"
                                style={{ backgroundColor: t.heroBg }}
                              >
                                {themeKey === 'pousse_daylight' ? (
                                  <span
                                    className="absolute inset-x-0 top-0 h-1"
                                    style={{ backgroundColor: t.ctaBg }}
                                    aria-hidden="true"
                                  />
                                ) : null}
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-1">
                                    <span
                                      className="h-2 w-0.5 rounded-full"
                                      style={{ backgroundColor: t.heroText, opacity: 0.9 }}
                                    />
                                    <span
                                      className="h-2.5 w-0.5 rounded-full"
                                      style={{ backgroundColor: t.heroText, opacity: 0.9 }}
                                    />
                                    <span
                                      className="size-1 rounded-full"
                                      style={{ backgroundColor: t.swatches[2] }}
                                    />
                                  </div>
                                  <span
                                    className="h-2 w-5 rounded-full"
                                    style={{ backgroundColor: t.ctaBg }}
                                  />
                                </div>

                                <div className="grid grid-cols-3 items-end gap-1.5">
                                  <div className="col-span-2 grid gap-1">
                                    <span
                                      className="h-1.5 w-full rounded-sm"
                                      style={{ backgroundColor: t.heroText }}
                                    />
                                    <span
                                      className="h-1 w-3/4 rounded-sm"
                                      style={{ backgroundColor: t.heroMuted, opacity: 0.7 }}
                                    />
                                  </div>
                                  <div
                                    className="h-5 rounded-[4px] border"
                                    style={{
                                      backgroundColor: t.dossierBg,
                                      borderColor: t.dossierBorder,
                                    }}
                                  />
                                </div>
                              </div>

                              {/* Palette Swatch Bar + Name */}
                              <div className="border-t border-divider bg-card px-2.5 py-2">
                                <div className="flex items-center justify-between gap-1">
                                  <p className="text-xs font-semibold text-heading">{t.name}</p>
                                  <div className="flex items-center gap-0.5" aria-hidden="true">
                                    {t.swatches.map((hex, sIdx) => (
                                      <span
                                        key={`${themeKey}_sw_${sIdx}`}
                                        className="size-2.5 rounded-full border border-border-strong"
                                        style={{ backgroundColor: hex }}
                                      />
                                    ))}
                                  </div>
                                </div>
                                <p className="mt-0.5 truncate font-mono text-[9.5px] uppercase tracking-[0.04em] text-muted-foreground">
                                  {t.editorialMode}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Slug + Title + CTA */}
                    <div className="grid gap-3 rounded-[8px] border border-border bg-card p-3.5">
                      <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Room Route &amp; CTA
                      </span>
                      <div className="grid gap-1">
                        <label
                          htmlFor="edit-slug"
                          className="font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground"
                        >
                          Public URL Slug (/p/...)
                        </label>
                        <Input
                          id="edit-slug"
                          value={draft.slug}
                          onChange={(e) =>
                            patchDraft((prev) => ({
                              ...prev,
                              slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                            }))
                          }
                          className="h-8 font-mono text-xs"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label
                          htmlFor="edit-title"
                          className="font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground"
                        >
                          Internal Page Title
                        </label>
                        <Input
                          id="edit-title"
                          value={draft.title}
                          onChange={(e) =>
                            patchDraft((prev) => ({ ...prev, title: e.target.value }))
                          }
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="grid gap-1">
                          <label
                            htmlFor="edit-cta-label"
                            className="font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground"
                          >
                            Primary CTA
                          </label>
                          <Input
                            id="edit-cta-label"
                            value={draft.cta_primary_label}
                            onChange={(e) =>
                              patchDraft((prev) => ({
                                ...prev,
                                cta_primary_label: e.target.value,
                              }))
                            }
                            className="h-8 text-xs"
                          />
                        </div>
                        <div className="grid gap-1">
                          <label
                            htmlFor="edit-cta-href"
                            className="font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground"
                          >
                            CTA Link
                          </label>
                          <Input
                            id="edit-cta-href"
                            value={draft.cta_primary_href}
                            onChange={(e) =>
                              patchDraft((prev) => ({
                                ...prev,
                                cta_primary_href: e.target.value,
                              }))
                            }
                            className="h-8 font-mono text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Proof Metrics Editor */}
                    <div className="grid gap-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                          Proof Metrics ({draft.metrics.length})
                        </span>
                        {draft.metrics.length < 4 ? (
                          <button
                            type="button"
                            onClick={handleAddMetric}
                            className="font-mono text-[11px] font-medium text-primary hover:underline"
                          >
                            + Add metric
                          </button>
                        ) : null}
                      </div>
                      {draft.metrics.map((metric, idx) => (
                        <div
                          key={`metric_edit_${idx}`}
                          className="grid gap-1.5 rounded-[8px] border border-border bg-card p-2.5"
                        >
                          <div className="grid grid-cols-[90px_1fr_auto] gap-1.5">
                            <Input
                              aria-label={`Metric ${idx + 1} value`}
                              value={metric.value}
                              onChange={(e) => handleUpdateMetric(idx, { value: e.target.value })}
                              placeholder="6 Weeks"
                              className="h-8 font-mono text-xs font-semibold"
                            />
                            <Input
                              aria-label={`Metric ${idx + 1} label`}
                              value={metric.label}
                              onChange={(e) => handleUpdateMetric(idx, { label: e.target.value })}
                              placeholder="Label"
                              className="h-8 text-xs"
                            />
                            <button
                              type="button"
                              aria-label={`Remove metric ${idx + 1}`}
                              onClick={() => handleRemoveMetric(idx)}
                              className="inline-flex size-8 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </button>
                          </div>
                          <Input
                            aria-label={`Metric ${idx + 1} detail`}
                            value={metric.detail}
                            onChange={(e) => handleUpdateMetric(idx, { detail: e.target.value })}
                            placeholder="Detail sentence"
                            className="h-8 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Inspector Footer Actions */}
              {draft ? (
                <div className="flex items-center justify-between gap-2 border-t border-divider bg-card px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => void handleDeleteCurrent()}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving || !dirty}
                    loading={saving}
                    onClick={() => void handleSaveDraft()}
                  >
                    <Save className="size-3.5" aria-hidden="true" />
                    <span>{saving ? 'Saving...' : dirty ? 'Save Changes' : 'Saved'}</span>
                  </Button>
                </div>
              ) : null}
            </aside>
          ) : null}

          {/* ================================================================= */}
          {/* RIGHT LIVE INTERACTIVE STAGE                                      */}
          {/* ================================================================= */}
          <section
            aria-label="Live interactive landing page stage"
            className="flex min-h-0 min-w-0 flex-col bg-surface-subtle/45"
          >
            {/* Slim Hairline Preview Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-divider bg-card px-3 py-1.5 text-xs">
              <div
                role="group"
                aria-label="Preview viewport width"
                className="studio-seg"
              >
                {(
                  [
                    { id: 'desktop', label: 'Desktop', title: 'Desktop (1440px)', icon: Monitor },
                    { id: 'tablet', label: 'Tablet', title: 'Tablet (768px)', icon: Tablet },
                    { id: 'mobile', label: 'Mobile', title: 'Mobile (390px)', icon: Smartphone },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = viewport === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.title}
                      aria-pressed={active}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => setViewport(item.id)}
                      className="studio-seg-btn inline-flex items-center gap-1"
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="hidden xl:inline">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {draft ? (
                  <div
                    className="studio-pill font-mono text-[11px] tabular-nums"
                    title="Click any hero text on stage to edit inline"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Eye className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <strong className="text-heading">{draft.views_count}</strong>
                      <span className="hidden xl:inline text-muted-foreground">views</span>
                    </span>
                    <span className="text-border-strong" aria-hidden="true">
                      /
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <strong className="text-heading">{draft.leads_count}</strong>
                      <span className="hidden xl:inline text-muted-foreground">leads</span>
                    </span>
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={!draft}
                  onClick={handleExportHtml}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading transition-colors hover:bg-surface-subtle disabled:opacity-50"
                >
                  <Download className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="hidden sm:inline">Export HTML</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFullscreen((f) => !f)}
                  aria-label={fullscreen ? 'Exit fullscreen preview' : 'Fullscreen preview'}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading transition-colors hover:bg-surface-subtle"
                >
                  {fullscreen ? (
                    <Minimize2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{fullscreen ? 'Exit' : 'Fullscreen'}</span>
                </button>
              </div>
            </div>

            {/* Scrollable Responsive Stage Container */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4">
              {draft ? (
                <div
                  className={cn(
                    'mx-auto w-full overflow-hidden rounded-[10px] border border-border bg-card transition-[max-width] duration-300',
                    stageWidthClass,
                  )}
                >
                  <StudioLandingRenderer
                    landing={draft}
                    mode="studio"
                    editable
                    viewport={viewport}
                    onInlineEdit={handleInlineEdit}
                  />
                </div>
              ) : (
                <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-[10px] border border-border bg-card p-10 text-center">
                  <p className="text-base font-semibold text-heading">No landing pages yet</p>
                  <p className="text-xs text-muted-foreground">
                    Generate your first Rain executive landing page with Elephant AI.
                  </p>
                  <Button size="sm" onClick={() => void handleCreateBlank()}>
                    <Plus className="size-4" aria-hidden="true" />
                    <span>Create First Page</span>
                  </Button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
