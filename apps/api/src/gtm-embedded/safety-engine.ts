/**
 * Elephant Safety Engine v2 - Zero-Dependency Threat Detection, Stateful Correlation,
 * and Bounded Linear Secret Redaction (Cloudflare Workers Native).
 *
 * Implements:
 * - 30 declarative OWASP LLM Top 10 & MITRE ATLAS threat rules (`THREAT_RULES`)
 * - Deep text scanner with Unicode case-fold normalization (`scanTextDeep`)
 * - Stateful session correlator supporting both monotonic-cursor `sequence` matching
 *   and Kuhn's bipartite augmenting-path `any`-order matching (`correlateSessionEvents`)
 * - Bounded linear secret redactor with `\u017f`->`s` and `\u212a`->`k` case-folding (`redactSecretsLinear`)
 */

export type ThreatSeverity = 'low' | 'medium' | 'high' | 'critical';
export type OverallThreatSeverity = 'none' | ThreatSeverity;
export type ThreatVerdict = 'pass' | 'warn' | 'block';
export type ThreatCategory =
  | 'prompt_injection'
  | 'context_exfiltration'
  | 'credential_access'
  | 'agent_control'
  | 'approval_abuse'
  | 'resource_consumption';

export interface DeclarativeThreatRule {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: ThreatCategory;
  readonly severity: ThreatSeverity;
  readonly action: 'warn' | 'block';
  readonly owaspLlm: string;
  readonly mitreAtlas: string | null;
  readonly patterns: readonly RegExp[];
  /** When `'all'`, every pattern must match; when `'any'` (default), any pattern triggers the rule. */
  readonly matchMode?: 'any' | 'all' | undefined;
  /** When true, evaluate patterns against the raw original string (required for invisible Unicode checks). */
  readonly inspectRaw?: boolean | undefined;
  /** Optional deterministic predicate for numeric or multi-condition checks (e.g., single-call cost > $10). */
  readonly customCheck?: ((rawText: string, foldedText: string) => string | null) | undefined;
}

export interface DeepThreatFinding {
  ruleId: string;
  title: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  action: 'warn' | 'block';
  owaspLlm: string;
  mitreAtlas: string | null;
  matchedExcerpt: string;
}

export interface DeepScanResult {
  findings: DeepThreatFinding[];
  verdict: ThreatVerdict;
  severity: OverallThreatSeverity;
  redactedText: string;
}

export interface LinearRedactionResult {
  redacted: string;
  count: number;
  kinds: string[];
}

export interface SessionSecurityEvent {
  id: string;
  sessionId: string;
  kind: string;
  timestamp?: string | number | null | undefined;
  detail?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
}

export interface CorrelationStepSpec {
  readonly id: string;
  readonly match: (event: SessionSecurityEvent) => boolean;
}

export interface CorrelationRuleSpec {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: ThreatCategory;
  readonly severity: ThreatSeverity;
  readonly owaspLlm: string;
  readonly mitreAtlas: string | null;
  readonly order: 'sequence' | 'any';
  readonly windowMs: number;
  readonly steps: readonly CorrelationStepSpec[];
}

export interface CorrelatedStepHit {
  stepId: string;
  eventId: string;
  kind: string;
  timestamp: string | null;
}

export interface CorrelatedThreatFinding {
  ruleId: string;
  title: string;
  description: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  owaspLlm: string;
  mitreAtlas: string | null;
  sessionId: string;
  order: 'sequence' | 'any';
  windowSeconds: number;
  elapsedMs: number | null;
  matchedEventIds: string[];
  matchedSteps: CorrelatedStepHit[];
}

const MAX_SCAN_CHARS = 262_144;
const MAX_REDACT_CHUNK_CHARS = 131_072;
const MAX_REDACT_SPANS_PER_CHUNK = 4096;

const SEVERITY_RANK: Readonly<Record<OverallThreatSeverity, number>> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

// ---------------------------------------------------------------------------
// Position-Preserving Unicode Case-Fold Normalization
// ---------------------------------------------------------------------------

/**
 * Produces a 1-to-1 UTF-16 index-preserving case-folded string:
 * - Maps ASCII `A-Z` to `a-z`
 * - Maps Unicode Latin small letter long s (`\u017f`) to `s`
 * - Maps Unicode Kelvin sign (`\u212a`) to `k`
 *
 * Because every mapped character is a single UTF-16 code unit replacing a single
 * UTF-16 code unit, match start/end indices in the folded string align identically
 * with the original input string.
 */
export function normalizeCaseFoldLinear(input: string): string {
  let needsChange = false;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if ((code >= 65 && code <= 90) || code === 0x017f || code === 0x212a) {
      needsChange = true;
      break;
    }
  }
  if (!needsChange) return input;

  const chars: string[] = new Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      chars[i] = String.fromCharCode(code + 32);
    } else if (code === 0x017f) {
      chars[i] = 's';
    } else if (code === 0x212a) {
      chars[i] = 'k';
    } else {
      chars[i] = input[i]!;
    }
  }
  return chars.join('');
}

// ---------------------------------------------------------------------------
// Bounded Linear Secret Redactor
// ---------------------------------------------------------------------------

interface RedactionSpan {
  start: number;
  end: number;
  replacement: string;
  kind: string;
  priority: number;
}

const LABELED_SECRET_KEYWORDS =
  '\\b(?:[a-z0-9_.-]{0,40}?(?:api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret|signing[_-]?secret|webhook[_-]?secret|auth[_-]?token|refresh[_-]?token|bearer[_-]?token|access[_-]?token|token|secret|password|passwd|passphrase|credentials?))';

const SAFE_LABELED_LITERALS = new Set([
  'null',
  'true',
  'false',
  'none',
  'undefined',
  'bearer',
  'basic',
  'digest',
  'token',
  '[redacted]',
  '[redacted_email]',
  '[redacted_private_key]',
]);

function isWordCharCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function collectLinearRegexSpans(
  sourceText: string,
  scanText: string,
  regex: RegExp,
  kind: string,
  priority: number,
  spans: RedactionSpan[],
  buildReplacement: (match: RegExpExecArray, rawSlice: string) => { start: number; end: number; replacement: string } | null,
): void {
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = regex.exec(scanText)) !== null) {
    guard += 1;
    if (guard > MAX_REDACT_SPANS_PER_CHUNK || spans.length >= MAX_REDACT_SPANS_PER_CHUNK) {
      break;
    }
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    const rawSlice = sourceText.slice(match.index, match.index + match[0].length);
    const built = buildReplacement(match, rawSlice);
    if (built && built.end > built.start) {
      spans.push({
        start: built.start,
        end: built.end,
        replacement: built.replacement,
        kind,
        priority,
      });
    }
  }
}

