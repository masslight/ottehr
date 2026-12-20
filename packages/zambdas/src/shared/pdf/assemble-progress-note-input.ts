import Oystehr from '@oystehr/sdk';
import { DeviceRequest } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { OTTEHR_MODULE } from 'utils/lib/fhir/moduleIdentification';
import { removePrefix } from 'utils/lib/helpers/helpers';
import {
  progressNoteNoteTypes,
  telemedProgressNoteNoteTypes,
  thisVisitNotes,
} from 'utils/lib/helpers/visit-note/progress-note-chart-data-requested-fields.helper';
import { visitNoteToLegacyChartData } from 'utils/lib/helpers/visit-note/visit-note-to-chart-data.helper';
import { Secrets } from 'utils/lib/secrets';
import { DmeOrderDTO } from 'utils/lib/types/api/dme.types';
import { getMedicationOrders } from '../../ehr/get-medication-orders';
import { getImmunizationOrders } from '../../ehr/immunization/get-orders';
import { buildVisitNote } from '../chart-sections/visit-note';
import { DME_ORDER_SEARCH_TAG, isDmeOrderDeleted, parseDmeOrder } from '../dme';
import { fetchErxPharmacies } from '../erx';
import { getEncounterFormResponses } from '../practice-forms';
import { loadEncounterReferrals } from '../referrals/load-encounter-referrals';
import { getEncounterSignatures } from './get-encounter-signatures';
import { getUpcomingFollowUps } from './get-upcoming-follow-ups';
import { ProgressNoteInput } from './types';
import { FullAppointmentResourcePackage } from './visit-details-pdf/types';

export const getEncounterDmeOrders = async (oystehr: Oystehr, encounterId: string): Promise<DmeOrderDTO[]> =>
  (
    await getAllFhirSearchPages<DeviceRequest>(
      {
        resourceType: 'DeviceRequest',
        params: [
          { name: 'encounter', value: `Encounter/${encounterId}` },
          { name: '_tag', value: DME_ORDER_SEARCH_TAG },
        ],
      },
      oystehr
    )
  )
    .filter((deviceRequest) => !isDmeOrderDeleted(deviceRequest))
    .map((deviceRequest) => parseDmeOrder(deviceRequest, {}))
    .sort((a, b) => a.orderedAt.localeCompare(b.orderedAt));

/**
 * Gathers every piece of chart data the visit/progress note PDF needs into a `ProgressNoteInput`.
 *
 * Single source of truth for that assembly: both the visit-note subscription (which persists the note after
 * signing) and the outbound-fax collector (which regenerates it on the fly for an unsigned visit) call this,
 * so a faxed note can never diverge from the one that will be stored.
 */
export async function assembleProgressNoteInput(
  oystehr: Oystehr,
  token: string,
  visitResources: FullAppointmentResourcePackage,
  secrets: Secrets | null,
  options?: {
    signed?: boolean;
  }
): Promise<ProgressNoteInput> {
  const { encounter, patient, appointment } = visitResources;
  if (!patient) throw new Error(`No patient found for encounter ${encounter?.id}`);
  const encounterId = encounter.id!;

  const isInPersonAppointment = !!appointment.meta?.tag?.find((tag) => tag.code === OTTEHR_MODULE.IP);

  // Follow-ups hang off the top-level encounter, so resolve to the parent if this one is a follow-up.
  const followUpParentEncounterId = removePrefix('Encounter/', encounter.partOf?.reference ?? '') ?? encounterId;

  const [
    { chartData, additionalChartData, erxPharmacies },
    medicationOrdersData,
    upcomingFollowUps,
    signatures,
    dmeOrders,
    formResponses,
    immunizationOrdersData,
    referrals,
  ] = await Promise.all([
    (async () => {
      const visitNote = await buildVisitNote({ oystehr, m2mToken: token }, encounterId, {
        noteTypes: isInPersonAppointment ? progressNoteNoteTypes : telemedProgressNoteNoteTypes,
      });
      // The composers read the two whole-chart shapes; the adapter presents the note as both, with this visit's notes only.
      const { chartData, additionalChartData } = visitNoteToLegacyChartData(
        { ...visitNote, notes: { notes: thisVisitNotes(visitNote.notes.notes, encounterId) } },
        { module: isInPersonAppointment ? 'in-person' : 'telemed' }
      );
      const erxPharmacies = await fetchErxPharmacies(oystehr, additionalChartData?.prescribedMedications);
      return { chartData, additionalChartData, erxPharmacies };
    })(),
    getMedicationOrders(oystehr, { searchBy: { field: 'encounterId', value: encounterId } }),
    getUpcomingFollowUps(oystehr, followUpParentEncounterId, visitResources.timezone, encounter.id),
    // Supplementary: a signature lookup failure must not block PDF generation.
    getEncounterSignatures(oystehr, encounterId).catch((error) => {
      console.error(`Failed to resolve encounter signatures for encounter ${encounterId}:`, error);
      return { signedBy: undefined, approvedBy: undefined };
    }),
    getEncounterDmeOrders(oystehr, encounterId),
    getEncounterFormResponses(oystehr, encounterId, visitResources.questionnaireResponse, secrets),
    getImmunizationOrders(oystehr, { encounterIds: [encounterId] }),
    loadEncounterReferrals(oystehr, encounterId),
  ]);

  const immunizationOrders = immunizationOrdersData.orders;
  const medicationOrders = medicationOrdersData?.orders.filter((order) => order.status !== 'cancelled');

  return {
    patient,
    encounter,
    allChartData: { chartData, additionalChartData, medicationOrders, immunizationOrders },
    appointmentPackage: visitResources,
    questionnaireResponse: visitResources.questionnaireResponse,
    upcomingFollowUps,
    erxPharmacies,
    dmeOrders,
    referrals,
    signatures,
    signed: options?.signed,
    formResponses,
  };
}
