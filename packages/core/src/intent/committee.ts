/**
 * Privacy-First Buying Committee & Champion Graph (#19)
 * + Real-Time System One "Deal Heat" Intent Scoring (#20).
 * Informed by teams-org-chart-extension persona taxonomy and Clef/Kev System One signals.
 */

export type StakeholderPersona =
  | 'Executive'
  | 'Finance & Procurement'
  | 'Security & Legal'
  | 'Operations'
  | 'Technical'
  | 'Champion';

export interface StakeholderSignalInput {
  email: string;
  domain: string;
  source: 'screening' | 'document' | 'deal_room_nda' | 'lead_magnet' | 'annotation';
  forwarded?: boolean | undefined;
  firstSeenAt: number;
  lastSeenAt: number;
  interactions: number;
}

export interface CommitteeMember {
  email: string;
  persona: StakeholderPersona;
  forwarded: boolean;
  sources: string[];
  interactions: number;
  firstSeenAt: number;
  lastSeenAt: number;
  status: 'active' | 'cooling' | 'dark';
}

export interface DealHeatInput {
  stakeholderCount: number;
  forwardedCount: number;
  personaDiversity: number;
  ndaSignedCount: number;
  roiScenariosCount: number;
  milestonesDone: number;
  milestonesTotal: number;
  conciergeQuestions: number;
  documentDownloads: number;
  recentActivityDaysAgo: number;
}

export interface DealHeatReport {
  score: number;
  tier: 'cold' | 'warming' | 'hot' | 'closing';
  drivers: string[];
  recommendedNextAction: string;
}

export interface AccountCommitteeGraph {
  domain: string;
  accountName: string;
  members: CommitteeMember[];
  personasCovered: StakeholderPersona[];
  championEmail: string | null;
  forwardedCount: number;
  heat: DealHeatReport;
}

const PERSONA_RULES: ReadonlyArray<{ pattern: RegExp; persona: StakeholderPersona }> = [
  { pattern: /(ceo|cto|coo|cro|vp|svp|evp|president|chief|founder|exec|director)/i, persona: 'Executive' },
  { pattern: /(cfo|fin|finance|procure|purchas|billing|budget|ap|controller|commercial)/i, persona: 'Finance & Procurement' },
  { pattern: /(ciso|sec|infosec|security|legal|counsel|privacy|dpo|compliance|risk|audit)/i, persona: 'Security & Legal' },
  { pattern: /(ops|operat|supply|freight|logistics|pmo|delivery|success|revops)/i, persona: 'Operations' },
  { pattern: /(eng|dev|arch|it|infra|cloud|data|tech|platform|sysadmin)/i, persona: 'Technical' },
];

export function inferPersonaFromEmail(email: string): StakeholderPersona {
  const local = (email.split('@')[0] ?? '').toLowerCase();
  for (const rule of PERSONA_RULES) {
    if (rule.pattern.test(local)) return rule.persona;
  }
  return 'Champion';
}