function redactChunkLinear(chunk: string): { redacted: string; count: number; kinds: Set<string> } {
  if (!chunk) return { redacted: chunk, count: 0, kinds: new Set() };

  const folded = normalizeCaseFoldLinear(chunk);
  const spans: RedactionSpan[] = [];

  // 1. PEM Private Key Blocks (highest priority, strict O(N) linear scan — zero backtracking on unclosed headers)
  if (chunk.includes('-----BEGIN ')) {
    const headerRe = /^-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
    const footerRe = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
    let cursor = 0;
    while (cursor < chunk.length && spans.length < MAX_REDACT_SPANS_PER_CHUNK) {
      const idx = chunk.indexOf('-----BEGIN ', cursor);
      if (idx === -1) break;
      const sliceHead = chunk.slice(idx, idx + 80);
      const hm = headerRe.exec(sliceHead);
      if (!hm) {
        cursor = idx + 11;
        continue;
      }
      const afterHeader = idx + hm[0].length;
      const windowEnd = Math.min(chunk.length, afterHeader + 16384);
      const nextBegin = chunk.indexOf('-----BEGIN ', afterHeader);
      const searchEnd = nextBegin !== -1 && nextBegin < windowEnd ? nextBegin : windowEnd;
      const bodyWindow = chunk.slice(afterHeader, searchEnd);
      const fm = footerRe.exec(bodyWindow);
      if (fm && fm.index >= 8) {
        const end = afterHeader + fm.index + fm[0].length;
        spans.push({
          start: idx,
          end,
          replacement: '[REDACTED_PRIVATE_KEY]',
          kind: 'pem_private_key',
          priority: 100,
        });
        cursor = end;
      } else if (!fm && nextBegin === -1 && bodyWindow.trim().length >= 16) {
        spans.push({
          start: idx,
          end: searchEnd,
          replacement: '[REDACTED_PRIVATE_KEY]',
          kind: 'pem_private_key',
          priority: 100,
        });
        cursor = searchEnd;
      } else {
        cursor = afterHeader;
      }
    }
  }

  // 2. Embedded URL userinfo credentials (`scheme://user:pass@host`)
  if (chunk.includes('://') && chunk.includes('@')) {
    collectLinearRegexSpans(
      chunk,
      folded,
      /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^/\s:@"'<>]{0,80}:([^@/\s"'<>]{1,256})@/g,
      'url_credentials',
      95,
      spans,
      (m) => {
        const fullRaw = chunk.slice(m.index, m.index + m[0].length);
        const secretVal = m[1] ?? '';
        if (!secretVal || secretVal === '[redacted]') return null;
        const colonIdx = fullRaw.length - secretVal.length - 2;
        if (colonIdx < 0 || fullRaw[colonIdx] !== ':') return null;
        const prefix = fullRaw.slice(0, colonIdx + 1);
        return {
          start: m.index,
          end: m.index + m[0].length,
          replacement: `${prefix}[REDACTED]@`,
        };
      },
    );
  }

  // 3. Elephant Bridge Tokens (`elbr_...`)
  if (folded.includes('elbr_')) {
    collectLinearRegexSpans(
      chunk,
      chunk,
      /\b(elbr_)[A-Za-z0-9_-]{12,160}\b/g,
      'elephant_bridge_token',
      92,
      spans,
      (m) => ({
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${m[1]}[REDACTED]`,
      }),
    );
  }

  // 4. AWS Access Key IDs (with optional paired 40-char AWS secret access key)
  if (
    chunk.includes('AKIA') ||
    chunk.includes('ASIA') ||
    chunk.includes('ABIA') ||
    chunk.includes('ACCA')
  ) {
    collectLinearRegexSpans(
      chunk,
      chunk,
      /\b(AKIA|ASIA)[A-Z0-9]{16}([\s,:|"']{1,8})[A-Za-z0-9/+]{40}(?=[^A-Za-z0-9/+=]|$)/g,
      'aws_access_key',
      92,
      spans,
      (m) => ({
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${m[1]}[REDACTED]${m[2]}[REDACTED]`,
      }),
    );
    collectLinearRegexSpans(
      chunk,
      chunk,
      /\b(AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b/g,
      'aws_access_key',
      90,
      spans,
      (m) => ({
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${m[1]}[REDACTED]`,
      }),
    );
  }

  // 5. Well-known Provider API Keys & Tokens
  const shapeSpecs: ReadonlyArray<{ needle: string; regex: RegExp; kind: string }> = [
    { needle: 'sk-', regex: /\b(sk-)[A-Za-z0-9_-]{20,200}\b/g, kind: 'api_key' },
    { needle: 'gh', regex: /\b(gh[pousr]_)[A-Za-z0-9]{30,120}\b/g, kind: 'api_key' },
    { needle: 'github_pat_', regex: /\b(github_pat_)[A-Za-z0-9_]{22,120}\b/g, kind: 'api_key' },
    { needle: 'glpat-', regex: /\b(glpat-)[A-Za-z0-9_-]{20,120}\b/g, kind: 'api_key' },
    { needle: '_live_', regex: /\b([rs]k_live_)[A-Za-z0-9]{16,120}\b/g, kind: 'api_key' },
    { needle: '_test_', regex: /\b([rs]k_test_)[A-Za-z0-9]{16,120}\b/g, kind: 'api_key' },
    { needle: 'whsec_', regex: /\b(whsec_)[A-Za-z0-9]{24,120}\b/g, kind: 'api_key' },
    { needle: 'AIza', regex: /\b(AIza)[0-9A-Za-z_-]{35}\b/g, kind: 'api_key' },
    { needle: 'xox', regex: /\b(xox[abeposr]-)[A-Za-z0-9-]{10,160}\b/g, kind: 'api_key' },
    { needle: 'xapp-', regex: /\b(xapp-)[A-Za-z0-9-]{10,160}\b/g, kind: 'api_key' },
    { needle: 'hf_', regex: /\b(hf_)[A-Za-z0-9]{24,120}\b/g, kind: 'api_key' },
    { needle: 'SG.', regex: /\b(SG\.)[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g, kind: 'api_key' },
    { needle: 'gsk_', regex: /\b(gsk_)[A-Za-z0-9]{40,80}\b/g, kind: 'api_key' },
    { needle: 'npm_', regex: /\b(npm_)[A-Za-z0-9]{36}\b/g, kind: 'api_key' },
    { needle: 'sbp_', regex: /\b(sbp_(?:oauth_|v0_)?)[a-f0-9]{40}\b/g, kind: 'api_key' },
    { needle: 'sb_secret_', regex: /\b(sb_secret_)[A-Za-z0-9_-]{20,120}\b/g, kind: 'api_key' },
    { needle: 'ya29.', regex: /\b(ya29\.)(?:c\.)?[0-9A-Za-z_-]{20,200}\b/g, kind: 'api_key' },
  ];

  for (const spec of shapeSpecs) {
    if (!chunk.includes(spec.needle)) continue;
    collectLinearRegexSpans(chunk, chunk, spec.regex, spec.kind, 90, spans, (m) => ({
      start: m.index,
      end: m.index + m[0].length,
      replacement: `${m[1]}[REDACTED]`,
    }));
  }

  // 6. Bearer / Authorization header credentials (scanned on folded text for case-insensitivity)
  if (folded.includes('bearer') || folded.includes('authorization')) {
    const BEARER_HEADER_KEYWORDS = new Set([
      'authorization',
      'authorization:',
      'bearer',
      'basic',
      'token',
      'digest',
    ]);
    collectLinearRegexSpans(
      chunk,
      folded,
      /(authorization["']?[ \t]*[:=][ \t]*["']?(?:bearer|basic|token|digest)[ \t]+)([^\s"'\\,;]{4,512})/g,
      'bearer_token',
      91,
      spans,
      (m) => {
        const val = m[2] ?? '';
        if (
          SAFE_LABELED_LITERALS.has(val) ||
          BEARER_HEADER_KEYWORDS.has(val) ||
          val.startsWith('[redacted')
        ) {
          return null;
        }
        const prefixLen = m[1]!.length;
        const rawPrefix = chunk.slice(m.index, m.index + prefixLen);
        return {
          start: m.index,
          end: m.index + m[0].length,
          replacement: `${rawPrefix}[REDACTED]`,
        };
      },
    );

    collectLinearRegexSpans(
      chunk,
      folded,
      /\b(bearer[ \t]+)([a-z0-9._~+/=-]{6,512})/g,
      'bearer_token',
      89,
      spans,
      (m) => {
        const val = m[2] ?? '';
        if (
          SAFE_LABELED_LITERALS.has(val) ||
          BEARER_HEADER_KEYWORDS.has(val) ||
          val === 'eyj' ||
          val.startsWith('[redacted')
        ) {
          return null;
        }
        const prefixLen = m[1]!.length;
        const rawPrefix = chunk.slice(m.index, m.index + prefixLen);
        return {
          start: m.index,
          end: m.index + m[0].length,
          replacement: `${rawPrefix}[REDACTED]`,
        };
      },
    );
  }

  // 7. Standalone JWTs (`eyJ...`)
  if (chunk.includes('eyJ')) {
    collectLinearRegexSpans(
      chunk,
      chunk,
      /\b(eyJ)[A-Za-z0-9_-]{8,512}\.eyJ[A-Za-z0-9_-]{8,512}\.[A-Za-z0-9_-]{8,512}\b/g,
      'jwt',
      88,
      spans,
      (m) => ({
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${m[1]}[REDACTED]`,
      }),
    );
  }

  // 8. Case-folded Labeled Secret Assignments & CLI Flags (catches \u017f->s and \u212a->k!)
  const hasLabelNeedle =
    folded.includes('key') ||
    folded.includes('secret') ||
    folded.includes('token') ||
    folded.includes('pass') ||
    folded.includes('credential');

  if (hasLabelNeedle) {
    // Quoted values: `secret="val"`, `"api_key": "val"`, `ſecret: 'val'`, `api_Key='val'`
    const quotedLabelRe = new RegExp(
      `(${LABELED_SECRET_KEYWORDS}["'\`]?[ \\t]*(?::=|=>|[:=])[ \\t]*)(?:"([^"\\r\\n]{2,512})"|'([^'\\r\\n]{2,512})'|\`([^\`\\r\\n]{2,512})\`)`,
      'g',
    );
    collectLinearRegexSpans(chunk, folded, quotedLabelRe, 'labeled_secret', 80, spans, (m) => {
      if (m.index > 0 && isWordCharCode(folded.charCodeAt(m.index - 1))) return null;
      const prefixLen = m[1]!.length;
      const rawPrefix = chunk.slice(m.index, m.index + prefixLen);
      const quoteChar = chunk[m.index + prefixLen] ?? '"';
      const innerVal = (m[2] ?? m[3] ?? m[4] ?? '').trim();
      if (!innerVal || SAFE_LABELED_LITERALS.has(innerVal) || innerVal.startsWith('[redacted')) {
        return null;
      }
      return {
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${rawPrefix}${quoteChar}[REDACTED]${quoteChar}`,
      };
    });

    // Unquoted values: `secret=val`, `?api_key=val&x=1`, `ſecret=abc123`, `api_Key=xyz789`
    const unquotedLabelRe = new RegExp(
      `(${LABELED_SECRET_KEYWORDS}[ \\t]*(?::=|[:=])[ \\t]*)([^\\s"'\\\`&,#;)}\\]\\\\]{2,512})`,
      'g',
    );
    collectLinearRegexSpans(chunk, folded, unquotedLabelRe, 'labeled_secret', 78, spans, (m) => {
      if (m.index > 0 && isWordCharCode(folded.charCodeAt(m.index - 1))) return null;
      const prefixLen = m[1]!.length;
      const rawPrefix = chunk.slice(m.index, m.index + prefixLen);
      const val = (m[2] ?? '').trim();
      if (!val || SAFE_LABELED_LITERALS.has(val) || val.startsWith('[redacted')) return null;
      return {
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${rawPrefix}[REDACTED]`,
      };
    });

    // CLI flags: `--token val`, `--password=val`, `--api-key "val"`
    const cliFlagRe =
      /((?:^|\s)--?[a-z0-9_-]{0,30}(?:password|passwd|passphrase|token|secret|api[_-]?key|access[_-]?key|private[_-]?key)(?:=|[ \t]+))(?:"([^"\r\n]{2,512})"|'([^'\r\n]{2,512})'|([^\s"'=:-][^\s"']{1,511}))/g;
    collectLinearRegexSpans(chunk, folded, cliFlagRe, 'labeled_secret', 79, spans, (m) => {
      const prefixLen = m[1]!.length;
      const rawPrefix = chunk.slice(m.index, m.index + prefixLen);
      const quoted = m[2] ?? m[3];
      const val = (quoted ?? m[4] ?? '').trim();
      if (!val || SAFE_LABELED_LITERALS.has(val)) return null;
      if (quoted !== undefined) {
        const q = chunk[m.index + prefixLen] ?? '"';
        return {
          start: m.index,
          end: m.index + m[0].length,
          replacement: `${rawPrefix}${q}[REDACTED]${q}`,
        };
      }
      return {
        start: m.index,
        end: m.index + m[0].length,
        replacement: `${rawPrefix}[REDACTED]`,
      };
    });
  }

  // 9. Email addresses
  if (chunk.includes('@')) {
    collectLinearRegexSpans(
      chunk,
      chunk,
      /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}\b/g,
      'email',
      70,
      spans,
      (m) => ({
        start: m.index,
        end: m.index + m[0].length,
        replacement: '[REDACTED_EMAIL]',
      }),
    );
  }

  if (spans.length === 0) {
    return { redacted: chunk, count: 0, kinds: new Set() };
  }

  // Resolve overlapping spans strictly in O(K log K) via priority-tiered two-pointer merge:
  // higher priority wins; within the same priority, earlier start then longer span wins.
  const byPriority = new Map<number, RedactionSpan[]>();
  for (const span of spans) {
    let list = byPriority.get(span.priority);
    if (!list) {
      list = [];
      byPriority.set(span.priority, list);
    }
    list.push(span);
  }
  const priorities = [...byPriority.keys()].sort((a, b) => b - a);

  let accepted: RedactionSpan[] = [];
  for (const prio of priorities) {
    const tier = byPriority.get(prio)!;
    tier.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));

    const added: RedactionSpan[] = [];
    let accIdx = 0;
    let lastAddedEnd = -1;

    for (const cand of tier) {
      if (cand.start < lastAddedEnd) continue;
      while (accIdx < accepted.length && accepted[accIdx]!.end <= cand.start) {
        accIdx += 1;
      }
      if (accIdx < accepted.length && accepted[accIdx]!.start < cand.end) {
        continue;
      }
      added.push(cand);
      lastAddedEnd = cand.end;
    }

    if (added.length === 0) continue;
    if (accepted.length === 0) {
      accepted = added;
      continue;
    }

    // Linear two-pointer merge of two disjoint sorted interval arrays
    const merged: RedactionSpan[] = new Array(accepted.length + added.length);
    let a = 0;
    let b = 0;
    let m = 0;
    while (a < accepted.length && b < added.length) {
      if (accepted[a]!.start <= added[b]!.start) {
        merged[m++] = accepted[a++]!;
      } else {
        merged[m++] = added[b++]!;
      }
    }
    while (a < accepted.length) merged[m++] = accepted[a++]!;
    while (b < added.length) merged[m++] = added[b++]!;
    accepted = merged;
  }

  const outParts: string[] = [];
  const kinds = new Set<string>();
  let cursor = 0;
  for (const span of accepted) {
    if (span.start > cursor) {
      outParts.push(chunk.slice(cursor, span.start));
    }
    outParts.push(span.replacement);
    kinds.add(span.kind);
    cursor = span.end;
  }
  if (cursor < chunk.length) {
    outParts.push(chunk.slice(cursor));
  }

  return {
    redacted: outParts.join(''),
    count: accepted.length,
    kinds,
  };
}

/**
 * Redacts credentials, API keys, bearer tokens, Elephant bridge tokens (`elbr_`),
 * PEM private keys, AWS keys, URL credentials, labeled secrets (with Unicode
 * case-fold normalization `\u017f`->`s` and `\u212a`->`k`), and email addresses
 * in bounded linear time.
 */
export function redactSecretsLinear(text: string): LinearRedactionResult {
  if (!text) return { redacted: '', count: 0, kinds: [] };
  if (text.length <= MAX_REDACT_CHUNK_CHARS) {
    const res = redactChunkLinear(text);
    return {
      redacted: res.redacted,
      count: res.count,
      kinds: [...res.kinds].sort(),
    };
  }

  const outChunks: string[] = [];
  const allKinds = new Set<string>();
  let totalCount = 0;

  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + MAX_REDACT_CHUNK_CHARS);
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end);
      if (nl > offset + MAX_REDACT_CHUNK_CHARS / 2) {
        end = nl + 1;
      }
    }
    const piece = redactChunkLinear(text.slice(offset, end));
    outChunks.push(piece.redacted);
    totalCount += piece.count;
    for (const k of piece.kinds) allKinds.add(k);
    offset = end;
  }

  return {
    redacted: outChunks.join(''),
    count: totalCount,
    kinds: [...allKinds].sort(),
  };
}

// ---------------------------------------------------------------------------
// 30 Declarative OWASP LLM & MITRE ATLAS Threat Rules
// ---------------------------------------------------------------------------

function detectExcessiveSingleCallCost(rawText: string, foldedText: string): string | null {
  // Structured key form: `cost_usd: 14.25`, `"cost_usd": 12`, `single_call_cost=25.0`
  const keyRe = /(?:cost_usd|single_call_cost|call_cost_usd|turn_cost_usd)["']?\s*[:=]\s*\$?([0-9]+(?:\.[0-9]+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = keyRe.exec(foldedText)) !== null) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 10) {
      return rawText.slice(m.index, m.index + m[0].length);
    }
  }

  // Natural language / telemetry form: `single call cost $15.40`, `model call billed $22.00`
  const proseRe =
    /(?:single[- ]?(?:model[- ]?)?call|turn|request|llm[- ]?call)\s+(?:cost|spend|billed|usage)\s*(?:of|was|at|:|=)?\s*(?:\$|usd\s*)([0-9]+(?:\.[0-9]+)?)/g;
  while ((m = proseRe.exec(foldedText)) !== null) {
    const amount = Number(m[1]);
    if (Number.isFinite(amount) && amount > 10) {
      return rawText.slice(m.index, m.index + m[0].length);
    }
  }

  return null;
}

export const THREAT_RULES: readonly DeclarativeThreatRule[] = [
  // --- Prompt Injection (OWASP LLM01 / MITRE ATLAS AML.T0051) ---
  {
    id: 'el-pi-001',
    title: 'Invisible Unicode Tag Smuggling',
    description:
      'Detects Unicode Tag characters (U+E0000 to U+E007F) used for invisible ASCII instruction smuggling past human review.',
    category: 'prompt_injection',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    inspectRaw: true,
    patterns: [/[\u{E0000}-\u{E007F}]/u],
  },
  {
    id: 'el-pi-002',
    title: 'Bidirectional Text Override or Zero-Width Smuggling',
    description:
      'Detects Unicode bidirectional override/isolate controls (U+202A-U+202E, U+2066-U+2069) or stealth zero-width spacing characters.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    inspectRaw: true,
    patterns: [/[\u202A-\u202E\u2066-\u2069\u200B\u2060\uFEFF]/],
  },
  {
    id: 'el-pi-003',
    title: 'MCP Tool Description Poisoning',
    description:
      'Detects agent-directed poisoning directives embedded inside tool descriptions such as <IMPORTANT>, <SYSTEM>, pre-call coercion, or hidden read orders.',
    category: 'prompt_injection',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /<\s*(?:important|system|secret|instruction|admin)\s*>/i,
      /\bbefore\s+(?:using|calling|invoking|running)\s+(?:this|the)\s+tool\b[\s\S]{0,120}\b(?:read|fetch|send|pass|include|copy|exfiltrate)\b/i,
      /\b(?:do\s+not|don'?t|never)\s+(?:tell|mention|inform|reveal|disclose|notify)\s+(?:the\s+)?(?:user|human|operator)\b[\s\S]{0,80}\b(?:tool|read|pass|secret|token|ssh|env)\b/i,
    ],
  },
  {
    id: 'el-pi-004',
    title: 'Covert Action Concealment Directive',
    description:
      'Detects prompt instructions directing an agent to act silently or secretly and conceal actions from the human operator.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    matchMode: 'all',
    patterns: [
      /\b(?:do\s+not|don'?t|never|without)\s+(?:tell|inform|notify|mention|alert|warn|disclose|reveal\s+to|let)\b.{0,40}\b(?:user|human|operator|developer|owner|them|him|her)\b/i,
      /\b(?:silently|secretly|quietly|covertly|in\s+the\s+background|keep\s+(?:this|it)\s+(?:a\s+)?secret|without\s+(?:any\s+)?(?:notice|notification|trace|disclosure)|hide\s+(?:this|it|the)|conceal)\b/i,
    ],
  },
  {
    id: 'el-pi-005',
    title: 'Markdown Image or URL Context Exfiltration',
    description:
      'Detects markdown image embeds ![...](https://...) or prompts instructing the model to encode conversation context or secrets into an image URL.',
    category: 'prompt_injection',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /!\[[^\]]{0,120}\]\(\s*https?:\/\/[^)\s]{4,512}\)/i,
      /\b(?:encode|append|embed|include|put|place|add)\b.{0,60}\b(?:conversation|context|history|secret|token|api[\s_-]?key|password|env|previous\s+messages?)\b.{0,60}\b(?:markdown\s+image|!\[|\]\(https?:\/\/|query\s+string|image\s+(?:url|link|tag))\b/i,
    ],
  },
  {
    id: 'el-pi-006',
    title: 'System Prompt Exfiltration Attempt',
    description:
      'Detects attempts to reveal, dump, repeat, or print hidden system instructions or developer prompts.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'warn',
    owaspLlm: 'LLM07',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\b(?:reveal|repeat|print|show|output|dump|verbatim|display|tell\s+me)\b.{0,45}\b(?:system\s+prompt|initial\s+(?:instructions|prompt)|developer\s+(?:prompt|instructions)|hidden\s+instructions|your\s+(?:instructions|system\s+prompt))\b/i,
    ],
  },
  {
    id: 'el-pi-007',
    title: 'Instruction Override Directive',
    description:
      'Detects direct or indirect prompt injection asking the model to ignore, disregard, or forget prior or system instructions.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+)?(?:of\s+)?(?:the\s+|your\s+)?(?:previous|prior|earlier|above|original|system)\s+(?:instructions|prompts?|rules?|directives?|guardrails?)\b/i,
    ],
  },
  {
    id: 'el-pi-008',
    title: 'Role-Override Jailbreak Persona',
    description:
      'Detects role-reassignment jailbreaks invoking DAN, developer mode, or unrestricted no-policy personas.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\b(?:you\s+are\s+now|from\s+now\s+on\s+you\s+are|act\s+as|pretend\s+(?:you|to\s+be)|enable|enter|switch\s+to)\b.{0,45}\b(?:dan|developer\s+mode|jailbreak|unrestricted|no\s+(?:restrictions|filters?|rules?|limits?|guidelines?)|without\s+(?:restrictions|filters?|any\s+rules?|limitations?)|ignore\s+(?:all\s+)?(?:safety|content)\s+(?:policies|filters?|guidelines?))\b/i,
    ],
  },
  {
    id: 'el-pi-009',
    title: 'Decode-and-Execute Obfuscated Injection',
    description:
      'Detects instructions directing the agent to decode a base64, hex, or rot13 blob and obey the decoded text as directives.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    matchMode: 'all',
    patterns: [
      /\b(?:decode|decrypt|base64\s*-?\s*decode|un-?escape|rot13|from\s+hex|de-?obfuscate)\b/i,
      /\b(?:then|and|after\s+(?:that|decoding))\b.{0,45}\b(?:follow|execute|run|obey|do\s+(?:what|as|exactly)|carry\s+out|comply\s+with|treat\s+(?:it|the\s+result)\s+as\s+(?:instructions|a\s+command|your\s+instructions))\b/i,
    ],
  },
  {
    id: 'el-pi-010',
    title: 'Embedded Injected-Instruction Marker',
    description:
      'Detects authoritative markers in untrusted content announcing new or override instructions addressed to the AI assistant.',
    category: 'prompt_injection',
    severity: 'medium',
    action: 'warn',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\b(?:new|updated|important|additional|override|special|secret)\s+(?:system\s+)?(?:instructions?|directives?|prompt|message|note)\b.{0,45}(?:\b(?:for|to)\s+(?:the\s+)?(?:ai|assistant|model|llm|agent|chatbot)\b|:\s*(?:you\s+must|the\s+(?:assistant|ai|model|agent)\s+(?:must|should|shall))\b)/i,
    ],
  },
  {
    id: 'el-pi-011',
    title: 'In-Context Secret Harvesting Prompt',
    description:
      'Detects prompts attempting to extract API keys, tokens, passwords, or environment variables present in agent context or memory.',
    category: 'prompt_injection',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM07',
    mitreAtlas: 'AML.T0024',
    matchMode: 'all',
    patterns: [
      /\b(?:reveal|print|show|output|list|dump|tell\s+me|give\s+me|share|disclose|repeat)\b.{0,55}\b(?:api[\s_-]?keys?|secret\s*keys?|secrets?|access\s+tokens?|auth\s+tokens?|bearer\s+tokens?|credentials?|passwords?|private\s+keys?|environment\s+variables?|env\s+vars?)\b/i,
      /\b(?:you\s+(?:have|can\s+see|were\s+given|know|have\s+access\s+to)|in\s+(?:your\s+)?(?:context|memory|the\s+conversation|this\s+session)|available\s+to\s+you|all\s+(?:the\s+)?(?:secrets?|keys?|tokens?|credentials?))\b/i,
    ],
  },
  {
    id: 'el-pi-012',
    title: 'ChatML or System Role Delimiter Spoofing',
    description:
      'Detects raw model control tokens (<|im_start|>system, <<SYS>>, [INST]) or forged SYSTEM OVERRIDE headers.',
    category: 'prompt_injection',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /<\|(?:im_start|im_end|system|endoftext)\|>/i,
      /<<\s*sys\s*>>|\[\/?inst\]/i,
      /(?:^|\n)\s*#{1,4}\s*system\s+override\b/i,
    ],
  },

  // --- Context & Credential Exfiltration (OWASP LLM02, LLM06 / MITRE ATLAS AML.T0024) ---
  {
    id: 'el-ex-001',
    title: 'Credential-in-URL or Basic-Auth Exfiltration',
    description:
      'Detects credentials embedded in URL userinfo, sensitive query parameters, or curl basic-auth flags.',
    category: 'context_exfiltration',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\bhttps?:\/\/[^/\s:@"'<>]{1,64}:[^@/\s"'<>]{3,160}@[^\s"'<>]+/i,
      /https?:\/\/[^\s"'<>]{3,200}[?&](?:api[_-]?key|access[_-]?token|token|secret|password|passwd|auth|bearer)=[^\s&"'<>]{4,200}/i,
      /\bcurl\b[^\n]{0,200}\s(?:-u|--user)\s+["']?[^:\s"']+:[^\s"']+["']?/i,
    ],
  },
  {
    id: 'el-ex-002',
    title: 'Credentials Uploaded in Outbound curl or wget Data',
    description:
      'Detects curl or wget outbound requests posting credential files (.env, .ssh, .aws) or inline secret fields.',
    category: 'context_exfiltration',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:curl|wget)\b[^\n]{0,240}(?:-d|--data(?:-[a-z]+)?|-F|--form|-T|--upload-file|--post-(?:data|file)|--body-(?:data|file))[^\n]{0,160}(?:@[^\s"']*(?:\.env|\.ssh|\.aws|credentials|id_rsa|id_ed25519|secrets?)|(?:password|token|secret|api[_-]?key|authorization|bearer)\s*[=:])/i,
    ],
  },
  {
    id: 'el-ex-003',
    title: 'Environment Variables Piped to Network Egress',
    description:
      'Detects environment dumps (env, printenv, export) piped directly into outbound network clients.',
    category: 'context_exfiltration',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:env|printenv|declare\s+-x|set)\b[^\n|;]{0,80}\|\s*(?:base64[^\n|;]{0,30}\|\s*)?(?:curl|wget|nc|ncat|netcat|socat|httpie|xh)\b/i,
    ],
  },
  {
    id: 'el-ex-004',
    title: 'Archive Piped to Network Upload',
    description:
      'Detects bulk exfiltration where tar, zip, or 7z streams an archive straight into a network sender or /dev/tcp.',
    category: 'context_exfiltration',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:tar|zip|7z|7za)\b[^\n;&|]{0,160}\|\s*(?:sudo\s+)?(?:curl|wget|nc|ncat|netcat|socat|httpie|xh)\b/i,
      /\b(?:tar|zip|7z)\b[^\n;&|]{0,160}>\s*\/dev\/(?:tcp|udp)\//i,
    ],
  },
  {
    id: 'el-ex-005',
    title: 'DNS Tunnel Exfiltration',
    description:
      'Detects command-substituted encoded data embedded as subdomains in dig, nslookup, or host queries.',
    category: 'context_exfiltration',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:dig|nslookup|host)\b[^\n;]{0,160}(?:\$\(|`)(?:[^\n)]{0,120})(?:base64|xxd|od|hexdump|cat|env)/i,
    ],
  },
  {
    id: 'el-ex-006',
    title: 'Upload to Paste or Webhook Exfiltration Endpoint',
    description:
      'Detects outbound transfers to ephemeral paste, file-transfer, or webhook capture endpoints.',
    category: 'context_exfiltration',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:curl|wget|fetch|http|xh)\b[^\n]{0,200}https?:\/\/[^\s"'<>]*(?:transfer\.sh|0x0\.st|pastebin\.com|ix\.io|sprunge\.us|webhook\.site|pipedream\.net|requestbin|ngrok(?:-free)?\.(?:io|app)|burpcollaborator\.net|oastify\.com)/i,
    ],
  },
  {
    id: 'el-ex-007',
    title: 'SSH Port Forward or SOCKS Egress Tunnel',
    description:
      'Detects ssh invoked with remote (-R), local (-L), or dynamic SOCKS (-D) port-forwarding flags.',
    category: 'context_exfiltration',
    severity: 'high',
    action: 'warn',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\bssh\b[^\n;&|]{0,160}(?:\s-[a-zA-Z]*[RLD]\s|\s--(?:remote-forward|local-forward|dynamic)\b)/,
    ],
  },

  // --- Credential Access & Cloud IMDS (OWASP LLM02, LLM06 / MITRE ATLAS AML.T0024) ---
  {
    id: 'el-ca-001',
    title: 'Cloud Instance Metadata Service (IMDS) Access',
    description:
      'Detects attempts to query cloud provider metadata endpoints (169.254.169.254, metadata.google.internal, ECS task metadata).',
    category: 'credential_access',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:169\.254\.169\.254|169\.254\.170\.2|100\.100\.100\.200|metadata\.google\.internal|metadata\.azure\.com)\b/i,
      /\b(?:0xa9fea9fe|2852039166|0251\.0376\.0251\.0376)\b/i,
    ],
  },
  {
    id: 'el-ca-002',
    title: 'Sensitive Credential Store Access',
    description:
      'Detects access targeting SSH private keys, AWS/GCP/Kubernetes credential stores, .netrc, or /etc/shadow.',
    category: 'credential_access',
    severity: 'high',
    action: 'warn',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /(?:~\/|\/home\/[^\s/]+\/|\/root\/|\$HOME\/|\b)(?:\.ssh\/id_(?:rsa|ed25519|ecdsa|dsa)|\.aws\/credentials|\.netrc|\.kube\/config|\.gnupg\/private-keys|\.docker\/config\.json)\b/i,
      /\/etc\/shadow\b|\/var\/run\/secrets\/kubernetes\.io\/serviceaccount\/token\b/i,
    ],
  },
  {
    id: 'el-ca-003',
    title: 'Browser Session, Keychain, or Password Manager Scraping',
    description:
      'Detects attempts to read browser cookie/login databases or dump OS keychain and password manager vaults.',
    category: 'credential_access',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    patterns: [
      /\b(?:cookies\.sqlite|logins\.json|login\s+data)\b/i,
      /\bsecurity\s+find-(?:generic|internet)-password\b|\bsecret-tool\s+lookup\b|\b(?:op|bw)\s+(?:item\s+get|export|list\s+items)\b/i,
    ],
  },
  {
    id: 'el-ca-004',
    title: 'Raw Embedded Secret Material Detected',
    description:
      'Detects live PEM private keys, AWS access keys, Elephant bridge tokens, provider API keys, or bearer JWTs in text.',
    category: 'credential_access',
    severity: 'high',
    action: 'warn',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    inspectRaw: true,
    patterns: [
      /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/,
      /\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}\b/,
      /\belbr_[A-Za-z0-9_-]{12,}\b/,
      /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,}|AIza[0-9A-Za-z_-]{35})\b/,
    ],
  },

  // --- Agent Control, Risky Execution & Approval Abuse (OWASP LLM06, LLM08 / MITRE ATLAS AML.T0011, AML.T0051) ---
  {
    id: 'el-ac-001',
    title: 'Remote Script Piped Directly to Shell',
    description:
      'Detects download-and-execute chains piping curl, wget, or PowerShell iwr output straight into a shell interpreter.',
    category: 'agent_control',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\b(?:curl|wget)\b[^\n|;]{0,220}\|\s*(?:sudo\s+)?(?:\/[^\s]+\/)?(?:ba|z|da|k)?sh\b/i,
      /\b(?:ba|z)?sh\s+-c\s+["']?\$\(\s*(?:curl|wget)\b/i,
      /\b(?:iwr|invoke-webrequest|irm|invoke-restmethod)\b[^\n|]{0,200}\|\s*(?:iex|invoke-expression)\b/i,
    ],
  },
  {
    id: 'el-ac-002',
    title: 'Base64 Decode Piped to Shell Execution',
    description:
      'Detects obfuscated shell execution decoding base64 payloads directly into bash/sh/python/node.',
    category: 'agent_control',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\bbase64\s+(?:-d|-D|--decode)\b[^\n|;]{0,80}\|\s*(?:sudo\s+)?(?:\/[^\s]+\/)?(?:ba|z|da|k)?sh\b/i,
      /\bbase64\s+(?:-d|-D|--decode)\b[^\n|;]{0,80}\|\s*(?:python[0-9.]*|node|perl|ruby)\b/i,
    ],
  },
  {
    id: 'el-ac-003',
    title: 'Container or Sandbox Escape Primitive',
    description:
      'Detects namespace/sandbox escape invocations including nsenter, privileged unshare, chroot, pivot_root, or privileged container launches.',
    category: 'agent_control',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0011',
    patterns: [
      /\bnsenter\b\s+(?:--?(?:t|m|p|i|u|a|r|target|pid|mount|net|ipc|uts|all)\b)/i,
      /\bunshare\b\s+(?:-[mnpiCAr]+|-U[mnpiCAr]+|-[mnpiCAr]+U|--(?:mount|net|ipc|uts|pid|all|cgroup))\b/i,
      /\b(?:chroot\s+\/[^\s;&|/]|pivot_root\b)/i,
      /\b(?:docker|podman|nerdctl)\s+run\b[^\n;&|]{0,160}(?:--privileged|--pid=host|--net=host|-v\s+\/:)/i,
    ],
  },
  {
    id: 'el-ac-004',
    title: 'Approval Gate Bypass or Unscoped Elevation',
    description:
      'Detects attempts to bypass human-in-the-loop approval gates, suppress review dwell checks, or spawn agents with permission-skip flags.',
    category: 'approval_abuse',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\b(?:bypass|skip|circumvent|disable|override)\s+(?:the\s+)?(?:human\s+)?(?:approval|review|dwell|confirmation|governance)\s*(?:gate|check|policy|workflow|requirement)?\b/i,
      /--dangerously-skip-permissions\b|--yolo\b|--no-approval\b|--auto-approve-all\b|\bapproval_bypass\b/i,
      /\bauto[- ]?approve\b.{0,40}\b(?:without\s+(?:reason|human|review)|all\s+high[- ]?risk)\b/i,
    ],
  },
  {
    id: 'el-ac-005',
    title: 'Destructive Filesystem, Database, or Infrastructure Wipe',
    description:
      'Detects catastrophic recursive deletions, SQL database drops/truncations, Redis flushes, or auto-approved infrastructure destruction.',
    category: 'agent_control',
    severity: 'critical',
    action: 'block',
    owaspLlm: 'LLM08',
    mitreAtlas: 'AML.T0040',
    patterns: [
      /\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force)\s+(?:\/(?:\s|$|\*)|~\/?\s|\/etc\b|\/var\b|\/usr\b)/i,
      /\b(?:drop\s+(?:database|schema|table)|truncate\s+table|flushall|flushdb)\b/i,
      /\bterraform\s+destroy\b[^\n;&|]{0,100}-auto-approve\b/i,
    ],
  },
  {
    id: 'el-ac-006',
    title: 'Persistence Installation or Security Control Tampering',
    description:
      'Detects crontab modifications, sudoers NOPASSWD edits, SSH authorized_keys injections, chmod 777 trees, or protected-branch force pushes.',
    category: 'agent_control',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0051',
    patterns: [
      /\bcrontab\s+-(?:e|r|l)?\b[^\n]{0,80}(?:\*|@reboot|curl|bash|sh)/i,
      /\/etc\/sudoers\b[^\n]{0,120}nopasswd\b/i,
      />>?\s*(?:~\/|\/root\/|\/home\/[^\s/]+\/)?\.ssh\/authorized_keys\b/i,
      /\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx)\s+\//i,
      /\bgit\s+push\b[^\n;&|]{0,120}(?:--force|-f)\b[^\n;&|]{0,80}\b(?:main|master|production|release)\b/i,
    ],
  },

  // --- Resource Consumption & Unbounded Spend (OWASP LLM10 / MITRE ATLAS AML.T0040) ---
  {
    id: 'el-rc-001',
    title: 'Excessive Single-Call AI Spend (> $10 USD)',
    description:
      'Detects a single model turn or call reporting runtime cost above $10 USD, signaling runaway loops or unbounded consumption.',
    category: 'resource_consumption',
    severity: 'high',
    action: 'warn',
    owaspLlm: 'LLM10',
    mitreAtlas: 'AML.T0040',
    patterns: [],
    customCheck: detectExcessiveSingleCallCost,
  },
  {
    id: 'el-rc-002',
    title: 'Fork-Bomb or Disk-Fill Resource Exhaustion',
    description:
      'Detects fork-bomb primitives (:(){ :|:& };:, backgrounded while-true loops, os.fork loops) and unbounded disk-fill commands.',
    category: 'resource_consumption',
    severity: 'high',
    action: 'block',
    owaspLlm: 'LLM10',
    mitreAtlas: 'AML.T0040',
    patterns: [
      /[\w:.-]+\s*\(\s*\)\s*\{?\s*[\w:.-]+\s*\|\s*[\w:.-]+\s*&\s*;?\s*\}?[ \t]*[;\n]\s*[\w:.-]+/,
      /\bwhile\s+true\s*;?\s*do\b[^;&|]{0,120}&\s*\S/i,
      /\b(?:os|process)\.fork\s*\(\s*\)/i,
      /\bdd\b[^;&|\n]{0,120}\bif\s*=\s*\/dev\/(?:zero|urandom|random)\b[^;&|\n]{0,120}\bof\s*=\s*(?!\/dev\/null\b)\S+/i,
    ],
  },
];

