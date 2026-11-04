import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { attachmentDisposition } from '../src/content-disposition.js';
import { sql } from 'drizzle-orm';
import { ORIGIN, testApp, testDeps } from './helpers.js';

afterEach(() => vi.restoreAllMocks());

describe('HTTPException handling', () => {
  function app() {
    const a = testApp();
    a.get('/api/limit', () => {
      throw new HTTPException(413, { message: 'Payload Too Large' });
    });
    a.get('/api/teapot', () => {
      throw new HTTPException(418);
    });
    a.get('/api/http-500', () => {
      throw new HTTPException(500, { message: 'secret internal detail' });
    });
    return a;
  }

  it('maps a client-error HTTPException to the JSON error format with its own status', async () => {
    const res = await app().request(`${ORIGIN}/api/limit`);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: { code: 'payload_too_large', message: 'Payload Too Large' },
    });
  });

  it('gives unmapped statuses a generic code and falls back to it as the message', async () => {
    const res = await app().request(`${ORIGIN}/api/teapot`);
    expect(res.status).toBe(418);
    expect(await res.json()).toEqual({ error: { code: 'http_error', message: 'http_error' } });
  });

  it('keeps a 5xx HTTPException opaque', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await app().request(`${ORIGIN}/api/http-500`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'internal' } });
  });
});

describe('attachmentDisposition', () => {
  it('keeps a plain name as is', () => {
    expect(attachmentDisposition('talk.mp4')).toBe(
      `attachment; filename="talk.mp4"; filename*=UTF-8''talk.mp4`,
    );
  });

  it('cannot be broken out of: quotes, backslashes, semicolons, percent signs and CR/LF', () => {
    const header = attachmentDisposition('a"b\\c;d%e\r\nSet-Cookie: x=1.mp4');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.startsWith('attachment; filename="a_b_c_d_e__Set-Cookie: x=1.mp4"; ')).toBe(true);
    expect(header).toContain(`filename*=UTF-8''a%22b%5Cc%3Bd%25e%0D%0ASet-Cookie%3A%20x%3D1.mp4`);
  });

  it('percent-encodes non-ASCII and the characters encodeURIComponent leaves alone', () => {
    expect(attachmentDisposition("l'été (1).mp4")).toContain(
      `filename*=UTF-8''l%27%C3%A9t%C3%A9%20%281%29.mp4`,
    );
  });

  it('survives lone surrogates and empty names', () => {
    expect(attachmentDisposition('x\uD800y.mp4')).toContain('x%EF%BF%BDy.mp4');
    expect(attachmentDisposition('')).toBe(`attachment; filename="download"; filename*=UTF-8''`);
  });
});

describe('error logging (no personal data in logs)', () => {
  it("logs a failed query's driver message but never the parameters Drizzle appends to it", async () => {
    const deps = testDeps();
    const app = testApp(deps);
    app.get('/api/db-fail', async () => {
      await deps.db.run(sql`SELECT * FROM no_such_table WHERE email = ${'jane.doe@client.com'}`);
      return new Response('unreachable');
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await app.request(`${ORIGIN}/api/db-fail`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'internal' } });
    const logged = spy.mock.calls
      .flat()
      .map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : String(x)))
      .join('\n');
    expect(logged).not.toContain('jane.doe@client.com');
    expect(logged).not.toContain('params:');
    expect(logged).toContain('no such table'); // still diagnosable
    expect(logged).toContain('GET /api/db-fail');
  });

  it('logs the name and message of an ordinary error', async () => {
    const app = testApp();
    app.get('/api/plain', () => {
      throw new TypeError('x is not a function');
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await app.request(`${ORIGIN}/api/plain`);
    expect(spy.mock.calls.flat().join(' ')).toContain('TypeError: x is not a function');
  });
});
