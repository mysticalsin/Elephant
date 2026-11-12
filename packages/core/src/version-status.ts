import { allowTransition, rejectTransition, type TransitionResult } from './state-machine.js';

/**
 * In-memory version. The database column is the legacy string. `ready` is entered only by publish,
 * which is a separate machine and is not a transition here.
 */
export const VERSION_PROCESSING_STATE_VERSION = 1;

export const VERSION_PROCESSING_STATUSES = [
  'uploading',
  'processing',
  'needs_review',
  'ready',
  'failed',
] as const;
export type VersionProcessingStatus = (typeof VERSION_PROCESSING_STATUSES)[number];

export type VersionProcessingState = {
  version: typeof VERSION_PROCESSING_STATE_VERSION;
  status: VersionProcessingStatus | 'unrecognized';
};

export type VersionProcessingEvent =
  { type: 'startProcessing' } | { type: 'handToReview' } | { type: 'fail' } | { type: 'reprocess' };

export const VERSION_PROCESSING_EVENTS = [
  'startProcessing',
  'handToReview',
  'fail',
  'reprocess',
] as const;

const MACHINE = 'version-processing';

function isKnown(value: unknown): value is VersionProcessingStatus {
  return (
    typeof value === 'string' && (VERSION_PROCESSING_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * A known status string, a versioned state, or `unrecognized`.
 * Unrecognized rejects every processing event and is not written back.
 */
export function loadVersionProcessing(stored: unknown): VersionProcessingState {
  if (isKnown(stored)) return { version: VERSION_PROCESSING_STATE_VERSION, status: stored };
  if (stored && typeof stored === 'object') {
    const record = stored as { version?: unknown; status?: unknown };
    if (record.version === VERSION_PROCESSING_STATE_VERSION && isKnown(record.status)) {
      return { version: VERSION_PROCESSING_STATE_VERSION, status: record.status };
    }
  }
  return { version: VERSION_PROCESSING_STATE_VERSION, status: 'unrecognized' };
}

function to(status: VersionProcessingStatus): VersionProcessingState {
  return { version: VERSION_PROCESSING_STATE_VERSION, status };
}

/** Processing writers. Publish's move to `ready` is not an event of this machine. */
export function transitionVersionProcessing(
  state: VersionProcessingState,
  event: VersionProcessingEvent,
): TransitionResult<VersionProcessingState> {
  const from = state.status;
  if (from === 'unrecognized') {
    return rejectTransition(
      MACHINE,
      from,
      event.type,
      'unrecognised version status is left as stored',
    );
  }
  switch (event.type) {
    case 'startProcessing':
      if (from === 'processing' || from === 'failed') return allowTransition(to('processing'));
      return rejectTransition(
        MACHINE,
        from,
        event.type,
        'only a processing or failed version can be started',
      );
    case 'reprocess':
      if (from === 'failed') return allowTransition(to('processing'));
      return rejectTransition(
        MACHINE,
        from,
        event.type,
        'only a failed version can be reprocessed',
      );
    case 'handToReview':
      if (from === 'processing' || from === 'needs_review')
        return allowTransition(to('needs_review'));
      return rejectTransition(
        MACHINE,
        from,
        event.type,
        'only a version that is processing can be handed to review',
      );
    case 'fail':
      if (from === 'processing' || from === 'failed') return allowTransition(to('failed'));
      return rejectTransition(
        MACHINE,
        from,
        event.type,
        'only a processing or failed version can be marked failed',
      );
    default:
      return rejectTransition(MACHINE, from, 'unknown', 'unknown version event');
  }
}
