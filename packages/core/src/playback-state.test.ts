import { describe, expect, it, vi } from 'vitest';
import {
  initialPlayback,
  transitionPlayback,
  type PlaybackEvent,
  type PlaybackState,
} from './playback-state.js';
import { applyTransition, type TransitionLog } from './state-machine.js';

const NOW = 5_000;
const AT = 1_200;

function sample(status: PlaybackState['status']): PlaybackState {
  if (status === 'playing') {
    return { version: 1, status: 'playing', since: 1_000, started: true };
  }
  if (status === 'paused') {
    return { version: 1, status: 'paused', started: true, reportedMs: AT };
  }
  if (status === 'ended') return { version: 1, status: 'ended' };
  return { version: 1, status: 'idle' };
}

const events: readonly PlaybackEvent[] = [
  { type: 'play', now: NOW, positionMs: AT },
  { type: 'stop', now: NOW, positionMs: AT },
  { type: 'end', now: NOW, positionMs: AT },
  { type: 'flush', now: NOW, positionMs: AT },
  { type: 'destroy', now: NOW, positionMs: AT },
];

const PROGRESS = { type: 'progress' as const, positionMs: AT, watchedDeltaMs: 4_000 };
const PLAY = { type: 'play' as const, positionMs: AT };
const HEARTBEAT = { type: 'startHeartbeat' as const };
const STOP_CLOCK = { type: 'stopHeartbeat' as const };
const COMPLETE = { type: 'complete' as const, positionMs: AT };

/** Legal rows only. `end` counts a view once, from playing. The element emits stop, flush and destroy outside playing; those stay put and do nothing. */
function playbackOutcome(
  status: PlaybackState['status'],
  event: PlaybackEvent,
): { status: PlaybackState['status']; effects: readonly object[] } | null {
  if (event.type === 'play') {
    if (status === 'playing') return { status: 'playing', effects: [] };
    if (status === 'paused') return { status: 'playing', effects: [HEARTBEAT] };
    return { status: 'playing', effects: [PLAY, HEARTBEAT] };
  }
  if (event.type === 'flush') {
    if (status !== 'playing') return { status, effects: [] };
    return { status: 'playing', effects: [PROGRESS] };
  }
  if (event.type === 'stop' || event.type === 'destroy') {
    if (status !== 'playing') return { status, effects: [] };
    return { status: 'paused', effects: [PROGRESS, STOP_CLOCK] };
  }
  if (status === 'playing') return { status: 'ended', effects: [PROGRESS, STOP_CLOCK, COMPLETE] };
  // The element pauses as it finishes, then fires ended. That still counts once.
  if (status === 'paused') return { status: 'ended', effects: [COMPLETE] };
  return null;
}

