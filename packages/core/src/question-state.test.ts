import { describe, expect, it, vi } from 'vitest';
import {
  QUESTION_THREAD_STATUSES,
  loadQuestionThread,
  transitionQuestionThread,
  type QuestionThreadEvent,
  type QuestionThreadState,
  type QuestionThreadStatus,
} from './question-state.js';
import { applyTransition, type TransitionLog } from './state-machine.js';

function at(status: QuestionThreadStatus): QuestionThreadState {
  return { version: 1, status };
}

const events: readonly QuestionThreadEvent[] = [
  { type: 'answer' },
  { type: 'resolve', askingViewer: true },
  { type: 'resolve', askingViewer: false },
];

function legal(status: QuestionThreadStatus, event: QuestionThreadEvent): boolean {
  if (event.type === 'answer') return status !== 'resolved';
  return status === 'answered' && event.askingViewer;
}

describe('question thread', () => {
  it('accepts every legal pair and rejects the rest of the cross product', () => {
    let checked = 0;
    for (const status of QUESTION_THREAD_STATUSES) {
      for (const event of events) {
        checked += 1;
        const result = transitionQuestionThread(at(status), event);
        expect(
          result.ok,
          `${status} + ${event.type}:${'askingViewer' in event ? event.askingViewer : ''}`,
        ).toBe(legal(status, event));
      }
    }
    expect(checked).toBe(QUESTION_THREAD_STATUSES.length * events.length);
  });

  it('guard replaceAnswer: open and answered may be answered, resolved may not', () => {
    expect(transitionQuestionThread(at('open'), { type: 'answer' }).ok).toBe(true);
    expect(transitionQuestionThread(at('answered'), { type: 'answer' }).ok).toBe(true);
    expect(transitionQuestionThread(at('resolved'), { type: 'answer' }).ok).toBe(false);
  });

  it('guard askingViewer: the asker may resolve an answer, someone else may not', () => {
    expect(
      transitionQuestionThread(at('answered'), { type: 'resolve', askingViewer: true }).ok,
    ).toBe(true);
    expect(
      transitionQuestionThread(at('answered'), { type: 'resolve', askingViewer: false }).ok,
    ).toBe(false);
  });

  it('logs a resolve of an open question and leaves it open', () => {
    const log = vi.fn<TransitionLog>();
    const open = at('open');
    const applied = applyTransition(
      open,
      transitionQuestionThread(open, { type: 'resolve', askingViewer: true }),
      log,
    );
    expect(applied.state).toEqual(open);
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'question', from: 'open', event: 'resolve' }),
    );
  });

  it('round-trips a stored status and maps an unknown value to resolved', () => {
    expect(loadQuestionThread('answered')).toEqual(at('answered'));
    expect(loadQuestionThread({ version: 1, status: 'open' })).toEqual(at('open'));
    expect(loadQuestionThread('OPEN')).toEqual(at('resolved'));
    expect(loadQuestionThread({ version: 2, status: 'open' })).toEqual(at('resolved'));
    expect(loadQuestionThread(null)).toEqual(at('resolved'));
    const next = transitionQuestionThread(loadQuestionThread('open'), { type: 'answer' });
    expect(next.ok).toBe(true);
    if (next.ok) expect(loadQuestionThread(next.state.status)).toEqual(next.state);
  });

  it('regression: a resolved question cannot be answered again', () => {
    const again = transitionQuestionThread(at('resolved'), { type: 'answer' });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('a resolved question is not answered again');
  });
});
