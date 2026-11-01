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

/**
 * Human-readable name guessed from an email address, for accounts created on first sign-in:
 * `tony.walteur@mantu.com` becomes `Tony Walteur`. A `+tag` suffix is dropped; when nothing
 * usable is left the raw local part is returned.
 */
export function displayNameFromEmail(email: string): string {
  const local = normalizeEmail(email).split('@')[0] ?? '';
  const words = (local.split('+')[0] ?? '').split(/[._-]+/).filter((w) => w !== '');
  if (words.length === 0) return local;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
