import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bell,
  DollarSign,
  Flame,
  KeyRound,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import {
  createAlertRule,
  createCrmConnection,
  createDealOutcome,
  deleteAlertRule,
  deleteCrmConnection,
  getIntentOverview,
  reviewAccessRenewal,
  syncCrmDeal,
  testAlertRule,
  type CrmConnection,
  type GtmAlertRule,
} from '@/lib/intent';

type Tab = 'committees' | 'alerts' | 'crm' | 'attribution' | 'renewals';

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground">
      {children}
    </span>
  );
}

export default function IntentRevOpsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('committees');
  const { data, isLoading } = useQuery({ queryKey: ['intent-overview'], queryFn: getIntentOverview });
  const refresh = () => qc.invalidateQueries({ queryKey: ['intent-overview'] });

  const [ruleName, setRuleName] = useState('');
  const [ruleChannel, setRuleChannel] = useState<GtmAlertRule['channel']>('slack');
  const [ruleDest, setRuleDest] = useState('');
  const [ruleTrigger, setRuleTrigger] = useState('buying_committee_spike');

  const [crmProvider, setCrmProvider] = useState<CrmConnection['provider']>('salesforce');
  const [crmName, setCrmName] = useState('');
  const [crmUrl, setCrmUrl] = useState('');
  const [syncConnId, setSyncConnId] = useState('');
  const [syncExtId, setSyncExtId] = useState('OPP-1001');
  const [syncAccount, setSyncAccount] = useState('');
  const [syncDomain, setSyncDomain] = useState('');
  const [syncStage, setSyncStage] = useState('Proposal');
  const [syncAmount, setSyncAmount] = useState('180000');

  const [outAccount, setOutAccount] = useState('');
  const [outStatus, setOutStatus] = useState<'won' | 'lost' | 'open'>('won');
  const [outAmount, setOutAmount] = useState('150000');
  const [outCycle, setOutCycle] = useState('28');

  const addRuleMut = useMutation({
    mutationFn: () =>
      createAlertRule({
        name: ruleName.trim(),
        channel: ruleChannel,
        destination: ruleDest.trim(),
        triggerKind: ruleTrigger,
      }),
    onSuccess: () => {
      setRuleName('');
      setRuleDest('');
      toast({ title: 'Signal alert rule created' });
      void refresh();
    },
  });

  const testRuleMut = useMutation({
    mutationFn: (id: string) => testAlertRule(id),
    onSuccess: () => {
      toast({ title: 'Test buying signal dispatched' });
      void refresh();
    },
  });

  const delRuleMut = useMutation({
    mutationFn: (id: string) => deleteAlertRule(id),
    onSuccess: () => void refresh(),
  });

  const addCrmMut = useMutation({
    mutationFn: () =>
      createCrmConnection({
        provider: crmProvider,
        name: crmName.trim() || `${crmProvider} CRM`,
        instanceUrl: crmUrl.trim(),
      }),
    onSuccess: (res) => {
      setCrmName('');
      setCrmUrl('');
      setSyncConnId(res.connection.id);
      toast({ title: 'CRM connected' });
      void refresh();
    },
  });

  const delCrmMut = useMutation({
    mutationFn: (id: string) => deleteCrmConnection(id),
    onSuccess: () => void refresh(),
  });

  const syncMut = useMutation({
    mutationFn: () =>
      syncCrmDeal({
        connectionId: syncConnId || (data?.connections[0]?.id ?? ''),
        externalDealId: syncExtId.trim(),
        accountName: syncAccount.trim(),
        accountDomain: syncDomain.trim(),
        stage: syncStage.trim(),
        amountUsd: Number(syncAmount) || 0,
      }),
    onSuccess: (res) => {
      toast({
        title: res.dealRoomUrl
          ? 'CRM synced & Deal Room auto-provisioned'
          : 'CRM deal synced bidirectionally',
      });
      void refresh();
    },
  });

  const outcomeMut = useMutation({
    mutationFn: () =>
      createDealOutcome({
        accountName: outAccount.trim(),
        status: outStatus,
        amountUsd: Number(outAmount) || 0,
        cycleDays: Number(outCycle) || 30,
      }),
    onSuccess: () => {
      setOutAccount('');
      toast({ title: 'Deal outcome logged for attribution' });
      void refresh();
    },
  });

  const reviewRenewalMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approved' | 'denied' }) =>
      reviewAccessRenewal(id, { decision, extendDays: 14 }),
    onSuccess: (_, vars) => {
      toast({
        title: vars.decision === 'approved' ? 'Access extended by 14 days' : 'Renewal request denied',
      });
      void refresh();
    },
  });

  const tabs: Array<{ id: Tab; label: string; icon: typeof Activity; count?: number | undefined }> = [
    { id: 'committees', label: 'Buying Committee & Heat', icon: Flame, count: data?.committees.length },
    { id: 'alerts', label: 'Signal Alerts', icon: Bell, count: data?.alertRules.length },
    { id: 'crm', label: 'CRM Sync', icon: RefreshCw, count: data?.connections.length },
    { id: 'attribution', label: 'Revenue & Heatmaps', icon: DollarSign, count: data?.attribution.length },
    {
      id: 'renewals',
      label: 'Access Renewals',
      icon: KeyRound,
      count: data?.renewals.filter((r) => r.status === 'pending').length,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Intent & RevOps"
        description="Privacy-first buying committee graphs, real-time System One Deal Heat, Slack/Teams signal alerts, bi-directional CRM sync, revenue attribution, and 1-click link renewals."
      />

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                active
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t.label}</span>
              {typeof t.count === 'number' && t.count > 0 && (
                <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-xs">{t.count}</span>
              )}
            </button>
          );
        })}
      </div>

      {isLoading && (
        <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
          Loading live buyer intent signals…
        </div>
      )}

      {!isLoading && tab === 'committees' && (
        <div className="space-y-4">
          {!data?.committees.length ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              No verified account signals yet. Share a Deal Room, Screening, Document, or Lead Magnet to watch Buying Committees and Deal Heat light up here.
            </div>
          ) : (
            data.committees.map((acc) => (
              <div key={acc.domain} className="rounded-xl border border-border bg-card p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold text-foreground">{acc.accountName}</h2>
                      <Pill>{acc.domain}</Pill>
                      <Pill>
                        {acc.heat.tier.toUpperCase()} · {acc.heat.score}/100
                      </Pill>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Champion:{' '}
                      <span className="font-medium text-foreground">
                        {acc.championEmail ?? 'Identifying…'}
                      </span>
                      {' · '}Forwarded {acc.forwardedCount}x · {acc.members.length} verified stakeholders
                    </p>
                  </div>
                  <div className="w-44">
                    <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                      <span>System One Heat</span>
                      <span className="font-semibold text-foreground">{acc.heat.score}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${acc.heat.score}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
                  <strong className="text-foreground">Recommended Next Action:</strong>{' '}
                  {acc.heat.recommendedNextAction}
                </div>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {acc.members.map((m) => (
                    <div key={m.email} className="rounded-lg border border-border p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground truncate">{m.email}</span>
                        <Pill>{m.persona}</Pill>
                      </div>
                      <div className="text-muted-foreground">
                        {m.interactions} touches · {m.sources.join(', ')}
                        {m.forwarded ? ' · Forwarded' : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {!isLoading && tab === 'alerts' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Create Real-Time Signal Alert</h2>
            <div className="space-y-1">
              <Label htmlFor="rule-name">Rule name</Label>
              <Input
                id="rule-name"
                placeholder="e.g. #sales-deals Hot Buying Committee"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                <span>Channel</span>
                <select
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                  value={ruleChannel}
                  onChange={(e) => setRuleChannel(e.target.value as GtmAlertRule['channel'])}
                >
                  <option value="slack">Slack Block Kit Webhook</option>
                  <option value="teams">Microsoft Teams Adaptive Card</option>
                  <option value="email">Instant Email</option>
                  <option value="webhook">Signed Webhook</option>
                </select>
              </label>
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                <span>Trigger Signal</span>
                <select
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                  value={ruleTrigger}
                  onChange={(e) => setRuleTrigger(e.target.value)}
                >
                  <option value="buying_committee_spike">3+ Stakeholders Active</option>
                  <option value="deal_heat_threshold">Deal Heat &gt; 60</option>
                  <option value="nda_signed">Clickwrap NDA Signed</option>
                  <option value="installer_download">Installer / Binary Downloaded</option>
                  <option value="cfo_brief_export">CFO Brief Exported</option>
                  <option value="access_renewal">Expired Link Renewal Requested</option>
                </select>
              </label>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-dest">Webhook URL or Email</Label>
              <Input
                id="rule-dest"
                placeholder="https://hooks.slack.com/services/... or ae@company.com"
                value={ruleDest}
                onChange={(e) => setRuleDest(e.target.value)}
              />
            </div>
            <Button
              disabled={!ruleName.trim() || !ruleDest.trim() || addRuleMut.isPending}
              onClick={() => addRuleMut.mutate()}
            >
              Add Alert Rule
            </Button>
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Active Rules & Recent Dispatches</h2>
            <div className="space-y-2">
              {data?.alertRules.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">{r.name}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {r.channel.toUpperCase()} · {r.triggerKind} · {r.destination}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button variant="secondary" onClick={() => testRuleMut.mutate(r.id)}>
                      Test
                    </Button>
                    <Button variant="ghost" onClick={() => delRuleMut.mutate(r.id)} aria-label="Delete rule">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            {data?.signalEvents.length ? (
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Recent Signal Feed
                </h3>
                {data.signalEvents.slice(0, 6).map((ev) => (
                  <div key={ev.id} className="rounded-md bg-muted/60 px-3 py-2 text-xs">
                    <span className="font-semibold text-foreground">{ev.accountDomain}</span> · {ev.summary} (Heat{' '}
                    {ev.heatScore})
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {!isLoading && tab === 'crm' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Connect CRM (Bi-Directional Sync)</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                <span>Provider</span>
                <select
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                  value={crmProvider}
                  onChange={(e) => setCrmProvider(e.target.value as CrmConnection['provider'])}
                >
                  <option value="salesforce">Salesforce</option>
                  <option value="hubspot">HubSpot</option>
                  <option value="attio">Attio</option>
                  <option value="pipedrive">Pipedrive</option>
                  <option value="twenty">Twenty CRM</option>
                </select>
              </label>
              <div className="space-y-1">
                <Label htmlFor="crm-name">Connection label</Label>
                <Input
                  id="crm-name"
                  placeholder="Enterprise Salesforce"
                  value={crmName}
                  onChange={(e) => setCrmName(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="crm-url">Instance URL</Label>
              <Input
                id="crm-url"
                placeholder="https://your-org.my.salesforce.com"
                value={crmUrl}
                onChange={(e) => setCrmUrl(e.target.value)}
              />
            </div>
            <Button disabled={addCrmMut.isPending} onClick={() => addCrmMut.mutate()}>
              Connect CRM
            </Button>

            {data?.connections.length ? (
              <div className="space-y-2 border-t border-border pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Connected CRMs
                </h3>
                {data.connections.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-lg border border-border p-3 text-sm"
                  >
                    <div>
                      <div className="font-medium text-foreground">{c.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {c.provider} · Auto-room stages: {(c.autoCreateRoomStagesJson ?? []).join(', ')}
                      </div>
                    </div>
                    <Button variant="ghost" onClick={() => delCrmMut.mutate(c.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold text-foreground">
              Sync Opportunity & Auto-Provision Deal Room
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="sync-ext">External Deal ID</Label>
                <Input id="sync-ext" value={syncExtId} onChange={(e) => setSyncExtId(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sync-stage">Stage</Label>
                <Input id="sync-stage" value={syncStage} onChange={(e) => setSyncStage(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sync-acc">Account Name</Label>
                <Input
                  id="sync-acc"
                  placeholder="Acme Logistics"
                  value={syncAccount}
                  onChange={(e) => setSyncAccount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sync-dom">Account Domain</Label>
                <Input
                  id="sync-dom"
                  placeholder="acme.com"
                  value={syncDomain}
                  onChange={(e) => setSyncDomain(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sync-amt">Amount (USD)</Label>
                <Input id="sync-amt" value={syncAmount} onChange={(e) => setSyncAmount(e.target.value)} />
              </div>
            </div>
            <Button
              disabled={!data?.connections.length || !syncAccount.trim() || syncMut.isPending}
              onClick={() => syncMut.mutate()}
            >
              Run Bi-Directional Sync
            </Button>

            {data?.syncRecords.length ? (
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Synced Opportunities
                </h3>
                {data.syncRecords.slice(0, 8).map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-md bg-muted/60 px-3 py-2 text-xs"
                  >
                    <span>
                      <strong className="text-foreground">{r.accountName}</strong> ({r.externalDealId}) ·{' '}
                      {r.stage} · ${r.amountUsd.toLocaleString()}
                    </span>
                    <Pill>Heat {r.heatScore}</Pill>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {!isLoading && tab === 'attribution' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Content-to-Revenue Attribution</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="out-acc">Account Name</Label>
                <Input
                  id="out-acc"
                  placeholder="Northwind Freight"
                  value={outAccount}
                  onChange={(e) => setOutAccount(e.target.value)}
                />
              </div>
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                <span>Outcome</span>
                <select
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                  value={outStatus}
                  onChange={(e) => setOutStatus(e.target.value as 'won' | 'lost' | 'open')}
                >
                  <option value="won">Closed Won</option>
                  <option value="open">Open Pipeline</option>
                  <option value="lost">Closed Lost</option>
                </select>
              </label>
              <div className="space-y-1">
                <Label htmlFor="out-amt">Amount (USD)</Label>
                <Input id="out-amt" value={outAmount} onChange={(e) => setOutAmount(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="out-cycle">Sales Cycle (Days)</Label>
                <Input id="out-cycle" value={outCycle} onChange={(e) => setOutCycle(e.target.value)} />
              </div>
            </div>
            <Button disabled={!outAccount.trim() || outcomeMut.isPending} onClick={() => outcomeMut.mutate()}>
              Log Deal Outcome
            </Button>

            {data?.attribution.length ? (
              <div className="space-y-2 border-t border-border pt-3">
                {data.attribution.map((row) => (
                  <div
                    key={row.assetId}
                    className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-foreground">{row.assetId}</div>
                      <div className="text-muted-foreground">
                        {row.dealsTouched} deals · {row.winRatePct}% win rate (
                        {row.winRateLiftPct >= 0 ? '+' : ''}
                        {row.winRateLiftPct}% lift) · {row.avgCycleDays}d avg cycle
                      </div>
                    </div>
                    <div className="text-right font-semibold text-foreground">
                      ${row.wonRevenueUsd.toLocaleString()} won
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Log outcomes linked to videos, documents, or Deal Rooms to rank revenue influence.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-base font-semibold text-foreground">Drop-Off & Objection Heatmaps</h2>
            {!data?.heatmap.length ? (
              <p className="text-sm text-muted-foreground">
                Consent-gated page dwell and annotation hotspots from Deal Rooms appear here automatically.
              </p>
            ) : (
              <div className="space-y-3">
                {data.heatmap.map((b) => (
                  <div key={b.bucketIndex} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">
                        {b.label} {b.isHotspot ? '🔥 Hotspot' : ''}
                      </span>
                      <span className="text-muted-foreground">
                        {b.retentionPct}% retention · {Math.round(b.avgDwellMs / 1000)}s avg dwell ·{' '}
                        {b.questionsAsked} questions
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${b.isHotspot ? 'bg-amber-500' : 'bg-primary'}`}
                        style={{ width: `${b.retentionPct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!isLoading && tab === 'renewals' && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">Smart Link Expiry Renewal Queue</h2>
          </div>
          {!data?.renewals.length ? (
            <p className="text-sm text-muted-foreground">
              When buyers open an expired screening, file bundle, or Deal Room and click &ldquo;Request Fresh
              Access&rdquo;, requests appear here for 1-click renewal.
            </p>
          ) : (
            data.renewals.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"
              >
                <div>
                  <div className="font-medium text-foreground">
                    {r.requesterEmail} {r.requesterName ? `(${r.requesterName})` : ''}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {r.targetKind} · {r.targetId} {r.note ? `· "${r.note}"` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Pill>{r.status}</Pill>
                  {r.status === 'pending' && (
                    <>
                      <Button onClick={() => reviewRenewalMut.mutate({ id: r.id, decision: 'approved' })}>
                        Approve +14d
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => reviewRenewalMut.mutate({ id: r.id, decision: 'denied' })}
                      >
                        Deny
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
