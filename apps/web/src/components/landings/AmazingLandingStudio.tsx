import type { SchedulingPoolRecord } from '@vision/gtm-contract';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSignature,
  Film,
  Layers,
  Maximize2,
  Minimize2,
  Monitor,
  Palette,
  Plus,
  Save,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LmStudioModal } from '@/components/ai/LmStudioModal';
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
  openLmStudioModal,
  probeLocalLmStudio,
  readStoredLmStudioConfig,
  streamLocalLmStudioCompletion,
  updateStudioLanding,
  useLmStudioConfig,
  type StudioLandingMetric,
  type StudioLandingRecord,
  type StudioLandingSection,
  type StudioLandingTheme,
} from '@/lib/lm-studio';
import {
  STUDIO_THEMES,
  StudioLandingRenderer,
  buildStandaloneHtmlExport,
} from './StudioLandingRenderer';

type InspectorTab = 'generate' | 'design' | 'embeds';
type StageViewport = 'desktop' | 'tablet' | 'mobile';

interface SignEnvelopeOption {
  token: string;
  title: string;
  status?: string;
}

interface PromptPreset {
  id: string;
  label: string;
  targetCompany: string;
  targetPersona: string;
  objective: string;
  tone: string;
  theme: StudioLandingTheme;
  bookingSlug: string | null;
  envelopeToken: string | null;
  envelopeTitle: string | null;
  videoTitle: string | null;
}

const PROMPT_PRESETS: readonly PromptPreset[] = [
  {
    id: 'executive-ai-briefing',
    label: 'Executive AI Briefing',
    targetCompany: 'Meridian Financial Group',
    targetPersona: 'Chief Technology Officer',
    objective:
      'Deploy a sovereign private AI engineering platform inside EU cloud boundaries in 6 weeks with full audit trails and measurable delivery acceleration.',
    tone: 'Executive Direct',
    theme: 'averse_noir',
    bookingSlug: 'founders-discovery',
    envelopeToken: 'rain_northwind_order_demo_2026',
    envelopeTitle: 'Meridian Phase 1 Sovereign AI Briefing & Scope',
    videoTitle: 'Rain Sovereign AI Architecture Reel',
  },
  {
    id: 'abm-video-microsite',
    label: 'Account-Based Video Microsite',
    targetCompany: 'Aurelia Energy Systems',
    targetPersona: 'VP of Digital Operations',
    objective:
      'Showcase verified field telemetry case films and walk executive stakeholders through a 12-week predictive maintenance rollout.',
    tone: 'Consultative Partner',
    theme: 'bruine_editorial',
    bookingSlug: 'founders-discovery',
    envelopeToken: null,
    envelopeTitle: null,
    videoTitle: 'Field Operations Intelligence Walkthrough',
  },
  {
    id: 'founder-discovery',
    label: 'Founder Discovery Page',
    targetCompany: 'Kestrel BioLabs',
    targetPersona: 'Founder & CEO',
    objective:
      'Unite commercial proof, direct founder booking, and rapid pilot scoping so decision-makers move from first conversation to live workshop in days.',
    tone: 'Founder Narrative',
    theme: 'pousse_daylight',
    bookingSlug: 'founders-discovery',
    envelopeToken: null,
    envelopeTitle: null,
    videoTitle: 'Rain Executive Operating System Briefing',
  },
  {
    id: 'closing-nda-room',
    label: 'Closing & NDA Room',
    targetCompany: 'Solstice Industrial Cloud',
    targetPersona: 'VP of Procurement & Legal',
    objective:
      'Provide one clean commercial closing room combining security FAQ, fixed-scope milestone proof, and instant online signature for mutual NDA and pilot order form.',
    tone: 'Technical Architectural',
    theme: 'ardoise_minimal',
    bookingSlug: 'founders-discovery',
    envelopeToken: 'rain_northwind_order_demo_2026',
    envelopeTitle: 'Solstice Mutual NDA & 6-Week Pilot Order Form',
    videoTitle: null,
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

const FALLBACK_ENVELOPES: readonly SignEnvelopeOption[] = [
  {
    token: 'rain_northwind_order_demo_2026',
    title: 'Northwind Cloud Phase 1 Sovereign AI Order Form',
    status: 'sent',
  },
];

function extractSignEnvelopes(raw: unknown): SignEnvelopeOption[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown[] }).items)
      ? (raw as { items: unknown[] }).items
      : [];
  const parsed: SignEnvelopeOption[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const token =
      typeof obj.signing_token === 'string'
        ? obj.signing_token
        : typeof obj.token === 'string'
          ? obj.token
          : typeof obj.public_token === 'string'
            ? obj.public_token
            : '';
    const title =
      typeof obj.title === 'string'
        ? obj.title
        : typeof obj.subject === 'string'
          ? obj.subject
          : 'Agreement';
    if (token.trim()) {
      parsed.push({
        token: token.trim(),
        title: title.trim(),
        ...(typeof obj.status === 'string' ? { status: obj.status } : {}),
      });
    }
  }
  return parsed.length > 0 ? parsed : [...FALLBACK_ENVELOPES];
}

