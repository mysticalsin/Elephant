import { describe, expect, it } from 'vitest';
import {
  SHARE_EVENT_KINDS,
  SHARE_EXPIRE_LOOKBACK_MS,
  shareCreateKind,
  shareExpiryDue,
} from './share-notice.js';

const HOUR = 60 * 60 * 1000;

describe('share event kinds', () => {
  it('covers share, reshare, link copy, revoke and expire', () => {
    expect([...SHARE_EVENT_KINDS]).toEqual([
      'shared',
      'reshared',
      'link_copied',
      'revoked',
      'expired',
    ]);
  });

  it('calls the first screening of a video a share, and a later one a reshare', () => {
    expect(shareCreateKind(false)).toBe('shared');
    expect(shareCreateKind(true)).toBe('reshared');
  });
});

describe('shareExpiryDue', () => {
  const now = Date.UTC(2026, 10, 24, 12);

  it('is due only after the expiry instant, and not once the lookback has passed', () => {
    const expiresAt = now - HOUR;
    expect(shareExpiryDue({ expiresAt, revokedAt: null }, now)).toBe(true);
    expect(shareExpiryDue({ expiresAt: now, revokedAt: null }, now)).toBe(true);
    expect(shareExpiryDue({ expiresAt: now + 1, revokedAt: null }, now)).toBe(false);
    expect(
      shareExpiryDue({ expiresAt: now - SHARE_EXPIRE_LOOKBACK_MS, revokedAt: null }, now),
    ).toBe(true);
    expect(
      shareExpiryDue({ expiresAt: now - SHARE_EXPIRE_LOOKBACK_MS - 1, revokedAt: null }, now),
    ).toBe(false);
  });

  it('does not treat a revoked screening, or one that never expires, as expired', () => {
    expect(shareExpiryDue({ expiresAt: now - HOUR, revokedAt: now }, now)).toBe(false);
    expect(shareExpiryDue({ expiresAt: null, revokedAt: null }, now)).toBe(false);
  });
});
