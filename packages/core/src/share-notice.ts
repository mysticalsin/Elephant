/** Share-lifecycle events that produce one operator notice. */

export const SHARE_EVENT_KINDS = [
  'shared',
  'reshared',
  'link_copied',
  'revoked',
  'expired',
] as const;

export type ShareEventKind = (typeof SHARE_EVENT_KINDS)[number];

/**
 * How long after `expiresAt` an expiry notice may still be sent.
 * The daily job runs every 24 hours, so 36 hours covers one missed run without mailing old screenings.
 */
export const SHARE_EXPIRE_LOOKBACK_MS = 36 * 60 * 60 * 1000;

/** The first screening of these videos is a share. A later screening of one of them is a reshare. */
export function shareCreateKind(videoWasSharedBefore: boolean): 'shared' | 'reshared' {
  return videoWasSharedBefore ? 'reshared' : 'shared';
}

/**
 * True when a screening has reached its expiry, has not been revoked, and the expiry is still inside the
 * lookback. A lifetime link is never due.
 */
export function shareExpiryDue(
  share: { expiresAt: number | null; revokedAt: number | null },
  now: number,
): boolean {
  if (share.revokedAt !== null || share.expiresAt === null) return false;
  if (now < share.expiresAt) return false;
  return now - share.expiresAt <= SHARE_EXPIRE_LOOKBACK_MS;
}
