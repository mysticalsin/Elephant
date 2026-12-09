#!/usr/bin/env node
/**
 * TypeScript Compiler API AST Codemod Engine (`ts.createSourceFile` + `ts.transform` + `ts.createPrinter`).
 *
 * Built-in AST-safe transforms:
 *   - em-dash-to-hyphen     : Replaces U+2014 ONLY inside JSXText, StringLiteral, and Template literals
 *                             (never touches comments, regex literals, identifiers, or module specifiers).
 *   - no-console-log-in-prod: Removes bare `console.log(...)` calls in AST while preserving
 *                             `console.warn`, `console.error`, `console.info`, comments, and strings.
 *   - brand-rename          : AST-safe brand string replacement inside string/template/JSX literals
 *                             while preserving identifiers, regexes, comments, and import specifiers.
 *
 * Usage:
 *   node --import tsx scripts/factory/ast-codemod.ts \
 *     --transform=<em-dash-to-hyphen|no-console-log-in-prod|brand-rename> \
 *     --path=<file-or-dir> \
 *     [--dry-run|--apply] \
 *     [--from=<pattern> --to=<replacement>] \
 *     [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const BUILTIN_TRANSFORMS = [
  'em-dash-to-hyphen',
  'no-console-log-in-prod',
  'brand-rename',
] as const;

export type TransformName = (typeof BUILTIN_TRANSFORMS)[number];

export interface BrandReplacementRule {
  readonly from: string;
  readonly to: string;
  readonly caseInsensitive?: boolean;
}

export interface CodemodOptions {
  readonly replacements?: readonly BrandReplacementRule[];
  readonly includeTests?: boolean;
}

export interface CodemodEdit {
  readonly line: number;
  readonly column: number;
  readonly nodeKind: string;
  readonly before: string;
  readonly after: string;
}

export interface SourceCodemodResult {
  readonly filePath: string;
  readonly transform: TransformName;
  readonly changed: boolean;
  readonly edits: readonly CodemodEdit[];
  readonly output: string;
}

export interface PathCodemodSummary {
  readonly transform: TransformName;
  readonly targetPath: string;
  readonly mode: 'dry-run' | 'apply';
  readonly filesScanned: number;
  readonly filesChanged: number;
  readonly totalEdits: number;
  readonly results: readonly {
    readonly filePath: string;
    readonly changed: boolean;
    readonly editCount: number;
    readonly edits: readonly CodemodEdit[];
  }[];
}

export const DEFAULT_BRAND_REPLACEMENTS: readonly BrandReplacementRule[] = [
  { from: 'Macro CRM', to: 'Elephant CRM', caseInsensitive: true },
  { from: 'Macro OS', to: 'Elephant', caseInsensitive: true },
  { from: 'Aria Bridge', to: 'Elephant Bridge', caseInsensitive: true },
  { from: 'Cal.diy', to: 'Elephant Booking', caseInsensitive: true },
  { from: 'DocuSign', to: 'Elephant Sign', caseInsensitive: true },
  { from: 'Sellbird', to: 'Rain', caseInsensitive: true },
  { from: 'Mandoc', to: 'Elephant Sign', caseInsensitive: true },
  { from: 'Amaris', to: 'Elephant', caseInsensitive: true },
  { from: 'Mantu', to: 'Elephant', caseInsensitive: true },
];

const SOURCE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST_FILE_RE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function getScriptKind(filePath: string): ts.ScriptKind {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function getLineCol(sf: ts.SourceFile, node: ts.Node): { line: number; column: number } {
  const pos = node.pos >= 0 ? node.getStart(sf) : 0;
  const lc = sf.getLineAndCharacterOfPosition(pos);
  return { line: lc.line + 1, column: lc.character + 1 };
}

function isModuleSpecifierLiteral(node: ts.StringLiteral): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isImportDeclaration(parent) && parent.moduleSpecifier === node) return true;
  if (ts.isExportDeclaration(parent) && parent.moduleSpecifier === node) return true;
  if (ts.isExternalModuleReference(parent) && parent.expression === node) return true;
  if (ts.isImportTypeNode(parent)) return true;
  if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
    if (parent.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (ts.isIdentifier(parent.expression) && parent.expression.text === 'require') return true;
  }
  return false;
}

function isPropertyKeyLiteral(node: ts.StringLiteral): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isPropertySignature(parent) && parent.name === node) return true;
  if (ts.isMethodDeclaration(parent) && parent.name === node) return true;
  return false;
}

function prefersSingleQuote(sf: ts.SourceFile, node: ts.StringLiteral): boolean {
  if (node.pos < 0 || node.end <= node.pos) return true;
  const raw = sf.text.slice(node.getStart(sf), node.end);
  return raw.startsWith("'");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileBrandRules(
  rules: readonly BrandReplacementRule[],
): readonly { regex: RegExp; to: string }[] {
  return [...rules]
    .sort((a, b) => b.from.length - a.from.length)
    .map((rule) => {
      const escaped = escapeRegExp(rule.from);
      const pattern = `(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`;
      return {
        regex: new RegExp(pattern, rule.caseInsensitive === false ? 'g' : 'gi'),
        to: rule.to,
      };
    });
}

function applyTextReplacer(
  sf: ts.SourceFile,
  edits: CodemodEdit[],
  replaceFn: (text: string) => string,
  skipPropertyKeys: boolean,
): ts.TransformerFactory<ts.SourceFile> {
  return (context) => {
    const visit: ts.Visitor = (node) => {
      if (ts.isJsxText(node)) {
        const original = node.text;
        const next = replaceFn(original);
        if (next !== original) {
          const { line, column } = getLineCol(sf, node);
          edits.push({ line, column, nodeKind: 'JsxText', before: original, after: next });
          return ts.factory.createJsxText(next, node.containsOnlyTriviaWhiteSpaces);
        }
        return node;
      }

      if (ts.isStringLiteral(node)) {
        if (isModuleSpecifierLiteral(node)) return node;
        if (skipPropertyKeys && isPropertyKeyLiteral(node)) return node;
        const original = node.text;
        const next = replaceFn(original);
        if (next !== original) {
          const { line, column } = getLineCol(sf, node);
          edits.push({ line, column, nodeKind: 'StringLiteral', before: original, after: next });
          return ts.factory.createStringLiteral(next, prefersSingleQuote(sf, node));
        }
        return node;
      }

      if (ts.isNoSubstitutionTemplateLiteral(node)) {
        const original = node.text;
        const next = replaceFn(original);
        if (next !== original) {
          const rawOriginal = node.rawText ?? original;
          const rawNext = replaceFn(rawOriginal);
          const { line, column } = getLineCol(sf, node);
          edits.push({
            line,
            column,
            nodeKind: 'NoSubstitutionTemplateLiteral',
            before: original,
            after: next,
          });
          return ts.factory.createNoSubstitutionTemplateLiteral(next, rawNext);
        }
        return node;
      }

      if (ts.isTemplateHead(node)) {
        const original = node.text;
        const next = replaceFn(original);
        if (next !== original) {
          const rawNext = replaceFn(node.rawText ?? original);
          const { line, column } = getLineCol(sf, node);
          edits.push({ line, column, nodeKind: 'TemplateHead', before: original, after: next });
          return ts.factory.createTemplateHead(next, rawNext);
        }
        return node;
      }

      if (ts.isTemplateMiddle(node)) {
        const original = node.text;
        const next = replaceFn(original);
        if (next !== original) {
          const rawNext = replaceFn(node.rawText ?? original);
          const { line, column } = getLineCol(sf, node);
          edits.push({ line, column, nodeKind: 'TemplateMiddle', before: original, after: next });
          return ts.factory.createTemplateMiddle(next, rawNext);
        }
        return node;
      }

      if (ts.isTemplateTail(node)) {
        const original = node.text;
        const next = replaceFn(original);
        if (next !== original) {
          const rawNext = replaceFn(node.rawText ?? original);
          const { line, column } = getLineCol(sf, node);
          edits.push({ line, column, nodeKind: 'TemplateTail', before: original, after: next });
          return ts.factory.createTemplateTail(next, rawNext);
        }
        return node;
      }

      // Explicitly never descend into regex literals or identifiers for text replacement.
      if (ts.isRegularExpressionLiteral(node) || ts.isIdentifier(node)) {
        return node;
      }

      return ts.visitEachChild(node, visit, context);
    };

    return (sourceFile) => ts.visitNode(sourceFile, visit) as ts.SourceFile;
  };
}

function unwrapParens(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isConsoleObject(expr: ts.Expression): boolean {
  const unwrapped = unwrapParens(expr);
  if (ts.isIdentifier(unwrapped) && unwrapped.text === 'console') return true;
  if (
    ts.isPropertyAccessExpression(unwrapped) &&
    unwrapped.name.text === 'console' &&
    ts.isIdentifier(unwrapped.expression) &&
    (unwrapped.expression.text === 'globalThis' || unwrapped.expression.text === 'window')
  ) {
    return true;
  }
  return false;
}

function isBareConsoleLogCall(expr: ts.Expression): boolean {
  const unwrapped = unwrapParens(expr);
  if (ts.isVoidExpression(unwrapped)) {
    return isBareConsoleLogCall(unwrapped.expression);
  }
  if (!ts.isCallExpression(unwrapped)) return false;

  const callee = unwrapParens(unwrapped.expression);
  if (ts.isPropertyAccessExpression(callee)) {
    return callee.name.text === 'log' && isConsoleObject(callee.expression);
  }
  if (
    ts.isElementAccessExpression(callee) &&
    callee.argumentExpression &&
    ts.isStringLiteral(callee.argumentExpression) &&
    callee.argumentExpression.text === 'log'
  ) {
    return isConsoleObject(callee.expression);
  }
  return false;
}

function isBareConsoleLogStatement(stmt: ts.Statement): boolean {
  return ts.isExpressionStatement(stmt) && isBareConsoleLogCall(stmt.expression);
}

function createNoConsoleLogTransformer(
  sf: ts.SourceFile,
  edits: CodemodEdit[],
): ts.TransformerFactory<ts.SourceFile> {
  return (context) => {
    function filterStatements(statements: ts.NodeArray<ts.Statement>): ts.Statement[] {
      const kept: ts.Statement[] = [];
      for (const stmt of statements) {
        if (isBareConsoleLogStatement(stmt)) {
          const { line, column } = getLineCol(sf, stmt);
          edits.push({
            line,
            column,
            nodeKind: 'ExpressionStatement(console.log)',
            before: stmt.getText(sf),
            after: '',
          });
          continue;
        }
        const visited = ts.visitNode(stmt, visit) as ts.Statement | undefined;
        if (visited) kept.push(visited);
      }
      return kept;
    }

    const visit: ts.Visitor = (node) => {
      if (ts.isSourceFile(node)) {
        const nextStatements = filterStatements(node.statements);
        return ts.factory.updateSourceFile(node, nextStatements);
      }

      if (ts.isBlock(node)) {
        const nextStatements = filterStatements(node.statements);
        return ts.factory.updateBlock(node, nextStatements);
      }

      if (ts.isCaseClause(node)) {
        const nextStatements = filterStatements(node.statements);
        const nextExpr = ts.visitNode(node.expression, visit) as ts.Expression;
        return ts.factory.updateCaseClause(node, nextExpr, nextStatements);
      }

      if (ts.isDefaultClause(node)) {
        const nextStatements = filterStatements(node.statements);
        return ts.factory.updateDefaultClause(node, nextStatements);
      }

      // Single-statement control flow bodies without braces: replace removed statement with `{}`.
      if (ts.isExpressionStatement(node) && isBareConsoleLogCall(node.expression)) {
        const { line, column } = getLineCol(sf, node);
        edits.push({
          line,
          column,
          nodeKind: 'ExpressionStatement(console.log)',
          before: node.getText(sf),
          after: '{}',
        });
        return ts.factory.createBlock([]);
      }

      // Concise arrow function `() => console.log(...)` -> `() => {}`
      if (ts.isArrowFunction(node) && !ts.isBlock(node.body) && isBareConsoleLogCall(node.body)) {
        const { line, column } = getLineCol(sf, node.body);
        edits.push({
          line,
          column,
          nodeKind: 'ArrowFunctionBody(console.log)',
          before: node.body.getText(sf),
          after: '{}',
        });
        return ts.factory.updateArrowFunction(
          node,
          node.modifiers,
          node.typeParameters,
          node.parameters,
          node.type,
          node.equalsGreaterThanToken,
          ts.factory.createBlock([]),
        );
      }

      return ts.visitEachChild(node, visit, context);
    };

    return (sourceFile) => ts.visitNode(sourceFile, visit) as ts.SourceFile;
  };
}

export function isValidTransformName(value: string): value is TransformName {
  return (BUILTIN_TRANSFORMS as readonly string[]).includes(value);
}

/**
 * Runs a built-in AST codemod transform on an in-memory TypeScript/TSX/JS/JSX source string.
 */