function tryParseJsonFromText(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const SECTION_KIND_LABELS: Record<StudioLandingSection['kind'], string> = {
  narrative: 'Narrative',
  proof_grid: 'Proof Grid',
  video_reel: 'Video Library',
  booking_embed: 'Booking Page',
  docusign_cta: 'Elephant Sign',
  lead_form: 'Lead Capture',
  faq: 'FAQ',
};

/**
 * Standalone Rain Editorial Landing Page Studio.
 * Split-pane visual builder with local LM Studio streaming generation, 4 Rain Soul themes,
 * inline stage editing, Video Library embeds, Booking Pages, Elephant Sign rooms, and CRM lead capture.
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

  const [tab, setTab] = useState<InspectorTab>('generate');
  const [viewport, setViewport] = useState<StageViewport>('desktop');
  const [fullscreen, setFullscreen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Live AI engine state for the calm top-bar indicator
  const { config: aiConfig, localStatus } = useLmStudioConfig({ autoProbe: true });
  const isLocalGpuReady =
    aiConfig.active_provider === 'lmstudio_local' && localStatus === 'connected';
  const isRemoteGpuActive = aiConfig.active_provider === 'lmstudio_remote';

  // Connected platform catalogs for Embeds & Proof
  const [videos, setVideos] = useState<VideoCard[]>([]);
  const [pools, setPools] = useState<SchedulingPoolRecord[]>([]);
  const [envelopes, setEnvelopes] = useState<SignEnvelopeOption[]>([...FALLBACK_ENVELOPES]);

  // AI Generator state
  const [genCompany, setGenCompany] = useState('Northwind Cloud');
  const [genPersona, setGenPersona] = useState('VP of Platform Engineering');
  const [genObjective, setGenObjective] = useState(
    'Deliver sovereign AI workflows inside enterprise VPC boundaries in 6 weeks with zero third-party data retention.',
  );
  const [genTone, setGenTone] = useState<string>(TONE_OPTIONS[0]);
  const [genTheme, setGenTheme] = useState<StudioLandingTheme>('averse_noir');
  const [generating, setGenerating] = useState(false);
  const [streamProgress, setStreamProgress] = useState('');
  const [streamTokPerSec, setStreamTokPerSec] = useState(0);
  const genAbortRef = useRef<AbortController | null>(null);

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
        // Users without library access still use the Rain briefing film cleanly.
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
    }
  }, [activeId, landings]);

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
    flashStatus(`Exported ${draft.slug}.html`);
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

    if (genAbortRef.current) genAbortRef.current.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;

    setGenerating(true);
    setErrorMessage(null);
    setStreamProgress('');
    setStreamTokPerSec(0);

    const activeEmbeds = draft?.embeds ?? {
      video_id: null,
      video_title: null,
      booking_slug: 'founders-discovery',
      envelope_token: null,
      envelope_title: null,
      lead_capture_enabled: true,
    };

    try {
      const cfg = readStoredLmStudioConfig();
      let customAiJson: Record<string, unknown> | undefined;
      let modelLabel: string | undefined;

      // Attempt browser-direct sovereign LM Studio generation FIRST when local provider is active
      if (cfg.active_provider === 'lmstudio_local') {
        const probe = await probeLocalLmStudio(cfg.local_url);
        if (probe.reachable && (cfg.default_model || probe.models.length > 0)) {
          const localModel =
            cfg.default_model && !cfg.default_model.startsWith('@cf/')
              ? cfg.default_model
              : probe.models[0]?.id || 'local-model';

          const systemPrompt = [
            'You are Rain inside Elephant, crafting an executive B2B landing page.',
            'Output ONLY valid JSON with keys: title, eyebrow, headline, subheadline, cta_primary_label, metrics (array of 3 {label, value, detail}), sections (array of {id, kind, enabled, title, subtitle, items: [{heading, body, tag?}]}).',
            'Allowed section kinds: narrative, proof_grid, video_reel, booking_embed, docusign_cta, faq, lead_form.',
            'Always use Rain as the brand name and Elephant as the platform name. Never use em dashes, en dashes, or hype buzzwords.',
          ].join(' ');

          const userPrompt = [
            `Target Account: ${genCompany.trim()}`,
            `Buyer Persona: ${genPersona.trim() || 'Executive Leader'}`,
            `Campaign Objective: ${genObjective.trim()}`,
            `Editorial Tone: ${genTone}`,
            `Theme: ${genTheme}`,
          ].join('\n');

          try {
            const streamed = await streamLocalLmStudioCompletion({
              baseUrl: cfg.local_url,
              model: localModel,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              temperature: cfg.temperature,
              maxTokens: 1600,
              signal: controller.signal,
              onToken: (_delta, accumulated, stats) => {
                setStreamProgress(accumulated.slice(-260));
                setStreamTokPerSec(stats.tokensPerSecond);
              },
            });
            const parsed = tryParseJsonFromText(streamed.content);
            if (parsed) {
              customAiJson = parsed;
              modelLabel = `LM Studio · ${streamed.model}`;
            }
          } catch (localErr) {
            if (controller.signal.aborted) throw localErr;
            if (!cfg.fallback_to_edge) {
              throw localErr;
            }
          }
        }
      }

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
        ...(customAiJson ? { custom_ai_json: customAiJson } : {}),
        ...(modelLabel ? { generated_by_model: modelLabel } : {}),
      });

      setLandings((prev) => [generated, ...prev]);
      setActiveId(generated.id);
      setDraft(generated);
      setDirty(false);
      flashStatus(`Generated "${generated.title}" via ${generated.generated_by_model}`);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to generate landing page right now.',
        );
      }
    } finally {
      setGenerating(false);
      setStreamProgress('');
      genAbortRef.current = null;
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

  const handleUpdateSectionTitle = useCallback(
    (sectionId: string, title: string) => {
      patchDraft((prev) => ({
        ...prev,
        sections: prev.sections.map((s) => (s.id === sectionId ? { ...s, title } : s)),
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
      {/* Global LM Studio Modal bound to AI Engine pill & window event */}
      <LmStudioModal />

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
            className="h-8 min-w-0 max-w-[230px] rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/70 px-2.5 text-xs font-semibold text-[#16232A] focus-visible:outline-2 focus-visible:outline-[#16232A] sm:max-w-[260px] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#FFFFFF]"
          >
            {landings.map((item) => (
              <option key={item.id} value={item.id}>
                {item.status === 'published' ? '[LIVE] ' : '[DRAFT] '}
                {item.title}
              </option>
            ))}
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

        {/* Right: Calm AI Engine Pill + Copy Link + Open Live + Publish Toggle */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2 lg:flex-nowrap">
          <button
            type="button"
            onClick={openLmStudioModal}
            data-testid="active-model-chip"
            title="Configure Local GPU or Elephant Edge AI"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#CCD5D0] bg-[#E9EEEA]/60 px-2.5 text-xs font-medium text-[#16232A] transition-colors hover:border-[#16232A] hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA] dark:hover:border-[#C7DF4E]"
          >
            <span
              className={cn(
                'inline-block size-2 shrink-0 rounded-full',
                isLocalGpuReady
                  ? 'bg-[#C7DF4E]'
                  : isRemoteGpuActive
                    ? 'bg-[#FF9A62]'
                    : 'bg-[#5B6B70] dark:bg-[#9FB0B5]',
              )}
              aria-hidden="true"
            />
            <span className="whitespace-nowrap">
              {isLocalGpuReady
                ? 'Local GPU · Ready'
                : isRemoteGpuActive
                  ? 'Remote GPU'
                  : 'Elephant Edge AI'}
            </span>
          </button>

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
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[380px_1fr]">
        {/* LEFT CONTROL INSPECTOR */}
        {!fullscreen ? (
          <aside className="flex min-h-0 flex-col border-b border-[#CCD5D0] bg-[#FFFFFF] lg:border-b-0 lg:border-r dark:border-[#2A3E48] dark:bg-[#16232A]">
            {/* Inspector Tabs */}
            <div
              role="tablist"
              aria-label="Landing Studio Inspector Tabs"
              className="grid grid-cols-3 border-b border-[#CCD5D0] bg-[#E9EEEA]/60 p-1.5 dark:border-[#2A3E48] dark:bg-[#0E171C]"
            >
              {(
                [
                  { id: 'generate', label: 'Generate', icon: Sparkles },
                  { id: 'design', label: 'Design', icon: Palette },
                  { id: 'embeds', label: 'Embeds', icon: Layers },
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
                      'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors',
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
                      1-Click Editorial Presets
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {PROMPT_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleApplyPreset(preset)}
                          className="rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/50 px-2.5 py-2 text-left text-xs font-medium text-[#16232A] transition-colors hover:border-[#16232A] hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                        >
                          {preset.label}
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

                  <div className="grid grid-cols-2 gap-2.5">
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

                    <div className="grid gap-1">
                      <label
                        htmlFor="gen-theme"
                        className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]"
                      >
                        Initial Theme
                      </label>
                      <select
                        id="gen-theme"
                        value={genTheme}
                        onChange={(e) => setGenTheme(e.target.value as StudioLandingTheme)}
                        className="h-9 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                      >
                        {THEME_KEYS.map((key) => (
                          <option key={key} value={key}>
                            {STUDIO_THEMES[key].name}
                          </option>
                        ))}
                      </select>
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

                  {generating && streamProgress ? (
                    <div className="grid gap-1.5 rounded-xl border border-[#CCD5D0] bg-[#16232A] p-3 text-[#E9EEEA]">
                      <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#C7DF4E]">
                        <span>Streaming from LM Studio GPU</span>
                        <span>{streamTokPerSec.toFixed(1)} tok/s</span>
                      </div>
                      <pre className="max-h-24 overflow-hidden whitespace-pre-wrap font-mono text-[11px] text-[#E9EEEA]/80">
                        {streamProgress}
                      </pre>
                    </div>
                  ) : null}

                  <p className="text-[11px] leading-relaxed text-[#5B6B70]">
                    Runs directly against your local LM Studio GPU when online, or seamlessly uses
                    Elephant Edge AI. Click the model chip above to configure providers.
                  </p>
                </div>
              ) : null}

              {/* --------------------------------------------------------- */}
              {/* TAB 2: DESIGN & COPY                                      */}
              {/* --------------------------------------------------------- */}
              {tab === 'design' && draft ? (
                <div className="grid gap-5">
                  {/* 4-Theme Visual Swatch Gallery */}
                  <div className="grid gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                      Rain Soul Editorial Theme
                    </span>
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
                              'overflow-hidden rounded-xl border text-left transition-all',
                              selected
                                ? 'border-[#16232A] ring-2 ring-[#C7DF4E] dark:border-[#C7DF4E]'
                                : 'border-[#CCD5D0] hover:border-[#16232A] dark:border-[#2A3E48]',
                            )}
                          >
                            {/* Crisp Architectural Miniature Preview */}
                            <div
                              className="flex h-14 flex-col justify-between p-2.5"
                              style={{ backgroundColor: t.heroBg }}
                            >
                              <div className="flex items-center justify-between">
                                <span
                                  className="h-1.5 w-10 rounded-full"
                                  style={{ backgroundColor: t.heroText, opacity: 0.85 }}
                                />
                                <span
                                  className="h-2 w-5 rounded-full"
                                  style={{ backgroundColor: t.ctaBg }}
                                />
                              </div>
                              <div className="flex items-end gap-1.5">
                                <span
                                  className="h-2 w-16 rounded-sm"
                                  style={{ backgroundColor: t.heroText }}
                                />
                                <span
                                  className="h-2 w-6 rounded-sm"
                                  style={{ backgroundColor: t.accentBar }}
                                />
                              </div>
                            </div>
                            <div className="bg-[#FFFFFF] px-2.5 py-2 dark:bg-[#0E171C]">
                              <p className="text-xs font-semibold text-[#16232A] dark:text-[#FFFFFF]">
                                {t.name}
                              </p>
                              <p className="truncate text-[10px] text-[#5B6B70]">{t.tagline}</p>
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

                  {/* Section Order & Visibility Controls */}
                  <div className="grid gap-2 border-t border-[#CCD5D0] pt-4 dark:border-[#2A3E48]">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5B6B70]">
                      Sections Order &amp; Visibility
                    </span>
                    <div className="grid gap-1.5">
                      {draft.sections.map((sec: StudioLandingSection, idx: number) => (
                        <div
                          key={sec.id}
                          className="flex items-center gap-2 rounded-lg border border-[#CCD5D0] bg-[#E9EEEA]/40 px-2.5 py-2 dark:border-[#2A3E48] dark:bg-[#0E171C]"
                        >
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
                              value={sec.title}
                              onChange={(e) => handleUpdateSectionTitle(sec.id, e.target.value)}
                              className="w-full truncate bg-transparent text-xs font-semibold text-[#16232A] outline-none dark:text-[#FFFFFF]"
                            />
                            <span className="font-mono text-[10px] uppercase tracking-wider text-[#5B6B70]">
                              {SECTION_KIND_LABELS[sec.kind] ?? sec.kind.replace('_', ' ')}
                            </span>
                          </div>
                          <div className="flex items-center gap-0.5">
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
                      ))}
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
                    <div className="flex items-center gap-2">
                      <Film className="size-4 text-[#16232A] dark:text-[#C7DF4E]" aria-hidden="true" />
                      <span className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                        Video Library Reel
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6B70]">
                      Attach a published Video Library film or Rain briefing reel right inside the
                      landing page.
                    </p>
                    <select
                      aria-label="Choose Video Library video"
                      value={draft.embeds.video_id ?? ''}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        const found = videos.find((v) => v.id === val);
                        patchDraft((prev) => ({
                          ...prev,
                          embeds: {
                            ...prev.embeds,
                            video_id: val,
                            video_title: found?.title ?? prev.embeds.video_title ?? 'Rain Executive Briefing Film',
                          },
                          sections: prev.sections.map((s) =>
                            s.kind === 'video_reel' ? { ...s, enabled: true } : s,
                          ),
                        }));
                      }}
                      className="h-9 rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
                    >
                      <option value="">Rain Built-In Executive Film (/landings/rain.mp4)</option>
                      {videos.map((v) => (
                        <option key={v.id} value={v.id}>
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
                        Booking Page
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6B70]">
                      Connect any Elephant booking pool so prospects schedule directly at `/book/:slug`.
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
                      <FileSignature className="size-4 text-[#16232A] dark:text-[#FF9A62]" aria-hidden="true" />
                      <span className="text-xs font-bold text-[#16232A] dark:text-[#FFFFFF]">
                        Elephant Sign Room
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6B70]">
                      Attach a sent agreement so buyers review and sign directly at `/esign/:token`.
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
          className="flex min-h-0 flex-col bg-[#E9EEEA] dark:bg-[#0E171C]"
        >
          {/* Slim Preview Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CCD5D0] bg-[#FFFFFF]/90 px-3.5 py-1.5 text-xs dark:border-[#2A3E48] dark:bg-[#16232A]/95">
            {/* Left: Desktop / Tablet / Mobile Viewport Toggle */}
            <div
              role="group"
              aria-label="Preview viewport width"
              className="inline-flex items-center gap-0.5 rounded-lg border border-[#CCD5D0] bg-[#E9EEEA] p-0.5 dark:border-[#2A3E48] dark:bg-[#0E171C]"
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
                      'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                      active
                        ? 'bg-[#16232A] text-[#FFFFFF] dark:bg-[#C7DF4E] dark:text-[#16232A]'
                        : 'text-[#5B6B70] hover:text-[#16232A] dark:text-[#9FB0B5]',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Right: Compact Views / Leads Metrics + Export HTML + Fullscreen */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              {draft ? (
                <div
                  className="inline-flex items-center gap-2 rounded-md bg-[#E9EEEA]/70 px-2.5 py-1 font-mono text-[11px] text-[#5B6B70] dark:bg-[#0E171C] dark:text-[#9FB0B5]"
                  title={`Model: ${draft.generated_by_model} · Click hero text to edit inline`}
                >
                  <span className="inline-flex items-center gap-1">
                    <Eye className="size-3 shrink-0" aria-hidden="true" />
                    <strong className="text-[#16232A] dark:text-[#E9EEEA]">{draft.views_count}</strong>
                    <span className="hidden md:inline">views</span>
                  </span>
                  <span className="text-[#CCD5D0] dark:text-[#2A3E48]" aria-hidden="true">/</span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="size-3 shrink-0" aria-hidden="true" />
                    <strong className="text-[#16232A] dark:text-[#E9EEEA]">{draft.leads_count}</strong>
                    <span className="hidden md:inline">leads</span>
                  </span>
                </div>
              ) : null}

              <button
                type="button"
                disabled={!draft}
                onClick={handleExportHtml}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs font-medium text-[#16232A] transition-colors hover:bg-[#E9EEEA] disabled:opacity-50 dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
              >
                <Download className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Export HTML</span>
              </button>

              <button
                type="button"
                onClick={() => setFullscreen((f) => !f)}
                aria-label={fullscreen ? 'Exit fullscreen preview' : 'Fullscreen preview'}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#CCD5D0] bg-[#FFFFFF] px-2.5 text-xs font-medium text-[#16232A] transition-colors hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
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
                  Generate your first Rain executive landing page with LM Studio or Elephant Edge AI.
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
