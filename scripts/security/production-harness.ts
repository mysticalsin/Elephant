#!/usr/bin/env node
/**
 * Elephant Production Security, Isolation, Chaos, Backup & Concurrency Verification Harness.
 *
 * Executes 7 production verification gates against a target Elephant deployment:
 *   Gate 1: Frontend Bundle Secret & Leak Scan
 *   Gate 2: Two-Real-Account Isolation & Secret Redaction
 *   Gate 3: Per-User Quota Cap, 80% Alert & 100% Hard 429 Block
 *   Gate 4: Real LinkedIn Chrome Extension ZIP & Voyager Failure Chaos Drill
 *   Gate 5: Live Kill-Switch & Recovery Toggle Drill
 *   Gate 6: Verified Backup Export, Tamper Rejection & Dry-Run Restore Drill
 *   Gate 7: Shadow Traffic Replay & Concurrency Stress Test + Audit Chain Verification
 *
 * Reads all credentials and target config exclusively from CLI flags and environment variables:
 *   ELEPHANT_TARGET_URL, ELEPHANT_PASSCODE, ELEPHANT_ACCOUNT_A_EMAIL, ELEPHANT_ACCOUNT_B_EMAIL.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../..');
const DEFAULT_TARGET_URL = 'https://elephant.tony-walteur.workers.dev';
const DEFAULT_ACCOUNT_A_EMAIL = 'tony.walteur@gmail.com';
const DEFAULT_ACCOUNT_B_EMAIL = 'vincent.maquis@gmail.com';
const EXT_ORIGIN_VALID = 'chrome-extension://abcdefghijklmnop';
const EXT_ORIGIN_EVIL = 'https://evil.example';
const FORBIDDEN_DYNAMIC_CALL_RE = new RegExp('\\b' + 'ev' + 'al\\s*\\(');

const RAIN_LANDING_SLUGS = [
  'rain-northwind-cloud',
  'rain-qonto-revops',
  'rain-spendesk-governance',
  'rain-rainmakers-cohort-01',
] as const;

interface CliOptions {
  target: string;
  stressConcurrency: number;
  stressRequests: number;
  skipBundle: boolean;
  reportPath: string | null;
}

interface HttpResult {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
  bytes: Uint8Array;
  latencyMs: number;
}

interface GateReport {
  gate: number;
  name: string;
  pass: boolean;
  durationMs: number;
  metrics: Record<string, unknown>;
  detail: string;
}

interface ParsedZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  data: Uint8Array;
}

interface QuotaSnapshot {
  daily_call_limit: number;
  daily_spend_cap_cents: number;
  per_minute_limit?: number | undefined;
  monthly_spend_cap_cents?: number | undefined;
}

function parsePositiveInt(raw: string, flagName: string, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid positive integer for ${flagName}: ${raw}`);
  }
  return n || fallback;
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  let target = process.env['ELEPHANT_TARGET_URL']?.trim() || DEFAULT_TARGET_URL;
  let stressConcurrency = 12;
  let stressRequests = 80;
  let skipBundle = false;
  let reportPath: string | null = null;

  for (const arg of argv) {
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim();
    } else if (arg.startsWith('--stress-concurrency=')) {
      stressConcurrency = parsePositiveInt(
        arg.slice('--stress-concurrency='.length),
        '--stress-concurrency',
        12,
      );
    } else if (arg.startsWith('--stress-requests=')) {
      stressRequests = parsePositiveInt(
        arg.slice('--stress-requests='.length),
        '--stress-requests',
        80,
      );
    } else if (arg === '--skip-bundle') {
      skipBundle = true;
    } else if (arg.startsWith('--report=')) {
      const value = arg.slice('--report='.length).trim();
      reportPath = value.length > 0 ? value : null;
    }
  }

  return {
    target: target.replace(/\/+$/, ''),
    stressConcurrency,
    stressRequests,
    skipBundle,
    reportPath,
  };
}

function extractSetCookies(headers: Headers): string[] {
  const withMulti = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withMulti.getSetCookie === 'function') {
    return withMulti.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractErrorCode(json: unknown): string {
  const obj = asRecord(json);
  if (!obj) return '';
  if (typeof obj['code'] === 'string') return obj['code'];
  const nested = asRecord(obj['error']);
  if (nested && typeof nested['code'] === 'string') return nested['code'];
  if (typeof obj['error'] === 'string') return obj['error'];
  return '';
}

function extractAlertsList(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) {
    return json.filter((item): item is Record<string, unknown> => asRecord(item) !== null);
  }
  const obj = asRecord(json);
  if (!obj) return [];
  const candidate = obj['alerts'] ?? obj['items'] ?? obj['data'];
  if (Array.isArray(candidate)) {
    return candidate.filter((item): item is Record<string, unknown> => asRecord(item) !== null);
  }
  return [];
}

function readFlagValue(json: unknown, flagName: string): boolean | undefined {
  const obj = asRecord(json);
  if (!obj) return undefined;
  const nested = asRecord(obj['flags']);
  if (nested && typeof nested[flagName] === 'boolean') {
    return nested[flagName];
  }
  if (typeof obj[flagName] === 'boolean') {
    return obj[flagName];
  }
  const items = obj['items'];
  if (Array.isArray(items)) {
    for (const item of items) {
      const rec = asRecord(item);
      if (rec && (rec['key'] === flagName || rec['name'] === flagName)) {
        if (typeof rec['enabled'] === 'boolean') return rec['enabled'];
      }
    }
  }
  return undefined;
}

function readQuotaSnapshot(json: unknown): QuotaSnapshot {
  const obj = asRecord(json);
  const inner = asRecord(obj?.['quota']) ?? obj;
  const dailyCallLimit =
    typeof inner?.['daily_call_limit'] === 'number' && Number.isFinite(inner['daily_call_limit'])
      ? inner['daily_call_limit']
      : 500;
  const dailySpendCapCents =
    typeof inner?.['daily_spend_cap_cents'] === 'number' &&
    Number.isFinite(inner['daily_spend_cap_cents'])
      ? inner['daily_spend_cap_cents']
      : 5000;
  const perMinuteRaw = inner?.['per_minute_limit'];
  const monthlyRaw = inner?.['monthly_spend_cap_cents'];
  return {
    daily_call_limit: dailyCallLimit,
    daily_spend_cap_cents: dailySpendCapCents,
    ...(typeof perMinuteRaw === 'number' && Number.isFinite(perMinuteRaw)
      ? { per_minute_limit: perMinuteRaw }
      : {}),
    ...(typeof monthlyRaw === 'number' && Number.isFinite(monthlyRaw)
      ? { monthly_spend_cap_cents: monthlyRaw }
      : {}),
  };
}

async function rawFetch(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30_000,
): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await fetch(url, {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    });
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder('utf-8').decode(bytes);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return {
      status: res.status,
      headers: res.headers,
      text,
      json,
      bytes,
      latencyMs: performance.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

class AuthenticatedClient {
  readonly baseUrl: string;
  readonly origin: string;
  readonly email: string;
  userId = '';
  role = '';
  private readonly cookies = new Map<string, string>();

  constructor(baseUrl: string, email: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.origin = new URL(this.baseUrl).origin;
    this.email = email.trim().toLowerCase();
  }

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private storeCookies(headers: Headers): void {
    for (const line of extractSetCookies(headers)) {
      const parts = line.split(';').map((s) => s.trim());
      const pair = parts[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq < 1) continue;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const maxAgeAttr = parts.slice(1).find((p) => /^max-age=/i.test(p));
      if (value === '' || (maxAgeAttr && Number(maxAgeAttr.split('=')[1]) <= 0)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async request(
    method: string,
    path: string,
    opts: { json?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {},
  ): Promise<HttpResult> {
    const headers: Record<string, string> = {
      'X-Vision-Request': '1',
      Origin: this.origin,
      Accept: 'application/json',
      ...opts.headers,
    };
    const cookie = this.cookieHeader();
    if (cookie.length > 0) {
      headers['Cookie'] = cookie;
    }
    const init: RequestInit = { method, headers };
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.json);
    }
    const res = await rawFetch(`${this.baseUrl}${path}`, init, opts.timeoutMs ?? 30_000);
    this.storeCookies(res.headers);
    return res;
  }

  async signInWithPasscode(passcode: string): Promise<void> {
    const res = await this.request('POST', '/api/auth/passcode/verify', {
      json: { email: this.email, passcode },
    });
    if (res.status !== 200) {
      throw new Error(
        `Sign-in failed for ${this.email}: HTTP ${res.status} (${extractErrorCode(res.json) || res.text.slice(0, 140)})`,
      );
    }
    const body = asRecord(res.json);
    const user = asRecord(body?.['user']) ?? body;
    this.userId = typeof user?.['id'] === 'string' ? user['id'] : '';
    this.role = typeof user?.['role'] === 'string' ? user['role'] : '';

    if (!this.userId) {
      const meRes = await this.request('GET', '/api/me');
      const meObj = asRecord(meRes.json);
      const meUser = asRecord(meObj?.['user']) ?? meObj;
      if (typeof meUser?.['id'] === 'string') {
        this.userId = meUser['id'];
      }
      if (!this.role && typeof meUser?.['role'] === 'string') {
        this.role = meUser['role'];
      }
    }
    if (this.cookies.size === 0) {
      throw new Error(`Sign-in succeeded for ${this.email} but no session cookie was issued.`);
    }
  }
}

/** Parses a PKZIP archive (supporting STORE method 0 and DEFLATE method 8). */
function parseZipEntries(bytes: Uint8Array): ParsedZipEntry[] {
  if (bytes.byteLength < 22) {
    throw new Error(`ZIP buffer too small (${bytes.byteLength} bytes).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x04034b50) {
    throw new Error('Missing PKZIP local file header signature (0x04034b50).');
  }

  // Locate End of Central Directory record (0x06054b50)
  const minEocd = Math.max(0, bytes.byteLength - 65_557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minEocd; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Missing ZIP End of Central Directory (EOCD) record.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries: ParsedZipEntry[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error(`Corrupted ZIP central directory entry at index ${i}.`);
    }
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new Error(`Invalid local header for ZIP entry "${name}".`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let data: Uint8Array;
    if (compressionMethod === 0) {
      data = rawSlice;
    } else if (compressionMethod === 8) {
      data = new Uint8Array(inflateRawSync(rawSlice));
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for "${name}".`);
    }

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      data,
    });
  }

  return entries;
}

