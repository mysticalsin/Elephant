import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, createRateLimiter, type Db } from '../src/index.js';

const db: Db = createDb(env.DB);

const WINDOW = 15 * 60 * 1000;

const time = { now: 1_700_000_000_000 };
const limiter = createRateLimiter(db, { now: () => time.now });

beforeEach(async () => {
  time.now = 1_700_000_000_000;
  await env.DB.prepare('DELETE FROM rate_limits').run();
});

async function rowFor(key: string) {
  return env.DB.prepare('SELECT window_start, count FROM rate_limits WHERE key = ?')
    .bind(key)
    .first<{
      window_start: number;
      count: number;
    }>();
}

describe('createRateLimiter', () => {
  it('allows 5 hits then denies the 6th with a positive retryAfterMs', async () => {
    for (let i = 0; i < 5; i++) {
      expect(await limiter.hit('k', 5, WINDOW)).toEqual({ allowed: true, retryAfterMs: 0 });
    }
    const denied = await limiter.hit('k', 5, WINDOW);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(WINDOW);
  });

  it('reports the time left in the current window', async () => {
    await limiter.hit('k', 1, WINDOW);
    time.now += 5 * 60 * 1000;
    expect(await limiter.hit('k', 1, WINDOW)).toEqual({
      allowed: false,
      retryAfterMs: 10 * 60 * 1000,
    });
    time.now += WINDOW - 5 * 60 * 1000 - 1;
    expect(await limiter.hit('k', 1, WINDOW)).toEqual({ allowed: false, retryAfterMs: 1 });
  });

  it('starts a fresh window once windowMs has elapsed', async () => {
    for (let i = 0; i < 6; i++) await limiter.hit('k', 5, WINDOW);
    time.now += WINDOW;
    expect(await limiter.hit('k', 5, WINDOW)).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(await rowFor('k')).toEqual({ window_start: time.now, count: 1 });
    for (let i = 0; i < 4; i++) expect((await limiter.hit('k', 5, WINDOW)).allowed).toBe(true);
    expect((await limiter.hit('k', 5, WINDOW)).allowed).toBe(false);
  });

  it('keeps the window anchored at its first hit (fixed window, not sliding)', async () => {
    const start = time.now;
    await limiter.hit('k', 5, WINDOW);
    time.now += 60_000;
    await limiter.hit('k', 5, WINDOW);
    expect((await rowFor('k'))?.window_start).toBe(start);
  });

  it('tracks keys independently', async () => {
    for (let i = 0; i < 5; i++) await limiter.hit('a', 5, WINDOW);
    expect((await limiter.hit('a', 5, WINDOW)).allowed).toBe(false);
    expect((await limiter.hit('b', 5, WINDOW)).allowed).toBe(true);
  });

  it('is atomic under concurrency: exactly `limit` of N parallel hits are allowed', async () => {
    const results = await Promise.all(
      Array.from({ length: 30 }, () => limiter.hit('burst', 10, WINDOW)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results.filter((r) => !r.allowed)).toHaveLength(20);
    expect((await rowFor('burst'))?.count).toBe(30);
  });

  it('is atomic across a window reset too', async () => {
    await limiter.hit('burst', 3, WINDOW);
    time.now += WINDOW;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => limiter.hit('burst', 3, WINDOW)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
    expect((await rowFor('burst'))?.count).toBe(10);
  });
});
