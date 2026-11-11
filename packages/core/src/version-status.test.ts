import { describe, expect, it, vi } from 'vitest';
import { applyTransition, type TransitionLog } from './state-machine.js';
import {
  VERSION_PROCESSING_EVENTS,
  VERSION_PROCESSING_STATUSES,
  loadVersionProcessing,
  transitionVersionProcessing,
  type VersionProcessingEvent,
  type VersionProcessingState,
} from './version-status.js';

const STATUSES = [...VERSION_PROCESSING_STATUSES, 'unrecognized'] as const;

function at(status: VersionProcessingState['status']): VersionProcessingState {
  return { version: 1, status };
}

function event(type: (typeof VERSION_PROCESSING_EVENTS)[number]): VersionProcessingEvent {
  return { type };
}

function legal(
  status: VersionProcessingState['status'],
  type: VersionProcessingEvent['type'],
): boolean {
  if (status === 'unrecognized' || status === 'uploading' || status === 'ready') return false;
  if (type === 'startProcessing') return status === 'processing' || status === 'failed';
  if (type === 'reprocess') return status === 'failed';
  if (type === 'handToReview') return status === 'processing' || status === 'needs_review';
  return status === 'processing' || status === 'failed';
}

describe('version processing', () => {
  it('accepts every legal pair and rejects the rest of the cross product', () => {
    let checked = 0;
    for (const status of STATUSES) {
      for (const type of VERSION_PROCESSING_EVENTS) {
        checked += 1;
        const result = transitionVersionProcessing(at(status), event(type));
        expect(result.ok, `${status} + ${type}`).toBe(legal(status, type));
      }
    }
    expect(checked).toBe(STATUSES.length * VERSION_PROCESSING_EVENTS.length);
  });

  it('guard canStart: processing and failed may start, a ready version may not', () => {
    expect(transitionVersionProcessing(at('processing'), event('startProcessing')).ok).toBe(true);
    expect(transitionVersionProcessing(at('failed'), event('startProcessing')).ok).toBe(true);
    expect(transitionVersionProcessing(at('ready'), event('startProcessing')).ok).toBe(false);
    expect(transitionVersionProcessing(at('uploading'), event('startProcessing')).ok).toBe(false);
  });

  it('guard canHandToReview: processing and needs_review may, ready and failed may not', () => {
    expect(transitionVersionProcessing(at('processing'), event('handToReview')).ok).toBe(true);
    expect(transitionVersionProcessing(at('needs_review'), event('handToReview')).ok).toBe(true);
    expect(transitionVersionProcessing(at('ready'), event('handToReview')).ok).toBe(false);
    expect(transitionVersionProcessing(at('failed'), event('handToReview')).ok).toBe(false);
  });

  it('guard canFail: processing and failed may, needs_review and ready may not', () => {
    expect(transitionVersionProcessing(at('processing'), event('fail')).ok).toBe(true);
    expect(transitionVersionProcessing(at('failed'), event('fail')).ok).toBe(true);
    expect(transitionVersionProcessing(at('needs_review'), event('fail')).ok).toBe(false);
    expect(transitionVersionProcessing(at('ready'), event('fail')).ok).toBe(false);
  });

  it('guard canReprocess: only failed', () => {
    for (const status of VERSION_PROCESSING_STATUSES) {
      expect(transitionVersionProcessing(at(status), event('reprocess')).ok).toBe(
        status === 'failed',
      );
    }
  });

  it('logs a failure of a ready version and leaves it ready', () => {
    const ready = at('ready');
    const log = vi.fn<TransitionLog>();
    const applied = applyTransition(ready, transitionVersionProcessing(ready, event('fail')), log);
    expect(applied.state).toEqual(ready);
    expect(log).toHaveBeenCalledWith(
      'state.illegal',
      expect.objectContaining({ machine: 'version-processing', from: 'ready', event: 'fail' }),
    );
  });

  it('regression: handing a ready or failed version to review is rejected', () => {
    expect(transitionVersionProcessing(at('ready'), event('handToReview')).ok).toBe(false);
    expect(transitionVersionProcessing(at('failed'), event('handToReview')).ok).toBe(false);
  });

  it('round-trips a known status and maps an unknown value to unrecognized', () => {
    expect(loadVersionProcessing('needs_review')).toEqual(at('needs_review'));
    expect(loadVersionProcessing({ version: 1, status: 'failed' })).toEqual(at('failed'));
    expect(loadVersionProcessing('draft').status).toBe('unrecognized');
    expect(loadVersionProcessing({ version: 2, status: 'processing' }).status).toBe('unrecognized');
    expect(loadVersionProcessing(null).status).toBe('unrecognized');
    const next = transitionVersionProcessing(
      loadVersionProcessing('processing'),
      event('handToReview'),
    );
    expect(next.ok).toBe(true);
    if (next.ok) expect(loadVersionProcessing(next.state.status)).toEqual(next.state);
  });
});
