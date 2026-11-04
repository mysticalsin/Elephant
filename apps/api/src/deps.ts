import type {
  Ai,
  Clock,
  Mailer,
  MediaJobs,
  OtpStore,
  RateLimiter,
  SessionStore,
  Storage,
  Workflow,
} from '@vision/core';
import type { Db } from '@vision/db';
import type { AppConfig } from './config.js';

/**
 * Everything the API needs from its platform. Adapters build this per runtime (Worker, Node).
 * Later tasks add search.
 */
export interface AppDeps {
  db: Db;
  clock: Clock;
  config: AppConfig;
  mailer: Mailer;
  rateLimiter: RateLimiter;
  otpStore: OtpStore;
  sessionStore: SessionStore;
  storage: Storage;
  workflow: Workflow;
  media: MediaJobs;
  ai: Ai;
}

export const systemClock: Clock = { now: () => Date.now() };
