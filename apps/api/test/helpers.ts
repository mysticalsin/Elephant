import { env } from 'cloudflare:test';
import { createMailer } from '@vision/cf';
import { createDb, createOtpStore, createRateLimiter, createSessionStore } from '@vision/db';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { AppDeps } from '../src/deps.js';

export const ORIGIN = 'https://vision.test';

export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  const db = overrides.db ?? createDb(env.DB);
  const clock = overrides.clock ?? { now: () => 1_700_000_000_000 };
  const config = overrides.config ?? loadConfig(env);
  return {
    db,
    clock,
    config,
    mailer: createMailer(config.mailer, { db, clock }),
    rateLimiter: createRateLimiter(db, clock),
    otpStore: createOtpStore(db),
    sessionStore: createSessionStore(db),
    ...overrides,
  };
}

export function testApp(
  overrides: Partial<AppDeps> = {},
  options?: Parameters<typeof createApp>[1],
) {
  return createApp(testDeps(overrides), options);
}

/** The test config with some variables replaced (e.g. a production `ENVIRONMENT`). */
export function testConfig(vars: Record<string, string> = {}) {
  return loadConfig({ ...env, ...vars });
}

/** Headers that satisfy the CSRF gate for a request to `ORIGIN`. */
export const csrfHeaders = { 'X-Vision-Request': '1', Origin: ORIGIN } as const;
