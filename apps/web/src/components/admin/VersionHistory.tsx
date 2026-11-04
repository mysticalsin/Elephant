import { Link } from 'react-router';
import { ReprocessButton } from '@/components/admin/ProcessingStatus';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { AdminVersion, VersionStatus } from '@/lib/admin';
import { formatDateTime, formatDuration } from '@/lib/format';

const VERSION_STATE: Record<
  VersionStatus,
  { label: string; tone: 'purple' | 'warning' | 'danger' | 'success' | 'neutral' }
> = {
  uploading: { label: 'Uploading', tone: 'neutral' },
  processing: { label: 'Processing', tone: 'purple' },
  needs_review: { label: 'Needs review', tone: 'warning' },
  ready: { label: 'Reviewed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
};

export interface VersionHistoryProps {
  videoId: string;
  versions: readonly AdminVersion[];
  publishedVersionId: string | null;
}

/** Every version of a video, newest first: its state, when it was uploaded, which one is live, and what to do next. */
export function VersionHistory({ videoId, versions, publishedVersionId }: VersionHistoryProps) {
  return (
    <ul className="grid gap-3">
      {versions.map((v) => {
        const state = VERSION_STATE[v.status];
        const live = v.id === publishedVersionId;
        return (
          <li
            key={v.id}
            className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-[1fr_auto] sm:items-center"
          >
            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-heading">Version {v.number}</span>
                <Badge tone={state.tone}>{state.label}</Badge>
                {live ? <Badge tone="success">Published</Badge> : null}
              </div>
              <p className="text-sm text-muted-foreground tabular-nums">
                Uploaded {formatDateTime(v.createdAt)}
                {v.durationMs ? ` · ${formatDuration(v.durationMs / 1000)}` : ''}
                {v.sourceName ? ` · ${v.sourceName}` : ''}
              </p>
              {v.status === 'failed' && v.error ? (
                <p className="text-sm text-danger">{v.error}</p>
              ) : null}
            </div>
            <div className="flex gap-2">
              {v.status === 'needs_review' || v.status === 'ready' ? (
                <Button
                  asChild
                  size="sm"
                  variant={v.status === 'needs_review' ? 'primary' : 'secondary'}
                >
                  <Link to={`/admin/review/${videoId}?versionId=${v.id}`}>
                    {v.status === 'needs_review' ? 'Review' : 'Open review'}
                    <span className="sr-only"> version {v.number}</span>
                  </Link>
                </Button>
              ) : null}
              {v.status === 'failed' ? (
                <ReprocessButton videoId={videoId} versionId={v.id} />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
