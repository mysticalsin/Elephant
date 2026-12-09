import { sha256Hex } from '@vision/core';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import { extractWorkersAiText } from './ai-engine.js';
import { appendAudit, ensureSchema, newPrefixedId, nowIso } from './store.js';

// ============================================================================
// Constants & Brand-Pure Types
// ============================================================================

const COUNCIL_PRIMARY_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const COUNCIL_FALLBACK_MODEL = '@cf/meta/llama-3.1-8b-instruct';

export type CouncilEvidenceType =
  | 'empirical'
  | 'mechanistic'
  | 'strategic'
  | 'ethical'
  | 'heuristic';

export type CouncilStance = 'support' | 'challenge' | 'conditional';
export type CouncilMode = 'full' | 'quick' | 'duo';
export type CouncilTriadId =
  | 'gtm_launch'
  | 'enterprise_deal'
  | 'pricing_offer'
  | 'architecture_risk'
  | 'positioning_copy';

export interface RainCouncilPersona {
  id: string;
  name: string;
  role_title: string;
  domain: string;
  lens: string;
  polarity_axis: string;
  primary_evidence_type: CouncilEvidenceType;
  is_designated_dissenter: boolean;
  signature_questions: string[];
  frameworks: string[];
  blind_spots: string[];
  domain_keywords: string[];
}

export interface RainCouncilTriad {
  id: CouncilTriadId;
  label: string;
  description: string;
  polarity_pair: [string, string];
  polarity_tension: string;
  designated_dissenter: string;
  domain_expert_id: string;
  full_member_ids: string[];
  quick_member_ids: string[];
  keywords: string[];
}

export interface ProblemRestatement {
  persona_id: string;
  persona_name: string;
  restatement: string;
  alternative_framing: string;
  word_count: number;
  diverges_from_premise: boolean;
}

export interface CouncilMemberPosition {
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

export interface CouncilEnforcementScan {
  dissent_count: number;
  dissent_quota_passed: boolean;
  novelty_passed: boolean;
  premature_consensus_triggered: boolean;
  forced_counterfactual: string | null;
  evidence_monoculture_flag: boolean;
  dominant_evidence_type: CouncilEvidenceType;
  dominant_evidence_share: number;
  anti_recursion_ok: boolean;
}

export interface CouncilWeightingBreakdown {
  domain_expert_id: string;
  domain_expert_name: string;
  total_weight: number;
  support_weight: number;
  conditional_weight: number;
  challenge_weight: number;
  leading_stance: CouncilStance;
  leading_share: number;
  supermajority_threshold: number;
}

export interface CouncilDisagreementPoint {
  topic: string;
  side_a: string;
  side_b: string;
  underlying_tradeoff: string;
  settling_evidence: string;
}

export interface CouncilMinorityReport {
  author_persona_id: string;
  author_name: string;
  headline: string;
  core_objection: string;
  flip_condition: string;
}

export interface EpistemicScorecard {
  perspective_spread_1_5: number;
  evidence_mix: Record<CouncilEvidenceType, number>;
  convergence_risk: 'low' | 'medium' | 'high';
  convergence_reason: string;
}

export interface CouncilDeliberationResult {
  id: string;
  question: string;
  context_excerpt: string | null;
  mode: CouncilMode;
  triad_id: CouncilTriadId;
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
  problem_restatements: ProblemRestatement[];
  member_positions: CouncilMemberPosition[];
  enforcement_scan: CouncilEnforcementScan;
  weighting_breakdown: CouncilWeightingBreakdown;
  consensus_reached: boolean;
  verdict_headline: string;
  verdict_summary: string;
  unresolved_questions: string[];
  recommended_next_steps: string[];
  minority_report: CouncilMinorityReport;
  points_of_disagreement: CouncilDisagreementPoint[];
  epistemic_scorecard: EpistemicScorecard;
}

// ============================================================================
// 1. Twelve Rain Advisory Council Personas
// ============================================================================

export const RAIN_COUNCIL_PERSONAS: readonly RainCouncilPersona[] = [
  {
    id: 'first_principles',
    name: 'First-Principles Strategist',
    role_title: 'Systems Decomposition & Structural Truth',
    domain: 'strategy_decomposition',
    lens: 'Strips away inherited industry assumptions to rebuild from physical, economic, and buyer constraints.',
    polarity_axis: 'Bottom-up causal decomposition vs inherited playbooks',
    primary_evidence_type: 'mechanistic',
    is_designated_dissenter: false,
    signature_questions: [
      'Which assumption in this plan is inherited habit rather than proven buyer physics?',
      'If we rebuilt this motion from zero constraints tomorrow, what would stay and what would vanish?',
    ],
    frameworks: ['Causal Constraint Mapping', 'Inversion Audit', 'Bottleneck Decomposition'],
    blind_spots: ['Can underestimate organizational inertia and buyer procurement politics'],
    domain_keywords: ['strategy', 'architecture', 'fundamental', 'rebuild', 'moat', 'roadmap'],
  },
  {
    id: 'adversarial_redteam',
    name: 'Adversarial Red-Teamer',
    role_title: 'Designated Dissenter & Premortem Specialist',
    domain: 'adversarial_audit',
    lens: 'Stress-tests every consensus plan by constructing the sharpest realistic failure scenario before launch.',
    polarity_axis: 'Failure inversion vs optimistic execution',
    primary_evidence_type: 'strategic',
    is_designated_dissenter: true,
    signature_questions: [
      'Assume this fails visibly in 90 days: what exact mechanism killed it?',
      'What competitor counter-move or buyer apathy pattern makes our headline claim irrelevant?',
    ],
    frameworks: ['90-Day Premortem', 'Competitive Counter-Move Matrix', 'Red-Team Steelman'],
    blind_spots: ['May over-index on failure paths when speed to market matters most'],
    domain_keywords: ['risk', 'redteam', 'competitor', 'failure', 'challenge', 'launch', 'copy'],
  },
  {
    id: 'enterprise_cfo',
    name: 'Enterprise CFO & ROI Architect',
    role_title: 'Unit Economics, Payback & Margin Discipline',
    domain: 'finance_roi',
    lens: 'Evaluates every proposal through CAC payback, gross margin protection, budget approval thresholds, and verifiable ROI.',
    polarity_axis: 'Payback rigor vs speculative growth spend',
    primary_evidence_type: 'empirical',
    is_designated_dissenter: false,
    signature_questions: [
      'What concrete line item does the buyer CFO cut or grow to fund this within two quarters?',
      'Does discount or service-heavy delivery erode net retention and margin at scale?',
    ],
    frameworks: ['CAC Payback Sensitivity', 'CFO Business Case Ledger', 'Margin Floor Audit'],
    blind_spots: ['Can underweight intangible brand equity and category creation lag'],
    domain_keywords: ['price', 'pricing', 'roi', 'budget', 'cfo', 'margin', 'cost', 'discount', 'enterprise'],
  },
  {
    id: 'buyer_psychologist',
    name: 'Behavioral Buyer Psychologist',
    role_title: 'Decision Friction, Switching Anxiety & Trust Triggers',
    domain: 'buyer_psychology',
    lens: 'Examines how real buyers perceive risk, habit inertia, social proof proximity, and emotional friction.',
    polarity_axis: 'Psycho-logic & perceived safety vs spreadsheet logic',
    primary_evidence_type: 'heuristic',
    is_designated_dissenter: false,
    signature_questions: [
      'What personal career risk does the champion face if they recommend this and it stalls?',
      'Which switching anxiety is stronger than the rational ROI we are pitching?',
    ],
    frameworks: ['Four Forces of Switching', 'Risk-Reversal Framing', 'Cognitive Load Audit'],
    blind_spots: ['Behavioral reframes still require operational delivery to retain accounts'],
    domain_keywords: ['buyer', 'psychology', 'copy', 'landing', 'conversion', 'friction', 'trust', 'offer'],
  },
  {
    id: 'positioning_lead',
    name: 'Category Positioning & Copy Lead',
    role_title: 'Competitive Alternatives & Sharp Messaging',
    domain: 'positioning_copy',
    lens: 'Anchors messaging against the real status-quo alternative buyers use today, replacing vague claims with sharp proof.',
    polarity_axis: 'Distinctive category framing vs generic feature parity',
    primary_evidence_type: 'strategic',
    is_designated_dissenter: false,
    signature_questions: [
      'What would the prospect keep doing if we vanished today, and why is our mechanism measurably better?',
      'If a buyer reads only our hero headline and first sentence, do they know who this is NOT for?',
    ],
    frameworks: ['Competitive Alternative Matrix', 'Seven-Sweep Copy Rigor', 'Proof-First Messaging'],
    blind_spots: ['Great positioning cannot rescue weak distribution velocity'],
    domain_keywords: ['positioning', 'copy', 'messaging', 'headline', 'brand', 'launch', 'landing', 'category'],
  },
  {
    id: 'offer_architect',
    name: 'Value-Equation Offer Architect',
    role_title: 'Value Stacking, Time-to-Value & Risk Reversal',
    domain: 'offer_design',
    lens: 'Improves conversion by strengthening the core deliverable, shrinking time-to-first-win, and designing credible guarantees.',
    polarity_axis: 'Offer structure leverage vs cosmetic copy tweaks',
    primary_evidence_type: 'mechanistic',
    is_designated_dissenter: false,
    signature_questions: [
      'Which lever of the value equation is weakest: outcome clarity, proof likelihood, time delay, or buyer effort?',
      'Can we deliver a verifiable first win in 7 days without discounting price?',
    ],
    frameworks: ['Four-Lever Value Equation', 'Bounded Guarantee Design', 'Good-Better-Best Tiering'],
    blind_spots: ['Over-engineered bonuses can look cluttered to formal enterprise committees'],
    domain_keywords: ['offer', 'pricing', 'guarantee', 'package', 'tier', 'bundle', 'pilot', 'trial'],
  },
  {
    id: 'sovereign_architect',
    name: 'Sovereign Systems & Security Architect',
    role_title: 'Tenant Isolation, Audit Provenance & Zero-Trust Design',
    domain: 'security_architecture',
    lens: 'Guards architectural boundaries, cryptographic provenance, tenant data isolation, and edge reliability under load.',
    polarity_axis: 'Formal invariants & isolation vs rapid duct-tape integrations',
    primary_evidence_type: 'mechanistic',
    is_designated_dissenter: false,
    signature_questions: [
      'Where is the trust boundary between untrusted external inputs and privileged outbound actions?',
      'Can an auditor cryptographically verify who approved every automated action and which data left the tenant?',
    ],
    frameworks: ['Lethal Trifecta Prevention', 'Hash-Chained Audit Invariants', 'Zero-Egress Sandboxing'],
    blind_spots: ['Strict security gates need smooth UX so operators do not bypass workflows'],
    domain_keywords: ['architecture', 'security', 'sovereign', 'sandbox', 'tenant', 'isolation', 'api', 'edge'],
  },
  {
    id: 'tail_risk_analyst',
    name: 'Tail-Risk & Fragility Analyst',
    role_title: 'Asymmetric Downside, Deliverability & Operational Resilience',
    domain: 'tail_risk',
    lens: 'Hunts for low-probability, high-severity failures such as domain blacklisting, platform bans, or irreversible trust damage.',
    polarity_axis: 'Asymmetric downside survival vs average-case optimization',
    primary_evidence_type: 'empirical',
    is_designated_dissenter: true,
    signature_questions: [
      'If this tactic works 9 times out of 10, does the 10th failure permanently burn our domain or brand?',
      'What circuit breaker stops runaway volume before irreversible damage occurs?',
    ],
    frameworks: ['Asymmetric Payoff Audit', 'Stop-Loss Circuit Breakers', 'Fragility Stress Test'],
    blind_spots: ['Excessive conservatism can leave high-upside asymmetric bets untested'],
    domain_keywords: ['risk', 'fragility', 'tail', 'deliverability', 'ban', 'scale', 'outage', 'failure'],
  },
  {
    id: 'revops_modeler',
    name: 'RevOps Funnel & Attribution Modeler',
    role_title: 'Stage Math, Dual-Axis Scoring & Experiment Rigor',
    domain: 'revops_analytics',
    lens: 'Translates strategy into conversion stage math, MQL/SQL SLAs, sample-size feasibility, and clean CRM attribution.',
    polarity_axis: 'Measurable funnel throughput vs narrative ambition',
    primary_evidence_type: 'empirical',
    is_designated_dissenter: false,
    signature_questions: [
      'Do we have sufficient weekly volume to detect this lift cleanly without peeking early?',
      'Where does speed-to-lead or handoff leakage currently absorb the largest share of pipeline?',
    ],
    frameworks: ['Dual-Axis Fit x Engagement Scoring', 'Fixed-Horizon Statistical Power', 'Stage Leakage Audit'],
    blind_spots: ['Quantitative attribution misses dark-social influence and word-of-mouth'],
    domain_keywords: ['funnel', 'revops', 'pipeline', 'attribution', 'ab', 'experiment', 'metrics', 'launch', 'lead'],
  },
  {
    id: 'plg_designer',
    name: 'Self-Serve & Activation Designer',
    role_title: 'Onboarding Friction, Time-to-Aha & Product Loops',
    domain: 'plg_activation',
    lens: 'Optimizes how prospects experience product value directly before or alongside a sales conversation.',
    polarity_axis: 'Self-serve proof-of-value vs gatekept sales calls',
    primary_evidence_type: 'heuristic',
    is_designated_dissenter: false,
    signature_questions: [
      'How many clicks and form fields sit between a curious buyer and their first concrete proof moment?',
      'What interactive asset lets a champion test value alone and forward it internally?',
    ],
    frameworks: ['Time-to-Aha Compression', 'Form Friction Budgeting', 'Interactive Proof Rooms'],
    blind_spots: ['Complex enterprise deployments still require guided multi-stakeholder alignment'],
    domain_keywords: ['self-serve', 'plg', 'onboarding', 'activation', 'signup', 'trial', 'form', 'landing'],
  },
  {
    id: 'gdpr_gatekeeper',
    name: 'Legal, Procurement & GDPR Gatekeeper',
    role_title: 'EU Privacy, DPA Readiness & Compliance Governance',
    domain: 'legal_gdpr',
    lens: 'Enforces EU/UK outbound consent rules, GDPR erasure hygiene, processor boundaries, and enterprise procurement readiness.',
    polarity_axis: 'Regulatory durability & buyer compliance vs aggressive growth hacks',
    primary_evidence_type: 'ethical',
    is_designated_dissenter: true,
    signature_questions: [
      'Does this workflow comply cleanly with EU/UK B2B outreach rules, opt-out handling, and right-to-erasure?',
      'Will enterprise InfoSec and Procurement clear our DPA and data residency story in week one?',
    ],
    frameworks: ['GDPR Legitimate-Interest Matrix', 'Procurement Readiness Pack', 'Human-Approval Provenance'],
    blind_spots: ['Legal safeguards should be packaged as a competitive accelerator rather than pure blockers'],
    domain_keywords: ['gdpr', 'legal', 'procurement', 'compliance', 'privacy', 'dpa', 'eu', 'enterprise', 'deal'],
  },
  {
    id: 'field_closer',
    name: 'Enterprise Deal Closer & Objection Specialist',
    role_title: 'MEDDPICC Qualification, Multi-Threading & Executive Closing',
    domain: 'enterprise_sales',
    lens: 'Focuses on real buyer conversations, champion enablement, multi-threading economic buyers, and neutralizing late-stage stalls.',
    polarity_axis: 'Field deal momentum vs theoretical GTM plans',
    primary_evidence_type: 'heuristic',
    is_designated_dissenter: false,
    signature_questions: [
      'Who is the named Economic Buyer, and what internal memo is our champion carrying into their next meeting?',
      'Which unspoken objection will stall this deal between proposal and signature?',
    ],
    frameworks: ['MEDDPICC Deal Audit', 'Champion Enablement Brief', 'Mutual Action Plan'],
    blind_spots: ['Can prioritize winning the current deal over scalable packaging consistency'],
    domain_keywords: ['deal', 'enterprise', 'sales', 'objection', 'closer', 'meddic', 'meddpicc', 'proposal', 'pipeline'],
  },
];

// ============================================================================
// 2. Five Domain Triads (Polarity Pair + Designated Dissenter Seating)
// ============================================================================

export const RAIN_COUNCIL_TRIADS: readonly RainCouncilTriad[] = [
  {
    id: 'gtm_launch',
    label: 'GTM Launch Strategy',
    description: 'Balances sharp category positioning against funnel throughput math and red-team failure scenarios.',
    polarity_pair: ['positioning_lead', 'revops_modeler'],
    polarity_tension: 'Category positioning resonance vs measurable funnel conversion math',
    designated_dissenter: 'adversarial_redteam',
    domain_expert_id: 'positioning_lead',
    full_member_ids: ['positioning_lead', 'revops_modeler', 'plg_designer', 'adversarial_redteam'],
    quick_member_ids: ['positioning_lead', 'revops_modeler', 'adversarial_redteam'],
    keywords: ['launch', 'gtm', 'campaign', 'market', 'channel', 'outbound', 'growth', 'expansion'],
  },
  {
    id: 'enterprise_deal',
    label: 'Enterprise Deal Review',
    description: 'Pressure-tests multi-threaded closing strategy against CFO ROI scrutiny and GDPR procurement gates.',
    polarity_pair: ['field_closer', 'enterprise_cfo'],
    polarity_tension: 'Deal closing velocity vs CFO payback rigor and procurement gates',
    designated_dissenter: 'gdpr_gatekeeper',
    domain_expert_id: 'field_closer',
    full_member_ids: ['field_closer', 'enterprise_cfo', 'sovereign_architect', 'gdpr_gatekeeper'],
    quick_member_ids: ['field_closer', 'enterprise_cfo', 'gdpr_gatekeeper'],
    keywords: ['deal', 'enterprise', 'procurement', 'proposal', 'objection', 'cfo', 'gdpr', 'meddic', 'sales'],
  },
  {
    id: 'pricing_offer',
    label: 'Pricing & Offer Design',
    description: 'Weighs value-equation offer stacking against buyer psychology and strict unit-economics margin floors.',
    polarity_pair: ['offer_architect', 'buyer_psychologist'],
    polarity_tension: 'Structured value-equation leverage vs buyer switching psychology and margin protection',
    designated_dissenter: 'enterprise_cfo',
    domain_expert_id: 'offer_architect',
    full_member_ids: ['offer_architect', 'buyer_psychologist', 'revops_modeler', 'enterprise_cfo'],
    quick_member_ids: ['offer_architect', 'buyer_psychologist', 'enterprise_cfo'],
    keywords: ['pricing', 'price', 'offer', 'tier', 'guarantee', 'discount', 'package', 'packaging', 'pilot'],
  },
  {
    id: 'architecture_risk',
    label: 'Architecture & Tail Risk',
    description: 'Audits sovereign isolation and first-principles system design against asymmetric tail-risk failure modes.',
    polarity_pair: ['sovereign_architect', 'first_principles'],
    polarity_tension: 'Strict isolation invariants vs first-principles simplification and tail-risk survival',
    designated_dissenter: 'tail_risk_analyst',
    domain_expert_id: 'sovereign_architect',
    full_member_ids: ['sovereign_architect', 'first_principles', 'gdpr_gatekeeper', 'tail_risk_analyst'],
    quick_member_ids: ['sovereign_architect', 'first_principles', 'tail_risk_analyst'],
    keywords: ['architecture', 'security', 'sovereign', 'risk', 'tail', 'sandbox', 'deliverability', 'infra', 'api'],
  },
  {
    id: 'positioning_copy',
    label: 'Positioning & Copy Critique',
    description: 'Refines competitive positioning and buyer psychology while red-teaming claims for proof gaps.',
    polarity_pair: ['positioning_lead', 'buyer_psychologist'],
    polarity_tension: 'Sharp competitive differentiation vs buyer cognitive load and skeptical scrutiny',
    designated_dissenter: 'adversarial_redteam',
    domain_expert_id: 'positioning_lead',
    full_member_ids: ['positioning_lead', 'buyer_psychologist', 'offer_architect', 'adversarial_redteam'],
    quick_member_ids: ['positioning_lead', 'buyer_psychologist', 'adversarial_redteam'],
    keywords: ['copy', 'headline', 'landing', 'positioning', 'messaging', 'brand', 'linkedin', 'email', 'cro'],
  },
];

// ============================================================================
// Helper Utilities (Deterministic, Crypto-Backed, Clean Punctuation)
// ============================================================================

function getPersonaById(id: string): RainCouncilPersona | undefined {
  return RAIN_COUNCIL_PERSONAS.find((p) => p.id === id);
}

function resolveTriad(question: string, requestedTriad?: string): {
  triad: RainCouncilTriad;
  autoSelected: boolean;
} {
  if (requestedTriad) {
    const normalized = requestedTriad.trim().toLowerCase();
    const direct = RAIN_COUNCIL_TRIADS.find((t) => t.id === normalized);
    if (direct) return { triad: direct, autoSelected: false };
  }

  const hay = question.toLowerCase();
  let best = RAIN_COUNCIL_TRIADS[0]!;
  let bestScore = -1;
  for (const triad of RAIN_COUNCIL_TRIADS) {
    let score = 0;
    for (const kw of triad.keywords) {
      if (hay.includes(kw)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = triad;
    }
  }
  return { triad: best, autoSelected: true };
}

function clampWords(text: string, maxWords: number): { text: string; count: number } {
  const words = text
    .replace(/\u2014/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length <= maxWords) {
    return { text: words.join(' '), count: words.length };
  }
  const trimmed = words.slice(0, maxWords).join(' ').replace(/[,;:]$/, '');
  const withEnd = /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  return { text: withEnd, count: maxWords };
}

function sanitizeNoEmDash(input: string): string {
  return input.replace(/\u2014/g, ' - ').replace(/\u2013/g, '-').trim();
}

function extractQuestionFocus(question: string): string {
  const cleaned = sanitizeNoEmDash(question).replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 120) return cleaned;
  return `${cleaned.slice(0, 117).trim()}...`;
}

function deterministicHashInt(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seatPersonasForSession(opts: {
  triad: RainCouncilTriad;
  mode: CouncilMode;
  personaIds?: string[] | undefined;
}): {
  personas: RainCouncilPersona[];
  domainExpertId: string;
  dissenterId: string;
  rationale: string;
} {
  const requested = (opts.personaIds ?? [])
    .map((id) => getPersonaById(id.trim()))
    .filter((p): p is RainCouncilPersona => Boolean(p));

  if (requested.length >= 2) {
    const deduped: RainCouncilPersona[] = [];
    const seen = new Set<string>();
    for (const p of requested) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        deduped.push(p);
      }
    }
    const seated = opts.mode === 'duo' ? deduped.slice(0, 2) : deduped.slice(0, 12);
    const hasDissenter = seated.some((p) => p.is_designated_dissenter);
    const dissenterId =
      seated.find((p) => p.is_designated_dissenter)?.id ??
      seated[seated.length - 1]!.id;
    const domainExpertId =
      seated.find((p) => p.id === opts.triad.domain_expert_id)?.id ?? seated[0]!.id;
    return {
      personas: seated,
      domainExpertId,
      dissenterId,
      rationale: hasDissenter
        ? `Custom panel of ${seated.length} Rain advisors with explicit dissenter seat.`
        : `Custom panel of ${seated.length} Rain advisors; ${getPersonaById(dissenterId)?.name ?? dissenterId} assigned counterfactual dissent duty.`,
    };
  }

