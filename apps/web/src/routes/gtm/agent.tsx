import type {
  AgentBriefResponse,
  AuditChainVerification,
  CreatedMcpApiKey,
  PromoteMemoryResponse,
} from '@vision/gtm-contract';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  KeyRound,
  Lock,
  MessageSquare,
  Rocket,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { RoiCalculator } from '@/components/gtm/RoiCalculator';
import { TraceLensesPanel } from '@/components/gtm/TraceLensesPanel';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
  isGtmForbidden,
  useCreateGtmMcpKey,
  useDecideGtmProposal,
  useGtmAgentChat,
  useGtmAgentRuns,
  useGtmAnalyticsOverview,
  useGtmApprovedMemories,
  useGtmAuditLog,
  useGtmMcpKeys,
  useGtmMemoryCandidates,
  useGtmProposals,
  useGtmRunHandoff,
  useGtmRunLenses,
  useGtmRunTraces,
  usePromoteGtmMemoryCandidate,
  useReviewGtmMemoryCandidate,
  useRevokeGtmMcpKey,
  useRunGtmAgentBrief,
  useSendGtmAgentChat,
  useUpdateGtmFindingDisposition,
  useVerifyGtmAuditChain,
} from '@/lib/gtm-v2';

const AGENT_CHAT_SUGGESTIONS = [
  'Summarize our highest-fit FinTech pipeline',
  'Draft a French LinkedIn opener for Camille with our booking link',
  'What replies need attention today?',
] as const;

const PROPOSE_ONLY_MCP_TOOLS = [
  'crm.query_pipeline',
  'crm.list_companies',
  'memory.recall',
  'agent.create_brief',
  'memory.propose_candidate',
] as const;

interface BriefPreset {
  id: string;
  label: string;
  campaignName: string;
  offerSummary: string;
  industry: string;
  persona: string;
  region: string;
}

const BRIEF_PRESETS: readonly BriefPreset[] = [
  {
    id: 'fintech-cro-emea',
    label: 'Series B FinTech CROs (EMEA)',
    campaignName: 'Series B FinTech CROs (EMEA)',
    offerSummary:
      'Elephant AI outbound platform powered by Rain expert playbooks and Cal.diy scheduling for high-velocity EMEA FinTech revenue teams.',
    industry: 'FinTech',
    persona: 'Chief Revenue Officer',
    region: 'EMEA',
  },
  {
    id: 'saas-revops-scale',
    label: 'SaaS VP RevOps Scaling Outbound',
    campaignName: 'SaaS VP RevOps Scaling Outbound',
    offerSummary:
      'Glass-Box outbound engine with Rain skill routing, anti-AI-tell humanizer checks, and Cal.diy round-robin scheduling pools.',
    industry: 'B2B SaaS',
    persona: 'VP Revenue Operations',
    region: 'NA / EMEA',
  },
  {
    id: 'enterprise-ai-security',
    label: 'Enterprise AI Security Buyers',
    campaignName: 'Enterprise AI Security Buyers',
    offerSummary:
      'Human-gated enterprise GTM agents with Lethal-Trifecta runtime isolation, Ed25519 signed Rain playbooks, and hash-chained audit trails.',
    industry: 'Enterprise Security',
    persona: 'CISO / VP Security',
    region: 'Global',
  },
];

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string');
}

function parsePlanSteps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((step, idx) => {
    if (typeof step === 'string') return step;
    if (step && typeof step === 'object') {
      const obj = step as Record<string, unknown>;
      const title =
        typeof obj.title === 'string'
          ? obj.title
          : typeof obj.step === 'string'
            ? obj.step
            : `Step ${idx + 1}`;
      const status = typeof obj.status === 'string' ? ` (${obj.status})` : '';
      return `${title}${status}`;
    }
    return `Step ${idx + 1}`;
  });
}

