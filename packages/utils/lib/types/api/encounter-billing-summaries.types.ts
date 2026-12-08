import { z } from 'zod';

// Encounters, and separately patients, one lookup may summarize
export const MAX_ENCOUNTER_BILLING_SUMMARIES_IDS = 100;

const ids = z.array(z.string().trim().uuid()).max(MAX_ENCOUNTER_BILLING_SUMMARIES_IDS).default([]);

/**
 * Input of the EHR's get-encounter-billing-summaries zambda: the encounters, and the patients, a
 * caller with no access to clinical FHIR, such as the billing app, needs to describe in a listing.
 */
export const GetEncounterBillingSummariesInputSchema = z
  .object({ encounterIds: ids, patientIds: ids })
  .refine((input) => input.encounterIds.length || input.patientIds.length, {
    message: 'Provide "encounterIds" or "patientIds".',
  });

export type GetEncounterBillingSummariesInput = z.input<typeof GetEncounterBillingSummariesInputSchema>;

// A payer the EHR names for a visit. The reference is the Coverage's payor (an RCM payer URL or an
// Organization), which the caller may resolve further; name is the best one the EHR knows, if any.
export interface EncounterBillingPayer {
  reference: string;
  name?: string;
}

export interface EncounterBillingSummary {
  // when the visit took place: its appointment's start, else the encounter's own start
  date?: string;
  appointmentId?: string;
  // the insurers a claim for the visit would bill, primary first
  insurancePayers: EncounterBillingPayer[];
  // the employer billed for an occupational-medicine or employer-paid visit, as an
  // Organization/<id> reference to the billing app's non-insurance organization
  employer?: EncounterBillingPayer;
}

export interface GetEncounterBillingSummariesResponse {
  // by Encounter id; an encounter that is unknown is absent
  encounters: Record<string, EncounterBillingSummary>;
  // "Last, First" by Patient id; a patient that is unknown or has no name is absent
  patientNames: Record<string, string>;
}
