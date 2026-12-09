import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  DatabaseBackup,
  FilePenLine,
  Globe,
  Info,
  KeyRound,
  Lock,
  Mail,
  Plug,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { isClientError, isTimedOutError } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  gtmV2Fetch,
  isGtmCoreUnavailable,
  isGtmCoreUnconfigured,
  isGtmForbidden,
} from '@/lib/gtm-v2';

const MICROCENTS_PER_DOLLAR = 1_000_000;

type FeatureFlagKey =
  | 'ai_generation'
  | 'linkedin_bridge'
  | 'linkedin_autopilot'
  | 'public_booking'
  | 'public_leads'
  | 'public_sign'
  | 'email_dispatch'
  | 'web_intel';

type RotateKeyScope = 'linkedin_tokens' | 'mcp_keys' | 'remote_ai_key' | 'all';

type AlertSeverity = 'critical' | 'warning' | 'info';

interface UserQuotaSnapshot {
  user_id: string;
  user_email: string;
  role: string;
  day_key: string;
  calls_today: number;
  daily_call_limit: number;
  spend_today_microcents: number;
  daily_spend_cap_cents: number;
  per_minute_limit: number;
  calls_last_minute: number;
  remaining_calls: number;
  remaining_spend_cents: number;
  pct_used: number;
  reset_at: string;
  updated_at: string;
}

interface ProviderCircuitRecord {
  id: string;
  provider: string;
  state: 'closed' | 'open' | 'half_open';
  consecutive_failures: number;
  opened_at: string | null;
  last_error: string | null;
  last_success_at: string | null;
  updated_at: string;
}

interface OpsAlertRecord {
  id: string;
  severity: AlertSeverity;
  kind: string;
  title: string;
  detail: string;
  actor_id: string | null;
  acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  created_at: string;
}

interface OpsHealthResponse {
  ok: boolean;
  flags: Partial<Record<FeatureFlagKey, boolean>>;
  circuit_breakers?: ProviderCircuitRecord[];
  open_alerts_count: number;
  my_quota?: UserQuotaSnapshot;
  audit_chain_valid: boolean;
}

interface OpsMyQuotaResponse {
  ok: boolean;
  quota: UserQuotaSnapshot;
}

interface OpsQuotasResponse {
  ok: boolean;
  quotas: UserQuotaSnapshot[];
}

interface OpsFlagsResponse {
  ok: boolean;
  flags: Partial<Record<FeatureFlagKey, boolean>>;
  updated_at?: string;
  updated_by?: string;
}

interface OpsAlertsResponse {
  ok: boolean;
  alerts: OpsAlertRecord[];
  open_count: number;
}

interface BackupCounts {
  records: number;
  meta: number;
  audit: number;
}

interface OpsBackupResponse {
  ok?: boolean;
  schema_version: string;
  tenant_id: string;
  created_at: string;
  created_by?: string;
  sha256: string;
  counts?: BackupCounts;
  records?: unknown[];
  meta?: unknown[];
  audit?: unknown[];
}

interface OpsRestoreResponse {
  ok: boolean;
  dry_run: boolean;
  verified: boolean;
  restored: boolean;
  sha256: string;
  counts?: BackupCounts;
}

interface OpsRotateKeysResponse {
  ok: boolean;
  scope: RotateKeyScope;
  revoked_linkedin_tokens: number;
  revoked_mcp_keys: number;
  cleared_ai_profiles: number;
  rotated_at: string;
}

interface BackupReceipt {
  filename: string;
  sha256: string;
  createdAt: string;
  counts: BackupCounts | null;
}

interface ParsedBackupFile {
  filename: string;
  sizeBytes: number;
  snapshot: Record<string, unknown>;
  schemaVersion: string | null;
  embeddedSha256: string | null;
  createdAt: string | null;
  counts: BackupCounts | null;
}

interface RestoreFeedback {
  dryRun: boolean;
  verified: boolean;
  sha256: string | null;
  counts: BackupCounts | null;
  message: string;
}

interface RotateReceipt {
  scope: RotateKeyScope;
  timestamp: string;
  summary: string;
}

interface KillSwitchDefinition {
  key: FeatureFlagKey;
  label: string;
  description: string;
  icon: typeof Bot;
  category?: string;
}

const KILL_SWITCH_DEFINITIONS: readonly KillSwitchDefinition[] = [
  {
    key: 'ai_generation',
    label: 'AI Generation',
    description: 'Cloud AI drafting, Elephant AI chat, enrichment, and synthesis calls.',
    icon: Sparkles,
  },
  {
    key: 'linkedin_bridge',
    label: 'LinkedIn Bridge',
    description: 'Chrome extension polling, inbox sync, and profile clip intake.',
    icon: Plug,
  },
  {
    key: 'linkedin_autopilot',
    label: 'LinkedIn Autopilot',
    description: 'Scheduled LinkedIn campaign steps and queued browser actions.',
    icon: Bot,
  },
  {
    key: 'public_booking',
    label: 'Public Booking',
    description: 'External /book/:slug scheduling pages and calendar slot intake.',
    icon: Calendar,
  },
  {
    key: 'public_leads',
    label: 'Public Lead Forms',
    description: 'Public landing page lead forms and inbound prospect capture.',
    icon: Globe,
  },
  {
    key: 'public_sign',
    label: 'Public E-Signature',
    description: 'External /esign/:token signing links and completion sealing.',
    icon: FilePenLine,
  },
  {
    key: 'email_dispatch',
    label: 'Email Dispatch',
    description: 'Outbound email outbox delivery and automated sequence dispatch.',
    icon: Mail,
  },
  {
    key: 'web_intel',
    label: 'Live Web Intelligence',
    description:
      'Server-side live web search and event attendee reverse-engineering via Monid free tier.',
    icon: Radar,
    category: 'Live Data',
  },
] as const;

const ROTATE_ACTIONS: readonly {
  scope: RotateKeyScope;
  label: string;
  description: string;
  blastRadius: string;
  destructive?: boolean;
}[] = [
  {
    scope: 'linkedin_tokens',
    label: 'Revoke All LinkedIn Tokens',
    description: 'Immediately invalidates every elbr_ Connect Token hash across all workspace users.',
    blastRadius:
      'All paired Chrome extensions will stop syncing until each user generates a new Connect Token.',
  },
  {
    scope: 'mcp_keys',
    label: 'Revoke All MCP Keys',
    description: 'Immediately revokes every scoped workspace MCP API key.',
    blastRadius:
      'External MCP clients and automation scripts will receive 401 until replacement keys are issued.',
  },
  {
    scope: 'remote_ai_key',
    label: 'Clear Remote AI Key',
    description: 'Clears the stored remote AI provider API key from all workspace AI profiles.',
    blastRadius:
      'Remote provider calls will fail closed until a fresh provider API key is configured.',
  },
  {
    scope: 'all',
    label: 'Rotate Everything',
    description:
      'Revokes all LinkedIn Connect Tokens, revokes all MCP API keys, and clears stored remote AI keys.',
    blastRadius:
      'All external extensions, MCP automations, and remote AI credentials will be invalidated immediately.',
    destructive: true,
  },
] as const;

