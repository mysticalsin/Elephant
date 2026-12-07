/**
 * Built-in Elephant GTM & Sales Playbook Engine.
 * Distilled from reusable frameworks across marketingskills (CRO, Lead Magnets, Copywriting, SEO),
 * sellbird (LAARC Objection Handling, Signal-to-Angle Playbook), and ai-sales-team-claude (MEDDIC/BANT).
 */

export type ObjectionCategory = 'budget' | 'authority' | 'need' | 'timing';

export interface ObjectionTemplate {
  category: ObjectionCategory;
  label: string;
  triggerExamples: readonly string[];
  strategy: string;
  laarcSteps: {
    listen: string;
    acknowledge: string;
    assess: string;
    respond: string;
    confirm: string;
  };
}

export const LAARC_OBJECTION_PLAYBOOK: readonly ObjectionTemplate[] = [
  {
    category: 'budget',
    label: 'Budget & ROI',
    triggerExamples: ['Too expensive', 'No budget this quarter', 'Need to cut software spend'],
    strategy: 'Reframe around quantified cost of inaction and peer payback period backed by verified customer proof.',
    laarcSteps: {
      listen: 'Separate true budget freeze from unconvinced ROI.',
      acknowledge: 'Totally fair — every CFO is scrutinizing new spend right now.',
      assess: 'Is this a hard freeze until next fiscal year, or does the payback need to clear a specific threshold?',
      respond: 'Peers in your sector recovered full cost inside 90 days by replacing manual cycles — here is the verified customer clip and interactive ROI calculator.',
      confirm: 'If we run your exact volume through the calculator, would a 90-day payback unlock the conversation?',
    },
  },
  {
    category: 'authority',
    label: 'Authority & Champion Enablement',
    triggerExamples: ['Need to check with my boss', 'Procurement owns this', 'I am not the final signer'],
    strategy: 'Arm the internal champion with an executive 5-bullet brief and 90-second proof reel they can forward effortlessly.',
    laarcSteps: {
      listen: 'Identify who signs, who blocks (Security/Finance), and what they care about.',
      acknowledge: 'Makes complete sense — enterprise decisions always involve leadership.',
      assess: 'What is the #1 question your executive sponsor will ask first: payback, risk, or timeline?',
      respond: 'Let me generate a 1-page Executive Brief and 90-second video highlight link tailored to their exact lens.',
      confirm: 'Does that give you everything needed to put this in front of them this week?',
    },
  },
  {
    category: 'need',
    label: 'Status Quo & Incumbent Competitor',
    triggerExamples: ['We already have a tool', 'Not a priority right now', 'We built something in-house'],
    strategy: 'Isolate the single sharpest gap next to their current stack and show a verified switcher story.',
    laarcSteps: {
      listen: 'Pinpoint whether they love the incumbent or just fear migration cost.',
      acknowledge: 'Good to hear you already have a workflow running.',
      assess: 'If you could fix one bottleneck in that current setup overnight, what would it be?',
      respond: 'Teams who switched to us from that stack pointed to the exact gap shown in this 45-second customer chapter.',
      confirm: 'Worth comparing side-by-side in a 10-minute walkthrough or private battlecard?',
    },
  },
  {
    category: 'timing',
    label: 'Timing & Future Priority',
    triggerExamples: ['Reach back out next quarter', 'Mid-migration right now', 'Swamped until Q3'],
    strategy: 'Respect their calendar while anchoring a concrete proof asset that stays memorable until the window opens.',
    laarcSteps: {
      listen: 'Check whether timing is a real project freeze or polite deferral.',
      acknowledge: 'Completely respect the bandwidth crunch right now.',
      assess: 'When that current initiative wraps, what milestone triggers evaluating this?',
      respond: 'No ask today — I left a private 2-minute peer story and benchmark pack you can open whenever the window opens.',
      confirm: 'Should I pencil a quick check-in for the first week of next quarter?',
    },
  },
];

export type OutboundSignalKind =
  | 'hiring'
  | 'tech_stack'
  | 'buying_committee'
  | 'rewatch_spike'
  | 'installer_download'
  | 'funding_or_expansion';

export interface SignalPlaybookRule {
  kind: OutboundSignalKind;
  title: string;
  replyLiftBenchmark: string;
  openingRule: string;
  recommendedAsset: string;
}

