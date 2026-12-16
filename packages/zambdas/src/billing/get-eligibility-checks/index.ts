import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { CoverageCheckWithDetails } from 'utils/lib/types/api/patient-account';
import { GetEligibilityChecksSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { getPatientCoverageChecks } from '../../shared/patient-coverage-checks';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { createBillingClient } from '../shared';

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

  const checks = await getPatientCoverageChecks(patientId, oystehr);

  return checks;
}
