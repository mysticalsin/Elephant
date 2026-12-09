import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Filter,
  FlaskConical,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Workflow,
  Zap,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { ErrorShakeField, SmoothDisclosure } from '@/components/ui/motion-primitives';
import { toast } from '@/components/ui/toast';
import { StudioTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import {
  useCreateWorkflowRule,
  useDeleteWorkflowRule,
  useRevenueWorkflows,
  useRunWorkflowRule,
  useSweepWorkflows,
  useUpdateWorkflowRule,
  useWorkflowRuns,
  type RevenueWorkflowRule,
  type WorkflowRunLog,
} from '@/lib/plane-and-workflows';

const TRIGGER_OPTIONS = [
  { id: 'deal_stale', label: 'Deal stale past SLA' },
  { id: 'proof_room_hot', label: 'Proof room buyer engagement hot' },
  { id: 'reply_interested', label: 'Buyer replied with interest' },
  { id: 'event_speaker_found', label: 'Target event speaker detected' },
  { id: 'esign_unsigned', label: 'Signature envelope unsigned past SLA' },
  { id: 'intake_submitted', label: 'Intake request submitted' },
] as const;

const ACTION_OPTIONS = [
  { id: 'create_task', label: 'Create follow-up task' },
  { id: 'queue_outreach_draft', label: 'Queue approval outreach draft' },
  { id: 'post_channel_alert', label: 'Post team channel alert' },
] as const;

function humanizeToken(raw: string | undefined, fallback: string): string {
  if (!raw || !raw.trim()) return fallback;
  return raw
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function triggerLabelFor(rule: RevenueWorkflowRule): string {
  if (rule.trigger_label) return rule.trigger_label;
  const preset = TRIGGER_OPTIONS.find((t) => t.id === rule.trigger_type);
  return preset ? preset.label : humanizeToken(rule.trigger_type, 'Trigger');
}

function actionLabelFor(rule: RevenueWorkflowRule): string {
  if (rule.action_label) return rule.action_label;
  const preset = ACTION_OPTIONS.find((a) => a.id === rule.action_type);
  return preset ? preset.label : humanizeToken(rule.action_type, 'Action');
}

function conditionSummaryFor(rule: RevenueWorkflowRule): string {
  if (rule.condition_summary && rule.condition_summary.trim()) return rule.condition_summary;
  if (rule.condition_json && Object.keys(rule.condition_json).length > 0) {
    return Object.entries(rule.condition_json)
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(' · ');
  }
  if (typeof rule.sla_hours === 'number' && rule.sla_hours > 0) {
    return `Idle > ${rule.sla_hours}h SLA window`;
  }
  return 'All matching revenue records';
}

function formatRunTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RevenueWorkflowsPanel() {
  const workflowsQuery = useRevenueWorkflows();
  const runsQuery = useWorkflowRuns();
  const createRule = useCreateWorkflowRule();
  const updateRule = useUpdateWorkflowRule();
  const deleteRule = useDeleteWorkflowRule();
  const runRule = useRunWorkflowRule();
  const sweepWorkflows = useSweepWorkflows();

  const rules = workflowsQuery.data?.rules ?? [];
  const stats = workflowsQuery.data?.stats ?? {
    total: rules.length,
    enabled: rules.filter((r) => r.enabled).length,
    total_runs: 0,
    total_actions: 0,
  };
  const runs = runsQuery.data?.runs ?? [];

  // Creator disclosure & form state
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerType, setTriggerType] = useState<string>(TRIGGER_OPTIONS[0].id);
  const [conditionSummary, setConditionSummary] = useState(
    'stage in [sql, proposal] AND amount >= 10000',
  );
  const [actionType, setActionType] = useState<string>(ACTION_OPTIONS[0].id);
  const [slaHours, setSlaHours] = useState('48');
  const [enabledByDefault, setEnabledByDefault] = useState(true);
  const [nameShakeKey, setNameShakeKey] = useState(0);
  const [nameInvalid, setNameInvalid] = useState(false);

  // Per-rule last run feedback + ledger filter
  const [recentByRule, setRecentByRule] = useState<Record<string, WorkflowRunLog>>({});
  const [runModeFilter, setRunModeFilter] = useState<'all' | 'live' | 'dry'>('all');

  const ruleNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rules) map.set(r.id, r.name);
    return map;
  }, [rules]);

  const filteredRuns = useMemo(() => {
    if (runModeFilter === 'all') return runs;
    if (runModeFilter === 'dry') return runs.filter((r) => r.dry_run);
    return runs.filter((r) => !r.dry_run);
  }, [runs, runModeFilter]);

  async function handleCreateRule(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameInvalid(true);
      setNameShakeKey((k) => k + 1);
      toast.error({ title: 'Workflow rule name is required' });
      return;
    }
    setNameInvalid(false);
    const parsedSla = Number(slaHours);
    const cleanSla = Number.isFinite(parsedSla) && parsedSla > 0 ? Math.round(parsedSla) : null;

    try {
      const res = await createRule.mutateAsync({
        name: trimmed,
        ...(description.trim() ? { description: description.trim() } : {}),
        enabled: enabledByDefault,
        trigger_type: triggerType,
        ...(conditionSummary.trim() ? { condition_summary: conditionSummary.trim() } : {}),
        condition_json: {
          expression: conditionSummary.trim(),
          ...(cleanSla ? { sla_hours: cleanSla } : {}),
        },
        action_type: actionType,
        action_config: {
          mode: 'revenue_ops',
          ...(cleanSla ? { sla_hours: cleanSla } : {}),
        },
        sla_hours: cleanSla,
      });
      setName('');
      setDescription('');
      setCreateOpen(false);
      toast.success({
        title: `Workflow "${res.rule.name}" created`,
        description: `${triggerLabelFor(res.rule)} -> ${actionLabelFor(res.rule)}`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not create workflow rule',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleToggleEnabled(rule: RevenueWorkflowRule) {
    try {
      await updateRule.mutateAsync({
        id: rule.id,
        patch: { enabled: !rule.enabled },
      });
      toast.success({
        title: !rule.enabled ? `Enabled "${rule.name}"` : `Paused "${rule.name}"`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not update workflow rule',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRunRule(rule: RevenueWorkflowRule, dryRun: boolean) {
    try {
      const res = await runRule.mutateAsync({ id: rule.id, dry_run: dryRun });
      setRecentByRule((prev) => ({ ...prev, [rule.id]: res.run }));
      toast.success({
        title: dryRun ? `Dry Run: ${rule.name}` : `Executed: ${rule.name}`,
        description: `Matched ${res.run.matched_count} record(s), ${res.run.actions_executed} action(s) ${dryRun ? 'simulated' : 'executed'}.`,
      });
    } catch (err) {
      toast.error({
        title: dryRun ? 'Dry run failed' : 'Workflow run failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleSweep(dryRun: boolean) {
    try {
      const res = await sweepWorkflows.mutateAsync({ dry_run: dryRun });
      toast.success({
        title: dryRun ? 'SLA Dry-Run Sweep Complete' : 'All Revenue SLAs Swept',
        description: `Evaluated ${res.runs.length} rule(s): ${res.total_matched} match(es), ${res.total_actions} action(s).`,
      });
    } catch (err) {
      toast.error({
        title: 'SLA sweep failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDeleteRule(rule: RevenueWorkflowRule) {
    try {
      await deleteRule.mutateAsync(rule.id);
      toast.success({ title: `Deleted "${rule.name}"` });
    } catch (err) {
      toast.error({
        title: 'Could not delete workflow rule',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  return (
    <div className="space-y-4">
      {/* 4-Column Connected Hairline Stat Strip */}
      <section aria-label="Revenue workflow summary" className="studio-stats">
        <article className="studio-stat">
          <p className="studio-stat-k">
            <Workflow className="size-3.5 text-primary" aria-hidden="true" />
            <span>Active SLA Rules</span>
          </p>
          <p className="studio-stat-v">
            {stats.enabled}
            <span className="ml-1 text-sm font-normal text-muted-foreground">/ {stats.total}</span>
          </p>
          <p className="studio-stat-d">Trigger -&gt; Condition -&gt; Action chains</p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Activity className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Total Evaluations</span>
          </p>
          <p className="studio-stat-v">{stats.total_runs}</p>
          <p className="studio-stat-d">{runs.length} recent ledger entries</p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Zap className="size-3.5 text-[var(--studio-amber)]" aria-hidden="true" />
            <span>Actions Fired</span>
          </p>
          <p className="studio-stat-v">{stats.total_actions}</p>
          <p className="studio-stat-d">Tasks, alerts &amp; follow-ups created</p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <ShieldCheck className="size-3.5 text-[var(--studio-green)]" aria-hidden="true" />
            <span>Safe Dry-Run Ready</span>
          </p>
          <p className="studio-stat-v">100%</p>
          <p className="studio-stat-d">Simulate any rule before live execution</p>
        </article>
      </section>

      {/* Top Action Bar */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Revenue Automation &amp; SLA Studio
          </p>
          <h2 className="text-[15px] font-semibold text-heading">
            Workflow Rules ({rules.length})
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StudioTooltip content="Simulate every active SLA rule without mutating tasks or deals">
            <button
              type="button"
              disabled={sweepWorkflows.isPending}
              onClick={() => void handleSweep(true)}
              className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-3 text-xs font-medium text-foreground hover:bg-surface-subtle disabled:opacity-50"
            >
              <FlaskConical className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Dry Run Sweep</span>
            </button>
          </StudioTooltip>

          <button
            type="button"
            disabled={sweepWorkflows.isPending}
            onClick={() => void handleSweep(false)}
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-primary/35 bg-success-soft px-3 text-xs font-medium text-success-text hover:border-primary disabled:opacity-50"
          >
            <RefreshCw
              className={cn('size-3.5', sweepWorkflows.isPending && 'animate-spin')}
              aria-hidden="true"
            />
            <span>{sweepWorkflows.isPending ? 'Sweeping...' : 'Sweep All SLAs'}</span>
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen((prev) => !prev)}
            className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>New Workflow Rule</span>
          </button>
        </div>
      </div>

      {/* + New Workflow Rule Creator (ErrorShakeField on empty name!) */}
      <SmoothDisclosure open={createOpen}>
        <form onSubmit={(e) => void handleCreateRule(e)} className="studio-panel grid gap-3.5 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-heading">
              Create Revenue Workflow Rule
            </h3>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="studio-press text-xs text-muted-foreground hover:text-heading"
            >
              Close
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <label
                htmlFor="workflow-rule-name"
                className="mb-1 block text-[11.5px] font-medium text-heading"
              >
                Workflow rule name
              </label>
              <ErrorShakeField shakeKey={nameShakeKey} invalid={nameInvalid}>
                <input
                  id="workflow-rule-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameInvalid && e.target.value.trim()) setNameInvalid(false);
                  }}
                  placeholder="e.g. Stale Proposal 48h Founder Escalation"
                  className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </ErrorShakeField>
            </div>

            <div>
              <label
                htmlFor="workflow-sla-hours"
                className="mb-1 block text-[11.5px] font-medium text-heading"
              >
                SLA Window (hours)
              </label>
              <input
                id="workflow-sla-hours"
                type="number"
                min={1}
                max={720}
                value={slaHours}
                onChange={(e) => setSlaHours(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>

            <div className="flex items-end pb-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-heading">
                <input
                  type="checkbox"
                  checked={enabledByDefault}
                  onChange={(e) => setEnabledByDefault(e.target.checked)}
                  className="size-4 accent-primary"
                />
                <span>Enable immediately</span>
              </label>
            </div>
          </div>

          {/* Visual Builder Chain: Trigger -> Condition -> Action */}
          <div className="grid gap-3 rounded-[8px] border border-border bg-surface-sunken p-3 lg:grid-cols-[1fr_auto_1.3fr_auto_1fr] lg:items-end">
            <div>
              <label
                htmlFor="workflow-trigger"
                className="mb-1 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
              >
                <span className="studio-pill-dot bg-[var(--studio-blue)]" aria-hidden="true" />
                1. Trigger
              </label>
              <select
                id="workflow-trigger"
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
              >
                {TRIGGER_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <ArrowRight
              className="mb-2 hidden size-4 text-muted-foreground lg:block"
              aria-hidden="true"
            />

            <div>
              <label
                htmlFor="workflow-condition"
                className="mb-1 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
              >
                <span className="studio-pill-dot bg-[var(--studio-amber)]" aria-hidden="true" />
                2. Condition Filter
              </label>
              <input
                id="workflow-condition"
                type="text"
                value={conditionSummary}
                onChange={(e) => setConditionSummary(e.target.value)}
                placeholder="stage in [sql, proposal] AND amount >= 10000"
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </div>

            <ArrowRight
              className="mb-2 hidden size-4 text-muted-foreground lg:block"
              aria-hidden="true"
            />

            <div>
              <label
                htmlFor="workflow-action"
                className="mb-1 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
              >
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                3. Action
              </label>
              <select
                id="workflow-action"
                value={actionType}
                onChange={(e) => setActionType(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
              >
                {ACTION_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[220px] flex-1">
              <label
                htmlFor="workflow-desc"
                className="mb-1 block text-[11.5px] font-medium text-heading"
              >
                Notes / escalation policy (optional)
              </label>
              <input
                id="workflow-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Assigns urgent follow-up task and pings account owner..."
                className="h-8 w-full rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={createRule.isPending}
              className="studio-press inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{createRule.isPending ? 'Saving...' : 'Create Workflow Rule'}</span>
            </button>
          </div>
        </form>
      </SmoothDisclosure>

      {/* Rules List */}
      {rules.length === 0 ? (
        <div className="studio-panel border-dashed p-10 text-center">
          <Workflow className="mx-auto size-6 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-heading">No revenue workflow rules yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Create Trigger -&gt; Condition -&gt; Action rules to catch stale deals, auto-triage replies, and enforce revenue SLAs.
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {rules.map((rule) => {
            const lastPreview = recentByRule[rule.id];
            const totalRuns = rule.run_count ?? rule.total_runs ?? 0;
            const totalActions = rule.action_count ?? rule.total_actions ?? 0;

            return (
              <article
                key={rule.id}
                className={cn(
                  'studio-panel grid gap-3 p-4 transition-colors',
                  rule.enabled ? 'border-border' : 'border-divider opacity-80',
                )}
              >
                {/* Rule Top Row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    {/* Tactile Enable/Disable Switch */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      aria-label={`Toggle workflow ${rule.name}`}
                      disabled={updateRule.isPending}
                      onClick={() => void handleToggleEnabled(rule)}
                      className={cn(
                        'studio-press mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 transition-colors',
                        rule.enabled
                          ? 'border-primary bg-primary justify-end'
                          : 'border-border-strong bg-surface-sunken justify-start',
                      )}
                    >
                      <span className="block size-3.5 rounded-full bg-white shadow-xs" />
                    </button>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[14px] font-semibold text-heading">{rule.name}</h3>
                        {typeof rule.sla_hours === 'number' && rule.sla_hours > 0 ? (
                          <span className="studio-pill border-eclaircie/45 bg-warning-soft/75 font-mono text-[10.5px] text-warning-text">
                            <Clock className="size-3" aria-hidden="true" />
                            SLA {rule.sla_hours}h
                          </span>
                        ) : null}
                        <span className="studio-pill font-mono text-[10.5px] tabular-nums">
                          {totalRuns} runs · {totalActions} actions
                        </span>
                      </div>
                      {rule.description ? (
                        <p className="text-xs text-muted-foreground">{rule.description}</p>
                      ) : null}
                    </div>
                  </div>

                  {/* Rule Action Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={runRule.isPending}
                      onClick={() => void handleRunRule(rule, true)}
                      className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface-subtle disabled:opacity-50"
                    >
                      <FlaskConical className="size-3 text-muted-foreground" aria-hidden="true" />
                      <span>Dry Run</span>
                    </button>
                    <button
                      type="button"
                      disabled={runRule.isPending}
                      onClick={() => void handleRunRule(rule, false)}
                      className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                    >
                      <Play className="size-3" aria-hidden="true" />
                      <span>Run Live</span>
                    </button>
                    <button
                      type="button"
                      disabled={deleteRule.isPending}
                      onClick={() => void handleDeleteRule(rule)}
                      aria-label={`Delete workflow ${rule.name}`}
                      className="studio-press inline-flex size-7 items-center justify-center rounded-[6px] border border-border text-muted-foreground hover:border-danger/40 hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Visual Step Chain: Trigger -> Condition -> Action */}
                <div
                  aria-label="Workflow step chain"
                  className="grid gap-2 rounded-[8px] border border-divider bg-surface-sunken/70 p-2.5 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.2fr)_auto_minmax(0,1fr)] md:items-center"
                >
                  <div className="flex items-center gap-2 rounded-[6px] border border-border bg-card px-2.5 py-2">
                    <span className="studio-pill-dot bg-[var(--studio-blue)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                        Trigger
                      </p>
                      <p className="truncate text-xs font-medium text-heading">
                        {triggerLabelFor(rule)}
                      </p>
                    </div>
                  </div>

                  <ArrowRight
                    className="mx-auto hidden size-3.5 text-muted-foreground md:block"
                    aria-hidden="true"
                  />

                  <div className="flex items-center gap-2 rounded-[6px] border border-border bg-card px-2.5 py-2">
                    <Filter className="size-3 shrink-0 text-[var(--studio-amber)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                        Condition
                      </p>
                      <p className="truncate font-mono text-[11px] text-foreground">
                        {conditionSummaryFor(rule)}
                      </p>
                    </div>
                  </div>

                  <ArrowRight
                    className="mx-auto hidden size-3.5 text-muted-foreground md:block"
                    aria-hidden="true"
                  />

                  <div className="flex items-center gap-2 rounded-[6px] border border-border bg-card px-2.5 py-2">
                    <Zap className="size-3 shrink-0 text-[var(--studio-green)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                        Action
                      </p>
                      <p className="truncate text-xs font-medium text-heading">
                        {actionLabelFor(rule)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Inline Recent Execution Result */}
                {lastPreview ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-primary/25 bg-success-soft/50 px-3 py-1.5 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-success-text">
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      <span>
                        {lastPreview.dry_run ? 'Dry-run simulation' : 'Live run'}:{' '}
                        {lastPreview.matched_count} matched, {lastPreview.actions_executed} action(s)
                      </span>
                    </span>
                    {lastPreview.summary ? (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {lastPreview.summary}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {/* Live Execution Run Ledger */}
      <section className="studio-panel overflow-hidden" aria-label="Workflow execution run ledger">
        <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
          <div>
            <h3 className="inline-flex items-center gap-1.5">
              <Activity className="size-3.5 text-primary" aria-hidden="true" />
              Execution Run Ledger ({filteredRuns.length})
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Auditable log of every SLA sweep, live action, and dry-run simulation.
            </p>
          </div>

          <div className="studio-seg" role="group" aria-label="Filter run mode">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'live', label: 'Live' },
                { id: 'dry', label: 'Dry Run' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-active={runModeFilter === opt.id ? 'true' : 'false'}
                onClick={() => setRunModeFilter(opt.id)}
                className="studio-seg-btn studio-press"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRuns.length === 0 ? (
          <p className="p-5 text-center text-xs text-muted-foreground">
            No workflow runs recorded yet. Click Dry Run or Sweep All SLAs above to inspect live matches.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="studio-tbl">
              <thead>
                <tr className="bg-surface-subtle">
                  <th scope="col">Time</th>
                  <th scope="col">Workflow Rule</th>
                  <th scope="col">Mode</th>
                  <th scope="col">Matched</th>
                  <th scope="col">Actions</th>
                  <th scope="col">Status</th>
                  <th scope="col">Summary</th>
                </tr>
              </thead>
              <tbody>
                {filteredRuns.map((run) => (
                  <tr key={run.id}>
                    <td className="whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatRunTime(run.executed_at ?? run.created_at)}
                    </td>
                    <td className="font-medium text-heading">
                      {run.rule_name ?? ruleNameById.get(run.rule_id) ?? run.rule_id}
                    </td>
                    <td className="whitespace-nowrap">
                      <span
                        className={cn(
                          'studio-pill font-mono text-[10.5px]',
                          run.dry_run
                            ? 'border-border bg-surface-subtle text-muted-foreground'
                            : 'border-primary/25 bg-success-soft text-success-text',
                        )}
                      >
                        {run.dry_run ? 'Dry Run' : 'Live'}
                      </span>
                    </td>
                    <td className="font-mono tabular-nums text-foreground">{run.matched_count}</td>
                    <td className="font-mono font-semibold tabular-nums text-heading">
                      {run.actions_executed}
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="studio-pill">
                        <span
                          className={cn(
                            'studio-pill-dot',
                            run.status === 'failed'
                              ? 'bg-[var(--studio-red)]'
                              : 'bg-[var(--studio-green)]',
                          )}
                          aria-hidden="true"
                        />
                        <span>{run.status}</span>
                      </span>
                    </td>
                    <td className="max-w-[280px] truncate text-xs text-muted-foreground">
                      {run.summary ?? '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
