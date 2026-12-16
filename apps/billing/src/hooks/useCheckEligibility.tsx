import { UseMutateAsyncFunction, useMutation, UseMutationResult } from '@tanstack/react-query';
import { BillingInsuranceType } from 'utils/lib/types/data/billing/billing.schemas';
import { InsuranceCheckStatusWithDate } from 'utils/lib/types/data/telemed/eligibility.types';
import { checkEligibility } from '../api/api';
import { useApiClients } from './useAppClients';

export type CheckEligibilityMutationParams = { servicedDate?: string | undefined };

export type CheckEligibilityMutationFn = UseMutateAsyncFunction<
  InsuranceCheckStatusWithDate,
  Error,
  CheckEligibilityMutationParams,
  unknown
>;

export type CheckEligibilityMutation = UseMutationResult<
  InsuranceCheckStatusWithDate,
  Error,
  CheckEligibilityMutationParams,
  unknown
>;

export function useCheckEligibility({
  patientId,
  coverageType,
}: {
  patientId: string;
  coverageType?: BillingInsuranceType;
  onLoading?: (loading: boolean) => void;
  onError?: (err: string | null) => void;
}): [InsuranceCheckStatusWithDate | null, CheckEligibilityMutationFn, CheckEligibilityMutation] {
  const { oystehrZambda } = useApiClients();
  const checkMutation = useMutation({
    mutationKey: ['billing-check-eligibility', patientId, coverageType],
    retry: false,
    gcTime: 0,
    mutationFn: ({ servicedDate }: { servicedDate?: string }) =>
      checkEligibility(oystehrZambda!, {
        patientId,
        coverageType,
        servicedDate,
      }),
  });

  return [checkMutation.data ?? null, checkMutation.mutateAsync, checkMutation];
}
