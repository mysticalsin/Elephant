import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AgentBriefResponse,
  AuditChainVerification,
  CreatedMcpApiKey,
  PromoteMemoryResponse,
} from '@vision/gtm-contract';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Rocket,
  Scale,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { RoiCalculator } from '@/components/gtm/RoiCalculator';
import { TraceLensesPanel } from '@/components/gtm/TraceLensesPanel';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
  gtmV2Fetch,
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

type CouncilModeId = 'full' | 'quick' | 'duo';
type CouncilEvidenceType = 'empirical' | 'mechanistic' | 'strategic' | 'ethical' | 'heuristic';
type CouncilStance = 'support' | 'challenge' | 'conditional';

interface CouncilPersonaSummary {
  id: string;
  name: string;
  role_title: string;
  domain: string;
  lens: string;
  primary_evidence_type: CouncilEvidenceType;
  is_designated_dissenter: boolean;
}

interface CouncilTriadSummary {
  id: string;
  label: string;
  description: string;
  polarity_pair: [string, string];
  polarity_tension: string;
  designated_dissenter: string;
  domain_expert_id: string;
}

interface CouncilPersonasPayload {
  personas: CouncilPersonaSummary[];
  triads: CouncilTriadSummary[];
}

interface CouncilProblemRestatement {
  persona_id: string;
  persona_name: string;
  restatement: string;
  alternative_framing: string;
  word_count: number;
  diverges_from_premise: boolean;
}

interface CouncilMemberPositionItem {
  persona_id: string;
  persona_name: string;
  role_title: string;
  domain: string;
  voting_weight: number;
  is_designated_dissenter: boolean;
  evidence_type: CouncilEvidenceType;
  round1_stance: CouncilStance;
  round1_thesis: string;
  round1_key_risk: string;
  round1_confidence: 'high' | 'medium' | 'low';
  round2_challenged_persona_id: string | null;
  round2_rebuttal: string | null;
  round2_conceded_persona_id: string | null;
  round2_concession: string | null;
  round2_novel_claim: string | null;
  final_stance: CouncilStance;
  final_position: string;
}

interface CouncilDeliberationRun {
  id: string;
  question: string;
  context_excerpt: string | null;
  mode: CouncilModeId;
  triad_id: string;
  triad_label: string;
  selection_rationale: string;
  synthesis_source: 'workers_ai' | 'deterministic_engine';
  created_at: string;
  seated_personas: Array<{
    id: string;
    name: string;
    role_title: string;
    voting_weight: number;
    is_designated_dissenter: boolean;
  }>;
  problem_restatements: CouncilProblemRestatement[];
  member_positions: CouncilMemberPositionItem[];
  enforcement_scan: {
    dissent_count: number;
    dissent_quota_passed: boolean;
    novelty_passed: boolean;
    premature_consensus_triggered: boolean;
    forced_counterfactual: string | null;
    evidence_monoculture_flag: boolean;
    dominant_evidence_type: CouncilEvidenceType;
    dominant_evidence_share: number;
    anti_recursion_ok: boolean;
  };
  weighting_breakdown: {
    domain_expert_id: string;
    domain_expert_name: string;
    total_weight: number;
    support_weight: number;
    conditional_weight: number;
    challenge_weight: number;
    leading_stance: CouncilStance;
    leading_share: number;
    supermajority_threshold: number;
  };
  consensus_reached: boolean;
  verdict_headline: string;
  verdict_summary: string;
  unresolved_questions: string[];
  recommended_next_steps: string[];
  minority_report: {
    author_persona_id: string;
    author_name: string;
    headline: string;
    core_objection: string;
    flip_condition: string;
  };
  points_of_disagreement: Array<{
    topic: string;
    side_a: string;
    side_b: string;
    underlying_tradeoff: string;
    settling_evidence: string;
  }>;
  epistemic_scorecard: {
    perspective_spread_1_5: number;
    evidence_mix: Record<CouncilEvidenceType, number>;
    convergence_risk: 'low' | 'medium' | 'high';
    convergence_reason: string;
  };
}

const COUNCIL_MODE_OPTIONS: ReadonlyArray<{
  id: CouncilModeId;
  label: string;
  detail: string;
}> = [
  { id: 'full', label: 'Full 3-Round', detail: 'Restate, blind Round 1, cross-exam, verdict' },
  { id: 'quick', label: 'Quick 2-Round', detail: 'Rapid positions without cross-examination' },
  { id: 'duo', label: 'Duo Dialectic', detail: '2-advisor polarity debate on core tension' },
];

const COUNCIL_FALLBACK_TRIADS: readonly CouncilTriadSummary[] = [
  {
    id: 'gtm_launch',
    label: 'GTM Launch Strategy',
    description: 'Category positioning vs RevOps funnel math + red-team audit.',
    polarity_pair: ['positioning_lead', 'revops_modeler'],
    polarity_tension: 'Category positioning resonance vs measurable funnel conversion math',
    designated_dissenter: 'adversarial_redteam',
    domain_expert_id: 'positioning_lead',
  },
  {
    id: 'enterprise_deal',
    label: 'Enterprise Deal Review',
    description: 'Deal momentum vs CFO payback discipline + GDPR procurement gate.',
    polarity_pair: ['field_closer', 'enterprise_cfo'],
    polarity_tension: 'Deal closing velocity vs CFO payback rigor and procurement gates',
    designated_dissenter: 'gdpr_gatekeeper',
    domain_expert_id: 'field_closer',
  },
  {
    id: 'pricing_offer',
    label: 'Pricing & Offer Design',
    description: 'Value-equation stacking vs buyer psychology + CFO margin floor.',
    polarity_pair: ['offer_architect', 'buyer_psychologist'],
    polarity_tension: 'Structured value-equation leverage vs buyer switching psychology',
    designated_dissenter: 'enterprise_cfo',
    domain_expert_id: 'offer_architect',
  },
  {
    id: 'architecture_risk',
    label: 'Architecture & Tail Risk',
    description: 'Sovereign isolation vs first principles + tail-risk circuit breakers.',
    polarity_pair: ['sovereign_architect', 'first_principles'],
    polarity_tension: 'Strict isolation invariants vs first-principles simplification',
    designated_dissenter: 'tail_risk_analyst',
    domain_expert_id: 'sovereign_architect',
  },
  {
    id: 'positioning_copy',
    label: 'Positioning & Copy Critique',
    description: 'Competitive positioning vs buyer cognitive load + adversarial proof check.',
    polarity_pair: ['positioning_lead', 'buyer_psychologist'],
    polarity_tension: 'Sharp differentiation vs buyer cognitive load and skeptical scrutiny',
    designated_dissenter: 'adversarial_redteam',
    domain_expert_id: 'positioning_lead',
  },
];

const COUNCIL_QUESTION_PRESETS = [
  {
    label: '14-Day Pilot vs Annual Contract',
    triad: 'pricing_offer',
    question:
      'Should Rain introduce a milestone-gated 14-day enterprise pilot or keep annual workspace contracts for Series B EMEA FinTech buyers?',
  },
  {
    label: 'Reposition Landing Hero Copy',
    triad: 'positioning_copy',
    question:
      'How should we sharpen our landing page hero positioning against legacy high-volume email sequencers without triggering buyer skepticism?',
  },
  {
    label: 'Scale Multi-Channel Outreach Safely',
    triad: 'architecture_risk',
    question:
      'What pacing circuit breakers, SHA-256 approval gates, and GDPR safeguards must be verified before scaling weekly EMEA outreach by 3x?',
  },
] as const;

const AGENT_CHAT_SUGGESTIONS = [
  'Summarize our highest-fit FinTech pipeline',
  'Draft a French LinkedIn opener for Camille with our booking link',
  'What replies need attention today?',
] as const;

