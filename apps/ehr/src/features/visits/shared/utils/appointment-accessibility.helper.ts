import { Appointment, Encounter, Location } from 'fhir/r4b';
import { EvolveUser } from 'src/hooks/useEvolveUser';
import { EncounterVisitType, getEncounterVisitType } from 'utils/lib/fhir/encounter';
import { allLicensesForPractitioner } from 'utils/lib/fhir/helpers';
import { checkEncounterHasPractitioner } from 'utils/lib/fhir/patient';
import { isVisitChartLocked, isVisitReadOnly } from 'utils/lib/fhir/visit-lock';
import { PractitionerLicense } from 'utils/lib/types/api/practitioner.types';
import { StateType } from 'utils/lib/types/common';

export type GetAppointmentAccessibilityDataProps = {
  locationVirtual?: Location;
  encounter: Encounter;
  appointment?: Appointment;
  user?: EvolveUser;
  // The assigned provider is no longer selectable; for cancelled visits that counts as unassigned.
  isAssignedProviderStale?: boolean;
};

export type GetAppointmentAccessibilityDataResult = {
  allLicenses?: PractitionerLicense[];
  licensedPractitionerStates?: string[];
  state?: StateType;
  isPractitionerLicensedInState: boolean;
  isEncounterAssignedToCurrentPractitioner: boolean;
  isAppointmentReadOnly: boolean;
  // Signed and locked only: unlike isAppointmentReadOnly, excludes cancelled/no-show visits without a provider.
  isVisitSignedLocked: boolean;
  visitType: EncounterVisitType;
};

export const getAppointmentAccessibilityData = ({
  locationVirtual,
  encounter,
  appointment,
  user,
  isAssignedProviderStale,
}: GetAppointmentAccessibilityDataProps): GetAppointmentAccessibilityDataResult => {
  const allLicenses = user?.profileResource && allLicensesForPractitioner(user.profileResource);
  const licensedPractitionerStates = allLicenses?.map((item) => item.state);
  const state = locationVirtual?.address?.state as StateType;

  const isPractitionerLicensedInState =
    !!state && !!licensedPractitionerStates && licensedPractitionerStates.includes(state as StateType);

  const isEncounterAssignedToCurrentPractitioner =
    !!user?.profileResource && !!encounter && checkEncounterHasPractitioner(encounter, user.profileResource);

  return {
    allLicenses,
    licensedPractitionerStates,
    state,
    isPractitionerLicensedInState,
    isEncounterAssignedToCurrentPractitioner,
    isAppointmentReadOnly: isVisitReadOnly(encounter, appointment, isAssignedProviderStale),
    isVisitSignedLocked: isVisitChartLocked(encounter, appointment),
    visitType: getEncounterVisitType(encounter),
  };
};
