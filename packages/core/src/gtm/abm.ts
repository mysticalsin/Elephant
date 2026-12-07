/**
 * Pure domain logic for ABM Microsite Factory (#1) and Dynamic Firmographic Edge Personalization (#2).
 * Platform-independent (zero Cloudflare/Node imports).
 */

export interface AbmAccountInput {
  companyName: string;
  domain: string;
  industry: string;
  persona: string;
  painPoint: string;
}

export interface ProofVideoCandidate {
  id: string;
  title: string;
  summary?: string | null;
  customerNames?: readonly string[];
  sectors?: readonly string[];
  tags?: readonly string[];
}

export interface ProofFactCandidate {
  id: string;
  label: string;
  value: string;
  category?: string;
}

export interface FirmographicResolutionInput {
  domain?: string | null | undefined;
  company?: string | null | undefined;
  industry?: string | null | undefined;
  persona?: string | null | undefined;
  utmSource?: string | null | undefined;
  utmCampaign?: string | null | undefined;
  knownAbmAccount?: {
    companyName: string;
    domain: string;
    industry: string;
    persona: string;
    painPoint: string;
    landingSlug?: string | undefined;
  } | null | undefined;
}

export interface FirmographicResolution {
  matched: boolean;
  companyName: string | null;
  domain: string | null;
  industry: string;
  persona: string;
  headline: string;
  subheadline: string;
  ctaLabel: string;
  recommendedLandingSlug: string | null;
}

const MAX_ABM_ACCOUNTS = 500;

/** Cleanly normalize a domain string (strips protocol, paths, leading www.). */
export function normalizeDomain(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0];
  if (!cleaned || !cleaned.includes('.')) return '';
  return cleaned.replace(/[^a-z0-9.-]/g, '').slice(0, 120);
}

/** Derive a display company name from a domain like `acme-logistics.io` -> `Acme Logistics`. */
export function companyNameFromDomain(domain: string): string {
  const norm = normalizeDomain(domain);
  if (!norm) return '';
  const stem = norm.split('.')[0] ?? '';
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function splitCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parses CSV text (`company,domain,industry,persona,pain_point`) into deduplicated ABM accounts.
 * Handles header auto-detection, quoted commas, and enforces the 500-account batch cap.
 */
export function parseAbmCsv(raw: string): AbmAccountInput[] {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const first = splitCsvRow(lines[0]!).map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  const hasHeader =
    first.includes('company') ||
    first.includes('company_name') ||
    first.includes('account') ||
    first.includes('domain');

  const colIndex = {
    company: hasHeader
      ? Math.max(
          first.indexOf('company_name'),
          first.indexOf('company'),
          first.indexOf('account'),
          0,
        )
      : 0,
    domain: hasHeader ? first.indexOf('domain') : 1,
    industry: hasHeader ? Math.max(first.indexOf('industry'), first.indexOf('sector')) : 2,
    persona: hasHeader ? Math.max(first.indexOf('persona'), first.indexOf('role')) : 3,
    painPoint: hasHeader
      ? Math.max(first.indexOf('pain_point'), first.indexOf('pain'), first.indexOf('use_case'))
      : 4,
  };

  const start = hasHeader ? 1 : 0;
  const seen = new Set<string>();
  const out: AbmAccountInput[] = [];

  for (let i = start; i < lines.length && out.length < MAX_ABM_ACCOUNTS; i++) {
    const cells = splitCsvRow(lines[i]!);
    const domain = colIndex.domain >= 0 ? normalizeDomain(cells[colIndex.domain]) : '';
    const rawCompany = (cells[colIndex.company] ?? '').trim().slice(0, 120);
    const companyName = rawCompany || companyNameFromDomain(domain);
    if (!companyName) continue;

    const dedupeKey = domain || companyName.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    out.push({
      companyName,
      domain,
      industry: (colIndex.industry >= 0 ? (cells[colIndex.industry] ?? '') : '').trim().slice(0, 80),
      persona: (colIndex.persona >= 0 ? (cells[colIndex.persona] ?? '') : '').trim().slice(0, 80),
      painPoint: (colIndex.painPoint >= 0 ? (cells[colIndex.painPoint] ?? '') : '')
        .trim()
        .slice(0, 200),
    });
  }

  return out;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((tok) => tok.length >= 3),
  );
}

