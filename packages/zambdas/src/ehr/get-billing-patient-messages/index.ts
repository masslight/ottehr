import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Communication } from 'fhir/r4b';
import { getMessageFromComm, getOutreachEmailCommunications } from 'utils/lib/fhir/chat';
import {
  BillingPatientMessage,
  BillingPatientMessageMedium,
  GET_BILLING_PATIENT_MESSAGES_ZAMBDA_KEY,
  GetBillingPatientMessagesInputSchema,
  GetBillingPatientMessagesResponse,
} from 'utils/lib/types/api/billing-patient-messages.types';
import { MISCONFIGURED_ENVIRONMENT_ERROR } from 'utils/lib/types/errors';
import { compareDates } from 'utils/lib/utils/dateUtils';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { isOutreachInBillingApp } from '../../shared/invoice-tasks';
import { wrapHandler } from '../../shared/sentry';
import { getSmsCommunications } from '../../shared/sms-conversation';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';

let m2mToken: string;

const ZAMBDA_NAME = GET_BILLING_PATIENT_MESSAGES_ZAMBDA_KEY;

// Read only. SMS and outreach emails are clinical records, so the billing app reads them through this zambda.
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { patientId, medium, secrets } = validateWithSchema(GetBillingPatientMessagesInputSchema, input);
  if (!isOutreachInBillingApp(secrets)) {
    throw MISCONFIGURED_ENVIRONMENT_ERROR('Outreach is not enabled in the billing app');
  }

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const response = await performEffect(oystehr, patientId, medium);
  return { statusCode: 200, body: JSON.stringify(response) };
});

export async function performEffect(
  oystehr: Oystehr,
  patientId: string,
  medium: BillingPatientMessageMedium
): Promise<GetBillingPatientMessagesResponse> {
  const messages =
    medium === 'sms' ? await getSmsMessages(oystehr, patientId) : await getEmailMessages(oystehr, patientId);
  return { messages: messages.sort((a, b) => compareDates(b.sent, a.sent)) };
}

const toMessage = (communication: Communication, isFromPatient: boolean): BillingPatientMessage => ({
  content: getMessageFromComm(communication),
  sent: communication.sent,
  isFromPatient,
});

async function getSmsMessages(oystehr: Oystehr, patientId: string): Promise<BillingPatientMessage[]> {
  const { sentMessages, receivedMessages } = await getSmsCommunications(patientId, oystehr);
  return [
    ...sentMessages.map((message) => toMessage(message, false)),
    ...receivedMessages.map((message) => toMessage(message, true)),
  ];
}

async function getEmailMessages(oystehr: Oystehr, patientId: string): Promise<BillingPatientMessage[]> {
  const emails = await getOutreachEmailCommunications(oystehr, patientId);
  return emails.map((email) => ({ ...toMessage(email, false), recipient: email.recipient?.[0]?.display }));
}
