#!/usr/bin/env node
/**
 * Frontend bundle secret, server-env, and local-AI probe scanner.
 *
 * Recursively scans all `.js`, `.mjs`, `.css`, and `.html` files under `apps/web/dist`
 * (or a custom directory passed via `--dir=<path>`) and fails with exit code 1 if any
 * real secret pattern, server-only environment variable name, or local AI probe URL leaks
 * into the built browser assets.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../..');
const DEFAULT_DIST_DIR = join(REPO_ROOT, 'apps/web/dist');

const SCANNED_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.html']);
const MAX_FINDINGS_PER_RULE_PER_FILE = 10;

const SCAN_RULES = [
  // Real secret and credential patterns
  {
    id: 'secret:openai_key',
    category: 'secret',
    redact: true,
    pattern: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'secret:anthropic_api_key',
    category: 'secret',
    redact: true,
    pattern: /\bsk-ant-api[A-Za-z0-9_-]{12,}\b/g,
  },
  {
    id: 'secret:stripe_live_key',
    category: 'secret',
    redact: true,
    pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/g,
  },
  {
    id: 'secret:google_api_key',
    category: 'secret',
    redact: true,
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    id: 'secret:github_token',
    category: 'secret',
    redact: true,
    pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: 'secret:slack_token',
    category: 'secret',
    redact: true,
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/g,
  },
  {
    id: 'secret:elephant_bridge_token',
    category: 'secret',
    redact: true,
    pattern: /\belbr_[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'secret:elephant_mcp_token',
    category: 'secret',
    redact: true,
    pattern: /\belmcp_(?:(?:pat|rt)_)?[A-Za-z0-9_-]{16,}\b/g,
  },
  {
    id: 'secret:elephant_passcode',
    category: 'secret',
    redact: true,
    pattern: /elephant-[A-Z0-9]{5}-[A-Z0-9]{5}/g,
  },
  {
    id: 'secret:private_key_pem',
    category: 'secret',
    redact: true,
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  },
  {
    id: 'secret:aws_access_key',
    category: 'secret',
    redact: true,
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    id: 'secret:monid_api_key',
    category: 'secret',
    redact: true,
    pattern: /\bmonid_(?:live|test)_[A-Za-z0-9_-]{12,}\b/g,
  },

  // Server-only environment variable names
  {
    id: 'server_env:MONID_API_KEY',
    category: 'server_env',
    redact: false,
    pattern: /\bMONID_API_KEY\b/g,
  },
  {
    id: 'server_env:MEDIA_SECRET',
    category: 'server_env',
    redact: false,
    pattern: /\bMEDIA_SECRET\b/g,
  },
  {
    id: 'server_env:SHARE_LINK_KEY',
    category: 'server_env',
    redact: false,
    pattern: /\bSHARE_LINK_KEY\b/g,
  },
  {
    id: 'server_env:OTP_PEPPER',
    category: 'server_env',
    redact: false,
    pattern: /\bOTP_PEPPER\b/g,
  },
  {
    id: 'server_env:GTM_EDGE_HMAC_SECRET',
    category: 'server_env',
    redact: false,
    pattern: /\bGTM_EDGE_HMAC_SECRET\b/g,
  },
  {
    id: 'server_env:PRIVATE_PASSCODE',
    category: 'server_env',
    redact: false,
    pattern: /\bPRIVATE_PASSCODE\b/g,
  },
  {
    id: 'server_env:SUPABASE_SERVICE_ROLE',
    category: 'server_env',
    redact: false,
    pattern: /\bSUPABASE_SERVICE_ROLE\b/g,
  },

  // Local AI probe URLs that must never ship inside production browser bundles
  {
    id: 'local_ai_probe:localhost_1234',
    category: 'local_ai_probe',
    redact: false,
    pattern: /localhost:1234/gi,
  },
  {
    id: 'local_ai_probe:loopback_1234',
    category: 'local_ai_probe',
    redact: false,
    pattern: /127\.0\.0\.1:1234/g,
  },
];

function collectFiles(rootDir) {
  const files = [];
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (SCANNED_EXTENSIONS.has(ext)) {
          files.push(fullPath);
        }
      }
    }
  };
  walk(rootDir);
  return files;
}

function buildLineStarts(content) {
  const starts = [0];
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 0x0a) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function locateOffset(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIndex = Math.max(0, hi);
  return {
    line: lineIndex + 1,
    column: offset - lineStarts[lineIndex] + 1,
  };
}

function formatSnippet(matchedText, redact) {
  if (!redact) return matchedText;
  if (matchedText.length <= 10) return '[REDACTED]';
  return `${matchedText.slice(0, 5)}...${matchedText.slice(-3)} (len=${matchedText.length})`;
}

export function scanBundleDirectory(targetDir = DEFAULT_DIST_DIR) {
  const resolvedDir = resolve(targetDir);
  if (!existsSync(resolvedDir) || !statSync(resolvedDir).isDirectory()) {
    return {
      ok: false,
      dir: resolvedDir,
      error: `Bundle directory does not exist: ${resolvedDir}`,
      filesScanned: 0,
      bytesScanned: 0,
      totalMatches: 0,
      findings: [],
    };
  }

  const files = collectFiles(resolvedDir);
  let bytesScanned = 0;
  let totalMatches = 0;
  const findings = [];

  for (const filePath of files) {
    const raw = readFileSync(filePath);
    bytesScanned += raw.byteLength;
    const content = raw.toString('utf8');
    const relPath = relative(REPO_ROOT, filePath) || filePath;
    let lineStarts = null;

    for (const rule of SCAN_RULES) {
      const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
      let ruleMatches = 0;
      let match;
      while ((match = regex.exec(content)) !== null) {
        totalMatches += 1;
        ruleMatches += 1;
        if (ruleMatches <= MAX_FINDINGS_PER_RULE_PER_FILE) {
          if (!lineStarts) lineStarts = buildLineStarts(content);
          const pos = locateOffset(lineStarts, match.index);
          findings.push({
            file: relPath,
            line: pos.line,
            column: pos.column,
            ruleId: rule.id,
            category: rule.category,
            preview: formatSnippet(match[0], rule.redact),
          });
        }
        if (match[0].length === 0) {
          regex.lastIndex += 1;
        }
      }
    }
  }

  const ok = files.length > 0 && totalMatches === 0;
  return {
    ok,
    dir: resolvedDir,
    error: files.length === 0 ? `No scannable bundle files found under ${resolvedDir}` : null,
    filesScanned: files.length,
    bytesScanned,
    totalMatches,
    findings,
  };
}

function parseCliArgs(argv) {
  let dir = DEFAULT_DIST_DIR;
  let json = false;
  for (const arg of argv) {
    if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
    } else if (arg === '--json') {
      json = true;
    }
  }
  return { dir, json };
}

function runCli() {
  const { dir, json } = parseCliArgs(process.argv.slice(2));
  const report = scanBundleDirectory(dir);

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
    return;
  }

  console.log(
    `[bundle-secret-scan] Scanned ${report.filesScanned} files (${report.bytesScanned} bytes) in ${report.dir}`,
  );

  if (report.error) {
    console.error(`[bundle-secret-scan] FAIL: ${report.error}`);
    process.exitCode = 1;
    return;
  }

  if (report.findings.length > 0) {
    const affectedFiles = new Set(report.findings.map((f) => f.file)).size;
    for (const finding of report.findings) {
      console.error(
        `  [LEAK] ${finding.file}:${finding.line}:${finding.column} (${finding.ruleId}): ${finding.preview}`,
      );
    }
    console.error(
      `[bundle-secret-scan] FAIL: ${report.totalMatches} prohibited match(es) across ${affectedFiles} file(s).`,
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    '[bundle-secret-scan] PASS: 0 secret patterns, server-only env names, or local AI probe URLs found.',
  );
  process.exitCode = 0;
}

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli();
}
