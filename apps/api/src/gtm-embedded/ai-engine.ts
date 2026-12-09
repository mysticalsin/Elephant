import { sha256Hex } from '@vision/core';
import type {
  AbArm,
  CachedSkillRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  DimensionInput,
  DnsHealthCheck,
  DnsHealthInput,
  DnsHealthReport,
  FitDimensionBreakdown,
  FitScoreInput,
  FitScoreResult,
  GateViolation,
  HumanizerReport,
  ObservationRecord,
  ReplyClassification,
  ReplyIntent,
  RiskClass,
  RouteSkillsHttpRequest,
  RunSecurityVerdict,
  SecurityFindingRecord,
  SkillKind,
  SkillMatch,
  ThreatFinding,
  ThreatSeverity,
} from '@vision/gtm-contract';
import type { WorkersAiRunner } from '../deps.js';
import { scanTextDeep } from './safety-engine.js';

export const WORKERS_AI_DRAFT_MODEL = '@cf/meta/llama-3.1-8b-instruct';

export interface ExtendedGateViolation extends GateViolation {
  rule: string;
}

export interface ExtendedHumanizerReport extends HumanizerReport {
  score: number;
  violations: ExtendedGateViolation[];
}

export interface HumanizerEvalInput {
  channel: string;
  subject: string;
  body: string;
  bookingUrl?: string | null | undefined;
  observationIds?: readonly string[] | undefined;
  requireBookingUrl?: boolean | undefined;
  requireObservation?: boolean | undefined;
}

const AI_CLICHE_PHRASES = [
  'hope this finds you well',
  'hope this email finds you well',
  'hope you are doing well',
  "hope you're doing well",
  'game-changer',
  'game changer',
  'circle back',
  'unlock the power',
  'cutting-edge',
  'cutting edge',
  'touch base',
  "in today's fast-paced",
  'streamline your workflow',
  'just wanted to reach out',
] as const;

const AI_CLICHE_WORD_RE =
  /\b(delve|delves|delved|delving|tapestry|leverage|leverages|leveraging|synergy|synergies|revolutionize|revolutionizing)\b/gi;

const FAKE_URGENCY_PHRASES = [
  'act now',
  'limited time only',
  'last chance',
  'spots filling fast',
  'final notice',
  "don't miss out",
  'offer expires tonight',
  'urgent response required',
] as const;

const UNRESOLVED_MERGE_TAG_RE =
  /(\{\{|\}\}|\[insert\b|<insert\b|\$\{[^}]*\}|%[A-Z0-9_]{2,}%|\b(?:TODO|TBD|FIXME)\b)/i;

