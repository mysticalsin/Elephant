import type { LucideIcon } from 'lucide-react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { activeFilterCount, type FilterKey, type LibraryFilters } from '@/lib/filters';
import { useCustomers, useTaxonomy, useVideoGrid, type Section } from '@/lib/library';
import { useUrlFilters } from '@/lib/use-url-filters';
import { FilterBar } from './FilterBar';
import { VideoGrid, VideoGridSkeleton } from './VideoGrid';

export interface FilteredLibraryProps {
  section?: Section;
  /** Filters the page itself applies (the customer page), on top of the URL's. */
  fixed?: LibraryFilters;
  /** Filter selects the page does not offer. */
  hide?: readonly FilterKey[];
  emptyIcon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
}

/** Filters, result count, the grid and "Load more": the body of the Anonymised and customer pages. */
export function FilteredLibrary({
  section,
  fixed = {},
  hide = [],
  emptyIcon,
  emptyTitle,
  emptyDescription,
}: FilteredLibraryProps) {
  const { filters, setFilter, clear } = useUrlFilters();
  const taxonomy = useTaxonomy();
  const customers = useCustomers();
  // A filter this page does not offer (/anonymised?customer=X) must not narrow the grid invisibly.
  const offered = Object.fromEntries(
    Object.entries(filters).filter(([key]) => !hide.includes(key as FilterKey)),
  ) as LibraryFilters;
  const grid = useVideoGrid({ ...(section ? { section } : {}), filters: { ...offered, ...fixed } });

  const filtered = activeFilterCount(offered);

  let body;
  if (grid.isPending) {
    body = <VideoGridSkeleton />;
  } else if (grid.isError) {
    body = (
      <EmptyState
        icon={TriangleAlert}
        title="Videos could not be loaded"
        description="Check your connection, then try again."
        action={<Button onClick={() => void grid.refetch()}>Try again</Button>}
      />
    );
  } else if (grid.items.length === 0) {
    body =
      filtered > 0 ? (
        <EmptyState
          icon={emptyIcon}
          title="No videos match these filters"
          description="Remove a filter to see more of the library."
          action={<Button onClick={clear}>Clear all filters</Button>}
        />
      ) : (
        <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />
      );
  } else {
    body = (
      <>
        <div
          aria-busy={grid.isPlaceholderData}
          className={grid.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}
        >
          <VideoGrid videos={grid.items} />
        </div>
        {grid.hasNextPage ? (
          <div className="mt-10 flex justify-center">
            <Button
              variant="secondary"
              size="lg"
              loading={grid.isFetchingNextPage}
              onClick={() => void grid.fetchNextPage()}
            >
              Load more
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      <FilterBar
        filters={filters}
        onChange={setFilter}
        onClear={clear}
        taxonomy={taxonomy.data}
        customers={customers.data}
        hide={hide}
        count={grid.items.length}
        hasMore={grid.hasNextPage}
        loading={grid.isPending}
      />
      {body}
    </>
  );
}
