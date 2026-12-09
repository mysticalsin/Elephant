import type {
  CreatedMcpApiKey,
  RoundRobinAssignment,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import {
  Activity,
  Bot,
  Briefcase,
  Calendar,
  CalendarCheck2,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Mail,
  MessageSquare,
  Plug,
  Plus,
  Radar,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  Video,
  Webhook,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  isGtmForbidden,
  useClaimNextPoolHost,
  useCreateGtmBooking,
  useCreateGtmMcpKey,
  useCreateGtmSchedulingPool,
  useGtmBookings,
  useGtmConnections,
  useGtmMcpKeys,
  useGtmSchedulingPools,
  useRevokeGtmConnection,
  useRevokeGtmMcpKey,
  useUpsertGtmConnection,
} from '@/lib/gtm-v2';
import { useBridgeStatus } from '@/lib/linkedin-bridge';

const SUPPORTED_PROVIDERS = [
  { id: 'google_workspace', label: 'Google Workspace (Gmail & Calendar)' },
  { id: 'microsoft_365', label: 'Microsoft 365 & Teams' },
  { id: 'zoom', label: 'Zoom Meetings' },
  { id: 'apple_caldav', label: 'Apple iCloud / CalDAV' },
  { id: 'smtp_imap', label: 'SMTP / IMAP Mailbox' },
  { id: 'linkedin_vendor', label: 'LinkedIn (Partner API)' },
  { id: 'linkedin_bridge', label: 'LinkedIn (Browser Sync)' },
  { id: 'slack', label: 'Slack Approvals & Alerts' },
  { id: 'rain', label: 'Rain Playbooks Catalog' },
  { id: 'custom_mcp', label: 'Custom MCP Server' },
  { id: 'cal_diy', label: 'Elephant Scheduling (Self-Hosted)' },
] as const;

const SCOPED_API_TOOLS = [
  'crm.query_pipeline',
  'crm.list_companies',
  'memory.recall',
  'agent.create_brief',
  'memory.propose_candidate',
] as const;

interface IntegrationPreset {
  id: (typeof SUPPORTED_PROVIDERS)[number]['id'];
  title: string;
  subtitle: string;
  defaultDisplayName: string;
  defaultAccountLabel: string;
  defaultScopes: string;
  icon: typeof Mail;
}

const INTEGRATION_HUB_ITEMS: readonly IntegrationPreset[] = [
  {
    id: 'google_workspace',
    title: 'Google Workspace',
    subtitle: 'Gmail outreach & Calendar sync',
    defaultDisplayName: 'Google Workspace Revenue',
    defaultAccountLabel: 'tony.walteur@gmail.com',
    defaultScopes: 'gmail.send,calendar.events',
    icon: Mail,
  },
  {
    id: 'microsoft_365',
    title: 'Microsoft 365 & Teams',
    subtitle: 'Outlook Mail, Calendar & Teams',
    defaultDisplayName: 'Microsoft 365 Enterprise',
    defaultAccountLabel: 'sales@company.com',
    defaultScopes: 'Mail.Send,Calendars.ReadWrite,OnlineMeetings.ReadWrite',
    icon: Globe,
  },
  {
    id: 'smtp_imap',
    title: 'SMTP / IMAP Mailbox',
    subtitle: 'Direct domain mail & DNS health',
    defaultDisplayName: 'Founders Outbound SMTP/IMAP',
    defaultAccountLabel: 'founders@elephant-gtm.io',
    defaultScopes: 'mail.send,mail.read,dns.verify',
    icon: Server,
  },
  {
    id: 'zoom',
    title: 'Zoom',
    subtitle: 'Auto-generated meeting links',
    defaultDisplayName: 'Zoom Revenue Rooms',
    defaultAccountLabel: 'meetings@company.com',
    defaultScopes: 'meeting:write,recording:read',
    icon: Video,
  },
  {
    id: 'linkedin_vendor',
    title: 'LinkedIn Partner API',
    subtitle: 'Approved partner seat messaging',
    defaultDisplayName: 'LinkedIn Partner Seat',
    defaultAccountLabel: 'tony-walteur',
    defaultScopes: 'messaging.send,profile.read',
    icon: Briefcase,
  },
  {
    id: 'linkedin_bridge',
    title: 'LinkedIn Browser Sync',
    subtitle: 'Consented Chrome extension sync',
    defaultDisplayName: 'LinkedIn Browser Sync',
    defaultAccountLabel: 'tony-walteur',
    defaultScopes: 'assisted_manual,session.consent',
    icon: Briefcase,
  },
  {
    id: 'cal_diy',
    title: 'Elephant Scheduling',
    subtitle: 'Built-in round-robin booking pools',
    defaultDisplayName: 'Elephant Founders Booking Pool',
    defaultAccountLabel: '/book/founders-discovery',
    defaultScopes: 'bookings.read,bookings.write,webhooks',
    icon: Calendar,
  },
  {
    id: 'slack',
    title: 'Slack',
    subtitle: 'Approval queue & workspace alerts',
    defaultDisplayName: 'Slack Workspace Alerts',
    defaultAccountLabel: '#gtm-approvals',
    defaultScopes: 'chat:write,approvals:notify',
    icon: MessageSquare,
  },
  {
    id: 'rain',
    title: 'Rain Playbooks',
    subtitle: 'Verified outreach playbooks & scoring',
    defaultDisplayName: 'Rain Verified Catalog',
    defaultAccountLabel: 'rain-catalog',
    defaultScopes: 'skills.sync,royalties.read,ed25519.verify',
    icon: Sparkles,
  },
  {
    id: 'custom_mcp',
    title: 'Custom MCP Server',
    subtitle: 'External workspace agent tools',
    defaultDisplayName: 'Custom MCP Server',
    defaultAccountLabel: 'https://mcp.internal.local',
    defaultScopes: 'crm.query_pipeline,memory.recall,agent.create_brief',
    icon: Bot,
  },
];

function isConnectionActive(status: string | null | undefined): boolean {
  return status === 'connected' || status === 'active';
}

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

function buildNextDaySlot(durationMinutes: number): { startIso: string; endIso: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  start.setUTCHours(15, 0, 0, 0);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

function resolveDefaultBookingBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/book`;
  }
  return '/book';
}

type ConnectionsTab = 'channels' | 'scheduling' | 'api';

function resolveConnectionsTab(raw: string | null): ConnectionsTab {
  if (raw === 'scheduling' || raw === 'api' || raw === 'channels') {
    return raw;
  }
  return 'channels';
}

const SELF_HOSTED_CLI_COMMANDS = [
  {
    id: 'run-local',
    step: '1. Run Elephant locally',
    command: 'git clone https://github.com/mysticalsin/Elephant.git && npm install && npm run dev',
  },
  {
    id: 'local-cli-model',
    step: '2. Optional local CLI model (Ollama / OpenAI-compatible CLI)',
    command:
      'ELEPHANT_AI_BASE_URL=http://127.0.0.1:11434/v1 ELEPHANT_AI_MODEL=llama3.3 npm run dev',
  },
] as const;

export default function GtmConnectionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<ConnectionsTab>(() =>
    resolveConnectionsTab(queryTab),
  );
  const [copiedCliId, setCopiedCliId] = useState<string | null>(null);
  const connectFormRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (queryTab) {
      setActiveTab(resolveConnectionsTab(queryTab));
    }
  }, [queryTab]);

  function handleTabChange(next: string) {
    const valid = resolveConnectionsTab(next);
    setActiveTab(valid);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', valid);
    setSearchParams(nextParams, { replace: true, preventScrollReset: true });
  }

  function handleCopyCliCommand(id: string, command: string) {
    void navigator.clipboard?.writeText(command);
    setCopiedCliId(id);
    toast.success({ title: 'CLI command copied' });
    window.setTimeout(() => {
      setCopiedCliId((current) => (current === id ? null : current));
    }, 2000);
  }

  const connections = useGtmConnections();
  const pools = useGtmSchedulingPools();
  const bookings = useGtmBookings();
  const bridgeStatus = useBridgeStatus();
  const mcpKeys = useGtmMcpKeys();

  const upsertConn = useUpsertGtmConnection();
  const revokeConn = useRevokeGtmConnection();
  const createPool = useCreateGtmSchedulingPool();
  const claimNextHost = useClaimNextPoolHost();
  const createBooking = useCreateGtmBooking();
  const createMcpKey = useCreateGtmMcpKey();
  const revokeMcpKey = useRevokeGtmMcpKey();

  // Connect form
  const [provider, setProvider] = useState<string>('google_workspace');
  const [displayName, setDisplayName] = useState('');
  const [accountLabel, setAccountLabel] = useState('');
  const [scopesCsv, setScopesCsv] = useState('gmail.send,calendar.events');
  const [writeOnlySecret, setWriteOnlySecret] = useState('');

  // Pool form
  const [poolName, setPoolName] = useState('');
  const [poolSlug, setPoolSlug] = useState('');
  const [poolDuration, setPoolDuration] = useState('30');
  const [poolBaseUrl, setPoolBaseUrl] = useState(() => resolveDefaultBookingBaseUrl());
  const [poolMembersCsv, setPoolMembersCsv] = useState(
    'tony.walteur@gmail.com,vincent.maquis@gmail.com,yanezsondagur@gmail.com',
  );
  const [lastAssignment, setLastAssignment] = useState<RoundRobinAssignment | null>(null);

  // Schedule Booking modal
  const [bookingPool, setBookingPool] = useState<SchedulingPoolRecord | null>(null);
  const [bookTitle, setBookTitle] = useState('');
  const [bookAttendeeEmail, setBookAttendeeEmail] = useState('elena@northwind.io');
  const [bookAttendeeName, setBookAttendeeName] = useState('Elena Vance');
  const [bookHost, setBookHost] = useState('');
  const [bookStartAt, setBookStartAt] = useState('');
  const [bookEndAt, setBookEndAt] = useState('');
  const [bookVideoProvider, setBookVideoProvider] = useState('google_meet');

  // API keys form
  const [apiKeyName, setApiKeyName] = useState('');
  const [createdApiKey, setCreatedApiKey] = useState<CreatedMcpApiKey | null>(null);

  const connectionList = connections.data ?? [];
  const poolList = pools.data ?? [];
  const bookingList = bookings.data ?? [];
  const mcpKeyList = mcpKeys.data ?? [];
  const apiKeysForbidden = isGtmForbidden(mcpKeys.error);

  const connectedProviders = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of connectionList) {
      if (isConnectionActive(c.status)) {
        map.set(c.provider, (map.get(c.provider) ?? 0) + 1);
      }
    }
    return map;
  }, [connectionList]);

  const activeConnectionCount = useMemo(
    () => connectionList.filter((c) => isConnectionActive(c.status)).length,
    [connectionList],
  );

  const emailConnectedCount =
    (connectedProviders.get('google_workspace') ?? 0) +
    (connectedProviders.get('microsoft_365') ?? 0) +
    (connectedProviders.get('smtp_imap') ?? 0);

  const linkedinConnected =
    Boolean(bridgeStatus.data?.connected) ||
    connectedProviders.has('linkedin_bridge') ||
    connectedProviders.has('linkedin_vendor');
  const linkedinWaiting = Boolean(bridgeStatus.data?.paired && !bridgeStatus.data?.connected);
  const linkedinAccountName = bridgeStatus.data?.account?.account_name ?? null;

  const quickBookingSlug =
    poolList.find((p) => p.slug === 'founders-discovery')?.slug ??
    poolList[0]?.slug ??
    'founders-discovery';
  const quickBookingPath = `/book/${quickBookingSlug}`;
  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const quickBookingUrl = origin ? `${origin}${quickBookingPath}` : quickBookingPath;

  function handleSelectHubPreset(preset: IntegrationPreset, scrollToForm = false) {
    handleTabChange('channels');
    setProvider(preset.id);
    setScopesCsv(preset.defaultScopes);
    setDisplayName(preset.defaultDisplayName);
    setAccountLabel(preset.defaultAccountLabel);
    if (scrollToForm) {
      window.setTimeout(() => {
        connectFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 50);
    }
  }

  function handleQuickSelectProvider(providerId: IntegrationPreset['id']) {
    const preset = INTEGRATION_HUB_ITEMS.find((item) => item.id === providerId);
    if (preset) {
      handleSelectHubPreset(preset, true);
    }
  }

  function handleProviderDropdownChange(nextProvider: string) {
    setProvider(nextProvider);
    const preset = INTEGRATION_HUB_ITEMS.find((item) => item.id === nextProvider);
    if (preset) {
      setScopesCsv(preset.defaultScopes);
    }
  }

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
        title: 'Channel connected & encrypted',
        description: 'Credentials are envelope-encrypted via KMS and never shown again.',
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
        title: 'Channel disconnected',
        description: res.ciphertext_wiped
          ? 'Encrypted credentials wiped permanently.'
          : 'Connection deactivated.',
      });
    } catch (err) {
      toast.error({
        title: 'Disconnect failed',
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
        cal_base_url: poolBaseUrl.trim() || resolveDefaultBookingBaseUrl(),
        member_user_ids: members.length > 0 ? members : ['tony.walteur@gmail.com'],
      });
      setPoolName('');
      setPoolSlug('');
      toast.success({ title: 'Booking pool created' });
    } catch (err) {
      toast.error({
        title: 'Could not create booking pool',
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
        description: `Rotation advanced to position ${assignment.next_cursor}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not assign next host',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function openScheduleBookingDialog(pool: SchedulingPoolRecord) {
    const members = parseMembers(pool.member_user_ids_json);
    const assignedHost =
      members.length > 0
        ? (members[pool.round_robin_cursor % members.length] ?? members[0] ?? '')
        : 'tony.walteur@gmail.com';
    const slot = buildNextDaySlot(pool.duration_minutes || 30);
    setBookingPool(pool);
    setBookTitle(`${pool.name} Discovery Call`);
    setBookHost(assignedHost);
    setBookStartAt(slot.startIso);
    setBookEndAt(slot.endIso);
  }

  async function handleSubmitPoolBooking() {
    if (!bookingPool || !bookAttendeeEmail.trim() || !bookStartAt.trim() || !bookEndAt.trim()) {
      return;
    }
    const base = bookingPool.cal_base_url.replace(/\/+$/, '');
    const meetingUrl =
      !base || base.endsWith('/elephant')
        ? origin
          ? `${origin}/book/${bookingPool.slug}`
          : `/book/${bookingPool.slug}`
        : `${base}/${bookingPool.slug}`;
    try {
      await createBooking.mutateAsync({
        pool_id: bookingPool.id,
        ...(bookHost.trim() ? { host_user_id: bookHost.trim() } : {}),
        attendee_email: bookAttendeeEmail.trim(),
        attendee_name: bookAttendeeName.trim() || bookAttendeeEmail.trim(),
        title: bookTitle.trim() || bookingPool.name,
        start_at: bookStartAt.trim(),
        end_at: bookEndAt.trim(),
        video_provider: bookVideoProvider,
        meeting_url: meetingUrl,
      });
      setBookingPool(null);
      toast.success({
        title: 'Booking scheduled & synced',
        description: `Added to ${bookingPool.name} for ${bookAttendeeEmail.trim()}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not create booking',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateApiKey() {
    if (!apiKeyName.trim()) return;
    try {
      const created = await createMcpKey.mutateAsync({
        name: apiKeyName.trim(),
        allowed_tools: [...SCOPED_API_TOOLS],
      });
      setCreatedApiKey(created);
      setApiKeyName('');
      toast.success({ title: 'Workspace API key created' });
    } catch (err) {
      toast.error({
        title: 'Could not create API key',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const webhookEndpoints = [
    {
      label: 'Booking Sync Webhook',
      path: `${origin}/api/v2/gtm/scheduling/bookings`,
      detail: 'Automatically links booked meetings to Contacts & Deals and stops follow-up emails.',
    },
    {
      label: 'Inbound Reply Sync',
      path: `${origin}/api/v2/gtm/inbox/ingest`,
      detail: 'Routes prospect Email and LinkedIn replies into Inbox with intent sorting.',
    },
    {
      label: 'LinkedIn Chrome Extension (.zip)',
      path: `${origin}/api/v2/gtm/linkedin/extension/download`,
      detail: 'Direct bundle download for setting up LinkedIn Browser Sync on Chrome.',
    },
  ];

  const activeMcpKeysCount = mcpKeyList.filter((k) => !k.revoked_at).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Integrations & Channels"
        description="Connect LinkedIn browser sync, domain mailboxes, round-robin booking pools, and scoped workspace API bridges."
      />

      <GtmCoreStatusBanner errors={[connections.error, pools.error, bookings.error]} />

      {/* Connected 4-Column Hairline Stat Strip */}
      <section aria-label="Integrations summary" className="studio-stats">
        <article className="studio-stat">
          <p className="studio-stat-k">
            <Plug className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Connected Bridges</span>
          </p>
          <p className="studio-stat-v">{activeConnectionCount}</p>
          <p className="studio-stat-d">
            {connectedProviders.size} of {INTEGRATION_HUB_ITEMS.length} providers active
          </p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Webhook className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Active Webhooks</span>
          </p>
          <p className="studio-stat-v">{webhookEndpoints.length}</p>
          <p className="studio-stat-d">
            {poolList.length} booking {poolList.length === 1 ? 'pool' : 'pools'} ·{' '}
            {bookingList.length} synced
          </p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <Activity className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>LinkedIn Health</span>
            </p>
            <span className="studio-pill">
              <span
                className={cn(
                  'studio-pill-dot',
                  linkedinConnected
                    ? 'bg-[var(--studio-green)]'
                    : linkedinWaiting
                      ? 'bg-[var(--studio-amber)]'
                      : 'bg-[var(--studio-gray)]',
                )}
                aria-hidden="true"
              />
              {linkedinConnected ? 'Live' : linkedinWaiting ? 'Pairing' : 'Standby'}
            </span>
          </div>
          <p className="studio-stat-v">
            {linkedinConnected ? 'Connected' : linkedinWaiting ? 'Waiting' : 'Standby'}
          </p>
          <p className="studio-stat-d truncate">
            {linkedinConnected && linkedinAccountName
              ? `Synced as ${linkedinAccountName}`
              : 'Chrome browser sync or Partner API'}
          </p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <Radar className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Live Web Intel</span>
            </p>
            <span className="studio-pill">
              <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
              Ready
            </span>
          </div>
          <p className="studio-stat-v">{activeMcpKeysCount > 0 ? `${activeMcpKeysCount} keys` : 'Built-in'}</p>
          <p className="studio-stat-d">Cloud AI, web search &amp; MCP bridges ready</p>
        </article>
      </section>

      {/* Quick Connect Hairline Cards */}
      <section aria-label="Quick Connect" className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {/* Card 1: LinkedIn Browser Sync */}
        <article className="flex flex-col justify-between gap-3.5 rounded-[10px] border border-border bg-card p-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-heading">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-4"
                  aria-hidden="true"
                >
                  <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
                  <rect width="4" height="12" x="2" y="9" />
                  <circle cx="4" cy="4" r="2" />
                </svg>
              </span>
              <span className="studio-pill">
                <span
                  className={cn(
                    'studio-pill-dot',
                    linkedinConnected
                      ? 'bg-[var(--studio-green)]'
                      : linkedinWaiting
                        ? 'bg-[var(--studio-amber)]'
                        : 'bg-[var(--studio-gray)]',
                  )}
                  aria-hidden="true"
                />
                {linkedinConnected
                  ? 'Connected'
                  : linkedinWaiting
                    ? 'Waiting for Chrome'
                    : 'Not Connected'}
              </span>
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold text-heading">LinkedIn Browser Sync</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {linkedinConnected && linkedinAccountName
                  ? `Synced with ${linkedinAccountName}. Invites and replies run safely from Chrome.`
                  : 'Pair your Chrome extension to sync LinkedIn conversations, invites, and DMs.'}
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5 border-t border-divider pt-3">
            <Button size="sm" variant="primary" className="w-full" asChild>
              <Link to="/gtm/outbound?tab=setup">
                <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                Setup &amp; Connect Token
              </Link>
            </Button>
            <Button size="sm" variant="secondary" className="w-full" asChild>
              <a
                href="/api/v2/gtm/linkedin/extension/download"
                download="elephant-linkedin-sync-extension.zip"
              >
                <Download className="size-3.5 shrink-0" aria-hidden="true" />
                Download Extension (.zip)
              </a>
            </Button>
          </div>
        </article>

        {/* Card 2: Booking Links (Elephant Scheduling) */}
        <article className="flex flex-col justify-between gap-3.5 rounded-[10px] border border-border bg-card p-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-heading">
                <Calendar className="size-4" aria-hidden="true" />
              </span>
              <span className="studio-pill">
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                Live
              </span>
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold text-heading">
                Booking Links (Elephant Scheduling)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Share your public booking page so buyers pick a slot and sync straight to your
                pipeline.
              </p>
              <code className="mt-2 block truncate rounded-[6px] border border-border bg-surface-subtle px-2 py-1 font-mono text-[11px] text-heading">
                {quickBookingPath}
              </code>
            </div>
          </div>
          <div className="flex items-center gap-1.5 border-t border-divider pt-3">
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                void navigator.clipboard?.writeText(quickBookingUrl);
                toast.success({
                  title: 'Booking link copied',
                  description: quickBookingUrl,
                });
              }}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              Copy Link
            </Button>
            <Button size="sm" variant="primary" className="flex-1" asChild>
              <a href={quickBookingPath} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" aria-hidden="true" />
                Open
              </a>
            </Button>
          </div>
        </article>

        {/* Card 3: Email & Calendar */}
        <article className="flex flex-col justify-between gap-3.5 rounded-[10px] border border-border bg-card p-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-heading">
                <Mail className="size-4" aria-hidden="true" />
              </span>
              <span className="studio-pill">
                <span
                  className={cn(
                    'studio-pill-dot',
                    emailConnectedCount > 0
                      ? 'bg-[var(--studio-green)]'
                      : 'bg-[var(--studio-gray)]',
                  )}
                  aria-hidden="true"
                />
                {emailConnectedCount > 0 ? `${emailConnectedCount} Connected` : 'Not Connected'}
              </span>
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold text-heading">Email &amp; Calendar</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Send outreach from your domain mailbox and sync meetings with Google, Microsoft, or
                SMTP.
              </p>
            </div>
          </div>
          <div className="space-y-1.5 border-t border-divider pt-3">
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                className="flex-1 px-2"
                onClick={() => handleQuickSelectProvider('google_workspace')}
              >
                Google
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="flex-1 px-2"
                onClick={() => handleQuickSelectProvider('microsoft_365')}
              >
                Microsoft
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="flex-1 px-2"
                onClick={() => handleQuickSelectProvider('smtp_imap')}
              >
                SMTP
              </Button>
            </div>
            <Button
              size="sm"
              variant="primary"
              className="w-full"
              onClick={() => handleQuickSelectProvider('google_workspace')}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Connect Mailbox
            </Button>
          </div>
        </article>

        {/* Card 4: Elephant AI */}
        <article className="flex flex-col justify-between gap-3.5 rounded-[10px] border border-border bg-card p-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-heading">
                <Sparkles className="size-4" aria-hidden="true" />
              </span>
              <span className="studio-pill">
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                Ready
              </span>
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold text-heading">Elephant AI</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Built-in cloud AI powers outreach drafts, landing pages, contract edits, and Copilot
                chat with zero setup.
              </p>
            </div>
          </div>
          <div className="border-t border-divider pt-3">
            <Button size="sm" variant="primary" className="w-full" asChild>
              <Link to="/gtm/agent">
                <Sparkles className="size-3.5" aria-hidden="true" />
                Open Elephant AI
              </Link>
            </Button>
          </div>
        </article>

        {/* Card 5: Claude Connector (Remote MCP + Video Studio) */}
        <article className="flex flex-col justify-between gap-3.5 rounded-[10px] border border-border bg-card p-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-heading">
                <Bot className="size-4" aria-hidden="true" />
              </span>
              <span className="studio-pill">
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                OAuth 2.1 · 20 MCP Tools
              </span>
            </div>
            <div>
              <h2 className="text-[13.5px] font-semibold text-heading">
                Claude Connector (Remote MCP + Video Studio)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Connect Claude via OAuth 2.1 remote MCP to run workspace tools and generate studio
                proof videos directly into your library.
              </p>
            </div>
          </div>
          <div className="border-t border-divider pt-3">
            <Button size="sm" variant="primary" className="w-full" asChild>
              <Link to="/claude?tab=connect">
                <Sparkles className="size-3.5" aria-hidden="true" />
                Open Claude Studio
              </Link>
            </Button>
          </div>
        </article>
      </section>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="studio-seg flex h-auto w-full flex-wrap gap-0.5 p-0.5 sm:w-fit">
          <TabsTrigger value="channels">
            <Plug className="mr-1.5 size-3.5" aria-hidden="true" />
            Channels &amp; Accounts ({connectionList.length})
          </TabsTrigger>
          <TabsTrigger value="scheduling">
            <Calendar className="mr-1.5 size-3.5" aria-hidden="true" />
            Booking Pools ({poolList.length})
          </TabsTrigger>
          <TabsTrigger value="api">
            <Webhook className="mr-1.5 size-3.5" aria-hidden="true" />
            API Keys &amp; Self-Hosted CLI
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Channels & Accounts */}
        <TabsContent value="channels" className="space-y-5">
          {/* Channel Directory Grid */}
          <section className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div>
                <h2>Available Channels</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Select a channel to pre-fill recommended scopes and connect credentials.
                </p>
              </div>
              <span className="studio-pill font-mono text-[11px]">
                <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
                {connectedProviders.size} / {INTEGRATION_HUB_ITEMS.length} Connected
              </span>
            </div>

            <div className="grid gap-2.5 p-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {INTEGRATION_HUB_ITEMS.map((item) => {
                const Icon = item.icon;
                const activeCount = connectedProviders.get(item.id) ?? 0;
                const isConnected = activeCount > 0;
                const isSelected = provider === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectHubPreset(item)}
                    className={cn(
                      'flex items-start justify-between gap-3 rounded-[10px] border p-3.5 text-left transition-colors',
                      isSelected
                        ? 'border-primary bg-surface-subtle'
                        : 'border-border bg-card hover:border-border-strong hover:bg-surface-subtle/60',
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={cn(
                          'inline-flex size-8 shrink-0 items-center justify-center rounded-[8px] border',
                          isConnected
                            ? 'border-primary/25 bg-success-soft text-success-text'
                            : 'border-border bg-surface-subtle text-heading',
                        )}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-heading">{item.title}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{item.subtitle}</p>
                      </div>
                    </div>
                    <span className="studio-pill shrink-0">
                      <span
                        className={cn(
                          'studio-pill-dot',
                          isConnected ? 'bg-[var(--studio-green)]' : 'bg-[var(--studio-gray)]',
                        )}
                        aria-hidden="true"
                      />
                      {isConnected ? 'Connected' : 'Not Connected'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Compact Configuration Form */}
          <section ref={connectFormRef} className="studio-panel">
            <div className="studio-panel-h justify-between border-b border-divider">
              <h2>Connect a Channel</h2>
              <span className="studio-pill font-mono text-[11px]">
                <KeyRound className="size-3 text-muted-foreground" aria-hidden="true" />
                KMS Encrypted · Write-Only Secrets
              </span>
            </div>

            <div className="space-y-4 p-4">
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
                <div className="min-w-0">
                  <Label htmlFor="conn-provider" className="mb-1.5 text-xs font-medium text-heading">
                    Provider
                  </Label>
                  <select
                    id="conn-provider"
                    value={provider}
                    onChange={(e) => handleProviderDropdownChange(e.target.value)}
                    className="h-9 w-full min-w-0 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {SUPPORTED_PROVIDERS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <Label htmlFor="conn-name" className="mb-1.5 text-xs font-medium text-heading">
                    Display Name
                  </Label>
                  <Input
                    id="conn-name"
                    placeholder="EMEA Revenue Workspace"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="conn-label" className="mb-1.5 text-xs font-medium text-heading">
                    Account Label
                  </Label>
                  <Input
                    id="conn-label"
                    placeholder="tony.walteur@gmail.com"
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="conn-scopes" className="mb-1.5 text-xs font-medium text-heading">
                    Permissions (comma-separated)
                  </Label>
                  <Input
                    id="conn-scopes"
                    value={scopesCsv}
                    onChange={(e) => setScopesCsv(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="conn-secret" className="mb-1.5 text-xs font-medium text-heading">
                    Token / Key (write-only)
                  </Label>
                  <Input
                    id="conn-secret"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Never shown after save"
                    value={writeOnlySecret}
                    onChange={(e) => setWriteOnlySecret(e.target.value)}
                    className="h-9 rounded-[6px] px-2.5 text-xs"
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
            </div>
          </section>

          {/* Active Connections Grid */}
          {connectionList.length === 0 ? (
            <EmptyState
              icon={Plug}
              title="No active channels yet"
              description="Connect Google Workspace, Microsoft 365, SMTP/IMAP, Zoom, Elephant Scheduling, LinkedIn, Slack, or Rain above."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {connectionList.map((conn) => {
                const scopes = parseScopes(conn.scopes_json);
                const healthy = isConnectionActive(conn.status) && !conn.last_error_class;
                const providerLabel =
                  SUPPORTED_PROVIDERS.find((p) => p.id === conn.provider)?.label ??
                  conn.provider.replace(/_/g, ' ');
                return (
                  <article
                    key={conn.id}
                    className="flex min-w-0 flex-col justify-between gap-3.5 rounded-[10px] border border-border bg-card p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                            {providerLabel}
                          </p>
                          <h3 className="mt-0.5 text-[14px] font-semibold text-heading">
                            {conn.display_name}
                          </h3>
                          <p className="truncate text-xs text-muted-foreground">
                            {conn.account_label}
                          </p>
                        </div>
                        <span className="studio-pill shrink-0 font-mono text-[11px]">
                          <span
                            className={cn(
                              'studio-pill-dot',
                              healthy ? 'bg-[var(--studio-green)]' : 'bg-[var(--studio-amber)]',
                            )}
                            aria-hidden="true"
                          />
                          {conn.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="studio-pill font-mono text-[10.5px]">
                          <ShieldCheck className="size-3 text-muted-foreground" aria-hidden="true" />
                          {conn.has_secret
                            ? `KMS v${conn.key_version} sealed`
                            : 'No secret stored'}
                        </span>
                        {conn.last_error_class ? (
                          <span className="studio-pill border-danger/30 bg-danger-soft font-mono text-[10.5px] text-danger">
                            <span className="studio-pill-dot bg-[var(--studio-red)]" aria-hidden="true" />
                            {conn.last_error_class}
                          </span>
                        ) : null}
                      </div>

                      {scopes.length > 0 ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {scopes.map((scope) => (
                            <code
                              key={scope}
                              className="rounded-[5px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                            >
                              {scope}
                            </code>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between border-t border-divider pt-2.5 text-xs">
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        Checked: {conn.last_health_check_at ?? 'Pending'}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-danger hover:bg-danger-soft hover:text-danger"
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

        {/* Tab 2: Booking Pools & Synced Meetings */}
        <TabsContent value="scheduling" className="space-y-5">
          <section className="studio-panel">
            <div className="studio-panel-h border-b border-divider">
              <div>
                <h2>Create Round-Robin Booking Pool</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Create a shareable Elephant booking link that rotates meetings fairly across your
                  team.
                </p>
              </div>
            </div>
            <div className="grid gap-3 p-4 md:grid-cols-2 lg:grid-cols-5">
              <div className="min-w-0">
                <Label htmlFor="pool-name" className="mb-1.5 text-xs font-medium text-heading">
                  Pool Name
                </Label>
                <Input
                  id="pool-name"
                  placeholder="Founders Discovery 30m"
                  value={poolName}
                  onChange={(e) => setPoolName(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-slug" className="mb-1.5 text-xs font-medium text-heading">
                  Booking Slug
                </Label>
                <Input
                  id="pool-slug"
                  placeholder="founders-discovery"
                  value={poolSlug}
                  onChange={(e) => setPoolSlug(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-url" className="mb-1.5 text-xs font-medium text-heading">
                  Booking Base URL
                </Label>
                <Input
                  id="pool-url"
                  value={poolBaseUrl}
                  onChange={(e) => setPoolBaseUrl(e.target.value)}
                  placeholder="/book"
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-members" className="mb-1.5 text-xs font-medium text-heading">
                  Team Hosts (CSV)
                </Label>
                <Input
                  id="pool-members"
                  value={poolMembersCsv}
                  onChange={(e) => setPoolMembersCsv(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-duration" className="mb-1.5 text-xs font-medium text-heading">
                  Duration (min)
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="pool-duration"
                    type="number"
                    value={poolDuration}
                    onChange={(e) => setPoolDuration(e.target.value)}
                    className="h-9 w-20 shrink-0 rounded-[6px] px-2.5 text-xs"
                  />
                  <Button
                    size="md"
                    className="h-9 min-w-0 flex-1"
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
              className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-success-text/25 bg-success-soft px-3.5 py-2.5 text-xs text-success-text"
            >
              <span>
                Next round-robin host assigned: <strong>{lastAssignment.host_user_id}</strong> (pool{' '}
                <code>{lastAssignment.pool_id}</code>, index {lastAssignment.assigned_index} -&gt;
                cursor {lastAssignment.next_cursor})
              </span>
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            {poolList.map((pool) => {
              const members = parseMembers(pool.member_user_ids_json);
              const liveBookingPath = `/book/${pool.slug}`;
              const liveBookingUrl = origin ? `${origin}${liveBookingPath}` : liveBookingPath;
              return (
                <article
                  key={pool.id}
                  className="min-w-0 space-y-3 rounded-[10px] border border-border bg-card p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-[14px] font-semibold text-heading">{pool.name}</h3>
                      <p className="mt-0.5 break-all font-mono text-[11.5px] text-link">
                        {liveBookingUrl}
                      </p>
                    </div>
                    <span className="studio-pill shrink-0 font-mono text-[11px]">
                      {pool.duration_minutes} min
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Users className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>Hosts: {members.join(', ') || 'None'}</span>
                    <span className="font-mono text-[11px]">
                      · Position #{pool.round_robin_cursor}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-divider pt-3">
                    <Button size="sm" variant="primary" asChild>
                      <a href={liveBookingPath} target="_blank" rel="noreferrer">
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        Open Booking Page
                      </a>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void navigator.clipboard?.writeText(liveBookingUrl);
                        toast.success({
                          title: 'Booking link copied',
                          description: liveBookingUrl,
                        });
                      }}
                    >
                      <Copy className="size-3.5" aria-hidden="true" />
                      Copy Link
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => openScheduleBookingDialog(pool)}
                    >
                      <CalendarCheck2 className="size-3.5" aria-hidden="true" />
                      Schedule Booking
                    </Button>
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

          <section className="studio-panel overflow-hidden">
            <div className="studio-panel-h justify-between border-b border-divider">
              <h2>Synced Bookings ({bookingList.length})</h2>
              <span className="font-mono text-[11px] text-muted-foreground">
                Auto-attached to Contacts &amp; Deals
              </span>
            </div>
            {bookingList.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={Calendar}
                  title="No bookings synced yet"
                  description="Meetings scheduled through Elephant Booking Links automatically attach to Contacts & Deals and pause follow-up sequences."
                  className="py-8"
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="studio-tbl">
                  <thead>
                    <tr>
                      <th>Meeting &amp; Attendee</th>
                      <th>Host</th>
                      <th>CRM Links</th>
                      <th>Status</th>
                      <th>Video</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bookingList.map((booking) => (
                      <tr key={booking.id}>
                        <td className="py-2">
                          <p className="font-medium text-heading">{booking.title}</p>
                          <p className="text-[11.5px] text-muted-foreground">
                            {booking.attendee_name} ({booking.attendee_email}) · {booking.start_time}
                          </p>
                        </td>
                        <td className="font-mono text-xs text-foreground">{booking.host_user_id}</td>
                        <td className="font-mono text-[11px] text-muted-foreground">
                          {booking.contact_id ? `contact:${booking.contact_id}` : '-'}
                          {booking.deal_id ? ` · deal:${booking.deal_id}` : ''}
                        </td>
                        <td>
                          <span className="studio-pill font-mono text-[11px]">
                            <span
                              className={cn(
                                'studio-pill-dot',
                                booking.status === 'accepted'
                                  ? 'bg-[var(--studio-green)]'
                                  : 'bg-[var(--studio-gray)]',
                              )}
                              aria-hidden="true"
                            />
                            {booking.status}
                          </span>
                        </td>
                        <td>
                          {isSafeHttpUrl(booking.video_url) ? (
                            <a
                              href={booking.video_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
                            >
                              <Video className="size-3.5" aria-hidden="true" />
                              Join
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-muted-foreground">-</span>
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

        {/* Tab 3: API Keys & Webhooks */}
        <TabsContent value="api" className="grid gap-4 lg:grid-cols-2">
          <section className="studio-panel flex flex-col">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div>
                <h2 className="inline-flex items-center gap-1.5">
                  <KeyRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Workspace API Keys
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Issue scoped read-and-propose keys for external IDE tools and custom automations.
                </p>
              </div>
              <span className="studio-pill font-mono text-[10.5px]">Least Privilege</span>
            </div>

            <div className="space-y-3.5 p-4">
              {apiKeysForbidden ? (
                <p className="rounded-[8px] border border-border bg-surface-subtle p-3.5 text-xs text-muted-foreground">
                  Ask a workspace admin for agent access to issue or revoke API keys.
                </p>
              ) : (
                <>
                  <div className="flex gap-2">
                    <Input
                      aria-label="Workspace API key label"
                      placeholder="Key label (e.g. Cursor Copilot)"
                      value={apiKeyName}
                      onChange={(e) => setApiKeyName(e.target.value)}
                      className="h-9 rounded-[6px] px-2.5 text-xs"
                    />
                    <Button
                      size="md"
                      className="h-9"
                      loading={createMcpKey.isPending}
                      disabled={!apiKeyName.trim()}
                      onClick={() => void handleCreateApiKey()}
                    >
                      Issue Key
                    </Button>
                  </div>

                  {createdApiKey ? (
                    <div
                      role="status"
                      className="space-y-1.5 rounded-[8px] border border-warning-text/30 bg-warning-soft p-3 text-xs text-warning-text"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold">Copy key now (shown once):</p>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            void navigator.clipboard?.writeText(createdApiKey.raw_api_key);
                            toast.success({ title: 'API key copied' });
                          }}
                        >
                          <Copy className="size-3" aria-hidden="true" />
                          Copy
                        </Button>
                      </div>
                      <code className="block break-all font-mono text-[11.5px]">
                        {createdApiKey.raw_api_key}
                      </code>
                    </div>
                  ) : null}

                  {mcpKeyList.length === 0 ? (
                    <p className="rounded-[8px] border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      No API keys issued yet.
                    </p>
                  ) : (
                    <ul className="overflow-hidden rounded-[8px] border border-border">
                      {mcpKeyList.map((k) => (
                        <li
                          key={k.id}
                          className="studio-row justify-between first:border-t-0"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-heading">{k.name}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {k.revoked_at ? `Revoked ${k.revoked_at}` : `Active · ${k.created_at}`}
                            </p>
                          </div>
                          {!k.revoked_at ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-danger hover:bg-danger-soft hover:text-danger"
                              loading={revokeMcpKey.isPending}
                              onClick={() =>
                                void revokeMcpKey
                                  .mutateAsync(k.id)
                                  .then(() => toast.success({ title: 'API key revoked' }))
                              }
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              Revoke
                            </Button>
                          ) : (
                            <span className="studio-pill border-danger/30 bg-danger-soft text-danger">
                              <span className="studio-pill-dot bg-[var(--studio-red)]" aria-hidden="true" />
                              Revoked
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </section>

          <section className="studio-panel flex flex-col">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div>
                <h2 className="inline-flex items-center gap-1.5">
                  <Webhook className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Webhooks &amp; Sync Endpoints
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Copy live Elephant endpoints to wire inbound events, calendars, and browser sync.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleQuickSelectProvider('custom_mcp')}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Connect Custom MCP
              </Button>
            </div>

            <div className="space-y-2.5 p-4">
              {webhookEndpoints.map((ep) => (
                <div
                  key={ep.label}
                  className="space-y-1.5 rounded-[8px] border border-border bg-surface-subtle/60 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-heading">{ep.label}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        void navigator.clipboard?.writeText(ep.path);
                        toast.success({ title: `${ep.label} URL copied` });
                      }}
                    >
                      <Copy className="size-3" aria-hidden="true" />
                      Copy URL
                    </Button>
                  </div>
                  <code className="block break-all rounded-[6px] border border-border bg-card px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                    {ep.path}
                  </code>
                  <p className="text-muted-foreground">{ep.detail}</p>
                </div>
              ))}
            </div>
          </section>

          <section aria-labelledby="self-hosted-cli-title" className="studio-panel lg:col-span-2">
            <div className="studio-panel-h justify-between border-b border-divider">
              <div>
                <h2 id="self-hosted-cli-title" className="inline-flex items-center gap-1.5">
                  <Terminal className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  Self-Hosted CLI (Optional)
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Elephant runs 100% in the cloud out of the box. Use these commands if you want to
                  self-host locally or attach a local CLI model.
                </p>
              </div>
              <span className="studio-pill font-mono text-[10.5px]">Optional</span>
            </div>

            <div className="grid gap-3 p-4 md:grid-cols-2">
              {SELF_HOSTED_CLI_COMMANDS.map((item) => {
                const isCopied = copiedCliId === item.id;
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/60 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-heading">{item.step}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => handleCopyCliCommand(item.id, item.command)}
                      >
                        {isCopied ? (
                          <>
                            <Check className="size-3" aria-hidden="true" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" aria-hidden="true" />
                            Copy
                          </>
                        )}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-[6px] border border-border bg-card px-2.5 py-2 font-mono text-[11px] text-foreground">
                      <code>{item.command}</code>
                    </pre>
                  </div>
                );
              })}
            </div>
          </section>
        </TabsContent>
      </Tabs>

      {/* Schedule Booking Dialog */}
      <Dialog
        open={Boolean(bookingPool)}
        onOpenChange={(open) => {
          if (!open) setBookingPool(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule a Booking</DialogTitle>
            <DialogDescription>
              Create a confirmed booking on{' '}
              <span className="font-medium text-heading">{bookingPool?.name}</span> and sync it
              automatically with Contacts &amp; Deals.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <Label htmlFor="pool-book-title" className="mb-1.5 text-xs font-medium text-heading">
                Meeting Title
              </Label>
              <Input
                id="pool-book-title"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                className="h-9 rounded-[6px] px-2.5 text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="pool-book-email" className="mb-1.5 text-xs font-medium text-heading">
                  Attendee Email
                </Label>
                <Input
                  id="pool-book-email"
                  value={bookAttendeeEmail}
                  onChange={(e) => setBookAttendeeEmail(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
              <div>
                <Label htmlFor="pool-book-name" className="mb-1.5 text-xs font-medium text-heading">
                  Attendee Name
                </Label>
                <Input
                  id="pool-book-name"
                  value={bookAttendeeName}
                  onChange={(e) => setBookAttendeeName(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="pool-book-host" className="mb-1.5 text-xs font-medium text-heading">
                  Assigned Host
                </Label>
                <Input
                  id="pool-book-host"
                  value={bookHost}
                  onChange={(e) => setBookHost(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <Label htmlFor="pool-book-video" className="mb-1.5 text-xs font-medium text-heading">
                  Video Provider
                </Label>
                <select
                  id="pool-book-video"
                  value={bookVideoProvider}
                  onChange={(e) => setBookVideoProvider(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                >
                  <option value="google_meet">Google Meet</option>
                  <option value="zoom">Zoom</option>
                  <option value="microsoft_teams">Microsoft Teams</option>
                  <option value="cal_video">Elephant Video</option>
                </select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="pool-book-start" className="mb-1.5 text-xs font-medium text-heading">
                  Start (ISO UTC)
                </Label>
                <Input
                  id="pool-book-start"
                  value={bookStartAt}
                  onChange={(e) => setBookStartAt(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <Label htmlFor="pool-book-end" className="mb-1.5 text-xs font-medium text-heading">
                  End (ISO UTC)
                </Label>
                <Input
                  id="pool-book-end"
                  value={bookEndAt}
                  onChange={(e) => setBookEndAt(e.target.value)}
                  className="h-9 rounded-[6px] px-2.5 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              size="sm"
              loading={createBooking.isPending}
              disabled={!bookAttendeeEmail.trim()}
              onClick={() => void handleSubmitPoolBooking()}
            >
              <CalendarCheck2 aria-hidden="true" />
              Create Synced Booking
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
