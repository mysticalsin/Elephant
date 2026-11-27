import { NON_SPACED_SCRIPT, normalizeOrg, tokenizeText } from './normalize.js';

/** Minimum Jaro-Winkler score for a fuzzy match. */
export const MATCH_THRESHOLD = 0.92;
/** Confidence reported when a lowercase common word matches a one-word customer name ("total cost"). */
export const WEAK_CONFIDENCE = 0.5;
const DEFAULT_MAX_WINDOW = 5;
const SHORT_NAME_MAX_CHARS = 3;
/** Confidence for a name found inside a larger compact token ("SocGenPortal", "トヨタ自動車"). */
export const CONTAINMENT_CONFIDENCE = 0.8;
/** Latin names/aliases need at least this many compact characters to be searched for inside larger tokens. */
const CONTAINMENT_MIN_CHARS = 5;
/** Conjunction ignored in compact comparison, like "&" (which tokenisation already drops): "H and M" = "H&M". */
const CONJUNCTION = 'and';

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
  /** `normalized` without spaces and without "and" tokens ("AT&T" and "AT and T" both -> "att"). */
  compact: string;
  /** Contains a character of a script written without spaces (CJK, Thai, ...). */
  nsd: boolean;
  tokenCount: number;
  /** <= 3 compact characters: only exact compact equality counts (no fuzzy, no containment). */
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
  /** Compact form -> entries with exactly that compact form. */
  byCompact: Map<string, NameEntry[]>;
  /** Entries searched for inside larger compact text: all non-spaced-script names, Latin ones of 5+ chars. */
  nsdEntries: NameEntry[];
  containEntries: NameEntry[];
  /** Token -> Latin entries contained in it (memoised). */
  containCache: Map<string, NameEntry[]>;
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
      const parts = normalized.split(' ');
      const kept = parts.filter((t) => t !== CONJUNCTION);
      const compact = (kept.length > 0 ? kept : parts).join('');
      const tokenCount = parts.length;
      entries.push({
        customerId: c.id,
        normalized,
        mask: charMask(normalized),
        compact,
        nsd: NON_SPACED_SCRIPT.test(compact),
        tokenCount,
        short: compact.length <= SHORT_NAME_MAX_CHARS,
        common: tokenCount === 1 && COMMON_WORDS.has(normalized),
      });
    }
  }
  const byCount = new Map<number, NameEntry[]>();
  const byCompact = new Map<string, NameEntry[]>();
  let maxTokens = 0;
  for (const e of entries) {
    byCompact.set(e.compact, [...(byCompact.get(e.compact) ?? []), e]);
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
    byCompact,
    nsdEntries: entries.filter((e) => e.nsd),
    containEntries: entries.filter((e) => !e.nsd && e.compact.length >= CONTAINMENT_MIN_CHARS),
    containCache: new Map(),
  };
}

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Fuzzy score of a window against a name (exact compact equality is handled before this, via byCompact). */
function score(windowNorm: string, windowMask: number, entry: NameEntry): number {
  if (entry.short) return 0;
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
 * Slides 1..N token windows (N = 5, or the longest customer name if longer) over `text`. Per window:
 *  1. compact equality with a name/alias (spacing, punctuation and "and"/"&" ignored) -> 1.0, any name length;
 *  2. Jaro-Winkler >= 0.92 against names/aliases of the same token count +/- 1 (not for names <= 3 chars);
 *  3. a non-spaced-script name (CJK, Thai, ...) contained in the window's compact text -> 0.8.
 * Per single token: a Latin name/alias of 5+ compact characters contained in a larger token -> 0.8
 * (0.5 when that name is a common one-word customer name, regardless of casing: "Pineapple" is not Apple).
 * The same cap applies when the longer token is also a close spelling ("Generally" is not General).
 * A lowercase-only occurrence of a common one-word name is capped at 0.5. Returns the best hit per customer.
 */
export function findMatches(text: string, index: NameIndex): Hit[] {
  const tokens = tokenizeText(text);
  const hasNsd = tokens.map((t) => hasNonAscii(t.norm) && NON_SPACED_SCRIPT.test(t.norm));
  const maxWindow = Math.max(DEFAULT_MAX_WINDOW, index.maxTokens);
  const best = new Map<string, Hit>();

  const offer = (entry: NameEntry, base: number, from: number, to: number, allLower: boolean) => {
    let confidence = allLower && entry.common ? Math.min(base, WEAK_CONFIDENCE) : base;
    // A fuzzy score can outrank the containment cap. "Generally" contains General and scores about 0.96.
    if (
      confidence > WEAK_CONFIDENCE &&
      entry.common &&
      entry.compact.length >= CONTAINMENT_MIN_CHARS
    ) {
      let windowCompact = '';
      for (let w = from; w <= to; w++) {
        const n = tokens[w]?.norm;
        if (n && n !== CONJUNCTION) windowCompact += n;
      }
      if (windowCompact.length > entry.compact.length && windowCompact.includes(entry.compact)) {
        confidence = WEAK_CONFIDENCE;
      }
    }
    const prev = best.get(entry.customerId);
    if (prev && prev.confidence >= confidence) return;
    const span = text.slice(tokens[from]?.start ?? 0, tokens[to]?.end ?? text.length);
    best.set(entry.customerId, {
      customerId: entry.customerId,
      text: span,
      normalized: normalizeOrg(span),
      confidence,
    });
  };

  for (let i = 0; i < tokens.length; i++) {
    let norm = '';
    let compact = '';
    let mask = 0;
    let allLower = true;
    let anyNsd = false;
    for (let k = 1; k <= maxWindow && i + k <= tokens.length; k++) {
      const t = tokens[i + k - 1];
      if (!t) break;
      norm = k === 1 ? t.norm : `${norm} ${t.norm}`;
      if (t.norm !== CONJUNCTION) compact += t.norm;
      mask |= charMask(t.norm) | (k > 1 ? SPACE_MASK : 0);
      allLower &&= t.lower;
      anyNsd ||= hasNsd[i + k - 1] === true;

      // Windows that start or end at "and" share their compact form with the window without it; skip them so the
      // span never absorbs a stray "and". A lone "and" is looked up as itself (a customer literally named "And").
      const edgeAnd = tokens[i]?.norm === CONJUNCTION || t.norm === CONJUNCTION;
      const key = k === 1 && t.norm === CONJUNCTION ? CONJUNCTION : edgeAnd ? null : compact;
      if (key !== null) {
        for (const entry of index.byCompact.get(key) ?? []) offer(entry, 1, i, i + k - 1, allLower);
      }

      let matches = index.cache.get(norm);
      if (!matches) {
        matches = [];
        for (const entry of index.candidates(k)) {
          const s = score(norm, mask, entry);
          if (s > 0) matches.push({ entry, score: s });
        }
        index.cache.set(norm, matches);
      }
      for (const { entry, score: s } of matches) offer(entry, s, i, i + k - 1, allLower);

      if (anyNsd) {
        for (const entry of index.nsdEntries) {
          if (compact.length > entry.compact.length && compact.includes(entry.compact)) {
            offer(entry, CONTAINMENT_CONFIDENCE, i, i + k - 1, allLower);
          }
        }
      }

      if (k === 1 && t.norm.length >= CONTAINMENT_MIN_CHARS) {
        let inside = index.containCache.get(t.norm);
        if (!inside) {
          inside = index.containEntries.filter(
            (e) => t.norm.length > e.compact.length && t.norm.includes(e.compact),
          );
          index.containCache.set(t.norm, inside);
        }
        for (const entry of inside) {
          // Common names inside a longer token ("Pineapple" vs Apple) stay weak even when capitalized.
          offer(entry, entry.common ? WEAK_CONFIDENCE : CONTAINMENT_CONFIDENCE, i, i, allLower);
        }
      }
    }
  }
  return [...best.values()];
}

function hasNonAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return true;
  return false;
}
