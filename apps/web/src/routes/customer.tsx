import { Building2, ChevronLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { InitialsCapsule } from '@/components/library/CustomerTile';
import { FilteredLibrary } from '@/components/library/FilteredLibrary';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useCustomers } from '@/lib/library';

/** One customer's published videos, with the library filters (the customer filter is fixed). */
export default function CustomerPage() {
  const { id = '' } = useParams();
  const customers = useCustomers();
  const customer = customers.data?.find((c) => c.id === id);

  if (customers.isSuccess && !customer) {
    return (
      <EmptyState
        icon={Building2}
        title="Customer not found"
        description="No published video features this customer, or the link is wrong."
        action={
          <Button asChild>
            <Link to="/customers">See all customers</Link>
          </Button>
        }
      />
    );
  }

  return (
    <>
      <Link
        to="/customers"
        className="mb-5 inline-flex items-center gap-1 rounded-full py-1 pr-3 text-sm font-medium text-link hover:underline"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Customers
      </Link>
      <header className="mb-8 flex items-center gap-5">
        {customer ? (
          <>
            <InitialsCapsule name={customer.name} />
            <div className="min-w-0">
              <h1 className="text-3xl leading-tight break-words sm:text-4xl">{customer.name}</h1>
              <p className="mt-1 text-base text-muted-foreground tabular-nums">
                {customer.videoCount} {customer.videoCount === 1 ? 'video' : 'videos'}
              </p>
            </div>
          </>
        ) : (
          <div role="status" className="flex items-center gap-5">
            <span className="sr-only">Loading customer</span>
            <Skeleton className="h-14 w-20 rounded-full" />
            <Skeleton className="h-10 w-64" />
          </div>
        )}
      </header>
      <FilteredLibrary
        fixed={{ customer: id }}
        hide={['customer']}
        emptyIcon={Building2}
        emptyTitle="No videos for this customer"
        emptyDescription="Published videos that name this customer appear here."
      />
    </>
  );
}
