import { CircleCheck, ShieldAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { canPublish, type PublishSection } from '@vision/core';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/ui/toast';
import {
  useAdminMutation,
  type AdminVideoDetail,
  type Detection,
  type ReviewData,
} from '@/lib/admin';
import { api, ApiError } from '@/lib/api';

export interface PublishPanelProps {
  video: AdminVideoDetail['video'];
  version: ReviewData['version'];
  detections: readonly Detection[];
}

const radio =
  'mt-1 size-5 shrink-0 accent-(--primary) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** Why `ApiError` refused a publish: the server's own reasons, word for word. */
function serverReasons(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  const reasons = (error.details as { reasons?: unknown } | undefined)?.reasons;
  return Array.isArray(reasons) && reasons.length > 0
    ? reasons.filter((r): r is string => typeof r === 'string')
    : [error.message];
}

/**
 * Where the decision is made. Anonymised needs every detection decided, none confirmed, and an explicit
 * statement that the video names no customer; Customers needs at least one confirmed. Whatever stops a publish is
 * listed, and a refusal from the server is shown as it was written.
 */
export function PublishPanel({ video, version, detections }: PublishPanelProps) {
  const confirmed = detections.filter((d) => d.status === 'confirmed' && d.matchedCustomerId);
  const pending = detections.filter((d) => d.status === 'pending').length;
  const [section, setSection] = useState<PublishSection>(
    confirmed.length > 0 ? 'customers' : 'anonymised',
  );
  const [noCustomer, setNoCustomer] = useState(false);
  const [published, setPublished] = useState<PublishSection | null>(null);
  const ackId = useId();
  const live = version.id === video.publishedVersionId;

  const publish = useAdminMutation(
    (body: { section: PublishSection; noCustomerConfirmed?: boolean }) =>
      api<{ video: { id: string } }>(`/api/admin/videos/${video.id}/publish`, {
        method: 'POST',
        body: { versionId: version.id, ...body },
      }),
    { library: true },
  );

  const check = canPublish(
    version,
    detections.map((d) => ({ status: d.status, matchedCustomerId: d.matchedCustomerId })),
    { section, noCustomerConfirmed: noCustomer },
  );
  // The acknowledgement is not offered while anything makes it untrue.
  const ackBlocked = section === 'anonymised' && (pending > 0 || confirmed.length > 0);
  const reasons = [
    ...(video.status === 'archived'
      ? ['The video is archived. Restore it before publishing.']
      : []),
    // The acknowledgement has its own prompt below; everything else that stops a publish is listed here.
    ...(check.ok ? [] : check.reasons.filter((r) => !r.startsWith('Confirm that no customer'))),
  ];
  const needsAck = section === 'anonymised' && !ackBlocked && !noCustomer;
  const blocked = reasons.length > 0 || needsAck || ackBlocked;
  const refused = serverReasons(publish.error);

  if (published) {
    return (
      <section
        aria-labelledby="publish-title"
        className="grid gap-3 rounded-3xl border border-border bg-card p-6"
      >
        <h2 id="publish-title" className="text-xl">
          Publish
        </h2>
        <p
          role="status"
          className="flex items-center gap-2 text-base font-medium text-success-text"
        >
          <CircleCheck className="size-5" aria-hidden="true" />
          Published to {published === 'customers' ? 'Customers' : 'Anonymised'}
        </p>
        <div>
          <Button asChild>
            <Link to={`/videos/${video.id}`}>View the video</Link>
          </Button>
        </div>
      </section>
    );
  }

  if (live) {
    return (
      <section
        aria-labelledby="publish-title"
        className="grid gap-3 rounded-3xl border border-border bg-card p-6"
      >
        <h2 id="publish-title" className="text-xl">
          Publish
        </h2>
        <p className="flex items-center gap-2 text-base font-medium text-success-text">
          <CircleCheck className="size-5" aria-hidden="true" />
          Live in {video.section === 'customers' ? 'Customers' : 'Anonymised'}
        </p>
        <p className="text-sm text-muted-foreground">
          This version is published, so its decisions are locked. To change them, upload a new
          version from the video page.
        </p>
        <div>
          <Button asChild variant="secondary">
            <Link to={`/videos/${video.id}`}>View the video</Link>
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="publish-title"
      className="grid gap-5 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)"
    >
      <h2 id="publish-title" className="text-xl">
        Publish
      </h2>
      <fieldset className="grid gap-4">
        <legend className="mb-2 text-sm font-medium">Where does this video belong?</legend>
        <label className="flex items-start gap-3">
          <input
            type="radio"
            name="section"
            className={radio}
            checked={section === 'customers'}
            onChange={() => setSection('customers')}
          />
          <span className="grid gap-0.5">
            <span className="text-base font-medium text-heading">Customers</span>
            <span className="text-sm text-muted-foreground">
              Names at least one customer. It appears under each confirmed customer.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input
            type="radio"
            name="section"
            className={radio}
            checked={section === 'anonymised'}
            onChange={() => setSection('anonymised')}
          />
          <span className="grid gap-0.5">
            <span className="text-base font-medium text-heading">Anonymised</span>
            <span className="text-sm text-muted-foreground">
              Names and shows no customer. Safe to reuse widely.
            </span>
          </span>
        </label>
      </fieldset>

      {section === 'anonymised' ? (
        <div className="flex items-start gap-3 rounded-2xl bg-muted p-4">
          <Checkbox
            id={ackId}
            checked={noCustomer && !ackBlocked}
            disabled={ackBlocked}
            onCheckedChange={(v) => setNoCustomer(v === true)}
            className="mt-0.5"
          />
          <label htmlFor={ackId} className="text-sm font-medium">
            I confirm this video names no customer
          </label>
        </div>
      ) : null}

      {reasons.length > 0 ? (
        <div
          role="alert"
          className="rounded-2xl border border-warning-text/40 bg-warning-soft p-4 text-warning-text"
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <ShieldAlert className="size-4" aria-hidden="true" />
            Not ready to publish
          </p>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm">
            {reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      ) : needsAck ? (
        <p className="text-sm text-muted-foreground" role="status">
          Tick the confirmation above to publish as Anonymised.
        </p>
      ) : (
        <p className="flex items-center gap-2 text-sm font-medium text-success-text" role="status">
          <CircleCheck className="size-4" aria-hidden="true" />
          Ready to publish
        </p>
      )}

      {refused.length > 0 ? (
        <div
          role="alert"
          className="rounded-2xl border border-danger/40 bg-danger-soft p-4 text-danger"
        >
          <p className="text-sm font-medium">The server refused this publish</p>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm">
            {refused.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <Button
          loading={publish.isPending}
          disabled={blocked}
          onClick={() =>
            publish.mutate(
              { section, ...(section === 'anonymised' ? { noCustomerConfirmed: true } : {}) },
              {
                onSuccess: () => {
                  setPublished(section);
                  toast.success({
                    title: `Published to ${section === 'customers' ? 'Customers' : 'Anonymised'}`,
                  });
                },
              },
            )
          }
        >
          Publish to {section === 'customers' ? 'Customers' : 'Anonymised'}
        </Button>
      </div>
    </section>
  );
}
