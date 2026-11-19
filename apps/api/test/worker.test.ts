import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext,
} from 'cloudflare:test';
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

  it('does not serve the page for a missing script', async () => {
    const missing = await get('/assets/missing.js');
    const body = await missing.text();
    expect(missing.status, body).toBe(404);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(missing.headers.get('content-type') ?? '').not.toContain('text/html');
    expect(body).not.toContain('<html');
    expect(body.toLowerCase()).not.toContain('vision');
    const page = await get('/library');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Vision');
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

  it('runs the retention job from the scheduled handler', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const now = Date.now();
    await env.DB.prepare('DELETE FROM otp_challenges').run();
    const insert = env.DB.prepare(
      `INSERT INTO otp_challenges (id, purpose, email, code_hash, expires_at, created_at) VALUES (?, 'staff', 'a@mantu.com', 'h', ?, ?)`,
    );
    await env.DB.batch([
      insert.bind('OLD', now, now - 25 * 3_600_000),
      insert.bind('NEW', now + 600_000, now - 3_600_000),
    ]);
    const ctx = createExecutionContext();
    worker.scheduled(
      createScheduledController({ cron: '0 3 * * *', scheduledTime: now }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    const left = await env.DB.prepare('SELECT id FROM otp_challenges').all<{ id: string }>();
    expect(left.results.map((r) => r.id)).toEqual(['NEW']);
    expect(log).toHaveBeenCalledWith(
      'retention.done',
      expect.stringContaining('"otpChallenges":1'),
    );
    log.mockRestore();
  });

  it('keeps the scheduled event open until the retention audit row is written', async () => {
    await env.DB.prepare(`DELETE FROM audit_log WHERE action = 'retention.run'`).run();
    const ctx = createExecutionContext();
    const returned = worker.scheduled(
      createScheduledController({ cron: '0 3 * * *', scheduledTime: Date.now() }),
      env,
      ctx,
    );
    expect(returned).toBeInstanceOf(Promise);
    await returned;
    const rows = await env.DB.prepare(
      `SELECT metadata FROM audit_log WHERE action = 'retention.run'`,
    ).all<{ metadata: string }>();
    expect(rows.results.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows.results[0]?.metadata);
    expect(text).not.toContain('@');
    expect(text).not.toContain('buyer');
  });
});