export function runCodemodOnSource(
  sourceText: string,
  filePath: string,
  transform: TransformName,
  options: CodemodOptions = {},
): SourceCodemodResult {
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  );

  const edits: CodemodEdit[] = [];
  let factory: ts.TransformerFactory<ts.SourceFile>;

  switch (transform) {
    case 'em-dash-to-hyphen':
      factory = applyTextReplacer(sf, edits, (text) => text.replace(/\u2014/g, '-'), false);
      break;
    case 'no-console-log-in-prod':
      factory = createNoConsoleLogTransformer(sf, edits);
      break;
    case 'brand-rename': {
      const compiled = compileBrandRules(options.replacements ?? DEFAULT_BRAND_REPLACEMENTS);
      factory = applyTextReplacer(
        sf,
        edits,
        (text) => {
          let current = text;
          for (const rule of compiled) {
            current = current.replace(rule.regex, rule.to);
          }
          return current;
        },
        true,
      );
      break;
    }
  }

  const transformed = ts.transform(sf, [factory]);
  try {
    if (edits.length === 0) {
      return {
        filePath,
        transform,
        changed: false,
        edits: [],
        output: sourceText,
      };
    }

    const transformedSf = transformed.transformed[0] ?? sf;
    const printer = ts.createPrinter({
      newLine: ts.NewLineKind.LineFeed,
      removeComments: false,
    });
    const output = printer.printFile(transformedSf);

    return {
      filePath,
      transform,
      changed: output !== sourceText,
      edits,
      output,
    };
  } finally {
    transformed.dispose();
  }
}

