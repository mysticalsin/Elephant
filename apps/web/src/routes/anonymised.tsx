import { ShieldCheck } from 'lucide-react';
import { FilteredLibrary } from '@/components/library/FilteredLibrary';
import { PageHeader } from '@/components/shell/PageHeader';

/** Videos with customer names and logos removed, with the library filters. */
export default function AnonymisedPage() {
  return (
    <>
      <PageHeader
        title="Anonymised"
        description="Videos with customer names and logos removed, safe to share more widely."
      />
      <FilteredLibrary
        section="anonymised"
        hide={['customer']}
        emptyIcon={ShieldCheck}
        emptyTitle="No anonymised videos yet"
        emptyDescription="Anonymised videos appear here once an admin publishes them."
      />
    </>
  );
}
