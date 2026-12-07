/**
 * Wave 4 AI Sales Intelligence Engines:
 * - #29 Autonomous RFP & Security Questionnaire Solver (BANT/MEDDIC/Security from ai-sales-team-claude)
 * - #30 Buyer Red-Team Reviewer Agent (Procurement, CISO, CFO + Kahneman/Taleb/Munger from council-of-high-intelligence)
 * - #31 Sales Call Recording Ingest (Gong, Zoom, Teams, Meet transcript harvester)
 */

export interface KnowledgeEvidenceSource {
  id: string;
  title: string;
  text: string;
}

export interface SolvedRfpRow {
  rowIndex: number;
  category: string;
  question: string;
  answer: string;
  confidence: 'high' | 'medium' | 'low';
  citations: Array<{ id: string; title: string; excerpt: string }>;
  needsReview: boolean;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'does', 'have', 'are', 'you',
  'can', 'how', 'what', 'when', 'where', 'which', 'into', 'will', 'all', 'any', 'our', 'about',
]);

function tokenize(text: string): string[] {
  return [...new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
  )];
}

export function classifyRfpQuestion(question: string): string {
  const q = question.toLowerCase();
  if (/(soc2|iso|gdpr|encrypt|sso|saml|rbac|audit|security|privacy|data residency|eu)/i.test(q)) {
    return 'Security & Compliance';
  }
  if (/(price|pricing|cost|roi|budget|license|seat|discount|contract|sla|penalty)/i.test(q)) {
    return 'Commercial & Pricing';
  }
  if (/(api|webhook|sso|crm|salesforce|hubspot|deploy|architecture|uptime|scale|latency)/i.test(q)) {
    return 'Architecture & Integrations';
  }
  if (/(implement|onboard|timeline|training|support|rollout|pilot|go-live)/i.test(q)) {
    return 'Implementation & Support';
  }
  return 'General Capabilities';
}

export function parseRfpCsv(raw: string): Array<{ category: string; question: string }> {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: Array<{ category: string; question: string }> = [];
  for (let i = 0; i < lines.length && rows.length < 200; i++) {
    const line = lines[i]!;
    if (i === 0 && /^(category|section|id|question)\b/i.test(line)) continue;
    const parts = line.split(',').map((p) => p.replace(/^"|"$/g, '').trim());
    const question = parts.length >= 2 ? parts.slice(1).join(', ') : parts[0] ?? '';
    if (question.length < 4) continue;
    const category = parts.length >= 2 && parts[0] ? parts[0] : classifyRfpQuestion(question);
    rows.push({ category, question });
  }
  return rows;
}

/** Answers up to 200 RFP/Security questions grounded strictly in verified company facts & knowledge (#29). */
export function solveRfpQuestions(
  questions: ReadonlyArray<{ category?: string | undefined; question: string }>,
  sources: readonly KnowledgeEvidenceSource[],
): SolvedRfpRow[] {
  return questions.slice(0, 200).map((item, idx) => {
    const category = item.category?.trim() || classifyRfpQuestion(item.question);
    const terms = tokenize(item.question);

    const scored = sources
      .map((src) => {
        const hay = `${src.title} ${src.text}`.toLowerCase();
        const hits = terms.filter((t) => hay.includes(t)).length;
        const score = terms.length > 0 ? hits / terms.length : 0;
        return { src, hits, score };
      })
      .filter((x) => x.hits >= 1)
      .sort((a, b) => b.hits - a.hits || b.score - a.score)
      .slice(0, 2);

    if (scored.length === 0) {
      return {
        rowIndex: idx + 1,
        category,
        question: item.question,
        answer: 'Requires SME review: no verified Company Fact or Knowledge item directly covers this requirement yet.',
        confidence: 'low',
        citations: [],
        needsReview: true,
      };
    }

    const best = scored[0]!;
    const confidence: SolvedRfpRow['confidence'] =
      best.hits >= 3 || best.score >= 0.6 ? 'high' : best.hits >= 2 || best.score >= 0.35 ? 'medium' : 'low';

    const citations = scored.map((s) => ({
      id: s.src.id,
      title: s.src.title,
      excerpt: s.src.text.slice(0, 220).trim(),
    }));

    return {
      rowIndex: idx + 1,
      category,
      question: item.question,
      answer: `${best.src.text.slice(0, 360).trim()} [Verified source: ${best.src.title}]`,
      confidence,
      citations,
      needsReview: confidence === 'low',
    };
  });
}

