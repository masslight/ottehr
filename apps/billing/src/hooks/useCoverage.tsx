import { QueryObserverResult, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { getBillingCoverage } from '../api/api';
import { useApiClients } from './useAppClients';

export function useCoverage({
  id,
  onLoading,
  onError,
}: {
  id?: string;
  onLoading?: (loading: boolean) => void;
  onError?: (err: string | null) => void;
}): [BillingCoverageOption | null, () => Promise<QueryObserverResult<BillingCoverageOption, Error>>] {
  const { oystehrZambda } = useApiClients();
  const coverageQuery = useQuery({
    queryKey: ['billing-coverage', id],
    enabled: Boolean(oystehrZambda) && Boolean(id),
    retry: false,
    gcTime: 0,
    queryFn: () =>
      getBillingCoverage(oystehrZambda!, {
        coverageId: id!,
      }),
  });

  useEffect(() => {
    if (onLoading) onLoading(coverageQuery.isPending);
  }, [coverageQuery.isPending, onLoading]);

  useEffect(() => {
    if (onError) onError(coverageQuery.error?.message ?? null);
  }, [coverageQuery.error, onError]);

  return [coverageQuery.data ?? null, coverageQuery.refetch];
}
