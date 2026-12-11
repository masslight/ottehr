import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Coverage } from 'fhir/r4b';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { DeleteBillingCoverageInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import {
  accountUnlinkRequests,
  BillingFhirResource,
  createBillingClient,
  fetchById,
  getPatientAccounts,
} from '../shared';

type DeleteBillingCoverageParams = ValidatedZambdaInput<typeof DeleteBillingCoverageInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'delete-billing-coverage';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(DeleteBillingCoverageInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify({ deleted: true }) };
});

// Hard delete: unlink the coverage from the patient's account(s) and delete the Coverage and its
// standalone RelatedPerson subscriber — all in one transaction so they succeed or fail together.
async function performEffect(oystehr: Oystehr, params: DeleteBillingCoverageParams): Promise<void> {
  const coverage = await fetchById<Coverage>(oystehr, 'Coverage', params.coverageId);
  const patientId = getIdFromReference(coverage.beneficiary?.reference);
  const coverageRef = `Coverage/${params.coverageId}`;

  const accounts = patientId ? await getPatientAccounts(oystehr, patientId) : [];

  const requests: BatchInputRequest<BillingFhirResource>[] = [
    // Unlink first so the Coverage isn't referenced when it's deleted.
    ...accountUnlinkRequests(accounts, coverageRef),
    { method: 'DELETE', url: coverageRef },
  ];

  const subscriberRef = coverage.subscriber?.reference;
  if (subscriberRef?.startsWith('RelatedPerson/')) {
    const subscriberId = subscriberRef.slice('RelatedPerson/'.length);
    requests.push({ method: 'DELETE', url: `RelatedPerson/${subscriberId}` });
  }

  await oystehr.fhir.transaction<BillingFhirResource>({ requests });
}
