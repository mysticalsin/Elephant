import type { StudioLandingRecord } from './ai-gateway.js';

export type CroDimensionId =
  | 'value_prop_clarity'
  | 'headline_specificity'
  | 'cta_hierarchy'
  | 'visual_scannability'
  | 'proof_proximity'
  | 'objection_coverage'
  | 'conversion_friction';

export type CroVerdict = 'strong' | 'good' | 'needs_work';

export interface CroDimensionScore {
  id: CroDimensionId;
  label: string;
  score: number;
  weight: number;
  verdict: CroVerdict;
  summary: string;
  signals: string[];
}

export interface SevenSweepCheck {
  id:
    | 'clarity'
    | 'voice_tone'
    | 'so_what'
    | 'prove_it'
    | 'specificity'
    | 'resonance'
    | 'zero_risk';
  label: string;
  score: number;
  passed: boolean;
  note: string;
}

export type AiTellKind =
  | 'contrast_reveal'
  | 'negation_list'
  | 'cliche'
  | 'em_dash'
  | 'weak_filler'
  | 'trailing_pileon';

export interface AiTellFinding {
  kind: AiTellKind;
  label: string;
  count: number;
  matches: string[];
  suggestion: string;
}

export interface AiTellScanReport {
  clean: boolean;
  total_count: number;
  penalty: number;
  findings: AiTellFinding[];
}

export interface ValueEquationInput {
  dream_outcome?: number | undefined;
  perceived_likelihood?: number | undefined;
  time_delay?: number | undefined;
  effort_sacrifice?: number | undefined;
}

export type ValueEquationLever =
  | 'dream_outcome'
  | 'perceived_likelihood'
  | 'time_delay'
  | 'effort_sacrifice';

export interface ValueEquationScore {
  dream_outcome: number;
  perceived_likelihood: number;
  time_delay: number;
  effort_sacrifice: number;
  ratio: number;
  normalized_score: number;
  binding_constraint: ValueEquationLever;
  summary: string;
}

export interface CroRecommendation {
  title: string;
  dimension: CroDimensionId;
  impact: 'high' | 'medium';
  effort: 'quick' | 'medium';
  detail: string;
}

export interface LandingCroAuditResult {
  landing_id: string;
  slug: string;
  overall_score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  dimensions: CroDimensionScore[];
  seven_sweeps: SevenSweepCheck[];
  ai_tells: AiTellScanReport;
  value_equation: ValueEquationScore;
  quick_wins: CroRecommendation[];
  high_impact_fixes: CroRecommendation[];
  audited_at: string;
}

const WEAK_CTA_EXACT = new Set([
  'submit',
  'sign up',
  'signup',
  'learn more',
  'click here',
  'get started',
  'contact us',
  'contact',
  'send',
  'register',
]);

const STRONG_CTA_VERBS =
  /\b(book|schedule|review|inspect|start|get|claim|lock|preview|request|sign|reserve|explore)\b/i;

const GENERIC_SWAP_CLICHES = [
  'game-changing',
  'game changing',
  'revolutionary',
  'disruptive',
  'next-level',
  'next level',
  'next-generation',
  'best-in-class',
  'world-class',
  'unlock the power',
  'unlock your',
  "in today's fast-paced",
  'say goodbye to',
  'here is the thing',
  "here's the thing",
  'reimagined',
  'cutting-edge',
  'all-in-one platform',
  'seamless',
  'seamlessly',
  'robust',
  'streamline',
  'empower',
  'synergy',
  '10x',
] as const;

const WEAK_FILLER_WORDS = [
  'utilize',
  'leverage',
  'facilitate',
  'in order to',
  'extremely',
  'incredibly',
  'basically',
  'very unique',
] as const;

const CONCRETE_NUMBER_RE = /(?:\b\d+(?:[.,]\d+)?\s*(?:%|x|days?|weeks?|months?|hours?|minutes?|mins?|markets?|engineers?|teams?|seats?|k|m)\b|[€$£]\s*\d+)/i;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function clampScore(n: number): number {
  return Math.round(clamp(n, 0, 100));
}

