// Crockford base32 alphabet (no I, L, O, U), as used by ULID.
const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LEN = 10;
const RANDOM_LEN = 16;

/**
 * ULID: 48-bit epoch-ms timestamp + 80 bits of randomness, 26 chars.
 * Randomness comes from Web Crypto (available on Workers, Node 22 and browsers).
 * Not monotonic within one millisecond; ordering is by time only.
 */
export function newId(now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < TIME_LEN; i++) {
    time = ENCODING.charAt(t % 32) + time;
    t = Math.floor(t / 32);
  }
  // 256 is a multiple of 32, so `byte & 31` is unbiased.
  const bytes = crypto.getRandomValues(new Uint8Array(RANDOM_LEN));
  let random = '';
  for (const byte of bytes) random += ENCODING.charAt(byte & 31);
  return time + random;
}

export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

/** Domain part (after the last `@`), normalized; empty string when there is no `@`. */
export function emailDomain(email: string): string {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf('@');
  return at === -1 ? '' : normalized.slice(at + 1);
}
