import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Patient } from 'fhir/r4b';
import { chooseJson } from 'utils/lib/helpers/oystehrApi';
import {
  BillingPatientMessageMedium,
  GET_BILLING_PATIENT_MESSAGES_ZAMBDA_KEY,
  GetBillingPatientMessagesResponse,
} from 'utils/lib/types/api/billing-patient-messages.types';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { createBillingClient, fetchById, resolveClinicalPatientIds } from '../shared';
import { validateRequestParameters } from './validateRequestParameters';

let m2mToken: string;
const ZAMBDA_NAME = 'get-billing-outreach-history';

// Read only. Billing resolves its copy of the patient to the clinical patient, and the clinical
// get-billing-patient-messages reads that patient's SMS thread or outreach emails.
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { patientId, medium, secrets } = validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createBillingClient(m2mToken, secrets);

  const response = await performEffect(oystehr, patientId, medium);
  return { statusCode: 200, body: JSON.stringify(response) };
});

export async function performEffect(
  oystehr: Oystehr,
  patientId: string,
  medium: BillingPatientMessageMedium
): Promise<GetBillingPatientMessagesResponse> {
  const patient = await fetchById<Patient>(oystehr, 'Patient', patientId);
  const { clinicalId } = await resolveClinicalPatientIds({ oystehr, patient });
  // a patient created in billing alone has no clinical record to read messages from
  if (!clinicalId) return { messages: [] };

  return chooseJson<GetBillingPatientMessagesResponse>(
    await oystehr.zambda.execute({ id: GET_BILLING_PATIENT_MESSAGES_ZAMBDA_KEY, patientId: clinicalId, medium })
  );
}
