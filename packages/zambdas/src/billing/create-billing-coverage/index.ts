import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { randomUUID } from 'crypto';
import { Account, Coverage, Organization } from 'fhir/r4b';
import { CreateBillingCoverageInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { APIErrorCode } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { resolvePayerOrganization } from '../custom-insurance-org.helpers';
import {
  BillingFhirResource,
  buildBillingCoverage,
  buildSubscriberRelatedPerson,
  coverageInsuranceTypeLabel,
  createBillingClient,
  findCoverageOfType,
  getPatientAccounts,
  reconcileAccountsForCoverage,
} from '../shared';

type CreateBillingCoverageParams = ValidatedZambdaInput<typeof CreateBillingCoverageInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'create-billing-coverage';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(CreateBillingCoverageInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const validatedInput = await complexValidation(params, oystehr);

  const response = await performEffect(oystehr, params, validatedInput);
  return { statusCode: 200, body: JSON.stringify(response) };
});

interface CreateBillingCoverageInput {
  payerOrg: Organization;
  accounts: Account[];
}

async function complexValidation(
  params: CreateBillingCoverageParams,
  oystehr: Oystehr
): Promise<CreateBillingCoverageInput> {
  const [occupyingResult, payerOrgResult, accountsResult] = await Promise.allSettled([
    params.insuranceType ? findCoverageOfType(oystehr, params.patientId, params.insuranceType) : undefined,
    resolvePayerOrganization(oystehr, params.payerId),
    getPatientAccounts(oystehr, params.patientId),
  ]);
  if (params.insuranceType) {
    // Only one coverage may hold each insurance type per patient.
    const occupying = settledValueOrThrow(occupyingResult);
    if (occupying) {
      throw {
        code: APIErrorCode.ALREADY_EXISTS,
        message: `This patient already has a ${coverageInsuranceTypeLabel(
          params.insuranceType
        )} coverage. Remove or change it before adding another.`,
      };
    }
  }
  return { payerOrg: settledValueOrThrow(payerOrgResult), accounts: settledValueOrThrow(accountsResult) };
}

async function performEffect(
  oystehr: Oystehr,
  params: CreateBillingCoverageParams,
  { payerOrg, accounts }: CreateBillingCoverageInput
): Promise<{ id: string }> {
  // Coverage, its standalone policy-holder subscriber, and the account link are written in one
  // transaction so they all succeed or fail together.
  const requests: BatchInputRequest<BillingFhirResource>[] = [];

  let subscriberReference = `Patient/${params.patientId}`;
  if (params.relationship !== 'Self' && params.policyHolder) {
    const subscriberUrn = `urn:uuid:${randomUUID()}`;
    requests.push({
      method: 'POST',
      url: '/RelatedPerson',
      resource: buildSubscriberRelatedPerson(params.patientId, params.relationship, params.policyHolder),
      fullUrl: subscriberUrn,
    });
    subscriberReference = subscriberUrn;
  }

  const coverageUrn = `urn:uuid:${randomUUID()}`;
  const coverage = buildBillingCoverage({
    patientId: params.patientId,
    payerOrg,
    memberId: params.memberId,
    groupNumber: params.groupNumber,
    // Coverage status is not part of the billing product model; every coverage is active.
    status: 'active',
    planType: params.planType,
    relationship: params.relationship,
    subscriberReference,
  });
  requests.push({ method: 'POST', url: '/Coverage', resource: coverage, fullUrl: coverageUrn });
  if (params.insuranceType) {
    requests.push(...reconcileAccountsForCoverage(accounts, params.patientId, coverageUrn, params.insuranceType));
  }

  const result = await oystehr.fhir.transaction<BillingFhirResource>({ requests });
  const createdId = result.entry?.map((e) => e.resource).find((r): r is Coverage => r?.resourceType === 'Coverage')?.id;
  if (!createdId) throw new Error('Coverage was not created');
  return { id: createdId };
}
