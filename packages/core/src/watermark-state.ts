import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/** In-memory version. The position is not stored; a bare number is the legacy React index. */
export const WATERMARK_STATE_VERSION = 1;

export const WATERMARK_INDEXES = [0, 1, 2, 3, 4, 5] as const;
export type WatermarkIndex = (typeof WATERMARK_INDEXES)[number];

export interface WatermarkState {
  version: typeof WATERMARK_STATE_VERSION;
  at: WatermarkIndex;
}

export type WatermarkEvent = { type: 'tick' } | { type: 'jump'; to: number };

const MACHINE = 'watermark';

function isIndex(value: number): value is WatermarkIndex {
  return (WATERMARK_INDEXES as readonly number[]).includes(value);
}

/**
 * A versioned position, a legacy bare index in range, or position 0 for anything else.
 * Does not write the value back: the caller keeps whatever it already had.
 */
export function loadWatermarkState(stored: unknown): WatermarkState {
  if (typeof stored === 'number' && Number.isInteger(stored) && isIndex(stored)) {
    return { version: WATERMARK_STATE_VERSION, at: stored };
  }
  if (stored && typeof stored === 'object') {
    const record = stored as { version?: unknown; at?: unknown };
    if (
      record.version === WATERMARK_STATE_VERSION &&
      typeof record.at === 'number' &&
      Number.isInteger(record.at) &&
      isIndex(record.at)
    ) {
      return { version: WATERMARK_STATE_VERSION, at: record.at };
    }
  }
  return { version: WATERMARK_STATE_VERSION, at: 0 };
}

/** The mark only advances one place. A jump to an arbitrary index is rejected. */
export function transitionWatermark(
  state: WatermarkState,
  event: WatermarkEvent,
): TransitionResult<WatermarkState> {
  if (event.type === 'tick') {
    const at = ((state.at + 1) % WATERMARK_INDEXES.length) as WatermarkIndex;
    return allowTransition({ version: WATERMARK_STATE_VERSION, at });
  }
  return rejectTransition(
    MACHINE,
    String(state.at),
    'jump',
    'the mark only advances one position on the timer',
  );
}
