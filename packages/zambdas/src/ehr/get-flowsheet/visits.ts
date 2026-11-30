import Oystehr from '@oystehr/sdk';
import { Appointment, Condition, Encounter, Location, Practitioner } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { appointmentTypeForAppointment, getReasonForVisitFromAppointment } from 'utils/lib/fhir/appointments';
import { chunkThings } from 'utils/lib/fhir/chat';
import {
  FOLLOWUP_SYSTEMS,
  getEncounterLocationId,
  getEncounterVisitType,
  getFollowupSubtype,
} from 'utils/lib/fhir/encounter';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getLocationIdFromAppointment } from 'utils/lib/fhir/helpers';
import { isTelemedAppointment, OTTEHR_MODULE } from 'utils/lib/fhir/moduleIdentification';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { FlowsheetValues, FlowsheetVisit } from 'utils/lib/types/api/flowsheets.types';
import { ServiceMode } from 'utils/lib/types/common';
import { TIMEZONES } from 'utils/lib/types/constants';
import {
  fetchPatientVisits,
  followUpVisitHistoryRowFromEncounter,
  getAppointmentServiceCategory,
  getFollowUpTypeFromEncounter,
  getLocationTimezone,
  getProviderFromEncounter,
  PatientVisitResources,
} from '../shared/patient-visits';

export interface VisitResources extends PatientVisitResources {
  conditions: Condition[];
}

export type VisitDescription = Omit<FlowsheetVisit, 'values' | 'start'> & { start?: string };

export interface VisitColumnOptions {
  now: DateTime;
  currentEncounterId?: string;
  includeFutureVisits?: boolean;
}

const ID_SEARCH_CHUNK_SIZE = 100;

const searchConditionsByIds = async (oystehr: Oystehr, ids: (string | undefined)[]): Promise<Condition[]> => {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const chunks = await Promise.all(
    chunkThings(unique, ID_SEARCH_CHUNK_SIZE).map((chunk) =>
      getAllFhirSearchPages<Condition>(
        { resourceType: 'Condition', params: [{ name: '_id', value: chunk.join(',') }] },
        oystehr
      )
    )
  );
  return chunks.flat();
};

const uniqueById = <T extends { id?: string }>(resources: T[]): T[] =>
  resources.filter((resource, index) => resources.findIndex((r) => r.id === resource.id) === index);

const primaryConditionIdOf = (encounter: Encounter | undefined): string | undefined => {
  const primary = encounter?.diagnosis?.find((d) => d.rank === 1) ?? encounter?.diagnosis?.[0];
  return getIdFromReference(primary?.condition.reference, 'Condition');
};

export const fetchVisits = async (oystehr: Oystehr, patientId: string): Promise<VisitResources> => {
  const [visits, followUpResources] = await Promise.all([
    fetchPatientVisits(oystehr, patientId, [{ name: '_tag', value: `${OTTEHR_MODULE.IP},${OTTEHR_MODULE.TM}` }]),
    getAllFhirSearchPages<Encounter | Location | Practitioner>(
      {
        resourceType: 'Encounter',
        params: [
          { name: 'subject', value: `Patient/${patientId}` },
          { name: 'type', value: `${FOLLOWUP_SYSTEMS.type.url}|${FOLLOWUP_SYSTEMS.type.code}` },
          { name: '_include', value: 'Encounter:location' },
          { name: '_include', value: 'Encounter:participant:Practitioner' },
        ],
      },
      oystehr
    ),
  ]);
  const ofType = <T extends Encounter | Location | Practitioner>(resourceType: T['resourceType']): T[] =>
    followUpResources.filter((r): r is T => r.resourceType === resourceType);
  const encounters = uniqueById([...visits.encounters, ...ofType<Encounter>('Encounter')]);

  return {
    appointments: visits.appointments,
    encounters,
    conditions: await searchConditionsByIds(oystehr, encounters.map(primaryConditionIdOf)),
    practitioners: uniqueById([...visits.practitioners, ...ofType<Practitioner>('Practitioner')]),
    locations: uniqueById([...visits.locations, ...ofType<Location>('Location')]),
  };
};

const appointmentOf = (encounter: Encounter | undefined, resources: VisitResources): Appointment | undefined => {
  const appointmentId = getIdFromReference(encounter?.appointment?.[0]?.reference, 'Appointment');
  return resources.appointments.find((a) => a.id === appointmentId);
};

