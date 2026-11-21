import { applyTransition, type TransitionLog } from '@vision/core';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { knowledgeResource, lowPageSentence, type KnowledgeUploadFields } from '@/lib/knowledge';
import {
  isPdfFile,
  prepareKnowledgeFile,
  PrepareError,
  recogniseDocument,
  type ReviewedText,
} from '@/lib/knowledge-ocr';
import {
  initialKnowledgeUpload,
  knowledgeUploadView,
  lowConfidencePages,
  transitionKnowledgeUpload,
  type KnowledgeReview,
  type KnowledgeUploadEffect,
  type KnowledgeUploadEvent,
  type KnowledgeUploadState,
} from '@/lib/knowledge-upload-machine';

const areaClass =
  'min-h-28 w-full min-w-0 max-w-full rounded-xl border border-input bg-card px-4 py-3 text-base text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

const knowledgeUploadLog: TransitionLog = (event, data) => {
  console.warn(event, data);
};

interface Job {
  id: string;
  file: File;
  state: KnowledgeUploadState;
  /** Bumped when the reducer emits abort, so a late result is ignored. */
  generation: number;
}

function messageOf(err: unknown): string {
  if (err instanceof ApiError || err instanceof PrepareError) return err.message;
  return 'Could not upload';
}

function reviewFrom(prepared: ReviewedText): KnowledgeReview {
  return {
    text: prepared.text,
    recognized: prepared.text,
    confidence: prepared.confidence,
    pages: prepared.pages,
    script: prepared.script,
    language: prepared.language,
  };
}

