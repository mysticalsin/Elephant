import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/** Not persisted. Unknown stored values load as `loading` (nothing is shown as success). */
export const DATA_VIEW_VERSION = 1;

export type DataViewState =
  | { version: typeof DATA_VIEW_VERSION; status: 'loading' }
  | { version: typeof DATA_VIEW_VERSION; status: 'error'; message: string }
  | { version: typeof DATA_VIEW_VERSION; status: 'empty' }
  | { version: typeof DATA_VIEW_VERSION; status: 'success' };

export type DataViewEvent =
  | { type: 'settleLoading' }
  | { type: 'settleError'; message: string }
  | { type: 'settleEmpty' }
  | { type: 'settleSuccess' }
  | { type: 'settleStale' };

export const DATA_VIEW_STATUSES = ['loading', 'error', 'empty', 'success'] as const;
export type DataViewStatus = (typeof DATA_VIEW_STATUSES)[number];

const MACHINE = 'data-view';

export function initialDataView(): DataViewState {
  return { version: DATA_VIEW_VERSION, status: 'loading' };
}

/** Unknown or a newer version loads as loading. A known versioned state round-trips. Nothing is written back. */
export function loadDataView(stored: unknown): DataViewState {
  if (!stored || typeof stored !== 'object') return initialDataView();
  const record = stored as { version?: unknown; status?: unknown; message?: unknown };
  if (record.version !== DATA_VIEW_VERSION || typeof record.status !== 'string') {
    return initialDataView();
  }
  if (record.status === 'loading') return { version: DATA_VIEW_VERSION, status: 'loading' };
  if (record.status === 'empty') return { version: DATA_VIEW_VERSION, status: 'empty' };
  if (record.status === 'success') return { version: DATA_VIEW_VERSION, status: 'success' };
  if (record.status === 'error' && typeof record.message === 'string') {
    return { version: DATA_VIEW_VERSION, status: 'error', message: record.message };
  }
  return initialDataView();
}

function named(status: DataViewStatus): string {
  return status;
}

/**
 * One phase for a data screen. `settleStale` is legal only while a payload is already on screen
 * (`success` or `empty`): a later request in flight must not blank it, and must not invent figures.
 */
export function transitionDataView(
  state: DataViewState,
  event: DataViewEvent,
): TransitionResult<DataViewState> {
  switch (event.type) {
    case 'settleLoading':
      return allowTransition({ version: DATA_VIEW_VERSION, status: 'loading' });
    case 'settleError':
      return allowTransition({
        version: DATA_VIEW_VERSION,
        status: 'error',
        message: event.message,
      });
    case 'settleEmpty':
      return allowTransition({ version: DATA_VIEW_VERSION, status: 'empty' });
    case 'settleSuccess':
      return allowTransition({ version: DATA_VIEW_VERSION, status: 'success' });
    case 'settleStale':
      if (state.status === 'success' || state.status === 'empty') return allowTransition(state);
      return rejectTransition(
        MACHINE,
        named(state.status),
        'settleStale',
        'nothing is on screen to keep',
      );
    default:
      return rejectTransition(MACHINE, named(state.status), 'unknown', 'unknown data-view event');
  }
}

export interface AnalyticsViewInput {
  hasData: boolean;
  isError: boolean;
  message: string;
  /** The selected window is still in flight and the previous payload is what is drawn. */
  placeholder: boolean;
}

/**
 * Analytics event for one query snapshot.
 * A loaded window is `settleSuccess` even when every total is zero: the empty copy lives in the
 * lists, and a zero window is not a load failure. `settleEmpty` is not used for this page.
 * `settleStale` is used only when a payload phase is already showing and a later window is in flight.
 */
export function analyticsViewEvent(
  input: AnalyticsViewInput,
  previous: DataViewState,
): DataViewEvent {
  if (!input.hasData && input.isError) return { type: 'settleError', message: input.message };
  if (!input.hasData) return { type: 'settleLoading' };
  if (input.placeholder && (previous.status === 'success' || previous.status === 'empty')) {
    return { type: 'settleStale' };
  }
  return { type: 'settleSuccess' };
}
