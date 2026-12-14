import Oystehr, { SearchParam } from '@oystehr/sdk';
import { Appointment, Encounter, FhirResource, Location, Practitioner } from 'fhir/r4b';
import { getServiceCategoryCodeFromAppointment } from 'utils/lib/fhir/appointments';
import { SERVICE_CATEGORY_SYSTEM, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { FOLLOWUP_SUBTYPE_SYSTEM, FOLLOWUP_SYSTEMS, FollowupSubtype } from 'utils/lib/fhir/encounter';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getCoding } from 'utils/lib/fhir/helpers';
import { getFirstName, getLastName } from 'utils/lib/fhir/patient';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { FollowUpVisitHistoryRow } from 'utils/lib/types/api/patient-visit-history.types';

export interface PatientVisitResources {
  appointments: Appointment[];
  encounters: Encounter[];
  practitioners: Practitioner[];
  locations: Location[];
}

const VISIT_GRAPH_PARAMS: SearchParam[] = [
  { name: '_revinclude', value: 'Encounter:appointment' },
  { name: '_include', value: 'Appointment:location' },
  { name: '_include:iterate', value: 'Encounter:participant:Practitioner' },
  { name: '_include:iterate', value: 'Encounter:location' },
  { name: '_revinclude:iterate', value: 'Encounter:part-of' },
];

export const fetchPatientVisits = async <Other extends FhirResource = never>(
  oystehr: Oystehr,
  patientId: string,
  params: SearchParam[] = []
): Promise<PatientVisitResources & { others: Other[] }> => {
  const resources = await getAllFhirSearchPages<FhirResource>(
    {
      resourceType: 'Appointment',
      params: [{ name: 'patient._id', value: patientId }, ...VISIT_GRAPH_PARAMS, ...params],
    },
    oystehr
  );

  const visits: PatientVisitResources & { others: Other[] } = {
    appointments: [],
    encounters: [],
    practitioners: [],
    locations: [],
    others: [],
  };
  resources.forEach((resource) => {
    switch (resource.resourceType) {
      case 'Appointment':
        visits.appointments.push(resource);
        break;
      case 'Encounter':
        visits.encounters.push(resource);
        break;
      case 'Practitioner':
        visits.practitioners.push(resource);
        break;
      case 'Location':
        visits.locations.push(resource);
        break;
      default:
        visits.others.push(resource as Other);
    }
  });
  return visits;
};

export const getAppointmentServiceCategory = (appointment: Appointment | undefined): string | undefined =>
  getServiceCategoryCodeFromAppointment(appointment) ??
  getCoding(appointment?.serviceCategory, SERVICE_CATEGORY_SYSTEM)?.display;

export const getLocationTimezone = (location: Location | undefined): string | undefined =>
  location?.extension?.find((extension) => extension.url === TIMEZONE_EXTENSION_URL)?.valueString;

export const getProviderFromEncounter = (
  encounter: Encounter | undefined,
  practitioners: Practitioner[]
): { name: string; id: string } | undefined => {
  const practitionerId = encounter ? getAttendingPractitionerId(encounter) : undefined;
  let providerResource: Practitioner | undefined;
  if (practitionerId) {
    providerResource = practitioners.find((practitioner) => practitioner.id === practitionerId);
  }
  let provider: { name: string; id: string } | undefined;

  if (providerResource && providerResource.id) {
    provider = {
      name: [getFirstName(providerResource), getLastName(providerResource)].filter(Boolean).join(' '),
      id: providerResource.id,
    };
  }
  return provider;
};

export const getFollowUpTypeFromEncounter = (encounter: Encounter): string | undefined => {
  const typeCoding = encounter.type?.find(
    (t) => t.coding?.find((c) => c.system === FOLLOWUP_SYSTEMS.type.url && c.code === FOLLOWUP_SYSTEMS.type.code)
  );
  if (!typeCoding) return undefined;
  let typeText = '-';
  if (typeCoding.text) {
    typeText = typeCoding.text;
  }
  return typeText;
};

interface FollowUpContext {
  practitioners: Practitioner[];
  locations: Location[];
  originalEncounter: Encounter;
  serviceCategory?: string;
  appointments: Appointment[];
}

export const followUpVisitHistoryRowFromEncounter = (
  encounter: Encounter,
  context: FollowUpContext
): FollowUpVisitHistoryRow | undefined => {
  if (!encounter.id) {
    return undefined;
  }
  const followUpType = getFollowUpTypeFromEncounter(encounter);
  const { practitioners, locations, originalEncounter, serviceCategory, appointments } = context;

  const location = locations.find(
    (location) => encounter?.location?.some((loc) => loc.location?.reference?.replace('Location/', '') === location.id)
  );
  const office =
    location?.address?.state && location?.name ? `${location.address.state.toUpperCase()} - ${location.name}` : '-';
  const originalAppointmentId = originalEncounter.appointment?.[0]?.reference?.replace('Appointment/', '');

  // Determine follow-up subtype from encounter type coding
  const subtypeCoding = encounter.type
    ?.flatMap((t) => t.coding ?? [])
    .find((c) => c.system === FOLLOWUP_SUBTYPE_SYSTEM);
  const followupSubtype: FollowupSubtype = subtypeCoding?.code === 'scheduled' ? 'scheduled' : 'annotation';

  // For scheduled follow-ups, get the encounter's own appointment ID and use its data
  const ownAppointmentId =
    followupSubtype === 'scheduled' ? encounter.appointment?.[0]?.reference?.replace('Appointment/', '') : undefined;

  // For scheduled follow-ups, fall back to appointment data for date and reason
  const ownAppointment = ownAppointmentId ? appointments.find((a) => a.id === ownAppointmentId) : undefined;

  // A scheduled follow-up books its own Slot, so its Appointment carries the
  // service category picked when the follow-up was created — which can differ
  // from the parent visit's. Prefer it, and fall back to the parent's category
  // only when the follow-up has none of its own (annotation follow-ups have no
  // Appointment at all, so they always inherit).
  const ownServiceCategory = getAppointmentServiceCategory(ownAppointment);

  return {
    encounterId: encounter.id,
    dateTime: encounter.period?.start || ownAppointment?.start,
    timezone: getLocationTimezone(location),
    type: followUpType,
    serviceCategory: ownServiceCategory ?? serviceCategory,
    visitReason: encounter.reasonCode?.[0]?.text || ownAppointment?.description,
    provider: getProviderFromEncounter(encounter, practitioners),
    office,
    status: encounter.status ?? '-',
    originalEncounterId: originalEncounter.id,
    originalAppointmentId,
    followupSubtype,
    appointmentId: ownAppointmentId,
  };
};