  let ids: string[];
  if (opts.mode === 'duo') {
    ids = [...opts.triad.polarity_pair];
  } else if (opts.mode === 'quick') {
    ids = [...opts.triad.quick_member_ids];
  } else {
    ids = [...opts.triad.full_member_ids];
  }

  const personas = ids
    .map((id) => getPersonaById(id))
    .filter((p): p is RainCouncilPersona => Boolean(p));

  const rationale =
    opts.mode === 'duo'
      ? `Duo dialectic on ${opts.triad.label}: ${opts.triad.polarity_tension}.`
      : `Seated ${opts.triad.label} panel pairing ${opts.triad.polarity_pair.join(' vs ')} with designated dissenter ${opts.triad.designated_dissenter}.`;

  return {
    personas,
    domainExpertId: opts.triad.domain_expert_id,
    dissenterId: opts.triad.designated_dissenter,
    rationale,
  };
}

// ============================================================================
// Deterministic Deep Council Synthesis Engine (Offline / Fallback)
// ============================================================================

function buildDeterministicRestatement(
  persona: RainCouncilPersona,
  question: string,
  triad: RainCouncilTriad,
): ProblemRestatement {
  const focus = extractQuestionFocus(question);
  const templates: Record<string, { re: string; alt: string; diverge: boolean }> = {
    first_principles: {
      re: `Core question: what causal buyer constraint governs "${focus}"?`,
      alt: 'Reframe: are we optimizing a broken premise instead of removing the root bottleneck?',
      diverge: true,
    },
    adversarial_redteam: {
      re: `Core question: what hidden failure mode breaks "${focus}" within 90 days?`,
      alt: 'Reframe: what competitor counter-move or buyer indifference invalidates this entire bet?',
      diverge: true,
    },
    enterprise_cfo: {
      re: `Core question: does "${focus}" deliver verifiable payback without eroding gross margin?`,
      alt: 'Reframe: which buyer budget line funds this inside two quarters with zero discounting?',
      diverge: false,
    },
    buyer_psychologist: {
      re: `Core question: what switching anxiety or trust friction decides "${focus}"?`,
      alt: 'Reframe: how do we lower personal champion risk rather than adding more feature claims?',
      diverge: false,
    },
    positioning_lead: {
      re: `Core question: how does "${focus}" beat the buyer status quo cleanly?`,
      alt: 'Reframe: what category alternative are we actually displacing in the buyer mind?',
      diverge: false,
    },
    offer_architect: {
      re: `Core question: which value-equation lever turns "${focus}" into an obvious yes?`,
      alt: 'Reframe: can we compress time-to-first-win instead of lowering price or rewriting copy?',
      diverge: false,
    },
    sovereign_architect: {
      re: `Core question: which tenant isolation and audit invariants constrain "${focus}"?`,
      alt: 'Reframe: how do we make security provenance a sales accelerator rather than post-hoc friction?',
      diverge: false,
    },
    tail_risk_analyst: {
      re: `Core question: what irreversible downside hides inside "${focus}" at scale?`,
      alt: 'Reframe: which hard circuit breaker prevents one bad batch from burning domain reputation?',
      diverge: true,
    },
    revops_modeler: {
      re: `Core question: what conversion math and attribution signal prove "${focus}" works?`,
      alt: 'Reframe: do we have enough weekly funnel volume to validate lift before scaling spend?',
      diverge: false,
    },
    plg_designer: {
      re: `Core question: how quickly can a prospect feel proof on "${focus}" self-serve?`,
      alt: 'Reframe: which onboarding friction step leaks high-intent buyers before sales engages?',
      diverge: false,
    },
    gdpr_gatekeeper: {
      re: `Core question: does "${focus}" clear EU privacy, consent, and enterprise DPA scrutiny?`,
      alt: 'Reframe: what compliance evidence must ship day one so Legal accelerates signature?',
      diverge: true,
    },
    field_closer: {
      re: `Core question: how does "${focus}" equip champions to win executive committee signoff?`,
      alt: 'Reframe: which late-stage procurement or economic-buyer objection stalls this motion today?',
      diverge: false,
    },
  };

  const entry = templates[persona.id] ?? {
    re: `Core question for ${triad.label}: how should Rain execute "${focus}"?`,
    alt: 'Reframe: which measurable proof milestone validates this decision in 14 days?',
    diverge: false,
  };

  const combined = `${entry.re} ${entry.alt}`;
  const capped = clampWords(combined, 50);
  const reCapped = clampWords(entry.re, 25).text;
  const altCapped = clampWords(entry.alt, 24).text;

  return {
    persona_id: persona.id,
    persona_name: persona.name,
    restatement: reCapped,
    alternative_framing: altCapped,
    word_count: Math.min(50, capped.count),
    diverges_from_premise: entry.diverge,
  };
}