export default function GtmAgentPage() {
  const [activeTab, setActiveTab] = useState('console');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [handoffRequested, setHandoffRequested] = useState(false);

  // Selix multi-turn chat state
  const [chatInput, setChatInput] = useState('');
  const [chatLanguage, setChatLanguage] = useState<'en' | 'fr' | 'es' | 'pt'>('en');

  // Brief console state
  const [campaignName, setCampaignName] = useState('EMEA FinTech Executive Outreach');
  const [offerSummary, setOfferSummary] = useState(
    'Elephant AI outbound platform powered by Rain expert playbooks and Cal.diy scheduling.',
  );
  const [icpIndustry, setIcpIndustry] = useState('FinTech');
  const [icpPersona, setIcpPersona] = useState('VP Revenue Operations');
  const [icpRegion, setIcpRegion] = useState('EMEA');
  const [channelEmail, setChannelEmail] = useState(true);
  const [channelLinkedin, setChannelLinkedin] = useState(true);
  const [lastBriefResult, setLastBriefResult] = useState<AgentBriefResponse | null>(null);

  // Memory review & promotion state
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [supersededByIds, setSupersededByIds] = useState<Record<string, string>>({});
  const [promoteSlugs, setPromoteSlugs] = useState<Record<string, string>>({});
  const [lastPromoted, setLastPromoted] = useState<PromoteMemoryResponse | null>(null);

  // Analytics, MCP Keys, Audit state
  const [mcpKeyName, setMcpKeyName] = useState('');
  const [createdMcpKey, setCreatedMcpKey] = useState<CreatedMcpApiKey | null>(null);
  const [auditVerification, setAuditVerification] = useState<AuditChainVerification | null>(null);

  const agentChat = useGtmAgentChat(activeTab === 'console');
  const sendAgentChat = useSendGtmAgentChat();
  const runs = useGtmAgentRuns();
  const runBrief = useRunGtmAgentBrief();
  const candidates = useGtmMemoryCandidates();
  const approvedMemories = useGtmApprovedMemories();
  const reviewCandidate = useReviewGtmMemoryCandidate();
  const promoteCandidate = usePromoteGtmMemoryCandidate();
  const disposeFinding = useUpdateGtmFindingDisposition();
  const proposals = useGtmProposals();
  const decideProposal = useDecideGtmProposal();
  const mcpKeys = useGtmMcpKeys();
  const createMcpKey = useCreateGtmMcpKey();
  const revokeMcpKey = useRevokeGtmMcpKey();

  const analyticsEnabled = activeTab === 'analytics';
  const analytics = useGtmAnalyticsOverview(analyticsEnabled);
  const auditLog = useGtmAuditLog(analyticsEnabled);
  const verifyAudit = useVerifyGtmAuditChain();

  const runList = runs.data ?? [];
  const activeRunId = selectedRunId ?? lastBriefResult?.run.id ?? runList[0]?.id ?? null;
  const activeRun = useMemo(
    () => runList.find((r) => r.id === activeRunId) ?? lastBriefResult?.run ?? null,
    [runList, activeRunId, lastBriefResult],
  );

  const lenses = useGtmRunLenses(activeRunId);
  const traces = useGtmRunTraces(activeRunId);
  const handoff = useGtmRunHandoff(activeRunId, handoffRequested);

  const chatMessages = agentChat.data?.messages ?? [];

  async function handleSendChatPrompt(rawPrompt?: string) {
    const prompt = (rawPrompt ?? chatInput).trim();
    if (!prompt || sendAgentChat.isPending) return;
    if (!rawPrompt) setChatInput('');
    try {
      await sendAgentChat.mutateAsync({
        message: prompt,
        language: chatLanguage,
      });
    } catch (err) {
      toast.error({
        title: 'Selix chat request failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function handleChatSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void handleSendChatPrompt();
  }

  async function handleLaunchBrief() {
    if (!campaignName.trim() || !offerSummary.trim()) return;
    const channels: string[] = [];
    if (channelEmail) channels.push('email');
    if (channelLinkedin) channels.push('linkedin');
    if (channels.length === 0) channels.push('email');

    try {
      const res = await runBrief.mutateAsync({
        campaign_name: campaignName.trim(),
        offer_summary: offerSummary.trim(),
        channels,
        icp: {
          industry: icpIndustry.trim() || null,
          persona: icpPersona.trim() || null,
          region: icpRegion.trim() || null,
        },
      });
      setLastBriefResult(res);
      setSelectedRunId(res.run.id);
      setHandoffRequested(false);
      toast.success({
        title: `Agent run ${res.run.id} completed`,
        description: `Scored ${res.contact_scores.length} contact(s), generated ${res.drafts.length} approval-gated draft(s).`,
      });
    } catch (err) {
      toast.error({
        title: 'Brief execution failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleReviewMemory(
    id: string,
    action: 'approve' | 'reject' | 'supersede',
  ) {
    const supersededById = supersededByIds[id]?.trim() ?? '';
    if (action === 'supersede' && !supersededById) return;
    try {
      const reason =
        reviewReasons[id]?.trim() ||
        (action === 'approve'
          ? 'Verified against trace evidence'
          : action === 'reject'
            ? 'Not generalizable across accounts'
            : 'Superseded by newer finding');
      await reviewCandidate.mutateAsync({
        id,
        input:
          action === 'supersede'
            ? { action, superseded_by_id: supersededById, review_reason: reason }
            : { action, review_reason: reason },
      });
      toast.success({ title: `Memory candidate ${action}d` });
    } catch (err) {
      toast.error({
        title: 'Review action failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handlePromoteMemory(id: string, fallbackTitle: string) {
    const slug =
      promoteSlugs[id]?.trim() ||
      fallbackTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `lesson-${id.slice(0, 8)}`;
    try {
      const res = await promoteCandidate.mutateAsync({
        id,
        input: {
          slug,
          version: '1.0.0',
          for_rain_marketplace: true,
          royalty_bps: 250,
          channels: ['email', 'linkedin'],
        },
      });
      setLastPromoted(res);
      toast.success({
        title: `Promoted to signed SKILL.md (${res.cached_skill.skill_id})`,
        description: `SHA-256: ${res.promoted.sha256.slice(0, 12)}`,
      });
    } catch (err) {
      toast.error({
        title: 'Promotion failed',
        description: err instanceof Error ? err.message : 'Approve candidate first.',
      });
    }
  }

  async function handleCreateMcpKey() {
    if (!mcpKeyName.trim()) return;
    try {
      const created = await createMcpKey.mutateAsync({
        name: mcpKeyName.trim(),
        allowed_tools: [...PROPOSE_ONLY_MCP_TOOLS],
      });
      setCreatedMcpKey(created);
      setMcpKeyName('');
      toast.success({ title: 'Propose-only MCP key issued' });
    } catch (err) {
      toast.error({
        title: 'Could not issue MCP key',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleVerifyAudit() {
    try {
      const verification = await verifyAudit.mutateAsync();
      setAuditVerification(verification);
      toast.success({
        title: verification.verified ? 'Audit hash chain verified' : 'Audit chain mismatch detected',
        description: `${verification.entry_count} entries · head seq #${verification.head_seq}`,
      });
    } catch (err) {
      toast.error({
        title: 'Audit verification failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const candidateList = candidates.data ?? [];
  const approvedList = approvedMemories.data ?? [];
  const proposalList = proposals.data ?? [];
  const mcpKeyList = mcpKeys.data ?? [];
  const analyticsForbidden = isGtmForbidden(analytics.error) || isGtmForbidden(auditLog.error);

  return (
    <div className="space-y-8">
      <PageHeader
        title="GTM Agent & Lenses"
        description="Selix-class campaign brief execution, 6 Beacon-inspired Glass-Box Trace Lenses, review-gated Memory-to-Skill promotion, and real-only ROI & audit verification."
      />

      <GtmCoreStatusBanner
        errors={[
          runs.error,
          lenses.error,
          candidates.error,
          approvedMemories.error,
          proposals.error,
          mcpKeys.error,
          analytics.error,
          auditLog.error,
        ]}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="console">
            <Bot className="mr-1.5 size-4" aria-hidden="true" />
            Brief Console &amp; Trace Lenses
          </TabsTrigger>
          <TabsTrigger value="memory">
            <Brain className="mr-1.5 size-4" aria-hidden="true" />
            Memory -&gt; Skill Promotion ({candidateList.length})
          </TabsTrigger>
          <TabsTrigger value="analytics">
            <Activity className="mr-1.5 size-4" aria-hidden="true" />
            Analytics, Exec ROI &amp; Audit
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Selix Multi-Turn Chat, Brief Console & 6 Glass-Box Trace Lenses */}
        <TabsContent value="console" className="space-y-6">
          {/* Selix Conversational AI GTM Engineer */}
          <section
            aria-label="Selix Conversational AI GTM Engineer"
            className="space-y-4 rounded-3xl border border-averse/20 bg-card p-6 shadow-(--shadow-card)"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
                  <MessageSquare className="size-3.5" aria-hidden="true" />
                  Selix Conversational AI GTM Engineer
                </p>
                <h2 className="mt-0.5 text-lg font-semibold text-heading">
                  Ask, Analyze &amp; Draft Across Your Live GTM Workspace
                </h2>
                <p className="text-xs text-muted-foreground">
                  Multi-turn GTM copilot grounded in live CRM accounts, verified Rain playbooks,
                  inbox replies, and Cal.diy booking pools. Every drafted touch stays approval-gated.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Chat response language"
                  value={chatLanguage}
                  onChange={(e) => setChatLanguage(e.target.value as 'en' | 'fr' | 'es' | 'pt')}
                  className="h-8 rounded-xl border border-input bg-background px-2.5 font-mono text-xs text-foreground"
                >
                  <option value="en">EN</option>
                  <option value="fr">FR</option>
                  <option value="es">ES</option>
                  <option value="pt">PT</option>
                </select>
                <Badge tone="success" className="rounded-[6px] font-mono">
                  Live Workspace Context
                </Badge>
              </div>
            </div>

            {/* Quick Suggestion Chips */}
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label="Selix chat prompt suggestions"
            >
              {AGENT_CHAT_SUGGESTIONS.map((suggestion) => (
                <Button
                  key={suggestion}
                  size="sm"
                  variant="secondary"
                  className="h-7 px-3 text-xs"
                  disabled={sendAgentChat.isPending}
                  onClick={() => void handleSendChatPrompt(suggestion)}
                >
                  <Sparkles className="size-3" aria-hidden="true" />
                  {suggestion}
                </Button>
              ))}
            </div>

            {/* Multi-Turn Message History */}
            <div className="max-h-[380px] space-y-3 overflow-y-auto rounded-2xl border border-border bg-background/60 p-4">
              {chatMessages.length === 0 ? (
                <div className="space-y-1.5 py-4 text-center text-xs text-muted-foreground">
                  <p className="font-medium text-heading">
                    Start a conversation with Selix AI GTM Engineer
                  </p>
                  <p>
                    Click a suggestion above or ask about pipeline health, inbox replies, or
                    multilingual email and LinkedIn outreach drafts.
                  </p>
                </div>
              ) : (
                chatMessages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <article
                      key={msg.id}
                      className={
                        isUser
                          ? 'ml-auto max-w-[85%] space-y-1.5 rounded-2xl border border-averse/20 bg-averse p-3.5 text-xs text-white'
                          : 'mr-auto max-w-[92%] space-y-2 rounded-2xl border border-border bg-card p-3.5 text-xs text-foreground shadow-xs'
                      }
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={
                            isUser
                              ? 'font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-pousse'
                              : 'inline-flex items-center gap-1.5 font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-ardoise dark:text-pousse'
                          }
                        >
                          {!isUser ? <Bot className="size-3" aria-hidden="true" /> : null}
                          {isUser ? 'You' : 'Selix AI GTM Engineer'}
                        </span>
                        <span
                          className={
                            isUser
                              ? 'font-mono text-[0.65rem] text-bruine/75'
                              : 'font-mono text-[0.65rem] text-muted-foreground'
                          }
                        >
                          {msg.created_at}
                        </span>
                      </div>

                      <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>

                      {!isUser && msg.actions_taken && msg.actions_taken.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {msg.actions_taken.map((act, idx) => (
                            <Badge
                              key={`${msg.id}-act-${idx}`}
                              tone="neutral"
                              className="rounded-[6px] bg-accent font-mono text-[0.65rem] text-accent-foreground"
                            >
                              {act}
                            </Badge>
                          ))}
                        </div>
                      ) : null}

                      {!isUser && msg.links && msg.links.length > 0 ? (
                        <div className="flex flex-wrap gap-2 border-t border-border/70 pt-2">
                          {msg.links.map((link, idx) => {
                            const openExternal =
                              link.to.startsWith('http://') ||
                              link.to.startsWith('https://') ||
                              link.to.startsWith('/book/');
                            return openExternal ? (
                              <Button
                                key={`${msg.id}-lnk-${idx}`}
                                size="sm"
                                variant="secondary"
                                className="h-7 px-2.5 text-xs"
                                asChild
                              >
                                <a href={link.to} target="_blank" rel="noreferrer">
                                  {link.label}
                                  <ArrowUpRight className="size-3" aria-hidden="true" />
                                </a>
                              </Button>
                            ) : (
                              <Button
                                key={`${msg.id}-lnk-${idx}`}
                                size="sm"
                                variant="secondary"
                                className="h-7 px-2.5 text-xs"
                                asChild
                              >
                                <Link to={link.to}>
                                  {link.label}
                                  <ArrowUpRight className="size-3" aria-hidden="true" />
                                </Link>
                              </Button>
                            );
                          })}
                        </div>
                      ) : null}
                    </article>
                  );
                })
              )}
            </div>

            {/* Chat Composer */}
            <form onSubmit={handleChatSubmit} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Message Selix AI GTM Engineer"
                placeholder="Ask Selix to inspect pipeline, triage replies, or draft a message with your booking link..."
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                className="h-10 min-w-0 flex-1 text-sm"
              />
              <Button
                type="submit"
                size="sm"
                loading={sendAgentChat.isPending}
                disabled={!chatInput.trim() || sendAgentChat.isPending}
              >
                <Send className="size-3.5" aria-hidden="true" />
                Send
              </Button>
            </form>
          </section>

          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-heading">
                  Selix-Class Campaign Brief Console
                </h2>
                <p className="text-xs text-muted-foreground">
                  Describe your Offer, ICP, and Channels. The GTM Agent scores accounts, routes
                  verified Rain skills, enforces security checks, and queues approval-gated drafts.
                </p>
              </div>
              <Badge
                tone="neutral"
                className="rounded-[6px] bg-pousse-soft font-mono text-averse dark:bg-averse-mid dark:text-pousse"
              >
                Zero Auto-Send · Human Gate Required
              </Badge>
            </div>

            {/* 1-Click Brief Presets */}
            <div
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-background/60 px-3.5 py-2.5"
              role="group"
              aria-label="Campaign brief presets"
            >
              <span className="font-mono text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
                Quick Presets:
              </span>
              {BRIEF_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  size="sm"
                  variant={campaignName === preset.campaignName ? 'primary' : 'secondary'}
                  className="h-7 px-3 text-xs"
                  onClick={() => {
                    setCampaignName(preset.campaignName);
                    setOfferSummary(preset.offerSummary);
                    setIcpIndustry(preset.industry);
                    setIcpPersona(preset.persona);
                    setIcpRegion(preset.region);
                    setChannelEmail(true);
                    setChannelLinkedin(true);
                    toast.success({ title: `Loaded preset: ${preset.label}` });
                  }}
                >
                  <Sparkles className="size-3" aria-hidden="true" />
                  {preset.label}
                </Button>
              ))}
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="lg:col-span-2">
                <Label htmlFor="brief-campaign">Campaign Name</Label>
                <Input
                  id="brief-campaign"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="brief-industry">ICP Industry</Label>
                <Input
                  id="brief-industry"
                  value={icpIndustry}
                  onChange={(e) => setIcpIndustry(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="brief-persona">ICP Persona</Label>
                <Input
                  id="brief-persona"
                  value={icpPersona}
                  onChange={(e) => setIcpPersona(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <div>
                <Label htmlFor="brief-offer">Offer &amp; Proof Summary</Label>
                <textarea
                  id="brief-offer"
                  rows={3}
                  value={offerSummary}
                  onChange={(e) => setOfferSummary(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background p-3 text-sm"
                />
              </div>
              <div className="space-y-2.5">
                <Label htmlFor="brief-region">Region &amp; Channels</Label>
                <Input
                  id="brief-region"
                  value={icpRegion}
                  onChange={(e) => setIcpRegion(e.target.value)}
                  placeholder="EMEA / NA"
                  className="h-10 text-sm"
                />
                <div className="flex flex-wrap gap-4 pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={channelEmail}
                      onChange={(e) => setChannelEmail(e.target.checked)}
                    />
                    Email
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={channelLinkedin}
                      onChange={(e) => setChannelLinkedin(e.target.checked)}
                    />
                    LinkedIn
                  </label>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="agent-run-select" className="mb-0 text-xs">
                  Inspect Run:
                </Label>
                <select
                  id="agent-run-select"
                  value={activeRunId ?? ''}
                  onChange={(e) => {
                    setSelectedRunId(e.target.value || null);
                    setHandoffRequested(false);
                  }}
                  className="h-9 rounded-xl border border-input bg-card px-3 text-xs"
                >
                  {runList.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} · {r.state} ({r.created_at})
                    </option>
                  ))}
                  {runList.length === 0 ? <option value="">No runs yet</option> : null}
                </select>
                {activeRunId ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setHandoffRequested(true)}
                  >
                    <FileText aria-hidden="true" />
                    48 KiB Redacted Handoff Brief
                  </Button>
                ) : null}
              </div>

              <Button
                size="sm"
                loading={runBrief.isPending}
                onClick={() => void handleLaunchBrief()}
              >
                <Rocket aria-hidden="true" />
                Launch Agent Brief
              </Button>
            </div>
          </section>

          {/* Plan & Brief Output Summary */}
          {activeRun ? (
            <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-heading">
                  Run Plan · <span className="font-mono text-sm">{activeRun.id}</span>
                </h3>
                <Badge
                  tone={activeRun.state === 'completed' ? 'success' : 'neutral'}
                  className="rounded-[6px] font-mono"
                >
                  {activeRun.state}
                </Badge>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-xs text-foreground">
                {parsePlanSteps(activeRun.plan_steps_json).map((step, i) => (
                  <li key={`${step}-${i}`}>{step}</li>
                ))}
              </ol>
              {lastBriefResult && lastBriefResult.run.id === activeRun.id ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pousse/50 bg-pousse-soft/25 px-4 py-3 text-xs dark:bg-averse-mid/40">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone="success" className="rounded-[6px] font-mono">
                      {lastBriefResult.contact_scores.length} Contact(s) Scored
                    </Badge>
                    <Badge
                      tone="neutral"
                      className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                    >
                      {lastBriefResult.drafts.length} Draft(s) Queued
                    </Badge>
                    <Badge tone="neutral" className="rounded-[6px] font-mono">
                      {lastBriefResult.routed_skills.length} Rain Skill(s) Routed
                    </Badge>
                  </div>
                  <Button size="sm" variant="primary" asChild>
                    <Link to="/gtm/outbound">Review Queued Drafts →</Link>
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* 48 KiB Redacted Handoff Brief */}
          {handoff.data ? (
            <section className="space-y-3 rounded-3xl border border-primary/25 bg-card p-5 shadow-(--shadow-card)">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-heading">
                    48 KiB Redacted Handoff Brief
                  </h3>
                  <p className="font-mono text-xs text-muted-foreground">
                    {handoff.data.byte_len.toLocaleString()} bytes · {handoff.data.included_steps}{' '}
                    steps included · sha256 {handoff.data.sha256.slice(0, 12)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard?.writeText(handoff.data.markdown);
                    toast.success({ title: 'Redacted Handoff Brief copied' });
                  }}
                >
                  <Copy aria-hidden="true" />
                  Copy Markdown
                </Button>
              </div>
              <pre className="max-h-56 overflow-auto rounded-2xl bg-background p-4 font-mono text-xs text-foreground">
                {handoff.data.markdown}
              </pre>
            </section>
          ) : null}

          {/* 6 First-Party Glass-Box Trace Lenses */}
          {lenses.data ? (
            <TraceLensesPanel
              lenses={lenses.data}
              traces={traces.data}
              disposing={disposeFinding.isPending}
              onDisposeFinding={async ({ id, disposition, review_note }) => {
                await disposeFinding.mutateAsync({
                  id,
                  input: { disposition, review_note },
                });
                toast.success({ title: `Finding marked ${disposition}` });
              }}
            />
          ) : (
            <EmptyState
              icon={ShieldCheck}
              title="Run a brief or select a run to open the 6 Trace Lenses"
              description="Inspect Skills Loaded, Approvals & Policy, Security Review (Lethal-Trifecta), MCP Calls, Token Bill, and Failures & Retries."
              className="py-10"
            />
          )}
        </TabsContent>

        {/* Tab 2: Review-Gated Self-Improving Memory -> Rain Skill Promotion */}
        <TabsContent value="memory" className="space-y-6">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
                  Reservoir · Governed Memory Pipeline
                </p>
                <h2 className="mt-0.5 text-lg font-semibold text-heading">
                  Memory Candidates Queue ({candidateList.length})
                </h2>
                <p className="text-xs text-muted-foreground">
                  Every proposed lesson must cite exact trace event IDs and pass human review before
                  entering your Reservoir or being promoted into a signed Rain SKILL.md.
                </p>
              </div>
              <Badge
                tone="neutral"
                className="rounded-[6px] bg-accent font-mono text-accent-foreground"
              >
                Review-Gated Learning
              </Badge>
            </div>

            {candidateList.length === 0 ? (
              <EmptyState
                icon={Brain}
                title="No memory candidates awaiting review"
                description="Agent runs propose trace-backed lessons here after evaluating outcomes."
                className="py-8"
              />
            ) : (
              <div className="space-y-4">
                {candidateList.map((cand) => {
                  const traceIds = parseStringArray(cand.trace_event_ids_json);
                  return (
                    <article
                      key={cand.id}
                      className="space-y-3 rounded-2xl border border-border bg-background/60 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-heading">{cand.title}</h3>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span>Kind: {cand.kind}</span>
                            <span>·</span>
                            <span>Applicability: {cand.applicability}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-foreground">
                              <span
                                className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                                aria-hidden="true"
                              />
                              Created by {cand.created_by}
                            </span>
                          </p>
                        </div>
                        <Badge
                          tone={
                            cand.state === 'approved' || cand.state === 'promoted'
                              ? 'success'
                              : cand.state === 'rejected'
                                ? 'danger'
                                : cand.state === 'superseded'
                                  ? 'neutral'
                                  : 'warning'
                          }
                          className="rounded-[6px] font-mono"
                        >
                          {cand.state}
                        </Badge>
                      </div>

                      <p className="whitespace-pre-wrap rounded-xl bg-card p-3 text-xs leading-relaxed text-foreground">
                        {cand.body_markdown}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-muted-foreground">Cited trace events:</span>
                        {traceIds.map((evId) => (
                          <code
                            key={evId}
                            className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-[0.65rem]"
                          >
                            {evId}
                          </code>
                        ))}
                        {cand.evaluator_evidence_score !== null &&
                        cand.evaluator_evidence_score !== undefined ? (
                          <Badge tone="neutral" className="rounded-[6px] font-mono">
                            Evidence {Math.round(cand.evaluator_evidence_score * 100)}%
                          </Badge>
                        ) : null}
                      </div>

                      {cand.state === 'candidate' ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                          <Input
                            aria-label={`Review reason for ${cand.title}`}
                            placeholder="Review reason..."
                            value={reviewReasons[cand.id] ?? ''}
                            onChange={(e) =>
                              setReviewReasons((prev) => ({ ...prev, [cand.id]: e.target.value }))
                            }
                            className="h-9 max-w-xs text-xs"
                          />
                          <Input
                            aria-label={`Superseded by ID for ${cand.title}`}
                            list={`supersede-options-${cand.id}`}
                            placeholder="Superseded by memory ID..."
                            value={supersededByIds[cand.id] ?? ''}
                            onChange={(e) =>
                              setSupersededByIds((prev) => ({
                                ...prev,
                                [cand.id]: e.target.value,
                              }))
                            }
                            className="h-9 max-w-[210px] font-mono text-xs"
                          />
                          <datalist id={`supersede-options-${cand.id}`}>
                            {approvedList.map((mem) => (
                              <option key={mem.id} value={mem.id}>
                                {mem.kind}: {mem.content.slice(0, 60)}
                              </option>
                            ))}
                          </datalist>
                          <Button
                            size="sm"
                            loading={reviewCandidate.isPending}
                            onClick={() => void handleReviewMemory(cand.id, 'approve')}
                          >
                            <Check aria-hidden="true" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!(supersededByIds[cand.id]?.trim())}
                            loading={reviewCandidate.isPending}
                            onClick={() => void handleReviewMemory(cand.id, 'supersede')}
                          >
                            Supersede
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            loading={reviewCandidate.isPending}
                            onClick={() => void handleReviewMemory(cand.id, 'reject')}
                          >
                            <X aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      ) : null}

                      {cand.state === 'approved' ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                          <Input
                            aria-label={`Skill slug for ${cand.title}`}
                            placeholder="rain-skill-slug"
                            value={promoteSlugs[cand.id] ?? ''}
                            onChange={(e) =>
                              setPromoteSlugs((prev) => ({ ...prev, [cand.id]: e.target.value }))
                            }
                            className="h-9 max-w-xs text-xs"
                          />
                          <Button
                            size="sm"
                            variant="primary"
                            loading={promoteCandidate.isPending}
                            onClick={() => void handlePromoteMemory(cand.id, cand.title)}
                          >
                            <Sparkles aria-hidden="true" />
                            Promote to Signed SKILL.md
                          </Button>
                        </div>
                      ) : null}

                      {cand.promoted_skill_id ? (
                        <p className="text-xs font-medium text-success-text">
                          Promoted to skill{' '}
                          <code className="font-mono">
                            {cand.promoted_skill_id}@{cand.promoted_skill_version}
                          </code>
                        </p>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}

            {lastPromoted ? (
              <div className="space-y-2 rounded-2xl border border-success-text/25 bg-success-soft/45 p-4 text-xs">
                <p className="inline-flex items-center gap-1.5 font-semibold text-success-text">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  Promoted Signed SKILL.md: {lastPromoted.cached_skill.skill_id}@
                  {lastPromoted.cached_skill.version}
                </p>
                <p className="font-mono text-muted-foreground">
                  SHA-256: {lastPromoted.promoted.sha256} · Redacted PII categories:{' '}
                  {lastPromoted.promoted.redacted_categories.join(', ') || 'none'}
                </p>
                <pre className="max-h-44 overflow-auto rounded-xl bg-card p-3 font-mono text-[0.7rem] text-foreground">
                  {lastPromoted.promoted.skill_markdown}
                </pre>
              </div>
            ) : null}
          </section>

          <section className="space-y-3 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-heading">
                Approved Active Memories ({approvedList.length})
              </h2>
              <Badge tone="success" className="rounded-[6px] font-mono">
                Reservoir · Validated
              </Badge>
            </div>
            {approvedList.length === 0 ? (
              <p className="text-sm text-muted-foreground">No approved memories active yet.</p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {approvedList.map((mem) => (
                  <li
                    key={mem.id}
                    className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        tone="neutral"
                        className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                      >
                        {mem.kind}
                      </Badge>
                      <span className="font-mono text-muted-foreground">
                        {Math.round(mem.confidence * 100)}% conf
                      </span>
                    </div>
                    <p className="mt-2 text-foreground">{mem.content}</p>
                    <p className="mt-1 font-mono text-[0.65rem] text-muted-foreground">
                      Ref: {mem.source_ref} · Expires {mem.expires_at}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabsContent>

        {/* Tab 3: Analytics, Exec ROI, Proposals, MCP Keys & Hash-Chained Audit */}
        <TabsContent value="analytics" className="space-y-6">
          {analyticsForbidden ? (
            <div
              role="status"
              className="rounded-[6px] border border-warning-text/30 bg-warning-soft p-4 text-xs text-warning-text"
            >
              Analytics and Audit endpoints require the <code>gtm.analytics</code> section. Ask an
              admin to grant access.
            </div>
          ) : (
            <>
              {/* Real-vs-Simulated Funnel Honesty Card */}
              <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold text-heading">
                      Real-vs-Simulated Funnel Honesty Ledger
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Dry-run simulation counts are tracked in a separate column and never inflated
                      into real conversion metrics.
                    </p>
                  </div>
                  <Badge tone="success" className="rounded-[6px]">
                    Zero Metric Contamination
                  </Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-success-text/25 bg-success-soft/45 p-4">
                    <p className="text-xs font-medium text-success-text">Real Verified Sends</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-heading">
                      {analytics.data?.exec_roi.real_sends ?? 0}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border bg-background/60 p-4">
                    <p className="text-xs text-muted-foreground">Simulated (Dry-run) Sends</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-muted-foreground">
                      {analytics.data?.exec_roi.simulated_sends ?? 0}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-success-text/25 bg-success-soft/45 p-4">
                    <p className="text-xs font-medium text-success-text">Real Meetings Booked</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-heading">
                      {analytics.data?.exec_roi.real_meetings_booked ?? 0}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border bg-background/60 p-4">
                    <p className="text-xs text-muted-foreground">Real Positive Reply Rate</p>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-heading">
                      {((analytics.data?.exec_roi.real_positive_reply_rate ?? 0) * 100).toFixed(1)}%
                    </p>
                  </div>
                </div>
              </section>

              <RoiCalculator overview={analytics.data} />
            </>
          )}

          {/* Proactive Proposals & Propose-Only MCP Keys */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <h2 className="text-lg font-semibold text-heading">
                Proactive Agent Proposals ({proposalList.length})
              </h2>
              {proposalList.length === 0 ? (
                <p className="text-sm text-muted-foreground">No pending agent proposals.</p>
              ) : (
                <ul className="space-y-3">
                  {proposalList.map((prop) => (
                    <li
                      key={prop.id}
                      className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-heading">{prop.title}</span>
                        <Badge
                          tone="neutral"
                          className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                        >
                          {prop.status}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground">{prop.rationale}</p>
                      {prop.status === 'pending' ? (
                        <div className="flex gap-2 pt-1">
                          <Button
                            size="sm"
                            loading={decideProposal.isPending}
                            onClick={() =>
                              void decideProposal
                                .mutateAsync({ id: prop.id, input: { status: 'approved' } })
                                .then(() => toast.success({ title: 'Proposal approved' }))
                            }
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={decideProposal.isPending}
                            onClick={() =>
                              void decideProposal
                                .mutateAsync({ id: prop.id, input: { status: 'dismissed' } })
                                .then(() => toast.success({ title: 'Proposal dismissed' }))
                            }
                          >
                            Dismiss
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <div className="flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                  <KeyRound className="size-5 text-primary" aria-hidden="true" />
                  Propose-Only MCP API Keys
                </h2>
                <Badge
                  tone="neutral"
                  className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                >
                  Least Privilege
                </Badge>
              </div>
              <div className="flex gap-2">
                <Input
                  aria-label="MCP API key name"
                  placeholder="Key label (e.g. IDE Agent)"
                  value={mcpKeyName}
                  onChange={(e) => setMcpKeyName(e.target.value)}
                  className="h-10 text-sm"
                />
                <Button
                  size="sm"
                  loading={createMcpKey.isPending}
                  onClick={() => void handleCreateMcpKey()}
                >
                  Issue Key
                </Button>
              </div>
              {createdMcpKey ? (
                <div
                  role="status"
                  className="rounded-[6px] border border-warning-text/30 bg-warning-soft p-3 text-xs text-warning-text"
                >
                  <p className="font-semibold">Copy key now (shown once):</p>
                  <code className="mt-1 block break-all font-mono">{createdMcpKey.raw_api_key}</code>
                </div>
              ) : null}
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
                            .then(() => toast.success({ title: 'MCP key revoked' }))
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
            </section>
          </div>

          {/* Hash-Chained Audit Log Verifier */}
          {!analyticsForbidden ? (
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                    <Lock className="size-5 text-primary" aria-hidden="true" />
                    Hash-Chained Audit Ledger ({auditLog.data?.length ?? 0})
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Tamper-evident SHA-256 chain covering approvals, merges, memory reviews, and
                    skill promotions.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={verifyAudit.isPending}
                  onClick={() => void handleVerifyAudit()}
                >
                  <ShieldCheck aria-hidden="true" />
                  Verify Hash Chain
                </Button>
              </div>

              {auditVerification ? (
                <div
                  role="status"
                  className={`rounded-[6px] border px-4 py-3 text-xs ${
                    auditVerification.verified
                      ? 'border-success-text/30 bg-success-soft text-success-text'
                      : 'border-danger/40 bg-danger-soft text-danger'
                  }`}
                >
                  <strong>
                    {auditVerification.verified ? 'Chain Verified Intact' : 'Chain Broken'}
                  </strong>{' '}
                  · {auditVerification.entry_count} entries · head seq #{auditVerification.head_seq}{' '}
                  · head hash{' '}
                  <code className="font-mono">{auditVerification.head_hash.slice(0, 16)}</code>
                </div>
              ) : null}

              {(auditLog.data ?? []).length > 0 ? (
                <div className="overflow-x-auto rounded-2xl border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        <th className="px-3.5 py-2 font-semibold">Seq</th>
                        <th className="px-3.5 py-2 font-semibold">Action</th>
                        <th className="px-3.5 py-2 font-semibold">Actor</th>
                        <th className="px-3.5 py-2 font-semibold">Target</th>
                        <th className="px-3.5 py-2 font-semibold">Entry Hash</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(auditLog.data ?? []).slice(0, 20).map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-3.5 py-2 font-mono">#{entry.seq}</td>
                          <td className="px-3.5 py-2 font-semibold text-heading">{entry.action}</td>
                          <td className="px-3.5 py-2 font-mono text-muted-foreground">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                                aria-hidden="true"
                              />
                              {entry.actor_id}
                            </span>
                          </td>
                          <td className="px-3.5 py-2 font-mono text-muted-foreground">
                            {entry.target_type}:{entry.target_id}
                          </td>
                          <td className="px-3.5 py-2 font-mono text-muted-foreground">
                            {entry.entry_hash.slice(0, 14)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
