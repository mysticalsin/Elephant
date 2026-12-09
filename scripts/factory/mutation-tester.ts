#!/usr/bin/env node
/**
 * Elephant Layer 3 AST Mutation Testing CLI
 *
 * Uses the TypeScript Compiler API (`ts.createSourceFile` + exact AST node spans)
 * to discover targeted high-value security & invariant mutation sites across core
 * Elephant GTM modules, applies one mutant at a time with guaranteed byte-for-byte
 * restoration (try/finally + SIGINT/SIGTERM/exit traps), runs the fast Layer 3
 * property/differential/fuzz test suite, and enforces >= 80% mutation kill score.
 *
 * Usage:
 *   node --import tsx scripts/factory/mutation-tester.ts [--max-mutants=24] [--json] [--timeout-ms=25000]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// ============================================================================
// Types
// ============================================================================

interface AstMutantCandidate {
  fileRelPath: string;
  fileAbsPath: string;
  enclosingSymbol: string;
  line: number;
  column: number;
  category: string;
  description: string;
  originalSnippet: string;
  mutatedSnippet: string;
  spanStart: number;
  spanEnd: number;
  replacement: string;
  testNamePattern: string;
}

interface MutantRunResult {
  id: string;
  file: string;
  line: number;
  column: number;
  enclosingSymbol: string;
  category: string;
  description: string;
  original: string;
  mutated: string;
  status: 'killed' | 'timeout' | 'survived';
  exitCode: number | null;
  durationMs: number;
}

interface MutationReport {
  killed: number;
  timeouts: number;
  survived: number;
  total: number;
  mutationScorePct: number;
  thresholdPct: number;
  passed: boolean;
  totalDurationMs: number;
  survivors: Array<{
    id: string;
    location: string;
    enclosingSymbol: string;
    category: string;
    transition: string;
  }>;
  results: MutantRunResult[];
}

interface CliOptions {
  maxMutants: number;
  json: boolean;
  timeoutMs: number;
  thresholdPct: number;
  workerd: boolean;
  help: boolean;
}

interface FileMutationSpec {
  fileRelPath: string;
  testNamePattern: string;
  matchers: ReadonlyArray<AstNodeMatcher>;
}

interface AstNodeMatcher {
  category: string;
  enclosingSymbol: string;
  description: string;
  /**
   * Inspects an AST node inside the matching enclosing symbol and returns an
   * exact span mutation if this node is the targeted security/invariant guard.
   */
  match(
    node: ts.Node,
    sf: ts.SourceFile,
  ): {
    spanStart: number;
    spanEnd: number;
    replacement: string;
    originalSnippet: string;
    mutatedSnippet: string;
  } | null;
}

// ============================================================================
// CLI Argument Parsing
// ============================================================================

