import { describe, expect, it } from 'vitest';
import { AppError } from './errors.js';
import {
  OTP_EMAIL_LIMIT,
  OTP_IP_LIMIT,
  OTP_RATE_WINDOW_MS,
  enforceOtpRequestLimits,
  ipBucket,
} from './rate-limit.js';
import type { RateLimiter } from './ports.js';

describe('ipBucket', () => {
  it('truncates IPv4 to its /24', () => {
    expect(ipBucket('203.0.113.77')).toBe('203.0.113.0/24');
  });

  it('truncates IPv6 to its /48, expanding "::"', () => {
    expect(ipBucket('2001:db8:abcd:12::1')).toBe('2001:db8:abcd::/48');
    expect(ipBucket('2001:0DB8:ABCD:0012:0000:0000:0000:0001')).toBe('2001:db8:abcd::/48');
    expect(ipBucket('::1')).toBe('0:0:0::/48');
  });

  it('treats IPv4-mapped IPv6 as IPv4', () => {
    expect(ipBucket('::ffff:203.0.113.77')).toBe('203.0.113.0/24');
  });

  it('falls back to a single shared bucket for missing or malformed addresses', () => {
    expect(ipBucket(undefined)).toBe('unknown');
    expect(ipBucket('')).toBe('unknown');
    expect(ipBucket('not-an-ip')).toBe('unknown');
    expect(ipBucket('999.1.1.1')).toBe('unknown');
  });
});

describe('enforceOtpRequestLimits', () => {
  function recorder(deny: (key: string) => boolean = () => false) {
    const hits: { key: string; limit: number; windowMs: number }[] = [];
    const limiter: RateLimiter = {
      hit: (key, limit, windowMs) => {
        hits.push({ key, limit, windowMs });
        return Promise.resolve(
          deny(key) ? { allowed: false, retryAfterMs: 1234 } : { allowed: true, retryAfterMs: 0 },
        );
      },
    };
    return { hits, limiter };
  }

  it('uses 5 per 15 minutes per email and 20 per 15 minutes per IP /24', () => {
    expect([OTP_EMAIL_LIMIT, OTP_IP_LIMIT, OTP_RATE_WINDOW_MS]).toEqual([5, 20, 900_000]);
  });

  it('hits a normalized email key and an IP bucket key', async () => {
    const { hits, limiter } = recorder();
    await enforceOtpRequestLimits(limiter, { email: ' Tony@Mantu.com', ip: '203.0.113.77' });
    expect(hits).toEqual([
      { key: 'otp:email:tony@mantu.com', limit: 5, windowMs: 900_000 },
      { key: 'otp:ip:203.0.113.0/24', limit: 20, windowMs: 900_000 },
    ]);
  });

  it('throws rate_limited with retryAfterMs when the email key is denied', async () => {
    const { limiter } = recorder((k) => k.startsWith('otp:email:'));
    const err = await enforceOtpRequestLimits(limiter, { email: 'a@b.com', ip: '1.2.3.4' }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({
      code: 'rate_limited',
      status: 429,
      details: { retryAfterMs: 1234 },
    });
  });

  it('throws rate_limited when only the IP key is denied', async () => {
    const { limiter } = recorder((k) => k.startsWith('otp:ip:'));
    await expect(
      enforceOtpRequestLimits(limiter, { email: 'a@b.com', ip: '1.2.3.4' }),
    ).rejects.toMatchObject({
      code: 'rate_limited',
    });
  });
});
