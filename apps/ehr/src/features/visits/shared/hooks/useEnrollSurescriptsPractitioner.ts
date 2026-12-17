import { useMutation, UseMutationResult, useQueryClient } from '@tanstack/react-query';
import { Address } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import { enrollPractitioner, listActiveLocations } from 'src/api/api';
import { useApiClients } from 'src/hooks/useAppClients';
import { useAuthToken } from 'src/hooks/useAuthToken';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { CheckPractitionerEnrollmentOutput } from 'utils/lib/types/api/practitioner-enrollment.types';

const hasFullAddress = ({ address }: { address?: Address }): boolean =>
  Boolean(address?.line?.[0] && address.city && address.state && address.postalCode);

export const useEnrollSurescriptsPractitioner = (): UseMutationResult<
  CheckPractitionerEnrollmentOutput,
  Error,
  void
> => {
  const token = useAuthToken();
  const user = useEvolveUser();
  const { oystehrZambda } = useApiClients();
  const queryClient = useQueryClient();
  const practitionerId = user?.profileResource?.id;

  return useMutation({
    mutationFn: async () => {
      if (!token || !practitionerId || !oystehrZambda) {
        throw new Error('API client not available');
      }
      // Surescripts registers a provider at one location, and learns the others they prescribe from.
      // Get the first in-person location with an address
      let location = (await listActiveLocations(oystehrZambda, { inPersonOnly: true })).locations.find(hasFullAddress);
      // Get the first telemed location with an address
      if (!location) {
        location = (await listActiveLocations(oystehrZambda)).locations.find(hasFullAddress);
      }
      // Throw an error
      if (!location) {
        throw new Error(
          'Surescripts enrollment needs a practice location with a full address (street, city, state and zip). Ask an administrator to add one.'
        );
      }
      return enrollPractitioner(token, practitionerId, location.id);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['surescripts-practitioner-enrollment'] }),
  });
};

/** Enrolls the signed-in provider, as the eRx (Surescripts) page and the user menu do, and says how it went: the eRx
 * service's reason when it refuses. */
export const useEnrollSurescriptsWithToast = (): { enroll: () => Promise<void>; isEnrolling: boolean } => {
  const { mutateAsync, isPending } = useEnrollSurescriptsPractitioner();
  const enroll = async (): Promise<void> => {
    try {
      await mutateAsync();
      enqueueSnackbar('Enrolled in Surescripts', { variant: 'success' });
    } catch (enrollError) {
      console.error(`Error enrolling in Surescripts: ${enrollError}`);
      enqueueSnackbar(
        enrollError instanceof Error && enrollError.message
          ? enrollError.message
          : 'An error occurred while enrolling in Surescripts. Please try again.',
        { variant: 'error' }
      );
    }
  };
  return { enroll, isEnrolling: isPending };
};
