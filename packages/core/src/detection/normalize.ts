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

const NON_ALNUM_RUN = /[^\p{L}\p{N}]+/u;
const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/** NFKD, strip combining marks, lowercase. */
function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

/**
 * Lowercase, accent-free, punctuation-free form of an organisation name with trailing legal suffixes removed
 * ("Société Générale SA" -> "societe generale"). Empty when the input has no letters or digits.
 */
export function normalizeOrg(s: string): string {
  const tokens = fold(s)
    .split(NON_ALNUM_RUN)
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
    for (const norm of fold(word).split(NON_ALNUM_RUN)) {
      if (norm !== '') out.push({ norm, start, end: start + word.length, lower });
    }
  }
  return out;
}
