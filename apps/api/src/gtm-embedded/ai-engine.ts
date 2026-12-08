import { sha256Hex } from '@vision/core';
import type {
  AbArm,
  CachedSkillRecord,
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
      'Attach a verified https:// Cal.diy booking URL.',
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
// Beacon Threat Scanner (OWASP LLM01 / LLM02 / LLM06 + Lethal Trifecta)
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

const BEACON_THREAT_RULES: readonly ThreatRuleSpec[] = [
  {
    ruleId: 'beacon.llm01.prompt-injection',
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
    ruleId: 'beacon.llm02.secret-exfiltration',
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
    ruleId: 'beacon.llm06.credential-leakage',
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
  for (const rule of BEACON_THREAT_RULES) {
    if (rule.pattern.test(text)) {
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

  if (lang === 'fr') {
    if (isLinkedin) {
      return {
        subject: '',
        body: `Bonjour ${firstName}, j'ai note chez ${params.companyName} : "${quoteSnippet}". Nous aidons les equipes ${params.contactTitle} avec ${cleanOffer}. Disponible 15 min la semaine prochaine ? ${params.bookingUrl}`,
      };
    }
    return {
      subject: `${params.companyName} et la revue commerciale`,
      body: `Bonjour ${firstName},\n\nJ'ai lu votre actualite chez ${params.companyName} : "${quoteSnippet}".\n\nNous accompagnons les dirigeants ${params.contactTitle} avec ${cleanOffer}, tout en gardant chaque envoi valide par un humain.\n\nSi le sujet est d'actualite, vous pouvez choisir un creneau de 20 min ici : ${params.bookingUrl}\n\nBien cordialement,\nL'equipe Elephant`,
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
      body: `Hola ${firstName},\n\nVi esta nota sobre ${params.companyName}: "${quoteSnippet}".\n\nTrabajamos con lideres de ${params.contactTitle} en ${cleanOffer}, con trazabilidad completa y aprobacion humana.\n\nSi tiene sentido revisarlo en 20 minutos, aqui tienes agenda directa: ${params.bookingUrl}\n\nUn saludo,\nEquipo Elephant`,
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
      body: `Ola ${firstName},\n\nAcompanhei a novidade da ${params.companyName}: "${quoteSnippet}".\n\nAjudamos lideres de ${params.contactTitle} com ${cleanOffer}, mantendo aprovacoes humanas e dados auditaveis.\n\nSe fizer sentido conversar por 20 minutos, segue link direto: ${params.bookingUrl}\n\nAbracos,\nTime Elephant`,
    };
  }

  if (isLinkedin) {
    return {
      subject: '',
      body: `Hi ${firstName}, noticed ${params.companyName}'s update: "${quoteSnippet}". We built ${cleanOffer} for teams like yours. Open to a quick 15 min look next week? ${params.bookingUrl}`,
    };
  }

  return {
    subject: `${params.companyName} enterprise buyer workflow`,
    body: `Hi ${firstName},\n\nSaw the recent note from ${params.companyName}: "${quoteSnippet}".\n\nGiven your role as ${params.contactTitle}, wanted to share how we help EMEA teams with ${cleanOffer} while keeping every outbound touch human-approved and verifiable.\n\nWorth a 20 minute walkthrough next week? Direct calendar link: ${params.bookingUrl}\n\nBest,\nElephant Founders`,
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

    const systemPrompt = [
      'You write concise, direct, human-sounding B2B founder outreach.',
      `Language: ${lang.toUpperCase()}.`,
      isLinkedin
        ? 'Channel: LinkedIn DM. Maximum 65 words. Return ONLY the message body.'
        : 'Channel: Cold Email. Maximum 110 words. Return line 1 as "SUBJECT: <4-7 words>" followed by a blank line and the plain text body.',
      'STRICT RULES: Never use em dashes or en dashes. Never use words like delve, tapestry, leverage, game-changer, synergy, revolutionize, circle back, cutting-edge, or "hope this finds you well". Never invent fake urgency.',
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
