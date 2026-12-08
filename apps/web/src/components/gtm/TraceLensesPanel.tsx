import type { AgentTraceEventRecord, RunLensesResponse } from '@vision/gtm-contract';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Coins,
  Cpu,
  Download,
  Plug,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { gtmRunTracesExportUrl } from '@/lib/gtm-v2';

function formatMicrocentsUsd(microcents: number): string {
  const dollars = microcents / 100_000_000;
  if (dollars < 0.01 && microcents > 0) return `$${dollars.toFixed(5)}`;
  return `$${dollars.toFixed(4)}`;
}

function severityBadgeStyle(severity: string): {
  tone: 'danger' | 'warning' | 'neutral';
  className?: string;
} {
  switch (severity.toLowerCase()) {
    case 'critical':
    case 'high':
      return { tone: 'danger' };
    case 'medium':
      return { tone: 'warning' };
    case 'low':
      return { tone: 'neutral', className: 'bg-accent text-accent-foreground' };
    default:
      return { tone: 'neutral' };
  }
}

function dispositionBadge(disposition: string): {
  tone: 'warning' | 'danger' | 'neutral';
  className?: string;
  label: string;
} {
  switch (disposition) {
    case 'open':
      return { tone: 'warning', label: 'Open' };
    case 'acknowledged':
      return {
        tone: 'neutral',
        className: 'bg-accent text-accent-foreground',
        label: 'Acknowledged',
      };
    case 'enforced':
      return { tone: 'danger', label: 'Enforced' };
    case 'dismissed':
      return { tone: 'neutral', label: 'Dismissed' };
    default:
      return { tone: 'neutral', label: disposition };
  }
}

export interface TraceLensesPanelProps {
  lenses: RunLensesResponse;
  traces?: readonly AgentTraceEventRecord[] | undefined;
  onDisposeFinding?: (args: {
    id: string;
    disposition: 'acknowledged' | 'enforced' | 'dismissed';
    review_note: string;
  }) => Promise<void>;
  disposing?: boolean;
  className?: string;
}

/**
 * Elephant Safety & Activity Inspector rendered purely in React JSX
 * (zero iframes, zero unsafe DOM injection).
 *
 * Views:
 * 1. Playbooks Used
 * 2. Approvals & Pacing
 * 3. Safety Check (3-signal runtime guardrail + External Send Block indicator)
 * 4. Tool Calls
 * 5. AI Usage & Cost
 * 6. Retries & Errors
 */
