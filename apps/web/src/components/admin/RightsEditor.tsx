import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { calendarDateText } from '@vision/core';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import type { AdminVersion } from '@/lib/admin';
import {
  errorMessage,
  useSaveVideoRights,
  useVideoRights,
  type VideoRights,
  type VideoRightsView,
} from '@/lib/portal';
import { RIGHTS_BLOCK_TEXT } from '@/lib/shares';

const STATUS_OPTIONS: { value: VideoRights['status']; label: string; hint: string }[] = [
  { value: 'unreviewed', label: 'Not reviewed', hint: 'Nobody has recorded a rights decision.' },
  {
    value: 'cleared',
    label: 'Cleared',
    hint: 'The client gave permission for the audience and channels below.',
  },
  {
    value: 'illustrative',
    label: 'Illustration only',
    hint: 'Shown to viewers as an illustration, never as evidence from a named client.',
  },
  { value: 'revoked', label: 'Withdrawn', hint: 'Must not go on any new screening.' },
];

const AUDIENCE_OPTIONS: { value: NonNullable<VideoRights['audience']> | ''; label: string }[] = [
  { value: '', label: 'Not stated' },
  { value: 'internal', label: 'Internal only' },
  { value: 'named_client', label: 'The named client only' },
  { value: 'external', label: 'Prospects and other external viewers' },
];

const CHANNEL_OPTIONS: { value: VideoRights['channels'][number]; label: string }[] = [
  { value: 'link', label: 'Screening link' },
  { value: 'email', label: 'Email' },
  { value: 'meeting', label: 'Live meeting' },
];

const dateText = (ms: number | null) => (ms === null ? '' : calendarDateText(ms));
const dateOrNull = (text: string) => (text === '' ? null : text);

function Choice({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {children}
    </fieldset>
  );
}

