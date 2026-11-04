import { X } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { activeFilterCount, type FilterKey, type LibraryFilters } from '@/lib/filters';
import { languageName } from '@/lib/language';
import type { CustomerSummary, Taxonomy, Term } from '@/lib/library';

/** Radix Select cannot hold an empty value, so "All" is a sentinel. */
const ALL = '__all';

interface FieldSpec {
  key: FilterKey;
  label: string;
  all: string;
  options: readonly Term[];
}

export interface FilterBarProps {
  filters: LibraryFilters;
  onChange: (key: FilterKey, value: string | null) => void;
  onClear: () => void;
  taxonomy: Taxonomy | undefined;
  customers: readonly CustomerSummary[] | undefined;
  /** Filters this page fixes already (the customer page has its customer). */
  hide?: readonly FilterKey[];
  /** Videos loaded so far. */
  count: number;
  /** More videos can be loaded: the count is then "at least". */
  hasMore: boolean;
  loading?: boolean;
}

function Field({
  spec,
  value,
  onChange,
}: {
  spec: FieldSpec;
  value: string | undefined;
  onChange: FilterBarProps['onChange'];
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-muted-foreground">
        {spec.label}
      </label>
      <Select
        value={value ?? ALL}
        onValueChange={(next) => onChange(spec.key, next === ALL ? null : next)}
      >
        <SelectTrigger id={id} className="h-11 rounded-full px-4 text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{spec.all}</SelectItem>
          {spec.options.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Service line, offer, use case, language, owner and customer, one select each. A select with nothing to
 * choose is left out (unless it is set, so a shared link never hides its own filter). The URL owns the state.
 */
export function FilterBar({
  filters,
  onChange,
  onClear,
  taxonomy,
  customers,
  hide = [],
  count,
  hasMore,
  loading = false,
}: FilterBarProps) {
  const specs: FieldSpec[] = [
    {
      key: 'serviceLine',
      label: 'Service line',
      all: 'All service lines',
      options: taxonomy?.serviceLines ?? [],
    },
    { key: 'offer', label: 'Offer', all: 'All offers', options: taxonomy?.offers ?? [] },
    { key: 'useCase', label: 'Use case', all: 'All use cases', options: taxonomy?.useCases ?? [] },
    {
      key: 'language',
      label: 'Language',
      all: 'All languages',
      options: (taxonomy?.languages ?? []).map((code) => ({ id: code, name: languageName(code) })),
    },
    { key: 'owner', label: 'Owner', all: 'All owners', options: taxonomy?.owners ?? [] },
    {
      key: 'customer',
      label: 'Customer',
      all: 'All customers',
      options: (customers ?? []).map((c) => ({ id: c.id, name: c.name })),
    },
  ];
  const shown = specs.filter(
    (s) => !hide.includes(s.key) && (s.options.length > 0 || filters[s.key] !== undefined),
  );
  const active = activeFilterCount(
    Object.fromEntries(Object.entries(filters).filter(([k]) => !hide.includes(k as FilterKey))),
  );
  const noun = count === 1 && !hasMore ? 'video' : 'videos';

  return (
    <section
      aria-label="Filters"
      className="mb-8 rounded-3xl border border-border bg-card p-4 shadow-card sm:p-5"
    >
      {shown.length > 0 ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-3 xl:grid-cols-6">
          {shown.map((spec) => (
            <Field key={spec.key} spec={spec} value={filters[spec.key]} onChange={onChange} />
          ))}
        </div>
      ) : null}
      <div
        className={`flex min-h-9 items-center justify-between gap-3 ${shown.length > 0 ? 'mt-4 border-t border-border pt-4' : ''}`}
      >
        <p role="status" aria-live="polite" className="text-sm font-medium tabular-nums">
          {loading ? 'Loading videos' : `${count}${hasMore ? '+' : ''} ${noun}`}
        </p>
        {active > 0 ? (
          <Button variant="ghost" size="sm" onClick={onClear}>
            <X aria-hidden="true" />
            Clear all filters
          </Button>
        ) : null}
      </div>
    </section>
  );
}