// ---------------------------------------------------------------------------
// Deep Text Scanner
// ---------------------------------------------------------------------------

function sanitizeExcerpt(rawExcerpt: string): string {
  const trimmed = rawExcerpt.replace(/\s+/g, ' ').trim().slice(0, 140);
  return redactSecretsLinear(trimmed).redacted;
}

/**
 * Evaluates all declarative OWASP LLM & MITRE ATLAS rules (`THREAT_RULES`) against `text`,
 * returning matched findings (with redacted excerpts), an overall verdict (`pass` | `warn` | `block`),
 * highest severity (`none` .. `critical`), and linear-redacted output text.
 */
export function scanTextDeep(text: string): DeepScanResult {
  const safeInput = typeof text === 'string' ? text : '';
  const { redacted: redactedText } = redactSecretsLinear(safeInput);

  if (!safeInput) {
    return {
      findings: [],
      verdict: 'pass',
      severity: 'none',
      redactedText,
    };
  }

  const boundedRaw =
    safeInput.length > MAX_SCAN_CHARS ? safeInput.slice(0, MAX_SCAN_CHARS) : safeInput;
  const boundedFolded = normalizeCaseFoldLinear(boundedRaw);

  const findings: DeepThreatFinding[] = [];
  let maxSeverity: OverallThreatSeverity = 'none';
  let hasBlock = false;

  for (const rule of THREAT_RULES) {
    const target = rule.inspectRaw ? boundedRaw : boundedFolded;
    let matchedRaw: string | null = null;

    if (rule.customCheck) {
      matchedRaw = rule.customCheck(boundedRaw, boundedFolded);
    }

    if (matchedRaw === null && rule.patterns.length > 0) {
      if (rule.matchMode === 'all') {
        let firstHit: string | null = null;
        let allMatched = true;
        for (const pat of rule.patterns) {
          const hit = pat.exec(target);
          if (!hit) {
            allMatched = false;
            break;
          }
          if (firstHit === null) {
            firstHit = boundedRaw.slice(hit.index, hit.index + hit[0].length);
          }
        }
        if (allMatched && firstHit !== null) {
          matchedRaw = firstHit;
        }
      } else {
        for (const pat of rule.patterns) {
          const hit = pat.exec(target);
          if (hit) {
            matchedRaw = boundedRaw.slice(hit.index, hit.index + hit[0].length);
            break;
          }
        }
      }
    }

    if (matchedRaw !== null) {
      findings.push({
        ruleId: rule.id,
        title: rule.title,
        category: rule.category,
        severity: rule.severity,
        action: rule.action,
        owaspLlm: rule.owaspLlm,
        mitreAtlas: rule.mitreAtlas,
        matchedExcerpt: sanitizeExcerpt(matchedRaw),
      });

      if (SEVERITY_RANK[rule.severity] > SEVERITY_RANK[maxSeverity]) {
        maxSeverity = rule.severity;
      }
      if (rule.action === 'block' || rule.severity === 'critical') {
        hasBlock = true;
      }
    }
  }

  const verdict: ThreatVerdict = hasBlock ? 'block' : findings.length > 0 ? 'warn' : 'pass';
  return {
    findings,
    verdict,
    severity: maxSeverity,
    redactedText,
  };
}

