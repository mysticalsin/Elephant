import {
  Check,
  Copy,
  Cpu,
  Globe,
  Play,
  RefreshCw,
  Server,
  Sliders,
  Square,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import {
  DEFAULT_LM_STUDIO_URL,
  EDGE_AI_MODELS,
  LM_STUDIO_MODAL_EVENT,
  LOOPBACK_LM_STUDIO_URL,
  formatActiveModelLabel,
  generateWithElephantAi,
  openLmStudioModal,
  useLmStudioConfig,
  type AiProviderMode,
} from '@/lib/lm-studio';

export interface ActiveModelChipProps {
  onClick?: () => void;
  className?: string;
  compact?: boolean;
}

/**
 * Live active AI model status badge usable across Landing Studio, Chat, Docs, and E-Sign.
 * Displays local GPU sovereignty state or Elephant Edge AI model and opens the LM Studio modal on click.
 */
export function ActiveModelChip({ onClick, className, compact = false }: ActiveModelChipProps) {
  const { config, localStatus, localModels } = useLmStudioConfig({ autoProbe: true });
  const localReachable = localStatus === 'connected';
  const label = formatActiveModelLabel(config, localReachable, localModels);

  const isLocalActive = config.active_provider === 'lmstudio_local' && localReachable;
  const isFallback =
    config.active_provider === 'lmstudio_local' && !localReachable && config.fallback_to_edge;

  return (
    <button
      type="button"
      onClick={onClick ?? openLmStudioModal}
      data-testid="active-model-chip"
      className={cn(
        'inline-flex items-center gap-2 rounded-full border border-[#CCD5D0] bg-[#FFFFFF] px-3 py-1.5 text-left text-xs font-medium text-[#16232A] transition-colors hover:border-[#16232A] hover:bg-[#E9EEEA] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA] dark:hover:border-[#C7DF4E]',
        className,
      )}
      title="Configure Sovereign LM Studio or Elephant Edge AI"
    >
      <span
        className={cn(
          'inline-block size-2 shrink-0 rounded-full',
          isLocalActive
            ? 'bg-[#C7DF4E]'
            : isFallback
              ? 'bg-[#FF9A62]'
              : config.active_provider === 'lmstudio_remote'
                ? 'bg-[#FF9A62]'
                : 'bg-[#5B6B70]',
        )}
        aria-hidden="true"
      />
      <span className="font-mono text-[11px] uppercase tracking-wider text-[#5B6B70] dark:text-[#9FB0B5]">
        {isLocalActive ? 'LM Studio' : isFallback ? 'Edge Fallback' : config.active_provider === 'lmstudio_remote' ? 'Remote' : 'Edge AI'}
      </span>
      {!compact ? (
        <span className="max-w-[165px] truncate font-medium text-[#16232A] dark:text-[#FFFFFF]">
          {label}
        </span>
      ) : null}
    </button>
  );
}

export interface LmStudioModalProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const CORS_COMMAND = 'lms server start --cors';

/**
 * Sovereign AI & LM Studio Generator Modal.
 * Listens globally for `window` event `elephant:open-lm-studio` so any shell or studio surface can launch it.
 */
export function LmStudioModal({ open: controlledOpen, onOpenChange }: LmStudioModalProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  const {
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
  } = useLmStudioConfig({ autoProbe: false });

  const [activeTab, setActiveTab] = useState<AiProviderMode>(config.active_provider);
  const [localUrl, setLocalUrl] = useState(config.local_url || DEFAULT_LM_STUDIO_URL);
  const [remoteUrl, setRemoteUrl] = useState(config.remote_url || '');
  const [remoteApiKey, setRemoteApiKey] = useState('');
  const [selectedModel, setSelectedModel] = useState(config.default_model || '');
  const [temperature, setTemperature] = useState(config.temperature);
  const [fallbackToEdge, setFallbackToEdge] = useState(config.fallback_to_edge);
  const [copiedCors, setCopiedCors] = useState(false);
  const [probingRemote, setProbingRemote] = useState(false);
  const [remoteProbeError, setRemoteProbeError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  // Live streaming playground state
  const [playgroundPrompt, setPlaygroundPrompt] = useState(
    'Draft a 2-sentence executive headline and proof angle for a sovereign AI briefing tailored to a VP of Platform Engineering.',
  );
  const [playgroundOutput, setPlaygroundOutput] = useState('');
  const [playgroundStreaming, setPlaygroundStreaming] = useState(false);
  const [playgroundTokPerSec, setPlaygroundTokPerSec] = useState<number>(0);
  const [playgroundLatencyMs, setPlaygroundLatencyMs] = useState<number>(0);
  const [playgroundModelUsed, setPlaygroundModelUsed] = useState<string>('');
  const [playgroundError, setPlaygroundError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Global custom event listener so any button anywhere can open the modal
  useEffect(() => {
    const handleOpen = () => {
      setOpen(true);
    };
    window.addEventListener(LM_STUDIO_MODAL_EVENT, handleOpen);
    return () => {
      window.removeEventListener(LM_STUDIO_MODAL_EVENT, handleOpen);
    };
  }, [setOpen]);

  // Sync draft form fields when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(config.active_provider);
    setLocalUrl(config.local_url || DEFAULT_LM_STUDIO_URL);
    setRemoteUrl(config.remote_url || '');
    setSelectedModel(config.default_model || '');
    setTemperature(config.temperature);
    setFallbackToEdge(config.fallback_to_edge);
    setSavedBanner(null);
    void scanLocalModels(config.local_url || DEFAULT_LM_STUDIO_URL);
  }, [isOpen, config, scanLocalModels]);

  // Abort any in-flight playground stream on unmount or close
  useEffect(() => {
    if (!isOpen && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setPlaygroundStreaming(false);
    }
  }, [isOpen]);

  const handleCopyCors = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(CORS_COMMAND);
      setCopiedCors(true);
      setTimeout(() => setCopiedCors(false), 1800);
    } catch {
      setCopiedCors(false);
    }
  }, []);

  const handleScanLocal = useCallback(async () => {
    const res = await scanLocalModels(localUrl);
    if (res.reachable && res.models.length > 0 && (!selectedModel || selectedModel.startsWith('@cf/'))) {
      setSelectedModel(res.models[0]!.id);
    }
  }, [localUrl, scanLocalModels, selectedModel]);

  const handleProbeRemote = useCallback(async () => {
    if (!remoteUrl.trim()) {
      setRemoteProbeError('Enter a public HTTPS OpenAI-compatible base URL first.');
      return;
    }
    setProbingRemote(true);
    setRemoteProbeError(null);
    try {
      const res = await probeRemoteModels(remoteUrl, remoteApiKey);
      if (res.remote_models.length > 0) {
        setSelectedModel(res.remote_models[0]!.id);
      }
      if (res.remote_error) {
        setRemoteProbeError(res.remote_error);
      }
    } catch (err) {
      setRemoteProbeError(err instanceof Error ? err.message : 'Failed to probe remote server.');
    } finally {
      setProbingRemote(false);
    }
  }, [probeRemoteModels, remoteApiKey, remoteUrl]);

  const handleSave = useCallback(async () => {
    const resolvedModel =
      activeTab === 'edge_ai'
        ? selectedModel.startsWith('@cf/')
          ? selectedModel
          : EDGE_AI_MODELS[0]!.id
        : selectedModel;

    await saveConfig({
      active_provider: activeTab,
      local_url: localUrl.trim() || DEFAULT_LM_STUDIO_URL,
      remote_url: remoteUrl.trim(),
      default_model: resolvedModel,
      temperature,
      fallback_to_edge: fallbackToEdge,
      ...(remoteApiKey.trim() ? { remote_api_key: remoteApiKey.trim() } : {}),
    });
    setSavedBanner('AI routing profile saved.');
    setTimeout(() => setSavedBanner(null), 2600);
  }, [activeTab, fallbackToEdge, localUrl, remoteApiKey, remoteUrl, saveConfig, selectedModel, temperature]);

  const handleRunPlayground = useCallback(async () => {
    if (!playgroundPrompt.trim()) return;
    if (abortRef.current) abortRef.current.abort();

    const controller = new AbortController();
    abortRef.current = controller;
    setPlaygroundStreaming(true);
    setPlaygroundOutput('');
    setPlaygroundTokPerSec(0);
    setPlaygroundLatencyMs(0);
    setPlaygroundError(null);
    setPlaygroundModelUsed('');

    try {
      const result = await generateWithElephantAi({
        system:
          'You are the Rain executive editorial assistant inside Elephant. Be concise, crisp, and authoritative. Never use em dashes.',
        prompt: playgroundPrompt.trim(),
        temperature,
        maxTokens: 280,
        ...(remoteApiKey.trim() ? { remoteApiKey: remoteApiKey.trim() } : {}),
        configOverride: {
          active_provider: activeTab,
          local_url: localUrl.trim() || DEFAULT_LM_STUDIO_URL,
          remote_url: remoteUrl.trim(),
          default_model: selectedModel,
          temperature,
          fallback_to_edge: fallbackToEdge,
        },
        signal: controller.signal,
        onToken: (_delta, accumulated, stats) => {
          setPlaygroundOutput(accumulated);
          setPlaygroundTokPerSec(stats.tokensPerSecond);
          setPlaygroundLatencyMs(stats.latencyMs);
        },
      });
      setPlaygroundOutput(result.content);
      setPlaygroundTokPerSec(result.tokPerSec);
      setPlaygroundLatencyMs(result.latencyMs);
      setPlaygroundModelUsed(
        result.usedFallback ? `${result.model} (Edge Fallback)` : result.model,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setPlaygroundError(
          err instanceof Error ? err.message : 'Unable to stream response from selected provider.',
        );
      }
    } finally {
      setPlaygroundStreaming(false);
      abortRef.current = null;
    }
  }, [
    activeTab,
    fallbackToEdge,
    localUrl,
    playgroundPrompt,
    remoteApiKey,
    remoteUrl,
    selectedModel,
    temperature,
  ]);

  const handleStopPlayground = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPlaygroundStreaming(false);
  }, []);

  const isLocalConnected = localStatus === 'connected';

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        hideClose
        className="flex max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl border-[#CCD5D0] bg-[#FFFFFF] p-0 text-[#16232A] sm:p-0 dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
      >
        <div className="shrink-0 border-b border-[#CCD5D0] bg-[#16232A] px-6 py-5 text-[#FFFFFF] dark:border-[#2A3E48]">
          <div className="flex items-start justify-between gap-4">
            <DialogHeader className="gap-1 pr-0">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-[#C7DF4E]">
                <Cpu className="size-3.5" aria-hidden="true" />
                <span>Elephant Sovereign AI Engine</span>
              </div>
              <DialogTitle className="font-display text-2xl font-bold tracking-tight text-[#FFFFFF]">
                LM Studio &amp; Edge AI Gateway
              </DialogTitle>
              <DialogDescription className="text-sm text-[#E9EEEA]/80">
                Route generation directly to your local GPU in LM Studio with automatic failover to
                Elephant Edge AI.
              </DialogDescription>
            </DialogHeader>
            <DialogClose
              aria-label="Close"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C7DF4E]"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          {/* Provider Mode Tabs */}
          <div
            role="tablist"
            aria-label="AI Provider Modes"
            className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-[#0E171C] p-1"
          >
            {(
              [
                { id: 'lmstudio_local', label: 'Local GPU (LM Studio)', icon: Cpu },
                { id: 'lmstudio_remote', label: 'Remote Server', icon: Globe },
                { id: 'edge_ai', label: 'Elephant Edge AI', icon: Zap },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors',
                    selected
                      ? 'bg-[#C7DF4E] text-[#16232A]'
                      : 'text-[#E9EEEA]/80 hover:bg-[#243843] hover:text-[#FFFFFF]',
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 py-5">
          {/* TAB 1: LOCAL SOVEREIGN GPU */}
          {activeTab === 'lmstudio_local' ? (
            <div className="grid gap-4">
              {/* Live Status Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA] px-4 py-3 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-[#16232A]',
                      isLocalConnected ? 'bg-[#C7DF4E]' : 'bg-[#FF9A62]',
                    )}
                  >
                    <span className="size-1.5 rounded-full bg-[#16232A]" aria-hidden="true" />
                    {localStatus === 'probing'
                      ? 'Scanning local GPU...'
                      : isLocalConnected
                        ? 'Connected · Local · Private · $0'
                        : fallbackToEdge
                          ? 'Offline · Auto-fallback to Edge AI'
                          : 'Offline · Local GPU Unreachable'}
                  </span>
                  {isLocalConnected && localLatencyMs > 0 ? (
                    <span className="font-mono text-xs text-[#5B6B70] dark:text-[#9FB0B5]">
                      {localLatencyMs} ms
                    </span>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleScanLocal()}
                  loading={localStatus === 'probing'}
                  className="h-8 rounded-lg px-3 text-xs"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>Scan Local Models</span>
                </Button>
              </div>

              {/* Endpoint + Quick Loopback Switch */}
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <div className="grid gap-1">
                  <label
                    htmlFor="lm-local-url"
                    className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]"
                  >
                    Local OpenAI-Compatible Endpoint
                  </label>
                  <Input
                    id="lm-local-url"
                    value={localUrl}
                    onChange={(e) => setLocalUrl(e.target.value)}
                    placeholder={DEFAULT_LM_STUDIO_URL}
                    className="h-10 rounded-lg font-mono text-xs"
                  />
                </div>
                <div className="flex items-end gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setLocalUrl(DEFAULT_LM_STUDIO_URL)}
                    className="h-10 rounded-lg px-3 font-mono text-[11px]"
                  >
                    localhost
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setLocalUrl(LOOPBACK_LM_STUDIO_URL)}
                    className="h-10 rounded-lg px-3 font-mono text-[11px]"
                  >
                    127.0.0.1
                  </Button>
                </div>
              </div>

              {/* Local Model Selector */}
              <div className="grid gap-1">
                <label
                  htmlFor="lm-local-model"
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]"
                >
                  Loaded Local Model ({localModels.length} detected)
                </label>
                <select
                  id="lm-local-model"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 font-mono text-xs text-[#16232A] focus-visible:outline-2 focus-visible:outline-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                >
                  {localModels.length === 0 ? (
                    <option value={selectedModel}>
                      {selectedModel || 'Auto-select first loaded LM Studio model'}
                    </option>
                  ) : (
                    localModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))
                  )}
                </select>
                {localError ? (
                  <p className="text-xs text-[#8C3B10] dark:text-[#FF9A62]">{localError}</p>
                ) : null}
              </div>

              {/* 1-Click CORS Setup Command */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#CCD5D0] bg-[#16232A] px-4 py-3 text-[#E9EEEA]">
                <div className="flex items-center gap-2.5">
                  <Terminal className="size-4 shrink-0 text-[#C7DF4E]" aria-hidden="true" />
                  <div className="grid gap-0.5">
                    <span className="text-[11px] font-medium text-[#E9EEEA]/75">
                      Enable browser-direct CORS in LM Studio CLI
                    </span>
                    <code className="font-mono text-xs font-semibold text-[#C7DF4E]">
                      {CORS_COMMAND}
                    </code>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCors()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E9EEEA]/20 bg-[#243843] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] transition-colors hover:bg-[#C7DF4E] hover:text-[#16232A]"
                >
                  {copiedCors ? (
                    <>
                      <Check className="size-3.5" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" aria-hidden="true" />
                      <span>Copy Command</span>
                    </>
                  )}
                </button>
              </div>

              {/* Live Streaming Playground */}
              <div className="grid gap-2.5 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/60 p-4 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#16232A] dark:text-[#E9EEEA]">
                    Live Prompt Playground
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="rounded bg-[#16232A] px-2 py-0.5 text-[#C7DF4E]">
                      {playgroundTokPerSec > 0 ? `${playgroundTokPerSec} tok/s` : '0.0 tok/s'}
                    </span>
                    <span className="rounded bg-[#FFFFFF] px-2 py-0.5 text-[#16232A] dark:bg-[#243843] dark:text-[#E9EEEA]">
                      {playgroundLatencyMs > 0 ? `${playgroundLatencyMs} ms` : '0 ms'}
                    </span>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={playgroundPrompt}
                  onChange={(e) => setPlaygroundPrompt(e.target.value)}
                  className="w-full resize-none rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#16232A] focus-visible:outline-2 focus-visible:outline-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]"
                  placeholder="Test live token streaming from your local LM Studio GPU..."
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11px] text-[#5B6B70]">
                    {playgroundModelUsed ? `Model: ${playgroundModelUsed}` : 'Streams SSE live directly in browser'}
                  </span>
                  {playgroundStreaming ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={handleStopPlayground}
                      className="h-8 rounded-lg px-3 text-xs"
                    >
                      <Square className="size-3" aria-hidden="true" />
                      <span>Stop</span>
                    </Button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleRunPlayground()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#C7DF4E] px-3.5 text-xs font-semibold text-[#16232A] transition-colors hover:brightness-95"
                    >
                      <Play className="size-3" aria-hidden="true" />
                      <span>Stream Test</span>
                    </button>
                  )}
                </div>
                {playgroundError ? (
                  <p className="text-xs text-[#B42318]">{playgroundError}</p>
                ) : null}
                {playgroundOutput ? (
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] p-3 text-xs leading-relaxed text-[#16232A] dark:border-[#2A3E48] dark:bg-[#16232A] dark:text-[#E9EEEA]">
                    {playgroundOutput}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* TAB 2: REMOTE OPENAI-COMPATIBLE SERVER */}
          {activeTab === 'lmstudio_remote' ? (
            <div className="grid gap-4">
              <div className="grid gap-1">
                <label
                  htmlFor="lm-remote-url"
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]"
                >
                  Public HTTPS Base URL (OpenAI-Compatible /v1)
                </label>
                <div className="flex gap-2">
                  <Input
                    id="lm-remote-url"
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://gpu.your-domain.com/v1"
                    className="h-10 rounded-lg font-mono text-xs"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleProbeRemote()}
                    loading={probingRemote}
                    className="h-10 shrink-0 rounded-lg px-4 text-xs"
                  >
                    <Server className="size-3.5" aria-hidden="true" />
                    <span>Probe Models</span>
                  </Button>
                </div>
                <p className="text-xs text-[#5B6B70]">
                  Private IPs, loopback addresses, and link-local hosts are automatically blocked
                  for SSRF safety.
                </p>
              </div>

              <div className="grid gap-1">
                <label
                  htmlFor="lm-remote-key"
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]"
                >
                  Optional Bearer API Key (Session Only, Never Stored Plaintext)
                </label>
                <Input
                  id="lm-remote-key"
                  type="password"
                  value={remoteApiKey}
                  onChange={(e) => setRemoteApiKey(e.target.value)}
                  placeholder={config.has_remote_key ? 'Key status configured (enter to update)' : 'Optional bearer token'}
                  className="h-10 rounded-lg font-mono text-xs"
                />
              </div>

              {remoteReachable ? (
                <div className="flex items-center justify-between rounded-xl bg-[#C7DF4E] px-4 py-2.5 text-xs font-semibold text-[#16232A]">
                  <span>Remote server verified · {remoteModels.length} models discovered</span>
                  <span className="font-mono">{remoteLatencyMs} ms</span>
                </div>
              ) : null}

              {remoteProbeError || remoteError ? (
                <p className="rounded-lg border border-[#FF9A62] bg-[#FFE5D5] px-3 py-2 text-xs text-[#16232A]">
                  {remoteProbeError || remoteError}
                </p>
              ) : null}

              <div className="grid gap-1">
                <label
                  htmlFor="lm-remote-model"
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]"
                >
                  Remote Model Identifier
                </label>
                {remoteModels.length > 0 ? (
                  <select
                    id="lm-remote-model"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[#CCD5D0] bg-[#FFFFFF] px-3 font-mono text-xs text-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]"
                  >
                    {remoteModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="lm-remote-model"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    placeholder="e.g. qwen2.5-32b-instruct"
                    className="h-10 rounded-lg font-mono text-xs"
                  />
                )}
              </div>
            </div>
          ) : null}

          {/* TAB 3: ELEPHANT EDGE AI */}
          {activeTab === 'edge_ai' ? (
            <div className="grid gap-4">
              <div className="rounded-xl border border-[#CCD5D0] bg-[#E9EEEA] p-4 dark:border-[#2A3E48] dark:bg-[#0E171C]">
                <p className="text-xs font-semibold text-[#16232A] dark:text-[#FFFFFF]">
                  Always-On Elephant Edge AI
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#5B6B70] dark:text-[#9FB0B5]">
                  Hosted sovereign open-weight inference ready immediately across Landing Studio,
                  CRM synthesis, and executive drafting with zero local hardware setup.
                </p>
              </div>

              <div className="grid gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]">
                  Select Hosted Model
                </span>
                <div className="grid gap-2 sm:grid-cols-2">
                  {EDGE_AI_MODELS.map((m) => {
                    const active =
                      selectedModel === m.id ||
                      (!selectedModel.startsWith('@cf/') && m.id === EDGE_AI_MODELS[0]!.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedModel(m.id)}
                        className={cn(
                          'grid gap-1 rounded-xl border p-3.5 text-left transition-colors',
                          active
                            ? 'border-[#16232A] bg-[#16232A] text-[#FFFFFF]'
                            : 'border-[#CCD5D0] bg-[#FFFFFF] text-[#16232A] hover:border-[#16232A] dark:border-[#2A3E48] dark:bg-[#0E171C] dark:text-[#E9EEEA]',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">{m.name}</span>
                          {active ? (
                            <span className="rounded bg-[#C7DF4E] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#16232A]">
                              ACTIVE
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={cn(
                            'truncate font-mono text-[11px]',
                            active ? 'text-[#E9EEEA]/75' : 'text-[#5B6B70]',
                          )}
                        >
                          {m.id}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {/* Shared Controls: Temperature + Auto-Fallback */}
          <div className="grid gap-4 border-t border-[#CCD5D0] pt-4 sm:grid-cols-2 dark:border-[#2A3E48]">
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="lm-temperature"
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]"
                >
                  <Sliders className="size-3.5" aria-hidden="true" />
                  <span>Temperature</span>
                </label>
                <span className="font-mono text-xs font-semibold text-[#16232A] dark:text-[#C7DF4E]">
                  {temperature.toFixed(2)}
                </span>
              </div>
              <input
                id="lm-temperature"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="h-2 w-full accent-[#16232A] dark:accent-[#C7DF4E]"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#CCD5D0] bg-[#E9EEEA]/60 px-3.5 py-2.5 dark:border-[#2A3E48] dark:bg-[#0E171C]">
              <div className="grid gap-0.5">
                <span className="text-xs font-semibold text-[#16232A] dark:text-[#FFFFFF]">
                  Auto-fallback to Edge AI
                </span>
                <span className="text-[11px] text-[#5B6B70]">
                  Fail over seamlessly when local GPU is offline
                </span>
              </div>
              <input
                type="checkbox"
                checked={fallbackToEdge}
                onChange={(e) => setFallbackToEdge(e.target.checked)}
                className="size-4 accent-[#16232A]"
              />
            </label>
          </div>
        </div>

        <DialogFooter className="shrink-0 items-center justify-between border-t border-[#CCD5D0] bg-[#E9EEEA]/60 px-6 py-4 dark:border-[#2A3E48] dark:bg-[#0E171C]">
          <div className="text-xs font-medium text-[#16232A] dark:text-[#C7DF4E]">
            {savedBanner ?? 'Changes sync across Landing Studio and Elephant AI workflows.'}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>
              Close
            </Button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-9 items-center justify-center rounded-full bg-[#C7DF4E] px-5 text-sm font-semibold text-[#16232A] transition-colors hover:brightness-95 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save AI Settings'}
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