export interface RedTeamCritique {
  persona: 'CISO' | 'CFO' | 'Procurement' | 'Kahneman (Bias)' | 'Taleb (Tail Risk)' | 'Munger (Inversion)';
  score: number;
  verdict: 'pass' | 'revise' | 'block';
  findings: string[];
  requiredFix: string;
}

export interface RedTeamReport {
  overallReadiness: number;
  critiques: RedTeamCritique[];
  dealKillers: string[];
}

/**
 * Multi-persona Buyer Red-Team Reviewer Agent (#30).
 * Combines enterprise buyer gates (CISO, CFO, Procurement) with Council of High Intelligence
 * deliberation protocols (Kahneman bias specificity, Taleb tail-risk exposure, Munger inversion).
 */
export function runBuyerRedTeamReview(input: {
  proposalText: string;
  accountName: string;
  dealValueUsd?: number | undefined;
}): RedTeamReport {
  const text = input.proposalText;
  const lower = text.toLowerCase();

  const hasSecurity = /(soc\s?2|iso\s?27001|gdpr|encryption|eu\s+residency|rbac|audit\s+log)/i.test(text);
  const hasRoi = /(\$|€|roi|payback|hours?\s+saved|cost\s+reduction|\d+%)/i.test(text);
  const hasTimeline = /(week|day|phase|milestone|sla|exit|pilot|go-live)/i.test(text);
  const hasProof = /(customer|case\s+study|verified|benchmark|reference|evidence)/i.test(text);
  const hasHype = /(revolutionary|game-?changer|100%\s+guaranteed|zero\s+risk|always\s+works)/i.test(lower);
  const hasDownsideCap = /(cap|liability|rollback|pilot|termination|opt-out|sla\s+credit)/i.test(text);

  const critiques: RedTeamCritique[] = [
    {
      persona: 'CISO',
      score: hasSecurity ? 88 : 42,
      verdict: hasSecurity ? 'pass' : 'block',
      findings: hasSecurity
        ? ['Security posture, auditability, or residency controls are explicitly referenced.']
        : ['No mention of SOC2/ISO27001, GDPR residency, encryption, or access audit controls.'],
      requiredFix: hasSecurity
        ? 'Attach live Trust Center link and clickwrap NDA inside the Deal Room.'
        : 'Add explicit data residency, encryption-in-transit/at-rest, and RBAC audit proof before sharing.',
    },
    {
      persona: 'CFO',
      score: hasRoi ? 85 : 48,
      verdict: hasRoi ? 'pass' : 'revise',
      findings: hasRoi
        ? ['Quantified economic impact or payback framing is present.']
        : ['Missing CFO-grade payback math, TCO comparison, or measurable unit-economics proof.'],
      requiredFix: hasRoi
        ? 'Link the interactive Deal Room ROI Business Case so Finance can stress-test assumptions.'
        : 'Quantify baseline cost vs. projected payback months using verified customer benchmarks.',
    },
    {
      persona: 'Procurement',
      score: hasTimeline && hasDownsideCap ? 84 : hasTimeline ? 68 : 45,
      verdict: hasTimeline && hasDownsideCap ? 'pass' : 'revise',
      findings: [
        hasTimeline ? 'Implementation milestones/timeline stated.' : 'No concrete rollout timeline or SLA commitments.',
        hasDownsideCap ? 'Commercial guardrails / pilot scope noted.' : 'No pilot exit clause, SLA credit, or risk-sharing term specified.',
      ],
      requiredFix: 'Include a dated Mutual Action Plan (MAP) and clear phase-1 pilot acceptance criteria.',
    },
    {
      persona: 'Kahneman (Bias)',
      score: hasHype ? 50 : hasProof ? 86 : 62,
      verdict: hasHype ? 'revise' : 'pass',
      findings: [
        hasHype
          ? 'Overconfidence & Planning Fallacy detected: unqualified superlatives trigger executive skepticism.'
          : 'Tone avoids overt overconfidence bias.',
        hasProof
          ? 'Outside-view reference class evidence included.'
          : 'WYSIATI risk: claims rely on inside-view assertions without an external customer reference class.',
      ],
      requiredFix: 'Run a 1-paragraph pre-mortem showing top rollout risk and how your MAP prevents it.',
    },
    {
      persona: 'Taleb (Tail Risk)',
      score: hasDownsideCap ? 85 : 55,
      verdict: hasDownsideCap ? 'pass' : 'revise',
      findings: [
        hasDownsideCap
          ? 'Downside exposure is bounded (barbell rollout / rollback path present).'
          : `Fragility exposure: if deployment stalls at ${input.accountName}, buyer bears asymmetric downside without a bounded pilot.`,
      ],
      requiredFix: 'Offer a bounded 30-day pilot with explicit rollback and skin-in-the-game SLA.',
    },
    {
      persona: 'Munger (Inversion)',
      score: hasProof && hasRoi ? 84 : 60,
      verdict: hasProof && hasRoi ? 'pass' : 'revise',
      findings: [
        `Inversion check: the fastest way to lose ${input.accountName} is letting a champion pitch internally without verified CFO & CISO artifacts.`,
      ],
      requiredFix: 'Attach a 1-page "Forward to My Boss" Executive Brief with 30% margin-of-safety ROI estimates.',
    },
  ];

  const overallReadiness = Math.round(
    critiques.reduce((sum, c) => sum + c.score, 0) / critiques.length,
  );
  const dealKillers = critiques
    .filter((c) => c.verdict === 'block' || c.score < 60)
    .map((c) => `${c.persona}: ${c.findings[0]}`);

  return { overallReadiness, critiques, dealKillers };
}

