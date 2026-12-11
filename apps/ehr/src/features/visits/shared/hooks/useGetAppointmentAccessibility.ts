import { useMemo } from 'react';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { useAppointmentData } from '../stores/appointment/appointment.store';
import {
  getAppointmentAccessibilityData,
  GetAppointmentAccessibilityDataResult,
} from '../utils/appointment-accessibility.helper';
import { useAssignedProvider } from './useAssignedProvider';

export const useGetAppointmentAccessibility = (): GetAppointmentAccessibilityDataResult => {
  const { locationVirtual, encounter, appointment } = useAppointmentData();
  const user = useEvolveUser();
  const { isAssignedProviderStale } = useAssignedProvider();

  return useMemo(
    () => getAppointmentAccessibilityData({ locationVirtual, encounter, appointment, user, isAssignedProviderStale }),
    [locationVirtual, encounter, appointment, user, isAssignedProviderStale]
  );
};
