import {
  LOW_OCR_CONFIDENCE,
  allowTransition,
  rejectTransition,
  type TransitionResult,
} from '@vision/core';

/**
 * One knowledge file, from the moment it is chosen until it is saved, refused, or dropped.
 * The reader and the request stay outside this function. Callers perform the effects.
 * Not persisted.
 */
export const KNOWLEDGE_UPLOAD_VERSION = 1;

export const KNOWLEDGE_UPLOAD_STATUSES = [
  'idle',
  'choosing',
  'sniffing',
  'extracting',
  'recognising',
  'review',
  'saving',
  'saved',
  'rejected',
  'error',
  'cancelled',
] as const;
export type KnowledgeUploadStatus = (typeof KNOWLEDGE_UPLOAD_STATUSES)[number];

export const KNOWLEDGE_REJECT_REASONS = [
  'empty',
  'too-large',
  'unsupported',
  'unreadable',
] as const;
export type KnowledgeRejectReason = (typeof KNOWLEDGE_REJECT_REASONS)[number];

export interface KnowledgeUploadPage {
  page: number;
  confidence: number;
  script?: string | null;
  language?: string | null;
}

export interface KnowledgeReview {
  text: string;
  recognized: string;
  confidence: number;
  pages: readonly KnowledgeUploadPage[];
  script: string | null;
  language: string | null;
}

interface Named {
  version: typeof KNOWLEDGE_UPLOAD_VERSION;
  name: string;
  progress: number;
}

export type KnowledgeUploadState =
  | { version: typeof KNOWLEDGE_UPLOAD_VERSION; status: 'idle' }
  | { version: typeof KNOWLEDGE_UPLOAD_VERSION; status: 'choosing' }
  | (Named & { status: 'sniffing' })
  | (Named & { status: 'extracting' })
  | (Named & { status: 'recognising' })
  | (Named & { status: 'review'; review: KnowledgeReview; error: string })
  | (Named & { status: 'saving'; review: KnowledgeReview | null })
  | (Named & { status: 'saved'; outcome: 'created' | 'duplicate' })
  | (Named & { status: 'rejected'; reason: KnowledgeRejectReason; message: string })
  | (Named & { status: 'error'; message: string })
  | (Named & { status: 'cancelled' });

export type KnowledgeUploadEvent =
  | { type: 'choose' }
  | { type: 'cancelChoose' }
  | { type: 'accept'; name: string }
  | { type: 'extract' }
  | { type: 'progress'; ratio: number }
  | { type: 'direct' }
  | { type: 'recognised'; review: KnowledgeReview }
  | { type: 'edit'; text: string }
  | { type: 'save'; confidentiality: string }
  | { type: 'uploaded'; created: boolean }
  | { type: 'needsText' }
  | { type: 'fail'; message: string }
  | { type: 'cancel' };

export type KnowledgeUploadEffect = 'prepare' | 'upload' | 'recognise' | 'abort';

const MACHINE = 'knowledge-upload';

/** Sentences the product already uses. Anything else is a plain error, not a new refusal. */
const REFUSALS: Readonly<Record<string, KnowledgeRejectReason>> = {
  'That file is empty': 'empty',
  'That file is too large': 'too-large',
  'That file type is not supported': 'unsupported',
  'That file could not be read': 'unreadable',
};

/**
 * How far the progress bar moves during recognition. The review step uses the same mark.
 * This is the bar, not the confidence cutoff.
 */
const RECOGNITION_MARK = 80;

export function initialKnowledgeUpload(): KnowledgeUploadState {
  return { version: KNOWLEDGE_UPLOAD_VERSION, status: 'idle' };
}

/** Pages under {@link LOW_OCR_CONFIDENCE}. A page at the cutoff is not included. */
export function lowConfidencePages(
  pages: readonly { page: number; confidence: number }[],
): number[] {
  return pages.filter((page) => page.confidence < LOW_OCR_CONFIDENCE).map((page) => page.page);
}

function refuse(from: string, event: string, reason: string) {
  return rejectTransition(MACHINE, from, event, reason);
}

