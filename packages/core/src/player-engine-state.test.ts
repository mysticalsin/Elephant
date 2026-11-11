import { describe, expect, it, vi } from 'vitest';
import {
  PLAYER_ENGINE_STATUSES,
  initialPlayerEngine,
  loadPlayerEngine,
  transitionPlayerEngine,
  type PlayerEngineEvent,
  type PlayerEngineState,
  type PlayerEngineStatus,
} from './player-engine-state.js';
import { applyTransition, type TransitionLog } from './state-machine.js';

const LEVEL = { index: 0, height: 480, bitrate: 1_000 };

function at(status: PlayerEngineStatus): PlayerEngineState {
  if (status === 'error') {
    return {
      version: 1,
      status: 'error',
      error: 'media',
      levels: [LEVEL],
      chosen: -1,
      active: -1,
    };
  }
  if (status === 'ready') {
    return { version: 1, status: 'ready', levels: [LEVEL], chosen: -1, active: 0 };
  }
  return initialPlayerEngine();
}

const events: readonly PlayerEngineEvent[] = [
  { type: 'reset' },
  { type: 'manifest', levels: [LEVEL] },
  { type: 'level', active: 0 },
  { type: 'choose', chosen: -1 },
  { type: 'fail', error: 'network' },
  { type: 'unsupported' },
];

function legal(status: PlayerEngineStatus, event: PlayerEngineEvent): boolean {
  if (event.type === 'manifest') return status !== 'error';
  if (event.type === 'unsupported') return status === 'loading';
  return true;
}

describe('player engine', () => {
  it('accepts every legal pair and rejects the rest of the cross product', () => {
    let checked = 0;
    for (const status of PLAYER_ENGINE_STATUSES) {
      for (const event of events) {
        checked += 1;
        const result = transitionPlayerEngine(at(status), event);
        expect(result.ok, `${status} + ${event.type}`).toBe(legal(status, event));
      }
    }
    expect(checked).toBe(PLAYER_ENGINE_STATUSES.length * events.length);
  });

  it('guard manifestAfterFailure: manifest is allowed while loading and denied after a failure', () => {
    expect(transitionPlayerEngine(at('loading'), { type: 'manifest', levels: [] }).ok).toBe(true);
    expect(transitionPlayerEngine(at('error'), { type: 'manifest', levels: [LEVEL] }).ok).toBe(
      false,
    );
  });

  it('guard chooseInList: Auto is allowed, and an index is allowed only when that rendition exists', () => {
    expect(transitionPlayerEngine(at('ready'), { type: 'choose', chosen: -1 }).ok).toBe(true);
    expect(transitionPlayerEngine(at('ready'), { type: 'choose', chosen: 0 }).ok).toBe(true);
    expect(transitionPlayerEngine(initialPlayerEngine(), { type: 'choose', chosen: 0 }).ok).toBe(
      false,
    );
  });

  it('guard supportKnownUpFront: unsupported is allowed only from loading', () => {
    expect(transitionPlayerEngine(at('loading'), { type: 'unsupported' }).ok).toBe(true);
    expect(transitionPlayerEngine(at('ready'), { type: 'unsupported' }).ok).toBe(false);
    expect(transitionPlayerEngine(at('error'), { type: 'unsupported' }).ok).toBe(false);
  });

  it('regression: a manifest after a fatal error does not clear the failure', () => {
    const failed = transitionPlayerEngine(initialPlayerEngine(), { type: 'fail', error: 'grant' });
    expect(failed.ok).toBe(true);
    if (!failed.ok) return;
    const late = transitionPlayerEngine(failed.state, { type: 'manifest', levels: [LEVEL] });
    expect(late.ok).toBe(false);
    const log = vi.fn<TransitionLog>();
    const applied = applyTransition(failed.state, late, log);
    expect(applied.state.status).toBe('error');
    if (applied.state.status === 'error') expect(applied.state.error).toBe('grant');
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'player-engine', event: 'manifest' }),
    );
    const retried = transitionPlayerEngine(failed.state, { type: 'reset' });
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.state.status).toBe('loading');
  });

  it('round-trips a ready engine and maps unknown storage to loading', () => {
    const ready = at('ready');
    expect(loadPlayerEngine(ready)).toEqual(ready);
    expect(loadPlayerEngine({ version: 1, status: 'ready' })).toEqual(initialPlayerEngine());
    expect(loadPlayerEngine({ version: 1, status: 'error', error: 'nope', levels: [] })).toEqual(
      initialPlayerEngine(),
    );
    expect(loadPlayerEngine('ready')).toEqual(initialPlayerEngine());
  });
});
