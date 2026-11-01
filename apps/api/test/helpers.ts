import { env } from 'cloudflare:test';
import { createDb } from '@vision/db';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { AppDeps } from '../src/deps.js';

export const ORIGIN = 'https://vision.test';

export function testDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    db: createDb(env.DB),
    clock: { now: () => 1_700_000_000_000 },
    config: loadConfig(env),
    ...overrides,
  };
}

export function testApp(
  overrides: Partial<AppDeps> = {},
  options?: Parameters<typeof createApp>[1],
) {
  return createApp(testDeps(overrides), options);
}

/** Headers that satisfy the CSRF gate for a request to `ORIGIN`. */
export const csrfHeaders = { 'X-Vision-Request': '1', Origin: ORIGIN } as const;
