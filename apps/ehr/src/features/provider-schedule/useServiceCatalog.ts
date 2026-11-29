import { useQuery } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { useCallback, useMemo } from 'react';
import { useMergedServiceCategories } from 'src/hooks/useMergedServiceCategories';
import { useErrorQuery } from 'utils/lib/frontend/hooks/useErrorQuery';
import { APIError, isApiError } from 'utils/lib/types/errors';
import { listServiceCategories, ServiceCategory } from '../../api/api';
import { useApiClients } from '../../hooks/useAppClients';
import { assignServiceColors, findRoomLengths, ServiceColor } from './scheduleModel';

/**
 * The practice's services (Admin › Practice › Services):
 * Find room lengths (A12), Display Names by code, each service's "Duration (minutes)" and its color (C1).
 */
export const useServiceCatalog = (): {
  categories: ServiceCategory[];
  fitLengths: number[];
  serviceName: (code?: string) => string | undefined;
  /** Color by service code (visits) or by HealthcareService id (schedules); undefined = the default blue. */
  serviceColor: (code?: string) => ServiceColor | undefined;
  serviceColorById: (id?: string) => ServiceColor | undefined;
} => {
  const { oystehrZambda } = useApiClients();
  const merged = useMergedServiceCategories();
  // Its own key under ['service-categories'] (so Admin changes still invalidate it): the shared entry swallows
  // load errors, and the Schedule page says when Find room is missing because the services didn't load.
  const { data, error } = useQuery({
    queryKey: ['service-categories', 'schedule'],
    queryFn: async () => (oystehrZambda ? listServiceCategories(oystehrZambda) : { serviceCategories: [] }),
    enabled: !!oystehrZambda,
    staleTime: 5 * 60 * 1000,
  });
  useErrorQuery(error, (err) => {
    enqueueSnackbar({
      message: isApiError(err)
        ? (err as APIError).message
        : 'Services could not be loaded, so Find room is unavailable.',
      variant: 'error',
    });
  });
  const categories = useMemo(() => (data?.serviceCategories ?? []).filter((c) => c.active !== false), [data]);
  const fitLengths = useMemo(() => findRoomLengths(categories.map((c) => c.config?.durationMinutes)), [categories]);
  const serviceName = useCallback(
    (code?: string) => (code ? merged.find((m) => m.code === code)?.display : undefined),
    [merged]
  );
  const colorsByCode = useMemo(() => assignServiceColors(categories.map((c) => c.code)), [categories]);
  const serviceColor = useCallback((code?: string) => (code ? colorsByCode.get(code) : undefined), [colorsByCode]);
  const serviceColorById = useCallback(
    (id?: string) => (id ? colorsByCode.get(categories.find((c) => c.id === id)?.code ?? '') : undefined),
    [categories, colorsByCode]
  );
  return { categories, fitLengths, serviceName, serviceColor, serviceColorById };
};
