import {
  ADMIN_LINK_TTL_MS,
  hashAdminLinkToken,
  newAdminLinkToken,
  newId,
  normalizeEmail,
} from '@vision/core';

/** Pure parts of the admin sign-in link CLI (kept apart from process and wrangler so they are unit-testable). */

export type TargetEnv = 'production' | 'dev' | 'e2e';

const ENVIRONMENTS: readonly TargetEnv[] = ['production', 'dev', 'e2e'];

/** Local origins `wrangler dev --env <name>` serves on (see wrangler.jsonc). */
const LOCAL_ORIGIN: Record<'dev' | 'e2e', string> = {
  dev: 'http://localhost:8787',
  e2e: 'http://localhost:8788',
};

const DATABASE: Record<TargetEnv, string> = {
  production: 'vision',
  dev: 'vision-dev',
  e2e: 'vision-e2e',
};

/**
 * Deliberately narrow: lowercase letters, digits and `._%+-` before the @, a dotted hostname after.
 * Nothing that can end a SQL string or a shell word (quotes, spaces, `;`, backslash, control characters).
 */
const SAFE_EMAIL = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** SQL string literal. The email regex already excludes quotes; doubling them keeps this safe on its own. */
const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`;

function sqlInteger(value: number): string {
  if (!Number.isSafeInteger(value)) throw new Error(`Not an integer: ${String(value)}`);
  return String(value);
}

function normalizeOrigin(origin: string): string {
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
  } catch {
    // fall through
  }
  throw new Error(`Invalid origin: ${JSON.stringify(origin)} (expected an http(s) URL)`);
}

export interface AdminSigninLink {
  /** The secret. Shown once to the operator; only its SHA-256 goes into the database. */
  token: string;
  url: string;
  sql: string;
  expiresAt: number;
}

export async function buildAdminSigninLink(input: {
  email: string;
  origin: string;
  now: number;
  /** Test seams; defaults are a fresh 256-bit token and ULID. */
  token?: string;
  id?: string;
}): Promise<AdminSigninLink> {
  const email = normalizeEmail(input.email);
  if (!SAFE_EMAIL.test(email))
    throw new Error(`Invalid email address: ${JSON.stringify(input.email)}`);
  const origin = normalizeOrigin(input.origin);
  const token = input.token ?? newAdminLinkToken();
  const expiresAt = input.now + ADMIN_LINK_TTL_MS;

  const sql =
    'INSERT INTO otp_challenges (id, purpose, email, share_id, code_hash, attempts, expires_at, consumed_at, created_at) ' +
    `VALUES (${sqlString(input.id ?? newId(input.now))}, 'admin_link', ${sqlString(email)}, NULL, ` +
    `${sqlString(await hashAdminLinkToken(token))}, 0, ${sqlInteger(expiresAt)}, NULL, ${sqlInteger(input.now)});`;

  return { token, url: `${origin}/api/auth/link/${token}`, sql, expiresAt };
}

export interface CliOptions {
  email: string;
  env: TargetEnv;
  origin: string;
  dryRun: boolean;
}

export const USAGE =
  'Usage: npm run admin:signin-link -w @vision/api -- <admin-email> [--env production|dev|e2e] [--origin <url>] [--dry-run]\n' +
  '  production (default): inserts into the remote D1 database "vision"; --origin is required.\n' +
  '  dev, e2e: inserts into the local simulation; --origin defaults to the local dev server.\n' +
  '  --dry-run: print the SQL and URL without running anything.';

export function parseCliArgs(argv: string[]): CliOptions {
  let email: string | undefined;
  let env: TargetEnv = 'production';
  let origin: string | undefined;
  let dryRun = false;

  const value = (flag: string, next: string | undefined) => {
    if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value`);
    return next;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const [flag, inline] = arg.startsWith('--') ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    if (flag === '--env') {
      const name = inline ?? value('--env', argv[++i]);
      if (!ENVIRONMENTS.includes(name as TargetEnv)) {
        throw new Error(`--env must be one of ${ENVIRONMENTS.join(', ')}`);
      }
      env = name as TargetEnv;
    } else if (flag === '--origin') {
      origin = inline ?? value('--origin', argv[++i]);
    } else if (flag === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${flag}`);
    } else if (email === undefined) {
      email = arg;
    } else {
      throw new Error('Pass exactly one admin email address');
    }
  }

  if (email === undefined) throw new Error('Pass the admin email address');
  if (origin === undefined) {
    if (env === 'production')
      throw new Error('--origin is required for production (the deployed app URL)');
    origin = LOCAL_ORIGIN[env];
  }
  return { email, env, origin, dryRun };
}

/** Arguments for `npx`. Production is remote; dev and e2e only exist as local simulations. */
export function wranglerArgs(env: TargetEnv, sql: string): string[] {
  return [
    'wrangler',
    'd1',
    'execute',
    DATABASE[env],
    ...(env === 'production' ? ['--remote'] : ['--env', env, '--local']),
    '--command',
    sql,
  ];
}
