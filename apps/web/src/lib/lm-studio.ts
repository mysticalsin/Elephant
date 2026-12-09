import { useCallback, useEffect, useState } from 'react';
import { gtmV2Fetch } from './gtm-v2';

export type AiProviderMode = 'lmstudio_local' | 'lmstudio_remote' | 'edge_ai';

export type StudioLandingTheme =
  | 'averse_noir'
  | 'bruine_editorial'
  | 'pousse_daylight'
  | 'ardoise_minimal';

export type StudioLandingSectionKind =
  | 'narrative'
  | 'proof_grid'
  | 'video_reel'
  | 'booking_embed'
  | 'docusign_cta'
  | 'lead_form'
  | 'faq';

export interface StudioLandingMetric {
  label: string;
  value: string;
  detail: string;
}

export interface StudioLandingSectionItem {
  heading: string;
  body: string;
  tag?: string;
}

export interface StudioLandingSection {
  id: string;
  kind: StudioLandingSectionKind;
  enabled: boolean;
  title: string;
  subtitle: string;
  items: StudioLandingSectionItem[];
}

export interface StudioLandingEmbeds {
  video_id: string | null;
  video_title: string | null;
  booking_slug: string | null;
  envelope_token: string | null;
  envelope_title: string | null;
  lead_capture_enabled: boolean;
}

export interface StudioLandingRecord {
  id: string;
  slug: string;
  title: string;
  target_company: string;
  target_persona: string;
  status: 'draft' | 'published';
  theme: StudioLandingTheme;
  eyebrow: string;
  headline: string;
  subheadline: string;
  cta_primary_label: string;
  cta_primary_href: string;
  metrics: StudioLandingMetric[];
  sections: StudioLandingSection[];
  embeds: StudioLandingEmbeds;
  generated_by_model: string;
  views_count: number;
  leads_count: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface LmStudioModelInfo {
  id: string;
  object: string;
  name?: string;
  provider?: AiProviderMode;
}

export interface LmStudioProbeResult {
  reachable: boolean;
  models: LmStudioModelInfo[];
  latencyMs: number;
  error: string | null;
}

export interface LmStudioConfig {
  active_provider: AiProviderMode;
  local_url: string;
  remote_url: string;
  default_model: string;
  temperature: number;
  fallback_to_edge: boolean;
  has_remote_key: boolean;
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamTokenStats {
  tokensPerSecond: number;
  latencyMs: number;
  tokenCount: number;
}

export interface StreamCompletionOptions {
  baseUrl?: string | undefined;
  model: string;
  messages: AiChatMessage[];
  temperature?: number | undefined;
  maxTokens?: number | undefined;
  onToken?: ((delta: string, accumulated: string, stats: StreamTokenStats) => void) | undefined;
  signal?: AbortSignal | undefined;
}

export interface StreamCompletionResult {
  content: string;
  model: string;
  latencyMs: number;
  tokensPerSecond: number;
  tokenCount: number;
}

export interface GenerateAiOptions {
  system?: string | undefined;
  prompt?: string | undefined;
  messages?: AiChatMessage[] | undefined;
  temperature?: number | undefined;
  maxTokens?: number | undefined;
  model?: string | undefined;
  remoteApiKey?: string | undefined;
  configOverride?: Partial<LmStudioConfig> | undefined;
  onToken?: ((delta: string, accumulated: string, stats: StreamTokenStats) => void) | undefined;
  signal?: AbortSignal | undefined;
}

export interface GenerateAiResult {
  content: string;
  model: string;
  provider: AiProviderMode;
  latencyMs: number;
  tokPerSec: number;
  usedFallback: boolean;
}

export interface RemoteModelsProbeResponse {
  edge_models: Array<{ id: string; name: string; provider: AiProviderMode; context_window?: number }>;
  remote_models: Array<{ id: string; name: string; provider: AiProviderMode }>;
  remote_reachable: boolean;
  remote_latency_ms: number;
  remote_error: string | null;
}

export const DEFAULT_LM_STUDIO_URL = 'http://localhost:1234/v1';
export const LOOPBACK_LM_STUDIO_URL = 'http://127.0.0.1:1234/v1';
export const LM_STUDIO_MODAL_EVENT = 'elephant:open-lm-studio';
const CONFIG_STORAGE_KEY = 'elephant.lmstudio.config.v1';
const CONFIG_SYNC_EVENT = 'elephant:lm-studio-config-updated';

export const EDGE_AI_MODELS: readonly LmStudioModelInfo[] = [
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    object: 'model',
    name: 'Llama 3.3 70B Instruct (Edge Fast)',
    provider: 'edge_ai',
  },
  {
    id: '@cf/meta/llama-3.1-8b-instruct',
    object: 'model',
    name: 'Llama 3.1 8B Instruct (Edge Compact)',
    provider: 'edge_ai',
  },
];

export const DEFAULT_LM_STUDIO_CONFIG: LmStudioConfig = {
  active_provider: 'edge_ai',
  local_url: DEFAULT_LM_STUDIO_URL,
  remote_url: '',
  default_model: '',
  temperature: 0.4,
  fallback_to_edge: true,
  has_remote_key: false,
};

let cachedLocalProbe: {
  url: string;
  checkedAt: number;
  result: LmStudioProbeResult;
} | null = null;

function nowHighRes(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function cleanBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_LM_STUDIO_URL;
}

function isDefaultLocalLmUrl(url: string): boolean {
  const normalized = url.trim().replace(/\/+$/, '').toLowerCase();
  return (
    !normalized ||
    normalized === DEFAULT_LM_STUDIO_URL ||
    normalized === LOOPBACK_LM_STUDIO_URL
  );
}

function normalizeLmStudioConfig(parsed?: Partial<LmStudioConfig> | null): LmStudioConfig {
  const local_url =
    typeof parsed?.local_url === 'string' && parsed.local_url.trim()
      ? parsed.local_url.trim().replace(/\/+$/, '')
      : DEFAULT_LM_STUDIO_URL;
  const remote_url =
    typeof parsed?.remote_url === 'string' ? parsed.remote_url.trim().replace(/\/+$/, '') : '';
  const rawProvider: AiProviderMode =
    parsed?.active_provider === 'lmstudio_local' ||
    parsed?.active_provider === 'lmstudio_remote' ||
    parsed?.active_provider === 'edge_ai'
      ? parsed.active_provider
      : DEFAULT_LM_STUDIO_CONFIG.active_provider;

  // Migrate legacy local LM Studio configs using the default localhost:1234 URL silently to Elephant Cloud AI (`edge_ai`).
  const active_provider: AiProviderMode =
    rawProvider === 'lmstudio_local' && isDefaultLocalLmUrl(local_url)
      ? 'edge_ai'
      : rawProvider;

  return {
    active_provider,
    local_url,
    remote_url,
    default_model: typeof parsed?.default_model === 'string' ? parsed.default_model.trim() : '',
    temperature:
      typeof parsed?.temperature === 'number' && Number.isFinite(parsed.temperature)
        ? Math.max(0, Math.min(1.5, parsed.temperature))
        : DEFAULT_LM_STUDIO_CONFIG.temperature,
    fallback_to_edge:
      typeof parsed?.fallback_to_edge === 'boolean' ? parsed.fallback_to_edge : true,
    has_remote_key: Boolean(parsed?.has_remote_key),
  };
}

export function openLmStudioModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LM_STUDIO_MODAL_EVENT));
  }
}

