import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/** Not persisted. */
export const PLAYBACK_STATE_VERSION = 1;

/** The most one event may claim: a frozen tab must not report minutes of watching it did not do. */
export const PLAYBACK_MAX_DELTA_MS = 15_000;

export type PlaybackState =
  | { version: typeof PLAYBACK_STATE_VERSION; status: 'idle' }
  | { version: typeof PLAYBACK_STATE_VERSION; status: 'playing'; since: number; started: true }
  | {
      version: typeof PLAYBACK_STATE_VERSION;
      status: 'paused';
      started: boolean;
      /** Playhead last reported. A later stop uses it when the picture has moved. */
      reportedMs: number;
    }
  | { version: typeof PLAYBACK_STATE_VERSION; status: 'ended' };

export type PlaybackEffect =
  | { type: 'play'; positionMs: number }
  | { type: 'progress'; positionMs: number; watchedDeltaMs: number }
  | { type: 'complete'; positionMs: number }
  | { type: 'startHeartbeat' }
  | { type: 'stopHeartbeat' };

export type PlaybackEvent =
  | { type: 'play'; now: number; positionMs: number }
  | { type: 'stop'; now: number; positionMs: number }
  | { type: 'end'; now: number; positionMs: number }
  | { type: 'flush'; now: number; positionMs: number }
  | { type: 'destroy'; now: number; positionMs: number };

export const PLAYBACK_STATUSES = ['idle', 'playing', 'paused', 'ended'] as const;
export type PlaybackStatus = (typeof PLAYBACK_STATUSES)[number];

const MACHINE = 'playback';

export function initialPlayback(): PlaybackState {
  return { version: PLAYBACK_STATE_VERSION, status: 'idle' };
}

function finitePosition(positionMs: number, now: number): boolean {
  return Number.isFinite(positionMs) && positionMs >= 0 && Number.isFinite(now);
}

function delta(since: number, now: number): number {
  return Math.min(PLAYBACK_MAX_DELTA_MS, Math.max(0, now - since));
}

function progress(
  since: number,
  now: number,
  positionMs: number,
): Extract<PlaybackEffect, { type: 'progress' }> | null {
  const watchedDeltaMs = delta(since, now);
  if (watchedDeltaMs <= 0) return null;
  return { type: 'progress', positionMs: Math.round(positionMs), watchedDeltaMs };
}

/**
 * Watch time between play and stop. A second play while already playing stays playing and does
 * not emit another play. The caller decides whether to send the effects; this machine does not.
 */
export function transitionPlayback(
  state: PlaybackState,
  event: PlaybackEvent,
): TransitionResult<PlaybackState, PlaybackEffect> {
  // Stop and destroy must halt the clock even when the element reports a bad position.
  // Play, flush and end still require a real position, so they cannot invent watch time.
  let positionMs = event.positionMs;
  let now = event.now;
  const positionWasReal = Number.isFinite(positionMs) && positionMs >= 0;
  if (event.type === 'stop' || event.type === 'destroy') {
    if (!positionWasReal) positionMs = 0;
    if (!Number.isFinite(now)) now = state.status === 'playing' ? state.since : 0;
  } else if (!finitePosition(positionMs, now)) {
    return rejectTransition(
      MACHINE,
      state.status,
      event.type,
      'position and time must be finite and the position must not be negative',
    );
  }
  positionMs = Math.round(positionMs);

  if (event.type === 'play') {
    if (state.status === 'playing') return allowTransition(state);
    const effects: PlaybackEffect[] = [];
    if (state.status !== 'paused' || state.started === false) {
      effects.push({ type: 'play', positionMs });
    }
    effects.push({ type: 'startHeartbeat' });
    return allowTransition(
      { version: PLAYBACK_STATE_VERSION, status: 'playing', since: now, started: true },
      effects,
    );
  }

  if (event.type === 'flush') {
    if (state.status !== 'playing') return allowTransition(state);
    const beat = progress(state.since, now, positionMs);
    return allowTransition({ ...state, since: now }, beat ? [beat] : []);
  }

  if (event.type === 'stop' || event.type === 'destroy') {
    // `waiting` stops the clock at the stall. The element can then keep moving without
    // another `playing` event. The viewer's pause is a second stop: report where the
    // picture actually is. The gap was not being counted, so it adds no watch time.
    if (
      state.status === 'paused' &&
      state.started &&
      positionWasReal &&
      positionMs !== state.reportedMs
    ) {
      return allowTransition({ ...state, reportedMs: positionMs }, [
        { type: 'progress', positionMs, watchedDeltaMs: 0 },
      ]);
    }
    if (state.status !== 'playing') return allowTransition(state);
    const beat = progress(state.since, now, positionMs);
    return allowTransition(
      {
        version: PLAYBACK_STATE_VERSION,
        status: 'paused',
        started: true,
        reportedMs: positionMs,
      },
      [...(beat ? [beat] : []), { type: 'stopHeartbeat' }],
    );
  }

  if (event.type === 'end') {
    // The element fires pause, then ended. The pause has already stopped the clock.
    if (state.status === 'paused' && state.started) {
      return allowTransition({ version: PLAYBACK_STATE_VERSION, status: 'ended' }, [
        { type: 'complete', positionMs },
      ]);
    }
    if (state.status !== 'playing') {
      return rejectTransition(
        MACHINE,
        state.status,
        event.type,
        'only a playing or paused view can end',
      );
    }
    const beat = progress(state.since, now, positionMs);
    return allowTransition({ version: PLAYBACK_STATE_VERSION, status: 'ended' }, [
      ...(beat ? [beat] : []),
      { type: 'stopHeartbeat' },
      { type: 'complete', positionMs },
    ]);
  }

  const _exhaustive: never = event;
  return rejectTransition(
    MACHINE,
    state.status,
    'unknown',
    `unknown playback event (${_exhaustive})`,
  );
}
