import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { useAdminMutation, type Analysis } from '@/lib/admin';
import { api, ApiError } from '@/lib/api';
import { formatDuration } from '@/lib/format';

interface Row {
  key: number;
  time: string;
  title: string;
}

/** `1:15` or `1:02:05` or plain seconds to milliseconds; null when it is not a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const seconds = parts.reduce((total, p) => total * 60 + Number(p), 0);
  return seconds * 1000;
}

/** The AI's summary and chapters, editable. Saved to the version being reviewed. */
export function AnalysisEditor({
  versionId,
  analysis,
  locked = false,
}: {
  versionId: string;
  analysis: Analysis | null;
  /** The version is live: its summary and chapters can no longer change. */
  locked?: boolean;
}) {
  const summaryId = useId();
  const [summary, setSummary] = useState(analysis?.summary ?? '');
  const [rows, setRows] = useState<Row[]>(
    (analysis?.chapters ?? []).map((c, key) => ({
      key,
      time: formatDuration(c.startMs / 1000),
      title: c.title,
    })),
  );
  const [next, setNext] = useState(rows.length);

  const save = useAdminMutation((body: unknown) =>
    api(`/api/admin/versions/${versionId}/analysis`, { method: 'PATCH', body }),
  );

  const parsed = rows.map((r) => ({ ...r, ms: parseTime(r.time) }));
  const invalid = parsed.some((r) => r.ms === null || r.title.trim() === '');

  if (analysis && locked) {
    return (
      <div className="grid gap-4">
        <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">
          Upload a new version to change a live video's summary.
        </p>
        <p className="text-base leading-relaxed whitespace-pre-line">{analysis.summary}</p>
        <ol className="grid gap-1 text-sm text-muted-foreground tabular-nums">
          {(analysis.chapters ?? []).map((c) => (
            <li key={c.startMs}>
              {formatDuration(c.startMs / 1000)} {c.title}
            </li>
          ))}
        </ol>
      </div>
    );
  }

  if (!analysis) {
    return (
      <p className="text-sm text-muted-foreground">
        The AI summary and chapters appear here once processing has finished.
      </p>
    );
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid) return;
        save.mutate(
          {
            summary: summary.trim() === '' ? null : summary,
            chapters: parsed.map((r) => ({ startMs: r.ms as number, title: r.title.trim() })),
          },
          {
            onSuccess: () => toast.success({ title: 'Summary and chapters saved' }),
            onError: (err) =>
              toast.error({
                title: 'Could not save',
                description: err instanceof ApiError ? err.message : 'Try again.',
              }),
          },
        );
      }}
    >
      <div>
        <Label htmlFor={summaryId}>AI summary</Label>
        <textarea
          id={summaryId}
          rows={5}
          maxLength={5000}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="w-full rounded-xl border border-input bg-card px-4 py-3 text-base text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        />
      </div>

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-medium">Chapters</legend>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">No chapters.</p> : null}
        {parsed.map((r, i) => (
          <div key={r.key} className="flex items-start gap-2">
            <Input
              aria-label={`Chapter ${i + 1} start time`}
              aria-invalid={r.ms === null}
              inputMode="numeric"
              className="w-24 shrink-0 tabular-nums"
              value={r.time}
              onChange={(e) =>
                setRows((all) =>
                  all.map((x) => (x.key === r.key ? { ...x, time: e.target.value } : x)),
                )
              }
            />
            <Input
              aria-label={`Chapter ${i + 1} title`}
              aria-invalid={r.title.trim() === ''}
              value={r.title}
              maxLength={120}
              onChange={(e) =>
                setRows((all) =>
                  all.map((x) => (x.key === r.key ? { ...x, title: e.target.value } : x)),
                )
              }
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove chapter ${i + 1}`}
              onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        ))}
        {invalid ? (
          <p role="alert" className="text-sm text-danger">
            Each chapter needs a start time such as 1:15 and a title.
          </p>
        ) : null}
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setRows((all) => [...all, { key: next, time: '0:00', title: '' }]);
              setNext(next + 1);
            }}
          >
            <Plus aria-hidden="true" />
            Add chapter
          </Button>
        </div>
      </fieldset>

      <div>
        <Button type="submit" loading={save.isPending} disabled={invalid}>
          Save summary and chapters
        </Button>
      </div>
    </form>
  );
}
