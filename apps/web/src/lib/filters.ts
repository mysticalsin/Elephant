/** The library filters, as they appear in the URL and in `GET /api/library`. */
export const FILTER_KEYS = [
  'serviceLine',
  'offer',
  'useCase',
  'language',
  'owner',
  'customer',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type LibraryFilters = Partial<Record<FilterKey, string>>;

/** The filters present in `params` (unknown parameters and empty values are ignored). */
export function readFilters(params: URLSearchParams): LibraryFilters {
  const out: LibraryFilters = {};
  for (const key of FILTER_KEYS) {
    const value = params.get(key)?.trim();
    if (value) out[key] = value;
  }
  return out;
}

/** A copy of `params` with `key` set, or removed for an empty value. Other parameters are kept. */
export function withFilter(params: URLSearchParams, key: FilterKey, value: string | null) {
  const next = new URLSearchParams(params);
  if (value) next.set(key, value);
  else next.delete(key);
  return next;
}

/** A copy of `params` without any filter. Other parameters (such as the search text) are kept. */
export function withoutFilters(params: URLSearchParams) {
  const next = new URLSearchParams(params);
  for (const key of FILTER_KEYS) next.delete(key);
  return next;
}

export const activeFilterCount = (filters: LibraryFilters) => Object.keys(filters).length;
