/** Organisation-name normalisation shared by every detection step. Pure, no platform APIs. */

/** Legal-form tokens dropped from the end of a name. Never dropped when they are the only token. */
const LEGAL_SUFFIXES: ReadonlySet<string> = new Set([
  'sa',
  'sas',
  'sarl',
  'gmbh',
  'ag',
  'ltd',
  'limited',
  'inc',
  'plc',
  'llc',
  'group',
  'groupe',
  'corp',
  'co',
  'bv',
  'nv',
  'spa',
  'srl',
]);

/** Marks stay inside words: Thai vowel signs and similar are \p{M}; Latin accents are already gone after fold. */
const NON_WORD_RUN = /[^\p{L}\p{N}\p{M}]+/u;
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const ASCII_ONLY = /^\p{ASCII}*$/u;

/**
 * Scripts written without spaces between words. Words in them arrive as one long token, so matching uses
 * containment (match.ts), and their combining marks are significant (kana dakuten distinguishes ハ/バ, Thai
 * vowel and tone marks distinguish words), so fold keeps them.
 */
export const NON_SPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * NFKC (composes kana/Hangul, keeps width folding), then per character: characters of non-spaced scripts are kept
 * as is; everything else is decomposed, stripped of combining marks and lowercased.
 */
function fold(s: string): string {
  if (ASCII_ONLY.test(s)) return s.toLowerCase();
  let out = '';
  for (const ch of s.normalize('NFKC')) {
    out += NON_SPACED_SCRIPT.test(ch)
      ? ch
      : ch
          .normalize('NFKD')
          .replace(/\p{M}+/gu, '')
          .toLowerCase();
  }
  return out;
}

/**
 * Lowercase, accent-free, punctuation-free form of an organisation name with trailing legal suffixes removed
 * ("Société Générale SA" -> "societe generale"). Empty when the input has no letters or digits.
 */
export function normalizeOrg(s: string): string {
  const tokens = fold(s)
    .split(NON_WORD_RUN)
    .filter((t) => t !== '');
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1] ?? '')) tokens.pop();
  return tokens.join(' ');
}

export interface TextToken {
  /** Folded token (no accents, lowercase). */
  norm: string;
  /** Offsets of the source word in the original text. */
  start: number;
  end: number;
  /** True when the source word contains no uppercase letter. */
  lower: boolean;
}

/** Tokenises free text, keeping offsets and case information from the original so matches can be quoted back. */
export function tokenizeText(text: string): TextToken[] {
  const out: TextToken[] = [];
  for (const m of text.matchAll(WORD)) {
    const word = m[0];
    const start = m.index;
    const lower = word === word.toLowerCase();
    for (const norm of fold(word).split(NON_WORD_RUN)) {
      if (norm !== '') out.push({ norm, start, end: start + word.length, lower });
    }
  }
  return out;
}