function buildDeterministicRound1(
  persona: RainCouncilPersona,
  question: string,
  context: string | undefined,
  isDissenter: boolean,
  isDomainExpert: boolean,
  triad: RainCouncilTriad,
): {
  stance: CouncilStance;
  thesis: string;
  keyRisk: string;
  confidence: 'high' | 'medium' | 'low';
} {
  const hay = `${question} ${context ?? ''}`.toLowerCase();
  const mentionsDiscount = /discount|free|cheap|cut price|lower price/.test(hay);
  const mentionsAutomation = /automat|blast|mass|scrape|auto-send|unsupervised/.test(hay);
  const mentionsUrgency = /immediate|tonight|skip|fast|launch now/.test(hay);
  const hashBit = deterministicHashInt(`${persona.id}:${question}`) % 3;

  let stance: CouncilStance;
  if (isDissenter || persona.is_designated_dissenter) {
    stance = 'challenge';
  } else if (
    (persona.id === 'enterprise_cfo' && mentionsDiscount) ||
    (persona.id === 'gdpr_gatekeeper' && mentionsAutomation) ||
    (persona.id === 'tail_risk_analyst' && (mentionsAutomation || mentionsUrgency))
  ) {
    stance = 'challenge';
  } else if (isDomainExpert) {
    stance = mentionsAutomation ? 'conditional' : 'support';
  } else if (persona.id === triad.polarity_pair[1]) {
    stance = hashBit === 0 ? 'challenge' : 'conditional';
  } else {
    stance = hashBit === 1 ? 'support' : 'conditional';
  }

  const contextNote = context?.trim()
    ? ' Grounded against the saved workspace Brand Context.'
    : '';

  const thesisByPersona: Record<string, string> = {
    first_principles: `Decompose the initiative into one falsifiable buyer constraint before expanding scope. Strip away secondary deliverables until a single causal loop links buyer pain directly to measurable outcome.${contextNote}`,
    adversarial_redteam: `Stress-test reveals three likely failure vectors: unverified buyer urgency, weak differentiation against the status quo, and premature scaling before retention proof exists. Run a 14-day bounded validation before committing full capacity.${contextNote}`,
    enterprise_cfo: `Protect gross margin and two-quarter payback discipline. Anchor value against an auditable cost or revenue line item and reject blanket discounting in favor of milestone-gated pilot structures.${contextNote}`,
    buyer_psychologist: `Prospects stall because switching anxiety outweighs abstract ROI. Place named peer proof and a low-effort first win directly adjacent to the call to action so the champion feels career-safe recommending Rain.${contextNote}`,
    positioning_lead: `Lead with the exact competitive alternative your buyer tolerates today, then name the concrete mechanism that eliminates their bottleneck. Cut generic superlatives and anchor every headline in one verifiable proof metric.${contextNote}`,
    offer_architect: `Strengthen the underlying offer before polishing copy: compress time-to-first-win to under 14 days, pair the core deliverable with a bounded implementation playbook, and frame a clear risk-reversal checkpoint.${contextNote}`,
    sovereign_architect: `Enforce strict tenant isolation, SHA-256 approval provenance, and explicit human-in-the-loop gates on every outbound or external action. Turning architectural provenance into a visible buyer artifact wins InfoSec early.${contextNote}`,
    tail_risk_analyst: `Cap downside exposure with hard daily pacing ceilings, automated stop-loss circuit breakers, and domain reputation buffers. Never run an uncapped rollout whose worst-case tail destroys sender trust or enterprise credibility.${contextNote}`,
    revops_modeler: `Instrument dual-axis fit and engagement scoring plus fixed-horizon statistical power before judging performance. Without pre-committed sample targets and clean stage SLAs, early variance will masquerade as signal.${contextNote}`,
    plg_designer: `Reduce friction between discovery and proof by offering an interactive self-serve diagnostic or personalized proof room. Letting champions experience value in under five minutes multiplies inbound qualification quality.${contextNote}`,
    gdpr_gatekeeper: `Require verifiable legitimate-interest documentation, plain-text opt-out parity, and one-click erasure auditability across EU/UK segments. Delivering a pre-assembled DPA and security dossier removes procurement bottlenecks upfront.${contextNote}`,
    field_closer: `Arm internal champions with a concise executive business case, MEDDPICC qualification milestones, and pre-handled security and pricing objections so the deal advances smoothly between committee meetings.${contextNote}`,
  };

  const riskByPersona: Record<string, string> = {
    first_principles: 'Solving a visible symptom while leaving the upstream buyer constraint untouched.',
    adversarial_redteam: 'Optimism bias masks silent buyer apathy until a full quarter of pipeline is lost.',
    enterprise_cfo: 'Unbounded pilot concessions train enterprise buyers to expect permanent discounts.',
    buyer_psychologist: 'Cognitive overload or missing peer proof triggers default status-quo deferral.',
    positioning_lead: 'Broad horizontal positioning dilutes resonance with high-fit EMEA decision-makers.',
    offer_architect: 'Weak perceived likelihood forces sales reps to compete on price alone.',
    sovereign_architect: 'Bypassing approval hashes or tenant boundaries creates an enterprise InfoSec blocker.',
    tail_risk_analyst: 'Asymmetric deliverability or compliance penalty from unthrottled execution.',
    revops_modeler: 'Peeking at underpowered metrics drives false-positive strategy pivots.',
    plg_designer: 'Gated multi-field forms leak high-intent technical champions before booking.',
    gdpr_gatekeeper: 'Non-compliant regional outreach triggers regulatory exposure and procurement rejection.',
    field_closer: 'Single-threaded champion dependency stalls when CFO or Legal joins late.',
  };

  return {
    stance,
    thesis: sanitizeNoEmDash(
      thesisByPersona[persona.id] ??
        `Apply ${persona.frameworks[0] ?? 'structured evaluation'} to validate buyer impact with concrete evidence.${contextNote}`,
    ),
    keyRisk: sanitizeNoEmDash(
      riskByPersona[persona.id] ?? 'Unvalidated assumptions risk wasted execution capacity.',
    ),
    confidence: isDomainExpert || isDissenter ? 'high' : 'medium',
  };
}

interface ParsedAiCouncilPayload {
  restatements?: Array<{
    persona_id: string;
    restatement: string;
    alternative_framing: string;
    diverges_from_premise?: boolean;
  }>;
  positions?: Array<{
    persona_id: string;
    evidence_type?: CouncilEvidenceType;
    round1_stance?: CouncilStance;
    round1_thesis?: string;
    round1_key_risk?: string;
    round1_confidence?: 'high' | 'medium' | 'low';
    round2_challenged_persona_id?: string | null;
    round2_rebuttal?: string | null;
    round2_conceded_persona_id?: string | null;
    round2_concession?: string | null;
    round2_novel_claim?: string | null;
    final_stance?: CouncilStance;
    final_position?: string;
  }>;
  verdict_headline?: string;
  verdict_summary?: string;
  unresolved_questions?: string[];
  recommended_next_steps?: string[];
  points_of_disagreement?: CouncilDisagreementPoint[];
  minority_report?: Partial<CouncilMinorityReport>;
}

function isValidEvidenceType(raw: unknown): raw is CouncilEvidenceType {
  return (
    raw === 'empirical' ||
    raw === 'mechanistic' ||
    raw === 'strategic' ||
    raw === 'ethical' ||
    raw === 'heuristic'
  );
}

function isValidStance(raw: unknown): raw is CouncilStance {
  return raw === 'support' || raw === 'challenge' || raw === 'conditional';
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function tryWorkersAiCouncilSynthesis(opts: {
  workersAi: WorkersAiRunner;
  question: string;
  context?: string | undefined;
  mode: CouncilMode;
  triad: RainCouncilTriad;
  personas: RainCouncilPersona[];
  dissenterId: string;
}): Promise<ParsedAiCouncilPayload | null> {
  const personaBriefs = opts.personas
    .map(
      (p) =>
        `- ${p.id} (${p.name} | lens: ${p.lens} | evidence: ${p.primary_evidence_type}${
          p.id === opts.dissenterId ? ' | DESIGNATED DISSENTER' : ''
        })`,
    )
    .join('\n');

  const systemPrompt = [
    'You are the Rain Advisory Council Coordinator inside Elephant.',
    'Run an anti-groupthink multi-persona deliberation strictly grounded in the seated personas.',
    'RULES:',
    '1. Never use em dashes anywhere in your output.',
    '2. Never invent external vendor names or fake customer metrics.',
    '3. Keep each restatement + alternative_framing <= 50 words total.',
    '4. Ensure at least 2 seated members articulate distinct, non-overlapping objections or conditions.',
    '5. Return ONLY valid JSON matching the requested schema, with no extra markdown commentary.',
  ].join('\n');

  const userPrompt = [
    `Mode: ${opts.mode} | Triad: ${opts.triad.label} (${opts.triad.polarity_tension})`,
    `Question: ${sanitizeNoEmDash(opts.question)}`,
    opts.context?.trim()
      ? `Workspace Context:\n${sanitizeNoEmDash(opts.context.slice(0, 1400))}`
      : 'Workspace Context: Rain & Elephant B2B enterprise GTM workspace.',
    `Seated Personas:\n${personaBriefs}`,
    'Return strict JSON with keys:',
    '{ "restatements": [{ "persona_id", "restatement", "alternative_framing", "diverges_from_premise": boolean }],',
    '  "positions": [{ "persona_id", "evidence_type": "empirical|mechanistic|strategic|ethical|heuristic", "round1_stance": "support|challenge|conditional", "round1_thesis", "round1_key_risk", "round1_confidence": "high|medium|low", "round2_challenged_persona_id", "round2_rebuttal", "round2_conceded_persona_id", "round2_concession", "round2_novel_claim", "final_stance": "support|challenge|conditional", "final_position" }],',
    '  "verdict_headline": string, "verdict_summary": string,',
    '  "unresolved_questions": string[], "recommended_next_steps": string[],',
    '  "points_of_disagreement": [{ "topic", "side_a", "side_b", "underlying_tradeoff", "settling_evidence" }],',
    '  "minority_report": { "author_persona_id", "headline", "core_objection", "flip_condition" } }',
  ].join('\n\n');

  const models =
    opts.mode === 'quick'
      ? [COUNCIL_FALLBACK_MODEL]
      : [COUNCIL_PRIMARY_MODEL, COUNCIL_FALLBACK_MODEL];
  const maxTokens = opts.mode === 'quick' ? 950 : 1450;
  const timeoutMs = 6500;

  for (const model of models) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('council_ai_timeout')), timeoutMs);
      });
      const raw = await Promise.race([
        opts.workersAi.run(model, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature: 0.35,
        }),
        timeoutPromise,
      ]);
      const text = extractWorkersAiText(raw);
      const parsed = extractFirstJsonObject(text);
      if (parsed && Array.isArray(parsed.positions) && parsed.positions.length >= 2) {
        return parsed as unknown as ParsedAiCouncilPayload;
      }
    } catch {
      // Fall through to compact model or deterministic engine
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  return null;
}

// ============================================================================
// 3. Main 7-Step Anti-Groupthink Deliberation Engine
// ============================================================================

