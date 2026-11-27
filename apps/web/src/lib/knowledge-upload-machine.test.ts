import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOW_OCR_CONFIDENCE, applyTransition } from '@vision/core';
import { describe, expect, it } from 'vitest';
import {
  KNOWLEDGE_UPLOAD_STATUSES,
  initialKnowledgeUpload,
  knowledgeUploadView,
  lowConfidencePages,
  transitionKnowledgeUpload,
  type KnowledgeReview,
  type KnowledgeUploadEvent,
  type KnowledgeUploadState,
  type KnowledgeUploadStatus,
} from './knowledge-upload-machine';

const REVIEW: KnowledgeReview = {
  source: 'reading',
  editable: true,
  text: 'Harbour',
  recognized: 'Harbour',
  confidence: 79,
  pages: [
    { page: 1, confidence: 79 },
    { page: 2, confidence: 80 },
  ],
  script: 'Latin',
  language: 'eng',
};

const EVENTS = [
  { type: 'choose' },
  { type: 'cancelChoose' },
  { type: 'accept', name: 'note.txt' },
  { type: 'extract' },
  { type: 'progress', ratio: 0.5 },
  { type: 'direct', review: REVIEW },
  { type: 'recognised', review: REVIEW },
  { type: 'retry' },
  { type: 'edit', text: 'Harbour edited' },
  { type: 'save', confidentiality: 'internal' },
  { type: 'save', confidentiality: '' },
  { type: 'uploaded', created: true },
  { type: 'uploaded', created: false },
  { type: 'needsText' },
  { type: 'fail', message: 'That file type is not supported' },
  { type: 'fail', message: 'Could not upload' },
  { type: 'cancel' },
] as const satisfies readonly KnowledgeUploadEvent[];

type Cell = { status: KnowledgeUploadStatus; effects: readonly string[] };

/** Legal cells only. A missing pair is an illegal transition. */
const LEGAL: Readonly<Record<string, Cell>> = {
  'idle choose': { status: 'choosing', effects: [] },
  'idle cancelChoose': { status: 'idle', effects: [] },
  'idle accept': { status: 'sniffing', effects: ['prepare'] },
  'choosing choose': { status: 'choosing', effects: [] },
  'choosing cancelChoose': { status: 'idle', effects: [] },
  'choosing accept': { status: 'sniffing', effects: ['prepare'] },
  'sniffing extract': { status: 'extracting', effects: [] },
  'sniffing progress': { status: 'recognising', effects: [] },
  'sniffing direct': { status: 'review', effects: [] },
  'sniffing recognised': { status: 'review', effects: [] },
  'sniffing fail:unsupported': { status: 'rejected', effects: [] },
  'rejected retry': { status: 'sniffing', effects: ['prepare'] },
  'sniffing fail:other': { status: 'error', effects: [] },
  'sniffing cancel': { status: 'cancelled', effects: ['abort'] },
  'extracting progress': { status: 'recognising', effects: [] },
  'extracting direct': { status: 'review', effects: [] },
  'extracting recognised': { status: 'review', effects: [] },
  'extracting fail:unsupported': { status: 'rejected', effects: [] },
  'extracting fail:other': { status: 'error', effects: [] },
  'extracting cancel': { status: 'cancelled', effects: ['abort'] },
  'recognising progress': { status: 'recognising', effects: [] },
  'recognising direct': { status: 'review', effects: [] },
  'recognising recognised': { status: 'review', effects: [] },
  'recognising fail:unsupported': { status: 'rejected', effects: [] },
  'recognising fail:other': { status: 'error', effects: [] },
  'recognising cancel': { status: 'cancelled', effects: ['abort'] },
  'review edit': { status: 'review', effects: [] },
  'review save:set': { status: 'saving', effects: ['upload'] },
  'review cancel': { status: 'cancelled', effects: ['abort'] },
  'saving uploaded:created': { status: 'saved', effects: [] },
  'saving uploaded:duplicate': { status: 'saved', effects: [] },
  'saving needsText': { status: 'recognising', effects: ['recognise'] },
  'saving fail:unsupported': { status: 'rejected', effects: [] },
  'saving fail:other': { status: 'error', effects: [] },
  'error retry': { status: 'sniffing', effects: ['prepare'] },
  'saving cancel': { status: 'cancelled', effects: ['abort'] },
  'cancelled cancel': { status: 'cancelled', effects: [] },
};