function knownEvent(event: KnowledgeUploadEvent): string {
  return event.type;
}

export interface KnowledgeUploadView {
  name: string;
  label: string;
  progress: number;
  error: string;
  review: KnowledgeReview | null;
  saveDisabled: boolean;
}

/** The words and the bar the screen already shows for a phase. */
export function knowledgeUploadView(state: KnowledgeUploadState): KnowledgeUploadView {
  switch (state.status) {
    case 'idle':
    case 'choosing':
      return { name: '', label: '', progress: 0, error: '', review: null, saveDisabled: true };
    case 'sniffing':
    case 'extracting':
      return {
        name: state.name,
        label: 'Reading',
        progress: state.progress,
        error: '',
        review: null,
        saveDisabled: true,
      };
    case 'recognising':
      return {
        name: state.name,
        label: 'Recognising',
        progress: state.progress,
        error: '',
        review: null,
        saveDisabled: true,
      };
    case 'review':
      return {
        name: state.name,
        label: 'Review',
        progress: state.progress,
        error: state.error,
        review: state.review,
        saveDisabled: false,
      };
    case 'saving':
      return {
        name: state.name,
        label: 'Uploading',
        progress: state.progress,
        error: '',
        review: state.review,
        saveDisabled: true,
      };
    case 'saved':
      return {
        name: state.name,
        label: state.outcome === 'created' ? 'Uploaded' : 'That file is already here',
        progress: state.progress,
        error: '',
        review: null,
        saveDisabled: true,
      };
    case 'rejected':
    case 'error':
      return {
        name: state.name,
        label: state.message,
        progress: state.progress,
        error: state.message,
        review: null,
        saveDisabled: true,
      };
    case 'cancelled':
      return {
        name: state.name,
        label: 'Cancelled',
        progress: state.progress,
        error: '',
        review: null,
        saveDisabled: true,
      };
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/**
 * Moves one file. Save is legal only from review, only when confidentiality is non-blank, and
 * only once. A direct file becomes `saving` without Save: that is how text and a usable text
 * layer are uploaded today. The reducer does not fill in a confidentiality value.
 */
export function transitionKnowledgeUpload(
  state: KnowledgeUploadState,
  event: KnowledgeUploadEvent,
): TransitionResult<KnowledgeUploadState, KnowledgeUploadEffect> {
  const from = state.status;

  switch (event.type) {
    case 'choose':
      if (from === 'idle' || from === 'choosing') {
        return allowTransition({ version: KNOWLEDGE_UPLOAD_VERSION, status: 'choosing' });
      }
      return refuse(from, knownEvent(event), 'a file is already chosen');

    case 'cancelChoose':
      if (from === 'idle' || from === 'choosing') {
        return allowTransition(initialKnowledgeUpload());
      }
      return refuse(from, knownEvent(event), 'only the chooser can be dismissed');

    case 'accept':
      if (from !== 'idle' && from !== 'choosing') {
        return refuse(from, knownEvent(event), 'only a new file can be accepted');
      }
      return allowTransition(
        {
          version: KNOWLEDGE_UPLOAD_VERSION,
          status: 'sniffing',
          name: event.name,
          progress: 0,
        },
        ['prepare'],
      );

    case 'extract':
      if (state.status !== 'sniffing') {
        return refuse(from, knownEvent(event), 'only a new PDF is opened for its text layer');
      }
      return allowTransition({ ...state, status: 'extracting' });

    case 'progress':
      if (
        state.status !== 'sniffing' &&
        state.status !== 'extracting' &&
        state.status !== 'recognising'
      ) {
        return refuse(from, knownEvent(event), 'recognition is not running');
      }
      return allowTransition({
        version: KNOWLEDGE_UPLOAD_VERSION,
        status: 'recognising',
        name: state.name,
        progress: Math.round(event.ratio * RECOGNITION_MARK),
      });

    case 'direct':
      if (
        state.status !== 'sniffing' &&
        state.status !== 'extracting' &&
        state.status !== 'recognising'
      ) {
        return refuse(from, knownEvent(event), 'the file is not being prepared');
      }
      return allowTransition(
        {
          version: KNOWLEDGE_UPLOAD_VERSION,
          status: 'saving',
          name: state.name,
          progress: 90,
          review: null,
        },
        ['upload'],
      );

    case 'recognised':
      if (
        state.status !== 'sniffing' &&
        state.status !== 'extracting' &&
        state.status !== 'recognising'
      ) {
        return refuse(from, knownEvent(event), 'recognition is not running');
      }
      return allowTransition({
        version: KNOWLEDGE_UPLOAD_VERSION,
        status: 'review',
        name: state.name,
        progress: RECOGNITION_MARK,
        review: event.review,
        error: '',
      });

    case 'edit':
      if (state.status !== 'review') {
        return refuse(from, knownEvent(event), 'there is no reading to edit');
      }
      return allowTransition({ ...state, review: { ...state.review, text: event.text } });

    case 'save':
      if (state.status !== 'review') {
        return refuse(
          from,
          knownEvent(event),
          from === 'saving'
            ? 'a save is already in flight'
            : 'only a reviewed reading can be saved',
        );
      }
      if (event.confidentiality.trim() === '') {
        return refuse(from, knownEvent(event), 'confidentiality has not been chosen');
      }
      if (state.review.text.trim() === '') {
        return allowTransition({ ...state, error: 'That file needs text' });
      }
      return allowTransition(
        {
          version: KNOWLEDGE_UPLOAD_VERSION,
          status: 'saving',
          name: state.name,
          progress: 90,
          review: state.review,
        },
        ['upload'],
      );

    case 'uploaded':
      if (state.status !== 'saving') {
        return refuse(from, knownEvent(event), 'only an upload in flight can finish');
      }
      return allowTransition({
        version: KNOWLEDGE_UPLOAD_VERSION,
        status: 'saved',
        name: state.name,
        progress: 100,
        outcome: event.created ? 'created' : 'duplicate',
      });

    case 'needsText':
      if (state.status !== 'saving' || state.review !== null) {
        return refuse(
          from,
          knownEvent(event),
          'only a file sent with no reading can be recognised',
        );
      }
      return allowTransition(
        {
          version: KNOWLEDGE_UPLOAD_VERSION,
          status: 'recognising',
          name: state.name,
          progress: 0,
        },
        ['recognise'],
      );

    case 'fail':
      if (state.status === 'saving' && state.review) {
        return allowTransition({
          version: KNOWLEDGE_UPLOAD_VERSION,
          status: 'review',
          name: state.name,
          progress: state.progress,
          review: state.review,
          error: event.message,
        });
      }
      if (
        state.status === 'sniffing' ||
        state.status === 'extracting' ||
        state.status === 'recognising' ||
        state.status === 'saving'
      ) {
        const reason = REFUSALS[event.message];
        if (reason) {
          return allowTransition({
            version: KNOWLEDGE_UPLOAD_VERSION,
            status: 'rejected',
            name: state.name,
            progress: state.progress,
            reason,
            message: event.message,
          });
        }
        return allowTransition({
          version: KNOWLEDGE_UPLOAD_VERSION,
          status: 'error',
          name: state.name,
          progress: state.progress,
          message: event.message,
        });
      }
      return refuse(from, knownEvent(event), 'nothing is in flight');

    case 'cancel':
      if (state.status === 'cancelled') return allowTransition(state);
      if (
        state.status === 'sniffing' ||
        state.status === 'extracting' ||
        state.status === 'recognising' ||
        state.status === 'review' ||
        state.status === 'saving'
      ) {
        return allowTransition(
          {
            version: KNOWLEDGE_UPLOAD_VERSION,
            status: 'cancelled',
            name: state.name,
            progress: state.progress,
          },
          ['abort'],
        );
      }
      return refuse(from, knownEvent(event), 'nothing is in flight to cancel');

    default: {
      const unreachable: never = event;
      return refuse(from, 'unknown', `unknown knowledge upload event (${String(unreachable)})`);
    }
  }
}
