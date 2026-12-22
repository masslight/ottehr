import Oystehr from '@oystehr/sdk';
import { Appointment, Coding, DocumentReference, Extension, Organization, Practitioner, Questionnaire } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import { getCanonicalQuestionnaire } from 'utils/lib/fhir/questionnaires';
import { resolveServiceCategory } from 'utils/lib/fhir/serviceCategoryResolution';
import { IN_PERSON_INTAKE_PAPERWORK_CANONICAL } from 'utils/lib/ottehr-config/intake-paperwork';
import { VIRTUAL_INTAKE_PAPERWORK_CANONICAL } from 'utils/lib/ottehr-config/intake-paperwork-virtual';
import { PatientAccountResponse } from 'utils/lib/types/api/patient-account';
import { CanonicalUrl, ServiceMode } from 'utils/lib/types/common';
import { TELEMED_VIDEO_ROOM_CODE } from 'utils/lib/types/constants';
import { OtherParticipantsExtension } from 'utils/lib/types/data/oystehr-api.types.ts/telemed.types';
import { getAccountAndCoverageResourcesForPatient, PATIENT_CONTAINED_PHARMACY_ID } from '../../ehr/shared/harvest';
export const getCurrentQuestionnaireForServiceType = async (
  serviceMode: ServiceMode,
  oystehrClient: Oystehr
): Promise<Questionnaire> => {
  const canonical = getCanonicalUrlForPrevisitQuestionnaire(serviceMode);
  return getCanonicalQuestionnaire(canonical, oystehrClient);
};

export const getCanonicalUrlForPrevisitQuestionnaire = (serviceMode: ServiceMode): CanonicalUrl => {
  switch (serviceMode) {
    case ServiceMode['in-person']:
      return IN_PERSON_INTAKE_PAPERWORK_CANONICAL;
    case ServiceMode.virtual:
      return VIRTUAL_INTAKE_PAPERWORK_CANONICAL;
    default:
      throw new Error(`Unsupported service mode for previsit questionnaire: ${serviceMode}`);
  }
};

export const getTelemedRequiredAppointmentEncounterExtensions = (
  patientRef: string,
  dateTimeNow: string
): {
  apptExtensions: Extension[];
  encExtensions: Extension[];
} => {
  const apptVirtualServiceExtension: Extension = {
    url: 'https://extensions.fhir.zapehr.com/appointment-virtual-service-pre-release',
    extension: [
      {
        url: 'channelType',
        valueCoding: {
          system: 'https://fhir.zapehr.com/virtual-service-type',
          code: TELEMED_VIDEO_ROOM_CODE,
          display: 'Twilio Video Group Rooms',
        },
      },
    ],
  };
  const encExtensions: Extension[] = [
    {
      ...apptVirtualServiceExtension,
      url: 'https://extensions.fhir.zapehr.com/encounter-virtual-service-pre-release',
    },
    {
      url: 'https://extensions.fhir.zapehr.com/encounter-other-participants',
      extension: [
        {
          url: 'https://extensions.fhir.zapehr.com/encounter-other-participant',
          extension: [
            {
              url: 'period',
              valuePeriod: {
                start: dateTimeNow,
              },
            },
            {
              url: 'reference',
              valueReference: {
                reference: patientRef,
              },
            },
          ],
        },
      ],
    } as OtherParticipantsExtension,
  ];

  return {
    apptExtensions: [apptVirtualServiceExtension],
    encExtensions,
  };
};

export const getEncounterClass = (serviceType: ServiceMode): Coding => {
  return serviceType === 'virtual'
    ? {
        system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
        code: 'VR',
        display: 'virtual',
      }
    : {
        system: 'http://hl7.org/fhir/R4/v3/ActEncounterCode/vs.html',
        code: 'ACUTE',
        display: 'inpatient acute',
      };
};

export async function getRelatedResources(
  oystehr: Oystehr,
  patientId?: string
): Promise<{
  documents: DocumentReference[];
  accountInfo: PatientAccountResponse | undefined;
}> {
  let documents: DocumentReference[] = [];
  let accountInfo: PatientAccountResponse | undefined = undefined;

  if (patientId) {
    console.log('get related resources to pre-populate paperwork');
    const [docsResponse, insuranceResponse] = await Promise.all([
      oystehr.fhir.search<DocumentReference>({
        resourceType: 'DocumentReference',
        params: [
          {
            name: 'related',
            value: `Patient/${patientId}`,
          },
          {
            name: 'status',
            value: 'current',
          },
        ],
      }),
      getAccountAndCoverageResourcesForPatient(patientId, oystehr),
    ]);

    const pcpReference = insuranceResponse.patient?.generalPractitioner?.[0]?.reference;
    const primaryCarePhysician = insuranceResponse.patient?.contained?.find(
      (resource) =>
        resource.resourceType === 'Practitioner' && `#${resource.id}` === pcpReference && resource.active !== false
    ) as Practitioner;
    const pharmacy = insuranceResponse.patient?.contained?.find(
      (resource) => resource.resourceType === 'Organization' && resource.id === PATIENT_CONTAINED_PHARMACY_ID
    ) as Organization;

    documents = docsResponse.unbundle();
    accountInfo = {
      ...insuranceResponse,
      primaryCarePhysician,
      coverageChecks: [], // these aren't needed here
      pharmacy,
    };
  }

  return { documents, accountInfo };
}

/**
 * The visit's own length and its service's Cadence, so the reschedule list offers times as long as the visit
 * and the moved visit keeps its length.
 */
export const rescheduleSlotOptions = async (
  appointment: Appointment,
  oystehr: Oystehr
): Promise<{ slotLengthMinutes?: number; cadenceMinutes?: number }> => {
  const length =
    appointment.start && appointment.end
      ? Math.round(DateTime.fromISO(appointment.end).diff(DateTime.fromISO(appointment.start), 'minutes').minutes)
      : appointment.minutesDuration;
  const code = (appointment.serviceCategory ?? [])
    .flatMap((cc) => cc.coding ?? [])
    .find((c) => c.system === SERVICE_CATEGORY_SYSTEM)?.code;
  const cadenceMinutes = code ? (await resolveServiceCategory(code, oystehr))?.cadenceMinutes : undefined;
  return {
    ...(length && length > 0 && { slotLengthMinutes: length }),
    ...(cadenceMinutes && { cadenceMinutes }),
  };
};
