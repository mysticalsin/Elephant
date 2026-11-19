import { FACT_COMPANY_LABEL, FACT_KIND_LABEL, sectionLabel } from '@vision/core';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { TextArea } from '@/components/facts/FactFields';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { dayToEpoch, epochToDay, useFact, useUpdateFact, useVerifyFact } from '@/lib/facts';

/** One fact, its source, and the previous value when it has changed. */
export default function FactPage() {
  const { id = '' } = useParams();
  const fact = useFact(id);
  const update = useUpdateFact(id);
  const verify = useVerifyFact(id);
  const row = fact.data?.data;
  const [value, setValue] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (fact.isPending) return <p>Loading</p>;
  if (fact.isError || !row) return <p className="text-danger">Could not load</p>;

  const currentValue = value ?? row.value;
  const currentSource = source ?? row.source;
  const currentDay = day ?? epochToDay(row.reviewDueAt);
  const revisions = fact.data?.revisions ?? [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const reviewDueAt = dayToEpoch(currentDay);
    if (reviewDueAt === null) {
      setError('A review date is required');
      return;
    }
    setError('');
    update.mutate(
      { value: currentValue, source: currentSource, reviewDueAt },
      {
        onSuccess: () => {
          setValue(null);
          setSource(null);
          setDay(null);
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : 'Could not save'),
      },
    );
  };

  return (
    <>
      <PageHeader
        title={row.subject}
        actions={
          <Button asChild variant="secondary">
            <Link to="/bids/facts">Company facts</Link>
          </Button>
        }
      />
      <div data-testid="fact-page" className="grid min-w-0 max-w-3xl gap-8">
        <p className="break-words">
          {FACT_COMPANY_LABEL[row.company]} · {FACT_KIND_LABEL[row.kind]} ·{' '}
          {sectionLabel(row.ownerSection)}
        </p>
        <p className="break-words">
          {row.verifiedAt === null ? 'Not verified' : `${epochToDay(row.verifiedAt)} UTC`}
        </p>
        {revisions.length > 0 ? (
          <section className="grid min-w-0 gap-3">
            <h2 className="text-lg">Previous</h2>
            <ul className="grid min-w-0 gap-3">
              {revisions.map((revision) => (
                <li
                  key={`${revision.changedAt}-${revision.changedBy.id}`}
                  className="min-w-0 break-words"
                >
                  <p>{revision.previousValue}</p>
                  <p>{revision.changedBy.email ?? revision.changedBy.id}</p>
                  <p>{epochToDay(revision.changedAt)} UTC</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <form className="grid min-w-0 gap-4" onSubmit={onSubmit}>
          <TextArea id="fact-value" label="Value" value={currentValue} onChange={setValue} />
          <TextArea id="fact-source" label="Source" value={currentSource} onChange={setSource} />
          <div className="min-w-0">
            <Label htmlFor="fact-review">Review due</Label>
            <input
              id="fact-review"
              type="date"
              required
              value={currentDay}
              onChange={(event) => setDay(event.target.value)}
              className="h-12 w-full min-w-0 max-w-full rounded-xl border border-input bg-card px-4 text-base text-foreground"
            />
          </div>
          {error ? <p className="text-danger">{error}</p> : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={update.isPending}>
              Save
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={verify.isPending}
              onClick={() => {
                setError('');
                verify.mutate(undefined, {
                  onError: (err) =>
                    setError(err instanceof ApiError ? err.message : 'Could not save'),
                });
              }}
            >
              Verify
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
