import type { RoundRobinAssignment } from '@vision/gtm-contract';
import {
  Calendar,
  ExternalLink,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  Video,
} from 'lucide-react';
import { useState } from 'react';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
  useClaimNextPoolHost,
  useCreateGtmSchedulingPool,
  useGtmBookings,
  useGtmConnections,
  useGtmSchedulingPools,
  useRevokeGtmConnection,
  useUpsertGtmConnection,
} from '@/lib/gtm-v2';

const SUPPORTED_PROVIDERS = [
  { id: 'google_workspace', label: 'Google Workspace (Gmail & Calendar)' },
  { id: 'microsoft_365', label: 'Microsoft 365 & Teams' },
  { id: 'zoom', label: 'Zoom Meetings' },
  { id: 'apple_caldav', label: 'Apple iCloud / CalDAV' },
  { id: 'smtp_imap', label: 'SMTP / IMAP Mailbox' },
  { id: 'linkedin_vendor', label: 'LinkedIn (Vendor API)' },
  { id: 'linkedin_bridge', label: 'LinkedIn (Browser Bridge)' },
  { id: 'slack', label: 'Slack Approvals & Alerts' },
  { id: 'rain', label: 'Rain Skills Marketplace' },
  { id: 'custom_mcp', label: 'Custom MCP Server' },
  { id: 'cal_diy', label: 'Cal.diy Self-Hosted Scheduling' },
] as const;

function parseScopes(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((s): s is string => typeof s === 'string');
  return [];
}