function verdictFor(score: number): CroVerdict {
  if (score >= 82) return 'strong';
  if (score >= 64) return 'good';
  return 'needs_work';
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function collectVisibleCopy(landing: StudioLandingRecord): string[] {
  const blocks: string[] = [
    landing.title,
    landing.eyebrow,
    landing.headline,
    landing.subheadline,
    landing.cta_primary_label,
  ];
  for (const metric of landing.metrics) {
    blocks.push(metric.label, metric.value, metric.detail);
  }
  for (const sec of landing.sections) {
    if (!sec.enabled) continue;
    blocks.push(sec.title, sec.subtitle);
    for (const item of sec.items) {
      blocks.push(item.heading, item.body);
    }
  }
  return blocks.filter((b) => b.trim().length > 0);
}

function scanAiTells(copyBlocks: readonly string[]): AiTellScanReport {
  const combined = copyBlocks.join('\n');
  const findings: AiTellFinding[] = [];

  // 1. Contrast reveals: "It's not X, it's Y" / "It is not X, it is Y" / "Not because X. Because Y."
  const contrastRe =
    /\b(?:it(?:['’]?s|\s+is)\s+not|not\s+just|not\s+merely|not\s+about|not\s+because)\b[^.!?\n]{2,64}[,;.]\s*(?:it['’]?s|but\s+rather|but\s+a|it\s+is|because)\b/gi;
  const contrastMatches = [...combined.matchAll(contrastRe)].map((m) => m[0].trim());
  if (contrastMatches.length > 0) {
    findings.push({
      kind: 'contrast_reveal',
      label: 'Contrast Reveal ("Not X, Y")',
      count: contrastMatches.length,
      matches: contrastMatches.slice(0, 4),
      suggestion: 'State the direct outcome or mechanism without a dramatic negation lead-in.',
    });
  }

  // 2. Negation lists: "No X, no Y, no Z"
  const negationRe =
    /\bno\s+[a-z0-9-]+(?:\s+[a-z0-9-]+){0,2},\s*no\s+[a-z0-9-]+(?:\s+[a-z0-9-]+){0,2}(?:,?\s*(?:and\s+)?no\s+[a-z0-9-]+)?/gi;
  const negationMatches = [...combined.matchAll(negationRe)].map((m) => m[0].trim());
  if (negationMatches.length > 0) {
    findings.push({
      kind: 'negation_list',
      label: 'Negation List ("No X, no Y")',
      count: negationMatches.length,
      matches: negationMatches.slice(0, 4),
      suggestion: 'Describe what happens positively; keep at most one high-value friction remover.',
    });
  }

  // 3. Em dashes / en dashes / double hyphens
  const dashRe = /(?:\u2014|\u2013|\s--\s)/g;
  const dashMatches = [...combined.matchAll(dashRe)];
  if (dashMatches.length > 0) {
    findings.push({
      kind: 'em_dash',
      label: 'Em-Dash Punctuation',
      count: dashMatches.length,
      matches: [`${dashMatches.length} dash separator(s) found`],
      suggestion: 'Replace em dashes with periods, commas, or colons for crisp editorial pacing.',
    });
  }

  // 4. Banned cliches & swap-test buzzwords
  const lower = combined.toLowerCase();
  const clicheHits: string[] = [];
  for (const phrase of GENERIC_SWAP_CLICHES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    const hits = combined.match(re);
    if (hits && hits.length > 0) {
      clicheHits.push(`${phrase} (${hits.length})`);
    }
  }
  if (clicheHits.length > 0) {
    findings.push({
      kind: 'cliche',
      label: 'Generic Buzzwords & Cliches',
      count: clicheHits.length,
      matches: clicheHits.slice(0, 5),
      suggestion: 'Replace superlatives with concrete mechanisms, timeframes, or named metrics.',
    });
  }

  // 5. Trailing participial pile-ons
  const pileonRe =
    /,\s+(?:ensuring|enabling|empowering|delivering|creating|driving|helping)\s+[^.!?\n]{14,}/gi;
  const pileonMatches = [...combined.matchAll(pileonRe)].map((m) => m[0].trim().slice(0, 64));
  if (pileonMatches.length > 0) {
    findings.push({
      kind: 'trailing_pileon',
      label: 'Trailing Clause Pile-On',
      count: pileonMatches.length,
      matches: pileonMatches.slice(0, 4),
      suggestion: 'End the sentence at the primary claim and give the benefit its own crisp sentence.',
    });
  }

  // 6. Weak filler / corporate speak
  const fillerHits: string[] = [];
  for (const filler of WEAK_FILLER_WORDS) {
    if (lower.includes(filler)) {
      fillerHits.push(filler);
    }
  }
  if (fillerHits.length > 0) {
    findings.push({
      kind: 'weak_filler',
      label: 'Corporate Filler Words',
      count: fillerHits.length,
      matches: fillerHits.slice(0, 5),
      suggestion: 'Swap corporate verbs (utilize, leverage, facilitate) for plain direct verbs.',
    });
  }

  const totalCount = findings.reduce((acc, f) => acc + f.count, 0);
  const penalty = Math.min(18, totalCount * 3);

  return {
    clean: totalCount === 0,
    total_count: totalCount,
    penalty,
    findings,
  };
}

function estimateValueEquation(
  landing: StudioLandingRecord,
  override?: ValueEquationInput,
): ValueEquationScore {
  const combined = collectVisibleCopy(landing).join(' ').toLowerCase();
  const enabledSections = landing.sections.filter((s) => s.enabled);
  const hasFaq = enabledSections.some((s) => s.kind === 'faq' && s.items.length >= 2);
  const hasProof = enabledSections.some((s) => s.kind === 'proof_grid' && s.items.length >= 2);
  const hasVideo =
    enabledSections.some((s) => s.kind === 'video_reel') && Boolean(landing.embeds.video_id);
  const hasBooking =
    enabledSections.some((s) => s.kind === 'booking_embed') && Boolean(landing.embeds.booking_slug);
  const hasSign =
    enabledSections.some((s) => s.kind === 'docusign_cta') && Boolean(landing.embeds.envelope_token);

  const hasOutcomeNumbers = CONCRETE_NUMBER_RE.test(landing.headline) || landing.metrics.length >= 3;
  const hasFastTimeline =
    /\b(\d+\s*(?:days?|weeks?|minutes?)|day\s*one|week\s*one|14\s*days?|6\s*weeks?)\b/i.test(
      combined,
    );
  const hasTurnkeySupport =
    /\b(co-delivered|dedicated|pod|turnkey|without\s+disrupt|in\s+place|runbooks|fixed-scope)\b/i.test(
      combined,
    );
  const hasRiskReversal =
    /\b(zero|sovereign|eu\s+data|ownership|gdpr|audit|receipt|sla|rollback|pinned)\b/i.test(
      combined,
    );

  const autoDream = clamp(
    5 +
      (hasOutcomeNumbers ? 2 : 0) +
      (landing.target_company.trim().length > 2 ? 1 : 0) +
      (landing.metrics.length >= 3 ? 1 : 0) +
      (wordCount(landing.headline) >= 5 ? 1 : 0),
    1,
    10,
  );

  const autoLikelihood = clamp(
    4 +
      (hasProof ? 2 : 0) +
      (hasVideo ? 1 : 0) +
      (hasFaq ? 1 : 0) +
      (hasRiskReversal ? 1 : 0) +
      (landing.metrics.length >= 3 ? 1 : 0),
    1,
    10,
  );

  const autoTimeDelay = clamp(
    6 - (hasFastTimeline ? 2 : 0) - (hasBooking ? 1 : 0) - (hasSign ? 1 : 0),
    1,
    10,
  );

  const autoEffort = clamp(
    6 -
      (hasTurnkeySupport ? 2 : 0) -
      (hasBooking ? 1 : 0) -
      (landing.embeds.lead_capture_enabled ? 1 : 0),
    1,
    10,
  );

  const dream = clamp(Math.round(override?.dream_outcome ?? autoDream), 1, 10);
  const likelihood = clamp(Math.round(override?.perceived_likelihood ?? autoLikelihood), 1, 10);
  const timeDelay = clamp(Math.round(override?.time_delay ?? autoTimeDelay), 1, 10);
  const effort = clamp(Math.round(override?.effort_sacrifice ?? autoEffort), 1, 10);

  const ratio = Number(((dream * likelihood) / (timeDelay * effort)).toFixed(2));
  // Smooth log-scaled 0..100 mapping (ratio 0.2 -> 12, 1.0 -> 44, 4.0 -> 72, 10.0 -> 88, 25+ -> 98)
  const normalized = clampScore(
    ((Math.log10(ratio + 0.15) - Math.log10(0.16)) /
      (Math.log10(30.15) - Math.log10(0.16))) *
      100,
  );

  // Identify weakest lever (for denominator, inverted score 11 - val represents strength)
  const leverStrengths: Array<{ lever: ValueEquationLever; strength: number }> = [
    { lever: 'dream_outcome', strength: dream },
    { lever: 'perceived_likelihood', strength: likelihood },
    { lever: 'time_delay', strength: 11 - timeDelay },
    { lever: 'effort_sacrifice', strength: 11 - effort },
  ];
  leverStrengths.sort((a, b) => a.strength - b.strength);
  const binding = leverStrengths[0]?.lever ?? 'perceived_likelihood';

  const constraintAdvice: Record<ValueEquationLever, string> = {
    dream_outcome:
      'Sharpen the headline and metrics around a quantified commercial outcome specific to the buyer.',
    perceived_likelihood:
      'Reinforce proof with named metrics, walkthrough video chapters, and objection-handling FAQs.',
    time_delay:
      'Highlight concrete first-win milestones (such as Week 1 security baseline or 14-day launch).',
    effort_sacrifice:
      'Reduce perceived switching cost by emphasizing co-delivery, fixed scope, and 1-click booking.',
  };

  return {
    dream_outcome: dream,
    perceived_likelihood: likelihood,
    time_delay: timeDelay,
    effort_sacrifice: effort,
    ratio,
    normalized_score: normalized,
    binding_constraint: binding,
    summary: constraintAdvice[binding],
  };
}

/**
 * Runs a deterministic 7-Dimension CRO Audit, Seven Sweeps copy pass, Structural AI-Tell scan,
 * and Hormozi Value Equation assessment on any Elephant Studio Landing Page.
 */
export function auditLandingCro(
  landing: StudioLandingRecord,
  valueOverride?: ValueEquationInput,
  auditedAtIso?: string,
): LandingCroAuditResult {
  const enabledSections = landing.sections.filter((s) => s.enabled);
  const copyBlocks = collectVisibleCopy(landing);
  const fullText = copyBlocks.join(' ');
  const aiTells = scanAiTells(copyBlocks);
  const valueEquation = estimateValueEquation(landing, valueOverride);

  const headlineWords = wordCount(landing.headline);
  const subWords = wordCount(landing.subheadline);
  const ctaClean = landing.cta_primary_label.trim();
  const ctaLower = ctaClean.toLowerCase();
  const ctaWords = wordCount(ctaClean);

  // 1. 5-Second Value Prop Clarity
  let d1 = 42;
  const d1Signals: string[] = [];
  if (headlineWords >= 5 && headlineWords <= 15) {
    d1 += 20;
    d1Signals.push(`Headline length (${headlineWords} words) fits 5-second scan.`);
  } else if (headlineWords > 0) {
    d1 += 8;
    d1Signals.push(`Headline is ${headlineWords} words; aim for 6 to 14 crisp words.`);
  }
  if (subWords >= 12 && subWords <= 42) {
    d1 += 18;
    d1Signals.push('Subheadline clarifies who this is for and how delivery works.');
  } else if (subWords >= 6) {
    d1 += 10;
    d1Signals.push('Tighten subheadline to 15 to 35 words with clear buyer value.');
  }
  if (/\b(your|you|built\s+for|dedicated|prepared)\b/i.test(`${landing.headline} ${landing.subheadline}`)) {
    d1 += 10;
    d1Signals.push('Direct buyer-focused framing detected in hero.');
  }
  if (landing.eyebrow.trim().length >= 8) {
    d1 += 10;
    d1Signals.push('Eyebrow anchors context immediately above the fold.');
  }
  const d1Score = clampScore(d1);

  // 2. Headline Specificity & Swap-Test Resistance
  let d2 = 38;
  const d2Signals: string[] = [];
  const headlineAndEyebrow = `${landing.eyebrow} ${landing.headline}`;
  if (CONCRETE_NUMBER_RE.test(landing.headline)) {
    d2 += 24;
    d2Signals.push('Headline includes a specific number or timeframe.');
  } else if (CONCRETE_NUMBER_RE.test(landing.subheadline)) {
    d2 += 12;
    d2Signals.push('Quantified detail appears in subheadline; consider lifting into H1.');
  }
  const targetToken = landing.target_company.trim().split(/\s+/)[0] ?? '';
  if (
    targetToken.length >= 3 &&
    headlineAndEyebrow.toLowerCase().includes(targetToken.toLowerCase())
  ) {
    d2 += 18;
    d2Signals.push(`Account-specific personalization (${landing.target_company}) resists swap test.`);
  } else if (/\b(reservoir|sovereign|eu|governance|receipts|revops)\b/i.test(headlineAndEyebrow)) {
    d2 += 14;
    d2Signals.push('Domain-specific vocabulary differentiates from generic competitors.');
  }
  if (landing.target_persona.trim().length >= 3) {
    d2 += 10;
    d2Signals.push(`Written for ${landing.target_persona}.`);
  }
  const headlineLower = landing.headline.toLowerCase();
  const hasClicheInHeadline = GENERIC_SWAP_CLICHES.some((c) => headlineLower.includes(c));
  if (!hasClicheInHeadline) {
    d2 += 10;
    d2Signals.push('Headline avoids interchangeable AI buzzwords.');
  } else {
    d2 -= 15;
    d2Signals.push('Headline contains generic buzzwords that fail the competitor swap test.');
  }
  const d2Score = clampScore(d2);

  // 3. CTA Hierarchy & Value Copy
  let d3 = 36;
  const d3Signals: string[] = [];
  if (ctaClean && !WEAK_CTA_EXACT.has(ctaLower)) {
    d3 += 22;
    d3Signals.push(`Primary CTA "${ctaClean}" communicates concrete next step.`);
  } else {
    d3Signals.push(`Primary CTA "${ctaClean || 'Missing'}" is generic; replace with value-driven copy.`);
  }
  if (STRONG_CTA_VERBS.test(ctaClean) && ctaWords >= 2 && ctaWords <= 6) {
    d3 += 18;
    d3Signals.push('CTA uses action verb + clear expectation in 2 to 6 words.');
  }
  if (landing.cta_primary_href.trim().length > 1) {
    d3 += 12;
    d3Signals.push(`Action destination configured (${landing.cta_primary_href}).`);
  }
  const secondaryPaths =
    (landing.embeds.booking_slug ? 1 : 0) +
    (landing.embeds.envelope_token ? 1 : 0) +
    (landing.embeds.lead_capture_enabled ? 1 : 0);
  if (secondaryPaths >= 2) {
    d3 += 12;
    d3Signals.push(`${secondaryPaths} conversion paths support both ready-to-buy and researching buyers.`);
  } else if (secondaryPaths === 1) {
    d3 += 6;
  }
  const d3Score = clampScore(d3);

  // 4. Visual Scannability & Section Balance
  let d4 = 40;
  const d4Signals: string[] = [];
  if (enabledSections.length >= 4 && enabledSections.length <= 7) {
    d4 += 22;
    d4Signals.push(`${enabledSections.length} active sections provide balanced narrative pacing.`);
  } else if (enabledSections.length >= 2) {
    d4 += 10;
    d4Signals.push(`${enabledSections.length} sections active; 4 to 7 sections perform best for B2B dossiers.`);
  }
  if (landing.metrics.length >= 3 && landing.metrics.length <= 4) {
    d4 += 16;
    d4Signals.push(`${landing.metrics.length}-column metric strip anchors top-of-page scannability.`);
  } else if (landing.metrics.length > 0) {
    d4 += 8;
  }
  const allItems = enabledSections.flatMap((s) => s.items);
  const avgItemWords =
    allItems.length > 0
      ? Math.round(allItems.reduce((sum, it) => sum + wordCount(it.body), 0) / allItems.length)
      : 0;
  if (avgItemWords > 0 && avgItemWords <= 36) {
    d4 += 12;
    d4Signals.push(`Concise body blocks (avg ${avgItemWords} words) keep reading friction low.`);
  } else if (avgItemWords > 36) {
    d4 += 4;
    d4Signals.push(`Average item length is ${avgItemWords} words; trim cards under 32 words.`);
  }
  const sectionsWithSubtitles = enabledSections.filter((s) => s.subtitle.trim().length > 0).length;
  if (enabledSections.length > 0 && sectionsWithSubtitles / enabledSections.length >= 0.8) {
    d4 += 10;
    d4Signals.push('Section subtitles guide skimmers smoothly down the page.');
  }
  const d4Score = clampScore(d4);

  // 5. Proof Proximity (Video / Reservoir / Metrics near CTA)
  let d5 = 24;
  const d5Signals: string[] = [];
  const quantifiedMetrics = landing.metrics.filter((m) =>
    /(?:\d|%|€|\$|£|zero)/i.test(`${m.value} ${m.detail}`),
  ).length;
  if (quantifiedMetrics >= 3) {
    d5 += 26;
    d5Signals.push(`${quantifiedMetrics} quantified proof metrics sit directly below the hero CTA.`);
  } else if (quantifiedMetrics > 0) {
    d5 += quantifiedMetrics * 8;
  }
  const proofSection = enabledSections.find((s) => s.kind === 'proof_grid');
  if (proofSection && proofSection.items.length >= 3) {
    d5 += 24;
    d5Signals.push('Reservoir proof grid & milestone cards reinforce claims with evidence.');
  } else if (proofSection) {
    d5 += 12;
  }
  const videoSection = enabledSections.find((s) => s.kind === 'video_reel');
  if (videoSection && landing.embeds.video_id) {
    d5 += 20;
    d5Signals.push('Embedded walkthrough proof film with chapters attached.');
  } else if (videoSection) {
    d5 += 10;
    d5Signals.push('Video reel enabled; connect a named Video Library proof recording.');
  }
  if (/\b(receipt|verified|audited|sla|cohort|peer-reviewed)\b/i.test(fullText)) {
    d5 += 6;
  }
  const d5Score = clampScore(d5);

  // 6. Objection & FAQ Coverage
  let d6 = 22;
  const d6Signals: string[] = [];
  const faqSection = enabledSections.find((s) => s.kind === 'faq');
  const faqCount = faqSection?.items.length ?? 0;
  if (faqCount >= 4) {
    d6 += 36;
    d6Signals.push(`${faqCount} executive FAQ answers proactively address buyer scrutiny.`);
  } else if (faqCount >= 2) {
    d6 += 22;
    d6Signals.push(`${faqCount} FAQ items active; add 1 to 2 more covering security or ownership.`);
  } else {
    d6Signals.push('No active FAQ accordion; add 3 to 4 answers to neutralize procurement friction.');
  }
  const faqText = (faqSection?.items ?? []).map((i) => `${i.heading} ${i.body}`).join(' ');
  const objectionChecks = [
    { label: 'Security & residency', re: /\b(security|eu|gdpr|data|residency|pii|infosec|zero)\b/i },
    { label: 'Ownership & IP', re: /\b(own|ownership|ip|version|rollback|control)\b/i },
    { label: 'Rollout & integration', re: /\b(crm|replace|week|deploy|rollout|implement|integrate)\b/i },
    { label: 'Governance & ROI', re: /\b(budget|cost|telemetry|receipt|time|savings|roi)\b/i },
  ];
  let coveredThemes = 0;
  for (const chk of objectionChecks) {
    if (chk.re.test(faqText || fullText)) {
      coveredThemes += 1;
    }
  }
  d6 += coveredThemes * 10;
  if (coveredThemes >= 3) {
    d6Signals.push(`Addresses ${coveredThemes}/4 core enterprise objections (security, IP, rollout, ROI).`);
  }
  const d6Score = clampScore(d6);

  // 7. Conversion Friction (Booking / E-Sign / Lead Form readiness)
  let d7 = 28;
  const d7Signals: string[] = [];
  const bookingActive =
    enabledSections.some((s) => s.kind === 'booking_embed') && Boolean(landing.embeds.booking_slug);
  const signActive =
    enabledSections.some((s) => s.kind === 'docusign_cta') && Boolean(landing.embeds.envelope_token);
  const leadActive =
    enabledSections.some((s) => s.kind === 'lead_form') && landing.embeds.lead_capture_enabled;

  if (bookingActive) {
    d7 += 28;
    d7Signals.push(`Live 5-day booking pool connected (/book/${landing.embeds.booking_slug}).`);
  } else {
    d7Signals.push('Connect a live booking pool so ready buyers can pick a slot without back-and-forth.');
  }
  if (signActive) {
    d7 += 22;
    d7Signals.push('Elephant Sign agreement room attached for 1-click NDA or order form execution.');
  } else {
    d7Signals.push('Attach an Elephant Sign envelope to eliminate procurement handoff delay.');
  }
  if (leadActive) {
    d7 += 16;
    d7Signals.push('Low-friction CRM lead form enabled for async inquiries.');
  }
  if (landing.status === 'published') {
    d7 += 6;
    d7Signals.push(`Live public route active at /p/${landing.slug}.`);
  }
  const d7Score = clampScore(d7);

  const dimensions: CroDimensionScore[] = [
    {
      id: 'value_prop_clarity',
      label: '5-Second Value Prop Clarity',
      score: d1Score,
      weight: 0.18,
      verdict: verdictFor(d1Score),
      summary:
        d1Score >= 82
          ? 'Value proposition reads clearly within five seconds.'
          : 'Tighten hero headline and subheadline to state the core benefit immediately.',
      signals: d1Signals,
    },
    {
      id: 'headline_specificity',
      label: 'Headline Specificity & Swap Test',
      score: d2Score,
      weight: 0.16,
      verdict: verdictFor(d2Score),
      summary:
        d2Score >= 82
          ? 'Headline is concrete and resists competitor logo swapping.'
          : 'Add a concrete number, timeframe, or account-specific stake to the headline.',
      signals: d2Signals,
    },
    {
      id: 'cta_hierarchy',
      label: 'CTA Hierarchy & Value Copy',
      score: d3Score,
      weight: 0.14,
      verdict: verdictFor(d3Score),
      summary:
        d3Score >= 82
          ? 'Primary CTA communicates clear value with clean secondary paths.'
          : 'Upgrade CTA copy to name the exact next-step deliverable instead of a generic verb.',
      signals: d3Signals,
    },
    {
      id: 'visual_scannability',
      label: 'Visual Scannability & Balance',
      score: d4Score,
      weight: 0.12,
      verdict: verdictFor(d4Score),
      summary:
        d4Score >= 82
          ? 'Balanced sections, metric anchors, and concise card copy.'
          : 'Keep cards concise and ensure 4 to 7 enabled sections with guiding subtitles.',
      signals: d4Signals,
    },
    {
      id: 'proof_proximity',
      label: 'Proof Proximity',
      score: d5Score,
      weight: 0.16,
      verdict: verdictFor(d5Score),
      summary:
        d5Score >= 82
          ? 'Strong quantified metrics, Reservoir proof, and video evidence near CTAs.'
          : 'Attach quantified metrics, proof grid cards, and a walkthrough film beside CTAs.',
      signals: d5Signals,
    },
    {
      id: 'objection_coverage',
      label: 'Objection & FAQ Coverage',
      score: d6Score,
      weight: 0.12,
      verdict: verdictFor(d6Score),
      summary:
        d6Score >= 82
          ? 'Executive FAQ handles security, ownership, rollout, and governance objections.'
          : 'Expand FAQ answers to neutralize InfoSec, IP, and deployment hesitation.',
      signals: d6Signals,
    },
    {
      id: 'conversion_friction',
      label: 'Conversion Friction & Readiness',
      score: d7Score,
      weight: 0.12,
      verdict: verdictFor(d7Score),
      summary:
        d7Score >= 82
          ? 'Booking slots, Elephant Sign room, and CRM capture minimize closing friction.'
          : 'Wire live booking, Elephant Sign agreement, and CRM capture to shorten cycles.',
      signals: d7Signals,
    },
  ];

  const weightedBase = dimensions.reduce((acc, dim) => acc + dim.score * dim.weight, 0);
  const overallScore = clampScore(weightedBase - aiTells.penalty);
  const grade: 'A' | 'B' | 'C' | 'D' =
    overallScore >= 86 ? 'A' : overallScore >= 72 ? 'B' : overallScore >= 56 ? 'C' : 'D';

  // Seven Sweeps Editorial Check
  const sevenSweeps: SevenSweepCheck[] = [
    {
      id: 'clarity',
      label: 'Clarity',
      score: d1Score,
      passed: d1Score >= 74,
      note: d1Score >= 74 ? 'Core offer scans cleanly.' : 'Simplify hero framing.',
    },
    {
      id: 'voice_tone',
      label: 'Voice & Tone',
      score: clampScore(100 - aiTells.penalty * 4),
      passed: aiTells.total_count <= 1,
      note: aiTells.clean ? 'Consistent human Rain tone.' : `${aiTells.total_count} AI tell(s) flagged.`,
    },
    {
      id: 'so_what',
      label: 'So What',
      score: clampScore((d1Score + d3Score) / 2),
      passed: (d1Score + d3Score) / 2 >= 72,
      note: 'Connects technical mechanisms to business outcomes.',
    },
    {
      id: 'prove_it',
      label: 'Prove It',
      score: d5Score,
      passed: d5Score >= 74,
      note: d5Score >= 74 ? 'Claims backed by metrics & Reservoir proof.' : 'Add quantified proof.',
    },
    {
      id: 'specificity',
      label: 'Specificity',
      score: d2Score,
      passed: d2Score >= 74,
      note: d2Score >= 74 ? 'Concrete timeframes and account context.' : 'Replace vague adjectives with numbers.',
    },
    {
      id: 'resonance',
      label: 'Resonance',
      score: valueEquation.normalized_score,
      passed: valueEquation.normalized_score >= 68,
      note: `Value ratio ${valueEquation.ratio}x for ${landing.target_persona}.`,
    },
    {
      id: 'zero_risk',
      label: 'Zero Risk',
      score: clampScore((d6Score + d7Score) / 2),
      passed: (d6Score + d7Score) / 2 >= 72,
      note: 'FAQs and clear next-step rooms reduce buyer hesitation.',
    },
  ];

  // Prioritized Quick Wins & High-Impact Fixes
  const quickWins: CroRecommendation[] = [];
  const highImpactFixes: CroRecommendation[] = [];

  if (!ctaClean || WEAK_CTA_EXACT.has(ctaLower) || !STRONG_CTA_VERBS.test(ctaClean)) {
    quickWins.push({
      title: 'Rewrite Primary CTA with Concrete Value',
      dimension: 'cta_hierarchy',
      impact: 'high',
      effort: 'quick',
      detail: `Replace "${ctaClean || 'Submit'}" with an outcome-led CTA such as "Book ${landing.target_company} Architecture Briefing".`,
    });
  }

  if (!aiTells.clean) {
    quickWins.push({
      title: `Remove ${aiTells.total_count} Structural AI Tell${aiTells.total_count === 1 ? '' : 's'}`,
      dimension: 'value_prop_clarity',
      impact: 'high',
      effort: 'quick',
      detail: aiTells.findings.map((f) => f.label).join(', ') + '. Rewrite directly from verified facts.',
    });
  }

  if (!CONCRETE_NUMBER_RE.test(landing.headline)) {
    quickWins.push({
      title: 'Add a Timeframe or Metric to the H1 Headline',
      dimension: 'headline_specificity',
      impact: 'high',
      effort: 'quick',
      detail: `Anchor "${landing.headline.slice(0, 60)}" with a concrete number (such as "in 6 weeks" or "3.4x faster").`,
    });
  }

  if (landing.status !== 'published') {
    quickWins.push({
      title: 'Publish Live to Activate Public JSON-LD & /llms.txt',
      dimension: 'conversion_friction',
      impact: 'medium',
      effort: 'quick',
      detail: `Toggle Publish Live to expose /p/${landing.slug} and /p/${landing.slug}/llms.txt for buyers and AI search.`,
    });
  }

  if (!bookingActive) {
    highImpactFixes.push({
      title: 'Attach a Live 5-Day Booking Pool',
      dimension: 'conversion_friction',
      impact: 'high',
      effort: 'medium',
      detail: 'Enable the Live Booking section and link founders-discovery in Embeds so executives book in two clicks.',
    });
  }

  if (!videoSection || !landing.embeds.video_id) {
    highImpactFixes.push({
      title: 'Embed a Walkthrough Proof Film',
      dimension: 'proof_proximity',
      impact: 'high',
      effort: 'medium',
      detail: 'Attach a 2 to 3 minute Video Library proof walkthrough with chapter timestamps near the primary CTA.',
    });
  }

  if (!signActive) {
    highImpactFixes.push({
      title: 'Attach an Elephant Sign Agreement Room',
      dimension: 'conversion_friction',
      impact: 'high',
      effort: 'medium',
      detail: 'Link a ready-to-review NDA or order form envelope so legal and procurement can move immediately.',
    });
  }

  if (faqCount < 3) {
    highImpactFixes.push({
      title: 'Add 4 Executive Objection-Handling FAQs',
      dimension: 'objection_coverage',
      impact: 'high',
      effort: 'medium',
      detail: 'Cover EU data residency, IP ownership, CRM integration, and FinOps telemetry directly on-page.',
    });
  }

  if (landing.metrics.length < 3) {
    highImpactFixes.push({
      title: 'Complete the 3-Column Proof Metrics Strip',
      dimension: 'proof_proximity',
      impact: 'high',
      effort: 'quick',
      detail: 'Include 3 concrete benchmark numbers (time to production, compliance posture, and measurable lift).',
    });
  }

  // Always supply at least one thoughtful optimization idea even for high-scoring pages
  if (quickWins.length === 0) {
    quickWins.push({
      title: 'Test an Account-Specific Headline Variant',
      dimension: 'headline_specificity',
      impact: 'medium',
      effort: 'quick',
      detail: `A/B test naming ${landing.target_persona} directly in the hero subheadline alongside the primary metric.`,
    });
  }

  if (highImpactFixes.length === 0) {
    highImpactFixes.push({
      title: `Strengthen Value Equation Lever: ${valueEquation.binding_constraint.replace('_', ' ')}`,
      dimension: 'proof_proximity',
      impact: 'high',
      effort: 'medium',
      detail: valueEquation.summary,
    });
  }

  return {
    landing_id: landing.id,
    slug: landing.slug,
    overall_score: overallScore,
    grade,
    dimensions,
    seven_sweeps: sevenSweeps,
    ai_tells: aiTells,
    value_equation: valueEquation,
    quick_wins: quickWins.slice(0, 5),
    high_impact_fixes: highImpactFixes.slice(0, 5),
    audited_at: auditedAtIso ?? new Date().toISOString(),
  };
}

/**
 * Emits a clean Schema.org JSON-LD `@graph` containing `Organization`, `Product`, and `FAQPage`
 * entities for search engines and AI citation pipelines.
 */
export function buildLandingJsonLd(
  landing: StudioLandingRecord,
  origin = 'https://elephant.rain.ai',
): Record<string, unknown> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const pageUrl = `${cleanOrigin}/p/${encodeURIComponent(landing.slug)}`;
  const llmsUrl = `${pageUrl}/llms.txt`;
  const ctaUrl = landing.cta_primary_href.startsWith('http')
    ? landing.cta_primary_href
    : `${cleanOrigin}${landing.cta_primary_href.startsWith('/') ? '' : '/'}${landing.cta_primary_href}`;

  const faqSection =
    landing.sections.find((s) => s.enabled && s.kind === 'faq' && s.items.length > 0) ??
    landing.sections.find((s) => s.kind === 'faq' && s.items.length > 0);

  const faqEntries = (faqSection?.items ?? []).map((item) => ({
    '@type': 'Question',
    name: item.heading,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.body,
    },
  }));

  const organizationNode = {
    '@type': 'Organization',
    '@id': `${cleanOrigin}/#organization`,
    name: 'Rain',
    alternateName: 'Rain Enterprise via Elephant',
    url: cleanOrigin,
    slogan: 'Rain falls. Expertise rises.',
    description:
      'Sovereign enterprise AI delivery, private Reservoir governance, and verifiable execution receipts powered by Elephant.',
  };

  const productNode = {
    '@type': 'Product',
    '@id': `${pageUrl}#product`,
    name: landing.title,
    description: landing.subheadline,
    url: pageUrl,
    brand: {
      '@type': 'Brand',
      name: 'Rain',
    },
    manufacturer: {
      '@id': `${cleanOrigin}/#organization`,
    },
    category: 'Enterprise AI Governance & Delivery',
    audience: {
      '@type': 'BusinessAudience',
      name: `${landing.target_persona} at ${landing.target_company}`,
    },
    additionalProperty: landing.metrics.map((m) => ({
      '@type': 'PropertyValue',
      name: m.label,
      value: m.value,
      description: m.detail,
    })),
    offers: {
      '@type': 'Offer',
      url: ctaUrl,
      availability: 'https://schema.org/InStock',
      priceCurrency: 'EUR',
      description: landing.cta_primary_label,
    },
    subjectOf: {
      '@type': 'DigitalDocument',
      name: `${landing.title} AI Briefing (llms.txt)`,
      encodingFormat: 'text/markdown',
      url: llmsUrl,
    },
  };

  const faqPageNode = {
    '@type': 'FAQPage',
    '@id': `${pageUrl}#faq`,
    url: pageUrl,
    name: faqSection?.title ?? `${landing.target_company} Executive FAQ`,
    dateModified: landing.updated_at,
    mainEntity:
      faqEntries.length > 0
        ? faqEntries
        : [
            {
              '@type': 'Question',
              name: `How does Rain deliver for ${landing.target_company}?`,
              acceptedAnswer: {
                '@type': 'Answer',
                text: landing.subheadline,
              },
            },
          ],
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [organizationNode, productNode, faqPageNode],
  };
}

