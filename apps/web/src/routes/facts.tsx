import { FACT_COMPANY_LABEL, FACT_KIND_LABEL, sectionLabel } from '@vision/core';
import { Link } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { epochToDay, useFacts, useOverdueFacts, type CompanyFact } from '@/lib/facts';

function FactLine({ fact }: { fact: CompanyFact }) {
  return (
    <li className="min-w-0">
      <Link to={`/bids/facts/${fact.id}`} className="break-words text-lg text-heading">
        {fact.subject}
      </Link>
      <p className="break-words text-sm">
        {FACT_COMPANY_LABEL[fact.company]} · {FACT_KIND_LABEL[fact.kind]} ·{' '}
        {sectionLabel(fact.ownerSection)} · {epochToDay(fact.reviewDueAt)} UTC
      </p>
    </li>
  );
}

/** Company facts. Bid Pipeline, for an administrator or the owner section. */
export default function FactsPage() {
  const list = useFacts();
  const overdue = useOverdueFacts();
  const facts = list.data?.data ?? [];
  const due = overdue.data?.data ?? [];
  const empty = !list.isPending && !list.isError && facts.length === 0;

  return (
    <>
      <PageHeader
        title="Company facts"
        actions={
          empty ? null : (
            <Button asChild>
              <Link to="/bids/facts/new">New fact</Link>
            </Button>
          )
        }
      />
      <div data-testid="facts-page" className="grid min-w-0 max-w-3xl gap-8">
        {list.isPending || overdue.isPending ? <p>Loading</p> : null}
        {list.isError || overdue.isError ? <p className="text-danger">Could not load</p> : null}
        {!list.isPending &&
        !overdue.isPending &&
        !list.isError &&
        !overdue.isError &&
        due.length > 0 ? (
          <section aria-label="Overdue" className="grid min-w-0 gap-3">
            <h2 className="text-lg">Overdue</h2>
            <ul className="grid min-w-0 gap-3">
              {due.map((fact) => (
                <FactLine key={fact.id} fact={fact} />
              ))}
            </ul>
          </section>
        ) : null}
        {empty ? (
          <EmptyState
            title="No company facts"
            action={
              <Button asChild>
                <Link to="/bids/facts/new">New fact</Link>
              </Button>
            }
          />
        ) : null}
        {!list.isPending && !list.isError && facts.length > 0 ? (
          <ul className="grid min-w-0 gap-4">
            {facts.map((fact) => (
              <FactLine key={fact.id} fact={fact} />
            ))}
          </ul>
        ) : null}
      </div>
    </>
  );
}
