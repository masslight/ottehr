import { useMutation, UseMutationResult, useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { safelyCaptureException } from 'utils/lib/frontend/sentry';
import {
  EligibilityConfig,
  GetEligibilityConfigOutput,
  UpdateEligibilityConfigInput,
} from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import { DEFAULT_ELIGIBILITY_CONFIG } from 'utils/lib/utils/eligibility-config';
import { adminUpdateEligibilityConfig, getEligibilityConfig } from '../api/api';
import { useApiClients } from './useAppClients';

const ELIGIBILITY_CONFIG_QUERY_KEY = 'eligibility-config';

export function useEligibilityConfig(): UseQueryResult<GetEligibilityConfigOutput, Error> {
  const { oystehrZambda } = useApiClients();

  return useQuery({
    queryKey: [ELIGIBILITY_CONFIG_QUERY_KEY],
    queryFn: () => getEligibilityConfig(oystehrZambda!),
    enabled: !!oystehrZambda,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

export function useResolvedEligibilityConfig(): EligibilityConfig | undefined {
  const { data, isError } = useEligibilityConfig();
  return data ?? (isError ? DEFAULT_ELIGIBILITY_CONFIG : undefined);
}

export function useUpdateEligibilityConfig(): UseMutationResult<void, Error, UpdateEligibilityConfigInput> {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['admin-update-eligibility-config'],
    mutationFn: async (input: UpdateEligibilityConfigInput) => {
      if (!oystehrZambda) {
        throw new Error('oystehr client is undefined');
      }
      await adminUpdateEligibilityConfig(oystehrZambda, input);
    },
    onSuccess: async (_, savedConfig) => {
      queryClient.setQueryData([ELIGIBILITY_CONFIG_QUERY_KEY], savedConfig);
      await queryClient.invalidateQueries({ queryKey: [ELIGIBILITY_CONFIG_QUERY_KEY] });
      enqueueSnackbar('Eligibility configuration saved', { variant: 'success' });
    },
    onError: (error: Error) => {
      safelyCaptureException(error);
      enqueueSnackbar('Failed to save eligibility configuration.', { variant: 'error' });
    },
  });
}