function RightsForm({
  videoId,
  view,
  versions,
}: {
  videoId: string;
  view: VideoRightsView;
  versions: AdminVersion[];
}) {
  const save = useSaveVideoRights(videoId);
  const r = view.rights;
  const [status, setStatus] = useState<VideoRights['status']>(r?.status ?? 'unreviewed');
  const [audience, setAudience] = useState<VideoRights['audience']>(r?.audience ?? null);
  const [channels, setChannels] = useState<VideoRights['channels']>(r?.channels ?? []);
  const [evidenceSource, setEvidenceSource] = useState(r?.evidenceSource ?? '');
  const [evidenceDate, setEvidenceDate] = useState(dateText(r?.evidenceDate ?? null));
  const [caveats, setCaveats] = useState(r?.caveats ?? '');
  const [approvedVersionId, setApprovedVersionId] = useState(r?.approvedVersionId ?? '');
  const [reviewDue, setReviewDue] = useState(dateText(r?.reviewDueAt ?? null));
  const [expires, setExpires] = useState(dateText(r?.expiresAt ?? null));
  const [ownerRole, setOwnerRole] = useState(r?.ownerRole ?? '');
  const [error, setError] = useState<string | null>(null);
  const ids = {
    source: useId(),
    evidenceDate: useId(),
    caveats: useId(),
    version: useId(),
    review: useId(),
    expires: useId(),
    owner: useId(),
  };
  const needsEvidence = status === 'cleared' && (!evidenceSource.trim() || audience === null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (needsEvidence) return;
    setError(null);
    save.mutate(
      {
        status,
        audience,
        channels,
        evidenceSource: evidenceSource.trim() || null,
        evidenceDate: dateOrNull(evidenceDate),
        caveats: caveats.trim() || null,
        approvedVersionId: approvedVersionId || null,
        reviewDueAt: dateOrNull(reviewDue),
        expiresAt: dateOrNull(expires),
        ownerRole: ownerRole.trim() || null,
      },
      {
        onSuccess: () => toast.success({ title: 'Sharing rights saved' }),
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-6">
      <p
        role="status"
        className={
          view.verdict.block
            ? 'rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger'
            : 'rounded-xl bg-accent px-4 py-3 text-sm text-accent-foreground'
        }
      >
        {view.verdict.block
          ? `New screenings: blocked. ${RIGHTS_BLOCK_TEXT[view.verdict.block]}.`
          : view.verdict.illustrative
            ? 'New screenings: allowed, labelled as an illustration.'
            : view.verdict.status === 'unreviewed'
              ? 'New screenings: allowed while the rights gate is off. Record a decision before relying on it.'
              : 'New screenings: allowed.'}
      </p>

      <Choice legend="Rights status">
        {STATUS_OPTIONS.map((o) => (
          <label key={o.value} className="flex items-start gap-3 text-sm">
            <input
              type="radio"
              name={`rights-status-${videoId}`}
              value={o.value}
              checked={status === o.value}
              onChange={() => setStatus(o.value)}
              className="mt-1 size-4 accent-primary"
            />
            <span>
              <span className="font-medium">{o.label}</span>
              <span className="block text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        ))}
      </Choice>

      <div className="grid gap-6 md:grid-cols-2">
        <Choice legend="Permitted audience">
          {AUDIENCE_OPTIONS.map((o) => (
            <label key={o.value || 'none'} className="flex items-center gap-3 text-sm">
              <input
                type="radio"
                name={`rights-audience-${videoId}`}
                checked={(audience ?? '') === o.value}
                onChange={() => setAudience(o.value === '' ? null : o.value)}
                className="size-4 accent-primary"
              />
              {o.label}
            </label>
          ))}
        </Choice>
        <Choice legend="Permitted channels (none ticked: not restricted)">
          {CHANNEL_OPTIONS.map((o) => (
            <label key={o.value} className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={channels.includes(o.value)}
                onChange={(e) =>
                  setChannels((current) =>
                    e.target.checked ? [...current, o.value] : current.filter((c) => c !== o.value),
                  )
                }
                className="size-4 accent-primary"
              />
              {o.label}
            </label>
          ))}
        </Choice>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor={ids.source}>Permission or evidence source</Label>
          <Input
            id={ids.source}
            value={evidenceSource}
            maxLength={500}
            placeholder="e.g. signed release, reference call notes"
            aria-invalid={needsEvidence || undefined}
            onChange={(e) => setEvidenceSource(e.target.value)}
          />
          {needsEvidence ? (
            <p className="mt-1.5 text-sm text-danger">
              A cleared story needs its permission source and audience.
            </p>
          ) : null}
        </div>
        <div>
          <Label htmlFor={ids.evidenceDate}>Evidence date</Label>
          <Input
            id={ids.evidenceDate}
            type="date"
            value={evidenceDate}
            onChange={(e) => setEvidenceDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={ids.review}>Review again by</Label>
          <Input
            id={ids.review}
            type="date"
            value={reviewDue}
            onChange={(e) => setReviewDue(e.target.value)}
          />
          <p className="mt-1.5 text-sm text-muted-foreground">
            After this date it counts as stale.
          </p>
        </div>
        <div>
          <Label htmlFor={ids.expires}>Permission ends</Label>
          <Input
            id={ids.expires}
            type="date"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={ids.version}>Approved version</Label>
          <select
            id={ids.version}
            value={approvedVersionId}
            onChange={(e) => setApprovedVersionId(e.target.value)}
            className="h-11 w-full rounded-xl border border-input bg-card px-3 text-base"
          >
            <option value="">Not stated</option>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                Version {v.number}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={ids.owner}>Owning role</Label>
          <Input
            id={ids.owner}
            value={ownerRole}
            maxLength={100}
            placeholder="e.g. proof librarian"
            onChange={(e) => setOwnerRole(e.target.value)}
          />
        </div>
      </div>

      <div>
        <Label htmlFor={ids.caveats}>Caveats</Label>
        <textarea
          id={ids.caveats}
          value={caveats}
          maxLength={2000}
          rows={3}
          onChange={(e) => setCaveats(e.target.value)}
          className="w-full resize-y rounded-xl border border-input bg-card px-4 py-3 text-base text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        />
        <p className="mt-1.5 text-sm text-muted-foreground">
          Shown to staff when they pick this story for a screening.
        </p>
      </div>

      {error ? (
        <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={save.isPending} disabled={needsEvidence}>
          Save sharing rights
        </Button>
      </div>
    </form>
  );
}

/**
 * What this story may be shared under. Only what an owner records here counts: nothing is inferred from the
 * video, its section or its tags.
 */
export function RightsEditor({ videoId, versions }: { videoId: string; versions: AdminVersion[] }) {
  const query = useVideoRights(videoId);
  if (query.isPending) return <Skeleton className="h-48 w-full rounded-3xl" />;
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {errorMessage(query.error)}
      </p>
    );
  }
  return (
    <RightsForm
      key={query.data.rights?.updatedAt ?? 'none'}
      videoId={videoId}
      view={query.data}
      versions={versions}
    />
  );
}