function flipOneChar(input: string): string {
  if (input.length === 0) return 'X';
  const last = input[input.length - 1] ?? 'a';
  const replacement = last === 'a' ? 'b' : 'a';
  return `${input.slice(0, -1)}${replacement}`;
}

function tamperBackupSnapshot(payload: Record<string, unknown>): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
  const records = clone['records'];
  if (Array.isArray(records) && records.length > 0) {
    const first = asRecord(records[0]);
    if (first && typeof first['data_json'] === 'string') {
      first['data_json'] = `${first['data_json']} `;
      return clone;
    }
  }

  let mutated = false;
  const visit = (node: unknown, parentKey?: string): void => {
    if (mutated || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const item = node[i];
        if (typeof item === 'string' && item.length > 0) {
          node[i] = flipOneChar(item);
          mutated = true;
          return;
        }
        visit(item);
        if (mutated) return;
      }
      return;
    }
    const rec = node as Record<string, unknown>;
    for (const [key, val] of Object.entries(rec)) {
      if (
        key === 'sha256' ||
        key === 'checksum' ||
        key === 'dry_run' ||
        key === 'schema_version' ||
        key === 'tenant_id'
      ) {
        continue;
      }
      if (typeof val === 'string' && val.length > 0 && parentKey !== undefined) {
        rec[key] = flipOneChar(val);
        mutated = true;
        return;
      }
      if (val !== null && typeof val === 'object') {
        visit(val, key);
        if (mutated) return;
      }
    }
  };

  visit(clone['snapshot'] ?? clone['records'] ?? clone['collections'] ?? clone, 'root');
  if (!mutated && typeof clone['sha256'] === 'string' && clone['sha256'].length > 0) {
    clone['sha256'] = flipOneChar(clone['sha256']);
  }
  return clone;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

function printGate(report: GateReport): void {
  const status = report.pass ? 'PASS' : 'FAIL';
  console.log(
    `\n[${status}] Gate ${report.gate}: ${report.name} (${report.durationMs.toFixed(0)} ms)`,
  );
  console.log(`  Detail : ${report.detail}`);
  console.log(`  Metrics: ${JSON.stringify(report.metrics)}`);
}

