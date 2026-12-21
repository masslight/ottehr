import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Person } from 'fhir/r4b';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { CoverageCheckWithDetails } from 'utils/lib/types/api/patient-account';
import { GetEligibilityChecksSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { FHIR_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { getPatientCoverageChecks } from '../../shared/patient-coverage-checks';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { BILLING_WORKING_COPY_TAG, createBillingClient } from '../shared';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

export const index = wrapHandler(
  'get-eligibility-checks',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    const params = validateWithSchema(GetEligibilityChecksSchema, input);
    m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
    const oystehr = createBillingClient(m2mToken, params.secrets);
    const result = await performEffect(oystehr, params);
    return { statusCode: 200, body: JSON.stringify(result) };
  }
);

export async function performEffect(
  oystehr: Oystehr,
  params: ValidatedZambdaInput<typeof GetEligibilityChecksSchema>
): Promise<CoverageCheckWithDetails[]> {
  const { patientId } = params;

  // Walk the "main billing patient" -> "main billing person" -> "working copy patient" tree
  // to find all eligibility checks run for this patient across all claims.
  const linkingPersonList = (
    await oystehr.fhir.search<Person>({
      resourceType: 'Person',
      params: [{ name: 'patient', value: patientId }],
    })
  ).unbundle();
  if (linkingPersonList.length === 0) {
    throw FHIR_RESOURCE_NOT_FOUND('Person');
  }
  const workingCopies = await oystehr.fhir.search({
    resourceType: 'Patient',
    params: [
      {
        name: '_id',
        value: (linkingPersonList[0].link ?? []).map((l) => getIdFromReference(l.target.reference)).join(','),
      },
      { name: '_tag', value: `${BILLING_WORKING_COPY_TAG.system}|${BILLING_WORKING_COPY_TAG.code}` },
      { name: '_elements', value: 'id' },
    ],
  });
  const checks = await Promise.all(
    [patientId, ...workingCopies.unbundle().map((p) => p.id!)].map((pid) => getPatientCoverageChecks(pid, oystehr))
  );

  // Ascending order
  return checks.flat().sort((a, b) => new Date(a.dateISO).valueOf() - new Date(b.dateISO).valueOf());
}
