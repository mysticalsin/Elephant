import { describe, expect, it, vi } from 'vitest';
import {
  initialMediaPoll,
  loadMediaPoll,
  transitionMediaPoll,
  type MediaPollEvent,
  type MediaPollState,
  type MediaProviderFlag,
} from './media-poll.js';
import { applyTransition, type TransitionLog } from './state-machine.js';

const events: readonly MediaPollEvent[] = [
  { type: 'observeRunning' },
  { type: 'observeDone' },
  { type: 'observeFailed', phase: 'transcode' },
  { type: 'observeUnknown' },
  { type: 'timeExpired' },
];

function polling(restarted: boolean): MediaPollState {
  return { version: 1, status: 'polling', restarted, message: null };
}

const states: readonly MediaPollState[] = [
  polling(false),
  polling(true),
  { version: 1, status: 'done', restarted: false, message: null },
  { version: 1, status: 'failed', restarted: true, message: 'Media processing was lost twice' },
];

function legal(state: MediaPollState, event: MediaPollEvent, provider: MediaProviderFlag): boolean {
  if (state.status !== 'polling') return false;
  if (provider === 'fake') return event.type === 'observeDone' || event.type === 'timeExpired';
  return true;
}

describe('media job poll', () => {
  it('accepts every legal pair and rejects the rest, for both providers', () => {
    let checked = 0;
    for (const provider of ['container', 'fake'] as const) {
      for (const state of states) {
        for (const event of events) {
          checked += 1;
          const result = transitionMediaPoll(state, event, { provider });
          expect(result.ok, `${provider} ${state.status}/${state.restarted} + ${event.type}`).toBe(
            legal(state, event, provider),
          );
        }
      }
    }
    expect(checked).toBe(2 * states.length * events.length);
  });

  it('guard restartOnce: the first unknown restarts, the second fails', () => {
    const first = transitionMediaPoll(
      polling(false),
      { type: 'observeUnknown' },
      {
        provider: 'container',
      },
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.effects).toEqual(['restart']);
      expect(first.state.restarted).toBe(true);
      expect(first.state.status).toBe('polling');
    }
    const second = transitionMediaPoll(
      polling(true),
      { type: 'observeUnknown' },
      {
        provider: 'container',
      },
    );
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.state.message).toBe('Media processing was lost twice');
      expect(second.effects).toEqual([]);
    }
  });

  it('guard fakeProvider: unknown is rejected, done is allowed', () => {
    expect(
      transitionMediaPoll(initialMediaPoll(), { type: 'observeDone' }, { provider: 'fake' }).ok,
    ).toBe(true);
    expect(
      transitionMediaPoll(initialMediaPoll(), { type: 'observeUnknown' }, { provider: 'fake' }).ok,
    ).toBe(false);
    expect(
      transitionMediaPoll(initialMediaPoll(), { type: 'observeRunning' }, { provider: 'container' })
        .ok,
    ).toBe(true);
  });

  it('keeps the admin-facing failure text and drops a phase that is not a token', () => {
    const named = transitionMediaPoll(
      initialMediaPoll(),
      { type: 'observeFailed', phase: 'transcode' },
      { provider: 'container' },
    );
    expect(named.ok).toBe(true);
    if (named.ok) expect(named.state.message).toBe('Media processing failed during transcode');
    const dirty = transitionMediaPoll(
      initialMediaPoll(),
      { type: 'observeFailed', phase: 'ffmpeg /secret' },
      { provider: 'container' },
    );
    expect(dirty.ok).toBe(true);
    if (dirty.ok) expect(dirty.state.message).toBe('Media processing failed');
  });

  it('logs a second observation after done and stays done', () => {
    const done: MediaPollState = { version: 1, status: 'done', restarted: false, message: null };
    const log = vi.fn<TransitionLog>();
    const applied = applyTransition(
      done,
      transitionMediaPoll(done, { type: 'observeUnknown' }, { provider: 'container' }),
      log,
    );
    expect(applied.state.status).toBe('done');
    expect(applied.effects).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'media-poll', from: 'done' }),
    );
  });

  it('round-trips a polling state and maps unknown storage to failed', () => {
    const state = polling(true);
    expect(loadMediaPoll(state)).toEqual(state);
    expect(loadMediaPoll({ version: 4, status: 'polling' }).status).toBe('failed');
    expect(loadMediaPoll('done').status).toBe('failed');
    expect(loadMediaPoll(null).status).toBe('failed');
  });
});