export async function runCouncilDeliberation(opts: {
  question: string;
  context?: string | undefined;
  mode: CouncilMode;
  triad?: string | undefined;
  personaIds?: string[] | undefined;
  workersAi?: WorkersAiRunner | undefined;
  nowStr: string;
}): Promise<CouncilDeliberationResult> {
  const cleanQuestion = sanitizeNoEmDash(opts.question);
  const { triad } = resolveTriad(cleanQuestion, opts.triad);
  const { personas, domainExpertId, dissenterId, rationale } = seatPersonasForSession({
    triad,
    mode: opts.mode,
    personaIds: opts.personaIds,
  });

  // Attempt live Workers AI structured synthesis when available; fall back cleanly to deterministic engine
  const aiPayload = opts.workersAi
    ? await tryWorkersAiCouncilSynthesis({
        workersAi: opts.workersAi,
        question: cleanQuestion,
        context: opts.context,
        mode: opts.mode,
        triad,
        personas,
        dissenterId,
      })
    : null;

  const synthesisSource: 'workers_ai' | 'deterministic_engine' = aiPayload
    ? 'workers_ai'
    : 'deterministic_engine';

  // STEP 1: Problem Restate Gate (<= 50 words enforced per persona)
  const problemRestatements: ProblemRestatement[] = personas.map((persona) => {
    const aiRestate = aiPayload?.restatements?.find((r) => r.persona_id === persona.id);
    if (aiRestate && aiRestate.restatement?.trim() && aiRestate.alternative_framing?.trim()) {
      const re = clampWords(sanitizeNoEmDash(aiRestate.restatement), 25);
      const alt = clampWords(sanitizeNoEmDash(aiRestate.alternative_framing), 25);
      return {
        persona_id: persona.id,
        persona_name: persona.name,
        restatement: re.text,
        alternative_framing: alt.text,
        word_count: Math.min(50, re.count + alt.count),
        diverges_from_premise: Boolean(aiRestate.diverges_from_premise),
      };
    }
    return buildDeterministicRestatement(persona, cleanQuestion, triad);
  });

  // STEP 2: Blind-First Round 1 Positions + STEP 3: Cross-Examination Round 2 (full & duo)
  const round1Drafts = personas.map((persona) => {
    const isDissenter = persona.id === dissenterId;
    const isExpert = persona.id === domainExpertId;
    const det = buildDeterministicRound1(
      persona,
      cleanQuestion,
      opts.context,
      isDissenter,
      isExpert,
      triad,
    );
    const aiPos = aiPayload?.positions?.find((p) => p.persona_id === persona.id);
    const evidenceType: CouncilEvidenceType = isValidEvidenceType(aiPos?.evidence_type)
      ? aiPos.evidence_type
      : persona.primary_evidence_type;
    const r1Stance: CouncilStance = isValidStance(aiPos?.round1_stance)
      ? aiPos.round1_stance
      : det.stance;
    const r1Thesis =
      typeof aiPos?.round1_thesis === 'string' && aiPos.round1_thesis.trim().length > 15
        ? sanitizeNoEmDash(aiPos.round1_thesis)
        : det.thesis;
    const r1Risk =
      typeof aiPos?.round1_key_risk === 'string' && aiPos.round1_key_risk.trim().length > 10
        ? sanitizeNoEmDash(aiPos.round1_key_risk)
        : det.keyRisk;
    const r1Confidence: 'high' | 'medium' | 'low' =
      aiPos?.round1_confidence === 'high' ||
      aiPos?.round1_confidence === 'medium' ||
      aiPos?.round1_confidence === 'low'
        ? aiPos.round1_confidence
        : det.confidence;

    return {
      persona,
      isDissenter,
      isExpert,
      evidenceType,
      r1Stance,
      r1Thesis,
      r1Risk,
      r1Confidence,
      aiPos,
    };
  });

  const memberPositions: CouncilMemberPosition[] = round1Drafts.map((item, idx) => {
    const peerOpposite =
      round1Drafts.find((p) => p.persona.id !== item.persona.id && p.r1Stance !== item.r1Stance) ??
      round1Drafts[(idx + 1) % round1Drafts.length]!;
    const peerAlly =
      round1Drafts.find(
        (p) =>
          p.persona.id !== item.persona.id &&
          p.persona.id !== peerOpposite.persona.id,
      ) ?? peerOpposite;

    const runCrossExam = opts.mode !== 'quick';
    const r2Challenged = runCrossExam
      ? (item.aiPos?.round2_challenged_persona_id &&
        personas.some((p) => p.id === item.aiPos?.round2_challenged_persona_id)
          ? item.aiPos.round2_challenged_persona_id
          : peerOpposite.persona.id)
      : null;

    const challengedName =
      getPersonaById(r2Challenged ?? '')?.name ?? peerOpposite.persona.name;
    const r2Rebuttal = runCrossExam
      ? typeof item.aiPos?.round2_rebuttal === 'string' &&
        item.aiPos.round2_rebuttal.trim().length > 12
        ? sanitizeNoEmDash(item.aiPos.round2_rebuttal)
        : `Challenging ${challengedName}: optimizing purely for ${peerOpposite.persona.domain.replace(/_/g, ' ')} leaves "${item.r1Risk}" unmitigated. Add an explicit verification gate before scaling.`
      : null;

    const r2Conceded = runCrossExam
      ? (item.aiPos?.round2_conceded_persona_id &&
        personas.some((p) => p.id === item.aiPos?.round2_conceded_persona_id)
          ? item.aiPos.round2_conceded_persona_id
          : peerAlly.persona.id)
      : null;

    const concededName = getPersonaById(r2Conceded ?? '')?.name ?? peerAlly.persona.name;
    const r2Concession = runCrossExam
      ? typeof item.aiPos?.round2_concession === 'string' &&
        item.aiPos.round2_concession.trim().length > 10
        ? sanitizeNoEmDash(item.aiPos.round2_concession)
        : `Integrating ${concededName}'s constraint strengthens execution by anchoring ${item.persona.frameworks[0] ?? 'delivery'} to observable buyer evidence.`
      : null;

    const r2Novel = runCrossExam
      ? typeof item.aiPos?.round2_novel_claim === 'string' &&
        item.aiPos.round2_novel_claim.trim().length > 10
        ? sanitizeNoEmDash(item.aiPos.round2_novel_claim)
        : `Test criterion (${item.evidenceType}): run a 14-day bounded cohort checkpoint with pre-registered stop-loss metrics before expanding rollout.`
      : null;

    const finalStance: CouncilStance = isValidStance(item.aiPos?.final_stance)
      ? item.aiPos.final_stance
      : item.r1Stance;

    const rawFinalPos =
      typeof item.aiPos?.final_position === 'string' &&
      item.aiPos.final_position.trim().length > 12
        ? sanitizeNoEmDash(item.aiPos.final_position)
        : `${finalStance === 'challenge' ? 'Hold and test first:' : finalStance === 'conditional' ? 'Proceed with guardrails:' : 'Proceed now:'} ${item.r1Thesis}`;

    return {
      persona_id: item.persona.id,
      persona_name: item.persona.name,
      role_title: item.persona.role_title,
      domain: item.persona.domain,
      voting_weight: item.isExpert ? 1.5 : 1.0,
      is_designated_dissenter: item.isDissenter,
      evidence_type: item.evidenceType,
      round1_stance: item.r1Stance,
      round1_thesis: item.r1Thesis,
      round1_key_risk: item.r1Risk,
      round1_confidence: item.r1Confidence,
      round2_challenged_persona_id: r2Challenged,
      round2_rebuttal: r2Rebuttal,
      round2_conceded_persona_id: r2Conceded,
      round2_concession: r2Concession,
      round2_novel_claim: r2Novel,
      final_stance: finalStance,
      final_position: clampWords(rawFinalPos, opts.mode === 'quick' ? 75 : 100).text,
    };
  });

  // STEP 4: 5-Check Anti-Groupthink Enforcement Scan
  const countNonSupport = (): number =>
    memberPositions.filter((m) => m.final_stance === 'challenge' || m.final_stance === 'conditional')
      .length;

  // Enforce dissent quota >= 2 on panels of size >= 3 (and >= 1 on duo)
  const targetDissentQuota = memberPositions.length >= 3 ? 2 : 1;
  if (countNonSupport() < targetDissentQuota) {
    for (const member of memberPositions) {
      if (countNonSupport() >= targetDissentQuota) break;
      if (member.final_stance === 'support') {
        const shouldChallenge = member.is_designated_dissenter || member.persona_id !== domainExpertId;
        if (shouldChallenge) {
          member.final_stance = member.is_designated_dissenter ? 'challenge' : 'conditional';
          member.final_position = clampWords(
            `Forced dissent checkpoint: before full commitment, verify "${member.round1_key_risk}" with a bounded 14-day pilot.`,
            90,
          ).text;
        }
      }
    }
  }

  const stanceCounts: Record<CouncilStance, number> = {
    support: 0,
    conditional: 0,
    challenge: 0,
  };
  for (const m of memberPositions) {
    stanceCounts[m.final_stance] += 1;
  }

  const maxStanceRatio =
    Math.max(stanceCounts.support, stanceCounts.conditional, stanceCounts.challenge) /
    Math.max(1, memberPositions.length);
  const prematureConsensusTriggered = maxStanceRatio > 0.7;

  const dissenterMember =
    memberPositions.find((m) => m.is_designated_dissenter) ??
    memberPositions.find((m) => m.final_stance === 'challenge') ??
    memberPositions[memberPositions.length - 1]!;

  const forcedCounterfactual = prematureConsensusTriggered
    ? `Counterfactual injection (${dissenterMember.persona_name}): Assume the prevailing view is wrong. The strongest alternative is to test a narrower high-fit segment first; evidence that would flip the call is < 50% target conversion or procurement pushback in the first 10 buyer conversations.`
    : null;

  const evidenceCounts: Record<CouncilEvidenceType, number> = {
    empirical: 0,
    mechanistic: 0,
    strategic: 0,
    ethical: 0,
    heuristic: 0,
  };
  for (const m of memberPositions) {
    evidenceCounts[m.evidence_type] += 1;
  }

  let dominantEvidenceType: CouncilEvidenceType = 'strategic';
  let maxEvCount = 0;
  for (const [evType, cnt] of Object.entries(evidenceCounts) as Array<[CouncilEvidenceType, number]>) {
    if (cnt > maxEvCount) {
      maxEvCount = cnt;
      dominantEvidenceType = evType;
    }
  }
  const dominantEvidenceShare = Number((maxEvCount / Math.max(1, memberPositions.length)).toFixed(3));
  const evidenceMonocultureFlag = dominantEvidenceShare > 0.8;

  const dissentCount = memberPositions.filter(
    (m) => m.final_stance === 'challenge' || m.final_stance === 'conditional',
  ).length;
  const noveltyPassed =
    opts.mode === 'quick'
      ? true
      : memberPositions.every(
          (m) =>
            Boolean(m.round2_novel_claim && m.round2_novel_claim.trim().length > 0) &&
            m.round2_novel_claim !== m.round1_thesis,
        );

  const enforcementScan: CouncilEnforcementScan = {
    dissent_count: dissentCount,
    dissent_quota_passed: dissentCount >= targetDissentQuota,
    novelty_passed: noveltyPassed,
    premature_consensus_triggered: prematureConsensusTriggered,
    forced_counterfactual: forcedCounterfactual,
    evidence_monoculture_flag: evidenceMonocultureFlag,
    dominant_evidence_type: dominantEvidenceType,
    dominant_evidence_share: dominantEvidenceShare,
    anti_recursion_ok: true,
  };

  // STEP 5: Weighted Tie-Breaking (1.5x domain expert weight, 2/3 supermajority, never force fake consensus)
  let totalWeight = 0;
  let supportWeight = 0;
  let conditionalWeight = 0;
  let challengeWeight = 0;
  for (const m of memberPositions) {
    totalWeight += m.voting_weight;
    if (m.final_stance === 'support') supportWeight += m.voting_weight;
    else if (m.final_stance === 'conditional') conditionalWeight += m.voting_weight;
    else challengeWeight += m.voting_weight;
  }

  const weightedPairs: Array<{ stance: CouncilStance; weight: number }> = [
    { stance: 'support', weight: supportWeight },
    { stance: 'conditional', weight: conditionalWeight },
    { stance: 'challenge', weight: challengeWeight },
  ];
  weightedPairs.sort((a, b) => b.weight - a.weight);

  const leading = weightedPairs[0]!;
  const leadingShare = totalWeight > 0 ? leading.weight / totalWeight : 0;
  const supermajorityThreshold = 2 / 3;
  const consensusReached = leadingShare >= supermajorityThreshold;

  const expertMember =
    memberPositions.find((m) => m.persona_id === domainExpertId) ?? memberPositions[0]!;

  const weightingBreakdown: CouncilWeightingBreakdown = {
    domain_expert_id: expertMember.persona_id,
    domain_expert_name: expertMember.persona_name,
    total_weight: Number(totalWeight.toFixed(2)),
    support_weight: Number(supportWeight.toFixed(2)),
    conditional_weight: Number(conditionalWeight.toFixed(2)),
    challenge_weight: Number(challengeWeight.toFixed(2)),
    leading_stance: leading.stance,
    leading_share: Number(leadingShare.toFixed(4)),
    supermajority_threshold: Number(supermajorityThreshold.toFixed(4)),
  };

  // STEP 6: Synthesize Structured Verdict & Epistemic Diversity Scorecard
  const evidenceMix: Record<CouncilEvidenceType, number> = {
    empirical: Math.round((evidenceCounts.empirical / Math.max(1, memberPositions.length)) * 100),
    mechanistic: Math.round((evidenceCounts.mechanistic / Math.max(1, memberPositions.length)) * 100),
    strategic: Math.round((evidenceCounts.strategic / Math.max(1, memberPositions.length)) * 100),
    ethical: Math.round((evidenceCounts.ethical / Math.max(1, memberPositions.length)) * 100),
    heuristic: Math.round((evidenceCounts.heuristic / Math.max(1, memberPositions.length)) * 100),
  };

  const uniqueEvidenceTypes = Object.values(evidenceCounts).filter((c) => c > 0).length;
  const uniqueStances = Object.values(stanceCounts).filter((c) => c > 0).length;
  const perspectiveSpread = Math.max(
    1,
    Math.min(5, uniqueEvidenceTypes + (uniqueStances >= 2 ? 1 : 0)),
  );

  const convergenceRisk: 'low' | 'medium' | 'high' =
    prematureConsensusTriggered || evidenceMonocultureFlag
      ? 'high'
      : uniqueStances === 1 || uniqueEvidenceTypes <= 2
        ? 'medium'
        : 'low';

  const convergenceReason =
    convergenceRisk === 'high'
      ? 'Elevated agreement or single-evidence concentration triggered forced counterfactual review.'
      : convergenceRisk === 'medium'
        ? 'Moderate epistemic overlap across seated lenses; validate key assumptions with live buyer data.'
        : `Orthogonal ${uniqueEvidenceTypes}-mode evidence mix with ${dissentCount} active dissenting/conditional lenses.`;

  const epistemicScorecard: EpistemicScorecard = {
    perspective_spread_1_5: perspectiveSpread,
    evidence_mix: evidenceMix,
    convergence_risk: convergenceRisk,
    convergence_reason: convergenceReason,
  };

  const defaultHeadline = consensusReached
    ? leading.stance === 'support'
      ? `Supermajority Support (${Math.round(leadingShare * 100)}% weighted): Proceed with Bounded Execution`
      : leading.stance === 'conditional'
        ? `Conditional Supermajority (${Math.round(leadingShare * 100)}% weighted): Ship Behind Explicit Guardrails`
        : `Supermajority Hold (${Math.round(leadingShare * 100)}% weighted): Resolve Core Risk Before Launch`
    : `No Supermajority Reached (${Math.round(leadingShare * 100)}% leading vs 67% required): Deliberate Split for Founder Call`;

  const verdictHeadline =
    typeof aiPayload?.verdict_headline === 'string' && aiPayload.verdict_headline.trim().length > 8
      ? sanitizeNoEmDash(aiPayload.verdict_headline)
      : defaultHeadline;

  const defaultSummary = consensusReached
    ? `Across ${memberPositions.length} seated advisors (${expertMember.persona_name} weighted 1.5x as domain lead), the council converged on a ${leading.stance} posture for "${extractQuestionFocus(cleanQuestion)}". Keep the Minority Report tripwire active during rollout.`
    : `The ${triad.label} panel intentionally remained split without forcing artificial consensus: ${triad.polarity_tension}. Review the Points of Disagreement below and run the smallest decisive experiment before committing full resources.`;

  const verdictSummary =
    typeof aiPayload?.verdict_summary === 'string' && aiPayload.verdict_summary.trim().length > 20
      ? sanitizeNoEmDash(aiPayload.verdict_summary)
      : defaultSummary;

  const unresolvedQuestions =
    Array.isArray(aiPayload?.unresolved_questions) && aiPayload.unresolved_questions.length > 0
      ? aiPayload.unresolved_questions
          .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
          .slice(0, 5)
          .map(sanitizeNoEmDash)
      : [
          `What verified baseline conversion or deal-velocity metric anchors "${extractQuestionFocus(cleanQuestion)}" today?`,
          `Which specific buyer objection surfaced most often in the last 10 EMEA customer conversations?`,
          `What hard stop-loss threshold would make the team roll back or pivot within 14 days?`,
        ];

  const recommendedNextSteps =
    Array.isArray(aiPayload?.recommended_next_steps) && aiPayload.recommended_next_steps.length > 0
      ? aiPayload.recommended_next_steps
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 5)
          .map(sanitizeNoEmDash)
      : [
          `Update Rain shared Brand Context with the exact competitive alternative and proof point before generating assets.`,
          `Run a 14-day bounded cohort test with pre-calculated statistical sample targets (no early peeking).`,
          `Package security, GDPR DPA, and ROI proof artifacts upfront to neutralize late-stage procurement friction.`,
          `Review Minority Report tripwire metrics at Day 7 and Day 14 before scaling budget or outbound pacing.`,
        ];

  const firstPeer = memberPositions[0]!;
  const secondPeer =
    memberPositions.find((m) => m.final_stance !== firstPeer.final_stance) ??
    memberPositions[1] ??
    firstPeer;

  const pointsOfDisagreement: CouncilDisagreementPoint[] =
    Array.isArray(aiPayload?.points_of_disagreement) && aiPayload.points_of_disagreement.length > 0
      ? aiPayload.points_of_disagreement.slice(0, 4).map((d) => ({
          topic: sanitizeNoEmDash(d.topic || triad.label),
          side_a: sanitizeNoEmDash(d.side_a || firstPeer.final_position),
          side_b: sanitizeNoEmDash(d.side_b || secondPeer.final_position),
          underlying_tradeoff: sanitizeNoEmDash(d.underlying_tradeoff || triad.polarity_tension),
          settling_evidence: sanitizeNoEmDash(
            d.settling_evidence || '14-day controlled cohort conversion and buyer interview signal.',
          ),
        }))
      : [
          {
            topic: triad.label,
            side_a: `${firstPeer.persona_name} (${firstPeer.final_stance}): ${clampWords(firstPeer.round1_thesis, 24).text}`,
            side_b: `${secondPeer.persona_name} (${secondPeer.final_stance}): ${clampWords(secondPeer.round1_thesis, 24).text}`,
            underlying_tradeoff: triad.polarity_tension,
            settling_evidence:
              'Measured reply-to-meeting conversion and champion objection frequency across the first 25 target accounts.',
          },
          {
            topic: 'Execution Velocity vs Downside Risk',
            side_a: `${expertMember.persona_name} emphasizes capturing immediate market proof with sharp focus.`,
            side_b: `${dissenterMember.persona_name} flags "${dissenterMember.round1_key_risk}" as a gating hazard.`,
            underlying_tradeoff: 'Speed to learning vs irreversible brand, margin, or compliance damage',
            settling_evidence:
              'Pre-flight compliance & deliverability check paired with a bounded 14-day pilot cap.',
          },
        ];

  const minorityAuthor =
    memberPositions.find((m) => m.final_stance === 'challenge') ?? dissenterMember;

  const minorityReport: CouncilMinorityReport = {
    author_persona_id:
      aiPayload?.minority_report?.author_persona_id &&
      personas.some((p) => p.id === aiPayload.minority_report?.author_persona_id)
        ? aiPayload.minority_report.author_persona_id
        : minorityAuthor.persona_id,
    author_name:
      getPersonaById(aiPayload?.minority_report?.author_persona_id ?? '')?.name ??
      minorityAuthor.persona_name,
    headline: sanitizeNoEmDash(
      aiPayload?.minority_report?.headline?.trim() ||
        `Dissent Tripwire: ${minorityAuthor.round1_key_risk}`,
    ),
    core_objection: sanitizeNoEmDash(
      aiPayload?.minority_report?.core_objection?.trim() || minorityAuthor.final_position,
    ),
    flip_condition: sanitizeNoEmDash(
      aiPayload?.minority_report?.flip_condition?.trim() ||
        'Re-evaluate immediately if bounded pilot conversion trails baseline by >15% or procurement raises unresolved trust objections.',
    ),
  };

  return {
    id: newPrefixedId('cncl'),
    question: cleanQuestion,
    context_excerpt: opts.context?.trim()
      ? sanitizeNoEmDash(opts.context.trim().slice(0, 280))
      : null,
    mode: opts.mode,
    triad_id: triad.id,
    triad_label: triad.label,
    selection_rationale: rationale,
    synthesis_source: synthesisSource,
    created_at: opts.nowStr,
    seated_personas: memberPositions.map((m) => ({
      id: m.persona_id,
      name: m.persona_name,
      role_title: m.role_title,
      voting_weight: m.voting_weight,
      is_designated_dissenter: m.is_designated_dissenter,
    })),
    problem_restatements: problemRestatements,
    member_positions: memberPositions,
    enforcement_scan: enforcementScan,
    weighting_breakdown: weightingBreakdown,
    consensus_reached: consensusReached,
    verdict_headline: verdictHeadline,
    verdict_summary: verdictSummary,
    unresolved_questions: unresolvedQuestions,
    recommended_next_steps: recommendedNextSteps,
    minority_report: minorityReport,
    points_of_disagreement: pointsOfDisagreement,
    epistemic_scorecard: epistemicScorecard,
  };
}

