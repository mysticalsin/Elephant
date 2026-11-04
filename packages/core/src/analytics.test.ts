import { describe, expect, it } from 'vitest';
import { completionRatio, summarizeViewing } from './index.js';

describe('completionRatio', () => {
  it('is max position over duration, clamped to 0..1', () => {
    expect(completionRatio(45_000, 90_000, false)).toBe(0.5);
    expect(completionRatio(120_000, 90_000, false)).toBe(1);
    expect(completionRatio(0, 90_000, false)).toBe(0);
  });
  it('falls back to the completed flag when the duration is unknown', () => {
    expect(completionRatio(10, null, false)).toBe(0);
    expect(completionRatio(10, 0, true)).toBe(1);
  });
  it('treats completed as fully watched', () => {
    expect(completionRatio(80_000, 90_000, true)).toBe(1);
  });
});

describe('summarizeViewing', () => {
  const viewers = [
    { id: 'v1', email: 'a@c.com', origin: 'invited' as const, firstVerifiedAt: 10, lastSeenAt: 50 },
    {
      id: 'v2',
      email: 'b@c.com',
      origin: 'forward' as const,
      firstVerifiedAt: 20,
      lastSeenAt: 30,
    },
    {
      id: 'v3',
      email: 'c@c.com',
      origin: 'forward' as const,
      firstVerifiedAt: 25,
      lastSeenAt: 25,
    },
  ];
  const stat = (
    viewerId: string,
    videoId: string,
    o: Partial<Record<string, number | boolean>>,
  ) => ({
    viewerId,
    videoId,
    opens: 1,
    plays: 1,
    watchedMs: 1000,
    maxPositionMs: 0,
    completed: false,
    ...o,
  });

  it('sums per viewer, maps completion per video and totals everything', () => {
    const out = summarizeViewing(
      viewers,
      [
        stat('v1', 'x', { opens: 2, plays: 1, watchedMs: 40_000, maxPositionMs: 45_000 }),
        stat('v1', 'y', { opens: 1, plays: 0, watchedMs: 0, maxPositionMs: 0 }),
        stat('v2', 'x', { opens: 1, plays: 2, watchedMs: 5000, maxPositionMs: 10_000 }),
      ],
      new Map([
        ['x', 90_000],
        ['y', null],
      ]),
    );
    expect(out.viewers[0]).toEqual({
      email: 'a@c.com',
      origin: 'invited',
      opens: 3,
      plays: 1,
      watchedMs: 40_000,
      completionByVideo: { x: 0.5, y: 0 },
      firstSeen: 10,
      lastSeen: 50,
    });
    expect(out.viewers[2]).toMatchObject({ email: 'c@c.com', opens: 0, completionByVideo: {} });
    expect(out.totals).toEqual({ opens: 4, plays: 3, watchedMs: 45_000, viewers: 3, forwards: 2 });
  });
});
