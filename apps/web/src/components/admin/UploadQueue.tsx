import { CircleCheck, FileVideo, Pause, Play, RotateCw, TriangleAlert, X } from 'lucide-react';
import { Link } from 'react-router';
import { ProcessingStatus } from '@/components/admin/ProcessingStatus';
import { Button } from '@/components/ui/button';
import { formatBytes, formatDuration } from '@/lib/format';
import type { UploadItem } from '@/lib/use-uploads';

const STATE_TEXT: Record<UploadItem['state'], string> = {
  queued: 'Waiting to start',
  starting: 'Starting',
  uploading: 'Uploading',
  paused: 'Paused',
  completing: 'Finishing',
  done: 'Uploaded',
  error: 'Upload stopped',
  cancelled: 'Cancelled',
  rejected: 'Not uploaded',
  idle: 'Waiting to start',
};

function eta(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  if (seconds < 5) return 'a few seconds left';
  return seconds < 90 ? `${Math.round(seconds)} s left` : `${formatDuration(seconds)} left`;
}

export interface UploadQueueProps {
  items: readonly UploadItem[];
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
}

/** One card per file: progress, speed, time left, and the controls that fit its state. */
export function UploadQueue({
  items,
  onPause,
  onResume,
  onCancel,
  onRetry,
  onDismiss,
}: UploadQueueProps) {
  if (items.length === 0) return null;
  return (
    <ul className="grid gap-3" aria-label="Uploads">
      {items.map((item) => {
        const progress = item.progress;
        const percent =
          progress && progress.totalBytes > 0
            ? Math.floor((progress.uploadedBytes / progress.totalBytes) * 100)
            : item.state === 'done'
              ? 100
              : 0;
        const active = ['queued', 'starting', 'uploading', 'paused', 'completing'].includes(
          item.state,
        );
        const speed =
          item.state === 'uploading' && progress && progress.bytesPerSecond > 0
            ? `${formatBytes(progress.bytesPerSecond)}/s`
            : null;
        const left = item.state === 'uploading' && progress ? eta(progress.etaSeconds) : null;
        return (
          <li
            key={item.id}
            className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-(--shadow-card)"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
                {item.state === 'done' ? (
                  <CircleCheck className="size-5" aria-hidden="true" />
                ) : item.state === 'error' || item.state === 'rejected' ? (
                  <TriangleAlert className="size-5" aria-hidden="true" />
                ) : (
                  <FileVideo className="size-5" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-medium text-heading">{item.file.name}</p>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {formatBytes(item.file.size)}
                </p>
              </div>
              <div className="flex shrink-0 gap-1.5">
                {item.state === 'uploading' ? (
                  <Button variant="ghost" size="sm" onClick={() => onPause(item.id)}>
                    <Pause aria-hidden="true" />
                    Pause<span className="sr-only"> {item.file.name}</span>
                  </Button>
                ) : null}
                {item.state === 'paused' ? (
                  <Button variant="ghost" size="sm" onClick={() => onResume(item.id)}>
                    <Play aria-hidden="true" />
                    Resume<span className="sr-only"> {item.file.name}</span>
                  </Button>
                ) : null}
                {item.state === 'error' ? (
                  <Button variant="secondary" size="sm" onClick={() => onRetry(item.id)}>
                    <RotateCw aria-hidden="true" />
                    Try again<span className="sr-only"> {item.file.name}</span>
                  </Button>
                ) : null}
                {active || item.state === 'error' ? (
                  <Button variant="ghost" size="sm" onClick={() => onCancel(item.id)}>
                    <X aria-hidden="true" />
                    Cancel<span className="sr-only"> {item.file.name}</span>
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => onDismiss(item.id)}>
                    Dismiss<span className="sr-only"> {item.file.name}</span>
                  </Button>
                )}
              </div>
            </div>

            {item.state !== 'rejected' ? (
              <div className="grid gap-1.5">
                <div
                  role="progressbar"
                  aria-label={`Upload progress for ${item.file.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className="h-2 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out motion-reduce:transition-none"
                    style={{ width: `${percent}%` }}
                  />
                </div>
                <div className="flex flex-wrap justify-between gap-x-4 text-sm text-muted-foreground">
                  <span role="status">{STATE_TEXT[item.state]}</span>
                  <span className="tabular-nums">
                    {percent}%{speed ? ` · ${speed}` : ''}
                    {left ? ` · ${left}` : ''}
                  </span>
                </div>
              </div>
            ) : null}

            {item.error ? (
              <p role="alert" className="text-sm text-danger">
                {item.error}
              </p>
            ) : null}

            {item.state === 'done' && item.result ? (
              item.result.versionId ? (
                <div className="grid gap-2">
                  <ProcessingStatus videoId={item.result.videoId} />
                  <Link
                    to={`/admin/videos/${item.result.videoId}`}
                    className="text-sm font-medium text-link underline-offset-4 hover:underline"
                  >
                    Track processing
                  </Link>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Added to the video's source files.</p>
              )
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