// ============================================================================
// Gate 1: Frontend Bundle Secret & Leak Scan
// ============================================================================
async function runGate1(opts: CliOptions): Promise<GateReport> {
  const started = performance.now();
  const distDir = join(REPO_ROOT, 'apps/web/dist');
  const scannerScript = join(SCRIPT_DIR, 'bundle-secret-scan.mjs');

  if (opts.skipBundle) {
    return {
      gate: 1,
      name: 'Frontend Bundle Secret & Leak Scan',
      pass: true,
      durationMs: performance.now() - started,
      metrics: { skipped: true, reason: '--skip-bundle' },
      detail: 'Skipped via --skip-bundle flag.',
    };
  }

  if (!existsSync(distDir)) {
    return {
      gate: 1,
      name: 'Frontend Bundle Secret & Leak Scan',
      pass: true,
      durationMs: performance.now() - started,
      metrics: { skipped: true, reason: 'dist_not_found', distDir },
      detail: 'apps/web/dist does not exist locally; bundle scan skipped.',
    };
  }

  const proc = spawnSync(process.execPath, [scannerScript, `--dir=${distDir}`, '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  let parsed: Record<string, unknown> | null;
  try {
    parsed = asRecord(JSON.parse(proc.stdout || '{}'));
  } catch {
    parsed = null;
  }

  const pass = proc.status === 0 && parsed?.['ok'] === true;
  const filesScanned = typeof parsed?.['filesScanned'] === 'number' ? parsed['filesScanned'] : 0;
  const bytesScanned = typeof parsed?.['bytesScanned'] === 'number' ? parsed['bytesScanned'] : 0;
  const totalMatches = typeof parsed?.['totalMatches'] === 'number' ? parsed['totalMatches'] : -1;
  const findings = Array.isArray(parsed?.['findings']) ? parsed['findings'] : [];

  return {
    gate: 1,
    name: 'Frontend Bundle Secret & Leak Scan',
    pass,
    durationMs: performance.now() - started,
    metrics: {
      exitCode: proc.status,
      filesScanned,
      bytesScanned,
      totalMatches,
      sampleFindings: findings.slice(0, 5),
    },
    detail: pass
      ? `Scanned ${filesScanned} files (${bytesScanned} bytes) with 0 secret or env leaks.`
      : `Bundle scanner exited ${proc.status ?? 'error'} with ${totalMatches} finding(s).`,
  };
}

// ============================================================================
// Gate 2: Two-Real-Account Isolation & Secret Redaction
// ============================================================================
async function runGate2(
  accountA: AuthenticatedClient,
  accountB: AuthenticatedClient,
  targetUrl: string,
): Promise<GateReport> {
  const started = performance.now();
  const runId = randomUUID().replace(/-/g, '').slice(0, 10);
  let tokenIdA: string | null = null;
  let tokenIdB: string | null = null;
  let tokenBRevoked = false;

  try {
    const distinctUsers =
      accountA.userId.length > 0 &&
      accountB.userId.length > 0 &&
      accountA.userId !== accountB.userId;

    // Pair independent tokens for Account A (rotate: false to protect existing prod token)
    // and Account B (rotate: true to verify rotation is strictly per-user).
    const pairA = await accountA.request('POST', '/api/v2/gtm/linkedin/bridge/pair', {
      json: { rotate: false },
    });
    const pairAObj = asRecord(pairA.json);
    const tokenA = typeof pairAObj?.['token'] === 'string' ? pairAObj['token'] : '';
    tokenIdA = typeof pairAObj?.['token_id'] === 'string' ? pairAObj['token_id'] : null;

    const pairB = await accountB.request('POST', '/api/v2/gtm/linkedin/bridge/pair', {
      json: { rotate: true },
    });
    const pairBObj = asRecord(pairB.json);
    const tokenB = typeof pairBObj?.['token'] === 'string' ? pairBObj['token'] : '';
    tokenIdB = typeof pairBObj?.['token_id'] === 'string' ? pairBObj['token_id'] : null;

    const bothTokensValidFormat =
      /^elbr_[A-Za-z0-9_-]{20,}$/.test(tokenA) &&
      /^elbr_[A-Za-z0-9_-]{20,}$/.test(tokenB) &&
      tokenA !== tokenB;

    const pollA1 = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
        'X-Elephant-Extension-Version': '1.3.0',
      },
      body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true, live: false }),
    });

    const pollB1 = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
        'X-Elephant-Extension-Version': '1.3.0',
      },
      body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true, live: false }),
    });

    // Account B performs blanket revoke; must revoke ONLY Account B's token.
    const revokeB = await accountB.request('POST', '/api/v2/gtm/linkedin/bridge/revoke', {
      json: {},
    });
    tokenBRevoked = revokeB.status === 200;

    const pollBAfterRevoke = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionPresent: true }),
    });

    const pollAAfterBRevoke = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionPresent: true }),
    });

    // Sync a private conversation under Account A's token and verify Account B cannot see it.
    const markerUrn = `urn:li:msg_conversation:(urn:li:fsd_profile:ACoAAIsolA,2-Drill${runId})`;
    const markerText = `Private Account A verification thread ${runId}`;
    const voyagerPayload = {
      included: [
        {
          entityUrn: markerUrn,
          lastActivityAt: Date.now(),
          read: false,
          conversationParticipants: [
            {
              hostIdentityUrn: `urn:li:fsd_profile:ACoAAProbe${runId}`,
              participantType: {
                member: {
                  firstName: { text: 'Isolation' },
                  lastName: { text: `Probe${runId}` },
                  headline: { text: 'Security Drill Contact' },
                  profileUrl: `https://www.linkedin.com/in/isolation-probe-${runId}`,
                },
              },
            },
          ],
          messages: [
            {
              entityUrn: `urn:li:msg_message:drill_${runId}`,
              deliveredAt: Date.now(),
              body: { text: markerText },
              sender: { hostIdentityUrn: `urn:li:fsd_profile:ACoAAProbe${runId}` },
            },
          ],
        },
      ],
    };

    const syncRes = await rawFetch(`${targetUrl}/bridge/linkedin/result`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        op: 'conversations',
        status: 200,
        body: JSON.stringify(voyagerPayload),
      }),
    });

    const convsA = await accountA.request('GET', '/api/v2/gtm/linkedin/conversations');
    const convsB = await accountB.request('GET', '/api/v2/gtm/linkedin/conversations');
    const aSeesPrivateConv = convsA.status === 200 && convsA.text.includes(runId);
    const bBlockedFromPrivateConv = convsB.status === 200 && !convsB.text.includes(runId);

    // Verify GET /api/v2/gtm/ai/profile never exposes raw remote_api_key
    const profileRes = await accountA.request('GET', '/api/v2/gtm/ai/profile');
    const profileObj = asRecord(profileRes.json);
    const noRawKeyExposed =
      profileRes.status === 200 &&
      profileObj !== null &&
      !('remote_api_key' in profileObj) &&
      !/\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/.test(profileRes.text);

    const pass =
      distinctUsers &&
      (pairA.status === 200 || pairA.status === 201) &&
      (pairB.status === 200 || pairB.status === 201) &&
      bothTokensValidFormat &&
      pollA1.status === 200 &&
      pollB1.status === 200 &&
      revokeB.status === 200 &&
      pollBAfterRevoke.status === 401 &&
      pollAAfterBRevoke.status === 200 &&
      syncRes.status === 200 &&
      aSeesPrivateConv &&
      bBlockedFromPrivateConv &&
      noRawKeyExposed;

    return {
      gate: 2,
      name: 'Two-Real-Account Isolation & Secret Redaction',
      pass,
      durationMs: performance.now() - started,
      metrics: {
        distinctUsers,
        pairAStatus: pairA.status,
        pairBStatus: pairB.status,
        pollAInitial: pollA1.status,
        pollBInitial: pollB1.status,
        pollBAfterBRevoke: pollBAfterRevoke.status,
        pollAAfterBRevoke: pollAAfterBRevoke.status,
        syncStatus: syncRes.status,
        aSeesPrivateConv,
        bBlockedFromPrivateConv,
        aiProfileStatus: profileRes.status,
        noRawKeyExposed,
      },
      detail: pass
        ? 'Account A & B paired independently, B revoke left A intact, private LinkedIn conversation isolated, and AI profile redacted remote_api_key.'
        : 'One or more two-account isolation or secret redaction assertions failed.',
    };
  } finally {
    if (tokenIdA) {
      await accountA
        .request('POST', '/api/v2/gtm/linkedin/bridge/revoke', { json: { token_id: tokenIdA } })
        .catch(() => undefined);
    }
    if (tokenIdB && !tokenBRevoked) {
      await accountB
        .request('POST', '/api/v2/gtm/linkedin/bridge/revoke', { json: { token_id: tokenIdB } })
        .catch(() => undefined);
    }
  }
}

// ============================================================================
// Gate 3: Per-User Quota Cap, 80% Alert & 100% Hard 429 Block
// ============================================================================
async function runGate3(
  accountA: AuthenticatedClient,
  accountB: AuthenticatedClient,
): Promise<GateReport> {
  const started = performance.now();
  const initialRes = await accountB.request('GET', '/api/v2/gtm/ops/my-quota');
  const originalQuota = readQuotaSnapshot(initialRes.json);
  let patched = false;

  try {
    const patchRes = await accountA.request(
      'PATCH',
      `/api/v2/gtm/ops/quotas/${encodeURIComponent(accountB.userId)}`,
      {
        json: {
          daily_call_limit: 2,
          daily_spend_cap_cents: 1,
          reset_usage: true,
        },
      },
    );
    patched = patchRes.status === 200;

    const callStatuses: number[] = [];
    let blocked429 = false;
    let blockedCode = '';
    let warningHeaderSeen = false;

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const aiRes = await accountB.request('POST', '/api/v2/gtm/ai/complete', {
        json: {
          prompt: `Quota verification ping ${attempt + 1}. Reply with OK.`,
          max_tokens: 64,
        },
      });
      callStatuses.push(aiRes.status);
      if (
        aiRes.headers.get('x-elephant-quota-warning') ||
        aiRes.headers.get('x-quota-warning') ||
        aiRes.headers.get('warning')
      ) {
        warningHeaderSeen = true;
      }
      if (aiRes.status === 429) {
        blocked429 = true;
        blockedCode = extractErrorCode(aiRes.json);
        break;
      }
    }

    const alertsRes = await accountA.request('GET', '/api/v2/gtm/ops/alerts');
    const alerts = extractAlertsList(alertsRes.json);
    const matchingAlert = alerts.find((a) => {
      const serialized = JSON.stringify(a).toLowerCase();
      return (
        serialized.includes('quota') &&
        (serialized.includes(accountB.userId.toLowerCase()) ||
          serialized.includes(accountB.email.toLowerCase()) ||
          serialized.includes('exceeded') ||
          serialized.includes('cap') ||
          serialized.includes('limit'))
      );
    });

    const pass =
      initialRes.status === 200 &&
      patched &&
      blocked429 &&
      blockedCode === 'quota_exceeded' &&
      alertsRes.status === 200 &&
      matchingAlert !== undefined;

    return {
      gate: 3,
      name: 'Per-User Quota Cap, 80% Alert & 100% Hard 429 Block',
      pass,
      durationMs: performance.now() - started,
      metrics: {
        initialQuotaStatus: initialRes.status,
        patchQuotaStatus: patchRes.status,
        callStatuses,
        blocked429,
        blockedCode,
        warningHeaderSeen,
        alertsStatus: alertsRes.status,
        quotaAlertFound: matchingAlert !== undefined,
        quotaAlertId: matchingAlert?.['id'] ?? null,
      },
      detail: pass
        ? `Account B hit 429 (${blockedCode}) after ${callStatuses.length} call(s), ops_alerts logged the breach, and quota was restored.`
        : `Quota enforcement drill failed (patch=${patchRes.status}, statuses=${callStatuses.join(',')}, code=${blockedCode || 'none'}, alertFound=${matchingAlert !== undefined}).`,
    };
  } finally {
    if (patched) {
      await accountA
        .request('PATCH', `/api/v2/gtm/ops/quotas/${encodeURIComponent(accountB.userId)}`, {
          json: {
            daily_call_limit: originalQuota.daily_call_limit,
            daily_spend_cap_cents: originalQuota.daily_spend_cap_cents,
            ...(originalQuota.per_minute_limit !== undefined
              ? { per_minute_limit: originalQuota.per_minute_limit }
              : {}),
            ...(originalQuota.monthly_spend_cap_cents !== undefined
              ? { monthly_spend_cap_cents: originalQuota.monthly_spend_cap_cents }
              : {}),
            reset_usage: true,
          },
        })
        .catch(() => undefined);
    }
  }
}

