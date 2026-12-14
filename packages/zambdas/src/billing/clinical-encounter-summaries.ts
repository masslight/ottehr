import Oystehr from '@oystehr/sdk';
import { chunkThings } from 'utils/lib/fhir/chat';
import { chooseJson } from 'utils/lib/helpers/oystehrApi';
import {
  GetEncounterBillingSummariesResponse,
  MAX_ENCOUNTER_BILLING_SUMMARIES_IDS,
} from 'utils/lib/types/api/encounter-billing-summaries.types';

// Billing's door to what its listings show about a clinical visit and its patient: the EHR zambda
// interface, invoked over the wire. Billing never reads clinical FHIR for them. Any client works,
// only its zambda API is used.

const getEncounterBillingSummaries = async (
  oystehr: Oystehr,
  input: { encounterIds: string[]; patientIds: string[] }
): Promise<GetEncounterBillingSummariesResponse> => {
  const response = await oystehr.zambda.execute({ id: 'get-encounter-billing-summaries', ...input });
  const body = chooseJson<GetEncounterBillingSummariesResponse | undefined>(response);
  return { encounters: body?.encounters ?? {}, patientNames: body?.patientNames ?? {} };
};

// Summaries of any number of encounters and patients, batched to the zambda's input limit
export const encounterBillingSummariesFromEhr = async (
  oystehr: Oystehr,
  encounterIds: string[],
  patientIds: string[]
): Promise<GetEncounterBillingSummariesResponse> => {
  const encounterBatches = chunkThings([...new Set(encounterIds)], MAX_ENCOUNTER_BILLING_SUMMARIES_IDS);
  const patientBatches = chunkThings([...new Set(patientIds)], MAX_ENCOUNTER_BILLING_SUMMARIES_IDS);
  const batches = await Promise.all(
    Array.from({ length: Math.max(encounterBatches.length, patientBatches.length) }, (_, i) =>
      getEncounterBillingSummaries(oystehr, {
        encounterIds: encounterBatches[i] ?? [],
        patientIds: patientBatches[i] ?? [],
      })
    )
  );
  return {
    encounters: Object.assign({}, ...batches.map((batch) => batch.encounters)),
    patientNames: Object.assign({}, ...batches.map((batch) => batch.patientNames)),
  };
};
