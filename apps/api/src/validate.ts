import { AppError } from '@vision/core';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from './types.js';

/** Parses a JSON request body with a zod schema; anything malformed becomes a 400 `validation` error. */
export async function parseJson<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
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
