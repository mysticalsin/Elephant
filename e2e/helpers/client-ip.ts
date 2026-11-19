import { test } from '@playwright/test';

/**
 * A client /24 that belongs to this worker, this spec file and this repeat.
 * Sign-in codes and, in the e2e environment, per-person limits are keyed by that
 * network. A shared address fills the hourly share cap (30) once a beforeAll or
 * a test is repeated.
 */
export function isolatedClientIp(salt = ''): string {
  const info = test.info();
  const file = `${info.file}\n${salt}`;
  let hash = 2166136261;
  for (let i = 0; i < file.length; i++) {
    hash ^= file.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const second = 1 + ((hash >>> 0) % 200);
  const third = 1 + ((info.workerIndex * 51 + info.repeatEachIndex + (hash >>> 8)) % 200);
  return `10.${second}.${third}.1`;
}
