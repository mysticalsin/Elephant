import { BASE64URL_256BIT, hmacSha256Hex, randomToken } from './crypto.js';
import type { Role } from './authz.js';
import type { Clock, SessionStore } from './ports.js';

/** Signed out after this long without a request. */
export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;
/** Signed out this long after sign-in, however active. */
export const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;
/** `last_seen_at` is written at most this often, so reads do not become writes. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const USER_AGENT_MAX = 256;

export interface SessionDeps {
  store: SessionStore;
  clock: Clock;
  /** Server-side secret (SESSION_PEPPER) the session id is HMACed with before it is stored. */
  pepper: string;
}

export interface SessionMeta {
  ipPrefix: string | null;
  userAgent: string | null;
}

export interface SessionPrincipal {
  user: { id: string; email: string; name: string | null; role: Role };
}

/** The database key for a cookie value: hex HMAC-SHA256(pepper, value). */
export function sessionIdHash(pepper: string, cookieValue: string): Promise<string> {
  return hmacSha256Hex(pepper, cookieValue);
}

/**
 * Starts a session. The returned `cookieValue` (256 random bits) is the only copy of the secret;
 * the store keeps just its HMAC, so a leaked database cannot be replayed as cookies.
 */
export async function createSession(
  deps: SessionDeps,
  userId: string,
  meta: SessionMeta,
): Promise<{ cookieValue: string; expiresAt: number }> {
  const now = deps.clock.now();
  const cookieValue = randomToken();
  const expiresAt = now + SESSION_ABSOLUTE_MS;
  await deps.store.create({
    idHash: await sessionIdHash(deps.pepper, cookieValue),
    userId,
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
    ipPrefix: meta.ipPrefix,
    userAgent: meta.userAgent === null ? null : meta.userAgent.slice(0, USER_AGENT_MAX),
  });
  return { cookieValue, expiresAt };
}

/**
 * Resolves a cookie value to its user, or null. Enforces the idle and absolute timeouts and the
 * user's disabled flag (an invalid session is deleted), and slides `lastSeenAt` at most once per
 * `SESSION_TOUCH_INTERVAL_MS`. The user row is read on every call, so role changes apply at once.
 */
export async function resolveSession(
  deps: SessionDeps,
  cookieValue: string,
): Promise<SessionPrincipal | null> {
  if (!BASE64URL_256BIT.test(cookieValue)) return null;
  const idHash = await sessionIdHash(deps.pepper, cookieValue);
  const found = await deps.store.findWithUser(idHash);
  if (!found) return null;

  const { session, user } = found;
  const now = deps.clock.now();
  const dead =
    now >= session.expiresAt ||
    now - session.lastSeenAt >= SESSION_IDLE_MS ||
    user.disabledAt !== null;
  if (dead) {
    await deps.store.delete(idHash);
    return null;
  }

  if (now - session.lastSeenAt >= SESSION_TOUCH_INTERVAL_MS) await deps.store.touch(idHash, now);
  return { user: { id: user.id, email: user.email, name: user.name, role: user.role } };
}

/** Ends a session (sign-out or rotation). Unknown or malformed values are ignored. */
export async function revokeSession(deps: SessionDeps, cookieValue: string): Promise<void> {
  if (!BASE64URL_256BIT.test(cookieValue)) return;
  await deps.store.delete(await sessionIdHash(deps.pepper, cookieValue));
}
