import type {
  CreatedMcpApiKey,
  RoundRobinAssignment,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import {
  Bot,
  Briefcase,
  Calendar,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Mail,
  MessageSquare,
  Plug,
  Plus,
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

  return (
    <div className="space-y-8">
      <PageHeader
        title="Integrations & Channels"
        description="Connect your LinkedIn browser sync, email accounts, booking links, and Elephant AI in a few clicks."
      />

      <GtmCoreStatusBanner errors={[connections.error, pools.error, bookings.error]} />

      {/* Quick Connect Cards */}
      <section aria-label="Quick Connect" className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: LinkedIn Browser Sync */}
        <article className="flex flex-col justify-between gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-averse text-pousse">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-5"
                  aria-hidden="true"
                >
                  <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
                  <rect width="4" height="12" x="2" y="9" />
                  <circle cx="4" cy="4" r="2" />
                </svg>
              </span>
              <Badge
                tone={linkedinConnected ? 'success' : linkedinWaiting ? 'warning' : 'neutral'}
                className="rounded-[6px] font-mono text-[0.65rem]"
              >
                {linkedinConnected ? (
                  <>
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    Connected
                  </>
                ) : linkedinWaiting ? (
                  'Waiting for Chrome'
                ) : (
                  'Not Connected'
                )}
              </Badge>
            </div>
            <div>
              <h2 className="text-base font-semibold text-heading">LinkedIn Browser Sync</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {linkedinConnected && linkedinAccountName
                  ? `Synced with ${linkedinAccountName}. Messages and connection invites run safely from Chrome.`
                  : 'Pair your Chrome extension to sync LinkedIn conversations, invites, and DMs.'}
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <Button size="sm" variant="primary" className="w-full px-3 text-xs" asChild>
              <Link to="/gtm/outbound?tab=setup">
                <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                Setup &amp; Connect Token
              </Link>
            </Button>
            <Button size="sm" variant="secondary" className="w-full px-3 text-xs" asChild>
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
        <article className="flex flex-col justify-between gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-pousse text-averse">
                <Calendar className="size-5" aria-hidden="true" />
              </span>
              <Badge tone="success" className="rounded-[6px] font-mono text-[0.65rem]">
                <CheckCircle2 className="size-3" aria-hidden="true" />
                Live
              </Badge>
            </div>
            <div>
              <h2 className="text-base font-semibold text-heading">
                Booking Links (Elephant Scheduling)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Share your public booking page so buyers pick a slot and sync straight to your
                pipeline.
              </p>
              <code className="mt-2 block truncate rounded-lg bg-muted px-2.5 py-1.5 font-mono text-[0.7rem] text-heading">
                {quickBookingPath}
              </code>
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-border pt-3">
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
        <article className="flex flex-col justify-between gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl border border-border bg-background text-heading">
                <Mail className="size-5" aria-hidden="true" />
              </span>
              <Badge
                tone={emailConnectedCount > 0 ? 'success' : 'neutral'}
                className="rounded-[6px] font-mono text-[0.65rem]"
              >
                {emailConnectedCount > 0 ? (
                  <>
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    {emailConnectedCount} Connected
                  </>
                ) : (
                  'Not Connected'
                )}
              </Badge>
            </div>
            <div>
              <h2 className="text-base font-semibold text-heading">Email &amp; Calendar</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Send outreach from your domain mailbox and sync meetings with Google, Microsoft, or
                SMTP.
              </p>
            </div>
          </div>
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                className="h-7 flex-1 px-2 text-xs"
                onClick={() => handleQuickSelectProvider('google_workspace')}
              >
                Google
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 flex-1 px-2 text-xs"
                onClick={() => handleQuickSelectProvider('microsoft_365')}
              >
                Microsoft
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 flex-1 px-2 text-xs"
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
        <article className="flex flex-col justify-between gap-4 rounded-3xl border border-averse/20 bg-card p-5 shadow-(--shadow-card)">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-averse text-pousse">
                <Sparkles className="size-5" aria-hidden="true" />
              </span>
              <Badge tone="success" className="rounded-[6px] font-mono text-[0.65rem]">
                <CheckCircle2 className="size-3" aria-hidden="true" />
                Ready
              </Badge>
            </div>
            <div>
              <h2 className="text-base font-semibold text-heading">Elephant AI</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Built-in cloud AI powers outreach drafts, landing pages, contract edits, and Copilot
                chat automatically with zero setup.
              </p>
            </div>
          </div>
          <div className="border-t border-border pt-3">
            <Button size="sm" variant="primary" className="w-full" asChild>
              <Link to="/gtm/agent">
                <Sparkles className="size-3.5" aria-hidden="true" />
                Open Elephant AI
              </Link>
            </Button>
          </div>
        </article>
      </section>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="channels">
            <Plug className="mr-1.5 size-4" aria-hidden="true" />
            Channels &amp; Accounts ({connectionList.length})
          </TabsTrigger>
          <TabsTrigger value="scheduling">
            <Calendar className="mr-1.5 size-4" aria-hidden="true" />
            Booking Pools ({poolList.length})
          </TabsTrigger>
          <TabsTrigger value="api">
            <Webhook className="mr-1.5 size-4" aria-hidden="true" />
            API Keys &amp; Self-Hosted CLI
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Channels & Accounts */}
        <TabsContent value="channels" className="space-y-6">
          {/* Channel Directory Grid */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-heading">Available Channels</h2>
                <p className="text-xs text-muted-foreground">
                  Choose any channel below to pre-fill recommended settings and connect it.
                </p>
              </div>
              <Badge tone="success" className="rounded-[6px] font-mono">
                {connectedProviders.size} / {INTEGRATION_HUB_ITEMS.length} Connected
              </Badge>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
                      'flex items-start justify-between gap-3 rounded-2xl border p-4 text-left transition-all',
                      isSelected
                        ? 'border-averse bg-accent/60 ring-2 ring-pousse dark:border-pousse'
                        : 'border-border bg-card hover:border-primary/40 hover:bg-accent/25',
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'inline-flex size-9 shrink-0 items-center justify-center rounded-xl border',
                          isConnected
                            ? 'border-averse/15 bg-pousse text-averse'
                            : 'border-border bg-background text-heading',
                        )}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-heading">{item.title}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{item.subtitle}</p>
                      </div>
                    </div>
                    <Badge
                      tone={isConnected ? 'success' : 'neutral'}
                      className="shrink-0 rounded-[6px] font-mono text-[0.65rem]"
                    >
                      {isConnected ? (
                        <>
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                          Connected
                        </>
                      ) : (
                        'Not Connected'
                      )}
                    </Badge>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            ref={connectFormRef}
            className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">Connect a Channel</h2>
              <Badge tone="success" className="rounded-[6px] font-mono">
                <KeyRound aria-hidden="true" />
                KMS Encrypted · Write-Only Secrets
              </Badge>
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
              <div className="min-w-0">
                <Label htmlFor="conn-provider">Provider</Label>
                <select
                  id="conn-provider"
                  value={provider}
                  onChange={(e) => handleProviderDropdownChange(e.target.value)}
                  className="h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 text-sm"
                >
                  {SUPPORTED_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <Label htmlFor="conn-name">Display Name</Label>
                <Input
                  id="conn-name"
                  placeholder="EMEA Revenue Workspace"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="conn-label">Account Label</Label>
                <Input
                  id="conn-label"
                  placeholder="tony.walteur@gmail.com"
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="conn-scopes">Permissions (comma-separated)</Label>
                <Input
                  id="conn-scopes"
                  value={scopesCsv}
                  onChange={(e) => setScopesCsv(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
              <div className="min-w-0">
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
              title="No active channels yet"
              description="Connect Google Workspace, Microsoft 365, SMTP/IMAP, Zoom, Elephant Scheduling, LinkedIn, Slack, or Rain above."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {connectionList.map((conn) => {
                const scopes = parseScopes(conn.scopes_json);
                const healthy = isConnectionActive(conn.status) && !conn.last_error_class;
                const providerLabel =
                  SUPPORTED_PROVIDERS.find((p) => p.id === conn.provider)?.label ??
                  conn.provider.replace(/_/g, ' ');
                return (
                  <article
                    key={conn.id}
                    className="flex min-w-0 flex-col justify-between gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-ardoise dark:text-pousse">
                            {providerLabel}
                          </p>
                          <h3 className="text-base font-semibold text-heading">
                            {conn.display_name}
                          </h3>
                          <p className="truncate text-xs text-muted-foreground">
                            {conn.account_label}
                          </p>
                        </div>
                        <Badge
                          tone={healthy ? 'success' : 'warning'}
                          className="shrink-0 rounded-[6px] font-mono"
                        >
                          {conn.status}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <Badge
                          tone="neutral"
                          className={cn(
                            'rounded-[6px] font-mono',
                            conn.has_secret && 'bg-accent text-accent-foreground',
                          )}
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

        {/* Tab 2: Booking Pools & Synced Meetings */}
        <TabsContent value="scheduling" className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div>
              <h2 className="text-lg font-semibold text-heading">Create Round-Robin Booking Pool</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Create a shareable Elephant booking link that rotates meetings fairly across your
                team.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
              <div className="min-w-0">
                <Label htmlFor="pool-name">Pool Name</Label>
                <Input
                  id="pool-name"
                  placeholder="Founders Discovery 30m"
                  value={poolName}
                  onChange={(e) => setPoolName(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-slug">Booking Slug</Label>
                <Input
                  id="pool-slug"
                  placeholder="founders-discovery"
                  value={poolSlug}
                  onChange={(e) => setPoolSlug(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-url">Booking Base URL</Label>
                <Input
                  id="pool-url"
                  value={poolBaseUrl}
                  onChange={(e) => setPoolBaseUrl(e.target.value)}
                  placeholder="/book"
                  className="h-10 text-sm"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-members">Team Hosts (CSV)</Label>
                <Input
                  id="pool-members"
                  value={poolMembersCsv}
                  onChange={(e) => setPoolMembersCsv(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="pool-duration">Duration (min)</Label>
                <div className="flex gap-2">
                  <Input
                    id="pool-duration"
                    type="number"
                    value={poolDuration}
                    onChange={(e) => setPoolDuration(e.target.value)}
                    className="h-10 w-20 shrink-0 text-sm"
                  />
                  <Button
                    size="sm"
                    className="min-w-0 flex-1"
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
                Next round-robin host assigned: <strong>{lastAssignment.host_user_id}</strong> (pool{' '}
                <code>{lastAssignment.pool_id}</code>, index {lastAssignment.assigned_index} -&gt;
                cursor {lastAssignment.next_cursor})
              </span>
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2">
            {poolList.map((pool) => {
              const members = parseMembers(pool.member_user_ids_json);
              const liveBookingPath = `/book/${pool.slug}`;
              const liveBookingUrl = origin ? `${origin}${liveBookingPath}` : liveBookingPath;
              return (
                <article
                  key={pool.id}
                  className="min-w-0 space-y-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-heading">{pool.name}</h3>
                      <p className="mt-0.5 break-all font-mono text-xs text-primary">
                        {liveBookingUrl}
                      </p>
                    </div>
                    <Badge
                      tone="neutral"
                      className="shrink-0 rounded-[6px] bg-pousse-soft font-mono text-averse dark:bg-averse-mid dark:text-pousse"
                    >
                      {pool.duration_minutes} min
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Users className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                        aria-hidden="true"
                      />
                      Hosts: {members.join(', ') || 'None'}
                    </span>
                    <span className="font-mono">· Position #{pool.round_robin_cursor}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                    <Button size="sm" variant="primary" asChild>
                      <a href={liveBookingPath} target="_blank" rel="noreferrer">
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        Open Booking Page ↗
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

          <section className="space-y-3 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="text-lg font-semibold text-heading">
              Synced Bookings ({bookingList.length})
            </h2>
            {bookingList.length === 0 ? (
              <EmptyState
                icon={Calendar}
                title="No bookings synced yet"
                description="Meetings scheduled through Elephant Booking Links automatically attach to Contacts & Deals and pause follow-up sequences."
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
                          {booking.contact_id ? `contact:${booking.contact_id}` : '-'}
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
        <TabsContent value="api" className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                  <KeyRound className="size-5 text-primary" aria-hidden="true" />
                  Workspace API Keys
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Issue scoped read-and-propose keys for external IDE tools and custom automations.
                </p>
              </div>
              <Badge
                tone="neutral"
                className="rounded-[6px] bg-accent font-mono text-accent-foreground"
              >
                Least Privilege
              </Badge>
            </div>

            {apiKeysForbidden ? (
              <p className="rounded-2xl border border-border bg-background/60 p-4 text-xs text-muted-foreground">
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
                    className="h-10 text-sm"
                  />
                  <Button
                    size="sm"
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
                    className="space-y-2 rounded-2xl border border-warning-text/30 bg-warning-soft p-3.5 text-xs text-warning-text"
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
                    <code className="block break-all font-mono">{createdApiKey.raw_api_key}</code>
                  </div>
                ) : null}

                {mcpKeyList.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    No API keys issued yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {mcpKeyList.map((k) => (
                      <li
                        key={k.id}
                        className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-background/60 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-heading">{k.name}</p>
                          <p className="font-mono text-[0.7rem] text-muted-foreground">
                            {k.revoked_at ? `Revoked ${k.revoked_at}` : `Active · ${k.created_at}`}
                          </p>
                        </div>
                        {!k.revoked_at ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-danger"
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
                          <Badge tone="danger" className="rounded-[6px]">
                            Revoked
                          </Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                  <Webhook className="size-5 text-primary" aria-hidden="true" />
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

            <div className="space-y-3">
              {webhookEndpoints.map((ep) => (
                <div
                  key={ep.label}
                  className="space-y-1.5 rounded-2xl border border-border bg-background/60 p-4 text-xs"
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
                  <code className="block break-all rounded-lg bg-muted px-2.5 py-1.5 font-mono text-[0.7rem] text-foreground">
                    {ep.path}
                  </code>
                  <p className="text-muted-foreground">{ep.detail}</p>
                </div>
              ))}
            </div>
          </section>

          <section
            aria-labelledby="self-hosted-cli-title"
            className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card) lg:col-span-2"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2
                  id="self-hosted-cli-title"
                  className="inline-flex items-center gap-2 text-lg font-semibold text-heading"
                >
                  <Terminal className="size-5 text-primary" aria-hidden="true" />
                  Self-Hosted CLI (Optional)
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Elephant runs 100% in the cloud out of the box. If you ever want to host Elephant
                  on your own machine and attach a local CLI model, use the commands below.
                </p>
              </div>
              <Badge tone="neutral" className="rounded-[6px] font-mono text-[0.65rem]">
                Optional
              </Badge>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {SELF_HOSTED_CLI_COMMANDS.map((item) => {
                const isCopied = copiedCliId === item.id;
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs"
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
                    <pre className="overflow-x-auto rounded-lg bg-muted px-2.5 py-2 font-mono text-[0.7rem] text-foreground">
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
              <Label htmlFor="pool-book-title">Meeting Title</Label>
              <Input
                id="pool-book-title"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                className="h-10 text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="pool-book-email">Attendee Email</Label>
                <Input
                  id="pool-book-email"
                  value={bookAttendeeEmail}
                  onChange={(e) => setBookAttendeeEmail(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="pool-book-name">Attendee Name</Label>
                <Input
                  id="pool-book-name"
                  value={bookAttendeeName}
                  onChange={(e) => setBookAttendeeName(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="pool-book-host">Assigned Host</Label>
                <Input
                  id="pool-book-host"
                  value={bookHost}
                  onChange={(e) => setBookHost(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>
              <div>
                <Label htmlFor="pool-book-video">Video Provider</Label>
                <select
                  id="pool-book-video"
                  value={bookVideoProvider}
                  onChange={(e) => setBookVideoProvider(e.target.value)}
                  className="h-10 w-full rounded-xl border border-input bg-card px-3 text-xs"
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
                <Label htmlFor="pool-book-start">Start (ISO UTC)</Label>
                <Input
                  id="pool-book-start"
                  value={bookStartAt}
                  onChange={(e) => setBookStartAt(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>
              <div>
                <Label htmlFor="pool-book-end">End (ISO UTC)</Label>
                <Input
                  id="pool-book-end"
                  value={bookEndAt}
                  onChange={(e) => setBookEndAt(e.target.value)}
                  className="h-10 font-mono text-xs"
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