const SCOPED_MCP_TOOLS = [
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
      'Elephant AI outbound platform powered by Rain playbooks and built-in booking links for high-velocity EMEA FinTech revenue teams.',
    industry: 'FinTech',
    persona: 'Chief Revenue Officer',
    region: 'EMEA',
  },
  {
    id: 'saas-revops-scale',
    label: 'SaaS VP RevOps Scaling Outbound',
    campaignName: 'SaaS VP RevOps Scaling Outbound',
    offerSummary:
      'Transparent outbound workflow with Rain playbook matching, natural writing checks, and round-robin booking links.',
    industry: 'B2B SaaS',
    persona: 'VP Revenue Operations',
    region: 'NA / EMEA',
  },
  {
    id: 'enterprise-ai-security',
    label: 'Enterprise AI Security Buyers',
    campaignName: 'Enterprise AI Security Buyers',
    offerSummary:
      'Approval-gated enterprise GTM workflows with Elephant Safety isolation, verified Rain playbooks, and tamper-evident audit logs.',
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

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatHumanTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Just now';
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const timeStr = `${hh}:${mm}`;
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec >= 0 && diffSec < 60) return 'Just now';
  if (diffSec >= 60 && diffSec < 3600) {
    return `${Math.round(diffSec / 60)}m ago · ${timeStr}`;
  }
  if (diffSec >= 3600 && diffSec < 86_400) {
    return `${Math.round(diffSec / 3600)}h ago · ${timeStr}`;
  }
  if (diffSec >= 86_400 && diffSec < 7 * 86_400) {
    return `${Math.round(diffSec / 86_400)}d ago · ${timeStr}`;
  }
  const month = SHORT_MONTHS[date.getMonth()] ?? 'Jan';
  return `${month} ${date.getDate()}, ${timeStr}`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  const month = SHORT_MONTHS[date.getMonth()] ?? 'Jan';
  return `${month} ${date.getDate()}, ${date.getFullYear()}`;
}

