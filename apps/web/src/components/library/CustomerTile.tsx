import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { initialsOf } from '@/lib/format';
import type { CustomerSummary } from '@/lib/library';

/** The customer's initials in a capsule, standing in for a logo (Vision never fetches third-party logos). */
export function InitialsCapsule({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid h-14 w-20 shrink-0 place-items-center rounded-full bg-(image:--gradient-impact) text-lg font-bold tracking-wide text-white"
    >
      {initialsOf(name, '')}
    </span>
  );
}

export function CustomerTile({ customer }: { customer: CustomerSummary }) {
  return (
    <Link
      to={`/customers/${customer.id}`}
      className="group flex h-full items-center gap-4 rounded-3xl border border-border bg-card p-4 text-foreground no-underline shadow-card transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-primary hover:shadow-pop motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <InitialsCapsule name={customer.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-medium text-heading">{customer.name}</span>
        <span className="block text-sm text-muted-foreground tabular-nums">
          {customer.videoCount} {customer.videoCount === 1 ? 'video' : 'videos'}
        </span>
      </span>
      <ChevronRight
        className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none"
        aria-hidden="true"
      />
    </Link>
  );
}
