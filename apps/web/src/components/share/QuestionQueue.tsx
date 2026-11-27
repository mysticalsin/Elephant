import { ClipboardCopy, MessageCircleQuestion } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { When } from '@/components/share/When';
import { useAnswerQuestion, useShareQuestions, type ShareQuestion } from '@/lib/shares';

const ANSWER_MAX = 4000;

const STATUS_TEXT: Record<ShareQuestion['status'], string> = {
  open: 'Needs an answer',
  answered: 'Answered, waiting for the viewer',
  resolved: 'Resolved by the viewer',
};

function AnswerForm({ shareId, question }: { shareId: string; question: ShareQuestion }) {
  const answer = useAnswerQuestion(shareId);
  const [text, setText] = useState(question.answer ?? '');
  const [conflict, setConflict] = useState(false);
  const loadedAtSubmit = useRef<{
    status: ShareQuestion['status'];
    answer: string | null;
  } | null>(null);
  const fieldId = useId();

  // A refused write reloads the row. Show that answer instead of the one that was rejected.
  useEffect(() => {
    const loaded = loadedAtSubmit.current;
    if (!answer.isError || !loaded) return;
    if (question.status === loaded.status && question.answer === loaded.answer) return;
    loadedAtSubmit.current = { status: question.status, answer: question.answer };
    setConflict(true);
    setText(question.answer ?? '');
  }, [answer.isError, question.status, question.answer]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = text.trim();
    if (!next || question.status === 'resolved') return;
    setConflict(false);
    loadedAtSubmit.current = { status: question.status, answer: question.answer };
    answer.mutate({ questionId: question.id, answer: next, status: question.status });
  };
  return (
    <form onSubmit={submit} className="grid gap-2">
      <label htmlFor={fieldId} className="text-sm font-medium">
        {question.answer ? 'Change the answer' : 'Answer'}
      </label>
      <textarea
        id={fieldId}
        value={text}
        rows={3}
        maxLength={ANSWER_MAX}
        onChange={(e) => setText(e.target.value)}
        className="w-full resize-y rounded-xl border border-input bg-card px-4 py-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" loading={answer.isPending} disabled={!text.trim()}>
          Send answer
        </Button>
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {answer.isSuccess ? 'Answer saved. The viewer sees it in the screening.' : ''}
        </p>
      </div>
      {answer.isError ? (
        <p role="alert" className="text-sm text-danger">
          {conflict
            ? 'The answer was not saved. The question changed, so the answer on screen is the one that was kept.'
            : 'The answer was not saved. Try again.'}
        </p>
      ) : null}
    </form>
  );
}

/**
 * The viewers' private questions on this screening and a brief of what is still open, ready to paste into
 * meeting notes. Nothing is sent to anyone from here: answers appear in the screening for the viewer who asked.
 */
export function QuestionQueue({ shareId }: { shareId: string }) {
  const query = useShareQuestions(shareId);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  if (query.isPending) return <Skeleton className="h-32 w-full rounded-3xl" />;
  if (query.isError) {
    return (
      <div role="alert" className="flex items-center gap-3 text-sm text-danger">
        Could not load questions.
        <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const { items, brief, truncated } = query.data;
  if (items.length === 0) {
    return (
      <EmptyState
        icon={MessageCircleQuestion}
        title="No questions yet"
        description="Viewers can ask questions from the screening. Only they and you see them."
      />
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(brief.text);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };

  const ordered = [
    ...items.filter((q) => q.status === 'open'),
    ...items.filter((q) => q.status === 'answered'),
    ...items.filter((q) => q.status === 'resolved'),
  ];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-card p-5 shadow-card">
        <p className="text-sm">
          <span className="font-medium">{brief.open}</span> open ·{' '}
          <span className="font-medium">{brief.awaitingConfirmation}</span> waiting for the viewer ·{' '}
          <span className="font-medium">{brief.resolved}</span> resolved
        </p>
        <div className="flex items-center gap-3">
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {copied === 'yes'
              ? 'Meeting brief copied.'
              : copied === 'no'
                ? 'Copy failed: select the brief below.'
                : ''}
          </p>
          <Button size="sm" variant="secondary" onClick={() => void copy()}>
            <ClipboardCopy aria-hidden="true" /> Copy meeting brief
          </Button>
        </div>
      </div>
      {copied === 'no' ? (
        <textarea
          readOnly
          aria-label="Meeting brief"
          value={brief.text}
          rows={8}
          className="w-full rounded-xl border border-input bg-card px-4 py-3 font-mono text-sm"
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : null}
      <ol aria-label="Questions" className="grid gap-4">
        {ordered.map((q) => (
          <li
            key={q.id}
            className="grid gap-3 rounded-3xl border border-border bg-card p-5 shadow-card"
          >
            <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
              {STATUS_TEXT[q.status]}
              {q.videoTitle ? ` · ${q.videoTitle}` : ''}
            </p>
            <p className="text-sm text-muted-foreground">
              {q.askedBy} · <When ms={q.createdAt} />
            </p>
            <p className="whitespace-pre-line break-words">{q.body}</p>
            {q.status === 'resolved' ? (
              <p className="whitespace-pre-line border-l-4 border-primary pl-3 text-sm">
                {q.answer}
              </p>
            ) : (
              <AnswerForm shareId={shareId} question={q} />
            )}
          </li>
        ))}
      </ol>
      {truncated ? (
        <p className="text-sm text-muted-foreground">Showing the first 500 questions.</p>
      ) : null}
    </div>
  );
}
