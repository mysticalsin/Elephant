import { createMailer, DeferredWorkflow, R2Storage } from '@vision/cf';
import { createDb, createOtpStore, createRateLimiter, createSessionStore } from '@vision/db';
import type { Hono } from 'hono';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { systemClock } from './deps.js';
import type { Env } from './env.js';
import type { AppEnv } from './types.js';

function buildApp(env: Env): Hono<AppEnv> {
  // Throws on missing or invalid config, so a misconfigured deploy fails on its first request.
  const config = loadConfig(env);
  const db = createDb(env.DB);
  const clock = systemClock;
  return createApp(
    {
      db,
      clock,
      config,
      mailer: createMailer(config.mailer, { db, clock }),
      rateLimiter: createRateLimiter(db, clock),
      otpStore: createOtpStore(db),
      sessionStore: createSessionStore(db),
      storage: new R2Storage(env.BUCKET),
      // Task 12 replaces this with the real Cloudflare Workflow.
      workflow: new DeferredWorkflow(),
    },
    { assets: (request) => env.ASSETS.fetch(request) },
  );
}

let cached: { env: Env; app: Hono<AppEnv> } | undefined;

function appFor(env: Env): Hono<AppEnv> {
  if (cached?.env !== env) cached = { env, app: buildApp(env) };
  return cached.app;
}

export default {
  fetch: (request, env, ctx) => appFor(env).fetch(request, env, ctx),

  // Retention and cleanup are implemented in Task 17; until then the cron trigger only logs.
  scheduled: (controller) => {
    console.log(`scheduled run ${controller.cron}: no jobs registered yet`);
  },
} satisfies ExportedHandler<Env>;