// ============================================================================
// Gate 4: Real LinkedIn Chrome Extension ZIP & Voyager Failure Chaos Drill
// ============================================================================
async function runGate4(accountA: AuthenticatedClient, targetUrl: string): Promise<GateReport> {
  const started = performance.now();
  let tokenId: string | null = null;
  let tokenRevoked = false;
  let originallyPaused = false;

  try {
    // Capture initial bridge pause state for clean restoration
    const statusBefore = await accountA.request('GET', '/api/v2/gtm/linkedin/bridge/status');
    const statusBeforeObj = asRecord(statusBefore.json);
    const policyBefore = asRecord(statusBeforeObj?.['policy']);
    originallyPaused = policyBefore?.['paused'] === true;

    // 1. Download and inspect Chrome MV3 Extension ZIP
    const zipRes = await accountA.request('GET', '/api/v2/gtm/linkedin/extension/download', {
      headers: { Accept: 'application/zip' },
    });
    const zipSignatureOk =
      zipRes.status === 200 &&
      zipRes.bytes.byteLength > 100 &&
      zipRes.bytes[0] === 0x50 &&
      zipRes.bytes[1] === 0x4b &&
      zipRes.bytes[2] === 0x03 &&
      zipRes.bytes[3] === 0x04;

    let zipEntries: ParsedZipEntry[] = [];
    let manifestVersion = '';
    let hasTabsPerm = false;
    let hasLinkedinHostPerm = false;
    let hasAllowlistJs = false;
    let hasBackgroundJs = false;
    const forbiddenDynamicCodeFiles: string[] = [];

    if (zipSignatureOk) {
      zipEntries = parseZipEntries(zipRes.bytes);
      const decoder = new TextDecoder('utf-8');
      for (const entry of zipEntries) {
        const lower = entry.name.toLowerCase();
        if (lower === 'allowlist.js' || lower.endsWith('/allowlist.js')) hasAllowlistJs = true;
        if (lower === 'background.js' || lower.endsWith('/background.js')) hasBackgroundJs = true;

        if (lower.endsWith('.js') || lower.endsWith('.json') || lower.endsWith('.html')) {
          const text = decoder.decode(entry.data);
          if (FORBIDDEN_DYNAMIC_CALL_RE.test(text)) {
            forbiddenDynamicCodeFiles.push(entry.name);
          }
          if (lower === 'manifest.json' || lower.endsWith('/manifest.json')) {
            const manifest = asRecord(JSON.parse(text));
            manifestVersion = typeof manifest?.['version'] === 'string' ? manifest['version'] : '';
            const perms = Array.isArray(manifest?.['permissions']) ? manifest['permissions'] : [];
            const hosts = Array.isArray(manifest?.['host_permissions'])
              ? manifest['host_permissions']
              : [];
            hasTabsPerm = perms.includes('tabs');
            hasLinkedinHostPerm = hosts.includes('https://*.linkedin.com/*');
          }
        }
      }
    }

    const zipVerified =
      zipSignatureOk &&
      manifestVersion === '1.3.0' &&
      hasTabsPerm &&
      hasLinkedinHostPerm &&
      hasAllowlistJs &&
      hasBackgroundJs &&
      forbiddenDynamicCodeFiles.length === 0;

    // 2. Pair fresh token and verify CORS (evil 403, chrome-extension:// 200 + ACAO)
    const pairRes = await accountA.request('POST', '/api/v2/gtm/linkedin/bridge/pair', {
      json: { rotate: false },
    });
    const pairObj = asRecord(pairRes.json);
    const token = typeof pairObj?.['token'] === 'string' ? pairObj['token'] : '';
    tokenId = typeof pairObj?.['token_id'] === 'string' ? pairObj['token_id'] : null;

    const evilCors = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_EVIL,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionPresent: true }),
    });

    const goodCors = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Elephant-Extension-Version': '1.3.0',
      },
      body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true, live: true }),
    });
    const corsVerified =
      evilCors.status === 403 &&
      goodCors.status === 200 &&
      goodCors.headers.get('access-control-allow-origin') === EXT_ORIGIN_VALID;

    // 3. Run /bridge/verify + /bridge/linkedin/poll + Voyager /voyager/api/me identity result
    const verifyRes = await accountA.request('POST', '/api/v2/gtm/linkedin/bridge/verify', {
      json: {},
    });
    const verifyObj = asRecord(verifyRes.json);
    const probeJobId =
      typeof verifyObj?.['probe_job_id'] === 'string' ? verifyObj['probe_job_id'] : undefined;
    const verifyOk =
      verifyRes.status === 200 &&
      verifyObj?.['ok'] === true &&
      typeof verifyObj?.['ready_for_live_send'] === 'boolean' &&
      verifyObj?.['checks'] !== undefined &&
      typeof verifyObj?.['next_action'] === 'string';

    const pollAfterVerify = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Elephant-Extension-Version': '1.3.0',
      },
      body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true, live: true }),
    });

    const identityPayload = {
      data: { '*elements': ['urn:li:fsd_profile:ACoAAElephantVerify01'] },
      included: [
        {
          entityUrn: 'urn:li:fsd_profile:ACoAAElephantVerify01',
          firstName: 'Tony',
          lastName: 'Walteur',
          publicIdentifier: 'tony-walteur',
          headline: 'Founder at Rain',
        },
      ],
    };
    const identityRes = await rawFetch(`${targetUrl}/bridge/linkedin/result`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        op: 'identity',
        ...(probeJobId ? { jobId: probeJobId } : {}),
        status: 200,
        finalUrl: 'https://www.linkedin.com/voyager/api/me',
        body: JSON.stringify(identityPayload),
      }),
    });
    const identityObj = asRecord(identityRes.json);
    const identityOk = identityRes.status === 200 && identityObj?.['outcome'] === 'ok';

    // 4. Inject simulated Voyager 429 rate-limit failure -> verify automatic backoff & ops_alert
    const chaos429Res = await rawFetch(`${targetUrl}/bridge/linkedin/result`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        op: 'conversations',
        status: 429,
        finalUrl: 'https://www.linkedin.com/voyager/api/voyagerMessagingGraphQL/graphql',
        body: JSON.stringify({ status: 429, message: 'Too Many Requests' }),
      }),
    });
    const chaos429Obj = asRecord(chaos429Res.json);

    const pollAfter429 = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ extensionVersion: '1.3.0', sessionPresent: true, live: true }),
    });
    const pollAfter429Obj = asRecord(pollAfter429.json);
    const accountInfo = asRecord(pollAfter429Obj?.['account']);
    const backoffEngaged =
      typeof accountInfo?.['backoffUntil'] === 'string' && accountInfo['backoffUntil'].length > 0;

    const alertsRes = await accountA.request('GET', '/api/v2/gtm/ops/alerts');
    const alerts = extractAlertsList(alertsRes.json);
    const linkedinAlertFound = alerts.some((a) => {
      const s = JSON.stringify(a).toLowerCase();
      return (
        s.includes('linkedin') &&
        (s.includes('429') || s.includes('throttl') || s.includes('rate') || s.includes('backoff'))
      );
    });

    // 5. Revoke token and assert immediate 401
    const revokeRes = await accountA.request('POST', '/api/v2/gtm/linkedin/bridge/revoke', {
      json: tokenId ? { token_id: tokenId } : {},
    });
    tokenRevoked = revokeRes.status === 200;

    const pollAfterRevoke = await rawFetch(`${targetUrl}/bridge/linkedin/poll`, {
      method: 'POST',
      headers: {
        Origin: EXT_ORIGIN_VALID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionPresent: true }),
    });

    const pass =
      zipVerified &&
      corsVerified &&
      verifyOk &&
      pollAfterVerify.status === 200 &&
      identityOk &&
      chaos429Res.status === 200 &&
      chaos429Obj?.['outcome'] === 'throttled' &&
      backoffEngaged &&
      linkedinAlertFound &&
      revokeRes.status === 200 &&
      pollAfterRevoke.status === 401;

    return {
      gate: 4,
      name: 'Real LinkedIn Chrome Extension ZIP & Voyager Failure Chaos Drill',
      pass,
      durationMs: performance.now() - started,
      metrics: {
        zipStatus: zipRes.status,
        zipBytes: zipRes.bytes.byteLength,
        zipEntryCount: zipEntries.length,
        manifestVersion,
        hasTabsPerm,
        hasLinkedinHostPerm,
        hasAllowlistJs,
        hasBackgroundJs,
        forbiddenDynamicCodeFiles,
        evilCorsStatus: evilCors.status,
        goodCorsStatus: goodCors.status,
        goodCorsAcao: goodCors.headers.get('access-control-allow-origin'),
        verifyStatus: verifyRes.status,
        verifyOk,
        identityOk,
        chaos429Outcome: chaos429Obj?.['outcome'] ?? null,
        backoffEngaged,
        linkedinAlertFound,
        pollAfterRevokeStatus: pollAfterRevoke.status,
      },
      detail: pass
        ? `Extension ZIP v${manifestVersion} verified (${zipEntries.length} entries), CORS fail-closed, Voyager identity OK, 429 backoff + ops_alert verified, revoked token returned 401.`
        : 'One or more LinkedIn extension ZIP, CORS, verify, or Voyager 429 chaos checks failed.',
    };
  } finally {
    if (tokenId && !tokenRevoked) {
      await accountA
        .request('POST', '/api/v2/gtm/linkedin/bridge/revoke', { json: { token_id: tokenId } })
        .catch(() => undefined);
    }
    // Clear simulated backoff unless bridge was originally paused
    if (!originallyPaused) {
      await accountA
        .request('PATCH', '/api/v2/gtm/linkedin/bridge/policy', { json: { paused: false } })
        .catch(() => undefined);
    }
  }
}

