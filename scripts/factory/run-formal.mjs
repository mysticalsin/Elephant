#!/usr/bin/env node
/**
 * Layer 4 Formal Methods Runner for Elephant.
 *
 * Executes:
 *   1. Z3 SMT-LIB2 theorem proofs (`formal/smt/elephant_invariants.smt2`)
 *   2. TLA+ TLC exhaustive model checking:
 *      - `formal/tla/ElephantLease.tla` (`ElephantLease.cfg`)
 *      - `formal/tla/ElephantGovernance.tla` (`ElephantGovernance.cfg`)
 *
 * Usage:
 *   node scripts/factory/run-formal.mjs
 *   node scripts/factory/run-formal.mjs --json
 *
 * Environment:
 *   AUTO_DOWNLOAD_TLA=1  Download `.cache/formal/tla2tools.jar` if missing.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');

const SMT_FILE = join(REPO_ROOT, 'formal', 'smt', 'elephant_invariants.smt2');
const TLA_JAR_PATH = join(REPO_ROOT, '.cache', 'formal', 'tla2tools.jar');
const TLA_DOWNLOAD_URL =
  'https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar';

const EXPECTED_THEOREMS = [
  'THEOREM_1_HALF_OPEN_BUFFER_NO_OVERLAP',
  'THEOREM_2_QUOTA_AND_SPEND_CAP',
  'THEOREM_3_COUNCIL_WEIGHTED_TIEBREAKER',
  'THEOREM_4_ANTI_RESURRECTION_SET_LAW',
  'THEOREM_5_AB_MONOTONICITY_NUMERATOR',
  'THEOREM_6_RUBBER_BAND_RESISTANCE_LAW',
  'THEOREM_7_PLANE_BURNDOWN_AND_HEX_BOUNDS',
];

const TLA_SPECS = [
  {
    name: 'ElephantLease',
    tla: join(REPO_ROOT, 'formal', 'tla', 'ElephantLease.tla'),
    cfg: join(REPO_ROOT, 'formal', 'tla', 'ElephantLease.cfg'),
  },
  {
    name: 'ElephantGovernance',
    tla: join(REPO_ROOT, 'formal', 'tla', 'ElephantGovernance.tla'),
    cfg: join(REPO_ROOT, 'formal', 'tla', 'ElephantGovernance.cfg'),
  },
];

/**
 * Runs a subprocess synchronously and captures stdout, stderr, exit code, and timing.
 * Never throws on non-zero exit so callers can inspect diagnostics cleanly.
 */
function runCommand(bin, args, cwd = REPO_ROOT) {
  const startedAt = Date.now();
  try {
    const stdout = execFileSync(bin, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    return {
      ok: true,
      exitCode: 0,
      stdout,
      stderr: '',
      durationMs: Date.now() - startedAt,
      spawnError: null,
    };
  } catch (err) {
    const e = /** @type {NodeJS.ErrnoException & { status?: number; stdout?: string | Buffer; stderr?: string | Buffer }} */ (
      err
    );
    return {
      ok: false,
      exitCode: typeof e.status === 'number' ? e.status : 1,
      stdout: typeof e.stdout === 'string' ? e.stdout : e.stdout ? e.stdout.toString('utf8') : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : e.stderr ? e.stderr.toString('utf8') : '',
      durationMs: Date.now() - startedAt,
      spawnError: e.code === 'ENOENT' ? `Command not found on PATH: ${bin}` : null,
    };
  }
}

/**
 * Parses Z3 output containing `(echo "THEOREM_*")` followed by `(check-sat)` results.
 */
function parseZ3Output(stdout) {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const theorems = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^THEOREM_[A-Z0-9_]+/.test(line)) {
      const verdict = i + 1 < lines.length ? lines[i + 1] : 'missing';
      theorems.push({
        name: line,
        verdict,
        ok: verdict === 'unsat',
      });
      i += 1;
    }
  }
  return theorems;
}

/**
 * Executes Z3 against `formal/smt/elephant_invariants.smt2` and validates every theorem.
 */
