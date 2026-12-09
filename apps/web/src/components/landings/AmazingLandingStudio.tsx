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

type InspectorTab = 'generate' | 'design' | 'embeds' | 'cro';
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

  const [tab, setTab] = useState<InspectorTab>('design');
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

  // Auto-run CRO & AI-SEO audit when opening the CRO & SEO tab or editing the active draft
  useEffect(() => {
    if (tab !== 'cro' || !draft) return;
    const timer = setTimeout(() => {
      void runCroAudit(draft, !veTouched);
    }, 220);
    return () => clearTimeout(timer);
  }, [tab, draft, runCroAudit, veTouched]);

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
      setTab('design');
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

  const handleCopyLiveLink = useCallback(async () => {
    if (!draft) return;
    const url = `${window.location.origin}/p/${draft.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setCopiedLink(false);
    }
  }, [draft]);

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
      setTab('design');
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

  const stageWidthClass =
    viewport === 'mobile'
      ? 'max-w-[390px]'
      : viewport === 'tablet'
        ? 'max-w-[768px]'
        : 'max-w-[1440px]';

  if (loading && !draft) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center rounded-2xl border border-[#CCD5D0] bg-[#FFFFFF] p-10 text-sm text-[#5B6B70]">
        Loading Rain Landing Page Studio...
      </div>
    );
  }

  if (loadError && !draft) {
    return (
      <div className="grid gap-4 rounded-2xl border border-[#CCD5D0] bg-[#FFFFFF] p-8 text-[#16232A]">
        <h2 className="font-display text-xl font-bold">Could not load Landing Page Studio</h2>
        <p className="text-sm text-[#5B6B70]">{loadError}</p>
        <div>
          <Button onClick={() => void loadWorkspace()}>Retry</Button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="amazing-landing-studio"
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA] text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]',
        fullscreen ? 'fixed inset-3 z-40 shadow-2xl' : 'min-h-[calc(100dvh-8.5rem)]',
      )}
    >
      {/* ================================================================= */}
      {/* TOP STUDIO BAR (SINGLE COMPACT ROW)                               */}
      {/* ================================================================= */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CCD5D0] bg-[#FFFFFF] px-3.5 py-2 lg:flex-nowrap dark:border-[#2A3E48] dark:bg-[#16232A]">
        {/* Left: Brand Icon + Saved Page Selector + New */}
        <div className="flex min-w-0 items-center gap-2">
          <img
            src="/brand/elephant-mark.svg"
            alt="Elephant Studio"
            className="size-7 shrink-0 rounded-lg bg-[#16232A] p-1"
          />

          <select
            aria-label="Select saved landing page"
            value={activeId}
            onChange={(e) => setActiveId(e.target.value)}
            className="h-8 min-w-0 max-w-[230px] rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/70 px-2.5 text-xs font-semibold text-[#16232A] focus-visible:outline-2 focus-visible:outline-[#16232A] sm:max-w-[290px] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#FFFFFF]"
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
            onClick={() => void handleCreateBlank()}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs font-semibold text-[#16232A] transition-colors hover:border-[#16232A] hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New</span>
          </button>
        </div>

        {/* Right: Calm AI Status Pill + Copy Link + Open Live + Publish Toggle */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2 lg:flex-nowrap">
          <div
            data-testid="active-model-chip"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#CCD5D0] bg-[#E9EEEA]/60 px-2.5 text-xs font-medium text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
          >
            <span
              className="inline-block size-2 shrink-0 rounded-full bg-[#C7DF4E]"
              aria-hidden="true"
            />
            <Sparkles className="size-3.5 shrink-0 text-[#16232A] dark:text-[#C7DF4E]" aria-hidden="true" />
            <span className="whitespace-nowrap">Elephant AI · Ready</span>
          </div>

          {draft ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopyLiveLink()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs font-medium text-[#16232A] transition-colors hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
              >
                {copiedLink ? (
                  <>
                    <Check className="size-3.5 text-[#16232A] dark:text-[#C7DF4E]" aria-hidden="true" />
                    <span className="whitespace-nowrap">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span className="hidden whitespace-nowrap sm:inline">Copy Link</span>
                  </>
                )}
              </button>

              <a
                href={`/p/${encodeURIComponent(draft.slug)}`}
                target="_blank"
                rel="noreferrer"
                title={`/p/${draft.slug}`}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs font-medium text-[#16232A] transition-colors hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
              >
                <span className="whitespace-nowrap">Open Live</span>
                <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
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
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-opacity hover:opacity-90 disabled:opacity-60',
                  draft.status === 'published'
                    ? 'bg-[#16232A] text-[#C7DF4E]'
                    : 'bg-[#C7DF4E] text-[#16232A]',
                )}
              >
                {draft.status === 'published' && !publishing ? (
                  <span className="size-1.5 rounded-full bg-[#C7DF4E]" aria-hidden="true" />
                ) : null}
                <span className="whitespace-nowrap">
                  {publishing
                    ? 'Updating...'
                    : draft.status === 'published'
                      ? 'Published'
                      : 'Publish Live'}
                </span>
              </button>
            </>
          ) : null}
        </div>
      </header>

      {/* ================================================================= */}
      {/* 1-CLICK RAIN SHOWCASE GALLERY STRIP                               */}
      {/* ================================================================= */}
      {!fullscreen && landings.length > 0 ? (
        <div
          aria-label="Rain Showcase Gallery Switcher"
          className="flex items-center gap-2 overflow-x-auto border-b border-[#CCD5D0] bg-[#F4F7F5] px-3.5 py-2 dark:border-[#2A3E48] dark:bg-[#111D23]"
        >
          <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#5B6B70]">
            Showcase ({landings.length})
          </span>
          <div className="flex items-center gap-1.5">
            {landings.map((item) => {
              const t = STUDIO_THEMES[item.theme] ?? STUDIO_THEMES.averse_noir;
              const isSelected = item.id === activeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveId(item.id)}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-all',
                    isSelected
                      ? 'border-[#16232A] bg-[#16232A] text-[#FFFFFF] shadow-sm dark:border-[#C7DF4E]'
                      : 'border-[#CCD5D0] bg-[#FFFFFF] text-[#16232A] hover:border-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]',
                  )}
                >
                  {/* Theme Duo Swatch */}
                  <span
                    className="inline-flex h-4 w-6 shrink-0 overflow-hidden rounded border border-black/15"
                    aria-hidden="true"
                  >
                    <span className="w-1/2" style={{ backgroundColor: t.heroBg }} />
                    <span className="w-1/2" style={{ backgroundColor: t.swatches[2] }} />
                  </span>
                  <span className="max-w-[140px] truncate text-xs font-semibold">
                    {item.target_company}
                  </span>
                  <span
                    className={cn(
                      'hidden font-mono text-[9px] uppercase tracking-wider sm:inline',
                      isSelected ? 'text-[#A8B7BC]' : 'text-[#5B6B70]',
                    )}
                  >
                    {t.name}
                  </span>
                  <span
                    className={cn(
                      'rounded-[4px] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                      item.status === 'published'
                        ? 'bg-[#C7DF4E] text-[#16232A]'
                        : isSelected
                          ? 'bg-white/15 text-[#E9EEEA]'
                          : 'bg-[#E9EEEA] text-[#5B6B70]',
                    )}
                  >
                    {item.status === 'published' ? 'LIVE' : 'DRAFT'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Feedback Banner */}
      {statusMessage || errorMessage ? (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className={cn(
            'flex items-center justify-between border-b px-4 py-2 text-xs font-medium',
            errorMessage
              ? 'border-[#FF9A62] bg-[#FFE5D5] text-[#16232A]'
              : 'border-[#C7DF4E] bg-[#16232A] text-[#C7DF4E]',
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
      {/* SPLIT-PANE STUDIO BODY                                            */}
      {/* ================================================================= */}
      <div
        className={cn(
          'grid min-h-0 min-w-0 flex-1 grid-cols-1',
          !fullscreen && 'lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)]',
        )}
      >
        {/* LEFT CONTROL INSPECTOR */}
        {!fullscreen ? (
          <aside className="flex min-h-0 min-w-0 flex-col border-b border-[#CCD5D0] bg-[#FFFFFF] lg:border-b-0 lg:border-r dark:border-[#2A3E48] dark:bg-[#16232A]">
            {/* Inspector Tabs */}
            <div
              role="tablist"
              aria-label="Landing Studio Inspector Tabs"
              className="grid grid-cols-4 gap-1 border-b border-[#CCD5D0] bg-[#E9EEEA]/60 p-1.5 dark:border-[#2A3E48] dark:bg-[#0E171C]"
            >
              {(
                [
                  { id: 'design', label: 'Design', icon: Palette },
                  { id: 'generate', label: 'Generate', icon: Sparkles },
                  { id: 'embeds', label: 'Embeds', icon: Layers },
                  { id: 'cro', label: 'CRO & SEO', icon: Gauge },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-[11px] font-semibold transition-colors',
                      active
                        ? 'bg-[#16232A] text-[#FFFFFF] dark:bg-[#C7DF4E] dark:text-[#16232A]'
                        : 'text-[#5B6B70] hover:text-[#16232A] dark:text-[#9FB0B5]',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Scrollable Inspector Body */}
            <div className="flex-1 overflow-y-auto p-4">
              {/* --------------------------------------------------------- */}
              {/* TAB 1: GENERATE                                           */}
              {/* --------------------------------------------------------- */}
              {tab === 'generate' ? (
                <div className="grid gap-4">
                  <div>
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                      1-Click Rain Enterprise Presets
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {PROMPT_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleApplyPreset(preset)}
                          className="rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/50 px-2.5 py-2 text-left text-xs font-medium text-[#16232A] transition-colors hover:border-[#16232A] hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                        >
                          <span className="block font-semibold">{preset.label}</span>
                          <span className="mt-0.5 block font-mono text-[9px] text-[#5B6B70]">
                            {STUDIO_THEMES[preset.theme].name}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-1">
                    <label
                      htmlFor="gen-company"
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                    >
                      Target Account
                    </label>
                    <Input
                      id="gen-company"
                      value={genCompany}
                      onChange={(e) => setGenCompany(e.target.value)}
                      placeholder="e.g. Northwind Cloud"
                      className="h-9 rounded-lg text-xs"
                    />
                  </div>

                  <div className="grid gap-1">
                    <label
                      htmlFor="gen-persona"
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                    >
                      Buyer Persona
                    </label>
                    <Input
                      id="gen-persona"
                      value={genPersona}
                      onChange={(e) => setGenPersona(e.target.value)}
                      placeholder="e.g. VP of Platform Engineering"
                      className="h-9 rounded-lg text-xs"
                    />
                  </div>

                  <div className="grid gap-1">
                    <label
                      htmlFor="gen-objective"
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                    >
                      Campaign Objective
                    </label>
                    <textarea
                      id="gen-objective"
                      rows={4}
                      value={genObjective}
                      onChange={(e) => setGenObjective(e.target.value)}
                      className="w-full rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 py-2 text-xs leading-relaxed text-[#16232A] focus-visible:outline-2 focus-visible:outline-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                      placeholder="Describe the offer, measurable proof, and next step..."
                    />
                  </div>

                  <div className="grid gap-1">
                    <label
                      htmlFor="gen-tone"
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                    >
                      Editorial Tone
                    </label>
                    <select
                      id="gen-tone"
                      value={genTone}
                      onChange={(e) => setGenTone(e.target.value)}
                      className="h-9 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                    >
                      {TONE_OPTIONS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Visual Theme Picker in Generate */}
                  <div className="grid gap-1.5">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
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
                              'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-all',
                              active
                                ? 'border-[#16232A] bg-[#16232A] text-[#FFFFFF] ring-2 ring-[#C7DF4E]'
                                : 'border-[#CCD5D0] bg-[#FFFFFF] text-[#16232A] hover:border-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]',
                            )}
                          >
                            <span className="flex shrink-0 -space-x-1" aria-hidden="true">
                              <span
                                className="size-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: t.swatches[0] }}
                              />
                              <span
                                className="size-3.5 rounded-full border border-black/15"
                                style={{ backgroundColor: t.swatches[2] }}
                              />
                            </span>
                            <span className="truncate font-semibold">{t.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void handleGenerateWithAi()}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-sm font-bold text-[#16232A] transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    <Sparkles className="size-4" aria-hidden="true" />
                    <span>{generating ? 'Composing Landing Page...' : 'Generate Page with AI'}</span>
                  </button>

                  <p className="text-[11px] leading-relaxed text-[#5B6B70]">
                    Powered by Elephant Cloud AI. Generates complete Rain Enterprise copy, metrics,
                    Reservoir proof, 3-chapter video reels, live 5-day booking, and executive FAQs.
                  </p>
                </div>
              ) : null}

              {/* --------------------------------------------------------- */}
              {/* TAB 2: DESIGN & COPY                                      */}
              {/* --------------------------------------------------------- */}
              {tab === 'design' && draft ? (
                <div className="grid gap-5">
                  {/* 4 Visual Theme Swatch Cards */}
                  <div className="grid gap-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                        Rain Soul Editorial Theme
                      </span>
                      <span className="font-mono text-[10px] text-[#5B6B70]">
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
                            onClick={() => patchDraft((prev) => ({ ...prev, theme: themeKey }))}
                            className={cn(
                              'group overflow-hidden rounded-xl border text-left transition-all',
                              selected
                                ? 'border-[#16232A] ring-2 ring-[#C7DF4E] dark:border-[#C7DF4E]'
                                : 'border-[#CCD5D0] hover:border-[#16232A] dark:border-[#2A3E48]',
                            )}
                          >
                            {/* Miniature Architectural Theme Preview */}
                            <div
                              className="relative flex h-16 flex-col justify-between overflow-hidden p-2.5"
                              style={{ backgroundColor: t.heroBg }}
                            >
                              {themeKey === 'pousse_daylight' ? (
                                <span
                                  className="absolute inset-x-0 top-0 h-1 bg-[#C7DF4E]"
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
                                  <span className="size-1 rounded-full bg-[#FF9A62]" />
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
                                  className="h-5 rounded border"
                                  style={{
                                    backgroundColor: t.dossierBg,
                                    borderColor: t.dossierBorder,
                                  }}
                                />
                              </div>
                            </div>

                            {/* Palette Swatch Bar + Name */}
                            <div className="bg-[#FFFFFF] px-2.5 py-2 dark:bg-[#0E171C]">
                              <div className="flex items-center justify-between gap-1">
                                <p className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                                  {t.name}
                                </p>
                                <div className="flex items-center gap-0.5" aria-hidden="true">
                                  {t.swatches.map((hex, sIdx) => (
                                    <span
                                      key={`${themeKey}_sw_${sIdx}`}
                                      className="size-2.5 rounded-full border border-black/15"
                                      style={{ backgroundColor: hex }}
                                    />
                                  ))}
                                </div>
                              </div>
                              <p className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-wider text-[#5B6B70]">
                                {t.editorialMode}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Slug + Title */}
                  <div className="grid gap-3 border-t border-[#CCD5D0] pt-4 dark:border-[#2A3E48]">
                    <div className="grid gap-1">
                      <label
                        htmlFor="edit-slug"
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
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
                        className="h-9 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div className="grid gap-1">
                      <label
                        htmlFor="edit-title"
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                      >
                        Internal Page Title
                      </label>
                      <Input
                        id="edit-title"
                        value={draft.title}
                        onChange={(e) => patchDraft((prev) => ({ ...prev, title: e.target.value }))}
                        className="h-9 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  {/* Hero Copy */}
                  <div className="grid gap-3 border-t border-[#CCD5D0] pt-4 dark:border-[#2A3E48]">
                    <div className="grid gap-1">
                      <label
                        htmlFor="edit-eyebrow"
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                      >
                        Eyebrow Caption
                      </label>
                      <Input
                        id="edit-eyebrow"
                        value={draft.eyebrow}
                        onChange={(e) =>
                          patchDraft((prev) => ({ ...prev, eyebrow: e.target.value }))
                        }
                        className="h-9 rounded-lg font-mono text-xs"
                      />
                    </div>
                    <div className="grid gap-1">
                      <label
                        htmlFor="edit-headline"
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                      >
                        Headline (or click headline on stage)
                      </label>
                      <textarea
                        id="edit-headline"
                        rows={2}
                        value={draft.headline}
                        onChange={(e) =>
                          patchDraft((prev) => ({ ...prev, headline: e.target.value }))
                        }
                        className="w-full rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                      />
                    </div>
                    <div className="grid gap-1">
                      <label
                        htmlFor="edit-subheadline"
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                      >
                        Subheadline
                      </label>
                      <textarea
                        id="edit-subheadline"
                        rows={3}
                        value={draft.subheadline}
                        onChange={(e) =>
                          patchDraft((prev) => ({ ...prev, subheadline: e.target.value }))
                        }
                        className="w-full rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="grid gap-1">
                        <label
                          htmlFor="edit-cta-label"
                          className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                        >
                          Primary CTA
                        </label>
                        <Input
                          id="edit-cta-label"
                          value={draft.cta_primary_label}
                          onChange={(e) =>
                            patchDraft((prev) => ({ ...prev, cta_primary_label: e.target.value }))
                          }
                          className="h-9 rounded-lg text-xs"
                        />
                      </div>
                      <div className="grid gap-1">
                        <label
                          htmlFor="edit-cta-href"
                          className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                        >
                          CTA Link
                        </label>
                        <Input
                          id="edit-cta-href"
                          value={draft.cta_primary_href}
                          onChange={(e) =>
                            patchDraft((prev) => ({ ...prev, cta_primary_href: e.target.value }))
                          }
                          className="h-9 rounded-lg font-mono text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Proof Metrics Editor */}
                  <div className="grid gap-2.5 border-t border-[#CCD5D0] pt-4 dark:border-[#2A3E48]">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                        Proof Metrics ({draft.metrics.length})
                      </span>
                      {draft.metrics.length < 4 ? (
                        <button
                          type="button"
                          onClick={handleAddMetric}
                          className="text-xs font-semibold text-[#16232A] underline dark:text-[#C7DF4E]"
                        >
                          + Add metric
                        </button>
                      ) : null}
                    </div>
                    {draft.metrics.map((metric, idx) => (
                      <div
                        key={`metric_edit_${idx}`}
                        className="grid gap-1.5 rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/50 p-2.5 dark:border-[#2A3E48] dark:bg-[#0E171C]"
                      >
                        <div className="grid grid-cols-[90px_1fr_auto] gap-1.5">
                          <Input
                            aria-label={`Metric ${idx + 1} value`}
                            value={metric.value}
                            onChange={(e) => handleUpdateMetric(idx, { value: e.target.value })}
                            placeholder="6 Weeks"
                            className="h-8 rounded-md font-mono text-xs font-bold"
                          />
                          <Input
                            aria-label={`Metric ${idx + 1} label`}
                            value={metric.label}
                            onChange={(e) => handleUpdateMetric(idx, { label: e.target.value })}
                            placeholder="Label"
                            className="h-8 rounded-md text-xs"
                          />
                          <button
                            type="button"
                            aria-label={`Remove metric ${idx + 1}`}
                            onClick={() => handleRemoveMetric(idx)}
                            className="inline-flex size-8 items-center justify-center rounded-md text-[#5B6B70] hover:bg-[#FFE5D5] hover:text-[#16232A]"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <Input
                          aria-label={`Metric ${idx + 1} detail`}
                          value={metric.detail}
                          onChange={(e) => handleUpdateMetric(idx, { detail: e.target.value })}
                          placeholder="Detail sentence"
                          className="h-8 rounded-md text-xs"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Section Order, Visibility & Inline Item Editor */}
                  <div className="grid gap-2 border-t border-[#CCD5D0] pt-4 dark:border-[#2A3E48]">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                      Sections Order, Visibility &amp; Inline Editor
                    </span>
                    <div className="grid gap-2">
                      {draft.sections.map((sec: StudioLandingSection, idx: number) => {
                        const isExpanded = expandedSectionId === sec.id;
                        return (
                          <div
                            key={sec.id}
                            className="overflow-hidden rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/40 dark:border-[#2A3E48] dark:bg-[#0E171C]"
                          >
                            <div className="flex items-center gap-2 px-2.5 py-2">
                              <input
                                type="checkbox"
                                aria-label={`Show ${sec.title}`}
                                checked={sec.enabled}
                                onChange={() => handleToggleSection(sec.id)}
                                className="size-3.5 accent-[#16232A]"
                              />
                              <div className="min-w-0 flex-1">
                                <input
                                  type="text"
                                  aria-label={`Section title for ${sec.kind}`}
                                  value={sec.title}
                                  onChange={(e) =>
                                    handleUpdateSectionField(sec.id, 'title', e.target.value)
                                  }
                                  className="w-full truncate bg-transparent text-xs font-semibold text-[#16232A] outline-none dark:text-[#FFFFFF]"
                                />
                                <span className="font-mono text-[10px] uppercase tracking-wider text-[#5B6B70]">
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
                                    setExpandedSectionId((prev) => (prev === sec.id ? null : sec.id))
                                  }
                                  className="inline-flex size-7 items-center justify-center rounded text-[#5B6B70] hover:bg-[#E9EEEA] dark:hover:bg-[#16232A]"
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
                                  className="inline-flex size-7 items-center justify-center rounded text-[#5B6B70] hover:bg-[#E9EEEA] disabled:opacity-30"
                                >
                                  <ArrowUp className="size-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === draft.sections.length - 1}
                                  aria-label={`Move ${sec.title} down`}
                                  onClick={() => handleMoveSection(idx, 1)}
                                  className="inline-flex size-7 items-center justify-center rounded text-[#5B6B70] hover:bg-[#E9EEEA] disabled:opacity-30"
                                >
                                  <ArrowDown className="size-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>

                            {isExpanded ? (
                              <div className="grid gap-2.5 border-t border-[#CCD5D0] bg-[#FFFFFF] p-2.5 dark:border-[#2A3E48] dark:bg-[#16232A]">
                                <div className="grid gap-1">
                                  <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-[#5B6B70]">
                                    Section Subtitle
                                  </span>
                                  <Input
                                    aria-label={`Subtitle for ${sec.title}`}
                                    value={sec.subtitle}
                                    onChange={(e) =>
                                      handleUpdateSectionField(sec.id, 'subtitle', e.target.value)
                                    }
                                    placeholder="Section subtitle..."
                                    className="h-8 rounded-md text-xs"
                                  />
                                </div>

                                {sec.kind !== 'lead_form' ? (
                                  <div className="grid gap-2">
                                    <div className="flex items-center justify-between">
                                      <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-[#5B6B70]">
                                        Items ({sec.items.length})
                                      </span>
                                      {sec.items.length < 6 ? (
                                        <button
                                          type="button"
                                          onClick={() => handleAddSectionItem(sec.id)}
                                          className="font-mono text-[10px] font-semibold text-[#16232A] underline dark:text-[#C7DF4E]"
                                        >
                                          + Add item
                                        </button>
                                      ) : null}
                                    </div>
                                    {sec.items.map((item, itemIdx) => (
                                      <div
                                        key={`${sec.id}_edit_${itemIdx}`}
                                        className="grid gap-1.5 rounded-md border border-[#CCD5D0] bg-[#E9EEEA]/40 p-2 dark:border-[#2A3E48] dark:bg-[#0E171C]"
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
                                              className="h-7 w-24 shrink-0 rounded font-mono text-[10px]"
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
                                            className="h-7 flex-1 rounded text-xs font-medium"
                                          />
                                          <button
                                            type="button"
                                            aria-label={`Remove item ${itemIdx + 1}`}
                                            onClick={() => handleRemoveSectionItem(sec.id, itemIdx)}
                                            className="inline-flex size-7 shrink-0 items-center justify-center rounded text-[#5B6B70] hover:bg-[#FFE5D5] hover:text-[#16232A]"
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
                                          className="w-full rounded border border-[#CCD5D0] bg-[#FFFFFF] px-2 py-1 text-[11px] leading-relaxed text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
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
              {/* TAB 3: EMBEDS & PROOF                                     */}
              {/* --------------------------------------------------------- */}
              {tab === 'embeds' && draft ? (
                <div className="grid gap-5">
                  {/* Video Library Embed */}
                  <div className="grid gap-2 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/50 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Film className="size-4 text-[#16232A] dark:text-[#C7DF4E]" aria-hidden="true" />
                        <span className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                          Embedded Proof Video
                        </span>
                      </div>
                      <span className="rounded-[6px] bg-[#C7DF4E] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#16232A]">
                        {videoOptions.length} Ready
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6B70]">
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
                              found?.title ?? prev.embeds.video_title ?? 'Rain Executive Proof Film',
                          },
                          sections: prev.sections.map((s) =>
                            s.kind === 'video_reel' ? { ...s, enabled: true } : s,
                          ),
                        }));
                      }}
                      className="h-9 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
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
                      className="h-9 rounded-lg text-xs"
                    />
                  </div>

                  {/* Booking Page Embed */}
                  <div className="grid gap-2 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/50 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                    <div className="flex items-center gap-2">
                      <Calendar className="size-4 text-[#16232A] dark:text-[#C7DF4E]" aria-hidden="true" />
                      <span className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                        Live 5-Day Booking Pool
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6B70]">
                      Connect any Elephant booking pool to render live 5-day weekday slots directly
                      inside the landing page and at /book/:slug.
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
                      className="h-9 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
                    >
                      <option value="">Disabled (no booking section)</option>
                      {poolOptions.map(([slug, label]) => (
                        <option key={slug} value={slug}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Elephant Sign CTA */}
                  <div className="grid gap-2 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/50 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                    <div className="flex items-center gap-2">
                      <FileSignature className="size-4 text-[#16232A] dark:text-[#C7DF4E]" aria-hidden="true" />
                      <span className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                        Elephant Sign Room
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6B70]">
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
                      className="h-9 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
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
                          embeds: { ...prev.embeds, envelope_token: e.target.value.trim() || null },
                        }))
                      }
                      placeholder="Envelope token (e.g. rain_northwind_order_demo_2026)"
                      className="h-9 rounded-lg font-mono text-xs"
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
                      className="h-9 rounded-lg text-xs"
                    />
                  </div>

                  {/* CRM Lead Capture Toggle */}
                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/50 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                    <div className="grid gap-0.5">
                      <span className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                        CRM Lead Capture Form
                      </span>
                      <span className="text-[11px] text-[#5B6B70]">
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
                      className="size-4 accent-[#16232A]"
                    />
                  </label>
                </div>
              ) : null}

              {/* --------------------------------------------------------- */}
              {/* TAB 4: CRO & AI-SEO AUDITOR                               */}
              {/* --------------------------------------------------------- */}
              {tab === 'cro' && draft ? (
                <div className="grid gap-4" data-testid="cro-seo-inspector">
                  {/* Live CRO Score Gauge Card */}
                  <div className="rounded-xl border border-[#CCD5D0] bg-[#16232A] p-4 text-[#FFFFFF] dark:border-[#2A3E48]">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#C7DF4E]">
                          7-Dimension CRO Audit
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#A8B7BC]">
                          Live score for /p/{draft.slug}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={croLoading}
                        onClick={() => void runCroAudit(draft, false)}
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 font-mono text-[10px] font-semibold text-[#E9EEEA] transition-colors hover:bg-white/20 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={cn('size-3', croLoading && 'animate-spin')}
                          aria-hidden="true"
                        />
                        <span>{croLoading ? 'Auditing...' : 'Refresh'}</span>
                      </button>
                    </div>

                    {croError ? (
                      <p className="mt-3 rounded-lg bg-[#FF9A62]/20 px-2.5 py-2 text-xs text-[#FF9A62]">
                        {croError}
                      </p>
                    ) : null}

                    {croAudit ? (
                      <div className="mt-3 flex items-center gap-4">
                        {/* Pure SVG Circular CRO Gauge */}
                        {(() => {
                          const score = croAudit.overall_score;
                          const r = 34;
                          const circ = 2 * Math.PI * r;
                          const dashOffset = circ * (1 - Math.max(0, Math.min(100, score)) / 100);
                          const strokeHex =
                            score >= 80 ? '#C7DF4E' : score >= 62 ? '#FF9A62' : '#E06C5A';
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
                                stroke="rgba(233, 238, 234, 0.14)"
                                strokeWidth="7"
                              />
                              <circle
                                cx="44"
                                cy="44"
                                r={r}
                                fill="none"
                                stroke={strokeHex}
                                strokeWidth="7"
                                strokeLinecap="round"
                                strokeDasharray={circ}
                                strokeDashoffset={dashOffset}
                                transform="rotate(-90 44 44)"
                              />
                              <text
                                x="44"
                                y="43"
                                textAnchor="middle"
                                fill="#FFFFFF"
                                fontSize="20"
                                fontWeight="700"
                                fontFamily="ui-monospace, monospace"
                              >
                                {score}
                              </text>
                              <text
                                x="44"
                                y="57"
                                textAnchor="middle"
                                fill="#A8B7BC"
                                fontSize="9"
                                fontWeight="600"
                                fontFamily="ui-monospace, monospace"
                              >
                                GRADE {croAudit.grade}
                              </text>
                            </svg>
                          );
                        })()}

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-[6px] bg-[#C7DF4E] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#16232A]">
                              Value {liveValueEquation.ratio}x
                            </span>
                            <span
                              className={cn(
                                'rounded-[6px] px-1.5 py-0.5 font-mono text-[10px] font-bold',
                                croAudit.ai_tells.clean
                                  ? 'bg-white/15 text-[#C7DF4E]'
                                  : 'bg-[#FF9A62] text-[#16232A]',
                              )}
                            >
                              {croAudit.ai_tells.clean
                                ? '0 AI Tells'
                                : `${croAudit.ai_tells.total_count} AI Tells`}
                            </span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-[#E9EEEA]/85">
                            {croAudit.overall_score >= 84
                              ? 'Publication-ready conversion hierarchy and structured proof.'
                              : 'Apply the prioritized quick wins below to lift executive conversion.'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 py-4 text-center font-mono text-xs text-[#A8B7BC]">
                        Running 7-dimension CRO audit...
                      </div>
                    )}
                  </div>

                  {/* 7 Dimension Bars */}
                  {croAudit ? (
                    <div className="grid gap-2.5 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/45 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                        7 CRO Dimensions
                      </p>
                      <div className="grid gap-2.5">
                        {croAudit.dimensions.map((dim) => {
                          const barColor =
                            dim.score >= 82
                              ? '#C7DF4E'
                              : dim.score >= 64
                                ? '#FF9A62'
                                : '#D9534F';
                          return (
                            <div key={dim.id} className="grid gap-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="truncate font-semibold text-[#16232A] dark:text-[#E9EEEA]">
                                  {dim.label}
                                </span>
                                <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-[#16232A] dark:text-[#C7DF4E]">
                                  {dim.score}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#CCD5D0]/80 dark:bg-[#1E3039]">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(4, Math.min(100, dim.score))}%`,
                                    backgroundColor: barColor,
                                  }}
                                />
                              </div>
                              <p className="text-[10px] leading-snug text-[#5B6B70] dark:text-[#9FB0B5]">
                                {dim.summary}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Seven Sweeps + Structural AI-Tell Scan Pills */}
                  {croAudit ? (
                    <div className="grid gap-3 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/45 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                      <div>
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                          Seven Sweeps Copy Pass
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {croAudit.seven_sweeps.map((sw) => (
                            <span
                              key={sw.id}
                              title={sw.note}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 font-mono text-[10px] font-semibold',
                                sw.passed
                                  ? 'border-[#16232A]/15 bg-[#C7DF4E]/35 text-[#16232A] dark:border-[#C7DF4E]/35 dark:bg-[#C7DF4E]/15 dark:text-[#C7DF4E]'
                                  : 'border-[#FF9A62]/60 bg-[#FF9A62]/20 text-[#16232A] dark:text-[#FF9A62]',
                              )}
                            >
                              <span>{sw.passed ? '✓' : '!'}</span>
                              <span>{sw.label}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="border-t border-[#CCD5D0] pt-3 dark:border-[#2A3E48]">
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                          Structural AI-Tell Scan
                        </p>
                        {croAudit.ai_tells.clean ? (
                          <div className="mt-2 flex items-center gap-2 rounded-lg border border-[#16232A]/15 bg-[#C7DF4E]/30 px-2.5 py-2 text-[11px] font-semibold text-[#16232A] dark:border-[#C7DF4E]/30 dark:bg-[#C7DF4E]/15 dark:text-[#C7DF4E]">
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
                                  className="inline-flex items-center gap-1 rounded-[6px] bg-[#FF9A62]/25 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#16232A] dark:text-[#FF9A62]"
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
                                className="text-[10px] leading-snug text-[#5B6B70] dark:text-[#9FB0B5]"
                              >
                                <strong className="text-[#16232A] dark:text-[#E9EEEA]">
                                  {finding.label}:
                                </strong>{' '}
                                {finding.suggestion}
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* Interactive Value Equation Sliders */}
                  <div className="grid gap-3 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/45 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                          Value Equation Estimator
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-[#5B6B70]">
                          ({veDream} x {veLikelihood}) / ({veTimeDelay} x {veEffort}) ={' '}
                          <strong className="text-[#16232A] dark:text-[#C7DF4E]">
                            {liveValueEquation.ratio}x
                          </strong>
                        </p>
                      </div>
                      <span className="rounded-[6px] bg-[#16232A] px-2 py-1 font-mono text-xs font-bold tabular-nums text-[#C7DF4E]">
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
                            <label
                              htmlFor={slider.id}
                              className="font-medium text-[#16232A] dark:text-[#E9EEEA]"
                            >
                              {slider.label}
                            </label>
                            <span className="font-mono text-[11px] font-bold tabular-nums text-[#16232A] dark:text-[#C7DF4E]">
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
                            className="h-1.5 w-full cursor-pointer accent-[#C7DF4E]"
                          />
                        </div>
                      ))}
                    </div>

                    <p className="rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 py-1.5 text-[10px] leading-snug text-[#5B6B70] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#A8B7BC]">
                      <strong className="text-[#16232A] dark:text-[#FFFFFF]">
                        Binding Lever:
                      </strong>{' '}
                      {liveValueEquation.bindingLabel}
                    </p>
                  </div>

                  {/* Prioritized Quick Wins & High-Impact Fixes */}
                  {croAudit ? (
                    <div className="grid gap-2.5 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/45 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                        Prioritized Quick Wins ({croAudit.quick_wins.length})
                      </p>
                      <div className="grid gap-2">
                        {croAudit.quick_wins.map((win, idx) => (
                          <div
                            key={`qw_${idx}`}
                            className="rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] p-2.5 dark:border-[#2A3E48] dark:bg-[#16232A]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                                {win.title}
                              </p>
                              <span className="shrink-0 rounded bg-[#C7DF4E] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#16232A]">
                                {win.effort}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] leading-snug text-[#5B6B70] dark:text-[#A8B7BC]">
                              {win.detail}
                            </p>
                          </div>
                        ))}
                      </div>

                      {croAudit.high_impact_fixes.length > 0 ? (
                        <div className="border-t border-[#CCD5D0] pt-2.5 dark:border-[#2A3E48]">
                          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                            High-Impact Fixes ({croAudit.high_impact_fixes.length})
                          </p>
                          <div className="mt-2 grid gap-2">
                            {croAudit.high_impact_fixes.slice(0, 3).map((fix, idx) => (
                              <div
                                key={`hif_${idx}`}
                                className="rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] p-2.5 dark:border-[#2A3E48] dark:bg-[#16232A]"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-xs font-semibold text-[#16232A] dark:text-[#FFFFFF]">
                                    {fix.title}
                                  </p>
                                  <span className="shrink-0 rounded bg-[#FF9A62]/30 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#16232A] dark:text-[#FF9A62]">
                                    {fix.impact}
                                  </span>
                                </div>
                                <p className="mt-1 text-[11px] leading-snug text-[#5B6B70] dark:text-[#A8B7BC]">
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
                  <div className="grid gap-2.5 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/45 p-3.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                        AI-SEO &amp; Structured Data
                      </p>
                      <a
                        href={`/p/${encodeURIComponent(draft.slug)}/llms.txt`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[#16232A] underline dark:text-[#C7DF4E]"
                      >
                        <span>Open /llms.txt</span>
                        <ExternalLink className="size-2.5" aria-hidden="true" />
                      </a>
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyLlmsTxt()}
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#16232A] px-3 text-xs font-semibold text-[#FFFFFF] transition-opacity hover:opacity-90 dark:bg-[#C7DF4E] dark:text-[#16232A]"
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
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopyJsonLd()}
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 text-xs font-semibold text-[#16232A] transition-colors hover:border-[#16232A] hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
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
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-1 font-mono text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          setSeoPreviewKind((k) => (k === 'llms' ? 'none' : 'llms'))
                        }
                        className="text-[#5B6B70] underline hover:text-[#16232A] dark:text-[#9FB0B5] dark:hover:text-[#FFFFFF]"
                      >
                        {seoPreviewKind === 'llms' ? 'Hide' : 'Preview'} llms.txt
                      </button>
                      <span className="text-[#CCD5D0]">·</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSeoPreviewKind((k) => (k === 'jsonld' ? 'none' : 'jsonld'))
                        }
                        className="text-[#5B6B70] underline hover:text-[#16232A] dark:text-[#9FB0B5] dark:hover:text-[#FFFFFF]"
                      >
                        {seoPreviewKind === 'jsonld' ? 'Hide' : 'Preview'} JSON-LD
                      </button>
                    </div>

                    {seoPreviewKind !== 'none' && croAudit ? (
                      <pre className="max-h-48 overflow-auto rounded-lg border border-[#CCD5D0] bg-[#16232A] p-2.5 font-mono text-[10px] leading-relaxed text-[#E9EEEA] dark:border-[#2A3E48]">
                        {seoPreviewKind === 'llms'
                          ? croAudit.llms_txt ?? ''
                          : JSON.stringify(croAudit.json_ld ?? {}, null, 2)}
                      </pre>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Inspector Footer Actions */}
            {draft ? (
              <div className="flex items-center justify-between gap-2 border-t border-[#CCD5D0] bg-[#E9EEEA]/60 px-4 py-3 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                <button
                  type="button"
                  onClick={() => void handleDeleteCurrent()}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#B42318] transition-colors hover:bg-[#FDECEA]"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  disabled={saving || !dirty}
                  onClick={() => void handleSaveDraft()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#16232A] px-4 text-xs font-semibold text-[#FFFFFF] transition-opacity hover:opacity-90 disabled:opacity-45 dark:bg-[#C7DF4E] dark:text-[#16232A]"
                >
                  <Save className="size-3.5" aria-hidden="true" />
                  <span>{saving ? 'Saving...' : dirty ? 'Save Changes' : 'Saved'}</span>
                </button>
              </div>
            ) : null}
          </aside>
        ) : null}

        {/* ================================================================= */}
        {/* RIGHT LIVE INTERACTIVE STAGE                                      */}
        {/* ================================================================= */}
        <section
          aria-label="Live interactive landing page stage"
          className="flex min-h-0 min-w-0 flex-col bg-[#E9EEEA] dark:bg-[#0E171C]"
        >
          {/* Slim Preview Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CCD5D0] bg-[#FFFFFF]/90 px-3 py-1.5 text-xs dark:border-[#2A3E48] dark:bg-[#16232A]/95">
            {/* Left: Desktop / Tablet / Mobile Viewport Toggle */}
            <div
              role="group"
              aria-label="Preview viewport width"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[#CCD5D0] bg-[#E9EEEA] p-0.5 dark:border-[#2A3E48] dark:bg-[#0E171C]"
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
                    onClick={() => setViewport(item.id)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors',
                      active
                        ? 'bg-[#16232A] text-[#FFFFFF] dark:bg-[#C7DF4E] dark:text-[#16232A]'
                        : 'text-[#5B6B70] hover:text-[#16232A] dark:text-[#9FB0B5]',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden xl:inline">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Right: Compact Views / Leads Metrics + Export HTML + Fullscreen */}
            <div className="flex flex-wrap items-center gap-1.5">
              {draft ? (
                <div
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#E9EEEA]/70 px-2 py-1 font-mono text-[11px] text-[#5B6B70] dark:bg-[#0E171C] dark:text-[#9FB0B5]"
                  title="Click any hero text on stage to edit inline"
                >
                  <span className="inline-flex items-center gap-1">
                    <Eye className="size-3 shrink-0" aria-hidden="true" />
                    <strong className="text-[#16232A] dark:text-[#E9EEEA]">{draft.views_count}</strong>
                    <span className="hidden xl:inline">views</span>
                  </span>
                  <span className="text-[#CCD5D0] dark:text-[#2A3E48]" aria-hidden="true">/</span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="size-3 shrink-0" aria-hidden="true" />
                    <strong className="text-[#16232A] dark:text-[#E9EEEA]">{draft.leads_count}</strong>
                    <span className="hidden xl:inline">leads</span>
                  </span>
                </div>
              ) : null}

              <button
                type="button"
                disabled={!draft}
                onClick={handleExportHtml}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CCD5D0] bg-[#FFFFFF] px-2 text-xs font-medium text-[#16232A] transition-colors hover:bg-[#E9EEEA] disabled:opacity-50 dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
              >
                <Download className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Export HTML</span>
              </button>

              <button
                type="button"
                onClick={() => setFullscreen((f) => !f)}
                aria-label={fullscreen ? 'Exit fullscreen preview' : 'Fullscreen preview'}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CCD5D0] bg-[#FFFFFF] px-2 text-xs font-medium text-[#16232A] transition-colors hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
              >
                {fullscreen ? (
                  <Minimize2 className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Maximize2 className="size-3.5 shrink-0" aria-hidden="true" />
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
                  'mx-auto w-full overflow-hidden rounded-2xl border border-[#CCD5D0] shadow-lg transition-[max-width] duration-300 dark:border-[#2A3E48]',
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
              <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-2xl border border-[#CCD5D0] bg-[#FFFFFF] p-10 text-center">
                <p className="font-display text-xl font-bold text-[#16232A]">
                  No landing pages yet
                </p>
                <p className="text-sm text-[#5B6B70]">
                  Generate your first Rain executive landing page with Elephant AI.
                </p>
                <button
                  type="button"
                  onClick={() => void handleCreateBlank()}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-sm font-bold text-[#16232A]"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Create First Page</span>
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