function at(status: KnowledgeUploadStatus): KnowledgeUploadState {
  switch (status) {
    case 'idle':
      return initialKnowledgeUpload();
    case 'choosing':
      return { version: 1, status: 'choosing' };
    case 'sniffing':
      return { version: 1, status: 'sniffing', name: 'note.txt', progress: 0 };
    case 'extracting':
      return { version: 1, status: 'extracting', name: 'note.pdf', progress: 0 };
    case 'recognising':
      return { version: 1, status: 'recognising', name: 'scan.png', progress: 40 };
    case 'review':
      return {
        version: 1,
        status: 'review',
        name: 'scan.png',
        progress: 80,
        review: REVIEW,
        error: '',
      };
    case 'saving':
      return { version: 1, status: 'saving', name: 'note.txt', progress: 90, review: null };
    case 'saved':
      return { version: 1, status: 'saved', name: 'note.txt', progress: 100, outcome: 'created' };
    case 'rejected':
      return {
        version: 1,
        status: 'rejected',
        name: 'note.html',
        progress: 90,
        reason: 'unsupported',
        message: 'That file type is not supported',
      };
    case 'error':
      return {
        version: 1,
        status: 'error',
        name: 'note.txt',
        progress: 90,
        message: 'Could not upload',
      };
    case 'cancelled':
      return { version: 1, status: 'cancelled', name: 'scan.png', progress: 40 };
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function label(event: KnowledgeUploadEvent): string {
  switch (event.type) {
    case 'save':
      return event.confidentiality.trim() === '' ? 'save:missing' : 'save:set';
    case 'uploaded':
      return event.created ? 'uploaded:created' : 'uploaded:duplicate';
    case 'fail':
      return event.message === 'That file type is not supported'
        ? 'fail:unsupported'
        : 'fail:other';
    default:
      return event.type;
  }
}

describe('knowledge upload machine', () => {
  it('accepts every legal pair and rejects the rest of the cross product', () => {
    let checked = 0;
    for (const status of KNOWLEDGE_UPLOAD_STATUSES) {
      for (const event of EVENTS) {
        checked += 1;
        const result = transitionKnowledgeUpload(at(status), event);
        const expected = LEGAL[`${status} ${label(event)}`] ?? null;
        expect(result.ok, `${status} + ${label(event)}`).toBe(expected !== null);
        if (result.ok && expected) {
          expect(result.state.status, `${status} + ${label(event)}`).toBe(expected.status);
          expect(result.effects, `${status} + ${label(event)}`).toEqual(expected.effects);
          expect(result.state.version).toBe(1);
        } else if (!result.ok) {
          expect(result.machine).toBe('knowledge-upload');
          expect(result.from).toBe(status);
        }
      }
    }
    expect(checked).toBe(KNOWLEDGE_UPLOAD_STATUSES.length * EVENTS.length);
  });

  it('rejects an unknown event', () => {
    const result = transitionKnowledgeUpload(at('review'), {
      type: 'not-an-event',
    } as unknown as KnowledgeUploadEvent);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.event).toBe('unknown');
  });

  it('refuses Save when confidentiality has not been chosen, and does not invent internal', () => {
    for (const confidentiality of ['', '   ']) {
      const result = transitionKnowledgeUpload(at('review'), { type: 'save', confidentiality });
      expect(result.ok, JSON.stringify(confidentiality)).toBe(false);
      if (!result.ok) {
        expect(result.from).toBe('review');
        expect(result.event).toBe('save');
      }
    }
  });

  it('refuses a second Save while the first is in flight, and after the file is saved', () => {
    const first = transitionKnowledgeUpload(at('review'), {
      type: 'save',
      confidentiality: 'internal',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.state.status).toBe('saving');
    expect(first.effects).toEqual(['upload']);
    const second = transitionKnowledgeUpload(first.state, {
      type: 'save',
      confidentiality: 'internal',
    });
    expect(second.ok).toBe(false);
    const saved = transitionKnowledgeUpload(first.state, { type: 'uploaded', created: true });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const again = transitionKnowledgeUpload(saved.state, {
      type: 'save',
      confidentiality: 'internal',
    });
    expect(again.ok).toBe(false);
  });

  it('stays on the review and does not upload when the text is empty', () => {
    const review = at('review');
    if (review.status !== 'review') throw new Error('review');
    const empty = {
      ...review,
      review: { ...review.review, text: '   ' },
    };
    const result = transitionKnowledgeUpload(empty, { type: 'save', confidentiality: 'internal' });
    expect(result.ok).toBe(true);
    if (!result.ok || result.state.status !== 'review') return;
    expect(result.effects).toEqual([]);
    expect(result.state.error).toBe('That file needs text');
    expect(result.state.review.text).toBe('   ');
    expect(result.state.progress).toBe(80);
  });

  it('cancel during recognition aborts the work and a late result cannot continue it', () => {
    const result = transitionKnowledgeUpload(at('recognising'), { type: 'cancel' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.status).toBe('cancelled');
    expect(result.effects).toEqual(['abort']);
    if (result.state.status === 'cancelled') expect(result.state.progress).toBe(40);
    expect(transitionKnowledgeUpload(result.state, { type: 'recognised', review: REVIEW }).ok).toBe(
      false,
    );
    expect(transitionKnowledgeUpload(result.state, { type: 'progress', ratio: 1 }).ok).toBe(false);
    expect(transitionKnowledgeUpload(result.state, { type: 'direct', review: REVIEW }).ok).toBe(
      false,
    );
    const again = transitionKnowledgeUpload(result.state, { type: 'cancel' });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.effects).toEqual([]);
  });

  it('holds a direct file for Save and does not upload it', () => {
    const started = transitionKnowledgeUpload(initialKnowledgeUpload(), {
      type: 'accept',
      name: 'note.txt',
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const direct = transitionKnowledgeUpload(started.state, { type: 'direct', review: REVIEW });
    expect(direct.ok).toBe(true);
    if (!direct.ok) return;
    expect(direct.state.status).toBe('review');
    expect(direct.effects).toEqual([]);
    if (direct.state.status !== 'review') return;
    expect(direct.state.progress).toBe(80);
    const early = transitionKnowledgeUpload(direct.state, { type: 'uploaded', created: true });
    expect(early.ok).toBe(false);
    const saving = transitionKnowledgeUpload(direct.state, {
      type: 'save',
      confidentiality: 'internal',
    });
    expect(saving.ok).toBe(true);
    if (!saving.ok || saving.state.status !== 'saving') return;
    expect(saving.effects).toEqual(['upload']);
  });

  it('names a duplicate without treating it as a failure', () => {
    const saved = transitionKnowledgeUpload(at('saving'), { type: 'uploaded', created: false });
    expect(saved.ok).toBe(true);
    if (!saved.ok || saved.state.status !== 'saved') return;
    expect(saved.state.outcome).toBe('duplicate');
    expect(knowledgeUploadView(saved.state).label).toBe('That file is already here');
    expect(knowledgeUploadView(saved.state).error).toBe('');
  });

  it('treats text that is too long as a known refusal with a next step', () => {
    const result = transitionKnowledgeUpload(at('saving'), {
      type: 'fail',
      message: 'That text is too long to store',
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.state.status !== 'rejected') {
      expect(result.ok && result.state.status).toBe('rejected');
      return;
    }
    expect(result.state.reason).toBe('too-long');
    expect(knowledgeUploadView(result.state).guidance).toBe('Shorten the text and try again.');
    expect(knowledgeUploadView(result.state).guidance).not.toBe('Try again.');
  });

  it('maps the four refusal sentences and no others', () => {
    const sentences = [
      ['That file is empty', 'empty'],
      ['That file is too large', 'too-large'],
      ['That file type is not supported', 'unsupported'],
      ['That file could not be read', 'unreadable'],
    ] as const;
    for (const [message, reason] of sentences) {
      const result = transitionKnowledgeUpload(at('sniffing'), { type: 'fail', message });
      expect(result.ok, message).toBe(true);
      if (!result.ok || result.state.status !== 'rejected') continue;
      expect(result.state.reason).toBe(reason);
      expect(result.state.message).toBe(message);
    }
    const invented = transitionKnowledgeUpload(at('sniffing'), {
      type: 'fail',
      message: 'Save it as .docx or .pptx and try again',
    });
    expect(invented.ok).toBe(true);
    if (invented.ok) expect(invented.state.status).toBe('error');
  });

  it('keeps the text box when a Save fails, and only falls back when no reading was sent', () => {
    const review = at('review');
    if (review.status !== 'review') throw new Error('review');
    const saving = {
      version: 1 as const,
      status: 'saving' as const,
      name: 'scan.png',
      progress: 90,
      review: review.review,
    };
    const failed = transitionKnowledgeUpload(saving, {
      type: 'fail',
      message: 'Could not upload',
    });
    expect(failed.ok).toBe(true);
    if (!failed.ok || failed.state.status !== 'review') return;
    expect(failed.effects).toEqual([]);
    expect(failed.state.error).toBe('Could not upload');
    expect(failed.state.progress).toBe(0);
    expect(failed.state.review.text).toBe('Harbour');
    expect(knowledgeUploadView(failed.state).progress).toBe(0);

    const refused = transitionKnowledgeUpload(at('saving'), {
      type: 'fail',
      message: 'That file is too large',
    });
    expect(refused.ok).toBe(true);
    if (!refused.ok || refused.state.status !== 'rejected') return;
    expect(refused.state.progress).toBe(0);
    expect(knowledgeUploadView(refused.state).progress).toBe(0);

    const dropped = transitionKnowledgeUpload(at('saving'), {
      type: 'fail',
      message: 'Could not upload',
    });
    expect(dropped.ok).toBe(true);
    if (!dropped.ok || dropped.state.status !== 'error') return;
    expect(dropped.state.progress).toBe(0);
    expect(knowledgeUploadView(dropped.state).progress).toBe(0);
    expect(transitionKnowledgeUpload(saving, { type: 'needsText' }).ok).toBe(false);

    const fallback = transitionKnowledgeUpload(at('saving'), { type: 'needsText' });
    expect(fallback.ok).toBe(true);
    if (!fallback.ok || fallback.state.status !== 'recognising') return;
    expect(fallback.effects).toEqual(['recognise']);
    expect(fallback.state.progress).toBe(0);
  });

  it('moves recognition progress by the existing bar scale and opens review at 80', () => {
    const moved = transitionKnowledgeUpload(at('sniffing'), { type: 'progress', ratio: 0.5 });
    expect(moved.ok).toBe(true);
    if (!moved.ok || moved.state.status !== 'recognising') return;
    expect(moved.state.progress).toBe(40);
    const opened = transitionKnowledgeUpload(moved.state, { type: 'recognised', review: REVIEW });
    expect(opened.ok).toBe(true);
    if (!opened.ok || opened.state.status !== 'review') return;
    expect(opened.state.progress).toBe(80);
    expect(opened.state.error).toBe('');
    const edited = transitionKnowledgeUpload(opened.state, {
      type: 'edit',
      text: 'Harbour edited',
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok || edited.state.status !== 'review') return;
    expect(edited.state.review.text).toBe('Harbour edited');
    expect(edited.state.review.recognized).toBe('Harbour');
    expect(edited.state.error).toBe('');
  });

  it('does not clear an error while the text is edited', () => {
    const review = at('review');
    if (review.status !== 'review') throw new Error('review');
    const edited = transitionKnowledgeUpload(
      { ...review, error: 'That file needs text' },
      { type: 'edit', text: 'Harbour' },
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok || edited.state.status !== 'review') return;
    expect(edited.state.error).toBe('That file needs text');
  });

  it('flags pages under the cutoff of 80 and leaves a page at 80', () => {
    expect(LOW_OCR_CONFIDENCE).toBe(80);
    expect(lowConfidencePages(REVIEW.pages)).toEqual([1]);
    expect(lowConfidencePages([{ page: 1, confidence: LOW_OCR_CONFIDENCE }])).toEqual([]);
    expect(lowConfidencePages([])).toEqual([]);
  });

  it('keeps the labels the screen already uses', () => {
    expect(knowledgeUploadView(at('sniffing')).label).toBe('Reading');
    expect(knowledgeUploadView(at('extracting')).label).toBe('Reading');
    expect(knowledgeUploadView(at('recognising')).label).toBe('Recognising');
    const review = knowledgeUploadView(at('review'));
    expect(review.label).toBe('Review');
    expect(review.review?.text).toBe('Harbour');
    expect(review.saveDisabled).toBe(false);
    const saving = knowledgeUploadView(at('saving'));
    expect(saving.label).toBe('Uploading');
    expect(saving.progress).toBe(90);
    expect(saving.saveDisabled).toBe(true);
    const refused = knowledgeUploadView(at('rejected'));
    expect(refused.label).toBe('That file type is not supported');
    expect(refused.error).toBe('That file type is not supported');
    expect(refused.progress).toBe(0);
    expect(knowledgeUploadView(at('error')).label).toBe('Could not upload');
    expect(knowledgeUploadView(at('error')).progress).toBe(0);
  });

  it('logs an illegal Save and leaves the review in place', () => {
    const review = at('review');
    const logs: unknown[] = [];
    const applied = applyTransition(
      review,
      transitionKnowledgeUpload(review, { type: 'save', confidentiality: '' }),
      (event, data) => {
        logs.push({ event, data });
      },
    );
    expect(applied.state).toEqual(review);
    expect(applied.effects).toEqual([]);
    expect(logs).toEqual([
      {
        event: 'state.illegal',
        data: expect.objectContaining({
          machine: 'knowledge-upload',
          from: 'review',
          event: 'save',
        }) as unknown,
      },
    ]);
  });

  it('does not default confidentiality and does not add a legacy office sentence', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/knowledge-upload-machine.ts'), 'utf8');
    expect(source).not.toMatch(/confidentiality:\s*'internal'/);
    expect(source).not.toContain('Save it as .docx or .pptx and try again');
  });
});