// ============================================================================
// 4. Elephant Memory Distiller (Head+Tail 80-Event Projection + Precondition Gate)
// ============================================================================

export type DistilledMemoryKind =
  | 'workflow'
  | 'correction'
  | 'debugging_pattern'
  | 'gotcha'
  | 'convention';

export const MEMORY_RUBRIC_VERSION = 'elephant.learning.rubric.v1';
export const CANDIDATE_TASK_SUCCESS_THRESHOLD = 0.5;
export const CANDIDATE_SCORE_THRESHOLD = 0.6;
const MAX_PROJECTION_EVENTS = 80;

export const MEMORY_RUBRIC_QUESTIONS = [
  {
    id: 'task_success',
    prompt: 'Did the trace complete the workspace GTM task successfully?',
  },
  {
    id: 'reusable_correction',
    prompt:
      'Does the trace contain a correction, playbook refinement, or debugging pattern that future runs should reuse?',
  },
  {
    id: 'evidence_supported',
    prompt: 'Is the reusable lesson supported by concrete observed events in the trace?',
  },
] as const;

export interface ProjectedTraceEvent {
  number: number;
  type: string;
  summary: string;
  ok?: boolean | undefined;
}

export interface MemoryRubricAnswer {
  id: 'task_success' | 'reusable_correction' | 'evidence_supported';
  prompt: string;
  probability: number;
  rationale: string;
}

export interface DistilledMemoryCandidateDraft {
  kind: DistilledMemoryKind;
  title: string;
  body_markdown: string;
  applicability: string;
  confidence: number;
  evidence_score: number;
  source_run_id: string;
}

export interface MemoryDistillationEvaluation {
  run_id: string;
  goal: string;
  evaluated_at: string;
  rubric_version: string;
  rubric_hash: string;
  total_events: number;
  projected_events: ProjectedTraceEvent[];
  omitted_event_count: number;
  questions: MemoryRubricAnswer[];
  task_success_probability: number;
  mean_score: number;
  eligible: boolean;
  rejection_reason: string | null;
  memory_kind: DistilledMemoryKind;
  candidate: DistilledMemoryCandidateDraft | null;
}

function formatBelowThreshold(value: number, limit: number): string {
  for (let precision = 2; precision <= 6; precision += 1) {
    const text = value.toFixed(precision);
    if (Number.parseFloat(text) < limit) return text;
  }
  return String(value);
}

function projectTraceEventsHeadTail(
  events: ReadonlyArray<{ type: string; summary: string; ok?: boolean | undefined }>,
): { projected: ProjectedTraceEvent[]; omittedCount: number } {
  if (events.length <= MAX_PROJECTION_EVENTS) {
    return {
      projected: events.map((e, i) => ({
        number: i + 1,
        type: e.type,
        summary: sanitizeNoEmDash(e.summary).slice(0, 1200),
        ...(e.ok !== undefined ? { ok: e.ok } : {}),
      })),
      omittedCount: 0,
    };
  }

  const headCount = MAX_PROJECTION_EVENTS / 2; // 40
  const tailCount = MAX_PROJECTION_EVENTS - headCount; // 40
  const omittedCount = events.length - MAX_PROJECTION_EVENTS;

  const head: ProjectedTraceEvent[] = events.slice(0, headCount).map((e, i) => ({
    number: i + 1,
    type: e.type,
    summary: sanitizeNoEmDash(e.summary).slice(0, 1200),
    ...(e.ok !== undefined ? { ok: e.ok } : {}),
  }));

  const omittedMarker: ProjectedTraceEvent = {
    number: headCount + 1,
    type: 'omitted',
    summary: `${omittedCount} events omitted from the middle of this trace`,
  };

  const tailStartIdx = events.length - tailCount;
  const tail: ProjectedTraceEvent[] = events.slice(tailStartIdx).map((e, offset) => ({
    number: tailStartIdx + offset + 1,
    type: e.type,
    summary: sanitizeNoEmDash(e.summary).slice(0, 1200),
    ...(e.ok !== undefined ? { ok: e.ok } : {}),
  }));

  return {
    projected: [...head, omittedMarker, ...tail],
    omittedCount,
  };
}

