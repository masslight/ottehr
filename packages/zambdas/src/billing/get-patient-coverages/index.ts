import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Coverage, Organization, RelatedPerson } from 'fhir/r4b';
import { getCoveragePlanType } from 'utils/lib/fhir/billing';
import { getMemberIdFromCoverage } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { BillingInsuranceType, GetPatientCoveragesInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import {
  coverageGroupNumber,
  createBillingClient,
  fetchPatientCoverages,
  resolvedPayerId,
  resolvePayersByRef,
  toAddressParts,
} from '../shared';

type GetPatientCoveragesParams = ValidatedZambdaInput<typeof GetPatientCoveragesInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'get-patient-coverages';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(GetPatientCoveragesInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

function extractPolicyHolder(subscriber: RelatedPerson | undefined): BillingCoverageOption['policyHolder'] {
  if (!subscriber) return null;
  const name = subscriber.name?.[0];
  return {
    firstName: name?.given?.[0] ?? '',
    middleName: name?.given?.[1] ?? '',
    lastName: name?.family ?? '',
    dob: subscriber.birthDate ?? '',
    gender: subscriber.gender ?? '',
    addressParts: toAddressParts(subscriber.address?.[0]),
  };
}

async function performEffect(
  oystehr: Oystehr,
  params: GetPatientCoveragesParams
): Promise<{ coverages: BillingCoverageOption[] }> {
  return getPatientCoverages(oystehr, params);
}

export async function getPatientCoverages(
  oystehr: Oystehr,
  params: GetPatientCoveragesParams
): Promise<{ coverages: BillingCoverageOption[] }> {
  // The patient's coverages (those their billing accounts reference), each already resolved to its
  // insurance type and policy holder — the same read the rules engine's "Coverage (from patient)"
  // prefetch performs.
  const records = await fetchPatientCoverages(oystehr, params.patientId);
  const payersByRef = await resolvePayersByRef(
    oystehr,
    records.map(({ coverage }) => coverage.payor?.[0]?.reference)
  );

  const result = await Promise.all(
    records.map(async ({ coverage, insuranceType }): Promise<BillingCoverageOption> => {
      return coverageToBillingCoverageOption(oystehr, coverage, insuranceType, payersByRef);
    })
  );

  return { coverages: result };
}

export async function coverageToBillingCoverageOption(
  oystehr: Oystehr,
  coverage: Coverage,
  insuranceType?: BillingInsuranceType,
  payersByRefParam?: Map<string, Organization>
): Promise<BillingCoverageOption> {
  const payersByRef =
    payersByRefParam ??
    (await resolvePayersByRef(
      oystehr,
      [coverage].map((coverage) => coverage.payor?.[0]?.reference)
    ));
  const payorRef = coverage.payor?.[0]?.reference;
  const payorOrg = payorRef ? payersByRef.get(payorRef) : undefined;
  const groupNumber = coverageGroupNumber(coverage, payorOrg);
  const subscriber = coverage.subscriber?.reference?.startsWith('RelatedPerson/')
    ? await oystehr.fhir.get<RelatedPerson>({
        resourceType: 'RelatedPerson',
        id: getIdFromReference(coverage.subscriber.reference)!,
      })
    : undefined;

  return {
    id: coverage.id,
    status: coverage.status,
    subscriberId: coverage.subscriberId ?? '',
    payorName: payorOrg?.name ?? '',
    payorId: resolvedPayerId(payorOrg) ?? '',
    payorFhirId: payorOrg?.id ?? '',
    insuranceType,
    planType: getCoveragePlanType(coverage),
    relationship: coverage.relationship?.coding?.[0]?.display as BillingCoverageOption['relationship'],
    memberId: coverage.subscriberId ?? getMemberIdFromCoverage(coverage) ?? '',
    groupNumber,
    policyHolder: extractPolicyHolder(subscriber),
  };
}