function parseArgs(argv: readonly string[]): CliOptions {
  const opts: CliOptions = {
    maxMutants: 16,
    json: false,
    timeoutMs: 25_000,
    thresholdPct: 80,
    workerd: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--workerd') {
      opts.workerd = true;
    } else if (arg.startsWith('--max-mutants=')) {
      const val = Number(arg.slice('--max-mutants='.length));
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --max-mutants value: ${arg}`);
      }
      opts.maxMutants = val;
    } else if (arg === '--max-mutants' && i + 1 < argv.length) {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --max-mutants value: ${argv[i]}`);
      }
      opts.maxMutants = val;
    } else if (arg.startsWith('--timeout-ms=')) {
      const val = Number(arg.slice('--timeout-ms='.length));
      if (!Number.isInteger(val) || val < 1000) {
        throw new Error(`Invalid --timeout-ms value: ${arg}`);
      }
      opts.timeoutMs = val;
    } else if (arg.startsWith('--threshold=')) {
      const val = Number(arg.slice('--threshold='.length));
      if (!Number.isFinite(val) || val < 0 || val > 100) {
        throw new Error(`Invalid --threshold value: ${arg}`);
      }
      opts.thresholdPct = val;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

function printHelp(): void {
  console.log(`Elephant Layer 3 TypeScript AST Mutation Tester

Usage:
  node --import tsx scripts/factory/mutation-tester.ts [options]

Options:
  --max-mutants=N   Maximum mutants to execute (round-robin across all 4 modules; default: 16)
  --timeout-ms=N    Per-mutant Vitest timeout in milliseconds (default: 25000)
  --threshold=N     Minimum mutation kill score percentage to exit 0 (default: 80)
  --json            Emit machine-readable JSON report to stdout
  --workerd         Execute mutants inside apps/api Cloudflare workerd pool
  -h, --help        Show this help message
`);
}

// ============================================================================
// AST Helper Matchers (Exact Token Spans via TypeScript Compiler API)
// ============================================================================

function mutateBinaryOperator(
  node: ts.Node,
  sf: ts.SourceFile,
  expectedKind: ts.SyntaxKind,
  replacementOp: string,
  predicate: (bin: ts.BinaryExpression, leftText: string, rightText: string) => boolean,
): {
  spanStart: number;
  spanEnd: number;
  replacement: string;
  originalSnippet: string;
  mutatedSnippet: string;
} | null {
  if (!ts.isBinaryExpression(node)) return null;
  if (node.operatorToken.kind !== expectedKind) return null;
  const leftText = node.left.getText(sf).trim();
  const rightText = node.right.getText(sf).trim();
  if (!predicate(node, leftText, rightText)) return null;

  const opStart = node.operatorToken.getStart(sf);
  const opEnd = node.operatorToken.getEnd();
  const origOp = node.operatorToken.getText(sf);
  return {
    spanStart: opStart,
    spanEnd: opEnd,
    replacement: replacementOp,
    originalSnippet: `${leftText} ${origOp} ${rightText}`,
    mutatedSnippet: `${leftText} ${replacementOp} ${rightText}`,
  };
}

function mutateNegateExpression(
  node: ts.Node,
  sf: ts.SourceFile,
  predicate: (text: string) => boolean,
): {
  spanStart: number;
  spanEnd: number;
  replacement: string;
  originalSnippet: string;
  mutatedSnippet: string;
} | null {
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const fullText = node.getText(sf).trim();
    if (!predicate(fullText)) return null;
    const inner = node.operand.getText(sf).trim();
    return {
      spanStart: node.getStart(sf),
      spanEnd: node.getEnd(),
      replacement: inner,
      originalSnippet: fullText,
      mutatedSnippet: inner,
    };
  }
  if (ts.isCallExpression(node)) {
    const fullText = node.getText(sf).trim();
    if (!predicate(fullText)) return null;
    return {
      spanStart: node.getStart(sf),
      spanEnd: node.getEnd(),
      replacement: `!(${fullText})`,
      originalSnippet: fullText,
      mutatedSnippet: `!(${fullText})`,
    };
  }
  return null;
}

// ============================================================================
// Curated High-Value Security & Invariant AST Target Specs (24 Sites, 4 Files)
// ============================================================================

