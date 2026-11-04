import { env } from 'cloudflare:test';
import { createMailer, FakeAi, R2Storage } from '@vision/cf';
import { createSession, type MediaJobs, type Workflow } from '@vision/core';
import { createDb, createOtpStore, createRateLimiter, createSessionStore, users } from '@vision/db';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { AppDeps } from '../src/deps.js';

export const ORIGIN = 'https://vision.test';

/** A Workflow that records the versions it was asked to start (ids are `fake-wf-<versionId>`). */
export function recordingWorkflow(): Workflow & { started: string[] } {
  const started: string[] = [];
  return {
    started,
    async start(versionId) {
      started.push(versionId);
      return `fake-wf-${versionId}`;
    },
  };
}

/** MediaJobs that records the jobs it was asked to start and reports them done. */
export function recordingMedia(): MediaJobs & { started: Parameters<MediaJobs['start']>[0][] } {
  const started: Parameters<MediaJobs['start']>[0][] = [];
  return {
    started,
    async start(job) {
      started.push(job);
    },
    async status() {
      return { state: 'done', phase: 'done' };
    },
  };
}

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
    storage: new R2Storage(env.BUCKET),
    workflow: recordingWorkflow(),
    media: recordingMedia(),
    ai: new FakeAi(),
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

let userCounter = 0;

/** Creates a staff user and a live session; returns the Cookie header value and the user. */
export async function signedIn(deps: AppDeps, role: 'admin' | 'member') {
  const user = await users.create(deps.db, {
    email: `${role}-${(userCounter += 1)}@mantu.com`,
    role,
    createdAt: deps.clock.now(),
  });
  const { cookieValue } = await createSession(
    { store: deps.sessionStore, clock: deps.clock, pepper: deps.config.secrets.sessionPepper },
    user.id,
    { ipPrefix: null, userAgent: null },
  );
  return { cookie: `__Host-vision_session=${cookieValue}`, user };
}