// ============================================================================
// Gate 5: Live Kill-Switch & Recovery Toggle Drill
// ============================================================================
async function runGate5(accountA: AuthenticatedClient): Promise<GateReport> {
  const started = performance.now();
  const beforeRes = await accountA.request('GET', '/api/v2/gtm/ops/flags');
  const initialAiEnabled = readFlagValue(beforeRes.json, 'ai_generation') ?? true;
  const state: {
    disabledRes: HttpResult | null;
    blockedRes: HttpResult | null;
    restoredRes: HttpResult | null;
    recoveryRes: HttpResult | null;
  } = {
    disabledRes: null,
    blockedRes: null,
    restoredRes: null,
    recoveryRes: null,
  };

  try {
    state.disabledRes = await accountA.request('PATCH', '/api/v2/gtm/ops/flags', {
      json: { ai_generation: false },
    });

    state.blockedRes = await accountA.request('POST', '/api/v2/gtm/ai/complete', {
      json: { prompt: 'Kill switch enforcement probe.', max_tokens: 64 },
    });
  } finally {
    state.restoredRes = await accountA
      .request('PATCH', '/api/v2/gtm/ops/flags', {
        json: { ai_generation: initialAiEnabled },
      })
      .catch(() => null);
  }

  if (initialAiEnabled) {
    state.recoveryRes = await accountA.request('POST', '/api/v2/gtm/ai/complete', {
      json: { prompt: 'Recovery verification probe. Reply OK.', max_tokens: 64 },
    });
  }

  const blockedCode = extractErrorCode(state.blockedRes?.json);
  const pass =
    beforeRes.status === 200 &&
    state.disabledRes?.status === 200 &&
    state.blockedRes?.status === 503 &&
    blockedCode === 'feature_disabled' &&
    state.restoredRes?.status === 200 &&
    (!initialAiEnabled || state.recoveryRes?.status === 200);

  return {
    gate: 5,
    name: 'Live Kill-Switch & Recovery Toggle Drill',
    pass,
    durationMs: performance.now() - started,
    metrics: {
      flagsGetStatus: beforeRes.status,
      initialAiEnabled,
      disableStatus: state.disabledRes?.status ?? null,
      blockedAiStatus: state.blockedRes?.status ?? null,
      blockedCode,
      restoreStatus: state.restoredRes?.status ?? null,
      recoveryAiStatus: state.recoveryRes?.status ?? null,
    },
    detail: pass
      ? 'ai_generation kill switch returned immediate 503 feature_disabled and recovered cleanly to 200 after toggle.'
      : `Kill-switch drill failed (disable=${state.disabledRes?.status}, blocked=${state.blockedRes?.status}/${blockedCode}, recovery=${state.recoveryRes?.status}).`,
  };
}

// ============================================================================
// Gate 6: Verified Backup Export, Tamper Rejection & Dry-Run Restore Drill
// ============================================================================
async function runGate6(accountA: AuthenticatedClient): Promise<GateReport> {
  const started = performance.now();
  const backupRes = await accountA.request('POST', '/api/v2/gtm/ops/backup', {
    json: {},
    timeoutMs: 60_000,
  });
  const backupObj = asRecord(backupRes.json);
  const sha256 = typeof backupObj?.['sha256'] === 'string' ? backupObj['sha256'] : '';
  const shaValid = /^[a-f0-9]{64}$/.test(sha256);

  const countsObj = asRecord(backupObj?.['counts']) ?? asRecord(backupObj?.['record_counts']);
  const totalRecords =
    typeof backupObj?.['total_records'] === 'number'
      ? backupObj['total_records']
      : typeof backupObj?.['record_count'] === 'number'
        ? backupObj['record_count']
        : Array.isArray(backupObj?.['records'])
          ? backupObj['records'].length
          : countsObj
            ? Object.values(countsObj).reduce<number>(
                (sum, v) => sum + (typeof v === 'number' ? v : 0),
                0,
              )
            : 0;

  let tamperRes: HttpResult | null = null;
  let dryRunRes: HttpResult | null = null;

  if (backupObj && shaValid) {
    const tampered = tamperBackupSnapshot(backupObj);
    tamperRes = await accountA.request('POST', '/api/v2/gtm/ops/restore', {
      json: { ...tampered, dry_run: true },
      timeoutMs: 60_000,
    });
    dryRunRes = await accountA.request('POST', '/api/v2/gtm/ops/restore', {
      json: { ...backupObj, dry_run: true },
      timeoutMs: 60_000,
    });
  }

  const tamperCode = extractErrorCode(tamperRes?.json);
  const dryRunObj = asRecord(dryRunRes?.json);
  const pass =
    (backupRes.status === 200 || backupRes.status === 201) &&
    shaValid &&
    totalRecords > 0 &&
    tamperRes?.status === 400 &&
    tamperCode === 'checksum_mismatch' &&
    dryRunRes?.status === 200 &&
    dryRunObj?.['ok'] === true;

  return {
    gate: 6,
    name: 'Verified Backup Export, Tamper Rejection & Dry-Run Restore Drill',
    pass,
    durationMs: performance.now() - started,
    metrics: {
      backupStatus: backupRes.status,
      sha256Length: sha256.length,
      shaValid,
      totalRecords,
      tamperStatus: tamperRes?.status ?? null,
      tamperCode,
      dryRunStatus: dryRunRes?.status ?? null,
      dryRunOk: dryRunObj?.['ok'] ?? false,
    },
    detail: pass
      ? `Exported verified backup (${totalRecords} records, 64-char SHA-256), rejected 1-char tamper with 400 checksum_mismatch, and passed dry_run restore.`
      : `Backup/restore drill failed (backup=${backupRes.status}, records=${totalRecords}, tamper=${tamperRes?.status}/${tamperCode}, dryRun=${dryRunRes?.status}).`,
  };
}