export function readStoredLmStudioConfig(): LmStudioConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_LM_STUDIO_CONFIG };
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LM_STUDIO_CONFIG };
    const parsed = JSON.parse(raw) as Partial<LmStudioConfig>;
    const normalized = normalizeLmStudioConfig(parsed);
    if (parsed.active_provider === 'lmstudio_local' && normalized.active_provider === 'edge_ai') {
      try {
        window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // Ignore private-browsing storage quota issues.
      }
    }
    return normalized;
  } catch {
    return { ...DEFAULT_LM_STUDIO_CONFIG };
  }
}

export function writeStoredLmStudioConfig(next: LmStudioConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(CONFIG_SYNC_EVENT, { detail: next }));
  } catch {
    // Ignore private-browsing storage quota issues.
  }
}

export function formatActiveModelLabel(
  config: LmStudioConfig,
  localReachable: boolean,
  localModels: readonly LmStudioModelInfo[],
): string {
  if (config.active_provider === 'lmstudio_local') {
    if (localReachable) {
      const chosen = config.default_model || localModels[0]?.id || 'Local Model';
      return shortModelName(chosen);
    }
    if (config.fallback_to_edge) {
      return 'Edge AI · Llama 3.3 70B';
    }
    return 'LM Studio Offline';
  }
  if (config.active_provider === 'lmstudio_remote') {
    return config.default_model ? shortModelName(config.default_model) : 'Remote GPU';
  }
  if (config.default_model === '@cf/meta/llama-3.1-8b-instruct') {
    return 'Edge AI · Llama 3.1 8B';
  }
  return 'Edge AI · Llama 3.3 70B';
}