function runZ3Suite() {
  const relPath = relative(REPO_ROOT, SMT_FILE);
  if (!existsSync(SMT_FILE)) {
    return {
      ok: false,
      file: relPath,
      version: null,
      durationMs: 0,
      theorems: [],
      passedCount: 0,
      totalCount: EXPECTED_THEOREMS.length,
      error: `Missing SMT-LIB2 proof file: ${relPath}`,
    };
  }

  const versionRes = runCommand('z3', ['--version']);
  if (versionRes.spawnError) {
    return {
      ok: false,
      file: relPath,
      version: null,
      durationMs: 0,
      theorems: [],
      passedCount: 0,
      totalCount: EXPECTED_THEOREMS.length,
      error: `${versionRes.spawnError}. Install Z3 (e.g. apt-get install z3) and retry.`,
    };
  }
  const version = versionRes.stdout.trim() || 'z3';

  const res = runCommand('z3', ['-smt2', SMT_FILE]);
  const theorems = parseZ3Output(res.stdout);
  const theoremMap = new Map(theorems.map((t) => [t.name, t]));
  const missingExpected = EXPECTED_THEOREMS.filter((name) => !theoremMap.has(name));
  const failedTheorems = theorems.filter((t) => !t.ok);
  const passedCount = theorems.filter((t) => t.ok).length;

  let error = null;
  if (res.spawnError) {
    error = res.spawnError;
  } else if (res.exitCode !== 0) {
    error = `z3 exited with code ${res.exitCode}: ${(res.stderr || res.stdout).trim()}`;
  } else if (theorems.length === 0) {
    error = 'No THEOREM_* results parsed from z3 output.';
  } else if (missingExpected.length > 0) {
    error = `Missing expected Z3 theorem(s): ${missingExpected.join(', ')}`;
  } else if (failedTheorems.length > 0) {
    error = `Failed Z3 theorem(s): ${failedTheorems.map((t) => `${t.name}=${t.verdict}`).join(', ')}`;
  }

  return {
    ok: error === null,
    file: relPath,
    version,
    durationMs: res.durationMs,
    theorems,
    passedCount,
    totalCount: theorems.length,
    error,
  };
}

/**
 * Ensures `.cache/formal/tla2tools.jar` exists, downloading it only when `AUTO_DOWNLOAD_TLA=1`.
 */
async function ensureTlaJar() {
  if (existsSync(TLA_JAR_PATH)) {
    return { ok: true, downloaded: false, error: null };
  }

  if (process.env.AUTO_DOWNLOAD_TLA !== '1') {
    return {
      ok: false,
      downloaded: false,
      error: [
        `Missing ${relative(REPO_ROOT, TLA_JAR_PATH)}.`,
        `Re-run with AUTO_DOWNLOAD_TLA=1 node scripts/factory/run-formal.mjs`,
        `or download manually:`,
        `  mkdir -p .cache/formal && curl -fsSL ${TLA_DOWNLOAD_URL} -o .cache/formal/tla2tools.jar`,
      ].join('\n'),
    };
  }

  try {
    await mkdir(dirname(TLA_JAR_PATH), { recursive: true });
    const response = await fetch(TLA_DOWNLOAD_URL, { redirect: 'follow' });
    if (!response.ok) {
      return {
        ok: false,
        downloaded: false,
        error: `Failed to download tla2tools.jar (HTTP ${response.status} from ${TLA_DOWNLOAD_URL}).`,
      };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const partialPath = `${TLA_JAR_PATH}.partial`;
    await writeFile(partialPath, bytes);
    await rename(partialPath, TLA_JAR_PATH);
    return { ok: true, downloaded: true, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      downloaded: false,
      error: `Failed to download tla2tools.jar: ${message}`,
    };
  }
}

function parseIntComma(raw) {
  return Number.parseInt(raw.replace(/,/g, ''), 10);
}

/**
 * Extracts TLC summary metrics and error diagnostics from combined TLC output.
 */
function parseTlcOutput(output) {
  const versionMatch = output.match(/TLC2 Version ([^\s]+)/);
  const completedNoError = /Model checking completed\. No error has been found\./.test(output);

  // Match the final summary line (take the last match across progress/summary lines)
  const stateMatches = [
    ...output.matchAll(
      /(\d[\d,]*)\s+states generated,\s+(\d[\d,]*)\s+distinct states found,\s+(\d[\d,]*)\s+states left on queue\./g,
    ),
  ];
  const lastStats = stateMatches.length > 0 ? stateMatches[stateMatches.length - 1] : null;
  const depthMatch = output.match(/The depth of the complete state graph search is (\d+)\./);

  const errorLines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^Error:/.test(line));

  return {
    tlcVersion: versionMatch ? versionMatch[1] : null,
    completedNoError,
    statesGenerated: lastStats ? parseIntComma(lastStats[1]) : 0,
    distinctStates: lastStats ? parseIntComma(lastStats[2]) : 0,
    statesLeftOnQueue: lastStats ? parseIntComma(lastStats[3]) : null,
    searchDepth: depthMatch ? Number.parseInt(depthMatch[1], 10) : null,
    errors: errorLines,
  };
}

/**
 * Runs TLC on a single TLA+ specification using an isolated `/tmp/tlc-states-*` metadir.
 */
