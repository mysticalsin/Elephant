import type { Clock, Mailer, OtpStore, RateLimiter, SessionStore } from '@vision/core';
import type { Db } from '@vision/db';
import type { AppConfig } from './config.js';

/**
 * Everything the API needs from its platform. Adapters build this per runtime (Worker, Node).
 * Later tasks add storage, ai, media, search and workflow.
 */
export interface AppDeps {
  db: Db;
  clock: Clock;
  config: AppConfig;
  mailer: Mailer;
  rateLimiter: RateLimiter;
  otpStore: OtpStore;
  sessionStore: SessionStore;
}

export const systemClock: Clock = { now: () => Date.now() };
