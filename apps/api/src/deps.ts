import type { Clock } from '@vision/core';
import type { Db } from '@vision/db';
import type { AppConfig } from './config.js';

/**
 * Everything the API needs from its platform. Adapters build this per runtime (Worker, Node).
 * Later tasks add storage, ai, mailer, media, search, workflow and rateLimiter.
 */
export interface AppDeps {
  db: Db;
  clock: Clock;
  config: AppConfig;
}

export const systemClock: Clock = { now: () => Date.now() };
