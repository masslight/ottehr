import { useQuery, UseQueryResult } from '@tanstack/react-query';
import { getFlowsheet } from 'src/api/api';
import { GetFlowsheetInput, GetFlowsheetOutput } from 'utils/lib/types/api/flowsheets.types';
import { useApiClients } from './useAppClients';

export const useGetFlowsheet = (input: GetFlowsheetInput): UseQueryResult<GetFlowsheetOutput, Error> => {
  const { oystehrZambda } = useApiClients();

  return useQuery({
    queryKey: ['get-flowsheet', input],
    queryFn: () => getFlowsheet(oystehrZambda!, input),
    enabled: Boolean(oystehrZambda && input.patientId),
    gcTime: 0,
  });
};
