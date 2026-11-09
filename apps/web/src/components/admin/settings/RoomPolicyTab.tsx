import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { errorMessage, useSaveRoomPolicy, useSettings, type RoomPolicy } from '@/lib/portal';

function PolicyForm({ current }: { current: RoomPolicy }) {
  const save = useSaveRoomPolicy();
  const [policy, setPolicy] = useState<RoomPolicy>(current);
  const [error, setError] = useState<string | null>(null);
  const unchanged =
    policy.rightsGate === current.rightsGate &&
    policy.viewerAnalyticsConsent === current.viewerAnalyticsConsent;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    save.mutate(policy, {
      onSuccess: () => toast.success({ title: 'Screening room policy saved' }),
      onError: (err) => setError(errorMessage(err)),
    });
  };

  const radio = <K extends keyof RoomPolicy>(
    key: K,
    value: RoomPolicy[K],
    label: string,
    hint: string,
  ) => (
    <label className="flex items-start gap-3 text-sm">
      <input
        type="radio"
        name={key}
        checked={policy[key] === value}
        onChange={() => setPolicy((p) => ({ ...p, [key]: value }))}
        className="mt-1 size-4 accent-primary"
      />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-muted-foreground">{hint}</span>
      </span>
    </label>
  );

  return (
    <form onSubmit={submit} className="grid max-w-2xl gap-6">
      <fieldset className="grid gap-3 rounded-3xl border border-border bg-card p-6">
        <legend className="px-1 font-medium text-heading">Sharing rights for new screenings</legend>
        {radio(
          'rightsGate',
          'off',
          'Block only recorded problems',
          'Withdrawn, expired, overdue, internal-only and not-by-link stories are blocked. Stories nobody reviewed can still be shared.',
        )}
        {radio(
          'rightsGate',
          'enforce',
          'Require a recorded decision',
          'Also blocks stories nobody has reviewed. Turn this on once the stories you share have rights recorded.',
        )}
      </fieldset>
      <fieldset className="grid gap-3 rounded-3xl border border-border bg-card p-6">
        <legend className="px-1 font-medium text-heading">Viewer watch analytics</legend>
        {radio(
          'viewerAnalyticsConsent',
          'not_required',
          'Record as today',
          'Opens, plays and watch time are recorded for every verified viewer, as the privacy notice describes.',
        )}
        {radio(
          'viewerAnalyticsConsent',
          'required',
          'Ask viewers first',
          'Viewers choose Allow or No, thanks. Nothing optional is recorded before they allow it; watching and questions work either way.',
        )}
        <p className="text-sm text-muted-foreground">
          Which choice your organisation needs is a legal decision. Vision applies it; it does not
          make it.
        </p>
      </fieldset>
      {error ? (
        <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={save.isPending} disabled={unchanged}>
          Save policy
        </Button>
      </div>
    </form>
  );
}

/** The policy every screening room follows: the rights gate for new links and the analytics consent mode. */
export function RoomPolicyTab() {
  const settings = useSettings();
  return (
    <section aria-labelledby="rooms-title" className="grid gap-6">
      <div>
        <h2 id="rooms-title" className="text-xl">
          Screening rooms
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          What may go on a new screening link, and whether viewers are asked before their watching
          is recorded.
        </p>
      </div>
      {settings.isPending ? (
        <Skeleton className="h-48 w-full max-w-2xl rounded-3xl" />
      ) : settings.isError ? (
        <p role="alert" className="text-sm text-danger">
          {settings.error.message}
        </p>
      ) : (
        <PolicyForm
          key={`${settings.data.rightsGate}-${settings.data.viewerAnalyticsConsent}`}
          current={{
            rightsGate: settings.data.rightsGate ?? 'off',
            viewerAnalyticsConsent: settings.data.viewerAnalyticsConsent ?? 'not_required',
          }}
        />
      )}
    </section>
  );
}
