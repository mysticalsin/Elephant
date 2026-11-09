import { MessageCircleQuestion } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { formatLongDate } from '@/lib/format';
import {
  useAskQuestion,
  useResolveQuestion,
  useViewerQuestions,
  type ReelItem,
  type ViewerQuestion,
} from '@/lib/viewer';

const QUESTION_MAX = 2000;

const STATUS_LABEL: Record<ViewerQuestion['status'], string> = {
  open: 'Waiting for an answer',
  answered: 'Answered',
  resolved: 'Resolved',
};

function errorText(err: unknown): string {
  if (err instanceof ApiError && (err.code === 'rate_limited' || err.status === 409)) {
    return err.message;
  }
  return 'Your question was not sent. Try again.';
}

/**
 * Private questions to the person who shared the screening. Only this viewer and the sender's team see them;
 * they work whatever the viewer chose about optional analytics.
 */
export function QuestionsPanel({
  token,
  current,
}: {
  token: string;
  current: ReelItem | undefined;
}) {
  const questions = useViewerQuestions(token);
  const ask = useAskQuestion(token);
  const resolve = useResolveQuestion(token);
  const [body, setBody] = useState('');
  const [aboutCurrent, setAboutCurrent] = useState(true);
  const [sent, setSent] = useState(false);
  const fieldId = useId();
  const hintId = useId();
  const aboutId = useId();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    setSent(false);
    ask.mutate(
      { body: text, ...(aboutCurrent && current ? { videoId: current.videoId } : {}) },
      {
        onSuccess: () => {
          setBody('');
          setSent(true);
        },
      },
    );
  };

  const items = questions.data?.items ?? [];

  return (
    <section
      aria-labelledby="questions-title"
      className="grid gap-4 rounded-3xl border border-white/10 bg-white/5 p-5 backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <MessageCircleQuestion aria-hidden="true" className="size-5 text-yellow" />
        <h2 id="questions-title" className="text-lg font-medium text-white">
          Ask a question
        </h2>
      </div>
      <form onSubmit={submit} className="grid gap-3">
        <label htmlFor={fieldId} className="sr-only">
          Your question
        </label>
        <textarea
          id={fieldId}
          value={body}
          maxLength={QUESTION_MAX}
          rows={3}
          aria-describedby={hintId}
          placeholder="What would you like to know?"
          onChange={(e) => setBody(e.target.value)}
          className="w-full resize-y rounded-xl border border-white/20 bg-black/30 px-4 py-3 text-base text-white placeholder:text-white/50 focus-visible:border-yellow focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-yellow"
        />
        <p id={hintId} className="text-xs text-white/70">
          Only you and the people who shared this screening see your questions.
        </p>
        {current ? (
          <label htmlFor={aboutId} className="flex items-center gap-2 text-sm text-white/80">
            <input
              id={aboutId}
              type="checkbox"
              checked={aboutCurrent}
              onChange={(e) => setAboutCurrent(e.target.checked)}
              className="size-4 accent-yellow"
            />
            About “{current.title}”
          </label>
        ) : null}
        <Button type="submit" variant="secondary" loading={ask.isPending} disabled={!body.trim()}>
          Send question
        </Button>
        <p role="status" aria-live="polite" className="text-sm text-white/80">
          {sent ? 'Question sent. You will see the answer here.' : ''}
        </p>
        {ask.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorText(ask.error)}
          </p>
        ) : null}
      </form>

      {items.length > 0 ? (
        <ol aria-label="Your questions" className="grid gap-3">
          {items.map((q) => (
            <li key={q.id} className="grid gap-2 rounded-2xl bg-black/20 p-4 text-sm">
              <p className="text-xs font-medium uppercase tracking-widest text-white/70">
                {STATUS_LABEL[q.status]}
                {q.videoTitle ? ` · ${q.videoTitle}` : ''}
              </p>
              <p className="whitespace-pre-line text-white">{q.body}</p>
              {q.answer ? (
                <div className="grid gap-1 border-l-2 border-yellow pl-3">
                  <p className="text-xs text-white/70">
                    Answer{q.answeredAt ? `, ${formatLongDate(q.answeredAt)}` : ''}
                  </p>
                  <p className="whitespace-pre-line text-white/90">{q.answer}</p>
                </div>
              ) : null}
              {q.status === 'answered' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="justify-self-start text-white hover:bg-white/10 hover:text-white"
                  loading={resolve.isPending && resolve.variables === q.id}
                  onClick={() => resolve.mutate(q.id)}
                >
                  This answers my question
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
