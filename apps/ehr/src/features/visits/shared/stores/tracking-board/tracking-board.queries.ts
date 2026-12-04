import { useMutation, UseMutationResult } from '@tanstack/react-query';
import { Patient } from 'fhir/r4b';
import { EditablePatientField, getEditPatientInformationOperations } from 'src/helpers/editPatientInformation';
import { useApiClients } from 'src/hooks/useAppClients';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { InitTelemedSessionRequestParams } from 'utils/lib/types/api/init-telemed-session/init-telemed-session.types';
import { SignAppointmentInput } from 'utils/lib/types/api/sign-appointment/sign-appointment.types';
import { PromiseReturnType } from 'utils/lib/types/common';
import { OystehrTelemedAPIClient } from '../../api/oystehrApi';

export const useInitTelemedSessionMutation = (): UseMutationResult<
  PromiseReturnType<ReturnType<OystehrTelemedAPIClient['initTelemedSession']>>,
  Error,
  {
    apiClient: OystehrTelemedAPIClient;
    appointmentId: string;
    userId: string;
  }
> =>
  useMutation({
    mutationFn: ({
      apiClient,
      appointmentId,
      userId,
    }: {
      apiClient: OystehrTelemedAPIClient;
    } & InitTelemedSessionRequestParams) => {
      return apiClient.initTelemedSession({
        appointmentId,
        userId,
      });
    },
  });

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export const useSignAppointmentMutation = () =>
  useMutation({
    mutationFn: ({
      apiClient,
      appointmentId,
      encounterId,
      timezone,
      supervisorApprovalEnabled,
    }: {
      apiClient: OystehrTelemedAPIClient;
    } & Omit<SignAppointmentInput, 'secrets'>) => {
      return apiClient.signAppointment({
        appointmentId,
        encounterId,
        timezone,
        supervisorApprovalEnabled,
      });
    },
  });

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export const useEditPatientInformationMutation = () => {
  const { oystehr } = useApiClients();
  const user = useEvolveUser();
  return useMutation({
    mutationFn: async ({
      updatedPatientData,
      fieldsToUpdate,
    }: {
      updatedPatientData: Patient;
      fieldsToUpdate?: EditablePatientField[];
    }) => {
      if (!oystehr) {
        throw new Error('Oystehr not found');
      }
      if (!user) {
        throw new Error('User not found');
      }
      const id = updatedPatientData.id;
      if (!id) {
        throw new Error('Patient id not provided');
      }
      const currentPatient = await oystehr.fhir.get<Patient>({ resourceType: 'Patient', id });
      const operations = getEditPatientInformationOperations({
        currentPatient,
        updatedPatientData,
        fieldsToUpdate,
        user,
      });
      if (operations.length === 0) return currentPatient;
      return oystehr.fhir.patch<Patient>({ resourceType: 'Patient', id, operations });
    },
    onError: (err) => {
      console.error('Error during editing patient information: ', err);
    },
  });
};
