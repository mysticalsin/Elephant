import { randomToken, sha256Hex } from './crypto.js';

/** An admin sign-in link works for this long after it is created, and only once. */
export const ADMIN_LINK_TTL_MS = 15 * 60 * 1000;

/** 256-bit random token carried in the link URL. */
export function newAdminLinkToken(): string {
  return randomToken();
}

/**
 * What is stored in `otp_challenges.code_hash`: plain SHA-256 hex of the token, no pepper, so the
 * operator CLI can compute it without any secret. Safe because the token has 256 bits of entropy.
 */
export function hashAdminLinkToken(token: string): Promise<string> {
  return sha256Hex(token);
}