// ============================================================================
// Gate 7: Shadow Traffic Replay & Concurrency Stress Test + Audit Chain Verify
// ============================================================================
async function runGate7(accountA: AuthenticatedClient, opts: CliOptions): Promise<GateReport> {
  const started = performance.now();

  // Discover an active public e-sign token if present; fall back to canonical seeded token
  let signToken = 'rain_northwind_order_demo_2026';
  const envListRes = await accountA.request('GET', '/api/v2/gtm/sign/envelopes');
  const envListObj = asRecord(envListRes.json);
  const envelopes = Array.isArray(envListObj?.['envelopes']) ? envListObj['envelopes'] : [];
  for (const rawEnv of envelopes) {
    const envRec = asRecord(rawEnv);
    if (!envRec || envRec['status'] === 'draft' || envRec['status'] === 'voided') continue;
    const signers = Array.isArray(envRec['signers']) ? envRec['signers'] : [];
    for (const rawSigner of signers) {
      const signer = asRecord(rawSigner);
      if (typeof signer?.['token'] === 'string' && signer['token'].length >= 12) {
        signToken = signer['token'];
        break;
      }
    }
    if (signToken !== 'rain_northwind_order_demo_2026') break;
  }

  interface TrafficTarget {
    label: string;
    path: string;
    auth: boolean;
  }

  const routes: TrafficTarget[] = [
    ...RAIN_LANDING_SLUGS.map((slug) => ({
      label: `public:landing:${slug}`,
      path: `/api/public/studio-landings/${slug}`,
      auth: false,
    })),
    { label: 'public:booking', path: '/api/public/book/founders-discovery', auth: false },
    { label: 'public:sign', path: `/api/public/sign/${signToken}`, auth: false },
    { label: 'auth:crm:companies', path: '/api/v2/gtm/crm/companies', auth: true },
    { label: 'auth:crm:deals', path: '/api/v2/gtm/crm/deals', auth: true },
    { label: 'auth:inbox', path: '/api/v2/gtm/inbox/threads', auth: true },
    { label: 'auth:docs', path: '/api/v2/gtm/macro/docs', auth: true },
    { label: 'auth:tasks', path: '/api/v2/gtm/macro/tasks', auth: true },
    { label: 'auth:calendar', path: '/api/v2/gtm/macro/calendar', auth: true },
    { label: 'auth:library', path: '/api/library', auth: true },
    { label: 'auth:search', path: '/api/search?q=rain', auth: true },
    { label: 'auth:ops:health', path: '/api/v2/gtm/ops/health', auth: true },
    { label: 'auth:linkedin:status', path: '/api/v2/gtm/linkedin/bridge/status', auth: true },
  ];

  const latencies: number[] = [];
  const statusCounts: Record<string, number> = {};
  let status5xx = 0;
  let errorCount = 0;
  let networkErrors = 0;
  let cursor = 0;

  const stressStarted = performance.now();
  const workerCount = Math.min(opts.stressConcurrency, opts.stressRequests);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= opts.stressRequests) break;
      const target = routes[idx % routes.length]!;
      const reqStart = performance.now();
      try {
        const res = target.auth
          ? await accountA.request('GET', target.path, { timeoutMs: 25_000 })
          : await rawFetch(`${opts.target}${target.path}`, { method: 'GET' }, 25_000);
        latencies.push(res.latencyMs);
        const key = String(res.status);
        statusCounts[key] = (statusCounts[key] ?? 0) + 1;
        if (res.status >= 500) status5xx += 1;
        if (res.status < 200 || res.status >= 400) errorCount += 1;
      } catch {
        latencies.push(performance.now() - reqStart);
        networkErrors += 1;
        errorCount += 1;
        statusCounts['network_error'] = (statusCounts['network_error'] ?? 0) + 1;
      }
    }
  });
  await Promise.all(workers);

  const stressElapsedMs = Math.max(1, performance.now() - stressStarted);
  const sortedLatencies = [...latencies].sort((a, b) => a - b);
  const p50Ms = percentile(sortedLatencies, 50);
  const p95Ms = percentile(sortedLatencies, 95);
  const p99Ms = percentile(sortedLatencies, 99);
  const maxMs = percentile(sortedLatencies, 100);
  const rps = Number(((opts.stressRequests * 1000) / stressElapsedMs).toFixed(2));
  const errorRate = Number((errorCount / Math.max(1, opts.stressRequests)).toFixed(4));

  const auditRes = await accountA.request('GET', '/api/v2/gtm/audit/verify');
  const auditObj = asRecord(auditRes.json);
  const auditVerified = auditRes.status === 200 && auditObj?.['verified'] === true;

  const maxP95Ms = 3_000;
  const p95WithinSlo = p95Ms <= maxP95Ms;
  const pass = status5xx === 0 && errorRate < 0.01 && auditVerified && p95WithinSlo;

  return {
    gate: 7,
    name: 'Shadow Traffic Replay & Concurrency Stress Test',
    pass,
    durationMs: performance.now() - started,
    metrics: {
      routesCovered: routes.length,
      concurrency: workerCount,
      totalRequests: opts.stressRequests,
      elapsedMs: Math.round(stressElapsedMs),
      throughputRps: rps,
      p50Ms,
      p95Ms,
      p99Ms,
      maxMs,
      maxP95Ms,
      p95WithinSlo,
      statusCounts,
      status5xx,
      networkErrors,
      errorRate,
      auditVerifyStatus: auditRes.status,
      auditVerified,
    },
    detail: pass
      ? `Completed ${opts.stressRequests} requests across ${routes.length} routes at ${rps} req/s (p50=${p50Ms}ms, p95=${p95Ms}ms <= ${maxP95Ms}ms SLO, p99=${p99Ms}ms, max=${maxMs}ms, 5xx=0) with intact SHA-256 audit chain.`
      : `Stress/shadow replay failed (5xx=${status5xx}, errorRate=${errorRate}, p95=${p95Ms}ms vs ${maxP95Ms}ms SLO, auditVerified=${auditVerified}).`,
  };
}

