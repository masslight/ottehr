import { z } from 'zod';
import { NotificationMedium } from './scheduled-outreach.types';

export const GET_BILLING_PATIENT_MESSAGES_ZAMBDA_KEY = 'get-billing-patient-messages';

export const BILLING_PATIENT_MESSAGE_MEDIUMS = ['sms', 'email'] as const satisfies readonly NotificationMedium[];
export type BillingPatientMessageMedium = (typeof BILLING_PATIENT_MESSAGE_MEDIUMS)[number];

/**
 * Input of the EHR's get-billing-patient-messages zambda and of billing's get-billing-outreach-history,
 * which calls it: the patient whose SMS thread or outreach emails the billing app, which has no access to
 * clinical FHIR, shows read-only. The EHR takes the clinical patient, billing its own copy of that patient.
 */
export const GetBillingPatientMessagesInputSchema = z.object({
  patientId: z.string().uuid(),
  medium: z.enum(BILLING_PATIENT_MESSAGE_MEDIUMS),
});

export interface BillingPatientMessage {
  content: string;
  // ISO timestamp
  sent?: string;
  isFromPatient: boolean;
  // the address an email went to
  recipient?: string;
}

export interface GetBillingPatientMessagesResponse {
  // SMS oldest first, emails newest first
  messages: BillingPatientMessage[];
}
