import { AppError } from '@vision/core';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from './types.js';

/**
 * The media type, without parameters. `application/json; charset=utf-8` counts. A look-alike such as
 * `application/jsonx` does not. The comparison ignores case.
 */
function isJsonContentType(header: string | undefined): boolean {
  const media = header?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return media === 'application/json';
}

function requireJsonContentType(c: Context<AppEnv>): void {
  if (!isJsonContentType(c.req.header('content-type'))) {
    throw new AppError('validation', 'Content-Type must be application/json');
  }
}

/** Parses a JSON request body with a zod schema; anything malformed becomes a 400 `validation` error. */
export async function parseJson<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  requireJsonContentType(c);
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError('validation', 'Request body must be valid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('validation', 'Invalid request body', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return parsed.data;
}

/** Parses the query string with a zod schema; anything invalid becomes a 400 `validation` error. */
export function parseQuery<T>(c: Context<AppEnv>, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new AppError('validation', 'Invalid query', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return parsed.data;
}

/** Parses a `createdAt:id` cursor (already shape-checked by `CursorSchema`). */
export function parseCursor(raw: string | undefined): { at: number; id: string } | undefined {
  if (raw === undefined) return undefined;
  const [at, id] = raw.split(':');
  return { at: Number(at), id: id ?? '' };
}

export const cursorOf = (c: { at: number; id: string } | null): string | null =>
  c ? `${c.at}:${c.id}` : null;

/** A path parameter that must be a ULID; anything else cannot name a row, so it is a plain 404. */
export function idParam(c: Context<AppEnv>, name: string): string {
  const value = c.req.param(name) ?? '';
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(value)) throw new AppError('not_found', 'Not found');
  return value;
}

/** Like `parseJson`, but a request without a body is the empty object (for bodies whose fields are all optional). */
export async function parseOptionalJson<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown = {};
  const text = await c.req.text();
  if (text.trim() !== '') {
    requireJsonContentType(c);
    try {
      raw = JSON.parse(text);
    } catch {
      throw new AppError('validation', 'Request body must be valid JSON');
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('validation', 'Invalid request body', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return parsed.data;
}
