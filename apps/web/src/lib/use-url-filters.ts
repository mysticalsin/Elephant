import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { readFilters, withFilter, withoutFilters, type FilterKey } from './filters';

/** The library filters kept in the URL (`?language=fr`): shareable, and the Back button undoes a change. */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const setFilter = useCallback(
    (key: FilterKey, value: string | null) =>
      setParams((current) => withFilter(current, key, value), { preventScrollReset: true }),
    [setParams],
  );
  const clear = useCallback(
    () => setParams((current) => withoutFilters(current), { preventScrollReset: true }),
    [setParams],
  );
  return { filters, setFilter, clear };
}
