import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/** Not a separate column. The stored status string is the legacy form; version 1 is the in-memory shape. */
export const QUESTION_STATE_VERSION = 1;

export const QUESTION_THREAD_STATUSES = ['open', 'answered', 'resolved'] as const;
export type QuestionThreadStatus = (typeof QUESTION_THREAD_STATUSES)[number];

export interface QuestionThreadState {
  version: typeof QUESTION_STATE_VERSION;
  status: QuestionThreadStatus;
}

export type QuestionThreadEvent = { type: 'answer' } | { type: 'resolve'; askingViewer: boolean };

const MACHINE = 'question';

function isStatus(value: unknown): value is QuestionThreadStatus {
  return (
    typeof value === 'string' && (QUESTION_THREAD_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * A known status, a versioned state, or `resolved` for anything else.
 * Unknown maps to resolved so it cannot be answered or closed again. Nothing is written back here.
 */
export function loadQuestionThread(stored: unknown): QuestionThreadState {
  if (isStatus(stored)) return { version: QUESTION_STATE_VERSION, status: stored };
  if (stored && typeof stored === 'object') {
    const record = stored as { version?: unknown; status?: unknown };
    if (record.version === QUESTION_STATE_VERSION && isStatus(record.status)) {
      return { version: QUESTION_STATE_VERSION, status: record.status };
    }
  }
  return { version: QUESTION_STATE_VERSION, status: 'resolved' };
}

/** Answer until the buyer resolves it. Only the asking viewer, and only once it is answered. */
export function transitionQuestionThread(
  state: QuestionThreadState,
  event: QuestionThreadEvent,
): TransitionResult<QuestionThreadState> {
  if (event.type === 'answer') {
    if (state.status === 'resolved') {
      return rejectTransition(
        MACHINE,
        state.status,
        'answer',
        'a resolved question is not answered again',
      );
    }
    return allowTransition({ version: QUESTION_STATE_VERSION, status: 'answered' });
  }
  if (state.status !== 'answered') {
    return rejectTransition(
      MACHINE,
      state.status,
      'resolve',
      'only an answered question can be resolved',
    );
  }
  if (!event.askingViewer) {
    return rejectTransition(MACHINE, state.status, 'resolve', 'only the asking viewer can resolve');
  }
  return allowTransition({ version: QUESTION_STATE_VERSION, status: 'resolved' });
}
