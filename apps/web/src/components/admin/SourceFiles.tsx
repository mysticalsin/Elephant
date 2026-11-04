import { Download, FileArchive, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Uploader } from '@/components/admin/Uploader';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { useAdminMutation, type SourceFileRow } from '@/lib/admin';
import { api, ApiError } from '@/lib/api';
import { formatBytes, formatDate } from '@/lib/format';

function DeleteSourceDialog({ source, onClose }: { source: SourceFileRow; onClose: () => void }) {
  const remove = useAdminMutation(() =>
    api(`/api/admin/sources/${source.id}`, { method: 'DELETE' }),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete source file</DialogTitle>
          <DialogDescription>
            {source.name} will be removed for good. The video itself is not affected.
          </DialogDescription>
        </DialogHeader>
        {remove.error ? (
          <p role="alert" className="text-sm text-danger">
            {remove.error instanceof ApiError ? remove.error.message : 'Try again.'}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => {
                  toast.success({ title: 'Source file deleted' });
                  onClose();
                },
              })
            }
          >
            Delete file
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Raw and project files kept with a video: admin only. List, add, download and delete. */
export function SourceFiles({
  videoId,
  sources,
}: {
  videoId: string;
  sources: readonly SourceFileRow[];
}) {
  const [deleting, setDeleting] = useState<SourceFileRow | null>(null);
  return (
    <div className="grid gap-5">
      {sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No source files yet. Add the raw footage or project files that produced this video.
        </p>
      ) : (
        <ul className="grid gap-2">
          {sources.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 pl-4"
            >
              <FileArchive className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium text-heading">{s.name}</span>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {formatBytes(s.size)} · added {formatDate(s.createdAt)}
                </span>
              </span>
              <Button asChild variant="secondary" size="sm">
                <a href={`/api/admin/sources/${s.id}/download`} download>
                  <Download aria-hidden="true" />
                  Download<span className="sr-only"> {s.name}</span>
                </a>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(s)}>
                <Trash2 aria-hidden="true" />
                Delete<span className="sr-only"> {s.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Uploader kind="source" videoId={videoId} />
      {deleting ? <DeleteSourceDialog source={deleting} onClose={() => setDeleting(null)} /> : null}
    </div>
  );
}
