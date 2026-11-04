import { randomToken, sha256Hex } from './crypto.js';
import { AppError } from './errors.js';
import { normalizeEmail } from './ids.js';
import type { ShareExpiry } from './schemas/share.js';

const DAY_MS = 86_400_000;
export const SHARE_MAX_EXPIRY_YEARS = 5;
export const SHARE_TITLE_MAX = 200;

export type ShareState = 'active' | 'expired' | 'revoked';

/**
 * The one definition of a share's state, for the staff API and the public viewer alike:
 * revoked beats expired, and a share with `expiresAt = T` is expired from `now = T` on.
 */
export function shareState(
  share: { expiresAt: number | null; revokedAt: number | null },
  now: number,
): ShareState {
  if (share.revokedAt !== null) return 'revoked';
  if (share.expiresAt !== null && now >= share.expiresAt) return 'expired';
  return 'active';
}

/** Epoch ms of the expiry a request asks for (null = never). A custom date must be in the future and within five years. */
export function resolveExpiry(expiry: ShareExpiry, now: number): number | null {
  switch (expiry.kind) {
    case 'never':
      return null;
    case 'days':
      return now + expiry.days * DAY_MS;
    case 'date': {
      const cap = new Date(now);
      cap.setUTCFullYear(cap.getUTCFullYear() + SHARE_MAX_EXPIRY_YEARS);
      const message =
        expiry.at <= now
          ? 'Expiry date must be in the future'
          : expiry.at > cap.getTime()
            ? `Expiry date must be within ${SHARE_MAX_EXPIRY_YEARS} years`
            : null;
      if (message) {
        throw new AppError('validation', 'Invalid request body', {
          issues: [{ path: 'expiry.at', message }],
        });
      }
      return expiry.at;
    }
  }
}

/** First video title, plus " + N more" for the others; at most 200 characters (the first title is cut to fit). */
export function defaultShareTitle(titles: readonly string[]): string {
  const [first = 'Screening', ...rest] = titles;
  const suffix = rest.length > 0 ? ` + ${rest.length} more` : '';
  return first.slice(0, SHARE_TITLE_MAX - suffix.length) + suffix;
}

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

/**
 * Drops repeated video ids and repeated (normalised) recipients from a raw create body, keeping the first
 * occurrence order, so the schema's limits count distinct entries. Anything it does not understand is passed
 * through for the schema to reject.
 */
export function normalizeShareBodyInput(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const body: Record<string, unknown> = { ...raw };
  if (Array.isArray(body.videoIds)) body.videoIds = unique(body.videoIds);
  if (Array.isArray(body.recipients)) {
    body.recipients = unique(
      body.recipients.map((r: unknown) => (typeof r === 'string' ? normalizeEmail(r) : r)),
    );
  }
  return body;
}

/** A fresh 128-bit share token (base64url) and its SHA-256 hex, the only form that is stored. */
export async function newShareToken(): Promise<{ token: string; tokenHash: string }> {
  const token = randomToken(16);
  return { token, tokenHash: await sha256Hex(token) };
}