export const describeVisit = (encounterId: string, resources: VisitResources): VisitDescription => {
  const encounter = resources.encounters.find((e) => e.id === encounterId);
  const appointment = appointmentOf(encounter, resources);
  const visitType = getEncounterVisitType(encounter);
  const isFollowUp = !!encounter && visitType !== 'main';
  const original = isFollowUp
    ? resources.encounters.find((e) => e.id === getIdFromReference(encounter?.partOf?.reference, 'Encounter'))
    : undefined;

  const coding = resources.conditions.find((c) => c.id === primaryConditionIdOf(encounter))?.code?.coding?.[0];
  const locationId = (appointment && getLocationIdFromAppointment(appointment)) ?? getEncounterLocationId(encounter);
  const location = resources.locations.find((l) => l.id === locationId);
  const followUpRow =
    encounter && original
      ? followUpVisitHistoryRowFromEncounter(encounter, {
          practitioners: resources.practitioners,
          locations: resources.locations,
          originalEncounter: original,
          serviceCategory: getAppointmentServiceCategory(appointmentOf(original, resources)),
          appointments: resources.appointments,
        })
      : undefined;
  const followUpType =
    followUpRow?.type ?? (encounter && isFollowUp ? getFollowUpTypeFromEncounter(encounter) : undefined);
  const reason = isFollowUp
    ? followUpRow?.visitReason ?? encounter?.reasonCode?.[0]?.text
    : getReasonForVisitFromAppointment(appointment);

  return {
    appointmentId: appointment?.id,
    encounterId: encounter?.id,
    // An annotation or free-form follow-up has no appointment of its own; a linked one is the original visit's.
    start: (visitType !== 'follow-up' && appointment?.start) || undefined,
    timezone: getLocationTimezone(location),
    isFollowUp,
    ...(encounter && isFollowUp
      ? {
          followupSubtype: getFollowupSubtype(encounter),
          originalAppointmentId: getIdFromReference(original?.appointment?.[0]?.reference, 'Appointment'),
        }
      : {}),
    ...(followUpType ? { followUpType } : {}),
    appointmentType: appointment && appointmentTypeForAppointment(appointment),
    serviceMode: appointment && (isTelemedAppointment(appointment) ? ServiceMode.virtual : ServiceMode['in-person']),
    serviceCategory: followUpRow ? followUpRow.serviceCategory : getAppointmentServiceCategory(appointment),
    reason: reason ?? '',
    primaryDiagnosis: coding ? [coding.code, coding.display].filter(Boolean).join(': ') : '',
    provider: getProviderFromEncounter(encounter, resources.practitioners)?.name ?? '',
  };
};

export const byInstant = (a: string | undefined, b: string | undefined): number =>
  (Date.parse(a ?? '') || 0) - (Date.parse(b ?? '') || 0);

const isNotHeld = (encounter: Encounter, resources: VisitResources): boolean => {
  const status = appointmentOf(encounter, resources)?.status;
  return status === 'cancelled' || status === 'noshow' || encounter.status === 'cancelled';
};

const startsAfterToday = (visit: VisitDescription & { start: string }, now: DateTime): boolean => {
  return DateTime.fromISO(visit.start, { zone: visit.timezone ?? TIMEZONES[0] }).startOf('day') > now;
};

export const buildVisitColumns = (
  resources: VisitResources,
  valuesByEncounter: Map<string, FlowsheetValues>,
  { now, currentEncounterId, includeFutureVisits }: VisitColumnOptions
): FlowsheetVisit[] => {
  const firstReadingTime = (values: FlowsheetValues): string | undefined =>
    Object.values(values)
      .flatMap((readings) => readings.map((reading) => reading.time))
      .sort(byInstant)[0];

  const visits: FlowsheetVisit[] = [];
  resources.encounters.forEach((encounter) => {
    if (!encounter.id || encounter.status === 'entered-in-error') return;
    const values = valuesByEncounter.get(encounter.id) ?? {};
    const hasReadings = Object.keys(values).length > 0;
    const visit = describeVisit(encounter.id, resources);
    const start = visit.start ?? firstReadingTime(values);
    if (!start) return;
    const isCurrent = encounter.id === currentEncounterId;
    const isFutureHidden = !includeFutureVisits && startsAfterToday({ ...visit, start }, now);
    const isHidden = !isCurrent && (isNotHeld(encounter, resources) || isFutureHidden);
    if (!hasReadings && isHidden) return;
    visits.push({ ...visit, start, values });
  });

  valuesByEncounter.forEach((values, encounterId) => {
    if (resources.encounters.some((e) => e.id === encounterId)) return;
    const start = firstReadingTime(values);
    if (!start) return;
    visits.push({ isFollowUp: false, reason: '', primaryDiagnosis: '', provider: '', start, values });
  });

  return visits.sort((a, b) => byInstant(b.start, a.start));
};
