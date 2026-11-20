import { useMutation, UseMutationResult, useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { useApiClients } from 'src/hooks/useAppClients';
import {
  GetProviderScheduleViewInput,
  GetProviderScheduleViewResponse,
  SaveProviderHoursInput,
  SaveProviderHoursResponse,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { getProviderScheduleView, saveProviderHours } from '../../api/api';

export const PROVIDER_SCHEDULE_QUERY_KEY = 'provider-schedule-view';

export type ProviderScheduleViewParams = Omit<GetProviderScheduleViewInput, 'supervisorApprovalEnabled'>;

export const useProviderScheduleViewQuery = (
  params: ProviderScheduleViewParams | undefined
): UseQueryResult<GetProviderScheduleViewResponse, Error> => {
  const { oystehrZambda } = useApiClients();
  return useQuery({
    queryKey: [PROVIDER_SCHEDULE_QUERY_KEY, params],
    queryFn: async () => {
      if (!oystehrZambda || !params) throw new Error('OystehrZambda is not defined');
      return getProviderScheduleView(oystehrZambda, {
        ...params,
        supervisorApprovalEnabled: FEATURE_FLAGS.SUPERVISOR_APPROVAL_ENABLED,
      });
    },
    enabled: !!oystehrZambda && !!params,
  });
};

export const useSaveProviderHoursMutation = (): UseMutationResult<
  SaveProviderHoursResponse,
  Error,
  SaveProviderHoursInput
> => {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveProviderHoursInput) => {
      if (!oystehrZambda) throw new Error('OystehrZambda is not defined');
      return saveProviderHours(oystehrZambda, input);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [PROVIDER_SCHEDULE_QUERY_KEY] }),
  });
};
