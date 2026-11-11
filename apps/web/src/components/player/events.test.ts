import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlaybackTracker, type PlayerEvent } from './events';

describe('PlaybackTracker', () => {
  let position = 0;
  let events: PlayerEvent[];
  let tracker: PlaybackTracker;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    position = 0;
    events = [];
    tracker = new PlaybackTracker(
      (e) => events.push(e),
      () => position,
    );
  });
  afterEach(() => {
    tracker.destroy();
    vi.useRealTimers();
  });

  const play = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    position += ms;
  };

  it('emits play once on first playback, then progress every 10 s with the played wall-time', async () => {
    tracker.playing();
    expect(events).toEqual([{ type: 'play', positionMs: 0, watchedDeltaMs: 0 }]);
    position = 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events[1]).toEqual({ type: 'progress', positionMs: 10_000, watchedDeltaMs: 10_000 });
    position = 20_000;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events[2]).toEqual({ type: 'progress', positionMs: 20_000, watchedDeltaMs: 10_000 });
    expect(events.filter((e) => e.type === 'play')).toHaveLength(1);
  });

  it('flushes a progress event with the actual time played when paused', async () => {
    tracker.playing();
    await play(4_200);
    tracker.stopped();
    expect(events.at(-1)).toEqual({ type: 'progress', positionMs: 4_200, watchedDeltaMs: 4_200 });
    // Nothing more is counted while paused, and a second stop adds nothing.
    await vi.advanceTimersByTimeAsync(30_000);
    tracker.stopped();
    expect(events).toHaveLength(2);
  });

  it('does not count time spent buffering or paused as watched', async () => {
    tracker.playing();
    await play(3_000);
    tracker.stopped(); // buffering stalls the video
    await vi.advanceTimersByTimeAsync(5_000);
    tracker.playing();
    await play(2_000);
    tracker.stopped();
    const watched = events.filter((e) => e.type === 'progress').map((e) => e.watchedDeltaMs);
    expect(watched).toEqual([3_000, 2_000]);
  });

  it('reports the playhead at the pause when a stall already stopped the clock', async () => {
    tracker.playing();
    await play(400);
    tracker.stopped(); // `waiting` during a startup stall, at 400ms
    // The element does not fire `playing` again, but the picture keeps moving.
    position = 2_234;
    tracker.stopped(); // the viewer's pause
    const reported = events.at(-1)?.positionMs ?? 0;
    expect(Math.abs(reported - position)).toBeLessThan(600);
    expect(events.filter((e) => e.type === 'progress').map((e) => e.watchedDeltaMs)).toEqual([
      400, 0,
    ]);
  });

  it('does not emit play again after a mere resume, but does after the video has ended', async () => {
    tracker.playing();
    await play(1_000);
    tracker.stopped();
    tracker.playing();
    expect(events.filter((e) => e.type === 'play')).toHaveLength(1);
    await play(1_000);
    tracker.ended(2_000);
    expect(events.at(-1)).toEqual({ type: 'complete', positionMs: 2_000, watchedDeltaMs: 0 });
    tracker.playing();
    expect(events.at(-1)).toMatchObject({ type: 'play' });
    expect(events.filter((e) => e.type === 'play')).toHaveLength(2);
  });

  it('emits complete once when the element pauses and then ends', () => {
    tracker.playing();
    tracker.stopped();
    tracker.ended(2_000);
    expect(events.at(-1)).toMatchObject({ type: 'complete', positionMs: 2_000 });
    tracker.ended(2_000);
    expect(events.filter((e) => e.type === 'complete')).toHaveLength(1);
  });

  it('flushes the remaining watch time before complete', async () => {
    tracker.playing();
    await play(2_500);
    tracker.ended(2_500);
    expect(events.slice(-2)).toEqual([
      { type: 'progress', positionMs: 2_500, watchedDeltaMs: 2_500 },
      { type: 'complete', positionMs: 2_500, watchedDeltaMs: 0 },
    ]);
  });

  it('caps a progress delta at 15 s even if the page was frozen', async () => {
    tracker.playing();
    vi.setSystemTime(Date.now() + 120_000); // the tab slept; timers did not fire
    tracker.stopped();
    expect(events.at(-1)?.watchedDeltaMs).toBe(15_000);
  });

  it('flush reports the time so far and keeps counting (a hidden tab that carries on playing)', async () => {
    tracker.playing();
    await play(3_000);
    tracker.flush();
    expect(events.at(-1)).toEqual({ type: 'progress', positionMs: 3_000, watchedDeltaMs: 3_000 });
    await play(2_000);
    tracker.stopped();
    expect(events.at(-1)).toEqual({ type: 'progress', positionMs: 5_000, watchedDeltaMs: 2_000 });
    tracker.flush();
    expect(events).toHaveLength(3);
  });

  it('stops its interval when destroyed', async () => {
    tracker.playing();
    tracker.destroy();
    const count = events.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events).toHaveLength(count);
  });
});