function runTlcSpec(spec) {
  const relTla = relative(REPO_ROOT, spec.tla);
  const relCfg = relative(REPO_ROOT, spec.cfg);

  if (!existsSync(spec.tla) || !existsSync(spec.cfg)) {
    return {
      name: spec.name,
      tla: relTla,
      cfg: relCfg,
      ok: false,
      durationMs: 0,
      tlcVersion: null,
      statesGenerated: 0,
      distinctStates: 0,
      statesLeftOnQueue: null,
      searchDepth: null,
      error: `Missing TLA+ spec or config: ${relTla} / ${relCfg}`,
    };
  }

  const metaDir = mkdtempSync(join(tmpdir(), 'tlc-states-'));
  try {
    const args = [
      '-XX:+UseParallelGC',
      '-cp',
      TLA_JAR_PATH,
      'tlc2.TLC',
      '-metadir',
      metaDir,
      '-config',
      spec.cfg,
      '-workers',
      'auto',
      '-deadlock',
      spec.tla,
    ];
    const res = runCommand('java', args);
    const combined = `${res.stdout}\n${res.stderr}`;
    const parsed = parseTlcOutput(combined);

    let error = null;
    if (res.spawnError) {
      error = `${res.spawnError}. Install OpenJDK 17+ and retry.`;
    } else if (res.exitCode !== 0) {
      error =
        parsed.errors.length > 0
          ? parsed.errors.join(' | ')
          : `TLC exited with code ${res.exitCode}`;
    } else if (!parsed.completedNoError) {
      error =
        parsed.errors.length > 0
          ? parsed.errors.join(' | ')
          : 'TLC did not report "Model checking completed. No error has been found."';
    } else if (parsed.distinctStates <= 0) {
      error = 'TLC reported 0 distinct states checked.';
    } else if (parsed.statesLeftOnQueue !== 0) {
      error = `TLC finished with ${parsed.statesLeftOnQueue} states left on queue.`;
    }

    return {
      name: spec.name,
      tla: relTla,
      cfg: relCfg,
      ok: error === null,
      durationMs: res.durationMs,
      tlcVersion: parsed.tlcVersion,
      statesGenerated: parsed.statesGenerated,
      distinctStates: parsed.distinctStates,
      statesLeftOnQueue: parsed.statesLeftOnQueue,
      searchDepth: parsed.searchDepth,
      error,
    };
  } finally {
    rmSync(metaDir, { recursive: true, force: true });
  }
}

async function runTlcSuite() {
  const relJar = relative(REPO_ROOT, TLA_JAR_PATH);
  const jarStatus = await ensureTlaJar();
  if (!jarStatus.ok) {
    return {
      ok: false,
      jarPath: relJar,
      downloaded: false,
      specs: [],
      error: jarStatus.error,
    };
  }

  const specs = TLA_SPECS.map((spec) => runTlcSpec(spec));
  const failed = specs.filter((s) => !s.ok);

  return {
    ok: failed.length === 0,
    jarPath: relJar,
    downloaded: jarStatus.downloaded,
    specs,
    error: failed.length > 0 ? failed.map((s) => `${s.name}: ${s.error}`).join('; ') : null,
  };
}

function formatHumanReport(report) {
  const lines = [];
  lines.push('=== Elephant Formal Verification Suite (Layer 4: Z3 SMT-LIB2 + TLA+ TLC) ===');
  lines.push('');

  lines.push(`[Z3 SMT-LIB2] ${report.z3.file} (${report.z3.version ?? 'unavailable'})`);
  for (const theorem of report.z3.theorems) {
    const tag = theorem.ok ? 'PASS' : 'FAIL';
    lines.push(`  [${tag}] ${theorem.name} -> ${theorem.verdict}`);
  }
  if (report.z3.error) {
    lines.push(`  [ERROR] ${report.z3.error}`);
  }
  lines.push(
    `  Summary: ${report.z3.passedCount}/${report.z3.totalCount} theorems proved unsat (${report.z3.durationMs}ms)`,
  );
  lines.push('');

  lines.push(`[TLA+ TLC] ${report.tlc.jarPath}`);
  if (report.tlc.specs.length === 0 && report.tlc.error) {
    lines.push(`  [ERROR] ${report.tlc.error}`);
  }
  for (const spec of report.tlc.specs) {
    const tag = spec.ok ? 'PASS' : 'FAIL';
    const depthLabel = spec.searchDepth !== null ? `, depth ${spec.searchDepth}` : '';
    lines.push(
      `  [${tag}] ${spec.name} (${spec.tla}): ${spec.statesGenerated.toLocaleString()} states generated, ${spec.distinctStates.toLocaleString()} distinct states${depthLabel} (${spec.durationMs}ms)`,
    );
    if (spec.error) {
      lines.push(`         Error: ${spec.error}`);
    }
  }
  lines.push('');
  lines.push(
    `Overall: ${report.ok ? 'PASS' : 'FAIL'} (${report.durationMs}ms total)`,
  );
  return lines.join('\n');
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const jsonMode = args.has('--json');
  const startedAt = Date.now();

  const z3 = runZ3Suite();
  const tlc = await runTlcSuite();

  const report = {
    ok: z3.ok && tlc.ok,
    durationMs: Date.now() - startedAt,
    z3,
    tlc,
  };

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanReport(report)}\n`);
  }

  process.exit(report.ok ? 0 : 1);
}

await main();
