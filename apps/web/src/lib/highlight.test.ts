import { describe, expect, it } from 'vitest';
import { highlightSegments, matchesQuery } from './highlight';

const hits = (text: string, q: string) =>
  highlightSegments(text, q)
    .filter((s) => s.hit)
    .map((s) => s.text);

describe('highlightSegments', () => {
  it('marks whole words, case-insensitively, keeping the original spelling', () => {
    expect(hits('Matching Invoices fast. INVOICES again.', 'invoices')).toEqual([
      'Invoices',
      'INVOICES',
    ]);
  });

  it('rebuilds the exact text from its parts', () => {
    const text = 'How ACME automated invoice matching, in 2026!';
    expect(
      highlightSegments(text, 'invoice matching')
        .map((s) => s.text)
        .join(''),
    ).toBe(text);
  });

  it('lets the last word match a word start, like search as you type', () => {
    expect(hits('Invoice matching for invoicing teams', 'matching inv')).toEqual([
      'Invoice',
      'matching',
      'invoicing',
    ]);
    // Earlier words must be whole words.
    expect(hits('Invoicing and invoices', 'inv matching')).toEqual([]);
  });

  it('never treats the query as a pattern or as markup', () => {
    expect(hits('a (b) c.* <b>bold</b>', '.* (')).toEqual([]);
    expect(hits('a <img src=x onerror=alert(1)> b', '<img src=x')).toEqual(['img', 'src', 'x']);
    // Markup in the text stays text: it is returned as plain strings for React to escape.
    expect(highlightSegments('<b>bold</b>', 'bold').map((s) => s.text)).toEqual([
      '<b>',
      'bold',
      '</b>',
    ]);
  });

  it('handles empty input and other scripts', () => {
    expect(highlightSegments('', 'x')).toEqual([]);
    expect(highlightSegments('plain', '')).toEqual([{ text: 'plain', hit: false }]);
    expect(hits('Facture électronique', 'électronique')).toEqual(['électronique']);
  });
});

describe('matchesQuery', () => {
  it('needs every word, the last as a prefix', () => {
    expect(matchesQuery('The invoice was matched', 'invoice match')).toBe(true);
    expect(matchesQuery('The invoice was paid', 'invoice match')).toBe(false);
    expect(matchesQuery('anything', '  ')).toBe(true);
  });
});
