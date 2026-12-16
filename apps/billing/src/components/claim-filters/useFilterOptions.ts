import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useApiClients } from '../../hooks/useAppClients';
import { SelectionFilterDef } from './filterCatalog';
import { FILTER_OPTION_LOADERS, FilterOption, fixedFilterOptions } from './filterOptions';

const SEARCH_DEBOUNCE_MS = 300;
const OPTIONS_STALE_MS = 60_000;

const NO_OPTIONS: FilterOption[] = [];

// A Selection filter's suggestions for what's typed. While the ones for the latest text are on their
// way there are none, so Enter can't pick from an older search's.
export function useFilterOptions(
  def: SelectionFilterDef,
  typed: string
): { options: FilterOption[]; loading: boolean; failed: boolean } {
  const { oystehrZambda } = useApiClients();
  const load = FILTER_OPTION_LOADERS[def.field];
  const query = def.suggestions === 'searched' ? typed.trim() : '';
  const [settledQuery, setSettledQuery] = useState(query);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettledQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const { data, isFetching, isError } = useQuery({
    queryKey: ['claim-filter-options', def.field, settledQuery],
    enabled: Boolean(oystehrZambda && load),
    staleTime: OPTIONS_STALE_MS,
    // Opening the filter again retries a load that failed.
    retry: false,
    queryFn: () => (oystehrZambda && load ? load(oystehrZambda, settledQuery) : NO_OPTIONS),
  });

  if (!load) return { options: fixedFilterOptions(def.field), loading: false, failed: false };
  const settled = settledQuery === query;
  return {
    options: (settled && data) || NO_OPTIONS,
    loading: !settled || (isFetching && !data),
    failed: settled && isError && !isFetching,
  };
}