describe('playback watch-time', () => {
  it('checks the landing state and the effects of every pair', () => {
    const statuses = ['idle', 'playing', 'paused', 'ended'] as const;
    let checked = 0;
    for (const status of statuses) {
      for (const event of events) {
        checked += 1;
        const result = transitionPlayback(sample(status), event);
        const expected = playbackOutcome(status, event);
        expect(result.ok, `${status} + ${event.type}`).toBe(expected !== null);
        if (result.ok && expected) {
          expect(result.state.status, `${status} + ${event.type}`).toBe(expected.status);
          expect(result.effects, `${status} + ${event.type}`).toEqual(expected.effects);
        } else if (!result.ok) {
          expect(result.machine).toBe('playback');
          expect(result.from).toBe(status);
        }
      }
    }
    expect(checked).toBe(statuses.length * events.length);
  });

  it('guard nonNegativePosition: a real position is allowed and a negative one is denied from every state', () => {
    const statuses = ['idle', 'playing', 'paused', 'ended'] as const;
    for (const status of statuses) {
      expect(transitionPlayback(sample(status), { type: 'play', now: NOW, positionMs: 0 }).ok).toBe(
        true,
      );
      const denied = transitionPlayback(sample(status), {
        type: 'play',
        now: NOW,
        positionMs: -1,
      });
      expect(denied.ok, status).toBe(false);
    }
  });

  it('emits play once, and a second play while playing stays there', () => {
    const started = transitionPlayback(initialPlayback(), {
      type: 'play',
      now: NOW,
      positionMs: 0,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.effects).toEqual([{ type: 'play', positionMs: 0 }, { type: 'startHeartbeat' }]);
    const again = transitionPlayback(started.state, {
      type: 'play',
      now: NOW + 10,
      positionMs: 10,
    });
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.state).toBe(started.state);
      expect(again.effects).toEqual([]);
    }
  });

  it('a later stop reports a playhead that moved after the clock stopped', () => {
    const playing = sample('playing');
    const stalled = transitionPlayback(playing, { type: 'stop', now: NOW, positionMs: 400 });
    expect(stalled.ok).toBe(true);
    if (!stalled.ok) return;
    const paused = transitionPlayback(stalled.state, {
      type: 'stop',
      now: NOW + 1_800,
      positionMs: 2_234,
    });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(paused.state.status).toBe('paused');
    expect(paused.effects).toEqual([{ type: 'progress', positionMs: 2_234, watchedDeltaMs: 0 }]);
    const same = transitionPlayback(paused.state, {
      type: 'stop',
      now: NOW + 1_801,
      positionMs: 2_234,
    });
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.effects).toEqual([]);
  });

  it('does not emit play again on resume, and does after ended', () => {
    const playing = sample('playing');
    const paused = transitionPlayback(playing, { type: 'stop', now: NOW, positionMs: AT });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    const resumed = transitionPlayback(paused.state, {
      type: 'play',
      now: NOW + 1,
      positionMs: AT,
    });
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.effects).toEqual([{ type: 'startHeartbeat' }]);
    const ended = transitionPlayback(resumed.state, { type: 'end', now: NOW + 2, positionMs: AT });
    expect(ended.ok).toBe(true);
    if (!ended.ok) return;
    expect(ended.state.status).toBe('ended');
    expect(ended.effects.at(-1)).toEqual({ type: 'complete', positionMs: AT });
    const next = transitionPlayback(ended.state, { type: 'play', now: NOW + 3, positionMs: 0 });
    expect(next.ok).toBe(true);
    if (next.ok) expect(next.effects[0]).toEqual({ type: 'play', positionMs: 0 });
  });

  it('caps a frozen-tab delta at 15 seconds', () => {
    const result = transitionPlayback(sample('playing'), {
      type: 'stop',
      now: 1_000 + 120_000,
      positionMs: 0,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.effects[0]).toEqual({
        type: 'progress',
        positionMs: 0,
        watchedDeltaMs: 15_000,
      });
    }
  });

  it('stops counting when stop or destroy is given a position that is not a number', () => {
    const playing = sample('playing');
    for (const type of ['stop', 'destroy'] as const) {
      const result = transitionPlayback(playing, {
        type,
        now: Number.NaN,
        positionMs: Number.NaN,
      });
      expect(result.ok, type).toBe(true);
      if (!result.ok) return;
      expect(result.state.status).toBe('paused');
      expect(result.effects).toContainEqual({ type: 'stopHeartbeat' });
    }
    const negative = transitionPlayback(playing, { type: 'stop', now: NOW, positionMs: -1 });
    expect(negative.ok).toBe(true);
    if (negative.ok) expect(negative.state.status).toBe('paused');
    expect(
      transitionPlayback(playing, { type: 'flush', now: NOW, positionMs: Number.NaN }).ok,
    ).toBe(false);
    expect(transitionPlayback(playing, { type: 'play', now: Number.NaN, positionMs: 0 }).ok).toBe(
      false,
    );
  });

  it('logs a negative position and does not start counting', () => {
    const log = vi.fn<TransitionLog>();
    const idle = initialPlayback();
    const applied = applyTransition(
      idle,
      transitionPlayback(idle, { type: 'play', now: NOW, positionMs: -5 }),
      log,
    );
    expect(applied.state).toEqual(idle);
    expect(applied.effects).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'playback', event: 'play' }),
    );
  });
});