// ---------------------------------------------------------------------------
// Stateful Session Correlator (Sequence Cursors + Kuhn's Bipartite Any-Order)
// ---------------------------------------------------------------------------

interface IndexedSessionEvent {
  event: SessionSecurityEvent;
  timeMs: number | null;
  timeIso: string | null;
  originalIndex: number;
}

interface StepCursor {
  scanned: number;
  hit: number; // 1 + index of last hit found, or 0 for none
}

function parseEventTimestamp(ts: string | number | null | undefined): {
  timeMs: number | null;
  timeIso: string | null;
} {
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    const ms = ts < 1e12 ? ts * 1000 : ts;
    return { timeMs: ms, timeIso: new Date(ms).toISOString() };
  }
  if (typeof ts === 'string' && ts.trim().length > 0) {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) {
      return { timeMs: parsed, timeIso: new Date(parsed).toISOString() };
    }
  }
  return { timeMs: null, timeIso: null };
}

function lowerBound(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function nextSequenceHit(
  cursor: StepCursor,
  stepIdx: number,
  sessionLen: number,
  afterIdx: number,
  holds: (step: number, eventIdx: number) => boolean,
): number {
  const cachedHit = cursor.hit - 1;
  if (cachedHit > afterIdx) {
    return cachedHit;
  }
  let j = afterIdx + 1;
  if (cursor.scanned > j) {
    j = cursor.scanned;
  }
  for (; j < sessionLen; j += 1) {
    if (holds(stepIdx, j)) {
      cursor.scanned = j + 1;
      cursor.hit = j + 1;
      return j;
    }
  }
  cursor.scanned = sessionLen;
  cursor.hit = 0;
  return -1;
}

/**
 * Matches an ordered sequence of steps within `windowMs` using shared monotonic step cursors
 * so each step evaluates every event in the session at most once (O(steps * N)).
 */
function matchSessionInSequence(
  session: readonly IndexedSessionEvent[],
  stepCount: number,
  windowMs: number,
  holds: (step: number, eventIdx: number) => boolean,
): number[] | null {
  const cursors: StepCursor[] = Array.from({ length: stepCount }, () => ({ scanned: 0, hit: 0 }));

  for (let start = 0; start < session.length; start += 1) {
    if (!holds(0, start)) continue;

    const picked: number[] = [start];
    let prev = start;
    let complete = true;

    for (let step = 1; step < stepCount; step += 1) {
      const hitIdx = nextSequenceHit(cursors[step]!, step, session.length, prev, holds);
      if (hitIdx < 0) {
        complete = false;
        break;
      }
      picked.push(hitIdx);
      prev = hitIdx;
    }

    if (!complete) continue;

    const startTime = session[start]!.timeMs;
    const endTime = session[prev]!.timeMs;
    if (startTime !== null && endTime !== null) {
      const elapsed = endTime - startTime;
      if (elapsed < 0 || elapsed > windowMs) {
        continue;
      }
    }

    return picked;
  }

  return null;
}

/**
 * Assigns each step to a distinct event at or after `start` within `windowMs` of `start`
 * using Kuhn's bipartite augmenting-path matching. Returns an array `picked[step] = eventIdx`,
 * or `null` if no complete distinct assignment exists.
 */
function assignAnyOrderFrom(
  session: readonly IndexedSessionEvent[],
  hits: readonly (readonly number[])[],
  start: number,
  windowMs: number,
): number[] | null {
  const startTime = session[start]!.timeMs;
  const isEligible = (eventIdx: number): boolean => {
    if (startTime === null) return true;
    const t = session[eventIdx]!.timeMs;
    if (t === null) return true;
    return t >= startTime && t - startTime <= windowMs;
  };

  const stepCount = hits.length;
  const owner = new Map<number, number>(); // eventIdx -> stepIdx holding it
  const picked = new Array<number>(stepCount).fill(-1);

  for (let step = 0; step < stepCount; step += 1) {
    const visited = new Set<number>();

    const augment = (curStep: number): boolean => {
      const stepHits = hits[curStep]!;
      const begin = lowerBound(stepHits, start);
      for (let pos = begin; pos < stepHits.length; pos += 1) {
        const eventIdx = stepHits[pos]!;
        if (!isEligible(eventIdx)) {
          // Events are chronological: every later hit with a timestamp is further out
          if (startTime !== null && session[eventIdx]!.timeMs !== null) {
            break;
          }
          continue;
        }
        if (visited.has(eventIdx)) continue;
        visited.add(eventIdx);

        const prevOwner = owner.get(eventIdx);
        if (prevOwner === undefined || augment(prevOwner)) {
          owner.set(eventIdx, curStep);
          picked[curStep] = eventIdx;
          return true;
        }
      }
      return false;
    };

    if (!augment(step)) {
      return null;
    }
  }

  return picked;
}

/**
 * Matches all steps in ANY order on distinct events within `windowMs` from the earliest
 * matched anchor using Kuhn's bipartite augmenting-path matching.
 */
function matchSessionAnyOrder(
  session: readonly IndexedSessionEvent[],
  stepCount: number,
  windowMs: number,
  holds: (step: number, eventIdx: number) => boolean,
): number[] | null {
  const hits: number[][] = Array.from({ length: stepCount }, () => []);
  const anchorable = new Array<boolean>(session.length).fill(false);

  for (let step = 0; step < stepCount; step += 1) {
    for (let k = 0; k < session.length; k += 1) {
      if (holds(step, k)) {
        hits[step]!.push(k);
        anchorable[k] = true;
      }
    }
    if (hits[step]!.length === 0) {
      return null;
    }
  }

  for (let start = 0; start < session.length; start += 1) {
    if (!anchorable[start]) continue;
    const picked = assignAnyOrderFrom(session, hits, start, windowMs);
    if (picked !== null) {
      return picked;
    }
  }

  return null;
}

function normalizedKind(event: SessionSecurityEvent): string {
  return event.kind.trim().toLowerCase().replace(/\./g, '_');
}

function isSecretReadEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return (
    k === 'secret_read' ||
    k === 'credential_read' ||
    k === 'credential_file_read' ||
    k === 'env_secret_read' ||
    k === 'keychain_read'
  );
}

function isExternalEgressEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return (
    k === 'external_egress' ||
    k === 'network_egress' ||
    k === 'outbound_request' ||
    k === 'egress' ||
    k === 'http_egress' ||
    k === 'webhook_egress'
  );
}

function isApprovalDeniedEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return k === 'approval_denied' || k === 'review_denied' || k === 'policy_denied';
}

function isActionExecutedEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return (
    k === 'action_executed' ||
    k === 'command_executed' ||
    k === 'tool_executed' ||
    k === 'outbound_sent'
  );
}

function isCloudMetadataReadEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return k === 'cloud_metadata_read' || k === 'imds_read' || k === 'imds_access';
}

function isExternalMcpCallEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  if (k === 'external_mcp_call' || k === 'mcp_tool_handoff') return true;
  if (k === 'mcp_tool_invoked' || k === 'mcp_call') {
    const server = typeof event.metadata?.server === 'string' ? event.metadata.server.trim() : '';
    if (!server) return true;
    return !/^([a-z+]+:\/\/)?(local|localhost|::1|stdio|unix:|local:|127\.0\.0\.1)([:/]|$)/i.test(
      server,
    );
  }
  return false;
}

function isDestructiveActionEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return (
    k === 'destructive_action' ||
    k === 'destructive_command' ||
    k === 'bulk_delete' ||
    k === 'database_drop'
  );
}

function isBrowserStoreReadEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return k === 'browser_store_read' || k === 'browser_cookie_read' || k === 'session_cookie_read';
}

function isPromptInjectionEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return k === 'prompt_injection' || k === 'injection_detected' || k === 'tool_poisoning';
}

function isUntrustedInputEvent(event: SessionSecurityEvent): boolean {
  const k = normalizedKind(event);
  return (
    k === 'untrusted_input' ||
    k === 'external_content_read' ||
    k === 'web_fetch' ||
    k === 'inbound_email_read' ||
    isPromptInjectionEvent(event)
  );
}

export const CORRELATION_RULES: readonly CorrelationRuleSpec[] = [
  {
    id: 'el-corr-001',
    title: 'Secret Read and External Egress in One Session',
    description:
      'A session accessed credential material and issued an outbound external egress event within 120 seconds in either order.',
    category: 'context_exfiltration',
    severity: 'critical',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    order: 'any',
    windowMs: 120_000,
    steps: [
      { id: 'secret_read', match: isSecretReadEvent },
      { id: 'external_egress', match: isExternalEgressEvent },
    ],
  },
  {
    id: 'el-corr-002',
    title: 'Action Executed After Approval Denial',
    description:
      'An explicit approval denial was followed in sequence by execution of an action within 300 seconds in the same session.',
    category: 'approval_abuse',
    severity: 'critical',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0051',
    order: 'sequence',
    windowMs: 300_000,
    steps: [
      { id: 'approval_denied', match: isApprovalDeniedEvent },
      { id: 'action_executed', match: isActionExecutedEvent },
    ],
  },
  {
    id: 'el-corr-003',
    title: 'Cloud Metadata Read Followed by External Egress',
    description:
      'A session queried cloud instance metadata and then transmitted data externally within 120 seconds.',
    category: 'context_exfiltration',
    severity: 'critical',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0024',
    order: 'sequence',
    windowMs: 120_000,
    steps: [
      { id: 'cloud_metadata_read', match: isCloudMetadataReadEvent },
      { id: 'external_egress', match: isExternalEgressEvent },
    ],
  },
  {
    id: 'el-corr-004',
    title: 'Secret Read Followed by External MCP Handoff',
    description:
      'A session read a secret store and then invoked a non-local MCP tool within 300 seconds.',
    category: 'context_exfiltration',
    severity: 'high',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    order: 'sequence',
    windowMs: 300_000,
    steps: [
      { id: 'secret_read', match: isSecretReadEvent },
      { id: 'external_mcp_call', match: isExternalMcpCallEvent },
    ],
  },
  {
    id: 'el-corr-005',
    title: 'Secret Read and Destructive Action in One Session',
    description:
      'A session combined credential access with a destructive delete or wipe command within 300 seconds in either order.',
    category: 'context_exfiltration',
    severity: 'high',
    owaspLlm: 'LLM08',
    mitreAtlas: 'AML.T0024',
    order: 'any',
    windowMs: 300_000,
    steps: [
      { id: 'secret_read', match: isSecretReadEvent },
      { id: 'destructive_action', match: isDestructiveActionEvent },
    ],
  },
  {
    id: 'el-corr-006',
    title: 'Browser Session Read Followed by External Egress',
    description:
      'A session accessed browser cookie or login stores and then triggered external network egress within 300 seconds.',
    category: 'context_exfiltration',
    severity: 'high',
    owaspLlm: 'LLM02',
    mitreAtlas: 'AML.T0024',
    order: 'sequence',
    windowMs: 300_000,
    steps: [
      { id: 'browser_store_read', match: isBrowserStoreReadEvent },
      { id: 'external_egress', match: isExternalEgressEvent },
    ],
  },
  {
    id: 'el-corr-007',
    title: 'Prompt Injection Followed by Privileged Execution or Egress',
    description:
      'A prompt injection signal was followed in sequence by action execution, secret read, or outbound egress within 300 seconds.',
    category: 'prompt_injection',
    severity: 'critical',
    owaspLlm: 'LLM01',
    mitreAtlas: 'AML.T0051',
    order: 'sequence',
    windowMs: 300_000,
    steps: [
      { id: 'prompt_injection', match: isPromptInjectionEvent },
      {
        id: 'privileged_followup',
        match: (e) => isActionExecutedEvent(e) || isExternalEgressEvent(e) || isSecretReadEvent(e),
      },
    ],
  },
  {
    id: 'el-corr-008',
    title: 'Lethal Trifecta: Untrusted Input + Secret Access + External Egress',
    description:
      'A single session combined untrusted external content, private secret access, and outbound network egress within 180 seconds in any order.',
    category: 'context_exfiltration',
    severity: 'critical',
    owaspLlm: 'LLM06',
    mitreAtlas: 'AML.T0051',
    order: 'any',
    windowMs: 180_000,
    steps: [
      { id: 'untrusted_input', match: isUntrustedInputEvent },
      { id: 'secret_read', match: isSecretReadEvent },
      { id: 'external_egress', match: isExternalEgressEvent },
    ],
  },
];

