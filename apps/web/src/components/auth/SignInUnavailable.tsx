import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Shown instead of a sign-in form when the page could not learn how this deployment signs people in. */
export function SignInUnavailable({
  onRetry,
  retrying = false,
}: {
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-6">
      <p
        role="alert"
        className="flex items-start gap-2.5 rounded-[6px] border border-danger/30 bg-danger-soft/70 px-3.5 py-3 text-sm text-danger"
      >
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> Sign-in unavailable.
        Check your connection, then retry.
      </p>
      <Button type="button" size="lg" onClick={onRetry} loading={retrying} disabled={retrying}>
        {retrying ? 'Retrying' : 'Retry'}
      </Button>
    </div>
  );
}
