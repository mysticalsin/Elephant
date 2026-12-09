import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clapperboard,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  KeyRound,
  Link2,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import {
  DirectionalView,
  ErrorShakeField,
  SmoothDisclosure,
} from '@/components/ui/motion-primitives';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { api, ApiError } from '@/lib/api';
import {
  createStarterStoryboard,
  dimensionsForAspectRatio,
  normalizeStoryboard,
  recordStoryboardVideo,
  renderStoryboardFrame,
  resolveSceneAtMs,
  THEME_LIST,
  totalStoryboardDurationMs,
  type ClaudeStoryboardScene,
  type ClaudeVideoAspectRatio,
  type ClaudeVideoStoryboard,
  type ClaudeVideoTheme,
} from '@/lib/claude-video-engine';
import { cn } from '@/lib/cn';
import { useEventsList } from '@/lib/events-api';
import { formatBytes, formatDateTime, formatDuration, formatNumber, formatRelative } from '@/lib/format';
import { useGtmCompanies, useGtmPipelineBoard, useGtmPipelines } from '@/lib/gtm-v2';
import { useVideoList } from '@/lib/library';
import { computeTravelDirection, type TravelDirection } from '@/lib/motion';

// ---------------------------------------------------------------------------
// API Contract Types (matching Track 1 backend)
// ---------------------------------------------------------------------------

interface ClaudeTokenRecord {
  id: string;
  label: string;
  kind: 'oauth' | 'personal';
  clientName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

interface ClaudeActivityRecord {
  id: string;
  tool: string;
  actorEmail: string;
  status: 'ok' | 'error';
  latencyMs: number;
  summary: string;
  createdAt: string;
}

interface ClaudeToolDescriptor {
  name: string;
  category: string;
  description: string;
  examplePrompt: string;
}

interface ClaudeStatusResponse {
  mcpUrl: string;
  oauthDiscoveryUrl: string;
  claudeConnectorsUrl: string;
  claudeCodeCommand: string;
  apiKey: {
    configured: boolean;
    maskedKey: string | null;
    model: string;
    updatedAt: string | null;
  };
  tokens: ClaudeTokenRecord[];
  recentActivity: ClaudeActivityRecord[];
  tools: ClaudeToolDescriptor[];
  stats: {
    activeTokens: number;
    totalToolCalls: number;
    studioVideosCount: number;
    engineMode: 'claude_api' | 'workers_ai';
  };
}

interface CreateTokenResponse {
  token: string;
  record: ClaudeTokenRecord;
  claudeCodeCommand: string;
}

interface SaveApiKeyResponse {
  ok: true;
  maskedKey: string;
  model: string;
  verified: boolean;
  verifyNote?: string;
}

interface GenerateStoryboardResponse {
  storyboard: ClaudeVideoStoryboard;
  engine: string;
}

interface VideoExportResponse {
  videoId: string;
  versionId: string;
  title: string;
  watchUrl: string;
  posterUrl: string | null;
  storageKey: string;
  bytesStored: number;
  hasDirectMedia: boolean;
  durationMs: number;
  screeningUrl?: string | null;
}

interface McpSelfTestResponse {
  ok: boolean;
  protocolVersion: string;
  serverName: string;
  toolCount: number;
  oauthDiscoveryOk: boolean;
  latencyMs: number;
}

type StudioTab = 'video' | 'connect' | 'tools';

interface QuickPreset {
  id: string;
  label: string;
  customerName: string;
  theme: ClaudeVideoTheme;
  durationSec: 15 | 24 | 36;
  prompt: string;
}

const DEFAULT_MCP_URL = 'https://elephant.tony-walteur.workers.dev/mcp';
const DEFAULT_CONNECTORS_URL = 'https://claude.ai/settings/connectors';
const DEFAULT_CLAUDE_CODE_CMD = `claude mcp add --transport http elephant ${DEFAULT_MCP_URL}`;
const CLAUDE_STATUS_KEY = ['claude', 'studio', 'status'] as const;

const MODEL_OPTIONS = [
  { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Recommended)' },
  { value: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
  { value: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku (Fast)' },
] as const;

const QUICK_PRESETS: readonly QuickPreset[] = [
  {
    id: 'northwind',
    label: 'Northwind Cloud',
    customerName: 'Northwind Cloud',
    theme: 'rain-forest',
    durationSec: 24,
    prompt:
      'Create a 24s executive proof video for Northwind Cloud showing how Rain and Elephant accelerate enterprise evaluations with verified buyer screenings, watch-time telemetry, and founder-governed outreach.',
  },
  {
    id: 'qonto',
    label: 'Qonto',
    customerName: 'Qonto',
    theme: 'averse-noir',
    durationSec: 24,
    prompt:
      'Create a 24s fintech GTM video for Qonto leadership highlighting multi-market pipeline velocity, EU-ready private storage, and tracked decision-maker proof rooms.',
  },
  {
    id: 'vivatech',
    label: 'VivaTech Paris 2026',
    customerName: 'VivaTech Paris 2026',
    theme: 'eclaircie',
    durationSec: 24,
    prompt:
      'Create a 24s VivaTech Paris 2026 executive briefing reel inviting enterprise revenue leaders to Rain booth meetings and showcasing live Claude + Elephant deal orchestration.',
  },
];

const FALLBACK_TOOLS: readonly ClaudeToolDescriptor[] = [
  {
    name: 'elephant_workspace_overview',
    category: 'Workspace',
    description: 'Summarize live pipeline, open tasks, recent videos, and upcoming events.',
    examplePrompt: 'Give me my Elephant morning brief across open deals, tasks, and recent videos.',
  },
  {
    name: 'elephant_list_deals',
    category: 'CRM & Pipeline',
    description: 'List active deals with stages, values, companies, and owners.',
    examplePrompt: 'Show my open deals and create tasks for anything currently in Proposal.',
  },
  {
    name: 'elephant_create_deal',
    category: 'CRM & Pipeline',
    description: 'Create a new deal in an Elephant pipeline with stage and value.',
    examplePrompt: 'Create an Enterprise Pilot deal for Northwind Cloud at EUR 45,000 in Discovery.',
  },
  {
    name: 'elephant_move_deal_stage',
    category: 'CRM & Pipeline',
    description: 'Advance or update a deal stage with an audit note.',
    examplePrompt: 'Move the Northwind Cloud deal to Proposal and log our executive call summary.',
  },
  {
    name: 'elephant_list_companies',
    category: 'CRM & Pipeline',
    description: 'Search target accounts, industries, fit scores, and primary domains.',
    examplePrompt: 'List our top 10 enterprise companies by fit score in France.',
  },
  {
    name: 'elephant_create_company',
    category: 'CRM & Pipeline',
    description: 'Add a new target company with domain, country, and employee band.',
    examplePrompt: 'Add Qonto (qonto.com) in Financial Services, FR, 1000+ employees.',
  },
  {
    name: 'elephant_list_contacts',
    category: 'CRM & Pipeline',
    description: 'Search decision-makers and champions linked to target companies.',
    examplePrompt: 'Find all VP Sales and RevOps contacts linked to Northwind Cloud.',
  },
  {
    name: 'elephant_create_contact',
    category: 'CRM & Pipeline',
    description: 'Create a contact attached to an account with title and email.',
    examplePrompt: 'Add Claire Laurent (VP Revenue, claire@northwind.cloud) to Northwind Cloud.',
  },
  {
    name: 'elephant_list_tasks',
    category: 'Tasks & Ops',
    description: 'Review open follow-up tasks and upcoming due dates.',
    examplePrompt: 'What follow-up tasks are overdue or due this week in Elephant?',
  },
  {
    name: 'elephant_create_task',
    category: 'Tasks & Ops',
    description: 'Create a prioritized action item linked to a deal or account.',
    examplePrompt: 'Create a high-priority task to send the security brief to Northwind by Friday.',
  },
  {
    name: 'elephant_list_events',
    category: 'Events',
    description: 'Inspect upcoming conferences, booth goals, and target meetings.',
    examplePrompt: 'Show our VivaTech Paris 2026 event status and meeting targets.',
  },
  {
    name: 'elephant_create_event_prospect',
    category: 'Events',
    description: 'Add a VIP prospect or speaker to an Elephant event playbook.',
    examplePrompt: 'Add the CRO of Qonto to our VivaTech Paris 2026 VIP dinner list.',
  },
  {
    name: 'elephant_list_videos',
    category: 'Video & Proof',
    description: 'Browse published proof videos and reels stored in Elephant Storage.',
    examplePrompt: 'List all published videos in Elephant Storage ready for buyer screenings.',
  },
  {
    name: 'elephant_generate_video_storyboard',
    category: 'Video & Proof',
    description: 'Generate a structured multi-scene executive video storyboard grounded in CRM context.',
    examplePrompt:
      'Generate a 24s proof video for Northwind Cloud and publish it to Elephant Videos.',
  },
  {
    name: 'elephant_publish_video',
    category: 'Video & Proof',
    description: 'Publish a generated video package directly into Elephant Storage.',
    examplePrompt: 'Publish the Northwind Cloud proof storyboard to Elephant Videos library.',
  },
  {
    name: 'elephant_create_screening',
    category: 'Video & Proof',
    description: 'Create a tracked buyer screening link for selected videos and recipient email.',
    examplePrompt: 'Create a tracked screening for buyer@northwind.cloud using our latest proof video.',
  },
  {
    name: 'elephant_list_documents',
    category: 'Docs & Knowledge',
    description: 'Search proposals, security briefs, and proof PDFs in Knowledge.',
    examplePrompt: 'Find our latest EU security architecture brief in Elephant Docs.',
  },
  {
    name: 'elephant_draft_outreach',
    category: 'Governed Outbound',
    description: 'Draft a personalized buyer email placed into founder approval queue.',
    examplePrompt:
      'Draft a concise follow-up email for Northwind Cloud referencing their new proof video.',
  },
  {
    name: 'elephant_list_outbox_queue',
    category: 'Governed Outbound',
    description: 'Inspect pending outreach drafts waiting for founder sign-off.',
    examplePrompt: 'Show all outreach drafts waiting for my approval in Elephant.',
  },
  {
    name: 'elephant_log_activity',
    category: 'CRM & Pipeline',
    description: 'Record a call note, meeting summary, or buyer signal on a deal timeline.',
    examplePrompt: 'Log today executive demo call notes on the Northwind Cloud deal.',
  },
];

function parseTab(raw: string | null): StudioTab {
  if (raw === 'connect' || raw === 'tools' || raw === 'video') return raw;
  return 'video';
}

function safeFormatIso(iso: string | null | undefined, relative = false): string {
  if (!iso) return 'Never';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return relative ? formatRelative(ms) : formatDateTime(ms);
}

function slugifyFilename(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'elephant-claude-video';
}

function parseErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export default function ClaudeStudioPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTab(searchParams.get('tab'));
  const orderedTabs: readonly StudioTab[] = useMemo(() => ['video', 'connect', 'tools'], []);
  const [tabDirection, setTabDirection] = useState<TravelDirection>(1);
  const prevTabRef = useRef<StudioTab>(activeTab);

  useEffect(() => {
    if (prevTabRef.current !== activeTab) {
      setTabDirection(computeTravelDirection(orderedTabs, prevTabRef.current, activeTab));
      prevTabRef.current = activeTab;
    }
  }, [activeTab, orderedTabs]);

  const setTab = (next: StudioTab) => {
    if (next !== activeTab) {
      setTabDirection(computeTravelDirection(orderedTabs, activeTab, next));
      prevTabRef.current = next;
    }
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        updated.set('tab', next);
        return updated;
      },
      { replace: true },
    );
  };

