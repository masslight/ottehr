import { z } from 'zod';
import { NotificationMedium } from './scheduled-outreach.types';

export const GET_BILLING_PATIENT_MESSAGES_ZAMBDA_KEY = 'get-billing-patient-messages';

export const BILLING_PATIENT_MESSAGE_MEDIUMS = ['sms', 'email'] as const satisfies readonly NotificationMedium[];
export type BillingPatientMessageMedium = (typeof BILLING_PATIENT_MESSAGE_MEDIUMS)[number];

// patientId is the billing patient for billing's get-billing-outreach-history, and the clinical
// patient for the EHR's get-billing-patient-messages that it calls.
export const GetBillingPatientMessagesInputSchema = z.object({
  patientId: z.string().uuid(),
  medium: z.enum(BILLING_PATIENT_MESSAGE_MEDIUMS),
});

export interface BillingPatientMessage {
  content: string;
  sent?: string;
  isFromPatient: boolean;
  recipient?: string;
}

export interface GetBillingPatientMessagesResponse {
  // oldest first
  messages: BillingPatientMessage[];
}