const TARGET_SPECS: readonly FileMutationSpec[] = [
  {
    fileRelPath: 'apps/api/src/gtm-embedded/scheduling-engine.ts',
    testNamePattern: 'Suite 1',
    matchers: [
      {
        category: 'overlap_boundary',
        enclosingSymbol: 'IntervalTree.searchOverlapping',
        description: 'Half-open overlap lower-bound `<` mutated to `<=`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.LessThanToken,
            '<=',
            (_b, left, right) => left === 'node.start' && right === 'targetEnd',
          ),
      },
      {
        category: 'min_notice_boundary',
        enclosingSymbol: 'evaluateSlotAgainstIndex',
        description: 'Minimum advance-notice `<` mutated to `<=`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.LessThanToken,
            '<=',
            (_b, left, right) => left === 'startMs' && right === 'minStartMs',
          ),
      },
      {
        category: 'overlap_boundary',
        enclosingSymbol: 'IntervalTree.findOverlapping',
        description: 'Degenerate query guard `targetEnd <= targetStart` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.LessThanEqualsToken,
            '<',
            (_b, left, right) => left === 'targetEnd' && right === 'targetStart',
          ),
      },
      {
        category: 'overlap_boundary',
        enclosingSymbol: 'IntervalTree.findFirstOverlap',
        description: 'Half-open `hasOverlap` upper-bound `<` mutated to `<=`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.LessThanToken,
            '<=',
            (_b, left, right) => left === 'targetStart' && right === 'node.end',
          ),
      },
      {
        category: 'daily_cap_boundary',
        enclosingSymbol: 'evaluateSlotAgainstIndex',
        description: 'Daily booking cap `>=` mutated to `>`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanEqualsToken,
            '>',
            (_b, left, right) => left === 'dayBooked' && right === 'rules.daily_booking_cap',
          ),
      },
      {
        category: 'overlap_boundary',
        enclosingSymbol: 'IntervalTree.hasOverlap',
        description: 'Degenerate `hasOverlap` guard `targetEnd <= targetStart` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.LessThanEqualsToken,
            '<',
            (_b, left, right) => left === 'targetEnd' && right === 'targetStart',
          ),
      },
    ],
  },
  {
    fileRelPath: 'apps/api/src/gtm-embedded/safety-engine.ts',
    testNamePattern: 'Suite 2|Suite 4',
    matchers: [
      {
        category: 'severity_block_threshold',
        enclosingSymbol: 'scanTextDeep',
        description: 'Block verdict escalation `||` mutated to `&&`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.BarBarToken,
            '&&',
            (_b, left, right) =>
              left === "rule.action === 'block'" && right === "rule.severity === 'critical'",
          ),
      },
      {
        category: 'redaction_guard',
        enclosingSymbol: 'redactChunkLinear',
        description: 'Provider API key needle pre-check `!chunk.includes(spec.needle)` inverted',
        match: (node, sf) =>
          mutateNegateExpression(node, sf, (text) => text === '!chunk.includes(spec.needle)'),
      },
      {
        category: 'correlation_window_boundary',
        enclosingSymbol: 'assignAnyOrderFrom',
        description: 'Kuhn bipartite correlation window `<= windowMs` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.LessThanEqualsToken,
            '<',
            (_b, left, right) => left === 't - startTime' && right === 'windowMs',
          ),
      },
      {
        category: 'redaction_unicode_guard',
        enclosingSymbol: 'normalizeCaseFoldLinear',
        description: 'Unicode long-s `\\u017f` case-fold guard `code === 0x017f` mutated to `!==`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            '!==',
            (bin, left, right) =>
              left === 'code' &&
              right === '0x017f' &&
              Boolean(bin.parent && ts.isIfStatement(bin.parent)),
          ),
      },
      {
        category: 'severity_ranking',
        enclosingSymbol: 'scanTextDeep',
        description: 'Max-severity comparator `>` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanToken,
            '<',
            (_b, left, right) =>
              left === 'SEVERITY_RANK[rule.severity]' && right === 'SEVERITY_RANK[maxSeverity]',
          ),
      },
      {
        category: 'spend_threshold_guard',
        enclosingSymbol: 'detectExcessiveSingleCallCost',
        description: 'Single-call spend limit `amount > 10` mutated to `>=`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanToken,
            '>=',
            (_b, left, right) => left === 'amount' && right === '10',
          ),
      },
    ],
  },
  {
    fileRelPath: 'apps/api/src/gtm-embedded/voice-and-firewall.ts',
    testNamePattern: 'Suite 6',
    matchers: [
      {
        category: 'firewall_verdict_guard',
        enclosingSymbol: 'runOutboundFirewall',
        description: 'Outbound firewall block condition `||` mutated to `&&`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.BarBarToken,
            '&&',
            (_b, left, right) =>
              left === 'securityBlocks.length > 0' && right === 'severeCount > 0',
          ),
      },
      {
        category: 'dnc_domain_guard',
        enclosingSymbol: 'matchDoNotContact',
        description: 'DNC domain/subdomain match `||` mutated to `&&`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.BarBarToken,
            '&&',
            (_b, left, right) => left === 'host === entry' && right.startsWith('host.endsWith('),
          ),
      },
      {
        category: 'ai_tell_em_dash_guard',
        enclosingSymbol: 'runOutboundFirewall',
        description: 'Strict em-dash ban `emDashCount > 0` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanToken,
            '<',
            (_b, left, right) => left === 'emDashCount' && right === '0',
          ),
      },
      {
        category: 'ai_tell_density_guard',
        enclosingSymbol: 'runOutboundFirewall',
        description: 'Paragraph AI-vocab rewrite threshold `density >= 3` mutated to `>`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanEqualsToken,
            '>',
            (bin, left, right) =>
              left === 'density' &&
              right === '3' &&
              Boolean(bin.parent && ts.isIfStatement(bin.parent)),
          ),
      },
      {
        category: 'exfiltration_link_guard',
        enclosingSymbol: 'runOutboundFirewall',
        description: 'Unauthorized alien link block `alienLinks.length > 0` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanToken,
            '<',
            (_b, left, right) => left === 'alienLinks.length' && right === '0',
          ),
      },
      {
        category: 'allowed_domain_guard',
        enclosingSymbol: 'isDomainAllowed',
        description: 'Authorized domain matcher `host === domain || host.endsWith(...)` mutated to `&&`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.BarBarToken,
            '&&',
            (_b, left, right) => left === 'host === domain' && right.startsWith('host.endsWith('),
          ),
      },
    ],
  },
  {
    fileRelPath: 'apps/api/src/gtm-embedded/org-chart.ts',
    testNamePattern: 'Suite 5',
    matchers: [
      {
        category: 'cycle_detection_guard',
        enclosingSymbol: 'detectCycles',
        description: 'DFS back-edge cycle detection `mColor === 1` mutated to `!==`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            '!==',
            (_b, left, right) => left === 'mColor' && right === '1',
          ),
      },
      {
        category: 'xlsx_formula_neutralization',
        enclosingSymbol: 'sanitizeExcelCell',
        description: 'Excel formula injection guard `/^[=+\\-@\\t\\r]/.test(cleaned)` inverted',
        match: (node, sf) =>
          mutateNegateExpression(node, sf, (text) => text === '/^[=+\\-@\\t\\r]/.test(cleaned)'),
      },
      {
        category: 'self_report_guard',
        enclosingSymbol: 'buildAccountOrgGraph',
        description: 'Self-reporting cycle anomaly guard `rawMgr === draft.contact.id` mutated to `!==`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            '!==',
            (_b, left, right) => left === 'rawMgr' && right === 'draft.contact.id',
          ),
      },
      {
        category: 'cycle_slice_guard',
        enclosingSymbol: 'detectCycles',
        description: 'Cycle stack slice boundary `at >= 0` mutated to `<`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.GreaterThanEqualsToken,
            '<',
            (_b, left, right) => left === 'at' && right === '0',
          ),
      },
      {
        category: 'cycle_recursion_guard',
        enclosingSymbol: 'buildAccountOrgGraph',
        description: 'Tree recursion cycle guard `!node || stack.has(id)` mutated to `&&`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.BarBarToken,
            '&&',
            (_b, left, right) => left === '!node' && right === 'stack.has(id)',
          ),
      },
      {
        category: 'cycle_edge_guard',
        enclosingSymbol: 'detectCycles',
        description: 'DFS traversal self-edge guard `manager !== id` mutated to `===`',
        match: (node, sf) =>
          mutateBinaryOperator(
            node,
            sf,
            ts.SyntaxKind.ExclamationEqualsEqualsToken,
            '===',
            (_b, left, right) => left === 'manager' && right === 'id',
          ),
      },
    ],
  },
];

