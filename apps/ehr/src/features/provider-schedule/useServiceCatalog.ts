import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useMergedServiceCategories } from 'src/hooks/useMergedServiceCategories';
import { listServiceCategories, ServiceCategory } from '../../api/api';
import { useApiClients } from '../../hooks/useAppClients';
import { findRoomLengths } from './scheduleModel';

/**
 * The practice's services (Admin › Practice › Services), on the shared ['service-categories'] cache key:
 * Find room lengths (A12), Display Names by code, and each service's "Duration (minutes)".
 */
export const useServiceCatalog = (): {
  categories: ServiceCategory[];
  fitLengths: number[];
  serviceName: (code?: string) => string | undefined;
} => {
  const { oystehrZambda } = useApiClients();
  const merged = useMergedServiceCategories();
  const { data } = useQuery({
    queryKey: ['service-categories'],
    queryFn: async () => {
      if (!oystehrZambda) return { serviceCategories: [] };
      try {
        return await listServiceCategories(oystehrZambda);
      } catch {
        return { serviceCategories: [] };
      }
    },
    enabled: !!oystehrZambda,
    staleTime: 5 * 60 * 1000,
  });
  const categories = useMemo(() => (data?.serviceCategories ?? []).filter((c) => c.active !== false), [data]);
  const fitLengths = useMemo(() => findRoomLengths(categories.map((c) => c.config?.durationMinutes)), [categories]);
  const serviceName = useCallback(
    (code?: string) => (code ? merged.find((m) => m.code === code)?.display : undefined),
    [merged]
  );
  return { categories, fitLengths, serviceName };
};