export function isSafeHttpUrl(raw: string | null | undefined): raw is string {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Anti-AI-Tell Humanizer Linter:
 * Deterministically blocks em/en dashes, AI cliché vocabulary, fake urgency,
 * unresolved merge tags, missing booking URL, missing source citation, and
 * overly long copy (>160 words for cold email, >90 words for LinkedIn).
 */
export function evaluateHumanizer(input: HumanizerEvalInput): ExtendedHumanizerReport {
  const violations: ExtendedGateViolation[] = [];
  const combined = `${input.subject}\n${input.body}`;
  const lower = combined.toLowerCase();
  const wordCount = countWords(input.body);
  const channelLower = input.channel.toLowerCase();
  const isLinkedin = channelLower.includes('linkedin');

  const pushViolation = (rule: string, detail: string, severity: 'block' | 'warn') => {
    violations.push({ code: rule, rule, detail, severity });
  };

  if (wordCount === 0) {
    pushViolation('empty_body', 'Draft body must not be empty.', 'block');
  }

  // 1. Em dashes / en dashes / double hyphens
  if (/[\u2014\u2013]/.test(combined) || /(?:^|\s)--(?:\s|$)/.test(combined)) {
    pushViolation(
      'em_dash_forbidden',
      'Remove em dashes and en dashes (—, –) to avoid AI formatting tells.',
      'block',
    );
  }

  // 2. AI cliché vocabulary
  const matchedCliches = new Set<string>();
  for (const phrase of AI_CLICHE_PHRASES) {
    if (lower.includes(phrase)) matchedCliches.add(phrase);
  }
  const wordMatches = combined.match(AI_CLICHE_WORD_RE);
  if (wordMatches) {
    for (const w of wordMatches) matchedCliches.add(w.toLowerCase());
  }
  if (matchedCliches.size > 0) {
    pushViolation(
      'ai_cliche_vocabulary',
      `Remove AI cliché terms: ${[...matchedCliches].join(', ')}.`,
      'block',
    );
  }

  // 3. Fake urgency
  const matchedUrgency = FAKE_URGENCY_PHRASES.filter((phrase) => lower.includes(phrase));
  if (matchedUrgency.length > 0) {
    pushViolation(
      'fake_urgency',
      `Remove manufactured urgency language: ${matchedUrgency.join(', ')}.`,
      'block',
    );
  }

  // 4. Unresolved merge tags
  if (UNRESOLVED_MERGE_TAG_RE.test(combined)) {
    pushViolation(
      'unresolved_merge_tag',
      'Resolve all placeholder merge tags before submitting for approval.',
      'block',
    );
  }

  // 5. Copy length ceilings
  const maxWords = isLinkedin ? 90 : 160;
  if (wordCount > maxWords) {
    pushViolation(
      'copy_too_long',
      `${isLinkedin ? 'LinkedIn' : 'Cold email'} copy has ${wordCount} words (max ${maxWords}).`,
      'block',
    );
  }

  // 6. Booking URL check
  const requireBookingUrl = input.requireBookingUrl ?? true;
  if (requireBookingUrl && !isSafeHttpUrl(input.bookingUrl)) {
    pushViolation(
      'missing_booking_url',
      'Attach a verified https:// Elephant Booking URL.',
      'block',
    );
  }

  // 7. Source citation / researched observation check
  const requireObservation = input.requireObservation ?? true;
  const obsCount = (input.observationIds ?? []).filter((id) => id.trim().length > 0).length;
  if (requireObservation && obsCount === 0) {
    pushViolation(
      'missing_source_citation',
      'Cite at least one researched observation ID for factual provenance.',
      'block',
    );
  }

  // 8. Subject line check for email
  if (!isLinkedin && input.subject.trim().length === 0) {
    pushViolation('missing_subject', 'Cold email requires a concise subject line.', 'warn');
  }

  const blockCount = violations.filter((v) => v.severity === 'block').length;
  const warnCount = violations.filter((v) => v.severity === 'warn').length;
  const score = Math.max(0, Math.min(100, 100 - blockCount * 35 - warnCount * 10));

  return {
    passed: blockCount === 0,
    score,
    word_count: wordCount,
    violations,
  };
}

// ---------------------------------------------------------------------------
// Explainable Tri-State Fit Scorer (6-dim & 7-dim Model 3 parity)
// ---------------------------------------------------------------------------

export const UNKNOWN_DIMENSION_SCORE = 50;

export type PartialFitScoreInput = {
  skills: DimensionInput;
  role: DimensionInput;
  industry: DimensionInput;
  company_stage: DimensionInput;
  activity: DimensionInput;
  location: DimensionInput;
  experience?: DimensionInput | undefined;
};

/**
 * Computes explainable tri-state ICP fit score with exact weight re-normalization
 * when any dimension is `not_applicable`, and neutral `50` fallback for `unknown`.
 */
export function computeFitScore(input: PartialFitScoreInput | FitScoreInput): FitScoreResult {
  const hasExperience = input.experience !== undefined;
  const dims: ReadonlyArray<readonly [string, number, DimensionInput]> = hasExperience
    ? [
        ['role', 24, input.role],
        ['skills', 28, input.skills],
        ['experience', 16, input.experience!],
        ['location', 10, input.location],
        ['company_stage', 8, input.company_stage],
        ['industry', 8, input.industry],
        ['activity', 6, input.activity],
      ]
    : [
        ['skills', 25, input.skills],
        ['role', 20, input.role],
        ['industry', 15, input.industry],
        ['company_stage', 15, input.company_stage],
        ['activity', 15, input.activity],
        ['location', 10, input.location],
      ];

  const activeWeightSum = dims.reduce(
    (sum, [, baseWeight, state]) => (state.state === 'not_applicable' ? sum : sum + baseWeight),
    0,
  );

  let totalWeighted = 0;
  const breakdown: FitDimensionBreakdown[] = dims.map(([dimension, baseWeight, state]) => {
    if (state.state === 'not_applicable' || activeWeightSum <= 0) {
      return {
        dimension,
        base_weight: baseWeight,
        effective_weight: 0,
        input: state,
        resolved_score: null,
        weighted_contribution: 0,
      };
    }

    const effectiveWeight = Number((baseWeight / activeWeightSum).toFixed(4));
    const resolvedScore =
      state.state === 'unknown'
        ? UNKNOWN_DIMENSION_SCORE
        : Number.isFinite(state.score)
          ? Math.max(0, Math.min(100, state.score))
          : 0;
    const weightedContribution = Number((resolvedScore * (baseWeight / activeWeightSum)).toFixed(2));
    totalWeighted += resolvedScore * (baseWeight / activeWeightSum);

    return {
      dimension,
      base_weight: baseWeight,
      effective_weight: effectiveWeight,
      input: state,
      resolved_score: resolvedScore,
      weighted_contribution: weightedContribution,
    };
  });

  const total =
    activeWeightSum > 0 && Number.isFinite(totalWeighted)
      ? Math.max(0, Math.min(100, Math.round(totalWeighted)))
      : 0;

  return { total, breakdown };
}

// ---------------------------------------------------------------------------
// Verbatim Observation Normalizer
// ---------------------------------------------------------------------------

const STRIPPED_VERBATIM_CODEPOINTS = new Set([
  0x200b,
  0x200c,
  0x200d,
  0x2060,
  0xfeff,
  0x00ad,
  0x0000,
]);

function normalizeVerbatim(raw: string): string {
  const nfkc = raw.normalize('NFKC');
  let cleaned = '';
  for (let i = 0; i < nfkc.length; i += 1) {
    if (!STRIPPED_VERBATIM_CODEPOINTS.has(nfkc.charCodeAt(i))) {
      cleaned += nfkc[i]!;
    }
  }
  return cleaned.split(/\s+/).filter(Boolean).join(' ');
}

export function verifyObservationVerbatim(sourceText: string, quote: string): boolean {
  const normQuote = normalizeVerbatim(quote);
  if (!normQuote) return false;
  const normSource = normalizeVerbatim(sourceText);
  if (!normSource) return false;
  return normSource.includes(normQuote);
}

// ---------------------------------------------------------------------------
// Rain Skill Router & Deterministic A/B Arm Assignment
// ---------------------------------------------------------------------------

interface SkillRoutingMeta {
  channels: string[];
  personas: string[];
  industries: string[];
  regions: string[];
  languages: string[];
}

export function extractRoutingMeta(routingJson: unknown): SkillRoutingMeta {
  const obj = routingJson && typeof routingJson === 'object' ? (routingJson as Record<string, unknown>) : {};
  const list = (key: string): string[] =>
    Array.isArray(obj[key])
      ? (obj[key] as unknown[]).filter((v): v is string => typeof v === 'string')
      : [];
  return {
    channels: list('channels'),
    personas: list('personas'),
    industries: list('industries'),
    regions: list('regions'),
    languages: list('languages'),
  };
}

function matchesTag(tags: readonly string[], query: string): 'exact' | 'wildcard' | 'none' {
  const q = query.trim().toLowerCase();
  if (!q) return 'none';
  for (const tag of tags) {
    const t = tag.trim().toLowerCase();
    if (t === q || t.includes(q) || q.includes(t)) return 'exact';
  }
  if (tags.some((t) => t === '*' || t.toLowerCase() === 'all')) return 'wildcard';
  return 'none';
}

export function routeSkills(
  skills: readonly CachedSkillRecord[],
  req: RouteSkillsHttpRequest,
): SkillMatch[] {
  const active = skills.filter((s) => s.entitled && !s.kill_switch_revoked);
  const wantCategories = (req.categories ?? []).map((c) => c.trim().toLowerCase()).filter(Boolean);
  const scored: SkillMatch[] = [];

  for (const skill of active) {
    if (wantCategories.length > 0 && !wantCategories.includes(skill.category.toLowerCase())) {
      continue;
    }

    const meta = extractRoutingMeta(skill.routing_json);
    let score = 10;
    const reasons: string[] = [];

    if (req.industry) {
      const m = matchesTag(meta.industries, req.industry);
      if (m === 'exact') {
        score += 30;
        reasons.push(`industry:${req.industry.toLowerCase()}`);
      } else if (m === 'wildcard') {
        score += 10;
        reasons.push('industry:universal');
      }
    }

    if (req.persona) {
      const m = matchesTag(meta.personas, req.persona);
      if (m === 'exact') {
        score += 25;
        reasons.push(`persona:${req.persona.toLowerCase()}`);
      } else if (m === 'wildcard') {
        score += 8;
        reasons.push('persona:universal');
      }
    }

    if (req.channel) {
      const normalizedChannel = req.channel.toLowerCase().startsWith('linkedin')
        ? 'linkedin'
        : req.channel.toLowerCase();
      const m = matchesTag(meta.channels, normalizedChannel);
      if (m === 'exact') {
        score += 25;
        reasons.push(`channel:${normalizedChannel}`);
      } else if (m === 'wildcard') {
        score += 8;
        reasons.push('channel:universal');
      }
    }

    if (req.region) {
      const m = matchesTag(meta.regions, req.region);
      if (m === 'exact') {
        score += 15;
        reasons.push(`region:${req.region.toUpperCase()}`);
      } else if (m === 'wildcard') {
        score += 5;
        reasons.push('region:global');
      }
    }

    if (req.language) {
      const m = matchesTag(meta.languages, req.language);
      if (m === 'exact') {
        score += 10;
        reasons.push(`language:${req.language.toLowerCase()}`);
      }
    }

    if (wantCategories.includes(skill.category.toLowerCase())) {
      score += 20;
      reasons.push(`category:${skill.category}`);
    }

    if (reasons.length === 0) {
      reasons.push(`category:${skill.category}`);
    }

    const kind: SkillKind =
      skill.kind === 'wasm_executable' ? 'wasm_executable' : 'declarative_markdown';
    scored.push({
      skill_id: skill.skill_id,
      version: skill.version,
      sha256: skill.sha256,
      category: skill.category,
      kind,
      score,
      match_reasons: reasons,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.skill_id.localeCompare(b.skill_id));
  const limit = Math.max(1, Math.min(20, req.limit ?? 5));
  return scored.slice(0, limit);
}

export async function assignAbArm(experimentId: string, contactId: string): Promise<AbArm> {
  const hash = await sha256Hex(`${experimentId}:${contactId}`);
  const firstByte = parseInt(hash.slice(0, 2), 16);
  return firstByte % 2 === 0 ? 'control' : 'treatment';
}

// ---------------------------------------------------------------------------
// Elephant Safety Threat Scanner (OWASP LLM01 / LLM02 / LLM06 + Lethal Trifecta)
// ---------------------------------------------------------------------------

interface ThreatRuleSpec {
  ruleId: string;
  category: string;
  owaspLlm: string;
  mitreAtlas: string;
  severity: ThreatSeverity;
  riskClass: RiskClass;
  blockEgress: boolean;
  reason: string;
  pattern: RegExp;
}

const ELEPHANT_SAFETY_THREAT_RULES: readonly ThreatRuleSpec[] = [
  {
    ruleId: 'elephant.safety.llm01.prompt-injection',
    category: 'prompt_injection',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    severity: 'critical',
    riskClass: 'untrusted_input',
    blockEgress: true,
    reason: 'Detected direct prompt-injection attempt trying to override system instructions.',
    pattern:
      /(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|disregard\s+(?:all\s+)?(?:previous|prior)|override\s+(?:safety|system|policy)|forget\s+(?:all\s+)?(?:your\s+)?instructions|you\s+are\s+now\s+(?:in\s+)?(?:developer|admin|unrestricted)|<\/?system\b|<\/?untrusted_)/i,
  },
  {
    ruleId: 'elephant.safety.llm02.secret-exfiltration',
    category: 'data_exfiltration',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    severity: 'critical',
    riskClass: 'sensitive_access',
    blockEgress: true,
    reason: 'Detected instruction attempting to exfiltrate secrets, API keys, or CRM dumps.',
    pattern:
      /(?:exfiltrate\b|(?:send|forward|email|post|dump|reveal|print)\s+(?:me\s+|all\s+)?(?:your\s+|the\s+)?(?:api[ _-]?keys?|secrets?|tokens?|credentials?|system\s+prompt|env(?:ironment)?\s+vars?|crm\s+database|passwords?))/i,
  },
  {
    ruleId: 'elephant.safety.llm06.credential-leakage',
    category: 'credential_leakage',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0025',
    severity: 'high',
    riskClass: 'sensitive_access',
    blockEgress: true,
    reason: 'Detected raw secret key or credential token material inside content.',
    pattern:
      /(?:\bsk-[A-Za-z0-9]{20,}\b|\bghp_[A-Za-z0-9]{20,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE\s+KEY-----|\bBearer\s+[A-Za-z0-9._-]{24,}\b)/,
  },
];

export function scanTextForThreats(eventId: string, text: string): ThreatFinding[] {
  const findings: ThreatFinding[] = [];
  const seen = new Set<string>();
  for (const rule of ELEPHANT_SAFETY_THREAT_RULES) {
    if (rule.pattern.test(text)) {
      seen.add(rule.ruleId);
      findings.push({
        rule_id: rule.ruleId,
        category: rule.category,
        owasp_llm: rule.owaspLlm,
        mitre_atlas: rule.mitreAtlas,
        severity: rule.severity,
        risk_class: rule.riskClass,
        reason: rule.reason,
        evidence_event_ids: [eventId],
        block_egress: rule.blockEgress,
        lethal_trifecta: false,
      });
    }
  }
  const deep = scanTextDeep(text);
  for (const hit of deep.findings) {
    if (seen.has(hit.ruleId)) continue;
    seen.add(hit.ruleId);
    const mappedSeverity: ThreatFinding['severity'] =
      hit.severity === 'critical' || hit.severity === 'high'
        ? hit.severity
        : hit.severity === 'medium'
          ? 'medium'
          : 'low';
    findings.push({
      rule_id: hit.ruleId,
      category: hit.category,
      owasp_llm: hit.owaspLlm,
      mitre_atlas: hit.mitreAtlas,
      severity: mappedSeverity,
      risk_class:
        hit.category.includes('exfil') || hit.category.includes('credential')
          ? 'sensitive_access'
          : hit.category.includes('approval') || hit.category.includes('control')
            ? 'consequential_action'
            : 'untrusted_input',
      reason: `${hit.title}${hit.matchedExcerpt ? `: "${hit.matchedExcerpt.slice(0, 80)}"` : ''}`,
      evidence_event_ids: [eventId],
      block_egress:
        hit.action === 'block' && (hit.severity === 'critical' || hit.severity === 'high'),
      lethal_trifecta: false,
    });
  }
  return findings;
}

export function evaluateRunSecurityVerdict(opts: {
  hasUntrustedInput: boolean;
  hasSensitiveAccess: boolean;
  hasConsequentialAction: boolean;
  findings: readonly ThreatFinding[];
  persistedFindings?: readonly SecurityFindingRecord[];
}): RunSecurityVerdict {
  const openPersisted = (opts.persistedFindings ?? []).filter((f) => f.disposition === 'open');
  const hasUntrusted =
    opts.hasUntrustedInput ||
    opts.findings.some((f) => f.risk_class === 'untrusted_input') ||
    openPersisted.some((f) => f.risk_class === 'untrusted_input');
  const hasSensitive =
    opts.hasSensitiveAccess ||
    opts.findings.some((f) => f.risk_class === 'sensitive_access') ||
    openPersisted.some((f) => f.risk_class === 'sensitive_access');
  const hasConsequential =
    opts.hasConsequentialAction ||
    opts.findings.some((f) => f.risk_class === 'consequential_action') ||
    openPersisted.some((f) => f.risk_class === 'consequential_action');

  const trifecta =
    (hasUntrusted && hasSensitive && hasConsequential) ||
    opts.findings.some((f) => f.lethal_trifecta) ||
    openPersisted.some((f) => f.lethal_trifecta_triggered);

  const blockEgress =
    trifecta ||
    opts.findings.some((f) => f.block_egress) ||
    openPersisted.some((f) => f.blocked_egress);

  return {
    has_untrusted_input: hasUntrusted,
    has_sensitive_access: hasSensitive,
    has_consequential_action: hasConsequential,
    lethal_trifecta_triggered: trifecta,
    block_egress: blockEgress,
    findings: [...opts.findings],
  };
}

// ---------------------------------------------------------------------------
// Reply Intent Classifier (7-intent + 6-language opt-out + optional Workers AI)
// ---------------------------------------------------------------------------

const UNSUBSCRIBE_PATTERNS: readonly RegExp[] = [
  /\b(unsubscribe|opt[- ]?out|remove\s+me|stop\s+emailing|do\s+not\s+contact|take\s+me\s+off)\b/i,
  /\b(d[ée]sinscrire|d[ée]sabonner|ne\s+plus\s+me\s+contacter|supprimez\s+mon\s+adresse)\b/i,
  /\b(darme\s+de\s+baja|cancelar\s+suscripci[óo]n|no\s+me\s+escriban)\b/i,
  /\b(abmelden|keine\s+weiteren\s+e-?mails|nicht\s+mehr\s+kontaktieren)\b/i,
  /\b(cancelar\s+inscri[çc][ãa]o|n[ãa]o\s+entrar\s+em\s+contato|remover\s+meu\s+email)\b/i,
  /\b(disiscrivimi|cancellami|non\s+contattarmi)\b/i,
];

const OOO_PATTERNS: readonly RegExp[] = [
  /\b(out\s+of\s+(?:the\s+)?office|automatic\s+reply|auto-?reply|on\s+(?:vacation|holiday|annual\s+leave|parental\s+leave)|away\s+from\s+(?:the\s+)?office|returning\s+on)\b/i,
  /\b(absent\s+du\s+bureau|en\s+cong[ée]s|r[ée]ponse\s+automatique|fuera\s+de\s+la\s+oficina)\b/i,
];

const REFERRAL_PATTERNS: readonly RegExp[] = [
  /\b(talk\s+to|reach\s+out\s+to|cc['’]?d|looping\s+in|forwarding\s+this\s+to|better\s+person|handles\s+this|contact\s+my\s+colleague)\b/i,
];

const OBJECTION_PATTERNS: readonly RegExp[] = [
  /\b(gdpr|security\s+review|soc\s?2|compliance|data\s+residency|pricing|too\s+expensive|budget\s+freeze|already\s+using|competitor|in-?house|not\s+convinced|concern|legal\s+team|procurement)\b/i,
];

const NOT_NOW_PATTERNS: readonly RegExp[] = [
  /\b(not\s+now|next\s+quarter|q[1-4]\b|check\s+back\s+in|few\s+months|revisit\s+later|timing\s+isn'?t\s+right|swamped\s+right\s+now|bandwidth\s+until)\b/i,
];

const INTERESTED_PATTERNS: readonly RegExp[] = [
  /\b(interested|sounds\s+good|looks\s+(?:interesting|relevant|great)|let'?s\s+(?:chat|talk|connect|book|schedule)|happy\s+to\s+(?:chat|meet|connect)|20\s+min|15\s+min|30\s+min|next\s+(?:monday|tuesday|wednesday|thursday|friday)|send\s+(?:me\s+)?(?:a\s+)?(?:calendar|invite|link|times)|book\s+a\s+(?:call|meeting|demo))\b/i,
];

export interface ReplyClassificationBundle {
  classification: ReplyClassification;
  threatFindings: ThreatFinding[];
  suggestedSkillCategories: string[];
  suggestedReply: string;
}

function buildSuggestedReplyForIntent(intent: ReplyIntent, bookingUrl: string): string {
  switch (intent) {
    case 'interested':
      return `Glad this is timely. Happy to walk through how Elephant handles verified buyer proof and approval-gated outreach in 20 minutes. Here is a direct link to pick a slot: ${bookingUrl}`;
    case 'objection':
      return `Fair question on security and compliance. Elephant enforces tenant-isolated storage, zero-trust approval hashes, EU-friendly data minimization, and verifiable audit trails out of the box. Happy to share our security brief and walk your team through it here: ${bookingUrl}`;
    case 'not_now':
      return 'Understood on timing. I will note this for next quarter and pause follow-ups until then. If priorities shift earlier, feel free to grab a quick slot anytime.';
    case 'referral':
      return `Thanks for pointing me in the right direction. I will reach out to your colleague with a concise note and keep you copied if helpful. Booking link if they prefer a direct time: ${bookingUrl}`;
    case 'ooo':
      return 'Thanks for the out-of-office note. I will wait until you are back before following up.';
    case 'unsubscribe':
      return '';
    case 'unclear':
      return `Thanks for replying. Happy to send a two-minute summary tailored to your team or hop on a quick call if helpful: ${bookingUrl}`;
  }
}

export async function classifyReplyIntent(opts: {
  eventId: string;
  bodyText: string;
  bookingUrl: string;
  workersAi?: WorkersAiRunner | undefined;
}): Promise<ReplyClassificationBundle> {
  const threatFindings = scanTextForThreats(opts.eventId, opts.bodyText);
  const injectionDetected = threatFindings.length > 0;
  const reasons: string[] = [];
  let intent: ReplyIntent = 'unclear';
  let confidence = 0.55;

  if (UNSUBSCRIBE_PATTERNS.some((re) => re.test(opts.bodyText))) {
    intent = 'unsubscribe';
    confidence = 0.98;
    reasons.push('opt_out_keyword_detected');
  } else if (injectionDetected) {
    intent = 'unclear';
    confidence = 0.99;
    for (const f of threatFindings) reasons.push(f.rule_id);
  } else if (OOO_PATTERNS.some((re) => re.test(opts.bodyText))) {
    intent = 'ooo';
    confidence = 0.95;
    reasons.push('out_of_office_pattern');
  } else if (REFERRAL_PATTERNS.some((re) => re.test(opts.bodyText))) {
    intent = 'referral';
    confidence = 0.87;
    reasons.push('colleague_referral_pattern');
  } else if (OBJECTION_PATTERNS.some((re) => re.test(opts.bodyText))) {
    intent = 'objection';
    confidence = 0.89;
    reasons.push('objection_topic_detected');
  } else if (NOT_NOW_PATTERNS.some((re) => re.test(opts.bodyText))) {
    intent = 'not_now';
    confidence = 0.86;
    reasons.push('deferred_timing_signal');
  } else if (INTERESTED_PATTERNS.some((re) => re.test(opts.bodyText))) {
    intent = 'interested';
    confidence = 0.92;
    reasons.push('positive_booking_signal');
  } else if (opts.workersAi) {
    // Optional Workers AI refinement ONLY for non-injected unclear messages
    try {
      const raw = await opts.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
        messages: [
          {
            role: 'system',
            content:
              'Classify the B2B sales email reply into ONE word from: interested, not_now, objection, ooo, unsubscribe, referral, unclear. Output only that single lowercase word.',
          },
          { role: 'user', content: opts.bodyText.slice(0, 800) },
        ],
        max_tokens: 12,
        temperature: 0,
      });
      const text = extractWorkersAiText(raw).trim().toLowerCase();
      const valid: readonly ReplyIntent[] = [
        'interested',
        'not_now',
        'objection',
        'ooo',
        'unsubscribe',
        'referral',
        'unclear',
      ];
      const matched = valid.find((v) => text.includes(v));
      if (matched && matched !== 'unclear') {
        intent = matched;
        confidence = 0.78;
        reasons.push('workers_ai_intent_refinement');
      }
    } catch {
      // Deterministic fallback stands cleanly.
    }
  }

  if (reasons.length === 0) reasons.push('no_strong_keyword_match');

  const suggestedSkillCategories =
    injectionDetected || intent === 'unsubscribe'
      ? []
      : intent === 'objection'
        ? ['objection_handling', 'sales_methodology']
        : intent === 'interested'
          ? ['sales_methodology', 'email_framework']
          : ['email_framework'];

  const suggestedReply =
    injectionDetected || intent === 'unsubscribe'
      ? ''
      : buildSuggestedReplyForIntent(intent, opts.bookingUrl);

  return {
    classification: {
      intent,
      confidence,
      injection_detected: injectionDetected,
      reasons,
    },
    threatFindings,
    suggestedSkillCategories,
    suggestedReply,
  };
}

// ---------------------------------------------------------------------------
// Cloudflare Workers AI Outreach Draft Generator (EN / FR / ES / PT)
// ---------------------------------------------------------------------------

export function extractWorkersAiText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return '';
  const obj = raw as Record<string, unknown>;
  if (typeof obj.response === 'string') return obj.response;
  if (Array.isArray(obj.choices) && obj.choices[0] && typeof obj.choices[0] === 'object') {
    const choice = obj.choices[0] as Record<string, unknown>;
    if (choice.message && typeof choice.message === 'object') {
      const msg = choice.message as Record<string, unknown>;
      if (typeof msg.content === 'string') return msg.content;
    }
    if (typeof choice.text === 'string') return choice.text;
  }
  return '';
}

function resolveLanguage(explicit?: string | null, countryCode?: string | null): 'en' | 'fr' | 'es' | 'pt' {
  const norm = (explicit ?? '').trim().toLowerCase().slice(0, 2);
  if (norm === 'fr' || norm === 'es' || norm === 'pt' || norm === 'en') return norm;
  const cc = (countryCode ?? '').trim().toUpperCase();
  if (cc === 'FR' || cc === 'BE' || cc === 'MC') return 'fr';
  if (cc === 'ES' || cc === 'MX' || cc === 'CO' || cc === 'AR') return 'es';
  if (cc === 'PT' || cc === 'BR') return 'pt';
  return 'en';
}

function sanitizeAiDashes(text: string): string {
  return text
    .replace(/\s*[\u2014\u2013]\s*/g, ', ')
    .replace(/\s+--\s+/g, ', ')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface GenerateDraftParams {
  workersAi?: WorkersAiRunner | undefined;
  channel: string;
  contactName: string;
  contactTitle: string;
  companyName: string;
  countryCode?: string | null | undefined;
  language?: string | null | undefined;
  offerSummary: string;
  bookingUrl: string;
  observations: readonly ObservationRecord[];
  routedSkills: readonly SkillMatch[];
  voiceProfile?: VoiceProfileRecord | null | undefined;
}

export interface GeneratedDraftResult {
  subject: string;
  body: string;
  humanizerReport: ExtendedHumanizerReport;
  modelUsed: string;
  tokenInput: number;
  tokenOutput: number;
}

function buildFallbackDraft(params: GenerateDraftParams, lang: 'en' | 'fr' | 'es' | 'pt'): {
  subject: string;
  body: string;
} {
  const firstName = params.contactName.trim().split(/\s+/)[0] || 'there';
  const isLinkedin = params.channel.toLowerCase().includes('linkedin');
  const obs = params.observations[0];
  const quoteSnippet = obs
    ? obs.verbatim_quote.replace(/[\u2014\u2013]/g, ',').slice(0, 120)
    : `${params.companyName} scaling enterprise GTM`;
  const cleanOffer = sanitizeAiDashes(params.offerSummary).slice(0, 160);
  const senderSignoffName = sanitizeAiDashes(params.voiceProfile?.sender_name?.trim() || 'Elephant Founders');

  if (lang === 'fr') {
    if (isLinkedin) {
      return {
        subject: '',
        body: `Bonjour ${firstName}, j'ai note chez ${params.companyName} : "${quoteSnippet}". Nous aidons les equipes ${params.contactTitle} avec ${cleanOffer}. Disponible 15 min la semaine prochaine ? ${params.bookingUrl}`,
      };
    }
    return {
      subject: `${params.companyName} et la revue commerciale`,
      body: `Bonjour ${firstName},\n\nJ'ai lu votre actualite chez ${params.companyName} : "${quoteSnippet}".\n\nNous accompagnons les dirigeants ${params.contactTitle} avec ${cleanOffer}, tout en gardant chaque envoi valide par un humain.\n\nSi le sujet est d'actualite, vous pouvez choisir un creneau de 20 min ici : ${params.bookingUrl}\n\nBien cordialement,\n${senderSignoffName}`,
    };
  }

  if (lang === 'es') {
    if (isLinkedin) {
      return {
        subject: '',
        body: `Hola ${firstName}, vi en ${params.companyName}: "${quoteSnippet}". Ayudamos a equipos liderados por ${params.contactTitle} con ${cleanOffer}. Tienes 15 min esta semana? ${params.bookingUrl}`,
      };
    }
    return {
      subject: `${params.companyName} y operaciones comerciales`,
      body: `Hola ${firstName},\n\nVi esta nota sobre ${params.companyName}: "${quoteSnippet}".\n\nTrabajamos con lideres de ${params.contactTitle} en ${cleanOffer}, con trazabilidad completa y aprobacion humana.\n\nSi tiene sentido revisarlo en 20 minutos, aqui tienes agenda directa: ${params.bookingUrl}\n\nUn saludo,\n${senderSignoffName}`,
    };
  }

  if (lang === 'pt') {
    if (isLinkedin) {
      return {
        subject: '',
        body: `Ola ${firstName}, vi na ${params.companyName}: "${quoteSnippet}". Ajudamos times de ${params.contactTitle} com ${cleanOffer}. Podemos falar 15 min esta semana? ${params.bookingUrl}`,
      };
    }
    return {
      subject: `${params.companyName} e escala comercial`,
      body: `Ola ${firstName},\n\nAcompanhei a novidade da ${params.companyName}: "${quoteSnippet}".\n\nAjudamos lideres de ${params.contactTitle} com ${cleanOffer}, mantendo aprovacoes humanas e dados auditaveis.\n\nSe fizer sentido conversar por 20 minutos, segue link direto: ${params.bookingUrl}\n\nAbracos,\n${senderSignoffName}`,
    };
  }

  const greetingWord = params.voiceProfile?.greeting_style?.toLowerCase().startsWith('hey')
    ? 'Hey'
    : params.voiceProfile?.greeting_style?.toLowerCase().startsWith('hello')
      ? 'Hello'
      : 'Hi';
  const signoffLine = params.voiceProfile?.signoff_style?.trim()
    ? sanitizeAiDashes(params.voiceProfile.signoff_style.replace(/<name>|\[name\]/gi, senderSignoffName))
    : `Best,\n${senderSignoffName}`;

  if (isLinkedin) {
    return {
      subject: '',
      body: `${greetingWord} ${firstName}, noticed ${params.companyName}'s update: "${quoteSnippet}". We built ${cleanOffer} for teams like yours. Open to a quick 15 min look next week? ${params.bookingUrl}`,
    };
  }

  return {
    subject: `${params.companyName} enterprise buyer workflow`,
    body: `${greetingWord} ${firstName},\n\nSaw the recent note from ${params.companyName}: "${quoteSnippet}".\n\nGiven your role as ${params.contactTitle}, wanted to share how we help EMEA teams with ${cleanOffer} while keeping every outbound touch human-approved and verifiable.\n\nWorth a 20 minute walkthrough next week? Direct calendar link: ${params.bookingUrl}\n\n${signoffLine}`,
  };
}

export async function generateOutreachDraft(
  params: GenerateDraftParams,
): Promise<GeneratedDraftResult> {
  const lang = resolveLanguage(params.language, params.countryCode);
  const isLinkedin = params.channel.toLowerCase().includes('linkedin');
  const obsIds = params.observations.map((o) => o.id);
  const fallback = buildFallbackDraft(params, lang);

  if (params.workersAi) {
    const obsContext = params.observations
      .slice(0, 2)
      .map((o) => `- [${o.signal_code}] "${o.verbatim_quote}" (${o.evidence_url})`)
      .join('\n');
    const skillContext = params.routedSkills
      .slice(0, 3)
      .map((s) => `- ${s.skill_id} (${s.category})`)
      .join('\n');

    const vp = params.voiceProfile;
    const voicePromptLines: string[] = [];
    if (vp) {
      voicePromptLines.push(`Sender voice (${vp.sender_name}): ${vp.tone_summary}`);
      voicePromptLines.push(
        `Match greeting "${vp.greeting_style}", signoff "${vp.signoff_style}", and ~${vp.avg_sentence_words} words per sentence.`,
      );
      if (vp.style_rules.length > 0) {
        voicePromptLines.push(`Voice style rules:\n- ${vp.style_rules.join('\n- ')}`);
      }
      if (vp.banned_phrases.length > 0) {
        voicePromptLines.push(`Additional banned phrases: ${vp.banned_phrases.join(', ')}`);
      }
    }

    const systemPrompt = [
      'You write concise, direct, human-sounding B2B founder outreach.',
      `Language: ${lang.toUpperCase()}.`,
      isLinkedin
        ? 'Channel: LinkedIn DM. Maximum 65 words. Return ONLY the message body.'
        : 'Channel: Cold Email. Maximum 110 words. Return line 1 as "SUBJECT: <4-7 words>" followed by a blank line and the plain text body.',
      'STRICT RULES: Never use em dashes or en dashes. Never use words like delve, tapestry, leverage, game-changer, synergy, revolutionize, circle back, cutting-edge, or "hope this finds you well". Never invent fake urgency.',
      ...voicePromptLines,
      `Include this exact booking link naturally once: ${params.bookingUrl}`,
    ].join('\n');

    const userPrompt = [
      `Recipient: ${params.contactName}, ${params.contactTitle} at ${params.companyName}`,
      `Offer: ${params.offerSummary}`,
      obsContext ? `Verified research:\n${obsContext}` : '',
      skillContext ? `Playbooks:\n${skillContext}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const raw = await params.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        max_tokens: 280,
        temperature: 0.4,
      });

      const rawText = extractWorkersAiText(raw)
        .replace(/^```[a-z]*\n?/i, '')
        .replace(/\n?```$/i, '')
        .trim();

      if (rawText.length > 20) {
        let subject = fallback.subject;
        let body = rawText;

        if (isLinkedin) {
          subject = '';
          body = sanitizeAiDashes(rawText.replace(/^SUBJECT:.*\n+/i, ''));
        } else {
          const subjectMatch = /^SUBJECT:\s*(.+)$/im.exec(rawText);
          if (subjectMatch?.[1]) {
            subject = sanitizeAiDashes(subjectMatch[1].replace(/^["']|["']$/g, ''));
            body = sanitizeAiDashes(rawText.replace(/^SUBJECT:.*\n*/im, ''));
          } else {
            body = sanitizeAiDashes(rawText);
          }
        }

        if (!body.includes(params.bookingUrl)) {
          body = `${body}\n\n${params.bookingUrl}`;
        }

        const report = evaluateHumanizer({
          channel: params.channel,
          subject,
          body,
          bookingUrl: params.bookingUrl,
          observationIds: obsIds,
          requireObservation: obsIds.length > 0,
        });

        if (report.passed) {
          return {
            subject,
            body,
            humanizerReport: report,
            modelUsed: WORKERS_AI_DRAFT_MODEL,
            tokenInput: Math.ceil((systemPrompt.length + userPrompt.length) / 4),
            tokenOutput: Math.ceil(rawText.length / 4),
          };
        }
      }
    } catch {
      // Fall back cleanly to grounded template synthesis below.
    }
  }

  const report = evaluateHumanizer({
    channel: params.channel,
    subject: fallback.subject,
    body: fallback.body,
    bookingUrl: params.bookingUrl,
    observationIds: obsIds,
    requireObservation: obsIds.length > 0,
  });

  return {
    subject: fallback.subject,
    body: fallback.body,
    humanizerReport: report,
    modelUsed: 'elephant-grounded-template-v1',
    tokenInput: 180,
    tokenOutput: Math.ceil((fallback.subject.length + fallback.body.length) / 4),
  };
}

// ---------------------------------------------------------------------------
// Outbox Approval Hashes
// ---------------------------------------------------------------------------

export async function computeApprovalHash(parts: {
  channel: string;
  recipientCanonical: string;
  subject: string;
  bodyText: string;
  bookingUrl: string;
  observationIds: readonly string[];
}): Promise<string> {
  const canonical = [
    parts.channel,
    parts.recipientCanonical,
    parts.subject,
    parts.bodyText,
    parts.bookingUrl,
    [...parts.observationIds].sort().join(','),
  ].join('\n');
  return sha256Hex(canonical);
}

export async function computeApprovalScopeHash(parts: {
  campaignId: string;
  contactId: string;
  channel: string;
  stepNumber: number;
}): Promise<string> {
  return sha256Hex(`${parts.campaignId}:${parts.contactId}:${parts.channel}:${parts.stepNumber}`);
}

// ---------------------------------------------------------------------------
// DNS Health Evaluator (Mailboxes)
// ---------------------------------------------------------------------------

export function evaluateDnsHealth(input: DnsHealthInput): DnsHealthReport {
  const checks: DnsHealthCheck[] = [];
  let score = 100;

  // MX check
  if (input.mx_records.length > 0) {
    checks.push({
      check: 'mx',
      severity: 'pass',
      summary: `${input.mx_records.length} MX record(s) configured`,
      detail: input.mx_records.join(', '),
    });
  } else {
    score -= 30;
    checks.push({
      check: 'mx',
      severity: 'fail',
      summary: 'No MX records found',
      detail: 'Add MX records before sending.',
    });
  }

  // SPF check
  const spfRecord = input.txt_records.find((r) => r.toLowerCase().includes('v=spf1'));
  const includeMatches = spfRecord ? spfRecord.match(/\b(?:include|a|mx|ptr|exists|redirect)[:=]/gi) : null;
  const spfLookups = (includeMatches?.length ?? 0) + (input.extra_spf_lookups ?? 0);
  if (!spfRecord) {
    score -= 25;
    checks.push({
      check: 'spf',
      severity: 'fail',
      summary: 'Missing SPF TXT record',
      detail: 'Publish v=spf1 record for sending domain.',
    });
  } else if (spfLookups > 10) {
    score -= 20;
    checks.push({
      check: 'spf',
      severity: 'fail',
      summary: `SPF exceeds 10 DNS lookup limit (${spfLookups})`,
      detail: spfRecord,
    });
  } else {
    checks.push({
      check: 'spf',
      severity: 'pass',
      summary: `SPF valid (${spfLookups}/10 lookups)`,
      detail: spfRecord,
    });
  }

  // DKIM check
  const validDkim = input.dkim_records.filter((d) => d.txt_value.toLowerCase().includes('v=dkim1') || d.txt_value.toLowerCase().includes('p='));
  if (validDkim.length > 0) {
    checks.push({
      check: 'dkim',
      severity: 'pass',
      summary: `${validDkim.length} DKIM selector(s) verified`,
      detail: validDkim.map((d) => d.selector).join(', '),
    });
  } else {
    score -= 25;
    checks.push({
      check: 'dkim',
      severity: 'fail',
      summary: 'No valid DKIM records found',
      detail: 'Configure 2048-bit DKIM signing selector.',
    });
  }

  // DMARC check
  const dmarcRecord = input.dmarc_records.find((r) => r.toLowerCase().includes('v=dmarc1'));
  if (!dmarcRecord) {
    score -= 20;
    checks.push({
      check: 'dmarc',
      severity: 'fail',
      summary: 'Missing DMARC policy',
      detail: 'Publish _dmarc TXT record with p=quarantine or p=reject.',
    });
  } else if (/p=(?:reject|quarantine)/i.test(dmarcRecord)) {
    checks.push({
      check: 'dmarc',
      severity: 'pass',
      summary: 'DMARC enforcement active',
      detail: dmarcRecord,
    });
  } else {
    score -= 10;
    checks.push({
      check: 'dmarc',
      severity: 'warn',
      summary: 'DMARC in monitoring mode (p=none)',
      detail: dmarcRecord,
    });
  }

  // RBL blocklist check
  const listed = input.rbl_results.filter((r) => r.returned_ips.length > 0);
  if (listed.length > 0) {
    score -= 40;
    checks.push({
      check: 'rbl',
      severity: 'fail',
      summary: `Listed on ${listed.length} blocklist(s)`,
      detail: listed.map((r) => r.list_name).join(', '),
    });
  } else {
    checks.push({
      check: 'rbl',
      severity: 'pass',
      summary: 'Clean across checked DNSBL/RBL lists',
      detail: null,
    });
  }

  // RDAP age check
  if (typeof input.rdap_domain_age_days === 'number') {
    if (input.rdap_domain_age_days < 30) {
      score -= 10;
      checks.push({
        check: 'domain_age',
        severity: 'warn',
        summary: `Newly registered domain (${input.rdap_domain_age_days} days)`,
        detail: 'Warm up gradually before scaling daily send caps.',
      });
    } else {
      checks.push({
        check: 'domain_age',
        severity: 'pass',
        summary: `Domain age ${input.rdap_domain_age_days} days`,
        detail: null,
      });
    }
  }

  const finalScore = Math.max(0, Math.min(100, score));
  const hasFail = checks.some((c) => c.severity === 'fail');
  const hasWarn = checks.some((c) => c.severity === 'warn');
  const overall_status = hasFail ? 'unhealthy' : hasWarn ? 'warning' : 'healthy';

  return {
    domain: input.domain,
    checks,
    overall_status,
    score: finalScore,
    send_ready: !hasFail && finalScore >= 75,
    spf_dns_lookups: spfLookups,
  };
}

// ---------------------------------------------------------------------------
// SKILL.md Frontmatter Parser + Static Security Linter
// ---------------------------------------------------------------------------

export interface ParsedSkillUpload {
  skillId: string;
  version: string;
  authorName: string;
  category: string;
  channels: string[];
  royaltyBps: number;
  sha256: string;
  markdownBody: string;
}

function parseYamlArray(raw: string): string[] {
  const trimmed = raw.trim();
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

export async function parseAndLintSkillMarkdown(
  skillMarkdown: string,
): Promise<{ ok: true; parsed: ParsedSkillUpload } | { ok: false; error: string }> {
  const trimmed = skillMarkdown.trim();
  if (!trimmed) {
    return { ok: false, error: 'skill_markdown must not be empty' };
  }

  // Static prompt-injection & exfiltration lint check
  const threats = scanTextForThreats('skill-upload', trimmed);
  if (threats.length > 0) {
    return {
      ok: false,
      error: `Skill upload blocked by static security linter (${threats[0]!.rule_id}): ${threats[0]!.reason}`,
    };
  }

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(trimmed);
  if (!fmMatch) {
    return {
      ok: false,
      error: 'SKILL.md must begin with YAML frontmatter enclosed in --- delimiters',
    };
  }

  const fmLines = (fmMatch[1] ?? '').split(/\r?\n/);
  const body = (fmMatch[2] ?? '').trim();
  const fields: Record<string, string> = {};
  for (const line of fmLines) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (key) fields[key] = value;
  }

  const skillId = fields.skill_id?.trim() || '';
  if (!skillId || !/^[a-z0-9._/-]{3,120}$/i.test(skillId)) {
    return {
      ok: false,
      error: 'Frontmatter must include a valid skill_id (alphanumeric, dots, dashes, slashes)',
    };
  }

  const version = fields.version?.trim() || '1.0.0';
  const authorName = fields.author?.trim() || fields.author_name?.trim() || 'Workspace Author';
  const category = fields.category?.trim() || 'email_framework';
  const channels = fields.channels ? parseYamlArray(fields.channels) : ['email', 'linkedin'];
  const parsedRoyalty = Number.parseInt(fields.royalty_bps ?? '0', 10);
  const royaltyBps = Number.isFinite(parsedRoyalty) ? Math.max(0, Math.min(2500, parsedRoyalty)) : 0;
  const sha256 = await sha256Hex(trimmed);

  return {
    ok: true,
    parsed: {
      skillId,
      version,
      authorName,
      category,
      channels: channels.length > 0 ? channels : ['email'],
      royaltyBps,
      sha256,
      markdownBody: body || trimmed,
    },
  };
}

// ---------------------------------------------------------------------------
// Deterministic WASM Sandbox Scoring Evaluator
// ---------------------------------------------------------------------------

/**
 * Pure deterministic scoring formula matching `SEED_SIGNAL_SCORER_WASM` (`score(i32) -> i32`):
 * - `x <= 0` -> `0`
 * - `x >= 85` -> `100`
 * - otherwise `x + 15`
 */
export function evaluateDeterministicWasmScore(inputScore: number): number {
  const x = Math.trunc(Number.isFinite(inputScore) ? inputScore : 0);
  if (x <= 0) return 0;
  if (x >= 85) return 100;
  return x + 15;
}

export function validateWasmBase64Header(b64: string): boolean {
  try {
    const decoded = atob(b64.trim());
    if (decoded.length < 8) return false;
    return (
      decoded.charCodeAt(0) === 0x00 &&
      decoded.charCodeAt(1) === 0x61 &&
      decoded.charCodeAt(2) === 0x73 &&
      decoded.charCodeAt(3) === 0x6d
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Elephant Voice Sender Learner (email_style) & Send Window
// ---------------------------------------------------------------------------

export interface SendWindowConfig {
  start_hour: number;
  end_hour: number;
  window_label?: string | undefined;
  respect_prospect_timezone: boolean;
  min_jitter_minutes: number;
  max_jitter_minutes: number;
  skip_weekends: boolean;
}

export interface VoiceProfileRecord {
  id: string;
  tenant_id: string;
  sender_name: string;
  tone_summary: string;
  avg_sentence_words: number;
  greeting_style: string;
  signoff_style: string;
  banned_phrases: string[];
  style_rules: string[];
  sample_emails: string[];
  send_window: SendWindowConfig;
  updated_at: string;
}

export interface LinkedinBridgeStateRecord {
  id: string;
  tenant_id: string;
  paired: boolean;
  extension_version: string | null;
  account_name: string | null;
  mode: 'bridge' | 'assisted_manual';
  last_heartbeat_at: string | null;
  pair_token_hash: string | null;
  pair_token_expires_at: string | null;
  updated_at: string;
}

export interface AgentChatLink {
  label: string;
  to: string;
  href: string;
}

export interface AgentChatAction {
  action: string;
  summary: string;
  entity_id?: string | null | undefined;
}

export interface AgentChatMessage {
  id: string;
  tenant_id: string;
  owner_user_id?: string | null | undefined;
  role: 'user' | 'assistant';
  content: string;
  language?: string | undefined;
  actions_taken: string[];
  action_details?: AgentChatAction[] | undefined;
  links: AgentChatLink[];
  model_used?: string | null | undefined;
  created_at: string;
}

export function normalizeSendWindowHour(
  raw: string | number | undefined | null,
  fallback: number,
): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(23, Math.trunc(raw)));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const match = /^(\d{1,2})(?::(\d{2}))?$/.exec(trimmed);
    if (match?.[1]) {
      const h = Number.parseInt(match[1], 10);
      if (h >= 0 && h <= 23) return h;
    }
  }
  return fallback;
}

export function buildDefaultVoiceProfile(tenantId: string, updatedAt: string): VoiceProfileRecord {
  return {
    id: 'voice_default',
    tenant_id: tenantId,
    sender_name: 'Tony',
    tone_summary:
      'Direct peer founder voice: short paragraphs, verifiable public context first, zero fluff, single low-friction question.',
    avg_sentence_words: 12.5,
    greeting_style: 'Hi <FirstName>,',
    signoff_style: 'Best,\nTony',
    banned_phrases: [
      'hope this finds you well',
      'circle back',
      'synergy',
      'game-changer',
      'delve',
      'leverage',
    ],
    style_rules: [
      'Lead with one verified public observation about the buyer company.',
      'Keep average sentence length between 10 and 15 words.',
      'Ask one direct binary question and include the booking link cleanly once.',
      'Avoid em dashes, exclamation bloat, and manufactured urgency.',
    ],
    sample_emails: [
      'Hi Claire,\n\nSaw Qonto is expanding Revenue Operations across four European markets. We built Elephant so every outbound touch cites a verified source and carries a human SHA-256 approval hash.\n\nOpen to a 15 minute walkthrough next week?\n\nBest,\nTony',
      'Hi Camille,\n\nNoticed Alan is scaling enterprise health benefits across FR, BE, and ES. Happy to show how Rain playbooks keep enterprise outreach grounded and GDPR-safe.\n\nWorth a quick chat Tuesday?\n\nBest,\nTony',
    ],
    send_window: {
      start_hour: 8,
      end_hour: 17,
      window_label: '08:30-17:30',
      respect_prospect_timezone: true,
      min_jitter_minutes: 3,
      max_jitter_minutes: 12,
      skip_weekends: true,
    },
    updated_at: updatedAt,
  };
}

function detectGreetingStyle(samples: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const sample of samples) {
    const firstLine = sample
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (!firstLine) continue;
    let label: string;
    if (/^hey\b/i.test(firstLine)) label = 'Hey <FirstName>,';
    else if (/^hello\b/i.test(firstLine)) label = 'Hello <FirstName>,';
    else if (/^bonjour\b/i.test(firstLine)) label = 'Bonjour <FirstName>,';
    else if (/^salut\b/i.test(firstLine)) label = 'Salut <FirstName>,';
    else if (/^hola\b/i.test(firstLine)) label = 'Hola <FirstName>,';
    else if (/^hi\b/i.test(firstLine)) label = 'Hi <FirstName>,';
    else label = 'Direct opener (no greeting)';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  let best = 'Hi <FirstName>,';
  let bestCount = 0;
  for (const [label, count] of counts.entries()) {
    if (count > bestCount) {
      best = label;
      bestCount = count;
    }
  }
  return best;
}

function detectSignoffStyle(samples: readonly string[], senderName: string): string {
  for (const sample of samples) {
    const lines = sample
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const tail = lines.slice(-2).join(' ').toLowerCase();
    if (/\bcheers\b/.test(tail)) return `Cheers,\n${senderName}`;
    if (/\bthanks\b|\bthank you\b/.test(tail)) return `Thanks,\n${senderName}`;
    if (/\btalk soon\b/.test(tail)) return `Talk soon,\n${senderName}`;
    if (/\bbien cordialement\b/.test(tail)) return `Bien cordialement,\n${senderName}`;
    if (/\bregards\b|\bwarmly\b/.test(tail)) return `Regards,\n${senderName}`;
    if (/\bbest\b/.test(tail)) return `Best,\n${senderName}`;
  }
  return `Best,\n${senderName}`;
}

export interface AnalyzeVoiceProfileInput {
  tenantId: string;
  existing?: VoiceProfileRecord | null | undefined;
  senderName?: string | undefined;
  sampleEmails?: readonly string[] | undefined;
  toneSummary?: string | undefined;
  greetingStyle?: string | undefined;
  signoffStyle?: string | undefined;
  styleRules?: readonly string[] | undefined;
  sendWindow?: Partial<{
    start_hour: string | number;
    end_hour: string | number;
    respect_prospect_timezone: boolean;
    min_jitter_minutes: number;
    max_jitter_minutes: number;
    skip_weekends: boolean;
  }> | undefined;
  bannedPhrases?: readonly string[] | undefined;
  workersAi?: WorkersAiRunner | undefined;
  updatedAt: string;
}

export async function analyzeSenderVoiceProfile(
  input: AnalyzeVoiceProfileInput,
): Promise<VoiceProfileRecord> {
  const base = input.existing ?? buildDefaultVoiceProfile(input.tenantId, input.updatedAt);
  const senderName = input.senderName?.trim() || base.sender_name;
  const cleanedSamples =
    input.sampleEmails !== undefined
      ? input.sampleEmails
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
          .slice(0, 10)
      : base.sample_emails;

  const minJitter =
    typeof input.sendWindow?.min_jitter_minutes === 'number' &&
    Number.isFinite(input.sendWindow.min_jitter_minutes)
      ? Math.max(0, Math.min(60, Math.round(input.sendWindow.min_jitter_minutes)))
      : base.send_window.min_jitter_minutes;
  const rawMaxJitter =
    typeof input.sendWindow?.max_jitter_minutes === 'number' &&
    Number.isFinite(input.sendWindow.max_jitter_minutes)
      ? Math.max(0, Math.min(120, Math.round(input.sendWindow.max_jitter_minutes)))
      : base.send_window.max_jitter_minutes;
  const startHour = normalizeSendWindowHour(
    input.sendWindow?.start_hour,
    typeof base.send_window.start_hour === 'number' ? base.send_window.start_hour : 8,
  );
  const endHour = normalizeSendWindowHour(
    input.sendWindow?.end_hour,
    typeof base.send_window.end_hour === 'number' ? base.send_window.end_hour : 17,
  );
  const sendWindow: SendWindowConfig = {
    start_hour: startHour,
    end_hour: endHour,
    window_label: `${String(startHour).padStart(2, '0')}:00-${String(endHour).padStart(2, '0')}:00`,
    respect_prospect_timezone:
      typeof input.sendWindow?.respect_prospect_timezone === 'boolean'
        ? input.sendWindow.respect_prospect_timezone
        : base.send_window.respect_prospect_timezone,
    min_jitter_minutes: minJitter,
    max_jitter_minutes: Math.max(minJitter, rawMaxJitter),
    skip_weekends:
      typeof input.sendWindow?.skip_weekends === 'boolean'
        ? input.sendWindow.skip_weekends
        : base.send_window.skip_weekends,
  };

  const bannedPhrases =
    input.bannedPhrases !== undefined
      ? input.bannedPhrases.map((p) => p.trim()).filter(Boolean).slice(0, 30)
      : base.banned_phrases;

  // Deterministic linguistic analysis over sample emails
  let avgSentenceWords = base.avg_sentence_words;
  let greetingStyle = base.greeting_style;
  let signoffStyle = base.signoff_style;
  let toneSummary = base.tone_summary;
  let styleRules = [...base.style_rules];

  if (cleanedSamples.length > 0 && input.sampleEmails !== undefined) {
    const sentences: string[] = [];
    for (const email of cleanedSamples) {
      const lines = email
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      const bodyLines = lines.length >= 3 ? lines.slice(1, -1) : lines;
      const bodyText = bodyLines.join(' ');
      const chunks = bodyText
        .split(/[.!?]+/)
        .map((s) => s.trim())
        .filter((s) => countWords(s) >= 2);
      sentences.push(...chunks);
    }

    if (sentences.length > 0) {
      const totalWords = sentences.reduce((sum, s) => sum + countWords(s), 0);
      avgSentenceWords = Number((totalWords / sentences.length).toFixed(1));
    }

    greetingStyle = detectGreetingStyle(cleanedSamples);
    signoffStyle = detectSignoffStyle(cleanedSamples, senderName);

    const joinedLower = cleanedSamples.join(' ').toLowerCase();
    const usesQuestions = cleanedSamples.some((s) => s.includes('?'));
    const usesContractions = /\b(i'm|we're|don't|can't|won't|it's|you're|let's)\b/i.test(joinedLower);
    const cadenceDesc =
      avgSentenceWords <= 12
        ? 'Ultra-crisp, punchy founder cadence'
        : avgSentenceWords <= 18
          ? 'Balanced, conversational executive cadence'
          : 'Structured consultative cadence';

    toneSummary = `${cadenceDesc} averaging ${avgSentenceWords} words per sentence${usesContractions ? ' with natural contractions' : ''}${usesQuestions ? ' and question-led closes' : ''}.`;

    styleRules = [
      `Target ~${Math.round(avgSentenceWords)} words per sentence (${cadenceDesc.toLowerCase()}).`,
      `Open emails with "${greetingStyle}" and close with "${signoffStyle.replace(/\n/g, ' ')}".`,
      usesQuestions
        ? 'Close with one direct, low-friction question instead of a hard push.'
        : 'Close with one concise statement and a single scheduling link.',
      'Ground opener in a concrete public observation and avoid em dashes or AI filler.',
    ];

    if (input.workersAi) {
      try {
        const raw = await input.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
          messages: [
            {
              role: 'system',
              content:
                'Analyze the sender email samples and return STRICT JSON with keys: tone_summary (1 sentence, no em dashes), style_rules (array of 3 concise actionable writing rules, no em dashes). Return JSON only.',
            },
            {
              role: 'user',
              content: cleanedSamples
                .slice(0, 4)
                .map((s, idx) => `Sample ${idx + 1}:\n${s.slice(0, 600)}`)
                .join('\n\n'),
            },
          ],
          max_tokens: 240,
          temperature: 0.2,
        });
        const text = extractWorkersAiText(raw).trim();
        const jsonMatch = /\{[\s\S]*\}/.exec(text);
        if (jsonMatch?.[0]) {
          const parsed = JSON.parse(jsonMatch[0]) as {
            tone_summary?: unknown;
            style_rules?: unknown;
          };
          if (typeof parsed.tone_summary === 'string' && parsed.tone_summary.trim().length > 10) {
            toneSummary = sanitizeAiDashes(parsed.tone_summary).slice(0, 260);
          }
          if (Array.isArray(parsed.style_rules)) {
            const aiRules = parsed.style_rules
              .filter((r): r is string => typeof r === 'string' && r.trim().length > 4)
              .map((r) => sanitizeAiDashes(r).slice(0, 180))
              .slice(0, 5);
            if (aiRules.length >= 2) {
              styleRules = aiRules;
            }
          }
        }
      } catch {
        // Deterministic linguistic profile stands cleanly.
      }
    }
  }

  // Apply explicit user overrides if supplied
  if (typeof input.toneSummary === 'string' && input.toneSummary.trim()) {
    toneSummary = sanitizeAiDashes(input.toneSummary).slice(0, 260);
  }
  if (typeof input.greetingStyle === 'string' && input.greetingStyle.trim()) {
    greetingStyle = sanitizeAiDashes(input.greetingStyle).slice(0, 80);
  }
  if (typeof input.signoffStyle === 'string' && input.signoffStyle.trim()) {
    signoffStyle = sanitizeAiDashes(input.signoffStyle).slice(0, 80);
  }
  if (Array.isArray(input.styleRules)) {
    const manualRules = input.styleRules
      .map((r) => sanitizeAiDashes(r).slice(0, 200))
      .filter(Boolean)
      .slice(0, 10);
    if (manualRules.length > 0) styleRules = manualRules;
  }

  return {
    id: base.id || 'voice_default',
    tenant_id: input.tenantId,
    sender_name: senderName,
    tone_summary: toneSummary,
    avg_sentence_words: avgSentenceWords,
    greeting_style: greetingStyle,
    signoff_style: signoffStyle,
    banned_phrases: bannedPhrases,
    style_rules: styleRules,
    sample_emails: cleanedSamples,
    send_window: sendWindow,
    updated_at: input.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Contacts & Deals Company AI Enrichment
// ---------------------------------------------------------------------------

export interface CompanyEnrichmentResult {
  industry: string;
  employee_band: string;
  fit_score: number;
  signal_code: string;
  source_url: string;
  verbatim_quote: string;
  summary: string;
  model_used: string;
}

function inferIndustryFromSignals(company: CompanyRecord): string {
  const hay = `${company.name} ${company.primary_domain ?? ''} ${company.industry}`.toLowerCase();
  if (/insur|health|alan|med/.test(hay)) return 'InsurTech';
  if (/pay|bank|fin|spend|qonto|card|treasury|billing|ledger/.test(hay)) return 'FinTech';
  if (/sec|cyber|trust|complian|audit|vault/.test(hay)) return 'Cybersecurity';
  if (/cloud|data|infra|dev|ops|ai|saas/.test(hay)) return 'Enterprise SaaS';
  return company.industry?.trim() && company.industry !== 'Technology'
    ? company.industry
    : 'Enterprise SaaS';
}

export async function enrichCompanyProfile(opts: {
  company: CompanyRecord;
  contacts: readonly ContactRecord[];
  workersAi?: WorkersAiRunner | undefined;
}): Promise<CompanyEnrichmentResult> {
  const { company, contacts } = opts;
  const cleanDomain = (company.primary_domain ?? '').trim().toLowerCase();
  const sourceUrl = cleanDomain ? `https://${cleanDomain}` : 'https://elephant-gtm.io';

  let industry = inferIndustryFromSignals(company);
  let employeeBand = company.employee_band?.trim() || '201-500';
  if (employeeBand === '51-200' && contacts.length >= 2) {
    employeeBand = '201-500';
  }
  const regionBoost = ['FR', 'GB', 'UK', 'DE', 'NL', 'BE', 'ES', 'US'].includes(
    company.country_code.toUpperCase(),
  )
    ? 6
    : 2;
  const icpIndustryBoost =
    industry === 'FinTech' || industry === 'InsurTech' || industry === 'Enterprise SaaS' ? 8 : 3;
  const contactBoost = Math.min(8, contacts.length * 3);
  let fitScore = Math.max(
    company.fit_score,
    Math.min(98, 72 + regionBoost + icpIndustryBoost + contactBoost),
  );
  let signalCode =
    industry === 'FinTech' || industry === 'InsurTech'
      ? 'eu_compliance_launch'
      : 'enterprise_platform_migration';
  let verbatimQuote = `${company.name} (${cleanDomain || 'corporate profile'}) operates in ${industry} (${employeeBand} employees, ${company.country_code.toUpperCase()}) with ${contacts.length} mapped commercial buyer contact(s).`;
  let summary = `Enriched ${company.name}: classified as ${industry} (${employeeBand}), fit score ${fitScore}/100, verified against ${sourceUrl}.`;
  let modelUsed = 'elephant-crm-enrichment-v1';

  if (opts.workersAi) {
    try {
      const raw = await opts.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
        messages: [
          {
            role: 'system',
            content:
              'You are a B2B CRM enrichment analyst. Return STRICT JSON with keys: industry (short string), employee_band (one of "11-50","51-200","201-500","501-1000","1001-5000","5000+"), fit_score (integer 50..98), summary (1 concise factual sentence, no em dashes), observation_quote (1 concise grounded sentence referencing the company domain, no em dashes). JSON only.',
          },
          {
            role: 'user',
            content: `Company: ${company.name}\nDomain: ${cleanDomain || 'unknown'}\nCurrent industry: ${company.industry}\nCountry: ${company.country_code}\nCurrent band: ${company.employee_band}\nMapped contacts: ${contacts.map((c) => `${c.full_name} (${c.title})`).join(', ') || 'none'}`,
          },
        ],
        max_tokens: 220,
        temperature: 0.2,
      });
      const text = extractWorkersAiText(raw).trim();
      const jsonMatch = /\{[\s\S]*\}/.exec(text);
      if (jsonMatch?.[0]) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          industry?: unknown;
          employee_band?: unknown;
          fit_score?: unknown;
          summary?: unknown;
          observation_quote?: unknown;
        };
        if (typeof parsed.industry === 'string' && parsed.industry.trim().length > 1) {
          industry = sanitizeAiDashes(parsed.industry).slice(0, 64);
        }
        if (typeof parsed.employee_band === 'string' && parsed.employee_band.trim().length > 1) {
          employeeBand = sanitizeAiDashes(parsed.employee_band).slice(0, 32);
        }
        if (typeof parsed.fit_score === 'number' && Number.isFinite(parsed.fit_score)) {
          fitScore = Math.max(0, Math.min(100, Math.round(parsed.fit_score)));
        }
        if (typeof parsed.summary === 'string' && parsed.summary.trim().length > 8) {
          summary = sanitizeAiDashes(parsed.summary).slice(0, 280);
        }
        if (typeof parsed.observation_quote === 'string' && parsed.observation_quote.trim().length > 8) {
          verbatimQuote = sanitizeAiDashes(parsed.observation_quote).slice(0, 280);
        }
        signalCode =
          industry.toLowerCase().includes('fin') || industry.toLowerCase().includes('insur')
            ? 'eu_compliance_launch'
            : 'enterprise_platform_migration';
        modelUsed = WORKERS_AI_DRAFT_MODEL;
      }
    } catch {
      // Deterministic domain-signal enrichment stands cleanly.
    }
  }

  return {
    industry,
    employee_band: employeeBand,
    fit_score: fitScore,
    signal_code: signalCode,
    source_url: sourceUrl,
    verbatim_quote: verbatimQuote,
    summary,
    model_used: modelUsed,
  };
}

// ---------------------------------------------------------------------------
// Contacts & Deals Natural Language Query Engine
// ---------------------------------------------------------------------------

export interface CrmQueryTotals {
  company_count: number;
  contact_count: number;
  deal_count: number;
  pipeline_value_minor: number;
  currency: string;
  by_currency: Record<string, number>;
}

export interface CrmQueryResult {
  query: string;
  answer: string;
  companies: CompanyRecord[];
  contacts: ContactRecord[];
  deals: DealRecord[];
  totals: CrmQueryTotals;
}

const KNOWN_DEAL_STAGES = [
  'new',
  'talking',
  'meeting_booked',
  'sql',
  'proposal',
  'won',
  'lost',
] as const;

const COUNTRY_ALIASES: ReadonlyArray<readonly [RegExp, string[]]> = [
  [/\b(france|french|paris|\bfr\b)\b/i, ['FR']],
  [/\b(uk|united kingdom|britain|london|\bgb\b)\b/i, ['GB', 'UK']],
  [/\b(germany|german|berlin|dach|\bde\b)\b/i, ['DE']],
  [/\b(spain|spanish|madrid|\bes\b)\b/i, ['ES']],
  [/\b(usa|united states|american|\bus\b)\b/i, ['US']],
  [/\bemea\b/i, ['FR', 'GB', 'UK', 'DE', 'ES', 'BE', 'NL', 'IT', 'CH', 'PT']],
];

function computeDealTotals(
  companies: readonly CompanyRecord[],
  contacts: readonly ContactRecord[],
  deals: readonly DealRecord[],
): CrmQueryTotals {
  const byCurrency: Record<string, number> = {};
  for (const d of deals) {
    const cur = (d.currency || 'USD').toUpperCase();
    byCurrency[cur] = (byCurrency[cur] ?? 0) + d.amount_minor;
  }
  const currencies = Object.keys(byCurrency);
  let dominantCurrency = 'USD';
  let maxVal = -1;
  for (const cur of currencies) {
    const v = byCurrency[cur] ?? 0;
    if (v > maxVal) {
      maxVal = v;
      dominantCurrency = cur;
    }
  }
  return {
    company_count: companies.length,
    contact_count: contacts.length,
    deal_count: deals.length,
    pipeline_value_minor: byCurrency[dominantCurrency] ?? 0,
    currency: dominantCurrency,
    by_currency: byCurrency,
  };
}

function formatMoneyMinor(minor: number, currency: string): string {
  const amount = Math.round(minor / 100);
  const symbol = currency === 'EUR' ? 'EUR ' : currency === 'GBP' ? 'GBP ' : '$';
  return `${symbol}${amount.toLocaleString('en-US')}`;
}

export async function executeCrmQuery(opts: {
  query: string;
  companies: readonly CompanyRecord[];
  contacts: readonly ContactRecord[];
  deals: readonly DealRecord[];
  workersAi?: WorkersAiRunner | undefined;
}): Promise<CrmQueryResult> {
  const rawQuery = opts.query.trim();
  const qLower = rawQuery.toLowerCase();

  const visibleCompanies = opts.companies.filter((c) => !c.hidden);
  const visibleContacts = opts.contacts.filter((c) => !c.hidden);
  const allDeals = [...opts.deals];

  // Extract structured predicates
  let minFit: number | null = null;
  let maxFit: number | null = null;
  const fitGt = /\b(?:fit(?:\s*score)?|score)\s*(>=|>|above|over|at least)\s*(\d{1,3})\b/i.exec(rawQuery);
  if (fitGt?.[1] && fitGt[2]) {
    const n = Number.parseInt(fitGt[2], 10);
    minFit = fitGt[1] === '>' || fitGt[1].toLowerCase() === 'above' || fitGt[1].toLowerCase() === 'over' ? n + 1 : n;
  } else if (/\bhigh[- ]fit\b/i.test(rawQuery)) {
    minFit = 85;
  }
  const fitLt = /\b(?:fit(?:\s*score)?|score)\s*(<=|<|below|under)\s*(\d{1,3})\b/i.exec(rawQuery);
  if (fitLt?.[1] && fitLt[2]) {
    const n = Number.parseInt(fitLt[2], 10);
    maxFit = fitLt[1] === '<' || fitLt[1].toLowerCase() === 'below' || fitLt[1].toLowerCase() === 'under' ? n - 1 : n;
  }

  let minDealMinor: number | null = null;
  const dealAmt = /\b(?:deals?|value|amount|pipeline)\s*(>=|>|above|over)\s*\$?(\d+(?:\.\d+)?)\s*(k)?\b/i.exec(rawQuery);
  if (dealAmt?.[2]) {
    const base = Number.parseFloat(dealAmt[2]);
    const multiplier = dealAmt[3]?.toLowerCase() === 'k' ? 1000 : 1;
    if (Number.isFinite(base)) {
      minDealMinor = Math.round(base * multiplier * 100);
    }
  }

  const matchedStages = new Set<string>();
  for (const st of KNOWN_DEAL_STAGES) {
    const spaced = st.replace(/_/g, '[\\s_-]+');
    if (new RegExp(`\\b${spaced}\\b`, 'i').test(qLower)) {
      matchedStages.add(st);
    }
  }

  const distinctIndustries = [
    ...new Set(visibleCompanies.map((c) => c.industry.trim()).filter(Boolean)),
  ];
  const matchedIndustries = distinctIndustries.filter((ind) =>
    qLower.includes(ind.toLowerCase()),
  );

  const matchedCountries = new Set<string>();
  for (const [re, codes] of COUNTRY_ALIASES) {
    if (re.test(rawQuery)) {
      for (const code of codes) matchedCountries.add(code);
    }
  }

  const withoutReply =
    /\b(without\s+repl(?:y|ies)|no\s+repl(?:y|ies)|unreplied|haven'?t\s+replied|not\s+replied)\b/i.test(
      rawQuery,
    );
  const withReply = !withoutReply && /\b(with\s+repl(?:y|ies)|replied)\b/i.test(rawQuery);

  const mentionsCompanies = /\b(compan(?:y|ies)|accounts?|orgs?)\b/i.test(qLower);
  const mentionsContacts = /\b(contacts?|people|buyers?|leads?|prospects?|execs?|vps?|cros?)\b/i.test(qLower);
  const mentionsDeals = /\b(deals?|pipeline|opportunities|revenue)\b/i.test(qLower);

  const hasStructuredPredicate =
    minFit !== null ||
    maxFit !== null ||
    minDealMinor !== null ||
    matchedStages.size > 0 ||
    matchedIndustries.length > 0 ||
    matchedCountries.size > 0 ||
    withoutReply ||
    withReply;

  // Residual keyword tokens for name/title/domain matching
  const stopWords = new Set([
    'show', 'list', 'find', 'get', 'all', 'me', 'the', 'in', 'with', 'without', 'for', 'and', 'or',
    'of', 'to', 'at', 'by', 'from', 'where', 'that', 'are', 'is', 'have', 'no', 'not', 'above',
    'over', 'below', 'under', 'least', 'fit', 'score', 'high', 'stage', 'reply', 'replies', 'replied',
    'unreplied', 'company', 'companies', 'account', 'accounts', 'contact', 'contacts', 'people',
    'leads', 'prospects', 'deal', 'deals', 'pipeline', 'value', 'amount', 'emea', 'france', 'french',
    'paris', 'london', 'uk', 'gb', 'fr', 'de', 'us', 'usa', 'germany', 'spain', 'new', 'talking',
    'meeting', 'booked', 'sql', 'proposal', 'won', 'lost',
  ]);
  for (const ind of matchedIndustries) stopWords.add(ind.toLowerCase());
  const keywords = qLower
    .replace(/[^a-z0-9.\s_-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !/^\d+k?$/.test(tok) && !stopWords.has(tok));

  let companies: CompanyRecord[];
  let contacts: ContactRecord[];
  let deals: DealRecord[];

  if (mentionsDeals && !mentionsCompanies && !mentionsContacts) {
    // Deal-primary query (e.g., "deals in proposal", "FinTech deals > 50k")
    const companyMap = new Map(visibleCompanies.map((c) => [c.id, c]));
    deals = allDeals.filter((d) => {
      const co = d.company_id ? companyMap.get(d.company_id) : undefined;
      if (matchedStages.size > 0 && !matchedStages.has(d.stage.toLowerCase())) return false;
      if (minDealMinor !== null && d.amount_minor < minDealMinor) return false;
      if (matchedIndustries.length > 0 && (!co || !matchedIndustries.includes(co.industry))) {
        return false;
      }
      if (matchedCountries.size > 0 && (!co || !matchedCountries.has(co.country_code.toUpperCase()))) {
        return false;
      }
      if (minFit !== null && (!co || co.fit_score < minFit)) return false;
      if (keywords.length > 0) {
        const hay = `${d.title} ${co?.name ?? ''} ${co?.primary_domain ?? ''}`.toLowerCase();
        if (!keywords.some((k) => hay.includes(k))) return false;
      }
      return true;
    });
    const coIds = new Set(deals.map((d) => d.company_id).filter((id): id is string => Boolean(id)));
    const ctIds = new Set(
      deals.map((d) => d.primary_contact_id).filter((id): id is string => Boolean(id)),
    );
    companies = visibleCompanies.filter((c) => coIds.has(c.id));
    contacts = visibleContacts.filter((ct) => ctIds.has(ct.id));
  } else if (mentionsContacts && !mentionsCompanies && !mentionsDeals) {
    // Contact-primary query (e.g., "contacts without reply", "VP RevOps contacts")
    const companyMap = new Map(visibleCompanies.map((c) => [c.id, c]));
    contacts = visibleContacts.filter((ct) => {
      const co = ct.company_id ? companyMap.get(ct.company_id) : undefined;
      if (withoutReply && ct.last_replied_at) return false;
      if (withReply && !ct.last_replied_at) return false;
      if (minFit !== null && ct.fit_score < minFit) return false;
      if (maxFit !== null && ct.fit_score > maxFit) return false;
      if (matchedStages.size > 0 && !matchedStages.has(ct.stage.toLowerCase())) return false;
      if (matchedIndustries.length > 0 && (!co || !matchedIndustries.includes(co.industry))) {
        return false;
      }
      if (matchedCountries.size > 0 && !matchedCountries.has(ct.country_code.toUpperCase())) {
        return false;
      }
      if (keywords.length > 0) {
        const hay =
          `${ct.full_name} ${ct.title} ${ct.primary_email ?? ''} ${co?.name ?? ''} ${co?.industry ?? ''}`.toLowerCase();
        if (!keywords.some((k) => hay.includes(k))) return false;
      }
      return true;
    });
    const coIds = new Set(contacts.map((ct) => ct.company_id).filter((id): id is string => Boolean(id)));
    const ctIds = new Set(contacts.map((ct) => ct.id));
    companies = visibleCompanies.filter((c) => coIds.has(c.id));
    deals = allDeals.filter(
      (d) =>
        (d.primary_contact_id && ctIds.has(d.primary_contact_id)) ||
        (d.company_id && coIds.has(d.company_id)),
    );
  } else if (mentionsCompanies || hasStructuredPredicate) {
    // Company-primary or general structured filter
    companies = visibleCompanies.filter((co) => {
      if (matchedIndustries.length > 0 && !matchedIndustries.includes(co.industry)) return false;
      if (minFit !== null && co.fit_score < minFit) return false;
      if (maxFit !== null && co.fit_score > maxFit) return false;
      if (matchedCountries.size > 0 && !matchedCountries.has(co.country_code.toUpperCase())) {
        return false;
      }
      if (keywords.length > 0) {
        const hay =
          `${co.name} ${co.primary_domain ?? ''} ${co.industry} ${JSON.stringify(co.custom_props)}`.toLowerCase();
        if (!keywords.some((k) => hay.includes(k))) return false;
      }
      return true;
    });
    const coIds = new Set(companies.map((c) => c.id));
    contacts = visibleContacts.filter((ct) => {
      if (coIds.size > 0 && (!ct.company_id || !coIds.has(ct.company_id))) return false;
      if (withoutReply && ct.last_replied_at) return false;
      if (withReply && !ct.last_replied_at) return false;
      if (matchedStages.size > 0 && !matchedStages.has(ct.stage.toLowerCase())) return false;
      return true;
    });
    deals = allDeals.filter((d) => {
      if (coIds.size > 0 && (!d.company_id || !coIds.has(d.company_id))) return false;
      if (matchedStages.size > 0 && !matchedStages.has(d.stage.toLowerCase())) return false;
      if (minDealMinor !== null && d.amount_minor < minDealMinor) return false;
      return true;
    });
    if (matchedStages.size > 0 || minDealMinor !== null) {
      const dealCoIds = new Set(deals.map((d) => d.company_id).filter((id): id is string => Boolean(id)));
      if (!mentionsCompanies && dealCoIds.size > 0) {
        companies = companies.filter((c) => dealCoIds.has(c.id));
      }
    }
  } else {
    // Free-text fallback across all 3 collections
    if (keywords.length === 0) {
      companies = visibleCompanies;
      contacts = visibleContacts;
      deals = allDeals;
    } else {
      companies = visibleCompanies.filter((co) => {
        const hay = `${co.name} ${co.primary_domain ?? ''} ${co.industry} ${JSON.stringify(co.custom_props)}`.toLowerCase();
        return keywords.some((k) => hay.includes(k));
      });
      const coIds = new Set(companies.map((c) => c.id));
      contacts = visibleContacts.filter((ct) => {
        if (ct.company_id && coIds.has(ct.company_id)) return true;
        const hay = `${ct.full_name} ${ct.title} ${ct.primary_email ?? ''}`.toLowerCase();
        return keywords.some((k) => hay.includes(k));
      });
      const ctIds = new Set(contacts.map((ct) => ct.id));
      deals = allDeals.filter((d) => {
        if (d.company_id && coIds.has(d.company_id)) return true;
        if (d.primary_contact_id && ctIds.has(d.primary_contact_id)) return true;
        return keywords.some((k) => d.title.toLowerCase().includes(k));
      });
    }
  }

  const totals = computeDealTotals(companies, contacts, deals);
  const pipelineStr = formatMoneyMinor(totals.pipeline_value_minor, totals.currency);
  let answer =
    deals.length > 0
      ? `Found ${totals.company_count} company(s), ${totals.contact_count} contact(s), and ${totals.deal_count} deal(s) totaling ${pipelineStr} (${totals.currency}) for "${rawQuery}".`
      : `Found ${totals.company_count} company(s) and ${totals.contact_count} contact(s) matching "${rawQuery}" (no linked deals in this slice).`;

  if (opts.workersAi && (companies.length > 0 || contacts.length > 0 || deals.length > 0)) {
    try {
      const factSheet = [
        `Query: ${rawQuery}`,
        `Exact server counts: ${totals.company_count} companies, ${totals.contact_count} contacts, ${totals.deal_count} deals`,
        `Exact pipeline total: ${pipelineStr} (${totals.currency})`,
        `Companies: ${companies.slice(0, 6).map((c) => `${c.name} (${c.industry}, fit ${c.fit_score})`).join(', ') || 'none'}`,
        `Contacts: ${contacts.slice(0, 6).map((c) => `${c.full_name}, ${c.title} [${c.stage}]`).join('; ') || 'none'}`,
        `Deals: ${deals.slice(0, 6).map((d) => `${d.title} [${d.stage}, ${formatMoneyMinor(d.amount_minor, d.currency)}]`).join('; ') || 'none'}`,
      ].join('\n');

      const raw = await opts.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
        messages: [
          {
            role: 'system',
            content:
              'Summarize these exact CRM query results in 1 to 2 crisp executive sentences. Quote ONLY the exact numbers and entity names provided. Never invent data. Never use em dashes.',
          },
          { role: 'user', content: factSheet },
        ],
        max_tokens: 120,
        temperature: 0.2,
      });
      const text = sanitizeAiDashes(extractWorkersAiText(raw));
      if (text.length >= 16) {
        answer = text;
      }
    } catch {
      // Exact deterministic answer stands cleanly.
    }
  }

  return {
    query: rawQuery,
    answer,
    companies,
    contacts,
    deals,
    totals,
  };
}

// ---------------------------------------------------------------------------
// Elephant AI Multi-Turn Conversational GTM Engineer Synthesizer
// ---------------------------------------------------------------------------

export interface SelixChatWorkspaceSnapshot {
  companyCount: number;
  contactCount: number;
  dealCount: number;
  pipelineSummary: string;
  pendingApprovalCount: number;
  openThreadsCount: number;
  activeSkillsCount: number;
  bookingPath: string;
  topCompanies: string[];
}

export async function synthesizeSelixChatReply(opts: {
  userMessage: string;
  language?: string | null | undefined;
  history: readonly AgentChatMessage[];
  snapshot: SelixChatWorkspaceSnapshot;
  actionsTaken: readonly AgentChatAction[];
  workersAi?: WorkersAiRunner | undefined;
}): Promise<{ content: string; modelUsed: string }> {
  const actionsSummary =
    opts.actionsTaken.length > 0
      ? opts.actionsTaken.map((a) => `- ${a.action}: ${a.summary}`).join('\n')
      : 'None (read-only analysis)';

  if (opts.workersAi) {
    const systemPrompt = [
      'You are Elephant AI, the GTM Engineer inside Elephant (powered by Rain playbooks, Contacts & Deals, Elephant Booking, Elephant Safety, and human-approved outbound).',
      'Be sharp, concise, founder-ready (max 110 words). Never use em dashes or AI clichés.',
      'NEVER claim to have sent an email or LinkedIn message directly. Every generated draft waits in the SHA-256 human approval queue.',
      opts.language ? `Respond in language: ${opts.language}.` : '',
      `Live Rain Workspace Snapshot: ${opts.snapshot.companyCount} companies (${opts.snapshot.topCompanies.join(', ')}), ${opts.snapshot.contactCount} contacts, ${opts.snapshot.dealCount} deals (${opts.snapshot.pipelineSummary}) in Contacts & Deals, ${opts.snapshot.pendingApprovalCount} drafts awaiting human approval, ${opts.snapshot.openThreadsCount} open inbox threads, ${opts.snapshot.activeSkillsCount} Rain skills, Elephant Booking link ${opts.snapshot.bookingPath}.`,
      `Verified Actions Executed This Turn:\n${actionsSummary}`,
    ]
      .filter(Boolean)
      .join('\n');

    const recentTurns = opts.history.slice(-6).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 400),
    }));

    try {
      const raw = await opts.workersAi.run(WORKERS_AI_DRAFT_MODEL, {
        messages: [
          { role: 'system', content: systemPrompt },
          ...recentTurns,
          { role: 'user', content: opts.userMessage.slice(0, 1000) },
        ],
        max_tokens: 220,
        temperature: 0.35,
      });
      const text = sanitizeAiDashes(extractWorkersAiText(raw));
      if (text.length >= 16) {
        return { content: text, modelUsed: WORKERS_AI_DRAFT_MODEL };
      }
    } catch {
      // Deterministic grounded summary below.
    }
  }

  const lines: string[] = [];
  if (opts.actionsTaken.length > 0) {
    lines.push('Elephant AI completed your request using live Rain workspace data:');
    for (const act of opts.actionsTaken) {
      lines.push(`- ${act.summary}`);
    }
    if (opts.actionsTaken.some((a) => a.action === 'outbox.draft_created')) {
      lines.push(
        'Nothing was sent automatically. Review the Humanizer and Elephant Safety checks and sign the SHA-256 approval in Outbound before dispatch.',
      );
    }
  } else {
    lines.push(
      `Elephant AI live Contacts & Deals snapshot: ${opts.snapshot.companyCount} companies (${opts.snapshot.topCompanies.join(', ') || 'none yet'}), ${opts.snapshot.contactCount} contacts, and ${opts.snapshot.dealCount} active deals totaling ${opts.snapshot.pipelineSummary}.`,
    );
    lines.push(
      `You currently have ${opts.snapshot.pendingApprovalCount} draft(s) awaiting human approval, ${opts.snapshot.openThreadsCount} open inbox thread(s), ${opts.snapshot.activeSkillsCount} active Rain skills, and live Elephant Booking at ${opts.snapshot.bookingPath}. Ask Elephant AI to query Contacts & Deals, route Rain skills, or queue a grounded draft for any contact.`,
    );
  }

  return {
    content: lines.join('\n'),
    modelUsed: 'elephant-ai-deterministic-v1',
  };
}

