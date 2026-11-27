import { describe, expect, it } from 'vitest';
import { locatorName } from './upload.js';

/** Cc and Cf, which include DEL, C1, bidi controls and the other format characters. */
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;

/** Invisible characters that are not Cc or Cf. */
const EXTRA_INVISIBLE = new Set([0x034f, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800, 0x2028, 0x2029]);

const INVISIBLE = '\u034F\u115F\u1160\u3164\uFFA0\u2800\u2028\u2029\uFE0F';

const NAMED = [
  '\u007F',
  '\u0080',
  '\u009F',
  '\u061C',
  '\u200B',
  '\u200C',
  '\u200D',
  '\u200E',
  '\u200F',
  '\u202A',
  '\u202B',
  '\u202C',
  '\u202D',
  '\u202E',
  '\u2066',
  '\u2067',
  '\u2068',
  '\u2069',
  '\uFEFF',
].join('');

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic names: controls, bidi, format characters, separators and ordinary text. */
function arbitraryNames(count: number): string[] {
  const rand = mulberry32(0x4c31);
  const names: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const length = Math.floor(rand() * 320);
    let name = '';
    for (let i = 0; i < length; i += 1) {
      const roll = rand();
      if (roll < 0.15) name += String.fromCharCode(Math.floor(rand() * 32));
      else if (roll < 0.25) name += '\u007F';
      else if (roll < 0.4) name += String.fromCharCode(0x80 + Math.floor(rand() * 32));
      else if (roll < 0.5) name += NAMED[Math.floor(rand() * NAMED.length)] ?? '';
      else if (roll < 0.55) name += INVISIBLE[Math.floor(rand() * INVISIBLE.length)] ?? '';
      else if (roll < 0.7) name += rand() < 0.5 ? '/' : '\\';
      else if (roll < 0.85) name += String.fromCharCode(Math.floor(rand() * 0x10000));
      else name += String.fromCharCode(0x20 + Math.floor(rand() * 95));
    }
    names.push(name);
  }
  return names;
}

function problem(filename: string): string | null {
  if (filename.length === 0) return 'empty';
  if (filename.length > 200) return `length ${filename.length}`;
  if (filename === '.' || filename === '..') return 'dot';
  if (filename.includes('/') || filename.includes('\\')) return 'separator';
  for (const char of filename) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff) return `lone U+${code.toString(16)}`;
    if (
      CONTROL_OR_FORMAT.test(char) ||
      EXTRA_INVISIBLE.has(code) ||
      (code >= 0xfe00 && code <= 0xfe0f) ||
      (code >= 0xe0100 && code <= 0xe01ef) ||
      (code >= 0x180b && code <= 0x180f) ||
      code === 0x17b4 ||
      code === 0x17b5
    ) {
      return `U+${code.toString(16)}`;
    }
  }
  return null;
}

describe('locatorName', () => {
  it.each([
    ['northwind.txt', 'northwind.txt'],
    ['Harbour note.txt', 'Harbour note.txt'],
    ['résumé.pdf', 'résumé.pdf'],
    ['  report.pdf  ', 'report.pdf'],
    ['a/b/c.txt', 'c.txt'],
    ['a\\b\\c.txt', 'c.txt'],
    ['..\\..\\note.txt', 'note.txt'],
    ['', 'file'],
    ['   ', 'file'],
    ['.', 'file'],
    ['..', 'file'],
    ['../..', 'file'],
    ['foo/..', 'file'],
    ['foo/.', 'file'],
    ['\u0000', 'file'],
    ['a\u0000b.txt', 'ab.txt'],
    ['a\u001Fb.txt', 'ab.txt'],
    [`a${NAMED}b.txt`, 'ab.txt'],
    [`a${INVISIBLE}b.txt`, 'ab.txt'],
    ['a\u{E0100}\u{E01EF}\u180B\u180C\u180D\u180E\u180F\u17B4\u17B5b.txt', 'ab.txt'],
    ['.\u200B.', 'file'],
    ['..\u202E', 'file'],
    ['n'.repeat(250), 'n'.repeat(200)],
    [`${'n'.repeat(198)}\u{1F600}`, `${'n'.repeat(198)}\u{1F600}`],
  ])('names %j as %j', (input, expected) => {
    expect(locatorName(input)).toBe(expected);
  });

  it('strips a lone surrogate', () => {
    const filename = locatorName('a\ud83db');
    const codes = [...filename].map((char) => char.codePointAt(0) ?? 0);
    expect(codes).toEqual([0x61, 0x62]);
  });

  it('does not leave a lone surrogate when an emoji crosses 200 code units', () => {
    const filename = locatorName(`${'n'.repeat(199)}\u{1F600}tail`);
    const codes = [...filename].map((char) => char.codePointAt(0) ?? 0);
    expect(codes.filter((code) => code >= 0xd800 && code <= 0xdfff)).toEqual([]);
    expect(filename.length).toBeLessThanOrEqual(200);
    expect(codes.filter((code) => code === 0x6e)).toHaveLength(199);
  });

  it('keeps every filename free of control, bidi and format characters', () => {
    const inputs = [
      '',
      '.',
      '..',
      '/',
      '\\',
      'foo/bar',
      'foo\\bar',
      '../..',
      'a/../../etc/passwd',
      '.\u200B.',
      '..\u202E',
      `note${NAMED}.txt`,
      `note${INVISIBLE}.txt`,
      NAMED,
      INVISIBLE,
      'n'.repeat(500),
      ' ',
      '\u007F',
      '\u0080',
      '\u009F',
      ...arbitraryNames(256),
    ];
    for (const input of inputs) {
      const filename = locatorName(input);
      expect(problem(filename), JSON.stringify({ input, filename })).toBeNull();
      expect(locatorName(filename)).toBe(filename);
    }
  });
});
