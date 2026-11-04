import { describe, expect, it } from 'vitest';
import type { RateLimiter } from './ports.js';
import {
  MAX_WATCHED_DELTA_MS,
  ViewerEventInput,
  enforceViewerEventLimit,
  normalizeEvent,
  statDeltaOf,
} from './tracking.js';

const ev = (
  o: Partial<{
    type: 'open' | 'play' | 'progress' | 'complete';
    positionMs: number;
    watchedDeltaMs: number;
  }> = {},
) => ({
  type: 'progress' as const,
  positionMs: 1000,
  watchedDeltaMs: 1000,
  ...o,
});

describe('ViewerEventInput', () => {
  const body = {
    videoId: '01JSEED00000000000000DATA0',
    type: 'progress',
    positionMs: 1,
    watchedDeltaMs: 1,
  };

  it('accepts an oversized delta (it is clamped later) but nothing else the wire schema refuses', () => {
    expect(ViewerEventInput.safeParse({ ...body, watchedDeltaMs: 60_000 }).success).toBe(true);
    expect(ViewerEventInput.safeParse({ ...body, watchedDeltaMs: -1 }).success).toBe(false);
    expect(ViewerEventInput.safeParse({ ...body, watchedDeltaMs: 1.5 }).success).toBe(false);
    expect(ViewerEventInput.safeParse({ ...body, positionMs: -1 }).success).toBe(false);
    expect(ViewerEventInput.safeParse({ ...body, type: 'seek' }).success).toBe(false);
    expect(ViewerEventInput.safeParse({ ...body, videoId: 'nope' }).success).toBe(false);
  });
});

describe('normalizeEvent', () => {
  it('clamps the delta to 15 s and the position into [0, duration]', () => {
    expect(normalizeEvent(ev({ watchedDeltaMs: 60_000 }), 90_000).watchedMs).toBe(
      MAX_WATCHED_DELTA_MS,
    );
    expect(MAX_WATCHED_DELTA_MS).toBe(15_000);
    expect(normalizeEvent(ev({ positionMs: 500_000 }), 90_000).positionMs).toBe(90_000);
    expect(normalizeEvent(ev({ positionMs: -5 }), 90_000).positionMs).toBe(0);
    expect(normalizeEvent(ev({ positionMs: 500_000 }), null).positionMs).toBe(500_000);
  });

  it('counts watch time only on progress and complete', () => {
    expect(normalizeEvent(ev({ type: 'open' }), 1e6).watchedMs).toBe(0);
    expect(normalizeEvent(ev({ type: 'play' }), 1e6).watchedMs).toBe(0);
    expect(normalizeEvent(ev({ type: 'progress' }), 1e6).watchedMs).toBe(1000);
    expect(normalizeEvent(ev({ type: 'complete' }), 1e6).watchedMs).toBe(1000);
  });
});

describe('normalizeEvent: complete', () => {
  it('latches completion only from 90% of the duration; earlier it counts as progress', () => {
    expect(normalizeEvent(ev({ type: 'complete', positionMs: 80_999 }), 90_000).type).toBe(
      'progress',
    );
    expect(normalizeEvent(ev({ type: 'complete', positionMs: 81_000 }), 90_000).type).toBe(
      'complete',
    );
    expect(normalizeEvent(ev({ type: 'complete', positionMs: 5_000_000 }), 90_000).type).toBe(
      'complete',
    );
    expect(normalizeEvent(ev({ type: 'complete', positionMs: 0 }), 90_000).watchedMs).toBe(1000);
  });
});

describe('statDeltaOf', () => {
  const n = (type: 'open' | 'play' | 'progress' | 'complete') =>
    statDeltaOf({ type, positionMs: 7, watchedMs: 3 });

  it('maps each event type to the counters it changes', () => {
    expect(n('open')).toEqual({ opens: 1 });
    expect(n('play')).toEqual({ plays: 1, positionMs: 7 });
    expect(n('progress')).toEqual({ watchedMs: 3, positionMs: 7 });
    expect(n('complete')).toEqual({ watchedMs: 3, positionMs: 7, completed: true });
  });
});

describe('enforceViewerEventLimit', () => {
  it('allows 120 per minute per session key and throws rate_limited beyond', async () => {
    const seen: unknown[] = [];
    const ok: RateLimiter = {
      hit: (key, limit, windowMs) => {
        seen.push({ key, limit, windowMs });
        return Promise.resolve({ allowed: true, retryAfterMs: 0 });
      },
    };
    await enforceViewerEventLimit(ok, 'abc');
    expect(seen).toEqual([{ key: 'viewer:events:abc', limit: 120, windowMs: 60_000 }]);
    const denied: RateLimiter = {
      hit: () => Promise.resolve({ allowed: false, retryAfterMs: 42 }),
    };
    await expect(enforceViewerEventLimit(denied, 'abc')).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
      details: { retryAfterMs: 42 },
    });
  });
});
