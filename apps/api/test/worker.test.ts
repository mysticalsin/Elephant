import { createExecutionContext, createScheduledController, env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import worker, { VisionMedia } from '../src/worker.js';
import { ORIGIN } from './helpers.js';

// Calls the Worker's fetch handler with the real test bindings (including ASSETS).
const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const get = (path: string, init?: RequestInit<IncomingRequestCfProperties>) =>
  worker.fetch(new IncomingRequest(`${ORIGIN}${path}`, init), env, createExecutionContext());

describe('worker wiring (test wrangler config: assets, run_worker_first)', () => {
  it('serves the SPA shell through the Worker with security headers', async () => {
    const res = await get('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Vision');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('strict-transport-security')).toBe(
      'max-age=63072000; includeSubDomains',
    );
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  });

  it('falls back to the SPA for client routes and sends no-referrer on /s/*', async () => {
    const res = await get('/s/some-token');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Vision');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('answers unknown /api paths with the JSON 404, not the SPA', async () => {
    const res = await get('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
  });

  it('mounts the admin upload routes behind the staff session', async () => {
    const res = await get('/api/admin/uploads/01ARYZ6S41TSV4RRFFQ69G5FAV');
    expect(res.status).toBe(401);
  });

  it('rejects an API POST without the CSRF header', async () => {
    const res = await get('/api/anything', { method: 'POST', headers: { Origin: ORIGIN } });
    expect(res.status).toBe(403);
  });

  it('serves /internal/storage through the Worker: 401 without a token, not the SPA', async () => {
    const res = await get('/internal/storage/videos/a/b');
    expect(res.status).toBe(401);
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('exports the media container class for the Durable Object binding', () => {
    expect(typeof VisionMedia).toBe('function');
  });

  it('fails fast when MEDIA_PROVIDER=container has no MEDIA binding', async () => {
    const container = { ...env, MEDIA_PROVIDER: 'container' };
    expect(() =>
      worker.fetch(new IncomingRequest(`${ORIGIN}/api/nope`), container, createExecutionContext()),
    ).toThrow(/MEDIA/);
  });

  it('starts with MEDIA_PROVIDER=container when the MEDIA binding exists', async () => {
    const container = {
      ...env,
      MEDIA_PROVIDER: 'container',
      MEDIA: {} as DurableObjectNamespace<VisionMedia>,
    };
    const res = await worker.fetch(
      new IncomingRequest(`${ORIGIN}/api/nope`),
      container,
      createExecutionContext(),
    );
    expect(res.status).toBe(404);
  });

  it('runs the scheduled handler without throwing', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const controller = createScheduledController({ cron: '0 3 * * *', scheduledTime: 0 });
    worker.scheduled(controller);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