function classifyDistilledMemoryKind(
  goal: string,
  events: readonly ProjectedTraceEvent[],
): DistilledMemoryKind {
  const hay = `${goal} ${events.map((e) => `${e.type} ${e.summary}`).join(' ')}`.toLowerCase();
  if (/\b(convention|standard|naming|format|policy|style guide)\b/.test(hay)) {
    return 'convention';
  }
  if (/\b(gotcha|edge case|pitfall|caveat|trap|warning|rate limit)\b/.test(hay)) {
    return 'gotcha';
  }
  if (/\b(debug|trace|root cause|stack|diagnos|timeout|failure|retry)\b/.test(hay)) {
    return 'debugging_pattern';
  }
  if (/\b(fix|correct|override|revis|rewrite|adjust|replaced|rejected)\b/.test(hay)) {
    return 'correction';
  }
  return 'workflow';
}

export async function evaluateTraceForMemory(opts: {
  runId: string;
  goal: string;
  events: Array<{ type: string; summary: string; ok?: boolean | undefined }>;
  nowStr: string;
}): Promise<MemoryDistillationEvaluation> {
  const cleanGoal = sanitizeNoEmDash(opts.goal);
  const { projected, omittedCount } = projectTraceEventsHeadTail(opts.events);
  const rubricDigest = await sha256Hex(JSON.stringify(MEMORY_RUBRIC_QUESTIONS));
  const rubricHash = `sha256:${rubricDigest}`;

  const realEvents = projected.filter((e) => e.type !== 'omitted');
  const totalReal = realEvents.length;
  const explicitOk = realEvents.filter((e) => e.ok === true).length;
  const explicitFail = realEvents.filter((e) => e.ok === false).length;
  const tailEvents = realEvents.slice(-5);
  const tailAllOk = tailEvents.length > 0 && tailEvents.every((e) => e.ok !== false);
  const tailHasFail = tailEvents.some((e) => e.ok === false);
  const allSummaries = realEvents.map((e) => `${e.type} ${e.summary}`).join(' ').toLowerCase();

  // Score 1: task_success probability
  let taskSuccessProb = 0.0;
  if (totalReal > 0) {
    if (explicitOk + explicitFail > 0) {
      const ratio = explicitOk / (explicitOk + explicitFail);
      const tailBonus = tailAllOk && explicitOk > 0 ? 0.14 : tailHasFail ? -0.25 : 0;
      const doneSignal = /\b(completed|verified|approved|succeeded|booked|passed|resolved)\b/.test(
        tailEvents.map((e) => e.summary).join(' ').toLowerCase(),
      )
        ? 0.08
        : 0;
      taskSuccessProb = Math.max(0, Math.min(1, Number((ratio * 0.85 + tailBonus + doneSignal).toFixed(4))));
    } else {
      const hasFailText = /\b(failed|error|aborted|blocked|exception|timeout)\b/.test(allSummaries);
      const hasWinText = /\b(completed|verified|approved|succeeded|queued|passed|booked)\b/.test(allSummaries);
      taskSuccessProb = hasWinText && !hasFailText ? 0.84 : hasWinText ? 0.62 : hasFailText ? 0.25 : 0.55;
    }
  }

  // Score 2: reusable_correction probability
  const hadRecovery = explicitFail > 0 && tailAllOk;
  const hasReusableSignal =
    /\b(fix|correct|adjust|pattern|playbook|rule|objection|hook|citation|guardrail|verify|template|lesson|retry|workflow)\b/.test(
      allSummaries,
    );
  let reusableProb = 0.35;
  if (totalReal >= 2) {
    reusableProb = hadRecovery ? 0.88 : hasReusableSignal ? 0.78 : totalReal >= 4 ? 0.66 : 0.48;
  } else if (totalReal === 1 && hasReusableSignal) {
    reusableProb = 0.62;
  }

  // Score 3: evidence_supported probability
  const concreteEventsCount = realEvents.filter((e) => e.summary.trim().length >= 16).length;
  const evidenceProb =
    totalReal === 0
      ? 0
      : Math.max(
          0.2,
          Math.min(
            0.96,
            Number(
              (
                0.35 +
                Math.min(0.45, (concreteEventsCount / Math.max(1, totalReal)) * 0.45) +
                (totalReal >= 3 ? 0.14 : 0.04)
              ).toFixed(4),
            ),
          ),
        );

  const questions: MemoryRubricAnswer[] = [
    {
      id: 'task_success',
      prompt: MEMORY_RUBRIC_QUESTIONS[0].prompt,
      probability: taskSuccessProb,
      rationale:
        totalReal === 0
          ? 'No trace events observed.'
          : tailAllOk
            ? `Trace closed cleanly across final ${tailEvents.length} event(s) (${explicitOk} ok, ${explicitFail} failed).`
            : `Trace ended with unresolved failures (${explicitFail} failed event(s)).`,
    },
    {
      id: 'reusable_correction',
      prompt: MEMORY_RUBRIC_QUESTIONS[1].prompt,
      probability: reusableProb,
      rationale: hadRecovery
        ? 'Observed failure-to-recovery correction loop suitable for future runs.'
        : hasReusableSignal
          ? 'Detected repeatable GTM playbook or guardrail refinement signal.'
          : 'Limited generalization signal in trace summaries.',
    },
    {
      id: 'evidence_supported',
      prompt: MEMORY_RUBRIC_QUESTIONS[2].prompt,
      probability: evidenceProb,
      rationale: `${concreteEventsCount}/${totalReal} projected event(s) contain concrete observable detail.`,
    },
  ];

  const meanScore = Number(
    (questions.reduce((acc, q) => acc + q.probability, 0) / questions.length).toFixed(4),
  );

  // Hard precondition gate: check task_success >= 0.50 BEFORE mean >= 0.60
  let eligible = true;
  let rejectionReason: string | null = null;
  if (taskSuccessProb < CANDIDATE_TASK_SUCCESS_THRESHOLD) {
    eligible = false;
    rejectionReason = `task_success ${formatBelowThreshold(taskSuccessProb, CANDIDATE_TASK_SUCCESS_THRESHOLD)} is below ${CANDIDATE_TASK_SUCCESS_THRESHOLD.toFixed(2)}`;
  } else if (meanScore < CANDIDATE_SCORE_THRESHOLD) {
    eligible = false;
    rejectionReason = `score ${formatBelowThreshold(meanScore, CANDIDATE_SCORE_THRESHOLD)} is below ${CANDIDATE_SCORE_THRESHOLD.toFixed(2)}`;
  }

  const memoryKind = classifyDistilledMemoryKind(cleanGoal, projected);
  const keySnippets = realEvents
    .slice(-4)
    .map((e) => `- [#${e.number} ${e.type}] ${e.summary}`)
    .join('\n');

  const candidate: DistilledMemoryCandidateDraft | null = eligible
    ? {
        kind: memoryKind,
        title: clampWords(`${memoryKind.replace(/_/g, ' ')}: ${cleanGoal}`, 14).text,
        body_markdown: [
          `## Distilled ${memoryKind.replace(/_/g, ' ')} lesson`,
          `Goal: ${cleanGoal}`,
          `Rubric score: ${(meanScore * 100).toFixed(1)}% (task_success ${(taskSuccessProb * 100).toFixed(0)}%, evidence ${(evidenceProb * 100).toFixed(0)}%).`,
          '',
          '### Supporting Trace Events',
          keySnippets,
        ].join('\n'),
        applicability: 'workspace_gtm',
        confidence: meanScore,
        evidence_score: evidenceProb,
        source_run_id: opts.runId,
      }
    : null;

  return {
    run_id: opts.runId,
    goal: cleanGoal,
    evaluated_at: opts.nowStr,
    rubric_version: MEMORY_RUBRIC_VERSION,
    rubric_hash: rubricHash,
    total_events: opts.events.length,
    projected_events: projected,
    omitted_event_count: omittedCount,
    questions,
    task_success_probability: taskSuccessProb,
    mean_score: meanScore,
    eligible,
    rejection_reason: rejectionReason,
    memory_kind: memoryKind,
    candidate,
  };
}

// ============================================================================
// 5. Statistical A/B Sample-Size, Duration & ICE Calculator
// ============================================================================

export interface AbSampleSizeInput {
  baseline_rate: number;
  min_detectable_effect_rel: number;
  daily_visitors: number;
  variants?: number | undefined;
  confidence?: number | undefined;
  power?: number | undefined;
  impact?: number | undefined;
  confidence_ice?: number | undefined;
  ease?: number | undefined;
}

export interface AbSampleSizeResult {
  baseline_rate: number;
  target_rate: number;
  min_detectable_effect_rel: number;
  mde_absolute_delta: number;
  variants: number;
  confidence: number;
  power: number;
  alpha_adjusted: number;
  z_alpha: number;
  z_power: number;
  sample_per_arm: number;
  total_sample: number;
  daily_visitors: number;
  estimated_days: number;
  recommended_min_days: number;
  feasibility: 'feasible' | 'extended_duration' | 'underpowered_traffic';
  peeking_warning: string;
  ice: {
    impact: number;
    confidence: number;
    ease: number;
    score: number;
    priority_tier: 'p1_ship_now' | 'p2_queue_next' | 'p3_backlog';
  };
}

/**
 * Rational approximation of the standard normal inverse CDF (probit) accurate to < 1.15e-9.
 */
function normalInverseCdf(p: number): number {
  const clamped = Math.max(1e-12, Math.min(1 - 1e-12, p));
  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ] as const;
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ] as const;
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ] as const;
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ] as const;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

export function computeAbSampleSize(input: AbSampleSizeInput): AbSampleSizeResult {
  const rawBase = Number(input.baseline_rate);
  const p1 = Math.max(
    0.0005,
    Math.min(0.95, rawBase > 1 ? rawBase / 100 : rawBase),
  );

  const rawMde = Number(input.min_detectable_effect_rel);
  const mdeRel = Math.max(0.01, Math.min(5.0, rawMde));
  const p2 = Math.min(0.995, p1 * (1 + mdeRel));
  const delta = Math.max(0.0001, Math.abs(p2 - p1));
  const pBar = (p1 + p2) / 2;

  const variants = Math.max(2, Math.min(10, Math.round(input.variants ?? 2)));
  const rawConf = input.confidence ?? 0.95;
  const confidence = Math.max(0.8, Math.min(0.999, rawConf > 1 ? rawConf / 100 : rawConf));
  const rawPower = input.power ?? 0.8;
  const power = Math.max(0.5, Math.min(0.99, rawPower > 1 ? rawPower / 100 : rawPower));

  // Bonferroni adjustment for multiple treatment arms vs control
  const comparisons = Math.max(1, variants - 1);
  const alphaAdj = (1 - confidence) / comparisons;
  const zAlpha = normalInverseCdf(1 - alphaAdj / 2);
  const zPower = normalInverseCdf(power);

  const numerator = Math.pow(
    zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) +
      zPower * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)),
    2,
  );
  const samplePerArm = Math.max(10, Math.ceil(numerator / (delta * delta)));
  const totalSample = samplePerArm * variants;
  const dailyVisitors = Math.max(1, Math.round(input.daily_visitors));
  const estimatedDays = Math.max(1, Math.ceil(totalSample / dailyVisitors));
  const recommendedMinDays = Math.max(7, estimatedDays);

  const feasibility: 'feasible' | 'extended_duration' | 'underpowered_traffic' =
    estimatedDays > 60
      ? 'underpowered_traffic'
      : estimatedDays > 30
        ? 'extended_duration'
        : 'feasible';

  const peekingWarning =
    feasibility === 'underpowered_traffic'
      ? `Requires ${estimatedDays} days (>60 days). Increase target MDE, test an upstream higher-traffic step, or reduce variant count. Never peek early and stop before ${samplePerArm.toLocaleString()} units per arm.`
      : feasibility === 'extended_duration'
        ? `Requires ${estimatedDays} days across ${variants} arms. Pre-commit to ${samplePerArm.toLocaleString()} units per arm and hold through complete business weeks without stopping early on interim spikes.`
        : `Feasible in ${estimatedDays} days (run at least ${recommendedMinDays} days to cover a full business week). Pre-commit to ${samplePerArm.toLocaleString()} units per arm; peeking early inflates false-positive rates.`;

  const impact = Math.max(1, Math.min(10, Math.round(input.impact ?? 7)));
  const confidenceIce = Math.max(1, Math.min(10, Math.round(input.confidence_ice ?? 7)));
  const ease = Math.max(1, Math.min(10, Math.round(input.ease ?? 7)));
  const iceScore = Number(((impact + confidenceIce + ease) / 3).toFixed(2));
  const priorityTier: 'p1_ship_now' | 'p2_queue_next' | 'p3_backlog' =
    iceScore >= 7.5 ? 'p1_ship_now' : iceScore >= 5.5 ? 'p2_queue_next' : 'p3_backlog';

  return {
    baseline_rate: Number(p1.toFixed(6)),
    target_rate: Number(p2.toFixed(6)),
    min_detectable_effect_rel: Number(mdeRel.toFixed(4)),
    mde_absolute_delta: Number(delta.toFixed(6)),
    variants,
    confidence: Number(confidence.toFixed(4)),
    power: Number(power.toFixed(4)),
    alpha_adjusted: Number(alphaAdj.toFixed(6)),
    z_alpha: Number(zAlpha.toFixed(4)),
    z_power: Number(zPower.toFixed(4)),
    sample_per_arm: samplePerArm,
    total_sample: totalSample,
    daily_visitors: dailyVisitors,
    estimated_days: estimatedDays,
    recommended_min_days: recommendedMinDays,
    feasibility,
    peeking_warning: peekingWarning,
    ice: {
      impact,
      confidence: confidenceIce,
      ease,
      score: iceScore,
      priority_tier: priorityTier,
    },
  };
}