function collectTargetFiles(targetPath: string, skipTests: boolean): string[] {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Target path does not exist: ${targetPath}`);
  }
  const stat = fs.statSync(abs);
  if (stat.isFile()) {
    return [abs];
  }

  const out: string[] = [];
  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name === '.git' ||
        entry.name === '.wrangler'
      ) {
        continue;
      }
      const next = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(next);
      } else {
        const posix = next.replace(/\\/g, '/');
        if (!SOURCE_EXT_RE.test(posix)) continue;
        if (posix.endsWith('.d.ts')) continue;
        if (skipTests && TEST_FILE_RE.test(posix)) continue;
        out.push(next);
      }
    }
  }
  walk(abs);
  out.sort();
  return out;
}

export function runCodemodOnPath(
  targetPath: string,
  transform: TransformName,
  mode: 'dry-run' | 'apply',
  options: CodemodOptions = {},
): PathCodemodSummary {
  const skipTests = transform === 'no-console-log-in-prod' && !options.includeTests;
  const files = collectTargetFiles(targetPath, skipTests);

  let filesChanged = 0;
  let totalEdits = 0;
  const results: {
    filePath: string;
    changed: boolean;
    editCount: number;
    edits: readonly CodemodEdit[];
  }[] = [];

  for (const absFile of files) {
    const sourceText = fs.readFileSync(absFile, 'utf8');
    const res = runCodemodOnSource(sourceText, absFile, transform, options);
    if (res.changed) {
      filesChanged += 1;
      totalEdits += res.edits.length;
      if (mode === 'apply') {
        fs.writeFileSync(absFile, res.output, 'utf8');
      }
      results.push({
        filePath: absFile,
        changed: true,
        editCount: res.edits.length,
        edits: res.edits,
      });
    }
  }

  return {
    transform,
    targetPath: path.resolve(targetPath),
    mode,
    filesScanned: files.length,
    filesChanged,
    totalEdits,
    results,
  };
}

function parseCliArg(args: readonly string[], prefix: string): string | undefined {
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function runCli(): void {
  const args = process.argv.slice(2);
  const transformRaw = parseCliArg(args, '--transform=');
  const targetPath = parseCliArg(args, '--path=');
  const fromArg = parseCliArg(args, '--from=');
  const toArg = parseCliArg(args, '--to=');
  const applyFlag = args.includes('--apply');
  const dryRunFlag = args.includes('--dry-run');
  const includeTests = args.includes('--include-tests');
  const asJson = args.includes('--json');

  if (!transformRaw || !isValidTransformName(transformRaw)) {
    process.stderr.write(`Error: --transform must be one of: ${BUILTIN_TRANSFORMS.join(', ')}\n`);
    process.exit(1);
  }
  if (!targetPath) {
    process.stderr.write('Error: --path=<dir-or-file> is required\n');
    process.exit(1);
  }
  if (applyFlag && dryRunFlag) {
    process.stderr.write('Error: specify either --dry-run or --apply, not both\n');
    process.exit(1);
  }

  const mode: 'dry-run' | 'apply' = applyFlag ? 'apply' : 'dry-run';
  const options: CodemodOptions = {
    includeTests,
    ...(fromArg !== undefined && toArg !== undefined
      ? { replacements: [{ from: fromArg, to: toArg, caseInsensitive: true }] }
      : {}),
  };

  const summary = runCodemodOnPath(targetPath, transformRaw, mode, options);

  if (asJson) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  process.stdout.write(
    `AST Codemod [${summary.transform}] (${summary.mode}): scanned=${summary.filesScanned}, changed=${summary.filesChanged}, edits=${summary.totalEdits}\n`,
  );
  for (const item of summary.results) {
    process.stdout.write(`  - ${item.filePath} (${item.editCount} edit(s))\n`);
  }
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runCli();
}
