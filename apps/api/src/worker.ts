import {
  ContainerMediaJobs,
  createMailer,
  DeferredWorkflow,
  FakeAi,
  FakeMediaJobs,
  R2Storage,
  WorkersAi,
} from '@vision/cf';
import type { Ai, Clock, MediaJobs, Storage } from '@vision/core';
import { createDb, createOtpStore, createRateLimiter, createSessionStore } from '@vision/db';
import type { Hono } from 'hono';
import { createApp } from './app.js';
import { loadConfig, type AppConfig } from './config.js';
import { systemClock } from './deps.js';
import type { Env } from './env.js';
import type { AppEnv } from './types.js';

export { VisionMedia } from '@vision/cf';

function createMedia(env: Env, config: AppConfig, storage: Storage, clock: Clock): MediaJobs {
  if (config.mediaProvider === 'fake') return new FakeMediaJobs(storage);
  if (!env.MEDIA) throw new Error('MEDIA_PROVIDER=container needs the MEDIA container binding');
  return new ContainerMediaJobs(env.MEDIA, {
    mediaSecret: config.secrets.mediaSecret,
    tokenSecret: config.secrets.mediaTokenSecret,
    appOrigin: config.appOrigin,
    clock,
  });
}

function createAi(env: Env, config: AppConfig): Ai {
  if (config.aiProvider === 'fake') return new FakeAi();
  if (!env.AI) throw new Error('AI_PROVIDER=workers-ai needs the AI binding');
  return new WorkersAi(env.AI);
}

function buildApp(env: Env): Hono<AppEnv> {
  // Throws on missing or invalid config, so a misconfigured deploy fails on its first request.
  const config = loadConfig(env);
  const db = createDb(env.DB);
  const clock = systemClock;
  const storage = new R2Storage(env.BUCKET);
  return createApp(
    {
      db,
      clock,
      config,
      mailer: createMailer(config.mailer, { db, clock }),
      rateLimiter: createRateLimiter(db, clock),
      otpStore: createOtpStore(db),
      sessionStore: createSessionStore(db),
      storage,
      // Task 12 replaces this with the real Cloudflare Workflow.
      workflow: new DeferredWorkflow(),
      media: createMedia(env, config, storage, clock),
      ai: createAi(env, config),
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
