import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/** Not persisted. The container, or the fake provider, is the source of the observation. */
export const MEDIA_POLL_VERSION = 1;

export type MediaProviderFlag = 'fake' | 'container';

export interface MediaPollState {
  version: typeof MEDIA_POLL_VERSION;
  status: 'polling' | 'done' | 'failed';
  restarted: boolean;
  message: string | null;
}

export type MediaPollEvent =
  | { type: 'observeRunning' }
  | { type: 'observeDone' }
  | { type: 'observeFailed'; phase?: string | undefined }
  | { type: 'observeUnknown' }
  | { type: 'timeExpired' };

export type MediaPollEffect = 'restart';

export const MEDIA_POLL_STATUSES = ['polling', 'done', 'failed'] as const;

const MACHINE = 'media-poll';
const PHASE = /^[A-Za-z0-9_-]{1,40}$/;

export function initialMediaPoll(): MediaPollState {
  return { version: MEDIA_POLL_VERSION, status: 'polling', restarted: false, message: null };
}

/** Unknown stored values load as failed, so a corrupt poll is not treated as still running. */
export function loadMediaPoll(stored: unknown): MediaPollState {
  if (!stored || typeof stored !== 'object') {
    return { version: MEDIA_POLL_VERSION, status: 'failed', restarted: false, message: null };
  }
  const record = stored as {
    version?: unknown;
    status?: unknown;
    restarted?: unknown;
    message?: unknown;
  };
  if (record.version !== MEDIA_POLL_VERSION) {
    return { version: MEDIA_POLL_VERSION, status: 'failed', restarted: false, message: null };
  }
  const message = typeof record.message === 'string' ? record.message : null;
  const restarted = record.restarted === true;
  if (record.status === 'polling' || record.status === 'done' || record.status === 'failed') {
    return { version: MEDIA_POLL_VERSION, status: record.status, restarted, message };
  }
  return { version: MEDIA_POLL_VERSION, status: 'failed', restarted: false, message: null };
}

export function mediaEventFromStatus(status: {
  state: string;
  phase?: string | undefined;
}): MediaPollEvent | null {
  switch (status.state) {
    case 'running':
      return { type: 'observeRunning' };
    case 'done':
      return { type: 'observeDone' };
    case 'failed':
      return {
        type: 'observeFailed',
        ...(status.phase === undefined ? {} : { phase: status.phase }),
      };
    case 'unknown':
      return { type: 'observeUnknown' };
    default:
      return null;
  }
}

function failed(message: string, restarted: boolean): MediaPollState {
  return { version: MEDIA_POLL_VERSION, status: 'failed', restarted, message };
}

/**
 * One observation of the media job. `MEDIA_PROVIDER=fake` may only report done (or hit the time
 * cap): it has no container to restart. A second `unknown` on the container provider fails.
 */
export function transitionMediaPoll(
  state: MediaPollState,
  event: MediaPollEvent,
  flags: { provider: MediaProviderFlag },
): TransitionResult<MediaPollState, MediaPollEffect> {
  if (state.status !== 'polling') {
    return rejectTransition(MACHINE, state.status, event.type, 'the poll has already finished');
  }
  const fakeAllows = event.type === 'observeDone' || event.type === 'timeExpired';
  if (flags.provider === 'fake' && !fakeAllows) {
    return rejectTransition(
      MACHINE,
      'polling',
      event.type,
      'the fake media provider only reports done',
    );
  }
  switch (event.type) {
    case 'observeRunning':
      return allowTransition(state);
    case 'observeDone':
      return allowTransition({ ...state, status: 'done' });
    case 'observeFailed': {
      const phase = event.phase && PHASE.test(event.phase) ? ` during ${event.phase}` : '';
      return allowTransition(failed(`Media processing failed${phase}`, state.restarted));
    }
    case 'observeUnknown':
      if (state.restarted) {
        return allowTransition(failed('Media processing was lost twice', true));
      }
      return allowTransition({ ...state, restarted: true }, ['restart']);
    case 'timeExpired':
      return allowTransition(failed('Media processing timed out', state.restarted));
    default:
      return rejectTransition(MACHINE, state.status, 'unknown', 'unknown media observation');
  }
}
