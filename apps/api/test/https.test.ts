import { describe, expect, it } from 'vitest';
import { httpsRedirect } from '../src/https.js';

const req = (url: string, method = 'GET') => new Request(url, { method });

describe('httpsRedirect (production serves TLS only)', () => {
  it('sends a plain-http GET or HEAD to the same address over https, permanently, keeping path and query', () => {
    for (const method of ['GET', 'HEAD']) {
      const res = httpsRedirect(req('http://vision.example/s/abc?x=1', method), 'production');
      expect(res?.status, method).toBe(308);
      expect(res?.headers.get('location')).toBe('https://vision.example/s/abc?x=1');
      expect(res?.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('refuses a plain-http request that writes (a body must not be sent in the clear and replayed)', async () => {
    const res = httpsRedirect(
      req('http://vision.example/api/auth/otp/request', 'POST'),
      'production',
    );
    expect(res?.status).toBe(403);
    expect(await res?.json()).toEqual({
      error: { code: 'https_required', message: expect.any(String) },
    });
  });

  it('lets https through, and every non-production environment (local development is plain http)', () => {
    expect(httpsRedirect(req('https://vision.example/'), 'production')).toBeNull();
    expect(httpsRedirect(req('http://localhost:8787/'), 'development')).toBeNull();
    expect(httpsRedirect(req('http://127.0.0.1:8799/'), 'e2e')).toBeNull();
  });
});
