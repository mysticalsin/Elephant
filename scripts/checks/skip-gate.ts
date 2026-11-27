import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Repo-level Forge skip/xfail gate (B-07, ER-27).
 * A skipped or expected-failing test is allowed only when the call carries one of these reasons.
 */
export const ALLOWED_SKIP_REASONS = [
  'set SCREENSHOTS=1 to refresh the review screenshots',
  'ffmpeg/ffprobe not on PATH',
] as const;

const ALLOWED = new Set<string>(ALLOWED_SKIP_REASONS);

export interface SkipViolation {
  file: string;
  line: number;
  kind: 'skip' | 'xfail';
}

type Kind = SkipViolation['kind'];
type Language = 'py' | 'js';

interface Marker {
  pattern: RegExp;
  kind: Kind;
}

const JS_MARKERS: readonly Marker[] = [
  { pattern: /^(?:it|test|describe)\.skip(?:If)?\b/, kind: 'skip' },
  { pattern: /^(?:it|test)\.fails\b/, kind: 'xfail' },
  { pattern: /^test\.fail\b/, kind: 'xfail' },
  { pattern: /^test\.fixme\b/, kind: 'xfail' },
];

const PY_MARKERS: readonly Marker[] = [
  { pattern: /^pytest\.importorskip\b/, kind: 'skip' },
  { pattern: /^pytest\.skip\b/, kind: 'skip' },
  { pattern: /^pytest\.xfail\b/, kind: 'xfail' },
  { pattern: /^pytest\.mark\.skip(?:if)?\b/, kind: 'skip' },
  { pattern: /^pytest\.mark\.xfail\b/, kind: 'xfail' },
  { pattern: /^unittest\.skip(?:If|Unless)?\b/, kind: 'skip' },
];

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  '.git',
  '.venv',
  '__pycache__',
  'coverage',
  '.cache',
  '.wrangler',
]);

function languageOf(file: string): Language {
  return file.endsWith('.py') ? 'py' : 'js';
}

function isTestFile(name: string): boolean {
  return (
    /\.(?:test|spec)\.(?:ts|tsx|js|mjs|cjs|jsx)$/.test(name) ||
    /^test_.*\.py$/.test(name) ||
    /_test\.py$/.test(name) ||
    name === 'conftest.py'
  );
}

function isBoundary(source: string, index: number): boolean {
  if (index === 0) return true;
  const previous = source[index - 1] ?? '';
  return !/[A-Za-z0-9_]/.test(previous);
}

function countNewlines(source: string, from: number, to: number): number {
  let count = 0;
  for (let index = from; index < to; index += 1) {
    if (source[index] === '\n') count += 1;
  }
  return count;
}

function skipLine(source: string, index: number): number {
  const next = source.indexOf('\n', index);
  return next === -1 ? source.length : next;
}

function skipBlockComment(source: string, index: number): number {
  const end = source.indexOf('*/', index + 2);
  return end === -1 ? source.length : end + 2;
}

function skipString(source: string, index: number, language: Language): number {
  const quote = source[index] ?? '';
  if (
    language === 'py' &&
    (quote === '"' || quote === "'") &&
    source.startsWith(quote.repeat(3), index)
  ) {
    const end = source.indexOf(quote.repeat(3), index + 3);
    return end === -1 ? source.length : end + 3;
  }
  let cursor = index + 1;
  while (cursor < source.length) {
    const char = source[cursor] ?? '';
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '\n' && quote !== '`') return cursor;
    if (char === quote) return cursor + 1;
    cursor += 1;
  }
  return source.length;
}

function decodeString(raw: string): string | null {
  let body = raw;
  if (body.startsWith("'''") || body.startsWith('"""')) {
    if (body.length < 6) return null;
    body = body.slice(3, -3);
  } else if (body.startsWith("'") || body.startsWith('"') || body.startsWith('`')) {
    if (body.length < 2) return null;
    body = body.slice(1, -1);
  } else {
    return null;
  }
  return body.replace(/\\(.)/g, '$1');
}

