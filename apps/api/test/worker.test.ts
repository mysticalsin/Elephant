import { createExecutionContext, createScheduledController, env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import worker from '../src/worker.js';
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

  it('runs the scheduled handler without throwing', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const controller = createScheduledController({ cron: '0 3 * * *', scheduledTime: 0 });
    worker.scheduled(controller);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