// ============================================================================
// AST Discovery Engine
// ============================================================================

function symbolNameForNode(node: ts.Node, sf: ts.SourceFile): string | null {
  if (ts.isFunctionDeclaration(node) && node.name) {
    return node.name.getText(sf);
  }
  if (ts.isClassDeclaration(node) && node.name) {
    return node.name.getText(sf);
  }
  if (ts.isMethodDeclaration(node) && node.name) {
    return node.name.getText(sf);
  }
  return null;
}

function discoverMutantsForFile(repoRoot: string, spec: FileMutationSpec): AstMutantCandidate[] {
  const fileAbsPath = path.resolve(repoRoot, spec.fileRelPath);
  if (!existsSync(fileAbsPath)) {
    throw new Error(`Mutation target not found: ${fileAbsPath}`);
  }
  const sourceText = readFileSync(fileAbsPath, 'utf8');
  const sf = ts.createSourceFile(fileAbsPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  const discoveredByMatcher = new Map<number, AstMutantCandidate>();
  const symbolStack: string[] = [];

  const visit = (node: ts.Node): void => {
    const pushed = symbolNameForNode(node, sf);
    if (pushed) symbolStack.push(pushed);

    const currentSymbol = symbolStack.join('.');
    for (let idx = 0; idx < spec.matchers.length; idx += 1) {
      if (discoveredByMatcher.has(idx)) continue;
      const matcher = spec.matchers[idx]!;
      if (currentSymbol !== matcher.enclosingSymbol) continue;

      const hit = matcher.match(node, sf);
      if (hit) {
        const pos = sf.getLineAndCharacterOfPosition(hit.spanStart);
        discoveredByMatcher.set(idx, {
          fileRelPath: spec.fileRelPath,
          fileAbsPath,
          enclosingSymbol: currentSymbol,
          line: pos.line + 1,
          column: pos.character + 1,
          category: matcher.category,
          description: matcher.description,
          originalSnippet: hit.originalSnippet,
          mutatedSnippet: hit.mutatedSnippet,
          spanStart: hit.spanStart,
          spanEnd: hit.spanEnd,
          replacement: hit.replacement,
          testNamePattern: spec.testNamePattern,
        });
      }
    }

    ts.forEachChild(node, visit);
    if (pushed) symbolStack.pop();
  };

  visit(sf);

  // Preserve curated priority order per file
  const ordered: AstMutantCandidate[] = [];
  for (let idx = 0; idx < spec.matchers.length; idx += 1) {
    const found = discoveredByMatcher.get(idx);
    if (found) ordered.push(found);
  }
  return ordered;
}

function selectMutantsRoundRobin(
  perFile: readonly (readonly AstMutantCandidate[])[],
  maxMutants: number,
): AstMutantCandidate[] {
  const selected: AstMutantCandidate[] = [];
  let depth = 0;
  while (selected.length < maxMutants) {
    let addedInRound = false;
    for (const bucket of perFile) {
      if (selected.length >= maxMutants) break;
      const item = bucket[depth];
      if (item) {
        selected.push(item);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    depth += 1;
  }
  return selected;
}

// ============================================================================
// Guaranteed Byte-for-Byte File Restoration Guard
// ============================================================================

let activeBackup: { fileAbsPath: string; originalBytes: Buffer } | null = null;

function restoreActiveBackupSync(): void {
  if (!activeBackup) return;
  const { fileAbsPath, originalBytes } = activeBackup;
  activeBackup = null;
  try {
    writeFileSync(fileAbsPath, originalBytes);
  } catch (err) {
    console.error(`[FATAL] Failed to restore ${fileAbsPath}:`, err);
  }
}

function installSignalGuards(): void {
  process.on('SIGINT', () => {
    restoreActiveBackupSync();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    restoreActiveBackupSync();
    process.exit(143);
  });
  process.on('SIGHUP', () => {
    restoreActiveBackupSync();
    process.exit(129);
  });
  process.on('uncaughtException', (err) => {
    restoreActiveBackupSync();
    console.error('[FATAL] Uncaught exception during mutation run:', err);
    process.exit(1);
  });
  process.on('exit', () => {
    restoreActiveBackupSync();
  });
}

// ============================================================================
// Fast Targeted Vitest Runner
// ============================================================================

function runVitestCheck(opts: {
  repoRoot: string;
  vitestBin: string;
  timeoutMs: number;
  workerd: boolean;
  testNamePattern?: string;
}): { passed: boolean; timedOut: boolean; exitCode: number | null; durationMs: number; stderr: string } {
  const startedAt = performance.now();

  const cwd = opts.workerd ? path.join(opts.repoRoot, 'apps/api') : opts.repoRoot;
  const testFile = opts.workerd
    ? 'test/property-fuzz-differential.test.ts'
    : 'apps/api/test/property-fuzz-differential.test.ts';

  const args = ['run', '--bail=1', '--reporter=dot', '--no-coverage'];
  if (!opts.workerd) {
    args.push('--pool=threads');
  }
  if (opts.testNamePattern) {
    args.push('-t', opts.testNamePattern);
  }
  args.push(testFile);

  const proc = spawnSync(opts.vitestBin, args, {
    cwd,
    timeout: opts.timeoutMs,
    killSignal: 'SIGKILL',
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: '1',
      NO_COLOR: '1',
    },
  });

  const durationMs = Math.round(performance.now() - startedAt);
  const timedOut =
    (proc.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' ||
    (proc.signal === 'SIGKILL' && durationMs >= opts.timeoutMs - 250);

  return {
    passed: !timedOut && proc.status === 0,
    timedOut,
    exitCode: proc.status,
    durationMs,
    stderr: proc.stderr ?? '',
  };
}

// ============================================================================
// Main Orchestrator
// ============================================================================

function main(): void {
  const cli = parseArgs(process.argv.slice(2));
  if (cli.help) {
    printHelp();
    process.exit(0);
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '../..');
  const vitestBin = path.join(repoRoot, 'node_modules/.bin/vitest');
  if (!existsSync(vitestBin)) {
    throw new Error(`Vitest binary not found at ${vitestBin}`);
  }

  installSignalGuards();

  const overallStart = performance.now();

  // 1. Discover targeted AST mutation sites across all 4 core modules
  const perFileCandidates = TARGET_SPECS.map((spec) => discoverMutantsForFile(repoRoot, spec));
  const totalDiscovered = perFileCandidates.reduce((sum, list) => sum + list.length, 0);
  const selected = selectMutantsRoundRobin(perFileCandidates, cli.maxMutants);

  if (selected.length === 0) {
    throw new Error('Zero AST mutation sites discovered. Check TARGET_SPECS against current source files.');
  }

  if (!cli.json) {
    console.log(
      `Elephant AST Mutation Tester — discovered ${totalDiscovered} sites across ${TARGET_SPECS.length} modules; executing ${selected.length} mutants (timeout=${cli.timeoutMs}ms, threshold=${cli.thresholdPct}%).`,
    );
  }

  // 2. Verify clean unmutated baseline passes before injecting mutants
  const baseline = runVitestCheck({
    repoRoot,
    vitestBin,
    timeoutMs: Math.max(cli.timeoutMs, 30_000),
    workerd: cli.workerd,
  });
  if (!baseline.passed) {
    console.error(
      `[ERROR] Baseline test suite failed before mutation testing (exit=${baseline.exitCode}, duration=${baseline.durationMs}ms).`,
    );
    if (baseline.stderr) console.error(baseline.stderr.slice(0, 1000));
    process.exit(1);
  }

  if (!cli.json) {
    console.log(`[BASELINE] Passed in ${baseline.durationMs}ms.\n`);
  }

  // 3. Execute each AST mutant with guaranteed byte-for-byte restoration
  const results: MutantRunResult[] = [];
  for (let i = 0; i < selected.length; i += 1) {
    const mutant = selected[i]!;
    const mutantId = `M${String(i + 1).padStart(2, '0')}`;
    const originalBytes = readFileSync(mutant.fileAbsPath);
    const originalText = originalBytes.toString('utf8');
    const mutatedText =
      originalText.slice(0, mutant.spanStart) +
      mutant.replacement +
      originalText.slice(mutant.spanEnd);

    if (mutatedText === originalText) {
      throw new Error(`Mutant ${mutantId} produced no-op transformation at ${mutant.fileRelPath}:${mutant.line}`);
    }

    let runOutcome: ReturnType<typeof runVitestCheck>;
    activeBackup = { fileAbsPath: mutant.fileAbsPath, originalBytes };
    try {
      writeFileSync(mutant.fileAbsPath, mutatedText, 'utf8');
      runOutcome = runVitestCheck({
        repoRoot,
        vitestBin,
        timeoutMs: cli.timeoutMs,
        workerd: cli.workerd,
        testNamePattern: mutant.testNamePattern,
      });
    } finally {
      writeFileSync(mutant.fileAbsPath, originalBytes);
      activeBackup = null;
    }

    // Verify byte-for-byte restoration integrity
    const restoredBytes = readFileSync(mutant.fileAbsPath);
    if (!restoredBytes.equals(originalBytes)) {
      writeFileSync(mutant.fileAbsPath, originalBytes);
      throw new Error(`Byte-for-byte restoration mismatch detected on ${mutant.fileRelPath}`);
    }

    const status: MutantRunResult['status'] = runOutcome.timedOut
      ? 'timeout'
      : runOutcome.passed
        ? 'survived'
        : 'killed';

    const result: MutantRunResult = {
      id: mutantId,
      file: mutant.fileRelPath,
      line: mutant.line,
      column: mutant.column,
      enclosingSymbol: mutant.enclosingSymbol,
      category: mutant.category,
      description: mutant.description,
      original: mutant.originalSnippet,
      mutated: mutant.mutatedSnippet,
      status,
      exitCode: runOutcome.exitCode,
      durationMs: runOutcome.durationMs,
    };
    results.push(result);

    if (!cli.json) {
      const badge =
        status === 'killed' ? '[KILLED]  ' : status === 'timeout' ? '[TIMEOUT] ' : '[SURVIVED]';
      console.log(
        `${badge} ${mutantId} ${result.file}:${result.line} (${result.enclosingSymbol}) — ${result.original} -> ${result.mutated} (${result.durationMs}ms)`,
      );
    }
  }

  // 4. Compute score, emit report, and enforce threshold exit code
  const killedDirect = results.filter((r) => r.status === 'killed').length;
  const timeouts = results.filter((r) => r.status === 'timeout').length;
  const killedTotal = killedDirect + timeouts;
  const survivedList = results.filter((r) => r.status === 'survived');
  const total = results.length;
  const mutationScorePct = total > 0 ? Math.round((killedTotal / total) * 10_000) / 100 : 0;
  const passed = mutationScorePct >= cli.thresholdPct;
  const totalDurationMs = Math.round(performance.now() - overallStart);

  const report: MutationReport = {
    killed: killedTotal,
    timeouts,
    survived: survivedList.length,
    total,
    mutationScorePct,
    thresholdPct: cli.thresholdPct,
    passed,
    totalDurationMs,
    survivors: survivedList.map((s) => ({
      id: s.id,
      location: `${s.file}:${s.line}`,
      enclosingSymbol: s.enclosingSymbol,
      category: s.category,
      transition: `${s.original} -> ${s.mutated}`,
    })),
    results,
  };

  if (cli.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('\n================ AST MUTATION REPORT ================');
    console.log(
      `Killed: ${report.killed} / ${report.total} (direct=${killedDirect}, timeout=${timeouts}, survived=${report.survived})`,
    );
    console.log(`Mutation Score: ${report.mutationScorePct.toFixed(2)}% (threshold >= ${report.thresholdPct}%)`);
    console.log(`Total Duration: ${(report.totalDurationMs / 1000).toFixed(2)}s`);
    if (report.survivors.length > 0) {
      console.log('\nSurviving Mutants:');
      for (const s of report.survivors) {
        console.log(`  - ${s.id} ${s.location} (${s.enclosingSymbol}): ${s.transition}`);
      }
    } else {
      console.log('\nSurviving Mutants: none (100% kill rate)');
    }
    console.log(`Verdict: ${report.passed ? 'PASS' : 'FAIL'}`);
    console.log('=====================================================');
  }

  process.exit(report.passed ? 0 : 1);
}

main();
