import { MailerDisabledError } from '@vision/core';
import type { Context } from 'hono';
import type { AppEnv } from './types.js';

/**
 * Runs `work` AFTER the response on Workers (`waitUntil`), so lookups, issuance and sends cannot be told apart by
 * timing. Without an ExecutionContext (tests, Node) it runs inline. Failures are logged under `label` with the
 * error name only (never an address, code or token) and never surfaced: an error would reveal that work happened.
 */
export async function afterResponse(
  c: Context<AppEnv>,
  label: string,
  work: () => Promise<void>,
): Promise<void> {
  const task = work().catch((err: unknown) => {
    if (err instanceof MailerDisabledError) return; // delivery switched off: expected, still 202
    console.error(`${label} failed:`, err instanceof Error ? err.name : 'unknown');
  });
  let waitUntil: ((promise: Promise<unknown>) => void) | undefined;
  try {
    const ctx = c.executionCtx; // throws when the request carries no ExecutionContext
    waitUntil = (promise) => ctx.waitUntil(promise);
  } catch {
    waitUntil = undefined;
  }
  if (waitUntil) waitUntil(task);
  else await task;
}
