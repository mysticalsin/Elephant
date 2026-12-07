import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Cpu,
  Gauge,
  Globe,
  Layers,
  ShieldAlert,
  Webhook,
} from 'lucide-react';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { formatBytes } from '@/lib/format';
import {
  addTenantDomain,
  createLifecyclePolicy,
  createPlatformWebhook,
  createStudioComment,
  createStudioTemplate,
  createStudioVersion,
  createTenant,
  getPlatformOverview,
  invokeMcpRpc,
  runFileScan,
  testPlatformWebhook,
  updateTenantPlan,
  verifyTenantDomain,
} from '@/lib/platform';

type Tab = 'tenants' | 'ecosystem' | 'scans' | 'billing' | 'studio';

function encodeTextBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

const EICAR_SAMPLE =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export default function AdminPlatformPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('tenants');
  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'platform', 'overview'],
    queryFn: getPlatformOverview,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'platform', 'overview'] });

  // #46 Multi-tenant & domains
  const [tenantName, setTenantName] = useState('');
  const [tenantPlan, setTenantPlan] = useState<'free' | 'growth' | 'enterprise'>('enterprise');
  const [tenantDomain, setTenantDomain] = useState('');
  const [customHostname, setCustomHostname] = useState('');

  // #47 Webhooks & MCP
  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('https://hooks.example.com/elephant');
  const [hookEvent, setHookEvent] = useState('deal.heat.high');
  const [lastSecret, setLastSecret] = useState<string | null>(null);
  const [mcpQuery, setMcpQuery] = useState('SOC2');
  const [mcpOutput, setMcpOutput] = useState<string>('');

  // #48 YARA & provenance scanner
  const [scanFilename, setScanFilename] = useState('Enterprise-Brief.pdf');
  const [scanPayload, setScanPayload] = useState('%PDF-1.7 Clean executive brief');

  // #49 Billing quotas & lifecycle
  const [seatLimit, setSeatLimit] = useState('100');
  const [storageGbLimit, setStorageGbLimit] = useState('500');
  const [roomsLimit, setRoomsLimit] = useState('250');
  const [policyName, setPolicyName] = useState('Auto-Archive Cold Documents');
  const [policyTarget, setPolicyTarget] = useState<'documents' | 'deal_rooms' | 'videos'>('documents');
  const [archiveDays, setArchiveDays] = useState('90');
  const [deleteDays, setDeleteDays] = useState('365');

  // #50 Collaborative Block Studio
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<
    'enterprise_rfp' | 'saas_trial' | 'executive_qbr' | 'abm_microsite'
  >('enterprise_rfp');
  const [tplDesc, setTplDesc] = useState('');
  const [commentTarget, setCommentTarget] = useState('room_global');
  const [commentBody, setCommentBody] = useState('');
  const [versionSummary, setVersionSummary] = useState('Updated CFO ROI block & security pack');

  const tenantMut = useMutation({
    mutationFn: () =>
      createTenant({
        name: tenantName.trim(),
        plan: tenantPlan,
        primaryDomain: tenantDomain.trim(),
        accentColor: '#2B0058',
      }),
    onSuccess: () => {
      setTenantName('');
      setTenantDomain('');
      toast({ title: 'Multi-tenant workspace provisioned with PDP policy & quota plan' });
      void refresh();
    },
  });

  const domainMut = useMutation({
    mutationFn: (tenantId: string) =>
      addTenantDomain({ tenantId, hostname: customHostname.trim() }),
    onSuccess: () => {
      setCustomHostname('');
      toast({ title: 'Custom white-label domain added — DNS records generated' });
      void refresh();
    },
  });

  const verifyDomainMut = useMutation({
    mutationFn: (id: string) => verifyTenantDomain(id),
    onSuccess: () => {
      toast({ title: 'Custom domain verified (CNAME/SPF/DKIM active)' });
      void refresh();
    },
  });

  const hookMut = useMutation({
    mutationFn: () =>
      createPlatformWebhook({
        name: hookName.trim(),
        targetUrl: hookUrl.trim(),
        events: [hookEvent.trim()],
      }),
    onSuccess: (res) => {
      setHookName('');
      setLastSecret(res.signingSecret);
      toast({ title: 'HMAC-SHA256 signed webhook registered' });
      void refresh();
    },
  });

  const testHookMut = useMutation({
    mutationFn: (id: string) => testPlatformWebhook(id),
    onSuccess: (res) => {
      toast({ title: `Delivered signed event (${res.signatureHeader.slice(0, 26)}…)` });
      void refresh();
    },
  });

  const mcpMut = useMutation({
    mutationFn: (method: 'tools/list' | 'search_proof') =>
      method === 'tools/list'
        ? invokeMcpRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        : invokeMcpRpc({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'search_proof', arguments: { query: mcpQuery } },
          }),
    onSuccess: (res) => {
      setMcpOutput(JSON.stringify(res, null, 2));
      toast({ title: 'MCP JSON-RPC 2.0 response received' });
    },
  });

  const scanMut = useMutation({
    mutationFn: () =>
      runFileScan({
        filename: scanFilename.trim(),
        sampleContentBase64: encodeTextBase64(scanPayload),
      }),
    onSuccess: (res) => {
      toast({ title: `File scan verdict: ${res.scan.verdict.toUpperCase()}` });
      void refresh();
    },
  });

  const planMut = useMutation({
    mutationFn: (tenantId: string) =>
      updateTenantPlan({
        tenantId,
        tier: tenantPlan,
        seatLimit: Number(seatLimit) || 50,
        storageGbLimit: Number(storageGbLimit) || 250,
        roomsLimit: Number(roomsLimit) || 200,
      }),
    onSuccess: () => {
      toast({ title: 'Usage billing quotas updated' });
      void refresh();
    },
  });

  const lifecycleMut = useMutation({
    mutationFn: () =>
      createLifecyclePolicy({
        name: policyName.trim(),
        targetKind: policyTarget,
        archiveAfterDays: Number(archiveDays) || 90,
        deleteAfterDays: Number(deleteDays) || 365,
      }),
    onSuccess: () => {
      toast({ title: 'Automated lifecycle retention policy created' });
      void refresh();
    },
  });

  const tplMut = useMutation({
    mutationFn: () =>
      createStudioTemplate({
        name: tplName.trim(),
        category: tplCategory,
        description: tplDesc.trim() || 'Reusable Deal Room & ABM block composition',
        blocks: [
          { id: 'hero', kind: 'hero', title: tplName.trim() },
          { id: 'proof', kind: 'video_playlist', title: 'Verified Proof' },
        ],
      }),
    onSuccess: () => {
      setTplName('');
      setTplDesc('');
      toast({ title: 'Template published to Studio Marketplace' });
      void refresh();
    },
  });

  const commentMut = useMutation({
    mutationFn: () =>
      createStudioComment({
        targetKind: 'deal_room',
        targetId: commentTarget.trim() || 'room_global',
        blockId: 'hero',
        body: commentBody.trim(),
      }),
    onSuccess: () => {
      setCommentBody('');
      toast({ title: 'Inline studio comment posted' });
      void refresh();
    },
  });

  const versionMut = useMutation({
    mutationFn: () =>
      createStudioVersion({
        targetKind: 'deal_room',
        targetId: commentTarget.trim() || 'room_global',
        summary: versionSummary.trim(),
        snapshot: { savedAt: Date.now(), blocks: ['hero', 'roi', 'trust'] },
      }),
    onSuccess: (res) => {
      toast({ title: `Saved immutable studio snapshot v${res.version.versionNumber}` });
      void refresh();
    },
  });

  const firstTenantId = data?.tenants[0]?.id ?? '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform & scale"
        description="Multi-tenant white-label domains & PDP policies, Agent-Native MCP & signed webhooks, YARA provenance scanning, usage billing quotas, and Collaborative Block Studio."
      />

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {(
          [
            ['tenants', 'Multi-Tenant & Domains', Building2],
            ['ecosystem', 'MCP & Signed Webhooks', Webhook],
            ['scans', 'YARA File Scans', ShieldAlert],
            ['billing', 'Billing & Lifecycle', Gauge],
            ['studio', 'Studio Marketplace', Layers],
          ] as const
        ).map(([key, label, Icon]) => (
          <Button
            key={key}
            variant={tab === key ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab(key)}
          >
            <Icon className="mr-1.5 h-4 w-4" />
            {label}
          </Button>
        ))}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading platform control plane…</p>
      ) : null}

      {tab === 'tenants' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Building2 className="h-4 w-4" /> Provision Tenant Workspace (#46)
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="tenant-name">Workspace name</Label>
                <Input
                  id="tenant-name"
                  placeholder="Acme Enterprise EMEA"
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="tenant-plan">Plan tier</Label>
                <select
                  id="tenant-plan"
                  className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
                  value={tenantPlan}
                  onChange={(e) => setTenantPlan(e.target.value as 'free' | 'growth' | 'enterprise')}
                >
                  <option value="free">Free</option>
                  <option value="growth">Growth</option>
                  <option value="enterprise">Enterprise</option>
                </select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="tenant-domain">Primary white-label domain</Label>
                <Input
                  id="tenant-domain"
                  placeholder="rooms.acme.com"
                  value={tenantDomain}
                  onChange={(e) => setTenantDomain(e.target.value)}
                />
              </div>
            </div>
            <Button
              disabled={tenantName.trim().length < 2 || tenantMut.isPending}
              onClick={() => tenantMut.mutate()}
            >
              Provision tenant
            </Button>

            <div className="space-y-2 pt-2">
              <h3 className="text-sm font-medium">Active tenants ({data?.tenants.length ?? 0})</h3>
              {(data?.tenants ?? []).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between rounded-lg border border-border p-3 text-sm"
                >
                  <div>
                    <div className="font-medium">{t.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {t.slug} · {t.plan} · {t.primaryDomain || 'default domain'} ·{' '}
                      {t.pdpRulesJson.length} PDP rules
                    </div>
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700">
                    {t.status}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Globe className="h-4 w-4" /> White-Label Domains, SPF & DKIM
            </h2>
            <div className="flex gap-2">
              <Input
                placeholder="deals.customer-brand.com"
                value={customHostname}
                onChange={(e) => setCustomHostname(e.target.value)}
              />
              <Button
                disabled={!firstTenantId || customHostname.trim().length < 4 || domainMut.isPending}
                onClick={() => domainMut.mutate(firstTenantId)}
              >
                Add domain
              </Button>
            </div>
            {!firstTenantId ? (
              <p className="text-xs text-muted-foreground">
                Provision a tenant first to attach custom white-label hostnames.
              </p>
            ) : null}
            <div className="space-y-2">
              {(data?.domains ?? []).map((d) => (
                <div key={d.id} className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-semibold">{d.hostname}</span>
                    {d.dnsStatus === 'verified' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Verified
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={verifyDomainMut.isPending}
                        onClick={() => verifyDomainMut.mutate(d.id)}
                      >
                        Verify DNS
                      </Button>
                    )}
                  </div>
                  <div className="font-mono text-muted-foreground">SPF: {d.spfRecord}</div>
                  <div className="font-mono text-muted-foreground">DKIM: {d.dkimRecord}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'ecosystem' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Cpu className="h-4 w-4" /> Agent-Native MCP Server (`POST /api/mcp`) (#47)
            </h2>
            <p className="text-xs text-muted-foreground">
              Exposes {data?.mcpTools.length ?? 4} JSON-RPC 2.0 tools (`search_proof`,
              `create_deal_room`, `get_deal_heat`, `generate_abm_page`) for Claude, Cursor, and
              autonomous GTM agents.
            </p>
            <div className="flex flex-wrap gap-2">
              <Input
                className="max-w-xs"
                value={mcpQuery}
                onChange={(e) => setMcpQuery(e.target.value)}
                placeholder="Query for search_proof"
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={mcpMut.isPending}
                onClick={() => mcpMut.mutate('tools/list')}
              >
                Run tools/list
              </Button>
              <Button
                size="sm"
                disabled={mcpMut.isPending}
                onClick={() => mcpMut.mutate('search_proof')}
              >
                Call search_proof
              </Button>
            </div>
            <div className="grid gap-2">
              {(data?.mcpTools ?? []).map((tool) => (
                <div key={tool.name} className="rounded-lg border border-border p-2.5 text-xs">
                  <span className="font-mono font-semibold">{tool.name}</span> — {tool.description}
                </div>
              ))}
            </div>
            {mcpOutput ? (
              <pre className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
                {mcpOutput}
              </pre>
            ) : null}
          </section>

          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Webhook className="h-4 w-4" /> HMAC-SHA256 Signed Webhook Event Bus
            </h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                placeholder="RevOps Slack Relay"
                value={hookName}
                onChange={(e) => setHookName(e.target.value)}
              />
              <Input
                placeholder="deal.heat.high"
                value={hookEvent}
                onChange={(e) => setHookEvent(e.target.value)}
              />
              <Input
                className="sm:col-span-2"
                placeholder="https://hooks.example.com/elephant"
                value={hookUrl}
                onChange={(e) => setHookUrl(e.target.value)}
              />
            </div>
            <Button
              disabled={hookName.trim().length < 2 || hookMut.isPending}
              onClick={() => hookMut.mutate()}
            >
              Register signed webhook
            </Button>
            {lastSecret ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 font-mono text-xs">
                Signing secret (save once): {lastSecret}
              </div>
            ) : null}
            <div className="space-y-2">
              {(data?.webhooks ?? []).map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-lg border border-border p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold">{w.name}</div>
                    <div className="font-mono text-muted-foreground">{w.targetUrl}</div>
                    <div className="text-muted-foreground">Events: {w.eventsJson.join(', ')}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={testHookMut.isPending}
                    onClick={() => testHookMut.mutate(w.id)}
                  >
                    Send signed test
                  </Button>
                </div>
              ))}
            </div>
            {(data?.deliveries.length ?? 0) > 0 && (
              <div className="space-y-1 pt-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Recent signed deliveries ({data?.deliveries.length})
                </h3>
                {(data?.deliveries ?? []).slice(0, 5).map((del) => (
                  <div key={del.id} className="rounded border border-border p-2 font-mono text-xs">
                    {del.eventType} · HTTP {del.responseStatus ?? '—'} ·{' '}
                    {del.signatureHeader.slice(0, 34)}…
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'scans' && (
        <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ShieldAlert className="h-4 w-4" /> Async Malware, YARA & Cryptographic Provenance Scanner
            (#48)
          </h2>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setScanFilename('Executive-Brief.pdf');
                setScanPayload('%PDF-1.7 Verified clean executive brief');
              }}
            >
              Load Clean PDF Sample
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setScanFilename('eicar-test-drop.bin');
                setScanPayload(EICAR_SAMPLE);
              }}
            >
              Load EICAR Quarantine Sample
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setScanFilename('macro-proposal.docm');
                setScanPayload('Sub AutoOpen()\nMsgBox "Macro check"\nEnd Sub');
              }}
            >
              Load Suspicious VBA Sample
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="scan-file">Filename</Label>
              <Input
                id="scan-file"
                value={scanFilename}
                onChange={(e) => setScanFilename(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="scan-body">Sample payload bytes (UTF-8)</Label>
              <Input
                id="scan-body"
                value={scanPayload}
                onChange={(e) => setScanPayload(e.target.value)}
              />
            </div>
          </div>
          <Button
            disabled={!scanFilename.trim() || scanMut.isPending}
            onClick={() => scanMut.mutate()}
          >
            Run YARA & SHA-256 provenance scan
          </Button>

          <div className="space-y-2 pt-2">
            {(data?.scans ?? []).map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    {s.filename}{' '}
                    <span className="font-normal text-muted-foreground">
                      ({formatBytes(s.sizeBytes)} · {s.codeSignature})
                    </span>
                  </div>
                  <div className="font-mono text-muted-foreground">SHA-256: {s.sha256}</div>
                  {s.yaraMatchesJson.length > 0 && (
                    <div className="font-mono text-rose-600">
                      YARA hits: {s.yaraMatchesJson.join(', ')}
                    </div>
                  )}
                </div>
                <span
                  className={
                    s.verdict === 'clean'
                      ? 'rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-700'
                      : s.verdict === 'suspicious'
                        ? 'rounded-full bg-amber-500/10 px-2.5 py-0.5 font-semibold text-amber-700'
                        : 'rounded-full bg-rose-500/10 px-2.5 py-0.5 font-semibold text-rose-700'
                  }
                >
                  {s.verdict.toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'billing' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Gauge className="h-4 w-4" /> Live Usage Quotas & Billing Plan (#49)
            </h2>
            {data ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border p-3">
                  <div className="text-xs text-muted-foreground">Seats used</div>
                  <div className="text-lg font-semibold">
                    {data.liveUsage.seatsUsed} ({data.quota.seatsUsedPct}%)
                  </div>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <div className="text-xs text-muted-foreground">R2 Storage</div>
                  <div className="text-lg font-semibold">
                    {formatBytes(data.liveUsage.storageBytesUsed)} ({data.quota.storageUsedPct}%)
                  </div>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <div className="text-xs text-muted-foreground">Deal Rooms</div>
                  <div className="text-lg font-semibold">
                    {data.liveUsage.roomsUsed} ({data.quota.roomsUsedPct}%)
                  </div>
                </div>
              </div>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="seat-limit">Seat limit</Label>
                <Input
                  id="seat-limit"
                  type="number"
                  value={seatLimit}
                  onChange={(e) => setSeatLimit(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="storage-limit">Storage GB</Label>
                <Input
                  id="storage-limit"
                  type="number"
                  value={storageGbLimit}
                  onChange={(e) => setStorageGbLimit(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rooms-limit">Rooms limit</Label>
                <Input
                  id="rooms-limit"
                  type="number"
                  value={roomsLimit}
                  onChange={(e) => setRoomsLimit(e.target.value)}
                />
              </div>
            </div>
            <Button
              disabled={!firstTenantId || planMut.isPending}
              onClick={() => planMut.mutate(firstTenantId)}
            >
              Update tenant quota plan
            </Button>
          </section>

          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="text-base font-semibold">Automated Lifecycle & Retention Policies</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                placeholder="Policy name"
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
              />
              <select
                className="h-9 rounded-md border border-border bg-background px-3 text-sm"
                value={policyTarget}
                onChange={(e) =>
                  setPolicyTarget(e.target.value as 'documents' | 'deal_rooms' | 'videos')
                }
              >
                <option value="documents">Documents</option>
                <option value="deal_rooms">Deal Rooms</option>
                <option value="videos">Videos</option>
              </select>
              <Input
                type="number"
                placeholder="Archive after days"
                value={archiveDays}
                onChange={(e) => setArchiveDays(e.target.value)}
              />
              <Input
                type="number"
                placeholder="Delete after days"
                value={deleteDays}
                onChange={(e) => setDeleteDays(e.target.value)}
              />
            </div>
            <Button
              disabled={policyName.trim().length < 2 || lifecycleMut.isPending}
              onClick={() => lifecycleMut.mutate()}
            >
              Add lifecycle rule
            </Button>
            <div className="space-y-2">
              {(data?.lifecyclePolicies ?? []).map((p) => (
                <div key={p.id} className="rounded-lg border border-border p-3 text-xs">
                  <div className="font-semibold">
                    {p.name} ({p.targetKind})
                  </div>
                  <div className="text-muted-foreground">
                    Archive after {p.archiveAfterDays}d · Purge after {p.deleteAfterDays}d
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'studio' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Layers className="h-4 w-4" /> Collaborative Block Studio & Marketplace (#50)
            </h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                placeholder="Template name (e.g. FinTech Security Pack)"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
              />
              <select
                className="h-9 rounded-md border border-border bg-background px-3 text-sm"
                value={tplCategory}
                onChange={(e) =>
                  setTplCategory(
                    e.target.value as
                      | 'enterprise_rfp'
                      | 'saas_trial'
                      | 'executive_qbr'
                      | 'abm_microsite',
                  )
                }
              >
                <option value="enterprise_rfp">Enterprise RFP</option>
                <option value="saas_trial">SaaS Trial</option>
                <option value="executive_qbr">Executive QBR</option>
                <option value="abm_microsite">ABM Microsite</option>
              </select>
              <Input
                className="sm:col-span-2"
                placeholder="Description"
                value={tplDesc}
                onChange={(e) => setTplDesc(e.target.value)}
              />
            </div>
            <Button
              disabled={tplName.trim().length < 2 || tplMut.isPending}
              onClick={() => tplMut.mutate()}
            >
              Publish custom template
            </Button>

            <div className="space-y-2 pt-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Marketplace blueprints (
                {(data?.builtinTemplates.length ?? 0) + (data?.customTemplates.length ?? 0)})
              </h3>
              {[...(data?.builtinTemplates ?? []), ...(data?.customTemplates ?? [])].map((tpl) => (
                <div key={tpl.slug} className="rounded-lg border border-border p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{tpl.name}</span>
                    <span className="rounded bg-muted px-2 py-0.5 font-mono">{tpl.category}</span>
                  </div>
                  <div className="mt-1 text-muted-foreground">{tpl.description}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
            <h2 className="text-base font-semibold">Inline Review Comments & Version History</h2>
            <div className="space-y-2">
              <Input
                placeholder="Target room/page ID"
                value={commentTarget}
                onChange={(e) => setCommentTarget(e.target.value)}
              />
              <div className="flex gap-2">
                <Input
                  placeholder="Leave a comment on the hero block…"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                />
                <Button
                  size="sm"
                  disabled={!commentBody.trim() || commentMut.isPending}
                  onClick={() => commentMut.mutate()}
                >
                  Comment
                </Button>
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Version snapshot summary"
                  value={versionSummary}
                  onChange={(e) => setVersionSummary(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={versionSummary.trim().length < 2 || versionMut.isPending}
                  onClick={() => versionMut.mutate()}
                >
                  Save snapshot
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Comments ({data?.comments.length ?? 0})
              </h3>
              {(data?.comments ?? []).slice(0, 5).map((c) => (
                <div key={c.id} className="rounded border border-border p-2 text-xs">
                  <span className="font-semibold">{c.authorEmail}</span> ({c.targetId}#{c.blockId}):{' '}
                  {c.body}
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Immutable Version Snapshots ({data?.versions.length ?? 0})
              </h3>
              {(data?.versions ?? []).slice(0, 5).map((v) => (
                <div key={v.id} className="rounded border border-border p-2 font-mono text-xs">
                  v{v.versionNumber} · {v.targetId} — {v.summary}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
