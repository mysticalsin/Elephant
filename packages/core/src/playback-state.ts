import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/** Not persisted. Unknown stored values load as idle, so a corrupt value does not count watch time. */
export const PLAYBACK_STATE_VERSION = 1;

/** The most one event may claim: a frozen tab must not report minutes of watching it did not do. */
export const PLAYBACK_MAX_DELTA_MS = 15_000;

export type PlaybackState =
  | { version: typeof PLAYBACK_STATE_VERSION; status: 'idle' }
  | { version: typeof PLAYBACK_STATE_VERSION; status: 'playing'; since: number; started: true }
  | { version: typeof PLAYBACK_STATE_VERSION; status: 'paused'; started: boolean }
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

export function loadPlayback(stored: unknown): PlaybackState {
  if (!stored || typeof stored !== 'object') return initialPlayback();
  const record = stored as {
    version?: unknown;
    status?: unknown;
    since?: unknown;
    started?: unknown;
  };
  if (record.version !== PLAYBACK_STATE_VERSION) return initialPlayback();
  if (record.status === 'idle') return { version: PLAYBACK_STATE_VERSION, status: 'idle' };
  if (record.status === 'ended') return { version: PLAYBACK_STATE_VERSION, status: 'ended' };
  if (record.status === 'paused' && typeof record.started === 'boolean') {
    return { version: PLAYBACK_STATE_VERSION, status: 'paused', started: record.started };
  }
  if (
    record.status === 'playing' &&
    record.started === true &&
    typeof record.since === 'number' &&
    Number.isFinite(record.since)
  ) {
    return {
      version: PLAYBACK_STATE_VERSION,
      status: 'playing',
      since: record.since,
      started: true,
    };
  }
  return initialPlayback();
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
  if (event.type === 'stop' || event.type === 'destroy') {
    if (!Number.isFinite(positionMs) || positionMs < 0) positionMs = 0;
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
    if (state.status !== 'playing') return allowTransition(state);
    const beat = progress(state.since, now, positionMs);
    return allowTransition({ version: PLAYBACK_STATE_VERSION, status: 'paused', started: true }, [
      ...(beat ? [beat] : []),
      { type: 'stopHeartbeat' },
    ]);
  }

  if (event.type === 'end') {
    if (state.status !== 'playing') {
      return rejectTransition(MACHINE, state.status, event.type, 'only a playing video can end');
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