function parseMembers(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((s): s is string => typeof s === 'string');
  return [];
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export default function GtmConnectionsPage() {
  const connections = useGtmConnections();
  const pools = useGtmSchedulingPools();
  const bookings = useGtmBookings();

  const upsertConn = useUpsertGtmConnection();
  const revokeConn = useRevokeGtmConnection();
  const createPool = useCreateGtmSchedulingPool();
  const claimNextHost = useClaimNextPoolHost();

  // Connect form
  const [provider, setProvider] = useState<string>('google_workspace');
  const [displayName, setDisplayName] = useState('');
  const [accountLabel, setAccountLabel] = useState('');
  const [scopesCsv, setScopesCsv] = useState('calendar.events,mail.send');
  const [writeOnlySecret, setWriteOnlySecret] = useState('');

  // Pool form
  const [poolName, setPoolName] = useState('');
  const [poolSlug, setPoolSlug] = useState('');
  const [poolDuration, setPoolDuration] = useState('30');
  const [poolBaseUrl, setPoolBaseUrl] = useState('https://cal.diy/mantu');
  const [poolMembersCsv, setPoolMembersCsv] = useState('ae_alex,ae_sam');
  const [lastAssignment, setLastAssignment] = useState<RoundRobinAssignment | null>(null);

  async function handleConnect() {
    if (!displayName.trim()) return;
    try {
      const scopes = scopesCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await upsertConn.mutateAsync({
        provider,
        display_name: displayName.trim(),
        account_label: accountLabel.trim() || displayName.trim(),
        scopes_json: scopes,
        ...(writeOnlySecret.trim()
          ? { secret_json: { credential: writeOnlySecret.trim() } }
          : {}),
      });
      setDisplayName('');
      setAccountLabel('');
      setWriteOnlySecret('');
      toast.success({
        title: 'Connection encrypted and saved',
        description: 'Credentials are envelope-encrypted via KMS and never displayed back.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not save connection',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleRevoke(id: string) {
    try {
      const res = await revokeConn.mutateAsync(id);
      toast.success({
        title: 'Connection revoked',
        description: res.ciphertext_wiped
          ? 'Encrypted secret ciphertext wiped.'
          : 'Connection deactivated.',
      });
    } catch (err) {
      toast.error({
        title: 'Revoke failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreatePool() {
    if (!poolName.trim() || !poolSlug.trim()) return;
    try {
      const members = poolMembersCsv
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      await createPool.mutateAsync({
        name: poolName.trim(),
        slug: poolSlug.trim(),
        duration_minutes: Number(poolDuration) || 30,
        cal_base_url: poolBaseUrl.trim() || 'https://cal.diy',
        member_user_ids: members.length > 0 ? members : ['host_default'],
      });
      setPoolName('');
      setPoolSlug('');
      toast.success({ title: 'Cal.diy round-robin pool created' });
    } catch (err) {
      toast.error({
        title: 'Could not create scheduling pool',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleClaimNext(poolId: string) {
    try {
      const assignment = await claimNextHost.mutateAsync(poolId);
      setLastAssignment(assignment);
      toast.success({
        title: `Assigned host: ${assignment.host_user_id}`,
        description: `Cursor advanced to ${assignment.next_cursor}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not claim next host',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const connectionList = connections.data ?? [];
  const poolList = pools.data ?? [];
  const bookingList = bookings.data ?? [];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Connections & Booking"
        description="Centralized envelope-encrypted OAuth/API integrations and Cal.diy round-robin meeting pools synced to CRM records."
      />

      <GtmCoreStatusBanner errors={[connections.error, pools.error, bookings.error]} />

      <Tabs defaultValue="connections">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="connections">
            <Plug className="mr-1.5 size-4" aria-hidden="true" />
            Connections Hub ({connectionList.length})
          </TabsTrigger>
          <TabsTrigger value="scheduling">
            <Calendar className="mr-1.5 size-4" aria-hidden="true" />
            Cal.diy Pools &amp; Bookings ({poolList.length})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Connections Hub */}
        <TabsContent value="connections" className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">Connect Integration</h2>
              <Badge tone="success" className="rounded-[6px] font-mono">
                <KeyRound aria-hidden="true" />
                Envelope KMS Encrypted · Write-Only Secrets
              </Badge>
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
              <div>
                <Label htmlFor="conn-provider">Provider</Label>
                <select
                  id="conn-provider"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
                >
                  {SUPPORTED_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="conn-name">Display Name</Label>
                <Input
                  id="conn-name"
                  placeholder="EMEA Revenue Workspace"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="conn-label">Account Label</Label>
                <Input
                  id="conn-label"
                  placeholder="revops@mantu.com"
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="conn-scopes">Scopes (comma-separated)</Label>
                <Input
                  id="conn-scopes"
                  value={scopesCsv}
                  onChange={(e) => setScopesCsv(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="conn-secret">Token / Key (write-only)</Label>
                <Input
                  id="conn-secret"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Never shown after save"
                  value={writeOnlySecret}
                  onChange={(e) => setWriteOnlySecret(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                size="sm"
                loading={upsertConn.isPending}
                onClick={() => void handleConnect()}
              >
                <Plus aria-hidden="true" />
                Save Encrypted Connection
              </Button>
            </div>
          </section>

          {connectionList.length === 0 ? (
            <EmptyState
              icon={Plug}
              title="No active connections"
              description="Connect Google Workspace, Microsoft 365, Zoom, Cal.diy, LinkedIn, Slack, Rain, or custom MCP servers above."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {connectionList.map((conn) => {
                const scopes = parseScopes(conn.scopes_json);
                const healthy = conn.status === 'connected' && !conn.last_error_class;
                return (
                  <article
                    key={conn.id}
                    className="flex flex-col justify-between gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-ardoise dark:text-pousse">
                            {conn.provider.replace(/_/g, ' ')}
                          </p>
                          <h3 className="text-base font-semibold text-heading">
                            {conn.display_name}
                          </h3>
                          <p className="text-xs text-muted-foreground">{conn.account_label}</p>
                        </div>
                        <Badge
                          tone={healthy ? 'success' : 'warning'}
                          className="rounded-[6px] font-mono"
                        >
                          {conn.status}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <Badge
                          tone={conn.has_secret ? 'purple' : 'neutral'}
                          className="rounded-[6px] font-mono"
                        >
                          <ShieldCheck aria-hidden="true" />
                          {conn.has_secret
                            ? `KMS v${conn.key_version} sealed`
                            : 'No secret stored'}
                        </Badge>
                        {conn.last_error_class ? (
                          <Badge tone="danger" className="rounded-[6px] font-mono">
                            {conn.last_error_class}
                          </Badge>
                        ) : null}
                      </div>

                      {scopes.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {scopes.map((scope) => (
                            <code
                              key={scope}
                              className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-[0.65rem] text-muted-foreground"
                            >
                              {scope}
                            </code>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between border-t border-border pt-3 text-xs">
                      <span className="font-mono text-muted-foreground">
                        Checked: {conn.last_health_check_at ?? 'Pending'}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2.5 text-danger"
                        disabled={revokeConn.isPending}
                        onClick={() => void handleRevoke(conn.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Revoke
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Cal.diy Scheduling Pools & Synced Bookings */}
        <TabsContent value="scheduling" className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="text-lg font-semibold text-heading">Create Cal.diy Round-Robin Pool</h2>
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
              <div>
                <Label htmlFor="pool-name">Pool Name</Label>
                <Input
                  id="pool-name"
                  placeholder="Enterprise Discovery 30m"
                  value={poolName}
                  onChange={(e) => setPoolName(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="pool-slug">Booking Slug</Label>
                <Input
                  id="pool-slug"
                  placeholder="enterprise-discovery"
                  value={poolSlug}
                  onChange={(e) => setPoolSlug(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="pool-url">Cal.diy Base URL</Label>
                <Input
                  id="pool-url"
                  value={poolBaseUrl}
                  onChange={(e) => setPoolBaseUrl(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="pool-members">Host User IDs (CSV)</Label>
                <Input
                  id="pool-members"
                  value={poolMembersCsv}
                  onChange={(e) => setPoolMembersCsv(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="pool-duration">Duration (min)</Label>
                <div className="flex gap-2">
                  <Input
                    id="pool-duration"
                    type="number"
                    value={poolDuration}
                    onChange={(e) => setPoolDuration(e.target.value)}
                    className="h-10 w-20 text-sm"
                  />
                  <Button
                    size="sm"
                    className="flex-1"
                    loading={createPool.isPending}
                    onClick={() => void handleCreatePool()}
                  >
                    <Plus aria-hidden="true" />
                    Pool
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {lastAssignment ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-success-text/30 bg-success-soft px-4 py-3 text-xs text-success-text"
            >
              <span>
                Next round-robin host claimed: <strong>{lastAssignment.host_user_id}</strong> (pool{' '}
                <code>{lastAssignment.pool_id}</code>, index {lastAssignment.assigned_index} -&gt;
                cursor {lastAssignment.next_cursor})
              </span>
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2">
            {poolList.map((pool) => {
              const members = parseMembers(pool.member_user_ids_json);
              const bookingUrl = `${pool.cal_base_url.replace(/\/+$/, '')}/${pool.slug}`;
              return (
                <article
                  key={pool.id}
                  className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-heading">{pool.name}</h3>
                      <p className="font-mono text-xs text-primary">{bookingUrl}</p>
                    </div>
                    <Badge tone="purple" className="rounded-[6px] font-mono">
                      {pool.duration_minutes} min
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Users className="size-3.5" aria-hidden="true" />
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                        aria-hidden="true"
                      />
                      Hosts: {members.join(', ') || 'None'}
                    </span>
                    <span className="font-mono">· Cursor #{pool.round_robin_cursor}</span>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={claimNextHost.isPending}
                      onClick={() => void handleClaimNext(pool.id)}
                    >
                      <RefreshCw aria-hidden="true" />
                      Claim Next Host
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>

          <section className="space-y-3 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="text-lg font-semibold text-heading">
              Synced Cal.diy Bookings ({bookingList.length})
            </h2>
            {bookingList.length === 0 ? (
              <EmptyState
                icon={Calendar}
                title="No bookings synced yet"
                description="Incoming Cal.diy webhooks automatically link attendees to CRM contacts, deals, and cancel follow-up sequences."
                className="py-8"
              />
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Meeting &amp; Attendee</th>
                      <th className="px-4 py-2.5 font-semibold">Host</th>
                      <th className="px-4 py-2.5 font-semibold">CRM Links</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Video</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {bookingList.map((booking) => (
                      <tr key={booking.id}>
                        <td className="px-4 py-2.5">
                          <p className="font-semibold text-heading">{booking.title}</p>
                          <p className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <span
                              className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                              aria-hidden="true"
                            />
                            {booking.attendee_name} ({booking.attendee_email}) · {booking.start_time}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 font-mono">{booking.host_user_id}</td>
                        <td className="px-4 py-2.5 font-mono text-[0.7rem] text-muted-foreground">
                          {booking.contact_id ? `contact:${booking.contact_id}` : '—'}
                          {booking.deal_id ? ` · deal:${booking.deal_id}` : ''}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge
                            tone={booking.status === 'accepted' ? 'success' : 'neutral'}
                            className="rounded-[6px] font-mono"
                          >
                            {booking.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5">
                          {isSafeHttpUrl(booking.video_url) ? (
                            <a
                              href={booking.video_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 underline"
                            >
                              <Video className="size-3.5" aria-hidden="true" />
                              Join
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
