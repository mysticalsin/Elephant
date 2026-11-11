import { describe, expect, it, vi } from 'vitest';
import { applyTransition, type TransitionLog } from './state-machine.js';
import {
  WATERMARK_INDEXES,
  loadWatermarkState,
  transitionWatermark,
  type WatermarkEvent,
  type WatermarkIndex,
  type WatermarkState,
} from './watermark-state.js';

const state = (at: WatermarkIndex): WatermarkState => ({ version: 1, at });

/** The pre-fix render: an index outside the list was drawn as position 0. */
function legacyDisplayedIndex(at: number): number {
  const positions = [0, 1, 2, 3, 4, 5];
  return positions[at] ?? 0;
}

describe('watermark position', () => {
  const events: readonly WatermarkEvent[] = [{ type: 'tick' }, { type: 'jump', to: 99 }];

  it('accepts every legal pair and rejects the rest of the cross product', () => {
    let checked = 0;
    for (const at of WATERMARK_INDEXES) {
      for (const event of events) {
        checked += 1;
        const result = transitionWatermark(state(at), event);
        const legal = event.type === 'tick';
        expect(result.ok, `${at} + ${event.type}`).toBe(legal);
        if (result.ok && event.type === 'tick') {
          expect(result.state.at).toBe((at + 1) % WATERMARK_INDEXES.length);
          expect(result.effects).toEqual([]);
        }
        if (!result.ok) {
          expect(result.machine).toBe('watermark');
          expect(result.from).toBe(String(at));
          expect(result.event).toBe('jump');
        }
      }
    }
    expect(checked).toBe(WATERMARK_INDEXES.length * events.length);
  });

  it('guard advancesOne: tick is allowed and jump is denied', () => {
    expect(transitionWatermark(state(2), { type: 'tick' }).ok).toBe(true);
    expect(transitionWatermark(state(2), { type: 'jump', to: 0 }).ok).toBe(false);
  });

  it('wraps from the last position to the first', () => {
    const result = transitionWatermark(state(5), { type: 'tick' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state).toEqual({ version: 1, at: 0 });
  });

  it('logs a rejected jump and keeps the position', () => {
    const log = vi.fn<TransitionLog>();
    const applied = applyTransition(
      state(4),
      transitionWatermark(state(4), { type: 'jump', to: 1 }),
      log,
    );
    expect(applied.state.at).toBe(4);
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'watermark', from: '4', event: 'jump' }),
    );
  });

  it('round-trips a versioned position and maps a legacy in-range index', () => {
    expect(loadWatermarkState({ version: 1, at: 3 })).toEqual({ version: 1, at: 3 });
    expect(loadWatermarkState(4)).toEqual({ version: 1, at: 4 });
    const next = transitionWatermark(loadWatermarkState(4), { type: 'tick' });
    expect(next.ok).toBe(true);
    if (next.ok) expect(loadWatermarkState(next.state)).toEqual(next.state);
  });

  it('maps an unknown or out-of-range value to position 0 and does not treat that as a jump', () => {
    expect(loadWatermarkState(99)).toEqual({ version: 1, at: 0 });
    expect(loadWatermarkState(-1)).toEqual({ version: 1, at: 0 });
    expect(loadWatermarkState(1.5)).toEqual({ version: 1, at: 0 });
    expect(loadWatermarkState({ version: 2, at: 3 })).toEqual({ version: 1, at: 0 });
    expect(loadWatermarkState('middle')).toEqual({ version: 1, at: 0 });
    expect(loadWatermarkState(null)).toEqual({ version: 1, at: 0 });
  });

  it('regression: a corrupt index used to be drawn as position 0, and a jump no longer heals it', () => {
    expect(legacyDisplayedIndex(99)).toBe(0);
    const loaded = loadWatermarkState(99);
    expect(loaded.at).toBe(0);
    expect(transitionWatermark(loaded, { type: 'jump', to: 99 }).ok).toBe(false);
    expect(transitionWatermark(state(0), { type: 'jump', to: 0 }).ok).toBe(false);
  });
});
