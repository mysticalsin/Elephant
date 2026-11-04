import { BASE64URL_256BIT, randomToken } from './crypto.js';
import { sessionIdHash } from './sessions.js';

/** A viewer session lasts until the share expires or this long, whichever comes first. */
export const VIEWER_SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
/** Sessions kept in one viewer cookie (one per screening), newest first; the oldest is dropped beyond this. */
export const VIEWER_COOKIE_MAX_TOKENS = 5;

/** When a session started `now` on a share expiring at `shareExpiresAt` (null = never) ends. */
export function viewerSessionExpiry(shareExpiresAt: number | null, now: number): number {
  const cap = now + VIEWER_SESSION_MAX_MS;
  return shareExpiresAt === null ? cap : Math.min(shareExpiresAt, cap);
}

/**
 * A new viewer session secret (256 random bits, the cookie token) and its database key, the HMAC of the token
 * under SESSION_PEPPER: a leaked database cannot be replayed as cookies.
 */
export async function newViewerSessionToken(
  pepper: string,
): Promise<{ token: string; idHash: string }> {
  const token = randomToken();
  return { token, idHash: await sessionIdHash(pepper, token) };
}

/** The session tokens a viewer cookie holds: well-formed ones only, no repeats, at most the cookie maximum. */
export function parseViewerCookie(raw: string | undefined): string[] {
  if (!raw) return [];
  const tokens = raw.split('.').filter((t) => BASE64URL_256BIT.test(t));
  return [...new Set(tokens)].slice(0, VIEWER_COOKIE_MAX_TOKENS);
}

/** The cookie tokens after a new session: it goes first, and the oldest beyond the maximum fall off. */
export function withNewViewerToken(existing: readonly string[], token: string): string[] {
  return [token, ...existing.filter((t) => t !== token)].slice(0, VIEWER_COOKIE_MAX_TOKENS);
}

export const serializeViewerCookie = (tokens: readonly string[]): string => tokens.join('.');
