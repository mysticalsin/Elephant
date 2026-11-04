import { normalizeOrg, tokenizeText } from './normalize.js';

/** Minimum Jaro-Winkler score for a fuzzy match. */
export const MATCH_THRESHOLD = 0.92;
/** Confidence reported when a lowercase common word matches a one-word customer name ("total cost"). */
export const WEAK_CONFIDENCE = 0.5;
const DEFAULT_MAX_WINDOW = 5;
const SHORT_NAME_MAX_CHARS = 3;

/**
 * Single-word customer names that are also everyday words. A lowercase-only occurrence of one of these in the
 * original text is probably the dictionary word, so it is reported at WEAK_CONFIDENCE instead of being trusted.
 * It is still reported: detection fails closed. Not "axa"/"engie"/"bnp": those are not dictionary words.
 */
const COMMON_WORDS: ReadonlySet<string> = new Set([
  'total',
  'orange',
  'free',
  'apple',
  'shell',
  'amazon',
  'citrus',
  'alpha',
  'delta',
  'nova',
  'atlas',
  'vision',
  'focus',
  'impact',
  'target',
  'summit',
  'pivot',
  'bridge',
  'core',
  'apex',
  'prime',
  'global',
  'united',
  'general',
  'standard',
  'national',
  'direct',
  'capital',
  'mercury',
  'pioneer',
  'anchor',
  'compass',
  'horizon',
  'zenith',
  'element',
  'fusion',
  'matrix',
  'quantum',
  'signal',
  'sun',
  'point',
  'spark',
  'vertex',
  'harvest',
  'premier',
  'essential',
]);

// Jaro-Winkler = j + 0.1 * l * (1 - j), l <= 4, so reaching the threshold needs j >= (T - 0.4) / 0.6. Jaro's
// j <= (1 + r + 1) / 3 for length ratio r, so r below 3 * jMin - 2 can never reach it. Sound pre-filter.
const J_MIN = (MATCH_THRESHOLD - 0.4) / 0.6;
const MIN_LENGTH_RATIO = 3 * J_MIN - 2;

// Scratch buffers reused across calls (single-threaded, no re-entrancy) to avoid per-call allocation.
let aHit = new Uint8Array(64);
let bHit = new Uint8Array(64);

/** Standard Jaro-Winkler similarity (prefix scale 0.1, max prefix 4, boost only above 0.7). 0..1; 0 for empty input. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a === '' ? 0 : 1;
  const la = a.length;
  const lb = b.length;
  if (la === 0 || lb === 0) return 0;
  const range = Math.max(Math.floor(Math.max(la, lb) / 2) - 1, 0);
  if (la > aHit.length) aHit = new Uint8Array(la * 2);
  if (lb > bHit.length) bHit = new Uint8Array(lb * 2);
  aHit.fill(0, 0, la);
  bHit.fill(0, 0, lb);
  let m = 0;
  for (let i = 0; i < la; i++) {
    const ca = a.charCodeAt(i);
    const hi = Math.min(lb - 1, i + range);
    for (let j = Math.max(0, i - range); j <= hi; j++) {
      if (bHit[j] === 0 && b.charCodeAt(j) === ca) {
        aHit[i] = 1;
        bHit[j] = 1;
        m++;
        break;
      }
    }
  }
  if (m === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < la; i++) {
    if (aHit[i] === 0) continue;
    while (bHit[k] === 0) k++;
    if (a.charCodeAt(i) !== b.charCodeAt(k)) transpositions++;
    k++;
  }
  const jaro = (m / la + m / lb + (m - transpositions / 2) / m) / 3;
  if (jaro <= 0.7) return jaro;
  let prefix = 0;
  while (prefix < 4 && prefix < la && prefix < lb && a.charCodeAt(prefix) === b.charCodeAt(prefix))
    prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

// Jaro's j <= (m/la + m/lb + 1) / 3, so reaching jMin needs m >= (3 * jMin - 1) / (1/la + 1/lb) matching characters.
const MIN_MATCH_NUMERATOR = 3 * J_MIN - 1;

const SPACE_MASK = 1 << (' '.charCodeAt(0) & 31);

function charMask(s: string): number {
  let mask = 0;
  for (let i = 0; i < s.length; i++) mask |= 1 << (s.charCodeAt(i) & 31);
  return mask;
}

interface NameEntry {
  customerId: string;
  /** normalizeOrg of the name or alias. */
  normalized: string;
  /** Bit set of the characters in `normalized` (cheap necessary-condition filter before Jaro-Winkler). */
  mask: number;
  /** `normalized` without spaces. */
  compact: string;
  tokenCount: number;
  /** <= 3 characters: only exact token-window equality counts. */
  short: boolean;
  /** One token that is an everyday word. */
  common: boolean;
}

export interface Customer {
  id: string;
  name: string;
  aliases: string[];
}

