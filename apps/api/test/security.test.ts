import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@vision/core';
import { csrfHeaders, ORIGIN, testApp } from './helpers.js';

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const BASE_HEADERS = {
  'content-security-policy': CSP,
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

function expectSecurityHeaders(res: Response, referrerPolicy = 'strict-origin-when-cross-origin') {
  for (const [name, value] of Object.entries(BASE_HEADERS)) {
    expect(res.headers.get(name), name).toBe(value);
  }
  expect(res.headers.get('referrer-policy')).toBe(referrerPolicy);
}

function appWithRoutes() {
  const app = testApp();
  app.get('/api/ok', (c) => c.json({ ok: true }));
  app.post('/api/ok', (c) => c.json({ posted: true }));
  app.get('/api/forbidden', () => {
    throw new AppError('forbidden', 'nope', { reason: 'test' });
  });
  app.get('/api/boom', () => {
    throw new Error('secret internal detail');
  });
  app.get('/api/ip', (c) => c.json({ ip: c.var.ipPrefix }));
  return app;
}

afterEach(() => vi.restoreAllMocks());

describe('security headers', () => {
  it('are set on success, not-found, CSRF-rejected and error responses', async () => {
    const app = appWithRoutes();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const responses = [
      await app.request(`${ORIGIN}/api/ok`),
      await app.request(`${ORIGIN}/api/missing`),
      await app.request(`${ORIGIN}/not-an-api-path`),
      await app.request(`${ORIGIN}/api/ok`, { method: 'POST' }),
      await app.request(`${ORIGIN}/api/forbidden`),
      await app.request(`${ORIGIN}/api/boom`),
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 404, 404, 403, 403, 500]);
    for (const res of responses) expectSecurityHeaders(res);
  });

  it.each(['/s/abc', '/api/public/x', '/s', '/api/public', '/assets/index-abc.css'])(
    'sends Referrer-Policy: no-referrer on %s',
    async (path) => {
      const res = await testApp().request(`${ORIGIN}${path}`);
      expectSecurityHeaders(res, 'no-referrer');
    },
  );

  it.each(['/', '/library', '/api/ok', '/sample/abc', '/api/publicity', '/assetsx'])(
    'keeps the default Referrer-Policy on %s',
    async (path) => {
      const res = await appWithRoutes().request(`${ORIGIN}${path}`);
      expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    },
  );
});

describe('security headers cannot be overridden downstream', () => {
  const HOSTILE = {
    'Content-Security-Policy': "script-src 'unsafe-inline'",
    'Referrer-Policy': 'unsafe-url',
    'Strict-Transport-Security': 'max-age=0',
    'X-Frame-Options': 'ALLOWALL',
  };

  it('beats a handler that sets conflicting headers, including no-referrer on /s/*', async () => {
    const app = testApp();
    app.get('/api/hostile', (c) => c.json({}, 200, HOSTILE));
    app.get('/s/hostile', (c) => c.text('page', 200, HOSTILE));
    expectSecurityHeaders(await app.request(`${ORIGIN}/api/hostile`));
    expectSecurityHeaders(await app.request(`${ORIGIN}/s/hostile`), 'no-referrer');
  });

  it('beats an assets response that sets conflicting headers, including no-referrer on /s/*', async () => {
    const assets = async () => new Response('asset', { headers: HOSTILE });
    const app = testApp({}, { assets });
    expectSecurityHeaders(await app.request(`${ORIGIN}/library`));
    expectSecurityHeaders(await app.request(`${ORIGIN}/s/some-token`), 'no-referrer');
  });

  it('beats the headers of an error response', async () => {
    const app = testApp();
    app.get('/api/hostile-error', () => {
      throw new AppError('forbidden', 'nope');
    });
    app.onError((_err, c) => c.json({ error: { code: 'forbidden' } }, 403, HOSTILE));
    expectSecurityHeaders(await app.request(`${ORIGIN}/api/hostile-error`));
  });

  it('preserves every Set-Cookie header', async () => {
    const app = testApp();
    app.get('/api/cookies', (c) => {
      c.header('Set-Cookie', 'a=1; HttpOnly; Secure', { append: true });
      c.header('Set-Cookie', 'b=2; HttpOnly; Secure', { append: true });
      return c.json({});
    });
    const assets = async () => {
      const headers = new Headers();
      headers.append('Set-Cookie', 'c=3');
      headers.append('Set-Cookie', 'd=4');
      return new Response('asset', { headers });
    };
    const viaHandler = await app.request(`${ORIGIN}/api/cookies`);
    expect(viaHandler.headers.getSetCookie()).toEqual([
      'a=1; HttpOnly; Secure',
      'b=2; HttpOnly; Secure',
    ]);
    expectSecurityHeaders(viaHandler);
    const viaAssets = await testApp({}, { assets }).request(`${ORIGIN}/x`);
    expect(viaAssets.headers.getSetCookie()).toEqual(['c=3', 'd=4']);
  });
});