/** Ranks customer proof videos for a target account based on industry, persona, and pain-point overlap. */
export function matchProofForAccount(
  account: Pick<AbmAccountInput, 'companyName' | 'industry' | 'persona' | 'painPoint'>,
  videos: readonly ProofVideoCandidate[],
  limit = 3,
): ProofVideoCandidate[] {
  const queryTokens = tokenize(
    `${account.industry} ${account.persona} ${account.painPoint} ${account.companyName}`,
  );
  const scored = videos.map((video, index) => {
    const haystack = tokenize(
      [
        video.title,
        video.summary ?? '',
        ...(video.customerNames ?? []),
        ...(video.sectors ?? []),
        ...(video.tags ?? []),
      ].join(' '),
    );
    let score = 0;
    for (const token of queryTokens) {
      if (haystack.has(token)) score += 3;
    }
    const industryLow = account.industry.trim().toLowerCase();
    if (
      industryLow &&
      (video.sectors ?? []).some((s) => s.toLowerCase().includes(industryLow))
    ) {
      score += 10;
    }
    return { video, score, index };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, Math.max(1, limit)).map((entry) => entry.video);
}

const INDUSTRY_HINTS: readonly { pattern: RegExp; industry: string }[] = [
  { pattern: /(freight|logistics|cargo|ship|supply|transport)/i, industry: 'Logistics & Supply Chain' },
  { pattern: /(bank|fin|pay|capital|insur|credit|wealth)/i, industry: 'Financial Services' },
  { pattern: /(health|med|bio|pharma|clinic|care)/i, industry: 'Healthcare & Life Sciences' },
  { pattern: /(energy|grid|solar|power|oil|gas|utility)/i, industry: 'Energy & Utilities' },
  { pattern: /(aero|auto|mfg|industrial|factory|steel|chem)/i, industry: 'Manufacturing & Industrial' },
  { pattern: /(retail|commerce|shop|brand|consumer)/i, industry: 'Retail & Commerce' },
  { pattern: /(cloud|soft|tech|cyber|data|ai|dev|saas)/i, industry: 'Technology & SaaS' },
];

export function inferIndustryFromDomain(domain: string): string {
  for (const hint of INDUSTRY_HINTS) {
    if (hint.pattern.test(domain)) return hint.industry;
  }
  return 'Enterprise';
}

/**
 * Resolves live firmographic context at the Worker edge from domain, UTM, or matched ABM records (#2).
 */
export function resolveFirmographicContext(
  input: FirmographicResolutionInput,
): FirmographicResolution {
  const known = input.knownAbmAccount ?? null;
  const domain = normalizeDomain(known?.domain ?? input.domain) || null;
  const companyName =
    (known?.companyName ?? input.company ?? '').trim() ||
    (domain ? companyNameFromDomain(domain) : null) ||
    null;
  const industry =
    (known?.industry ?? input.industry ?? '').trim() ||
    (domain ? inferIndustryFromDomain(domain) : 'Enterprise');
  const persona = (known?.persona ?? input.persona ?? '').trim() || 'Executive Buyer';
  const matched = Boolean(known || companyName || input.industry);

  const headline = companyName
    ? `Verified ${industry} outcomes tailored for ${companyName}`
    : matched
      ? `Proven ${industry} results backed by verified customer stories`
      : 'Verified customer proof & private deal rooms, built for enterprise buyers';

  const subheadline = known?.painPoint
    ? `Curated for ${persona} teams tackling ${known.painPoint}.`
    : companyName
      ? `Explore real customer chapters, benchmarks, and interactive ROI built for ${companyName}'s ${persona} team.`
      : `Watch verified customer chapters, inspect proof, and build your business case with consent-first analytics.`;

  const ctaLabel = known?.landingSlug
    ? `Open ${companyName ?? 'your'} personalized briefing`
    : companyName
      ? `Build ${companyName}'s ROI case`
      : 'Explore verified customer proof';

  return {
    matched,
    companyName,
    domain,
    industry,
    persona,
    headline,
    subheadline,
    ctaLabel,
    recommendedLandingSlug: known?.landingSlug ?? null,
  };
}
