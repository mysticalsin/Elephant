import { tokenizeQuery } from '@vision/core';

export interface Segment {
  text: string;
  /** Whether this part matches the search. */
  hit: boolean;
}

/**
 * Splits `text` into plain and matching parts for `query`, so a component can wrap the matches in `<mark>`
 * without ever building HTML from the text. A word matches when it equals a query word; the last query word
 * also matches the start of a word (search as you type), like the server's full-text search does.
 */
export function highlightSegments(text: string, query: string): Segment[] {
  const terms = tokenizeQuery(query);
  if (terms.length === 0 || text === '') return text === '' ? [] : [{ text, hit: false }];
  const last = terms[terms.length - 1] ?? '';
  const known = new Set(terms);

  const out: Segment[] = [];
  let from = 0;
  const push = (end: number, hit: boolean) => {
    if (end > from) out.push({ text: text.slice(from, end), hit });
    from = end;
  };
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = m[0].toLowerCase();
    if (!known.has(word) && !word.startsWith(last)) continue;
    push(m.index, false);
    push(m.index + m[0].length, true);
  }
  push(text.length, false);
  return out;
}

/** Whether `text` matches every word of `query` (the last one as a prefix): the rule `highlightSegments` marks by. */
export function matchesQuery(text: string, query: string): boolean {
  const terms = tokenizeQuery(query);
  if (terms.length === 0) return true;
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return terms.every((term, i) =>
    words.some((w) => (i === terms.length - 1 ? w.startsWith(term) : w === term)),
  );
}