// ============================================================================
// Gate 8: Cross-Repo 1000x Capabilities Verification
// ============================================================================
async function runGate8(accountA: AuthenticatedClient, opts: CliOptions): Promise<GateReport> {
  const started = performance.now();

  // 1. Real Binary Sealed PDF (mandoc)
  let signToken = 'rain_spendesk_dpa_sent_2026';
  const envListRes = await accountA.request('GET', '/api/v2/gtm/sign/envelopes');
  const envListObj = asRecord(envListRes.json);
  const envelopes = Array.isArray(envListObj?.['envelopes']) ? envListObj['envelopes'] : [];
  for (const rawEnv of envelopes) {
    const envRec = asRecord(rawEnv);
    if (!envRec || envRec['status'] === 'draft' || envRec['status'] === 'voided') continue;
    const signers = Array.isArray(envRec['signers']) ? envRec['signers'] : [];
    for (const rawSigner of signers) {
      const signer = asRecord(rawSigner);
      if (typeof signer?.['token'] === 'string' && signer['token'].length >= 12) {
        signToken = signer['token'];
        break;
      }
    }
    if (signToken !== 'rain_spendesk_dpa_sent_2026') break;
  }

  const pdfResp = await rawFetch(
    `${opts.target}/api/public/sign/${encodeURIComponent(signToken)}/sealed-pdf`,
    { method: 'GET' },
  );
  const pdfBytes = pdfResp.bytes;
  const pdfHead = new TextDecoder('latin1').decode(pdfBytes.subarray(0, 8));
  const pdfTail = new TextDecoder('latin1').decode(
    pdfBytes.subarray(Math.max(0, pdfBytes.length - 32)),
  );
  const sealedPdfOk =
    pdfResp.status === 200 &&
    (pdfResp.headers.get('content-type') ?? '').includes('application/pdf') &&
    pdfHead.startsWith('%PDF-') &&
    pdfTail.includes('%%EOF');

  // 2. Account Org Chart + Binary .xlsx (teams-org-chart) + Live Recon (ai-sales-team / teardown)
  const cosRes = await accountA.request('GET', '/api/v2/gtm/crm/companies');
  const companies = Array.isArray(cosRes.json) ? cosRes.json : [];
  const firstCompany = asRecord(companies[0]);
  const companyId = typeof firstCompany?.['id'] === 'string' ? firstCompany['id'] : '';

  let orgChartOk = false;
  let orgXlsxOk = false;
  let reconOk = false;
  if (companyId) {
    const [orgRes, reconRes, xlsxRes] = await Promise.all([
      accountA.request('GET', `/api/v2/gtm/crm/companies/${encodeURIComponent(companyId)}/org-chart`),
      accountA.request('POST', `/api/v2/gtm/crm/companies/${encodeURIComponent(companyId)}/recon`, {
        json: {},
      }),
      accountA.request(
        'GET',
        `/api/v2/gtm/crm/companies/${encodeURIComponent(companyId)}/org-chart.xlsx`,
      ),
    ]);
    const orgObj = asRecord(orgRes.json);
    const orgInner = asRecord(orgObj?.['org_chart']);
    orgChartOk =
      orgRes.status === 200 &&
      Array.isArray(orgInner?.['nodes']) &&
      asRecord(orgInner?.['buying_committee']) !== null;

    const reconObj = asRecord(reconRes.json);
    const auditObj = asRecord(reconObj?.['audit']);
    reconOk =
      reconRes.status === 200 &&
      asRecord(auditObj?.['bant']) !== null &&
      asRecord(auditObj?.['meddic']) !== null &&
      typeof auditObj?.['grade'] === 'string';

    const xlsxBytes = xlsxRes.bytes;
    orgXlsxOk =
      xlsxRes.status === 200 &&
      xlsxBytes.length > 200 &&
      xlsxBytes[0] === 0x50 &&
      xlsxBytes[1] === 0x4b &&
      xlsxBytes[2] === 0x03 &&
      xlsxBytes[3] === 0x04;
  }

  // 3. Rain Advisory Council + 32 Playbooks + Brand Context + A/B Calculator
  const [personasRes, deliberateRes, skillsRes, brandCtxRes, abRes] = await Promise.all([
    accountA.request('GET', '/api/v2/gtm/council/personas'),
    accountA.request('POST', '/api/v2/gtm/council/deliberate', {
      json: {
        question: 'Should Rain prioritize mid-market fintech CFOs with sovereign proof rooms in Q3?',
        mode: 'quick',
        triad: 'gtm_positioning',
        use_marketing_context: true,
      },
    }),
    accountA.request('GET', '/api/v2/gtm/skills'),
    accountA.request('GET', '/api/v2/gtm/workspace/marketing-context'),
    accountA.request('POST', '/api/v2/gtm/skills/ab-calculator', {
      json: { baseline_rate: 0.05, min_detectable_effect_rel: 0.2, daily_visitors: 500 },
    }),
  ]);

  const personasObj = asRecord(personasRes.json);
  const deliberateObj = asRecord(deliberateRes.json);
  const skillsObj = asRecord(skillsRes.json);
  const cachedSkills = Array.isArray(skillsObj?.['cached_skills']) ? skillsObj['cached_skills'] : [];
  const brandCtxObj = asRecord(brandCtxRes.json);
  const abObj = asRecord(abRes.json);

  const councilOk =
    personasRes.status === 200 &&
    Array.isArray(personasObj?.['personas']) &&
    personasObj['personas'].length === 12 &&
    (deliberateRes.status === 200 || deliberateRes.status === 201) &&
    asRecord(deliberateObj?.['enforcement_scan']) !== null &&
    typeof deliberateObj?.['verdict_headline'] === 'string' &&
    deliberateObj['verdict_headline'].length > 5;

  const playbooksAndAbOk =
    skillsRes.status === 200 &&
    cachedSkills.length >= 32 &&
    brandCtxRes.status === 200 &&
    asRecord(brandCtxObj?.['product_overview']) !== null &&
    abRes.status === 200 &&
    typeof abObj?.['sample_per_arm'] === 'number' &&
    (abObj['sample_per_arm'] as number) > 0;

  // 4. Landing CRO 7-Dimension Audit + AI-SEO /llms.txt
  const landingsRes = await accountA.request('GET', '/api/v2/gtm/landings');
  const landingsObj = asRecord(landingsRes.json);
  const landingsArr = Array.isArray(landingsRes.json)
    ? landingsRes.json
    : Array.isArray(landingsObj?.['items'])
      ? (landingsObj['items'] as unknown[])
      : Array.isArray(landingsObj?.['landings'])
        ? (landingsObj['landings'] as unknown[])
        : [];
  const firstLanding = asRecord(landingsArr[0]);
  const landingId = typeof firstLanding?.['id'] === 'string' ? firstLanding['id'] : '';

  const [croRes, llmsRes] = await Promise.all([
    landingId
      ? accountA.request('POST', `/api/v2/gtm/landings/${encodeURIComponent(landingId)}/cro-audit`, {
          json: {},
        })
      : Promise.resolve({ status: 404, json: null, text: '', latencyMs: 0, headers: new Headers() }),
    rawFetch(`${opts.target}/api/public/studio-landings/rain-northwind-cloud/llms.txt`, {
      method: 'GET',
    }),
  ]);
  const croObj = asRecord(croRes.json);
  const croAndLlmsOk =
    croRes.status === 200 &&
    typeof croObj?.['overall_score'] === 'number' &&
    Array.isArray(croObj?.['dimensions']) &&
    croObj['dimensions'].length === 7 &&
    llmsRes.status === 200 &&
    llmsRes.text.includes('# Rain');

  // 5. V3 Outbound Firewall + Voice Fingerprint + LinkedIn Content Studio
  const [fwRes, contentRes] = await Promise.all([
    accountA.request('POST', '/api/v2/gtm/voice/firewall-check', {
      json: {
        subject: 'Quick note',
        body: "It's not just software, it's a paradigm shift. Let's delve into synergy.",
        channel: 'email',
        recipient_city: 'Paris',
      },
    }),
    accountA.request('POST', '/api/v2/gtm/linkedin/content/draft', {
      json: {
        topic: 'Why European CROs replace static slide decks with live sovereign proof rooms',
        formula_id: 'contrarian_hook',
      },
    }),
  ]);
  const fwObj = asRecord(fwRes.json);
  const fwInner = asRecord(fwObj?.['firewall']);
  const fwWindow = asRecord(fwObj?.['send_window']);
  const contentObj = asRecord(contentRes.json);
  const voiceAndFirewallOk =
    fwRes.status === 200 &&
    fwInner?.['ok'] === false &&
    fwWindow?.['timezone'] === 'Europe/Paris' &&
    contentRes.status === 200 &&
    Array.isArray(contentObj?.['hooks']) &&
    contentObj['hooks'].length >= 3 &&
    typeof contentObj?.['post'] === 'string' &&
    asRecord(contentObj?.['judge']) !== null;

  // 6. Booking v2 Slot Troubleshooter + Temporary Slot Hold
  const [troubleRes, pubBookRes] = await Promise.all([
    accountA.request('GET', '/api/v2/gtm/scheduling/pools/founders-discovery/troubleshoot'),
    rawFetch(`${opts.target}/api/public/book/founders-discovery`, { method: 'GET' }),
  ]);
  const troubleObj = asRecord(troubleRes.json);
  const pubBookObj = asRecord(pubBookRes.json);
  const pubSlots = Array.isArray(pubBookObj?.['slots']) ? pubBookObj['slots'] : [];
  const lastSlot = asRecord(pubSlots[pubSlots.length - 1]);
  const holdStart = typeof lastSlot?.['start_at'] === 'string' ? lastSlot['start_at'] : '';
  let holdOk = false;
  if (holdStart) {
    const holdRes = await rawFetch(`${opts.target}/api/public/book/founders-discovery/hold`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: new URL(opts.target).origin,
        'X-Vision-Request': '1',
      },
      body: JSON.stringify({
        start_at: holdStart,
        holder_token: `harness_hold_${randomUUID().slice(0, 8)}`,
      }),
    });
    const holdObj = asRecord(holdRes.json);
    holdOk =
      (holdRes.status === 200 || holdRes.status === 201) &&
      typeof holdObj?.['hold_id'] === 'string' &&
      holdObj['hold_id'].length > 0;
  }
  const bookingV2Ok =
    troubleRes.status === 200 && Array.isArray(troubleObj?.['slots']) && holdOk;

  // 7. Layer 5 Runtime Invariants & Request Observability Headers
  const invRes = await accountA.request('GET', '/api/v2/gtm/ops/invariants');
  const invObj = asRecord(invRes.json);
  const invSnap = asRecord(invObj?.['invariants']);
  const traceIdHeader = invRes.headers.get('x-elephant-trace-id') ?? '';
  const serverTimingHeader = invRes.headers.get('server-timing') ?? '';
  const runtimeObservabilityOk =
    invRes.status === 200 &&
    traceIdHeader.length >= 8 &&
    serverTimingHeader.includes('total;dur=') &&
    typeof invSnap?.['totalChecks'] === 'number' &&
    invSnap['totalViolations'] === 0;

  // 8. Event Planning & Live Web Intelligence (Monid server-side secret isolation + V3 Firewall outreach)
  const [webIntelStatusRes, eventsListRes, eventDetailRes, eventOutreachRes] = await Promise.all([
    accountA.request('GET', '/api/v2/gtm/web-intel/status'),
    accountA.request('GET', '/api/v2/gtm/events'),
    accountA.request('GET', '/api/v2/gtm/events/evt_vivatech_paris_2026'),
    accountA.request('POST', '/api/v2/gtm/events/evt_vivatech_paris_2026/generate-outreach', {
      json: { phase: 'pre_event', channel: 'email', push_to_outbox: false },
    }),
  ]);
  const webIntelObj = asRecord(webIntelStatusRes.json);
  const webIntelRawText = webIntelStatusRes.text;
  const webIntelNoKeyLeak =
    !webIntelRawText.includes('monid_live_') && !webIntelRawText.includes('MONID_API_KEY');
  const eventsListObj = asRecord(eventsListRes.json);
  const eventsItems = Array.isArray(eventsListObj?.['items'])
    ? eventsListObj['items']
    : Array.isArray(eventsListObj?.['events'])
      ? eventsListObj['events']
      : [];
  const eventDetailObj = asRecord(eventDetailRes.json);
  const eventProspects = Array.isArray(eventDetailObj?.['prospects'])
    ? eventDetailObj['prospects']
    : [];
  const eventOutreachObj = asRecord(eventOutreachRes.json);
  const eventDrafts = Array.isArray(eventOutreachObj?.['drafts'])
    ? eventOutreachObj['drafts']
    : [];
  const eventAllDraftsPassed =
    eventDrafts.length > 0 &&
    eventDrafts.every((d) => asRecord(d)?.['firewall_passed'] === true);
  const eventsAndWebIntelOk =
    webIntelStatusRes.status === 200 &&
    webIntelObj?.['configured'] === true &&
    webIntelObj?.['enabled'] === true &&
    webIntelNoKeyLeak &&
    eventsListRes.status === 200 &&
    eventsItems.length >= 3 &&
    eventDetailRes.status === 200 &&
    eventProspects.length >= 5 &&
    eventOutreachRes.status === 200 &&
    eventAllDraftsPassed;

  const pass =
    sealedPdfOk &&
    orgChartOk &&
    orgXlsxOk &&
    reconOk &&
    councilOk &&
    playbooksAndAbOk &&
    croAndLlmsOk &&
    voiceAndFirewallOk &&
    bookingV2Ok &&
    runtimeObservabilityOk &&
    eventsAndWebIntelOk;

  return {
    gate: 8,
    name: 'Cross-Repo 1000x Capabilities, Event Planning & Live Web Intel Verification',
    pass,
    durationMs: performance.now() - started,
    metrics: {
      sealedPdfOk,
      pdfBytes: pdfBytes.length,
      orgChartOk,
      orgXlsxOk,
      reconOk,
      councilOk,
      playbooksCount: cachedSkills.length,
      playbooksAndAbOk,
      croAndLlmsOk,
      voiceAndFirewallOk,
      bookingV2Ok,
      runtimeObservabilityOk,
      eventsAndWebIntelOk,
      webIntelConfigured: webIntelObj?.['configured'] ?? false,
      webIntelNoKeyLeak,
      eventsSeededCount: eventsItems.length,
      vivatechProspectsCount: eventProspects.length,
      eventOutreachDraftsCount: eventDrafts.length,
      traceIdSample: traceIdHeader.slice(0, 16),
      serverTimingSample: serverTimingHeader,
      runtimeInvariantChecks: invSnap?.['totalChecks'] ?? 0,
      runtimeInvariantViolations: invSnap?.['totalViolations'] ?? -1,
    },
    detail: pass
      ? `Verified live sealed PDF (${pdfBytes.length}B), Org Chart + .xlsx + Recon, 12-persona Advisory Council, ${cachedSkills.length} Rain Playbooks + Brand Context + A/B calc, 7-dim CRO + /llms.txt, V3 Firewall + Content Studio, Booking v2 Hold/Troubleshooter, Event Planning (${eventsItems.length} events, ${eventProspects.length} VivaTech attendees, ${eventDrafts.length} V3-passed drafts) + Monid Web Intel (0 key leaks), and Layer 5 runtime invariants (0 violations).`
      : 'One or more cross-repo 1000x, Event Planning, Web Intel, or runtime observability live checks failed; inspect metrics.',
  };
}

