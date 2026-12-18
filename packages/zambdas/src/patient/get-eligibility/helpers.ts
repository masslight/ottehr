import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Coverage, CoverageEligibilityResponse, Organization } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { parseCoverageEligibilityResponse } from 'utils/lib/fhir/billing';
import { findOrgMatchingReference, getPayerUrl, isCustomInsuranceOrgReferenceUrl } from 'utils/lib/helpers/helpers';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { InsuranceCheckStatusWithDate } from 'utils/lib/types/data/telemed/eligibility.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';

interface InsuranceIds {
  primary: string;
  secondary?: string;
}

export const getInsurancePlansAndOrgs = async (
  planIds: InsuranceIds,
  oystehrClient: Oystehr
): Promise<Organization[]> => {
  const results = await Promise.allSettled([
    oystehrClient.rcm.getPayer({ id: planIds.primary }),
    ...(planIds.secondary ? [oystehrClient.rcm.getPayer({ id: planIds.secondary })] : []),
  ]);

  return results.map(settledValueOrThrow);
};

export const parseEligibilityCheckResponsePromiseResult = async (
  eligibilityCheckResponse: PromiseFulfilledResult<Response> | PromiseRejectedResult
): Promise<InsuranceCheckStatusWithDate> => {
  const now = DateTime.now().toISO();
  if (eligibilityCheckResponse.status === 'rejected') {
    console.log('eligibility check service failure reason: ', JSON.stringify(eligibilityCheckResponse.reason, null, 2));
    return { status: InsuranceEligibilityCheckStatus.eligibilityNotChecked, dateISO: now };
  } else if (!eligibilityCheckResponse.value.ok) {
    const message = await eligibilityCheckResponse.value.json();
    console.log('eligibility check service failure reason: ', JSON.stringify(message, null, 2));
    return { status: InsuranceEligibilityCheckStatus.eligibilityNotChecked, dateISO: now };
  }
  try {
    const coverageResponse =
      (await eligibilityCheckResponse.value.json()) as FhirResourceReturnValue<CoverageEligibilityResponse>;
    console.log('coverageResponse: ', JSON.stringify(coverageResponse, null, 2));
    return parseCoverageEligibilityResponse(coverageResponse);
  } catch (error: any) {
    console.error('API response included an error', error);
    captureException(error);
    return { status: InsuranceEligibilityCheckStatus.eligibilityNotChecked, dateISO: now };
  }
};

// A custom insurance organization isn't in RCM's payer directory, so RCM can't check eligibility
// against it; callers report such a coverage as not checked instead of building a request.
export const coverageHasCustomInsuranceOrgPayor = (coverage: Coverage): boolean =>
  coverage.payor.some((payorRef) => isCustomInsuranceOrgReferenceUrl(payorRef.reference));

export const getPayorRef = (coverage: Coverage, orgs: Organization[]): string | undefined => {
  let payor: Organization | undefined;
  for (const payorRef of coverage.payor) {
    // Never mint an RCM payer URL from a custom insurance organization's id.
    if (isCustomInsuranceOrgReferenceUrl(payorRef.reference)) continue;
    const match = findOrgMatchingReference(payorRef.reference, orgs);
    if (match) {
      payor = match;
      break;
    }
  }
  return payor ? getPayerUrl(payor.id!) : undefined;
};
