import { useMutation, UseMutationResult, useQuery, useQueryClient, UseQueryResult } from '@tanstack/react-query';
import { useApiClients } from 'src/hooks/useAppClients';
import { chooseJson } from 'utils/lib/helpers/oystehrApi';
import {
  AdministerImmunizationOrderRequest,
  CancelImmunizationOrderRequest,
  CancelImmunizationOrderResponse,
  CreateUpdateImmunizationOrderRequest,
  CreateUpdateImmunizationOrderResponse,
  DeleteExternalImmunizationRequest,
  DeleteExternalImmunizationResponse,
  GetImmunizationOrdersRequest,
  GetImmunizationOrdersResponse,
  GetPatientImmunizationsResponse,
  RecordExternalImmunizationRequest,
  RecordExternalImmunizationResponse,
} from 'utils/lib/types/data/immunization/types';
import { invalidateChartSections } from '../../shared/hooks/chartSectionCache';

const GET_IMMUNIZATION_ORDERS_KEY = 'get-immunization-orders';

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
  CreateUpdateImmunizationOrderResponse,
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
      await queryClient.invalidateQueries({
        queryKey: [GET_IMMUNIZATION_ORDERS_KEY],
        exact: false,
      });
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
        invalidateChartSections(queryClient, encounterId, ['assessment']),
      ]);
    },
  });
};

export const GET_PATIENT_IMMUNIZATIONS_KEY = 'get-patient-immunizations';

/** The patient's Immunization records: doses given here and externally, and the per-vaccine marks. */
export const useGetPatientImmunizations = (
  patientId: string | undefined
): UseQueryResult<GetPatientImmunizationsResponse, Error> => {
  const { oystehrZambda } = useApiClients();
  return useQuery({
    queryKey: [GET_PATIENT_IMMUNIZATIONS_KEY, patientId],
    queryFn: async () => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({ patientId, id: 'get-patient-immunizations' });
      return chooseJson(response);
    },
    enabled: oystehrZambda != null && Boolean(patientId),
    retry: 2,
    staleTime: 5 * 60 * 1000,
  });
};

/** Saves a dose administered externally straight into the patient's history. */
export const useRecordExternalImmunization = (): UseMutationResult<
  RecordExternalImmunizationResponse,
  Error,
  RecordExternalImmunizationRequest
> => {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: RecordExternalImmunizationRequest) => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({ ...input, id: 'record-external-immunization' });
      return chooseJson(response);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [GET_PATIENT_IMMUNIZATIONS_KEY], exact: false });
    },
  });
};

/** Removes a dose administered externally from the patient's history. */
export const useDeleteExternalImmunization = (): UseMutationResult<
  DeleteExternalImmunizationResponse,
  Error,
  DeleteExternalImmunizationRequest
> => {
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: DeleteExternalImmunizationRequest) => {
      if (!oystehrZambda) throw new Error('oystehrZambda not defined');
      const response = await oystehrZambda.zambda.execute({ ...input, id: 'delete-external-immunization' });
      return chooseJson(response);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [GET_PATIENT_IMMUNIZATIONS_KEY], exact: false });
    },
  });
};