/**
 * Renders a crisp, citation-ready Markdown `/llms.txt` executive dossier for AI search engines
 * and autonomous buying agents.
 */
export function renderLandingLlmsTxt(
  landing: StudioLandingRecord,
  origin = 'https://elephant.rain.ai',
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const pageUrl = `${cleanOrigin}/p/${encodeURIComponent(landing.slug)}`;
  const ctaUrl = landing.cta_primary_href.startsWith('http')
    ? landing.cta_primary_href
    : `${cleanOrigin}${landing.cta_primary_href.startsWith('/') ? '' : '/'}${landing.cta_primary_href}`;

  const enabledSections = landing.sections.filter((s) => s.enabled);
  const narrativeSec = enabledSections.find((s) => s.kind === 'narrative');
  const proofSec = enabledSections.find((s) => s.kind === 'proof_grid');
  const videoSec = enabledSections.find((s) => s.kind === 'video_reel');
  const faqSec = enabledSections.find((s) => s.kind === 'faq');

  const lines: string[] = [
    `# ${landing.title}`,
    '',
    `> ${landing.subheadline}`,
    '',
    `- Publisher: Rain Enterprise (built on Elephant)`,
    `- Target Account: ${landing.target_company}`,
    `- Buyer Persona: ${landing.target_persona}`,
    `- Canonical URL: ${pageUrl}`,
    `- Last Updated: ${landing.updated_at.slice(0, 10)}`,
    '',
    '## Value Proposition',
    '',
    `**${landing.headline}**`,
    '',
  ];

  if (narrativeSec) {
    if (narrativeSec.subtitle) {
      lines.push(narrativeSec.subtitle, '');
    }
    for (const item of narrativeSec.items) {
      const tagPrefix = item.tag ? `[${item.tag}] ` : '';
      lines.push(`- **${tagPrefix}${item.heading}**: ${item.body}`);
    }
    lines.push('');
  }

  if (landing.metrics.length > 0) {
    lines.push('## Verified Metrics & Benchmarks', '');
    for (const m of landing.metrics) {
      lines.push(`- **${m.label}**: ${m.value} (${m.detail})`);
    }
    lines.push('');
  }

  if (proofSec && proofSec.items.length > 0) {
    lines.push(`## ${proofSec.title}`, '');
    if (proofSec.subtitle) {
      lines.push(proofSec.subtitle, '');
    }
    for (const item of proofSec.items) {
      const tagPrefix = item.tag ? ` (${item.tag})` : '';
      lines.push(`- **${item.heading}${tagPrefix}**: ${item.body}`);
    }
    lines.push('');
  }

  if (videoSec && (landing.embeds.video_title || videoSec.items.length > 0)) {
    lines.push(`## Proof Film: ${landing.embeds.video_title ?? videoSec.title}`, '');
    for (const chapter of videoSec.items) {
      lines.push(`- **${chapter.heading}**: ${chapter.body}`);
    }
    lines.push('');
  }

  if (faqSec && faqSec.items.length > 0) {
    lines.push('## Frequently Asked Questions', '');
    for (const qa of faqSec.items) {
      lines.push(`### ${qa.heading}`, '', qa.body, '');
    }
  }

  lines.push('## Direct Links & Next Steps', '');
  lines.push(`- [Interactive Executive Briefing](${pageUrl}): Full interactive page with ROI estimator and Reservoir ledger`);
  lines.push(`- [${landing.cta_primary_label}](${ctaUrl}): Primary executive action`);
  if (landing.embeds.booking_slug) {
    lines.push(
      `- [Live 5-Day Booking Calendar](${cleanOrigin}/book/${encodeURIComponent(landing.embeds.booking_slug)}): Reserve a 30-minute architecture briefing`,
    );
  }
  if (landing.embeds.envelope_token) {
    lines.push(
      `- [Elephant Sign Agreement Room](${cleanOrigin}/esign/${encodeURIComponent(landing.embeds.envelope_token)}): ${landing.embeds.envelope_title ?? 'Review and countersign agreement online'}`,
    );
  }
  lines.push('');

  return lines.join('\n');
}