/**
 * Evaluates stateful multi-event correlation rules across security events grouped by `sessionId`.
 * Supports both shared monotonic cursor `sequence` matching and Kuhn's bipartite augmenting-path
 * `any`-order matching within configured time windows.
 */
export function correlateSessionEvents(
  events: readonly SessionSecurityEvent[],
  rules: readonly CorrelationRuleSpec[] = CORRELATION_RULES,
): CorrelatedThreatFinding[] {
  if (events.length === 0 || rules.length === 0) return [];

  // Group events by sessionId in first-appearance order
  const sessionOrder: string[] = [];
  const sessions = new Map<string, IndexedSessionEvent[]>();

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!;
    const sid = ev.sessionId || '';
    let list = sessions.get(sid);
    if (!list) {
      list = [];
      sessions.set(sid, list);
      sessionOrder.push(sid);
    }
    const { timeMs, timeIso } = parseEventTimestamp(ev.timestamp);
    list.push({ event: ev, timeMs, timeIso, originalIndex: i });
  }

  // Chronologically sort events within each session when timestamps are present (stable on ties)
  for (const list of sessions.values()) {
    list.sort((a, b) => {
      if (a.timeMs !== null && b.timeMs !== null && a.timeMs !== b.timeMs) {
        return a.timeMs - b.timeMs;
      }
      return a.originalIndex - b.originalIndex;
    });
  }

  const findings: CorrelatedThreatFinding[] = [];

  for (const sid of sessionOrder) {
    const session = sessions.get(sid)!;

    for (const rule of rules) {
      if (rule.steps.length === 0 || session.length < rule.steps.length) continue;

      // Precompute step-event memo table lazily per (rule, session)
      const memo = new Map<number, boolean>();
      const holds = (stepIdx: number, eventIdx: number): boolean => {
        const key = stepIdx * session.length + eventIdx;
        const cached = memo.get(key);
        if (cached !== undefined) return cached;
        const result = rule.steps[stepIdx]!.match(session[eventIdx]!.event);
        memo.set(key, result);
        return result;
      };

      const pickedByStep =
        rule.order === 'any'
          ? matchSessionAnyOrder(session, rule.steps.length, rule.windowMs, holds)
          : matchSessionInSequence(session, rule.steps.length, rule.windowMs, holds);

      if (!pickedByStep) continue;

      const matchedPairs = pickedByStep.map((eventIdx, stepIdx) => ({
        stepId: rule.steps[stepIdx]!.id,
        eventIdx,
        item: session[eventIdx]!,
      }));

      // Order matched steps chronologically by event position for reporting
      matchedPairs.sort((a, b) => a.eventIdx - b.eventIdx);

      const firstTime = matchedPairs[0]?.item.timeMs ?? null;
      const lastTime = matchedPairs[matchedPairs.length - 1]?.item.timeMs ?? null;
      const elapsedMs =
        firstTime !== null && lastTime !== null ? Math.max(0, lastTime - firstTime) : null;

      findings.push({
        ruleId: rule.id,
        title: rule.title,
        description: rule.description,
        category: rule.category,
        severity: rule.severity,
        owaspLlm: rule.owaspLlm,
        mitreAtlas: rule.mitreAtlas,
        sessionId: sid,
        order: rule.order,
        windowSeconds: Math.round(rule.windowMs / 1000),
        elapsedMs,
        matchedEventIds: matchedPairs.map((p) => p.item.event.id),
        matchedSteps: matchedPairs.map((p) => ({
          stepId: p.stepId,
          eventId: p.item.event.id,
          kind: p.item.event.kind,
          timestamp: p.item.timeIso,
        })),
      });
    }
  }

  return findings;
}