  // Copy feedback state
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const handleCopy = async (key: string, value: string, label: string) => {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1800);
      toast.success({ title: `Copied ${label}` });
    } else {
      toast.error({ title: 'Could not copy to clipboard' });
    }
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // -------------------------------------------------------------------------
  // Data queries: Claude Studio status, live CRM/Events context, Videos library
  // -------------------------------------------------------------------------

  const statusQuery = useQuery({
    queryKey: CLAUDE_STATUS_KEY,
    queryFn: ({ signal }) => api<ClaudeStatusResponse>('/api/v2/gtm/claude/status', { signal }),
    retry: 1,
  });

  const videosQuery = useVideoList({ limit: 8 }, true);
  const companiesQuery = useGtmCompanies({ limit: 25 });
  const pipelinesQuery = useGtmPipelines();
  const firstPipelineId = pipelinesQuery.data?.[0]?.id ?? null;
  const dealsQuery = useGtmPipelineBoard(firstPipelineId);
  const eventsQuery = useEventsList();

  const status = statusQuery.data;
  const mcpUrl = status?.mcpUrl || DEFAULT_MCP_URL;
  const connectorsUrl = status?.claudeConnectorsUrl || DEFAULT_CONNECTORS_URL;
  const claudeCodeCommand = status?.claudeCodeCommand || DEFAULT_CLAUDE_CODE_CMD;
  const tools = status?.tools && status.tools.length > 0 ? status.tools : [...FALLBACK_TOOLS];
  const tokens = status?.tokens ?? [];
  const recentActivity = status?.recentActivity ?? [];
  const activeTokensCount =
    status?.stats.activeTokens ?? tokens.filter((t) => !t.revokedAt).length;
  const totalToolCalls = status?.stats.totalToolCalls ?? recentActivity.length;
  const studioVideosCount =
    status?.stats.studioVideosCount ?? videosQuery.data?.items.length ?? 0;
  const engineMode = status?.stats.engineMode ?? 'workers_ai';

  // -------------------------------------------------------------------------
  // Video Studio state
  // -------------------------------------------------------------------------

  const [storyboard, setStoryboard] = useState<ClaudeVideoStoryboard>(() =>
    createStarterStoryboard(),
  );
  const [prompt, setPrompt] = useState(
    'Create a 24s executive proof video for Northwind Cloud showing how Rain and Elephant accelerate enterprise evaluations with verified buyer screenings, watch-time telemetry, and founder-governed outreach.',
  );
  const [promptError, setPromptError] = useState<string | null>(null);
  const [promptShakeKey, setPromptShakeKey] = useState(0);
  const [selectedContextValue, setSelectedContextValue] = useState('');
  const [linkedDealId, setLinkedDealId] = useState<string | undefined>(undefined);
  const [linkedEventId, setLinkedEventId] = useState<string | undefined>(undefined);
  const [targetDurationSec, setTargetDurationSec] = useState<15 | 24 | 36>(24);
  const [sceneEditorOpen, setSceneEditorOpen] = useState(true);
  const [screeningEmail, setScreeningEmail] = useState('');

  // Live Canvas preview playback state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [timeMs, setTimeMs] = useState(0);
  const timeMsRef = useRef(0);
  const totalDurationMs = useMemo(() => totalStoryboardDurationMs(storyboard), [storyboard]);
  const resolvedNow = useMemo(
    () => resolveSceneAtMs(storyboard, timeMs),
    [storyboard, timeMs],
  );
  const canvasDims = useMemo(
    () => dimensionsForAspectRatio(storyboard.aspectRatio),
    [storyboard.aspectRatio],
  );

  // Sync ref when timeMs changes manually
  useEffect(() => {
    timeMsRef.current = timeMs;
  }, [timeMs]);

  // Clamp playhead when scenes shrink
  useEffect(() => {
    if (timeMsRef.current > totalDurationMs) {
      timeMsRef.current = 0;
      setTimeMs(0);
    }
  }, [totalDurationMs]);

  // Render canvas whenever storyboard, playhead, or mounted canvas node updates
  useEffect(() => {
    const canvas = canvasEl ?? canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderStoryboardFrame(ctx, storyboard, timeMs, canvasDims.width, canvasDims.height);
  }, [storyboard, timeMs, canvasDims.width, canvasDims.height, activeTab, canvasEl]);

  // Smooth requestAnimationFrame preview loop when playing on Video tab
  useEffect(() => {
    if (!isPlaying || activeTab !== 'video') return;
    let rafId = 0;
    let lastTick = performance.now();

    const loop = (now: number) => {
      const delta = Math.min(100, Math.max(0, now - lastTick));
      lastTick = now;
      let next = timeMsRef.current + delta;
      if (next >= totalDurationMs) {
        next = 0;
      }
      timeMsRef.current = next;
      setTimeMs(next);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeTab, totalDurationMs]);

  // Render & export state
  const [exporting, setExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [exportStage, setExportStage] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<VideoExportResponse | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localVideoExt, setLocalVideoExt] = useState<'webm' | 'mp4'>('webm');

  useEffect(() => {
    return () => {
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    };
  }, [localVideoUrl]);

  // Generate Storyboard mutation
  const generateStoryboard = useMutation({
    mutationFn: () =>
      api<GenerateStoryboardResponse>('/api/v2/gtm/claude/videos/storyboard', {
        method: 'POST',
        body: {
          prompt: prompt.trim(),
          ...(storyboard.customerName ? { customerName: storyboard.customerName } : {}),
          ...(linkedDealId ? { dealId: linkedDealId } : {}),
          ...(linkedEventId ? { eventId: linkedEventId } : {}),
          theme: storyboard.theme,
          aspectRatio: storyboard.aspectRatio,
          targetDurationSec,
        },
      }),
    onSuccess: (res) => {
      const normalized = normalizeStoryboard(res.storyboard, {
        theme: storyboard.theme,
        aspectRatio: storyboard.aspectRatio,
        ...(storyboard.customerName ? { customerName: storyboard.customerName } : {}),
      });
      setStoryboard(normalized);
      timeMsRef.current = 0;
      setTimeMs(0);
      setIsPlaying(true);
      setExportResult(null);
      setExportError(null);
      setPromptError(null);
      toast.success({
        title: 'Storyboard generated',
        description: `${normalized.scenes.length} scenes created via ${res.engine || 'Elephant AI'}.`,
      });
      void queryClient.invalidateQueries({ queryKey: CLAUDE_STATUS_KEY });
    },
    onError: (err) => {
      const msg = parseErrorMessage(err, 'Check your prompt and try again.');
      setPromptError(msg);
      setPromptShakeKey((k) => k + 1);
      toast.error({
        title: 'Could not generate storyboard',
        description: msg,
      });
    },
  });

  const handleGenerateStoryboard = () => {
    if (!prompt.trim()) {
      setPromptError('Enter a creative brief describing your buyer, proof metrics, and story arc.');
      setPromptShakeKey((k) => k + 1);
      toast.error({ title: 'Enter a creative brief first' });
      return;
    }
    setPromptError(null);
    generateStoryboard.mutate();
  };

  // Live context grounding handler
  const handleSelectContext = (value: string) => {
    setSelectedContextValue(value);
    if (!value) {
      setLinkedDealId(undefined);
      setLinkedEventId(undefined);
      return;
    }

    const [kind, id] = value.split(':');
    if (kind === 'deal') {
      const deal = dealsQuery.data?.find((d) => d.id === id);
      if (deal) {
        const company = companiesQuery.data?.find((c) => c.id === deal.company_id);
        const customer = company?.name || deal.title;
        setLinkedDealId(deal.id);
        setLinkedEventId(undefined);
        setStoryboard((prev) => ({
          ...prev,
          customerName: customer,
          title: `${customer}: Executive Proof Reel`,
        }));
        setPrompt(
          `Create a ${targetDurationSec}s executive proof video for ${customer} supporting deal "${deal.title}" (stage: ${deal.stage}). Emphasize verified enterprise impact, fast onboarding, and tracked screening next steps.`,
        );
        setPromptError(null);
      }
    } else if (kind === 'company') {
      const company = companiesQuery.data?.find((c) => c.id === id);
      if (company) {
        setLinkedDealId(undefined);
        setLinkedEventId(undefined);
        setStoryboard((prev) => ({
          ...prev,
          customerName: company.name,
          title: `${company.name}: Tailored Proof Reel`,
        }));
        setPrompt(
          `Create a ${targetDurationSec}s tailored proof video for ${company.name} (${company.industry || 'Enterprise'}, ${company.country_code || 'EU'}). Show how Rain and Elephant deliver board-ready customer proof and governed GTM velocity.`,
        );
        setPromptError(null);
      }
    } else if (kind === 'event') {
      const ev = eventsQuery.data?.items.find((item) => item.id === id);
      if (ev) {
        setLinkedDealId(undefined);
        setLinkedEventId(ev.id);
        setStoryboard((prev) => ({
          ...prev,
          customerName: ev.name,
          title: `${ev.name}: Executive Briefing Reel`,
        }));
        setPrompt(
          `Create a ${targetDurationSec}s event briefing video for ${ev.name} in ${ev.city} (${ev.start_date}). Highlight Rain live sessions, executive proof rooms, and private 1-on-1 meeting invitations.`,
        );
        setPromptError(null);
      }
    }
  };

  const handleApplyPreset = (preset: QuickPreset) => {
    const matchedDeal = dealsQuery.data?.find((d) =>
      d.title.toLowerCase().includes(preset.customerName.toLowerCase()),
    );
    const matchedEvent = eventsQuery.data?.items.find((ev) =>
      ev.name.toLowerCase().includes(preset.customerName.toLowerCase()),
    );
    setLinkedDealId(matchedDeal?.id);
    setLinkedEventId(matchedEvent?.id);
    setSelectedContextValue(
      matchedDeal ? `deal:${matchedDeal.id}` : matchedEvent ? `event:${matchedEvent.id}` : '',
    );
    setTargetDurationSec(preset.durationSec);
    setPrompt(preset.prompt);
    setPromptError(null);
    setStoryboard((prev) => ({
      ...prev,
      customerName: preset.customerName,
      title: `${preset.customerName}: Proof Reel`,
      theme: preset.theme,
    }));
  };

  // Scene editor helpers
  const updateScene = (index: number, patch: Partial<ClaudeStoryboardScene>) => {
    setStoryboard((prev) => ({
      ...prev,
      scenes: prev.scenes.map((scene, idx) => (idx === index ? { ...scene, ...patch } : scene)),
    }));
  };

  const addScene = () => {
    const nextIdx = storyboard.scenes.length + 1;
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `scene-${crypto.randomUUID().slice(0, 8)}`
        : `scene-${Date.now()}-${nextIdx}`;
    const nextScene: ClaudeStoryboardScene = {
      id: newId,
      eyebrow: `Chapter ${String(nextIdx).padStart(2, '0')}`,
      headline: 'New proof chapter headline',
      subtitle: 'Explain the operational outcome and buyer value clearly in one sentence.',
      statValue: '2.4x',
      statLabel: 'Verified team uplift',
      narration: 'Narrate the takeaway for executive buyers watching this screening.',
      durationSec: 6,
    };
    setStoryboard((prev) => ({ ...prev, scenes: [...prev.scenes, nextScene] }));
  };

  const removeScene = (index: number) => {
    if (storyboard.scenes.length <= 1) return;
    setStoryboard((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((_, idx) => idx !== index),
    }));
  };

  const moveScene = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= storyboard.scenes.length) return;
    setStoryboard((prev) => {
      const next = [...prev.scenes];
      const current = next[index];
      const swap = next[target];
      if (!current || !swap) return prev;
      next[index] = swap;
      next[target] = current;
      return { ...prev, scenes: next };
    });
  };

  const jumpToScene = (index: number) => {
    let offset = 0;
    for (let i = 0; i < index; i += 1) {
      const s = storyboard.scenes[i];
      if (s) offset += Math.round(Math.max(1.5, Math.min(30, s.durationSec)) * 1000);
    }
    timeMsRef.current = offset + 120;
    setTimeMs(offset + 120);
  };

  // Copy handoff prompt for user's Claude.ai session
  const buildClaudeHandoffPrompt = () => {
    const parts = [
      `Using my connected Elephant MCP tools, create a ${targetDurationSec}s ${storyboard.aspectRatio} executive proof video in the "${storyboard.theme}" theme.`,
      storyboard.customerName ? `Target account / event: ${storyboard.customerName}.` : null,
      `Brief: ${prompt.trim()}`,
      'Ground the storyboard in live Elephant CRM deals, contacts, and events, then call elephant_publish_video to store it in Elephant Videos and return the watch URL.',
    ].filter(Boolean);
    return parts.join('\n');
  };

  // Render HD video & export to Elephant Storage
  const handleRenderAndExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportPct(2);
    setExportStage('Preparing HD canvas encoder');
    setIsPlaying(false);

    try {
      const recorded = await recordStoryboardVideo(storyboard, (pct, stage) => {
        // Map recording progress to 0..82%
        setExportPct(Math.round(pct * 0.82));
        setExportStage(stage);
      });

      if (localVideoUrl) {
        URL.revokeObjectURL(localVideoUrl);
        setLocalVideoUrl(null);
      }

      const ext: 'webm' | 'mp4' = recorded.mimeType.includes('mp4') ? 'mp4' : 'webm';
      if (recorded.videoBlob) {
        setLocalVideoExt(ext);
        setLocalVideoUrl(URL.createObjectURL(recorded.videoBlob));
      }

      const totalBytes = (recorded.videoBlob?.size ?? 0) + (recorded.posterBlob?.size ?? 0);
      setExportPct(88);
      setExportStage(
        totalBytes > 0
          ? `Uploading ${formatBytes(totalBytes)} to Elephant Storage`
          : 'Uploading video package to Elephant Storage',
      );

      const slug = slugifyFilename(storyboard.title);
      const formData = new FormData();
      const metadataPayload = {
        title: storyboard.title.trim() || 'Claude Studio Proof Reel',
        description: storyboard.description.trim() || prompt.trim(),
        ...(storyboard.customerName?.trim()
          ? { customerName: storyboard.customerName.trim() }
          : {}),
        storyboard,
        ...(screeningEmail.trim() ? { createScreeningEmail: screeningEmail.trim() } : {}),
      };
      formData.append('metadata', JSON.stringify(metadataPayload));

      if (recorded.videoBlob) {
        const videoFile = new File([recorded.videoBlob], `${slug}.${ext}`, {
          type: recorded.mimeType || (ext === 'mp4' ? 'video/mp4' : 'video/webm'),
        });
        formData.append('video', videoFile);
      }

      if (recorded.posterBlob) {
        const posterFile = new File([recorded.posterBlob], `${slug}-poster.jpg`, {
          type: 'image/jpeg',
        });
        formData.append('poster', posterFile);
      }

      const res = await fetch('/api/v2/gtm/claude/videos/export', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Vision-Request': '1',
        },
        body: formData,
      });

      const rawText = await res.text();
      let parsed: unknown = undefined;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = undefined;
        }
      }

      if (!res.ok) {
        const errObj = (parsed as { error?: { message?: string } | string } | undefined)?.error;
        const msg =
          typeof errObj === 'string'
            ? errObj
            : typeof errObj?.message === 'string'
              ? errObj.message
              : `Export failed with status ${res.status}.`;
        throw new Error(msg);
      }

      const exported = parsed as VideoExportResponse;
      setExportPct(100);
      setExportStage('Published to Elephant Storage');
      setExportResult(exported);

      toast.success({
        title: 'Published to Elephant Storage',
        description: `${exported.title} (${formatBytes(exported.bytesStored)}) is now live in Elephant Videos.`,
      });

      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: CLAUDE_STATUS_KEY });
    } catch (err) {
      const msg = parseErrorMessage(err, 'Could not render and export video.');
      setExportError(msg);
      toast.error({ title: 'Video export failed', description: msg });
    } finally {
      setExporting(false);
    }
  };

  // -------------------------------------------------------------------------
  // Tab 2 (Connect Claude) state & mutations
  // -------------------------------------------------------------------------

  const [selfTestResult, setSelfTestResult] = useState<McpSelfTestResponse | null>(null);
  const selfTestMutation = useMutation({
    mutationFn: () => api<McpSelfTestResponse>('/api/v2/gtm/claude/mcp/self-test', { method: 'POST' }),
    onSuccess: (res) => {
      setSelfTestResult(res);
      if (res.ok) {
        toast.success({
          title: 'Live MCP Server verified',
          description: `${res.toolCount} tools reachable in ${res.latencyMs} ms.`,
        });
      } else {
        toast.error({ title: 'MCP self-test reported an issue' });
      }
    },
    onError: (err) => {
      toast.error({
        title: 'MCP self-test failed',
        description: parseErrorMessage(err, 'Could not reach Elephant MCP endpoint.'),
      });
    },
  });

  const [tokenLabel, setTokenLabel] = useState('');
  const [tokenLabelInvalid, setTokenLabelInvalid] = useState(false);
  const [tokenLabelShakeKey, setTokenLabelShakeKey] = useState(0);
  const [mintedToken, setMintedToken] = useState<CreateTokenResponse | null>(null);
  const createTokenMutation = useMutation({
    mutationFn: (label: string) =>
      api<CreateTokenResponse>('/api/v2/gtm/claude/tokens', {
        method: 'POST',
        body: { label },
      }),
    onSuccess: (res) => {
      setMintedToken(res);
      setTokenLabel('');
      setTokenLabelInvalid(false);
      toast.success({ title: 'Personal access token minted' });
      void queryClient.invalidateQueries({ queryKey: CLAUDE_STATUS_KEY });
    },
    onError: (err) => {
      setTokenLabelInvalid(true);
      setTokenLabelShakeKey((k) => k + 1);
      toast.error({
        title: 'Could not create token',
        description: parseErrorMessage(err, 'Try again.'),
      });
    },
  });

  const revokeTokenMutation = useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(`/api/v2/gtm/claude/tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      toast.success({ title: 'Claude session revoked' });
      void queryClient.invalidateQueries({ queryKey: CLAUDE_STATUS_KEY });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not revoke token',
        description: parseErrorMessage(err, 'Try again.'),
      });
    },
  });

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiKeyInvalid, setApiKeyInvalid] = useState(false);
  const [apiKeyShakeKey, setApiKeyShakeKey] = useState(0);
  const [showApiKey, setShowApiKey] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>('claude-sonnet-4-20250514');
  const [apiKeyNote, setApiKeyNote] = useState<{ verified: boolean; text: string } | null>(null);

  useEffect(() => {
    if (status?.apiKey.model) {
      setSelectedModel(status.apiKey.model);
    }
  }, [status?.apiKey.model]);

  const saveApiKeyMutation = useMutation({
    mutationFn: (body: { apiKey: string; model: string }) =>
      api<SaveApiKeyResponse>('/api/v2/gtm/claude/api-key', {
        method: 'PUT',
        body,
      }),
    onSuccess: (res) => {
      setApiKeyInput('');
      setApiKeyInvalid(false);
      setApiKeyNote({
        verified: res.verified,
        text:
          res.verifyNote ||
          (res.verified
            ? `Verified and saved (${res.maskedKey}) using ${res.model}.`
            : `Saved (${res.maskedKey}).`),
      });
      toast.success({
        title: res.verified ? 'Anthropic API key verified' : 'Anthropic API key saved',
      });
      void queryClient.invalidateQueries({ queryKey: CLAUDE_STATUS_KEY });
    },
    onError: (err) => {
      const msg = parseErrorMessage(err, 'Could not verify API key.');
      setApiKeyInvalid(true);
      setApiKeyShakeKey((k) => k + 1);
      setApiKeyNote({ verified: false, text: msg });
      toast.error({ title: 'API key error', description: msg });
    },
  });

  const removeApiKeyMutation = useMutation({
    mutationFn: () => api<{ ok: true }>('/api/v2/gtm/claude/api-key', { method: 'DELETE' }),
    onSuccess: () => {
      setApiKeyNote(null);
      setApiKeyInvalid(false);
      toast.success({ title: 'API key removed', description: 'Switched back to Built-in Cloud AI.' });
      void queryClient.invalidateQueries({ queryKey: CLAUDE_STATUS_KEY });
    },
    onError: (err) => {
      toast.error({
        title: 'Could not remove API key',
        description: parseErrorMessage(err, 'Try again.'),
      });
    },
  });

  const handleMintTokenSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = tokenLabel.trim();
    if (!trimmed) {
      setTokenLabelInvalid(true);
      setTokenLabelShakeKey((k) => k + 1);
      toast.error({ title: 'Enter a label for this token' });
      return;
    }
    setTokenLabelInvalid(false);
    createTokenMutation.mutate(trimmed);
  };

  const handleSaveApiKeySubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed || trimmed.length < 10) {
      const msg = !trimmed
        ? 'Paste your Anthropic API key first.'
        : 'Enter a valid Anthropic API key (for example, sk-ant-api03-...).';
      setApiKeyInvalid(true);
      setApiKeyShakeKey((k) => k + 1);
      setApiKeyNote({ verified: false, text: msg });
      toast.error({
        title: !trimmed ? 'Paste your Anthropic API key first' : 'Invalid Anthropic API key',
      });
      return;
    }
    setApiKeyInvalid(false);
    saveApiKeyMutation.mutate({ apiKey: trimmed, model: selectedModel });
  };

  // -------------------------------------------------------------------------
  // Tab 3 (Manage from Claude) filter state
  // -------------------------------------------------------------------------

  const [toolSearch, setToolSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  const toolCategories = useMemo(() => {
    const set = new Set<string>();
    for (const tool of tools) set.add(tool.category);
    return ['All', ...Array.from(set)];
  }, [tools]);

  const groupedTools = useMemo(() => {
    const needle = toolSearch.trim().toLowerCase();
    const filtered = tools.filter((tool) => {
      if (selectedCategory !== 'All' && tool.category !== selectedCategory) return false;
      if (!needle) return true;
      return (
        tool.name.toLowerCase().includes(needle) ||
        tool.description.toLowerCase().includes(needle) ||
        tool.examplePrompt.toLowerCase().includes(needle) ||
        tool.category.toLowerCase().includes(needle)
      );
    });
    const groups = new Map<string, ClaudeToolDescriptor[]>();
    for (const tool of filtered) {
      const list = groups.get(tool.category) ?? [];
      list.push(tool);
      groups.set(tool.category, list);
    }
    return Array.from(groups.entries());
  }, [tools, toolSearch, selectedCategory]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <div className="grid gap-5">
      <PageHeader
        title="Claude Studio"
        description="Render executive HD proof videos directly into Elephant Storage and connect Claude.ai, Claude Desktop, or Claude Code over native OAuth 2.1 MCP."
        actions={
          <>
            <StudioTooltip content="Refresh Claude sessions & videos" side="bottom">
              <Button
                variant="secondary"
                size="sm"
                loading={statusQuery.isFetching}
                onClick={() => {
                  void statusQuery.refetch();
                  void videosQuery.refetch();
                }}
              >
                {!statusQuery.isFetching ? <RefreshCw aria-hidden="true" /> : null}
                Refresh
              </Button>
            </StudioTooltip>
            <StudioTooltip content="Open Elephant Videos library" side="bottom">
              <Button asChild variant="secondary" size="sm">
                <Link to="/library">
                  <Film aria-hidden="true" />
                  Videos Library
                </Link>
              </Button>
            </StudioTooltip>
          </>
        }
      />

      {/* Connected 4-column studio metrics rail */}
      <section aria-label="Claude Studio metrics" className="studio-stats">
        <button
          type="button"
          onClick={() => setTab('connect')}
          className="studio-stat text-foreground"
        >
          <span className="studio-stat-k">
            <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Active Claude Sessions
          </span>
          <span className="studio-stat-v">
            {statusQuery.isPending ? '...' : formatNumber(activeTokensCount)}
          </span>
          <span className="studio-stat-d">OAuth 2.1 &amp; personal tokens</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('tools')}
          className="studio-stat text-foreground"
        >
          <span className="studio-stat-k">
            <Wrench className="size-3.5 text-muted-foreground" aria-hidden="true" />
            MCP Tool Calls
          </span>
          <span className="studio-stat-v">
            {statusQuery.isPending ? '...' : formatNumber(totalToolCalls)}
          </span>
          <span className="studio-stat-d">{formatNumber(tools.length)} live Elephant MCP tools</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('video')}
          className="studio-stat text-foreground"
        >
          <span className="studio-stat-k">
            <Clapperboard className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Studio Videos
          </span>
          <span className="studio-stat-v">
            {statusQuery.isPending && videosQuery.isPending ? '...' : formatNumber(studioVideosCount)}
          </span>
          <span className="studio-stat-d">Stored in Elephant Storage</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('connect')}
          className="studio-stat text-foreground"
        >
          <span className="studio-stat-k">
            <Cpu className="size-3.5 text-muted-foreground" aria-hidden="true" />
            AI Video Engine
          </span>
          <span className="studio-stat-v text-[18px]">
            {engineMode === 'claude_api' ? 'Claude API' : 'Cloud AI'}
          </span>
          <span className="studio-stat-d truncate">
            {status?.apiKey.configured ? status.apiKey.model : 'Built-in Workers AI'}
          </span>
        </button>
      </section>

      {/* Segmented 3-tab switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Claude Studio views" className="studio-seg">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'video'}
            data-active={activeTab === 'video' ? 'true' : 'false'}
            className="studio-seg-btn studio-press"
            onClick={() => setTab('video')}
          >
            <Clapperboard className="size-3.5" aria-hidden="true" />
            Video Studio
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'connect'}
            data-active={activeTab === 'connect' ? 'true' : 'false'}
            className="studio-seg-btn studio-press"
            onClick={() => setTab('connect')}
          >
            <Link2 className="size-3.5" aria-hidden="true" />
            Connect Claude (Plug &amp; Play)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tools'}
            data-active={activeTab === 'tools' ? 'true' : 'false'}
            className="studio-seg-btn studio-press"
            onClick={() => setTab('tools')}
          >
            <Wrench className="size-3.5" aria-hidden="true" />
            Manage from Claude ({tools.length} MCP Tools)
          </button>
        </div>

        <span className="studio-pill">
          <span
            className="studio-pill-dot"
            style={{
              backgroundColor:
                statusQuery.isError ? 'var(--studio-amber)' : 'var(--studio-green)',
            }}
          />
          {statusQuery.isError
            ? 'Studio preview mode'
            : engineMode === 'claude_api'
              ? 'Claude API connected'
              : 'OAuth 2.1 MCP + Cloud AI ready'}
        </span>
      </div>

      <DirectionalView viewKey={activeTab} direction={tabDirection}>
      {/* =================================================================== */}
      {/* TAB 1: VIDEO STUDIO                                                 */}
      {/* =================================================================== */}
      {activeTab === 'video' ? (
        <div className="grid gap-5">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            {/* LEFT PANEL: Context, Brief, Style, Scene Editor */}
            <section className="studio-panel flex flex-col">
              <div className="studio-panel-h justify-between border-b border-divider">
                <div className="flex items-center gap-2">
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  <h2>Brief &amp; Storyboard</h2>
                </div>
                <span className="studio-pill font-mono text-[11px]">
                  {storyboard.scenes.length} scenes · {formatDuration(totalDurationMs / 1000)}
                </span>
              </div>

              <div className="studio-panel-b grid gap-4 pt-3.5">
                {/* Ground with Live Elephant Context */}
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="claude-context-select"
                      className="mb-0 text-[12px] font-medium text-heading"
                    >
                      Ground with Live Elephant Context
                    </Label>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      Deals · Accounts · Events
                    </span>
                  </div>
                  <select
                    id="claude-context-select"
                    value={selectedContextValue}
                    onChange={(e) => handleSelectContext(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-[12.5px] text-foreground transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                  >
                    <option value="">Custom brief (or pick a live CRM deal, account, or event)</option>
                    {dealsQuery.data && dealsQuery.data.length > 0 ? (
                      <optgroup label="Open Deals">
                        {dealsQuery.data.slice(0, 12).map((deal) => (
                          <option key={deal.id} value={`deal:${deal.id}`}>
                            Deal: {deal.title} ({deal.stage})
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {companiesQuery.data && companiesQuery.data.length > 0 ? (
                      <optgroup label="Companies">
                        {companiesQuery.data.slice(0, 15).map((company) => (
                          <option key={company.id} value={`company:${company.id}`}>
                            Account: {company.name}
                            {company.industry ? ` (${company.industry})` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {eventsQuery.data?.items && eventsQuery.data.items.length > 0 ? (
                      <optgroup label="Events">
                        {eventsQuery.data.items.slice(0, 10).map((ev) => (
                          <option key={ev.id} value={`event:${ev.id}`}>
                            Event: {ev.name} ({ev.city})
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>

                  {/* Quick-fill preset pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-muted-foreground">Quick fill:</span>
                    {QUICK_PRESETS.map((preset) => (
                      <StudioTooltip
                        key={preset.id}
                        content={`Load ${preset.customerName} (${preset.durationSec}s preset)`}
                        side="top"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyPreset(preset)}
                          className="studio-press inline-flex h-6 items-center gap-1 rounded-[5px] border border-border bg-surface-subtle px-2 text-[11.5px] font-medium text-foreground hover:border-border-strong hover:bg-card"
                        >
                          <span
                            className="size-1.5 rounded-full"
                            style={{
                              backgroundColor:
                                preset.theme === 'eclaircie'
                                  ? 'var(--eclaircie)'
                                  : preset.theme === 'averse-noir'
                                    ? 'var(--averse)'
                                    : 'var(--primary)',
                            }}
                          />
                          {preset.label}
                        </button>
                      </StudioTooltip>
                    ))}
                  </div>
                </div>

                {/* Title & Customer Name */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label
                      htmlFor="video-title"
                      className="mb-1 text-[12px] font-medium text-heading"
                    >
                      Video title
                    </Label>
                    <Input
                      id="video-title"
                      value={storyboard.title}
                      onChange={(e) =>
                        setStoryboard((prev) => ({ ...prev, title: e.target.value }))
                      }
                      placeholder="Executive Proof Reel"
                      className="h-8 rounded-[6px] px-2.5 text-[12.5px]"
                    />
                  </div>
                  <div>
                    <Label
                      htmlFor="video-customer"
                      className="mb-1 text-[12px] font-medium text-heading"
                    >
                      Account or event badge
                    </Label>
                    <Input
                      id="video-customer"
                      value={storyboard.customerName ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setStoryboard((prev) => ({
                          ...prev,
                          customerName: val || undefined,
                        }));
                      }}
                      placeholder="Northwind Cloud"
                      className="h-8 rounded-[6px] px-2.5 text-[12.5px]"
                    />
                  </div>
                </div>

                {/* Brief textarea */}
                <div>
                  <Label
                    htmlFor="video-brief"
                    className="mb-1 text-[12px] font-medium text-heading"
                  >
                    Creative brief
                  </Label>
                  <ErrorShakeField shakeKey={promptShakeKey} invalid={Boolean(promptError)}>
                    <textarea
                      id="video-brief"
                      rows={3}
                      value={prompt}
                      aria-invalid={Boolean(promptError)}
                      onChange={(e) => {
                        setPrompt(e.target.value);
                        if (promptError) setPromptError(null);
                      }}
                      placeholder="Describe the buyer persona, key proof metrics, story arc, and call to action..."
                      className={cn(
                        'w-full resize-y rounded-[6px] border bg-card px-3 py-2 text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                        promptError
                          ? 'border-danger focus-visible:border-danger'
                          : 'border-input focus-visible:border-primary',
                      )}
                    />
                  </ErrorShakeField>
                  {promptError ? (
                    <p
                      role="alert"
                      className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-danger"
                    >
                      <CircleAlert className="size-3 shrink-0" aria-hidden="true" />
                      <span>{promptError}</span>
                    </p>
                  ) : null}
                </div>

                {/* Visual Theme Swatches */}
                <div className="grid gap-1.5">
                  <span className="text-[12px] font-medium text-heading">Visual theme</span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {THEME_LIST.map((theme) => {
                      const active = storyboard.theme === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() =>
                            setStoryboard((prev) => ({ ...prev, theme: theme.id }))
                          }
                          aria-pressed={active}
                          className={cn(
                            'studio-press flex flex-col items-start gap-1.5 rounded-[8px] border p-2 text-left',
                            active
                              ? 'border-primary bg-surface-subtle ring-1 ring-primary/30'
                              : 'border-border bg-card hover:border-border-strong',
                          )}
                        >
                          <span
                            className="flex h-5 w-full overflow-hidden rounded-[4px] border border-border/70"
                            aria-hidden="true"
                          >
                            <span
                              className="h-full flex-1"
                              style={{ backgroundColor: theme.swatchPrimary }}
                            />
                            <span
                              className="h-full w-4"
                              style={{ backgroundColor: theme.swatchSecondary }}
                            />
                          </span>
                          <span className="text-[11.5px] font-medium leading-tight text-heading">
                            {theme.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Format & Target Duration */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="grid gap-1">
                    <span className="text-[11.5px] font-medium text-muted-foreground">Format</span>
                    <div className="studio-seg">
                      {(['16:9', '9:16'] as const satisfies readonly ClaudeVideoAspectRatio[]).map(
                        (ratio) => (
                          <button
                            key={ratio}
                            type="button"
                            data-active={storyboard.aspectRatio === ratio ? 'true' : 'false'}
                            className="studio-seg-btn studio-press"
                            onClick={() =>
                              setStoryboard((prev) => ({ ...prev, aspectRatio: ratio }))
                            }
                          >
                            {ratio === '16:9' ? '16:9 Widescreen' : '9:16 Vertical'}
                          </button>
                        ),
                      )}
                    </div>
                  </div>

                  <div className="grid gap-1">
                    <span className="text-[11.5px] font-medium text-muted-foreground">
                      Target duration
                    </span>
                    <div className="studio-seg">
                      {([15, 24, 36] as const).map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          data-active={targetDurationSec === sec ? 'true' : 'false'}
                          className="studio-seg-btn studio-press font-mono tabular-nums"
                          onClick={() => setTargetDurationSec(sec)}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Storyboard Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Button
                    type="button"
                    size="md"
                    className="flex-1"
                    loading={generateStoryboard.isPending}
                    onClick={handleGenerateStoryboard}
                  >
                    {!generateStoryboard.isPending ? <Sparkles aria-hidden="true" /> : null}
                    {generateStoryboard.isPending ? 'Generating storyboard' : 'Generate Storyboard'}
                  </Button>
                  <StudioTooltip content="Copy MCP brief for your Claude.ai conversation" side="top">
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() =>
                        void handleCopy('handoff-prompt', buildClaudeHandoffPrompt(), 'Claude.ai prompt')
                      }
                    >
                      {copiedKey === 'handoff-prompt' ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                      Copy Prompt for Claude.ai
                    </Button>
                  </StudioTooltip>
                </div>

                {/* Collapsible Scene Editor */}
                <div className="border-t border-divider pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={sceneEditorOpen}
                      onClick={() => setSceneEditorOpen((open) => !open)}
                      className="studio-press inline-flex items-center gap-1.5 rounded-[5px] px-1 py-0.5 text-[12.5px] font-semibold text-heading hover:text-primary"
                    >
                      {sceneEditorOpen ? (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      )}
                      Scene Editor ({storyboard.scenes.length})
                    </button>
                    <Button type="button" variant="secondary" size="sm" onClick={addScene}>
                      <Plus aria-hidden="true" />
                      Add Scene
                    </Button>
                  </div>

                  <SmoothDisclosure open={sceneEditorOpen}>
                    <div className="mt-3 grid max-h-[440px] gap-2.5 overflow-y-auto pr-0.5">
                      {storyboard.scenes.map((scene, idx) => {
                        const isActiveScene = resolvedNow.sceneIndex === idx;
                        return (
                          <div
                            key={scene.id}
                            className={cn(
                              'rounded-[8px] border p-3 transition-colors',
                              isActiveScene
                                ? 'border-primary/50 bg-surface-subtle/70'
                                : 'border-border bg-background/50',
                            )}
                          >
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => jumpToScene(idx)}
                                className="studio-press inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-heading hover:text-primary"
                              >
                                <span
                                  className="size-1.5 rounded-full"
                                  style={{
                                    backgroundColor: isActiveScene
                                      ? 'var(--primary)'
                                      : 'var(--studio-gray)',
                                  }}
                                />
                                SCENE {String(idx + 1).padStart(2, '0')}
                              </button>
                              <div className="flex items-center gap-1">
                                <input
                                  aria-label={`Scene ${idx + 1} duration seconds`}
                                  type="number"
                                  min={2}
                                  max={20}
                                  value={scene.durationSec}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    if (Number.isFinite(val)) {
                                      updateScene(idx, {
                                        durationSec: Math.max(2, Math.min(20, Math.round(val))),
                                      });
                                    }
                                  }}
                                  className="h-6 w-12 rounded-[5px] border border-input bg-card px-1.5 text-center font-mono text-[11px] tabular-nums text-foreground"
                                />
                                <span className="font-mono text-[10.5px] text-muted-foreground">
                                  s
                                </span>
                                <StudioTooltip content="Move scene earlier" side="top">
                                  <button
                                    type="button"
                                    aria-label={`Move scene ${idx + 1} up`}
                                    disabled={idx === 0}
                                    onClick={() => moveScene(idx, -1)}
                                    className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-35"
                                  >
                                    <ArrowUp className="size-3" aria-hidden="true" />
                                  </button>
                                </StudioTooltip>
                                <StudioTooltip content="Move scene later" side="top">
                                  <button
                                    type="button"
                                    aria-label={`Move scene ${idx + 1} down`}
                                    disabled={idx === storyboard.scenes.length - 1}
                                    onClick={() => moveScene(idx, 1)}
                                    className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-35"
                                  >
                                    <ArrowDown className="size-3" aria-hidden="true" />
                                  </button>
                                </StudioTooltip>
                                <StudioTooltip content="Remove scene" side="top">
                                  <button
                                    type="button"
                                    aria-label={`Remove scene ${idx + 1}`}
                                    disabled={storyboard.scenes.length <= 1}
                                    onClick={() => removeScene(idx)}
                                    className="studio-press inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-danger-soft hover:text-danger disabled:opacity-35"
                                  >
                                    <Trash2 className="size-3" aria-hidden="true" />
                                  </button>
                                </StudioTooltip>
                              </div>
                            </div>

                            <div className="grid gap-2">
                              <div className="grid gap-2 sm:grid-cols-[minmax(0,0.45fr)_minmax(0,1fr)]">
                                <Input
                                  aria-label={`Scene ${idx + 1} eyebrow`}
                                  value={scene.eyebrow ?? ''}
                                  onChange={(e) => updateScene(idx, { eyebrow: e.target.value })}
                                  placeholder="Eyebrow tag"
                                  className="h-7 rounded-[5px] px-2 text-[11.5px]"
                                />
                                <Input
                                  aria-label={`Scene ${idx + 1} headline`}
                                  value={scene.headline}
                                  onChange={(e) => updateScene(idx, { headline: e.target.value })}
                                  placeholder="Scene headline"
                                  className="h-7 rounded-[5px] px-2 text-[12px] font-medium"
                                />
                              </div>

                              <Input
                                aria-label={`Scene ${idx + 1} subtitle`}
                                value={scene.subtitle}
                                onChange={(e) => updateScene(idx, { subtitle: e.target.value })}
                                placeholder="Supporting executive subtitle"
                                className="h-7 rounded-[5px] px-2 text-[11.5px]"
                              />

                              <div className="grid gap-2 sm:grid-cols-[minmax(0,0.38fr)_minmax(0,1fr)]">
                                <Input
                                  aria-label={`Scene ${idx + 1} stat value`}
                                  value={scene.statValue ?? ''}
                                  onChange={(e) =>
                                    updateScene(idx, {
                                      statValue: e.target.value || undefined,
                                    })
                                  }
                                  placeholder="KPI (e.g. 3.2x)"
                                  className="h-7 rounded-[5px] px-2 font-mono text-[11.5px]"
                                />
                                <Input
                                  aria-label={`Scene ${idx + 1} stat label`}
                                  value={scene.statLabel ?? ''}
                                  onChange={(e) =>
                                    updateScene(idx, {
                                      statLabel: e.target.value || undefined,
                                    })
                                  }
                                  placeholder="KPI label (optional)"
                                  className="h-7 rounded-[5px] px-2 text-[11.5px]"
                                />
                              </div>

                              <Input
                                aria-label={`Scene ${idx + 1} narration`}
                                value={scene.narration}
                                onChange={(e) => updateScene(idx, { narration: e.target.value })}
                                placeholder="Bottom caption bar narration"
                                className="h-7 rounded-[5px] px-2 text-[11.5px]"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </SmoothDisclosure>
                </div>
              </div>
            </section>

            {/* RIGHT PANEL: Live Interactive Cinema Preview & HD Export */}
            <section className="studio-panel flex flex-col">
              <div className="studio-panel-h justify-between border-b border-divider">
                <div className="flex items-center gap-2">
                  <MonitorPlay className="size-3.5 text-primary" aria-hidden="true" />
                  <h2>Live Cinema Preview</h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="studio-pill font-mono text-[10.5px]">
                    {canvasDims.width}x{canvasDims.height} · 30fps
                  </span>
                  <span className="studio-pill font-mono text-[10.5px]">
                    {storyboard.aspectRatio}
                  </span>
                </div>
              </div>

              <div className="studio-panel-b grid gap-4 pt-3.5">
                {/* Interactive Canvas viewport */}
                <div className="flex items-center justify-center rounded-[8px] border border-border bg-surface-sunken p-2.5">
                  <canvas
                    ref={(el) => {
                      canvasRef.current = el;
                      setCanvasEl(el);
                    }}
                    width={canvasDims.width}
                    height={canvasDims.height}
                    onClick={() => setIsPlaying((playing) => !playing)}
                    aria-label="Live video preview canvas"
                    className={cn(
                      'cursor-pointer rounded-[6px] border border-border/80 shadow-card',
                      storyboard.aspectRatio === '9:16'
                        ? 'aspect-[9/16] max-h-[460px] w-auto'
                        : 'aspect-video w-full',
                    )}
                  />
                </div>

                {/* Playback Transport Controls */}
                <div className="grid gap-2.5 rounded-[8px] border border-border bg-surface-subtle/60 p-3">
                  <div className="flex items-center gap-2.5">
                    <StudioTooltip content={isPlaying ? 'Pause live preview' : 'Play live preview'} side="top">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsPlaying((playing) => !playing)}
                      >
                        {isPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                        {isPlaying ? 'Pause' : 'Play'}
                      </Button>
                    </StudioTooltip>
                    <StudioTooltip content="Restart preview from 0:00" side="top">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          timeMsRef.current = 0;
                          setTimeMs(0);
                        }}
                      >
                        <RotateCcw aria-hidden="true" />
                        Reset
                      </Button>
                    </StudioTooltip>

                    <input
                      type="range"
                      aria-label="Timeline scrubber"
                      min={0}
                      max={totalDurationMs}
                      step={50}
                      value={Math.min(timeMs, totalDurationMs)}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        timeMsRef.current = val;
                        setTimeMs(val);
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-primary"
                    />

                    <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                      {formatDuration(timeMs / 1000)} / {formatDuration(totalDurationMs / 1000)}
                    </span>
                  </div>

                  {/* Clickable Scene Jump Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {storyboard.scenes.map((scene, idx) => {
                      const active = resolvedNow.sceneIndex === idx;
                      return (
                        <button
                          key={scene.id}
                          type="button"
                          onClick={() => jumpToScene(idx)}
                          className={cn(
                            'studio-press inline-flex h-6 max-w-[190px] items-center gap-1.5 rounded-[5px] border px-2 text-[11px] font-medium',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border bg-card text-muted-foreground hover:border-border-strong hover:text-foreground',
                          )}
                        >
                          <span className="font-mono text-[10px] opacity-80">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="truncate">{scene.eyebrow || scene.headline}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional Export Delivery Row */}
                <div className="grid gap-1.5">
                  <Label
                    htmlFor="export-screening-email"
                    className="mb-0 text-[12px] font-medium text-heading"
                  >
                    Also create tracked buyer screening for email (optional)
                  </Label>
                  <Input
                    id="export-screening-email"
                    type="email"
                    value={screeningEmail}
                    onChange={(e) => setScreeningEmail(e.target.value)}
                    placeholder="buyer@northwind.cloud"
                    className="h-9 rounded-[6px] px-3 text-[12.5px]"
                  />
                </div>

                {/* Render & Export Primary CTA */}
                <div className="grid gap-2.5">
                  <Button
                    type="button"
                    size="lg"
                    className="w-full"
                    loading={exporting}
                    onClick={() => void handleRenderAndExport()}
                  >
                    {!exporting ? <Send aria-hidden="true" /> : null}
                    {exporting
                      ? `${exportStage} (${exportPct}%)`
                      : 'Render & Export to Elephant Storage'}
                  </Button>

                  {exporting ? (
                    <div className="grid gap-1.5" role="status" aria-live="polite">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                        <div
                          className="h-full rounded-full bg-primary transition-[width] duration-150"
                          style={{ width: `${Math.max(4, exportPct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground">
                        <span>{exportStage}</span>
                        <span className="tabular-nums">{exportPct}%</span>
                      </div>
                    </div>
                  ) : null}

                  {exportError ? (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
                    >
                      <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      <span>{exportError}</span>
                    </p>
                  ) : null}

                  {/* Published to Elephant Storage Confirmation Card */}
                  {exportResult ? (
                    <div className="grid gap-3 rounded-[8px] border border-success-text/25 bg-success-soft/50 p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-success-text"
                            aria-hidden="true"
                          />
                          <div>
                            <p className="text-[13px] font-semibold text-heading">
                              Published to Elephant Storage
                            </p>
                            <p className="text-[12px] text-muted-foreground">
                              {exportResult.title} · {formatBytes(exportResult.bytesStored)} ·{' '}
                              {formatDuration(exportResult.durationMs / 1000)}
                            </p>
                          </div>
                        </div>
                        <span className="studio-pill">
                          <span
                            className="studio-pill-dot"
                            style={{ backgroundColor: 'var(--studio-green)' }}
                          />
                          {exportResult.hasDirectMedia ? 'HD Video Stored' : 'Poster + Storyboard'}
                        </span>
                      </div>

                      {exportResult.screeningUrl ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border bg-card px-2.5 py-1.5 text-[12px]">
                          <span className="truncate font-mono text-[11.5px] text-foreground">
                            Screening link: {exportResult.screeningUrl}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              void handleCopy(
                                'screening-url',
                                exportResult.screeningUrl || '',
                                'screening link',
                              )
                            }
                          >
                            {copiedKey === 'screening-url' ? (
                              <Check aria-hidden="true" />
                            ) : (
                              <Copy aria-hidden="true" />
                            )}
                            Copy link
                          </Button>
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2">
                        <Button asChild size="sm">
                          <Link to={`/videos/${exportResult.videoId}`}>
                            <Play aria-hidden="true" />
                            Watch Video
                          </Link>
                        </Button>
                        <Button asChild variant="secondary" size="sm">
                          <Link to={`/screenings/new?videos=${encodeURIComponent(exportResult.videoId)}`}>
                            <MonitorPlay aria-hidden="true" />
                            Create Screening
                          </Link>
                        </Button>
                        <Button asChild variant="secondary" size="sm">
                          <Link to="/library">
                            <Film aria-hidden="true" />
                            Open Videos Library
                          </Link>
                        </Button>
                        {localVideoUrl ? (
                          <Button asChild variant="secondary" size="sm">
                            <a
                              href={localVideoUrl}
                              download={`${slugifyFilename(exportResult.title)}.${localVideoExt}`}
                            >
                              <Download aria-hidden="true" />
                              Download .{localVideoExt}
                            </a>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          </div>

          {/* BOTTOM PANEL: Videos in Elephant Storage */}
          <section className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div className="flex items-center gap-2">
                <Film className="size-3.5 text-primary" aria-hidden="true" />
                <h2>Videos in Elephant Storage</h2>
              </div>
              <Link
                to="/library"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-link no-underline hover:underline"
              >
                Open full library
                <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </div>

            <div className="studio-panel-b pt-3.5">
              {videosQuery.isPending ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="overflow-hidden rounded-[8px] border border-border bg-surface-subtle"
                    >
                      <div className="vx-skeleton aspect-video w-full" />
                      <div className="grid gap-1.5 p-2.5">
                        <div className="vx-skeleton h-3.5 w-3/4 rounded" />
                        <div className="vx-skeleton h-3 w-1/2 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : !videosQuery.data || videosQuery.data.items.length === 0 ? (
                <div className="rounded-[8px] border border-dashed border-border-strong bg-surface-subtle/40 px-4 py-8 text-center">
                  <p className="text-[13px] font-medium text-heading">
                    No videos published in Elephant Storage yet
                  </p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Click &quot;Render &amp; Export to Elephant Storage&quot; above to render your
                    first HD proof reel directly into Elephant Videos.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {videosQuery.data.items.map((video) => (
                    <article
                      key={video.id}
                      className="flex flex-col overflow-hidden rounded-[8px] border border-border bg-card transition-colors hover:border-border-strong"
                    >
                      <Link
                        to={`/videos/${video.id}`}
                        className="relative block aspect-video w-full overflow-hidden bg-averse no-underline"
                      >
                        {video.posterUrl ? (
                          <img
                            src={video.posterUrl}
                            alt={video.title}
                            loading="lazy"
                            className="size-full object-cover"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center bg-averse text-white/80">
                            <Clapperboard className="size-6" aria-hidden="true" />
                          </div>
                        )}
                        {video.durationMs ? (
                          <span className="absolute right-2 bottom-2 rounded-[4px] bg-averse-deep/85 px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-white">
                            {formatDuration(video.durationMs / 1000)}
                          </span>
                        ) : null}
                      </Link>
                      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                        <div className="min-w-0">
                          <Link
                            to={`/videos/${video.id}`}
                            className="line-clamp-1 text-[12.5px] font-semibold text-heading no-underline hover:text-primary"
                          >
                            {video.title}
                          </Link>
                          <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                            {video.customers[0]?.name || video.ownerName || 'Elephant Storage'}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 border-t border-divider pt-2 text-[11.5px]">
                          <Link
                            to={`/videos/${video.id}`}
                            className="inline-flex items-center gap-1 font-medium text-link no-underline hover:underline"
                          >
                            <Play className="size-3" aria-hidden="true" />
                            Watch
                          </Link>
                          <Link
                            to={`/screenings/new?videos=${encodeURIComponent(video.id)}`}
                            className="text-muted-foreground no-underline hover:text-foreground"
                          >
                            Create screening
                          </Link>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      ) : activeTab === 'connect' ? (
        /* =================================================================== */
        /* TAB 2: CONNECT CLAUDE (PLUG & PLAY)                                 */
        /* =================================================================== */
        <div className="grid gap-5">
          {/* PANEL 1: Claude.ai, Claude Desktop & Mobile */}
          <section className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
                <h2>Claude.ai, Claude Desktop &amp; Mobile</h2>
              </div>
              <span className="studio-pill">
                <span
                  className="studio-pill-dot"
                  style={{ backgroundColor: 'var(--studio-green)' }}
                />
                Uses Your Claude Pro / Max / Team / Enterprise License
              </span>
            </div>

            <div className="studio-panel-b grid gap-4 pt-3.5">
              <p className="max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
                Connect your existing Claude subscription directly to Elephant over Remote MCP with
                OAuth 2.1 + PKCE. Zero Anthropic API key required: every conversation runs on your
                Claude plan with instant access to all {tools.length} live Elephant tools.
              </p>

              {/* Remote MCP URL box */}
              <div className="flex flex-col gap-2.5 rounded-[8px] border border-border bg-surface-subtle p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                    Elephant Remote MCP Connector URL
                  </p>
                  <code className="mt-1 block break-all text-[13.5px] font-medium text-heading">
                    {mcpUrl}
                  </code>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StudioTooltip content="Copy Remote MCP endpoint URL" side="top">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void handleCopy('mcp-url', mcpUrl, 'Remote MCP URL')}
                    >
                      {copiedKey === 'mcp-url' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                      Copy URL
                    </Button>
                  </StudioTooltip>
                  <StudioTooltip content="Open Claude Connector settings in a new tab" side="top">
                    <Button asChild variant="secondary" size="sm">
                      <a href={connectorsUrl} target="_blank" rel="noopener noreferrer">
                        Open Claude Connectors
                        <ExternalLink aria-hidden="true" />
                      </a>
                    </Button>
                  </StudioTooltip>
                  <StudioTooltip content="Verify OAuth discovery and live MCP tool handshake" side="top">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={selfTestMutation.isPending}
                      onClick={() => selfTestMutation.mutate()}
                    >
                      {!selfTestMutation.isPending ? <Activity aria-hidden="true" /> : null}
                      Test Live MCP Server
                    </Button>
                  </StudioTooltip>
                </div>
              </div>

              {/* Live MCP Self-Test Diagnostics */}
              {selfTestResult ? (
                <div
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-3 rounded-[8px] border px-3.5 py-2.5 text-[12px]',
                    selfTestResult.ok
                      ? 'border-success-text/25 bg-success-soft/50 text-heading'
                      : 'border-danger/25 bg-danger-soft text-danger',
                  )}
                >
                  <div className="flex items-center gap-2 font-medium">
                    {selfTestResult.ok ? (
                      <CheckCircle2 className="size-4 text-success-text" aria-hidden="true" />
                    ) : (
                      <CircleAlert className="size-4 text-danger" aria-hidden="true" />
                    )}
                    <span>
                      {selfTestResult.serverName} · MCP {selfTestResult.protocolVersion}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11.5px] text-muted-foreground">
                    <span>{selfTestResult.toolCount} tools ready</span>
                    <span>
                      OAuth discovery: {selfTestResult.oauthDiscoveryOk ? 'verified' : 'missing'}
                    </span>
                    <span className="tabular-nums">{selfTestResult.latencyMs} ms</span>
                  </div>
                </div>
              ) : null}

              {/* Crystal-clear 3-step visual strip */}
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-[8px] border border-border bg-card p-3.5">
                  <span className="font-mono text-[11px] font-semibold text-primary">01</span>
                  <h3 className="mt-1 text-[13px] font-semibold text-heading">
                    Copy Connector URL
                  </h3>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    Copy the Elephant Remote MCP URL above. No API billing or separate keys needed.
                  </p>
                </div>
                <div className="rounded-[8px] border border-border bg-card p-3.5">
                  <span className="font-mono text-[11px] font-semibold text-primary">02</span>
                  <h3 className="mt-1 text-[13px] font-semibold text-heading">
                    Paste in Claude Connectors
                  </h3>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    In Claude Settings -&gt; Connectors -&gt; Add Custom Connector, name it{' '}
                    <strong className="font-medium text-heading">Elephant</strong> and paste the URL.
                  </p>
                </div>
                <div className="rounded-[8px] border border-border bg-card p-3.5">
                  <span className="font-mono text-[11px] font-semibold text-primary">03</span>
                  <h3 className="mt-1 text-[13px] font-semibold text-heading">
                    Click Connect &amp; Approve
                  </h3>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    Sign in to Elephant once and approve OAuth 2.1 access. Works across Claude web,
                    Desktop, and Mobile.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* PANEL 2: Claude Code CLI & Active Sessions */}
          <section className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div className="flex items-center gap-2">
                <Terminal className="size-3.5 text-primary" aria-hidden="true" />
                <h2>Claude Code CLI &amp; Active Claude Sessions</h2>
              </div>
              <span className="studio-pill font-mono text-[11px]">
                {activeTokensCount} active
              </span>
            </div>

            <div className="studio-panel-b grid gap-4 pt-3.5">
              {/* Claude Code 1-line install command */}
              <div className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface-subtle p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                    Claude Code CLI (OAuth 2.1 interactive)
                  </p>
                  <code className="mt-1 block break-all text-[12.5px] text-heading">
                    {claudeCodeCommand}
                  </code>
                </div>
                <StudioTooltip content="Copy Claude Code MCP install command" side="top">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void handleCopy('claude-code-cmd', claudeCodeCommand, 'Claude Code command')
                    }
                  >
                    {copiedKey === 'claude-code-cmd' ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                    Copy Command
                  </Button>
                </StudioTooltip>
              </div>

              {/* Mint Personal Access Token inline form */}
              <form
                onSubmit={handleMintTokenSubmit}
                className="flex flex-col gap-2.5 rounded-[8px] border border-border bg-card p-3.5 sm:flex-row sm:items-end"
              >
                <div className="min-w-0 flex-1">
                  <Label
                    htmlFor="pat-label"
                    className="mb-1 text-[12px] font-medium text-heading"
                  >
                    Mint Personal Access Token (optional headless CLI / CI)
                  </Label>
                  <ErrorShakeField shakeKey={tokenLabelShakeKey} invalid={tokenLabelInvalid}>
                    <Input
                      id="pat-label"
                      value={tokenLabel}
                      aria-invalid={tokenLabelInvalid}
                      onChange={(e) => {
                        setTokenLabel(e.target.value);
                        if (tokenLabelInvalid) setTokenLabelInvalid(false);
                      }}
                      placeholder="e.g. Claude Code - MacBook Pro"
                      className={cn(
                        'h-8 rounded-[6px] px-2.5 text-[12.5px]',
                        tokenLabelInvalid && 'border-danger focus-visible:border-danger',
                      )}
                    />
                  </ErrorShakeField>
                </div>
                <Button
                  type="submit"
                  size="md"
                  loading={createTokenMutation.isPending}
                >
                  {!createTokenMutation.isPending ? <KeyRound aria-hidden="true" /> : null}
                  Generate Token
                </Button>
              </form>

              {/* One-time revealed minted token */}
              {mintedToken ? (
                <div className="grid gap-3 rounded-[8px] border border-warning-text/30 bg-warning-soft/50 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[12.5px] font-semibold text-heading">
                        Personal Access Token created: {mintedToken.record.label}
                      </p>
                      <p className="text-[11.5px] text-muted-foreground">
                        Copy this token now. For security, Elephant will not display it again.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setMintedToken(null)}
                    >
                      Dismiss
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border bg-card px-3 py-2">
                    <code className="break-all text-[12px] font-semibold text-heading">
                      {mintedToken.token}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void handleCopy('minted-pat', mintedToken.token, 'personal access token')
                      }
                    >
                      {copiedKey === 'minted-pat' ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                      Copy Token
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border bg-card px-3 py-2">
                    <code className="break-all text-[11.5px] text-muted-foreground">
                      {mintedToken.claudeCodeCommand}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void handleCopy(
                          'minted-pat-cmd',
                          mintedToken.claudeCodeCommand,
                          'Claude Code CLI command',
                        )
                      }
                    >
                      {copiedKey === 'minted-pat-cmd' ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                      Copy CLI Command
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Active Connected Sessions & Tokens Table */}
              <div className="overflow-x-auto rounded-[8px] border border-border">
                <table className="studio-tbl">
                  <thead>
                    <tr>
                      <th>Client &amp; Label</th>
                      <th>Kind</th>
                      <th>Last Used</th>
                      <th>Expires</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tokens.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[12.5px] text-muted-foreground">
                          No connected Claude sessions yet. Add Elephant in Claude Connectors or
                          mint a personal access token above.
                        </td>
                      </tr>
                    ) : (
                      tokens.map((tok) => {
                        const isRevoked = Boolean(tok.revokedAt);
                        return (
                          <tr key={tok.id}>
                            <td>
                              <div className="py-1.5">
                                <p className="font-medium text-heading">{tok.label}</p>
                                <p className="font-mono text-[11px] text-muted-foreground">
                                  {tok.clientName}
                                </p>
                              </div>
                            </td>
                            <td>
                              <span className="studio-pill">
                                <span
                                  className="studio-pill-dot"
                                  style={{
                                    backgroundColor: isRevoked
                                      ? 'var(--studio-gray)'
                                      : tok.kind === 'oauth'
                                        ? 'var(--studio-green)'
                                        : 'var(--studio-teal)',
                                  }}
                                />
                                {tok.kind === 'oauth' ? 'OAuth 2.1' : 'Personal'}
                              </span>
                            </td>
                            <td className="font-mono text-[11.5px] text-muted-foreground">
                              {safeFormatIso(tok.lastUsedAt, true)}
                            </td>
                            <td className="font-mono text-[11.5px] text-muted-foreground">
                              {tok.expiresAt ? safeFormatIso(tok.expiresAt) : 'No expiry'}
                            </td>
                            <td className="text-right">
                              {isRevoked ? (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  Revoked
                                </span>
                              ) : (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="text-danger hover:bg-danger-soft hover:text-danger"
                                  loading={
                                    revokeTokenMutation.isPending &&
                                    revokeTokenMutation.variables === tok.id
                                  }
                                  onClick={() => revokeTokenMutation.mutate(tok.id)}
                                >
                                  Revoke
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* PANEL 3: Direct In-App Claude Engine (Optional Anthropic API Key) */}
          <section className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div className="flex items-center gap-2">
                <KeyRound className="size-3.5 text-primary" aria-hidden="true" />
                <h2>Direct In-App Claude Engine (Optional Anthropic API Key)</h2>
              </div>
              <span className="studio-pill">
                <span
                  className="studio-pill-dot"
                  style={{
                    backgroundColor: status?.apiKey.configured
                      ? 'var(--studio-green)'
                      : 'var(--studio-amber)',
                  }}
                />
                {status?.apiKey.configured
                  ? `Connected: ${status.apiKey.maskedKey}`
                  : 'Using Built-in Cloud AI'}
              </span>
            </div>

            <div className="studio-panel-b grid gap-4 pt-3.5">
              <p className="max-w-3xl text-[12.5px] leading-relaxed text-muted-foreground">
                Connecting Claude.ai, Claude Desktop, and Claude Code above uses your Claude
                subscription with zero API key. Add an optional Anthropic API key here only if you
                want Elephant&apos;s in-app Video Studio storyboard generator to call Claude models
                directly instead of Built-in Cloud AI. Keys are stored encrypted on the server and
                never returned in full.
              </p>

              <form onSubmit={handleSaveApiKeySubmit} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_240px_auto]">
                <div>
                  <Label
                    htmlFor="anthropic-api-key"
                    className="mb-1 text-[12px] font-medium text-heading"
                  >
                    Anthropic API key
                  </Label>
                  <ErrorShakeField shakeKey={apiKeyShakeKey} invalid={apiKeyInvalid}>
                    <div className="relative">
                      <Input
                        id="anthropic-api-key"
                        type={showApiKey ? 'text' : 'password'}
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={apiKeyInvalid}
                        value={apiKeyInput}
                        onChange={(e) => {
                          setApiKeyInput(e.target.value);
                          if (apiKeyInvalid) setApiKeyInvalid(false);
                        }}
                        placeholder={
                          status?.apiKey.configured
                            ? `Replace ${status.apiKey.maskedKey}`
                            : 'sk-ant-api03-...'
                        }
                        className={cn(
                          'h-9 rounded-[6px] pl-3 pr-9 font-mono text-[12.5px]',
                          apiKeyInvalid && 'border-danger focus-visible:border-danger',
                        )}
                      />
                      <StudioTooltip content={showApiKey ? 'Hide API key' : 'Show API key'} side="top">
                        <button
                          type="button"
                          onClick={() => setShowApiKey((v) => !v)}
                          aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                          className="studio-press absolute inset-y-0 right-0 flex items-center px-2.5 text-muted-foreground hover:text-foreground"
                        >
                          {showApiKey ? (
                            <EyeOff className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Eye className="size-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </StudioTooltip>
                    </div>
                  </ErrorShakeField>
                </div>

                <div>
                  <Label
                    htmlFor="anthropic-model"
                    className="mb-1 text-[12px] font-medium text-heading"
                  >
                    Claude model
                  </Label>
                  <select
                    id="anthropic-model"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-[12.5px] text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                  >
                    {MODEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end gap-2">
                  <Button
                    type="submit"
                    size="md"
                    className="h-9"
                    loading={saveApiKeyMutation.isPending}
                  >
                    Save &amp; Verify Key
                  </Button>
                  {status?.apiKey.configured ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      className="h-9 text-danger hover:bg-danger-soft hover:text-danger"
                      loading={removeApiKeyMutation.isPending}
                      onClick={() => removeApiKeyMutation.mutate()}
                    >
                      Remove Key
                    </Button>
                  ) : null}
                </div>
              </form>

              {apiKeyNote ? (
                <p
                  role="status"
                  className={cn(
                    'flex items-center gap-2 rounded-[6px] border px-3 py-2 text-[12px]',
                    apiKeyNote.verified
                      ? 'border-success-text/25 bg-success-soft/50 text-success-text'
                      : 'border-danger/25 bg-danger-soft text-danger',
                  )}
                >
                  {apiKeyNote.verified ? (
                    <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{apiKeyNote.text}</span>
                </p>
              ) : null}
            </div>
          </section>
        </div>
      ) : (
        /* =================================================================== */
        /* TAB 3: MANAGE FROM CLAUDE (20 MCP TOOLS)                            */
        /* =================================================================== */
        <div className="grid gap-5">
          {/* Tool Filter Bar */}
          <section className="studio-panel">
            <div className="studio-panel-h flex-wrap justify-between gap-3 border-b border-divider">
              <div className="flex items-center gap-2">
                <Wrench className="size-3.5 text-primary" aria-hidden="true" />
                <h2>Live Elephant MCP Tools ({tools.length})</h2>
              </div>
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder="Search tools or prompts..."
                  className="h-8 rounded-[6px] pl-8 pr-2.5 text-[12px]"
                />
              </div>
            </div>

            <div className="studio-panel-b grid gap-4 pt-3.5">
              {/* Category pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {toolCategories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={cn(
                        'studio-press inline-flex h-6 items-center rounded-[5px] border px-2.5 text-[11.5px] font-medium',
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-surface-subtle text-muted-foreground hover:border-border-strong hover:text-foreground',
                      )}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {/* Grouped hairline tool grid */}
              {groupedTools.length === 0 ? (
                <p className="py-6 text-center text-[12.5px] text-muted-foreground">
                  No tools matched &quot;{toolSearch}&quot;.
                </p>
              ) : (
                <div className="grid gap-5">
                  {groupedTools.map(([category, items]) => (
                    <div key={category} className="grid gap-2.5">
                      <div className="flex items-center justify-between border-b border-divider pb-1.5">
                        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                          {category}
                        </h3>
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {items.length} {items.length === 1 ? 'tool' : 'tools'}
                        </span>
                      </div>
                      <div className="grid gap-2.5 md:grid-cols-2">
                        {items.map((tool) => (
                          <div
                            key={tool.name}
                            className="flex flex-col justify-between gap-3 rounded-[8px] border border-border bg-card p-3.5 transition-colors hover:border-border-strong"
                          >
                            <div className="grid gap-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <code className="truncate text-[12px] font-semibold text-heading">
                                  {tool.name}
                                </code>
                                <span className="studio-pill text-[10.5px]">{tool.category}</span>
                              </div>
                              <p className="text-[12px] leading-relaxed text-muted-foreground">
                                {tool.description}
                              </p>
                            </div>
                            <div className="flex items-center justify-between gap-2 rounded-[6px] border border-divider bg-surface-subtle/70 px-2.5 py-2">
                              <p className="line-clamp-2 flex-1 text-[11.5px] leading-snug text-foreground">
                                &quot;{tool.examplePrompt}&quot;
                              </p>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  void handleCopy(
                                    `tool-${tool.name}`,
                                    tool.examplePrompt,
                                    `prompt for ${tool.name}`,
                                  )
                                }
                              >
                                {copiedKey === `tool-${tool.name}` ? (
                                  <Check aria-hidden="true" />
                                ) : (
                                  <Copy aria-hidden="true" />
                                )}
                                Copy Prompt
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Live Claude Activity Audit Log */}
          <section className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div className="flex items-center gap-2">
                <Activity className="size-3.5 text-primary" aria-hidden="true" />
                <h2>Claude Activity Audit Log</h2>
              </div>
              <span className="studio-pill font-mono text-[11px]">
                {formatNumber(totalToolCalls)} total calls
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="studio-tbl">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Tool</th>
                    <th>Actor</th>
                    <th>Summary</th>
                    <th className="text-right">Latency</th>
                    <th className="text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentActivity.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-6 text-center text-[12.5px] text-muted-foreground"
                      >
                        No Claude MCP tool calls logged yet. Copy any workflow prompt above and run
                        it in Claude once connected.
                      </td>
                    </tr>
                  ) : (
                    recentActivity.map((entry) => (
                      <tr key={entry.id}>
                        <td className="whitespace-nowrap font-mono text-[11.5px] text-muted-foreground">
                          {safeFormatIso(entry.createdAt)}
                        </td>
                        <td>
                          <code className="text-[12px] font-medium text-heading">{entry.tool}</code>
                        </td>
                        <td className="font-mono text-[11.5px] text-muted-foreground">
                          {entry.actorEmail}
                        </td>
                        <td className="max-w-[340px] truncate text-[12px] text-foreground">
                          {entry.summary}
                        </td>
                        <td className="text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">
                          {entry.latencyMs} ms
                        </td>
                        <td className="text-right">
                          <span className="studio-pill">
                            <span
                              className="studio-pill-dot"
                              style={{
                                backgroundColor:
                                  entry.status === 'ok'
                                    ? 'var(--studio-green)'
                                    : 'var(--studio-red)',
                              }}
                            />
                            {entry.status === 'ok' ? 'OK' : 'Error'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      </DirectionalView>
    </div>
  );
}