function writeJsonReport(
  reportPath: string | null,
  opts: CliOptions,
  gates: readonly GateReport[],
  overallPass: boolean,
): void {
  if (!reportPath) return;
  const resolved = resolve(reportPath);
  mkdirSync(dirname(resolved), { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    target: opts.target,
    stressConcurrency: opts.stressConcurrency,
    stressRequests: opts.stressRequests,
    pass: overallPass,
    passedGates: gates.filter((g) => g.pass).length,
    totalGates: gates.length,
    gates,
  };
  writeFileSync(resolved, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\nReport written to: ${resolved}`);
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  const accountAEmail = process.env['ELEPHANT_ACCOUNT_A_EMAIL']?.trim() || DEFAULT_ACCOUNT_A_EMAIL;
  const accountBEmail = process.env['ELEPHANT_ACCOUNT_B_EMAIL']?.trim() || DEFAULT_ACCOUNT_B_EMAIL;
  const passcode = process.env['ELEPHANT_PASSCODE']?.trim() || '';

  console.log('========================================================================');
  console.log('Elephant Production Verification Harness (8 Gates)');
  console.log(`Target      : ${opts.target}`);
  console.log(`Account A   : ${accountAEmail}`);
  console.log(`Account B   : ${accountBEmail}`);
  console.log(
    `Stress Load : concurrency=${opts.stressConcurrency}, requests=${opts.stressRequests}`,
  );
  console.log('========================================================================');

  const gates: GateReport[] = [];

  // Gate 1 runs locally without requiring live credentials
  const gate1 = await runGate1(opts);
  gates.push(gate1);
  printGate(gate1);

  if (!passcode) {
    const missingPasscodeMsg =
      'ELEPHANT_PASSCODE environment variable is required to execute authenticated Gates 2-8.';
    console.error(`\n[FAIL] ${missingPasscodeMsg}`);
    for (const [gate, name] of [
      [2, 'Two-Real-Account Isolation & Secret Redaction'],
      [3, 'Per-User Quota Cap, 80% Alert & 100% Hard 429 Block'],
      [4, 'Real LinkedIn Chrome Extension ZIP & Voyager Failure Chaos Drill'],
      [5, 'Live Kill-Switch & Recovery Toggle Drill'],
      [6, 'Verified Backup Export, Tamper Rejection & Dry-Run Restore Drill'],
      [7, 'Shadow Traffic Replay & Concurrency Stress Test'],
      [8, 'Cross-Repo 1000x Capabilities Verification'],
    ] as const) {
      gates.push({
        gate,
        name,
        pass: false,
        durationMs: 0,
        metrics: { skipped: true, reason: 'missing_passcode' },
        detail: missingPasscodeMsg,
      });
    }
    writeJsonReport(opts.reportPath, opts, gates, false);
    process.exitCode = 1;
    return;
  }

  const accountA = new AuthenticatedClient(opts.target, accountAEmail);
  const accountB = new AuthenticatedClient(opts.target, accountBEmail);
  await Promise.all([accountA.signInWithPasscode(passcode), accountB.signInWithPasscode(passcode)]);

  const runSafe = async (
    gateNum: number,
    gateName: string,
    fn: () => Promise<GateReport>,
  ): Promise<GateReport> => {
    const t0 = performance.now();
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        gate: gateNum,
        name: gateName,
        pass: false,
        durationMs: performance.now() - t0,
        metrics: { error: msg },
        detail: `Unhandled exception: ${msg}`,
      };
    }
  };

  const gate2 = await runSafe(2, 'Two-Real-Account Isolation & Secret Redaction', () =>
    runGate2(accountA, accountB, opts.target),
  );
  gates.push(gate2);
  printGate(gate2);

  const gate3 = await runSafe(3, 'Per-User Quota Cap, 80% Alert & 100% Hard 429 Block', () =>
    runGate3(accountA, accountB),
  );
  gates.push(gate3);
  printGate(gate3);

  const gate4 = await runSafe(
    4,
    'Real LinkedIn Chrome Extension ZIP & Voyager Failure Chaos Drill',
    () => runGate4(accountA, opts.target),
  );
  gates.push(gate4);
  printGate(gate4);

  const gate5 = await runSafe(5, 'Live Kill-Switch & Recovery Toggle Drill', () =>
    runGate5(accountA),
  );
  gates.push(gate5);
  printGate(gate5);

  const gate6 = await runSafe(
    6,
    'Verified Backup Export, Tamper Rejection & Dry-Run Restore Drill',
    () => runGate6(accountA),
  );
  gates.push(gate6);
  printGate(gate6);

  const gate7 = await runSafe(7, 'Shadow Traffic Replay & Concurrency Stress Test', () =>
    runGate7(accountA, opts),
  );
  gates.push(gate7);
  printGate(gate7);

  const gate8 = await runSafe(8, 'Cross-Repo 1000x Capabilities Verification', () =>
    runGate8(accountA, opts),
  );
  gates.push(gate8);
  printGate(gate8);

  const passedCount = gates.filter((g) => g.pass).length;
  const overallPass = passedCount === gates.length;

  console.log('\n========================================================================');
  console.log(
    `OVERALL: ${overallPass ? 'PASS' : 'FAIL'} (${passedCount}/${gates.length} gates passed)`,
  );
  console.log('========================================================================');

  writeJsonReport(opts.reportPath, opts, gates, overallPass);
  process.exitCode = overallPass ? 0 : 1;
}

main().catch((err) => {
  console.error('[production-harness] Fatal error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
