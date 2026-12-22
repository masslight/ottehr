import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { CoverageEligibilityRequest, CoverageEligibilityResponse } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { makeCoverageEligibilityRequest, parseCoverageEligibilityResponse } from 'utils/lib/fhir/billing';
import { BILLING_RESOURCE_TAG } from 'utils/lib/fhir/constants';
import { getPatchOperationForNewMetaTag } from 'utils/lib/fhir/resourcePatch';
import { CheckEligibilityInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { InsuranceCheckStatusWithDate } from 'utils/lib/types/data/telemed/eligibility.types';
import { isValidUUID } from 'utils/lib/validation/helper';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { createBillingClient } from '../shared';
import { complexValidation, ComplexValidationOutput } from './validation';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

export const index = wrapHandler('check-eligibility', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(CheckEligibilityInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);
  const complexInput = await complexValidation(oystehr, params);
  const result = await performEffect(oystehr, complexInput);
  return { statusCode: 200, body: JSON.stringify(result) };
});

export async function performEffect(
  oystehr: Oystehr,
  params: ComplexValidationOutput
): Promise<InsuranceCheckStatusWithDate> {
  const { patientId, billingProvider, coverage, servicedDate } = params;

  if (coverageHasCustomInsuranceOrgPayor(coverage)) {
    console.log(`Coverage/${coverage.id} is paid by a custom insurance organization; eligibility not checked`);
    return {
      status: InsuranceEligibilityCheckStatus.eligibilityNotChecked,
      dateISO: DateTime.now().toISO(),
    };
  }

  const CER = makeCoverageEligibilityRequest({
    coverageReference: `Coverage/${coverage.id}`,
    payorReference: oystehr.rcm.constructPayerUrl({ id: coverage.payorId }),
    providerReference: billingProvider,
    patientReference: `Patient/${patientId}`,
    servicedDate,
  });

  const coverageEligibilityRequest = await oystehr.fhir.create<CoverageEligibilityRequest>(CER);
  const eligibilityCheckResult = await performEligibilityCheckAndReturnStatus(oystehr, coverageEligibilityRequest.id);

  if (eligibilityCheckResult.response) {
    await oystehr.fhir.patch({
      resourceType: 'CoverageEligibilityResponse',
      id: eligibilityCheckResult.response.id,
      operations: [getPatchOperationForNewMetaTag(eligibilityCheckResult.response, BILLING_RESOURCE_TAG)],
    });
  }

  return eligibilityCheckResult.parsed;
}

async function performEligibilityCheckAndReturnStatus(
  oystehr: Oystehr,
  coverageEligibilityRequestId: string
): Promise<{ response?: FhirResourceReturnValue<CoverageEligibilityResponse>; parsed: InsuranceCheckStatusWithDate }> {
  console.log('coverageEligibilityRequestId', coverageEligibilityRequestId);
  try {
    const cer = await oystehr.rcm.eligibilityCheck({ eligibilityRequestId: coverageEligibilityRequestId });
    return {
      response: cer as FhirResourceReturnValue<CoverageEligibilityResponse>,
      parsed: parseCoverageEligibilityResponse(cer as FhirResourceReturnValue<CoverageEligibilityResponse>),
    };
  } catch (err) {
    const now = new Date().toISOString();
    console.error('eligibility check service failure reason: ', JSON.stringify(err, null, 2));
    return { parsed: { status: InsuranceEligibilityCheckStatus.eligibilityNotChecked, dateISO: now } };
  }
}

// A custom insurance organization isn't in RCM's payer directory, so RCM can't check eligibility
// against it; callers report such a coverage as not checked instead of building a request.
function coverageHasCustomInsuranceOrgPayor(coverage: BillingCoverageOption): boolean {
  return isValidUUID(coverage.payorFhirId);
}
