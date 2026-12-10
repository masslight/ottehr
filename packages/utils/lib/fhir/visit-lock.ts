import { Appointment, Encounter } from 'fhir/r4b';
import { getInPersonVisitStatus } from '../utils/visitUtils';
import { getEncounterVisitType } from './encounter';
import { isAppointmentLocked, isEncounterLocked } from './helpers';
import { getAttendingPractitionerId } from './practitioners';

export const isVisitChartLocked = (encounter: Encounter | undefined, appointment: Appointment | undefined): boolean => {
  if (encounter && getEncounterVisitType(encounter) === 'follow-up') return isEncounterLocked(encounter);
  return appointment ? isAppointmentLocked(appointment) : false;
};

export const isCancelledOrNoShowVisit = (
  encounter: Encounter | undefined,
  appointment: Appointment | undefined
): boolean => {
  if (!encounter || !appointment) return false;
  const status = getInPersonVisitStatus(appointment, encounter);
  return status === 'cancelled' || status === 'no show';
};

export const isCancelledOrNoShowVisitWithoutAttending = (
  encounter: Encounter | undefined,
  appointment: Appointment | undefined,
  isProviderStale = false
): boolean =>
  isCancelledOrNoShowVisit(encounter, appointment) &&
  (!encounter || !getAttendingPractitionerId(encounter) || isProviderStale);

export const isVisitReadOnly = (
  encounter: Encounter | undefined,
  appointment: Appointment | undefined,
  isProviderStale = false
): boolean =>
  isVisitChartLocked(encounter, appointment) ||
  isCancelledOrNoShowVisitWithoutAttending(encounter, appointment, isProviderStale);