export default function GtmAgentPage() {
  const [activeTab, setActiveTab] = useState('copilot');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [handoffRequested, setHandoffRequested] = useState(false);

  // Elephant AI multi-turn chat state
  const [chatInput, setChatInput] = useState('');
  const [chatLanguage, setChatLanguage] = useState<'en' | 'fr' | 'es' | 'pt'>('en');

  // Quick Campaign Brief state
  const [campaignName, setCampaignName] = useState('EMEA FinTech Executive Outreach');
  const [offerSummary, setOfferSummary] = useState(
    'Elephant AI outbound platform powered by Rain playbooks and built-in booking links.',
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

  // Audit Verification, ROI, and API Keys state
  const [mcpKeyName, setMcpKeyName] = useState('');
  const [createdMcpKey, setCreatedMcpKey] = useState<CreatedMcpApiKey | null>(null);
  const [auditVerification, setAuditVerification] = useState<AuditChainVerification | null>(null);

  // Rain Advisory Council state
  const [councilMode, setCouncilMode] = useState<CouncilModeId>('full');
  const [councilTriad, setCouncilTriad] = useState<string>('auto');
  const [councilQuestion, setCouncilQuestion] = useState<string>(
    COUNCIL_QUESTION_PRESETS[0].question,
  );
  const [councilContext, setCouncilContext] = useState('');
  const [councilUseBrandContext, setCouncilUseBrandContext] = useState(true);
  const [selectedCouncilRunId, setSelectedCouncilRunId] = useState<string | null>(null);
  const [latestCouncilRun, setLatestCouncilRun] = useState<CouncilDeliberationRun | null>(null);
  const [expandedCouncilPersonas, setExpandedCouncilPersonas] = useState<Record<string, boolean>>(
    {},
  );

  const queryClient = useQueryClient();
  const agentChat = useGtmAgentChat(activeTab === 'copilot');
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

  const auditTabEnabled = activeTab === 'audit';
  const analytics = useGtmAnalyticsOverview(auditTabEnabled);
  const auditLog = useGtmAuditLog(auditTabEnabled);
  const verifyAudit = useVerifyGtmAuditChain();

  const councilTabEnabled = activeTab === 'council';
  const councilPersonasQuery = useQuery({
    queryKey: ['gtm-v2', 'council', 'personas'],
    queryFn: ({ signal }) => gtmV2Fetch<CouncilPersonasPayload>('/council/personas', { signal }),
    enabled: councilTabEnabled,
    retry: false,
  });
  const councilRunsQuery = useQuery({
    queryKey: ['gtm-v2', 'council', 'runs'],
    queryFn: ({ signal }) =>
      gtmV2Fetch<{ runs: CouncilDeliberationRun[] }>('/council/runs', { signal }),
    enabled: councilTabEnabled,
    retry: false,
  });
  const deliberateCouncil = useMutation({
    mutationFn: (payload: {
      question: string;
      context?: string;
      mode: CouncilModeId;
      triad?: string;
      use_marketing_context: boolean;
    }) =>
      gtmV2Fetch<CouncilDeliberationRun>('/council/deliberate', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: (created) => {
      setLatestCouncilRun(created);
      setSelectedCouncilRunId(created.id);
      setExpandedCouncilPersonas({});
      void queryClient.invalidateQueries({ queryKey: ['gtm-v2', 'council', 'runs'] });
    },
  });

  const councilTriads = councilPersonasQuery.data?.triads ?? COUNCIL_FALLBACK_TRIADS;
  const councilPersonaDirectory = councilPersonasQuery.data?.personas ?? [];
  const councilRuns = councilRunsQuery.data?.runs ?? [];
  const activeCouncilRun = useMemo(() => {
    if (selectedCouncilRunId) {
      if (latestCouncilRun?.id === selectedCouncilRunId) return latestCouncilRun;
      const found = councilRuns.find((r) => r.id === selectedCouncilRunId);
      if (found) return found;
    }
    return latestCouncilRun ?? councilRuns[0] ?? null;
  }, [selectedCouncilRunId, latestCouncilRun, councilRuns]);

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
  const pendingUserMessage = sendAgentChat.isPending
    ? (sendAgentChat.variables?.message?.trim() ?? null)
    : null;
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const thinkingBubbleRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (activeTab !== 'copilot') return;
    if (chatScrollRef.current && (chatMessages.length > 0 || sendAgentChat.isPending)) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
    if (sendAgentChat.isPending) {
      thinkingBubbleRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }, [chatMessages.length, sendAgentChat.isPending, activeTab]);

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
        title: 'Elephant AI request failed',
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
        title: `Campaign brief completed (${res.run.id})`,
        description: `Scored ${res.contact_scores.length} contact(s) and queued ${res.drafts.length} draft(s) for review.`,
      });
    } catch (err) {
      toast.error({
        title: 'Campaign brief failed',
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
          ? 'Verified against campaign activity'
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
      toast.success({ title: `Memory item ${action}d` });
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
        title: `Saved as Rain Playbook (${res.cached_skill.skill_id})`,
        description: `SHA-256: ${res.promoted.sha256.slice(0, 12)}`,
      });
    } catch (err) {
      toast.error({
        title: 'Promotion failed',
        description: err instanceof Error ? err.message : 'Approve this insight first.',
      });
    }
  }

  async function handleCreateMcpKey() {
    if (!mcpKeyName.trim()) return;
    try {
      const created = await createMcpKey.mutateAsync({
        name: mcpKeyName.trim(),
        allowed_tools: [...SCOPED_MCP_TOOLS],
      });
      setCreatedMcpKey(created);
      setMcpKeyName('');
      toast.success({ title: 'Workspace API key issued' });
    } catch (err) {
      toast.error({
        title: 'Could not issue API key',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleVerifyAudit() {
    try {
      const verification = await verifyAudit.mutateAsync();
      setAuditVerification(verification);
      toast.success({
        title: verification.verified ? 'Audit log verified' : 'Audit mismatch detected',
        description: `${verification.entry_count} entries · head seq #${verification.head_seq}`,
      });
    } catch (err) {
      toast.error({
        title: 'Audit verification failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDeliberateCouncil(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    const trimmed = councilQuestion.trim();
    if (trimmed.length < 5 || deliberateCouncil.isPending) return;
    try {
      const payload: {
        question: string;
        context?: string;
        mode: CouncilModeId;
        triad?: string;
        use_marketing_context: boolean;
      } = {
        question: trimmed,
        mode: councilMode,
        use_marketing_context: councilUseBrandContext,
      };
      if (councilContext.trim()) payload.context = councilContext.trim();
      if (councilTriad !== 'auto') payload.triad = councilTriad;

      const result = await deliberateCouncil.mutateAsync(payload);
      toast.success({
        title: result.consensus_reached
          ? 'Advisory Council reached supermajority'
          : 'Advisory Council surfaced split dilemma',
        description: `${result.triad_label} · ${result.seated_personas.length} advisors · ${result.enforcement_scan.dissent_count} active dissent/condition(s)`,
      });
    } catch (err) {
      toast.error({
        title: 'Council deliberation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  const candidateList = candidates.data ?? [];
  const approvedList = approvedMemories.data ?? [];
  const proposalList = proposals.data ?? [];
  const mcpKeyList = mcpKeys.data ?? [];
  const analyticsForbidden = isGtmForbidden(analytics.error) || isGtmForbidden(auditLog.error);
  const completedRunsCount = runList.filter((r) => r.state === 'completed').length;
  const pendingMemoryCount = candidateList.filter((c) => c.state === 'candidate').length;
  const openFindingsCount = lenses.data?.security_review.open_findings_count ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Elephant AI"
        description="Chat with your workspace copilot, convene the 12-persona advisory council, and verify safety logs and memory playbooks."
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

      {/* Connected 4-Column Hairline KPI Strip */}
      <section aria-label="Elephant AI overview metrics" className="studio-stats">
        <button type="button" onClick={() => setActiveTab('copilot')} className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--primary)' }}
              aria-hidden="true"
            />
            AI Brief Runs
          </span>
          <span className="studio-stat-v">{runList.length}</span>
          <span className="studio-stat-d">{completedRunsCount} completed runs</span>
        </button>

        <button type="button" onClick={() => setActiveTab('council')} className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{ background: 'var(--studio-teal)' }}
              aria-hidden="true"
            />
            Advisory Council
          </span>
          <span className="studio-stat-v">{councilPersonaDirectory.length || 12}</span>
          <span className="studio-stat-d">
            Advisors ready · {councilRuns.length} saved session{councilRuns.length === 1 ? '' : 's'}
          </span>
        </button>

        <button type="button" onClick={() => setActiveTab('memory')} className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{
                background: pendingMemoryCount > 0 ? 'var(--studio-amber)' : 'var(--studio-green)',
              }}
              aria-hidden="true"
            />
            Memory Queue
          </span>
          <span className="studio-stat-v">{pendingMemoryCount}</span>
          <span className="studio-stat-d">{approvedList.length} approved workspace rules</span>
        </button>

        <button type="button" onClick={() => setActiveTab('logs')} className="studio-stat">
          <span className="studio-stat-k">
            <span
              className="studio-pill-dot"
              style={{
                background: openFindingsCount > 0 ? 'var(--studio-red)' : 'var(--studio-green)',
              }}
              aria-hidden="true"
            />
            Safety &amp; Audit
          </span>
          <span className="studio-stat-v">{openFindingsCount}</span>
          <span className="studio-stat-d">
            {openFindingsCount > 0 ? 'Open safety finding(s)' : 'SHA-256 chain intact'}
          </span>
        </button>
      </section>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="copilot">
            <MessageSquare className="mr-1.5 size-3.5" aria-hidden="true" />
            Campaign Brief &amp; Copilot
          </TabsTrigger>
          <TabsTrigger value="council">
            <Scale className="mr-1.5 size-3.5" aria-hidden="true" />
            12-Persona Advisory Council
          </TabsTrigger>
          <TabsTrigger value="logs">
            <ShieldCheck className="mr-1.5 size-3.5" aria-hidden="true" />
            Activity &amp; Safety Logs ({runList.length})
          </TabsTrigger>
          <TabsTrigger value="memory">
            <Brain className="mr-1.5 size-3.5" aria-hidden="true" />
            Memory ({candidateList.length})
          </TabsTrigger>
          <TabsTrigger value="audit">
            <Activity className="mr-1.5 size-3.5" aria-hidden="true" />
            Audit Verification
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Primary Conversational AI Chat & Quick Campaign Brief */}
        <TabsContent value="copilot" className="mt-4 space-y-4">
          {/* Elephant AI Conversational Copilot */}
          <section aria-label="Elephant AI Copilot" className="studio-panel space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  Elephant AI Copilot
                </p>
                <h2 className="mt-0.5 text-[15px] font-semibold text-heading">
                  Ask, Research &amp; Draft Across Your Workspace
                </h2>
                <p className="text-xs text-muted-foreground">
                  Grounded in your live Contacts &amp; Deals, Rain playbooks, Inbox replies, and
                  booking links. Every draft waits for your approval before sending.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Chat response language"
                  value={chatLanguage}
                  onChange={(e) => setChatLanguage(e.target.value as 'en' | 'fr' | 'es' | 'pt')}
                  className="h-7 rounded-[6px] border border-border-strong bg-card px-2 font-mono text-xs text-foreground"
                >
                  <option value="en">EN</option>
                  <option value="fr">FR</option>
                  <option value="es">ES</option>
                  <option value="pt">PT</option>
                </select>
                <span className="studio-pill font-mono text-[11px]">
                  <span
                    className="studio-pill-dot"
                    style={{ background: 'var(--studio-green)' }}
                    aria-hidden="true"
                  />
                  Live Workspace Context
                </span>
              </div>
            </div>

            {/* Quick Suggestion Chips */}
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Elephant AI prompt suggestions"
            >
              {AGENT_CHAT_SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={sendAgentChat.isPending}
                  onClick={() => void handleSendChatPrompt(suggestion)}
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle/60 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-card disabled:opacity-50"
                >
                  <Sparkles className="size-3 text-primary" aria-hidden="true" />
                  {suggestion}
                </button>
              ))}
            </div>

            {/* Multi-Turn Message History + Anchored Composer */}
            <div className="overflow-hidden rounded-[8px] border border-border bg-surface-side/45">
              <div
                ref={chatScrollRef}
                className="max-h-[460px] min-h-[220px] space-y-3 overflow-y-auto p-4"
              >
                {chatMessages.length === 0 && !sendAgentChat.isPending ? (
                  <div className="space-y-1.5 py-8 text-center text-xs text-muted-foreground">
                    <p className="text-sm font-semibold text-heading">
                      Start a conversation with Elephant AI
                    </p>
                    <p>
                      Click a starter prompt above or ask about your pipeline, recent replies, or
                      multilingual Email and LinkedIn drafts.
                    </p>
                  </div>
                ) : (
                  <>
                    {chatMessages.map((msg) => {
                      const isUser = msg.role === 'user';
                      return (
                        <article
                          key={msg.id}
                          className={
                            isUser
                              ? 'ml-auto max-w-[85%] space-y-1.5 rounded-[8px] bg-primary p-3.5 text-xs text-primary-foreground'
                              : 'mr-auto max-w-[92%] space-y-2 rounded-[8px] border border-border bg-card p-3.5 text-xs text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.04)]'
                          }
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={
                                isUser
                                  ? 'font-mono text-[10.5px] font-semibold uppercase tracking-wider text-primary-foreground/80'
                                  : 'inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-primary'
                              }
                            >
                              {!isUser ? <Bot className="size-3" aria-hidden="true" /> : null}
                              {isUser ? 'You' : 'Elephant AI'}
                            </span>
                            <time
                              dateTime={msg.created_at}
                              title={msg.created_at}
                              className={
                                isUser
                                  ? 'font-mono text-[10.5px] tabular-nums text-primary-foreground/75'
                                  : 'font-mono text-[10.5px] tabular-nums text-muted-foreground'
                              }
                            >
                              {formatHumanTimestamp(msg.created_at)}
                            </time>
                          </div>

                          <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>

                          {!isUser && msg.actions_taken && msg.actions_taken.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {msg.actions_taken.map((act, idx) => (
                                <span
                                  key={`${msg.id}-act-${idx}`}
                                  className="studio-pill font-mono text-[10.5px]"
                                >
                                  {act}
                                </span>
                              ))}
                            </div>
                          ) : null}

                          {!isUser && msg.links && msg.links.length > 0 ? (
                            <div className="flex flex-wrap gap-2 border-t border-divider pt-2">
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
                    })}

                    {sendAgentChat.isPending && pendingUserMessage ? (
                      <article className="ml-auto max-w-[85%] space-y-1.5 rounded-[8px] bg-primary p-3.5 text-xs text-primary-foreground">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-primary-foreground/80">
                            You
                          </span>
                          <span className="font-mono text-[10.5px] text-primary-foreground/75">
                            Just now
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">{pendingUserMessage}</p>
                      </article>
                    ) : null}

                    {sendAgentChat.isPending ? (
                      <article
                        ref={thinkingBubbleRef}
                        role="status"
                        aria-live="polite"
                        className="mr-auto max-w-[92%] space-y-2 rounded-[8px] border border-border bg-card p-3.5 text-xs text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.04)]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-primary">
                            <Bot className="size-3" aria-hidden="true" />
                            Elephant AI
                          </span>
                          <span className="font-mono text-[10.5px] text-muted-foreground">
                            Thinking
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Loader2
                            className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                          <span className="animate-pulse font-medium text-heading motion-reduce:animate-none">
                            Elephant AI is thinking...
                          </span>
                        </div>
                      </article>
                    ) : null}
                  </>
                )}
              </div>

              {/* Anchored Chat Composer */}
              <form
                onSubmit={handleChatSubmit}
                className="flex flex-wrap items-center gap-2 border-t border-border bg-card p-3"
              >
                <Input
                  aria-label="Message Elephant AI"
                  placeholder="Ask Elephant AI to inspect pipeline, summarize replies, or draft outreach with your booking link..."
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-[6px] text-sm"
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
            </div>
          </section>

          {/* Quick Campaign Brief */}
          <section className="studio-panel space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-heading">Quick Campaign Brief</h2>
                <p className="text-xs text-muted-foreground">
                  Describe your offer, ideal customer, and channels. Elephant AI scores accounts,
                  applies matching Rain playbooks, and prepares drafts for your review.
                </p>
              </div>
              <span className="studio-pill font-mono text-[11px]">
                <span
                  className="studio-pill-dot"
                  style={{ background: 'var(--studio-green)' }}
                  aria-hidden="true"
                />
                Human Approval Required
              </span>
            </div>

            {/* 1-Click Brief Presets */}
            <div
              className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-border bg-surface-subtle/50 px-3 py-2"
              role="group"
              aria-label="Campaign brief presets"
            >
              <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                Quick Templates:
              </span>
              {BRIEF_PRESETS.map((preset) => {
                const isSelected = campaignName === preset.campaignName;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setCampaignName(preset.campaignName);
                      setOfferSummary(preset.offerSummary);
                      setIcpIndustry(preset.industry);
                      setIcpPersona(preset.persona);
                      setIcpRegion(preset.region);
                      setChannelEmail(true);
                      setChannelLinkedin(true);
                      toast.success({ title: `Loaded template: ${preset.label}` });
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card text-foreground hover:border-border-strong'
                    }`}
                  >
                    <Sparkles className="size-3" aria-hidden="true" />
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="lg:col-span-2">
                <Label htmlFor="brief-campaign">Campaign Name</Label>
                <Input
                  id="brief-campaign"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
              </div>
              <div>
                <Label htmlFor="brief-industry">Target Industry</Label>
                <Input
                  id="brief-industry"
                  value={icpIndustry}
                  onChange={(e) => setIcpIndustry(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
              </div>
              <div>
                <Label htmlFor="brief-persona">Target Buyer Role</Label>
                <Input
                  id="brief-persona"
                  value={icpPersona}
                  onChange={(e) => setIcpPersona(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <div>
                <Label htmlFor="brief-offer">Offer &amp; Key Proof Points</Label>
                <textarea
                  id="brief-offer"
                  rows={3}
                  value={offerSummary}
                  onChange={(e) => setOfferSummary(e.target.value)}
                  className="w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 text-sm text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </div>
              <div className="space-y-2.5">
                <Label htmlFor="brief-region">Region &amp; Channels</Label>
                <Input
                  id="brief-region"
                  value={icpRegion}
                  onChange={(e) => setIcpRegion(e.target.value)}
                  placeholder="EMEA / NA"
                  className="h-9 rounded-[6px] text-sm"
                />
                <div className="flex flex-wrap gap-4 pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={channelEmail}
                      onChange={(e) => setChannelEmail(e.target.checked)}
                      className="accent-primary"
                    />
                    Email
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={channelLinkedin}
                      onChange={(e) => setChannelLinkedin(e.target.checked)}
                      className="accent-primary"
                    />
                    LinkedIn
                  </label>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('logs')}
                className="text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 hover:text-heading"
              >
                Inspect past runs &amp; Elephant Safety logs ({runList.length})
              </button>

              <Button
                size="sm"
                loading={runBrief.isPending}
                onClick={() => void handleLaunchBrief()}
              >
                <Rocket aria-hidden="true" />
                Launch Campaign Brief
              </Button>
            </div>

            {lastBriefResult ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-success-text/25 bg-success-soft/50 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="studio-pill font-mono">
                    <span
                      className="studio-pill-dot"
                      style={{ background: 'var(--studio-green)' }}
                      aria-hidden="true"
                    />
                    {lastBriefResult.contact_scores.length} Contact(s) Scored
                  </span>
                  <span className="studio-pill font-mono">
                    {lastBriefResult.drafts.length} Draft(s) Queued
                  </span>
                  <span className="studio-pill font-mono">
                    {lastBriefResult.routed_skills.length} Rain Playbook(s) Applied
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setActiveTab('logs')}>
                    View Safety &amp; Activity Logs
                  </Button>
                  <Button size="sm" variant="primary" asChild>
                    <Link to="/gtm/outbound">Review Queued Drafts →</Link>
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        </TabsContent>

        {/* Tab 2: Activity & Safety Logs */}
        <TabsContent value="logs" className="mt-4 space-y-4">
          <section className="studio-panel flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div>
              <h2 className="text-[15px] font-semibold text-heading">
                Elephant Safety &amp; Campaign Activity
              </h2>
              <p className="text-xs text-muted-foreground">
                Inspect step-by-step plans, playbooks applied, safety checks, tool calls, and AI
                usage for any run.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="agent-run-select" className="mb-0 text-xs">
                Select Run:
              </Label>
              <select
                id="agent-run-select"
                value={activeRunId ?? ''}
                onChange={(e) => {
                  setSelectedRunId(e.target.value || null);
                  setHandoffRequested(false);
                }}
                className="h-8 rounded-[6px] border border-border-strong bg-card px-2.5 font-mono text-xs text-foreground"
              >
                {runList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.state} ({formatHumanTimestamp(r.created_at)})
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
                  Export Redacted Summary
                </Button>
              ) : null}
            </div>
          </section>

          {/* Plan Steps Summary */}
          {activeRun ? (
            <section className="studio-panel space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-heading">
                  Run Plan · <span className="font-mono text-xs text-muted-foreground">{activeRun.id}</span>
                </h3>
                <span className="studio-pill font-mono">
                  <span
                    className="studio-pill-dot"
                    style={{
                      background:
                        activeRun.state === 'completed'
                          ? 'var(--studio-green)'
                          : 'var(--studio-blue)',
                    }}
                    aria-hidden="true"
                  />
                  {activeRun.state}
                </span>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-xs text-foreground">
                {parsePlanSteps(activeRun.plan_steps_json).map((step, i) => (
                  <li key={`${step}-${i}`}>{step}</li>
                ))}
              </ol>
            </section>
          ) : null}

          {/* Redacted Handoff Summary */}
          {handoff.data ? (
            <section className="studio-panel space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-heading">
                    Redacted Run Summary Brief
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
                    toast.success({ title: 'Run summary copied' });
                  }}
                >
                  <Copy aria-hidden="true" />
                  Copy Markdown
                </Button>
              </div>
              <pre className="max-h-56 overflow-auto rounded-[8px] border border-border bg-surface-subtle/50 p-3.5 font-mono text-xs text-foreground">
                {handoff.data.markdown}
              </pre>
            </section>
          ) : null}

          {/* Elephant Safety & Activity Inspector */}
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
                toast.success({ title: `Safety finding marked ${disposition}` });
              }}
            />
          ) : (
            <EmptyState
              icon={ShieldCheck}
              title="Run a campaign brief to view Activity & Safety Logs"
              description="Inspect playbooks applied, approvals, Elephant Safety checks, tool calls, and AI usage."
              className="py-10"
            />
          )}
        </TabsContent>

        {/* Tab 3: Memory & Playbook Promotion */}
        <TabsContent value="memory" className="mt-4 space-y-4">
          <section className="studio-panel space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Elephant AI · Workspace Memory
                </p>
                <h2 className="mt-0.5 text-[15px] font-semibold text-heading">
                  Pending Insights ({candidateList.length})
                </h2>
                <p className="text-xs text-muted-foreground">
                  Review lessons Elephant AI learned from past campaigns before saving them to
                  workspace memory or promoting them into reusable Rain playbooks.
                </p>
              </div>
              <span className="studio-pill font-mono text-[11px]">Human Reviewed</span>
            </div>

            {candidateList.length === 0 ? (
              <EmptyState
                icon={Brain}
                title="No pending insights to review"
                description="Elephant AI suggests workspace lessons here after evaluating campaign results."
                className="py-8"
              />
            ) : (
              <div className="space-y-3">
                {candidateList.map((cand) => {
                  const traceIds = parseStringArray(cand.trace_event_ids_json);
                  const stateDot =
                    cand.state === 'approved' || cand.state === 'promoted'
                      ? 'var(--studio-green)'
                      : cand.state === 'rejected'
                        ? 'var(--studio-red)'
                        : cand.state === 'superseded'
                          ? 'var(--studio-gray)'
                          : 'var(--studio-amber)';
                  return (
                    <article
                      key={cand.id}
                      className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/35 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-[13.5px] font-semibold text-heading">{cand.title}</h3>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            <span>Kind: {cand.kind}</span>
                            <span>·</span>
                            <span>Scope: {cand.applicability}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-foreground">
                              <span
                                className="studio-pill-dot"
                                style={{ background: 'var(--studio-orange)' }}
                                aria-hidden="true"
                              />
                              Suggested by {cand.created_by}
                            </span>
                          </p>
                        </div>
                        <span className="studio-pill font-mono text-[11px]">
                          <span
                            className="studio-pill-dot"
                            style={{ background: stateDot }}
                            aria-hidden="true"
                          />
                          {cand.state}
                        </span>
                      </div>

                      <p className="whitespace-pre-wrap rounded-[6px] border border-border bg-card p-3 text-xs leading-relaxed text-foreground">
                        {cand.body_markdown}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-muted-foreground">Supporting activity:</span>
                        {traceIds.map((evId) => (
                          <code
                            key={evId}
                            className="rounded-[5px] border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px]"
                          >
                            {evId}
                          </code>
                        ))}
                        {cand.evaluator_evidence_score !== null &&
                        cand.evaluator_evidence_score !== undefined ? (
                          <span className="studio-pill font-mono text-[10.5px]">
                            Evidence {Math.round(cand.evaluator_evidence_score * 100)}%
                          </span>
                        ) : null}
                      </div>

                      {cand.state === 'candidate' ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                          <Input
                            aria-label={`Review reason for ${cand.title}`}
                            placeholder="Review note..."
                            value={reviewReasons[cand.id] ?? ''}
                            onChange={(e) =>
                              setReviewReasons((prev) => ({ ...prev, [cand.id]: e.target.value }))
                            }
                            className="h-8 max-w-xs rounded-[6px] text-xs"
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
                            className="h-8 max-w-[210px] rounded-[6px] font-mono text-xs"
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
                            aria-label={`Playbook slug for ${cand.title}`}
                            placeholder="rain-playbook-slug"
                            value={promoteSlugs[cand.id] ?? ''}
                            onChange={(e) =>
                              setPromoteSlugs((prev) => ({ ...prev, [cand.id]: e.target.value }))
                            }
                            className="h-8 max-w-xs rounded-[6px] text-xs"
                          />
                          <Button
                            size="sm"
                            variant="primary"
                            loading={promoteCandidate.isPending}
                            onClick={() => void handlePromoteMemory(cand.id, cand.title)}
                          >
                            <Sparkles aria-hidden="true" />
                            Promote to Rain Playbook
                          </Button>
                        </div>
                      ) : null}

                      {cand.promoted_skill_id ? (
                        <p className="text-xs font-medium text-success-text">
                          Saved as Rain Playbook{' '}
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
              <div className="space-y-2 rounded-[8px] border border-success-text/25 bg-success-soft/55 p-4 text-xs">
                <p className="inline-flex items-center gap-1.5 font-semibold text-success-text">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  Saved Rain Playbook: {lastPromoted.cached_skill.skill_id}@
                  {lastPromoted.cached_skill.version}
                </p>
                <p className="font-mono text-muted-foreground">
                  SHA-256: {lastPromoted.promoted.sha256} · Redacted categories:{' '}
                  {lastPromoted.promoted.redacted_categories.join(', ') || 'none'}
                </p>
                <pre className="max-h-44 overflow-auto rounded-[6px] border border-border bg-card p-3 font-mono text-[11px] text-foreground">
                  {lastPromoted.promoted.skill_markdown}
                </pre>
              </div>
            ) : null}
          </section>

          <section className="studio-panel space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-heading">
                Approved Workspace Memories ({approvedList.length})
              </h2>
              <span className="studio-pill font-mono text-[11px]">
                <span
                  className="studio-pill-dot"
                  style={{ background: 'var(--studio-green)' }}
                  aria-hidden="true"
                />
                Active
              </span>
            </div>
            {approvedList.length === 0 ? (
              <p className="text-xs text-muted-foreground">No approved memories active yet.</p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {approvedList.map((mem) => (
                  <li
                    key={mem.id}
                    className="rounded-[8px] border border-border bg-surface-subtle/35 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="studio-pill font-mono text-[10.5px]">{mem.kind}</span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {Math.round(mem.confidence * 100)}% conf
                      </span>
                    </div>
                    <p className="mt-2 text-foreground">{mem.content}</p>
                    <p className="mt-1.5 font-mono text-[10.5px] text-muted-foreground">
                      Ref: {mem.source_ref} · Expires{' '}
                      <time dateTime={mem.expires_at} title={mem.expires_at}>
                        {formatShortDate(mem.expires_at)}
                      </time>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabsContent>

        {/* Tab 4: Audit Verification, ROI & API Keys */}
        <TabsContent value="audit" className="space-y-5">
          {analyticsForbidden ? (
            <div
              role="status"
              className="rounded-[8px] border border-warning-text/30 bg-warning-soft p-4 text-xs text-warning-text"
            >
              Analytics and Audit endpoints require the <code>gtm.analytics</code> section. Ask an
              admin to grant access.
            </div>
          ) : (
            <>
              {/* Verified Performance Ledger */}
              <section className="studio-panel overflow-hidden">
                <div className="studio-panel-h">
                  <div>
                    <h2 className="text-[13.5px] font-semibold text-heading">
                      Verified Performance Ledger
                    </h2>
                    <p className="text-[11.5px] text-muted-foreground">
                      Dry-run previews are tracked separately and never mixed into live outreach
                      conversion metrics.
                    </p>
                  </div>
                  <span className="studio-pill">
                    <span
                      className="studio-pill-dot"
                      style={{ background: 'var(--studio-green)' }}
                      aria-hidden="true"
                    />
                    Real Metrics Only
                  </span>
                </div>

                <div className="grid grid-cols-1 divide-y divide-divider sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
                  <div className="studio-stat">
                    <span className="studio-stat-k">Real Verified Sends</span>
                    <span className="studio-stat-v">
                      {analytics.data?.exec_roi.real_sends ?? 0}
                    </span>
                    <span className="studio-stat-d">Live audited deliveries</span>
                  </div>
                  <div className="studio-stat">
                    <span className="studio-stat-k">Dry-run Previews</span>
                    <span className="studio-stat-v text-muted-foreground">
                      {analytics.data?.exec_roi.simulated_sends ?? 0}
                    </span>
                    <span className="studio-stat-d">Isolated from live KPIs</span>
                  </div>
                  <div className="studio-stat">
                    <span className="studio-stat-k">Real Meetings Booked</span>
                    <span className="studio-stat-v">
                      {analytics.data?.exec_roi.real_meetings_booked ?? 0}
                    </span>
                    <span className="studio-stat-d">Confirmed buyer calls</span>
                  </div>
                  <div className="studio-stat">
                    <span className="studio-stat-k">Real Positive Reply Rate</span>
                    <span className="studio-stat-v">
                      {((analytics.data?.exec_roi.real_positive_reply_rate ?? 0) * 100).toFixed(1)}%
                    </span>
                    <span className="studio-stat-d">Verified buyer responses</span>
                  </div>
                </div>
              </section>

              <RoiCalculator overview={analytics.data} />
            </>
          )}

          {/* AI Suggestions & Workspace API Keys */}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="studio-panel overflow-hidden">
              <div className="studio-panel-h">
                <h2 className="text-[13.5px] font-semibold text-heading">
                  Elephant AI Suggestions ({proposalList.length})
                </h2>
                <span className="studio-pill font-mono text-[10.5px]">Queue</span>
              </div>
              <div className="studio-panel-b">
                {proposalList.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No pending suggestions.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {proposalList.map((prop) => (
                      <li
                        key={prop.id}
                        className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/35 p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-heading">{prop.title}</span>
                          <span className="studio-pill font-mono text-[10.5px]">{prop.status}</span>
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
                                  .then(() => toast.success({ title: 'Suggestion approved' }))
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
                                  .then(() => toast.success({ title: 'Suggestion dismissed' }))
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
              </div>
            </section>

            <section className="studio-panel overflow-hidden">
              <div className="studio-panel-h">
                <h2 className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-heading">
                  <KeyRound className="size-4 text-primary" aria-hidden="true" />
                  Workspace API Keys
                </h2>
                <span className="studio-pill font-mono text-[10.5px]">Least Privilege</span>
              </div>
              <div className="studio-panel-b space-y-3.5">
                <div className="flex gap-2">
                  <Input
                    aria-label="MCP API key name"
                    placeholder="Key label (e.g. IDE Copilot)"
                    value={mcpKeyName}
                    onChange={(e) => setMcpKeyName(e.target.value)}
                    className="h-9 text-xs"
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
                    className="rounded-[8px] border border-warning-text/30 bg-warning-soft p-3 text-xs text-warning-text"
                  >
                    <p className="font-semibold">Copy key now (shown once):</p>
                    <code className="mt-1 block break-all font-mono">{createdMcpKey.raw_api_key}</code>
                  </div>
                ) : null}
                <ul className="space-y-2">
                  {mcpKeyList.map((k) => (
                    <li
                      key={k.id}
                      className="flex items-center justify-between gap-2 rounded-[8px] border border-border bg-surface-subtle/35 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-heading">{k.name}</p>
                        <p
                          title={k.revoked_at ?? k.created_at}
                          className="font-mono text-[10.5px] text-muted-foreground"
                        >
                          {k.revoked_at
                            ? `Revoked ${formatHumanTimestamp(k.revoked_at)}`
                            : `Active · ${formatHumanTimestamp(k.created_at)}`}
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
                        <span className="studio-pill font-mono text-[10.5px] text-danger">
                          <span
                            className="studio-pill-dot"
                            style={{ background: 'var(--studio-red)' }}
                            aria-hidden="true"
                          />
                          Revoked
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          </div>

          {/* Tamper-Evident Audit Verification */}
          {!analyticsForbidden ? (
            <section className="studio-panel overflow-hidden">
              <div className="studio-panel-h">
                <div>
                  <h2 className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-heading">
                    <Lock className="size-4 text-primary" aria-hidden="true" />
                    Audit Log Verification ({auditLog.data?.length ?? 0})
                  </h2>
                  <p className="text-[11.5px] text-muted-foreground">
                    Tamper-evident SHA-256 history covering draft approvals, company merges, memory
                    reviews, and Rain playbook updates.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={verifyAudit.isPending}
                  onClick={() => void handleVerifyAudit()}
                >
                  <ShieldCheck aria-hidden="true" />
                  Verify Audit Chain
                </Button>
              </div>

              <div className="space-y-3 p-4">
                {auditVerification ? (
                  <div
                    role="status"
                    className={`rounded-[8px] border px-4 py-3 text-xs ${
                      auditVerification.verified
                        ? 'border-success-text/30 bg-success-soft text-success-text'
                        : 'border-danger/40 bg-danger-soft text-danger'
                    }`}
                  >
                    <strong>
                      {auditVerification.verified
                        ? 'Audit Chain Verified'
                        : 'Audit Mismatch Detected'}
                    </strong>{' '}
                    · {auditVerification.entry_count} entries · head seq #{auditVerification.head_seq}{' '}
                    · head hash{' '}
                    <code className="font-mono">{auditVerification.head_hash.slice(0, 16)}</code>
                  </div>
                ) : null}

                {(auditLog.data ?? []).length > 0 ? (
                  <div className="overflow-x-auto rounded-[8px] border border-border">
                    <table className="studio-tbl">
                      <thead>
                        <tr>
                          <th>Seq</th>
                          <th>Action</th>
                          <th>Actor</th>
                          <th>Target</th>
                          <th>Entry Hash</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(auditLog.data ?? []).slice(0, 20).map((entry) => (
                          <tr key={entry.id}>
                            <td className="font-mono tabular-nums text-muted-foreground">
                              #{entry.seq}
                            </td>
                            <td className="font-medium text-heading">{entry.action}</td>
                            <td className="font-mono text-[11.5px] text-muted-foreground">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className="studio-pill-dot"
                                  style={{ background: 'var(--studio-orange)' }}
                                  aria-hidden="true"
                                />
                                {entry.actor_id}
                              </span>
                            </td>
                            <td className="font-mono text-[11.5px] text-muted-foreground">
                              {entry.target_type}:{entry.target_id}
                            </td>
                            <td className="font-mono text-[11.5px] text-muted-foreground">
                              {entry.entry_hash.slice(0, 14)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}
        </TabsContent>

        {/* Tab 5: Rain Advisory Council */}
        <TabsContent value="council" className="space-y-5">
          {/* Convene Council Form */}
          <section
            aria-label="Rain Advisory Council Studio"
            className="studio-panel overflow-hidden"
          >
            <div className="studio-panel-h">
              <div>
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                  <Scale className="size-3.5 text-primary" aria-hidden="true" />
                  Rain Advisory Council · 12 Domain Advisors
                </p>
                <h2 className="mt-0.5 text-[14.5px] font-semibold text-heading">
                  Multi-Persona Anti-Groupthink Deliberation
                </h2>
                <p className="text-[11.5px] text-muted-foreground">
                  Stress-test pricing, positioning, enterprise deals, and rollout architecture with
                  polarity-paired Rain advisors, a mandatory Designated Dissenter, and 5-check
                  groupthink enforcement.
                </p>
              </div>
              <span className="studio-pill font-mono text-[11px]">
                <span
                  className="studio-pill-dot"
                  style={{ background: 'var(--studio-green)' }}
                  aria-hidden="true"
                />
                {councilPersonaDirectory.length || 12} Advisors Ready
              </span>
            </div>

            <form
              onSubmit={(e) => void handleDeliberateCouncil(e)}
              className="studio-panel-b space-y-5"
            >
              {/* Mode Selector */}
              <div className="space-y-2">
                <span className="block font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                  Deliberation Protocol
                </span>
                <div
                  className="grid gap-2.5 sm:grid-cols-3"
                  role="group"
                  aria-label="Deliberation mode"
                >
                  {COUNCIL_MODE_OPTIONS.map((opt) => {
                    const selected = councilMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCouncilMode(opt.id)}
                        className={`rounded-[8px] border p-3 text-left transition-colors ${
                          selected
                            ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/15'
                            : 'border-border bg-card text-foreground hover:border-border-strong hover:bg-surface-subtle/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-heading">{opt.label}</p>
                          {selected ? (
                            <span
                              className="studio-pill-dot"
                              style={{ background: 'var(--primary)' }}
                              aria-hidden="true"
                            />
                          ) : null}
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">{opt.detail}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Domain Triad Selector */}
              <div className="space-y-2">
                <span className="block font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                  Domain Triad (Polarity Pair + Designated Dissenter)
                </span>
                <div
                  className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3"
                  role="group"
                  aria-label="Domain triad selector"
                >
                  <button
                    type="button"
                    onClick={() => setCouncilTriad('auto')}
                    className={`rounded-[8px] border p-3 text-left transition-colors ${
                      councilTriad === 'auto'
                        ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/15'
                        : 'border-border bg-card hover:border-border-strong hover:bg-surface-subtle/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-heading">Auto-Select Triad</span>
                      <span className="studio-pill font-mono text-[10px]">Smart Route</span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Matches your question automatically to the strongest polarity triad and
                      dissenter seat.
                    </p>
                  </button>
                  {councilTriads.map((triad) => {
                    const selected = councilTriad === triad.id;
                    return (
                      <button
                        key={triad.id}
                        type="button"
                        onClick={() => setCouncilTriad(triad.id)}
                        className={`rounded-[8px] border p-3 text-left transition-colors ${
                          selected
                            ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/15'
                            : 'border-border bg-card hover:border-border-strong hover:bg-surface-subtle/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-heading">{triad.label}</span>
                          <span className="font-mono text-[10px] font-medium text-primary">
                            1.5x Lead
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {triad.polarity_tension}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Starter Question Chips */}
              <div
                className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-border bg-surface-subtle/45 px-3 py-2"
                role="group"
                aria-label="Council starter questions"
              >
                <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                  Quick Prompts:
                </span>
                {COUNCIL_QUESTION_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-[11.5px]"
                    onClick={() => {
                      setCouncilQuestion(preset.question);
                      setCouncilTriad(preset.triad);
                    }}
                  >
                    <Sparkles className="size-3 text-primary" aria-hidden="true" />
                    {preset.label}
                  </Button>
                ))}
              </div>

              {/* Question + Optional Context */}
              <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                <div>
                  <Label htmlFor="council-question">Strategic Question for Deliberation</Label>
                  <textarea
                    id="council-question"
                    rows={3}
                    value={councilQuestion}
                    onChange={(e) => setCouncilQuestion(e.target.value)}
                    placeholder="What high-stakes GTM, pricing, positioning, or enterprise deal decision should the council pressure-test?"
                    className="mt-1 w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 text-[13px] text-foreground transition-colors focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="council-context">Extra Constraints (Optional)</Label>
                  <textarea
                    id="council-context"
                    rows={3}
                    value={councilContext}
                    onChange={(e) => setCouncilContext(e.target.value)}
                    placeholder="Current ACV, pipeline volume, target segment, or timeline constraints..."
                    className="mt-1 w-full rounded-[8px] border border-border-strong bg-surface-subtle/30 p-3 text-xs text-foreground transition-colors focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3.5">
                <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={councilUseBrandContext}
                    onChange={(e) => setCouncilUseBrandContext(e.target.checked)}
                    className="accent-primary"
                  />
                  Ground advisors with workspace Brand Context (ICP, proof points, objections)
                </label>

                <Button
                  type="submit"
                  size="sm"
                  loading={deliberateCouncil.isPending}
                  disabled={councilQuestion.trim().length < 5 || deliberateCouncil.isPending}
                >
                  <Users className="size-4" aria-hidden="true" />
                  Convene Advisory Council
                </Button>
              </div>
            </form>
          </section>

          {/* Live Council Verdict Panel */}
          {activeCouncilRun ? (
            <div className="space-y-5">
              {/* Verdict Summary & Weighted Vote */}
              <section aria-label="Council Verdict" className="studio-panel overflow-hidden">
                <div className="studio-panel-h flex-wrap items-start gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="studio-pill font-mono text-[10.5px]">
                        <span
                          className="studio-pill-dot"
                          style={{
                            background: activeCouncilRun.consensus_reached
                              ? 'var(--studio-green)'
                              : 'var(--studio-amber)',
                          }}
                          aria-hidden="true"
                        />
                        {activeCouncilRun.consensus_reached
                          ? 'Supermajority Reached (>=67%)'
                          : 'Split Decision: Founder Call'}
                      </span>
                      <span className="studio-pill font-mono text-[10.5px]">
                        {activeCouncilRun.triad_label}
                      </span>
                      <span className="studio-pill font-mono text-[10.5px] uppercase">
                        {activeCouncilRun.mode}
                      </span>
                      <span className="studio-pill font-mono text-[10.5px]">
                        {activeCouncilRun.synthesis_source === 'workers_ai'
                          ? 'Edge AI Synthesis'
                          : 'Structured Council Engine'}
                      </span>
                    </div>
                    <h3 className="text-[15px] font-semibold text-heading">
                      {activeCouncilRun.verdict_headline}
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {activeCouncilRun.verdict_summary}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {activeCouncilRun.id} · {formatHumanTimestamp(activeCouncilRun.created_at)}
                  </span>
                </div>

                <div className="studio-panel-b space-y-5">
                  {/* Weighted Tie-Breaker Distribution */}
                  <div className="overflow-hidden rounded-[8px] border border-border bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-divider bg-surface-side/50 px-3.5 py-2 text-xs">
                      <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Weighted Tie-Breaker (1.5x Domain Lead:{' '}
                        {activeCouncilRun.weighting_breakdown.domain_expert_name})
                      </span>
                      <span className="font-mono text-[11px] text-heading">
                        Leading: {activeCouncilRun.weighting_breakdown.leading_stance} (
                        {Math.round(activeCouncilRun.weighting_breakdown.leading_share * 100)}% of{' '}
                        {activeCouncilRun.weighting_breakdown.total_weight} weight)
                      </span>
                    </div>
                    <div className="grid divide-y divide-divider sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                      <div className="px-3.5 py-2.5">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground">
                          <span
                            className="studio-pill-dot"
                            style={{ background: 'var(--studio-green)' }}
                            aria-hidden="true"
                          />
                          Support Weight
                        </span>
                        <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-heading">
                          {activeCouncilRun.weighting_breakdown.support_weight}
                        </p>
                      </div>
                      <div className="px-3.5 py-2.5">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground">
                          <span
                            className="studio-pill-dot"
                            style={{ background: 'var(--studio-amber)' }}
                            aria-hidden="true"
                          />
                          Conditional Weight
                        </span>
                        <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-heading">
                          {activeCouncilRun.weighting_breakdown.conditional_weight}
                        </p>
                      </div>
                      <div className="px-3.5 py-2.5">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.05em] text-muted-foreground">
                          <span
                            className="studio-pill-dot"
                            style={{ background: 'var(--studio-red)' }}
                            aria-hidden="true"
                          />
                          Challenge Weight
                        </span>
                        <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-heading">
                          {activeCouncilRun.weighting_breakdown.challenge_weight}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Epistemic Diversity Scorecard + 5-Check Enforcement Scan */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/30 p-4 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                          Epistemic Diversity Scorecard
                        </span>
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background:
                                activeCouncilRun.epistemic_scorecard.convergence_risk === 'low'
                                  ? 'var(--studio-green)'
                                  : activeCouncilRun.epistemic_scorecard.convergence_risk ===
                                      'medium'
                                    ? 'var(--studio-amber)'
                                    : 'var(--studio-red)',
                            }}
                            aria-hidden="true"
                          />
                          Convergence Risk: {activeCouncilRun.epistemic_scorecard.convergence_risk}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-xs font-semibold tabular-nums text-heading">
                          Perspective Spread:{' '}
                          {activeCouncilRun.epistemic_scorecard.perspective_spread_1_5} / 5
                        </span>
                        <div className="flex flex-1 gap-1" aria-hidden="true">
                          {[1, 2, 3, 4, 5].map((step) => (
                            <span
                              key={step}
                              className={`h-1.5 flex-1 rounded-full ${
                                step <= activeCouncilRun.epistemic_scorecard.perspective_spread_1_5
                                  ? 'bg-primary'
                                  : 'bg-divider'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          Object.entries(activeCouncilRun.epistemic_scorecard.evidence_mix) as Array<
                            [CouncilEvidenceType, number]
                          >
                        ).map(([evType, pct]) => (
                          <span key={evType} className="studio-pill font-mono text-[10.5px]">
                            {evType}: {pct}%
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {activeCouncilRun.epistemic_scorecard.convergence_reason}
                      </p>
                    </div>

                    <div className="space-y-3 rounded-[8px] border border-border bg-surface-subtle/30 p-4 text-xs">
                      <span className="block font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        5-Check Anti-Groupthink Enforcement Scan
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background: activeCouncilRun.enforcement_scan.dissent_quota_passed
                                ? 'var(--studio-green)'
                                : 'var(--studio-amber)',
                            }}
                            aria-hidden="true"
                          />
                          Dissent Count: {activeCouncilRun.enforcement_scan.dissent_count}
                        </span>
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background: activeCouncilRun.enforcement_scan.novelty_passed
                                ? 'var(--studio-green)'
                                : 'var(--studio-amber)',
                            }}
                            aria-hidden="true"
                          />
                          Novelty Gate:{' '}
                          {activeCouncilRun.enforcement_scan.novelty_passed ? 'Passed' : 'Retry'}
                        </span>
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background: activeCouncilRun.enforcement_scan
                                .premature_consensus_triggered
                                ? 'var(--studio-amber)'
                                : 'var(--studio-green)',
                            }}
                            aria-hidden="true"
                          />
                          Consensus Check:{' '}
                          {activeCouncilRun.enforcement_scan.premature_consensus_triggered
                            ? 'Counterfactual Injected'
                            : 'Balanced'}
                        </span>
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background: activeCouncilRun.enforcement_scan
                                .evidence_monoculture_flag
                                ? 'var(--studio-amber)'
                                : 'var(--studio-green)',
                            }}
                            aria-hidden="true"
                          />
                          Evidence Mix:{' '}
                          {activeCouncilRun.enforcement_scan.evidence_monoculture_flag
                            ? 'Monoculture Flag'
                            : 'Multi-Modal'}
                        </span>
                        <span className="studio-pill font-mono text-[10.5px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background: activeCouncilRun.enforcement_scan.anti_recursion_ok
                                ? 'var(--studio-green)'
                                : 'var(--studio-red)',
                            }}
                            aria-hidden="true"
                          />
                          Anti-Recursion:{' '}
                          {activeCouncilRun.enforcement_scan.anti_recursion_ok
                            ? 'Bounded'
                            : 'Capped'}
                        </span>
                      </div>
                      {activeCouncilRun.enforcement_scan.forced_counterfactual ? (
                        <div className="rounded-[6px] border border-warning-text/30 bg-warning-soft/50 p-3 text-[11px] text-warning-text">
                          <strong className="font-semibold">Forced Counterfactual:</strong>{' '}
                          {activeCouncilRun.enforcement_scan.forced_counterfactual}
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          All 5 deliberation guardrails passed with natural orthogonal disagreement.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Unresolved Questions & Next Steps */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/30 p-4 text-xs">
                      <h4 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Unresolved Questions (Verify First)
                      </h4>
                      <ul className="list-disc space-y-1.5 pl-4 text-foreground">
                        {activeCouncilRun.unresolved_questions.map((q, idx) => (
                          <li key={`uq-${idx}`}>{q}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/30 p-4 text-xs">
                      <h4 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Recommended Next Steps
                      </h4>
                      <ol className="list-decimal space-y-1.5 pl-4 text-foreground">
                        {activeCouncilRun.recommended_next_steps.map((step, idx) => (
                          <li key={`ns-${idx}`}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  </div>

                  {/* Minority Report */}
                  <div className="space-y-2 rounded-[8px] border border-warning-text/30 bg-warning-soft/45 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-warning-text">
                        <AlertTriangle className="size-3.5" aria-hidden="true" />
                        Minority Report · {activeCouncilRun.minority_report.author_name}
                      </span>
                      <span className="studio-pill font-mono text-[10.5px] text-warning-text">
                        <span
                          className="studio-pill-dot"
                          style={{ background: 'var(--studio-amber)' }}
                          aria-hidden="true"
                        />
                        Tripwire Active
                      </span>
                    </div>
                    <p className="font-semibold text-heading">
                      {activeCouncilRun.minority_report.headline}
                    </p>
                    <p className="text-foreground">
                      {activeCouncilRun.minority_report.core_objection}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      <strong className="text-heading">Flip Condition:</strong>{' '}
                      {activeCouncilRun.minority_report.flip_condition}
                    </p>
                  </div>

                  {/* Points of Disagreement */}
                  {activeCouncilRun.points_of_disagreement.length > 0 ? (
                    <div className="space-y-2.5">
                      <h4 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Points of Disagreement
                      </h4>
                      <div className="grid gap-3 lg:grid-cols-2">
                        {activeCouncilRun.points_of_disagreement.map((pt, idx) => (
                          <article
                            key={`dis-${idx}`}
                            className="space-y-2 rounded-[8px] border border-border bg-surface-subtle/30 p-3.5 text-xs"
                          >
                            <p className="font-semibold text-heading">{pt.topic}</p>
                            <p className="text-foreground">
                              <span className="font-mono text-[11px] font-medium text-primary">
                                Side A:{' '}
                              </span>
                              {pt.side_a}
                            </p>
                            <p className="text-foreground">
                              <span className="font-mono text-[11px] font-medium text-muted-foreground">
                                Side B:{' '}
                              </span>
                              {pt.side_b}
                            </p>
                            <p className="border-t border-divider pt-2 text-[11px] text-muted-foreground">
                              <strong className="text-heading">Trade-off:</strong>{' '}
                              {pt.underlying_tradeoff} ·{' '}
                              <strong className="text-heading">Settling Evidence:</strong>{' '}
                              {pt.settling_evidence}
                            </p>
                          </article>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Collapsible Member Positions */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                        Seated Advisor Positions ({activeCouncilRun.member_positions.length})
                      </h4>
                      <span className="text-[11px] text-muted-foreground">
                        Expand any advisor to inspect Step 1 restatement, Round 1 thesis, and Round
                        2 cross-examination
                      </span>
                    </div>
                    <div className="space-y-2">
                      {activeCouncilRun.member_positions.map((pos) => {
                        const isOpen = Boolean(expandedCouncilPersonas[pos.persona_id]);
                        const restatement = activeCouncilRun.problem_restatements.find(
                          (r) => r.persona_id === pos.persona_id,
                        );
                        return (
                          <article
                            key={pos.persona_id}
                            className="rounded-[8px] border border-border bg-surface-subtle/30 p-3.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedCouncilPersonas((prev) => ({
                                  ...prev,
                                  [pos.persona_id]: !prev[pos.persona_id],
                                }))
                              }
                              aria-expanded={isOpen}
                              className="flex w-full items-start justify-between gap-3 text-left"
                            >
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-heading">
                                    {pos.persona_name}
                                  </span>
                                  <span className="studio-pill font-mono text-[10.5px]">
                                    <span
                                      className="studio-pill-dot"
                                      style={{
                                        background:
                                          pos.final_stance === 'support'
                                            ? 'var(--studio-green)'
                                            : pos.final_stance === 'conditional'
                                              ? 'var(--studio-amber)'
                                              : 'var(--studio-red)',
                                      }}
                                      aria-hidden="true"
                                    />
                                    {pos.final_stance}
                                  </span>
                                  <span className="studio-pill font-mono text-[10.5px]">
                                    {pos.evidence_type}
                                  </span>
                                  {pos.voting_weight > 1 ? (
                                    <span className="studio-pill border-primary/30 bg-primary/[0.06] font-mono text-[10.5px] text-primary">
                                      {pos.voting_weight}x Lead
                                    </span>
                                  ) : null}
                                  {pos.is_designated_dissenter ? (
                                    <span className="studio-pill font-mono text-[10.5px] text-warning-text">
                                      <span
                                        className="studio-pill-dot"
                                        style={{ background: 'var(--studio-amber)' }}
                                        aria-hidden="true"
                                      />
                                      Designated Dissenter
                                    </span>
                                  ) : null}
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                  {pos.role_title}
                                </p>
                                <p className="text-foreground">{pos.final_position}</p>
                              </div>
                              <span className="mt-0.5 shrink-0 text-muted-foreground">
                                {isOpen ? (
                                  <ChevronUp className="size-4" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="size-4" aria-hidden="true" />
                                )}
                              </span>
                            </button>

                            {isOpen ? (
                              <div className="mt-3 space-y-2 border-t border-divider pt-3 text-[11px]">
                                {restatement ? (
                                  <div className="rounded-[6px] border border-border bg-card p-3">
                                    <p className="font-mono text-[10px] font-medium uppercase text-muted-foreground">
                                      Step 1 · Problem Restate Gate ({restatement.word_count} words)
                                    </p>
                                    <p className="mt-1 text-foreground">
                                      {restatement.restatement}
                                    </p>
                                    <p className="mt-1 text-muted-foreground">
                                      {restatement.alternative_framing}
                                    </p>
                                  </div>
                                ) : null}

                                <div className="rounded-[6px] border border-border bg-card p-3">
                                  <p className="font-mono text-[10px] font-medium uppercase text-muted-foreground">
                                    Round 1 · Blind Position ({pos.round1_stance} · confidence{' '}
                                    {pos.round1_confidence})
                                  </p>
                                  <p className="mt-1 text-foreground">{pos.round1_thesis}</p>
                                  <p className="mt-1 text-warning-text">
                                    <strong>Key Risk:</strong> {pos.round1_key_risk}
                                  </p>
                                </div>

                                {pos.round2_rebuttal ? (
                                  <div className="rounded-[6px] border border-border bg-card p-3">
                                    <p className="font-mono text-[10px] font-medium uppercase text-muted-foreground">
                                      Round 2 · Cross-Examination
                                    </p>
                                    <p className="mt-1 text-foreground">
                                      <strong>Rebuttal:</strong> {pos.round2_rebuttal}
                                    </p>
                                    {pos.round2_concession ? (
                                      <p className="mt-1 text-muted-foreground">
                                        <strong>Concession:</strong> {pos.round2_concession}
                                      </p>
                                    ) : null}
                                    {pos.round2_novel_claim ? (
                                      <p className="mt-1 text-heading">
                                        <strong>Novel Verification Test:</strong>{' '}
                                        {pos.round2_novel_claim}
                                      </p>
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <EmptyState
              icon={Scale}
              title="Convene the Rain Advisory Council"
              description="Pick a deliberation mode and domain triad above to stress-test your next strategic decision with 12 specialized Rain advisors."
              className="py-10"
            />
          )}

          {/* Saved Council Deliberation History */}
          {councilRuns.length > 0 ? (
            <section className="studio-panel overflow-hidden">
              <div className="studio-panel-h">
                <h3 className="text-[13.5px] font-semibold text-heading">
                  Recent Council Deliberations ({councilRuns.length})
                </h3>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Persisted with SHA-256 audit logging
                </span>
              </div>
              <div className="studio-panel-b grid gap-2.5 md:grid-cols-2">
                {councilRuns.map((item) => {
                  const isActive = activeCouncilRun?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedCouncilRunId(item.id);
                        setExpandedCouncilPersonas({});
                      }}
                      className={`rounded-[8px] border p-3.5 text-left text-xs transition-colors ${
                        isActive
                          ? 'border-primary bg-primary/[0.06] ring-1 ring-primary/15'
                          : 'border-border bg-card hover:border-border-strong hover:bg-surface-subtle/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {item.triad_label} · {item.mode}
                        </span>
                        <span className="studio-pill font-mono text-[10px]">
                          <span
                            className="studio-pill-dot"
                            style={{
                              background: item.consensus_reached
                                ? 'var(--studio-green)'
                                : 'var(--studio-amber)',
                            }}
                            aria-hidden="true"
                          />
                          {item.consensus_reached ? 'Consensus' : 'Split'}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 font-semibold text-heading">
                        {item.question}
                      </p>
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                        {formatHumanTimestamp(item.created_at)}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
