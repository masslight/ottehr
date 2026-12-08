import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import {
  Coverage,
  CoverageEligibilityRequest,
  CoverageEligibilityResponse,
  DomainResource,
  Organization,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { parseCoverageEligibilityResponse } from 'utils/lib/fhir/billing';
import { findOrgMatchingReference, getPayerUrl, isCustomInsuranceOrgReferenceUrl } from 'utils/lib/helpers/helpers';
import { ELIGIBILITY_BENEFIT_CODES } from 'utils/lib/telemed/constants';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { InsuranceCheckStatusWithDate } from 'utils/lib/types/data/telemed/eligibility.types';
import { removeTimeFromDate } from 'utils/lib/utils/date';

interface InsuranceIds {
  primary: string;
  secondary?: string;
}

export const getInsurancePlansAndOrgs = async (
  planIds: InsuranceIds,
  oystehrClient: Oystehr
): Promise<Organization[]> => {
  const orgs = [
    await oystehrClient.rcm.getPayer({ id: planIds.primary }),
    ...(planIds.secondary ? [await oystehrClient.rcm.getPayer({ id: planIds.secondary })] : []),
  ];

  return orgs;
};

export interface MakeCoverageEligibilityRequestInput {
  coverageReference: string;
  payorReference: string;
  providerReference: string;
  patientReference: string;
  /** Date of service (yyyy-MM-dd) the benefits are checked for. Defaults to today. */
  servicedDate?: string;
  contained?: DomainResource['contained'];
}

export const makeCoverageEligibilityRequest = (
  input: MakeCoverageEligibilityRequestInput
): CoverageEligibilityRequest => {
  const { coverageReference, patientReference, payorReference, providerReference, servicedDate, contained } = input;
  const today = removeTimeFromDate(DateTime.now().toISO());
  const coverageEligibilityRequest: CoverageEligibilityRequest = {
    resourceType: 'CoverageEligibilityRequest',
    status: 'active',
    purpose: ['benefits'],
    created: today,
    servicedDate: servicedDate ?? today,
    contained,
    patient: {
      reference: patientReference,
    },
    insurer: {
      reference: payorReference,
    },
    provider: {
      reference: providerReference,
    },
    item: [
      {
        category: {
          coding: [
            {
              system: 'http://terminology.oystehr.com/CodeSystem/benefit-category',
              code: ELIGIBILITY_BENEFIT_CODES,
            },
          ],
        },
      },
    ],
    insurance: [
      {
        coverage: {
          reference: coverageReference,
        },
      },
    ],
  };
  return coverageEligibilityRequest;
};

/**
 * Has the payer check a stored CoverageEligibilityRequest, and answers with its CoverageEligibilityResponse. A check
 * the service refuses rejects, as one that was never answered does.
 *
 * The check is called where it always has been, under the project API. Left to itself the SDK sends it to the RCM
 * API's own host. It is tried once: each attempt is a transaction with the payer.
 */
export const performEligibilityCheck = (
  eligibilityRequestId: string,
  projectApiUrl: string,
  accessToken: string,
  fetchRequest?: (request: Request) => Promise<Response>
): Promise<CoverageEligibilityResponse> => {
  const { rcm } = new Oystehr({
    accessToken,
    services: { rcmApiUrl: `${projectApiUrl}/rcm` },
    retry: { retries: 0 },
    ...(fetchRequest && { fetch: fetchRequest }),
  });
  return rcm.eligibilityCheck({ eligibilityRequestId });
};

export const parseEligibilityCheckResponsePromiseResult = (
  eligibilityCheckResponse: PromiseSettledResult<CoverageEligibilityResponse>
): InsuranceCheckStatusWithDate => {
  const now = DateTime.now().toISO();
  if (eligibilityCheckResponse.status === 'rejected') {
    console.log('eligibility check service failure reason: ', JSON.stringify(eligibilityCheckResponse.reason, null, 2));
    return { status: InsuranceEligibilityCheckStatus.eligibilityNotChecked, dateISO: now };
  }
  try {
    const coverageResponse = eligibilityCheckResponse.value;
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
