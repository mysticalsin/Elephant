import { describe, expect, it, vi } from 'vitest';
import {
  initialPlayback,
  loadPlayback,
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
  if (status === 'paused') return { version: 1, status: 'paused', started: true };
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

describe('playback watch-time', () => {
  it('accepts every legal pair in the cross product', () => {
    const statuses = ['idle', 'playing', 'paused', 'ended'] as const;
    let checked = 0;
    for (const status of statuses) {
      for (const event of events) {
        checked += 1;
        const result = transitionPlayback(sample(status), event);
        expect(result.ok, `${status} + ${event.type}`).toBe(true);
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

  it('round-trips a playing state and maps unknown storage to idle', () => {
    const playing = sample('playing');
    expect(loadPlayback(playing)).toEqual(playing);
    expect(loadPlayback({ version: 1, status: 'playing', started: true })).toEqual(
      initialPlayback(),
    );
    expect(loadPlayback({ version: 9, status: 'playing' })).toEqual(initialPlayback());
    expect(loadPlayback('playing')).toEqual(initialPlayback());
  });
});
