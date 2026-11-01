import { AppError } from './errors.js';
import { normalizeEmail } from './ids.js';
import type { RateLimiter } from './ports.js';

export const OTP_RATE_WINDOW_MS = 15 * 60 * 1000;
/** OTP requests per window per email address. */
export const OTP_EMAIL_LIMIT = 5;
/** OTP requests per window per client network (IPv4 /24, IPv6 /48). */
export const OTP_IP_LIMIT = 20;

const UNKNOWN = 'unknown';

function ipv4Bucket(ip: string): string | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (octets.some((o) => !(o >= 0 && o <= 255))) return null;
  return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
}

function ipv6Bucket(ip: string): string | null {
  const sides = ip.split('::');
  if (sides.length > 2) return null;
  const head = sides[0] ? sides[0].split(':') : [];
  const tail = sides.length === 2 && sides[1] ? sides[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (sides.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(sides.length === 2 ? missing : 0).fill('0'), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  const [a, b, c] = groups.map((g) => parseInt(g, 16).toString(16));
  return `${a}:${b}:${c}::/48`;
}

/**
 * Rate-limit bucket for a client address: IPv4 /24 or IPv6 /48 (IPv4-mapped IPv6 counts as IPv4).
 * Missing or unparseable input shares one 'unknown' bucket rather than bypassing the limit.
 */
export function ipBucket(ip: string | undefined): string {
  const value = (ip ?? '').trim();
  if (!value) return UNKNOWN;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  return (
    (mapped?.[1] ? ipv4Bucket(mapped[1]) : null) ??
    ipv4Bucket(value) ??
    ipv6Bucket(value) ??
    UNKNOWN
  );
}

/**
 * Counts one OTP request against the per-email and per-network limits.
 * Throws AppError('rate_limited') carrying the longest `retryAfterMs` when either is exceeded.
 */
export async function enforceOtpRequestLimits(
  limiter: RateLimiter,
  req: { email: string; ip: string | undefined },
): Promise<void> {
  const results = await Promise.all([
    limiter.hit(`otp:email:${normalizeEmail(req.email)}`, OTP_EMAIL_LIMIT, OTP_RATE_WINDOW_MS),
    limiter.hit(`otp:ip:${ipBucket(req.ip)}`, OTP_IP_LIMIT, OTP_RATE_WINDOW_MS),
  ]);
  const denied = results.filter((r) => !r.allowed);
  if (denied.length > 0) {
    const retryAfterMs = Math.max(...denied.map((r) => r.retryAfterMs));
    throw new AppError('rate_limited', 'Too many requests', { retryAfterMs });
  }
}
