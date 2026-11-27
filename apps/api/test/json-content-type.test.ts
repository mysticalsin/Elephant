import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { onError } from '../src/middleware/errors.js';
import type { AppEnv } from '../src/types.js';
import { parseOptionalJson } from '../src/validate.js';
import { csrfHeaders, ORIGIN, testApp } from './helpers.js';

const EMAIL = 'ada@mantu.com';

function requestCode(contentType: string | undefined) {
  const headers: Record<string, string> = {
    ...csrfHeaders,
    'CF-Connecting-IP': '203.0.113.44',
  };
  if (contentType !== undefined) headers['Content-Type'] = contentType;
  return testApp().request(`${ORIGIN}/api/auth/otp/request`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: EMAIL }),
  });
}

beforeEach(async () => {
  await env.DB.batch(
    ['sessions', 'otp_challenges', 'dev_outbox', 'rate_limits'].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

describe('JSON content type', () => {
  it.each(['text/plain', 'application/xml', 'application/jsonx', undefined])(
    'refuses a staff code request whose type is %s',
    async (contentType) => {
      const res = await requestCode(contentType);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: { code: 'validation', message: 'Content-Type must be application/json' },
      });
    },
  );

  it.each([
    'application/json',
    'application/json; charset=utf-8',
    'Application/JSON;charset=UTF-8',
  ])('accepts a staff code request with %s', async (contentType) => {
    const res = await requestCode(contentType);
    expect(res.status).toBe(202);
  });

  it('still refuses a cross-site text/plain post before the body is read', async () => {
    const res = await testApp().request(`${ORIGIN}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.test' },
      body: JSON.stringify({ email: EMAIL }),
    });
    expect(res.status).toBe(403);
  });
});

describe('optional JSON body', () => {
  const app = new Hono<AppEnv>();
  app.onError(onError);
  app.post('/optional', async (c) => {
    const body = await parseOptionalJson(c, z.object({ native: z.boolean().optional() }));
    return c.json({ native: body.native ?? false });
  });

  it('keeps an empty body with no content type', async () => {
    const res = await app.request('https://vision.test/optional', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ native: false });
  });

  it('refuses a text/plain body instead of parsing it', async () => {
    const res = await app.request('https://vision.test/optional', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ native: true }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: 'validation', message: 'Content-Type must be application/json' },
    });
  });

  it('reads an application/json body', async () => {
    const res = await app.request('https://vision.test/optional', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ native: true }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ native: true });
  });
});