/** One drop zone, a file picker, and a paste box. Each file shows its own progress. */
export function KnowledgeUpload({ fields }: { fields: KnowledgeUploadFields }) {
  const client = useQueryClient();
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const jobsRef = useRef<Job[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const composerRef = useRef<KnowledgeUploadState>(initialKnowledgeUpload());
  const [paste, setPaste] = useState('');

  const settleComposer = (event: KnowledgeUploadEvent) => {
    const applied = applyTransition(
      composerRef.current,
      transitionKnowledgeUpload(composerRef.current, event),
      knowledgeUploadLog,
    );
    composerRef.current = applied.state;
  };

  const commit = (id: string, event: KnowledgeUploadEvent): readonly KnowledgeUploadEffect[] => {
    const current = jobsRef.current;
    const index = current.findIndex((job) => job.id === id);
    const job = index >= 0 ? current[index] : undefined;
    if (!job) return [];
    const applied = applyTransition(
      job.state,
      transitionKnowledgeUpload(job.state, event),
      knowledgeUploadLog,
    );
    const generation = applied.effects.includes('abort') ? job.generation + 1 : job.generation;
    const copy = current.slice();
    copy[index] = { ...job, state: applied.state, generation };
    jobsRef.current = copy;
    setJobs(copy);
    return applied.effects;
  };

  const live = (id: string, generation: number) =>
    jobsRef.current.find((job) => job.id === id)?.generation === generation;

  const send = async (id: string, generation: number) => {
    const job = jobsRef.current.find((item) => item.id === id);
    if (!job || job.generation !== generation || job.state.status !== 'saving') return;
    const review = job.state.review;
    const draft = review?.text.trim() ?? '';
    if (review && draft === '') return;
    const extra = review
      ? {
          ocrText: draft,
          ocrConfidence: String(review.confidence),
          ocrPages: JSON.stringify(review.pages),
          ocrCorrected: draft === review.recognized.trim() ? '0' : '1',
          ocrLanguage: review.language ?? '',
          ocrScript: review.script ?? '',
        }
      : {};
    try {
      const result = await knowledgeResource.create(job.file, { ...fieldsRef.current, ...extra });
      if (!live(id, generation)) return;
      commit(id, { type: 'uploaded', created: result.created });
      await client.invalidateQueries({ queryKey: ['knowledge'] });
    } catch (err) {
      if (!live(id, generation)) return;
      if (
        err instanceof ApiError &&
        err.message === 'That file needs text' &&
        review === null &&
        isPdfFile(job.file)
      ) {
        const effects = commit(id, { type: 'needsText' });
        if (!effects.includes('recognise')) return;
        try {
          const recognised = await recogniseDocument(job.file, (ratio) => {
            if (!live(id, generation)) return;
            commit(id, { type: 'progress', ratio });
          });
          if (!live(id, generation)) return;
          commit(id, { type: 'recognised', review: reviewFrom(recognised) });
        } catch (ocrErr) {
          if (!live(id, generation)) return;
          commit(id, { type: 'fail', message: messageOf(ocrErr) });
        }
        return;
      }
      commit(id, { type: 'fail', message: messageOf(err) });
    }
  };

  const run = async (id: string, generation: number) => {
    const job = jobsRef.current.find((item) => item.id === id);
    if (!job || job.generation !== generation) return;
    try {
      if (isPdfFile(job.file)) commit(id, { type: 'extract' });
      const prepared = await prepareKnowledgeFile(job.file, (ratio) => {
        if (!live(id, generation)) return;
        commit(id, { type: 'progress', ratio });
      });
      if (!live(id, generation)) return;
      if (prepared.kind === 'review') {
        commit(id, { type: 'recognised', review: reviewFrom(prepared) });
        return;
      }
      const effects = commit(id, { type: 'direct' });
      if (effects.includes('upload')) await send(id, generation);
    } catch (err) {
      if (!live(id, generation)) return;
      commit(id, { type: 'fail', message: messageOf(err) });
    }
  };

  const enqueue = (files: File[]) => {
    const next = files.map((file) => {
      const name = file.name || 'pasted.txt';
      const applied = applyTransition(
        initialKnowledgeUpload(),
        transitionKnowledgeUpload(initialKnowledgeUpload(), { type: 'accept', name }),
        knowledgeUploadLog,
      );
      return {
        id: crypto.randomUUID(),
        file,
        state: applied.state,
        generation: 0,
      };
    });
    jobsRef.current = [...jobsRef.current, ...next];
    setJobs(jobsRef.current);
    for (const job of next) void run(job.id, job.generation);
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: (accepted) => {
      settleComposer({ type: 'cancelChoose' });
      enqueue(accepted);
    },
    onDragEnter: () => settleComposer({ type: 'choose' }),
    onDragLeave: () => settleComposer({ type: 'cancelChoose' }),
    onFileDialogOpen: () => settleComposer({ type: 'choose' }),
    onFileDialogCancel: () => settleComposer({ type: 'cancelChoose' }),
    multiple: true,
  });
  const inputProps = getInputProps();
  const confidentialityMissing = fields.confidentiality.trim() === '';

  return (
    <div className="grid min-w-0 gap-4">
      <div
        {...getRootProps({
          tabIndex: -1,
          'data-testid': 'knowledge-drop',
          className: isDragActive
            ? 'relative flex min-h-28 min-w-0 items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed border-primary bg-accent px-4 py-6 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring'
            : 'relative flex min-h-28 min-w-0 items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed border-input bg-card px-4 py-6 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring',
        })}
        style={{ minHeight: '7rem' }}
      >
        <input
          {...inputProps}
          id="knowledge-file"
          aria-label="Upload"
          tabIndex={0}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            maxWidth: '100%',
            height: '7rem',
            opacity: 0,
            cursor: 'pointer',
          }}
        />
        <span className="pointer-events-none text-base font-medium" aria-hidden="true">
          Upload
        </span>
      </div>

      <form
        className="grid min-w-0 gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const text = paste.trim();
          if (text === '') return;
          const file = new File([paste], 'pasted.txt', { type: 'text/plain' });
          setPaste('');
          enqueue([file]);
        }}
      >
        <div className="min-w-0">
          <Label htmlFor="knowledge-paste">Paste</Label>
          <textarea
            id="knowledge-paste"
            className={areaClass}
            value={paste}
            onChange={(event) => setPaste(event.target.value)}
          />
        </div>
        <div>
          <Button type="submit" disabled={paste.trim() === ''}>
            Add
          </Button>
        </div>
      </form>

      {jobs.length > 0 ? (
        <ul className="grid min-w-0 gap-3">
          {jobs.map((job) => {
            const view = knowledgeUploadView(job.state);
            const low = view.review ? lowConfidencePages(view.review.pages) : [];
            return (
              <li key={job.id} className="min-w-0 rounded-3xl border border-border bg-card p-4">
                <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <p className="min-w-0 break-all">{view.name}</p>
                  <p className={view.error ? 'shrink-0 text-danger' : 'shrink-0'}>
                    {view.error || view.label}
                  </p>
                </div>
                <progress
                  className="mt-3 block h-2 w-full accent-primary"
                  max={100}
                  value={view.progress}
                  aria-label={view.name}
                />
                {view.review ? (
                  <div className="mt-4 grid min-w-0 gap-3">
                    <div className="min-w-0">
                      <Label htmlFor={`knowledge-text-${job.id}`}>Text</Label>
                      <textarea
                        id={`knowledge-text-${job.id}`}
                        className={areaClass}
                        value={view.review.text}
                        onChange={(event) => {
                          commit(job.id, { type: 'edit', text: event.target.value });
                        }}
                      />
                    </div>
                    <p>Confidence {view.review.confidence}</p>
                    {view.review.language === null ? <p>Language not detected</p> : null}
                    {view.review.script ? <p>{view.review.script}</p> : null}
                    {low.length > 0 ? <p>{lowPageSentence(low)}</p> : null}
                    <div>
                      <Button
                        type="button"
                        onClick={() => {
                          const effects = commit(job.id, {
                            type: 'save',
                            confidentiality: fieldsRef.current.confidentiality,
                          });
                          const current = jobsRef.current.find((item) => item.id === job.id);
                          if (effects.includes('upload') && current) {
                            void send(current.id, current.generation);
                          }
                        }}
                        disabled={view.saveDisabled || confidentialityMissing}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