export function scoreDealHeat(input: DealHeatInput): DealHeatReport {
  let score = 0;
  const drivers: string[] = [];

  if (input.stakeholderCount >= 3) {
    score += 24;
    drivers.push(`${input.stakeholderCount} verified buying committee stakeholders active`);
  } else if (input.stakeholderCount >= 1) {
    score += input.stakeholderCount * 8;
    drivers.push(`${input.stakeholderCount} verified stakeholder(s) engaged`);
  }

  if (input.forwardedCount > 0) {
    score += Math.min(14, input.forwardedCount * 7);
    drivers.push(`Forwarded internally ${input.forwardedCount}x (organic champion pull)`);
  }

  if (input.personaDiversity >= 2) {
    score += Math.min(12, input.personaDiversity * 4);
    drivers.push(`Multi-department buy-in (${input.personaDiversity} functions)`);
  }

  if (input.ndaSignedCount > 0) {
    score += 18;
    drivers.push(`Clickwrap NDA signed (${input.ndaSignedCount})`);
  }

  if (input.roiScenariosCount > 0) {
    score += 15;
    drivers.push(`Interactive CFO ROI business case modeled (${input.roiScenariosCount})`);
  }

  if (input.documentDownloads > 0) {
    score += Math.min(10, input.documentDownloads * 5);
    drivers.push(`Attached files/installers downloaded (${input.documentDownloads})`);
  }

  if (input.milestonesTotal > 0 && input.milestonesDone > 0) {
    const ratio = input.milestonesDone / input.milestonesTotal;
    score += Math.round(ratio * 12);
    drivers.push(`MAP progress ${input.milestonesDone}/${input.milestonesTotal} milestones done`);
  }

  if (input.conciergeQuestions > 0) {
    score += Math.min(8, input.conciergeQuestions * 3);
    drivers.push(`${input.conciergeQuestions} scoped buyer questions asked`);
  }

  // Recency decay: accounts silent for >14 days lose heat.
  if (input.recentActivityDaysAgo > 14) {
    const penalty = Math.min(25, Math.round((input.recentActivityDaysAgo - 14) * 1.5));
    score -= penalty;
    drivers.push(`Cooling: ${input.recentActivityDaysAgo} days since last touch`);
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const tier: DealHeatReport['tier'] =
    clamped >= 78 ? 'closing' : clamped >= 52 ? 'hot' : clamped >= 25 ? 'warming' : 'cold';

  const recommendedNextAction =
    tier === 'closing'
      ? 'Confirm executive sponsor alignment and issue modular pricing quote with MAP close date.'
      : tier === 'hot'
        ? 'Send a 30s async rep intro addressing Security/Finance stakeholders and share the CFO Business Case.'
        : tier === 'warming'
          ? 'Arm your champion with the "Forward to My Boss" Executive Brief to bring in Finance & Security.'
          : 'Re-engage with a fresh industry-matched peer story or short-link ABM microsite.';

  return {
    score: clamped,
    tier,
    drivers: drivers.slice(0, 4),
    recommendedNextAction,
  };
}

export function buildBuyingCommitteeGraph(
  domain: string,
  accountName: string,
  signals: readonly StakeholderSignalInput[],
  extras: {
    ndaSignedCount: number;
    roiScenariosCount: number;
    milestonesDone: number;
    milestonesTotal: number;
    conciergeQuestions: number;
    documentDownloads: number;
  },
  nowMs: number,
): AccountCommitteeGraph {
  const byEmail = new Map<
    string,
    {
      email: string;
      forwarded: boolean;
      sources: Set<string>;
      interactions: number;
      firstSeenAt: number;
      lastSeenAt: number;
    }
  >();

  for (const s of signals) {
    const email = s.email.trim().toLowerCase();
    if (!email) continue;
    const prev = byEmail.get(email);
    if (prev) {
      prev.forwarded = prev.forwarded || Boolean(s.forwarded);
      prev.sources.add(s.source);
      prev.interactions += Math.max(1, s.interactions);
      prev.firstSeenAt = Math.min(prev.firstSeenAt, s.firstSeenAt);
      prev.lastSeenAt = Math.max(prev.lastSeenAt, s.lastSeenAt);
    } else {
      byEmail.set(email, {
        email,
        forwarded: Boolean(s.forwarded),
        sources: new Set([s.source]),
        interactions: Math.max(1, s.interactions),
        firstSeenAt: s.firstSeenAt,
        lastSeenAt: s.lastSeenAt,
      });
    }
  }

  const members: CommitteeMember[] = [...byEmail.values()]
    .map((m) => {
      const daysIdle = Math.max(0, Math.floor((nowMs - m.lastSeenAt) / 86_400_000));
      const status: CommitteeMember['status'] =
        daysIdle <= 7 ? 'active' : daysIdle <= 21 ? 'cooling' : 'dark';
      return {
        email: m.email,
        persona: inferPersonaFromEmail(m.email),
        forwarded: m.forwarded,
        sources: [...m.sources],
        interactions: m.interactions,
        firstSeenAt: m.firstSeenAt,
        lastSeenAt: m.lastSeenAt,
        status,
      };
    })
    .sort((a, b) => b.interactions - a.interactions || b.lastSeenAt - a.lastSeenAt);

  const personasCovered = [...new Set(members.map((m) => m.persona))];
  const championEmail = members[0]?.email ?? null;
  const forwardedCount = members.filter((m) => m.forwarded).length;
  const mostRecent = members.reduce((max, m) => Math.max(max, m.lastSeenAt), 0);
  const recentActivityDaysAgo =
    mostRecent > 0 ? Math.max(0, Math.floor((nowMs - mostRecent) / 86_400_000)) : 30;

  const heat = scoreDealHeat({
    stakeholderCount: members.length,
    forwardedCount,
    personaDiversity: personasCovered.length,
    ...extras,
    recentActivityDaysAgo,
  });

  return {
    domain,
    accountName,
    members,
    personasCovered,
    championEmail,
    forwardedCount,
    heat,
  };
}