describe('CSRF protection', () => {
  const post = (path: string, headers: Record<string, string>) =>
    appWithRoutes().request(`${ORIGIN}${path}`, { method: 'POST', headers });

  it('rejects a state-changing request without X-Vision-Request', async () => {
    const res = await post('/api/auth/signout', { Origin: ORIGIN });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: 'forbidden', message: expect.any(String) },
    });
  });

  it('rejects a wrong X-Vision-Request value', async () => {
    expect(
      (await post('/api/auth/signout', { 'X-Vision-Request': '0', Origin: ORIGIN })).status,
    ).toBe(403);
  });

  it('rejects a cross-origin Origin', async () => {
    const res = await post('/api/auth/signout', {
      'X-Vision-Request': '1',
      Origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
  });

  it.each([
    'null',
    'https://vision.test.evil.example',
    'http://vision.test',
    'https://vision.test:8443',
  ])('rejects Origin %s', async (origin) => {
    expect(
      (await post('/api/auth/signout', { 'X-Vision-Request': '1', Origin: origin })).status,
    ).toBe(403);
  });

  it('rejects a missing Origin', async () => {
    expect((await post('/api/auth/signout', { 'X-Vision-Request': '1' })).status).toBe(403);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'guards %s even when no route exists',
    async (method) => {
      const res = await appWithRoutes().request(`${ORIGIN}/api/anything`, { method });
      expect(res.status).toBe(403);
    },
  );

  it('cannot be bypassed with a percent-encoded path', async () => {
    const res = await appWithRoutes().request(`${ORIGIN}/%61pi/ok`, { method: 'POST' });
    expect(res.status).toBe(403);
  });

  it('lets a same-origin request with the header through to routing', async () => {
    const res = await appWithRoutes().request(`${ORIGIN}/api/ok`, {
      method: 'POST',
      headers: csrfHeaders,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ posted: true });
  });

  it('falls through to the JSON 404 once the gate passes on an unknown route', async () => {
    const res = await post('/api/no-such-route', csrfHeaders);
    expect(res.status).toBe(404);
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])('does not require the header for %s', async (method) => {
    const res = await appWithRoutes().request(`${ORIGIN}/api/ok`, { method });
    expect(res.status).not.toBe(403);
  });

  it('exempts /internal/* (machine-to-machine, authenticated by token)', async () => {
    const res = await appWithRoutes().request(`${ORIGIN}/internal/anything`, { method: 'POST' });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
  });
});

describe('error handling', () => {
  it('returns a JSON 404 for an unknown /api route', async () => {
    const res = await appWithRoutes().request(`${ORIGIN}/api/x`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });

  it('maps a thrown AppError to its status without a stack', async () => {
    const res = await appWithRoutes().request(`${ORIGIN}/api/forbidden`);
    expect(res.status).toBe(403);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      error: { code: 'forbidden', message: 'nope', details: { reason: 'test' } },
    });
    expect(text).not.toMatch(/stack|\sat\s|\.ts/);
  });

  it('turns an unexpected error into an opaque 500 and logs it server-side', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await appWithRoutes().request(`${ORIGIN}/api/boom`);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: { code: 'internal' } });
    expect(text).not.toContain('secret internal detail');
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('static asset fallback', () => {
  const assets = vi.fn(async (req: Request) => new Response(`asset:${new URL(req.url).pathname}`));

  afterEach(() => assets.mockClear());

  it('serves non-API GET and HEAD requests through the assets handler', async () => {
    const app = testApp({}, { assets });
    const res = await app.request(`${ORIGIN}/library/abc`);
    expect(await res.text()).toBe('asset:/library/abc');
    expectSecurityHeaders(res);
    expect((await app.request(`${ORIGIN}/`, { method: 'HEAD' })).status).toBe(200);
  });

  it('never forwards /api/* or /internal/* to the assets handler', async () => {
    const app = testApp({}, { assets });
    expect((await app.request(`${ORIGIN}/api/nope`)).status).toBe(404);
    expect((await app.request(`${ORIGIN}/internal/nope`)).status).toBe(404);
    expect((await app.request(`${ORIGIN}/%61pi/nope`)).status).toBe(404);
    expect(assets).not.toHaveBeenCalled();
  });

  it('does not forward non-GET methods', async () => {
    const res = await testApp({}, { assets }).request(`${ORIGIN}/library`, { method: 'POST' });
    expect(res.status).toBe(404);
    expect(assets).not.toHaveBeenCalled();
  });

  it('adds the security headers even when the asset response has immutable headers', async () => {
    const immutable = vi.fn(async () => Response.redirect(`${ORIGIN}/elsewhere`, 302));
    const res = await testApp({}, { assets: immutable }).request(`${ORIGIN}/old`);
    expect(res.status).toBe(302);
    expectSecurityHeaders(res);
  });
});

describe('client IP prefix', () => {
  const ipFor = async (ip?: string) => {
    const res = await appWithRoutes().request(`${ORIGIN}/api/ip`, {
      headers: ip === undefined ? {} : { 'CF-Connecting-IP': ip },
    });
    return ((await res.json()) as { ip: string }).ip;
  };

  it('truncates IPv4 to /24', async () => {
    expect(await ipFor('203.0.113.77')).toBe('203.0.113.0/24');
  });

  it('truncates IPv6 to the first three hextets (/48)', async () => {
    expect(await ipFor('2001:db8:85a3:8d3:1319:8a2e:370:7348')).toBe('2001:db8:85a3::/48');
    expect(await ipFor('2001:DB8::1')).toBe('2001:db8:0::/48');
    expect(await ipFor('::1')).toBe('0:0:0::/48');
  });

  it('maps IPv4-mapped IPv6 to the IPv4 /24', async () => {
    expect(await ipFor('::ffff:203.0.113.77')).toBe('203.0.113.0/24');
  });

  it('is "unknown" when the header is missing or not an IP', async () => {
    expect(await ipFor()).toBe('unknown');
    expect(await ipFor('not-an-ip')).toBe('unknown');
    expect(await ipFor('999.1.1.1')).toBe('unknown');
    expect(await ipFor('1.2.3')).toBe('unknown');
    expect(await ipFor('1:2:3:4:5:6:7:8:9')).toBe('unknown');
  });
});