const ROLLBACK_COMMAND = 'npx wrangler rollback -c apps/api/wrangler.elephant.jsonc';

const OPS_KEYS = {
  health: ['gtm-v2', 'ops', 'health'] as const,
  myQuota: ['gtm-v2', 'ops', 'my-quota'] as const,
  quotas: ['gtm-v2', 'ops', 'quotas'] as const,
  flags: ['gtm-v2', 'ops', 'flags'] as const,
  alerts: ['gtm-v2', 'ops', 'alerts'] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function shouldRetryOpsQuery(count: number, error: unknown): boolean {
  if (
    isClientError(error) ||
    isTimedOutError(error) ||
    isGtmForbidden(error) ||
    isGtmCoreUnconfigured(error) ||
    isGtmCoreUnavailable(error)
  ) {
    return false;
  }
  return count < 1;
}

function spendUsdFromMicrocents(microcents: number): number {
  if (!Number.isFinite(microcents) || microcents <= 0) return 0;
  return microcents / MICROCENTS_PER_DOLLAR;
}

function capUsdFromCents(cents: number): number {
  if (!Number.isFinite(cents) || cents <= 0) return 0;
  return cents / 100;
}

function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function formatPercent(used: number, cap: number): number {
  if (cap <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((used / cap) * 100)));
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Just now';
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function barColorClass(pct: number): string {
  if (pct >= 95) return 'bg-danger';
  if (pct >= 75) return 'bg-eclaircie';
  return 'bg-pousse';
}

function extractCounts(obj: Record<string, unknown>): BackupCounts | null {
  if (isRecord(obj.counts)) {
    const records = typeof obj.counts.records === 'number' ? obj.counts.records : null;
    const meta = typeof obj.counts.meta === 'number' ? obj.counts.meta : null;
    const audit = typeof obj.counts.audit === 'number' ? obj.counts.audit : null;
    if (records !== null && meta !== null && audit !== null) {
      return { records, meta, audit };
    }
  }
  if (Array.isArray(obj.records) && Array.isArray(obj.meta) && Array.isArray(obj.audit)) {
    return {
      records: obj.records.length,
      meta: obj.meta.length,
      audit: obj.audit.length,
    };
  }
  return null;
}

export default function GtmOpsPage() {
  const qc = useQueryClient();
  const { data: user, isLoading: userLoading } = useMe();

  const isAdmin = Boolean(user && user.role === 'admin');

  // Local interactive states
  const [togglingFlagKey, setTogglingFlagKey] = useState<FeatureFlagKey | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<
    Record<string, { calls: string; spendUsd: string }>
  >({});
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = useState<'open' | 'all'>('open');
  const [ackingAlertId, setAckingAlertId] = useState<string | null>(null);

  // Backup / Restore / Key Rotation / Runbook states
  const [lastBackup, setLastBackup] = useState<BackupReceipt | null>(null);
  const [parsedBackup, setParsedBackup] = useState<ParsedBackupFile | null>(null);
  const [backupFileError, setBackupFileError] = useState<string | null>(null);
  const [restoreFeedback, setRestoreFeedback] = useState<RestoreFeedback | null>(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [rotateConfirmScope, setRotateConfirmScope] = useState<RotateKeyScope | null>(null);
  const [lastRotation, setLastRotation] = useState<RotateReceipt | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Queries
  const healthQuery = useQuery({
    queryKey: OPS_KEYS.health,
    queryFn: ({ signal }) => gtmV2Fetch<OpsHealthResponse>('/ops/health', { signal }),
    retry: shouldRetryOpsQuery,
  });

  const myQuotaQuery = useQuery({
    queryKey: OPS_KEYS.myQuota,
    queryFn: ({ signal }) => gtmV2Fetch<OpsMyQuotaResponse>('/ops/my-quota', { signal }),
    retry: shouldRetryOpsQuery,
  });

  const flagsQuery = useQuery({
    queryKey: OPS_KEYS.flags,
    queryFn: ({ signal }) => gtmV2Fetch<OpsFlagsResponse>('/ops/flags', { signal }),
    retry: shouldRetryOpsQuery,
  });

  const quotasQuery = useQuery({
    queryKey: OPS_KEYS.quotas,
    queryFn: ({ signal }) => gtmV2Fetch<OpsQuotasResponse>('/ops/quotas', { signal }),
    enabled: isAdmin,
    retry: shouldRetryOpsQuery,
  });

  const alertsQuery = useQuery({
    queryKey: OPS_KEYS.alerts,
    queryFn: ({ signal }) => gtmV2Fetch<OpsAlertsResponse>('/ops/alerts', { signal }),
    enabled: isAdmin,
    retry: shouldRetryOpsQuery,
  });

  const adminAccessDenied =
    !isAdmin || isGtmForbidden(quotasQuery.error) || isGtmForbidden(alertsQuery.error);

  const myQuota: UserQuotaSnapshot = useMemo(() => {
    const resolved = myQuotaQuery.data?.quota ?? healthQuery.data?.my_quota;
    if (resolved) return resolved;
    return {
      user_id: user?.id ?? 'current-user',
      user_email: user?.email ?? 'Signed-in user',
      role: user?.role ?? 'member',
      day_key: new Date().toISOString().slice(0, 10),
      calls_today: 0,
      daily_call_limit: isAdmin ? 1000 : 120,
      spend_today_microcents: 0,
      daily_spend_cap_cents: isAdmin ? 2500 : 500,
      per_minute_limit: isAdmin ? 60 : 20,
      calls_last_minute: 0,
      remaining_calls: isAdmin ? 1000 : 120,
      remaining_spend_cents: isAdmin ? 2500 : 500,
      pct_used: 0,
      reset_at: '',
      updated_at: '',
    };
  }, [healthQuery.data?.my_quota, isAdmin, myQuotaQuery.data?.quota, user?.email, user?.id, user?.role]);

  const quotas = useMemo(() => quotasQuery.data?.quotas ?? [], [quotasQuery.data?.quotas]);
  const alerts = useMemo(() => alertsQuery.data?.alerts ?? [], [alertsQuery.data?.alerts]);
  const circuitBreakers = useMemo(
    () => healthQuery.data?.circuit_breakers ?? [],
    [healthQuery.data?.circuit_breakers],
  );
  const openCircuits = useMemo(
    () => circuitBreakers.filter((cb) => cb.state !== 'closed'),
    [circuitBreakers],
  );

  const flagsMap = flagsQuery.data?.flags ?? healthQuery.data?.flags ?? {};
  const auditChainValid = healthQuery.data?.audit_chain_valid ?? true;

  const activeKillSwitches = useMemo(
    () => KILL_SWITCH_DEFINITIONS.filter((def) => flagsMap[def.key] === false).length,
    [flagsMap],
  );

  const openAlerts = useMemo(
    () => alerts.filter((alert) => !alert.acknowledged),
    [alerts],
  );
  const displayedAlerts = alertFilter === 'open' ? openAlerts : alerts;

  const openAlertsCount =
    isAdmin && alertsQuery.data !== undefined
      ? alertsQuery.data.open_count
      : (healthQuery.data?.open_alerts_count ?? 0);

  const criticalAlertsCount = useMemo(
    () => openAlerts.filter((alert) => alert.severity === 'critical').length,
    [openAlerts],
  );

  // Mutations
  const toggleFlagMutation = useMutation({
    mutationFn: async ({ key, enabled }: { key: FeatureFlagKey; enabled: boolean }) =>
      gtmV2Fetch<OpsFlagsResponse>('/ops/flags', {
        method: 'PATCH',
        body: { flags: { [key]: enabled } },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OPS_KEYS.flags });
      void qc.invalidateQueries({ queryKey: OPS_KEYS.health });
    },
  });

  const updateQuotaMutation = useMutation({
    mutationFn: async ({
      userId,
      dailyCallLimit,
      dailySpendCapCents,
    }: {
      userId: string;
      dailyCallLimit: number;
      dailySpendCapCents: number;
    }) =>
      gtmV2Fetch<{ ok: boolean; quota: UserQuotaSnapshot }>(
        `/ops/quotas/${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          body: {
            daily_call_limit: dailyCallLimit,
            daily_spend_cap_cents: dailySpendCapCents,
          },
        },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OPS_KEYS.quotas });
      void qc.invalidateQueries({ queryKey: OPS_KEYS.myQuota });
      void qc.invalidateQueries({ queryKey: OPS_KEYS.health });
    },
  });

  const ackAlertMutation = useMutation({
    mutationFn: async (alertId: string) =>
      gtmV2Fetch<{ ok: boolean; alert: OpsAlertRecord }>(
        `/ops/alerts/${encodeURIComponent(alertId)}/ack`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OPS_KEYS.alerts });
      void qc.invalidateQueries({ queryKey: OPS_KEYS.health });
    },
  });

  const backupMutation = useMutation({
    mutationFn: async () => gtmV2Fetch<OpsBackupResponse>('/ops/backup', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OPS_KEYS.health });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async ({
      snapshot,
      dryRun,
    }: {
      snapshot: Record<string, unknown>;
      dryRun: boolean;
    }) =>
      gtmV2Fetch<OpsRestoreResponse>('/ops/restore', {
        method: 'POST',
        body: {
          snapshot,
          dry_run: dryRun,
        },
      }),
    onSuccess: (_data, vars) => {
      if (!vars.dryRun) {
        void qc.invalidateQueries({ queryKey: ['gtm-v2'] });
      }
    },
  });

  const rotateKeysMutation = useMutation({
    mutationFn: async (scope: RotateKeyScope) =>
      gtmV2Fetch<OpsRotateKeysResponse>('/ops/rotate-keys', {
        method: 'POST',
        body: { scope },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OPS_KEYS.health });
      void qc.invalidateQueries({ queryKey: OPS_KEYS.alerts });
    },
  });

  // Handlers
  function handleCopyText(key: string, text: string, label: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    toast.success({ title: `${label} copied` });
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 2000);
  }

  function handleRefreshAll() {
    void qc.invalidateQueries({ queryKey: ['gtm-v2', 'ops'] });
    toast.success({ title: 'Refreshing operational telemetry' });
  }

  async function handleToggleFlag(key: FeatureFlagKey, label: string, nextEnabled: boolean) {
    if (adminAccessDenied) return;
    setTogglingFlagKey(key);
    try {
      await toggleFlagMutation.mutateAsync({ key, enabled: nextEnabled });
      toast.success({
        title: nextEnabled ? `${label} resumed` : `${label} paused`,
        description: nextEnabled
          ? 'Capability is active across the workspace.'
          : 'Kill switch engaged immediately.',
      });
    } catch (err) {
      toast.error({
        title: `Could not update ${label}`,
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setTogglingFlagKey(null);
    }
  }

  function getQuotaDraft(row: UserQuotaSnapshot): { calls: string; spendUsd: string } {
    const existing = quotaDrafts[row.user_id];
    if (existing) return existing;
    return {
      calls: String(row.daily_call_limit),
      spendUsd: capUsdFromCents(row.daily_spend_cap_cents).toFixed(2),
    };
  }

  function setQuotaField(
    row: UserQuotaSnapshot,
    field: 'calls' | 'spendUsd',
    value: string,
  ) {
    setQuotaDrafts((prev) => {
      const current = prev[row.user_id] ?? {
        calls: String(row.daily_call_limit),
        spendUsd: capUsdFromCents(row.daily_spend_cap_cents).toFixed(2),
      };
      return {
        ...prev,
        [row.user_id]: {
          ...current,
          [field]: value,
        },
      };
    });
  }

  async function handleSaveQuota(row: UserQuotaSnapshot) {
    const draft = getQuotaDraft(row);
    const parsedCalls = Math.floor(Number(draft.calls));
    const parsedUsd = Number(draft.spendUsd);

    if (!Number.isFinite(parsedCalls) || parsedCalls < 0) {
      toast.error({ title: 'Daily call cap must be a valid non-negative integer.' });
      return;
    }
    if (!Number.isFinite(parsedUsd) || parsedUsd < 0) {
      toast.error({ title: 'Daily dollar cap must be a valid non-negative amount.' });
      return;
    }

    const dailySpendCapCents = Math.round(parsedUsd * 100);
    setSavingUserId(row.user_id);
    try {
      await updateQuotaMutation.mutateAsync({
        userId: row.user_id,
        dailyCallLimit: parsedCalls,
        dailySpendCapCents,
      });
      setQuotaDrafts((prev) => {
        const next = { ...prev };
        delete next[row.user_id];
        return next;
      });
      toast.success({
        title: `Saved AI quota for ${row.user_email}`,
        description: `Cap set to ${parsedCalls} calls/day and ${formatUsd(dailySpendCapCents / 100)}/day.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not update quota',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setSavingUserId(null);
    }
  }

  async function handleAckAlert(alert: OpsAlertRecord) {
    setAckingAlertId(alert.id);
    try {
      await ackAlertMutation.mutateAsync(alert.id);
      toast.success({
        title: 'Alert acknowledged',
        description: alert.title,
      });
    } catch (err) {
      toast.error({
        title: 'Could not acknowledge alert',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setAckingAlertId(null);
    }
  }

  async function handleDownloadBackup() {
    try {
      const response = await backupMutation.mutateAsync();
      const cleanSnapshot = Object.fromEntries(
        Object.entries(response).filter(([key]) => key !== 'ok'),
      );
      const serialized = JSON.stringify(cleanSnapshot, null, 2);
      const todayStamp = new Date().toISOString().slice(0, 10);
      const filename = `elephant-backup-${todayStamp}.json`;

      const blob = new Blob([serialized], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      setLastBackup({
        filename,
        sha256: response.sha256,
        createdAt: response.created_at || new Date().toISOString(),
        counts: response.counts ?? extractCounts(cleanSnapshot),
      });
      toast.success({
        title: 'Verified workspace backup downloaded',
        description: `${filename} (SHA-256 ${response.sha256.slice(0, 12)}...)`,
      });
    } catch (err) {
      toast.error({
        title: 'Backup export failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSelectBackupFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setRestoreFeedback(null);
    setBackupFileError(null);
    if (!file) {
      setParsedBackup(null);
      return;
    }

    try {
      const rawText = await file.text();
      const parsed: unknown = JSON.parse(rawText);
      if (!isRecord(parsed)) {
        setBackupFileError('Backup file must contain a JSON object snapshot.');
        setParsedBackup(null);
        return;
      }
      const snapshotObj = isRecord(parsed.snapshot) ? parsed.snapshot : parsed;
      const schemaVersion =
        typeof snapshotObj.schema_version === 'string' ? snapshotObj.schema_version : null;
      const embeddedSha256 =
        typeof snapshotObj.sha256 === 'string' ? snapshotObj.sha256 : null;
      const createdAt =
        typeof snapshotObj.created_at === 'string' ? snapshotObj.created_at : null;

      setParsedBackup({
        filename: file.name,
        sizeBytes: file.size,
        snapshot: snapshotObj,
        schemaVersion,
        embeddedSha256,
        createdAt,
        counts: extractCounts(snapshotObj),
      });
    } catch {
      setBackupFileError('Could not parse JSON. Choose a valid elephant-backup-*.json file.');
      setParsedBackup(null);
    }
  }

  async function handleRunRestore(dryRun: boolean) {
    if (!parsedBackup) return;
    try {
      const res = await restoreMutation.mutateAsync({
        snapshot: parsedBackup.snapshot,
        dryRun,
      });

      const summaryMessage = dryRun
        ? res.verified
          ? 'SHA-256 checksum matches snapshot contents. Safe to restore.'
          : 'Checksum verification failed. Do not restore this file.'
        : 'Workspace records, metadata, and audit log restored from verified snapshot.';

      setRestoreFeedback({
        dryRun,
        verified: res.verified,
        sha256: res.sha256 || parsedBackup.embeddedSha256,
        counts: res.counts ?? parsedBackup.counts,
        message: summaryMessage,
      });

      if (!dryRun) {
        setRestoreConfirmOpen(false);
        toast.success({
          title: 'Workspace snapshot restored',
          description: summaryMessage,
        });
      } else if (res.verified) {
        toast.success({
          title: 'Dry-run checksum verified',
          description: summaryMessage,
        });
      } else {
        toast.error({
          title: 'Checksum mismatch detected',
          description: summaryMessage,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore request failed.';
      setRestoreFeedback({
        dryRun,
        verified: false,
        sha256: parsedBackup.embeddedSha256,
        counts: null,
        message: msg,
      });
      toast.error({
        title: dryRun ? 'Dry-run verification failed' : 'Snapshot restore failed',
        description: msg,
      });
    }
  }

  async function handleConfirmRotateKeys() {
    if (!rotateConfirmScope) return;
    const scope = rotateConfirmScope;
    try {
      const res = await rotateKeysMutation.mutateAsync(scope);
      const parts: string[] = [];
      if (scope === 'linkedin_tokens' || scope === 'all') {
        parts.push(`${res.revoked_linkedin_tokens} LinkedIn tokens revoked`);
      }
      if (scope === 'mcp_keys' || scope === 'all') {
        parts.push(`${res.revoked_mcp_keys} MCP keys revoked`);
      }
      if (scope === 'remote_ai_key' || scope === 'all') {
        parts.push(`${res.cleared_ai_profiles} AI profile key(s) cleared`);
      }
      const summary = parts.join(' | ');

      setLastRotation({
        scope,
        timestamp: res.rotated_at || new Date().toISOString(),
        summary,
      });
      setRotateConfirmScope(null);
      toast.success({
        title: 'Emergency key rotation completed',
        description: summary,
      });
    } catch (err) {
      toast.error({
        title: 'Key rotation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const activeRotateAction = rotateConfirmScope
    ? (ROTATE_ACTIONS.find((item) => item.scope === rotateConfirmScope) ?? null)
    : null;

  const mySpendUsd = spendUsdFromMicrocents(myQuota.spend_today_microcents);
  const myCapUsd = capUsdFromCents(myQuota.daily_spend_cap_cents);
  const mySpendPct = formatPercent(mySpendUsd, myCapUsd);
  const myCallsPct = formatPercent(myQuota.calls_today, myQuota.daily_call_limit);
  const myQuotaBlocked =
    myQuota.remaining_calls <= 0 || myQuota.remaining_spend_cents <= 0;

  const nonForbiddenErrors = [
    healthQuery.error,
    myQuotaQuery.error,
    flagsQuery.error,
    isAdmin ? quotasQuery.error : null,
    isAdmin ? alertsQuery.error : null,
  ].filter((err) => err && !isGtmForbidden(err));

  return (
    <div className="space-y-8">
      <PageHeader
        title="Security & Ops"
        description="Monitor audit chain integrity, manage per-user AI quotas and cost caps, toggle feature kill switches, and run verified backups or emergency key rotation."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefreshAll}
            loading={healthQuery.isFetching || flagsQuery.isFetching || alertsQuery.isFetching}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Refresh Telemetry
          </Button>
        }
      />

      <GtmCoreStatusBanner errors={nonForbiddenErrors} />

      {/* Top Summary Strip */}
      <section aria-label="Operational summary" className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Audit Chain Status */}
        <article className="flex flex-col justify-between gap-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="flex items-start justify-between gap-2">
            <span
              className={cn(
                'inline-flex size-10 shrink-0 items-center justify-center rounded-2xl',
                auditChainValid ? 'bg-averse text-pousse' : 'bg-danger-soft text-danger',
              )}
            >
              {auditChainValid ? (
                <ShieldCheck className="size-5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="size-5" aria-hidden="true" />
              )}
            </span>
            <Badge
              tone={auditChainValid ? 'success' : 'danger'}
              className="rounded-[6px] font-mono text-[0.65rem]"
            >
              {healthQuery.isLoading
                ? 'Checking...'
                : auditChainValid
                  ? 'Verified'
                  : 'Tamper Alert'}
            </Badge>
          </div>
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
              Audit Chain Status
            </p>
            {healthQuery.isLoading ? (
              <Skeleton className="mt-2 h-6 w-28" />
            ) : (
              <p className="mt-1 text-xl font-semibold text-heading">
                {auditChainValid ? 'Hash Chain Intact' : 'Verification Failed'}
              </p>
            )}
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {openCircuits.length > 0
                ? `${openCircuits.length} provider circuit(s) degraded`
                : 'Tamper-evident SHA-256 ledger'}
            </p>
          </div>
        </article>

        {/* Card 2: Open Alerts Count */}
        <article className="flex flex-col justify-between gap-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="flex items-start justify-between gap-2">
            <span
              className={cn(
                'inline-flex size-10 shrink-0 items-center justify-center rounded-2xl',
                openAlertsCount > 0 ? 'bg-eclaircie-soft text-averse' : 'bg-pousse-soft text-averse',
              )}
            >
              <Bell className="size-5" aria-hidden="true" />
            </span>
            <Badge
              tone={criticalAlertsCount > 0 ? 'danger' : openAlertsCount > 0 ? 'warning' : 'success'}
              className="rounded-[6px] font-mono text-[0.65rem]"
            >
              {criticalAlertsCount > 0
                ? `${criticalAlertsCount} Critical`
                : openAlertsCount > 0
                  ? 'Needs Review'
                  : 'All Clear'}
            </Badge>
          </div>
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
              Open Alerts
            </p>
            {healthQuery.isLoading && alertsQuery.isLoading ? (
              <Skeleton className="mt-2 h-6 w-16" />
            ) : (
              <p className="mt-1 text-2xl font-semibold tabular-nums text-heading">
                {openAlertsCount}
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              Live error, quota, and AI provider alerts
            </p>
          </div>
        </article>

        {/* Card 3: Active Kill Switches */}
        <article className="flex flex-col justify-between gap-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="flex items-start justify-between gap-2">
            <span
              className={cn(
                'inline-flex size-10 shrink-0 items-center justify-center rounded-2xl',
                activeKillSwitches > 0 ? 'bg-eclaircie text-averse' : 'bg-averse text-pousse',
              )}
            >
              <Activity className="size-5" aria-hidden="true" />
            </span>
            <Badge
              tone={activeKillSwitches > 0 ? 'warning' : 'success'}
              className="rounded-[6px] font-mono text-[0.65rem]"
            >
              {activeKillSwitches > 0 ? `${activeKillSwitches} Paused` : 'All Active'}
            </Badge>
          </div>
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
              Active Kill Switches
            </p>
            {flagsQuery.isLoading && healthQuery.isLoading ? (
              <Skeleton className="mt-2 h-6 w-20" />
            ) : (
              <p className="mt-1 text-2xl font-semibold tabular-nums text-heading">
                {activeKillSwitches}{' '}
                <span className="text-sm font-normal text-muted-foreground">
                  / {KILL_SWITCH_DEFINITIONS.length}
                </span>
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {activeKillSwitches === 0
                ? 'All platform capabilities running normally'
                : 'One or more surfaces are paused by policy'}
            </p>
          </div>
        </article>

        {/* Card 4: Your Daily AI Spend / Cap */}
        <article className="flex flex-col justify-between gap-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="flex items-start justify-between gap-2">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-pousse text-averse">
              <Sparkles className="size-5" aria-hidden="true" />
            </span>
            <Badge
              tone={myQuotaBlocked ? 'danger' : mySpendPct >= 75 ? 'warning' : 'neutral'}
              className="rounded-[6px] font-mono text-[0.65rem]"
            >
              {myQuotaBlocked ? 'Cap Reached' : `${mySpendPct}% Used`}
            </Badge>
          </div>
          <div className="space-y-2">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
              Your Daily AI Spend / Cap
            </p>
            {myQuotaQuery.isLoading && healthQuery.isLoading ? (
              <Skeleton className="h-6 w-32" />
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xl font-semibold tabular-nums text-heading">
                    {formatUsd(mySpendUsd)}{' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      / {formatUsd(myCapUsd)}
                    </span>
                  </p>
                  <span className="font-mono text-xs tabular-nums text-ardoise">
                    {myQuota.calls_today} / {myQuota.daily_call_limit} calls
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Your daily AI spend quota"
                  aria-valuenow={mySpendPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2 w-full overflow-hidden rounded-full bg-bruine"
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      barColorClass(mySpendPct),
                    )}
                    style={{ width: `${mySpendPct}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </article>
      </section>

      {/* Non-admin graceful view: Personal AI Quota card + clear privileges notice */}
      {!userLoading && adminAccessDenied ? (
        <section aria-label="My AI Quota and access scope" className="grid gap-4 lg:grid-cols-2">
          <article className="rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
                  Personal Metering
                </p>
                <h2 className="mt-1 text-lg font-semibold text-heading">My AI Quota</h2>
              </div>
              <Badge tone={myQuotaBlocked ? 'danger' : 'success'}>
                {myQuotaBlocked ? 'Daily Cap Reached' : 'Active'}
              </Badge>
            </div>

            <div className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-heading">Daily AI Calls</span>
                  <span className="font-mono tabular-nums text-ardoise">
                    {myQuota.calls_today} / {myQuota.daily_call_limit} calls ({myCallsPct}%)
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="My daily AI calls"
                  aria-valuenow={myCallsPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-bruine"
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      barColorClass(myCallsPct),
                    )}
                    style={{ width: `${myCallsPct}%` }}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-heading">Daily AI Spend</span>
                  <span className="font-mono tabular-nums text-ardoise">
                    {formatUsd(mySpendUsd)} / {formatUsd(myCapUsd)} ({mySpendPct}%)
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="My daily AI spend"
                  aria-valuenow={mySpendPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-bruine"
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      barColorClass(mySpendPct),
                    )}
                    style={{ width: `${mySpendPct}%` }}
                  />
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Signed in as <span className="font-medium text-heading">{myQuota.user_email}</span>.
                {myQuota.reset_at
                  ? ` Next quota reset: ${formatTimestamp(myQuota.reset_at)}.`
                  : ' Quotas reset automatically at UTC midnight.'}
              </p>
            </div>
          </article>

          <article className="flex flex-col justify-between gap-4 rounded-3xl border border-border bg-bruine/45 p-6">
            <div className="space-y-3">
              <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-averse text-pousse">
                <Lock className="size-5" aria-hidden="true" />
              </span>
              <h2 className="text-lg font-semibold text-heading">
                Workspace Administrator Controls
              </h2>
              <p className="text-sm leading-relaxed text-ardoise">
                You are viewing read-only operational health, feature flag status, and your
                personal AI quota. Toggling kill switches, editing team quotas, acknowledging
                alerts, exporting or restoring backups, and rotating workspace credentials require
                workspace administrator privileges.
              </p>
            </div>
            <p className="font-mono text-xs text-ardoise">
              Required role: admin (platform.admin)
            </p>
          </article>
        </section>
      ) : null}

      {/* Section 1: Feature Kill Switches */}
      <section aria-labelledby="ops-kill-switches-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
              Section 1 | Instant Circuit Breakers
            </p>
            <h2 id="ops-kill-switches-heading" className="mt-1 text-2xl font-semibold text-heading">
              Feature Kill Switches
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {adminAccessDenied
                ? 'Live read-only status of workspace capabilities and external public surfaces.'
                : 'Pause or resume high-impact AI, outreach, and public endpoints in one click.'}
            </p>
          </div>
          {flagsQuery.data?.updated_at ? (
            <span className="font-mono text-xs text-ardoise">
              Updated {formatTimestamp(flagsQuery.data.updated_at)}
              {flagsQuery.data.updated_by ? ` by ${flagsQuery.data.updated_by}` : ''}
            </span>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {KILL_SWITCH_DEFINITIONS.map((flag) => {
            const Icon = flag.icon;
            const enabled = flagsMap[flag.key] !== false;
            const busy = togglingFlagKey === flag.key;
            return (
              <article
                key={flag.key}
                className={cn(
                  'flex flex-col justify-between gap-4 rounded-3xl border p-5 shadow-(--shadow-card) transition-colors',
                  enabled
                    ? 'border-border bg-card'
                    : 'border-eclaircie bg-eclaircie-soft/35 dark:bg-card',
                )}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={cn(
                        'inline-flex size-10 shrink-0 items-center justify-center rounded-2xl',
                        enabled ? 'bg-averse text-pousse' : 'bg-eclaircie text-averse',
                      )}
                    >
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <Switch
                      checked={enabled}
                      disabled={adminAccessDenied || busy || flagsQuery.isLoading}
                      aria-label={`${flag.label} kill switch`}
                      onCheckedChange={(checked) => {
                        void handleToggleFlag(flag.key, flag.label, checked);
                      }}
                    />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-heading">{flag.label}</h3>
                      {flag.category ? (
                        <span className="rounded-md bg-bruine px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-ardoise dark:bg-muted dark:text-muted-foreground">
                          {flag.category}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {flag.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-border/70 pt-3">
                  <Badge
                    tone={enabled ? 'success' : 'warning'}
                    className="rounded-[6px] font-mono text-[0.65rem]"
                  >
                    {busy ? 'Updating...' : enabled ? 'Active' : 'Paused'}
                  </Badge>
                  <code className="font-mono text-[11px] text-ardoise">{flag.key}</code>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Admin-only sections below */}
      {!adminAccessDenied ? (
        <>
          {/* Section 2: Per-User AI Quotas & Cost Caps */}
          <section aria-labelledby="ops-quotas-heading" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
                  Section 2 | Cost Governance
                </p>
                <h2 id="ops-quotas-heading" className="mt-1 text-2xl font-semibold text-heading">
                  Per-User AI Quotas &amp; Cost Caps
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Inspect real-time daily AI consumption and update per-user call and dollar caps
                  inline to prevent runaway spend.
                </p>
              </div>
              <Badge tone="neutral" className="font-mono text-xs">
                {quotas.length} metered {quotas.length === 1 ? 'user' : 'users'}
              </Badge>
            </div>

            <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-(--shadow-card)">
              {quotasQuery.isLoading ? (
                <div className="space-y-3 p-6">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : quotas.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-medium text-heading">
                    No per-user AI quota records yet.
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Users appear here automatically as soon as they invoke Cloud AI or have an
                    admin quota configured.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-border bg-bruine/55 font-mono text-[11px] uppercase tracking-[0.12em] text-ardoise dark:bg-muted/40">
                        <th className="px-5 py-3.5 font-semibold">User</th>
                        <th className="px-4 py-3.5 font-semibold">Role</th>
                        <th className="px-4 py-3.5 font-semibold">Calls Today / Daily Cap</th>
                        <th className="px-4 py-3.5 font-semibold">Spend Today / Dollar Cap</th>
                        <th className="px-4 py-3.5 font-semibold">Status</th>
                        <th className="px-5 py-3.5 text-right font-semibold">Save</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/80">
                      {quotas.map((row) => {
                        const draft = getQuotaDraft(row);
                        const spendTodayUsd = spendUsdFromMicrocents(row.spend_today_microcents);
                        const capUsd = capUsdFromCents(row.daily_spend_cap_cents);
                        const callsPct = formatPercent(row.calls_today, row.daily_call_limit);
                        const spendPct = formatPercent(spendTodayUsd, capUsd);
                        const isBlocked =
                          row.remaining_calls <= 0 || row.remaining_spend_cents <= 0;
                        const isDirty =
                          draft.calls !== String(row.daily_call_limit) ||
                          draft.spendUsd !== capUsd.toFixed(2);
                        const isSaving = savingUserId === row.user_id;

                        return (
                          <tr
                            key={row.user_id}
                            className="transition-colors hover:bg-bruine/30 dark:hover:bg-muted/20"
                          >
                            <td className="px-5 py-4 align-middle">
                              <p className="font-medium text-heading">{row.user_email}</p>
                              <p className="font-mono text-[11px] text-ardoise">{row.user_id}</p>
                            </td>
                            <td className="px-4 py-4 align-middle">
                              <Badge
                                tone={row.role === 'admin' ? 'success' : 'neutral'}
                                className="rounded-[6px] font-mono text-[0.65rem] capitalize"
                              >
                                {row.role}
                              </Badge>
                            </td>
                            <td className="px-4 py-4 align-middle">
                              <div className="flex items-center gap-3">
                                <div className="min-w-[84px] space-y-1">
                                  <span className="font-mono text-xs font-medium tabular-nums text-heading">
                                    {row.calls_today} / {row.daily_call_limit}
                                  </span>
                                  <div className="h-1.5 w-20 overflow-hidden rounded-full bg-bruine">
                                    <div
                                      className={cn('h-full rounded-full', barColorClass(callsPct))}
                                      style={{ width: `${callsPct}%` }}
                                    />
                                  </div>
                                </div>
                                <Input
                                  type="number"
                                  min={0}
                                  step={1}
                                  aria-label={`Daily call cap for ${row.user_email}`}
                                  value={draft.calls}
                                  onChange={(e) => setQuotaField(row, 'calls', e.target.value)}
                                  className="h-9 w-24 rounded-xl px-2.5 font-mono text-xs tabular-nums"
                                />
                              </div>
                            </td>
                            <td className="px-4 py-4 align-middle">
                              <div className="flex items-center gap-3">
                                <div className="min-w-[96px] space-y-1">
                                  <span className="font-mono text-xs font-medium tabular-nums text-heading">
                                    {formatUsd(spendTodayUsd)} / {formatUsd(capUsd)}
                                  </span>
                                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-bruine">
                                    <div
                                      className={cn('h-full rounded-full', barColorClass(spendPct))}
                                      style={{ width: `${spendPct}%` }}
                                    />
                                  </div>
                                </div>
                                <div className="relative">
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-ardoise"
                                  >
                                    $
                                  </span>
                                  <Input
                                    type="number"
                                    min={0}
                                    step="0.25"
                                    aria-label={`Daily dollar cap for ${row.user_email}`}
                                    value={draft.spendUsd}
                                    onChange={(e) => setQuotaField(row, 'spendUsd', e.target.value)}
                                    className="h-9 w-28 rounded-xl pl-6 pr-2.5 font-mono text-xs tabular-nums"
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-4 align-middle">
                              <Badge
                                tone={
                                  isBlocked
                                    ? 'danger'
                                    : Math.max(callsPct, spendPct) >= 75
                                      ? 'warning'
                                      : 'success'
                                }
                                className="rounded-[6px] font-mono text-[0.65rem]"
                              >
                                {isBlocked
                                  ? 'Capped'
                                  : Math.max(callsPct, spendPct) >= 75
                                    ? 'Near Cap'
                                    : 'Healthy'}
                              </Badge>
                            </td>
                            <td className="px-5 py-4 text-right align-middle">
                              <Button
                                size="sm"
                                variant={isDirty ? 'primary' : 'secondary'}
                                loading={isSaving}
                                onClick={() => {
                                  void handleSaveQuota(row);
                                }}
                                className="h-9 px-3.5 text-xs"
                              >
                                <Save className="size-3.5" aria-hidden="true" />
                                Save
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* Section 3: Live Error, Quota & Provider Alerts */}
          <section aria-labelledby="ops-alerts-heading" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
                  Section 3 | Incident Telemetry
                </p>
                <h2 id="ops-alerts-heading" className="mt-1 text-2xl font-semibold text-heading">
                  Live Error, Quota &amp; Provider Alerts
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Review real-time quota breaches, AI provider circuit breakers, and security
                  events.
                </p>
              </div>
              <div className="inline-flex rounded-full border border-border bg-bruine/55 p-1">
                <button
                  type="button"
                  onClick={() => setAlertFilter('open')}
                  className={cn(
                    'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                    alertFilter === 'open'
                      ? 'bg-averse text-white shadow-xs'
                      : 'text-ardoise hover:text-heading',
                  )}
                >
                  Open ({openAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAlertFilter('all')}
                  className={cn(
                    'rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                    alertFilter === 'all'
                      ? 'bg-averse text-white shadow-xs'
                      : 'text-ardoise hover:text-heading',
                  )}
                >
                  All ({alerts.length})
                </button>
              </div>
            </div>

            {openCircuits.length > 0 ? (
              <div
                role="status"
                className="flex flex-wrap items-center gap-2 rounded-2xl border border-eclaircie bg-eclaircie-soft/45 px-4 py-3 text-xs text-averse"
              >
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                <span className="font-semibold">Provider Circuit Breakers Active:</span>
                {openCircuits.map((cb) => (
                  <span
                    key={cb.id}
                    className="rounded-full bg-card px-2.5 py-0.5 font-mono text-[11px] font-medium text-averse"
                  >
                    {cb.provider}: {cb.state} ({cb.consecutive_failures} failures)
                  </span>
                ))}
              </div>
            ) : null}

            <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-(--shadow-card)">
              {alertsQuery.isLoading ? (
                <div className="space-y-3 p-6">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : displayedAlerts.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
                  <span className="inline-flex size-11 items-center justify-center rounded-2xl bg-pousse-soft text-averse">
                    <CheckCircle2 className="size-5" aria-hidden="true" />
                  </span>
                  <p className="text-base font-semibold text-heading">
                    {alertFilter === 'open' ? 'No open operational alerts' : 'No alerts recorded'}
                  </p>
                  <p className="max-w-md text-xs text-muted-foreground">
                    Quota warnings, AI provider timeouts, and audit anomalies surface here
                    automatically when triggered.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-border/80">
                  {displayedAlerts.map((alert) => {
                    const isAcking = ackingAlertId === alert.id;
                    return (
                      <li
                        key={alert.id}
                        className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              tone={
                                alert.severity === 'critical'
                                  ? 'danger'
                                  : alert.severity === 'warning'
                                    ? 'warning'
                                    : 'neutral'
                              }
                              className="rounded-[6px] font-mono text-[0.65rem] uppercase"
                            >
                              {alert.severity === 'critical' ? (
                                <ShieldAlert className="size-3" aria-hidden="true" />
                              ) : alert.severity === 'warning' ? (
                                <AlertTriangle className="size-3" aria-hidden="true" />
                              ) : (
                                <Info className="size-3" aria-hidden="true" />
                              )}
                              {alert.severity}
                            </Badge>
                            <span className="rounded-md bg-bruine px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide text-ardoise">
                              {alert.kind}
                            </span>
                            <span className="font-mono text-xs text-ardoise">
                              {formatTimestamp(alert.created_at)}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-heading">{alert.title}</p>
                          {alert.detail ? (
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {alert.detail}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {alert.acknowledged ? (
                            <Badge tone="success" className="rounded-[6px] font-mono text-[0.65rem]">
                              <Check className="size-3" aria-hidden="true" />
                              Acknowledged
                            </Badge>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={isAcking}
                              onClick={() => {
                                void handleAckAlert(alert);
                              }}
                              className="h-9 px-3.5 text-xs"
                            >
                              <Check className="size-3.5" aria-hidden="true" />
                              Acknowledge
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* Section 4: Backup, Restore, Key Rotation & Rollback Recovery */}
          <section aria-labelledby="ops-recovery-heading" className="space-y-4">
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ardoise">
                Section 4 | Disaster Recovery &amp; Containment
              </p>
              <h2 id="ops-recovery-heading" className="mt-1 text-2xl font-semibold text-heading">
                Backup, Restore, Key Rotation &amp; Rollback Recovery
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Export SHA-256 verified workspace snapshots, dry-run verify before restoring,
                revoke compromised credentials, or roll back edge deployments.
              </p>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              {/* Card A: Verified Backup Export */}
              <article className="flex flex-col justify-between gap-5 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-averse text-pousse">
                      <DatabaseBackup className="size-5" aria-hidden="true" />
                    </span>
                    <Badge tone="neutral" className="rounded-[6px] font-mono text-[0.65rem]">
                      SHA-256 Sealed
                    </Badge>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-heading">
                      Verified Workspace Backup
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Exports all workspace records, metadata, and hash-chained audit logs as a
                      single JSON archive sealed with a SHA-256 integrity digest (remote AI keys
                      redacted).
                    </p>
                  </div>

                  {lastBackup ? (
                    <div className="space-y-2 rounded-2xl border border-border bg-bruine/55 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-heading">{lastBackup.filename}</span>
                        <span className="font-mono text-[11px] text-ardoise">
                          {formatTimestamp(lastBackup.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-card px-2.5 py-2">
                        <code className="min-w-0 truncate font-mono text-[11px] text-heading">
                          SHA-256: {lastBackup.sha256}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyText('backup-sha', lastBackup.sha256, 'SHA-256')}
                          aria-label="Copy backup SHA-256 checksum"
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] text-ardoise transition-colors hover:bg-bruine hover:text-heading"
                        >
                          {copiedKey === 'backup-sha' ? (
                            <Check className="size-3.5 text-success-text" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          {copiedKey === 'backup-sha' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      {lastBackup.counts ? (
                        <p className="font-mono text-[11px] text-ardoise">
                          {lastBackup.counts.records} records | {lastBackup.counts.meta} meta |{' '}
                          {lastBackup.counts.audit} audit entries
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={backupMutation.isPending}
                    onClick={() => {
                      void handleDownloadBackup();
                    }}
                    className="w-full"
                  >
                    <DatabaseBackup className="size-4" aria-hidden="true" />
                    Download Verified Backup (SHA-256)
                  </Button>
                </div>
              </article>

              {/* Card B: Checksum Verify & Snapshot Restore */}
              <article className="flex flex-col justify-between gap-5 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-pousse text-averse">
                      <Upload className="size-5" aria-hidden="true" />
                    </span>
                    <Badge tone="warning" className="rounded-[6px] font-mono text-[0.65rem]">
                      2-Step Verified
                    </Badge>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-heading">
                      Verify &amp; Restore Snapshot
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Select an exported JSON backup file, run a read-only checksum verification,
                      then confirm to restore workspace state.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="ops-backup-file" className="text-xs font-medium text-heading">
                      Backup Archive (.json)
                    </Label>
                    <input
                      ref={fileInputRef}
                      id="ops-backup-file"
                      type="file"
                      accept=".json,application/json"
                      onChange={(event) => {
                        void handleSelectBackupFile(event);
                      }}
                      className="block w-full cursor-pointer rounded-2xl border border-input bg-bruine/45 px-3 py-2 text-xs text-heading file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-averse file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:opacity-90"
                    />
                  </div>

                  {backupFileError ? (
                    <p role="alert" className="text-xs font-medium text-danger">
                      {backupFileError}
                    </p>
                  ) : null}

                  {parsedBackup ? (
                    <div className="space-y-1.5 rounded-2xl border border-border bg-bruine/55 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-heading">
                          {parsedBackup.filename}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-ardoise">
                          {formatBytes(parsedBackup.sizeBytes)}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-ardoise">
                        {parsedBackup.counts
                          ? `${parsedBackup.counts.records} records | ${parsedBackup.counts.meta} meta | ${parsedBackup.counts.audit} audit`
                          : 'JSON snapshot loaded'}
                        {parsedBackup.createdAt
                          ? ` | ${formatTimestamp(parsedBackup.createdAt)}`
                          : ''}
                      </p>
                      {parsedBackup.embeddedSha256 ? (
                        <p className="truncate font-mono text-[11px] text-ardoise">
                          Digest: {parsedBackup.embeddedSha256}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {restoreFeedback ? (
                    <div
                      role="status"
                      className={cn(
                        'rounded-2xl border p-3 text-xs',
                        restoreFeedback.verified
                          ? 'border-success-text/30 bg-success-soft text-success-text'
                          : 'border-danger/30 bg-danger-soft text-danger',
                      )}
                    >
                      <p className="font-semibold">
                        {restoreFeedback.dryRun
                          ? restoreFeedback.verified
                            ? 'Dry-Run Checksum Verified'
                            : 'Dry-Run Checksum Failed'
                          : 'Restore Completed'}
                      </p>
                      <p className="mt-0.5 leading-relaxed">{restoreFeedback.message}</p>
                      {restoreFeedback.counts ? (
                        <p className="mt-1 font-mono text-[11px]">
                          Records: {restoreFeedback.counts.records} | Meta:{' '}
                          {restoreFeedback.counts.meta} | Audit: {restoreFeedback.counts.audit}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!parsedBackup || restoreMutation.isPending}
                    loading={restoreMutation.isPending && !restoreConfirmOpen}
                    onClick={() => {
                      void handleRunRestore(true);
                    }}
                    className="flex-1"
                  >
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    Dry-Run Verify Checksum
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={!parsedBackup || restoreMutation.isPending}
                    onClick={() => setRestoreConfirmOpen(true)}
                    className="flex-1"
                  >
                    <RotateCcw className="size-4" aria-hidden="true" />
                    Restore Snapshot
                  </Button>
                </div>
              </article>

              {/* Card C: Emergency Key Rotation */}
              <article className="flex flex-col justify-between gap-5 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-eclaircie text-averse">
                      <KeyRound className="size-5" aria-hidden="true" />
                    </span>
                    <Badge tone="danger" className="rounded-[6px] font-mono text-[0.65rem]">
                      Immediate Revocation
                    </Badge>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-heading">Emergency Key Rotation</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Instantly revoke compromised Connect Tokens, MCP API keys, or remote AI
                      provider credentials. Every action requires confirmation.
                    </p>
                  </div>

                  {lastRotation ? (
                    <div
                      role="status"
                      className="rounded-2xl border border-border bg-bruine/55 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-heading">
                          Last rotation: {lastRotation.scope}
                        </span>
                        <span className="font-mono text-[11px] text-ardoise">
                          {formatTimestamp(lastRotation.timestamp)}
                        </span>
                      </div>
                      <p className="mt-1 text-ardoise">{lastRotation.summary}</p>
                    </div>
                  ) : null}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {ROTATE_ACTIONS.map((action) => (
                    <Button
                      key={action.scope}
                      size="sm"
                      variant={action.destructive ? 'danger' : 'secondary'}
                      onClick={() => setRotateConfirmScope(action.scope)}
                      className="justify-start px-3.5 text-xs"
                    >
                      <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{action.label}</span>
                    </Button>
                  ))}
                </div>
              </article>

              {/* Card D: Deployment Rollback Runbook */}
              <article className="flex flex-col justify-between gap-5 rounded-3xl border border-border bg-averse p-6 text-white shadow-(--shadow-card)">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-pousse text-averse">
                      <Terminal className="size-5" aria-hidden="true" />
                    </span>
                    <span className="rounded-[6px] bg-white/10 px-2.5 py-1 font-mono text-[0.65rem] font-medium text-pousse">
                      Rollback Runbook
                    </span>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-white">
                      Instant Worker Rollback Command
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-white/75">
                      If a release causes elevated errors or degraded latency, revert the active
                      production deployment immediately from your repository root:
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-black/30 px-4 py-3">
                    <code className="min-w-0 overflow-x-auto whitespace-nowrap font-mono text-xs text-pousse">
                      {ROLLBACK_COMMAND}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText('rollback-cmd', ROLLBACK_COMMAND, 'Rollback command')
                      }
                      aria-label="Copy rollback command"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-pousse px-3 py-1.5 text-xs font-semibold text-averse transition-transform hover:brightness-95 active:scale-[0.98]"
                    >
                      {copiedKey === 'rollback-cmd' ? (
                        <Check className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3.5" aria-hidden="true" />
                      )}
                      {copiedKey === 'rollback-cmd' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                <ol className="space-y-1.5 border-t border-white/10 pt-3 text-xs text-white/80">
                  <li>1. Engage the relevant Feature Kill Switch above to contain active traffic.</li>
                  <li>2. Run the Wrangler rollback command to restore the previous release.</li>
                  <li>3. Click Refresh Telemetry and verify Audit Chain Status is intact.</li>
                </ol>
              </article>
            </div>
          </section>
        </>
      ) : null}

      {/* Restore Confirmation Dialog */}
      <Dialog open={restoreConfirmOpen} onOpenChange={setRestoreConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore workspace snapshot?</DialogTitle>
            <DialogDescription>
              This replaces current workspace records with the contents of{' '}
              <span className="font-mono font-medium text-heading">
                {parsedBackup?.filename ?? 'the selected archive'}
              </span>
              . Download a fresh backup first if you need a recovery point for today&apos;s edits.
            </DialogDescription>
          </DialogHeader>
          {parsedBackup?.embeddedSha256 ? (
            <div className="rounded-2xl border border-border bg-bruine/55 p-3 font-mono text-xs text-ardoise">
              Expected SHA-256: {parsedBackup.embeddedSha256}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setRestoreConfirmOpen(false)}
              disabled={restoreMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={restoreMutation.isPending}
              onClick={() => {
                void handleRunRestore(false);
              }}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Confirm Restore Snapshot
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Emergency Key Rotation Confirmation Dialog */}
      <Dialog
        open={rotateConfirmScope !== null}
        onOpenChange={(open) => {
          if (!open) setRotateConfirmScope(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{activeRotateAction?.label ?? 'Confirm credential rotation'}</DialogTitle>
            <DialogDescription>{activeRotateAction?.description}</DialogDescription>
          </DialogHeader>
          {activeRotateAction ? (
            <div className="rounded-2xl border border-eclaircie bg-eclaircie-soft/55 p-3.5 text-xs leading-relaxed text-averse">
              <span className="font-semibold">Impact: </span>
              {activeRotateAction.blastRadius}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setRotateConfirmScope(null)}
              disabled={rotateKeysMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={rotateKeysMutation.isPending}
              onClick={() => {
                void handleConfirmRotateKeys();
              }}
            >
              <KeyRound className="size-4" aria-hidden="true" />
              Confirm Revocation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
