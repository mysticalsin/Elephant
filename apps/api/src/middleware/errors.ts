import { AppError } from '@vision/core';
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../types.js';

/** `rate_limited` errors carry `details.retryAfterMs`; HTTP wants whole seconds, at least 1. */
function retryAfterOf(err: AppError): number | undefined {
  if (err.code !== 'rate_limited') return undefined;
  const ms = (err.details as { retryAfterMs?: unknown } | undefined)?.retryAfterMs;
  return typeof ms === 'number' && Number.isFinite(ms)
    ? Math.max(1, Math.ceil(ms / 1000))
    : undefined;
}

/** Error codes for the HTTP statuses Hono's own middleware (body limit, ...) can throw. */
const HTTP_ERROR_CODES: Readonly<Record<number, string>> = {
  400: 'validation',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  410: 'gone',
  411: 'length_required',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

/** Drizzle starts a failed query's message with this and appends the bound parameters to it. */
const QUERY_FAILURE = /^Failed query:/;

/**
 * What the log gets for an unhandled error: `Name: message` plus the stack without its first line (which repeats the
 * message). A failed query's message quotes its parameters (email addresses, token hashes), so for those only the
 * driver's own message is kept: it names the table and constraint, never a value.
 */
export function loggableError(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const quotesParams = QUERY_FAILURE.test(err.message);
  const message = quotesParams
    ? err.cause instanceof Error
      ? err.cause.message
      : 'query failed'
    : err.message;
  const stack = quotesParams ? '' : (err.stack ?? '').split('\n').slice(1).join('\n');
  return `${err.name}: ${message}${stack ? `\n${stack}` : ''}`;
}

/**
 * AppError and client-error HTTPException (Hono middleware such as bodyLimit) become the JSON error
 * body; anything else, including 5xx exceptions, is an opaque 500 (logged, never leaked).
 */
export const onError: ErrorHandler<AppEnv> = (err, c) => {
  if (err instanceof AppError) {
    const retryAfterSeconds = retryAfterOf(err);
    if (retryAfterSeconds !== undefined) c.header('Retry-After', String(retryAfterSeconds));
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details === undefined ? {} : { details: err.details }),
        },
      },
      err.status as ContentfulStatusCode,
    );
  }
  if (err instanceof HTTPException && err.status >= 400 && err.status < 500) {
    const code = HTTP_ERROR_CODES[err.status] ?? 'http_error';
    return c.json(
      { error: { code, message: err.message || code } },
      err.status as ContentfulStatusCode,
    );
  }
  // Log the route pattern, not the URL: paths can carry share tokens.
  console.error(`unhandled error in ${c.req.method} ${c.req.routePath}: ${loggableError(err)}`);
  return c.json({ error: { code: 'internal' } }, 500);
};

export const jsonNotFound: NotFoundHandler<AppEnv> = (c: Context<AppEnv>) =>
  c.json({ error: { code: 'not_found', message: 'Not found' } }, 404);
