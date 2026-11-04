/** Ports: runtime-agnostic interfaces implemented by platform adapters (Cloudflare now, Node/Azure later). */

import type { Analysis, AnalyzeInput, Transcription } from './ai/types.js';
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

/** What an object store knows about an object without reading its body. */
export interface StoredObjectInfo {
  /** Total object size in bytes (also for a ranged read). */
  size: number;
  contentType: string;
  etag: string;
}

/** A byte range: `offset` to the end, `offset` plus `length`, or the last `suffix` bytes. */
export type ByteRange = { offset: number; length?: number } | { suffix: number };

export interface StoredObject extends StoredObjectInfo {
  body: ReadableStream<Uint8Array>;
  /** The bytes `body` carries; set only for a ranged read. */
  range?: { offset: number; length: number };
}

export type StorageBody = ReadableStream<Uint8Array> | Uint8Array | string;

/** Object store (R2 now, Blob Storage later). Keys are plain strings; see `storage-keys.ts`. */
export interface Storage {
  /**
   * `size` is the exact length in bytes of a stream body; the adapter fails the write if the stream carries
   * more or fewer. Required for a stream whose length the adapter cannot discover (see uploadPart).
   */
  put(key: string, body: StorageBody, opts: { contentType: string; size?: number }): Promise<void>;
  get(key: string, opts?: { range?: ByteRange }): Promise<StoredObject | null>;
  head(key: string): Promise<StoredObjectInfo | null>;
  /** Deleting a missing key is not an error. */
  delete(key: string): Promise<void>;
  /** Deletes every object whose key starts with `prefix`. */
  deletePrefix(prefix: string): Promise<void>;
  /** Every object whose key starts with `prefix` (all pages), in key order. */
  list(prefix: string): Promise<{ key: string; size: number }[]>;
  /** Starts a multipart upload and resolves to its upload id. */
  createMultipart(key: string, contentType: string): Promise<string>;
  /**
   * Stores one part (1-based). A stream body must come with `opts.size`, its exact length in bytes;
   * the adapter fails the upload if the stream carries more or fewer. Re-sending a part replaces it.
   */
  uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream<Uint8Array> | Uint8Array,
    opts?: { size?: number },
  ): Promise<{ etag: string }>;
  /** `parts` in ascending part-number order. */
  completeMultipart(
    key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
  ): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
}

/** What the media container reports for a job. `unknown`: no such job, or the container is not reachable. */
export type MediaJobState = 'running' | 'done' | 'failed' | 'unknown';

export interface MediaJobStatus {
  state: MediaJobState;
  phase?: string;
  error?: string;
}

/** Runs the heavy media pipeline (transcode, keyframes, OCR) for one video version outside the Worker. */
export interface MediaJobs {
  /**
   * Starts (or, for the same `jobId`, re-confirms) the job. Resolves once the job is accepted; the outputs
   * appear under `outputPrefix` in storage, `analysis/media.json` last.
   */
  start(job: {
    jobId: string;
    versionId: string;
    sourceKey: string;
    outputPrefix: string;
  }): Promise<void>;
  status(jobId: string): Promise<MediaJobStatus>;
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

/** Speech-to-text, video analysis and embeddings (Workers AI now, Azure OpenAI later). */
export interface Ai {
  /** Transcribes one audio chunk; segment times are offset by `startMs` (the chunk's position in the video). */
  transcribe(audio: ArrayBuffer, startMs: number): Promise<Transcription>;
  /** One structured analysis call over transcript, screen text and keyframes. Throws AppError('validation') if the model cannot produce a valid answer. */
  analyze(input: AnalyzeInput): Promise<Analysis>;
  /** One 1024-dimensional vector per text, in order. */
  embed(texts: string[]): Promise<number[][]>;
}