export function TraceLensesPanel({
  lenses,
  traces = [],
  onDisposeFinding,
  disposing = false,
  className,
}: TraceLensesPanelProps) {
  const {
    skills_loaded,
    approvals_policy,
    security_review,
    mcp_calls,
    token_bill,
    failures_retries,
  } = lenses;
  const verdict = security_review.verdict;
  const jsonlUrl = gtmRunTracesExportUrl(lenses.run_id, 'jsonl');

  const safetyPillars = [
    {
      key: 'untrusted_input',
      label: 'Check 1 · External Input',
      detail: 'External prospect replies, web research text, or third-party payloads.',
      active: verdict.has_untrusted_input,
    },
    {
      key: 'sensitive_access',
      label: 'Check 2 · Workspace Data Access',
      detail: 'Contact details, private notes, or connected account metadata read.',
      active: verdict.has_sensitive_access,
    },
    {
      key: 'consequential_action',
      label: 'Check 3 · External Action',
      detail: 'Outbound message send, webhook call, or workspace state change.',
      active: verdict.has_consequential_action,
    },
  ] as const;

  const reviewHealthTone =
    approvals_policy.review_health.status === 'healthy'
      ? 'success'
      : approvals_policy.review_health.status === 'throttled'
        ? 'warning'
        : 'danger';

  return (
    <section
      aria-label="Elephant Safety and Activity Inspector"
      className={cn(
        'space-y-5 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
            <Activity className="size-3.5" aria-hidden="true" />
            Elephant Safety &amp; Activity
          </p>
          <h3 className="mt-1 text-lg font-semibold text-heading">
            Run <span className="font-mono text-base">{lenses.run_id}</span>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Full transparency across {traces.length || skills_loaded.length} recorded step(s),
            safety guardrails, playbooks applied, and AI usage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {security_review.lethal_trifecta_triggered ? (
            <Badge tone="danger" className="rounded-[6px]">
              <ShieldAlert aria-hidden="true" />
              Safety Guardrail Triggered
            </Badge>
          ) : (
            <Badge tone="success" className="rounded-[6px]">
              <ShieldCheck aria-hidden="true" />
              Safety Checks Passed
            </Badge>
          )}
          <Button size="sm" variant="secondary" asChild>
            <a href={jsonlUrl} download={`elephant-run-${lenses.run_id}.jsonl`}>
              <Download aria-hidden="true" />
              Export Activity Log (JSONL)
            </a>
          </Button>
        </div>
      </div>

      <Tabs defaultValue="security">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="skills">
            <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
            Playbooks Used ({skills_loaded.length})
          </TabsTrigger>
          <TabsTrigger value="approvals">
            <CheckCircle2 className="mr-1.5 size-3.5" aria-hidden="true" />
            Approvals &amp; Pacing
          </TabsTrigger>
          <TabsTrigger value="security">
            <ShieldAlert className="mr-1.5 size-3.5" aria-hidden="true" />
            Safety Check ({security_review.open_findings_count})
          </TabsTrigger>
          <TabsTrigger value="mcp">
            <Plug className="mr-1.5 size-3.5" aria-hidden="true" />
            Tool Calls ({mcp_calls.length})
          </TabsTrigger>
          <TabsTrigger value="tokens">
            <Coins className="mr-1.5 size-3.5" aria-hidden="true" />
            AI Usage &amp; Cost
          </TabsTrigger>
          <TabsTrigger value="failures">
            <AlertOctagon className="mr-1.5 size-3.5" aria-hidden="true" />
            Retries &amp; Errors ({failures_retries.length})
          </TabsTrigger>
        </TabsList>

        {/* View 1: Playbooks Used */}
        <TabsContent value="skills" className="space-y-3">
          {skills_loaded.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No Rain playbooks were loaded in this run yet.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {skills_loaded.map((entry) => (
                <div
                  key={`${entry.skill_id}@${entry.skill_version}`}
                  className="rounded-2xl border border-border bg-background/60 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-heading">
                      {entry.skill_id}
                    </span>
                    <Badge
                      tone="neutral"
                      className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                    >
                      v{entry.skill_version}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Applied across {entry.event_count} activity step(s).
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {entry.trace_event_ids.map((evId) => (
                      <code
                        key={evId}
                        className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-[0.65rem] text-muted-foreground"
                      >
                        {evId}
                      </code>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* View 2: Approvals & Pacing */}
        <TabsContent value="approvals" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Total Drafts', value: approvals_policy.total_drafts },
              { label: 'Needs Approval', value: approvals_policy.needs_approval },
              { label: 'Approved', value: approvals_policy.approved },
              { label: 'Rejected', value: approvals_policy.rejected },
              { label: 'Real Sends', value: approvals_policy.sent_real },
              { label: 'Dry-run Previews', value: approvals_policy.sent_simulated },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-2xl border border-border bg-background/60 p-3.5 text-center"
              >
                <p className="text-[0.7rem] font-medium text-muted-foreground">{stat.label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-heading">{stat.value}</p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-border bg-background/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-heading">Review Quality</span>
                <Badge tone={reviewHealthTone} className="rounded-[6px] font-mono">
                  {approvals_policy.review_health.status}
                </Badge>
              </div>
              <span className="font-mono text-xs text-muted-foreground">
                Median review: {(approvals_policy.median_dwell_ms / 1000).toFixed(2)}s · Pace{' '}
                {approvals_policy.review_health.velocity_multiplier}× · Audit sample{' '}
                {approvals_policy.review_health.deep_audit_sample_pct}%
              </span>
            </div>
            {approvals_policy.review_health.disable_bulk_approve ? (
              <p className="mt-2 text-xs font-medium text-warning-text">
                Bulk approval temporarily paused to protect review quality.
              </p>
            ) : null}
            {approvals_policy.review_health.triggered_tripwires.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-danger">
                {approvals_policy.review_health.triggered_tripwires.map((tw) => (
                  <li key={tw}>{tw}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                All review-quality checks are healthy.
              </p>
            )}
          </div>
        </TabsContent>

        {/* View 3: Elephant Safety Check */}
        <TabsContent value="security" className="space-y-4">
          <div
            className={cn(
              'rounded-2xl border p-4',
              security_review.lethal_trifecta_triggered || security_review.egress_blocked
                ? 'border-danger/40 bg-danger-soft/60'
                : 'border-success-text/25 bg-success-soft/45',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {security_review.lethal_trifecta_triggered ? (
                  <ShieldAlert className="size-5 text-danger" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-5 text-success-text" aria-hidden="true" />
                )}
                <h4 className="text-sm font-semibold text-heading">
                  Elephant Safety Runtime Check
                </h4>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={security_review.lethal_trifecta_triggered ? 'danger' : 'success'}
                  className="rounded-[6px]"
                >
                  {security_review.lethal_trifecta_triggered
                    ? 'High-Risk Combination Blocked (3/3 Signals)'
                    : 'All Safety Checks Clear'}
                </Badge>
                <Badge
                  tone={security_review.egress_blocked ? 'danger' : 'success'}
                  className="rounded-[6px]"
                >
                  {security_review.egress_blocked ? 'External Send Blocked' : 'External Send Allowed'}
                </Badge>
              </div>
            </div>

            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {safetyPillars.map((pillar) => (
                <div
                  key={pillar.key}
                  className={cn(
                    'rounded-xl border p-3 text-xs',
                    pillar.active
                      ? 'border-danger/40 bg-card text-foreground'
                      : 'border-border bg-card/70 text-muted-foreground',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-heading">{pillar.label}</span>
                    <Badge tone={pillar.active ? 'danger' : 'neutral'} className="rounded-[6px]">
                      {pillar.active ? 'Detected' : 'Clear'}
                    </Badge>
                  </div>
                  <p className="mt-1 leading-relaxed">{pillar.detail}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Persisted safety findings */}
          <div className="space-y-2.5">
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Safety Findings ({security_review.persisted_findings.length || verdict.findings.length})
            </p>
            {security_review.persisted_findings.length > 0 ? (
              <ul className="space-y-2.5">
                {security_review.persisted_findings.map((finding) => {
                  const disp = dispositionBadge(finding.disposition);
                  const sev = severityBadgeStyle(finding.severity);
                  return (
                    <li
                      key={finding.id}
                      className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            tone={sev.tone}
                            className={cn('rounded-[6px]', sev.className)}
                          >
                            {finding.severity}
                          </Badge>
                          <span className="font-mono font-semibold text-heading">
                            {finding.rule_id}
                          </span>
                          <Badge tone="neutral" className="rounded-[6px] font-mono">
                            {finding.owasp_llm}
                          </Badge>
                          {finding.mitre_atlas ? (
                            <Badge tone="neutral" className="rounded-[6px] font-mono">
                              {finding.mitre_atlas}
                            </Badge>
                          ) : null}
                          {finding.blocked_egress ? (
                            <Badge tone="danger" className="rounded-[6px]">
                              External Send Blocked
                            </Badge>
                          ) : null}
                        </div>
                        <Badge
                          tone={disp.tone}
                          className={cn('rounded-[6px]', disp.className)}
                        >
                          {disp.label}
                        </Badge>
                      </div>
                      <p className="mt-2 text-sm text-foreground">{finding.reason}</p>
                      {onDisposeFinding && finding.disposition === 'open' ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={disposing}
                            onClick={() =>
                              void onDisposeFinding({
                                id: finding.id,
                                disposition: 'enforced',
                                review_note: 'Block enforced via Elephant Safety check',
                              })
                            }
                          >
                            Enforce block
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={disposing}
                            onClick={() =>
                              void onDisposeFinding({
                                id: finding.id,
                                disposition: 'acknowledged',
                                review_note: 'Acknowledged via Elephant Safety check',
                              })
                            }
                          >
                            Acknowledge
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disposing}
                            onClick={() =>
                              void onDisposeFinding({
                                id: finding.id,
                                disposition: 'dismissed',
                                review_note: 'Dismissed as benign after review',
                              })
                            }
                          >
                            Dismiss
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : verdict.findings.length > 0 ? (
              <ul className="space-y-2">
                {verdict.findings.map((finding, idx) => {
                  const sev = severityBadgeStyle(finding.severity);
                  return (
                    <li
                      key={`${finding.rule_id}-${idx}`}
                      className="rounded-2xl border border-border bg-background/60 p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          tone={sev.tone}
                          className={cn('rounded-[6px]', sev.className)}
                        >
                          {finding.severity}
                        </Badge>
                        <span className="font-mono font-semibold text-heading">
                          {finding.rule_id}
                        </span>
                        <Badge tone="neutral" className="rounded-[6px] font-mono">
                          {finding.owasp_llm}
                        </Badge>
                        {finding.mitre_atlas ? (
                          <Badge tone="neutral" className="rounded-[6px] font-mono">
                            {finding.mitre_atlas}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="mt-1.5 text-sm text-foreground">{finding.reason}</p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-2xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                No safety issues flagged for this run.
              </p>
            )}
          </div>
        </TabsContent>

        {/* Lens 4: MCP Calls */}
        <TabsContent value="mcp" className="space-y-3">
          {mcp_calls.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No MCP tool invocations recorded on this run.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Server</th>
                    <th className="px-4 py-2.5 font-semibold">Tool</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold">Occurred</th>
                    <th className="px-4 py-2.5 font-semibold">Event ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {mcp_calls.map((call) => (
                    <tr key={call.event_id}>
                      <td className="px-4 py-2.5 font-mono font-medium text-heading">
                        {call.mcp_server}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{call.mcp_tool}</td>
                      <td className="px-4 py-2.5">
                        <Badge
                          tone={call.status === 'ok' ? 'success' : 'warning'}
                          className="rounded-[6px] font-mono"
                        >
                          {call.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">{call.occurred_at}</td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground">
                        {call.event_id}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        {/* Lens 5: Token & Enrichment Bill */}
        <TabsContent value="tokens" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-border bg-background/60 p-4">
              <p className="text-xs text-muted-foreground">Total Input Tokens</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-heading">
                {token_bill.total_token_input.toLocaleString()}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-background/60 p-4">
              <p className="text-xs text-muted-foreground">Total Output Tokens</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-heading">
                {token_bill.total_token_output.toLocaleString()}
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-background/60 p-4">
              <p className="text-xs text-muted-foreground">Total Compute &amp; Enrichment Cost</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-heading">
                {formatMicrocentsUsd(token_bill.total_cost_microcents)}
              </p>
            </div>
          </div>

          {token_bill.by_model.length > 0 ? (
            <ul className="space-y-2">
              {token_bill.by_model.map((model) => (
                <li
                  key={model.model_name}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-background/60 px-4 py-3 text-xs"
                >
                  <span className="inline-flex items-center gap-2 font-mono font-semibold text-heading">
                    <Cpu className="size-4 text-primary" aria-hidden="true" />
                    {model.model_name}
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {model.event_count} calls · {model.token_input.toLocaleString()} in /{' '}
                    {model.token_output.toLocaleString()} out ·{' '}
                    <strong className="text-heading">
                      {formatMicrocentsUsd(model.cost_microcents)}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </TabsContent>

        {/* Lens 6: Failures & Retries */}
        <TabsContent value="failures" className="space-y-3">
          {failures_retries.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-border p-6 text-sm text-success-text">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              Zero failures or retries recorded on this run.
            </div>
          ) : (
            <ul className="space-y-2.5">
              {failures_retries.map((entry) => (
                <li
                  key={entry.event_id}
                  className="rounded-2xl border border-danger/30 bg-danger-soft/40 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-danger">
                      <AlertTriangle className="size-4" aria-hidden="true" />
                      {entry.event_action}
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge tone="danger" className="rounded-[6px] font-mono">
                        {entry.status}
                      </Badge>
                      <span className="text-muted-foreground">{entry.occurred_at}</span>
                    </div>
                  </div>
                  <pre className="mt-2 max-h-36 overflow-auto rounded-xl bg-card p-2.5 font-mono text-[0.7rem] text-foreground">
                    {JSON.stringify(entry.payload_json, null, 2)}
                  </pre>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
