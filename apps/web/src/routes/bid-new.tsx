import {
  FACT_COMPANIES,
  FACT_COMPANY_LABEL,
  SAMPLE_CONTEXT,
  SAMPLE_RFP,
  SAMPLE_RFP_NAME,
  SAMPLE_TITLE,
} from '@vision/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useDropzone } from 'react-dropzone';
import { Link, useNavigate } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { useCreateBid } from '@/lib/bids';
import { cn } from '@/lib/cn';
import { prepareKnowledgeFile, PrepareError, type ReviewedText } from '@/lib/knowledge-ocr';

const areaClass =
  'min-h-40 w-full min-w-0 max-w-full rounded-xl border border-input bg-card px-4 py-3 text-base leading-relaxed text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-[invalid=true]:border-danger';

const selectClass =
  'h-12 w-full min-w-0 rounded-xl border border-input bg-card px-4 text-base text-foreground transition-[border-color,box-shadow] duration-150 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/** Words a person can act on. The server text stays the same underneath. */
function plainCreateError(message: string): string {
  switch (message) {
    case 'A file or context is required':
      return 'Add a file or paste some context.';
    case 'That file needs text':
      return 'That file has no text yet. Add the recognised text, or paste context instead.';
    case 'A title is required':
      return 'Enter a title.';
    case 'That context is too long':
      return 'That context is too long. Shorten it and try again.';
    case 'That company is not available':
      return 'Choose a company from the list.';
    case 'That file is too large':
      return 'That file is too large.';
    case 'That file could not be read':
      return 'That file could not be read. Try another file, or paste the context.';
    case 'Could not save':
      return 'Could not create this bid. Try again.';
    default:
      return message;
  }
}