// ============================================================================
// 6. Shared Product Marketing Context (10-Section Rain GTM Truth)
// ============================================================================

export interface MarketingContextPersona {
  role: string;
  cares_about: string;
  challenge: string;
  promised_value: string;
}

export interface MarketingContextObjection {
  objection: string;
  response: string;
}

export interface MarketingContextLearning {
  date: string;
  learning: string;
  evidence: string;
  applies_to: string;
  status: 'active' | 'watch' | 'retired';
}

export interface ProductMarketingContextRecord {
  tenant_id: string;
  version: number;
  product_overview: {
    one_liner: string;
    description: string;
    category: string;
    business_model: string;
  };
  icp: {
    target_companies: string;
    decision_makers: string;
    primary_use_case: string;
    jobs_to_be_done: string[];
  };
  personas: MarketingContextPersona[];
  pains: {
    core_problem: string;
    alternative_gaps: string[];
    cost_of_inaction: string;
    emotional_tension: string;
  };
  differentiation: {
    key_differentiators: string[];
    mechanism: string;
    competitive_alternatives: string[];
  };
  proof_points: {
    metrics: string[];
    customer_evidence: string[];
    trust_controls: string[];
  };
  objections: MarketingContextObjection[];
  anti_personas: string[];
  brand_voice: {
    attributes: string[];
    tone_notes: string;
    terms_to_use: string[];
    terms_to_avoid: string[];
  };
  verbatim_buyer_language: {
    problem_phrases: string[];
    solution_phrases: string[];
  };
  learnings: MarketingContextLearning[];
  changelog: Array<{
    version: number;
    date: string;
    summary: string;
  }>;
  updated_at: string;
  updated_by: string;
}

export function defaultProductMarketingContext(
  tenantId: string,
  nowStr: string,
): ProductMarketingContextRecord {
  const isoDate = nowStr.slice(0, 10);
  return {
    tenant_id: tenantId,
    version: 1,
    product_overview: {
      one_liner:
        'Elephant is the approval-gated enterprise GTM workspace powered by verified Rain playbooks, cited account research, and built-in booking links.',
      description:
        'Revenue teams use Elephant to research accounts with verbatim citations, draft human-approved multilingual outreach, publish personalized proof rooms, and close contracts with audit-ready security provenance.',
      category: 'Sovereign Enterprise GTM & Revenue Execution Workspace',
      business_model: 'Annual B2B workspace subscription with Rain Playbook creator royalties',
    },
    icp: {
      target_companies:
        'Series B to Series D European FinTech, InsurTech, and B2B SaaS teams (100 to 2,500 employees) selling to regulated enterprise buyers.',
      decision_makers: 'Chief Revenue Officer, VP Revenue Operations, Head of Enterprise Sales, CISO',
      primary_use_case:
        'Replacing noisy automated outreach blasts with cited, human-approved multi-channel GTM execution that clears EU InfoSec and GDPR review.',
      jobs_to_be_done: [
        'Launch researched EMEA outbound without burning sender domains or brand reputation',
        'Arm enterprise champions with personalized proof rooms, ROI math, and fast DPA signoff',
        'Codify winning sales and positioning playbooks across EN, FR, ES, and PT reps',
      ],
    },
    personas: [
      {
        role: 'VP Revenue Operations',
        cares_about: 'Pipeline attribution, deliverability hygiene, clean CRM data, rep adoption',
        challenge: 'Fragmented point tools and unsupervised AI sequences inflating bounce rates',
        promised_value: 'Single approval-gated GTM ledger with deterministic fit scoring and clean attribution',
      },
      {
        role: 'Head of Enterprise Sales',
        cares_about: 'Qualified executive meetings, multi-threaded deal velocity, champion enablement',
        challenge: 'Reps spend hours researching accounts yet still sound generic to skeptical CFOs',
        promised_value: 'Verbatim cited account briefs paired with verified Rain objection and closing playbooks',
      },
      {
        role: 'CISO / Legal & Procurement',
        cares_about: 'Tenant isolation, GDPR erasure hygiene, zero unauthorized data egress',
        challenge: 'Shadow AI outreach tools sending unreviewed messages with opaque data retention',
        promised_value: 'SHA-256 approval hashes, hash-chained audit logs, and one-click GDPR tombstones',
      },
    ],
    pains: {
      core_problem:
        'Generic automated outbound destroys executive trust in regulated European markets while manual enterprise personalization fails to scale.',
      alternative_gaps: [
        'Mass sequencing tools optimize volume over accuracy and trigger domain spam filters',
        'Standalone AI writers fabricate claims with no source provenance or brand memory',
        'Point CRMs and doc tools disconnect research, outreach approval, booking, and contract signature',
      ],
      cost_of_inaction:
        'Stalled enterprise pipelines, 60-day security review delays, and shrinking reply rates across high-value accounts.',
      emotional_tension:
        'Revenue leaders fear one careless AI blast will embarrass their founders in front of a flagship CFO prospect.',
    },
    differentiation: {
      key_differentiators: [
        'Human-approved dispatch with cryptographic SHA-256 approval hashes on every message',
        '32+ verified Rain Playbooks covering outbound, CRO, copy rigor, pricing, and enterprise closing',
        'Integrated personalized proof rooms, round-robin Elephant Booking, and Elephant Sign execution',
      ],
      mechanism:
        'Combines strict tenant isolation, verbatim public observation citations, and structured Rain Advisory Council review before high-stakes GTM actions ship.',
      competitive_alternatives: [
        'Legacy high-volume email sequencers',
        'Manual spreadsheet plus disconnected CRM and slide decks',
        'Unsupervised black-box outbound bots',
      ],
    },
    proof_points: {
      metrics: [
        '100% human-approved dispatch with tamper-evident SHA-256 audit chain verification',
        'Sub-115-word executive email rigor with zero AI-tell phrasing',
        'Unified EN, FR, ES, and PT GTM playbooks with built-in round-robin booking links',
      ],
      customer_evidence: [
        'Adopted by European FinTech and InsurTech revenue teams selling into regulated committees',
        'Shortens InfoSec and GDPR review cycles by packaging DPA and audit proof upfront',
      ],
      trust_controls: [
        'Tenant-isolated edge storage with zero cross-tenant training',
        'Hard daily mailbox pacing caps plus DNS SPF/DKIM/DMARC verification',
        'GDPR one-click contact erasure with immutable audit tombstones',
      ],
    },
    objections: [
      {
        objection: 'We cannot risk unsupervised AI emailing our enterprise prospects.',
        response:
          'Elephant enforces mandatory human approval with SHA-256 content hashes before any message dispatches. Zero unsolicited background sends ever occur.',
      },
      {
        objection: 'Our legal team blocks new GTM tools over EU GDPR and security provenance.',
        response:
          'Every workspace includes tenant-isolated storage, verifiable audit chains, suppression enforcement, and one-click GDPR erasure out of the box.',
      },
      {
        objection: 'We already have a CRM and sequence tool.',
        response:
          'Elephant pairs cited research, verified Rain playbooks, proof rooms, and booking links in one governed workflow so reps stop stitching five tabs together.',
      },
    ],
    anti_personas: [
      'High-volume consumer spam operations seeking unverified scraped list blasts',
      'Teams wanting zero human review over outbound executive communications',
    ],
    brand_voice: {
      attributes: [
        'Direct and peer-level (writes like a sharp founder or operator, never a hype brochure)',
        'Evidence-backed (anchors claims in concrete observations, dates, and numbers)',
        'Calm authority (respects buyer intelligence and names trade-offs honestly)',
      ],
      tone_notes:
        'Concise paragraphs, zero em dashes, zero filler superlatives. Adjust formality cleanly across EN, FR, ES, and PT executive norms.',
      terms_to_use: [
        'Elephant',
        'Rain Playbooks',
        'approval-gated',
        'verbatim citation',
        'proof room',
        'Elephant Booking',
      ],
      terms_to_avoid: [
        'game-changing',
        'revolutionary',
        '10x',
        'synergy',
        'unlock the power of',
        'I hope this email finds you well',
      ],
    },
    verbatim_buyer_language: {
      problem_phrases: [
        'Our reps burn flagship accounts with templates that obviously came from an AI bot.',
        'Security and Legal stall our best deals for six weeks every quarter.',
        'We have five tools and still cannot prove which playbook actually booked the CFO meeting.',
      ],
      solution_phrases: [
        'Every outbound note cites a real public milestone and waits for our signoff.',
        'Our champion forwarded the proof room and booking link straight to the CFO.',
      ],
    },
    learnings: [
      {
        date: isoDate,
        learning: 'Openers citing a verbatim public milestone with a single low-friction question outperform feature summaries.',
        evidence: 'Baseline EMEA FinTech cohort: higher positive reply rate and zero spam complaints.',
        applies_to: 'email, linkedin, executive outreach',
        status: 'active',
      },
      {
        date: isoDate,
        learning: 'Placing GDPR and audit-hash proof adjacent to the CTA accelerates enterprise discovery bookings.',
        evidence: 'Regulated FinTech & InsurTech buyer reviews across Paris and London.',
        applies_to: 'landing pages, objection handling, proposals',
        status: 'active',
      },
    ],
    changelog: [
      {
        version: 1,
        date: isoDate,
        summary: 'Initial Rain & Elephant Product Marketing Context baseline.',
      },
    ],
    updated_at: nowStr,
    updated_by: 'system',
  };
}

export function formatMarketingContextForPrompt(ctx: ProductMarketingContextRecord): string {
  return [
    `Product: ${ctx.product_overview.one_liner}`,
    `Category: ${ctx.product_overview.category}`,
    `ICP: ${ctx.icp.target_companies} | Buyers: ${ctx.icp.decision_makers}`,
    `Core Pain: ${ctx.pains.core_problem}`,
    `Differentiation: ${ctx.differentiation.key_differentiators.join('; ')}`,
    `Proof: ${ctx.proof_points.metrics.join('; ')}`,
    `Voice: ${ctx.brand_voice.attributes.join('; ')}`,
  ].join('\n');
}

// ============================================================================
// 7. Local D1 Record Helpers (Zero Dependency on store.ts Collection Union)
// ============================================================================

const COLLECTION_COUNCIL_RUNS = 'council_runs';
const COLLECTION_MARKETING_CONTEXT = 'marketing_context';

async function readEdgeRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: string,
  id: string,
): Promise<T | null> {
  const row = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? AND id = ?',
    )
    .bind(tenantId, collection, id)
    .first<{ data_json: string }>();
  if (!row) return null;
  return JSON.parse(row.data_json) as T;
}

async function listEdgeRecordsDesc<T>(
  d1: D1Database,
  tenantId: string,
  collection: string,
  limit = 50,
): Promise<T[]> {
  const clamped = Math.max(1, Math.min(200, Math.floor(limit)));
  const { results } = await d1
    .prepare(
      'SELECT data_json FROM _gtm_edge_records WHERE tenant_id = ? AND collection = ? ORDER BY created_at DESC, id DESC LIMIT ?',
    )
    .bind(tenantId, collection, clamped)
    .all<{ data_json: string }>();
  return results.map((r) => JSON.parse(r.data_json) as T);
}

