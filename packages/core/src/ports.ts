/** Ports: runtime-agnostic interfaces implemented by platform adapters (Cloudflare now, Node/Azure later). */

import type { Role } from './authz.js';

export interface Clock {
  /** Current time as integer epoch milliseconds. */
  now(): number;
}

export interface Mailer {
  send(msg: { to: string; subject: string; html: string; text: string }): Promise<void>;
}

export interface Workflow {
  /** Start the processing workflow for a video version; resolves to the workflow instance id. */
  start(versionId: string): Promise<string>;
}

export interface RateLimiter {
  /**
   * Records one hit against `key` in a fixed window of `windowMs` and says whether it is within `limit`.
   * Implementations must be atomic: concurrent hits never lose counts. A denied hit still counts.
   * `retryAfterMs` is 0 when allowed, otherwise the time until the current window ends.
   */
  hit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; retryAfterMs: number }>;
}

export type OtpPurpose = 'staff' | 'viewer';

/** Identifies one OTP "slot": a new code for the same slot replaces the previous one. */
export interface OtpScope {
  purpose: OtpPurpose;
  /** Normalized (trimmed, lower-case) email. */
  email: string;
  /** Share the code unlocks (viewer purpose); null when not tied to a share. */
  shareId: string | null;
}

export interface OtpChallenge extends OtpScope {
  id: string;
  /** Hex HMAC-SHA256 of the code; the code itself is never stored. */
  codeHash: string;
  attempts: number;
  /** Epoch ms. */
  expiresAt: number;
  /** Epoch ms when consumed (successful verify) or invalidated (replaced by a newer code); null = still open. */
  consumedAt: number | null;
  createdAt: number;
}

export interface OtpStore {
  create(challenge: OtpChallenge): Promise<void>;
  /** Marks every open (unconsumed) challenge in the scope as consumed at `at`. */
  invalidateActive(scope: OtpScope, at: number): Promise<void>;
  /** Newest unconsumed challenge in the scope, expired or not (the caller judges expiry). */
  findLatestActive(scope: OtpScope): Promise<OtpChallenge | null>;
  /** Atomically adds one attempt and resolves to the new total. */
  incrementAttempts(id: string): Promise<number>;
  /** Atomically consumes an open challenge; resolves false when it was already consumed. */
  consume(id: string, at: number): Promise<boolean>;
}

/** A stored staff session. `idHash` is the HMAC of the cookie value; the cookie value itself is never stored. */
export interface SessionRecord {
  idHash: string;
  userId: string;
  /** Epoch ms. */
  createdAt: number;
  /** Epoch ms of the last recorded activity (written at most once per 5 minutes). */
  lastSeenAt: number;
  /** Epoch ms of the absolute lifetime end. */
  expiresAt: number;
  ipPrefix: string | null;
  userAgent: string | null;
}

/** The user columns a session needs to be resolved (read live on every request). */
export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  /** Epoch ms when an admin disabled the account; null while active. */
  disabledAt: number | null;
}

export interface SessionStore {
  create(record: SessionRecord): Promise<void>;
  /** The session and its user, or null when there is no such session. */
  findWithUser(idHash: string): Promise<{ session: SessionRecord; user: SessionUser } | null>;
  /** Sets `lastSeenAt` (never moves it backwards). */
  touch(idHash: string, at: number): Promise<void>;
  delete(idHash: string): Promise<void>;
}