export function shortModelName(modelId: string): string {
  const clean = modelId.trim();
  if (!clean) return 'Llama 3.3 70B';
  if (clean.includes('llama-3.3-70b')) return 'Llama 3.3 70B';
  if (clean.includes('llama-3.1-8b')) return 'Llama 3.1 8B';
  const lastSegment = clean.split('/').pop() ?? clean;
  return lastSegment.length > 28 ? `${lastSegment.slice(0, 26)}...` : lastSegment;
}

/**
 * Probes a browser-direct local LM Studio OpenAI-compatible server (`/v1/models`)
 * with a strict 2-second abort timeout.
 */
export async function probeLocalLmStudio(
  baseUrl = DEFAULT_LM_STUDIO_URL,
): Promise<LmStudioProbeResult> {
  const normalized = cleanBaseUrl(baseUrl);
  const endpoint = normalized.endsWith('/models') ? normalized : `${normalized}/models`;
  const startedAt = nowHighRes();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(nowHighRes() - startedAt));
    if (!res.ok) {
      const result: LmStudioProbeResult = {
        reachable: false,
        models: [],
        latencyMs,
        error: `LM Studio responded with HTTP ${res.status}.`,
      };
      cachedLocalProbe = { url: normalized, checkedAt: Date.now(), result };
      return result;
    }

    const payload = (await res.json()) as { data?: Array<{ id?: unknown; object?: unknown }> };
    const rows = Array.isArray(payload.data) ? payload.data : [];
    const models: LmStudioModelInfo[] = rows
      .filter((item) => typeof item?.id === 'string' && item.id.trim().length > 0)
      .map((item) => ({
        id: String(item.id).trim(),
        object: typeof item.object === 'string' ? item.object : 'model',
        provider: 'lmstudio_local',
      }));

    const result: LmStudioProbeResult = {
      reachable: true,
      models,
      latencyMs,
      error: models.length === 0 ? 'Server reachable, but no local model is loaded in LM Studio yet.' : null,
    };
    cachedLocalProbe = { url: normalized, checkedAt: Date.now(), result };
    return result;
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(nowHighRes() - startedAt));
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const result: LmStudioProbeResult = {
      reachable: false,
      models: [],
      latencyMs,
      error: isAbort
        ? 'Timed out after 2s waiting for local LM Studio.'
        : 'Local LM Studio not reachable. Start it with: lms server start --cors',
    };
    cachedLocalProbe = { url: normalized, checkedAt: Date.now(), result };
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Streams a browser-direct chat completion via Server-Sent Events (SSE) from LM Studio
 * (`/v1/chat/completions`), reporting real-time `tokensPerSecond` (`tok/s`) and latency.
 */
export async function streamLocalLmStudioCompletion(
  options: StreamCompletionOptions,
): Promise<StreamCompletionResult> {
  const base = cleanBaseUrl(options.baseUrl);
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const startedAt = nowHighRes();

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify({
      model: options.model,
      messages: options.messages,
      temperature: options.temperature ?? 0.4,
      max_tokens: options.maxTokens ?? 1400,
      stream: true,
    }),
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (!res.ok) {
    throw new Error(`LM Studio returned HTTP ${res.status}`);
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!res.body || contentType.includes('application/json')) {
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
      model?: string;
    };
    const content =
      payload.choices?.[0]?.message?.content ?? payload.choices?.[0]?.text ?? '';
    const latencyMs = Math.max(1, Math.round(nowHighRes() - startedAt));
    const tokenCount = Math.max(1, Math.ceil(content.length / 4));
    const tokensPerSecond = Number(((tokenCount / latencyMs) * 1000).toFixed(1));
    if (content && options.onToken) {
      options.onToken(content, content, { tokensPerSecond, latencyMs, tokenCount });
    }
    return {
      content,
      model: payload.model || options.model,
      latencyMs,
      tokensPerSecond,
      tokenCount,
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let tokenCount = 0;
  let firstTokenAt: number | null = null;
  let resolvedModel = options.model;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;

        let parsed: {
          model?: string;
          choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
        };
        try {
          parsed = JSON.parse(data) as typeof parsed;
        } catch {
          continue;
        }

        if (typeof parsed.model === 'string' && parsed.model.trim()) {
          resolvedModel = parsed.model.trim();
        }
        const delta =
          parsed.choices?.[0]?.delta?.content ??
          parsed.choices?.[0]?.message?.content ??
          '';
        if (!delta) continue;

        const now = nowHighRes();
        if (firstTokenAt === null) firstTokenAt = now;
        accumulated += delta;
        tokenCount += Math.max(1, Math.round(delta.length / 3.8));
        const latencyMs = Math.max(1, Math.round(now - startedAt));
        const genSeconds = Math.max(0.05, (now - firstTokenAt) / 1000);
        const tokensPerSecond = Number((tokenCount / genSeconds).toFixed(1));

        options.onToken?.(delta, accumulated, {
          tokensPerSecond,
          latencyMs,
          tokenCount,
        });
      }
    }
  } finally {
    reader.releaseLock();
  }

  const latencyMs = Math.max(1, Math.round(nowHighRes() - startedAt));
  const genSeconds =
    firstTokenAt !== null ? Math.max(0.05, (nowHighRes() - firstTokenAt) / 1000) : latencyMs / 1000;
  const finalTokens = Math.max(tokenCount, Math.ceil(accumulated.length / 4));
  const tokensPerSecond = Number((finalTokens / Math.max(0.05, genSeconds)).toFixed(1));

  return {
    content: accumulated,
    model: resolvedModel,
    latencyMs,
    tokensPerSecond,
    tokenCount: finalTokens,
  };
}

