import { QueryObserverResult, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { CoverageCheckWithDetails } from 'utils/lib/types/api/patient-account';
import { getEligibilityChecks } from '../api/api';
import { useApiClients } from './useAppClients';

export function useGetEligibilityChecks({
  patientId,
  onLoading,
  onError,
}: {
  patientId?: string;
  onLoading?: (loading: boolean) => void;
  onError?: (err: string | null) => void;
}): [CoverageCheckWithDetails[] | null, () => Promise<QueryObserverResult<CoverageCheckWithDetails[], Error>>] {
  const { oystehrZambda } = useApiClients();
  const checkQuery = useQuery({
    queryKey: ['billing-eligibility-checks', patientId],
    enabled: Boolean(oystehrZambda) && Boolean(patientId),
    retry: false,
    gcTime: 0,
    queryFn: () =>
      getEligibilityChecks(oystehrZambda!, {
        patientId: patientId!,
      }),
  });

  useEffect(() => {
    if (onLoading) onLoading(checkQuery.isPending);
  }, [checkQuery.isPending, onLoading]);

  useEffect(() => {
    if (checkQuery.error && onError) onError(checkQuery.error?.message ?? null);
  }, [checkQuery.error, onError]);

  return [checkQuery.data ?? null, checkQuery.refetch];
}