export interface NameIndex {
  maxTokens: number;
  candidates(windowTokens: number): NameEntry[];
  /** Window text -> entries it matches (memoised: transcripts repeat phrases). */
  cache: Map<string, { entry: NameEntry; score: number }[]>;
}

export function buildNameIndex(customers: readonly Customer[]): NameIndex {
  const entries: NameEntry[] = [];
  const seen = new Set<string>();
  for (const c of customers) {
    for (const raw of [c.name, ...c.aliases]) {
      const normalized = normalizeOrg(raw);
      if (normalized === '' || seen.has(`${c.id}\u0000${normalized}`)) continue;
      seen.add(`${c.id}\u0000${normalized}`);
      const compact = normalized.replaceAll(' ', '');
      const tokenCount = normalized.split(' ').length;
      entries.push({
        customerId: c.id,
        normalized,
        mask: charMask(normalized),
        compact,
        tokenCount,
        short: compact.length <= SHORT_NAME_MAX_CHARS,
        common: tokenCount === 1 && COMMON_WORDS.has(normalized),
      });
    }
  }
  const byCount = new Map<number, NameEntry[]>();
  let maxTokens = 0;
  for (const e of entries) {
    maxTokens = Math.max(maxTokens, e.tokenCount);
    const list = byCount.get(e.tokenCount) ?? [];
    list.push(e);
    byCount.set(e.tokenCount, list);
  }
  const near = new Map<number, NameEntry[]>();
  return {
    maxTokens,
    candidates(k) {
      let list = near.get(k);
      if (!list) {
        list = [
          ...(byCount.get(k - 1) ?? []),
          ...(byCount.get(k) ?? []),
          ...(byCount.get(k + 1) ?? []),
        ];
        near.set(k, list);
      }
      return list;
    },
    cache: new Map(),
  };
}

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function score(
  windowNorm: string,
  windowCompact: string,
  windowMask: number,
  entry: NameEntry,
): number {
  if (entry.short) return windowNorm === entry.normalized ? 1 : 0;
  if (windowCompact === entry.compact) return 1;
  const la = windowNorm.length;
  const lb = entry.normalized.length;
  if (Math.min(la, lb) / Math.max(la, lb) < MIN_LENGTH_RATIO) return 0;
  // O(1) bound: every character class present on one side only is at least one unmatched character there.
  const upperA = la - popcount(windowMask & ~entry.mask);
  const upperB = lb - popcount(entry.mask & ~windowMask);
  const bound = Math.min(upperA, upperB);
  if (bound * (1 / la + 1 / lb) < MIN_MATCH_NUMERATOR) return 0;
  // Upper bound on matching characters: those of the window that occur anywhere in the name.
  let upper = 0;
  for (let i = 0; i < la; i++) if (entry.mask & (1 << (windowNorm.charCodeAt(i) & 31))) upper++;
  if (upper * (1 / la + 1 / lb) < MIN_MATCH_NUMERATOR) return 0;
  const s = jaroWinkler(windowNorm, entry.normalized);
  return s >= MATCH_THRESHOLD ? s : 0;
}

export interface Hit {
  customerId: string;
  /** The matched span of the original text. */
  text: string;
  /** normalizeOrg of `text`. */
  normalized: string;
  confidence: number;
}

/**
 * Slides 1..N token windows (N = 5, or the longest customer name if longer) over `text` and compares each with
 * every customer name/alias of the same token count +/- 1. Returns the best hit per customer.
 */
export function findMatches(text: string, index: NameIndex): Hit[] {
  const tokens = tokenizeText(text);
  const maxWindow = Math.max(DEFAULT_MAX_WINDOW, index.maxTokens);
  const best = new Map<string, Hit>();
  for (let i = 0; i < tokens.length; i++) {
    let norm = '';
    let compact = '';
    let mask = 0;
    let allLower = true;
    for (let k = 1; k <= maxWindow && i + k <= tokens.length; k++) {
      const t = tokens[i + k - 1];
      if (!t) break;
      norm = k === 1 ? t.norm : `${norm} ${t.norm}`;
      compact += t.norm;
      mask |= charMask(t.norm) | (k > 1 ? SPACE_MASK : 0);
      allLower &&= t.lower;
      let matches = index.cache.get(norm);
      if (!matches) {
        matches = [];
        for (const entry of index.candidates(k)) {
          const s = score(norm, compact, mask, entry);
          if (s > 0) matches.push({ entry, score: s });
        }
        index.cache.set(norm, matches);
      }
      for (const { entry, score: s } of matches) {
        const confidence = allLower && entry.common ? WEAK_CONFIDENCE : s;
        const prev = best.get(entry.customerId);
        if (prev && prev.confidence >= confidence) continue;
        const first = tokens[i];
        best.set(entry.customerId, {
          customerId: entry.customerId,
          text: text.slice(first?.start ?? 0, t.end),
          normalized: normalizeOrg(text.slice(first?.start ?? 0, t.end)),
          confidence,
        });
      }
    }
  }
  return [...best.values()];
}
