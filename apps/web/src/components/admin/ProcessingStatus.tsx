import { Archive, CircleCheck, ListChecks, Loader2, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import {
  STATE_LABEL,
  useAdminMutation,
  useAdminVideo,
  videoStateOf,
  type VideoStateKey,
} from '@/lib/admin';
import { api, ApiError } from '@/lib/api';

const STATE = {
  processing: { tone: 'purple', Icon: Loader2, spin: true },
  needs_review: { tone: 'warning', Icon: ListChecks, spin: false },
  new_version_review: { tone: 'warning', Icon: ListChecks, spin: false },
  failed: { tone: 'danger', Icon: TriangleAlert, spin: false },
  published: { tone: 'success', Icon: CircleCheck, spin: false },
  archived: { tone: 'neutral', Icon: Archive, spin: false },
} as const;

/** A video's state as a capsule: always a word and an icon, never colour alone. */
export function StateBadge({ state }: { state: VideoStateKey }) {
  const { tone, Icon, spin } = STATE[state];
  return (
    <Badge tone={tone}>
      <Icon aria-hidden="true" className={spin ? 'animate-spin motion-reduce:animate-none' : ''} />
      {STATE_LABEL[state]}
    </Badge>
  );
}

/** Puts a failed version back into the pipeline. */
export function ReprocessButton({
  videoId,
  versionId,
  size = 'sm',
}: {
  videoId: string;
  versionId: string;
  size?: 'sm' | 'md';
}) {
  const reprocess = useAdminMutation(() =>
    api(`/api/admin/videos/${videoId}/versions/${versionId}/reprocess`, { method: 'POST' }),
  );
  return (
    <Button
      variant="secondary"
      size={size}
      loading={reprocess.isPending}
      onClick={() =>
        reprocess.mutate(undefined, {
          onSuccess: () => toast.success({ title: 'Processing started again' }),
          onError: (e) =>
            toast.error({
              title: 'Could not reprocess',
              description: e instanceof ApiError ? e.message : 'Try again.',
            }),
        })
      }
    >
      Reprocess
    </Button>
  );
}

/**
 * Live status of one video's latest version: refreshes every five seconds while it is processing, says what
 * happens next, and offers the review (or a reprocess, when it failed).
 */
export function ProcessingStatus({ videoId }: { videoId: string }) {
  const detail = useAdminVideo(videoId);
  if (!detail.data) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Checking status
      </p>
    );
  }
  const { video, versions } = detail.data;
  const state = videoStateOf(video);
  const version = versions.find((v) => v.id === video.currentVersionId);

  return (
    <div className="grid gap-3 rounded-2xl border border-border bg-background p-4">
      <div className="flex flex-wrap items-center gap-3">
        <StateBadge state={state} />
        <span className="min-w-0 truncate text-sm font-medium text-heading">{video.title}</span>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {state === 'processing'
          ? 'Vision is transcoding the video and reading it for customer names. This takes a few minutes.'
          : state === 'needs_review' || state === 'new_version_review'
            ? 'Processing finished. Review what Vision found before publishing.'
            : state === 'failed'
              ? (version?.error ?? 'Processing failed.')
              : 'Processing finished.'}
      </p>
      {state === 'processing' ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="vx-indeterminate h-full w-1/3 rounded-full bg-primary" />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {(state === 'needs_review' || state === 'new_version_review') && version ? (
          <Button asChild size="sm">
            <Link to={`/admin/review/${video.id}?versionId=${version.id}`}>Review</Link>
          </Button>
        ) : null}
        {state === 'failed' && version ? (
          <ReprocessButton videoId={video.id} versionId={version.id} />
        ) : null}
        <Button asChild variant="ghost" size="sm">
          <Link to={`/admin/videos/${video.id}`}>Open video</Link>
        </Button>
      </div>
    </div>
  );
}
