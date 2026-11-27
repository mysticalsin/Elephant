import { USE_CASE_SAVE_CONFLICT } from '@vision/core';
import { ApiError } from './api';

/** Keeps the newest updatedAt the form has seen. An older read does not replace it. */
export function advanceUpdatedAt(seen: number, next: number): number {
  return next > seen ? next : seen;
}

/**
 * Sends the updatedAt the form read when the patch replaces use cases.
 * A patch of any other column is left as the caller built it.
 */
export function withUseCaseToken(
  changes: Record<string, unknown>,
  updatedAt: number,
): Record<string, unknown> {
  if (!Object.prototype.hasOwnProperty.call(changes, 'useCaseIds')) return changes;
  return { ...changes, expectedUpdatedAt: updatedAt };
}

/** A 409 on this save is the lost-update message. Other errors keep the server text. */
export function saveErrorText(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) return USE_CASE_SAVE_CONFLICT;
  return err instanceof ApiError && err.message ? err.message : 'Try again.';
}
