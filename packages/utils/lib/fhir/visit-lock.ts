import { Appointment, Encounter } from 'fhir/r4b';
import { getEncounterVisitType } from './encounter';
import { isAppointmentLocked, isEncounterLocked } from './helpers';
import { getAttendingPractitionerId } from './practitioners';

export const isVisitChartLocked = (encounter: Encounter | undefined, appointment: Appointment | undefined): boolean => {
  if (encounter && getEncounterVisitType(encounter) === 'follow-up') return isEncounterLocked(encounter);
  return appointment ? isAppointmentLocked(appointment) : false;
};

export const isCancelledVisitWithoutAttending = (
  encounter: Encounter | undefined,
  appointment: Appointment | undefined,
  isProviderStale = false
): boolean =>
  appointment?.status === 'cancelled' && !!encounter && (!getAttendingPractitionerId(encounter) || isProviderStale);

export const isVisitReadOnly = (
  encounter: Encounter | undefined,
  appointment: Appointment | undefined,
  isProviderStale = false
): boolean =>
  isVisitChartLocked(encounter, appointment) ||
  isCancelledVisitWithoutAttending(encounter, appointment, isProviderStale);