function readCall(
  source: string,
  start: number,
  language: Language,
): { end: number; reasons: string[] } {
  let index = start;
  while (index < source.length && /\s/.test(source[index] ?? '')) index += 1;
  if (source[index] !== '(') return { end: start, reasons: [] };

  let depth = 0;
  const reasons: string[] = [];
  while (index < source.length) {
    const char = source[index] ?? '';
    if (char === '(') {
      depth += 1;
      index += 1;
      continue;
    }
    if (char === ')') {
      depth -= 1;
      index += 1;
      if (depth === 0) return { end: index, reasons };
      continue;
    }
    if (char === '"' || char === "'" || (language === 'js' && char === '`')) {
      const end = skipString(source, index, language);
      const value = decodeString(source.slice(index, end));
      if (value !== null) reasons.push(value);
      index = end;
      continue;
    }
    if (language === 'js' && char === '/' && source[index + 1] === '/') {
      index = skipLine(source, index);
      continue;
    }
    if (language === 'js' && char === '/' && source[index + 1] === '*') {
      index = skipBlockComment(source, index);
      continue;
    }
    if (language === 'py' && char === '#') {
      index = skipLine(source, index);
      continue;
    }
    index += 1;
  }
  return { end: source.length, reasons };
}

function matchMarker(
  source: string,
  index: number,
  markers: readonly Marker[],
): { kind: Kind; length: number } | null {
  if (!isBoundary(source, index)) return null;
  const rest = source.slice(index);
  for (const marker of markers) {
    const found = marker.pattern.exec(rest);
    if (found?.[0]) return { kind: marker.kind, length: found[0].length };
  }
  return null;
}

function scan(file: string, source: string, language: Language): SkipViolation[] {
  const markers = language === 'py' ? PY_MARKERS : JS_MARKERS;
  const hits: SkipViolation[] = [];
  let index = 0;
  let line = 1;
  while (index < source.length) {
    const char = source[index] ?? '';
    if (char === '\n') {
      line += 1;
      index += 1;
      continue;
    }
    if (language === 'js' && char === '/' && source[index + 1] === '/') {
      index = skipLine(source, index);
      continue;
    }
    if (language === 'js' && char === '/' && source[index + 1] === '*') {
      const end = skipBlockComment(source, index);
      line += countNewlines(source, index, end);
      index = end;
      continue;
    }
    if (language === 'py' && char === '#') {
      index = skipLine(source, index);
      continue;
    }
    if (char === '"' || char === "'" || (language === 'js' && char === '`')) {
      const end = skipString(source, index, language);
      line += countNewlines(source, index, end);
      index = end;
      continue;
    }
    const marker = matchMarker(source, index, markers);
    if (marker) {
      const call = readCall(source, index + marker.length, language);
      const allowed = call.reasons.some((reason) => ALLOWED.has(reason));
      if (!allowed) hits.push({ file, line, kind: marker.kind });
      const end = Math.max(call.end, index + marker.length);
      line += countNewlines(source, index, end);
      index = end;
      continue;
    }
    index += 1;
  }
  return hits;
}

/** Skips and xfails in one source file. `file` is the path reported on each hit. */
export function violationsInSource(file: string, source: string): SkipViolation[] {
  return scan(file, source, languageOf(file));
}

/** Skips and xfails under `root`, in test files only, ignoring dependency and build trees. */
export function violationsInTree(root: string): SkipViolation[] {
  const hits: SkipViolation[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        visit(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || !isTestFile(entry.name)) continue;
      const full = join(dir, entry.name);
      const file = relative(root, full).split(sep).join('/');
      hits.push(...violationsInSource(file, readFileSync(full, 'utf8')));
    }
  };
  visit(root);
  hits.sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line);
  return hits;
}

function repoRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '../..');
}

function main(): void {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot();
  const found = violationsInTree(root);
  for (const hit of found) {
    process.stderr.write(`${hit.file}:${hit.line}: ${hit.kind} without an allowed reason\n`);
  }
  process.exit(found.length === 0 ? 0 : 1);
}

const invoked =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