export const SIGNAL_OUTREACH_PLAYBOOK: readonly SignalPlaybookRule[] = [
  {
    kind: 'hiring',
    title: 'Hiring for Ownership Role',
    replyLiftBenchmark: '3x–6x reply lift vs generic ICP',
    openingRule: 'Speak to the workload behind the posted role—never hollow flattery, never invent headcount or salary.',
    recommendedAsset: 'Personalized ABM microsite with matched peer story + 90-day onboarding timeline',
  },
  {
    kind: 'tech_stack',
    title: 'Detected Stack / Integration Gap',
    replyLiftBenchmark: '2x–4x reply lift',
    openingRule: 'Anchor directly to how Elephant plugs into their existing CRM/workflow rather than adding another tab.',
    recommendedAsset: 'Side-by-side battlecard + CRM sync architecture clip',
  },
  {
    kind: 'buying_committee',
    title: 'Multi-Stakeholder Forward Spike',
    replyLiftBenchmark: 'High closing velocity signal',
    openingRule: 'Notice new department domains (Finance, Security, Legal) and proactively deliver their persona artifact.',
    recommendedAsset: 'Unified Deal Room + CFO Business Case PDF + Trust Center security pack',
  },
  {
    kind: 'rewatch_spike',
    title: 'Pricing / Security Chapter Rewatch',
    replyLiftBenchmark: 'Active objection / late-stage evaluation',
    openingRule: 'Send a 30-second async rep video addressing the exact chapter topic they replayed.',
    recommendedAsset: 'Async Rep Intro Bubble + verified Company Facts citation',
  },
  {
    kind: 'installer_download',
    title: 'Trial Binary (.dmg / .exe) Downloaded',
    replyLiftBenchmark: 'Hands-on technical evaluation',
    openingRule: 'Follow up with zero-friction setup checklist, SHA-256 verification, and 15-min technical office hours.',
    recommendedAsset: 'Release Channel guide + interactive Mutual Action Plan',
  },
  {
    kind: 'funding_or_expansion',
    title: 'New Region or Market Expansion',
    replyLiftBenchmark: '2x–3x reply lift',
    openingRule: 'Reference only verified public expansion facts paired with an anonymized peer launch story.',
    recommendedAsset: 'Localized Solution Hub page + multi-language customer proof',
  },
];

export interface CroAuditInput {
  headline: string;
  hasSpecificMetric: boolean;
  hasVerifiedVideoProof: boolean;
  ctaLabel: string;
  requiresCorporateEmail?: boolean | undefined;
  fieldCount?: number | undefined;
}

export interface CroAuditResult {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  strengths: string[];
  recommendations: string[];
}

/**
 * Deterministic CRO Page & Lead Magnet Audit scorer derived from marketingskills CRO + Lead Magnet rules.
 */
export function auditConversionAsset(input: CroAuditInput): CroAuditResult {
  let score = 30;
  const strengths: string[] = [];
  const recommendations: string[] = [];

  const words = input.headline.trim().split(/\s+/).filter(Boolean).length;
  if (words >= 4 && words <= 14) {
    score += 18;
    strengths.push('Concise, scannable hero headline (4–14 words).');
  } else {
    recommendations.push('Tighten the hero headline to 4–14 words focused on one concrete buyer outcome.');
  }

  if (input.hasSpecificMetric || /\d+%|\d+x|\$\d+|\d+\s*(days|hours|mins|weeks)/i.test(input.headline)) {
    score += 17;
    strengths.push('Anchored with a concrete, falsifiable metric or timeframe.');
  } else {
    recommendations.push('Add one verified customer metric or payback timeframe above the fold.');
  }

  if (input.hasVerifiedVideoProof) {
    score += 20;
    strengths.push('Backed by verified customer video proof.');
  } else {
    recommendations.push('Attach at least one published customer story chapter to eliminate generic-claim skepticism.');
  }

  const weakCta = /^(submit|send|click here|learn more|go)$/i.test(input.ctaLabel.trim());
  if (input.ctaLabel.trim().length >= 6 && !weakCta) {
    score += 10;
    strengths.push('Action-oriented value CTA instead of generic "Submit".');
  } else {
    recommendations.push('Replace generic CTA text with value-first language (e.g. "Unlock the Freight Benchmark Pack").');
  }

  const fields = input.fieldCount ?? 1;
  if (fields <= 2) {
    score += 5;
    strengths.push('Low-friction capture (<= 2 fields + OTP verification).');
  } else {
    recommendations.push('Cut form fields down to corporate email only and enrich firmographics automatically.');
  }

  const clamped = Math.min(100, Math.max(0, score));
  const grade: CroAuditResult['grade'] =
    clamped >= 85 ? 'A' : clamped >= 70 ? 'B' : clamped >= 55 ? 'C' : 'D';

  return { score: clamped, grade, strengths, recommendations };
}
