import { useQueries, useQuery, UseQueryResult } from '@tanstack/react-query';
import { searchPharmacyDirectory } from 'src/api/api';
import { useAuthToken } from 'src/hooks/useAuthToken';
import { canBePrescribedTo } from 'utils/lib/helpers/erx-pharmacy';
import { ErxDirectoryQuery, ErxPharmacy } from 'utils/lib/types/api/erx-search.types';

/** The directory pharmacies for a query that a prescription can be sent to; nothing without a query. */
export const usePharmacyDirectory = (query: ErxDirectoryQuery | undefined): UseQueryResult<ErxPharmacy[], Error> => {
  const token = useAuthToken();
  return useQuery({
    queryKey: ['erx-pharmacy-directory', query],
    queryFn: async () => {
      if (!token || !query) {
        throw new Error('API client not available');
      }
      return (await searchPharmacyDirectory(token, query)).filter(canBePrescribedTo);
    },
    enabled: Boolean(token) && Boolean(query),
  });
};

/** The pharmacies with these NCPDP IDs that a prescription can still be sent to, as each is found. */
export const usePharmaciesByNcpdpId = (ncpdpIds: string[]): ErxPharmacy[] => {
  const token = useAuthToken();
  const results = useQueries({
    queries: ncpdpIds.map((ncpdpId) => ({
      queryKey: ['erx-pharmacy-by-ncpdp-id', ncpdpId],
      queryFn: async () => {
        if (!token) {
          throw new Error('API client not available');
        }
        return (await searchPharmacyDirectory(token, { ncpdpId })).find(canBePrescribedTo) ?? null;
      },
      enabled: Boolean(token),
      staleTime: Infinity,
    })),
  });
  return results.flatMap(({ data }) => data ?? []);
};