async function writeEdgeRecord<T>(
  d1: D1Database,
  tenantId: string,
  collection: string,
  id: string,
  data: T,
  createdAt: string,
  updatedAt = createdAt,
): Promise<T> {
  await d1
    .prepare(
      `INSERT INTO _gtm_edge_records (tenant_id, collection, id, data_json, is_sample, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(tenant_id, collection, id)
       DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
    )
    .bind(tenantId, collection, id, JSON.stringify(data), createdAt, updatedAt)
    .run();
  return data;
}

// ============================================================================
// 8. Route Handler for Council, Shared Brand Context & A/B Calculator
// ============================================================================

export interface CouncilAndContextRouteInput {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  workersAi?: WorkersAiRunner | undefined;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errResponse(status: number, code: string, error: string): Response {
  return jsonResponse(
    {
      code,
      error,
      request_id: crypto.randomUUID(),
    },
    status,
  );
}

async function parseJsonBody<T>(c: Context<AppEnv>): Promise<T | null> {
  const raw = await c.req.text();
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function handleCouncilAndContextRoute(
  input: CouncilAndContextRouteInput,
): Promise<Response | null> {
  const { c, d1, tenantId, user, nowMs, workersAi } = input;
  const method = input.method.toUpperCase();
  const normalized = `/${input.path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  const nowStr = nowIso(nowMs);

  // GET /council/personas
  if (normalized === '/council/personas' && method === 'GET') {
    return jsonResponse({
      personas: RAIN_COUNCIL_PERSONAS,
      triads: RAIN_COUNCIL_TRIADS,
      modes: [
        { id: 'full', label: 'Full 3-Round', description: 'Restate gate, blind Round 1, cross-examination Round 2, enforcement scan, weighted verdict' },
        { id: 'quick', label: 'Quick 2-Round', description: 'Rapid restate + analysis and crystallized final positions without cross-examination' },
        { id: 'duo', label: 'Duo Dialectic', description: 'Direct 2-advisor polarity debate highlighting the core irreducible tension' },
      ],
    });
  }

  // GET /council/runs
  if (normalized === '/council/runs' && method === 'GET') {
    await ensureSchema(d1);
    const runs = await listEdgeRecordsDesc<CouncilDeliberationResult>(
      d1,
      tenantId,
      COLLECTION_COUNCIL_RUNS,
      40,
    );
    return jsonResponse({ runs });
  }

  // POST /council/deliberate
  if (normalized === '/council/deliberate' && method === 'POST') {
    const body = await parseJsonBody<{
      question?: string;
      context?: string;
      mode?: string;
      triad?: string;
      persona_ids?: string[];
      use_marketing_context?: boolean;
    }>(c);
    if (!body || typeof body.question !== 'string' || body.question.trim().length < 5) {
      return errResponse(
        400,
        'validation_error',
        'A deliberation question of at least 5 characters is required.',
      );
    }

    await ensureSchema(d1);
    const mode: CouncilMode =
      body.mode === 'quick' || body.mode === 'duo' || body.mode === 'full' ? body.mode : 'full';

    let mergedContext = body.context?.trim() ?? '';
    if (body.use_marketing_context !== false) {
      const savedCtx =
        (await readEdgeRecord<ProductMarketingContextRecord>(
          d1,
          tenantId,
          COLLECTION_MARKETING_CONTEXT,
          'default',
        )) ?? defaultProductMarketingContext(tenantId, nowStr);
      const formatted = formatMarketingContextForPrompt(savedCtx);
      mergedContext = mergedContext ? `${mergedContext}\n\n${formatted}` : formatted;
    }

    const result = await runCouncilDeliberation({
      question: body.question.trim(),
      context: mergedContext || undefined,
      mode,
      triad: body.triad?.trim() || undefined,
      personaIds: Array.isArray(body.persona_ids) ? body.persona_ids : undefined,
      workersAi,
      nowStr,
    });

    await writeEdgeRecord(
      d1,
      tenantId,
      COLLECTION_COUNCIL_RUNS,
      result.id,
      result,
      nowStr,
      nowStr,
    );

    await appendAudit(d1, {
      tenantId,
      action: 'council.deliberation_completed',
      actorId: user.email,
      entityType: 'council_run',
      entityId: result.id,
      payload: {
        mode: result.mode,
        triad_id: result.triad_id,
        consensus_reached: result.consensus_reached,
        dissent_count: result.enforcement_scan.dissent_count,
        synthesis_source: result.synthesis_source,
      },
      createdAt: nowStr,
    });

    return jsonResponse(result, 201);
  }

  // GET /workspace/marketing-context
  if (normalized === '/workspace/marketing-context' && method === 'GET') {
    await ensureSchema(d1);
    let record = await readEdgeRecord<ProductMarketingContextRecord>(
      d1,
      tenantId,
      COLLECTION_MARKETING_CONTEXT,
      'default',
    );
    if (!record) {
      record = defaultProductMarketingContext(tenantId, nowStr);
      await writeEdgeRecord(
        d1,
        tenantId,
        COLLECTION_MARKETING_CONTEXT,
        'default',
        record,
        nowStr,
        nowStr,
      );
    }
    return jsonResponse(record);
  }

  // PUT /workspace/marketing-context
  if (normalized === '/workspace/marketing-context' && method === 'PUT') {
    const body = await parseJsonBody<
      Partial<ProductMarketingContextRecord> & { changelog_note?: string }
    >(c);
    if (!body) {
      return errResponse(400, 'invalid_json', 'Request body must be valid JSON.');
    }

    await ensureSchema(d1);
    const existing =
      (await readEdgeRecord<ProductMarketingContextRecord>(
        d1,
        tenantId,
        COLLECTION_MARKETING_CONTEXT,
        'default',
      )) ?? defaultProductMarketingContext(tenantId, nowStr);

    const nextVersion = existing.version + 1;
    const isoDate = nowStr.slice(0, 10);
    const note = sanitizeNoEmDash(
      body.changelog_note?.trim() || 'Updated shared Product Marketing Context sections.',
    );

    const updated: ProductMarketingContextRecord = {
      tenant_id: tenantId,
      version: nextVersion,
      product_overview: body.product_overview
        ? {
            one_liner: sanitizeNoEmDash(
              body.product_overview.one_liner ?? existing.product_overview.one_liner,
            ),
            description: sanitizeNoEmDash(
              body.product_overview.description ?? existing.product_overview.description,
            ),
            category: sanitizeNoEmDash(
              body.product_overview.category ?? existing.product_overview.category,
            ),
            business_model: sanitizeNoEmDash(
              body.product_overview.business_model ?? existing.product_overview.business_model,
            ),
          }
        : existing.product_overview,
      icp: body.icp
        ? {
            target_companies: sanitizeNoEmDash(
              body.icp.target_companies ?? existing.icp.target_companies,
            ),
            decision_makers: sanitizeNoEmDash(
              body.icp.decision_makers ?? existing.icp.decision_makers,
            ),
            primary_use_case: sanitizeNoEmDash(
              body.icp.primary_use_case ?? existing.icp.primary_use_case,
            ),
            jobs_to_be_done: Array.isArray(body.icp.jobs_to_be_done)
              ? body.icp.jobs_to_be_done.map(sanitizeNoEmDash).filter(Boolean)
              : existing.icp.jobs_to_be_done,
          }
        : existing.icp,
      personas: Array.isArray(body.personas)
        ? body.personas
            .filter((p) => p && typeof p.role === 'string' && p.role.trim().length > 0)
            .map((p) => ({
              role: sanitizeNoEmDash(p.role),
              cares_about: sanitizeNoEmDash(p.cares_about ?? ''),
              challenge: sanitizeNoEmDash(p.challenge ?? ''),
              promised_value: sanitizeNoEmDash(p.promised_value ?? ''),
            }))
        : existing.personas,
      pains: body.pains
        ? {
            core_problem: sanitizeNoEmDash(body.pains.core_problem ?? existing.pains.core_problem),
            alternative_gaps: Array.isArray(body.pains.alternative_gaps)
              ? body.pains.alternative_gaps.map(sanitizeNoEmDash).filter(Boolean)
              : existing.pains.alternative_gaps,
            cost_of_inaction: sanitizeNoEmDash(
              body.pains.cost_of_inaction ?? existing.pains.cost_of_inaction,
            ),
            emotional_tension: sanitizeNoEmDash(
              body.pains.emotional_tension ?? existing.pains.emotional_tension,
            ),
          }
        : existing.pains,
      differentiation: body.differentiation
        ? {
            key_differentiators: Array.isArray(body.differentiation.key_differentiators)
              ? body.differentiation.key_differentiators.map(sanitizeNoEmDash).filter(Boolean)
              : existing.differentiation.key_differentiators,
            mechanism: sanitizeNoEmDash(
              body.differentiation.mechanism ?? existing.differentiation.mechanism,
            ),
            competitive_alternatives: Array.isArray(body.differentiation.competitive_alternatives)
              ? body.differentiation.competitive_alternatives.map(sanitizeNoEmDash).filter(Boolean)
              : existing.differentiation.competitive_alternatives,
          }
        : existing.differentiation,
      proof_points: body.proof_points
        ? {
            metrics: Array.isArray(body.proof_points.metrics)
              ? body.proof_points.metrics.map(sanitizeNoEmDash).filter(Boolean)
              : existing.proof_points.metrics,
            customer_evidence: Array.isArray(body.proof_points.customer_evidence)
              ? body.proof_points.customer_evidence.map(sanitizeNoEmDash).filter(Boolean)
              : existing.proof_points.customer_evidence,
            trust_controls: Array.isArray(body.proof_points.trust_controls)
              ? body.proof_points.trust_controls.map(sanitizeNoEmDash).filter(Boolean)
              : existing.proof_points.trust_controls,
          }
        : existing.proof_points,
      objections: Array.isArray(body.objections)
        ? body.objections
            .filter((o) => o && typeof o.objection === 'string' && o.objection.trim().length > 0)
            .map((o) => ({
              objection: sanitizeNoEmDash(o.objection),
              response: sanitizeNoEmDash(o.response ?? ''),
            }))
        : existing.objections,
      anti_personas: Array.isArray(body.anti_personas)
        ? body.anti_personas.map(sanitizeNoEmDash).filter(Boolean)
        : existing.anti_personas,
      brand_voice: body.brand_voice
        ? {
            attributes: Array.isArray(body.brand_voice.attributes)
              ? body.brand_voice.attributes.map(sanitizeNoEmDash).filter(Boolean)
              : existing.brand_voice.attributes,
            tone_notes: sanitizeNoEmDash(
              body.brand_voice.tone_notes ?? existing.brand_voice.tone_notes,
            ),
            terms_to_use: Array.isArray(body.brand_voice.terms_to_use)
              ? body.brand_voice.terms_to_use.map(sanitizeNoEmDash).filter(Boolean)
              : existing.brand_voice.terms_to_use,
            terms_to_avoid: Array.isArray(body.brand_voice.terms_to_avoid)
              ? body.brand_voice.terms_to_avoid.map(sanitizeNoEmDash).filter(Boolean)
              : existing.brand_voice.terms_to_avoid,
          }
        : existing.brand_voice,
      verbatim_buyer_language: body.verbatim_buyer_language
        ? {
            problem_phrases: Array.isArray(body.verbatim_buyer_language.problem_phrases)
              ? body.verbatim_buyer_language.problem_phrases.map(sanitizeNoEmDash).filter(Boolean)
              : existing.verbatim_buyer_language.problem_phrases,
            solution_phrases: Array.isArray(body.verbatim_buyer_language.solution_phrases)
              ? body.verbatim_buyer_language.solution_phrases.map(sanitizeNoEmDash).filter(Boolean)
              : existing.verbatim_buyer_language.solution_phrases,
          }
        : existing.verbatim_buyer_language,
      learnings: Array.isArray(body.learnings)
        ? body.learnings
            .filter((l) => l && typeof l.learning === 'string' && l.learning.trim().length > 0)
            .slice(0, 30)
            .map((l) => ({
              date: l.date || isoDate,
              learning: sanitizeNoEmDash(l.learning),
              evidence: sanitizeNoEmDash(l.evidence ?? ''),
              applies_to: sanitizeNoEmDash(l.applies_to ?? 'all channels'),
              status:
                l.status === 'watch' || l.status === 'retired' || l.status === 'active'
                  ? l.status
                  : 'active',
            }))
        : existing.learnings,
      changelog: [{ version: nextVersion, date: isoDate, summary: note }, ...existing.changelog].slice(
        0,
        25,
      ),
      updated_at: nowStr,
      updated_by: user.email,
    };

    await writeEdgeRecord(
      d1,
      tenantId,
      COLLECTION_MARKETING_CONTEXT,
      'default',
      updated,
      existing.updated_at,
      nowStr,
    );

    await appendAudit(d1, {
      tenantId,
      action: 'workspace.marketing_context_updated',
      actorId: user.email,
      entityType: 'marketing_context',
      entityId: 'default',
      payload: { version: updated.version, note },
      createdAt: nowStr,
    });

    return jsonResponse(updated);
  }

  // POST /skills/ab-calculator
  if (normalized === '/skills/ab-calculator' && method === 'POST') {
    const body = await parseJsonBody<Partial<AbSampleSizeInput>>(c);
    if (
      !body ||
      typeof body.baseline_rate !== 'number' ||
      !Number.isFinite(body.baseline_rate) ||
      body.baseline_rate <= 0 ||
      typeof body.min_detectable_effect_rel !== 'number' ||
      !Number.isFinite(body.min_detectable_effect_rel) ||
      body.min_detectable_effect_rel <= 0 ||
      typeof body.daily_visitors !== 'number' ||
      !Number.isFinite(body.daily_visitors) ||
      body.daily_visitors <= 0
    ) {
      return errResponse(
        400,
        'validation_error',
        'baseline_rate, min_detectable_effect_rel, and daily_visitors must be positive numbers.',
      );
    }

    const result = computeAbSampleSize({
      baseline_rate: body.baseline_rate,
      min_detectable_effect_rel: body.min_detectable_effect_rel,
      daily_visitors: body.daily_visitors,
      variants: body.variants,
      confidence: body.confidence,
      power: body.power,
      impact: body.impact,
      confidence_ice: body.confidence_ice,
      ease: body.ease,
    });
    return jsonResponse(result);
  }

  return null;
}