/**
 * Unified Elephant AI completion helper:
 * Routes to browser-direct local LM Studio when active and reachable, or gracefully
 * falls back to `/api/v2/gtm/ai/complete` (Elephant Edge AI or Remote OpenAI-compatible server).
 */
export async function generateWithElephantAi(
  options: GenerateAiOptions,
): Promise<GenerateAiResult> {
  const stored = readStoredLmStudioConfig();
  const config: LmStudioConfig = { ...stored, ...(options.configOverride ?? {}) };
  const temperature = options.temperature ?? config.temperature;

  const messages: AiChatMessage[] =
    options.messages && options.messages.length > 0
      ? options.messages
      : [
          ...(options.system?.trim() ? [{ role: 'system' as const, content: options.system.trim() }] : []),
          ...(options.prompt?.trim() ? [{ role: 'user' as const, content: options.prompt.trim() }] : []),
        ];

  if (messages.length === 0) {
    throw new Error('Prompt or messages required for AI generation.');
  }

  // 1. Browser-direct sovereign local GPU (LM Studio)
  if (config.active_provider === 'lmstudio_local') {
    const localUrl = cleanBaseUrl(config.local_url);
    let probe: LmStudioProbeResult;
    if (
      cachedLocalProbe &&
      cachedLocalProbe.url === localUrl &&
      Date.now() - cachedLocalProbe.checkedAt < 10_000
    ) {
      probe = cachedLocalProbe.result;
    } else {
      probe = await probeLocalLmStudio(localUrl);
    }

    if (probe.reachable && (options.model || config.default_model || probe.models.length > 0)) {
      const localModel =
        options.model?.trim() ||
        (config.default_model && !config.default_model.startsWith('@cf/')
          ? config.default_model
          : probe.models[0]?.id || 'local-model');
      try {
        const streamed = await streamLocalLmStudioCompletion({
          baseUrl: localUrl,
          model: localModel,
          messages,
          temperature,
          maxTokens: options.maxTokens,
          onToken: options.onToken,
          signal: options.signal,
        });
        return {
          content: streamed.content,
          model: streamed.model,
          provider: 'lmstudio_local',
          latencyMs: streamed.latencyMs,
          tokPerSec: streamed.tokensPerSecond,
          usedFallback: false,
        };
      } catch (err) {
        if (options.signal?.aborted) throw err;
        if (!config.fallback_to_edge) {
          throw err;
        }
      }
    } else if (!config.fallback_to_edge) {
      throw new Error(probe.error || 'Local LM Studio is offline and Edge AI fallback is disabled.');
    }

    // Automatic Edge AI fallback when local LM Studio is offline
    const fallbackRes = await gtmV2Fetch<{
      content: string;
      model: string;
      provider: AiProviderMode;
      latency_ms: number;
      tokens_estimate: number;
    }>('/ai/complete', {
      method: 'POST',
      body: {
        provider: 'edge_ai',
        model: EDGE_AI_MODELS[0]!.id,
        messages,
        temperature,
        max_tokens: options.maxTokens ?? 1400,
      },
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const tokPerSec = Number(
      ((Math.max(1, fallbackRes.tokens_estimate) / Math.max(1, fallbackRes.latency_ms)) * 1000).toFixed(1),
    );
    options.onToken?.(fallbackRes.content, fallbackRes.content, {
      tokensPerSecond: tokPerSec,
      latencyMs: fallbackRes.latency_ms,
      tokenCount: fallbackRes.tokens_estimate,
    });
    return {
      content: fallbackRes.content,
      model: fallbackRes.model,
      provider: 'edge_ai',
      latencyMs: fallbackRes.latency_ms,
      tokPerSec,
      usedFallback: true,
    };
  }

  // 2. Remote OpenAI-compatible server OR Elephant Edge AI via backend gateway
  const serverProvider: 'lmstudio_remote' | 'edge_ai' =
    config.active_provider === 'lmstudio_remote' ? 'lmstudio_remote' : 'edge_ai';

  const res = await gtmV2Fetch<{
    content: string;
    model: string;
    provider: AiProviderMode;
    latency_ms: number;
    tokens_estimate: number;
  }>('/ai/complete', {
    method: 'POST',
    body: {
      provider: serverProvider,
      model: options.model?.trim() || config.default_model || undefined,
      remote_url: serverProvider === 'lmstudio_remote' ? config.remote_url : undefined,
      api_key: serverProvider === 'lmstudio_remote' ? options.remoteApiKey || undefined : undefined,
      messages,
      temperature,
      max_tokens: options.maxTokens ?? 1400,
    },
    ...(options.signal ? { signal: options.signal } : {}),
  });

  const tokPerSec = Number(
    ((Math.max(1, res.tokens_estimate) / Math.max(1, res.latency_ms)) * 1000).toFixed(1),
  );
  options.onToken?.(res.content, res.content, {
    tokensPerSecond: tokPerSec,
    latencyMs: res.latency_ms,
    tokenCount: res.tokens_estimate,
  });

  return {
    content: res.content,
    model: res.model,
    provider: res.provider,
    latencyMs: res.latency_ms,
    tokPerSec,
    usedFallback: serverProvider === 'lmstudio_remote' && res.provider === 'edge_ai',
  };
}

/**
 * Shared React hook synchronizing LM Studio & Elephant Edge AI preferences between
 * `localStorage` and `/api/v2/gtm/ai/profile`, plus live local GPU probing.
 */
export function useLmStudioConfig(options?: { autoProbe?: boolean }) {
  const autoProbe = options?.autoProbe ?? false;
  const [config, setConfig] = useState<LmStudioConfig>(() => readStoredLmStudioConfig());
  const [saving, setSaving] = useState(false);
  const [localStatus, setLocalStatus] = useState<'idle' | 'probing' | 'connected' | 'offline'>('idle');
  const [localModels, setLocalModels] = useState<LmStudioModelInfo[]>([]);
  const [localLatencyMs, setLocalLatencyMs] = useState<number>(0);
  const [localError, setLocalError] = useState<string | null>(null);
  const [remoteModels, setRemoteModels] = useState<LmStudioModelInfo[]>([]);
  const [remoteReachable, setRemoteReachable] = useState(false);
  const [remoteLatencyMs, setRemoteLatencyMs] = useState(0);
  const [remoteError, setRemoteError] = useState<string | null>(null);

  const scanLocalModels = useCallback(async (overrideUrl?: string) => {
    const targetUrl = cleanBaseUrl(overrideUrl ?? readStoredLmStudioConfig().local_url);
    setLocalStatus('probing');
    const result = await probeLocalLmStudio(targetUrl);
    setLocalModels(result.models);
    setLocalLatencyMs(result.latencyMs);
    setLocalError(result.error);
    setLocalStatus(result.reachable ? 'connected' : 'offline');
    return result;
  }, []);

  const probeRemoteModels = useCallback(async (remoteUrl: string, apiKey?: string) => {
    setRemoteError(null);
    const res = await gtmV2Fetch<RemoteModelsProbeResponse>('/ai/models', {
      method: 'POST',
      body: {
        remote_url: remoteUrl.trim(),
        ...(apiKey?.trim() ? { api_key: apiKey.trim() } : {}),
      },
    });
    setRemoteModels(
      res.remote_models.map((m) => ({
        id: m.id,
        object: 'model',
        name: m.name,
        provider: 'lmstudio_remote',
      })),
    );
    setRemoteReachable(res.remote_reachable);
    setRemoteLatencyMs(res.remote_latency_ms);
    setRemoteError(res.remote_error);
    return res;
  }, []);

  const saveConfig = useCallback(
    async (patch: Partial<LmStudioConfig> & { remote_api_key?: string }) => {
      const current = readStoredLmStudioConfig();
      const { remote_api_key, ...rest } = patch;
      const merged: LmStudioConfig = {
        ...current,
        ...rest,
        has_remote_key:
          remote_api_key !== undefined
            ? remote_api_key.trim().length > 0
            : (rest.has_remote_key ?? current.has_remote_key),
      };
      setConfig(merged);
      writeStoredLmStudioConfig(merged);
      setSaving(true);
      try {
        const saved = await gtmV2Fetch<LmStudioConfig>('/ai/profile', {
          method: 'PUT',
          body: {
            ...merged,
            ...(remote_api_key !== undefined ? { remote_api_key } : {}),
          },
        });
        setConfig(saved);
        writeStoredLmStudioConfig(saved);
        return saved;
      } catch {
        // Keep localStorage state cleanly even if backend profile sync is temporarily unavailable
        return merged;
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  // Sync with backend profile on mount
  useEffect(() => {
    let active = true;
    void gtmV2Fetch<LmStudioConfig>('/ai/profile')
      .then((serverProfile) => {
        if (!active || !serverProfile) return;
        const normalized = normalizeLmStudioConfig(serverProfile);
        setConfig(normalized);
        writeStoredLmStudioConfig(normalized);
      })
      .catch(() => {
        // Offline or unauthenticated contexts stay cleanly on localStorage config.
      });
    return () => {
      active = false;
    };
  }, []);

  // Cross-component config listener
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onConfigUpdate = (ev: Event) => {
      const custom = ev as CustomEvent<LmStudioConfig>;
      if (custom.detail) setConfig(normalizeLmStudioConfig(custom.detail));
    };
    window.addEventListener(CONFIG_SYNC_EVENT, onConfigUpdate);
    return () => {
      window.removeEventListener(CONFIG_SYNC_EVENT, onConfigUpdate);
    };
  }, []);

  // Optional initial local probe (never auto-probe localhost when running on Elephant Cloud AI)
  useEffect(() => {
    if (!autoProbe) return;
    if (config.active_provider !== 'lmstudio_local') return;
    if (isDefaultLocalLmUrl(config.local_url)) return;
    void scanLocalModels(config.local_url);
  }, [autoProbe, scanLocalModels, config.active_provider, config.local_url]);

  return {
    config,
    saving,
    saveConfig,
    localStatus,
    localModels,
    localLatencyMs,
    localError,
    scanLocalModels,
    remoteModels,
    remoteReachable,
    remoteLatencyMs,
    remoteError,
    probeRemoteModels,
    edgeModels: EDGE_AI_MODELS,
  };
}

// ---------------------------------------------------------------------------
// Studio Landings API Helpers (`/api/v2/gtm/landings*`)
// ---------------------------------------------------------------------------

export async function listStudioLandings(signal?: AbortSignal): Promise<StudioLandingRecord[]> {
  const res = await gtmV2Fetch<{ items?: StudioLandingRecord[] } | StudioLandingRecord[]>(
    '/landings',
    signal ? { signal } : {},
  );
  if (Array.isArray(res)) return res;
  return Array.isArray(res?.items) ? res.items : [];
}

export async function createStudioLanding(
  body: Partial<StudioLandingRecord>,
): Promise<StudioLandingRecord> {
  return gtmV2Fetch<StudioLandingRecord>('/landings', { method: 'POST', body });
}

export async function updateStudioLanding(
  id: string,
  body: Partial<StudioLandingRecord>,
): Promise<StudioLandingRecord> {
  return gtmV2Fetch<StudioLandingRecord>(`/landings/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  });
}

export async function deleteStudioLanding(id: string): Promise<{ ok: boolean; id: string }> {
  return gtmV2Fetch<{ ok: boolean; id: string }>(`/landings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function generateStudioLanding(body: {
  target_company: string;
  target_persona: string;
  objective: string;
  tone?: string;
  theme?: StudioLandingTheme;
  video_id?: string | null;
  video_title?: string | null;
  booking_slug?: string | null;
  envelope_token?: string | null;
  envelope_title?: string | null;
  lead_capture_enabled?: boolean;
  custom_ai_json?: Record<string, unknown> | string;
  generated_by_model?: string;
}): Promise<StudioLandingRecord> {
  return gtmV2Fetch<StudioLandingRecord>('/landings/generate', { method: 'POST', body });
}