/** One file and one paste. The draft is filled from both. */
export default function BidNewPage() {
  const create = useCreateBid();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState<(typeof FACT_COMPANIES)[number]>('mantu');
  const [context, setContext] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<ReviewedText | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const readToken = useRef(0);
  const alertRef = useRef<HTMLParagraphElement>(null);

  const shown = error ? plainCreateError(error) : '';
  const titleInvalid = shown === 'Enter a title.';
  const sourceInvalid = shown === 'Add a file or paste some context.';
  const sourceNote =
    sourceInvalid || shown.startsWith('That file') || shown.startsWith('That context');

  useEffect(() => {
    if (!shown) return;
    const node = alertRef.current;
    if (!node) return;
    node.focus();
    if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center' });
  }, [shown]);

  const drop = useDropzone({
    multiple: false,
    onDrop: (files) => {
      const next = files[0];
      if (!next) return;
      const token = ++readToken.current;
      setError('');
      setFile(next);
      setReview(null);
      setReading(true);
      void prepareKnowledgeFile(next, () => undefined)
        .then((prepared) => {
          if (token !== readToken.current) return;
          if (prepared.kind === 'review') setReview(prepared);
        })
        .catch((err: unknown) => {
          if (token !== readToken.current) return;
          setFile(null);
          setError(err instanceof PrepareError ? err.message : 'That file could not be read');
        })
        .finally(() => {
          if (token === readToken.current) setReading(false);
        });
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (reading) return;
    if (title.trim() === '') {
      setError('A title is required');
      return;
    }
    if (!file && context.trim() === '') {
      setError('A file or context is required');
      return;
    }
    const ocrBox = document.getElementById('bid-ocr') as HTMLTextAreaElement | null;
    const contextBox = document.getElementById('bid-context') as HTMLTextAreaElement | null;
    const ocrValue = ocrBox?.value.trim() ?? '';
    const contextValue = (contextBox?.value ?? context).trim();
    if (ocrBox && ocrValue === '') {
      setError('That file needs text');
      return;
    }
    const body = new FormData();
    body.set('title', title);
    body.set('company', company);
    if (contextValue !== '') body.set('context', contextValue);
    if (file) body.set('file', file);
    if (ocrBox) {
      body.set('ocrText', ocrValue);
      body.set('ocrConfidence', String(Math.round(review?.confidence ?? 80)));
      body.set(
        'ocrPages',
        JSON.stringify(
          (review?.pages?.length ? review.pages : [{ page: 1, confidence: 80 }]).map((page) => ({
            page: page.page,
            confidence: Math.round(page.confidence),
          })),
        ),
      );
      body.set('ocrCorrected', '1');
      if (review?.language) body.set('ocrLanguage', review.language);
      if (review?.script) body.set('ocrScript', review.script);
    }
    setError('');
    create.mutate(body, {
      onSuccess: (draft) => {
        void navigate(`/bids/${draft.bid.id}`);
      },
      onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save'),
    });
  };

  const describedBy = (hintId: string) => (sourceInvalid ? `${hintId} bid-error` : hintId);
  const note = shown ? (
    <p
      ref={alertRef}
      id="bid-error"
      tabIndex={-1}
      role="alert"
      className="rounded-2xl border border-danger/40 bg-danger-soft px-5 py-4 text-base text-danger outline-none"
    >
      {shown}
    </p>
  ) : null;

  return (
    <>
      <PageHeader
        title="New bid"
        description="A file, a paste, or both. Lines that start with Buyer:, Need:, Scope:, or Context: fill those fields."
      />
      <form
        data-testid="bid-form"
        className="grid min-w-0 max-w-3xl gap-8"
        onSubmit={onSubmit}
        noValidate
      >
        <div className="grid gap-6">
          <div className="min-w-0">
            <Label htmlFor="bid-title">Title</Label>
            <Input
              id="bid-title"
              name="title"
              value={title}
              aria-invalid={titleInvalid || undefined}
              aria-describedby={titleInvalid ? 'bid-error' : undefined}
              onChange={(event) => {
                setTitle(event.target.value);
                setError('');
              }}
            />
            {titleInvalid ? note : null}
          </div>
          <div className="min-w-0">
            <Label htmlFor="bid-company">Company</Label>
            <select
              id="bid-company"
              name="company"
              className={selectClass}
              value={company}
              onChange={(event) =>
                setCompany(event.target.value as (typeof FACT_COMPANIES)[number])
              }
            >
              {FACT_COMPANIES.map((item) => (
                <option key={item} value={item}>
                  {FACT_COMPANY_LABEL[item]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <section className="grid gap-6 border-t border-border pt-8" aria-labelledby="bid-source">
          <div>
            <h2 id="bid-source" className="text-xl text-heading">
              Source
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Add a file, paste context, or both.
            </p>
          </div>
          <div className="grid gap-2">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <Label className="mb-1" htmlFor="bid-file">
                  File
                </Label>
                <p id="bid-file-hint" className="text-sm text-muted-foreground">
                  PDF, Word, or text. Optional if you paste context.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setError('');
                  setReview(null);
                  setReading(false);
                  setFile(new File([SAMPLE_RFP], SAMPLE_RFP_NAME, { type: 'text/plain' }));
                  setContext(SAMPLE_CONTEXT);
                  setTitle((current) => (current.trim() === '' ? SAMPLE_TITLE : current));
                }}
              >
                Use the sample
              </Button>
            </div>
            <div
              {...drop.getRootProps()}
              data-testid="bid-drop"
              className={cn(
                'grid min-h-40 min-w-0 cursor-pointer place-items-center rounded-2xl border border-dashed px-6 py-8 text-center transition-colors',
                drop.isDragActive || drop.isFocused
                  ? 'border-primary bg-accent'
                  : 'border-input bg-card',
                sourceInvalid && 'border-danger bg-danger-soft',
              )}
            >
              <input
                {...drop.getInputProps({
                  id: 'bid-file',
                  'aria-describedby': describedBy('bid-file-hint'),
                  'aria-invalid': sourceInvalid || undefined,
                })}
              />
              {file ? (
                <div className="grid gap-1">
                  <p className="text-sm text-muted-foreground">File chosen</p>
                  <p className="break-all text-base font-medium text-heading">{file.name}</p>
                  <p
                    className="text-sm text-muted-foreground"
                    role={reading ? 'status' : undefined}
                  >
                    {reading ? 'Reading the file' : 'Click or drop to replace it'}
                  </p>
                </div>
              ) : (
                <div className="grid gap-1">
                  <p className="text-base font-medium text-heading">Drop a file</p>
                  <p className="text-sm text-muted-foreground">or click to choose one</p>
                </div>
              )}
            </div>
          </div>
          {review ? (
            <div className="min-w-0">
              <Label htmlFor="bid-ocr">Recognised text</Label>
              <p id="bid-ocr-hint" className="-mt-1 mb-2 text-sm text-muted-foreground">
                Read this before you create the bid. The draft uses this text.
              </p>
              <textarea
                id="bid-ocr"
                name="ocrText"
                className={areaClass}
                aria-describedby="bid-ocr-hint"
                value={review.text}
                onChange={(event) => setReview({ ...review, text: event.target.value })}
              />
            </div>
          ) : null}
          <div className="min-w-0">
            <Label htmlFor="bid-context">Context</Label>
            <p id="bid-context-hint" className="-mt-1 mb-2 text-sm text-muted-foreground">
              Optional if you add a file. A line that starts with Context: fills that field.
            </p>
            <textarea
              id="bid-context"
              name="context"
              className={areaClass}
              aria-invalid={sourceInvalid || undefined}
              aria-describedby={describedBy('bid-context-hint')}
              value={context}
              onChange={(event) => {
                setContext(event.target.value);
                setError('');
              }}
            />
          </div>
          {sourceNote ? note : null}
        </section>

        {!titleInvalid && !sourceNote ? note : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={create.isPending} disabled={reading}>
            Create bid
          </Button>
          <Button asChild variant="secondary">
            <Link to="/bids">Cancel</Link>
          </Button>
        </div>
      </form>
    </>
  );
}
