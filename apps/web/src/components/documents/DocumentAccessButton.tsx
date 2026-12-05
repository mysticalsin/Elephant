import { Globe, Lock } from 'lucide-react';
import { useState } from 'react';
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
import { useSetDocumentAccess, type DocumentAccess } from '@/lib/documents';

const message = (error: unknown) => (error instanceof Error ? error.message : 'Try again.');

/**
 * The same post-share switch as a screening: fully public, or require an email.
 * There is no organisation lock on a document link.
 */
export function DocumentAccessButton({
  documentId,
  accessMode,
}: {
  documentId: string;
  accessMode: DocumentAccess;
}) {
  const [open, setOpen] = useState(false);
  const change = useSetDocumentAccess(documentId);
  const publicNow = accessMode === 'public';
  const next: DocumentAccess = publicNow ? 'email' : 'public';
  const label = publicNow ? 'Require email' : 'Make fully public';
  const title = publicNow ? 'Require an email again?' : 'Make this document fully public?';
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {publicNow ? <Lock aria-hidden="true" /> : <Globe aria-hidden="true" />}
        {label}
      </Button>
      <Dialog open={open} onOpenChange={(nextOpen) => !change.isPending && setOpen(nextOpen)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {publicNow
                ? 'People must confirm an email before they can download. The next request without that confirmation is refused.'
                : 'Anyone with the link can download the file, with no email.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={change.isPending}>
              Cancel
            </Button>
            <Button
              loading={change.isPending}
              onClick={() =>
                change.mutate(next, {
                  onSuccess: () => {
                    setOpen(false);
                    toast.success({
                      title: publicNow ? 'Email required' : 'Document is fully public',
                    });
                  },
                  onError: (error) =>
                    toast.error({ title: 'Could not change access', description: message(error) }),
                })
              }
            >
              {label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