export interface CallIngestResult {
  quotes: Array<{ speaker: string; quote: string }>;
  objections: Array<{ category: string; text: string }>;
  competitors: string[];
  painPoints: string[];
}

const KNOWN_COMPETITORS = [
  'highspot', 'seismic', 'showpad', 'docsend', 'papermark', 'aligned', 'trumpet',
  'dock', 'loom', 'gong', 'chorus', 'accord', 'navattic', 'storylane',
];

/** Extracts verified quotes, buyer objections, competitors & pain points from call transcripts (#31). */
export function ingestSalesCallTranscript(transcript: string): CallIngestResult {
  const lines = transcript
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const quotes: Array<{ speaker: string; quote: string }> = [];
  const objections: Array<{ category: string; text: string }> = [];
  const painPoints: string[] = [];
  const competitorSet = new Set<string>();

  for (const line of lines) {
    const lower = line.toLowerCase();
    for (const comp of KNOWN_COMPETITORS) {
      if (new RegExp(`\\b${comp}\\b`, 'i').test(lower)) {
        competitorSet.add(comp[0]!.toUpperCase() + comp.slice(1));
      }
    }

    const speakerMatch = /^([A-Za-z][A-Za-z0-9 .()-]{1,35}):\s+(.+)$/.exec(line);
    const speaker = speakerMatch ? speakerMatch[1]!.trim() : 'Buyer';
    const body = speakerMatch ? speakerMatch[2]!.trim() : line;

    if (/(too expensive|budget|price|cost|pricing|cheaper|discount)/i.test(body)) {
      objections.push({ category: 'Pricing', text: body.slice(0, 220) });
    } else if (/(security|soc2|gdpr|legal|nda|compliance|infosec|procurement)/i.test(body)) {
      objections.push({ category: 'Security & Legal', text: body.slice(0, 220) });
    } else if (/(timeline|bandwidth|busy|next quarter|migration|switch)/i.test(body)) {
      objections.push({ category: 'Timing & Effort', text: body.slice(0, 220) });
    }

    if (/(struggl|manual|slow|broken|bottleneck|hours|pain|frustrat|waste)/i.test(body)) {
      painPoints.push(body.slice(0, 220));
    }

    if (
      body.length >= 30 &&
      /(love|impressed|exactly|saved|cut|reduced|faster|clear|helpful|great|works|need)/i.test(body)
    ) {
      quotes.push({ speaker, quote: body.slice(0, 240) });
    }
  }

  return {
    quotes: quotes.slice(0, 10),
    objections: objections.slice(0, 12),
    competitors: [...competitorSet],
    painPoints: painPoints.slice(0, 10),
  };
}
