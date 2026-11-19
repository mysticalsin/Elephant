import { ipBucket } from '@vision/core';

/**
 * Subject of a per-person rate limit.
 *
 * Production and development count by user id only. The hourly share cap and the
 * per-minute search cap stay one bucket per person.
 *
 * The e2e environment also counts by client network (/24). Specs share the seeded
 * admin, and a repeated beforeAll would otherwise fill that one hour. The branch
 * runs only when `ENVIRONMENT` is `e2e`. The production Worker sets `production`,
 * so this partition cannot be reached there, and the numeric limits are unchanged.
 */
export function userLimitSubject(
  environment: string,
  userId: string,
  ip: string | undefined,
): string {
  if (environment !== 'e2e') return userId;
  return `${userId}:${ipBucket(ip)}`;
}
