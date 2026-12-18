import { useMutation, UseMutationResult, useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query';
import { getInHouseMedications } from 'src/api/api';
import { INVENTORY_LOTS_ON_HAND_QUERY_KEY } from 'src/features/admin/inventory/inventory.queries';
import { catalogOrderVaccines } from 'src/features/immunization/components/immunizationForm';
import { useApiClients } from 'src/hooks/useAppClients';
import { chooseJson } from 'utils/lib/helpers/oystehrApi';
import {
  AdministerImmunizationOrderRequest,
  AdministerImmunizationOrderResponse,
  CancelImmunizationOrderRequest,
  CancelImmunizationOrderResponse,
  CreateUpdateImmunizationOrderRequest,
  CreateUpdateImmunizationOrderResponse,
  GetImmunizationOrdersRequest,
  GetImmunizationOrdersResponse,
  InputImmunizationOrderDetails,
} from 'utils/lib/types/data/immunization/types';
import { invalidateChartSections } from '../../shared/hooks/chartSectionCache';

const GET_IMMUNIZATION_ORDERS_KEY = 'get-immunization-orders';
const VACCINE_CATALOG_KEY = 'immunization-vaccine-catalog';

export const useCreateUpdateImmunizationOrder = (): UseMutationResult<
  CreateUpdateImmunizationOrderResponse,
  Error,
  CreateUpdateImmunizationOrderRequest
> => {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateUpdateImmunizationOrderRequest) => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({
        ...input,
        id: 'create-update-immunization-order',
      });
      return chooseJson(response);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [GET_IMMUNIZATION_ORDERS_KEY],
        exact: false,
      });
    },
  });
};

export const useAdministerImmunizationOrder = (): UseMutationResult<
  AdministerImmunizationOrderResponse,
  Error,
  AdministerImmunizationOrderRequest
> => {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: AdministerImmunizationOrderRequest) => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({
        ...input,
        id: 'administer-immunization-order',
      });
      return chooseJson(response);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: [GET_IMMUNIZATION_ORDERS_KEY],
          exact: false,
        }),
        queryClient.invalidateQueries({ queryKey: [INVENTORY_LOTS_ON_HAND_QUERY_KEY] }),
      ]);
    },
  });
};

export const useGetImmunizationOrders = (
  input: GetImmunizationOrdersRequest
): UseQueryResult<GetImmunizationOrdersResponse, Error> => {
  const { oystehrZambda } = useApiClients();
  return useQuery({
    queryKey: [GET_IMMUNIZATION_ORDERS_KEY, input],
    queryFn: async () => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({
        ...input,
        id: 'get-immunization-orders',
      });
      return chooseJson(response);
    },
    enabled: oystehrZambda && Boolean(input.orderId || input.patientId || input.encounterIds),
    retry: 2,
    staleTime: 5 * 60 * 1000,
  });
};

export const useCancelImmunizationOrder = (
  encounterId: string | undefined
): UseMutationResult<CancelImmunizationOrderResponse, Error, CancelImmunizationOrderRequest> => {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CancelImmunizationOrderRequest) => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({
        ...input,
        id: 'cancel-immunization-order',
      });
      return chooseJson<CancelImmunizationOrderResponse>(response);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: [GET_IMMUNIZATION_ORDERS_KEY],
          exact: false,
        }),
        queryClient.invalidateQueries({ queryKey: [INVENTORY_LOTS_ON_HAND_QUERY_KEY] }),
        invalidateChartSections(queryClient, encounterId, ['assessment']),
      ]);
    },
  });
};

export const useVaccineCatalog = (): UseQueryResult<InputImmunizationOrderDetails['medication'][], Error> => {
  const { oystehrZambda } = useApiClients();
  return useQuery({
    queryKey: [VACCINE_CATALOG_KEY],
    queryFn: async () => catalogOrderVaccines(await getInHouseMedications(oystehrZambda!)),
    enabled: oystehrZambda != null,
  });
};
