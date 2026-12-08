import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { FhirResource, Organization } from 'fhir/r4b';
import { makeOptimisticLockIfMatchHeader } from 'utils/lib/fhir/helpers';
import { SavedResourceResponse } from 'utils/lib/types/data/billing/billing.types';
import { UpdateCustomInsuranceOrgInputSchema } from 'utils/lib/types/data/billing/custom-insurance-org.schemas';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { truncateForLog } from '../../shared/logging';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import {
  buildCustomInsuranceOrganization,
  findCustomInsuranceOrgByBusinessId,
  isCustomInsuranceOrganization,
} from '../custom-insurance-org.helpers';
import { createBillingClient, fetchById } from '../shared';

type UpdateInsuranceOrgParams = ValidatedZambdaInput<typeof UpdateCustomInsuranceOrgInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'update-billing-custom-insurance-org';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  const params = validateWithSchema(UpdateCustomInsuranceOrgInputSchema, input);
  const { secrets } = params;
  console.groupEnd();

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createBillingClient(m2mToken, secrets);

  console.group('complexValidation');
  const existing = await complexValidation(oystehr, params);
  console.groupEnd();
  console.debug('complexValidation success');

  console.group('performEffect');
  const response = await performEffect(oystehr, params, existing);
  console.groupEnd();
  console.debug('performEffect success', truncateForLog(response));

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

async function complexValidation(oystehr: Oystehr, params: UpdateInsuranceOrgParams): Promise<Organization> {
  const [existingResult, duplicateResult] = await Promise.allSettled([
    fetchById<Organization>(oystehr, 'Organization', params.insuranceOrgId),
    findCustomInsuranceOrgByBusinessId(oystehr, params.orgId, params.insuranceOrgId),
  ]);
  const existing = settledValueOrThrow(existingResult);
  if (!isCustomInsuranceOrganization(existing)) {
    throw INVALID_INPUT_ERROR(`Organization ${params.insuranceOrgId} is not an insurance organization`);
  }
  if (settledValueOrThrow(duplicateResult)) {
    throw INVALID_INPUT_ERROR(`Insurance organization id "${params.orgId}" is already in use`);
  }
  return existing;
}

export async function performEffect(
  oystehr: Oystehr,
  params: UpdateInsuranceOrgParams,
  existing: Organization
): Promise<SavedResourceResponse> {
  const requests: BatchInputRequest<FhirResource>[] = [
    {
      method: 'PUT',
      url: `Organization/${existing.id}`,
      resource: buildCustomInsuranceOrganization(params, existing),
      ifMatch: makeOptimisticLockIfMatchHeader(existing),
    },
  ];
  await oystehr.fhir.transaction<FhirResource>({ requests });
  return { id: existing.id };
}
